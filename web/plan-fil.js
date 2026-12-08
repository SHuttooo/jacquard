// Plan du fil (30/11) : la liste d'étapes de l'agent (à faire / en cours / fait), mise à jour en direct (événement « plan »
// du flux). Serveur : server/plan-fil.mjs (alimenté par TodoWrite et l'outil plan_du_fil).
// Présentation (01/12, l’utilisateur : « le panneau de plan doit être mis comme Claude ») : une CARTE dans le fil, en bas, après
// le dernier message et juste au-dessus de la réponse en cours — plus de bandeau « Plan 1/5 » épinglé en haut qui cachait
// les messages. Comme dans Claude : cercle coché et texte barré pour ce qui est fait, cercle qui tourne pour l'étape en
// cours, cercle pointillé pour les suivantes ; 5 lignes visibles autour de l'étape en cours, « Afficher N de plus » pour le
// reste. Tout fait : une seule ligne « Plan terminé », dépliable.

let X = null;                 // { esc, S(), redessiner() }
const ouvert = new Set();     // fils dont l’utilisateur a déplié tout le plan (le temps de la session)
export const VISIBLES = 5;

export function installerPlan(ctx) {
  X = ctx;
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-plan-bascule]'); if (!b) return;
    const id = b.dataset.planBascule;
    if (ouvert.has(id)) ouvert.delete(id); else ouvert.add(id);
    X.redessiner();
  });
}

/** Plan d'un fil → HTML de la carte ('' s'il n'y a rien à montrer). Pur : testable sans navigateur. */
// Fiche 7 (07/12, l’utilisateur : « pourquoi il y a le plan alors qu'il ne fait rien ? ») : `actif` = un agent travaille
// réellement sur ce fil (S.busy, alimenté par l'événement « busy » du runner = running, même source que etat-fil : enCours).
// actif === false (tour fini) : plus aucun rond qui tourne (en_cours / a_faire restés → « pas faite »), plan replié en une
// ligne « Plan : 4/5 faits, 1 pas fait », et rien du tout s'il est entièrement fait ou si aucune étape n'a été faite
// (tour « rien à modifier »), sauf une étape qui attend l’utilisateur. actif === null : inconnu, rendu inchangé.
export function planHtml(plan, { esc = s => String(s ?? ''), tid = '', toutVoir = null, actif = null } = {}) {
  let items = plan?.items || [];
  if (!items.length) return '';
  // Plan validé depuis le brouillon, rien encore fait : feuille de route de l’utilisateur, affichée telle quelle (pas « pas faite »).
  if (actif === false && plan?.source === 'brouillon' && !items.some(i => i.etat === 'fait' || i.etat === 'attend')) { actif = null; items = items.map(i => i.etat === 'en_cours' ? { ...i, etat: 'a_faire', actif: '' } : i); }
  if (actif === false) items = items.map(i => i.etat === 'en_cours' || i.etat === 'a_faire' ? { ...i, etat: 'non_fait', actif: '' } : i);
  const faits = items.filter(i => i.etat === 'fait').length;
  const tout = faits === items.length;
  const deplie = toutVoir ?? ouvert.has(String(tid));
  const libelles = { fait: 'fait', en_cours: 'en cours', a_faire: 'à faire' };
  const ligne = i => `<li class="pf-i pf-${i.etat}"${i.etat === 'en_cours' ? ' aria-current="step"' : ''}><span class="pf-c" aria-hidden="true"></span><span class="pf-t">${esc(i.etat === 'en_cours' && i.actif ? i.actif : i.texte)}</span>${i.etat === 'non_fait' ? '<span class="pf-etat">pas faite</span>' : i.etat === 'attend' ? '<span class="pf-etat">t’attend</span>' : `<span class="sr-only"> (${libelles[i.etat] || 'à faire'})</span>`}</li>`;
  const bouton = (texte, ouvre) => `<button type="button" class="pf-plus" data-plan-bascule="${esc(String(tid))}" aria-expanded="${ouvre ? 'false' : 'true'}">${texte}</button>`;
  if (actif === false && toutVoir !== true) {
    const attend = items.filter(i => i.etat === 'attend').length, pas = items.length - faits - attend;
    if (tout || (!faits && !attend)) return '';
    const resume = `Plan : ${faits}/${items.length} fait${faits > 1 ? 's' : ''}${pas ? `, ${pas} pas fait${pas > 1 ? 's' : ''}` : ''}${attend ? `, ${attend} t’attend` : ''}`;
    if (!deplie) return `<section class="plan-fil pf-clos" aria-label="${esc(resume)}"><ol class="pf-l"><li class="pf-i pf-resume pf-${attend ? 'attend' : 'non_fait'}"><span class="pf-c" aria-hidden="true"></span><span class="pf-t">${esc(resume)}</span></li></ol>${bouton('Voir les étapes', true)}</section>`;
    return `<section class="plan-fil pf-clos" aria-label="${esc(resume)}"><ol class="pf-l">${items.map(ligne).join('')}</ol>${bouton('Réduire', false)}</section>`;
  }
  if (tout && !deplie) return `<section class="plan-fil pf-fini" aria-label="Plan du fil"><ol class="pf-l"><li class="pf-i pf-fait pf-resume"><span class="pf-c" aria-hidden="true"></span><span class="pf-t">Plan terminé : ${items.length} étape${items.length > 1 ? 's' : ''}</span></li></ol>${bouton('Voir les étapes', true)}</section>`;
  // Fenêtre de 5 lignes : la dernière étape faite, l'étape en cours, puis les suivantes.
  const ici = Math.max(0, items.findIndex(i => i.etat !== 'fait'));
  let deb = deplie ? 0 : Math.max(0, Math.min(ici - 1, items.length - VISIBLES));
  const vus = deplie ? items : items.slice(deb, deb + VISIBLES);
  const caches = items.length - vus.length;
  return `<section class="plan-fil${tout ? ' pf-fini' : ''}" aria-label="Plan du fil : ${faits} étape${faits > 1 ? 's' : ''} faite${faits > 1 ? 's' : ''} sur ${items.length}"><ol class="pf-l">${vus.map(ligne).join('')}</ol>${caches ? bouton(`Afficher ${caches} de plus`, true) : deplie && items.length > VISIBLES ? bouton('Réduire', false) : ''}</section>`;
}

/** Toutes les étapes faites ? (le plan se fige alors dans l'historique, web/app.js › renderConv). */
export const planTermine = plan => !!plan?.items?.length && plan.items.every(i => i.etat === 'fait');

/** Carte du fil ouvert (null si rien). */
export function planDuFilOuvert() {
  const S = X?.S(), t = S?.thread;
  if (!t || !S.plan || S.plan.thread_id !== t.id) return null;
  return planHtml(S.plan, { esc: X.esc, tid: t.id, actif: !!S.busy?.has?.(t.id) }) || null;
}
