// Association AUTOMATIQUE du PC (30/11) : l'appli de bureau, déjà connectée, s'associe après un seul « Oui » sur le PC,
// sans phrase ; le jeton reste sur le PC ; un agent, un outil interne, un téléphone ou un navigateur ne peuvent pas
// associer ; jamais de remplacement du PC en place. Appli de bureau SIMULÉE (electron/association-pc.cjs branché sur une
// instance de test du serveur, en mode « NAS » : aucune confiance par l'adresse 127.0.0.1). Rien n'est exécuté.
// Lancer : node --no-warnings scripts/test-pc-auto.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const require = createRequire(import.meta.url);
const { creerAssociation } = require('../electron/association-pc.cjs');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-pc-auto-'));
const PORT = 7796, B = `http://127.0.0.1:${PORT}`;
const INTERNE = 'jeton-interne-de-test-' + 'z'.repeat(20), AGENT = 'jeton-agent-de-test-' + 'a'.repeat(20);
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
  env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(PORT), JACQUARD_GMAIL_DIR: join(dir, 'gmail'), JACQUARD_TEST_CONFIANCE_BOUCLE: '0', JACQUARD_TEST_JETON_INTERNE: INTERNE, JACQUARD_TEST_TOKEN: AGENT },
  stdio: 'ignore' });
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const UA_APPLI = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Jacquard/0.1.0 Chrome/140.0.0.0 Electron/45.5.0 Safari/537.36';
const UA_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const UA_TEL = 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
const f = async (p, { method = 'GET', body, headers = {}, cookie = '' } = {}) => {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(headers['x-jacquard-interne'] ? {} : { 'x-forwarded-for': '100.64.0.2' }), ...(cookie ? { cookie } : {}), ...headers }, body: body && JSON.stringify(body) });
  const sc = r.headers.get('set-cookie');
  return { status: r.status, j: await r.json().catch(() => ({})), cookie: sc ? sc.split(';')[0] : '' };
};
const connexion = async ua => (await f('/api/login', { method: 'POST', headers: { 'user-agent': ua }, body: { identifiant: 'proprio', phrase: 'phrase de test longue' } })).cookie;
const associe = async c => (await f('/api/pc', { cookie: c })).j.associe;
const auditLignes = () => { try { const d = join(dir, 'secrets', 'audit'); return readdirSync(d).flatMap(x => readFileSync(join(d, x), 'utf8').trim().split('\n').map(l => JSON.parse(l))); } catch { return []; } };

// Appli de bureau simulée : dossier de l'appli, cookie de sa session, réponse à la question « Oui / Plus tard / Non ».
function appliSimulee(cookie, reponse) {
  const d = mkdtempSync(join(dir, 'appli-'));
  const a = { questions: 0, apres: 0, jeton: join(d, 'pc-jeton.txt'), refus: join(d, 'pc-association-refusee'), reponse };
  a.assoc = creerAssociation({ origin: B, jetonFichier: a.jeton, refusFichier: a.refus, userAgent: UA_APPLI,
    cookie: async () => cookie, confirmer: async () => { a.questions++; return a.reponse; }, apres: () => { a.apres++; },
    fetch: (u, o) => fetch(u, { ...o, headers: { ...o.headers, 'x-forwarded-for': '100.64.0.2' } }) });
  return a;
}

try {
  await attendreServeur(B + '/api/login/etat');
  // Premier compte : depuis « le PC lui-même » (jeton interne : mode NAS). Puis deux connexions : l'appli et le téléphone.
  const cAdmin = (await f('/api/login', { method: 'POST', headers: { 'x-jacquard-interne': INTERNE, 'user-agent': 'node' }, body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } })).cookie;
  const cAppli = await connexion(UA_APPLI), cTel = await connexion(UA_TEL);
  check('Comptes et sessions prêts (appli de bureau, téléphone)', !!cAdmin && !!cAppli && !!cTel);
  check('Pas de PC associé au départ', (await associe(cAppli)) === false);

  console.log('— Refus : tout ce qui n’est pas l’appli du PC');
  const POST = (h, cookie, body = {}) => f('/api/pc/associer-appli', { method: 'POST', cookie, headers: h, body });
  let r = await POST({ 'user-agent': UA_APPLI, 'x-jacquard-appli': 'bureau' }, '', { empreinte: 'a'.repeat(64) });
  check('Sans session (un agent n’en a pas) : refusé (401)', r.status === 401, JSON.stringify(r));
  r = await f('/api/agent/pc/associer-appli', { method: 'POST', headers: { 'x-jacquard-token': AGENT, authorization: `Bearer ${AGENT}`, 'user-agent': UA_APPLI, 'x-jacquard-appli': 'bureau' }, body: { empreinte: 'a'.repeat(64) } });
  check('Avec le jeton des agents (/api/agent/…) : aucune route d’association', r.status !== 200 || !r.j.ok, JSON.stringify(r));
  r = await POST({ 'user-agent': UA_APPLI, 'x-jacquard-appli': 'bureau', 'x-jacquard-interne': INTERNE }, cAppli, { empreinte: 'a'.repeat(64) });
  check('Requête portant le jeton interne (outil, serveur MCP) : refusée même avec la session', r.status === 403 && /agent|interne/.test(r.j.error), JSON.stringify(r));
  r = await POST({ 'user-agent': UA_CHROME, 'x-jacquard-appli': 'bureau' }, cAppli, { empreinte: 'a'.repeat(64) });
  check('Navigateur (pas l’appli de bureau) : refusé', r.status === 403, JSON.stringify(r));
  r = await POST({ 'user-agent': UA_APPLI }, cAppli, { empreinte: 'a'.repeat(64) });
  check('Sans l’en-tête de l’appli : refusé', r.status === 403, JSON.stringify(r));
  r = await POST({ 'user-agent': UA_APPLI, 'x-jacquard-appli': 'bureau' }, cTel, { empreinte: 'a'.repeat(64) });
  check('Session du téléphone qui se fait passer pour l’appli : refusée', r.status === 403 && /pas été ouverte dans l’appli/.test(r.j.error), JSON.stringify(r));
  r = await f('/api/pc/associer', { method: 'POST', cookie: cAppli, headers: { 'user-agent': UA_APPLI } });
  check('Ancienne route (jeton donné à la page) : demande toujours la phrase', r.status === 403 && r.j.confiance === true, JSON.stringify(r));
  check('Après tous ces refus, toujours aucun PC associé', (await associe(cAppli)) === false);
  check('Refus notés au journal d’audit', auditLignes().filter(l => l.action === 'pc-associe-auto-refuse').length >= 4);

  console.log('— Appli de bureau simulée');
  const A = appliSimulee(cAppli, 'plus-tard');
  check('« Plus tard » : rien d’associé, la question reviendra', (await A.assoc.tenter()).etat === 'plus-tard' && A.questions === 1 && !existsSync(A.jeton) && !existsSync(A.refus) && (await associe(cAppli)) === false);
  A.reponse = 'non';
  check('« Non, ne plus demander » : retenu sur le PC', (await A.assoc.tenter()).etat === 'non' && existsSync(A.refus) && (await associe(cAppli)) === false);
  check('… et la question n’est plus posée au démarrage suivant', (await A.assoc.tenter()).etat === 'refuse' && A.questions === 2);
  A.reponse = 'oui';
  const res = await A.assoc.tenter({ demande: true });
  check('Réglages › PC › Associer (clic) : repose la question, « Oui » → associé, sans phrase', res.etat === 'associe' && A.questions === 3 && A.apres === 1, JSON.stringify(res));
  check('Le jeton est sur le PC, le refus oublié', existsSync(A.jeton) && /^[\w-]{40,}$/.test(readFileSync(A.jeton, 'utf8')) && !existsSync(A.refus));
  const jeton = readFileSync(A.jeton, 'utf8');
  const fichierServeur = join(dir, 'pc-jeton.sha256');
  check('Le serveur ne garde que l’empreinte (le jeton n’a pas quitté le PC)', existsSync(fichierServeur) && readFileSync(fichierServeur, 'utf8').trim() === createHash('sha256').update(jeton).digest('hex') && !readFileSync(fichierServeur, 'utf8').includes(jeton));
  check('Le serveur voit le PC associé', (await associe(cAppli)) === true);
  r = await f('/api/pc/travail', { headers: { 'x-pc-jeton': jeton, 'x-pc-capacites': 'analyse,langages,arret,partiel' } });
  check('L’exécuteur du PC est reconnu avec ce jeton (aucun travail en attente)', r.status === 200 && JSON.stringify(r.j) === '{}', JSON.stringify(r));
  check('Association notée au journal d’audit (via appli de bureau, jeton resté sur le PC)', auditLignes().some(l => l.action === 'pc-associe' && l.via === 'appli-bureau' && l.jeton_reste_sur_pc === true));
  check('Démarrage suivant : déjà associé, aucune question', (await A.assoc.tenter()).etat === 'deja' && A.questions === 3);
  const Bpc = appliSimulee(cAppli, 'oui');
  r = await Bpc.assoc.tenter();
  check('Un second PC (ou une appli réinstallée) ne remplace JAMAIS le PC en place, sans même poser la question', r.etat === 'autre-pc' && Bpc.questions === 0 && !existsSync(Bpc.jeton), JSON.stringify(r));
  r = await POST({ 'user-agent': UA_APPLI, 'x-jacquard-appli': 'bureau' }, cAppli, { empreinte: 'b'.repeat(64) });
  check('Requête directe pendant qu’un PC est associé : 409, l’empreinte en place ne change pas', r.status === 409 && r.j.deja === true && readFileSync(fichierServeur, 'utf8').trim() === createHash('sha256').update(jeton).digest('hex'));
  const C = appliSimulee(null, 'oui');
  check('Appli pas encore connectée : on attend la connexion, sans question', (await C.assoc.tenter()).etat === 'non-connecte' && C.questions === 0);

  console.log('— Appli installée plus ancienne (la page fait la demande dans la fenêtre de l’appli)');
  await f('/api/pc', { method: 'DELETE', cookie: cAppli });
  check('Dissocier : l’ancien jeton ne marche plus', (await f('/api/pc/travail', { headers: { 'x-pc-jeton': jeton } })).status === 403);
  r = await POST({ 'user-agent': UA_APPLI, 'x-jacquard-appli': 'bureau' }, cAppli, {});
  check('Sans empreinte : le jeton est donné une fois à l’appli, toujours sans phrase', r.status === 200 && /^[\w-]{30,}$/.test(r.j.jeton || ''), JSON.stringify(r));
  check('… et il est reconnu', (await f('/api/pc/travail', { headers: { 'x-pc-jeton': r.j.jeton } })).status === 200);
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { srv.kill(); await new Promise(r => setTimeout(r, 800)); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
