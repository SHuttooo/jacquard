// Routage par spécialité (02/12, demande de l’utilisateur : « Jacquard ne délègue plus tout à Claude »). Une skill par type de
// travail (.agents/skills/<nom> (hors noyau), « categorie: specialite ») déclare dans son en-tête son moteur préféré, ses secours et les
// moteurs à essayer de temps en temps :
//     moteur: antigravity:gemini-4-neon
//     secours: codex
//     explorer: mistral
// Quand un tour part en « auto » (fil, sous-fil, lancer_fil sans modèle), la spécialité est reconnue sans appel de modèle
// (mots de la skill), puis le moteur est choisi parmi ceux DISPONIBLES (non connecté = sauté sans erreur), classés par le
// classement commun (server/classement.mjs, catégorie « skill-moteur », tâche = skill, candidat = « skill|moteur ») :
// préféré en tête par son a priori, 👍/👎 et retouches de l’utilisateur le font monter ou descendre, ~10 % d'exploration.
// Le modèle est toujours passé EXPLICITEMENT (jamais « auto ») : il est donc tracé (server/modele-trace.mjs).
// Règles gardées : projet sensible → modèle local seulement (skill donnees-sensibles) ; coordinateur et routines jamais
// routés ; plancher du code (chantier Jacquard) : seules les spécialités de code y sont routées. Abonnements seulement.
import { rolePlancher, classerDifficulte } from './difficulte.mjs';
import { estDemandeAchat } from './routage-leger.mjs';

// Effort selon la TAILLE du travail (02/12, l’utilisateur : « Néon high est excessif pour des tâches simples ») : high seulement
// pour un gros travail (score de difficulté ≥ 5 : appli complète, gros code, décision difficile), medium pour un travail
// moyen (≥ 2), low sinon ; jamais au-delà de « effort_max » de la skill ; « effort: low|medium|high » dans la skill le fixe.
export const EFFORTS = ['low', 'medium', 'high', 'xhigh'];
export const SEUILS_EFFORT = { high: 5, medium: 2 };
export function effortDeSpecialite(skill, diff) {
  if (skill.effort && EFFORTS.includes(skill.effort)) return { effort: skill.effort, raison: 'fixé par la skill' };
  let e = diff.score >= SEUILS_EFFORT.high ? 'high' : diff.score >= SEUILS_EFFORT.medium ? 'medium' : 'low';
  const plafond = EFFORTS.includes(skill.effort_max) && EFFORTS.indexOf(e) > EFFORTS.indexOf(skill.effort_max);
  if (plafond) e = skill.effort_max;
  return { effort: e, raison: `score ${diff.score}${diff.raisons.length ? ` (${diff.raisons.join(', ')})` : ''}${plafond ? `, plafonné à ${skill.effort_max} par la skill` : ''}` };
}
/** Gemini (agy) : la famille reçoit le niveau d'effort dans son id (gemini-4-neon → gemini-4-neon-medium), donc tracé. */
export const selAvecEffort = (sel, effort, provider) => provider?.type === 'agy-cli' && effort && !/-(low|medium|high|xhigh)$/.test(sel) && /:gemini-/.test(sel) ? `${sel}-${effort}` : sel;

export const CATEGORIE = 'skill-moteur';
export const PRIORS = { moteur: 0.72, secours: 0.55, explorer: 0.45 };
const sansAccents = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Spécialités connues (skills avec un moteur), depuis competences.lister(). Pur. */
export const specialites = skills => (skills || []).filter(s => s.moteur);

const RX_PJ_BLOC = /\[Pi[eè]ces jointes[^\]]*\]/gi;
const RX_EXT_IMAGE = /\.(png|jpe?g|gif|webp|bmp|heic|avif)\b/i;
const RE_IDENTIF_IMAGE = /\b(c[' ]?est quoi|qu[' ]?est[- ]ce que c[' ]?est|qu[' ]?est[- ]ce qu[' ]?il y a|que montre|identifi\w*|reconnai[st]\w*|reconnaitre|tu connais|tu sais ce que c[' ]?est|dis[- ]moi ce que c[' ]?est|de quoi s[' ]?agit|quel(le)?s? (est|sont) (ce|cet|cette|ces)|quel(le)? (modele|marque|reference|espece|plante|fleur|insecte|oiseau|animal|objet|piece|composant|connecteur|outil|lieu|endroit|batiment|monument|ville|voiture|velo|appareil)|c[' ]?est (quel|quelle|qui|ou)|ou a ete prise|d[' ]?ou vient)\b/;
const RE_EXCLUS_IDENTIF_RETOUCHE = /\b(retouch\w*|detour\w*|redimensionn\w*|recadr\w*|compress\w*|filigran\w*|pivot\w*|converti\w*|enlev\w* le fond|retir\w* le fond|supprim\w* le fond|gener\w*|dessin\w*|illustr\w*|cre[er]\w* (une? )?(image|affiche|logo|banniere|miniature|visuel)|modifi\w* (l[' ]?image|la photo|cette photo))\b/;
const RE_EXCLUS_IDENTIF_ACHAT = /\b(ou acheter|le moins cher|compare\w* les prix|comparatif d[' ]?achat|meilleur prix|amazon|cdiscount|fnac|leboncoin|vinted|idealo|budget|promo\w*|soldes?)\b|moins de \d+ ?(€|euros?)/;

/** Le message contient-il une image jointe (bloc [Pièces jointes …] ou option explicite) ? Pur. */
export function aImageJointe(texte = '', opts = {}) {
  if (opts?.imageJointe === true) return true;
  if (Array.isArray(opts?.pieces) && opts.pieces.some(p => RX_EXT_IMAGE.test(String(p || '')))) return true;
  for (const m of String(texte || '').matchAll(RX_PJ_BLOC)) if (RX_EXT_IMAGE.test(m[0])) return true;
  return false;
}

/** Demande d'identification d'une image jointe (« c'est quoi ça ? » + photo jointe). Pur. → mots[] | null */
export function detecterIdentificationImage(texte = '', opts = {}) {
  if (!aImageJointe(texte, opts)) return null;
  const corps = sansAccents(String(texte || '').replace(RX_PJ_BLOC, ' ')).replace(/[’`]/g, "'");
  if (RE_EXCLUS_IDENTIF_RETOUCHE.test(corps) || RE_EXCLUS_IDENTIF_ACHAT.test(corps)) return null;
  const m = RE_IDENTIF_IMAGE.exec(corps);
  return m ? ['image jointe', m[0].trim()] : null;
}

/** Spécialité d'une demande : skill dont les mots sont les plus présents (au moins un). Pur. → { skill, score, mots } | null */
export function detecterSpecialite(texte, skills, opts = {}) {
  const specs = specialites(skills);
  const identif = specs.find(s => s.nom === 'identifier-une-image');
  if (identif) {
    const vus = detecterIdentificationImage(texte, opts);
    if (vus) return { skill: identif.nom, score: 10, mots: vus };
  }
  const t = ` ${sansAccents(texte).replace(/[^a-z0-9.]+/g, ' ')} `;
  let best = null;
  const achat = estDemandeAchat(texte);
  for (const s of specs) {
    if (s.nom === 'donnees-sensibles') continue; // seulement par le drapeau « sensible » du projet
    // 07/12 : « liste moi des cartes graphiques pas cher » ne doit jamais partir sur tri-resume-simple (Haiku) à cause du mot « liste ».
    if (s.nom === 'tri-resume-simple' && achat) continue;
    const vus = (s.mots || []).map(sansAccents).filter(m => m && t.includes(` ${m.replace(/[^a-z0-9.]+/g, ' ').trim()} `));
    if (vus.length && (!best || vus.length > best.score)) best = { skill: s.nom, score: vus.length, mots: vus };
  }
  return best;
}

/** Moteur déclaré (« local », « codex », « mistral », « claude:opus », « antigravity:gemini-4-neon ») → sel explicite. Pur. */
export function selDuMoteur(m, providers = []) {
  const v = String(m || '').trim();
  if (!v) return null;
  if (v === 'local') { const p = providers.find(x => x.local); return p ? `${p.id}:${p.modele_defaut || ''}` : null; }
  if (v.includes(':')) return v;
  const p = providers.find(x => x.id === v || x.type === v);
  return p ? `${p.id}:${p.modele_defaut || ''}` : null;
}

/** Candidats d'une skill, dans l'ordre déclaré : [{ moteur, sel, place: moteur|secours|explorer }]. Pur. */
export function candidatsDe(skill, providers = []) {
  const l = [[skill.moteur], skill.secours || [], skill.explorer || []];
  const out = [];
  ['moteur', 'secours', 'explorer'].forEach((place, i) => { for (const m of l[i]) { const sel = selDuMoteur(m, providers); if (sel && !out.some(c => c.sel === sel)) out.push({ moteur: m, sel, place }); } });
  return out;
}

export function createRoutageSkills({ competences, classement, getProviders, logActivity = () => {}, statutDe = null, rng = Math.random }) {
  const providersListe = () => { const { list } = getProviders(); return list || []; };
  // Disponible = fournisseur actif ET état OK (status, en cache chez chaque fournisseur). Non connecté : sauté sans erreur.
  async function disponible(sel) {
    const id = String(sel).split(':')[0];
    const p = getProviders().byId?.[id];
    if (!p) return false;
    try { const st = statutDe ? await statutDe(p) : await p.status(); return !!st?.ok; } catch { return false; }
  }
  const cle = (skill, sel) => `${skill}|${sel}`;
  function assurerPriors(skill, cands) {
    for (const c of cands) if (!classement.candidatInfo(CATEGORIE, cle(skill, c.sel))) classement.declarer(CATEGORIE, cle(skill, c.sel), { prior: PRIORS[c.place], info: { place: c.place, moteur: c.moteur } });
  }

  /**
   * Choix du tour (ou de lancer_fil). ctx : { texte, skill?, project, role, kind, task_id, chantier }.
   * → { skill, sel, place, raison, exploration, ecartes: [{ sel, raison }] } | null (pas de spécialité : chaîne habituelle).
   */
  async function choisir(ctx = {}) {
    const { texte = '', project = null, role = null, kind = null, task_id = null, chantier = false } = ctx;
    if (task_id || kind === 'coordinateur') return null; // routines et coordinateurs : jamais routés
    const skills = specialites(competences.lister(project?.id || null));
    let nom = ctx.skill || null, raison = ctx.skill ? 'skill demandée' : '';
    if (project?.sensible) { nom = 'donnees-sensibles'; raison = 'projet sensible'; }
    if (!nom) { const d = detecterSpecialite(texte, skills, { imageJointe: ctx.imageJointe, pieces: ctx.pieces }); if (!d) return null; nom = d.skill; raison = `mots : ${d.mots.slice(0, 4).join(', ')}`; }
    const skill = skills.find(s => s.nom === nom);
    if (!skill) return null;
    const rp = rolePlancher({ role, kind, chantier });
    if (rp === 'coordination') return null;
    if (rp === 'code' && !/code|relecture/.test(nom)) return null; // plancher du code : la chaîne habituelle décide
    const providers = providersListe();
    let cands = candidatsDe(skill, providers);
    const ecartes = [];
    if (project?.sensible) cands = cands.filter(c => { const p = getProviders().byId?.[c.sel.split(':')[0]]; if (p?.local) return true; ecartes.push({ sel: c.sel, raison: 'projet sensible : local seulement' }); return false; });
    const dispo = [];
    for (const c of cands) { if (await disponible(c.sel)) dispo.push(c); else ecartes.push({ sel: c.sel, raison: 'non disponible (non connecté, éteint ou désactivé)' }); }
    if (!dispo.length) { logActivity({ niveau: 'info', texte: `Spécialité « ${nom} » : aucun de ses moteurs n'est disponible, chaîne habituelle`, detail: { ecartes } }); return null; }
    assurerPriors(nom, dispo);
    const { ordre } = classement.classer(CATEGORIE, dispo.map(c => ({ id: cle(nom, c.sel), groupe: nom })), { tache: nom });
    const premier = ordre[0];
    const c = dispo.find(x => cle(nom, x.sel) === premier.id) || dispo[0];
    const ef = effortDeSpecialite(skill, classerDifficulte({ texte, kind: kind || 'chat', role: role || 'chat', tache: false }));
    const prov = getProviders().byId?.[c.sel.split(':')[0]];
    return { skill: nom, sel: selAvecEffort(c.sel, ef.effort, prov), sel_famille: c.sel, effort: ef.effort, effort_raison: ef.raison, place: c.place, raison, exploration: !!premier.exploration, ecartes, ordre: ordre.map(o => o.id.split('|')[1]) };
  }

  /** Usage classé du tour (avant d'écrire la réponse) : candidat = moteur réellement utilisé. → id d'usage. */
  function noter({ thread, specialite, provider, model }) {
    if (!specialite || !thread) return null;
    const sel = `${provider?.id || String(specialite.sel).split(':')[0]}:${model || ''}`;
    const reel = sel.split(':')[0] === String(specialite.sel).split(':')[0] ? (specialite.sel_famille || specialite.sel) : sel; // bascule : le couple réel est noté (famille, sans le niveau)
    return classement.usage({ categorie: CATEGORIE, tache: specialite.skill, candidat: cle(specialite.skill, reel), thread_id: thread.id, project_id: thread.project_id, source: 'tour' });
  }

  /** 👍 / 👎 de l’utilisateur sur une réponse routée : vote sur le couple (skill, moteur). */
  function reaction(meta, emoji, pose) {
    const id = meta?.specialite?.usage_id;
    if (!id || !['👍', '👎'].includes(emoji)) return null;
    return classement.voter(id, pose ? (emoji === '👍' ? 1 : -1) : 0);
  }

  /** Consigne du tour pour l'agent routé (une ligne). */
  const consigne = s => `Spécialité de ce travail : « ${s.skill} » (tu as été choisi pour elle). Lis d'abord sa skill (lire_skill ${s.skill}) et les méthodes qu'elle cite.`;

  return { choisir, noter, reaction, consigne, disponible };
}
