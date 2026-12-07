// Tâches de fond et quota (06/12/2026, audit du 06/12 : 50 suggestions, 28 vérifications, 20 contextes projet en échec
// pendant la limite hebdomadaire de Claude, « You've hit your weekly limit », sans aucune bascule ; tâche #71 bloquée).
// Les tâches de fond (suggestion, vérification, contexte projet, rétrospective, contrôle de preuve) prennent une chaîne
// courte, souvent toute Claude. Ici, de quoi la compléter et la tracer, sans rien changer à la méthode :
//   - chaineDeFond : ajoute les moteurs hors Claude (Gemini via agy, puis Codex) en secours, retire ceux mis à l'écart
//     (quota, panne) et, pour une vérification, met le moteur de l'auteur en dernier (jamais vérifié par lui-même si un
//     autre moteur répond) ;
//   - estQuota : l'erreur est un forfait épuisé (fenêtre de 5 h, semaine, jour), pas une rafale ;
//   - texteBascule : la ligne du journal (moteur et modèle exacts) quand une tâche de fond change de moteur.
// Module pur : testé par scripts/test-fond-secours-quota.mjs.
import { natureLimite } from './fiabilite.mjs';

const cle = c => `${c?.provider?.id}:${c?.model || ''}`;

/**
 * Chaîne d'une tâche de fond, complétée par les secours.
 * @param {Array<{provider, model}>} chain chaîne du rôle (resolveChain)
 * @param {{ secours?: Array<{provider, model}>, ecarte?: (provider) => any, auteur?: string|null }} o
 *   secours : moteurs hors Claude (runner.secoursHorsClaude) ; ecarte : mis à l'écart (santé) ; auteur : id du fournisseur
 *   qui a fait le travail à vérifier (ses entrées passent en dernier).
 */
export function chaineDeFond(chain = [], { secours = [], ecarte = () => null, auteur = null } = {}) {
  const vus = new Set();
  const propres = (chain || []).filter(c => c?.provider && !vus.has(cle(c)) && vus.add(cle(c)));
  // Les secours sont marqués : ils ne sont essayés que si un quota a été vu ou pour éviter l'auto-vérification (secoursPermis).
  const tout = [...propres, ...(secours || []).filter(c => c?.provider && !vus.has(cle(c)) && vus.add(cle(c))).map(c => ({ ...c, secours: true }))];
  const ec = c => { try { return ecarte(c.provider); } catch { return null; } };
  // Une entrée de la chaîne du rôle déjà à l'écart pour QUOTA : les secours sont permis d'emblée.
  const quotaAvant = propres.some(c => ec(c)?.quota);
  let dispo = tout.filter(c => !ec(c));
  // Tout est à l'écart : on garde la chaîne d'origine (le fournisseur dira lui-même pourquoi, l'échec reste tracé).
  if (!dispo.length) dispo = tout;
  let res = dispo;
  if (auteur) { const autres = dispo.filter(c => c.provider.id !== auteur); if (autres.length) res = [...autres, ...dispo.filter(c => c.provider.id === auteur)]; }
  res.quotaAvant = quotaAvant;
  return res;
}

/**
 * Faut-il essayer l'entrée i (06/12, test-controle-fils) ? Une entrée de la chaîne du rôle : toujours. Un SECOURS
 * (Gemini, Codex) : si un quota a été vu (chaîne.quotaAvant ou quotaVu pendant les essais) ; ou, pour que l'auteur ne se
 * vérifie pas lui-même (il ne reste plus loin que lui), si ce secours a déjà répondu récemment (connuOk). Sinon une panne
 * ordinaire de Claude, ou un secours jamais joignable, réveillait Gemini et Codex à chaque tâche de fond : sonde
 * « agy models » jusqu'à 30 s, tâche suivante en retard.
 */
export function secoursPermis(chain, i, { quotaVu = false, auteur = null, connuOk = () => true } = {}) {
  const c = chain?.[i];
  if (!c?.secours) return true;
  if (quotaVu || chain.quotaAvant) return true;
  if (!auteur || !chain.slice(i + 1).some(x => !x.secours && x.provider?.id === auteur)) return false;
  try { return !!connuOk(c.provider); } catch { return false; }
}

/** L'erreur est-elle un forfait épuisé (et pas une erreur de contenu) ? Rend { jusqua } ou null. */
export function estQuota(message = '', { maintenant = Date.now() } = {}) {
  const n = natureLimite(String(message?.message ?? message ?? ''), { maintenant });
  return n?.type === 'quota' ? { jusqua: n.jusqua || null } : null;
}

const nom = c => `${c?.provider?.id || '?'}${c?.model ? ' ' + c.model : ''}`;
/** Ligne du journal quand une tâche de fond passe d'un moteur à un autre. modeleExact : modèle lu chez le moteur. */
export function texteBascule({ tache, de, vers, raison = '', modeleExact = null }) {
  const r = String(raison || '').split(/\r?\n/)[0].slice(0, 120);
  return `${tache} : ${nom(de)} indisponible (${r || 'erreur'}) → bascule sur ${nom(vers)}${modeleExact ? ` (modèle exact : ${modeleExact})` : ''}`;
}

/**
 * Prochaine tentative d'une tâche dont la vérification n'a trouvé AUCUN moteur (tous en quota) : à la remise à zéro
 * annoncée si on la connaît (+ 2 min), sinon dans `defautMs` ; jamais avant `minMs`, jamais après `maxMs`.
 */
export function delaiReprise(jusqua, { maintenant = Date.now(), minMs = 10 * 60e3, maxMs = 12 * 3600e3, defautMs = 60 * 60e3 } = {}) {
  const brut = Number(jusqua) > maintenant ? Number(jusqua) - maintenant + 2 * 60e3 : defautMs;
  return Math.min(maxMs, Math.max(minMs, brut));
}
