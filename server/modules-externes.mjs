// Modules externes (01/12, refonte du menu des modules validée par l’utilisateur) : des applications à côté de Jacquard (souvent
// un conteneur jacquard-lab-* sur le NAS) qui apparaissent dans le menu « Plus » et s'ouvrent en plein cadre dans Jacquard.
//
// config/modules-externes.yaml : une liste d'entrées { id, nom, icone, url, description, groupe, masque_menu, url_apart }.
// url_apart (facultatif, http(s)) : adresse pour « ouvrir à part » quand l'url du cadre est un relais habillé pour Jacquard
// (ex. Wealthfolio :8446 sans sa barre latérale → accès direct :8088 avec la sienne).
// masque_menu: true = l'entrée sert ailleurs (ex. Wealthfolio dans l'onglet Portefeuille de Bourse) mais n'apparaît pas dans « Plus ». Relu à chaque appel
// (petit fichier) : Jacquard l'enrichit lui-même quand l’utilisateur demande « Ajoute un module à Jacquard… ». Lecture seule côté
// interface (GET /api/modules-externes). Une entrée mal formée est écartée, sans casser les autres.

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';

export const GROUPES_MODULES = ['travail', 'echanges', 'perso', 'pro'];
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const ICONE = /^[\w-]{1,30}$/;
const MAX = 50;

/** Vérifie une liste brute ; rend { modules, erreurs } (les entrées refusées sont listées, pas fatales). */
export function validerModules(brut) {
  const modules = [], erreurs = [];
  const liste = Array.isArray(brut) ? brut : Array.isArray(brut?.modules) ? brut.modules : brut == null ? [] : null;
  if (!liste) return { modules, erreurs: ['le fichier doit être une liste (ou { modules: [...] })'] };
  const vus = new Set();
  for (const [i, m] of liste.slice(0, MAX).entries()) {
    const ou = `entrée ${i + 1}`;
    if (!m || typeof m !== 'object' || Array.isArray(m)) { erreurs.push(`${ou} : pas un objet`); continue; }
    const id = String(m.id ?? '').trim();
    if (!ID.test(id)) { erreurs.push(`${ou} : id invalide (minuscules, chiffres, tirets)`); continue; }
    if (vus.has(id)) { erreurs.push(`${ou} : id « ${id} » en double`); continue; }
    let u = null;
    try { u = new URL(String(m.url ?? '')); } catch {}
    if (!u || !['http:', 'https:'].includes(u.protocol)) { erreurs.push(`${ou} (${id}) : url http ou https obligatoire`); continue; }
    if (u.username || u.password) { erreurs.push(`${ou} (${id}) : pas d'identifiant dans l'url`); continue; }
    const nom = String(m.nom ?? id).trim().slice(0, 60) || id;
    const groupe = GROUPES_MODULES.includes(String(m.groupe ?? '').toLowerCase()) ? String(m.groupe).toLowerCase() : 'perso';
    const icone = ICONE.test(String(m.icone ?? '')) ? String(m.icone) : 'monitor';
    vus.add(id);
    let apart = null;
    try { const a = m.url_apart ? new URL(String(m.url_apart)) : null; if (a && ['http:', 'https:'].includes(a.protocol) && !a.username && !a.password) apart = a.href; } catch {}
    if (m.url_apart && !apart) erreurs.push(`${ou} (${id}) : url_apart ignorée (http ou https, sans identifiant)`);
    modules.push({ id, nom, icone, url: u.href, description: String(m.description ?? '').trim().slice(0, 200), groupe, masque_menu: m.masque_menu === true, ...(apart ? { url_apart: apart } : {}) });
  }
  if (liste.length > MAX) erreurs.push(`${liste.length - MAX} entrée(s) au-delà de ${MAX} ignorée(s)`);
  return { modules, erreurs };
}

/** Lit config/modules-externes.yaml sous `racine` ; un fichier absent = aucune entrée. */
export function lireModulesExternes(racine) {
  const f = join(racine, 'config', 'modules-externes.yaml');
  if (!existsSync(f)) return { modules: [], erreurs: [] };
  let brut;
  try { brut = YAML.parse(readFileSync(f, 'utf8')); } catch (e) { return { modules: [], erreurs: [`YAML illisible : ${e.message.split('\n')[0]}`] }; }
  return validerModules(brut);
}
