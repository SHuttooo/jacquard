// Héritage du niveau de sécurité (audit du 29/11, B3) : un fil lancé par un autre fil (lancer_fil) ou le fil d'une tâche
// créée par un agent ne doit JAMAIS avoir plus de droits que son parent. Niveau = min(niveau du parent, plafond du projet
// cible). Rend le niveau à enregistrer sur le fil, ou null quand le parent ne restreint rien (le fil suit alors le niveau
// de son projet, comme avant, et suit ses changements).
export const NIVEAUX = ['lecture', 'edition', 'execution'];
const rang = n => { const i = NIVEAUX.indexOf(n); return i < 0 ? 0 : i; }; // inconnu = lecture (prudence)

export function niveauHerite(niveauParent, niveauCible) {
  const cible = niveauCible || 'lecture';
  if (!niveauParent) return null;
  return rang(niveauParent) < rang(cible) ? NIVEAUX[rang(niveauParent)] : null;
}
