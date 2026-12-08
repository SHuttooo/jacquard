// Citations vérifiées (fiche G7) : collecte des URL des outils du tour (tous moteurs), contrôle SANS modèle
// (URL ouverte → vérifiée verte ; URL jamais ouverte → grise « non vérifiée »), rendu web du composant sources
// et des appels [n] cliquables, et contrôle de lien mort (HEAD/GET léger, cache, refus des adresses privées).
// Sans réseau : fetch et DNS simulés.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  collecterUrlsOutil,
  extraireUrlsOutils,
  normaliserUrlCitation,
  estUrlVerifiee,
  controlerSources,
  createVerificateurLiens,
} from '../server/citations.mjs';
import {
  TYPES,
  normaliserSources,
  rendreSources,
  lierCitationsTexte,
} from '../web/composants-chat.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, ko = 0;
const check = (nom, cond, detail = '') => {
  if (cond) { ok++; console.log('OK   ', nom); }
  else { ko++; console.log('ÉCHEC', nom, detail); }
};

// 1. Collecte des URL ouvertes pendant le tour (Claude, Gemini, Codex, Qwen)
{
  const tools = [
    {
      name: 'mcp__jacquard__lire_page',
      input: { url: 'https://nodejs.org/api/http.html' },
      result: JSON.stringify({ ok: true, adresse: 'https://nodejs.org/docs/latest/api/http.html', texte: 'HTTP module' }),
      error: false,
    },
    {
      name: 'mcp__jacquard__telecharger',
      input: { url: 'https://www.python.org/downloads/' },
      result: JSON.stringify({ ok: true, adresse_finale: 'https://www.python.org/downloads/' }),
      error: false,
    },
    {
      name: 'mcp__jacquard__trouver_dans_page',
      input: { url: 'https://developer.mozilla.org/fr/docs/Web/API/Fetch_API', motif: 'Range' },
      result: JSON.stringify({ ok: true, url: 'https://developer.mozilla.org/fr/docs/Web/API/Fetch_API', passages: [] }),
      error: false,
    },
    {
      name: 'mcp__jacquard__chercher_web',
      input: { requete: 'node http head' },
      result: JSON.stringify({ ok: true, resultats: [{ titre: 'RFC 9110', url: 'https://www.rfc-editor.org/rfc/rfc9110.html' }] }),
      error: false,
    },
    {
      name: 'WebFetch',
      input: { url: 'https://example.org/guide?id=7&utm_source=test' },
      result: 'Contenu de la page.',
      error: false,
    },
    {
      name: 'mcp__jacquard__utiliser_outil',
      input: { nom: 'lire_page', arguments: { url: 'https://vite.dev/guide/' } },
      result: JSON.stringify({ ok: true, adresse: 'https://vite.dev/guide/' }),
      error: false,
    },
    // Moteur sans tool_result (ex. Codex) : error undefined, URL d'entrée gardée
    {
      name: 'mcp__jacquard__lire_page',
      input: { url: 'https://sqlite.org/fts5.html' },
    },
    // Outil en erreur : NE DOIT PAS valider l'URL
    {
      name: 'mcp__jacquard__lire_page',
      input: { url: 'https://site-echec.example/page-404' },
      result: JSON.stringify({ error: 'HTTP 404' }),
      error: true,
    },
    // Outil qui répond ok:false dans son JSON : NE DOIT PAS valider l'URL
    {
      name: 'mcp__jacquard__telecharger',
      input: { url: 'https://site-refuse.example/interdit' },
      result: JSON.stringify({ ok: false, error: 'refusé' }),
      error: false,
    },
    // Outil local non-web : une URL dans une commande ou un fichier ne compte pas comme ouverte
    {
      name: 'Read',
      input: { file_path: 'README.md' },
      result: 'Voir https://jamais-ouverte.example/dans-readme',
      error: false,
    },
  ];

  const urls = extraireUrlsOutils(tools);
  check('URL d\'entrée lire_page collectée', estUrlVerifiee('https://nodejs.org/api/http.html', urls));
  check('URL redirigée (adresse_finale) lire_page collectée', estUrlVerifiee('https://nodejs.org/docs/latest/api/http.html', urls));
  check('URL telecharger collectée (normalisation www + slash final)', estUrlVerifiee('https://python.org/downloads', urls));
  check('URL trouver_dans_page collectée', estUrlVerifiee('https://developer.mozilla.org/fr/docs/Web/API/Fetch_API#range', urls));
  check('URL issue des résultats chercher_web collectée', estUrlVerifiee('https://rfc-editor.org/rfc/rfc9110.html', urls));
  check('URL WebFetch collectée (paramètre utm_source ignoré, id=7 gardé)', estUrlVerifiee('https://example.org/guide?id=7', urls) && !estUrlVerifiee('https://example.org/guide?id=8', urls));
  check('URL via utiliser_outil(lire_page) déballée et collectée', estUrlVerifiee('https://vite.dev/guide/', urls));
  check('URL sans tool_result (Codex) collectée', estUrlVerifiee('https://sqlite.org/fts5.html', urls));
  check('URL d\'un outil en erreur (error:true) écartée', !estUrlVerifiee('https://site-echec.example/page-404', urls));
  check('URL d\'un outil ok:false écartée', !estUrlVerifiee('https://site-refuse.example/interdit', urls));
  check('URL vue seulement dans Read (outil non web) écartée', !estUrlVerifiee('https://jamais-ouverte.example/dans-readme', urls));
  check('Autre page sur un domaine déjà ouvert reste non vérifiée', !estUrlVerifiee('https://nodejs.org/api/fs.html', urls));
  check('collecterUrlsOutil ignore une erreur explicite', collecterUrlsOutil({ name: 'WebFetch', input: { url: 'https://a.example/x' }, error: true }).length === 0);
  check('normaliserUrlCitation refuse javascript:', normaliserUrlCitation('javascript:alert(1)') === '');

  // Contrôle serveur pur
  const ctl = controlerSources([
    { n: 1, titre: 'HTTP Node', url: 'https://nodejs.org/api/http.html', date: '2026-11-15' },
    { n: 2, titre: 'Page inventée', url: 'https://invention.example/article', date: '2026-12-01' },
  ], urls);
  check('controlerSources : URL ouverte → verifiee', ctl[0]?.verifiee === true && ctl[0]?.statut === 'verifiee', JSON.stringify(ctl[0]));
  check('controlerSources : URL jamais ouverte → non_verifiee', ctl[1]?.verifiee === false && ctl[1]?.statut === 'non_verifiee', JSON.stringify(ctl[1]));
}

// 2. Rendu web : composant sources + appels [n] cliquables + variables CSS seulement
{
  check('TYPES inclut « sources »', TYPES.includes('sources'));
  const urlsOuvertes = ['https://nodejs.org/api/http.html'];
  const donnees = {
    titre: 'Sources',
    sources: [
      { n: 1, titre: 'Documentation HTTP', url: 'https://nodejs.org/api/http.html', site: 'nodejs.org', date: '2026-11-15' },
      { n: 2, titre: 'Article non ouvert', url: 'https://invente.example/page', date: '2026-12-01' },
      { n: 3, titre: 'Lien disparu', url: 'https://mort.example/404' },
    ],
  };
  const { sources } = normaliserSources(donnees, urlsOuvertes);
  check('normaliserSources : n°1 vérifiée, n°2 et n°3 non vérifiées', sources[0].verifiee === true && sources[1].verifiee === false && sources[2].verifiee === false);
  check('normaliserSources : site déduit automatiquement si absent', sources[1].site === 'invente.example');

  const html = rendreSources(donnees, {}, {
    urlsOuvertes,
    cle: 'src1',
    etatsLiens: { 'https://mort.example/404': { ok: false, mort: true, status: 404, raison: 'HTTP 404' } },
  });
  check('Rendu : URL ouverte affichée verte (cc-src-ok + vérifiée)', html.includes('cc-src-ok') && html.includes('>vérifiée<'));
  check('Rendu : URL jamais ouverte affichée grise « non vérifiée »', html.includes('cc-src-nonverif') && html.includes('>non vérifiée<'));
  check('Rendu : numéro, site, titre et date présents', html.includes('>1<') && html.includes('nodejs.org') && html.includes('Documentation HTTP') && html.includes('2026-11-15'));
  check('Rendu : lien mort signalé (cc-src-mort + lien mort)', html.includes('cc-src-mort') && html.includes('>lien mort<'));

  const texteLie = lierCitationsTexte('Voir le module HTTP [1], cet avis [2], les deux [1, 2] et un faux [99].', sources, 'src1');
  check('Appel [1] cliquable vert (cc-ref-ok)', texteLie.includes('class="cc-ref cc-ref-ok"') && texteLie.includes('data-cc-ref="1"') && texteLie.includes('>[1]</a>'), texteLie);
  check('Appel [2] cliquable gris (cc-ref-nonverif)', texteLie.includes('class="cc-ref cc-ref-nonverif"') && texteLie.includes('data-cc-ref="2"') && texteLie.includes('>[2]</a>'), texteLie);
  check('Appel multiple [1, 2] produit deux liens cliquables', (texteLie.match(/data-cc-ref="1"/g) || []).length === 2 && (texteLie.match(/data-cc-ref="2"/g) || []).length === 2, texteLie);
  check('Numéro inconnu [99] laissé tel quel en texte', texteLie.includes('[99]') && !texteLie.includes('data-cc-ref="99"'), texteLie);

  // Vérifier que les styles ajoutés pour sources/citations n'utilisent aucune couleur en dur
  const srcComp = readFileSync(join(ROOT, 'web', 'composants-chat.js'), 'utf8');
  const blocCssSources = srcComp.slice(srcComp.indexOf('.cc-src-resume'));
  check('Styles sources/citations : aucune couleur hex/rgb/hsl en dur', !/(#[0-9a-f]{3,8}\b|rgba?\(|hsla?\()/i.test(blocCssSources), blocCssSources.slice(0, 300));
}

// 3. Contrôle de lien mort : HEAD/GET léger, cache, refus anti-SSRF
{
  const appels = [];
  const rep = (status, h = {}) => ({
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers(h),
    body: { destroy() {} },
  });
  const PAGES = {
    'HEAD https://ok.example/page': () => rep(200),
    'HEAD https://nohead.example/doc': () => rep(405),
    'GET https://nohead.example/doc': () => rep(200),
    'HEAD https://mort.example/gone': () => rep(404),
    'HEAD https://erreur.example/500': () => rep(503),
    'HEAD https://bot.example/strict': () => rep(403),
    'GET https://bot.example/strict': () => rep(403),
    'HEAD https://redir.example/pub': () => rep(301, { location: 'https://ok.example/page' }),
    'HEAD https://redir.example/prive': () => rep(302, { location: 'http://192.168.1.10/secret' }),
  };
  const fetchSim = async (u, opts = {}) => {
    const cle = `${opts.method || 'GET'} ${u}`;
    appels.push(cle);
    const fn = PAGES[cle];
    if (!fn) throw new Error('injoignable ' + cle);
    return fn();
  };
  const lookupSim = async h => [{ address: h === 'interne.example' ? '10.0.0.5' : '93.184.216.34' }];
  const verif = createVerificateurLiens({ dataDir: mkdtempSync(join(tmpdir(), 'cit-')), fetch: fetchSim, lookup: lookupSim });

  const rOk = await verif.verifierLien('https://ok.example/page');
  check('Lien valide (HEAD 200) → ok:true, mort:false', rOk.ok === true && rOk.mort === false && rOk.status === 200, JSON.stringify(rOk));

  appels.length = 0;
  const rOkCache = await verif.verifierLien('https://ok.example/page');
  check('Deuxième appel servi par le cache (0 requête)', rOkCache.ok === true && rOkCache.cache === true && appels.length === 0, JSON.stringify({ rOkCache, appels }));

  appels.length = 0;
  const rGet = await verif.verifierLien('https://nohead.example/doc');
  check('Repli GET léger quand HEAD renvoie 405 → ok:true', rGet.ok === true && rGet.mort === false && appels.length === 2 && appels[0].startsWith('HEAD ') && appels[1].startsWith('GET '), JSON.stringify({ rGet, appels }));

  const r404 = await verif.verifierLien('https://mort.example/gone');
  check('Lien 404 → mort:true', r404.ok === false && r404.mort === true && r404.status === 404, JSON.stringify(r404));

  appels.length = 0;
  const r404Cache = await verif.verifierLien('https://mort.example/gone');
  check('Lien mort gardé en cache (0 nouvelle requête)', r404Cache.mort === true && r404Cache.cache === true && appels.length === 0);

  const r503 = await verif.verifierLien('https://erreur.example/500');
  check('Lien 503 → mort:true', r503.ok === false && r503.mort === true && r503.status === 503, JSON.stringify(r503));

  const r403 = await verif.verifierLien('https://bot.example/strict');
  check('Site 403 anti-bot → bloque:true, pas faussement mort', r403.bloque === true && r403.mort === false && r403.status === 403, JSON.stringify(r403));

  const rRedirOk = await verif.verifierLien('https://redir.example/pub');
  check('Redirection publique 301 → suivie, ok:true', rRedirOk.ok === true && rRedirOk.url_finale === 'https://ok.example/page', JSON.stringify(rRedirOk));

  // Adresses privées / locales / Tailscale / IPv6 mappée / ports / protocoles : TOUTES refusées sans requête
  const privees = [
    'http://127.0.0.1/secret',
    'http://192.168.1.10/admin',
    'http://10.0.0.1/interne',
    'http://172.20.0.1/x',
    'http://100.64.0.10/tailscale',
    'http://169.254.169.254/latest/meta-data/',
    'http://localhost/api',
    'http://nas.exemple.ts.net/',
    'http://[::1]/x',
    'http://[::ffff:127.0.0.1]/x',
    'https://ok.example:8443/x',
    'file:///etc/passwd',
    'javascript:alert(1)',
  ];
  for (const u of privees) {
    appels.length = 0;
    const r = await verif.verifierLien(u);
    check(`Adresse privée/interdite refusée sans requête : ${u}`, r.refuse === true && r.ok === false && appels.length === 0, JSON.stringify(r));
  }

  appels.length = 0;
  const rDnsPrive = await verif.verifierLien('https://interne.example/secret');
  check('Domaine résolvant vers IP privée refusé sans requête', rDnsPrive.refuse === true && appels.length === 0, JSON.stringify(rDnsPrive));

  appels.length = 0;
  const rRedirPrive = await verif.verifierLien('https://redir.example/prive');
  check('Redirection vers adresse privée refusée (cible privée jamais appelée)', rRedirPrive.refuse === true && !appels.some(a => a.includes('192.168')), JSON.stringify({ rRedirPrive, appels }));

  // Test direct de route() HTTP
  const appelRoute = async u => {
    let status = 0, headers = {}, corps = '';
    const res = {
      writeHead(s, h) { status = s; headers = h; },
      end(b) { corps = b; },
    };
    await verif.route({}, res, { q: k => (k === 'u' ? u : null) });
    return { status, headers, body: JSON.parse(corps) };
  };
  const hPrive = await appelRoute('http://127.0.0.1/admin');
  check('Route /api/citation-lien : adresse privée → HTTP 400 + refuse:true', hPrive.status === 400 && hPrive.body.refuse === true, JSON.stringify(hPrive));
  const hPub = await appelRoute('https://ok.example/page');
  check('Route /api/citation-lien : adresse publique → HTTP 200 + ok:true', hPub.status === 200 && hPub.body.ok === true, JSON.stringify(hPub));
}

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
