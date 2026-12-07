#!/usr/bin/env python3
"""Ouvrier de l'atelier (motion, 3D) : exécute UNE commande composée par la passerelle, dans le dossier d'un travail.

Réseau : atelier_interne seulement (ni Internet, ni Jacquard, ni le bac à sable des agents). Jeton exigé.
Le serveur tourne en root uniquement pour lancer chaque commande sous l'utilisateur « atelier » (uid 1000) avec un
environnement minimal : le code écrit par un agent (scène Manim, composition Remotion, script Blender ou CAO) ne voit
ni le jeton, ni les autres processus. Seuls les programmes listés dans PERMIS peuvent être lancés.
"""
import hmac, json, os, re, signal, subprocess
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

PORT = int(os.environ.get('OUVRIER_PORT', '8791'))
JETON = os.environ.get('ATELIER_JETON_OUVRIER', '')
TRAVAIL = '/travail'
PERMIS = set(os.environ.get('OUVRIER_PERMIS', 'manim,node,sh,python3,blender,openscad').split(','))
UID = int(os.environ.get('OUVRIER_UID', '1000'))
if len(JETON) < 24: raise SystemExit('ATELIER_JETON_OUVRIER manquant')
os.environ.pop('ATELIER_JETON_OUVRIER', None)
try: os.chown(TRAVAIL, UID, UID)   # volume partagé : écrit par l'utilisateur atelier (passerelle et commandes)
except OSError: pass

def abaisser():
    os.setsid()
    if os.getuid() == 0:
        os.setgroups([]); os.setgid(UID); os.setuid(UID)

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def rep(self, code, o):
        b = json.dumps(o, ensure_ascii=False).encode()
        self.send_response(code); self.send_header('content-type', 'application/json'); self.send_header('content-length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        if self.path == '/sante': return self.rep(200, {'ok': True})
        self.rep(404, {'error': 'inconnu'})
    def do_POST(self):
        if not hmac.compare_digest(self.headers.get('x-ouvrier-jeton', ''), JETON): return self.rep(403, {'error': 'jeton invalide'})
        if self.path != '/executer': return self.rep(404, {'error': 'inconnu'})
        try: b = json.loads(self.rfile.read(int(self.headers.get('content-length') or 0)) or b'{}')
        except Exception: return self.rep(400, {'error': 'JSON invalide'})
        argv = [str(a) for a in b.get('argv') or []]
        if not argv or argv[0] not in PERMIS: return self.rep(400, {'error': f'programme non permis : {argv[:1]}'})
        if not re.fullmatch(r'[0-9a-f]{32}', str(b.get('travail', ''))): return self.rep(400, {'error': 'travail invalide'})
        cwd = os.path.join(TRAVAIL, b['travail'])
        if not os.path.isdir(cwd): return self.rep(400, {'error': 'dossier du travail absent'})
        delai = max(5, min(int(b.get('delai_s') or 900), 4 * 3600))
        env = {'PATH': os.environ.get('PATH', '/usr/local/bin:/usr/bin:/bin'), 'HOME': '/tmp/atelier', 'LANG': 'C.UTF-8', 'OMP_NUM_THREADS': '4',
               'PYTHONDONTWRITEBYTECODE': '1', 'REMOTION_DISABLE_TELEMETRY': '1', 'NODE_OPTIONS': '--max-old-space-size=1536'}
        os.makedirs('/tmp/atelier', exist_ok=True)
        try: os.chown('/tmp/atelier', UID, UID)
        except OSError: pass
        try:
            p = subprocess.Popen(argv, cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, preexec_fn=abaisser)
            try:
                out, err = p.communicate(timeout=delai)
            except subprocess.TimeoutExpired:
                os.killpg(p.pid, signal.SIGKILL); out, err = p.communicate()
                return self.rep(200, {'code': -9, 'sortie': out[-4000:], 'erreurs': (err[-4000:] + '\ndélai dépassé')})
        except FileNotFoundError as e:
            return self.rep(400, {'error': str(e)})
        self.rep(200, {'code': p.returncode, 'sortie': out[-6000:], 'erreurs': err[-6000:]})

print(f'ouvrier prêt sur {PORT} ({", ".join(sorted(PERMIS))})', flush=True)
ThreadingHTTPServer(('0.0.0.0', PORT), H).serve_forever()
