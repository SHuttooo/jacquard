// Ce qui a suivi la demande d'un tour coupé (redémarrage, processus perdu) : sert à décider s'il faut le reprendre.
// Audit du fil « imprimante » (02/12/2026, tour 637) : le tour coupé par le déploiement de 17:00 n'a PAS été repris, parce
// qu'un morceau de réponse posé avant un message lu en route (meta.debut_de_reponse, contenu vide) passait pour « une réponse
// arrivée quand même », et que ce message lu en route faisait croire que le fil avait avancé. Le fil est resté muet 4 min,
// jusqu'à la relance du chien de garde.

const meta = m => { try { return typeof m.meta === 'string' ? JSON.parse(m.meta || '{}') || {} : (m.meta || {}); } catch { return {}; } };

/**
 * @param {Array<{role:string, author?:string, content?:string, meta?:string|object}>} msgs messages APRÈS la demande du tour, dans l'ordre
 * @returns {{reponse:boolean, nouvelleDemande:boolean}}
 *  - reponse : une vraie réponse de l'agent (texte non vide, pas un début de réponse posé avant un message lu en route) ;
 *  - nouvelleDemande : un message qui a lancé un AUTRE tour (pas un message lu en route ou joint à une reprise, pas un événement).
 */
export function analyserSuiteTour(msgs = []) {
  let reponse = false, nouvelleDemande = false;
  for (const m of msgs) {
    const x = meta(m);
    if (m.role === 'assistant') {
      if (x.debut_de_reponse || x.echec || x.interrompu) continue;
      if (String(m.content || '').trim()) reponse = true;
    } else if (m.role === 'user') {
      if (x.lu_en_route || x.en_cours_de_tour || x.avec_reprise) continue;
      nouvelleDemande = true;
    }
  }
  return { reponse, nouvelleDemande };
}
