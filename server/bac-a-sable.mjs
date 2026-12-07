#!/usr/bin/env node
// Bac à sable de Jacquard : tourne dans un conteneur À PART, sans les connexions de l’utilisateur (pas de /home/node du
// conteneur principal), sans Internet (réseau interne Docker), sans droits, avec seulement les dossiers des projets.
// Il exécute une commande (node, npm, python, tests…) dans le dossier d'un projet et rend la sortie.
// Appelé uniquement par le serveur Jacquard, avec un jeton partagé (variable BAC_JETON).
import http from 'node:http';
import { spawn } from 'node:child_process';
import { resolve, relative, isAbsolute } from 'node:path';
import { existsSync, realpathSync, mkdirSync } from 'node:fs';

const PORT = Number(process.env.BAC_PORT || 7790);
const JETON = process.env.BAC_JETON || '';
const RACINE = resolve(process.env.BAC_RACINE || '/projets');
if (!JETON || JETON.length < 24) { console.error('BAC_JETON manquant'); process.exit(1); }

const dedans = p => { let a = p; try { a = realpathSync(p); } catch {} const r = relative(RACINE, a); return r !== '' && !r.startsWith('..') && !isAbsolute(r); };

process.on('uncaughtException', e => console.error('bac à sable :', e.message));
http.createServer((req, res) => {
  const fin = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.method === 'GET' && req.url === '/sante') return fin(200, { ok: true });
  if (req.method !== 'POST' || req.url !== '/executer') return fin(404, { error: 'inconnu' });
  if (req.headers['x-bac-jeton'] !== JETON) return fin(403, { error: 'jeton invalide' });
  let body = '';
  req.on('data', c => { body += c; if (body.length > 100000) req.destroy(); });
  req.on('end', () => {
    let b; try { b = JSON.parse(body); } catch { return fin(400, { error: 'JSON invalide' }); }
    const cwd = resolve(RACINE, String(b.projet || ''), String(b.dossier || '.'));
    if (!dedans(cwd) || !existsSync(cwd)) return fin(400, { error: 'dossier hors des projets' });
    const cmd = String(b.commande || '');
    if (!cmd.trim()) return fin(400, { error: 'commande vide' });
    const delai = Math.min(Math.max(Number(b.delai_s) || 120, 5), 900) * 1000;
    const t0 = Date.now();
    if (cmd.includes(String.fromCharCode(0))) return fin(400, { error: 'commande invalide (caractère nul)' });
    try { mkdirSync('/tmp/bac-home', { recursive: true }); } catch {}
    let c;
    try { c = spawn('sh', ['-c', cmd], { cwd, env: { PATH: process.env.PATH, HOME: '/tmp/bac-home', LANG: 'C.UTF-8', CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true }); }
    catch (e) { return fin(400, { error: e.message }); }
    c.on('error', e => fin(500, { error: e.message }));
    let out = '', err = '';
    const borne = s => s.length > 60000 ? s.slice(0, 20000) + '\n…\n' + s.slice(-40000) : s;
    c.stdout.on('data', d => { out = borne(out + d); });
    c.stderr.on('data', d => { err = borne(err + d); });
    const minuteur = setTimeout(() => { try { process.kill(-c.pid, 'SIGKILL'); } catch {} }, delai);
    c.on('close', (code, signal) => { clearTimeout(minuteur); fin(200, { code, signal, duree_ms: Date.now() - t0, sortie: out, erreurs: err, hors_delai: Date.now() - t0 >= delai }); });
  });
}).on('clientError', (e, sock) => sock.destroy()).listen(PORT, '0.0.0.0', () => console.log(`bac à sable prêt sur ${PORT}`));
