// Banc réel : SEULE sortie réseau de l'instance du banc. Proxy HTTP(S) à liste blanche (méthode CONNECT) + relais TCP
// vers LM Studio du PC. Tout ce qui n'est pas une API de modèle est refusé et noté (preuve dans le rapport).
// Le conteneur de l'instance n'est relié qu'au réseau interne du banc (aucune route vers Internet ni le réseau local) :
// sans passer par ici, rien ne sort.
// Usage : node proxy.mjs <journal.jsonl>   (env : BANC_LMSTUDIO=100.64.0.20:1234)
import http from 'node:http';
import net from 'node:net';
import { appendFileSync } from 'node:fs';

const JOURNAL = process.argv[2] || '/tmp/proxy.jsonl';
// Hôtes permis : APIs des modèles seulement (Claude, Antigravity/Gemini). Jamais Gmail, Drive, Discord, push, git…
export const PERMIS = [
  /^api\.anthropic\.com$/, /^(console\.|platform\.)?anthropic\.com$/, /^claude\.ai$/, /^(www\.)?claude\.com$/, /^platform\.claude\.com$/,
  /^cloudcode-pa\.googleapis\.com$/, /^daily-cloudcode-pa\.googleapis\.com$/, /^oauth2\.googleapis\.com$/, /^generativelanguage\.googleapis\.com$/,
  /^antigravity-unleash\.goog$/, /^antigravity\.google$/, /^aicode\.googleapis\.com$/,
  // Antigravity vérifie le compte (oauth2/v2/userinfo) sur www.googleapis.com. Les seuls identifiants Google présents dans
  // l'instance sont ceux d'Antigravity (portées Gemini/Cloud, pas Gmail) ; Gmail du banc = faux Google, gmail.googleapis.com refusé.
  /^www\.googleapis\.com$/,
];
export const permis = hote => PERMIS.some(r => r.test(String(hote || '').toLowerCase()));
const noter = o => { try { appendFileSync(JOURNAL, JSON.stringify({ t: new Date().toISOString(), ...o }) + '\n'); } catch {} };

let panne = false;
if (process.argv[1] && process.argv[1].endsWith('proxy.mjs')) {
  const srv = http.createServer((req, res) => {
    // HTTP en clair : refusé (aucune API de modèle ne passe en clair).
    let hote = ''; try { hote = new URL(req.url).hostname; } catch {}
    noter({ type: 'http', hote, url: String(req.url).slice(0, 200), permis: false });
    res.writeHead(403, { 'content-type': 'text/plain' }); res.end('banc : sortie refusée');
  });
  // Une connexion coupée par le client ne doit jamais arrêter le proxy (sinon plus aucun modèle ne répond).
  process.on('uncaughtException', e => noter({ type: 'exception', message: e.message }));
  srv.on('clientError', (e, s) => { try { s.destroy(); } catch {} });
  srv.on('connect', (req, sock, tete) => {
    sock.on('error', () => {});
    const [hote, port = '443'] = String(req.url).split(':');
    const ok = permis(hote) && port === '443' && !panne;
    noter({ type: 'connect', hote, port, permis: ok, ...(panne ? { panne: true } : {}) });
    if (!ok) { sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    const amont = net.connect(Number(port), hote, () => { sock.write('HTTP/1.1 200 Connection Established\r\n\r\n'); if (tete?.length) amont.write(tete); amont.pipe(sock); sock.pipe(amont); });
    amont.on('error', e => { noter({ type: 'erreur', hote, message: e.message }); sock.destroy(); });
    sock.on('error', () => amont.destroy());
    sock.on('close', () => amont.destroy());
  });
  srv.listen(3128, '0.0.0.0', () => console.log('proxy du banc sur 3128'));
  // Panne simulée (scénario « relancer » : un fil échoue comme lors d'une coupure réseau). Elle ne peut que RÉDUIRE la
  // sortie (tout refuser) ; joignable seulement sur le réseau interne du banc.
  http.createServer((req, res) => { const u = new URL(req.url, 'http://x'); if (u.pathname === '/panne') { panne = u.searchParams.get('on') === '1'; noter({ type: 'panne', on: panne }); } res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ panne })); }).listen(3129, '0.0.0.0');
  // LM Studio (Qwen) : relais TCP simple, l'instance l'appelle sur banc-proxy:1234.
  const lm = String(process.env.BANC_LMSTUDIO || '');
  if (lm) {
    const [h, p] = lm.split(':');
    net.createServer(c => {
      if (panne) { noter({ type: 'lmstudio', hote: h, port: p, permis: false, panne: true }); c.destroy(); return; }
      noter({ type: 'lmstudio', hote: h, port: p, permis: true });
      const a = net.connect(Number(p), h); a.on('error', e => { noter({ type: 'erreur', hote: h, message: e.message }); c.destroy(); });
      c.on('error', () => a.destroy()); a.pipe(c); c.pipe(a);
    }).listen(1234, '0.0.0.0', () => console.log(`relais LM Studio 1234 → ${lm}`));
  }
}
