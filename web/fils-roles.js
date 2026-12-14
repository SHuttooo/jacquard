// Rôles et états visibles dans la liste des fils (fiche 962da9b1db09) : rôles visibles d'un coup d'œil, fils rangés sous
// leur Pilote, filtre par activité, code couleur d'état commun.
//   - Chaque rôle a son icône (jeu unique web/icones.js) et SA couleur : une teinte propre à chaque rôle, prise hors des
//     teintes d'état (jaune, bleu, violet, rouge) ; la teinte de sa famille sert de repli. Un rôle inconnu prend l'étoile
//     et la teinte par défaut, et son info-bulle le dit.
//   - Icônes de rôle dans la liste des fils. Indicateurs d'état communs à la barre et au panneau.
//   - Filtre En cours / À suivre / Inactifs / Tous avec compteurs ; arbre : sous-fils indentés sous leur Pilote ou leur fil parent,
//     triés d'abord ceux qui travaillent ou t'attendent, puis (à état égal) les fils à rôle, puis par heure (le plus récent en haut).
// Module sans dépendance au document : testé sans navigateur (scripts/test-roles-fils.mjs).
import { estQuotaTache } from './attente-tri.js';

// Familles de rôles → teinte (identifiants de PALETTE_PROJETS, variables CSS --pc-<teinte>).
export const FAMILLES = {
  code: 'vert',            // écrire, corriger, compiler
  verification: 'sarcelle', // relire, tester, juger
  conception: 'orange',    // concevoir, piloter, diriger
  creation: 'rose',        // images, design, assets
  ecrit: 'cyan',           // chercher, rédiger, ranger
};
export const TEINTE_DEFAUT = 'olive', ICONE_DEFAUT = 'skill';
// Teintes réservées aux états (jamais pour un rôle) : jaune (attend), bleu et indigo (en cours), violet (pause), rouge (échec).
export const TEINTES_ETAT = ['ambre', 'bleu', 'indigo', 'violet', 'rouge'];

// Rôle → { icone, famille }. Identifiants normalisés (minuscules, sans accents, tirets).
export const ROLES = {
  codeur: { icone: 'terminal', famille: 'code' },
  debogueur: { icone: 'bug', famille: 'code' },
  'dev-unreal': { icone: 'cpu', famille: 'code' },
  'gardien-pc': { icone: 'monitor', famille: 'code' },
  constructeur: { icone: 'wrench', famille: 'code' },
  testeur: { icone: 'check', famille: 'verification' },
  'testeur-jeu': { icone: 'executer', famille: 'verification' },
  verificateur: { icone: 'tout', famille: 'verification' },
  relecteur: { icone: 'eye', famille: 'verification' },
  'relecteur-securite': { icone: 'shield', famille: 'verification' },
  auditeur: { icone: 'gauge', famille: 'verification' },
  'juge-visuel': { icone: 'camera', famille: 'verification' },
  architecte: { icone: 'tree', famille: 'conception' },
  'directeur-jeu': { icone: 'objectifs', famille: 'conception' },
  orchestrateur: { icone: 'personnes', famille: 'conception' },
  'pilote-projet': { icone: 'trend', famille: 'conception' },
  'pilote-etudes': { icone: 'book', famille: 'conception' },
  designer: { icone: 'image', famille: 'creation' },
  'artiste-technique': { icone: 'pinceau', famille: 'creation' },
  chercheur: { icone: 'search', famille: 'ecrit' },
  redacteur: { icone: 'edit', famille: 'ecrit' },
  documentaliste: { icone: 'archiver', famille: 'ecrit' },
  resumeur: { icone: 'citer', famille: 'ecrit' },
  'analyste-donnees': { icone: 'chart', famille: 'ecrit' },
  'assistant-mails': { icone: 'mail', famille: 'ecrit' },
};

// Teinte propre à chaque rôle (degrés HSL), répartie dans les plages loin des couleurs d'état (≥ 20° du jaune ~47°, du
// bleu ~220°, du violet ~272° et du rouge ~353°), dans l'ordre de ROLES (familles regroupées) ; deux clartés alternées.
export const PLAGES_ROLES = [[82, 198], [294, 332], [12, 28]];
const NOMS_ROLES = Object.keys(ROLES);
const LONGUEUR = PLAGES_ROLES.reduce((n, [a, b]) => n + (b - a), 0);
export function teinteRole(id) {
  const i = NOMS_ROLES.indexOf(id); if (i < 0) return null;
  let x = (i + 0.5) * LONGUEUR / NOMS_ROLES.length;
  for (const [a, b] of PLAGES_ROLES) { if (x <= b - a) return { h: Math.round(a + x), v: i % 2 }; x -= b - a; }
  return null;
}
const aRole = id => Object.prototype.hasOwnProperty.call(ROLES, id); // jamais un nom hérité (« constructor », « toString »)

export const normRole = r => String(r || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[\s_]+/g, '-');

/** Icône et teinte d'un rôle : { icone, teinte, connu }. Rôle vide : null. */
export function visuelRole(role) {
  const id = normRole(role);
  if (!id) return null;
  if (!aRole(id)) return { icone: ICONE_DEFAUT, teinte: TEINTE_DEFAUT, connu: false };
  const r = ROLES[id], h = teinteRole(id);
  return { icone: r.icone, teinte: FAMILLES[r.famille], h: h.h, nuance: h.v, connu: true };
}

// ---------- États ----------
export const ETATS = {
  en_cours: { nom: 'En cours', groupe: 'actifs' },
  verification: { nom: 'En vérification', groupe: 'actifs' },
  file: { nom: 'En file d’attente', groupe: 'a-suivre' },
  attend: { nom: 'Attend ta réponse', groupe: 'a-suivre' },
  a_relire: { nom: 'À relire', groupe: 'a-suivre' },
  quota: { nom: 'En pause (quota)', groupe: 'a-suivre' },
  budget: { nom: 'Budget atteint', groupe: 'a-suivre' },
  pause: { nom: 'En pause', groupe: 'a-suivre' },
  bloque: { nom: 'Tâche bloquée', groupe: 'a-suivre' },
  echec: { nom: 'Échec', groupe: 'finis' },
  arrete: { nom: 'Arrêté', groupe: 'finis' },
  fini: { nom: 'Terminé', groupe: 'finis' },
  inactif: { nom: 'Inactif', groupe: 'finis' },
};
export const vueEtat = e => Object.hasOwn(ETATS, e) ? ETATS[e] : ETATS.inactif;
export const LIBELLES_FILTRES = { actifs: 'Fils qui travaillent ou sont en vérification', 'a-suivre': 'Fils en file, en attente, en pause, bloqués ou à relire', finis: 'Fils au repos, terminés, arrêtés ou en échec', tous: 'Tous les fils' };

// Une indisponibilité, à elle seule, ne dit rien du quota. Privilégier la cause structurée lorsqu'elle est présente.
export function etatTache(t) {
  if (!t || !['bloque', 'a_faire'].includes(t.etat)) return null;
  if ((t.etat === 'bloque' || t.reprise_le) && estQuotaTache(t)) return 'quota';
  return t.etat === 'bloque' ? 'bloque' : t.reprise_le ? 'file' : null;
}

export function tachesParFil(...listes) {
  const parFil = new Map();
  for (const liste of listes) for (const t of liste || []) {
    if (!t.thread_id) continue;
    const avant = parFil.get(t.thread_id);
    if (!avant || Number(t.id) > Number(avant.id) || (t.id === avant.id && String(t.updated_at || '') >= String(avant.updated_at || ''))) {
      parFil.set(t.thread_id, t.id === avant?.id ? { ...avant, ...t } : t);
    }
  }
  return parFil;
}

/**
 * État d'un fil de la barre. t : fil ({ id, etat, kind }) ; ctx : { busy:Set, attente:Set (fils avec une demande ouverte),
 * orch:Map(id → nœud d'orchestration), taches:Map(id → tâche récente), evenements:Map(id → transition live).
 */
export function etatFil(t, ctx = {}) {
  const id = t?.id, n = ctx.orch?.get?.(id);
  const ev = ctx.evenements?.get?.(id);
  const live = ev && ev.version > (ctx.versionOrch ?? 0) ? ev.busy : undefined;
  if (live === true) return 'en_cours';
  if (live !== false && ['en_cours', 'verification'].includes(n?.etat)) return n.etat;
  if (live !== false && !n && ctx.busy?.has?.(id)) return 'en_cours';
  // Un ancien marquage automatique ne doit pas masquer un échec ou un contrôle manquant.
  const resolu = t?.resolu_le || n?.resolu_le;
  const fin = n ? n.fin : t?.fin_tour;
  const incomplet = fin === 'pas_fini' && (!n || ['fini', 'a_relire'].includes(n.etat));
  if (!n && fin === 'echec') return 'echec';
  if (!n && fin === 'interrompu') return 'arrete';
  if (resolu && !incomplet && n?.etat !== 'echec' && n?.etat !== 'arrete') return 'fini';
  if (ctx.attente?.has?.(id) || n?.etat === 'attend') return 'attend';
  const persiste = n && Object.hasOwn(n, 'etat_fil') ? n.etat_fil : t?.etat;
  if (persiste === 'budget_atteint') return 'budget';
  if (['pause', 'pause_filet'].includes(persiste)) return 'pause';
  if (n?.etat === 'file') return 'file';
  const suivi = etatTache(ctx.taches?.get?.(id));
  if (suivi) return suivi;
  if (incomplet) return 'a_relire';
  if (n?.etat === 'echec' || n?.etat === 'arrete' || n?.etat === 'a_relire' || n?.etat === 'fini') return n.etat;
  if (!n && t?.etat_orch === 'arrete') return 'arrete';
  return 'inactif';
}

export function raisonEtat(etat, n, tache) {
  if (etat === 'file') return n?.attente_raison || (n?.position ? `Position ${n.position}` : '');
  if (etat === 'attend') return n?.attente_pourquoi || '';
  if (etat === 'bloque') return tache?.motif || tache?.raison || '';
  if (etat === 'pause' && n?.etat_fil === 'pause_filet') return 'Filet de sécurité';
  return '';
}

// ---------- Filtre ----------
export const FILTRES = { actifs: 'En cours', 'a-suivre': 'À suivre', finis: 'Inactifs', tous: 'Tous' };
export const passeFiltre = (etat, filtre = 'actifs') => filtre === 'tous' || vueEtat(etat).groupe === filtre;
/** Compteurs du filtre (le Pilote n'est pas compté). items : [{ t, etat }]. */
export function compterFils(items) {
  const c = { actifs: 0, 'a-suivre': 0, finis: 0, tous: 0 };
  for (const { t, etat } of items) { if (t.kind === 'coordinateur') continue; c.tous++; c[vueEtat(etat).groupe]++; }
  return c;
}

// ---------- Tri et arbre ----------
const RANG = { attend: 0, en_cours: 0, verification: 0, file: 1, pause: 1, quota: 1, budget: 1, bloque: 1, a_relire: 1, echec: 2, arrete: 3, fini: 3, inactif: 3 };
const heure = t => Date.parse(t?.updated_at || t?.created_at || 0) || 0;
/** Frères : d'abord ceux qui travaillent ou t'attendent (puis pause, échec), à état égal les fils à rôle, puis le plus récent. */
// rangChoisi (facultatif) : Map(id → rang) de l'ordre choisi en glissant ; départage deux fils du même état.
// À état égal, un fil à rôle passe devant un fil simple (demande du 07/12, gardée).
// Groupe à état égal (règle du 07/12) : un fil simple servi dans le dernier quart d'heure, puis les fils à rôle, puis les autres.
const groupe = (t, maintenant) => t.role ? 1 : maintenant - heure(t) < 15 * 60e3 ? 0 : 2;
export const triFils = (a, b, rangChoisi = null, maintenant = Date.now()) => (RANG[a.etat] ?? 9) - (RANG[b.etat] ?? 9)
  || (groupe(a.t, maintenant) - groupe(b.t, maintenant))
  || (rangChoisi && rangChoisi.has(a.t.id) && rangChoisi.has(b.t.id) ? rangChoisi.get(a.t.id) - rangChoisi.get(b.t.id) : 0)
  || heure(b.t) - heure(a.t);

/**
 * Arbre de la liste des fils : chaque fil sous son parent (le Pilote pour les fils qu'il a lancés), indenté (niv).
 * fils : fils du projet (avec kind, parent_thread_id) ; etatDe(t) : état ; options :
 *   filtre ('actifs' | 'a-suivre' | 'finis' | 'tous'), plis (Set des fils repliés), ouvert (id du fil ouvert),
 *   montre(t) (liste allégée « Plus… »), rangChoisi (ordre choisi en glissant, départage).
 * Le Pilote est toujours en tête ; un fils lancé sans parent est aussi rangé sous lui. Un parent masqué par le filtre reste
 * montré si un descendant passe le filtre. Rend [{ t, etat, niv, nEnfants, replie }].
 */
export function arbreListeFils(fils, etatDe, { filtre = 'actifs', plis = new Set(), ouvert = null, montre = () => true, rangChoisi = null, maintenant = Date.now() } = {}) {
  const items = fils.map(t => ({ t, etat: etatDe(t) }));
  const parId = new Map(items.map(i => [i.t.id, i]));
  // Rang de tri d'un fil : le meilleur de lui et de ses descendants (un parent dont un sous-fil travaille passe devant).
  const rangEff = new Map();
  const rangDe = (i, pile = new Set()) => {
    if (rangEff.has(i)) return rangEff.get(i);
    if (pile.has(i)) return RANG[i.etat] ?? 9;
    pile.add(i);
    let r = RANG[i.etat] ?? 9;
    for (const k of enfants.get(i.t.id) || []) if (k !== i) r = Math.min(r, rangDe(k, pile));
    rangEff.set(i, r); return r;
  };
  const tri = (a, b) => rangDe(a) - rangDe(b) || triFils(a, b, rangChoisi, maintenant);
  const pilote = items.find(i => i.t.kind === 'coordinateur') || null;
  const parentDe = i => {
    if (i === pilote) return null;
    const delegation = parId.get(i.t.parent_thread_id);
    const p = (!i.t.pilote_id || delegation?.t.pilote_id === i.t.pilote_id ? delegation : null) || parId.get(i.t.pilote_id);
    if ((i.t.hors_pilote || i.t.incognito) && (!p || p === pilote)) return null;
    return p && p !== i ? p : pilote;
  };
  const enfants = new Map();
  for (const i of items) { const p = parentDe(i); const k = p ? p.t.id : null; if (!enfants.has(k)) enfants.set(k, []); enfants.get(k).push(i); }
  const correspond = i => passeFiltre(i.etat, filtre) && montre(i.t);
  const strict = filtre === 'actifs';
  const vis = new Set(items.filter(i => i === pilote || (!strict && i.t.id === ouvert) || correspond(i)));
  const cheminActif = new Set();
  for (const i of vis) {
    const protege = strict && correspond(i);
    let p = parentDe(i), n = 0;
    while (p && n++ < 30) {
      vis.add(p);
      if (protege) cheminActif.add(p);
      p = parentDe(p);
    }
  }
  const ouvertChemin = new Set();
  { let p = ouvert && parId.get(ouvert), n = 0; while (p && n++ < 30) { ouvertChemin.add(p.t.id); p = parentDe(p); } }
  const out = [], vus = new Set();
  const poser = (i, niv) => {
    if (vus.has(i)) return; vus.add(i);
    const kids = (enfants.get(i.t.id) || []).filter(k => vis.has(k)).sort(tri);
    const pliFixe = cheminActif.has(i);
    const replie = kids.length > 0 && !pliFixe && plis.has(i.t.id) && !kids.some(k => ouvertChemin.has(k.t.id));
    out.push({ ...i, niv, nEnfants: kids.length, replie, pliFixe, contexte: strict && i !== pilote && !correspond(i) });
    if (!replie) for (const k of kids) poser(k, niv + 1);
  };
  const racines = (enfants.get(null) || []).filter(i => vis.has(i)).sort((a, b) => (a === pilote ? -1 : b === pilote ? 1 : tri(a, b)));
  for (const r of racines) poser(r, 0);
  // Sécurité : un cycle de parents ne fait rien disparaître (un fil sous un pli replié, lui, reste caché).
  const sousUnVu = i => { let p = parentDe(i), n = 0; while (p && n++ < 30) { if (vus.has(p)) return true; p = parentDe(p); } return false; };
  for (const i of items) if (vis.has(i) && !vus.has(i) && !sousUnVu(i)) poser(i, 0);
  return out;
}

/**
 * Liste allégée de « Finis » : les `pli` plus récents PARMI LES FILS FINIS (le filtre s'applique avant le choix des
 * récents : des fils actifs plus récents ne prennent pas leurs places), le reste derrière « Plus… ». Ailleurs : rien de
 * replié. Un fil à rôle et le fil ouvert ne sont jamais repliés. Rend { pliable, plies, montre(t) }. Fonction pure.
 */
export function allegerFinis(autres, etatDe, { filtre = 'actifs', pli = 5, tous = false, ouvert = null } = {}) {
  if (filtre !== 'finis') return { pliable: false, plies: 0, montre: () => true };
  const finis = autres.filter(t => passeFiltre(etatDe(t), 'finis'));
  const pliable = finis.length > pli + 1;
  if (!pliable || tous) return { pliable, plies: 0, montre: () => true };
  const recents = new Set([...finis].sort((a, b) => heure(b) - heure(a)).slice(0, pli).map(t => t.id));
  const garde = t => t.kind === 'coordinateur' || !!t.role || recents.has(t.id) || t.id === ouvert || !passeFiltre(etatDe(t), 'finis');
  return { pliable, plies: finis.filter(t => !garde(t)).length, montre: garde };
}

/** Icône de rôle d'un fil (HTML) : ic(nom) + teinte en data-rc, rôle en info-bulle. Vide si pas de rôle. */
export function iconeRoleHtml(role, nomRole, ic, esc = s => String(s)) {
  const v = visuelRole(role);
  if (!v) return '';
  const style = v.connu ? ` style="--rc-h:${v.h};--rc-v:${v.nuance}"` : '';
  const titre = v.connu ? `Rôle : ${esc(nomRole || role)}` : `Rôle : ${esc(nomRole || role)} (rôle inconnu : aucune définition « ${esc(normRole(role))} »)`;
  return `<span class="role-ic${v.connu ? '' : ' role-inconnu'}" data-rc="${v.teinte}"${style} title="${titre}">${ic(v.icone)}</span>`;
}
