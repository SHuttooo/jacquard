// Main engine: Jacquard works with whatever engine you have, not only Claude Code.
// - jacquard.moteur_principal in config/local.yaml: a provider id (claude, codex, antigravity, mistral, lmstudio…) or "auto".
// - Automatic chains (config/regles.yaml › roles) are adapted at each turn: links whose command-line tool is not installed
//   are skipped, and the main engine goes first. "auto" = the first installed of Claude Code, Codex, Antigravity, Mistral
//   Vibe, then local models.
// - A model the user picks by hand is never changed.
import { which } from './providers/proc.mjs';
import { findCodex } from './providers/codex-cli.mjs';

const ORDRE = ['claude-cli', 'codex-cli', 'agy-cli', 'mistral-vibe', 'openai-local'];
const COMMANDES = { 'claude-cli': 'claude', 'agy-cli': 'agy', 'mistral-vibe': 'vibe' };
const rang = p => { const i = ORDRE.indexOf(p.type); return i < 0 ? ORDRE.length - 1 : i; };

let lireChoix = () => 'auto';
/** The server gives the setting reader once (index.mjs), so the runner does not need to know the configuration. */
export function definirChoix(f) { lireChoix = f; }
export const choixActuel = () => String(lireChoix() || 'auto');

/** Is the provider's command-line tool on this machine? Local models (LM Studio, Ollama) count: their health is checked elsewhere. */
export function installe(p) {
  if (!p) return false;
  if (p.local || p.type === 'openai-local') return true;
  if (p.type === 'codex-cli') return !!findCodex(p.commande);
  const c = p.commande || COMMANDES[p.type];
  return c ? !!which(c) : true;
}

/** The engine actually used first: the one chosen, else the first installed engine, else a local model. */
export function principalEffectif(byId, choix = choixActuel(), estInstalle = installe) {
  const tous = Object.values(byId || {});
  if (choix && choix !== 'auto' && byId[choix] && estInstalle(byId[choix])) return byId[choix];
  const abonnements = tous.filter(p => !p.local && estInstalle(p)).sort((a, b) => rang(a) - rang(b));
  return abonnements[0] || tous.find(p => p.local) || null;
}

/**
 * Adapts an automatic chain [{ provider, model }] to the engines of this machine.
 * - links whose tool is not installed are removed;
 * - the main engine goes first when it was chosen explicitly, or when no subscription engine is left in the chain.
 */
export function adapterChaine(chain, { byId, choix = choixActuel(), estInstalle = installe } = {}) {
  let ok = chain.filter(c => estInstalle(c.provider));
  const p = principalEffectif(byId, choix, estInstalle);
  if (!p) return ok;
  const choisi = choix && choix !== 'auto' && p.id === choix;
  const sansAbonnement = !ok.some(c => !c.provider.local);
  if (!choisi && !sansAbonnement) return ok;
  const i = ok.findIndex(c => c.provider.id === p.id);
  if (i === 0) return ok;
  if (i > 0) return [ok[i], ...ok.slice(0, i), ...ok.slice(i + 1)];
  return [{ provider: p, model: p.modele_defaut || '' }, ...ok];
}

/** For Settings and the API: every engine, installed or not, with the main one. */
export function etatMoteurs(byId, choix = choixActuel(), estInstalle = installe) {
  const p = principalEffectif(byId, choix, estInstalle);
  return {
    choix,
    effectif: p?.id || null,
    moteurs: Object.values(byId || {}).sort((a, b) => rang(a) - rang(b)).map(x => ({ id: x.id, nom: x.nom, type: x.type, local: !!x.local, installe: estInstalle(x) })),
  };
}
