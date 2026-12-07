// #26 : rattacher un dossier existant (NAS ou PC) à un projet, en lecture par défaut, par l'outil existant
// demander_dossier (route /api/agent/dossier) étendu d'un paramètre « projet ». Partie 1 : fonctions pures
// (server/rattacher-dossier.mjs). Partie 2 : instance isolée, carte d'accord validée, dossier rattaché au bon projet.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { attendreServeur } from './lib-test-serveur.mjs';
import { resoudreCibleDossier, messageDossierIntrouvable } from '../server/rattacher-dossier.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));

// ---------- 1. Fonctions pures ----------
{
  const P = { jacquard: { id: 'jacquard', parent_id: null }, a: { id: 'a', parent_id: 'jacquard' }, b: { id: 'b', parent_id: 'a' }, c: { id: 'c', parent_id: 'jacquard' }, s: { id: 's', parent_id: 'jacquard', sensible: 1 }, autre: { id: 'autre', parent_id: null } };
  const anc = { jacquard: [], a: [P.jacquard], b: [P.jacquard, P.a], c: [P.jacquard], s: [P.jacquard], autre: [] };
  const db = { getProject: id => P[id] || null, ancestors: id => anc[id] || [] };
  const memeCompte = id => id !== 'autre';
  check('sans projet : le projet de l\'agent', resoudreCibleDossier({ db, from: 'a', memeCompte }).projet?.id === 'a');
  check('projet = sous-projet : permis', resoudreCibleDossier({ db, from: 'a', projet: 'b', memeCompte }).projet?.id === 'b');
  check('projet voisin depuis un sous-projet : refusé (403)', resoudreCibleDossier({ db, from: 'a', projet: 'c', memeCompte }).status === 403);
  check('Jacquard (racine) : tout projet du compte', resoudreCibleDossier({ db, from: 'jacquard', projet: 'c', memeCompte }).projet?.id === 'c');
  check('autre compte : inconnu (404)', resoudreCibleDossier({ db, from: 'jacquard', projet: 'autre', memeCompte }).status === 404);
  check('projet sensible depuis un projet non sensible : refusé', resoudreCibleDossier({ db, from: 'jacquard', projet: 's', memeCompte }).status === 403);
  check('appelant inconnu : 404', resoudreCibleDossier({ db, from: 'zz', memeCompte }).status === 404);
  check('chemin du PC introuvable : message qui dit pourquoi et quoi faire', /partage que le NAS voit[\s\S]*pc_recuperer_fichier/.test(messageDossierIntrouvable('dossier introuvable : C:\\X', 'C:\\Users\\M\\X')));
  check('chemin NAS introuvable : message inchangé', messageDossierIntrouvable('dossier introuvable : /x', '/x') === 'dossier introuvable : /x');
}
// Outil MCP existant étendu (pas de nouvel outil, qui serait du noyau).
{
  const mcp = readFileSync(join(ROOT, 'server', 'mcp.mjs'), 'utf8');
  check('demander_dossier : décrit le rattachement (NAS ou PC, lecture par défaut) et prend « projet »', /name: 'demander_dossier'[\s\S]{0,1200}rattache un dossier existant du NAS ou du PC[\s\S]{0,2500}projet: \{ type: 'string'/.test(mcp));
  check('aucun nouvel outil « rattacher_dossier »', !/name: 'rattacher_dossier'/.test(mcp));
}

// ---------- 2. Instance isolée ----------
const dir = mkdtempSync(join(tmpdir(), 'jacquard-rattacher-'));
const BASE = process.platform === 'win32' ? resolve(ROOT, '..') : tmpdir();
const ext = mkdtempSync(join(BASE, 'jacquard-dossier-rattache-')); writeFileSync(join(ext, 'a.md'), 'x');
const JETON = 'jeton-rattacher-' + Date.now();
const PORT = await new Promise(r => { const x = http.createServer().listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => r(p)); }); });
const B = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0', JACQUARD_GMAIL_DIR: join(dir, 'gmail') }, stdio: 'ignore' });
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, j: await r.json().catch(() => ({})) }; };
const agent = (action, corps) => fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': JETON }, body: JSON.stringify(corps) }).then(async r => ({ status: r.status, j: await r.json().catch(() => ({})) }));
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const a = (await f('/api/projects', { method: 'POST', body: { name: 'Projet A', rediger: false } })).j.project;
  const c = (await f('/api/projects', { method: 'POST', body: { name: 'Projet C', rediger: false } })).j.project;
  const coord = (await f('/api/projects/jacquard')).j.coordinateur;
  const thA = (await f('/api/threads', { method: 'POST', body: { project_id: a.id, title: 'Fil A' } })).j;
  const filA = thA?.id || thA?.thread?.id;
  check('instance : projets et fils prêts', !!a?.id && !!c?.id && !!coord?.id && !!filA, JSON.stringify({ a, c, coord, filA }));
  // Jacquard rattache le dossier au projet C : carte d'accord, rien avant la validation.
  const r = await agent('dossier', { _project: 'jacquard', _thread: coord.id, chemin: ext, projet: c.id, raison: 'cours de l’utilisateur' });
  check('Jacquard → projet C : demande d\'accord déposée', r.status === 200 && r.j.en_attente === true && /Projet C/.test(r.j.info || ''), JSON.stringify(r));
  check('rien n\'est rattaché avant la validation', (JSON.parse((await f(`/api/projects/${c.id}`)).j.project?.dossiers || (await f(`/api/projects/${c.id}`)).j.dossiers || '[]')).length === 0);
  const dem = (await f('/api/demandes')).j.find?.(x => x.statut === 'ouverte' && /Projet C/.test(x.titre || ''));
  check('carte « En attente de toi » : lecture seule par défaut', !!dem && /lecture seule/.test(dem.titre || ''), JSON.stringify(dem));
  const v = await f(`/api/demandes/${dem?.id}`, { method: 'POST', body: { decision: 'oui' } });
  let fin = null; for (let i = 0; i < 40; i++) { fin = (await f('/api/demandes')).j.find?.(x => x.id === dem?.id); if (['executee', 'echec'].includes(fin?.statut)) break; await pause(150); }
  const pc = (await f(`/api/projects/${c.id}`)).j; const lc = JSON.parse(pc.project?.dossiers || pc.dossiers || '[]');
  check('validée : dossier rattaché au projet C, en lecture', v.status === 200 && fin?.statut === 'executee' && lc.length === 1 && lc[0].chemin === ext && !lc[0].ecriture, JSON.stringify({ v, fin, lc }));
  const pj = (await f('/api/projects/jacquard')).j; const lj = JSON.parse(pj.project?.dossiers || pj.dossiers || '[]');
  check('le projet de l\'appelant (Jacquard) n\'a rien reçu', !lj.some(d => d.chemin === ext), JSON.stringify(lj));
  // Depuis un sous-projet, vers un projet voisin : refusé net.
  const r2 = await agent('dossier', { _project: a.id, _thread: filA, chemin: ext, projet: c.id });
  check('projet A → projet voisin C : refusé', r2.status === 403, JSON.stringify(r2));
  // Comportement d'avant inchangé (sans « projet ») et refus des secrets.
  const r3 = await agent('dossier', { _project: a.id, _thread: filA, chemin: ext });
  check('sans « projet » : pour son propre projet (comme avant)', r3.j.en_attente === true && /Projet A/.test(r3.j.info || ''), JSON.stringify(r3));
  const r4 = await agent('dossier', { _project: 'jacquard', _thread: coord.id, chemin: '/', projet: c.id });
  check('racine du disque : refusée', r4.status === 400, JSON.stringify(r4));
  const r5 = await agent('dossier', { _project: 'jacquard', _thread: coord.id, chemin: 'C:\\Users\\Personne\\Introuvable', projet: c.id });
  check('chemin du PC hors partage : refus clair', r5.status === 400 && /partage que le NAS voit/.test(r5.j.error || ''), JSON.stringify(r5));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { srv.kill(); await pause(600); for (const d of [dir, ext]) try { rmSync(d, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
