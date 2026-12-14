// Santé par fournisseur de modèles (lot 1, 29/11). Un seul endroit sait si Claude, Gemini (Antigravity), Codex ou le modèle
// local (LM Studio) peuvent répondre MAINTENANT ; le mode Auto, les chaînes de repli et l'interface le lisent.
// Idées reprises : Gemini CLI (état de disponibilité par modèle), Crush (sonde LM Studio en 3 s qui lit la fenêtre de contexte
// réellement chargée, sans charger de modèle), OpenClaw (mise à l'écart progressive 30 s → 60 s → 5 min).
//
// États : 'disponible' | 'lent' | 'quota' (forfait épuisé : hors service jusqu'à la remise à zéro) | 'limite' (trop de
// requêtes d'affilée : nouvel essai dans quelques secondes ou minutes) | 'injoignable' (mis à l'écart, nouvelle sonde plus tard).

import { createEtatDisque } from './etat-disque.mjs';
import { natureLimite } from './fiabilite.mjs';

export const PALIERS_DEFAUT = [30e3, 60e3, 5 * 60e3];
export const QUOTA_INCONNU_MS = 15 * 60e3; // quota épuisé sans remise à zéro connue : hors service 15 min
export const SONDE_MS = 3000;
export const LENT_MS = 15000; // premier signe de vie du modèle au-delà : « lent »
const LENT_VALIDE_MS = 10 * 60e3; // une lenteur n'est retenue que 10 minutes
const ERREUR_RESEAU = /ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|fetch failed|socket hang up|network|injoignable|unreachable|overload|surcharg|\b(500|502|503|504|529)\b|pas de réponse|timeout|délai/i;
const ERREUR_QUOTA = /quota|rate.?limit|usage limit|limit reached|hit your (?:[a-z-]+ )?limit|(?:weekly|daily|monthly|session) limit|RESOURCE_EXHAUSTED|limite (d'usage|atteinte)|too many requests|\b429\b|épuis/i;

/** « 14:30 » (Paris) ; précédé du jour s'il n'est pas aujourd'hui. */
export function heureTexte(ms, maintenant = Date.now()) {
  const f = (o) => new Date(ms).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', ...o });
  const jour = d => new Date(d).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });
  const hm = f({ hour: '2-digit', minute: '2-digit' });
  return jour(ms) === jour(maintenant) ? hm : `${f({ weekday: 'short' })} ${hm}`;
}

/**
 * @param {object} o
 * @param {() => number} [o.now] horloge (tests)
 * @param {number[]} [o.paliers] durées de mise à l'écart successives
 * @param {number} [o.sondeMs] délai maximal d'une sonde
 * @param {(id:string, model?:string) => ({pct:number, fenetre:string, resetsAt?:string}|null)} [o.chargeQuota]
 * @param {(id:string) => ({jusqua:number, raison:string}|null)} [o.blocage] blocages du runner (dépassement payant, etc.)
 * @param {number} [o.seuilQuotaPct] au-delà, « presque épuisé » (information seulement)
 * @param {string|null} [o.fichier] mises à l'écart gardées sur disque (data/sante-fournisseurs.json), relues au démarrage :
 *   un fournisseur KO ou à quota épuisé n'est plus réessayé après chaque redémarrage (revue d'architecture du 30/11, P9).
 */
export function createSante({ now = Date.now, paliers = PALIERS_DEFAUT, sondeMs = SONDE_MS, chargeQuota = () => null, blocage = () => null, seuilQuotaPct = 90, fichier = null } = {}) {
  /** id -> { echecs, jusqua, detail, quotaJusqua, lentMs, lentAt, sonde:{at, ok, ms, contexte, modeles, charge}, dernierOk } */
  const etats = new Map();
  const get = id => { let s = etats.get(id); if (!s) { s = { echecs: 0, jusqua: 0, detail: '' }; etats.set(id, s); } return s; };
  // Disque : seules les mises à l'écart en cours (échecs, fin, quota, raison) ; la lenteur et les sondes restent en mémoire.
  const disque = createEtatDisque(fichier);
  for (const [id, v] of Object.entries(disque.lire())) {
    if (Number(v?.jusqua) > now()) etats.set(id, { echecs: Number(v.echecs) || 0, jusqua: Number(v.jusqua), quotaJusqua: Number(v.quotaJusqua) || 0, detail: String(v.detail || ''), ...(v.kind ? { kind: v.kind } : {}) });
  }
  function sauver() {
    if (!fichier) return;
    const o = {};
    for (const [id, s] of etats) if (s.jusqua > now()) o[id] = { echecs: s.echecs, jusqua: s.jusqua, quotaJusqua: s.quotaJusqua || 0, detail: s.detail, ...(s.kind ? { kind: s.kind } : {}) };
    disque.ecrire(o);
  }
  const palier = n => paliers[Math.min(Math.max(n, 1) - 1, paliers.length - 1)];

  /** Mise à l'écart en cours (ou null). Réservé aux fournisseurs qui l'ont mérité (voir noterEchec). */
  function misALEcart(provider) {
    const s = provider && etats.get(provider.id);
    return s && s.jusqua > now() ? { echecs: s.echecs, jusqua: s.jusqua, detail: s.detail, quota: !!s.quotaJusqua, limite: s.kind === 'limite' } : null;
  }

  /**
   * Un tour ou une sonde a échoué. Local : toujours une panne du serveur → écart progressif. En ligne : seulement si
   * l'erreur ressemble à une panne réseau/serveur ou à un quota (une erreur de contenu n'est pas la faute du fournisseur).
   * @returns {null|{kind:'injoignable'|'quota'|'limite', jusqua:number}}
   */
  function noterEchec(provider, detail = '', { model = '' } = {}) {
    if (!provider) return null;
    const msg = String(detail || '');
    const s = get(provider.id);
    if (!provider.local && ERREUR_QUOTA.test(msg)) {
      // Quota épuisé (forfait : 5 h, semaine, jour) ≠ limite passagère (429 en rafale) — amélioration auto du 30/11.
      const q = chargeQuota(provider.id, model);
      const n = natureLimite(msg, { quota: q, maintenant: now() }) || { type: 'limite', jusqua: null };
      if (n.type === 'quota') {
        // Remise à zéro : annoncée dans l'erreur, sinon celle de la fenêtre connue, sinon 15 min (on ne la connaît pas).
        const fin = n.jusqua || (q?.resetsAt && Date.parse(q.resetsAt) > now() ? Date.parse(q.resetsAt) : now() + QUOTA_INCONNU_MS);
        s.kind = 'quota'; s.quotaJusqua = fin; s.jusqua = fin; s.limites = 0; s.detail = msg.slice(0, 160);
        sauver();
        return { kind: 'quota', jusqua: fin };
      }
      // Passagère : reprise annoncée (retry-after…), sinon paliers courts propres aux limites (30 s, 60 s, 5 min).
      s.limites = (s.limites || 0) + 1;
      const fin = n.jusqua || now() + palier(s.limites);
      s.kind = 'limite'; s.quotaJusqua = 0; s.jusqua = fin; s.detail = msg.slice(0, 160);
      sauver();
      return { kind: 'limite', jusqua: fin };
    }
    if (!provider.local && !ERREUR_RESEAU.test(msg)) return null;
    s.echecs += 1; s.jusqua = now() + palier(s.echecs); s.detail = msg.slice(0, 160) || 'pas de réponse'; s.quotaJusqua = 0; s.kind = 'injoignable';
    sauver();
    return { kind: 'injoignable', jusqua: s.jusqua };
  }

  /** Une réponse (ou une sonde) a réussi : on efface les échecs. ttft = délai du premier signe de vie. */
  function noterSucces(id, ttftMs = null) {
    const s = get(id);
    const etaitEcarte = s.jusqua > 0 || s.echecs > 0;
    s.echecs = 0; s.jusqua = 0; s.quotaJusqua = 0; s.limites = 0; s.kind = undefined; s.detail = ''; s.dernierOk = now();
    if (ttftMs != null) { s.lentMs = ttftMs; s.lentAt = now(); }
    if (etaitEcarte) sauver();
  }

  /**
   * Sonde légère d'un fournisseur local : provider.sonde() (liste des modèles, jamais de chargement) bornée à sondeMs,
   * à défaut provider.status(). Met à jour l'état et la fenêtre de contexte réelle.
   */
  async function sonder(provider) {
    const t0 = now();
    let r, minuteur;
    try {
      const appel = provider.sonde ? provider.sonde({ timeout: sondeMs }) : provider.status();
      r = await Promise.race([Promise.resolve(appel), new Promise(ok => { minuteur = setTimeout(() => ok({ ok: false, detail: `pas de réponse en ${Math.round(sondeMs / 1000)} s` }), sondeMs); })]);
    } catch (e) { r = { ok: false, detail: e.message }; }
    clearTimeout(minuteur);
    const s = get(provider.id), ms = now() - t0;
    s.sonde = { at: now(), ok: !!r?.ok, ms, contexte: r?.contexte ?? null, modeles: r?.models || r?.modeles || [], charge: r?.charge ?? null, detail: r?.detail || '' };
    if (r?.ok) noterSucces(provider.id); else noterEchec(provider, r?.detail || 'pas de réponse');
    return { ...r, ms };
  }

  /** Utilisé par le runner avant chaque essai : à l'écart → refus immédiat ; sinon status() ; un local en échec est mis à l'écart. */
  async function disponible(provider) {
    if (!provider || provider.actif === false) return { ok: false, detail: 'fournisseur absent ou désactivé' };
    const e = misALEcart(provider);
    if (e) return { ok: false, detail: `${e.detail || 'indisponible'} — mis à l'écart, nouvelle sonde dans ${Math.ceil((e.jusqua - now()) / 1000)} s`, ecart: true };
    const st = provider.local ? await sonder(provider) : await Promise.resolve(provider.status()).catch(e2 => ({ ok: false, detail: e2.message }));
    return st;
  }

  /** État d'un fournisseur à partir des seules données en mémoire (aucun appel). */
  function etat(provider, { model = '' } = {}) {
    const id = provider.id, s = etats.get(id) || {}, t = now();
    const nom = String(provider.nom || id).replace(/ \(.*\)$/, '');
    const base = { id, nom, local: !!provider.local, contexte: s.sonde?.contexte ?? null, modeles_charges: s.sonde?.charge ?? null, sonde_at: s.sonde?.at ? new Date(s.sonde.at).toISOString() : null, latence_ms: s.sonde?.ms ?? null };
    const b = blocage(id);
    if (b && b.jusqua > t) return { ...base, etat: 'quota', rang: 2, jusqua: new Date(b.jusqua).toISOString(), libelle: `${nom} : hors service jusqu'à ${heureTexte(b.jusqua, t)} (${b.raison || 'bloqué'})` };
    const q = chargeQuota(id, model);
    if (q && q.pct >= 100) {
      const fin = q.resetsAt ? Date.parse(q.resetsAt) : null;
      return { ...base, etat: 'quota', rang: 2, jusqua: fin ? new Date(fin).toISOString() : null, libelle: `${nom} : quota épuisé (${q.fenetre})${fin ? `, hors service jusqu'à ${heureTexte(fin, t)}` : ', remise à zéro inconnue'}` };
    }
    if (s.quotaJusqua > t) return { ...base, etat: 'quota', rang: 2, jusqua: new Date(s.quotaJusqua).toISOString(), libelle: `${nom} : quota épuisé, hors service jusqu'à ${heureTexte(s.quotaJusqua, t)}` };
    if (s.kind === 'limite' && s.jusqua > t) return { ...base, etat: 'limite', rang: 2, jusqua: new Date(s.jusqua).toISOString(), libelle: `${nom} : trop de demandes d'affilée (limite passagère, pas le quota), nouvel essai à ${heureTexte(s.jusqua, t)}` };
    if (s.jusqua > t) return { ...base, etat: 'injoignable', rang: 2, jusqua: new Date(s.jusqua).toISOString(), echecs: s.echecs, libelle: `${nom} : ne répond pas${provider.local ? ' (le PC est peut-être éteint)' : ''}, mis de côté jusqu'à ${heureTexte(s.jusqua, t)}` };
    const lent = s.lentMs != null && s.lentMs >= LENT_MS && t - (s.lentAt || 0) < LENT_VALIDE_MS;
    const lentSonde = s.sonde?.ok && s.sonde.ms >= 1500 && t - s.sonde.at < LENT_VALIDE_MS;
    const note = q && q.pct >= seuilQuotaPct ? ` · limite à ${Math.round(q.pct)} %` : '';
    const ctx = base.contexte ? ` · contexte ${Math.round(base.contexte / 1000)} k chargé` : '';
    if (lent) return { ...base, etat: 'lent', rang: 1, libelle: `${nom} : lent (première réponse en ${Math.round(s.lentMs / 1000)} s)${note}${ctx}` };
    if (lentSonde) return { ...base, etat: 'lent', rang: 1, libelle: `${nom} : lent à répondre (${(s.sonde.ms / 1000).toFixed(1).replace('.', ',')} s)${note}${ctx}` };
    return { ...base, etat: 'disponible', rang: 0, libelle: `${nom} : disponible${note}${ctx}` };
  }

  /**
   * Chaîne automatique : les fournisseurs disponibles d'abord, les lents ensuite, ceux qui sont hors service (quota,
   * injoignable) passés en dernier tant qu'il reste mieux. Si rien ne va, la chaîne est rendue intacte (le runner essaiera).
   * @returns {{chain: Array, ecartes: Array<{provider, etat}>}}
   */
  function ordonner(chain) {
    const evalues = chain.map((c, i) => ({ c, i, e: etat(c.provider, { model: c.model }) }));
    const bons = evalues.filter(x => x.e.rang < 2);
    if (!bons.length) return { chain, ecartes: [] };
    const tri = [...bons].sort((a, b) => a.e.rang - b.e.rang || a.i - b.i);
    const hors = evalues.filter(x => x.e.rang >= 2); // gardés EN DERNIER : le runner les saute aussitôt (« mis à l'écart ») et le dit si rien ne répond
    return { chain: [...tri, ...hors].map(x => x.c), ecartes: evalues.filter(x => x.e.rang >= 2).map(x => ({ provider: x.c.provider, etat: x.e })) };
  }

  /** Pour l'API et l'interface : sonde les locaux dont la dernière sonde a plus de maxAgeMs, puis rend tous les états. */
  async function etatsComplets(providers, { maxAgeMs = 20e3, forcer = false } = {}) {
    await Promise.all(providers.filter(p => p.local).map(p => {
      const s = etats.get(p.id);
      if (!forcer && s?.sonde && now() - s.sonde.at < maxAgeMs) return null;
      // Mis à l'écart : pas de nouvelle sonde avant la fin du palier (sauf demande explicite).
      if (!forcer && misALEcart(p)) return null;
      return sonder(p);
    }));
    return providers.map(p => etat(p, { model: p.modele_defaut || '' }));
  }

  /** l’utilisateur clique « Relancer » : il pense que ça remarche. Les mises à l'écart pour panne (pas les quotas) sont levées,
   *  sinon la relance échouait aussitôt (« mis à l'écart, nouvelle sonde dans 298 s ») alors que le réseau était revenu
   *  (banc réel, 30/11). Rend le nombre de fournisseurs remis en jeu. */
  function leverEcarts() {
    let n = 0;
    for (const s of etats.values()) if (s.jusqua > now() && !(s.quotaJusqua > now())) { s.jusqua = 0; s.echecs = 0; s.limites = 0; n++; }
    if (n) sauver();
    return n;
  }
  /** A répondu récemment (06/12, secours des tâches de fond) : dernière réussite il y a moins de ms. */
  const okRecent = (id, ms = 24 * 3600e3) => { const d = etats.get(id)?.dernierOk; return !!d && now() - d < ms; };
  return { noterEchec, noterSucces, sonder, disponible, misALEcart, okRecent, etat, ordonner, etatsComplets, leverEcarts, _etats: etats };
}
