// « T'attend » allégé (06/12/2026, l’utilisateur : « il s'y accumule des choses », capture Q157, Q181, tâches #69-#72 en grosses
// cartes). Règle : n'y montrer que ce qui exige VRAIMENT un geste de lui. Module pur, sans navigateur ni base : utilisé par
// web/app.js, web/panneau-droit.js et server/attente.mjs ; testé par scripts/test-attente-allegee.mjs.
//
//   - Tâches de fond : une tâche bloquée par un quota (Claude en limite, aucun vérificateur joignable…) ou que le serveur
//     relance lui-même (reprise programmée, server/fond-secours.mjs) n'est pas pour l’utilisateur : elle va dans « En cours »
//     avec son état de reprise. Les autres (échecs répétés hors quota) remontent en UNE ligne groupée « N tâches de fond
//     n'y arrivent pas » (Tout relancer, Voir), qui compte pour une.
//   - Tâches quotidiennes datées (« Suivi de l’utilisateur — 2026-12-05 ») : remplacées dès qu'une instance plus récente du même
//     titre a réussi (server/attente.mjs les range : état annule, verdict « remplacée par #n »).
//   - « Peut attendre » : une demande non urgente (ni envoi, argent, noyau, suppression, extérieur, urgente, confirmation
//     renforcée) ouverte depuis plus de 24 h passe dans un repli sous T'attend, hors du compteur. Rien n'est supprimé.
//   - Résumé d'une ligne en tête de T'attend.

// ---------- Tâches de fond ----------
// Ce que disent les moteurs et Jacquard quand c'est le forfait qui manque, pas le travail (fiabilite.mjs reconnaît les mêmes).
export const RE_QUOTA_TACHE = /(quota|hit your (weekly|daily|session|usage)? ?limit|usage limit|weekly limit|daily limit|rate.?limit|limite (hebdo|de la semaine|du jour|d.usage)|à court de quota|forfait (épuisé|atteint)|resource.?exhausted|too many requests|\b429\b)/i;
const ETATS_ECHEC = ['bloque', 'alerte'];

/** La tâche est-elle arrêtée par un quota (et pas par son travail) ? */
export function estQuotaTache(t) {
  if (!t) return false;
  if (t.quota === true) return true;
  const verdict = lireVerdictTache(t.verdict);
  if (typeof verdict?._quota === 'boolean') return verdict._quota;
  const causes = Array.isArray(verdict?.manque) ? verdict.manque : [];
  return [verdict?.probleme, ...causes, typeof t.verdict === 'string' && !verdict ? t.verdict : '', t.raison, t.motif].some(texte => RE_QUOTA_TACHE.test(String(texte || '')));
}

/**
 * Sépare les tâches remontées par /api/attente :
 *   reprise : quota ou reprise programmée par le serveur → « En cours » (pas comptées) ;
 *   aToi : échecs hors quota (bloquée après ses essais, règle enfreinte) → une ligne groupée dans T'attend.
 * Une tâche « a_faire » avec reprise_le (relance programmée) est en reprise ; une tâche qui n'est plus en échec n'est nulle part.
 */
export function trierTachesFond(taches = []) {
  const reprise = [], aToi = [];
  for (const t of taches || []) {
    if (!t) continue;
    if (t.reprise_le && !ETATS_ECHEC.includes(t.etat)) { reprise.push(t); continue; }
    if (!ETATS_ECHEC.includes(t.etat)) continue;
    // Règle enfreinte (alerte) : jamais rangée en « reprise », même si le texte parle de quota.
    if (t.etat === 'bloque' && (estQuotaTache(t) || t.reprise_le)) reprise.push(t); else aToi.push(t);
  }
  return { reprise, aToi };
}

/** Texte de reprise d'une tâche en attente (« reprend à 21h30 », « attend la fin du quota »). fuseau : Europe/Paris. */
export function texteReprise(t, { maintenant = Date.now() } = {}) {
  const q = t?.reprise_le ? Date.parse(t.reprise_le) : NaN;
  if (Number.isFinite(q) && q > maintenant) {
    const h = new Date(q).toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).replace(':', 'h');
    return `reprend à ${h}`;
  }
  if (Number.isFinite(q)) return 'reprend dès que possible';
  return estQuotaTache(t) ? 'attend la fin du quota' : 'reprise prévue';
}

// ---------- Tâches quotidiennes datées ----------
const RE_DATE_FIN = /\s*[—–-]\s*(\d{4}-\d{2}-\d{2})\s*$/;
/** « Suivi de l’utilisateur — 2026-12-05 » → { base: 'Suivi de l’utilisateur', date: '2026-12-05' } ; sans date finale → null. */
export function titreQuotidien(titre) {
  const s = String(titre || '');
  const m = RE_DATE_FIN.exec(s);
  if (!m) return null;
  const base = s.slice(0, m.index).trim();
  return base ? { base, date: m[1] } : null;
}
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const REUSSIES = ['fait', 'verifie'];

/**
 * Tâche qui remplace une tâche quotidienne datée en échec : une instance PLUS RÉCENTE (id plus grand) du même titre (même
 * base, avec une autre date ou sans date) qui a réussi (fait / verifie), dans le même projet. null sinon.
 */
export function remplacantQuotidien(t, toutes = []) {
  if (!t || !ETATS_ECHEC.includes(t.etat)) return null;
  const q = titreQuotidien(t.titre); if (!q) return null;
  const base = norm(q.base);
  let meilleur = null;
  for (const u of toutes || []) {
    if (!u || u.id <= t.id || !REUSSIES.includes(u.etat)) continue;
    if (t.project_id && u.project_id && u.project_id !== t.project_id) continue;
    const qu = titreQuotidien(u.titre);
    if (norm(qu ? qu.base : u.titre) !== base) continue;
    if (!meilleur || u.id > meilleur.id) meilleur = u;
  }
  return meilleur;
}

// ---------- « Peut attendre » ----------
export const PEUT_ATTENDRE_H = 24;
// Raisons qui gardent une demande dans T'attend quel que soit son âge.
const RAISONS_PRESSANTES = ['envoi', 'suppression', 'argent', 'noyau', 'hors périmètre', 'urgente', 'confirmation renforcée'];

/**
 * La demande peut-elle attendre ? Ouverte depuis plus de `heures`, et rien de pressant : ni envoi, argent, noyau,
 * suppression, extérieur, urgente (bloquante ou haute), confirmation renforcée. raisons : celles de raisonsImportante
 * (facultatif : sinon on regarde la demande seule).
 */
export function peutAttendre(d, { raisons = null, maintenant = Date.now(), heures = PEUT_ATTENDRE_H } = {}) {
  if (!d || d.statut !== 'ouverte') return false;
  const cree = Date.parse(d.cree_le);
  if (!Number.isFinite(cree) || maintenant - cree < heures * 3600e3) return false;
  if (['envoi', 'suppression'].includes(d.type)) return false;
  if (['bloquante', 'haute'].includes(d.priorite)) return false;
  if (d.renforce || d.detail?.renforce || d.pr) return false;
  if (raisons && raisons.some(r => RAISONS_PRESSANTES.includes(r))) return false;
  return true;
}

// ---------- Résumé ----------
/** La ligne en tête de T'attend. n : ce qui attend (compté) ; attendre : ce qui peut attendre (non compté). */
export function resumeAttente(n = 0, attendre = 0) {
  const tete = n ? `${n} chose${n > 1 ? 's' : ''} pour toi` : 'Rien ne t’attend';
  return attendre ? `${tete} · ${attendre} peu${attendre > 1 ? 'vent' : 't'} attendre` : tete;
}

/** Libellé de la ligne groupée des tâches de fond en échec. */
export const texteTachesFond = n => `${n} tâche${n > 1 ? 's' : ''} de fond n’y arrive${n > 1 ? 'nt' : ''} pas`;

/** Titre court d'une ligne (une seule ligne, coupée proprement). */
export function titreCourt(s, max = 70) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1).replace(/\s+\S*$/, '') + '…' : t;
}
/** Le verdict des tâches arrive en objet ou en JSON depuis SQLite. */
export function lireVerdictTache(verdict) {
  if (typeof verdict !== 'string') return verdict;
  try { return JSON.parse(verdict); } catch { return null; }
}

export function bilanVerdictTache(valeur) {
  const verdict = lireVerdictTache(valeur);
  const manque = Array.isArray(verdict?.manque) ? verdict.manque.filter(Boolean) : [];
  const reste = manque.length ? `Reste à faire : ${manque.join(' ; ').replace(/\.$/, '')}.` : '';
  return [verdict?.probleme, reste].filter(Boolean).join(' ');
}
