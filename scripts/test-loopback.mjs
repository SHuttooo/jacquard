// Faille « loopback » (29/11/2026) : sur le NAS / en conteneur, une requête sur 127.0.0.1 sans en-tête de proxy était
// prise pour « le PC lui-même » (confiance locale : phrase sautée pour les actions sensibles, premier compte
// administrateur). Or tout ce qui arrive sur 127.0.0.1 dans le conteneur vient de l'intérieur : agents, MCP, scripts.
// Ce test prouve : sans jeton interne → pas de confiance ; avec le jeton → confiance ; un agent ne voit pas le jeton
// (ni le jeton du bac à sable) dans son environnement ; sur le PC (mode « boucle »), rien ne change.
// Serveurs d'essai isolés seulement (JACQUARD_TEST_DIR), faux binaire « claude » : aucun appel au Jacquard en service.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, chmodSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { attendreServeur } from './lib-test-serveur.mjs';
import { confianceBoucleAutorisee } from '../server/securite.mjs';
import { envAgent, envSansCles } from '../server/providers/proc.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));

// ---------- 1. Où fait-on confiance à la seule adresse 127.0.0.1 ? ----------
check('Conteneur (NAS) → jamais de confiance par l\'adresse', confianceBoucleAutorisee({ conteneur: true }) === false);
check('Conteneur, même si local.yaml dit « machine: pc » → toujours non', confianceBoucleAutorisee({ conteneur: true, machine: 'pc' }) === false);
check('machine: nas hors conteneur → non', confianceBoucleAutorisee({ conteneur: false, machine: 'NAS' }) === false);
check('PC de l’utilisateur (hors conteneur, machine pc ou non dite) → oui (appli bureau inchangée)', confianceBoucleAutorisee({ conteneur: false, machine: 'pc' }) === true && confianceBoucleAutorisee({}) === true);
check('Instance de test : comme le PC par défaut, comme le NAS avec JACQUARD_TEST_CONFIANCE_BOUCLE=0',
  confianceBoucleAutorisee({ conteneur: true, test: true, env: {} }) === true && confianceBoucleAutorisee({ conteneur: true, test: true, env: { JACQUARD_TEST_CONFIANCE_BOUCLE: '0' } }) === false);

// ---------- 2. Environnement des agents (fonctions) ----------
{
  const avant = new Set(Object.keys(process.env));
  process.env.JACQUARD_BAC_JETON = 'secret-bac-' + 'x'.repeat(30); process.env.JACQUARD_TEST_JETON_INTERNE = 'secret-interne-' + 'y'.repeat(30);
  const e1 = envAgent({ JACQUARD_TOKEN: 'jeton-agent' }), e2 = envSansCles();
  check('envAgent / envSansCles : ni jeton du bac à sable ni jeton interne hérités', !('JACQUARD_BAC_JETON' in e1) && !('JACQUARD_TEST_JETON_INTERNE' in e1) && !('JACQUARD_BAC_JETON' in e2) && !('JACQUARD_TEST_JETON_INTERNE' in e2));
  check('envAgent : ce que l\'appelant passe exprès reste (jeton des agents pour le MCP)', e1.JACQUARD_TOKEN === 'jeton-agent' && e1.PATH === process.env.PATH);
  for (const k of Object.keys(process.env)) if (!avant.has(k)) delete process.env[k];
}

// ---------- 3. Bout à bout : serveurs d'essai ----------
const portLibre = () => new Promise(r => { const x = http.createServer().listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => r(p)); }); });
const dir = mkdtempSync(join(tmpdir(), 'jacquard-test-loopback-'));
const JETON = randomBytes(24).toString('hex'), BAC = 'bac-' + randomBytes(16).toString('hex');
const DUMPS = join(dir, 'dumps'); mkdirSync(DUMPS);
// Faux « claude » : écrit son environnement, ses arguments et le contenu des fichiers passés en argument (config MCP), puis échoue.
const bin = join(dir, 'bin'); mkdirSync(bin);
writeFileSync(join(bin, 'claude'), `#!${process.execPath}
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2), fichiers = {};
for (const x of a) { try { if (fs.statSync(x).isFile()) fichiers[x] = fs.readFileSync(x, 'utf8'); } catch {} }
fs.writeFileSync(path.join(${JSON.stringify(DUMPS)}, 'claude-' + process.pid + '.json'), JSON.stringify({ argv: a, env: process.env, fichiers }));
if (a[0] === '--version') { console.log('9.9.9 (faux)'); process.exit(0); }
process.stdin.on('data', () => {}); setTimeout(() => process.exit(1), 300);
`); chmodSync(join(bin, 'claude'), 0o755);

async function demarrer(nom, envPlus) {
  const d = join(dir, nom); mkdirSync(d); const HOME = join(d, 'home'); mkdirSync(HOME);
  const port = await portLibre();
  const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
    env: { ...process.env, HOME, USERPROFILE: HOME, PATH: bin + delimiter + process.env.PATH, JACQUARD_TEST_DIR: d, JACQUARD_PORT: String(port), JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_GMAIL_DIR: join(d, 'gmail'), JACQUARD_BAC_JETON: BAC, ...envPlus },
    stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; srv.stderr.on('data', x => { err += x; });
  const B = `http://127.0.0.1:${port}`;
  let cookie = '';
  const f = async (p, { method = 'GET', body, headers = {} } = {}) => {
    const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}), ...headers }, body: body && JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc && /jacquard_session=[^;]/.test(sc)) cookie = sc.split(';')[0];
    const j = await r.json().catch(() => ({})); return { status: r.status, ...j };
  };
  return { srv, B, f, err: () => err, dir: d };
}

let nas, pc;
try {
  // --- Instance « NAS » : confiance par l'adresse désactivée, jeton interne connu du test seulement. ---
  nas = await demarrer('nas', { JACQUARD_TEST_CONFIANCE_BOUCLE: '0', JACQUARD_TEST_JETON_INTERNE: JETON });
  await attendreServeur(nas.B + '/api/login/etat');
  const I = { 'x-jacquard-interne': JETON };
  check('NAS : 127.0.0.1 sans jeton → pas « local »', (await nas.f('/api/login/etat')).local === false);
  check('NAS : 127.0.0.1 avec un faux jeton → pas « local »', (await nas.f('/api/login/etat', { headers: { 'x-jacquard-interne': 'z'.repeat(48) } })).local === false);
  check('NAS : jeton juste mais en-têtes de proxy (venu de Tailscale) → pas « local »', (await nas.f('/api/login/etat', { headers: { ...I, 'x-forwarded-for': '100.64.0.9', 'tailscale-user-login': 'x@y' } })).local === false);
  check('NAS : 127.0.0.1 avec le jeton interne → « local »', (await nas.f('/api/login/etat', { headers: I })).local === true);
  const r0 = await nas.f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  check('NAS : premier compte administrateur depuis 127.0.0.1 SANS jeton → refusé (403)', r0.status === 403, JSON.stringify(r0));
  const r1 = await nas.f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' }, headers: I });
  check('NAS : premier compte avec le jeton interne → créé', r1.status === 200 && r1.ok, JSON.stringify(r1));
  const c1 = await nas.f('/api/comptes', { method: 'POST', body: { identifiant: 'intrus', nom: 'Intrus', phrase: 'une autre phrase longue', role: 'admin' } });
  check('NAS : action sensible (créer un compte admin) avec session, 127.0.0.1, SANS jeton → phrase exigée (403 confiance)', c1.status === 403 && c1.confiance === true, JSON.stringify(c1));
  const c2 = await nas.f('/api/projects', { method: 'POST', body: { name: 'Essai', rediger: false } });
  const pid = c2.project?.id;
  const d1 = pid ? await nas.f(`/api/projects/${pid}`, { method: 'PATCH', body: { niveau: 'execution' } }) : { status: 0 };
  // 07/12 (L’utilisateur : « si je suis connecté, je peux faire ce que je veux ») : Exécution sans phrase, mais journalisé.
  check('NAS : passer un projet en niveau Exécution avec sa session, SANS jeton → accepté sans phrase', d1.status === 200 && d1.niveau === 'execution', JSON.stringify(d1));
  // 07/12 : un changement de connecteurs sans confiance n'est plus retiré en silence (200 trompeur) : phrase exigée.
  const k1 = pid ? await nas.f(`/api/projects/${pid}`, { method: 'PATCH', body: { connecteurs: ['drive'] } }) : { status: 0 };
  check('NAS : activer un connecteur SANS jeton → phrase exigée (403 confiance), pas un faux succès', k1.status === 403 && k1.confiance === true, JSON.stringify(k1));
  const k2 = pid ? await nas.f(`/api/projects/${pid}`, { method: 'PATCH', body: { name: 'Essai renommé', connecteurs: [] } }) : { status: 0 };
  check('NAS : formulaire qui renvoie les mêmes connecteurs SANS jeton → le reste s\'enregistre', k2.status === 200 && k2.name === 'Essai renommé', JSON.stringify(k2));
  const k3 = pid ? await nas.f(`/api/projects/${pid}`, { method: 'PATCH', body: { connecteurs: ['drive'] }, headers: I }) : { status: 0 };
  check('NAS : activer un connecteur AVEC le jeton interne → enregistré', k3.status === 200 && JSON.parse(k3.connecteurs || '[]').includes('drive'), JSON.stringify(k3));
  const c3 = await nas.f('/api/comptes', { method: 'POST', body: { identifiant: 'invite', nom: 'Invité', phrase: 'une autre phrase longue' }, headers: I });
  check('NAS : même action AVEC le jeton interne → acceptée (201)', c3.status === 201, JSON.stringify(c3));
  const A = join(nas.dir, 'secrets', 'audit');
  const audit = readdirSync(A).map(x => readFileSync(join(A, x), 'utf8')).join('');
  check('NAS : les essais sans jeton sont marqués « boucle-sans-jeton » dans le journal d\'audit', /"appareil":"boucle-sans-jeton"/.test(audit) && /"appareil":"interne"/.test(audit), audit.slice(-300));

  // Agent lancé par l'instance « NAS » (faux claude) : son environnement ne contient ni le jeton interne ni celui du bac.
  const t = await nas.f('/api/threads', { method: 'POST', body: { project_id: pid } });
  await nas.f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Bonjour', sel: 'claude:sonnet' } });
  let sessions = [];
  for (let i = 0; i < 150 && !sessions.length; i++) { await pause(200); sessions = readdirSync(DUMPS).map(x => { try { return JSON.parse(readFileSync(join(DUMPS, x), 'utf8')); } catch { return null; } }).filter(x => x && !['--version', '--help'].includes(x.argv[0])); }
  const tout = readdirSync(DUMPS).map(x => readFileSync(join(DUMPS, x), 'utf8'));
  check('Un agent (faux claude) a bien été lancé par le serveur d\'essai', sessions.length > 0, nas.err().slice(-400));
  check('Agent : le jeton interne n\'apparaît NULLE PART (env, arguments, config MCP), ni JACQUARD_TEST_JETON_INTERNE', tout.length > 0 && tout.every(s => !s.includes(JETON) && !s.includes('JACQUARD_TEST_JETON_INTERNE')));
  check('Agent (et « claude --version ») : le jeton du bac à sable n\'est plus hérité', tout.length > 0 && tout.every(s => !s.includes(BAC)));
  check('Agent : il garde son propre jeton MCP (JACQUARD_TOKEN dans la config MCP)', sessions.some(s => /JACQUARD_TOKEN/.test(JSON.stringify(s.fichiers) + s.argv.join(' '))), JSON.stringify(sessions[0]?.argv || []).slice(0, 300));

  // --- Instance « PC » (mode par défaut des tests = PC) : l'appli bureau garde la confiance par l'adresse. ---
  pc = await demarrer('pc', {});
  await attendreServeur(pc.B + '/api/login/etat');
  check('PC : 127.0.0.1 sans jeton → « local » (inchangé)', (await pc.f('/api/login/etat')).local === true);
  const p1 = await pc.f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const p2 = await pc.f('/api/comptes', { method: 'POST', body: { identifiant: 'invite', nom: 'Invité', phrase: 'une autre phrase longue' } });
  check('PC : premier compte puis action sensible sans retaper la phrase (inchangé)', p1.status === 200 && p2.status === 201, JSON.stringify([p1, p2]));
  check('PC : via Tailscale (en-têtes de proxy) → pas « local » (inchangé)', (await pc.f('/api/login/etat', { headers: { 'x-forwarded-for': '100.64.0.9', 'tailscale-user-login': 'x@y' } })).local === false);
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message, nas?.err().slice(-600), pc?.err().slice(-600)); }
finally {
  nas?.srv.kill(); pc?.srv.kill(); await pause(800);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
