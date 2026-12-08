// Routage léger par TYPE de demande (03/12, demande de l’utilisateur ; souci 16 du test réel : Auto prenait Opus pour un
// comparatif de souris et un résumé de 5 mails). Lire ou résumer des mails, comparer des achats, trier des fichiers,
// vérifier, résumer court, lire une page → modèle léger (Haiku ou Sonnet) et effort bas, même dans la conversation
// principale. Opus reste pour l'analyse et les gros travaux (coordination, code multi-fichiers, audit multi-sources).
// Reconnu sur le texte, sans appel de modèle. Règles : config/routage-leger.yaml (hors noyau) ; défauts ci-dessous.
// Utilisé par server/difficulte.mjs (choisirAuto, allegerChaine) et server/delegation.mjs (lancer_fil sans modèle).
import { readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

export const FICHIER = join(dirname(fileURLToPath(import.meta.url)), '..', 'config', 'routage-leger.yaml');
const sansAccents = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// Modèle Claude du type → niveau de difficulté (Gemini : simple = famille légère, courant = Argon).
export const NIVEAU_DU_MODELE = { haiku: 'simple', sonnet: 'courant' };

let cache = { cle: null, conf: null };
/** Règles lues dans config/routage-leger.yaml (relues quand le fichier change) ; {} si absent ou illisible. */
export function lireRoutageLeger(fichier = FICHIER) {
  let cle = null; try { cle = `${fichier}#${statSync(fichier).mtimeMs}`; } catch { return {}; }
  if (cache.cle === cle) return cache.conf;
  let conf = {}; try { conf = YAML.parse(readFileSync(fichier, 'utf8')) || {}; } catch { conf = {}; }
  cache = { cle, conf };
  return conf;
}

const re = s => { try { return new RegExp(s, 'i'); } catch { return null; } };
const liste = v => [].concat(v ?? []).filter(Boolean);

/**
 * Type de demande léger reconnu dans le texte → { type, nom, modele, effort, niveau } ou null.
 * score = score de difficulté (classerDifficulte) ; au-delà de score_max, la demande n'est plus légère. Pur (hors conf).
 */
export function typeDemande(texte = '', { score = 0, conf = lireRoutageLeger() } = {}) {
  if (!conf || conf.actif === false || !conf.types) return null;
  const brut = String(texte || '');
  const t = sansAccents(brut).replace(/claude code|visual studio code|code\.claude\.com/g, 'outil'); // noms de produits, pas du code
  if (!t.trim()) return null;
  if (brut.replace(/\s+/g, ' ').trim().length > (Number(conf.longueur_max) || 1500)) return null;
  if (Number.isFinite(Number(conf.score_max)) && score > Number(conf.score_max)) return null;
  if (liste(conf.bloquer).some(s => re(s)?.test(t))) return null;
  for (const [type, d] of Object.entries(conf.types)) {
    const det = liste(d?.detecter);
    if (!det.length || !det.every(s => re(s)?.test(t))) continue;
    if (d.exclure && re(d.exclure)?.test(t)) continue;
    // Sujet sensible (défaut 21 du second audit) : un type léger en Haiku monte à Sonnet.
    const sensible = estSensible(t, conf);
    const modele = NIVEAU_DU_MODELE[d.modele] ? (d.modele === 'haiku' && sensible ? 'sonnet' : d.modele) : 'sonnet';
    const effort = ['low', 'medium'].includes(d.effort) ? d.effort : 'low';
    return { type, nom: d.nom || type, modele, effort, niveau: NIVEAU_DU_MODELE[modele], ...(sensible ? { sensible: true } : {}) };
  }
  return null;
}

// Relecture ou vérification SENSIBLE (second audit croisé du 03/12, défaut 21) : garde, sécurité, accords, noyau,
// déploiement, secrets, contrat, juridique, médical… ne part jamais sur Haiku (au moins Sonnet / Argon). La liste
// « sensible » de config/routage-leger.yaml S'AJOUTE à celle-ci (elle ne peut pas la réduire).
export const SENSIBLE_DEFAUT = [
  /\b(garde|securite|securise\w*|accords?|noyau|protege|deploi\w*|deployer|mise en service|mettre en service|promotion|retour arriere)\b/,
  /\b(permissions?|droits? d.acces|secrets?|mots? de passe|identifiants?|cles? (api|ssh|privees?)|tokens?|chiffr\w*)\b/,
  /\b(contrats?|juridique\w*|legal\w*|medic\w*|ordonnance|banque|bancaire|impots?|fiscal\w*)\b/,
];
/** Le texte touche-t-il un sujet sensible ? Pur (hors conf). */
export function estSensible(texte = '', conf = lireRoutageLeger()) {
  const t = sansAccents(texte);
  if (!t.trim()) return false;
  return [...SENSIBLE_DEFAUT, ...liste(conf?.sensible)].some(s => re(s)?.test(t));
}
/** Plancher des sujets sensibles pour un sélecteur choisi : claude:haiku → claude:sonnet. → { sel, raison } ou null. */
export function plancherSensible(sel, texte, conf = lireRoutageLeger()) {
  if (!/^claude:haiku\b/.test(String(sel || '')) || !estSensible(texte, conf)) return null;
  return { sel: 'claude:sonnet', raison: 'sujet sensible (garde, sécurité, accords, noyau, déploiement…) : jamais Haiku, au moins Sonnet' };
}

/** La demande porte-t-elle sur un achat / comparatif / bons plans ? Pur (hors conf). */
export function estDemandeAchat(texte = '', conf = lireRoutageLeger()) {
  const t = sansAccents(texte);
  if (!t.trim()) return false;
  const d = conf?.types?.achat;
  if (d) {
    const det = liste(d.detecter);
    if (det.length && det.every(s => re(s)?.test(t)) && !(d.exclure && re(d.exclure)?.test(t))) return true;
  }
  return false;
}
/** Plancher des demandes d'achat (07/12) : jamais Haiku, au moins Sonnet. → { sel, raison } ou null. */
export function plancherAchat(sel, texte, conf = lireRoutageLeger()) {
  if (!/^claude:haiku\b/.test(String(sel || '')) || !estDemandeAchat(texte, conf)) return null;
  return { sel: 'claude:sonnet', raison: 'demande d’achat ou bons plans : jamais Haiku, au moins Sonnet' };
}
