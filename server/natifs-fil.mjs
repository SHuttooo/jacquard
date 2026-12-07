// Outils natifs de Claude Code selon le TYPE de fil (lot 2 de l'audit tokens, 06/12), décidés tour par tour dans le
// runner (agentConfig) : config/regles.yaml (noyau) donne toujours la liste par niveau, on n'en retire ici que ce qui ne
// sert pas à ce fil. Rien n'est retiré à un fil de code, un chantier ou une tâche.
//  - Task et Agent : le même outil de sous-agent sous deux noms (Agent est le nom actuel) ; Task n'est donné que seul.
//  - Fil qui ne code pas (conversation, recherche, document) : ni NotebookEdit (carnets Jupyter) ni TodoWrite (le plan
//    du fil passe par plan_du_fil, toujours chargé, que l’utilisateur voit pareil : server/plan-fil.mjs).
// Coupé par JACQUARD_NATIFS_PAR_TYPE=0 (retour à la liste du niveau telle quelle).

/** Le fil fait-il du code ? (tâche, chantier git, ou projet de code dans la chaîne des parents) */
export const filDeCode = ({ tache = false, chantier = false, projetCode = false } = {}) => !!(tache || chantier || projetCode);

/** Liste des outils natifs donnés à Claude Code pour ce fil (ordre d'origine conservé : préfixe stable). */
export function natifsDuFil(outils = [], { code = true, env = process.env } = {}) {
  if (env.JACQUARD_NATIFS_PAR_TYPE === '0') return [...outils];
  const l = outils.filter(o => !(o === 'Task' && outils.includes('Agent')));
  return code ? l : l.filter(o => o !== 'NotebookEdit' && o !== 'TodoWrite');
}
