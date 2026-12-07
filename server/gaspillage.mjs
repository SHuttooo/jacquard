// Gaspillage de tokens (audit du 06/12/2026, Documents\Projets\_audit-tokens\collecte.md) : filets HORS NOYAU.
//
// A. Relances automatiques en boucle : le fil 7fedff49 a été relancé 115 fois la nuit du 01→02/12 (≈ 15 M tokens) sans
//    message de l’utilisateur. Le compteur « sans progrès » du runner ne voyait que ses propres suites (« (Suite automatique… »),
//    pas les relances du chien de garde, des réveils ou de la reprise. Ici : un compteur PAR FIL, gardé en base (il survit
//    à un redémarrage), de tours automatiques d'affilée sans progrès mesurable. Au-delà du seuil (3 par défaut), le tour
//    suivant est refusé : le fil passe en pause (« T'attend »), une fiche Évolution est notée, une seule fois.
//    Un message de l’utilisateur (ou « Reprendre ») remet le compteur à zéro.
// B. Tâches de fond : une erreur « quota » (dont « You've hit your weekly limit ») met le moteur à l'écart jusqu'à sa remise
//    (server/sante-fournisseurs.mjs) ; une routine qui a échoué deux fois avec la même erreur n'est plus relancée tant
//    que le délai d'attente (backoff) n'est pas passé ; un vérificateur indisponible ne fait plus ré-exécuter la tâche.
// C. Modèle des tours de fond : Opus en tête d'une chaîne automatique, pour un tour qui ne vient pas de l’utilisateur, cède la
//    place à Sonnet, sauf décision ou correctif (ou travail difficile). Jamais un choix manuel (le runner ne l'appelle
//    qu'en « auto »), jamais un coordinateur (plancher Opus de l’utilisateur).
// D. Mesure : consommation donnée par le moteur même quand le tour échoue (usage joint à l'erreur).

import { classerDifficulte } from './difficulte.mjs';

// ------------------------------------------------------------------ A. Relances automatiques
export const RELANCES_DEFAUT = Object.freeze({ actif: true, max: 3 });
/** Réglage effectif (jacquard.yaml › relances_auto { actif, max }) ; valeurs absurdes → défaut. Pur. */
export function reglageRelances(r = {}) {
  const x = r && typeof r === 'object' ? r : {};
  const max = Number(x.max);
  return { actif: x.actif !== false, max: Number.isInteger(max) && max >= 1 && max <= 50 ? max : RELANCES_DEFAUT.max };
}
/** Tour automatique = pas écrit par l’utilisateur (jacquard : chien de garde, réveil, suite, reprise ; fil:/projet: : un agent). */
export const estTourAuto = author => !!author && String(author) !== 'proprio';

export function createRelancesAuto({ db, reglage = () => ({}), maintenant = () => new Date() }) {
  const R = db.raw || db;
  R.exec(`CREATE TABLE IF NOT EXISTS relances_auto (thread_id TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0, bloque_le TEXT, maj TEXT)`);
  const lire = id => R.prepare(`SELECT n, bloque_le FROM relances_auto WHERE thread_id = ?`).get(id) || { n: 0, bloque_le: null };
  const ecrire = (id, n, bloque_le = null) => R.prepare(`INSERT INTO relances_auto(thread_id, n, bloque_le, maj) VALUES (?, ?, ?, ?)
    ON CONFLICT(thread_id) DO UPDATE SET n = excluded.n, bloque_le = excluded.bloque_le, maj = excluded.maj`).run(id, n, bloque_le, maintenant().toISOString());
  return {
    reglage: () => reglageRelances(reglage()),
    etat: lire,
    /** Message de l’utilisateur ou « Reprendre » : le fil repart de zéro. */
    remettre(id) { R.prepare(`DELETE FROM relances_auto WHERE thread_id = ?`).run(id); },
    /**
     * Avant un tour. Rend null (le tour part) ou { refus: true, n, max, premier } : premier = la pause n'a pas encore été
     * signalée (le runner crée la fiche et la pause UNE fois). Un tour de bilan (sans outils, court) passe toujours.
     */
    avant(id, { author, bilan = false } = {}) {
      const g = reglageRelances(reglage());
      if (!estTourAuto(author)) { this.remettre(id); return null; }
      if (!g.actif || bilan) return null;
      const e = lire(id);
      if (e.n < g.max) return null;
      const premier = !e.bloque_le;
      if (premier) ecrire(id, e.n, maintenant().toISOString());
      return { refus: true, n: e.n, max: g.max, premier };
    },
    /** Après un tour automatique : progrès → 0, sinon +1. Rend le compte. */
    apres(id, { author, progres = false } = {}) {
      if (!estTourAuto(author)) return 0;
      const e = lire(id);
      const n = progres ? 0 : e.n + 1;
      ecrire(id, n, progres ? null : e.bloque_le);
      return n;
    },
  };
}
// Outil de Jacquard qui agit (lancer un fil, déléguer, écrire à quelqu'un…) : progrès pour un coordinateur, qui ne commite pas.
const RE_LECTURE_JACQUARD = /^(lire|chercher|voir|lister|liste|etat|état|apercu|aperçu|trouver|ouvrir|consulter|resume|résumé|quota|sante|santé)/i;
/** Progrès d'un tour pour le filet A : progrès mesurable du runner (commit, fichiers, outil utile), outil à effet, ou outil
 *  de Jacquard qui agit (pas une simple lecture), sans erreur. Pur. */
export function progresRelance({ prog = {}, outils = [] } = {}) {
  if (prog.progres || prog.aEffet) return true;
  return (outils || []).some(t => !t?.error && /^mcp__jacquard__/.test(String(t?.name || '')) && !RE_LECTURE_JACQUARD.test(String(t.name).replace(/^mcp__jacquard__/, '')));
}
/** Phrase (sobre) de la pause et du journal ; le seuil y figure. */
export const texteRelances = ({ n, max }) => `${n} relances automatiques d'affilée sans progrès (seuil ${max}, réglage relances_auto.max)`;

// ------------------------------------------------------------------ B. Tâches de fond
/** Erreur ramenée à sa cause (chiffres, heures, identifiants retirés) : deux échecs « pareils » ont la même signature. */
export function signatureErreur(msg = '') {
  return String(msg || '').toLowerCase().replace(/\b[0-9a-f]{8,}\b/g, '#').replace(/\d+([:h.,]\d+)*\s*(am|pm)?\b/g, '#').replace(/\s+/g, ' ').trim().slice(0, 80);
}
export const BACKOFF_DEFAUT = Object.freeze({ essais_max: 2, attente_h: [6, 24] });
/**
 * Routine à ne pas relancer ? `echecs` = ses derniers passages, du plus récent au plus ancien : [{ at, ok, erreur }].
 * Deux échecs d'affilée avec la même signature → en attente (6 h après le 2e, puis 24 h au-delà). Rend null ou
 * { jusqua (ms), signature, n }. Pur.
 */
export function backoffRoutine(echecs = [], { essais_max = BACKOFF_DEFAUT.essais_max, attente_h = BACKOFF_DEFAUT.attente_h, maintenant = Date.now() } = {}) {
  const l = (echecs || []).filter(Boolean);
  if (!l.length || l[0].ok) return null;
  const sig = signatureErreur(l[0].erreur);
  if (!sig) return null;
  let n = 0;
  for (const x of l) { if (x.ok || signatureErreur(x.erreur) !== sig) break; n++; }
  if (n < essais_max) return null;
  const h = attente_h[Math.min(n - essais_max, attente_h.length - 1)];
  const jusqua = Date.parse(l[0].at) + h * 3600e3;
  return jusqua > maintenant ? { jusqua, signature: sig, n } : null;
}
/** Le vérificateur n'a pas pu conclure (aucun moteur n'a répondu) : ce n'est pas un « incomplet ». */
export const verificationIndisponible = v => !!v && v.complet === false && !v._model && Array.isArray(v.manque) && /n'a pas pu conclure/.test(String(v.manque[0] || ''));

// ------------------------------------------------------------------ C. Modèle des tours de fond
// Décision ou correctif : Opus reste en tête (consigne du 06/12 : « Opus seulement pour décisions et correctifs »).
const RE_DECISION = /\b(d[ée]cid\w*|d[ée]cision\w*|arbitr\w*|tranch\w*|corrig\w*|correctif\w*|r[ée]par\w*|d[ée]bogu\w*|debug\w*|fix\w*|bug\w*|r[ée]gression\w*)\b/i;
/**
 * Chaîne d'un tour de fond. Rend null (inchangée) ou { chain, de, vers, raison }. Pur.
 * Conditions : tour pas écrit par l’utilisateur ; pas un coordinateur ni la coordination ; tête = Claude Opus ; ni décision,
 * ni correctif, ni travail « difficile ». Sonnet passe devant, Opus reste juste derrière (secours).
 */
export function chaineFond(chain, { author, role = 'chat', kind = 'chat', texte = '', coordinateur = false, tache = false, reglage = {} } = {}) {
  if (reglage?.actif === false) return null;
  if (!estTourAuto(author) || coordinateur || role === 'coordination') return null;
  if (!Array.isArray(chain) || !chain.length) return null;
  const tete = chain[0];
  if (tete?.provider?.type !== 'claude-cli' || !/opus/i.test(String(tete.model || ''))) return null;
  if (RE_DECISION.test(String(texte || ''))) return null;
  const c = classerDifficulte({ texte, kind, role, tache });
  if (c.niveau === 'difficile') return null;
  const vers = String(reglage?.modele || 'sonnet');
  const reste = chain.filter((x, i) => !(i > 0 && x.provider === tete.provider && x.model === vers));
  return { chain: [{ ...tete, model: vers }, ...reste], de: tete.model, vers, raison: `tour de fond ${c.niveau} (pas de décision ni de correctif)` };
}

// ------------------------------------------------------------------ D. Mesure
/** Consommation jointe à une erreur de moteur (e.usage, posé par le fournisseur quand il la connaît) → champs de runs. */
export function usageDeErreur(e) {
  const u = e && typeof e === 'object' ? e.usage : null;
  if (!u) return {};
  const tot = Number(u.input_tokens || 0) + Number(u.output_tokens || 0);
  if (!(tot > 0)) return {};
  return { input_tokens: u.input_tokens ?? null, output_tokens: u.output_tokens ?? null, cache_tokens: u.cache_tokens ?? null, cache_ecrit: u.cache_ecrit ?? null,
    neufs: u.neufs ?? null, cost_equiv_usd: u.cost_equiv_usd ?? null, modele_exact: u.modele_exact ?? null, session_id: u.session_id ?? null };
}
