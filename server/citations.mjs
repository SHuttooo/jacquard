// Citations vérifiées (fiche G7) : contrôle SANS modèle des sources citées dans une réponse.
// 1. Collecte des URL effectivement ouvertes par les outils réussis d'un tour (lire_page, telecharger,
//    trouver_dans_page, chercher_web, WebFetch, WebSearch, search_web, navigateur_aller…), commun à tous les moteurs
//    (Claude, Gemini, Codex, Qwen).
// 2. Comparaison pure (normalisée) entre une URL citée et les URL ouvertes du tour : vérifiée vs « non vérifiée ».
// 3. Contrôle de lien mort (GET /api/citation-lien?u=<url>) : requête légère HEAD puis repli GET si 405/501/403,
//    avec cache mémoire + disque et même protection anti-SSRF que server/vignettes.mjs (adresses privées, locales,
//    Tailscale, redirections privées et DNS rebinding refusés).
import { createHash } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { lookup as dnsLookup } from 'node:dns/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { ipPublique, adresseValide, lookupSur } from './vignettes.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const MAX_URLS_TOUR = 120;
const DELAI_DEFAUT = 5000;
const TTL_OK_DEFAUT = 24 * 3600 * 1000;
const TTL_MORT_DEFAUT = 6 * 3600 * 1000;

// Outils susceptibles d'ouvrir ou de renvoyer des URL web pendant un tour (sans préfixe mcp__jacquard__, en minuscules).
export const OUTILS_URL = new Set([
  'lire_page',
  'telecharger',
  'trouver_dans_page',
  'chercher_web',
  'webfetch',
  'websearch',
  'search_web',
  'navigateur_aller',
  'navigateur_voir',
  'fetch',
  'open_url',
]);

// Paramètres purement de pistage ignorés lors de la comparaison entre URL ouverte et URL citée.
const PARAMS_PISTAGE = /^(utm_[a-z0-9_]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid)$/i;

/** Nom canonique d'un outil (sans préfixe MCP / API, en minuscules). */
function nomOutil(nom) {
  return String(nom || '')
    .replace(/^mcp__[^_]+__/, '')
    .replace(/^default_api:/, '')
    .trim()
    .toLowerCase();
}

/** Nettoie une URL brute (guillemets, ponctuation collée en fin de texte) et vérifie http(s). */
export function nettoyerUrl(u) {
  let s = String(u || '').trim();
  if (!s) return '';
  s = s.replace(/^[<("'`]+/, '');
  // Retire la ponctuation de fin de phrase ou de JSON sans casser les parenthèses équilibrées (ex. Wikipédia).
  while (/[.,;:!?"'`>\\]$/.test(s)) s = s.slice(0, -1);
  while (s.endsWith(')') && (s.match(/\(/g) || []).length < (s.match(/\)/g) || []).length) s = s.slice(0, -1);
  while (s.endsWith(']') && (s.match(/\[/g) || []).length < (s.match(/\]/g) || []).length) s = s.slice(0, -1);
  while (s.endsWith('}') && (s.match(/\{/g) || []).length < (s.match(/\}/g) || []).length) s = s.slice(0, -1);
  try {
    const x = new URL(s);
    return /^https?:$/.test(x.protocol) ? x.href : '';
  } catch {
    return '';
  }
}

/** Clé normalisée pour comparer deux URL http(s) sans faux positifs sur le chemin. */
export function normaliserUrlCitation(u) {
  const propre = nettoyerUrl(u);
  if (!propre) return '';
  try {
    const x = new URL(propre);
    const hote = x.hostname.toLowerCase().replace(/^www\./, '');
    const port = (x.protocol === 'http:' && x.port === '80') || (x.protocol === 'https:' && x.port === '443') ? '' : x.port;
    let chemin = x.pathname.replace(/\/{2,}/g, '/');
    if (chemin.length > 1 && chemin.endsWith('/')) chemin = chemin.slice(0, -1);
    const params = [...x.searchParams.entries()]
      .filter(([k]) => !PARAMS_PISTAGE.test(k))
      .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
    const q = params.length ? `?${new URLSearchParams(params).toString()}` : '';
    return `${hote}${port ? `:${port}` : ''}${chemin}${q}`;
  } catch {
    return '';
  }
}

/** Extrait toutes les URL http(s) présentes dans un texte brut ou JSON sérialisé. */
export function extraireUrlsDeTexte(texte) {
  const s = String(texte || '');
  if (!s || !/https?:\/\//i.test(s)) return [];
  const vus = new Map();
  const re = /https?:\/\/[^\s<>"'`\\]+/gi;
  let m;
  while ((m = re.exec(s))) {
    const u = nettoyerUrl(m[0]);
    const cle = normaliserUrlCitation(u);
    if (cle && !vus.has(cle)) vus.set(cle, u);
  }
  return [...vus.values()];
}

/** Extrait les champs d'URL d'un objet JSON (récursif, profondeur bornée). */
function urlsDepuisObjet(obj, prof = 0, out = []) {
  if (!obj || typeof obj !== 'object' || prof > 5) return out;
  if (Array.isArray(obj)) {
    for (const item of obj) urlsDepuisObjet(item, prof + 1, out);
    return out;
  }
  for (const [k, v] of Object.entries(obj)) {
    const kl = k.toLowerCase();
    if (typeof v === 'string' && /^(url|url_finale|adresse|adresse_finale|href|uri|lien|link|source)$/.test(kl)) {
      const u = nettoyerUrl(v);
      if (u) out.push(u);
    } else if (Array.isArray(v) && /^(urls|liens|links)$/.test(kl)) {
      for (const x of v) {
        if (typeof x === 'string') { const u = nettoyerUrl(x); if (u) out.push(u); }
        else urlsDepuisObjet(x, prof + 1, out);
      }
    } else if (v && typeof v === 'object') {
      urlsDepuisObjet(v, prof + 1, out);
    }
  }
  return out;
}

/** Déballe utiliser_outil { nom, arguments } pour retrouver le vrai outil et ses arguments. */
function deballerOutil(outil) {
  let nom = nomOutil(outil?.name || outil?.outil);
  let input = outil?.input && typeof outil.input === 'object' ? outil.input : {};
  if (nom === 'utiliser_outil' && input.nom) {
    nom = nomOutil(input.nom);
    let args = input.arguments;
    if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
    input = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  }
  return { nom, input };
}

/** Collecte les URL ouvertes par un appel d'outil réussi. Pur. */
export function collecterUrlsOutil(outil, resultatComplet = null) {
  if (!outil || outil.error === true) return [];
  const { nom, input } = deballerOutil(outil);
  if (!OUTILS_URL.has(nom)) return [];

  const vus = new Map();
  const ajouter = u => {
    const propre = nettoyerUrl(u);
    const cle = normaliserUrlCitation(propre);
    if (cle && !vus.has(cle)) vus.set(cle, propre);
  };

  for (const u of urlsDepuisObjet(input)) ajouter(u);

  const res = resultatComplet != null ? resultatComplet : outil.result;
  if (typeof res === 'string' && res.trim()) {
    try {
      const parsed = JSON.parse(res);
      if (parsed && typeof parsed === 'object') {
        if (parsed.ok === false || parsed.error) return [];
        for (const u of urlsDepuisObjet(parsed)) ajouter(u);
      }
    } catch {}
    for (const u of extraireUrlsDeTexte(res)) ajouter(u);
  } else if (res && typeof res === 'object') {
    if (res.ok === false || res.error) return [];
    for (const u of urlsDepuisObjet(res)) ajouter(u);
  }

  return [...vus.values()];
}

/** Liste dédupliquée des URL ouvertes pendant un tour à partir de ses appels d'outils. Pur. */
export function extraireUrlsOutils(tools = [], { max = MAX_URLS_TOUR } = {}) {
  const vus = new Map();
  for (const t of Array.isArray(tools) ? tools : []) {
    if (!t || t.error === true) continue;
    const liste = [...(Array.isArray(t._urls) ? t._urls : []), ...collecterUrlsOutil(t)];
    for (const u of liste) {
      const propre = nettoyerUrl(u);
      const cle = normaliserUrlCitation(propre);
      if (cle && !vus.has(cle)) {
        vus.set(cle, propre);
        if (vus.size >= max) return [...vus.values()];
      }
    }
  }
  return [...vus.values()];
}

/** Vrai si l'URL citée figure parmi les URL ouvertes pendant le tour (comparaison normalisée). Pur. */
export function estUrlVerifiee(u, urlsOuvertes = []) {
  const cle = normaliserUrlCitation(u);
  if (!cle) return false;
  for (const ouv of Array.isArray(urlsOuvertes) ? urlsOuvertes : []) {
    if (normaliserUrlCitation(ouv) === cle) return true;
  }
  return false;
}

/** Contrôle une liste de sources sans modèle : marque chaque source verifiee / non_verifiee. Pur. */
export function controlerSources(sources = [], urlsOuvertes = []) {
  const cles = new Set((Array.isArray(urlsOuvertes) ? urlsOuvertes : []).map(normaliserUrlCitation).filter(Boolean));
  const out = [];
  const liste = Array.isArray(sources) ? sources : [];
  for (let i = 0; i < liste.length; i++) {
    const raw = typeof liste[i] === 'string' ? { url: liste[i] } : (liste[i] || {});
    const u = nettoyerUrl(raw.url || raw.lien || '');
    if (!u) continue;
    let site = String(raw.site || '').trim();
    if (!site) { try { site = new URL(u).hostname.replace(/^www\./, ''); } catch { site = ''; } }
    const nBrut = Number(raw.n ?? raw.numero ?? raw.id);
    const n = Number.isInteger(nBrut) && nBrut > 0 ? nBrut : out.length + 1;
    const verifiee = cles.has(normaliserUrlCitation(u));
    out.push({
      n,
      url: u,
      site,
      titre: String(raw.titre || raw.nom || site || u).trim(),
      date: String(raw.date || '').trim(),
      verifiee,
      statut: verifiee ? 'verifiee' : 'non_verifiee',
    });
  }
  return out;
}

/** Requête légère HEAD/GET sur http(s) avec lookupSur (anti-DNS-rebinding) ; aucun corps conservé. */
export function requeteLegere(lookup = dnsLookup) {
  const lk = lookupSur(lookup);
  return (href, { method = 'HEAD', signal, headers } = {}) => new Promise((resolve, reject) => {
    const x = new URL(href);
    if (!/^https?:$/.test(x.protocol)) return reject(new Error('protocole refusé'));
    const h = x.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(h) && !ipPublique(h)) {
      const e = new Error('adresse non publique'); e.code = 'ENOTPUBLIC';
      return reject(e);
    }
    const mod = x.protocol === 'https:' ? https : http;
    const req = mod.request(x, { method, headers, lookup: lk, signal, agent: false }, res => {
      // On n'a besoin que du statut et des en-têtes : on coupe tout de suite la lecture du corps.
      try { res.destroy(); } catch {}
      resolve({
        status: res.statusCode,
        ok: res.statusCode >= 200 && res.statusCode < 300,
        headers: { get: k => { const v = res.headers[String(k).toLowerCase()]; return Array.isArray(v) ? v[0] : (v ?? null); } },
      });
    });
    req.on('error', reject);
    req.end();
  });
}

/** Vérificateur de liens morts avec cache mémoire + disque et filtrage anti-SSRF identique à /api/vignette. */
export function createVerificateurLiens({
  dataDir = null,
  fetch = null,
  lookup = dnsLookup,
  ttlOkMs = TTL_OK_DEFAUT,
  ttlMortMs = TTL_MORT_DEFAUT,
  delaiMs = DELAI_DEFAUT,
} = {}) {
  const f = fetch || requeteLegere(lookup);
  const dossier = dataDir ? join(dataDir, 'citations-liens') : null;
  if (dossier) mkdirSync(dossier, { recursive: true });
  const mem = new Map();
  const enCours = new Map();

  async function verifierHote(x) {
    const h = x.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(h)) {
      if (!ipPublique(h)) { const e = new Error('adresse non publique'); e.code = 'ENOTPUBLIC'; throw e; }
      return;
    }
    const ips = await lookup(h, { all: true });
    if (!Array.isArray(ips) || !ips.length || !ips.every(i => ipPublique(i.address))) {
      const e = new Error('adresse non publique'); e.code = 'ENOTPUBLIC'; throw e;
    }
  }

  async function sonder(u, method) {
    let x = adresseValide(u);
    if (!x) return { ok: false, refuse: true, mort: false, status: null, raison: 'adresse refusée' };
    for (let saut = 0; saut < 4; saut++) {
      try {
        await verifierHote(x);
      } catch (e) {
        if (e?.code === 'ENOTPUBLIC') return { ok: false, refuse: true, mort: false, status: null, raison: 'adresse non publique' };
        return { ok: false, refuse: false, mort: true, status: null, raison: String(e?.code || e?.message || 'hôte introuvable').slice(0, 120) };
      }
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), delaiMs);
      try {
        const headers = {
          'user-agent': UA,
          accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          ...(method === 'GET' ? { range: 'bytes=0-511' } : {}),
        };
        const r = await f(x.href, { method, redirect: 'manual', signal: ctl.signal, headers });
        try { r.body?.destroy?.(); } catch {}
        if (r.status >= 300 && r.status < 400 && r.headers?.get?.('location')) {
          const cible = new URL(r.headers.get('location'), x).href;
          x = adresseValide(cible);
          if (!x) return { ok: false, refuse: true, mort: false, status: null, raison: 'redirection refusée' };
          continue;
        }
        return { status: r.status, url_finale: x.href };
      } catch (e) {
        if (e?.code === 'ENOTPUBLIC') return { ok: false, refuse: true, mort: false, status: null, raison: 'adresse non publique' };
        const msg = e?.name === 'AbortError' ? 'délai dépassé' : String(e?.code || e?.message || 'erreur réseau').slice(0, 120);
        return { ok: false, refuse: false, mort: true, status: null, raison: msg };
      } finally {
        clearTimeout(timer);
      }
    }
    return { ok: false, refuse: false, mort: true, status: null, raison: 'trop de redirections' };
  }

  async function executerSonde(u) {
    let r = await sonder(u, 'HEAD');
    if (r.refuse) return r;
    // Beaucoup de sites refusent HEAD (405/501/403/400) mais répondent à un GET léger.
    if (r.status != null && [400, 403, 405, 501].includes(r.status)) {
      const r2 = await sonder(u, 'GET');
      if (r2.refuse) return r2;
      r = r2;
    }
    if (r.status == null) return r;
    const st = Number(r.status);
    if (st >= 200 && st < 400) return { ok: true, mort: false, refuse: false, status: st, url_finale: r.url_finale || u };
    if (st === 401 || st === 403 || st === 429) return { ok: false, mort: false, bloque: true, refuse: false, status: st, raison: `HTTP ${st}` };
    return { ok: false, mort: true, refuse: false, status: st, raison: `HTTP ${st}` };
  }

  function lireCache(cle) {
    const now = Date.now();
    const m = mem.get(cle);
    if (m && now < m.expire) return { ...m.val, cache: true };
    if (m) mem.delete(cle);
    if (dossier) {
      const fj = join(dossier, cle + '.json');
      if (existsSync(fj)) {
        try {
          const d = JSON.parse(readFileSync(fj, 'utf8'));
          const ttl = d.ok ? ttlOkMs : ttlMortMs;
          if (now - statSync(fj).mtimeMs < ttl) {
            mem.set(cle, { val: d, expire: statSync(fj).mtimeMs + ttl });
            return { ...d, cache: true };
          }
        } catch {}
      }
    }
    return null;
  }

  function ecrireCache(cle, val) {
    if (val.refuse) return;
    const ttl = val.ok ? ttlOkMs : ttlMortMs;
    mem.set(cle, { val, expire: Date.now() + ttl });
    if (dossier) {
      try { writeFileSync(join(dossier, cle + '.json'), JSON.stringify(val)); } catch {}
    }
  }

  async function verifierLien(u) {
    const x = adresseValide(u);
    if (!x) return { ok: false, refuse: true, mort: false, status: null, raison: 'adresse refusée' };
    const h = x.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(h) && !ipPublique(h)) {
      return { ok: false, refuse: true, mort: false, status: null, raison: 'adresse non publique' };
    }
    const cle = createHash('sha1').update(x.href).digest('hex');
    const c = lireCache(cle);
    if (c) return c;
    if (enCours.has(cle)) return enCours.get(cle);
    const p = executerSonde(x.href)
      .then(r => { ecrireCache(cle, r); return { ...r, cache: false }; })
      .finally(() => enCours.delete(cle));
    enCours.set(cle, p);
    return p;
  }

  async function route(req, res, { q }) {
    const r = await verifierLien(q('u') || '');
    const status = r.refuse ? 400 : 200;
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': r.refuse ? 'private, no-store' : 'private, max-age=3600',
      'x-content-type-options': 'nosniff',
    });
    return res.end(JSON.stringify(r));
  }

  return { verifierLien, route };
}
