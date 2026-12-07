// Lecture du portefeuille bourse par les agents (04/12/2026) : services_nas { service: 'wealthfolio', action: … }.
// Tous les moteurs (Claude, Codex, Gemini/Antigravity, Qwen local par utiliser_outil) passent par l'outil existant
// services_nas : aucun nouveau nom d'outil, donc rien à changer au garde (noyau).
//
// - LECTURE SEULE : Wealthfolio (NAS, http://100.64.0.10:8088, API REST /api/v1). Aucune route d'écriture n'est appelée
//   ici (ni activité, ni compte, ni import) : le client n'a que des lectures, l'action « ecrire » n'existe pas.
// - Niveaux (règle N3 : montants précis = privé). Sans accord : noms, poids en %, répartition en %, performance en %.
//   Les montants (quantités, valeurs, total, plus-values en euros) exigent { montants: true } ET un accord de l’utilisateur :
//   une carte « En attente de toi » oui/non (accords.deposer, ponctuel). Une fois dit oui dans un fil, toutes les lectures
//   suivantes de CE fil passent sans nouvelle carte (accord pour la conversation : demande validée/exécutée dans la table
//   demandes, même empreinte). Un autre fil = une nouvelle carte. Un refus = pas de montants ; pas de nouvelle carte
//   dans ce fil pendant 24 h (l'agent le dit à l’utilisateur).
// - Wealthfolio vide, injoignable ou sans mot de passe : repli sur le carnet Jacquard (server/bourse.mjs), DIT dans la réponse.
// - Chaque lecture est journalisée (journalGarde.noter) ; le contenu ne va qu'à l'agent (consigne : pas de recopie).
import { empreinte } from './accords.mjs';
import { confServices, lireCles, ErreurService } from './services-nas.mjs';

export const ACTIONS_BOURSE = {
  positions: 'titres détenus : nom, symbole, compte, poids %, performance % (avec montants: true et accord : quantité, prix, valeur, plus-value)',
  comptes: 'comptes (PEA, CTO…) et leur poids % (avec accord : valeur de chaque compte)',
  resume: 'vue d’ensemble : répartition par compte et par classe d’actif en %, principales lignes, performance % (avec accord : valeur totale)',
};
export const OUTIL_ACCORD = 'services_nas';
export const ENTREE_ACCORD = Object.freeze({ service: 'wealthfolio', acces: 'montants' });
export const PHRASE_ACCORD = 'Donner à ce fil l’accès à ton portefeuille bourse (montants, lecture seule)';
const REFUS_H = 24;
export const AUCUN_PORTEFEUILLE = 'aucun portefeuille importé dans Wealthfolio : l’utilisateur doit importer ses positions (CSV) dans Bourse > Portefeuille';
const NOTE_PRIVE = 'données privées de l’utilisateur : réponds-lui avec, mais ne les recopie nulle part (mémoire, fichiers, Suivi, autre fil)';

const arr = (n, d = 2) => n == null || !Number.isFinite(Number(n)) ? null : Math.round(Number(n) * 10 ** d) / 10 ** d;
// Montant Wealthfolio : nombre, chaîne décimale ou { base, local }. On garde la devise de base (celle du total).
const val = x => { if (x == null) return null; if (typeof x === 'object') return val(x.base ?? x.local ?? null); const n = Number(x); return Number.isFinite(n) ? n : null; };

// ------------------------------------------------------------------------------------------------ Client Wealthfolio
/**
 * Client en lecture seule. deps : { url, motDePasse: () => string|null, fetchImpl, delai_s }.
 * Session par cookie (POST /api/v1/auth/login) ; profil : en-tête x-wf-profile-scope (POST /api/v1/profiles/get_profile_state).
 * Session expirée (~1 h) ou profil refermé : reconnexion seule, une fois, puis la requête est rejouée.
 */
export function createWealthfolio({ url, motDePasse, fetchImpl = globalThis.fetch, delai_s = 15 }) {
  const base = String(url).replace(/\/+$/, '');
  let cookie = null, scope = undefined; // scope : undefined = pas encore lu ; null = pas de profil (version sans profils)

  async function brut(chemin, { methode = 'GET', corps = null, entetes = {} } = {}) {
    const h = { accept: 'application/json', ...entetes };
    if (cookie) h.cookie = cookie;
    if (corps != null) h['content-type'] = 'application/json';
    try { return await fetchImpl(`${base}/api/v1${chemin}`, { method: methode, headers: h, body: corps != null ? JSON.stringify(corps) : undefined, redirect: 'manual', signal: AbortSignal.timeout(delai_s * 1000) }); }
    catch (e) { throw new ErreurService('injoignable', `Wealthfolio injoignable (${e?.name === 'TimeoutError' ? `pas de réponse en ${delai_s} s` : e.message})`); }
  }
  const lireJson = async r => { const t = await r.text(); try { return t ? JSON.parse(t) : null; } catch { return t; } };

  async function connexion() {
    cookie = null; scope = undefined;
    const st = await lireJson(await brut('/auth/status'));
    if (st && st.requiresPassword === false) return; // pas de mot de passe sur cette instance
    const mdp = motDePasse();
    if (!mdp) throw new ErreurService('cle_absente', 'Wealthfolio : mot de passe absent du fichier secret (clé « wealthfolio ») — l’utilisateur ou un agent du NAS : /volume1/docker/apps/jacquard/secrets-services/ajouter-cle.sh wealthfolio (docs/services-nas.md)');
    const r = await brut('/auth/login', { methode: 'POST', corps: { password: mdp } });
    if (r.status === 401 || r.status === 403) throw new ErreurService('refuse', 'Wealthfolio refuse le mot de passe rangé pour Jacquard (changé ?) : à remettre avec ajouter-cle.sh wealthfolio');
    if (!r.ok) throw new ErreurService('erreur', `Wealthfolio : connexion HTTP ${r.status}`);
    const sc = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [r.headers.get('set-cookie')].filter(Boolean);
    cookie = sc.flatMap(c => String(c).split(/,(?=\s*[^;,=\s]+=)/)).map(c => c.split(';')[0].trim()).filter(Boolean).join('; ') || null;
    if (!cookie) throw new ErreurService('erreur', 'Wealthfolio : connexion sans cookie de session');
  }

  // Profil actif (Wealthfolio à profils) : sa portée va dans l'en-tête de chaque lecture. Un seul profil sans verrou : ouvert.
  async function lireScope() {
    const r = await brut('/profiles/get_profile_state', { methode: 'POST', corps: {} });
    if (r.status === 404) return null; // version sans profils
    if (r.status === 401) throw Object.assign(new Error('auth'), { auth: true });
    if (!r.ok) throw new ErreurService('erreur', `Wealthfolio : état du profil HTTP ${r.status}`);
    let s = await lireJson(r);
    if (!s?.session?.scopeId) {
      const ps = Array.isArray(s?.profiles) ? s.profiles : [];
      if (ps.length === 1 && !ps[0].lockEnabled) {
        await brut('/profiles/unlock_profile', { methode: 'POST', corps: { profileId: ps[0].id } });
        s = await lireJson(await brut('/profiles/get_profile_state', { methode: 'POST', corps: {} }));
      }
    }
    if (!s?.session?.scopeId) throw new ErreurService('coupe', 'Wealthfolio : aucun profil ouvert (profil verrouillé par un code ou plusieurs profils) : l’utilisateur doit l’ouvrir une fois dans Bourse > Portefeuille');
    return s.session.scopeId;
  }

  /** Lecture seule : GET, ou POST d'une requête (…/query) — jamais une route d'écriture (liste fermée ci-dessous). */
  async function lire(chemin, { methode = 'GET', corps = null } = {}) {
    if (!LECTURES_PERMISES.some(re => re.test(`${methode} ${chemin.split('?')[0]}`))) throw new ErreurService('ecriture', `Wealthfolio : « ${methode} ${chemin} » n’est pas une lecture permise`);
    for (let essai = 0; essai < 2; essai++) {
      try {
        if (!cookie && essai === 0) await connexion();
        if (scope === undefined) scope = await lireScope();
        const r = await brut(chemin, { methode, corps, entetes: scope ? { 'x-wf-profile-scope': scope } : {} });
        if (r.status === 401 || r.status === 423) { cookie = null; scope = undefined; if (essai === 0) { await connexion(); continue; } }
        if (r.status === 401) throw new ErreurService('refuse', 'Wealthfolio : session refusée après reconnexion');
        const corpsR = await lireJson(r);
        if (r.status === 400 && /PROFILE_/.test(JSON.stringify(corpsR || '')) && essai === 0) { scope = undefined; continue; }
        if (!r.ok) throw new ErreurService('erreur', `Wealthfolio : HTTP ${r.status} sur ${chemin.split('?')[0]}`);
        return corpsR;
      } catch (e) {
        if (e.auth && essai === 0) { await connexion(); continue; }
        throw e;
      }
    }
    throw new ErreurService('erreur', 'Wealthfolio : session impossible');
  }

  return {
    lire,
    async comptes() { return (await lire('/accounts')) || []; },
    async positions(accountIds) { return (await lire('/holdings/query', { methode: 'POST', corps: { filter: { type: 'accounts', accountIds } } })) || []; },
    async valorisations(accountIds) { const p = new URLSearchParams(); for (const a of accountIds) p.append('accountIds[]', a); return (await lire(`/valuations/latest?${p}`)) || []; },
    _etat: () => ({ connecte: !!cookie, scope }),
  };
}
// Les seules routes appelées (lecture). Tout le reste est refusé avant de partir (pas d'écriture possible par ce client).
const LECTURES_PERMISES = [/^GET \/accounts$/, /^POST \/holdings\/query$/, /^GET \/valuations\/latest$/, /^GET \/auth\/status$/];

// ------------------------------------------------------------------------------------------------ Mise en forme
/** Positions Wealthfolio → forme commune (montants compris : le filtrage par niveau vient après). */
export function normaliserWealthfolio(comptes, positions, valos = []) {
  const nomCompte = Object.fromEntries((comptes || []).map(c => [c.id, c.name]));
  const l = (positions || []).filter(h => h && String(h.holdingType || h.holding_type || 'security').toLowerCase() !== 'cash' && (Number(h.quantity) || 0) > 0).map(h => {
    const ins = h.instrument || h.asset || {};
    const valeur = val(h.marketValue), cout = val(h.costBasis), pv = val(h.unrealizedGain) ?? (valeur != null && cout != null ? valeur - cout : null);
    return {
      nom: ins.name || ins.symbol || h.symbol || '?', symbole: ins.symbol || h.symbol || null, compte: nomCompte[h.accountId] || null,
      classe: h.assetKind || ins.assetClass || ins.kind || null, devise: h.baseCurrency || ins.currency || null,
      quantite: arr(h.quantity, 6), prix: arr(val(h.price), 4), valeur: arr(valeur), cout: arr(cout), plus_value: arr(pv),
      perf_pct: cout > 0 && pv != null ? arr(pv / cout * 100) : (h.unrealizedGainPct != null ? arr(Math.abs(h.unrealizedGainPct) <= 5 ? h.unrealizedGainPct * 100 : h.unrealizedGainPct) : null),
    };
  });
  const liquidites = (valos || []).reduce((s, v) => s + (val(v.cashBalance) || 0) * (Number(v.fxRateToBase) || 1), 0);
  const devise = (valos || []).find(v => v.baseCurrency)?.baseCurrency || l.find(p => p.devise)?.devise || 'EUR';
  const date = (valos || []).map(v => v.valuationDate).filter(Boolean).sort().pop() || null;
  return { source: 'wealthfolio', devise, positions: l, liquidites: arr(liquidites), date, comptes: (comptes || []).filter(c => c.isActive !== false && !c.isArchived).map(c => ({ id: c.id, nom: c.name, type: c.accountType || null, devise: c.currency || null })) };
}

/** Résumé du carnet Jacquard (bourse.mjs › resume) → forme commune. */
export function normaliserCarnet(r) {
  return { source: 'carnet', devise: 'EUR', date: r?.date_dernier_cours || null, liquidites: null, comptes: [{ id: 'carnet', nom: 'Carnet Jacquard', type: null, devise: 'EUR' }],
    positions: (r?.positions || []).filter(p => (Number(p.quantite) || 0) > 0).map(p => ({ nom: p.nom, symbole: p.symbole, compte: 'Carnet Jacquard', classe: p.classe || null, devise: 'EUR', quantite: p.quantite, prix: p.cours ?? null, valeur: p.valeur ?? null, cout: p.investi ?? null, plus_value: p.plus_value_latente ?? null, perf_pct: p.perf_pct ?? null })) };
}

const somme = l => l.reduce((s, x) => s + (Number(x) || 0), 0);
const pct = (x, t) => t > 0 ? arr(x / t * 100, 1) : null;
function grouper(pos, cle, total) {
  const m = new Map();
  for (const p of pos) { const k = p[cle] || 'autre'; m.set(k, (m.get(k) || 0) + (p.valeur || 0)); }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ nom: k, poids_pct: pct(v, total), _valeur: v }));
}

/** Mise en forme d'une action, AVEC ou SANS montants (sans : uniquement noms, %, dates). Pure. */
export function formater(action, p, { montants = false } = {}) {
  const pos = [...p.positions].sort((a, b) => (b.valeur || 0) - (a.valeur || 0));
  const total = somme(pos.map(x => x.valeur)), cout = somme(pos.map(x => x.cout));
  const pvTot = somme(pos.map(x => x.plus_value));
  const perf = cout > 0 ? arr(pvTot / cout * 100) : null;
  const ligne = x => ({ nom: x.nom, symbole: x.symbole, compte: x.compte, classe: x.classe, poids_pct: pct(x.valeur || 0, total), perf_pct: x.perf_pct,
    ...(montants ? { quantite: x.quantite, prix: x.prix, valeur: x.valeur, cout: x.cout, plus_value: x.plus_value, devise: x.devise } : {}) });
  const sans = o => { if (montants) return o; const c = { ...o }; delete c._valeur; return c; };
  const enClair = l => l.map(x => montants ? { nom: x.nom, poids_pct: x.poids_pct, valeur: arr(x._valeur) } : sans(x));
  const commun = { source: p.source === 'wealthfolio' ? 'Wealthfolio (NAS)' : 'carnet Jacquard', date: p.date, niveau: montants ? 'montants (accord de l’utilisateur pour ce fil)' : 'pourcentages seulement (sans montant)' };
  if (action === 'positions') return { ...commun, nombre: pos.length, positions: pos.map(ligne), ...(montants ? { valeur_totale: arr(total), devise: p.devise } : {}) };
  if (action === 'comptes') {
    const parCompte = grouper(pos, 'compte', total);
    return { ...commun, comptes: p.comptes.map(c => { const g = parCompte.find(x => x.nom === c.nom); return { nom: c.nom, type: c.type, devise: c.devise, poids_pct: g?.poids_pct ?? 0, positions: pos.filter(x => x.compte === c.nom).length, ...(montants ? { valeur: arr(g?._valeur ?? 0) } : {}) }; }) };
  }
  // resume
  return { ...commun, nombre_positions: pos.length, performance_latente_pct: perf,
    repartition_comptes: enClair(grouper(pos, 'compte', total)), repartition_classes: enClair(grouper(pos, 'classe', total)),
    principales: pos.slice(0, 10).map(x => ({ nom: x.nom, symbole: x.symbole, poids_pct: pct(x.valeur || 0, total), perf_pct: x.perf_pct, ...(montants ? { valeur: x.valeur } : {}) })),
    ...(montants ? { valeur_totale: arr(total), cout_total: arr(cout), plus_value_latente: arr(pvTot), liquidites: p.liquidites, devise: p.devise } : {}) };
}

// ------------------------------------------------------------------------------------------------ Accord pour le fil
/**
 * Où en est l'accord « montants » dans CE fil ? Lit la table demandes (même empreinte : outil services_nas, wealthfolio).
 * Rend { etat: 'accorde'|'refuse'|'attente'|'aucun', id }. Une demande validée (pas encore relue) est consommée ici.
 */
export function accordDuFil({ db, accords, th, maintenant = Date.now() }) {
  if (!th) return { etat: 'aucun' };
  const emp = empreinte(OUTIL_ACCORD, ENTREE_ACCORD);
  const l = db.raw.prepare(`SELECT id, statut, repondu_le FROM demandes WHERE thread_id = ? AND detail LIKE ? ORDER BY id DESC LIMIT 20`).all(th, `%"empreinte":"${emp}"%`);
  const ex = l.find(d => d.statut === 'executee');
  if (ex) return { etat: 'accorde', id: ex.id };
  const va = l.find(d => d.statut === 'validee');
  if (va) { const id = accords.consommer(th, OUTIL_ACCORD, { ...ENTREE_ACCORD }); return id ? { etat: 'accorde', id } : { etat: 'accorde', id: va.id }; }
  const d = l[0];
  if (d?.statut === 'ouverte') return { etat: 'attente', id: d.id };
  if (d?.statut === 'refusee' && (!d.repondu_le || maintenant - Date.parse(d.repondu_le) < REFUS_H * 3600e3)) return { etat: 'refuse', id: d.id };
  return { etat: 'aucun' };
}

// ------------------------------------------------------------------------------------------------ Route
let clientPartage = null, clePartage = '';
function clientParDefaut(root) {
  const c = confServices(root), s = c.services.wealthfolio;
  if (!c.actif || !s) throw new ErreurService('inconnu', 'Wealthfolio n’est pas déclaré dans config/services-nas.yaml');
  if (!s.actif) throw new ErreurService('coupe', 'Wealthfolio est coupé dans config/services-nas.yaml');
  const url = process.env.JACQUARD_WEALTHFOLIO_URL || s.url; // essai : un faux Wealthfolio local
  if (!clientPartage || clePartage !== url) { clientPartage = createWealthfolio({ url, motDePasse: () => { const k = lireCles()?.wealthfolio || {}; return k.mot_de_passe || k.cle || null; }, delai_s: c.delai_s }); clePartage = url; }
  return clientPartage;
}
let carnetPartage = null;
async function carnetParDefaut(root, db) {
  if (!carnetPartage) {
    const { createBourse } = await import('./bourse.mjs');
    const { join } = await import('node:path');
    carnetPartage = createBourse({ db, dataDir: join(root, 'data'), confFichier: join(root, 'config', 'bourse.yaml') });
  }
  return carnetPartage.resume();
}

/**
 * services_nas { service: 'wealthfolio', action, montants } → [code, corps].
 * ctx : { root, from, th, proprio, accords, db, journalGarde, incognito, client (tests), carnet (tests) }
 */
export async function routeBourse(b, ctx) {
  const { from, th, proprio, accords, db, journalGarde } = ctx;
  const action = String(b.action || 'resume');
  const noter = (decision, regle) => { try { journalGarde?.noter?.({ fil: th, projet: from, outil: 'services_nas', cible: `wealthfolio ${action}${b.montants ? ' (montants)' : ''}`, decision, regle }); } catch {} };
  if (!ACTIONS_BOURSE[action]) return [400, { error: `Wealthfolio : action « ${action} » inconnue. Lecture seule : ${Object.keys(ACTIONS_BOURSE).join(', ')}. Aucune écriture (ni ordre, ni activité, ni import) n’est possible par Jacquard.` }];
  if (proprio && proprio !== 'proprio') return [403, { error: 'portefeuille de l’utilisateur : réservé à ses projets' }];
  if (ctx.incognito) return [403, { error: 'fil incognito : pas de données personnelles' }];

  // 1. Niveau : montants seulement avec l'accord de l’utilisateur pour ce fil.
  let montants = false, carte = null, refus = null;
  if (b.montants === true || b.montants === 'true') {
    const a = accordDuFil({ db, accords, th });
    if (a.etat === 'accorde') montants = true;
    else if (a.etat === 'refuse') refus = `L’utilisateur a refusé l’accès aux montants dans ce fil (Q${a.id}) : pourcentages seulement. Ne redemande pas ; dis-le-lui s’il te demande des montants.`;
    else {
      const r = accords.deposer({ proprio: proprio || 'proprio', from, th, outil: OUTIL_ACCORD, input: { ...ENTREE_ACCORD }, ponctuel: true, phrase: PHRASE_ACCORD,
        raison: 'portefeuille bourse : montants privés (N3), lecture seule, pour ce fil seulement ; un oui vaut pour toute cette conversation', cible: 'Wealthfolio : quantités, valeurs, total' });
      carte = { en_attente: true, demande: r.numero, info: `${r.numero} : carte « ${PHRASE_ACCORD} » ${r.deja ? 'déjà ' : ''}dans « En attente de toi ». En attendant, voici la vue SANS montant (pourcentages). Si l’utilisateur dit oui, tu seras relancé : refais alors cette même lecture avec montants: true, puis toutes les lectures de ce fil auront les montants sans nouvelle carte. Ne contourne pas.` };
    }
  }

  // 2. Données : Wealthfolio, sinon carnet Jacquard (repli dit, jamais caché).
  let p = null, repli = null;
  try {
    const wf = ctx.client || clientParDefaut(ctx.root);
    const comptes = (await wf.comptes()).filter(c => c.isActive !== false && !c.isArchived);
    if (comptes.length) {
      const ids = comptes.map(c => c.id);
      const [hold, valos] = await Promise.all([wf.positions(ids), wf.valorisations(ids).catch(() => [])]);
      p = normaliserWealthfolio(comptes, hold, valos);
    }
    if (!p?.positions.length) repli = 'Wealthfolio ne contient aucune position';
  } catch (e) { repli = `Wealthfolio indisponible (${e.message})`; }
  if (repli) {
    let c = null;
    try { c = normaliserCarnet(await (ctx.carnet ? ctx.carnet() : carnetParDefaut(ctx.root, db))); } catch {}
    if (!c?.positions.length) {
      noter('autorisé', `lecture bourse : rien à lire (${repli} ; carnet Jacquard vide)`);
      return [200, { service: 'Wealthfolio (portefeuille)', action, vide: true, info: AUCUN_PORTEFEUILLE, detail: `${repli} ; le carnet Jacquard est vide aussi.`, ...(carte || {}) }];
    }
    p = c; repli = `${repli} : repli sur le carnet Jacquard (opérations notées dans la page Bourse), dis-le à l’utilisateur`;
  }

  const corps = { service: 'Wealthfolio (portefeuille)', action, ...formater(action, p, { montants }), lecture_seule: 'aucun ordre, aucune écriture possible',
    ...(repli ? { repli } : {}), ...(refus ? { refus } : {}), ...(carte || {}),
    ...(montants ? { note: NOTE_PRIVE } : !b.montants ? { montants_disponibles: 'avec montants: true (carte oui/non à l’utilisateur, une fois par fil)' } : {}) };
  noter(montants ? 'accordé' : 'autorisé', montants ? 'lecture bourse avec montants : accord de l’utilisateur pour ce fil' : 'lecture bourse sans montant (pourcentages)');
  return [200, corps];
}
