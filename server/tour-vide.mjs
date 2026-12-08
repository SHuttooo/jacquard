// Tours vides (point 19 Astrolab, 07/12 : Gemini a fini 3 tours sans texte depuis 21h50, bulles « (réponse vide) »).
// Un tour qui finit sans texte ni outil utile (aucun outil réussi) est relancé UNE fois sur le même moteur avec une consigne
// courte ; encore vide → ligne grise « réponse vide de <moteur> » dans le fil, une fiche, et le moteur suivant de la chaîne
// s'il existe. Jamais de bulle vide. Pur (le runner applique).

export const CONSIGNE_TOUR_VIDE = "(Jacquard : ton tour précédent n'avait pas de réponse. Donne le résultat en 3 à 5 lignes : ce que tu as fait ou trouvé, puis ce qui reste.)";

/** Tour vide : aucun texte et aucun outil réussi ; jamais pour un tour arrêté (L’utilisateur, filet, délai). */
export function estTourVide({ out = '', tools = [], arrete = false } = {}) {
  if (arrete) return false;
  if (String(out || '').replace(/\s+/g, '')) return false;
  return !(tools || []).some(t => t && !t.error);
}

/** Message de relance : la consigne courte ajoutée au dernier message du tour (même moteur, une seule fois). */
export function avecConsigneVide(nouveaux) {
  const l = [...(nouveaux || [])];
  if (!l.length) return l;
  const d = l[l.length - 1];
  l[l.length - 1] = { ...d, content: `${String(d.content || '')}\n\n${CONSIGNE_TOUR_VIDE}` };
  return l;
}

export const ligneTourVide = nom => `réponse vide de ${nom || 'ce moteur'}`;

/** Que faire d'un tour vide : 'relancer' (1re fois sur ce moteur) ou 'suivant' (déjà relancé). */
export const decisionTourVide = ({ dejaRelance = false } = {}) => (dejaRelance ? 'suivant' : 'relancer');
