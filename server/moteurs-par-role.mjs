/** Conserve les préférences du rôle puis les candidats autorisés par resolveChain pour le projet.
 * Le catalogue est l'index actif du serveur, la santé vient du runner. Aucun nouveau fournisseur
 * n'est inventé lorsqu'une préférence disparaît. */
export function candidatsDuRole({ preferences = [], role, project, resolveChain, byId, accepte = () => true, secoursAuto = true, completer = false }) {
  const refus = [], vus = new Set(), candidats = [];
  const ajouter = selection => {
    try {
      for (const candidat of resolveChain(selection, { role, project })) {
        const { provider, model } = candidat;
        if (!Object.hasOwn(byId, provider.id) || byId[provider.id].actif === false || !accepte(candidat)) continue;
        const cle = provider.id + ':' + (model || '');
        if (!vus.has(cle)) { vus.add(cle); candidats.push(candidat); }
      }
    } catch (e) { refus.push(String(e.message)); }
  };
  for (const valeur of preferences) {
    const sel = selectionModele(valeur);
    const id = sel.split(':')[0];
    if (sel && sel !== 'auto' && Object.hasOwn(byId, id) && byId[id].actif !== false) ajouter(sel);
  }
  if (secoursAuto && (!candidats.length || completer)) ajouter('auto');
  return { candidats, refus };
}

export function selectionModele(valeur) {
  if (typeof valeur === 'string') return valeur.trim();
  if (!valeur || typeof valeur !== 'object' || Array.isArray(valeur)) return '';
  const entrees = Object.entries(valeur);
  if (entrees.length !== 1) return '';
  const [id, modele] = entrees[0];
  return id + ':' + (modele ?? '');
}
