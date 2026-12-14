// Constance du moteur d'un fil (08/12, retour de l’utilisateur : « ça alterne H24 entre Codex, ChatGPT… il faut garder une
// cohérence »). En Auto, le premier moteur qui répond est RETENU pour le fil (threads.moteur_retenu) : les tours suivants
// repartent sur lui, sans nouveau tri par difficulté, spécialité ou modèle économe. Il ne change que s'il est hors service
// (quota épuisé ou presque, blocage, injoignable), en l'annonçant ; le fil revient ensuite à ce moteur d'origine.
// Un choix explicite de l’utilisateur (sélecteur, changer_modele) n'est pas concerné : il est déjà constant.

/** Le choix du tour est-il l'« Auto » général ? L'Auto d'un fournisseur (claude:auto, antigravity:auto) reste choisi par
 * L’utilisateur : le fournisseur est déjà fixe, seul le modèle suit la difficulté (voulu) ; le local garde son propre Auto. */
export function estSelAuto(sel) {
  return !sel || sel === 'auto';
}

function lire(retenu) {
  const s = String(retenu || ''); const i = s.indexOf(':');
  return i < 0 ? { id: s, model: '' } : { id: s.slice(0, i), model: s.slice(i + 1) };
}

/**
 * Moteur retenu utilisable pour ce tour ?
 * Rend { sel } (« fournisseur:modèle ») s'il l'est ; { sel: null, raison, oublier } sinon. oublier : le retenu ne vaut
 * plus (fournisseur retiré, ou l’utilisateur a choisi l'Auto d'un AUTRE fournisseur) ; sinon il reste et revient plus tard.
 */
export function moteurRetenu({ retenu, selDemande, byId = {}, etat = null, charge = null, seuil = 90 }) {
  if (!retenu) return { sel: null };
  const { id, model } = lire(retenu);
  const p = byId[id];
  if (!p) return { sel: null, oublier: true, raison: `moteur retenu (${retenu}) absent de la configuration` };
  if (/^[\w-]+:auto$/.test(selDemande || '') && selDemande.split(':')[0] !== id) return { sel: null, oublier: true, raison: `Auto de ${selDemande.split(':')[0]} choisi` };
  const nom = String(p.nom || id).replace(/ \(.*\)$/, '');
  let e = null; try { e = etat ? etat(p, { model }) : null; } catch {}
  if (e && e.rang >= 2) return { sel: null, raison: e.libelle || `${nom} hors service` };
  let q = null; try { q = charge ? charge(id, model) : null; } catch {}
  if (q && Number.isFinite(q.pct) && q.pct >= seuil) return { sel: null, raison: `${nom} : quota à ${Math.round(q.pct)} % (${q.fenetre || 'fenêtre'})` };
  return { sel: `${id}:${model}` };
}

/** Faut-il retenir le moteur qui vient de répondre ? Seulement le premier choix d'un Auto, jamais un secours. */
export function aRetenir({ selAuto, dejaRetenu, rang = 0, secours = false, tache = false }) {
  return !!(selAuto && !dejaRetenu && rang === 0 && !secours && !tache);
}

/** Ligne d'activité quand le moteur retenu est mis de côté pour ce tour. */
export function texteEcart({ retenu, raison }) {
  return `Moteur du fil (${retenu}) mis de côté pour ce tour : ${raison}. Il revient dès qu'il est de nouveau disponible.`;
}
