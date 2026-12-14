// Carnet du fil (01/12/2026, demande de l’utilisateur : « une mémoire courte et une mémoire longue, pensées en arbre »).
//
// Mémoire de Jacquard, du haut vers le bas (chaque niveau a SON fichier, lisible dans l'aperçu) :
//   projets/jacquard/memoire.md                     mémoire longue de Jacquard (tout le monde en hérite)
//   projets/<projet>/memoire.md                   mémoire longue du projet (héritée par ses sous-projets)
//   projets/<projet>/fils/<fil>/CARNET.md         mémoire COURTE d'un fil : but, état, décisions, hypothèses, suite
//   projets/<projet>/fils/<fil>/<sous-fil>/CARNET.md   … et celle de ses sous-fils, rangée SOUS le fil parent
//   …/fils/<fil>/PLAN.md                          plan du fil (étapes), copie tenue par Jacquard (01/12, server/plan-fil.mjs)
// Le plan vit en base (plans_fil : direct, survol) ; PLAN.md en est la copie lisible, à sa place dans l'arbre. Le carnet dit
// le POURQUOI (but, décisions, hypothèses), le plan dit le QUOI (étapes et où on en est) : pas de doublon entre les deux.
// Le carnet est relu à chaque tour (fin du message, hors du préfixe en cache) : il survit aux résumés, aux reprises et aux
// changements de modèle, comme le « memory bank » de Cline ou l'outil mémoire d'Anthropic, mais un fichier par fil, à sa
// place dans l'arbre. Un sous-fil voit aussi le début du carnet de son parent (lecture seule).
//
// Mémoire en arbre, suite (01/12/2026, audit mémoire, points M1 et M2) :
//   M1 remontée : quand un sous-fil rend son compte rendu, le SERVEUR ajoute 1 à 3 lignes dans la section « Appris des
//      sous-fils » du CARNET.md du parent (titre court + ce qu'il a établi ou décidé + livrable), sans modèle, plafonnée
//      aux 8 dernières entrées. Jamais pour un fil incognito ni un projet sensible (ou sous-projet), jamais de ligne N3.
//   M2 chaîne : chaque sous-fil reçoit un bloc <chaine_du_fil> de la racine au parent (but + état de chaque ancêtre),
//      borné à 1 500 caractères, les ancêtres les plus proches gardés en priorité ; en fin de message comme le carnet.
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sansN3, citeN3, sensibleProjet } from './prive.mjs';

export const CARNET = 'CARNET.md';
export const CARNET_MAX_CAR = 3000;   // carnet du fil redonné à chaque tour (au-delà : coupé, l'agent le resserre)
export const PARENT_MAX_CAR = 1200;   // début du carnet du fil parent, pour un sous-fil
export const APPRIS_TITRE = '## Appris des sous-fils';
export const APPRIS_MAX = 8;          // entrées gardées dans la section (les plus récentes)
export const APPRIS_MAX_CAR = 1500;   // part du carnet réservée à la section quand le carnet est trop long
export const CHAINE_MAX_CAR = 1500;   // bloc « chaîne » (racine → parent)
const court = id => String(id || '').slice(0, 8);

/** Chemin du carnet d'un fil : sous le dossier de son fil parent quand le parent est dans le même projet (arbre réel). */
export function cheminCarnet({ db, projectDir }, thread) {
  if (!thread?.id || !thread.project_id || thread.incognito) return null;
  const segments = [court(thread.id)];
  let t = thread;
  for (let i = 0; i < 8 && t?.parent_thread_id; i++) {
    const p = db.getThread(t.parent_thread_id);
    if (!p || p.project_id !== thread.project_id) break;
    segments.unshift(court(p.id));
    t = p;
  }
  return join(projectDir(thread.project_id), 'fils', ...segments, CARNET);
}

export const PLAN = 'PLAN.md';
/** Chemin du PLAN.md d'un fil (à côté de son carnet) ; null pour un fil incognito ou sans projet. */
export function cheminPlan(ctx, thread) { const f = cheminCarnet(ctx, thread); return f ? join(f, '..', PLAN) : null; }
/** Écrit PLAN.md (texte déjà prêt, server/plan-fil.mjs planMarkdown). */
export function ecrirePlan(ctx, thread, texte) {
  const f = cheminPlan(ctx, thread); if (!f) return null;
  mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, texte); return f;
}

// Résumé d'un plan sur une ligne : « 3/5 · en cours : Écrire les tests » (ou la prochaine étape).
const ligne = p => { if (!p?.items?.length) return ''; const c = p.items.find(i => i.etat === 'en_cours') || p.items.find(i => i.etat !== 'fait'); const f = p.items.filter(i => i.etat === 'fait').length; return `${f}/${p.items.length}${c ? ` · ${c.etat === 'en_cours' ? 'en cours' : 'ensuite'} : ${c.texte}` : ' · terminé'}`; };
// Fils qui doivent avoir un plan (travail), à l'inverse d'une conversation principale.
const AVEC_PLAN = new Set(['fil', 'tache']);

const lire = f => { try { return existsSync(f) ? readFileSync(f, 'utf8') : ''; } catch { return ''; } };
const coupe = (s, n, suite) => (s.length > n ? `${s.slice(0, n)}\n(…${suite})` : s);

export function estFilCodeSolo(ancetres, typeFil) {
  return typeFil === 'fil' && ancetres.at(-1)?.architecture === 'solo' && ancetres.some(p => p.kind === 'code');
}

/**
 * Bloc donné à l'agent en fin de message : le chemin de son carnet, son contenu (ou la consigne de le créer) et, pour un
 * sous-fil, le début du carnet du fil parent. Rend '' pour un fil incognito ou sans projet.
 */
export function blocCarnet({ db, projectDir, planDe = null, running = new Set() }, thread) {
  const f = cheminCarnet({ db, projectDir }, thread);
  if (!f) return '';
  try { mkdirSync(join(f, '..'), { recursive: true }); } catch {}
  const texte = lire(f).trim();
  const parts = [];
  if (texte) parts.push(`<carnet_du_fil chemin="${f}">\n${carnetBorne(texte)}\n</carnet_du_fil>`);
  else parts.push(`<carnet_du_fil chemin="${f}">(vide) Sur un travail de plus d'un tour, crée ce fichier et tiens-le à jour : but, état, décisions prises, hypothèses, fichiers clés, prochaines étapes. 40 lignes au plus, phrases courtes. Il t'est redonné à chaque tour, même après un résumé.</carnet_du_fil>`);
  const parent = thread.parent_thread_id ? db.getThread(thread.parent_thread_id) : null;
  if (parent && parent.project_id === thread.project_id) {
    const tp = lire(cheminCarnet({ db, projectDir }, parent)).trim();
    if (tp) parts.push(`<carnet_du_fil_parent lecture_seule="oui">\n${coupe(tp, PARENT_MAX_CAR, 'lis le fichier pour la suite')}\n</carnet_du_fil_parent>`);
  }
  // M2 : chaîne de la racine au parent (but + état de chaque ancêtre).
  try { const ch = blocChaine({ db, projectDir, running }, thread); if (ch) parts.push(ch); } catch {}
  // Plans, reliés à l'arbre (01/12) : le sien (ou la consigne d'en faire un), celui du parent, ceux de ses sous-fils.
  if (planDe) {
    const lp = s => { try { return planDe(s); } catch { return null; } };
    const moi = lp(thread.id);
    const typeFil = thread.kind || 'fil';
    if (!moi && AVEC_PLAN.has(typeFil) && !estFilCodeSolo(db.ancestors?.(thread.project_id) || [], typeFil)) parts.push(`<plan_du_fil>(aucun) Si ce travail prend plus d'un tour ou plus de deux gestes, définis ton plan maintenant (plan_du_fil action « definir », ou TodoWrite) : 3 à 8 étapes, verbe + objet. L’utilisateur le voit en survolant ce fil.</plan_du_fil>`);
    const lpa = parent && parent.project_id === thread.project_id ? ligne(lp(parent.id)) : '';
    if (lpa) parts.push(`<plan_du_fil_parent>${lpa}</plan_du_fil_parent>`);
    let enfants = []; try { enfants = (db.raw?.prepare?.(`SELECT id, title FROM threads WHERE parent_thread_id = ? ORDER BY rowid DESC LIMIT 12`).all(thread.id)) || []; } catch {}
    const lignes = enfants.map(e => { const l = ligne(lp(e.id)); return `- ${String(e.title || court(e.id)).slice(0, 60)} : ${l || 'pas de plan'}`; });
    if (lignes.length) parts.push(`<plans_des_sous_fils>\n${lignes.join('\n')}\n</plans_des_sous_fils>`);
  }
  return parts.join('\n');
}

// ------------------------------------------------------------------ Section « Appris des sous-fils » (M1)
const RE_APPRIS = /^##\s*Appris des sous-fils\s*$/im;
/** Sépare un carnet en { principal, appris } ; appris = la section « Appris des sous-fils » (titre compris) ou ''. Pur. */
export function separerAppris(texte) {
  const t = String(texte || '');
  const m = RE_APPRIS.exec(t);
  if (!m) return { principal: t, appris: '' };
  const debut = m.index, apres = t.slice(debut + m[0].length);
  const fin = apres.search(/\n#{1,2}\s/);
  const sect = fin < 0 ? apres : apres.slice(0, fin);
  return { principal: (t.slice(0, debut) + (fin < 0 ? '' : apres.slice(fin))).trim(), appris: `${m[0].trim()}${sect.replace(/\s+$/, '')}` };
}
/** Carnet donné à l'agent : la section « Appris des sous-fils » est gardée (1 500 caractères au plus) même quand le reste est coupé. */
export function carnetBorne(texte, max = CARNET_MAX_CAR) {
  const t = String(texte || '').trim();
  if (t.length <= max) return t;
  const { principal, appris } = separerAppris(t);
  if (!appris) return coupe(t, max, `carnet coupé à ${max} caractères : resserre-le`);
  const a = appris.length > APPRIS_MAX_CAR ? `${appris.slice(0, APPRIS_MAX_CAR)}…` : appris;
  return `${coupe(principal, Math.max(600, max - a.length), `carnet coupé à ${max} caractères : resserre-le`)}\n\n${a}`;
}

const NET = s => String(s || '').replace(/```[\s\S]*?```/g, ' ').replace(/`/g, '').replace(/\*\*|__/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
const RE_DECISION = /\b(d[ée]cid|d[ée]cision|choisi|retenu|conclu|[ée]tabli|confirm|v[ée]rifi[ée]|corrig|livr[ée]|termin|r[ée]sultat|cause|trouv)/i;
const RE_LIVRABLE = /(?:^|[\s(«"'])((?:\/[\w.@~-]+(?:\/[\w.@~-]+)*\/[\w.@-]+\.\w{1,8})|(?:[\w.-]+\/)+[\w.@-]+\.(?:md|pdf|docx|xlsx|pptx|html|mjs|js|json|yaml|yml|png|csv|txt|py|mp3|mp4|typ|tex))(?=$|[\s),.;:»"'])/m;
/**
 * Entrée « Appris des sous-fils » tirée d'un compte rendu, sans modèle : 1 à 3 lignes (titre court + établi/décidé +
 * livrable). null si rien d'utile ou si le texte touche au privé (N3). Pur.
 */
export function extraitCompteRendu({ titre = '', texte = '', fil = '', date = null } = {}) {
  if (citeN3(texte) || citeN3(titre)) return null;
  const brut = NET(sansN3(texte));
  const lignes = brut.split('\n').map(l => l.replace(/^\s*(?:#{1,6}\s*|[-*+]\s+|\d+[.)]\s+|>\s*)/, '').replace(/\s+/g, ' ').trim())
    .filter(l => l.length >= 12 && !/^(bilan|compte rendu|r[ée]sum[ée]|r[ée]capitulatif)\s*:?$/i.test(l) && !/^\|/.test(l));
  if (!lignes.length) return null;
  const choix = [lignes[0], ...lignes.slice(1).filter(l => RE_DECISION.test(l))].slice(0, 2).map(l => (l.length > 200 ? `${l.slice(0, 199)}…` : l));
  const liv = (brut.match(RE_LIVRABLE) || [])[1];
  const t = String(titre || '').replace(/\s+/g, ' ').trim().slice(0, 60) || court(fil);
  const j = (date || new Date().toISOString()).slice(0, 10);
  return [`- ${j} « ${t} »${fil ? ` (fil ${court(fil)})` : ''} : ${choix[0]}`, ...choix.slice(1).map(l => `  ${l}`), ...(liv ? [`  livrable : ${liv}`] : [])].join('\n');
}
/** Ajoute une entrée à la section « Appris des sous-fils » d'un texte de carnet ; garde les `max` dernières. Pur. */
export function ajouterAppris(texte, entree, max = APPRIS_MAX) {
  const { principal, appris } = separerAppris(texte);
  const entrees = appris.replace(RE_APPRIS, '').split(/\n(?=- )/).map(x => x.replace(/^\n+|\s+$/g, '')).filter(x => x.startsWith('- '));
  const cle = (entree.match(/\(fil ([0-9a-z]{4,8})\)/) || [])[1];
  // Même sous-fil déjà présent : son entrée est remplacée (le dernier compte rendu compte), pas dupliquée.
  const gardees = [...entrees.filter(e => !cle || !e.includes(`(fil ${cle})`)), entree].slice(-max);
  return `${principal ? `${principal}\n\n` : ''}${APPRIS_TITRE}\n${gardees.join('\n')}\n`;
}
/**
 * M1 : le compte rendu d'un sous-fil arrive à son parent → l'entrée va dans le CARNET.md du parent. Rend le chemin écrit,
 * ou null (incognito, projet sensible, privé, rien d'utile, pas de parent).
 */
export function remonterAuParent({ db, projectDir }, enfant, texte, { date = null } = {}) {
  if (!enfant?.parent_thread_id || enfant.incognito) return null;
  const parent = db.getThread(enfant.parent_thread_id);
  if (!parent || parent.incognito) return null;
  if (sensibleProjet(db, enfant.project_id) || sensibleProjet(db, parent.project_id)) return null;
  const f = cheminCarnet({ db, projectDir }, parent);
  if (!f) return null;
  const entree = extraitCompteRendu({ titre: enfant.title, texte, fil: enfant.id, date });
  if (!entree) return null;
  mkdirSync(join(f, '..'), { recursive: true });
  writeFileSync(f, ajouterAppris(lire(f).trim(), entree));
  return f;
}

// ------------------------------------------------------------------ Chaîne racine → parent (M2)
/** But d'un fil : 1re ligne de la rubrique « But » de son carnet, sinon sa 1re ligne utile, sinon son titre. Pur. */
export function butDuCarnet(texte, titre = '') {
  const t = sansN3(String(texte || ''));
  const m = t.match(/^#{1,3}\s*But[^\n]*\n+\s*([^\n#][^\n]*)/im) || t.match(/^\s*(?:[-*]\s*)?But\s*:\s*([^\n]+)/im);
  const l = (m ? m[1] : t.split('\n').map(x => x.replace(/^#+\s*/, '').trim()).find(x => x && !/^carnet\b/i.test(x)) || '') || titre;
  const s = String(l || titre || '').replace(/\s+/g, ' ').trim();
  return s.length > 160 ? `${s.slice(0, 159)}…` : s;
}
/** Bloc <chaine_du_fil> : ancêtres de la racine au parent (but + état), borné, les plus proches gardés d'abord. '' sans parent. */
export function blocChaine({ db, projectDir, running = new Set() }, thread, { max = CHAINE_MAX_CAR } = {}) {
  if (!thread?.parent_thread_id) return '';
  const anc = [];
  for (let t = db.getThread(thread.parent_thread_id), i = 0; t && i < 12; i++, t = t.parent_thread_id ? db.getThread(t.parent_thread_id) : null) anc.push(t);
  if (!anc.length) return '';
  const sensibleIci = sensibleProjet(db, thread.project_id);
  const lignes = anc.map((a, i) => {   // i = 0 : le parent (le plus proche)
    const cache = a.incognito || (!sensibleIci && sensibleProjet(db, a.project_id));
    let but = '';
    if (!cache) { try { const f = cheminCarnet({ db, projectDir }, a); but = butDuCarnet(f ? lire(f) : '', a.title); } catch { but = String(a.title || ''); } }
    const etat = running.has?.(a.id) ? 'au travail' : a.etat === 'arrete' || a.etat_orch === 'arrete' ? 'arrêté' : a.etat === 'pause_filet' ? 'en pause' : a.etat ? String(a.etat) : 'au repos';
    const nom = i === 0 ? 'parent' : i === anc.length - 1 ? 'racine' : `ancêtre ${i + 1}`;
    return `- ${nom} (fil ${court(a.id)}) : ${cache ? '(privé : non montré)' : but || '(sans but écrit)'} · ${etat}`;
  });
  const gardees = []; let n = 0;
  for (const l of lignes) { if (n + l.length + 1 > max) break; gardees.push(l); n += l.length + 1; }
  if (!gardees.length) return '';
  const omis = lignes.length - gardees.length;
  return `<chaine_du_fil de="racine" a="parent">\n${omis ? `- … ${omis} ancêtre(s) plus haut non montré(s)\n` : ''}${gardees.reverse().join('\n')}\n</chaine_du_fil>`;
}
