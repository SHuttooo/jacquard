// Harnais par projet (audit global P1) : un fichier harnais.yaml dans le dossier d'un projet règle ce que ses agents
// peuvent faire. Héritage RESTRICTIF : un projet hérite de ses parents et ne peut que retirer des droits ; le noyau
// (protege.yaml, règles absolues argent, suppression, envois) n'est jamais surchargeable.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';

const NIVEAUX = ['lecture', 'edition', 'execution'];
const RESEAUX = ['aucun', 'lecture', 'libre']; // lecture = recherche et pages web, pas de navigateur qui agit
const CHAMPS = ['gabarit', 'description', 'niveau_max', 'reseau', 'outils_retires', 'connecteurs', 'protege_en_plus', 'budget', 'modeles', 'mode_defaut', 'sous_harnais']; // sous_harnais : voir sous-harnais.mjs (A13)

export function lireHarnais(dossier) {
  const f = join(dossier, 'harnais.yaml');
  if (!existsSync(f)) return null;
  const h = YAML.parse(readFileSync(f, 'utf8')) || {};
  for (const k of Object.keys(h)) if (!CHAMPS.includes(k)) throw new Error(`harnais.yaml : champ inconnu « ${k} » (permis : ${CHAMPS.join(', ')})`);
  if (h.niveau_max && !NIVEAUX.includes(h.niveau_max)) throw new Error(`harnais.yaml : niveau_max = ${NIVEAUX.join(' | ')}`);
  if (h.reseau && !RESEAUX.includes(h.reseau)) throw new Error(`harnais.yaml : reseau = ${RESEAUX.join(' | ')}`);
  return h;
}

// Fusion du plus haut (Jacquard) au plus bas (le projet) : chaque niveau ne peut que restreindre.
export function fusionner(liste) {
  const e = { niveau_max: 'execution', reseau: 'libre', outils_retires: [], connecteurs: null, protege_en_plus: [], budget: {}, modeles: {}, gabarit: null, mode_defaut: null, sources: [] };
  for (const { id, h } of liste) {
    if (!h) continue;
    e.sources.push(id);
    if (h.niveau_max && NIVEAUX.indexOf(h.niveau_max) < NIVEAUX.indexOf(e.niveau_max)) e.niveau_max = h.niveau_max;
    if (h.reseau && RESEAUX.indexOf(h.reseau) < RESEAUX.indexOf(e.reseau)) e.reseau = h.reseau;
    for (const o of h.outils_retires || []) if (!e.outils_retires.includes(o)) e.outils_retires.push(o);
    if (Array.isArray(h.connecteurs)) e.connecteurs = e.connecteurs ? e.connecteurs.filter(c => h.connecteurs.includes(c)) : [...h.connecteurs];
    for (const p of h.protege_en_plus || []) e.protege_en_plus.push(String(p));
    for (const [k, v] of Object.entries(h.budget || {})) if (typeof v === 'number' && v > 0) e.budget[k] = e.budget[k] ? Math.min(e.budget[k], v) : v;
    Object.assign(e.modeles, h.modeles || {});
    if (h.gabarit) e.gabarit = h.gabarit;
    if (h.mode_defaut) e.mode_defaut = h.mode_defaut;
  }
  return e;
}

export function createHarnais({ db, contexte }) {
  function effectif(project_id) {
    const chaine = db.ancestors(project_id);
    const liste = chaine.map(p => { try { return { id: p.id, h: lireHarnais(contexte.projectDir(p.id)) }; } catch (err) { return { id: p.id, h: null, erreur: err.message }; } });
    const e = fusionner(liste);
    e.erreurs = liste.filter(x => x.erreur).map(x => `${x.id} : ${x.erreur}`);
    return e;
  }
  return { effectif };
}
