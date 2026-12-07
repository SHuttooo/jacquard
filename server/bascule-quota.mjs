// Bascule de quota vers Gemini (défaut #43, 30/11 : « Gemini jamais proposé même quand le quota Claude est à 92 % »).
// Le routeur (runner.resolveChain) ne faisait que REMETTRE EN DERNIER un abonnement au-delà de quota_evite_pct
// (config/regles.yaml, noyau : lu ici, jamais changé), et seulement s'il restait autre chose dans la chaîne. Or les
// chaînes de config/regles.yaml sont presque toutes en Claude seul (coordination : opus, sonnet ; code : opus, codex ;
// chat : opus, sonnet, local) : à 92 %, rien ne changeait, ou le tour partait sur le modèle local.
// Ici, en « Auto » seulement (un choix explicite de l’utilisateur n'est jamais modifié) : quand un Claude de la chaîne est
// au-delà du seuil et qu'aucun abonnement sous le seuil n'est déjà en tête, Antigravity (Gemini) passe AVANT les
// abonnements trop chargés et les modèles locaux. Son modèle est choisi au tour par difficulte.choisirAuto, qui respecte
// les planchers de l’utilisateur (coordination ≥ Argon, code ≥ Argon ; Argon = Gemini accepté au même titre qu'Opus ou Sonnet).
// Jamais pour un projet sensible, ni pour une autre personne que l’utilisateur (ses abonnements), ni si Gemini est lui-même
// au-delà du seuil. Si Antigravity ne répond pas, la chaîne continue comme avant (Claude reste derrière).

/**
 * chain : [{ provider, model }] déjà ordonnée par le routeur. charge(c) → { pct, fenetre } | null.
 * Rend { chain, bascule } ; bascule = null quand rien ne change, sinon { de, pct, fenetre, vers, position }.
 * L'entrée ajoutée porte autoQuota: true (modèle à choisir au tour, plancher compris).
 */
export function placerBasculeQuota(chain, { seuil = 90, charge = () => null, agy = null, sensible = false, personne = 'moi', exclu = () => false } = {}) {
  const rien = { chain, bascule: null };
  if (!Array.isArray(chain) || !chain.length || !agy || sensible || personne === 'autre' || exclu(agy)) return rien;
  const pct = c => charge(c)?.pct ?? 0;
  const surcharges = chain.filter(c => c.provider.type === 'claude-cli' && pct(c) >= seuil);
  if (!surcharges.length) return rien;
  if (pct({ provider: agy, model: '' }) >= seuil) return rien;
  // Premier maillon « mauvais » : abonnement au-delà du seuil, ou modèle local (lent, mémoire du NAS).
  const position = chain.findIndex(c => c.provider.local || pct(c) >= seuil);
  if (position < 0) return rien;
  // Un Gemini sous le seuil déjà placé avant : rien à faire.
  if (chain.slice(0, position).some(c => c.provider.id === agy.id)) return rien;
  const existant = chain.find((c, i) => i > position && c.provider.id === agy.id && pct(c) < seuil);
  const entree = existant || { provider: agy, model: '', autoQuota: true };
  const reste = chain.filter(c => c !== existant);
  const nouvelle = [...reste.slice(0, position), entree, ...reste.slice(position)];
  const q = charge(surcharges[0]) || {};
  return { chain: nouvelle, bascule: { de: surcharges[0], pct: q.pct ?? null, fenetre: q.fenetre || '', vers: entree, position } };
}

/** Choix « conseillé » d'un rôle (lancer_fil) : un Claude au-delà du seuil est sauté quand Gemini peut le remplacer. */
export function conseilSauteParQuota(sel, { seuil = 90, chargeDe = () => null, agyDispo = false } = {}) {
  if (!agyDispo) return false;
  const [id, model = ''] = String(sel || '').split(':');
  if (id !== 'claude') return false;
  return (chargeDe(id, model)?.pct ?? 0) >= seuil;
}
