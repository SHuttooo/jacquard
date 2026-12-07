// Dossiers donnés à un projet (comme --add-dir de Claude Code) : ajout vérifié, refus des racines et des secrets,
// garde qui laisse lire/écrire dedans selon le droit donné, et refuse ailleurs. Instance isolée, aucun modèle appelé.
import { spawn, spawnSync } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-dossiers-'));
// Sous Windows, le dossier temporaire est dans AppData (refusé exprès) : on crée les dossiers d'essai à côté du dépôt.
const BASE = process.platform === 'win32' ? resolve(ROOT, '..') : tmpdir();
const ext = mkdtempSync(join(BASE, 'jacquard-dossier-donne-'));
const autre = mkdtempSync(join(BASE, 'jacquard-dossier-autre-'));
writeFileSync(join(ext, 'a.md'), 'x'); writeFileSync(join(autre, 'b.md'), 'x');
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7798' }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7798';
let cookie = '', ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, j: await r.json().catch(() => ({})) }; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const garde = (tool_name, tool_input, env) => spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name, tool_input, cwd: dir }), env: { ...process.env, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', ...env }, encoding: 'utf8' }).stdout;
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const p = (await f('/api/projects', { method: 'POST', body: { name: 'Essai dossiers', rediger: false } })).j.project;
  const r1 = await f(`/api/projects/${p.id}`, { method: 'PATCH', body: { dossiers: [{ chemin: ext, ecriture: false }] } });
  check('Ajout d\'un dossier existant (lecture)', r1.status === 200 && JSON.parse(r1.j.dossiers || '[]')[0]?.chemin === ext, JSON.stringify(r1));
  const r2 = await f(`/api/projects/${p.id}`, { method: 'PATCH', body: { dossiers: [{ chemin: '/' }] } });
  check('Racine du disque refusée', r2.status === 400, JSON.stringify(r2));
  const r3 = await f(`/api/projects/${p.id}`, { method: 'PATCH', body: { dossiers: [{ chemin: join(dir, 'pas-la') }] } });
  check('Dossier introuvable refusé', r3.status === 400, JSON.stringify(r3));
  const ssh = join(homedir(), '.ssh'); mkdirSync(ssh, { recursive: true });
  const r4 = await f(`/api/projects/${p.id}`, { method: 'PATCH', body: { dossiers: [{ chemin: ssh }] } });
  check('Dossier de secrets (.ssh) refusé', r4.status === 400, JSON.stringify(r4));
  const r5 = await f(`/api/projects/${p.id}`, { method: 'PATCH', body: { dossiers: [{ chemin: ext, ecriture: true, base: true }, { chemin: ext }] } });
  const l5 = JSON.parse(r5.j.dossiers || '[]');
  check('Doublon fusionné, un seul dossier de travail', r5.status === 200 && l5.length === 1 && l5[0].base && l5[0].ecriture, JSON.stringify(l5));
  const r6 = await f(`/api/projects/${p.id}`, { method: 'PATCH', body: { dossiers: [] } });
  check('Retrait : liste vide', r6.status === 200 && r6.j.dossiers === '[]', JSON.stringify(r6.j.dossiers));
  // Garde : avec le dossier en lecture seule, lire passe, écrire et lire un dossier non donné sont refusés.
  const envL = { JACQUARD_DIRS: dir, JACQUARD_READ_DIRS: ext };
  check('Garde : lecture dans le dossier donné', !/deny/.test(garde('Read', { file_path: join(ext, 'a.md') }, envL)));
  check('Garde : écriture refusée en lecture seule', /deny|ask/.test(garde('Write', { file_path: join(ext, 'n.md'), content: 'x' }, envL)));
  check('Garde : dossier non donné refusé', /deny|ask/.test(garde('Read', { file_path: join(autre, 'b.md') }, envL)));
  check('Garde : écriture permise si donnée en écriture', !/deny|ask/.test(garde('Write', { file_path: join(ext, 'n.md'), content: 'x' }, { JACQUARD_DIRS: [dir, ext].join(';') })));
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); await sleep(800); for (const d of [dir, ext, autre]) try { rmSync(d, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
