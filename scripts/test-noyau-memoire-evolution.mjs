// Noyau « mémoire + évolution » (01/12/2026, audit Évolution E2, E3, E4) : vérifie les trois changements du noyau.
//   E2 : service jacquard plafonné à 3 fils processeur (docker-compose.yml, cpus: 3).
//   E3 : config/tests-connus.yaml dans la liste « noyau » de protege.yaml (un lot ne s'y ajoute plus un test rouge).
//   E4 : maj.sh › sante_ok interroge /api/sante/profonde, repli sur /api/sante si la route n'existe pas (404) ; 240 s.
// La fonction sante_ok est extraite de maj.sh et jouée contre un faux serveur (docker remplacé par une fonction).
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import http from 'node:http';
import YAML from 'yaml';
import { motifsNoyau, separerNoyau } from '../server/mises-a-jour.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 400)}` : ''); } };
const ROOT = join(import.meta.dirname, '..');
const lire = f => readFileSync(join(ROOT, f), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-noyau-me-'));
try {
  // E2
  const compose = YAML.parse(lire('deploy/nas/docker-compose.yml'));
  vrai(Number(compose.services.jacquard.cpus) === 3 && compose.services.jacquard.mem_limit === '6g', 'docker-compose : jacquard plafonné à 3 fils processeur (mémoire inchangée)', JSON.stringify(compose.services.jacquard.cpus));
  // E3
  const motifs = motifsNoyau(lire('config/protege.yaml'));
  vrai(separerNoyau(['config/tests-connus.yaml', 'server/carnet.mjs'], motifs).noyau.join() === 'config/tests-connus.yaml', 'config/tests-connus.yaml est dans le noyau, le reste non');
  vrai(['server/garde.mjs', 'config/regles.yaml', 'deploy/nas/maj.sh'].every(f => separerNoyau([f], motifs).noyau.length === 1), 'noyau d’avant toujours là');
  // E4
  const maj = lire('deploy/nas/maj.sh');
  vrai(!/sante_ok 180/.test(maj) && (maj.match(/sante_ok 240/g) || []).length === 3, 'délai de santé 240 s aux trois contrôles (reconstruction, redémarrage auto, retour arrière)');
  const fn = maj.match(/^sante_ok\(\) \{[\s\S]*?^\}/m)?.[0];
  vrai(!!fn && /\/api\/sante\/profonde|b\+'\/profonde'/.test(fn), 'sante_ok interroge /api/sante/profonde');
  // Faux serveur : mode = 'profonde_ok' | 'profonde_ko' | 'ancienne' (404 sur /profonde, 200 sur /api/sante).
  let mode = 'profonde_ok';
  const srv = http.createServer((q, r) => {
    if (q.url === '/api/sante/profonde') { if (mode === 'ancienne') { r.writeHead(404); return r.end('{}'); } r.writeHead(mode === 'profonde_ok' ? 200 : 503); return r.end('{}'); }
    if (q.url === '/api/sante') { r.writeHead(200); return r.end('{"ok":true}'); }
    r.writeHead(404); r.end();
  });
  await new Promise(ok_ => srv.listen(0, '127.0.0.1', ok_));
  const port = srv.address().port;
  const script = join(dir, 's.sh');
  writeFileSync(script, `docker() { shift 2; "$@"; }\n${fn}\nif sante_ok "$1"; then echo SAIN; else echo KO; fi\n`);
  const jouer = (m, s) => { mode = m; return new Promise(res => { const c = spawn('sh', [script, String(s)], { env: { ...process.env, SANTE_PORT: String(port) } }); let o = ''; c.stdout.on('data', d => { o += d; }); c.on('close', () => res(o.trim())); }); };
  vrai(await jouer('profonde_ok', 5) === 'SAIN', 'santé profonde ok → sain');
  vrai(await jouer('profonde_ko', 4) === 'KO', 'santé profonde ko (503) → pas sain, même si /api/sante répond');
  vrai(await jouer('ancienne', 5) === 'SAIN', 'ancienne version sans la route (404) → repli sur /api/sante');
  srv.close();
  vrai(spawnSync('sh', ['-n', join(ROOT, 'deploy', 'nas', 'maj.sh')]).status === 0, 'maj.sh : syntaxe sh valide');
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { rmSync(dir, { recursive: true, force: true }); }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
