// Rattacher un dossier existant à un projet (#26, outil « demander_dossier » étendu : pas de nouvel outil MCP).
// Un agent rattache un dossier du NAS, ou du PC (chemin Windows traduit vers son partage NAS par contexte.traduire), à
// SON projet ou, avec « projet », à un autre : le sien ou un sous-projet ; Jacquard (projet racine, sans parent) : n'importe
// quel projet du même compte. Lecture par défaut ; toujours par la carte d'accord de l’utilisateur (rien n'est rattaché seul).

/** Projet qui reçoit le dossier. Rend { projet } ou { status, error }. */
export function resoudreCibleDossier({ db, from, projet = null, memeCompte }) {
  const appelant = db.getProject(from);
  if (!appelant) return { status: 404, error: 'projet inconnu' };
  const id = projet != null && String(projet).trim() ? String(projet).trim() : from;
  if (id === from) return { projet: appelant };
  const cible = db.getProject(id);
  if (!cible || !memeCompte(id)) return { status: 404, error: `projet « ${id} » inconnu (lister_projets donne les identifiants)` };
  const sousArbre = (db.ancestors(id) || []).some(a => a.id === from);
  if (appelant.parent_id && !sousArbre) return { status: 403, error: 'tu ne rattaches un dossier qu’à ton projet ou à ses sous-projets ; pour un autre projet, demande à Jacquard (conversation principale)' };
  if (cible.sensible && !appelant.sensible) return { status: 403, error: 'projet sensible : un dossier ne s’y rattache que depuis lui-même ou l’interface' };
  return { projet: cible };
}

/** Message d'erreur clair quand le dossier n'existe pas : un chemin du PC qui n'est sur aucun partage du NAS. */
export function messageDossierIntrouvable(message, chemin) {
  const c = String(chemin || '').trim();
  if (/^dossier introuvable/.test(message) && (/^[a-z]:[\\/]/i.test(c) || /^\\\\/.test(c)))
    return `${message} : ce dossier du PC n'est pas sur un partage que le NAS voit (seuls les chemins du PC traduits dans config/chemins sont rattachables). Pour un fichier du PC, utilise pc_recuperer_fichier ; sinon demande à l’utilisateur de le déplacer sur le NAS.`;
  return message;
}
