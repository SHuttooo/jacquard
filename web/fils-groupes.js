const REPOS = new Set(['inactif', 'fini', 'arrete']);
const GROUPES = { routines: 'Travaux récurrents', evolution: 'Fils d’Évolution', directs: 'Autres fils directs' };

// L'arbre contient déjà les filtres et les plis individuels. Garder ensemble chaque branche de premier niveau.
export function grouperFilsDirects(arbre, { projet, racine, ouvert, taches = [], seuil = 6 } = {}) {
  if (projet !== racine && projet !== 'jacquard-next') return { principaux: arbre, groupes: [] };
  const routines = new Set(taches.filter(t => t.thread_id && String(t.origine || '').startsWith('routine:')).map(t => t.thread_id));
  const branches = [];
  for (const ligne of arbre) {
    const derniere = branches.at(-1);
    if (!derniere || derniere[0].t.kind === 'coordinateur' || ligne.niv <= derniere[0].niv) branches.push([ligne]);
    else derniere.push(ligne);
  }
  if (branches.filter(b => b[0].t.kind !== 'coordinateur').length < seuil) return { principaux: arbre, groupes: [] };
  const principaux = [], parGroupe = new Map();
  let recents = 0;
  for (const branche of branches) {
    const { t } = branche[0];
    const visible = t.kind === 'coordinateur'
      || branche.some(l => l.t.id === ouvert || !REPOS.has(l.etat))
      // Un pli fermé peut cacher un descendant actif. Laisser sa branche à son emplacement.
      || branche.some(l => l.replie);
    const groupe = routines.has(t.id) ? 'routines' : projet === 'jacquard-next' ? 'evolution' : 'directs';
    if (visible || (groupe === 'directs' && recents++ < 3)) {
      principaux.push(...branche);
      continue;
    }
    if (!parGroupe.has(groupe)) parGroupe.set(groupe, { id: groupe, nom: GROUPES[groupe], nombre: 0, lignes: [] });
    const section = parGroupe.get(groupe);
    section.nombre++;
    section.lignes.push(...branche);
  }
  return { principaux, groupes: [...parGroupe.values()] };
}
