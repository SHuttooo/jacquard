// Skills : intégrées visibles, création par l’utilisateur (Jacquard et projet), validation, retrait sans effacement,
// dossiers donnés aux agents, et garde qui empêche un agent d'écrire une skill lui-même. Instance isolée, sans modèle.
import { spawn, spawnSync } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-skills-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7791', JACQUARD_GMAIL_DIR: join(dir, 'gmail') }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7791';
let cookie = '', ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, j: await r.json().catch(() => ({})) }; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const l0 = (await f('/api/competences')).j;
  check('Skills intégrées listées (dont candidature)', Array.isArray(l0) && l0.some(k => k.nom === 'candidature' && k.portee === 'integree' && !k.modifiable), JSON.stringify(l0).slice(0, 200));
  const court = await f('/api/competences/jacquard/ma-methode', { method: 'PUT', body: { description: 'trop court', corps: 'x' } });
  check('Description trop courte refusée', court.status === 400);
  const ok1 = await f('/api/competences/jacquard/ma-methode', { method: 'PUT', body: { description: 'À utiliser quand on prépare un compte rendu de réunion pour l’utilisateur.', corps: '1. Lire les notes\n2. Résumer' } });
  check('Skill créée pour tout Jacquard', ok1.status === 200 && ok1.j.nom === 'ma-methode', JSON.stringify(ok1));
  const p = (await f('/api/projects', { method: 'POST', body: { name: 'Essai skills', rediger: false } })).j.project;
  const ok2 = await f(`/api/competences/${encodeURIComponent('projet:' + p.id)}/methode-projet`, { method: 'PUT', body: { description: 'À utiliser pour toute tâche de ce projet de test, avant de commencer.', corps: 'Toujours relire le CONTEXTE.md.' } });
  check('Skill créée pour un projet', ok2.status === 200, JSON.stringify(ok2));
  const lp = (await f(`/api/competences?projet=${p.id}`)).j;
  check('Le projet voit intégrées + Jacquard + projet', ['integree', 'jacquard', `projet:${p.id}`].every(x => lp.some(k => k.portee === x)), JSON.stringify(lp.map(k => k.portee)));
  // Format standard .agents/skills (Codex, Antigravity, Claude Code) dans un dossier donné au projet : lu en lecture seule.
  {
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const depot = mkdtempSync(join(process.platform === 'win32' ? resolve(ROOT, '..') : tmpdir(), 'jacquard-depot-'));
    mkdirSync(join(depot, '.agents', 'skills', 'deployer'), { recursive: true });
    writeFileSync(join(depot, '.agents', 'skills', 'deployer', 'SKILL.md'), '---\nname: deployer\ndescription: À utiliser pour déployer ce dépôt sur le serveur de test.\n---\n\n1. npm test\n2. npm run deploy\n');
    await f(`/api/projects/${p.id}`, { method: 'PATCH', body: { dossiers: [{ chemin: depot, ecriture: false }] } });
    const ld = (await f(`/api/competences?projet=${p.id}`)).j;
    check('Skills du dépôt (.agents/skills) lues, en lecture seule', ld.some(k => k.nom === 'deployer' && k.portee === 'depot' && !k.modifiable), JSON.stringify(ld.filter(k => k.portee === 'depot')));
    rmSync(depot, { recursive: true, force: true });
  }
  const dl = await f('/api/competences/jacquard/ma-methode', { method: 'DELETE' });
  check('Retrait : plus listée, mise de côté (pas effacée)', dl.status === 200 && !(await f('/api/competences')).j.some(k => k.nom === 'ma-methode') && existsSync(join(dir, 'competences', 'retirees')) && readdirSync(join(dir, 'competences', 'retirees')).some(x => x.startsWith('ma-methode-')));
  // Un agent ne peut pas écrire une skill directement (dossier protégé) : il doit la proposer.
  const g = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: '/app/data/competences/skills/x/SKILL.md', content: 'x' }, cwd: dir }), env: { ...process.env, JACQUARD_DIRS: [dir, '/app'].join(';'), JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: 'turbo' }, encoding: 'utf8' }).stdout;
  check('Garde : un agent n’écrit pas une skill lui-même', /"deny"/.test(g), g.slice(0, 200));
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); await sleep(800); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
