// Délégation des droits (30/11, principe de l’utilisateur) : le coordinateur a ses outils et ses droits, et c'est LUI qui choisit
// ce qu'il donne à chaque enfant (lancer_fil, paramètre « droits »), jamais plus que ce qu'il a lui-même. Le parent en
// répond. Restent toujours soumis à l'accord de l’utilisateur, quel que soit le niveau donné (le garde ne regarde pas qui
// délègue) : envoi externe, suppression, secrets.
// - niveau : lecture | edition | execution, au plus le niveau effectif du parent.
// - outils : outils de Jacquard donnés au fil, sous-ensemble de ceux du parent (sa liste réelle, après ses propres réductions).
import { NIVEAUX } from './heritage.mjs';

const rang = n => NIVEAUX.indexOf(n);
const nettoyer = l => [...new Set([].concat(l || []).flatMap(x => String(x).split(/[,\s]+/)).map(x => x.replace(/^mcp__jacquard__/, '').trim()).filter(Boolean))];

/**
 * Vérifie les droits demandés pour un enfant.
 * @param {object} demande { niveau?, outils? } (paramètre droits de lancer_fil)
 * @param {object} parent { niveau, outils } : niveau effectif du parent ; outils = sa liste (null = pas de liste connue ici)
 * @returns {{ ok: true, niveau: string|null, outils: string[]|null } | { ok: false, erreur: string }}
 */
export function verifierDroits(demande, parent = {}) {
  if (demande == null) return { ok: true, niveau: null, outils: null };
  if (typeof demande !== 'object' || Array.isArray(demande)) return { ok: false, erreur: 'droits : objet attendu, ex. { niveau: "edition", outils: ["lire_fil"] }' };
  let niveau = null, outils = null;
  if (demande.niveau != null && String(demande.niveau).trim()) {
    niveau = String(demande.niveau).trim().toLowerCase().replace('é', 'e');
    if (rang(niveau) < 0) return { ok: false, erreur: `droits.niveau inconnu « ${demande.niveau} » : ${NIVEAUX.join(', ')}` };
    const np = parent.niveau || 'lecture';
    if (rang(niveau) > rang(np)) return { ok: false, erreur: `droits refusés : niveau « ${niveau} » au-dessus du tien (« ${np} »). Tu ne donnes jamais plus que ce que tu as.` };
  }
  if (demande.outils != null) {
    outils = nettoyer(demande.outils);
    if (parent.outils) {
      const a = new Set(parent.outils);
      const trop = outils.filter(o => !a.has(o));
      if (trop.length) return { ok: false, erreur: `droits refusés : ${trop.join(', ')} ne fait pas partie de tes propres outils. Tu ne donnes jamais plus que ce que tu as.` };
    }
  }
  return { ok: true, niveau, outils };
}

/** Niveau final d'un enfant : le plus prudent entre l'héritage (parent, projet cible) et ce que le parent donne. */
export function niveauEnfant(herite, donne, niveauCible) {
  const c = [herite, donne].filter(Boolean);
  if (!c.length) return null;
  const n = c.reduce((m, x) => (rang(x) < rang(m) ? x : m));
  return rang(n) < rang(niveauCible || 'lecture') ? n : null; // égal ou au-dessus du projet : le fil suit son projet
}

/** Outils effectifs d'un enfant dont le parent a lui-même reçu une liste : intersection (jamais plus que le parent). */
export function outilsEnfant(outilsParent, outilsDonnes) {
  if (!outilsParent) return outilsDonnes || null;
  if (!outilsDonnes) return [...outilsParent];
  const a = new Set(outilsParent);
  return outilsDonnes.filter(o => a.has(o));
}

// Connecteurs claude.ai (30/11, fiche 747c406cf091) : Gmail et Agenda exposaient trash_thread, delete_event… au coordinateur.
// Ce motif reconnaît tout outil qui écrit, supprime, envoie ou partage (le garde refuse les mêmes, server/garde.mjs).
export const ECRITURE_CONNECTEUR = /(^|_)(send|reply|forward|trash|untrash|delete|remove|share|create_(event|label|calendar|file)|update_(event|label|file)|respond|move|modify|label|unlabel|archive|mark)(_|$)/;
/** Outil d'un connecteur claude.ai qui écrit, supprime, envoie ou partage (les brouillons « …draft » restent permis). */
export function estEcritureConnecteur(nom) {
  const [mcp, serveur, ...reste] = String(nom).split('__');
  const outil = reste.join('__');
  return mcp === 'mcp' && /^claude_ai_/.test(serveur || '') && !!outil && !/draft$/.test(outil) && ECRITURE_CONNECTEUR.test(outil);
}
/** Noms complets (mcp__serveur__outil) à retirer du contexte : interdits déclarés des connecteurs gardés, sauf ce qui est permis. */
export function connecteursInterdits(catalogue, permis = []) {
  const ok = new Set(permis);
  return [...new Set(catalogue.flatMap(c => (c.interdits || []).map(t => `mcp__${c.serveur}__${t}`)))].filter(t => !ok.has(t));
}

// Fil principal de Jacquard (30/11) : plus de modèle local (Qwen) ; Claude par défaut. Un choix local mémorisé est ignoré.
export const SEL_LOCAL = /^(local|lmstudio|ollama)(:|$)/i;
export function selPrincipal(sel) {
  return SEL_LOCAL.test(String(sel || '')) ? 'auto' : sel;
}
