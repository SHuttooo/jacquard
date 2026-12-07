// Vitesse (26/11) : le coordinateur répond lui-même aux questions courtes (lecture_rapide bornée) au lieu de lancer un
// fil ; ouverture de l'appli plus légère (JSON compressé, interface précompressée). Sans abonnement : serveur de test.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import http from 'node:http';
import { gunzipSync } from 'node:zlib';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));

// ---------- 1. Outils et consignes du coordinateur ----------
const outils = role => new Promise(res => {
  const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_ROLE: role }, stdio: ['pipe', 'pipe', 'ignore'] });
  let out = ''; p.stdout.on('data', d => { out += d; const ligne = out.split('\n').find((x, i, a) => i < a.length - 1 && x.includes('"tools":[')); if (ligne) { p.kill(); try { res(JSON.parse(ligne).result.tools.map(t => t.name)); } catch { res([]); } } });
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) + '\n');
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  setTimeout(() => { p.kill(); res([]); }, 5000);
});
const tco = await outils('coordination');
check('Coordinateur : lecture_rapide disponible, avec fiche_projet et lancer_fil', ['lecture_rapide', 'fiche_projet', 'lancer_fil'].every(x => tco.includes(x)), tco.join(','));
check('Coordinateur : toujours ni exécution ni écriture de code', !tco.includes('executer_code') && !tco.includes('executer_sur_pc'));
const ctx = readFileSync(join(ROOT, 'server', 'contexte.mjs'), 'utf8');
// Règles du coordinateur renumérotées par l’utilisateur le 26/11 (n° 1 « tu ne fais JAMAIS le travail toi-même », n° 2
// « tu l'emmènes là où ça se fait », n° 3 « une question courte ») : le test suit le texte en service.
check('Consigne : répondre soi-même aux questions courtes (règle n° 3, 3 consultations au plus)', /RÈGLE N° \d : une question courte, tu y réponds toi-même/.test(ctx) && /au plus 3 consultations/.test(ctx));
check('Consigne : le vrai travail reste délégué (règle n° 1)', /RÈGLE N° 1 : tu ne fais (pas|JAMAIS) le travail toi-même/.test(ctx));

// ---------- 2. Serveur réel ----------
const dir = mkdtempSync(join(tmpdir(), 'jacquard-vitesse-'));
const sdir = join(dir, 'srv'); mkdirSync(sdir);
const TOKEN = 'jeton-test-vitesse', B = 'http://127.0.0.1:7797';
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: sdir, JACQUARD_PORT: '7797', JACQUARD_TEST_TOKEN: TOKEN }, stdio: 'ignore' });
let cookie = '';
const f = async (p, { method = 'GET', body, headers = {} } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}), ...headers }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, h: r.headers, j: await r.json().catch(() => ({})) }; };
const agent = (action, body) => fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, j: await r.json().catch(() => ({})) }));
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Essai lecture', rediger: false } })).j.project;
  const pdir = join(sdir, 'projets', pr.id);
  mkdirSync(join(pdir, 'donnees'), { recursive: true });
  writeFileSync(join(pdir, 'donnees', 'plan.md'), '# Plan\nÉtape 1 : lire.\n');
  writeFileSync(join(pdir, '.env'), 'CLE=secret');
  writeFileSync(join(pdir, 'gros.md'), 'x'.repeat(20000));
  const a = (b) => agent('lecture_rapide', { _project: 'jacquard', _thread: null, projet: pr.id, ...b });
  let r = await a({ chemin: 'donnees/plan.md' });
  check('lecture_rapide : un fichier du projet', r.status === 200 && /Étape 1/.test(r.j.texte), JSON.stringify(r));
  r = await a({ chemin: 'CONTEXTE.md' });
  check('lecture_rapide : CONTEXTE.md du projet', r.status === 200 && typeof r.j.texte === 'string', JSON.stringify(r));
  r = await a({ chemin: 'donnees' });
  check('lecture_rapide : un dossier donne la liste de ses fichiers', r.status === 200 && r.j.dossier?.includes('plan.md'), JSON.stringify(r));
  r = await a({ chemin: '.' });
  check('lecture_rapide : la liste du dossier cache les fichiers secrets', r.status === 403 || (r.status === 200 && !r.j.dossier?.includes('.env')), JSON.stringify(r));
  r = await a({ chemin: 'gros.md' });
  check('lecture_rapide : plafonnée à 12 000 caractères, avec une note', r.status === 200 && r.j.texte.length === 12000 && /tronqué/.test(r.j.note), r.j.note);
  for (const c of ['../../jacquard.db', '.env', '/etc/passwd', 'C:\\Windows\\win.ini', 'donnees/../../../x', '.git/config', 'donnees\\..\\..\\..\\jacquard.db', 'sous\\.ssh\\id_rsa', 'donnees/_prive/a.md', 'C:x']) {
    r = await a({ chemin: c });
    check(`lecture_rapide : refusé « ${c} »`, r.status === 403 || r.status === 404, JSON.stringify(r));
  }
  r = await agent('lecture_rapide', { _project: 'jacquard', _thread: null, projet: 'jacquard', git: true });
  check('lecture_rapide git : branche et derniers commits de Jacquard', r.status === 200 && !!r.j.branche && r.j.derniers_commits?.length >= 1, JSON.stringify(r));
  r = await agent('lecture_rapide', { _project: 'jacquard', _thread: null, projet: 'inconnu-xyz', chemin: 'a.md' });
  check('lecture_rapide : projet inconnu refusé', r.status === 404);

  // ---------- 3. Ouverture : JSON compressé, interface précompressée ----------
  for (let i = 0; i < 30; i++) await f("/api/threads", { method: "POST", body: { project_id: pr.id, title: "Fil de test numéro " + i + " ".repeat(10) + "x".repeat(120) } });
  const brut = await new Promise((ok, ko) => http.get(`${B}/api/projects/${pr.id}`, { headers: { cookie, 'x-jacquard-client': '1', 'accept-encoding': 'gzip' } }, r => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => ok({ enc: r.headers['content-encoding'], corps: Buffer.concat(c) })); }).on('error', ko));
  let lu = null; try { lu = JSON.parse(gunzipSync(brut.corps).toString('utf8')); } catch {}
  check('JSON de plus de 4 Ko envoyé compressé (gzip) et lisible', brut.enc === 'gzip' && !!lu?.project, `${brut.enc} ${brut.corps.length} octets`);
  const petit = await f('/api/login/etat', { headers: { 'accept-encoding': 'gzip' } });
  check('Petit JSON : non compressé', !petit.h.get('content-encoding'));
  const sans = await fetch(B + `/api/projects/${pr.id}`, { headers: { cookie, 'x-jacquard-client': '1', 'accept-encoding': 'identity' } });
  check('Client sans gzip : JSON en clair', !sans.headers.get('content-encoding') && !!(await sans.json()).project);
  await pause(1500);
  const t0 = Date.now(); const js = await fetch(B + '/app.js', { headers: { 'accept-encoding': 'br' } }); await js.arrayBuffer();
  check('app.js en brotli, servi tout de suite (précompressé au démarrage)', js.headers.get('content-encoding') === 'br' && Date.now() - t0 < 300, `${js.headers.get('content-encoding')} ${Date.now() - t0} ms`);
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { srv.kill(); }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
