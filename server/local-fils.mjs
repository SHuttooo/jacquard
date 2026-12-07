// Modèle local (Qwen dans LM Studio) réservé aux FILS (#81, 30/11, l’utilisateur) : inutilisable dans la conversation principale
// (lecture du prompt trop lente, fenêtre de 32 k), il n'est jamais proposé ni pris pour la conversation principale ni pour
// la coordination (Pilote d'un projet : fil « coordinateur »). Il sert aux fils, pour des tâches simples, avec un profil
// allégé « sans harnais lourd » (prompt court : runner.promptCourt ; outils essentiels ; ni consigne de bilan explicite ni
// bloc de consommation). Exception : un projet SENSIBLE n'a que les modèles locaux (les données ne quittent pas le PC).
// Fonctions pures, testées par scripts/test-local-fils.mjs ; appliquées par runner.mjs, index.mjs (PATCH du fil) et
// routes-agents.mjs (changer_modele).

/** Choix de modèle qui désigne un modèle local (même motif que server/droits.mjs SEL_LOCAL). */
export const RE_SEL_LOCAL = /^(local|lmstudio|ollama)(:|$)/i;

/**
 * Ce tour (ou ce fil) est-il une conversation principale ou une coordination, où le modèle local est interdit ?
 * - conversation principale de Jacquard et Pilotes : fil « coordinateur » (hors tâche confiée) ;
 * - rôle « coordination » (classement du runner) ;
 * jamais dans un projet sensible (seuls les modèles locaux y ont droit).
 */
export function localInterdit({ thread = null, project = null, task_id = null, role = null } = {}) {
  if (project?.sensible) return false;
  if (task_id) return false;
  if (role === 'coordination') return true;
  return thread?.kind === 'coordinateur';
}

/** Le choix explicite « sel » est-il un modèle local (ou un fournisseur local connu de byId) ? */
export function selEstLocal(sel, byId = {}) {
  const s = String(sel || '');
  if (RE_SEL_LOCAL.test(s)) return true;
  const id = s.split(':')[0];
  return !!(id && byId[id]?.local);
}

/** Message de refus d'un choix local pour la conversation principale ou un Pilote (ou null s'il est permis). */
export function refusChoixLocal({ thread, project, sel, byId = {} }) {
  if (!selEstLocal(sel, byId) || !localInterdit({ thread, project })) return null;
  return 'le modèle local (Qwen) est réservé aux fils pour des tâches simples : il n\'est pas proposé pour la conversation principale ni pour un Pilote. Choisis Claude, Gemini ou Auto ici, et lance un fil (lancer_fil « avec le modèle local ») pour une tâche simple.';
}

/**
 * Retire les modèles locaux d'une chaîne [{ provider, model }] quand ils sont interdits pour ce tour.
 * Rend { chain, retires, dernier_recours }. Si AUCUN autre modèle n'est configuré (installation sans Claude ni Gemini,
 * copie d'essai), le local reste en dernier recours plutôt qu'une conversation principale muette.
 */
export function filtrerLocaux(chain, contexte) {
  if (!localInterdit(contexte)) return { chain, retires: [] };
  const retires = chain.filter(c => c.provider?.local || c.provider?.type === 'openai-local');
  const reste = chain.filter(c => !retires.includes(c));
  if (!reste.length && retires.length) return { chain, retires: [], dernier_recours: true };
  return { chain: reste, retires };
}

/**
 * Profil allégé d'un modèle local dans un fil (« sans harnais lourd ») : ce que le runner retire du tour en plus du
 * prompt court. Pour les autres fournisseurs : rien n'est retiré.
 */
export function profilAllege(provider) {
  const local = provider?.type === 'openai-local' && provider?.prompt !== 'complet';
  return {
    actif: local,
    consigneBilan: !local,   // consigne « bilan explicite » de fin fiable : la boucle locale force déjà un bilan (lot 3, point 8)
    consommation: !local,    // bloc <consommation> (quotas des abonnements : sans objet en local)
  };
}
