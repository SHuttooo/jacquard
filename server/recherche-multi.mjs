// Recherche web groupée (07/12/2026, fiche G4) : jusqu'à 8 requêtes lancées en parallèle, résultats dédoublonnés par URL
// normalisée, un échec n'annule pas les autres. Le moteur est injectable (test : faux moteur, aucun réseau).
// Moteur par défaut : SearXNG local (JSON), adresse dans JACQUARD_SEARXNG_URL (voir docs/proposition-searxng-0712.md).

export const MAX_REQUETES = 8, MAX_RESULTATS = 10;

/** URL sans fragment, sans suivi (utm_*, fbclid, gclid), hôte en minuscules sans « www. », sans « / » final. */
export function normaliserUrl(u) {
  try {
    const x = new URL(String(u).trim());
    x.hash = '';
    for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|mc_eid$)/i.test(k)) x.searchParams.delete(k);
    x.searchParams.sort();
    const hote = x.hostname.toLowerCase().replace(/^www\./, '');
    const chemin = x.pathname.replace(/\/+$/, '') || '';
    return `${hote}${x.port ? ':' + x.port : ''}${chemin}${x.search}`;
  } catch { return String(u || '').trim().toLowerCase(); }
}

/** Déclaration MCP de l'outil (ici et non dans mcp.mjs : le garde ne le connaît pas encore, voir docs/proposition-noyau-recherche-multi.md). */
export const outilChercherWeb = call => ({
  name: 'chercher_web',
  description: "Recherche web GROUPÉE : jusqu'à 8 requêtes lancées en parallèle (requetes: [...]), résultats dédoublonnés par adresse (champ trouve_par), une requête en échec n'annule pas les autres (champ erreurs). Plus de 8 : les premières sont traitées, le reste est rendu dans « ignorees ». Moteur : SearXNG du NAS. Lis ensuite une page précise avec lire_page.",
  inputSchema: { type: 'object', properties: { requetes: { type: 'array', items: { type: 'string' }, maxItems: 8, description: 'les requêtes (8 au plus)' } }, required: ['requetes'] },
  run: a => call('chercher_web', a),
});

/** Moteur SearXNG : renvoie [{ titre, url, extrait }]. */
export function moteurSearxng(base = process.env.JACQUARD_SEARXNG_URL, { delaiMs = 15000 } = {}) {
  return async requete => {
    if (!base) throw new Error('aucun moteur de recherche configuré (JACQUARD_SEARXNG_URL)');
    const u = new URL('/search', base);
    u.searchParams.set('q', requete); u.searchParams.set('format', 'json'); u.searchParams.set('language', 'fr');
    const r = await fetch(u, { signal: AbortSignal.timeout(delaiMs), headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(`moteur : HTTP ${r.status}`);
    const j = await r.json();
    return (j.results || []).map(x => ({ titre: x.title || '', url: x.url || '', extrait: x.content || '' }));
  };
}

/**
 * requetes : string | string[] ; moteur : async (requete) => [{ titre, url, extrait }].
 * Rend { requetes, ignorees, resultats (dédoublonnés, avec trouve_par), erreurs, doublons_retires }.
 */
export async function rechercheMulti(requetes, { moteur, max = MAX_REQUETES, parRequete = MAX_RESULTATS } = {}) {
  if (typeof moteur !== 'function') throw new Error('moteur de recherche absent');
  const liste = [...new Set((Array.isArray(requetes) ? requetes : [requetes]).map(q => String(q ?? '').trim()).filter(Boolean))];
  if (!liste.length) throw new Error('aucune requête');
  const lim = Math.min(MAX_REQUETES, Math.max(1, Number(max) || MAX_REQUETES));
  const gardees = liste.slice(0, lim), ignorees = liste.slice(lim);
  const sorties = await Promise.allSettled(gardees.map(async q => ({ q, r: await moteur(q) })));
  const vus = new Map(), erreurs = []; let doublons = 0;
  sorties.forEach((s, i) => {
    if (s.status === 'rejected') { erreurs.push({ requete: gardees[i], erreur: String(s.reason?.message || s.reason) }); return; }
    for (const x of (s.value.r || []).slice(0, parRequete)) {
      if (!x?.url) continue;
      const cle = normaliserUrl(x.url), deja = vus.get(cle);
      if (deja) { doublons++; if (!deja.trouve_par.includes(s.value.q)) deja.trouve_par.push(s.value.q); continue; }
      vus.set(cle, { titre: x.titre || '', url: x.url, extrait: x.extrait || '', trouve_par: [s.value.q] });
    }
  });
  return { requetes: gardees, ignorees, resultats: [...vus.values()], erreurs, doublons_retires: doublons };
}
