#!/usr/bin/env python3
"""Passerelle de l'atelier médias de Jacquard (lots B, C, D du 30/11/2026).

Seul point d'entrée de l'atelier : sur le réseau nas_bac (Jacquard), jeton exigé ; les autres services (Stirling-PDF,
Kroki, motion, 3D) sont sur le réseau interne « atelier_interne », invisible du bac à sable des agents.

Principe : octets entrants → octets sortants. La passerelle ne monte AUCUN dossier de projet. Jacquard lit les fichiers du
projet (sous le garde), les dépose ici, lance un travail, puis récupère les sorties et les écrit lui-même (sous le garde).
Aucune fonction n'envoie quoi que ce soit vers l'extérieur ; les conteneurs n'ont pas d'accès Internet.

API (en-tête x-atelier-jeton obligatoire, sauf /sante) :
  POST   /fichiers                 corps brut, en-tête x-nom → {id}
  POST   /travaux                  {op, params, entrees:[id…], nuit:bool} → {id, etat}
  GET    /travaux/<id>             → {etat, sorties:[{nom,taille}], journal, erreur}
  GET    /travaux/<id>/sorties/<n> → octets
  DELETE /travaux/<id>
"""
import hmac, json, os, re, shutil, subprocess, threading, time, uuid, urllib.request, urllib.error
from datetime import datetime
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from zoneinfo import ZoneInfo

PORT = int(os.environ.get('ATELIER_PORT', '8790'))
JETON = os.environ.get('ATELIER_JETON', '')
JETON_OUVRIER = os.environ.get('ATELIER_JETON_OUVRIER', '')
TRAVAIL = os.environ.get('ATELIER_TRAVAIL', '/travail')
STIRLING = os.environ.get('ATELIER_STIRLING', 'http://atelier-pdf:8080')
KROKI = os.environ.get('ATELIER_KROKI', 'http://atelier-kroki:8000')
MOTION = os.environ.get('ATELIER_MOTION', 'http://atelier-motion:8791')
TROISD = os.environ.get('ATELIER_3D', 'http://atelier-3d:8791')
WHISPER_MODELE = os.environ.get('ATELIER_WHISPER_MODELE', '/modeles/ggml-small-q5_1.bin')
MAX_DEPOT = int(os.environ.get('ATELIER_MAX_DEPOT_MO', '2048')) * 1024 * 1024
NUIT = (int(os.environ.get('ATELIER_NUIT_DEBUT', '23')), int(os.environ.get('ATELIER_NUIT_FIN', '7')))
TZ = ZoneInfo('Europe/Paris')
if len(JETON) < 24:
    raise SystemExit('ATELIER_JETON manquant ou trop court')

NOM_SUR = re.compile(r'[^A-Za-z0-9._ -]')
def nom_sur(n, defaut='fichier'):
    n = NOM_SUR.sub('_', os.path.basename(str(n or '')))[:120].strip(' .')
    return n or defaut

TRAVAUX = {}
VERROU = threading.Lock()
LOURD = threading.Semaphore(1)   # un seul travail lourd à la fois (RAM et processeur du NAS)

class Erreur(Exception):
    pass

def journal(t, ligne):
    t['journal'] = (t.get('journal', '') + ligne.rstrip() + '\n')[-8000:]

def lancer(t, argv, delai=900, cwd=None):
    journal(t, '$ ' + ' '.join(a if len(a) < 120 else a[:117] + '…' for a in argv))
    r = subprocess.run(argv, cwd=cwd or t['dossier'], capture_output=True, text=True, timeout=delai,
                       env={'PATH': os.environ['PATH'], 'HOME': '/tmp', 'LANG': 'C.UTF-8', 'U2NET_HOME': os.environ.get('U2NET_HOME', '/modeles/rembg'),
                            'LIBVA_DRIVER_NAME': 'iHD', 'OMP_NUM_THREADS': '4'})
    if r.stdout.strip(): journal(t, r.stdout[-2500:])
    if r.stderr.strip(): journal(t, r.stderr[-2500:])
    if r.returncode != 0:
        raise Erreur(f'{os.path.basename(argv[0])} a échoué (code {r.returncode}) : {(r.stderr or r.stdout).strip()[-600:]}')
    return r

def http(url, data=None, headers=None, methode=None, delai=600):
    req = urllib.request.Request(url, data=data, headers=headers or {}, method=methode or ('POST' if data is not None else 'GET'))
    try:
        with urllib.request.urlopen(req, timeout=delai) as r:
            return r.status, r.read(), dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read(), dict(e.headers)

def multipart(champs, fichiers):
    b = '----atelier' + uuid.uuid4().hex
    corps = []
    for k, v in champs:
        corps.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    for k, chemin in fichiers:
        nom = os.path.basename(chemin)
        corps.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"; filename="{nom}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode())
        with open(chemin, 'rb') as f: corps.append(f.read())
        corps.append(b'\r\n')
    corps.append(f'--{b}--\r\n'.encode())
    return b''.join(corps), {'Content-Type': f'multipart/form-data; boundary={b}'}

def ouvrier(t, base, argv, delai=900):
    """Exécute une commande (argv composé ICI, jamais par l'agent) dans un conteneur ouvrier, dossier du travail."""
    journal(t, f'[{base.split("//")[1].split(":")[0]}] $ ' + ' '.join(a if len(a) < 120 else a[:117] + '…' for a in argv))
    code, corps, _ = http(base + '/executer', json.dumps({'argv': argv, 'travail': t['id'], 'delai_s': delai}).encode(),
                          {'content-type': 'application/json', 'x-ouvrier-jeton': JETON_OUVRIER}, delai=delai + 30)
    try: r = json.loads(corps)
    except Exception: raise Erreur(f'ouvrier : réponse illisible ({code})')
    if r.get('sortie'): journal(t, r['sortie'][-2500:])
    if r.get('erreurs'): journal(t, r['erreurs'][-2500:])
    if code != 200 or r.get('code') != 0:
        m = (r.get('error') or r.get('erreurs') or r.get('sortie') or '').strip()
        m = '\n'.join(l for l in m.split('\n') if not l.lstrip().startswith('at ') and 'Fra:' not in l)
        raise Erreur(f'{os.path.basename(argv[0])} a échoué : ' + (m if len(m) <= 1200 else m[:600] + '\n…\n' + m[-600:]))
    return r

# ---------------------------------------------------------------- outils communs
def entree(t, i=0, ext=None):
    l = t['entrees']
    if len(l) <= i: raise Erreur(f'il faut au moins {i + 1} fichier(s) en entrée')
    p = l[i]
    if ext and not re.search(ext, p, re.I): raise Erreur(f'format d’entrée inattendu : {os.path.basename(p)}')
    return p

def sortie(t, nom):
    return os.path.join(t['dossier'], 'sorties', nom_sur(nom))

def base_nom(t, i=0):
    return re.sub(r'^\d{2}-', '', os.path.splitext(os.path.basename(t['entrees'][i]))[0]) if len(t['entrees']) > i else 'resultat'

def vaapi():
    return os.path.exists('/dev/dri/renderD128')

def encodeur_video(qualite='normale'):
    """Quick Sync (VA-API) si /dev/dri est là, sinon x264 logiciel."""
    if vaapi():
        qp = {'haute': '20', 'normale': '24', 'legere': '28'}.get(qualite, '24')
        return ['-vaapi_device', '/dev/dri/renderD128'], [], ['-c:v', 'h264_vaapi', '-qp', qp]
    crf = {'haute': '19', 'normale': '23', 'legere': '28'}.get(qualite, '23')
    return [], [], ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', crf, '-pix_fmt', 'yuv420p']

def ffmpeg_video(t, entrees_args, filtre, dest, qualite='normale', audio=True, extra=None):
    pre, _, enc = encodeur_video(qualite)
    vf = (filtre + ',' if filtre else '') + ('format=nv12,hwupload' if pre else 'format=yuv420p')
    argv = ['ffmpeg', '-hide_banner', '-y', *pre, *entrees_args, '-vf', vf, *enc, *(['-c:a', 'aac', '-b:a', '160k'] if audio else ['-an']), *(extra or []), '-movflags', '+faststart', dest]
    try:
        lancer(t, argv)
    except Erreur:
        if not pre: raise
        journal(t, 'Quick Sync indisponible pour ce fichier : encodage logiciel')
        _, _, enc2 = ([], [], ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p'])
        vf2 = (filtre + ',' if filtre else '') + 'format=yuv420p'
        lancer(t, ['ffmpeg', '-hide_banner', '-y', *entrees_args, '-vf', vf2, *enc2, *(['-c:a', 'aac', '-b:a', '160k'] if audio else ['-an']), *(extra or []), '-movflags', '+faststart', dest])

def atempo(f):
    parts = []
    while f > 2: parts.append(2.0); f /= 2
    while f < 0.5: parts.append(0.5); f /= 0.5
    parts.append(f)
    return ','.join(f'atempo={x:.4g}' for x in parts)

def duree(p):
    r = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', p], capture_output=True, text=True)
    try: return float(r.stdout.strip())
    except Exception: return 0.0

def temps(v, nom):
    if v is None or v == '': return None
    s = str(v).strip()
    if re.fullmatch(r'\d+(\.\d+)?', s): return s
    if re.fullmatch(r'(\d+:)?\d{1,2}:\d{1,2}(\.\d+)?', s): return s
    raise Erreur(f'{nom} : temps attendu en secondes ou HH:MM:SS ({s})')

def svg_vers_png(t, svg, png, largeur=1600):
    lancer(t, ['rsvg-convert', '-w', str(largeur), '--keep-aspect-ratio', '-b', 'white', '-o', png, svg])

# ---------------------------------------------------------------- PDF (Stirling-PDF + OCRmyPDF)
PDF_ROUTES = {
    'fusionner': '/api/v1/general/merge-pdfs', 'decouper': '/api/v1/general/split-pages', 'compresser': '/api/v1/misc/compress-pdf',
    'pivoter': '/api/v1/general/rotate-pdf', 'filigrane': '/api/v1/security/add-watermark', 'extraire_pages': '/api/v1/general/rearrange-pages',
    'en_images': '/api/v1/convert/pdf/img', 'depuis_images': '/api/v1/convert/img/pdf', 'infos': '/api/v1/security/get-info-on-pdf',
    'numeroter': '/api/v1/misc/add-page-numbers', 'supprimer_pages': '/api/v1/general/remove-pages',
}
def op_pdf(t):
    p = t['params']; action = p.get('action')
    if action == 'ocr':
        src = entree(t, 0, r'\.pdf$')
        dest = sortie(t, base_nom(t) + '-ocr.pdf')
        lancer(t, ['ocrmypdf', '-l', '+'.join(re.findall(r'[a-z]{3}', p.get('langues', 'fra+eng'))) or 'fra+eng', '--skip-text', '--optimize', '1', '--jobs', '2', src, dest], delai=1800)
        return
    if action not in PDF_ROUTES: raise Erreur(f'action PDF inconnue : {action} (permises : ocr, {", ".join(PDF_ROUTES)})')
    champs, fichiers, nom = [], [], base_nom(t)
    if action == 'fusionner':
        if len(t['entrees']) < 2: raise Erreur('fusionner : au moins 2 PDF')
        fichiers = [('fileInput', e) for e in t['entrees']]; champs = [('sortType', 'orderProvided')]; nom += '-fusion.pdf'
    elif action == 'depuis_images':
        fichiers = [('fileInput', e) for e in t['entrees']]; champs = [('fitOption', 'fitDocumentToImage'), ('colorType', 'color'), ('autoRotate', 'false')]; nom += '.pdf'
    else:
        fichiers = [('fileInput', entree(t, 0, r'\.pdf$'))]
        if action == 'decouper': champs = [('pageNumbers', str(p.get('pages') or '1'))]; nom += '-decoupe.zip'
        elif action == 'compresser': champs = [('optimizeLevel', str(int(p.get('niveau', 3)))), ('expectedOutputSize', '')]; nom += '-compresse.pdf'
        elif action == 'pivoter': champs = [('angle', str(int(p.get('angle', 90))))]; nom += '-pivote.pdf'
        elif action == 'filigrane': champs = [('watermarkType', 'text'), ('watermarkText', str(p.get('texte') or 'CONFIDENTIEL')[:200]), ('fontSize', str(int(p.get('taille', 40)))), ('opacity', str(float(p.get('opacite', 0.3)))), ('rotation', '45'), ('widthSpacer', '80'), ('heightSpacer', '80'), ('alphabet', 'roman'), ('customColor', '#888888')]; nom += '-filigrane.pdf'
        elif action == 'extraire_pages': champs = [('pageNumbers', str(p.get('pages') or '1')), ('customMode', 'CUSTOM')]; nom += '-extrait.pdf'
        elif action == 'supprimer_pages': champs = [('pageNumbers', str(p.get('pages') or ''))]; nom += '-sans-pages.pdf'
        elif action == 'numeroter': champs = [('pagesToNumber', ''), ('customMargin', 'medium'), ('position', '8'), ('startingNumber', '1'), ('customText', '{n}/{total}')]; nom += '-numerote.pdf'
        elif action == 'en_images': champs = [('imageFormat', 'png'), ('singleOrMultiple', 'multiple'), ('colorType', 'color'), ('dpi', str(int(p.get('dpi', 150))))]; nom += '-images.zip'
        elif action == 'infos': nom += '-infos.json'
    corps, h = multipart(champs, fichiers)
    try: code, rep, hd = http(STIRLING + PDF_ROUTES[action], corps, h, delai=900)
    except urllib.error.URLError as e: raise Erreur(f'Stirling-PDF ne répond pas ({e.reason}) : il démarre peut-être encore (1 à 2 min), réessaie')
    if code != 200: raise Erreur(f'Stirling-PDF ({action}) : HTTP {code} {rep[:300].decode("utf8", "replace")}')
    ct = hd.get('Content-Type', '')
    if 'zip' in ct and not nom.endswith('.zip'): nom = os.path.splitext(nom)[0] + '.zip'
    if 'image/png' in ct and not nom.endswith('.png'): nom = os.path.splitext(nom)[0] + '.png'
    with open(sortie(t, nom), 'wb') as f: f.write(rep)
    if nom.endswith('.zip'):   # on rend les fichiers eux-mêmes (pages, images), pas l'archive
        import zipfile
        with zipfile.ZipFile(sortie(t, nom)) as z:
            for i, n in enumerate(z.namelist()[:400]):
                if n.endswith('/'): continue
                with z.open(n) as s, open(sortie(t, nom_sur(n, f'page-{i + 1}')), 'wb') as d: shutil.copyfileobj(s, d)
        os.remove(sortie(t, nom))

# ---------------------------------------------------------------- Diagrammes (Kroki)
LANGAGES = {'mermaid', 'd2', 'graphviz', 'dot', 'plantuml', 'c4plantuml', 'bpmn', 'excalidraw', 'nomnoml', 'erd', 'blockdiag', 'seqdiag', 'actdiag', 'nwdiag', 'packetdiag', 'rackdiag', 'svgbob', 'vega', 'vegalite', 'wavedrom', 'pikchr', 'structurizr', 'ditaa', 'tikz', 'umlet', 'bytefield', 'dbml', 'symbolator', 'wireviz'}
def op_diagramme(t):
    p = t['params']; lang = str(p.get('langage') or 'mermaid').lower()
    if lang == 'dot': lang = 'graphviz'
    if lang not in LANGAGES: raise Erreur(f'langage de diagramme inconnu : {lang} (ex. mermaid, d2, graphviz, plantuml)')
    src = p.get('source')
    if not src and t['entrees']:
        with open(t['entrees'][0], encoding='utf8') as f: src = f.read()
    if not str(src or '').strip(): raise Erreur('source du diagramme vide')
    nom = nom_sur(p.get('nom') or 'diagramme')
    code, rep, _ = http(f'{KROKI}/{lang}/svg', str(src).encode('utf8'), {'Content-Type': 'text/plain'}, delai=120)
    if code != 200: raise Erreur(f'Kroki ({lang}) : {rep[:800].decode("utf8", "replace")}')
    svg = sortie(t, nom + '.svg')
    with open(svg, 'wb') as f: f.write(rep)
    fmt = str(p.get('format') or 'svg+png')
    if 'png' in fmt: svg_vers_png(t, svg, sortie(t, nom + '.png'), int(p.get('largeur', 1600)))
    if 'pdf' in fmt: lancer(t, ['rsvg-convert', '-f', 'pdf', '-o', sortie(t, nom + '.pdf'), svg])
    with open(sortie(t, nom + '.' + ('mmd' if lang == 'mermaid' else lang)), 'w', encoding='utf8') as f: f.write(str(src))

# ---------------------------------------------------------------- Vidéo (FFmpeg, Quick Sync, auto-editor)
def op_video(t):
    p = t['params']; action = p.get('action'); q = p.get('qualite', 'normale'); nom = base_nom(t)
    if action == 'couper':
        src = entree(t); deb, fin = temps(p.get('debut'), 'debut'), temps(p.get('fin'), 'fin')
        args = [*(['-ss', deb] if deb else []), *(['-to', fin] if fin else []), '-i', src]
        ffmpeg_video(t, args, '', sortie(t, nom + '-coupe.mp4'), q)
    elif action == 'assembler':
        if len(t['entrees']) < 2: raise Erreur('assembler : au moins 2 vidéos')
        larg, haut = map(int, str(p.get('taille') or '1920x1080').lower().split('x'))
        args, parts = [], []
        for i, e in enumerate(t['entrees']):
            args += ['-i', e]
            parts.append(f'[{i}:v]scale={larg}:{haut}:force_original_aspect_ratio=decrease,pad={larg}:{haut}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30[v{i}];')
        sons = all(subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', e], capture_output=True, text=True).stdout.strip() for e in t['entrees'])
        n = len(t['entrees'])
        if sons:
            parts += [f'[{i}:a]aresample=48000[a{i}];' for i in range(n)]
            graphe = ''.join(parts) + ''.join(f'[v{i}][a{i}]' for i in range(n)) + f'concat=n={n}:v=1:a=1[v][a]'
        else:
            graphe = ''.join(parts) + ''.join(f'[v{i}]' for i in range(n)) + f'concat=n={n}:v=1:a=0[v]'
        pre, _, enc = encodeur_video(q)
        fin = '[v]format=nv12,hwupload[vo]' if pre else '[v]format=yuv420p[vo]'
        argv = ['ffmpeg', '-hide_banner', '-y', *pre, *args, '-filter_complex', graphe + ';' + fin, '-map', '[vo]', *(['-map', '[a]', '-c:a', 'aac', '-b:a', '160k'] if sons else []), *enc, '-movflags', '+faststart', sortie(t, nom + '-montage.mp4')]
        try: lancer(t, argv, delai=3600)
        except Erreur:
            if not pre: raise
            argv = ['ffmpeg', '-hide_banner', '-y', *args, '-filter_complex', graphe + ';[v]format=yuv420p[vo]', '-map', '[vo]', *(['-map', '[a]', '-c:a', 'aac', '-b:a', '160k'] if sons else []), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-movflags', '+faststart', sortie(t, nom + '-montage.mp4')]
            lancer(t, argv, delai=3600)
    elif action in ('convertir', 'redimensionner', 'compresser'):
        src = entree(t); fmt = str(p.get('format') or 'mp4').lower()
        filtre = ''
        if p.get('taille'):
            l, h = str(p['taille']).lower().split('x'); filtre = f'scale={int(l)}:{int(h) if h not in ("-1", "auto") else -2}'
        elif action == 'compresser': filtre = 'scale=-2:min(720\\,ih)'
        if fmt == 'webm': lancer(t, ['ffmpeg', '-hide_banner', '-y', '-i', src, *(['-vf', filtre] if filtre else []), '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '33', '-c:a', 'libopus', sortie(t, nom + '.webm')], delai=3600)
        elif fmt == 'gif':
            l = int(p.get('largeur', 480))
            lancer(t, ['ffmpeg', '-hide_banner', '-y', '-i', src, '-vf', f'fps=12,scale={l}:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse', sortie(t, nom + '.gif')])
        else: ffmpeg_video(t, ['-i', src], filtre, sortie(t, nom + ('-compresse' if action == 'compresser' else '') + '.mp4'), 'legere' if action == 'compresser' else q)
    elif action == 'normaliser_son':
        src = entree(t); ffmpeg_video(t, ['-i', src], '', sortie(t, nom + '-son.mp4'), q, extra=['-af', 'loudnorm=I=-16:TP=-1.5:LRA=11'])
    elif action == 'extraire_audio':
        src = entree(t); lancer(t, ['ffmpeg', '-hide_banner', '-y', '-i', src, '-vn', '-c:a', 'libmp3lame', '-q:a', '2', sortie(t, nom + '.mp3')])
    elif action == 'vitesse':
        src = entree(t); f = float(p.get('facteur', 1.5))
        if not 0.25 <= f <= 4: raise Erreur('facteur entre 0.25 et 4')
        ffmpeg_video(t, ['-i', src], f'setpts=PTS/{f}', sortie(t, nom + f'-x{f:g}.mp4'), q, extra=['-af', atempo(f)])
    elif action == 'enlever_silences':
        src = entree(t); marge = str(p.get('marge', '0.2s'))
        lancer(t, ['auto-editor', src, '--margin', marge, '--no-open', '-o', sortie(t, nom + '-sans-silences.mp4')], delai=3600)
    elif action == 'vignette':
        src = entree(t); a = temps(p.get('debut'), 'debut') or str(min(1.0, duree(src) / 2))
        lancer(t, ['ffmpeg', '-hide_banner', '-y', '-ss', a, '-i', src, '-frames:v', '1', sortie(t, nom + '-vignette.png')])
    elif action == 'incruster_texte':
        src = entree(t); txt = str(p.get('texte') or '')[:200].replace('\\', '\\\\').replace(':', '\\:').replace("'", '’').replace('%', '\\%')
        filtre = f"drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:text='{txt}':fontcolor=white:fontsize=h/14:box=1:boxcolor=black@0.45:boxborderw=18:x=(w-text_w)/2:y=h-text_h-h/12"
        ffmpeg_video(t, ['-i', src], filtre, sortie(t, nom + '-texte.mp4'), q)
    elif action == 'ajouter_musique':
        if len(t['entrees']) < 2: raise Erreur('ajouter_musique : entrees = [vidéo, musique]')
        v, m = t['entrees'][0], t['entrees'][1]; vol = float(p.get('volume', 0.25))
        son = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', v], capture_output=True, text=True).stdout.strip()
        # Vidéo sans son (rendu d'animation…) : la musique devient la piste son ; sinon, mélange avec le son d'origine.
        graphe = f'[1:a]volume={vol}[m];[0:a][m]amix=inputs=2:duration=first[a]' if son else f'[1:a]volume={vol}[a]'
        lancer(t, ['ffmpeg', '-hide_banner', '-y', '-i', v, '-stream_loop', '-1', '-i', m, '-filter_complex', graphe, '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-shortest', sortie(t, nom + '-musique.mp4')])
    elif action == 'infos':
        src = entree(t); r = subprocess.run(['ffprobe', '-v', 'error', '-show_format', '-show_streams', '-of', 'json', src], capture_output=True, text=True)
        with open(sortie(t, nom + '-infos.json'), 'w') as f: f.write(r.stdout)
    else:
        raise Erreur(f'action vidéo inconnue : {action}')

# ---------------------------------------------------------------- Sous-titres (whisper.cpp)
def op_sous_titrer(t):
    p = t['params']; src = entree(t); nom = base_nom(t)
    wav = os.path.join(t['dossier'], 'audio.wav')
    lancer(t, ['ffmpeg', '-hide_banner', '-y', '-i', src, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav])
    langue = re.sub(r'[^a-z]', '', str(p.get('langue') or 'fr'))[:5] or 'fr'
    base = sortie(t, nom)
    lancer(t, ['whisper-cli', '-m', WHISPER_MODELE, '-l', langue, '-t', '4', '-osrt', '-ovtt', '-otxt', '-of', base, '-f', wav], delai=7200)
    os.remove(wav)
    if p.get('incruster') and re.search(r'\.(mp4|mov|mkv|webm|avi|m4v)$', src, re.I):
        srt = base + '.srt'
        style = "FontName=DejaVu Sans,FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H80000000,BorderStyle=1,Outline=2,Shadow=0,MarginV=28"
        shutil.copy(srt, os.path.join(t['dossier'], 'st.srt'))
        ffmpeg_video(t, ['-i', src], f"subtitles=st.srt:force_style='{style}'", sortie(t, nom + '-sous-titree.mp4'), p.get('qualite', 'normale'))

# ---------------------------------------------------------------- Images (libvips, ImageMagick, rembg)
def op_image(t):
    p = t['params']; action = p.get('action'); nom = base_nom(t)
    fmt = str(p.get('format') or '').lower().lstrip('.')
    def dest(suffixe, ext=None):
        e = fmt or ext or os.path.splitext(t['entrees'][0])[1].lstrip('.').lower() or 'png'
        if e == 'jpeg': e = 'jpg'
        return sortie(t, f'{nom}{suffixe}.{e}')
    if action == 'retirer_fond':
        src = entree(t); d = sortie(t, nom + '-detoure.png')
        lancer(t, ['rembg', 'i', '-m', str(p.get('modele') or 'u2net'), src, d], delai=900)
    elif action == 'redimensionner':
        src = entree(t); l = int(p.get('largeur', 0)); h = int(p.get('hauteur', 0))
        if not (l or h): raise Erreur('largeur ou hauteur attendue')
        lancer(t, ['vipsthumbnail', src, '--size', f'{l or ""}x{h or ""}' if (l and h) else (f'{l}x' if l else f'x{h}'), '-o', dest(f'-{l or "auto"}x{h or "auto"}')])
    elif action == 'recadrer':
        src = entree(t); x, y, l, h = (int(p.get(k, 0)) for k in ('x', 'y', 'largeur', 'hauteur'))
        if not (l and h): raise Erreur('recadrer : largeur et hauteur (et x, y) attendues')
        lancer(t, ['vips', 'crop', src, dest('-recadre'), str(x), str(y), str(l), str(h)])
    elif action == 'convertir':
        src = entree(t)
        if not fmt: raise Erreur('format attendu (png, jpg, webp, avif, tif, pdf…)')
        lancer(t, ['magick', src, dest('')])
    elif action == 'compresser':
        src = entree(t); qualite = int(p.get('qualite', 80)); e = fmt or 'webp'
        lancer(t, ['vips', 'copy', src, sortie(t, f'{nom}-compresse.{e}') + (f'[Q={qualite},strip]' if e in ('jpg', 'jpeg', 'webp', 'avif', 'heic') else '[strip]')])
    elif action == 'pivoter':
        src = entree(t); a = int(p.get('angle', 90))
        lancer(t, ['magick', src, '-rotate', str(a), dest(f'-pivote{a}')])
    elif action == 'filigrane':
        src = entree(t); txt = str(p.get('texte') or '')[:120]
        lancer(t, ['magick', src, '-gravity', 'southeast', '-font', 'DejaVu-Sans', '-pointsize', str(int(p.get('taille', 36))), '-fill', 'rgba(255,255,255,0.6)', '-stroke', 'rgba(0,0,0,0.4)', '-annotate', '+24+24', txt, dest('-filigrane')])
    elif action == 'miniature':
        src = entree(t); s = int(p.get('largeur', 400))
        lancer(t, ['vipsthumbnail', src, '--size', f'{s}x{s}', '--smartcrop', 'attention', '-o', dest('-miniature', 'jpg')])
    elif action == 'mosaique':
        if len(t['entrees']) < 2: raise Erreur('mosaique : au moins 2 images')
        lancer(t, ['magick', 'montage', *t['entrees'], '-geometry', '+8+8', '-tile', str(p.get('grille') or 'x1'), '-background', 'white', sortie(t, nom + '-mosaique.png')])
    elif action == 'infos':
        src = entree(t); r = lancer(t, ['vipsheader', '-a', src])
        with open(sortie(t, nom + '-infos.txt'), 'w') as f: f.write(r.stdout)
    elif action == 'magick':
        # Chaîne d'options ImageMagick libre (sans fichiers ni délégués externes) : magick <entrée> <options> <sortie>.
        src = entree(t); opts = [str(o) for o in (p.get('options') or [])][:40]
        if any(re.search(r'[@|<>]|^(-?)(script|read|write|define)$|https?:|ftp:|file:|msl:|mvg:|text:|ephemeral:', o, re.I) for o in opts): raise Erreur('option ImageMagick refusée (fichiers, URL et scripts interdits)')
        lancer(t, ['magick', src, *opts, dest('-retouche', 'png')])
    else:
        raise Erreur(f'action image inconnue : {action}')

# ---------------------------------------------------------------- Motion design (Remotion, Manim) et 3D : conteneurs ouvriers
def ecrire(t, nom, contenu):
    with open(os.path.join(t['dossier'], nom), 'w', encoding='utf8') as f: f.write(contenu)

def op_animation(t):
    p = t['params']; moteur = str(p.get('moteur') or 'remotion').lower(); nom = nom_sur(p.get('nom') or 'animation')
    fmt = str(p.get('format') or 'mp4').lower()
    if fmt not in ('mp4', 'gif', 'webm'): raise Erreur('format : mp4, gif ou webm')
    qualite = str(p.get('qualite') or 'normale')
    if moteur == 'manim':
        code = p.get('code')
        if not code and t['entrees']:
            with open(t['entrees'][0], encoding='utf8') as f: code = f.read()
        if not code: raise Erreur('manim : code attendu (une classe Scene)')
        ecrire(t, 'scene.py', code)
        scene = re.search(r'class\s+(\w+)\s*\(\s*\w*Scene\b', code)
        if not scene: raise Erreur('manim : aucune classe « class X(Scene) » dans le code')
        q = {'legere': '-ql', 'normale': '-qm', 'haute': '-qh'}.get(qualite, '-qm')
        ouvrier(t, MOTION, ['manim', 'render', q, '--media_dir', 'media', '--disable_caching', *(['--format', 'gif'] if fmt == 'gif' else []), 'scene.py', scene.group(1)], delai=3600)
        ouvrier(t, MOTION, ['sh', '-c', f'f=$(find media -type f \\( -name "*.mp4" -o -name "*.gif" \\) ! -path "*partial_movie_files*" | head -1); cp "$f" "sorties/{nom}.{"gif" if fmt == "gif" else "mp4"}"'])
        return
    if moteur != 'remotion': raise Erreur('moteur : remotion (titres, animations React) ou manim (explications scientifiques)')
    props = {k: p[k] for k in ('texte', 'sous_titre', 'couleur_fond', 'couleur_texte', 'couleur_accent', 'style') if p.get(k) is not None}
    duree_s = max(1.0, min(float(p.get('duree_s') or 4), 120.0))
    larg, haut = {'16:9': (1920, 1080), '9:16': (1080, 1920), '1:1': (1080, 1080), '4:5': (1080, 1350)}.get(str(p.get('cadre') or '16:9'), (1920, 1080))
    if qualite == 'legere': larg, haut = larg // 2, haut // 2
    code = p.get('code')
    if not code and t['entrees'] and t['entrees'][0].endswith(('.tsx', '.jsx')):
        with open(t['entrees'][0], encoding='utf8') as f: code = f.read()
    if code: ecrire(t, 'Composition.tsx', code)
    ecrire(t, 'props.json', json.dumps({**props, 'duree_s': duree_s, 'largeur': larg, 'hauteur': haut, 'fps': 30}))
    ouvrier(t, MOTION, ['node', '/remotion/rendre.mjs', '--travail', '.', '--sortie', f'sorties/{nom}.{fmt}', '--codec', {'mp4': 'h264', 'gif': 'gif', 'webm': 'vp8'}[fmt]], delai=3600)

def op_3d(t):
    p = t['params']; moteur = str(p.get('moteur') or 'build123d').lower(); nom = nom_sur(p.get('nom') or 'modele')
    code = p.get('code')
    if not code and t['entrees']:
        with open(t['entrees'][0], encoding='utf8') as f: code = f.read()
    if not code: raise Erreur('code attendu (script build123d, CadQuery, OpenSCAD ou Blender)')
    formats = [f for f in str(p.get('formats') or 'stl,step,glb').lower().replace(' ', '').split(',') if f in ('stl', 'step', 'glb', 'obj', '3mf', 'blend')]
    rendu = p.get('apercu', True) is not False
    if moteur in ('build123d', 'cadquery'):
        ecrire(t, 'modele.py', code)
        ouvrier(t, TROISD, ['/opt/cq/bin/python' if moteur == 'cadquery' else '/opt/b123d/bin/python', '/srv/cao.py', '--moteur', moteur, '--script', 'modele.py', '--nom', nom, '--formats', ','.join(formats) or 'stl'], delai=900)
    elif moteur == 'openscad':
        ecrire(t, 'modele.scad', code)
        ouvrier(t, TROISD, ['openscad', '-o', f'sorties/{nom}.stl', 'modele.scad'], delai=900)
        if '3mf' in formats: ouvrier(t, TROISD, ['openscad', '-o', f'sorties/{nom}.3mf', 'modele.scad'], delai=900)
    elif moteur == 'blender':
        ecrire(t, 'scene.py', code)
        ouvrier(t, TROISD, ['blender', '-b', '--factory-startup', '-noaudio', '--python-exit-code', '1', '-P', '/srv/blender_cadre.py', '--', '--script', 'scene.py', '--nom', nom, '--formats', ','.join(formats) or 'glb', '--rendu', '1' if rendu else '0', '--echantillons', str(int(p.get('echantillons', 32)))], delai=3600)
        return
    else:
        raise Erreur('moteur : build123d, cadquery, openscad ou blender')
    if rendu:
        ouvrier(t, TROISD, ['blender', '-b', '--factory-startup', '-noaudio', '--python-exit-code', '1', '-P', '/srv/apercu_stl.py', '--', f'sorties/{nom}.stl', f'sorties/{nom}-apercu.png'], delai=600)

OPS = {'pdf': (op_pdf, False), 'diagramme': (op_diagramme, False), 'video': (op_video, True), 'sous_titrer': (op_sous_titrer, True),
       'image': (op_image, False), 'animation': (op_animation, True), '3d': (op_3d, True)}

# ---------------------------------------------------------------- file des travaux
def de_nuit():
    h = datetime.now(TZ).hour
    d, f = NUIT
    return h >= d or h < f

def executer(t):
    fn, lourd = OPS[t['op']]
    try:
        if t.get('nuit'):
            t['etat'] = 'attente_nuit'
            while not de_nuit() and not t.get('annule'): time.sleep(60)
        if t.get('annule'): return
        if lourd:
            t['etat'] = 'file'
            LOURD.acquire()
        try:
            t['etat'] = 'en_cours'; t['debut'] = time.time()
            fn(t)
        finally:
            if lourd: LOURD.release()
        sorties = sorted(os.listdir(os.path.join(t['dossier'], 'sorties')))
        if not sorties: raise Erreur('aucun fichier produit')
        t['sorties'] = [{'nom': n, 'taille': os.path.getsize(os.path.join(t['dossier'], 'sorties', n))} for n in sorties]
        t['etat'] = 'fini'
    except subprocess.TimeoutExpired:
        t['etat'] = 'erreur'; t['erreur'] = 'délai dépassé'
    except Erreur as e:
        t['etat'] = 'erreur'; t['erreur'] = str(e)
    except Exception as e:
        t['etat'] = 'erreur'; t['erreur'] = f'{type(e).__name__} : {e}'
    finally:
        t['fin'] = time.time()
        # Les entrées ne restent pas : seules les sorties attendent que Jacquard les récupère.
        for e in t['entrees']:
            try: os.remove(e)
            except OSError: pass

def menage():
    while True:
        time.sleep(600)
        lim = time.time() - 6 * 3600
        with VERROU:
            for i, t in list(TRAVAUX.items()):
                if t.get('fin') and t['fin'] < lim:
                    shutil.rmtree(t['dossier'], ignore_errors=True); TRAVAUX.pop(i, None)
        d = os.path.join(TRAVAIL, '_depots')
        for n in os.listdir(d) if os.path.isdir(d) else []:
            q = os.path.join(d, n)
            if os.path.getmtime(q) < lim: shutil.rmtree(q, ignore_errors=True)

class H(BaseHTTPRequestHandler):
    server_version = 'atelier'
    def log_message(self, fmt, *a): pass
    def rep(self, code, obj):
        b = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code); self.send_header('content-type', 'application/json; charset=utf-8'); self.send_header('content-length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def autorise(self):
        if hmac.compare_digest(self.headers.get('x-atelier-jeton', ''), JETON): return True
        self.rep(403, {'error': 'jeton invalide'}); return False
    def do_GET(self):
        if self.path == '/sante':
            return self.rep(200, {'ok': True, 'quick_sync': vaapi(), 'travaux': sum(1 for t in TRAVAUX.values() if t['etat'] in ('file', 'en_cours', 'attente_nuit'))})
        if not self.autorise(): return
        m = re.fullmatch(r'/travaux/([0-9a-f]{32})(?:/sorties/([^/]+))?', self.path)
        t = TRAVAUX.get(m.group(1)) if m else None
        if not t: return self.rep(404, {'error': 'travail inconnu'})
        if not m.group(2):
            return self.rep(200, {k: t.get(k) for k in ('id', 'op', 'etat', 'sorties', 'erreur', 'journal', 'debut', 'fin')})
        n = nom_sur(urllib.request.unquote(m.group(2)))
        f = os.path.join(t['dossier'], 'sorties', n)
        if not os.path.isfile(f): return self.rep(404, {'error': 'sortie inconnue'})
        self.send_response(200); self.send_header('content-type', 'application/octet-stream'); self.send_header('content-length', str(os.path.getsize(f))); self.end_headers()
        with open(f, 'rb') as s: shutil.copyfileobj(s, self.wfile)
    def do_DELETE(self):
        if not self.autorise(): return
        m = re.fullmatch(r'/travaux/([0-9a-f]{32})', self.path)
        t = TRAVAUX.pop(m.group(1), None) if m else None
        if not t: return self.rep(404, {'error': 'travail inconnu'})
        t['annule'] = True
        if t['etat'] not in ('en_cours',): shutil.rmtree(t['dossier'], ignore_errors=True)
        self.rep(200, {'ok': True})
    def do_POST(self):
        if not self.autorise(): return
        n = int(self.headers.get('content-length') or 0)
        if self.path == '/fichiers':
            if n <= 0 or n > MAX_DEPOT: return self.rep(413, {'error': f'taille refusée (max {MAX_DEPOT // 1048576} Mo)'})
            i = uuid.uuid4().hex; d = os.path.join(TRAVAIL, '_depots', i); os.makedirs(d)
            nom = nom_sur(urllib.request.unquote(self.headers.get('x-nom', 'fichier')))
            with open(os.path.join(d, nom), 'wb') as f:
                reste = n
                while reste > 0:
                    c = self.rfile.read(min(1 << 20, reste))
                    if not c: break
                    f.write(c); reste -= len(c)
            return self.rep(201, {'id': i, 'nom': nom})
        if self.path == '/travaux':
            if n > 2_000_000: return self.rep(413, {'error': 'demande trop grosse'})
            try: b = json.loads(self.rfile.read(n) or b'{}')
            except Exception: return self.rep(400, {'error': 'JSON invalide'})
            op = b.get('op')
            if op not in OPS: return self.rep(400, {'error': f'opération inconnue : {op}'})
            i = uuid.uuid4().hex; d = os.path.join(TRAVAIL, i); os.makedirs(os.path.join(d, 'sorties'))
            entrees = []
            for e in (b.get('entrees') or [])[:50]:
                if not re.fullmatch(r'[0-9a-f]{32}', str(e)): return self.rep(400, {'error': 'entrée invalide'})
                src = os.path.join(TRAVAIL, '_depots', e)
                if not os.path.isdir(src) or not os.listdir(src): return self.rep(400, {'error': f'fichier déposé inconnu : {e}'})
                f = os.listdir(src)[0]; dst = os.path.join(d, 'entrees', f'{len(entrees):02d}-{f}')
                os.makedirs(os.path.dirname(dst), exist_ok=True); shutil.move(os.path.join(src, f), dst); shutil.rmtree(src, ignore_errors=True)
                entrees.append(dst)
            t = {'id': i, 'op': op, 'params': b.get('params') or {}, 'entrees': entrees, 'dossier': d, 'etat': 'file', 'nuit': bool(b.get('nuit')), 'journal': '', 'cree': time.time()}
            with VERROU: TRAVAUX[i] = t
            threading.Thread(target=executer, args=(t,), daemon=True).start()
            return self.rep(202, {'id': i, 'etat': t['etat']})
        self.rep(404, {'error': 'inconnu'})

if __name__ == '__main__':
    os.makedirs(os.path.join(TRAVAIL, '_depots'), exist_ok=True)
    threading.Thread(target=menage, daemon=True).start()
    print(f'atelier : passerelle prête sur {PORT} (Quick Sync : {vaapi()})', flush=True)
    ThreadingHTTPServer(('0.0.0.0', PORT), H).serve_forever()
