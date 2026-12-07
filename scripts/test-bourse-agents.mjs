// Lecture du portefeuille bourse par les agents (04/12/2026) : services_nas { service: 'wealthfolio' } (server/bourse-agents.mjs).
// Faux Wealthfolio local (http sur 127.0.0.1, port libre) et base SQLite en mémoire : aucun réseau, aucun modèle.
// Vérifie : pourcentages sans accord, carte oui/non pour les montants, oui → passe, 2e lecture du même fil sans carte,
// autre fil → nouvelle carte, refus → rien, aucune écriture possible, reconnexion après expiration, repli carnet.
// Usage : node --no-warnings scripts/test-bourse-agents.mjs
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-bourse-agents-'));
const MDP = 'mdp-de-test-wf';
writeFileSync(join(tmp, 'cles.json'), JSON.stringify({ wealthfolio: { mot_de_passe: MDP } }));
process.env.JACQUARD_SERVICES_CLES = join(tmp, 'cles.json'); // avant l'import (lu au chargement de services-nas.mjs)
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(typeof i === 'string' ? i : JSON.stringify(i)).slice(0, 500)); } };

// ---------- Faux Wealthfolio (routes vérifiées sur l'instance du NAS le 04/12 : /api/v1/…) ----------
const journalWf = [];
let sessions = new Set(), logins = 0, vide = false, profilOuvert = false;
const COMPTES = [{ id: 'pea', name: 'PEA', accountType: 'SECURITIES', currency: 'EUR', isActive: true }, { id: 'cto', name: 'CTO', accountType: 'SECURITIES', currency: 'EUR', isActive: true }, { id: 'vieux', name: 'Ancien', isActive: false }];
const POSITIONS = [
  { accountId: 'pea', holdingType: 'security', instrument: { symbol: 'CW8', name: 'Amundi MSCI World' }, assetKind: 'ETF', quantity: 12, price: 523.4, marketValue: { base: 6280.8, local: 6280.8 }, costBasis: { base: 5000, local: 5000 }, unrealizedGain: { base: 1280.8 }, baseCurrency: 'EUR' },
  { accountId: 'cto', holdingType: 'security', instrument: { symbol: 'AAPL', name: 'Apple' }, assetKind: 'EQUITY', quantity: 7, price: 211.37, marketValue: { base: 1379.39 }, costBasis: { base: 1500 }, unrealizedGain: { base: -120.61 }, baseCurrency: 'EUR' },
  { accountId: 'cto', holdingType: 'security', instrument: { symbol: 'AI.PA', name: 'Air Liquide' }, assetKind: 'EQUITY', quantity: 3, price: 172.5, marketValue: { base: 517.5 }, costBasis: { base: 450 }, baseCurrency: 'EUR' },
  { accountId: 'cto', holdingType: 'cash', instrument: { symbol: '$CASH-EUR' }, quantity: 333.33, marketValue: { base: 333.33 } },
];
const MONTANTS = ['6280.8', '1379.39', '517.5', '523.4', '211.37', '8177.69', '333.33']; // jamais visibles sans accord
const fauxWf = createServer(async (req, res) => {
  let corps = ''; for await (const c of req) corps += c;
  const u = new URL(req.url, 'http://x'), cle = `${req.method} ${u.pathname}`;
  journalWf.push({ cle, scope: req.headers['x-wf-profile-scope'] || null });
  const env = (code, o, h = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
  const sid = (req.headers.cookie || '').match(/wf_session=([^;]+)/)?.[1];
  if (cle === 'GET /api/v1/auth/status') return env(200, { requiresPassword: true, oidcEnabled: false });
  if (cle === 'POST /api/v1/auth/login') {
    if (JSON.parse(corps || '{}').password !== MDP) return env(401, { message: 'mauvais mot de passe' });
    logins++; const s = `s${logins}`; sessions.add(s);
    return env(200, { ok: true }, { 'set-cookie': [`wf_session=${s}; Path=/; HttpOnly`, 'wf_csrf=abc; Path=/'] });
  }
  if (!sid || !sessions.has(sid)) return env(401, { message: 'auth' });
  if (cle === 'POST /api/v1/profiles/get_profile_state') return env(200, { profiles: [{ id: 'p1', name: 'L’utilisateur', lockEnabled: false }], session: profilOuvert ? { profileId: 'p1', scopeId: 'scope-1' } : null });
  if (cle === 'POST /api/v1/profiles/unlock_profile') { profilOuvert = true; return env(200, {}); }
  if (req.headers['x-wf-profile-scope'] !== 'scope-1') return env(423, { message: 'PROFILE_LOCKED' });
  if (cle === 'GET /api/v1/accounts') return env(200, COMPTES);
  if (cle === 'POST /api/v1/holdings/query') { const f = JSON.parse(corps || '{}').filter || {}; return env(200, vide ? [] : POSITIONS.filter(p => f.type === 'accounts' && f.accountIds.includes(p.accountId))); }
  if (cle === 'GET /api/v1/valuations/latest') return env(200, [{ accountId: 'cto', valuationDate: '2026-12-04', baseCurrency: 'EUR', cashBalance: 333.33, fxRateToBase: 1 }]);
  return env(404, { message: 'absent' });
});
await new Promise(r => fauxWf.listen(0, '127.0.0.1', r));
const URL_WF = `http://127.0.0.1:${fauxWf.address().port}`;
process.env.JACQUARD_WEALTHFOLIO_URL = URL_WF;

// ---------- Base en mémoire + accords réels (server/accords.mjs) ----------
const raw = new DatabaseSync(':memory:');
raw.exec(`CREATE TABLE demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
  priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
  cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT, vivante INTEGER DEFAULT 1, par_appareil TEXT)`);
const db = { raw, getThread: () => null };
const journal = [];
const journalGarde = { noter: e => journal.push(e) };
const runner = { emit: () => {}, logActivity: () => {}, running: new Set() };
process.env.JACQUARD_ACCORDS_RELANCER = '0';
const { createAccords } = await imp('accords.mjs');
const accords = createAccords({ db, runner, root: ROOT, journalGarde });
const { routeBourse, createWealthfolio, accordDuFil, formater, normaliserCarnet, AUCUN_PORTEFEUILLE, PHRASE_ACCORD } = await imp('bourse-agents.mjs');
const { routeNas } = await imp('nas-routes.mjs');
const ctxNas = th => ({ root: ROOT, from: 'jacquard', th, proprio: 'proprio', accords, agentQuota: () => false, db, journalGarde });
const lire = (th, b) => routeNas('services_nas', { service: 'wealthfolio', ...b }, ctxNas(th));
const nbCartes = () => raw.prepare(`SELECT COUNT(*) n FROM demandes`).get().n;
const sansMontant = o => { const t = JSON.stringify(o); return !MONTANTS.some(m => t.includes(m)) && !/"(quantite|valeur|valeur_totale|prix|cout|plus_value)"/.test(t); };

try {
  // 1. Sans accord : noms et pourcentages seulement.
  let [c, r] = await lire('fil-A', { action: 'positions' });
  check('positions sans accord : HTTP 200, source Wealthfolio', c === 200 && /Wealthfolio/.test(r.source), r);
  check('positions : 3 titres (liquidités et compte inactif exclus)', r.nombre === 3 && r.positions.map(p => p.symbole).join() === 'CW8,AAPL,AI.PA', r.positions);
  check('positions : poids % (somme ≈ 100) et perf %', Math.abs(r.positions.reduce((s, p) => s + p.poids_pct, 0) - 100) < 0.5 && r.positions[0].perf_pct === 25.62, r.positions);
  check('positions : AUCUN montant ni quantité sans accord', sansMontant(r), r);
  check('positions : dit comment avoir les montants', /montants: true/.test(r.montants_disponibles || ''), r);
  check('profil Wealthfolio ouvert seul, portée envoyée', profilOuvert && journalWf.some(x => x.cle === 'POST /api/v1/holdings/query' && x.scope === 'scope-1'));
  [c, r] = await lire('fil-A', { action: 'resume' });
  check('resume sans accord : répartition comptes et classes en %, sans montant', r.repartition_comptes?.length === 2 && r.repartition_classes?.length === 2 && r.performance_latente_pct === 17.66 && sansMontant(r), r);
  [c, r] = await lire('fil-A', { action: 'comptes' });
  check('comptes sans accord : PEA et CTO avec poids %, sans montant', r.comptes?.length === 2 && r.comptes[0].poids_pct > 70 && sansMontant(r), r);
  check('aucune carte sans montants: true', nbCartes() === 0);

  // 2. montants: true → carte oui/non, réponse sans montant en attendant.
  [c, r] = await lire('fil-A', { action: 'positions', montants: true });
  check('montants demandés : carte déposée (en_attente, numéro)', r.en_attente === true && /^Q\d+$/.test(r.demande) && nbCartes() === 1, r);
  const qA = Number(r.demande.slice(1));
  const dA = raw.prepare('SELECT * FROM demandes WHERE id = ?').get(qA);
  check('carte : phrase simple, ponctuelle, fil A', dA.titre === PHRASE_ACCORD && JSON.parse(dA.detail).ponctuel === 1 && dA.thread_id === 'fil-A', dA);
  check('en attendant la réponse : toujours aucun montant', sansMontant({ ...r, info: '' }), r);
  [c, r] = await lire('fil-A', { action: 'resume', montants: true });
  check('2e demande avant réponse (autre action) : même carte, pas de doublon', r.demande === `Q${qA}` && nbCartes() === 1, r);

  // 3. Oui de l’utilisateur → les montants passent, puis toutes les lectures du fil sans nouvelle carte.
  const rep = accords.repondre(qA, { oui: true });
  check('oui de l’utilisateur : demande validée (accord ponctuel)', rep.statut === 'validee', rep);
  [c, r] = await lire('fil-A', { action: 'positions', montants: true });
  check('après le oui : quantités, prix, valeurs, total', r.positions?.[0]?.quantite === 12 && r.positions[0].valeur === 6280.8 && r.valeur_totale === 8177.69 && !r.en_attente, r);
  check('après le oui : consigne de ne rien recopier', /ne les recopie nulle part/.test(r.note || ''), r);
  check('accord consommé : demande « exécutée »', raw.prepare('SELECT statut FROM demandes WHERE id = ?').get(qA).statut === 'executee');
  [c, r] = await lire('fil-A', { action: 'resume', montants: true });
  check('2e lecture du même fil : montants SANS nouvelle carte', r.valeur_totale === 8177.69 && r.liquidites === 333.33 && nbCartes() === 1 && !r.en_attente, r);
  [c, r] = await lire('fil-A', { action: 'comptes', montants: true });
  check('3e lecture (comptes) : valeur par compte, toujours sans carte', r.comptes?.find(x => x.nom === 'PEA')?.valeur === 6280.8 && nbCartes() === 1, r);
  [c, r] = await lire('fil-A', { action: 'positions' });
  check('même fil sans montants: true : pourcentages seulement', sansMontant(r), r);

  // 4. Un autre fil → nouvelle carte ; l'accord du fil A ne vaut pas pour lui.
  [c, r] = await lire('fil-B', { action: 'positions', montants: true });
  check('autre fil : nouvelle carte, pas de montant', r.en_attente && r.demande !== `Q${qA}` && nbCartes() === 2 && sansMontant({ ...r, info: '' }), r);

  // 5. Refus → rien (pourcentages), et pas de nouvelle carte dans ce fil.
  [c, r] = await lire('fil-C', { action: 'resume', montants: true });
  const qC = Number(r.demande.slice(1));
  accords.repondre(qC, { oui: false });
  [c, r] = await lire('fil-C', { action: 'resume', montants: true });
  check('refus : aucun montant, le refus est dit', sansMontant({ ...r, refus: '' }) && /refusé/.test(r.refus || '') && !r.en_attente, r);
  check('refus : pas de nouvelle carte dans ce fil', nbCartes() === 3);
  check('accordDuFil : états accorde / refuse / attente / aucun', accordDuFil({ db, accords, th: 'fil-A' }).etat === 'accorde' && accordDuFil({ db, accords, th: 'fil-C' }).etat === 'refuse' && accordDuFil({ db, accords, th: 'fil-B' }).etat === 'attente' && accordDuFil({ db, accords, th: 'fil-Z' }).etat === 'aucun');

  // 6. Aucune écriture possible.
  const ecritures = journalWf.filter(x => !/^(GET |POST \/api\/v1\/(auth\/login|holdings\/query|profiles\/(get_profile_state|unlock_profile)))/.test(x.cle));
  check('aucune requête d’écriture envoyée à Wealthfolio', ecritures.length === 0, ecritures);
  [c, r] = await lire('fil-A', { action: 'ajouter_activite' });
  check('action d’écriture : refusée (400), lecture seule dite', c === 400 && /Aucune écriture/.test(r.error), r);
  const wf = createWealthfolio({ url: URL_WF, motDePasse: () => MDP });
  let refuse = null; try { await wf.lire('/activities', { methode: 'POST', corps: {} }); } catch (e) { refuse = e; }
  check('client : route d’écriture refusée avant de partir', refuse?.code === 'ecriture' && !journalWf.some(x => x.cle === 'POST /api/v1/activities'), refuse?.message);
  check('services_nas : wealthfolio n’a aucune action « avec accord »', Object.keys((await imp('services-nas.mjs')).ACTIONS.wealthfolio.ecriture).length === 0);

  // 7. Session expirée (~1 h) : reconnexion seule.
  const avant = logins; sessions = new Set();
  [c, r] = await lire('fil-A', { action: 'positions' });
  check('session expirée : reconnexion seule et lecture rendue', c === 200 && r.nombre === 3 && logins === avant + 1, { c, logins, avant });

  // 8. Journal du garde : chaque lecture notée, montants compris.
  check('journal : lectures notées (autorisé / accordé / demandé)', ['autorisé', 'accordé', 'demandé'].every(d => journal.some(j => j.decision === d && j.outil === 'services_nas')) && journal.some(j => /montants/.test(j.cible)), journal.slice(-5));

  // 9. Repli carnet Jacquard : Wealthfolio vide ou injoignable, dit dans la réponse.
  const carnet = () => ({ positions: [{ symbole: 'MC.PA', nom: 'LVMH', quantite: 2, cours: 600, valeur: 1200, investi: 1000, plus_value_latente: 200, perf_pct: 20 }, { symbole: 'TTE', nom: 'TotalEnergies', quantite: 10, cours: 60, valeur: 600, investi: 650, plus_value_latente: -50, perf_pct: -7.69 }], date_dernier_cours: '2026-12-03' });
  const ctxB = (th, extra = {}) => ({ ...ctxNas(th), ...extra });
  vide = true;
  [c, r] = await routeBourse({ action: 'positions' }, ctxB('fil-A', { carnet }));
  check('Wealthfolio vide : repli carnet, DIT', /carnet/.test(r.source) && /aucune position/.test(r.repli || '') && r.positions.length === 2 && sansMontant(r), r);
  [c, r] = await routeBourse({ action: 'positions', montants: true }, ctxB('fil-A', { carnet }));
  check('repli carnet : montants avec l’accord du fil', r.positions[0].valeur === 1200 && r.valeur_totale === 1800, r);
  [c, r] = await routeBourse({ action: 'resume' }, ctxB('fil-A', { carnet: () => ({ positions: [] }) }));
  check('rien nulle part : « aucun portefeuille importé dans Wealthfolio »', r.vide === true && r.info === AUCUN_PORTEFEUILLE && /Bourse > Portefeuille/.test(r.info), r);
  vide = false;
  const coupe = createWealthfolio({ url: 'http://127.0.0.1:9', motDePasse: () => MDP, delai_s: 3 });
  [c, r] = await routeBourse({ action: 'resume' }, ctxB('fil-A', { carnet, client: coupe }));
  check('Wealthfolio injoignable : repli carnet, dit', /injoignable/.test(r.repli || '') && r.nombre_positions === 2, r);
  const sansMdp = createWealthfolio({ url: URL_WF, motDePasse: () => null });
  [c, r] = await routeBourse({ action: 'resume' }, ctxB('fil-A', { carnet, client: sansMdp }));
  check('mot de passe absent : repli carnet, étape ajouter-cle.sh dite', /ajouter-cle\.sh wealthfolio/.test(r.repli || ''), r);

  // 10. Garde-fous : projet sensible, autre compte, fil incognito.
  [c, r] = await routeNas('services_nas', { service: 'wealthfolio', action: 'resume' }, { ...ctxNas('fil-A'), sensible: true });
  check('projet sensible : refusé (règle inchangée)', c === 403, r);
  [c, r] = await routeBourse({ action: 'resume' }, ctxB('fil-A', { proprio: 'invite' }));
  check('autre compte que l’utilisateur : refusé', c === 403, r);
  [c, r] = await routeBourse({ action: 'resume' }, ctxB('fil-A', { incognito: true }));
  check('fil incognito : refusé', c === 403, r);

  // 11. Formatage pur : sans montant, aucune clé de montant même vide.
  const p = normaliserCarnet(carnet());
  check('formater sans montant : aucune clé de montant', ['positions', 'comptes', 'resume'].every(a => sansMontant(formater(a, p))));

  // 12. Outil et docs : tout moteur trouve la lecture (description, schéma, capacités).
  const { outilsNas, ROLES_OUTILS_NAS } = await imp('mcp-nas.mjs');
  const t = outilsNas(() => {}, () => {}).find(x => x.name === 'services_nas');
  check('MCP services_nas : wealthfolio dans l’enum, paramètre montants', t?.inputSchema.properties.service.enum.includes('wealthfolio') && t.inputSchema.properties.montants?.type === 'boolean' && ['positions', 'comptes', 'resume'].every(a => t.inputSchema.properties.action.enum.includes(a)), t?.inputSchema);
  check('description : portefeuille bourse, lecture seule, montants sur accord', /PORTEFEUILLE BOURSE/.test(t?.description) && /wealthfolio/.test(t?.description) && /montants: true/.test(t?.description));
  check('services_nas offert au fil principal (coordination) et aux fils', ['coordination', 'fil', 'code'].every(r => ROLES_OUTILS_NAS.services_nas.includes(r)));
  const { FREQUENTS_ROLE } = await imp('mcp-socle.mjs').catch(() => ({}));
  check('services_nas listé d’office pour qui parle à l’utilisateur', !FREQUENTS_ROLE || FREQUENTS_ROLE.coordination.includes('services_nas'));
  const { lireCapacites } = await imp('capacites.mjs');
  const cap = JSON.stringify(lireCapacites(ROOT, { domaine: 'bourse' }));
  check('mes_capacites « bourse » : Wealthfolio, services_nas, montants sur accord', /Wealthfolio/.test(cap) && /services_nas/.test(cap) && /montants/.test(cap) && /En attente de toi/.test(cap), cap.slice(0, 400));
} catch (e) {
  ko++; console.log('ÉCHEC', 'exception', e.stack);
} finally {
  fauxWf.close(); rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
