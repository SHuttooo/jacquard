// Pilote → fil dans jacquard-next (accord écrit de l’utilisateur du 07/12, 21:19 : « J'autorise les Pilotes de mes projets à
// lancer des fils dans jacquard-next (et seulement là), avec au plus leur propre niveau. »).
// La frontière entre projets reste la règle (routes-agents, lancer_fil) ; ceci n'ouvre QU'UNE porte :
//   - le projet demandé est exactement « jacquard-next » (ni alias, ni casse, ni espace, ni chemin construit) ;
//   - l'appelant est un Pilote : fil coordinateur d'un sous-projet (pas Jacquard tout en haut, pas un fil ordinaire,
//     pas un rôle permanent) ;
//   - le fil reçoit un niveau au plus égal à celui du Pilote, posé explicitement (jamais celui, plus large, de jacquard-next).
import { NIVEAUX } from './heritage.mjs';

export const PROJET_NEXT = 'jacquard-next';

const rangDe = n => NIVEAUX.indexOf(String(n || '').toLowerCase().replace('é', 'e'));

/**
 * null : la demande ne vise pas jacquard-next (la règle ordinaire s'applique, inchangée).
 * { erreur } : vise jacquard-next mais n'est pas permise.
 * { niveau } : permise, avec ce niveau à poser sur le fil.
 */
export function filPiloteVersNext({ projetDemande, cibleId, estPilote = false, niveauPilote, niveauVoulu = null, lectureSeule = false } = {}) {
  if (cibleId !== PROJET_NEXT) return null;
  if (projetDemande !== PROJET_NEXT) return { erreur: `projet « jacquard-next » : écris son identifiant exact « ${PROJET_NEXT} »` };
  if (!estPilote) return { erreur: 'seul le Pilote d’un projet peut lancer un fil dans jacquard-next depuis un autre projet' };
  const rP = rangDe(niveauPilote);
  if (rP < 0) return { erreur: 'niveau du Pilote inconnu : pas de fil dans jacquard-next' };
  if (lectureSeule === true) return { niveau: 'lecture' };
  const rV = niveauVoulu == null || niveauVoulu === '' ? rP : rangDe(niveauVoulu);
  if (rV < 0) return { erreur: `niveau « ${niveauVoulu} » inconnu (${NIVEAUX.join(', ')})` };
  if (rV > rP) return { erreur: `niveau « ${NIVEAUX[rV]} » au-dessus du tien (${NIVEAUX[rP]}) : un fil dans jacquard-next reçoit au plus ton propre niveau` };
  return { niveau: NIVEAUX[rV] };
}
