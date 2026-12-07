#!/usr/bin/env python3
"""API de l'atelier « documents » de Jacquard (bibliothèque standard seulement).

Octets en entrée, octets en sortie : l'atelier ne lit ni n'écrit aucun dossier de l’utilisateur (aucun montage). Chaque travail
se fait dans un dossier temporaire jetable (tmpfs), supprimé à la fin. Pas d'Internet (réseau interne).

  GET  /sante                                   → versions des outils
  POST /convertir?de=md&vers=docx[&principal=x] → fichier converti (corps = fichier, ou zip si de=zip : principal = nom
                                                   du fichier à convertir dans le zip, les autres sont ses images)
  POST /relire?de=pdf                           → Markdown (MarkItDown ; docx/odt par Pandoc)
  POST /apercu?de=docx[&page=1]                 → PNG de la page (LibreOffice → PDF → poppler) : la vérification visuelle

Choix de l'outil selon le couple de formats (en-tête X-Outil de la réponse) :
  md/markdown/diapos → docx, odt, pptx, html, epub : Pandoc (+ modèles de référence /modeles)
  md → pdf : Pandoc → Typst ; typ → pdf : Typst
  docx/odt/rtf/html → md : Pandoc ; pdf/pptx/xlsx → md : MarkItDown
  Office / ODF / anciens formats (doc, xls, ppt) ↔ entre eux et → pdf : LibreOffice sans écran
"""
import io, json, os, re, shutil, subprocess, tempfile, threading, zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

MAX = 60 * 1024 * 1024
DELAI = 180
JETONS = threading.BoundedSemaphore(int(os.environ.get('ATELIER_TRAVAUX', '2')))
EXT = re.compile(r'^[a-z0-9]{1,8}$')
OFFICE = {'doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx', 'ods', 'csv', 'ppt', 'pptx', 'odp', 'html'}
FILTRES = {'pdf': 'pdf', 'docx': 'docx:MS Word 2007 XML', 'odt': 'odt', 'xlsx': 'xlsx:Calc MS Excel 2007 XML', 'ods': 'ods',
           'pptx': 'pptx:Impress MS PowerPoint 2007 XML', 'odp': 'odp', 'csv': 'csv:Text - txt - csv (StarCalc):59,34,76,1', 'html': 'html', 'rtf': 'rtf'}
PANDOC_IN = {'md': 'markdown', 'markdown': 'markdown', 'diapos': 'markdown', 'docx': 'docx', 'odt': 'odt', 'html': 'html', 'rtf': 'rtf', 'epub': 'epub', 'typ': 'typst', 'tex': 'latex'}
PANDOC_OUT = {'docx': 'docx', 'odt': 'odt', 'pptx': 'pptx', 'html': 'html5', 'epub': 'epub3', 'md': 'gfm', 'typ': 'typst'}


class Erreur(Exception):
    pass


def lancer(cmd, dossier, delai=DELAI):
    try:
        r = subprocess.run(cmd, cwd=dossier, capture_output=True, timeout=delai, env={**os.environ, 'HOME': dossier})
    except subprocess.TimeoutExpired:
        raise Erreur(f'{cmd[0]} : trop long (plus de {delai} s)')
    if r.returncode != 0:
        raise Erreur(f'{cmd[0]} : ' + (r.stderr or r.stdout).decode('utf8', 'replace')[-1500:])
    return r.stdout


def soffice(src, vers, dossier):
    sortie = os.path.join(dossier, 'sortie')
    os.makedirs(sortie, exist_ok=True)
    lancer(['soffice', f'-env:UserInstallation=file://{dossier}/profil', '--headless', '--norestore', '--nolockcheck',
            '--convert-to', FILTRES.get(vers, vers), '--outdir', sortie, src], dossier)
    fichiers = [f for f in os.listdir(sortie) if f.lower().endswith('.' + vers)]
    if not fichiers:
        raise Erreur(f'LibreOffice n’a rien produit pour {vers}')
    return os.path.join(sortie, fichiers[0])


def preparer(corps, de, principal, dossier):
    """Écrit l'entrée dans le dossier de travail ; un zip apporte le fichier principal et ses images."""
    if de == 'zip':
        try:
            z = zipfile.ZipFile(io.BytesIO(corps))
        except zipfile.BadZipFile:
            raise Erreur('zip illisible')
        total = 0
        for i in z.infolist():
            nom = os.path.normpath(i.filename)
            if nom.startswith('..') or os.path.isabs(nom) or i.is_dir():
                continue
            total += i.file_size
            if total > MAX * 3:
                raise Erreur('zip trop gros une fois décompressé')
            cible = os.path.join(dossier, 'entree', nom)
            os.makedirs(os.path.dirname(cible), exist_ok=True)
            with z.open(i) as f, open(cible, 'wb') as o:
                shutil.copyfileobj(f, o)
        src = os.path.join(dossier, 'entree', os.path.normpath(principal or ''))
        if not principal or not os.path.isfile(src) or not os.path.realpath(src).startswith(os.path.join(dossier, 'entree') + os.sep):
            raise Erreur('principal : nom du fichier à convertir dans le zip')
        return src, (principal.rsplit('.', 1)[-1].lower() if '.' in principal else '')
    os.makedirs(os.path.join(dossier, 'entree'), exist_ok=True)
    src = os.path.join(dossier, 'entree', f'document.{de}')
    with open(src, 'wb') as f:
        f.write(corps)
    return src, de


def relire(corps, de):
    with tempfile.TemporaryDirectory(dir='/tmp') as d:
        src, de = preparer(corps, de, None, d)
        if de in ('docx', 'odt', 'rtf', 'html', 'epub'):
            return lancer(['pandoc', src, '-f', PANDOC_IN.get(de, de), '-t', 'gfm', '--wrap=none'], d), 'pandoc'
        if de in ('doc', 'ppt', 'xls', 'odp', 'ods'):
            src = soffice(src, {'doc': 'docx', 'ppt': 'pptx', 'xls': 'xlsx', 'odp': 'pptx', 'ods': 'xlsx'}[de], d)
        return lancer(['/opt/mid/bin/markitdown', src], d), 'markitdown'


def versions():
    v = {}
    for nom, cmd in (('pandoc', ['pandoc', '--version']), ('typst', ['typst', '--version']), ('libreoffice', ['soffice', '--version']), ('markitdown', ['/opt/mid/bin/pip', 'show', 'markitdown']), ('latex', ['pdflatex', '--version'])):
        try:
            t = subprocess.run(cmd, capture_output=True, timeout=30).stdout.decode()
            m = re.search(r'(?:Version:\s*|^\S+\s+)([\d.]+)', t, re.M)
            v[nom] = m.group(1) if m else t.split('\n')[0][:60]
        except Exception as e:  # noqa
            v[nom] = f'absent ({e})'
    return v


VERSIONS = None


class Gestion(BaseHTTPRequestHandler):
    server_version = 'atelier-documents/1'

    def log_message(self, f, *a):
        print('%s %s' % (self.address_string(), f % a), flush=True)

    def repondre(self, code, corps, type_='application/json', extra=None):
        b = corps if isinstance(corps, bytes) else json.dumps(corps, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('content-type', type_)
        self.send_header('content-length', str(len(b)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        global VERSIONS
        if urlparse(self.path).path == '/sante':
            VERSIONS = VERSIONS or versions()
            return self.repondre(200, {'ok': True, 'outils': VERSIONS})
        self.repondre(404, {'erreur': 'inconnu'})

    def do_POST(self):
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        n = int(self.headers.get('content-length') or 0)
        if n <= 0 or n > MAX:
            return self.repondre(413, {'erreur': f'fichier absent ou trop gros ({MAX // 1048576} Mo au plus)'})
        corps = self.rfile.read(n)
        de, vers = q.get('de', '').lower(), q.get('vers', '').lower()
        if not EXT.match(de) or (u.path == '/convertir' and not EXT.match(vers)):
            return self.repondre(400, {'erreur': 'de / vers : extensions attendues (ex. de=md&vers=docx)'})
        if not JETONS.acquire(timeout=DELAI):
            return self.repondre(503, {'erreur': 'atelier occupé'})
        try:
            if u.path == '/convertir':
                with tempfile.TemporaryDirectory(dir='/tmp') as d:
                    # On garde la main sur le dossier de travail pour lire le résultat avant le nettoyage.
                    chemin, outil = _convertir_dans(corps, de, vers, q.get('principal'), q, d)
                    with open(chemin, 'rb') as f:
                        b = f.read()
                return self.repondre(200, b, 'application/octet-stream', {'x-outil': outil})
            if u.path == '/relire':
                t, outil = relire(corps, de)
                return self.repondre(200, t, 'text/markdown; charset=utf-8', {'x-outil': outil})
            if u.path == '/apercu':
                with tempfile.TemporaryDirectory(dir='/tmp') as d:
                    src, de2 = preparer(corps, de, None, d)
                    pdf = src if de2 == 'pdf' else _convertir_dans(corps, de, 'pdf', None, q, d)[0]
                    page = max(1, int(q.get('page', '1') or 1))
                    pages = re.search(rb'Pages:\s+(\d+)', lancer(['pdfinfo', pdf], d, 30))
                    png = lancer(['pdftoppm', '-f', str(page), '-l', str(page), '-png', '-r', q.get('dpi', '80') if q.get('dpi', '80').isdigit() else '80', '-singlefile', pdf], d, 60)
                return self.repondre(200, png, 'image/png', {'x-pages': pages.group(1).decode() if pages else '0'})
            self.repondre(404, {'erreur': 'inconnu'})
        except Erreur as e:
            self.repondre(422, {'erreur': str(e)})
        except Exception as e:  # noqa
            self.repondre(500, {'erreur': f'{type(e).__name__} : {e}'[:500]})
        finally:
            JETONS.release()


def _convertir_dans(corps, de, vers, principal, options, dossier):
    """Comme convertir(), mais le résultat est copié dans `dossier` (encore vivant chez l'appelant)."""
    chemin_tmp = None
    with tempfile.TemporaryDirectory(dir='/tmp') as d:
        src, de2 = preparer(corps, de, principal, d)
        if principal and principal.lower().endswith('.diapos.md'):
            de2 = 'diapos'
        chemin, outil = _route(src, de2, vers, d, options)
        chemin_tmp = os.path.join(dossier, 'resultat.' + vers)
        shutil.copyfile(chemin, chemin_tmp)
    return chemin_tmp, outil


def _route(src, de, vers, d, options):
    base = os.path.dirname(src)
    out = os.path.join(d, f'resultat.{vers}')
    lang = options.get('langue', 'fr-FR')
    if de in PANDOC_IN and vers in PANDOC_OUT and de not in ('rtf',) and not (de in ('docx', 'odt') and vers in ('docx', 'odt', 'pptx')):
        cmd = ['pandoc', src, '-f', PANDOC_IN[de], '-t', PANDOC_OUT[vers], '-o', out, '--resource-path', base, '-M', f'lang={lang}']
        if vers == 'docx':
            cmd += ['--reference-doc', '/modeles/reference.docx']
        if vers == 'pptx':
            cmd += ['--reference-doc', '/modeles/reference.pptx', '--slide-level', '1']
        if vers == 'html':
            cmd += ['--embed-resources', '--standalone']
        if vers == 'md':
            cmd += ['--wrap=none', '--extract-media', os.path.join(d, 'media')]
        lancer(cmd, base)
        return out, 'pandoc'
    if vers == 'pdf' and de == 'tex':
        # LaTeX (01/12/2026) : latexmk + pdflatex (ou xelatex si le document charge fontspec), jamais de shell-escape,
        # en mode non interactif ; le journal d'erreur est rendu tel quel (dernières lignes) pour que l'agent corrige.
        moteur = '-xelatex' if re.search(rb'\\usepackage(\[[^\]]*\])?\{fontspec\}', open(src, 'rb').read()) else '-pdf'
        nom = os.path.splitext(os.path.basename(src))[0]
        try:
            lancer(['latexmk', moteur, '-interaction=nonstopmode', '-halt-on-error', '-file-line-error', '-no-shell-escape',
                    f'-outdir={d}/sortie-tex', os.path.basename(src)], base, 170)
        except Erreur as e:
            journal = os.path.join(d, 'sortie-tex', nom + '.log')
            extrait = ''
            if os.path.isfile(journal):
                lignes = open(journal, encoding='utf8', errors='replace').read().splitlines()
                erreurs = [l for l in lignes if l.startswith('!') or re.match(r'^\S+\.tex:\d+:', l)]
                extrait = '\n'.join(erreurs[:12]) or '\n'.join(lignes[-25:])
            raise Erreur(f'LaTeX : {extrait or str(e)[-1200:]}')
        return os.path.join(d, 'sortie-tex', nom + '.pdf'), 'latex'
    if vers == 'pdf' and de in ('md', 'markdown', 'typ'):
        typ = src if de == 'typ' else os.path.join(base, 'document-jacquard.typ')
        if de != 'typ':
            lancer(['pandoc', src, '-f', 'markdown', '-t', 'typst', '-s', '-o', typ, '--resource-path', base,
                    '-V', 'papersize=a4', '-V', 'mainfont=Carlito', '-V', 'fontsize=11pt', '-M', f'lang={lang[:2]}'], base)
        lancer(['typst', 'compile', '--root', base, '--font-path', '/usr/share/fonts', typ, out], base)
        return out, ('pandoc+typst' if de != 'typ' else 'typst')
    if vers == 'pdf' and de == 'diapos':
        pptx = os.path.join(d, 'diapos.pptx')
        lancer(['pandoc', src, '-f', 'markdown', '-t', 'pptx', '-o', pptx, '--resource-path', base, '--reference-doc', '/modeles/reference.pptx', '--slide-level', '1'], base)
        return soffice(pptx, 'pdf', d), 'pandoc+libreoffice'
    if de in OFFICE and vers in FILTRES:
        return soffice(src, vers, d), 'libreoffice'
    raise Erreur(f'conversion {de} → {vers} non prise en charge')


if __name__ == '__main__':
    print('atelier-documents : écoute sur 0.0.0.0:7800', flush=True)
    ThreadingHTTPServer(('0.0.0.0', 7800), Gestion).serve_forever()
