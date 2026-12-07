// Dossier de Jacquard sur le PC (#59, 30/11, l’utilisateur : « Documents\Projets envahi par les fichiers de Jacquard »).
// Tout ce que Jacquard crée sur le PC sans dossier précis va dans %USERPROFILE%\Jacquard\pc (dossier dédié hors des projets, créé au
// besoin) au lieu de la racine de Documents\Projets. Les dossiers de projets que l’utilisateur a donnés restent tels quels.
//
// État des lieux (LECTURE SEULE) : liste ce que Jacquard a probablement créé à la racine de Documents\Projets, d'après
//  - des noms propres à Jacquard (scripts de commande, .cc-writes, fichiers jacquard-…) ;
//  - le journal des commandes du PC (commandes-pc.jsonl de l'appli) : éléments apparus pendant une commande lancée dans
//    la racine, ou cités par une telle commande.
// Rien n'est déplacé ni supprimé ici : le rangement se fera sur accord de l’utilisateur (scripts/etat-lieux-projets-pc.mjs).
// Chargé par electron/executeur-pc.cjs et scripts/etat-lieux-projets-pc.mjs ; testé sans Electron (scripts/test-dossier-jacquard-pc.mjs).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const SOUS_DOSSIER = '_jacquard';

const chemins = plateforme => (plateforme === 'win32' ? path.win32 : plateforme === 'posix' ? path.posix : path);
const sous = (P, d, r) => { const rel = P.relative(P.resolve(r), P.resolve(d)); return rel === '' || (!rel.startsWith('..') && !P.isAbsolute(rel)); };

/** %USERPROFILE%\Jacquard\pc (dossier de travail par défaut de Jacquard sur le PC ; 1/12 : hors de Documents\Projets, qui reste
 *  aux projets de l’utilisateur). racine = Documents\Projets → maison = deux niveaux au-dessus. */
function dossierJacquard(racine, { plateforme = process.platform } = {}) {
  const P = chemins(plateforme);
  return P.join(P.dirname(P.dirname(P.resolve(racine))), 'Jacquard', 'pc');
}
/** d est-il dans le dossier de Jacquard (lui compris) ? */
function dansDossierJacquard(d, racine, { plateforme = process.platform } = {}) {
  if (!d || !racine) return false;
  const P = chemins(plateforme);
  return sous(P, d, dossierJacquard(racine, { plateforme }));
}
/** Crée le dossier s'il est dans _jacquard (jamais ailleurs). Rend true s'il existe ensuite. */
function assurerDossierJacquard(d, racine, { plateforme = process.platform, fsx = fs } = {}) {
  if (!dansDossierJacquard(d, racine, { plateforme })) return false;
  try { fsx.mkdirSync(d, { recursive: true }); } catch {}
  return fsx.existsSync(d);
}

// Noms que seul Jacquard (ou ses agents) crée : scripts temporaires de l'exécuteur, marqueurs de Claude Code lancé par Jacquard,
// paquets git (.bundle), journaux d'essais « jacquard-….log », rapports datés « _sujet-2026-11-26.md ».
const NOMS_JACQUARD = [
  /^cmd-\d{10,}-[0-9a-f]{8}\.(ps1|sh|cmd|pid|stop)$/i,
  /^\.cc-writes$/i,
  /^\.jacquard([-_.].*)?$/i,
  /^commandes-pc\.jsonl$/i,
  /\.bundle$/i,
  /^jacquard[-_].*\.log$/i,
  /^_.+-\d{4}-\d{2}-\d{2}(\.[\w]+)?$/,
];
// Noms typiques des copies de travail et rapports des agents (Claude Code, Jacquard) : « probable », jamais « sûr ».
const NOMS_PROBABLES = [
  /^jacquard[-_].+/i,
  /^audit-jacquard[-_].+/i,
  /^_.+/,
];
// Jamais suspects : le code de Jacquard sur le PC.
const TOUJOURS_CONNUS = ['jacquard'];

/** Lit le journal des commandes du PC (lignes JSON) ; absent ou illisible → []. */
function lireJournal(fichier, { fsx = fs } = {}) {
  if (!fichier) return [];
  let t = ''; try { t = fsx.readFileSync(fichier, 'utf8'); } catch { return []; }
  const out = [];
  for (const l of t.split(/\r?\n/)) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch {} }
  return out;
}

/**
 * État des lieux de la racine de Documents\Projets. LECTURE SEULE (readdir, stat, lecture du journal).
 * @param {object} o { racine, journal: chemin de commandes-pc.jsonl (facultatif), connus: noms de dossiers de projets de
 *   L’utilisateur (jamais suspects), plateforme, marge_ms, fsx }
 * @returns {{ racine, existe, dossier_jacquard, jacquard: object[], probables: object[], autres: object[] }}
 *   chaque élément : { nom, type: 'dossier'|'fichier', taille, modifie, cree, raisons: string[] }
 */
function etatDesLieux({ racine, journal = null, connus = [], plateforme = process.platform, marge_ms = 3000, fsx = fs } = {}) {
  const P = chemins(plateforme);
  const res = { racine, existe: false, dossier_jacquard: dossierJacquard(racine, { plateforme: P === path.win32 ? 'win32' : P === path.posix ? 'posix' : process.platform }), jacquard: [], probables: [], autres: [] };
  let noms = [];
  try { noms = fsx.readdirSync(racine); res.existe = true; } catch { return res; }
  const connu = new Set([...TOUJOURS_CONNUS, ...connus].map(n => String(n).toLowerCase()));
  // Commandes lancées DANS la racine (pas dans un projet) : fenêtres de temps et textes.
  const cmds = lireJournal(journal, { fsx }).filter(l => l && l.etape === 'fin' && l.dossier && P.resolve(String(l.dossier)).toLowerCase() === P.resolve(racine).toLowerCase())
    .map(l => { const fin = Date.parse(l.at); const duree = Number(l.duree_ms) || 0; return { debut: fin - duree - marge_ms, fin: fin + marge_ms, commande: String(l.commande || ''), at: l.at }; })
    .filter(c => Number.isFinite(c.fin));
  for (const nom of noms.sort((a, b) => a.localeCompare(b, 'fr'))) {
    if (nom === SOUS_DOSSIER) continue;
    let st; try { st = fsx.statSync(P.join(racine, nom)); } catch { continue; }
    // Date de création : la plus ancienne de la naissance et de la modification (un élément copié garde sa vieille date).
    const cree = st.birthtimeMs && st.birthtimeMs > 0 ? Math.min(st.birthtimeMs, st.mtimeMs) : st.mtimeMs;
    const e = { nom, type: st.isDirectory() ? 'dossier' : 'fichier', taille: st.isDirectory() ? null : st.size, modifie: new Date(st.mtimeMs).toISOString(), cree: new Date(cree).toISOString(), raisons: [] };
    if (connu.has(nom.toLowerCase())) { e.raisons.push('projet connu de l’utilisateur'); res.autres.push(e); continue; }
    if (NOMS_JACQUARD.some(r => r.test(nom))) e.raisons.push('nom propre à Jacquard');
    else if (NOMS_PROBABLES.some(r => r.test(nom))) e.raisons.push('nom typique d\'une copie de travail ou d\'un rapport d\'agent');
    if (e.type === 'dossier') { try { if (fsx.existsSync(P.join(racine, nom, '.cc-writes'))) e.raisons.push('contient .cc-writes (Claude Code lancé par Jacquard)'); } catch {} }
    const pendant = cmds.find(c => cree >= c.debut && cree <= c.fin);
    if (pendant) e.raisons.push(`apparu pendant une commande de Jacquard dans la racine (${pendant.at})`);
    const cite = cmds.find(c => c.commande.toLowerCase().includes(nom.toLowerCase()) && nom.length >= 4);
    if (cite && cite !== pendant) e.raisons.push(`cité par une commande de Jacquard lancée dans la racine (${cite.at})`);
    const sur = e.raisons.some(r => r.startsWith('nom propre') || r.startsWith('contient .cc-writes'));
    (sur ? res.jacquard : e.raisons.length ? res.probables : res.autres).push(e);
  }
  return res;
}

/** Texte lisible de l'état des lieux (aucune action proposée sans accord). */
function texteEtatDesLieux(r) {
  if (!r.existe) return `Dossier introuvable : ${r.racine}`;
  const l = e => `  - ${e.nom}${e.type === 'dossier' ? '\\' : ''}  (${e.type}${e.taille != null ? `, ${e.taille} octets` : ''}, créé ${e.cree.slice(0, 16).replace('T', ' ')})${e.raisons.length ? ` : ${e.raisons.join(' ; ')}` : ''}`;
  return [
    `État des lieux (lecture seule) de ${r.racine}`,
    `Dossier dédié de Jacquard : ${r.dossier_jacquard}`,
    '',
    `Créés par Jacquard (sûr) : ${r.jacquard.length}`, ...r.jacquard.map(l),
    '',
    `Probablement créés par Jacquard : ${r.probables.length}`, ...r.probables.map(l),
    '',
    `À toi ou inconnus (non touchés) : ${r.autres.length}`, ...r.autres.map(e => `  - ${e.nom}${e.type === 'dossier' ? '\\' : ''}`),
    '',
    'Rien n\'a été déplacé ni supprimé. Le rangement vers Jacquard\\pc se fera seulement sur ton accord.',
  ].join('\n');
}

module.exports = { SOUS_DOSSIER, dossierJacquard, dansDossierJacquard, assurerDossierJacquard, etatDesLieux, texteEtatDesLieux, lireJournal, NOMS_JACQUARD, NOMS_PROBABLES };
