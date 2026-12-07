// Sources de marché de la page Bourse, toutes GRATUITES et sans clé :
//  - Ghostfolio (open source, auto-hébergé sur le NAS) : le portefeuille, ses cours quotidiens, sa performance ;
//  - Yahoo Finance (API publique du site) : recherche de titres, cours en direct (différé de quelques minutes), actualités ;
//  - Nasdaq (calendrier public des introductions en bourse) : IPO à venir, récentes, déposées ;
//  - ISO 10383 (liste officielle des places de marché, iso20022.org) : nouvelles places boursières.
// Aucune de ces fonctions ne passe d'ordre : il n'existe AUCUN code d'achat ou de vente chez un courtier dans Jacquard.

const UA = 'Mozilla/5.0 (Jacquard; suivi de portefeuille personnel)';

export async function lire(url, { fetchImpl = fetch, ms = 15_000, json = true, ...opts } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetchImpl(url, { ...opts, signal: ctl.signal, headers: { 'user-agent': UA, accept: json ? 'application/json' : '*/*', ...(opts.headers || {}) } });
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status} (${new URL(url).host})`), { status: r.status });
    return json ? await r.json() : await r.text();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`délai dépassé (${new URL(url).host})`);
    throw e;
  } finally { clearTimeout(t); }
}

// ---------- Yahoo Finance ----------
// « air.fr » (ancien format du carnet) → « AIR.PA » ; un symbole Yahoo est rendu tel quel en majuscules.
const SUFFIXES = { fr: '.PA', us: '', de: '.DE', uk: '.L', nl: '.AS', it: '.MI', es: '.MC', be: '.BR', ch: '.SW', jp: '.T' };
export function versYahoo(source) {
  const m = String(source).trim().match(/^([\w-]+)\.([a-z]{2})$/);
  return m && m[2] in SUFFIXES ? m[1].toUpperCase() + SUFFIXES[m[2]] : String(source).trim().toUpperCase();
}

// Les contrats à terme et options (ex. « Micro NVIDIA Futures ») ne sont pas des placements de long terme : écartés.
// Ordre : actions, ETF, fonds, cryptos, indices ; la pertinence de Yahoo est gardée à l'intérieur de chaque type.
const RANG_TYPE = { EQUITY: 0, ETF: 1, MUTUALFUND: 2, CRYPTOCURRENCY: 3, INDEX: 4 };
export function lireRecherche(j) {
  return (j?.quotes || []).filter(q => q.symbol && q.isYahooFinance !== false && !/^(FUTURE|OPTION)$/i.test(q.quoteType || ''))
    .map((q, i) => ({ q, i, r: RANG_TYPE[String(q.quoteType || '').toUpperCase()] ?? 5 })).sort((a, b) => a.r - b.r || a.i - b.i).map(({ q }) => q)
    .map(q => ({
    symbole: q.symbol, nom: q.longname || q.shortname || q.symbol, bourse: q.exchDisp || q.exchange || '',
    type: q.typeDisp || q.quoteType || '', secteur: q.sectorDisp || q.sector || null, industrie: q.industryDisp || q.industry || null,
  }));
}
export function lireActualites(j) {
  return (j?.news || []).filter(n => n.title && n.link).map(n => ({
    titre: n.title, source: n.publisher || '', lien: n.link,
    date: n.providerPublishTime ? new Date(n.providerPublishTime * 1000).toISOString() : null,
    symboles: n.relatedTickers || [],
  }));
}
export async function rechercher(q, { fetchImpl, actualites = 0 } = {}) {
  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=${actualites}&lang=fr-FR&region=FR`;
  const j = await lire(url, { fetchImpl });
  return { titres: lireRecherche(j), actualites: lireActualites(j) };
}

// Cours « en direct » : méta du graphique intrajournalier (prix du marché, clôture de la veille, devise, place).
export function lireCotation(j) {
  const m = j?.chart?.result?.[0]?.meta;
  if (!m || !Number.isFinite(m.regularMarketPrice)) return null;
  const veille = Number.isFinite(m.chartPreviousClose) ? m.chartPreviousClose : (Number.isFinite(m.previousClose) ? m.previousClose : null);
  return {
    symbole: m.symbol, prix: m.regularMarketPrice, veille, devise: m.currency || null, bourse: m.fullExchangeName || m.exchangeName || null,
    nom: m.longName || m.shortName || null,
    variation_pct: veille ? Math.round((m.regularMarketPrice / veille - 1) * 10000) / 100 : null,
    heure: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString() : null,
  };
}
export async function coter(symbole, { fetchImpl } = {}) {
  const s = versYahoo(symbole);
  const j = await lire(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?range=1d&interval=5m`, { fetchImpl });
  const c = lireCotation(j);
  if (!c) throw new Error(`pas de cours pour ${s}`);
  return c;
}
// Clôtures quotidiennes (pour le carnet local, quand Ghostfolio n'est pas branché).
export async function clotures(symbole, { fetchImpl, plage = '5d' } = {}) {
  const s = versYahoo(symbole);
  const j = await lire(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?range=${plage}&interval=1d`, { fetchImpl });
  const res = j?.chart?.result?.[0];
  const ts = res?.timestamp || [], cl = res?.indicators?.quote?.[0]?.close || [];
  const out = [];
  for (let i = 0; i < ts.length; i++) if (Number.isFinite(cl[i])) out.push({ date: new Date(ts[i] * 1000).toISOString().slice(0, 10), cloture: Math.round(cl[i] * 10000) / 10000 });
  if (!out.length) throw new Error(`symbole inconnu (${s})`);
  return out;
}

// ---------- Nasdaq : calendrier des introductions en bourse ----------
const dateUS = d => { const m = String(d || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null; };
const nombre = v => { const n = Number(String(v ?? '').replace(/[$,\s]/g, '')); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null; };
export function lireIpo(j) {
  const d = j?.data || {};
  const ligne = (type, r, date) => ({
    type, cle: String(r.dealID || `${r.proposedTickerSymbol}-${r.companyName}`), titre: r.companyName || '',
    symbole: r.proposedTickerSymbol || null, place: r.proposedExchange || 'Nasdaq/NYSE', date,
    detail: { prix: r.proposedSharePrice || null, actions: r.sharesOffered || null, montant_usd: nombre(r.dollarValueOfSharesOffered) },
  });
  return [
    ...(d.upcoming?.upcomingTable?.rows || []).map(r => ligne('ipo_a_venir', r, dateUS(r.expectedPriceDate))),
    ...(d.priced?.rows || []).map(r => ligne('ipo_recente', r, dateUS(r.pricedDate))),
    ...(d.filed?.rows || []).map(r => ligne('ipo_deposee', r, dateUS(r.filedDate))),
  ];
}
export async function calendrierIpo(mois, { fetchImpl } = {}) {
  return lireIpo(await lire(`https://api.nasdaq.com/api/ipo/calendar?date=${mois}`, { fetchImpl }));
}

// ---------- ISO 10383 : places de marché (MIC) ----------
export function lireCsvSimple(texte) {
  const lignes = [];
  let champ = '', ligne = [], guill = false;
  const t = String(texte).replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (guill) {
      if (c === '"' && t[i + 1] === '"') { champ += '"'; i++; } else if (c === '"') guill = false; else champ += c;
    } else if (c === '"') guill = true;
    else if (c === ',') { ligne.push(champ); champ = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; ligne.push(champ); champ = ''; if (ligne.some(x => x !== '')) lignes.push(ligne); ligne = []; }
    else champ += c;
  }
  if (champ !== '' || ligne.length) { ligne.push(champ); lignes.push(ligne); }
  return lignes;
}
// Nouvelles places : MIC actifs créés depuis « depuis » (AAAA-MM-JJ). Les segments (SGMT) et les simples services de
// déclaration (APPA, ARMS…) sont écartés : on garde les marchés où l'on peut coter des titres.
const CATEGORIES_MARCHE = new Set(['RMKT', 'MLTF', 'OTFS', 'SINT', 'NSPD', 'OTHR', 'IDQS', 'TRFS', 'CASP']);
export function nouvellesPlaces(texte, depuis) {
  const [entete, ...rows] = lireCsvSimple(texte);
  if (!entete) return [];
  const i = n => entete.indexOf(n);
  const k = { mic: i('MIC'), op: i('OPRT/SGMT'), nom: i('MARKET NAME-INSTITUTION DESCRIPTION'), cat: i('MARKET CATEGORY CODE'), pays: i('ISO COUNTRY CODE (ISO 3166)'), ville: i('CITY'), site: i('WEBSITE'), statut: i('STATUS'), cree: i('CREATION DATE'), acr: i('ACRONYM') };
  if (k.mic < 0 || k.cree < 0) throw new Error('liste ISO 10383 : en-tête inattendu');
  const lim = String(depuis).replace(/-/g, '');
  return rows.filter(r => r[k.statut] === 'ACTIVE' && r[k.op] === 'OPRT' && (r[k.cree] || '') >= lim && CATEGORIES_MARCHE.has(r[k.cat]))
    .map(r => ({
      type: 'place', cle: r[k.mic], titre: r[k.nom], symbole: r[k.acr] || r[k.mic], place: [r[k.ville], r[k.pays]].filter(Boolean).join(', '),
      date: `${r[k.cree].slice(0, 4)}-${r[k.cree].slice(4, 6)}-${r[k.cree].slice(6, 8)}`,
      detail: { categorie: r[k.cat], site: r[k.site] ? `https://${r[k.site].toLowerCase().replace(/^https?:\/\//, '')}` : null },
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
}
export async function placesIso(depuis, { fetchImpl } = {}) {
  const t = await lire('https://www.iso20022.org/sites/default/files/ISO10383_MIC/ISO10383_MIC.csv', { fetchImpl, json: false, ms: 30_000 });
  return nouvellesPlaces(t, depuis);
}

// ---------- Ghostfolio ----------
// Le jeton de sécurité (celui qui sert à se connecter à Ghostfolio) est lu dans un fichier hors du dépôt
// (~/.jacquard/ghostfolio-jeton.txt, droits 600) ; il n'est jamais écrit dans la base ni envoyé à un modèle.
export function createGhostfolio({ url, lireJeton, ecrireJeton = null, fetchImpl = fetch }) {
  let auth = null, authJusqua = 0;
  const base = () => String(url() || '').replace(/\/+$/, '');
  async function appel(chemin, { methode = 'GET', corps = null, sansAuth = false } = {}) {
    const headers = { 'content-type': 'application/json' };
    if (!sansAuth) headers.authorization = `Bearer ${await jetonSession()}`;
    const envoi = () => lire(base() + chemin, { fetchImpl, method: methode, headers, body: corps ? JSON.stringify(corps) : undefined, ms: 20_000 });
    try { return await envoi(); }
    catch (e) {
      // Session expirée (Ghostfolio redémarré, jeton changé) : une nouvelle connexion, un seul nouvel essai.
      if (e.status !== 401 || sansAuth) throw e;
      auth = null; headers.authorization = `Bearer ${await jetonSession()}`;
      return envoi();
    }
  }
  async function jetonSession() {
    if (auth && Date.now() < authJusqua) return auth;
    const jeton = lireJeton();
    if (!jeton) throw Object.assign(new Error('Ghostfolio pas encore relié (aucun jeton)'), { code: 409 });
    let r;
    try { r = await lire(`${base()}/api/v1/auth/anonymous`, { fetchImpl, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accessToken: jeton }) }); }
    catch (e) { if (e.status !== 404) throw e; r = await lire(`${base()}/api/v1/auth/anonymous/${encodeURIComponent(jeton)}`, { fetchImpl }); }
    if (!r?.authToken) throw new Error('Ghostfolio a refusé le jeton');
    auth = r.authToken; authJusqua = Date.now() + 30 * 60e3;
    return auth;
  }
  return {
    configure: () => !!base(),
    relie: () => !!lireJeton(),
    async sante() {
      if (!base()) return { configure: false, joignable: false };
      try { const s = await lire(`${base()}/api/v1/health`, { fetchImpl, ms: 5000 }); return { configure: true, joignable: true, relie: !!lireJeton(), etat: s?.status || 'OK' }; }
      catch (e) { return { configure: true, joignable: false, relie: !!lireJeton(), erreur: e.message }; }
    },
    // Premier branchement : crée l'utilisateur Ghostfolio de l’utilisateur (le premier est administrateur de SON instance),
    // range le jeton, règle euro + français. Refusé si un jeton existe déjà.
    async initialiser() {
      if (lireJeton()) throw Object.assign(new Error('Ghostfolio est déjà relié'), { code: 409 });
      if (!ecrireJeton) throw new Error('écriture du jeton impossible');
      const r = await appel('/api/v1/user', { methode: 'POST', sansAuth: true });
      if (!r?.accessToken) throw new Error("Ghostfolio n'a pas rendu de jeton (inscription fermée ?)");
      ecrireJeton(r.accessToken);
      auth = r.authToken || null; authJusqua = auth ? Date.now() + 30 * 60e3 : 0;
      try { await appel('/api/v1/user/setting', { methode: 'PUT', corps: { baseCurrency: 'EUR', language: 'fr', locale: 'fr-FR' } }); } catch {}
      return { ok: true };
    },
    details: () => appel('/api/v1/portfolio/details?range=max'),
    performance: () => appel('/api/v2/portfolio/performance?range=max').catch(() => appel('/api/v1/portfolio/performance?range=max')),
    importer: activites => appel('/api/v1/import', { methode: 'POST', corps: { activities: activites } }),
  };
}

// Normalise le portefeuille de Ghostfolio (les noms de champs ont varié selon les versions).
const pct = v => (Number.isFinite(v) ? Math.round(v * 10000) / 100 : null);
const deux = v => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
export function lirePortefeuilleGhostfolio(details, perf = null) {
  const brut = details?.holdings || {};
  const liste = Array.isArray(brut) ? brut : Object.values(brut);
  const positions = liste.filter(h => h && (h.quantity ?? 1) > 0).map(h => ({
    symbole: h.symbol, nom: h.name || h.symbol, quantite: h.quantity ?? null, cours: h.marketPrice ?? null, devise: h.currency || null,
    valeur: deux(h.valueInBaseCurrency ?? h.value ?? null), investi: deux(h.investment ?? null),
    poids_pct: pct(h.allocationInPercentage ?? null),
    perf_pct: pct(h.netPerformancePercentWithCurrencyEffect ?? h.netPerformancePercent ?? null),
    plus_value_latente: deux(h.netPerformanceWithCurrencyEffect ?? h.netPerformance ?? null),
    classe: h.assetClass || null, sous_classe: h.assetSubClass || null,
    secteurs: (h.sectors || []).map(s => s.name).filter(Boolean), pays: (h.countries || []).map(c => c.code || c.name).filter(Boolean),
    source: h.dataSource || null,
  })).sort((a, b) => (b.valeur ?? 0) - (a.valeur ?? 0));
  const s = details?.summary || {}, p = perf?.performance || {};
  return {
    source: 'ghostfolio', positions,
    totaux: {
      valeur: deux(p.currentValueInBaseCurrency ?? p.currentValue ?? s.currentValueInBaseCurrency ?? s.currentValue ?? positions.reduce((a, x) => a + (x.valeur || 0), 0)),
      investi: deux(p.totalInvestment ?? s.totalInvestment ?? null),
      plus_value_latente: deux(p.netPerformanceWithCurrencyEffect ?? p.netPerformance ?? s.netPerformanceWithCurrencyEffect ?? s.netPerformance ?? null),
      plus_value_latente_pct: pct(p.netPerformancePercentageWithCurrencyEffect ?? p.netPerformancePercentage ?? s.netPerformancePercentageWithCurrencyEffect ?? s.netPerformancePercentage ?? null),
      dividendes: deux(s.dividendInBaseCurrency ?? s.dividend ?? null),
    },
    courbe: (perf?.chart || []).filter(x => x.date).map(x => ({ date: x.date, valeur: deux(x.valueWithCurrencyEffect ?? x.value ?? x.netWorth ?? null), investi: deux(x.totalInvestment ?? null) })).filter(x => x.valeur != null),
  };
}

// Opération du carnet → activité Ghostfolio (achat, vente, dividende, frais). Dépôts et retraits : rien à envoyer.
export function versActiviteGhostfolio(op) {
  const type = { achat: 'BUY', vente: 'SELL', dividende: 'DIVIDEND', frais: 'FEE' }[op.type];
  if (!type) return null;
  return {
    currency: op.devise || 'EUR', dataSource: type === 'FEE' ? 'MANUAL' : 'YAHOO', date: `${op.date}T00:00:00.000Z`,
    fee: op.frais || 0, quantity: op.quantite ?? 1, symbol: type === 'FEE' ? 'Frais' : versYahoo(op.symbole), type,
    unitPrice: op.prix ?? 0, comment: op.note || 'Ajouté depuis Jacquard',
  };
}
