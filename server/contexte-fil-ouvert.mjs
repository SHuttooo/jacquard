// Contexte que le coordinateur joint en ouvrant un fil (outil ouvrir_fil). Audit du fil « imprimante » (02/12/2026) :
// le coordinateur avait ajouté « comparer aussi un scanner seul + une petite imprimante » et « prix datés, sources »,
// et l'agent l'a pris pour la demande : première recherche élargie (15 search_web, 5 min). La demande de l’utilisateur
// (message suivant, à son nom) prime ; le contexte ne donne que des faits, et ce que Jacquard y ajoute reste facultatif.

export const ENTETE_CONTEXTE_FIL = "Contexte donné par Jacquard (conversation d'origine). La demande de l’utilisateur est le message suivant, à son nom : c'est elle qui compte. Ce contexte ne l'élargit pas ; ce qui est marqué « (facultatif) » ou ne vient pas de l’utilisateur est une piste, à suivre seulement si c'est rapide et utile :";

export const DESCRIPTION_CONTEXTE = "court contexte utile tiré de ta conversation (800 caractères au plus : décisions, fichiers, contraintes dites par l’utilisateur), si la demande s'appuie dessus ; le nouveau fil ne voit PAS ta conversation. N'élargis pas la demande : toute idée à toi (autre piste, comparaison en plus, format) est écrite « (facultatif) »";

/** Texte du message « contexte » rangé avant la demande dans le nouveau fil. */
export const texteContexteFil = ctx => `${ENTETE_CONTEXTE_FIL}\n${ctx}`;
