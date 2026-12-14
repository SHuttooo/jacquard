// Lignes techniques qui n'ont rien à faire dans le fil (03/12, test réel, fiche 244e5e045325) : le résultat de l'outil
// Agent de Claude Code porte des notes du harnais destinées au modèle (« [Harness note: …] », blocs <system-reminder>),
// affichées telles quelles à l’utilisateur ; et une action sans entrée ni sortie lisible donnait un bloc de code vide (« {} »).
// Partagé : le serveur nettoie au moment du tool_result (server/providers/claude-cli.mjs), l'interface nettoie aussi ce
// qui est déjà en base (messages d'avant le correctif).

const RAPPEL = /<system-reminder>[\s\S]*?<\/system-reminder>/gi;
const NOTE_HARNAIS = /\[Harness note\b[^\]]*\]/gi;

/** Texte d'un résultat d'outil sans les notes du harnais ; lignes vides en trop resserrées. */
export function nettoyerSortieOutil(texte) {
  const s = String(texte ?? '');
  if (!/Harness note|system-reminder/i.test(s)) return s;
  return s.replace(RAPPEL, '').replace(NOTE_HARNAIS, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

const vide = v => v == null || (typeof v === 'string' && !v.trim()) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length) || (Array.isArray(v) && !v.length);
// Caractères invisibles (espace sans chasse, marque d'ordre) : un bloc qui n'en contient pas d'autres est vide à l'écran.
const INVISIBLES = /[​-‍⁠﻿]/g;

/** Texte sans rien à lire : espaces, caractères invisibles, notes du harnais seulement. */
export function sansTexte(texte) {
  return !nettoyerSortieOutil(texte).replace(INVISIBLES, '').trim();
}

/** Valeur JSON sans information : null, "", [], {}, faite seulement de ça (contenu d'outil [{ type: 'text', text: '' }] compris). */
function jsonVide(v, prof = 0) {
  if (v == null) return true;
  if (typeof v === 'string') return sansTexte(v);
  if (prof > 6 || typeof v !== 'object') return false; // nombre, booléen : une information
  if (Array.isArray(v)) return v.every(x => jsonVide(x, prof + 1));
  if (v.type === 'text' && Object.keys(v).every(k => k === 'type' || k === 'text')) return jsonVide(v.text, prof + 1);
  return Object.values(v).every(x => jsonVide(x, prof + 1));
}

/** Sortie d'outil sans rien à lire : texte vide, ou JSON vide (« [] », « {} », « {"demandes":[]} »…). */
export function sortieVide(texte) {
  if (sansTexte(texte)) return true;
  const s = nettoyerSortieOutil(texte).trim();
  if (!/^[[{"]|^null$/.test(s)) return false;
  try { return jsonVide(JSON.parse(s)); } catch { return false; }
}

/** Détail d'une étape (entrée puis « → sortie ») ; '' quand il n'y a rien à montrer (pas de bloc de code vide). */
export function detailEtape(t = {}) {
  const entree = vide(t.input) || (typeof t.input === 'object' && jsonVide(t.input)) ? '' : JSON.stringify(t.input, null, 1);
  // Blocs de code vides (« ``` ``` ») et puces vides retirés : rien à lire (07/12).
  const sortie = nettoyerSortieOutil(t.result).replace(/```\w*\s*```/g, '').replace(/^\s*[-*•]\s*$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  // Sortie vide à l'écran (« [] », « {} », « {"demandes":[]} », espaces invisibles) : pas de bloc non plus.
  return [entree, sortie && !sortieVide(sortie) ? `→ ${sortie}` : ''].filter(Boolean).join('\n');
}
