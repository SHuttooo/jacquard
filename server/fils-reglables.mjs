// Fils en même temps, réglables par l’utilisateur (30/11, « ok fils réglables ») : Réglages › Fils en même temps.
// - l’utilisateur choisit un nombre (1 à fils_plafond, 12 dans config/regles.yaml) ; sans choix : fils_simultanes (8).
// - Jacquard descend tout seul SOUS ce nombre quand la mémoire du NAS manque ou que le quota approche de la limite, et
//   remonte quand ça va mieux. Il ne dépasse jamais le choix de l’utilisateur, ni le plafond dur.
// Qui peut changer : UNIQUEMENT l’utilisateur, par un clic dans l'interface (session du compte principal), comme server/acces.mjs :
// jeton interne, jeton d'agent ou Authorization refusés ; aucun outil MCP. Gardé dans data/jacquard.db (intouchable).
import { freemem, totalmem } from 'node:os';

/**
 * Calcul pur (testé) du nombre effectif.
 * choix : nombre de l’utilisateur (ou null) ; depart : défaut ; plafond : plafond dur ;
 * memLibreMo : mémoire libre du NAS ; quotaPct : pire jauge de quota connue (0-100) ou null.
 */
export function limiteEffective({ choix = null, depart = 8, plafond = 12, memLibreMo = Infinity, quotaPct = null }) {
  const P = Math.max(1, Math.floor(Number(plafond) || 12));
  const base = Math.min(P, Math.max(1, Math.floor(Number(choix ?? depart) || 1)));
  let n = base; const raisons = [];
  if (memLibreMo < 800) { n = Math.min(n, 2); raisons.push(`mémoire du NAS très basse (${Math.round(memLibreMo)} Mo libres)`); }
  else if (memLibreMo < 1500) { n = Math.min(n, Math.max(2, Math.floor(base / 2))); raisons.push(`mémoire du NAS basse (${Math.round(memLibreMo)} Mo libres)`); }
  if (quotaPct != null && quotaPct >= 98) { n = 1; raisons.push(`quota presque épuisé (${Math.round(quotaPct)} %)`); }
  else if (quotaPct != null && quotaPct >= 90) { n = Math.min(n, Math.max(2, Math.floor(base / 2))); raisons.push(`quota haut (${Math.round(quotaPct)} %)`); }
  return { choisi: base, effectif: Math.max(1, Math.min(n, base)), plafond: P, raison: raisons.join(' ; ') || null };
}

/** deps : { db, securite, json, readBody, getRegles, quotaPct: () => number|null, memLibreMo: () => number } */
export function createFilsReglables({ db, securite = { audit() {} }, json, readBody, getRegles = () => ({}), quotaPct = () => null, memLibreMo = () => freemem() / 1048576 }) {
  const R = db.raw;
  R.exec(`CREATE TABLE IF NOT EXISTS fils_reglage (id INTEGER PRIMARY KEY CHECK (id = 1), choix INTEGER, modifie_le TEXT)`);
  const bornes = () => { const o = getRegles()?.orchestration || {}; return { depart: Number(o.fils_simultanes ?? getRegles()?.moteur?.fils_paralleles ?? 8), plafond: Number(o.fils_plafond ?? 12) }; };
  const choix = () => { const v = R.prepare(`SELECT choix FROM fils_reglage WHERE id = 1`).get()?.choix; return Number.isFinite(v) ? v : null; };
  function etat() {
    const { depart, plafond } = bornes();
    let q = null; try { q = quotaPct(); } catch {}
    let m = Infinity; try { m = memLibreMo(); } catch {}
    return { ...limiteEffective({ choix: choix(), depart, plafond, memLibreMo: m, quotaPct: q }), depart, defaut: choix() == null, mem_libre_mo: Number.isFinite(m) ? Math.round(m) : null, mem_totale_mo: Math.round(totalmem() / 1048576), quota_pct: q };
  }
  const effectif = () => etat().effectif;

  function refusEcriture(req, U) {
    if (!U || U.id !== 'proprio') return 'réservé au compte principal';
    if (req.headers['x-jacquard-interne']) return 'le nombre de fils se change seulement par un clic de l’utilisateur dans Réglages (jamais par un agent ni un outil)';
    if (req.headers.authorization || req.headers['x-jacquard-token'] || req.headers['x-agent-token']) return 'jeton d’agent refusé : le nombre de fils se change seulement par un clic de l’utilisateur';
    return null;
  }
  async function routes(req, res, { p, U }) {
    if (p !== '/api/fils-simultanes') return false;
    if (req.method === 'GET') { json(res, 200, etat()); return true; }
    if (req.method !== 'POST') { json(res, 405, { error: 'GET ou POST' }); return true; }
    const refus = refusEcriture(req, U);
    if (refus) { securite.audit(req, { action: 'fils-simultanes-refuse', raison: refus }); json(res, 403, { error: refus }); return true; }
    const b = (await readBody(req)) || {};
    const { plafond } = bornes();
    if (b.choix === null || b.choix === 'defaut') R.prepare(`DELETE FROM fils_reglage WHERE id = 1`).run();
    else {
      const n = Math.floor(Number(b.choix));
      if (!Number.isFinite(n) || n < 1 || n > plafond) { json(res, 400, { error: `un nombre de 1 à ${plafond}` }); return true; }
      R.prepare(`INSERT INTO fils_reglage(id, choix, modifie_le) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET choix = excluded.choix, modifie_le = excluded.modifie_le`).run(n, new Date().toISOString());
    }
    securite.audit(req, { action: 'fils-simultanes', choix: b.choix ?? null });
    json(res, 200, etat()); return true;
  }
  return { etat, effectif, routes, refusEcriture };
}
