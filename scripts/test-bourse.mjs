// Test du module Bourse v2 : base en mémoire, petit serveur HTTP qui délègue à handle(), et un faux « Internet »
// (Yahoo, Nasdaq, ISO 10383, Ghostfolio) : aucun appel réseau réel, aucun modèle appelé.
// Lancer : node scripts/test-bourse.mjs
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createBourse, contexteSansMontant } from '../server/bourse.mjs';
import { nouvellesPlaces, lireIpo, versYahoo, lirePortefeuilleGhostfolio, versActiviteGhostfolio } from '../server/bourse-marche.mjs';

let ko = 0, n = 0;
const verifie = (nom, cond, detail = '') => { n++; console.log(`${cond ? 'OK ' : 'ECHEC'} ${nom} ${cond ? '' : detail}`); if (!cond) ko++; };
const j = (k) => new Date(Date.now() - k * 864e5).toISOString().slice(0, 10);
const tmp = mkdtempSync(join(tmpdir(), 'bourse-'));

// ---------- Faux Internet ----------
const appels = [];
const MIC = `"MIC","OPERATING MIC","OPRT/SGMT","MARKET NAME-INSTITUTION DESCRIPTION","LEGAL ENTITY NAME","LEI","MARKET CATEGORY CODE","ACRONYM","ISO COUNTRY CODE (ISO 3166)","CITY","WEBSITE","STATUS","CREATION DATE","LAST UPDATE DATE","LAST VALIDATION DATE","EXPIRY DATE","COMMENTS"
"NEWX","NEWX","OPRT","NOUVELLE BOURSE, ""TEST""","NB SA","","RMKT","NBX","FR","PARIS","WWW.NBX.FR","ACTIVE","${j(30).replace(/-/g, '')}","","","",""
"OLDX","OLDX","OPRT","VIEILLE BOURSE","VB","","RMKT","","DE","BERLIN","","ACTIVE","20010101","","","",""
"SEGX","NEWX","SGMT","SEGMENT","NB SA","","RMKT","","FR","PARIS","","ACTIVE","${j(20).replace(/-/g, '')}","","","",""
"APAX","APAX","OPRT","SERVICE DE DECLARATION","X","","APPA","","GB","LONDON","","ACTIVE","${j(10).replace(/-/g, '')}","","","",""
"DEAD","DEAD","OPRT","BOURSE FERMEE","X","","RMKT","","IT","ROMA","","EXPIRED","${j(10).replace(/-/g, '')}","","","",""
`;
const NASDAQ = { data: {
  upcoming: { upcomingTable: { rows: [{ dealID: 'u1', proposedTickerSymbol: 'SOLR', companyName: 'Solar Future Inc', proposedExchange: 'NASDAQ Global', proposedSharePrice: '15.00-17.00', sharesOffered: '1,000,000', expectedPriceDate: '12/31/2099', dollarValueOfSharesOffered: '$16,000,000' }] } },
  priced: { rows: [{ dealID: 'p1', proposedTickerSymbol: 'AIX', companyName: 'AI Chips Corp', proposedExchange: 'NYSE', proposedSharePrice: '20.00', sharesOffered: '5,000,000', pricedDate: new Date(Date.now() - 5 * 864e5).toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' }), dollarValueOfSharesOffered: '$100,000,000' }] },
  filed: { rows: [{ dealID: 'f1', proposedTickerSymbol: 'GOLDZ', companyName: 'Gold Miner SA', filedDate: '11/01/2026', dollarValueOfSharesOffered: '$50,000,000' }] },
} };
const PRIX = { 'AIR.PA': 160, AAPL: 210, GLD: 250, NVDA: 180 };
let gfJeton = null, gfPanne = false;
const gfImports = [];
const reponse = (corps, statut = 200) => ({ ok: statut < 400, status: statut, json: async () => corps, text: async () => (typeof corps === 'string' ? corps : JSON.stringify(corps)) });
async function fauxFetch(url, opts = {}) {
  const u = new URL(url); appels.push(u.host + u.pathname);
  if (u.host === 'query1.finance.yahoo.com' && u.pathname.startsWith('/v8/finance/chart/')) {
    const s = decodeURIComponent(u.pathname.split('/').pop());
    if (!(s in PRIX)) return reponse({ chart: { result: null, error: { code: 'Not Found' } } }, 404);
    const ts = [0, 1, 2].map(k => Math.floor((Date.now() - (2 - k) * 864e5) / 1000));
    return reponse({ chart: { result: [{ meta: { symbol: s, regularMarketPrice: PRIX[s], chartPreviousClose: PRIX[s] / 1.02, currency: s === 'AIR.PA' ? 'EUR' : 'USD', fullExchangeName: 'Test', longName: `Nom ${s}`, regularMarketTime: ts[2] }, timestamp: ts, indicators: { quote: [{ close: [PRIX[s] - 2, PRIX[s] - 1, PRIX[s]] }] } }] } });
  }
  if (u.host === 'query1.finance.yahoo.com' && u.pathname === '/v1/finance/search') {
    const q = u.searchParams.get('q');
    return reponse({ quotes: [{ symbol: 'XNVDA=F', shortname: 'Micro NVIDIA Futures', quoteType: 'FUTURE', isYahooFinance: true }, { symbol: 'NVDA', quoteType: 'EQUITY', longname: 'NVIDIA Corporation', exchDisp: 'NASDAQ', typeDisp: 'Equity', sectorDisp: 'Technology', isYahooFinance: true }],
      news: Number(u.searchParams.get('newsCount')) ? [{ title: `Actu ${q}`, publisher: 'Presse', link: `https://exemple.test/${encodeURIComponent(q)}`, providerPublishTime: Math.floor(Date.now() / 1000) }] : [] });
  }
  if (u.host === 'api.nasdaq.com') return reponse(NASDAQ);
  if (u.host === 'www.iso20022.org') return reponse(MIC);
  if (u.host === 'gf.test') {
    const corps = opts.body ? JSON.parse(opts.body) : null;
    const auth = (opts.headers || {}).authorization;
    if (u.pathname === '/api/v1/health') return reponse({ status: 'OK' });
    if (u.pathname === '/api/v1/user' && opts.method === 'POST') { gfJeton = 'jeton-secret-test'; return reponse({ accessToken: gfJeton, authToken: 'auth-1', role: 'ADMIN' }, 201); }
    if (u.pathname === '/api/v1/auth/anonymous') return corps?.accessToken === gfJeton ? reponse({ authToken: `auth-2-${gfJeton}` }) : reponse({}, 403);
    if (gfPanne) return reponse({ message: 'en panne' }, 503);
    if (auth !== 'Bearer auth-1' && auth !== `Bearer auth-2-${gfJeton}`) return reponse({ message: 'Unauthorized' }, 401);
    if (u.pathname === '/api/v1/user/setting') return reponse({});
    if (u.pathname === '/api/v1/import') { gfImports.push(...corps.activities); return reponse({ activities: corps.activities }, 201); }
    if (u.pathname === '/api/v1/portfolio/details') return reponse({ holdings: {
      NVDA: { symbol: 'NVDA', name: 'NVIDIA', quantity: 3, marketPrice: 180, currency: 'USD', valueInBaseCurrency: 500, investment: 400, allocationInPercentage: 0.625, netPerformancePercentWithCurrencyEffect: 0.25, netPerformanceWithCurrencyEffect: 100, assetClass: 'EQUITY', sectors: [{ name: 'Technology', weight: 1 }], countries: [{ code: 'US' }], dataSource: 'YAHOO' },
      GLD: { symbol: 'GLD', name: 'SPDR Gold', quantity: 1, marketPrice: 250, currency: 'USD', valueInBaseCurrency: 300, investment: 280, allocationInPercentage: 0.375, netPerformancePercent: 0.0714, assetClass: 'COMMODITY', sectors: [], countries: [] },
    }, summary: { currentValueInBaseCurrency: 800, totalInvestment: 680, netPerformance: 120, netPerformancePercentage: 0.1765, dividendInBaseCurrency: 4 } });
    if (u.pathname === '/api/v2/portfolio/performance') return reponse({ performance: { currentValueInBaseCurrency: 800, totalInvestment: 680, netPerformance: 120, netPerformancePercentage: 0.1765 }, chart: [{ date: j(2), value: 780, totalInvestment: 680 }, { date: j(1), value: 800, totalInvestment: 680 }] });
    return reponse({}, 404);
  }
  throw new Error(`appel réseau inattendu : ${url}`);
}

// ---------- Instance de test ----------
const confFichier = join(tmp, 'bourse.yaml');
writeFileSync(confFichier, `ghostfolio:\n  url: ''\n  jeton: ${join(tmp, 'gf-jeton.txt').replace(/\\/g, '/')}\n`);
const lancees = [];
const db = { raw: new DatabaseSync(':memory:') };
const bourse = createBourse({ db, dataDir: tmp, suiviDir: join(tmp, 'Suivi'), confFichier, fetchImpl: fauxFetch,
  lancerAnalyse: async ({ titre, consigne }) => { lancees.push({ titre, consigne }); return { id: 42 }; }, etatTache: id => ({ id, etat: 'en_cours' }) });
const srv = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (!(await bourse.handle(req, res, url))) { res.writeHead(404); res.end('{}'); }
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${srv.address().port}`;
const call = async (m, p, body, brut) => {
  const r = await fetch(base + p, { method: m, headers: brut ? {} : { 'content-type': 'application/json' }, body: body == null ? undefined : (brut ? body : JSON.stringify(body)) });
  return { status: r.status, data: await r.json() };
};

// 1. Carnet local (inchangé)
let r = await call('POST', '/api/bourse/operations', { date: j(30), type: 'achat', symbole: 'air.fr', nom: 'Michelin', quantite: 10, prix: 150, frais: 0 });
verifie('achat 10 x 150', r.status === 201 && r.data.ghostfolio?.envoye === false, JSON.stringify(r.data));
await call('POST', '/api/bourse/operations', { date: j(20), type: 'dividende', symbole: 'air.fr', quantite: 10, prix: 3 });
await call('POST', '/api/bourse/operations', { date: j(10), type: 'vente', symbole: 'air.fr', quantite: 4, prix: 160 });
r = await call('GET', '/api/bourse/resume');
let p = r.data.positions[0];
verifie('carnet : source = carnet', r.data.source === 'carnet');
verifie('carnet : PRU 150, quantité 6, réalisée 40, dividendes 30', p.pru === 150 && p.quantite === 6 && p.plus_value_realisee === 40 && r.data.totaux.dividendes === 30, JSON.stringify(p));
r = await call('POST', '/api/bourse/operations', { date: j(1), type: 'vente', symbole: 'air.fr', quantite: 100, prix: 160 });
verifie('vente de 100 refusée', r.status === 400);
const csv = 'date;type;symbole;nom;quantite;prix;frais\n' + `${j(5)};achat;aapl.us;Apple;2;200,5;1\nmauvaise;achat;x;;1;1;0\n`;
r = await call('POST', '/api/bourse/import-csv', csv, true);
verifie('CSV aperçu : 1 ligne, 1 erreur', r.data.lignes.length === 1 && r.data.erreurs.length === 1 && !r.data.enregistre);

// 2. Cours automatiques
verifie('symboles : air.fr → AIR.PA, aapl.us → AAPL, gld → GLD', versYahoo('air.fr') === 'AIR.PA' && versYahoo('aapl.us') === 'AAPL' && versYahoo('gld') === 'GLD');
r = await call('POST', '/api/bourse/cours/actualiser?force=1');
verifie('cours : clôtures et cotation de AIR.PA', r.data.reussis.length === 1 && r.data.cotations.reussis.includes('AIR.PA'), JSON.stringify(r.data));
r = await call('GET', '/api/bourse/resume');
p = r.data.positions[0];
verifie('valeur au cours direct (6 × 160 = 960)', p.cours === 160 && p.valeur === 960, JSON.stringify(p));
r = await call('GET', '/api/bourse/historique');
verifie('historique : un point par jour', r.data.points.length >= 30);

// 3. Recherche et titres surveillés
r = await call('GET', '/api/bourse/recherche?q=nvidia');
verifie('recherche : Nvidia (action) trouvé, contrat à terme écarté', r.data.titres.length === 1 && r.data.titres[0]?.symbole === 'NVDA' && r.data.titres[0].secteur === 'Technology');
r = await call('GET', '/api/bourse/recherche?q=n');
verifie('recherche trop courte refusée', r.status === 400);
r = await call('POST', '/api/bourse/suivis', { symbole: 'NVDA', nom: 'NVIDIA Corporation' });
verifie('suivi ajouté avec son cours', r.status === 201 && r.data.suivis[0].prix === 180 && r.data.suivis[0].variation_pct === 2, JSON.stringify(r.data.suivis));
r = await call('POST', '/api/bourse/suivis', { symbole: 'X; DROP TABLE' });
verifie('symbole bizarre refusé', r.status === 400);
await call('POST', '/api/bourse/suivis', { symbole: 'GLD', nom: 'Or' });
r = await call('DELETE', '/api/bourse/suivis/GLD');
verifie('suivi retiré', r.data.suivis.length === 1);

// 4. Convictions (+ copie dans Suivi, N2 : aucun montant)
r = await call('POST', '/api/bourse/convictions', { theme: 'Intelligence artificielle', texte: "L'IA va tout changer", force: 3, horizon: '10 ans' });
verifie('conviction ajoutée', r.status === 201 && r.data.convictions[0].force === 3);
await call('POST', '/api/bourse/convictions', { theme: 'Or', force: 9 });
r = await call('POST', '/api/bourse/convictions', { theme: '  ' });
verifie('conviction sans thème refusée', r.status === 400);
r = await call('GET', '/api/bourse/convictions');
const or = r.data.convictions.find(c => c.theme === 'Or');
verifie('force bornée à 3', or.force === 3);
r = await call('PUT', `/api/bourse/convictions/${or.id}`, { theme: 'Or', texte: 'valeur refuge', force: 2, actif: false });
verifie('conviction modifiée et mise de côté', r.data.convictions.find(c => c.id === or.id).actif === 0);
const copie = join(tmp, 'Suivi', 'argent-bourse', 'convictions.md');
const texteCopie = existsSync(copie) ? readFileSync(copie, 'utf8') : '';
verifie('copie dans Suivi/argent-bourse/convictions.md', texteCopie.includes('Intelligence artificielle') && texteCopie.includes('mise de côté'));
verifie('copie Suivi sans montant', !/€|\d+[.,]\d{2}\b/.test(texteCopie));

// 5. Radar : IPO + nouvelles places
const places = nouvellesPlaces(MIC, j(365));
verifie('places : seule la nouvelle bourse active (pas segment, ni service, ni ancienne, ni fermée)', places.length === 1 && places[0].cle === 'NEWX' && places[0].titre === 'NOUVELLE BOURSE, "TEST"', JSON.stringify(places));
verifie('IPO : 3 lignes lues', lireIpo(NASDAQ).length === 3);
r = await call('POST', '/api/bourse/radar/actualiser');
verifie('radar actualisé sans erreur', r.data.erreurs.length === 0 && r.data.places === 1, JSON.stringify(r.data.erreurs));
verifie('radar : IPO à venir, récente, place', r.data.radar.ipo_a_venir[0]?.symbole === 'SOLR' && r.data.radar.ipo_recentes[0]?.symbole === 'AIX' && r.data.radar.places[0]?.cle === 'NEWX');
verifie('radar : montant de levée lu', r.data.radar.ipo_a_venir[0].detail.montant_usd === 16000000);
r = await call('GET', '/api/bourse/actualites');
verifie('actualités : par conviction active et titre suivi, sans doublon', r.data.actualites.length === 2 && r.data.actualites.some(a => a.sujet === 'NVDA'), JSON.stringify(r.data.actualites.map(a => a.sujet)));

// 6. Conseils IA : ce qui part ne contient aucun montant ni quantité
r = await call('GET', '/api/bourse/conseils/apercu');
const ctx = r.data.contexte;
verifie('aperçu : poids en %, conviction, radar', ctx.includes('% du portefeuille') && ctx.includes('Intelligence artificielle') && ctx.includes('Solar Future'));
verifie('aperçu : aucun montant (960, 150, €) ni quantité', !/960|\b150\b|€|quantit/i.test(ctx), ctx);
verifie('aperçu : conviction mise de côté absente', !ctx.includes('valeur refuge'));
r = await call('POST', '/api/bourse/conseils', { question: "Comment m'exposer à l'énergie ?" });
verifie('conseils lancés comme une tâche', r.status === 202 && r.data.task_id === 42 && lancees.length === 1);
verifie('consigne : règles (jamais d’ordre, jamais de montant) + question', /Jamais d'ordre/.test(lancees[0].consigne) && /Jamais de montant/.test(lancees[0].consigne) && lancees[0].consigne.includes("l'énergie"));
r = await call('GET', '/api/bourse/conseils');
verifie('historique des conseils avec état de la tâche', r.data.conseils[0].tache?.etat === 'en_cours');

// 7. Ghostfolio : relier, lire le portefeuille, envoyer les opérations
process.env.JACQUARD_GHOSTFOLIO_URL = 'http://gf.test';
r = await call('GET', '/api/bourse/ghostfolio');
verifie('Ghostfolio joignable, pas encore relié', r.data.joignable === true && r.data.relie === false);
r = await call('POST', '/api/bourse/ghostfolio/relier');
verifie('relier : utilisateur créé, carnet copié (achat, dividende, vente)', r.data.ok && r.data.envoi.envoye && r.data.envoi.nombre === 3, JSON.stringify(r.data));
const fJeton = join(tmp, 'gf-jeton.txt');
verifie('jeton rangé dans un fichier', readFileSync(fJeton, 'utf8').trim() === 'jeton-secret-test');
if (process.platform !== 'win32') verifie('jeton : droits 600', (statSync(fJeton).mode & 0o777) === 0o600);
verifie('activités Ghostfolio : symboles Yahoo et types', gfImports.map(a => `${a.type}:${a.symbol}`).join(',') === 'BUY:AIR.PA,DIVIDEND:AIR.PA,SELL:AIR.PA', JSON.stringify(gfImports));
r = await call('POST', '/api/bourse/ghostfolio/relier');
verifie('relier deux fois refusé', r.status === 409);
r = await call('GET', '/api/bourse/resume');
verifie('portefeuille lu dans Ghostfolio', r.data.source === 'ghostfolio' && r.data.positions.length === 2 && r.data.positions[0].poids_pct === 62.5 && r.data.positions[0].perf_pct === 25, JSON.stringify(r.data.positions[0]));
verifie('totaux et courbe Ghostfolio', r.data.totaux.valeur === 800 && r.data.totaux.plus_value_latente_pct === 17.65 && r.data.courbe.length === 2, JSON.stringify(r.data.totaux));
r = await call('POST', '/api/bourse/operations', { date: j(0), type: 'achat', symbole: 'NVDA', nom: 'NVIDIA', quantite: 1, prix: 180, devise: 'USD' });
verifie('nouvelle opération envoyée à Ghostfolio', r.data.ghostfolio.envoye === true && gfImports.at(-1).symbol === 'NVDA' && gfImports.at(-1).currency === 'USD');
r = await call('GET', '/api/bourse/conseils/apercu');
verifie('aperçu Ghostfolio : poids et secteurs, aucun montant (800, 500, 3 actions)', r.data.contexte.includes('62.5 %') && r.data.contexte.includes('Technology') && !/\b800\b|\b500\b|€/.test(r.data.contexte), r.data.contexte);
verifie('jeton jamais dans le contexte IA', !r.data.contexte.includes('jeton-secret'));
gfJeton = 'jeton-secret-test-2'; writeFileSync(fJeton, gfJeton); // jeton changé dans Ghostfolio : nouvelle session toute seule
r = await call('GET', '/api/bourse/resume');
verifie('session expirée : reconnexion automatique', r.data.source === 'ghostfolio', JSON.stringify(r.data.repli));
gfPanne = true;
r = await call('GET', '/api/bourse/resume');
verifie('Ghostfolio refuse : repli sur le carnet, dit clairement', r.data.source === 'carnet' && /Ghostfolio injoignable/.test(r.data.repli || ''), JSON.stringify(r.data.repli));
verifie('dépôt : rien envoyé à Ghostfolio', versActiviteGhostfolio({ type: 'depot', prix: 10 }) === null);

// 8. Aucun appel hors des sources prévues, aucune fonction d'ordre
verifie('seulement Yahoo, Nasdaq, ISO, Ghostfolio', appels.every(a => /^(query1\.finance\.yahoo\.com|api\.nasdaq\.com|www\.iso20022\.org|gf\.test)\//.test(a)), [...new Set(appels.map(a => a.split('/')[0]))].join(', '));
const sources = ['server/bourse.mjs', 'server/bourse-marche.mjs', 'web/bourse.js'].map(f => readFileSync(new URL('../' + f, import.meta.url), 'utf8')).join('\n');
verifie("aucun code d'ordre (placeOrder, /orders, passer_ordre)", !/placeOrder|\/orders?\b|passer_ordre|executeTrade/i.test(sources));

srv.close();
bourse.arreter();
console.log(ko ? `\n${ko} échec(s) sur ${n}` : `\nTout est OK (${n}/${n})`);
process.exit(ko ? 1 : 0);
