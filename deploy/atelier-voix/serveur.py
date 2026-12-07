#!/usr/bin/env python3
"""API de l'atelier « voix » de Jacquard (Piper, bibliothèque standard + piper-tts).

Texte en entrée, WAV en sortie ; aucun fichier de l’utilisateur, aucun réseau.
  GET  /sante                                → voix disponibles
  POST /parler?voix=upmc&locuteur=0&vitesse=1.0  (corps = texte UTF-8, 6000 caractères au plus) → audio/wav
Les modèles sont chargés une fois et gardés en mémoire (une à trois voix, ~60 Mo chacune).
"""
import io, json, os, threading, wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
from piper import PiperVoice
from piper.config import SynthesisConfig

DOSSIER = '/voix'
VOIX = {'upmc': 'fr_FR-upmc-medium', 'siwis': 'fr_FR-siwis-medium', 'tom': 'fr_FR-tom-medium'}
MAX = 6000
CHARGEES = {}
VERROU = threading.Lock()
JETONS = threading.BoundedSemaphore(int(os.environ.get('VOIX_TRAVAUX', '2')))


def voix(nom):
    with VERROU:
        if nom not in CHARGEES:
            CHARGEES[nom] = PiperVoice.load(os.path.join(DOSSIER, VOIX[nom] + '.onnx'))
        return CHARGEES[nom]


def parler(texte, nom, locuteur, vitesse):
    v = voix(nom)
    cfg = SynthesisConfig(speaker_id=locuteur if v.config.num_speakers > 1 else None, length_scale=1.0 / max(0.5, min(2.0, vitesse)))
    tampon = io.BytesIO()
    with wave.open(tampon, 'wb') as w:
        v.synthesize_wav(texte, w, syn_config=cfg)
    return tampon.getvalue()


class Gestion(BaseHTTPRequestHandler):
    def log_message(self, f, *a):
        pass

    def repondre(self, code, corps, type_='application/json'):
        b = corps if isinstance(corps, (bytes, bytearray)) else json.dumps(corps, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('content-type', type_)
        self.send_header('content-length', str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        if urlparse(self.path).path == '/sante':
            dispo = {k: os.path.exists(os.path.join(DOSSIER, v + '.onnx')) for k, v in VOIX.items()}
            return self.repondre(200, {'ok': all(dispo.values()), 'voix': dispo})
        self.repondre(404, {'erreur': 'inconnu'})

    def do_POST(self):
        u = urlparse(self.path)
        if u.path != '/parler':
            return self.repondre(404, {'erreur': 'inconnu'})
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        n = int(self.headers.get('content-length') or 0)
        if n <= 0 or n > MAX * 4:
            return self.repondre(413, {'erreur': f'texte absent ou trop long ({MAX} caractères au plus)'})
        texte = self.rfile.read(n).decode('utf-8', 'replace').strip()[:MAX]
        nom = q.get('voix', 'upmc')
        if nom not in VOIX:
            return self.repondre(400, {'erreur': f'voix : {", ".join(VOIX)}'})
        try:
            locuteur = max(0, min(1, int(q.get('locuteur', '0'))))
            vitesse = float(q.get('vitesse', '1.0'))
        except ValueError:
            return self.repondre(400, {'erreur': 'locuteur (0 ou 1) et vitesse (0.5 à 2) numériques'})
        if not texte:
            return self.repondre(400, {'erreur': 'texte vide'})
        if not JETONS.acquire(timeout=120):
            return self.repondre(503, {'erreur': 'atelier voix occupé'})
        try:
            return self.repondre(200, parler(texte, nom, locuteur, vitesse), 'audio/wav')
        except Exception as e:  # noqa
            return self.repondre(500, {'erreur': f'{type(e).__name__} : {e}'[:400]})
        finally:
            JETONS.release()


if __name__ == '__main__':
    print('atelier-voix : écoute sur 0.0.0.0:7801', flush=True)
    ThreadingHTTPServer(('0.0.0.0', 7801), Gestion).serve_forever()
