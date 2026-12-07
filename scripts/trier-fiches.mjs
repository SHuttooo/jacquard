#!/usr/bin/env node
// Tri ponctuel des fiches ouvertes de Jacquard Évolution (03/12, rapport de l'essai réel, soucis 2 et 14) : applique la règle
// de server/fermeture-fiches.mjs en mode PROPOSITION et sort une liste Markdown (à fermer avec preuve, à vérifier, à garder,
// par fréquence décroissante). LECTURE SEULE : rien n'est fermé, aucune fiche n'est écrite (seulement git log et lecture).
//
// Sur le NAS, dans le conteneur :
//   docker exec jacquard node /app/scripts/trier-fiches.mjs > /tmp/tri-fiches.md
// Options :
//   --fiches <dossier>   dossier des fiches (défaut : /app/data/jacquard-next/donnees/evolution, puis /projets/jacquard-next/…)
//   --extrait <fichier>  ou un extrait JSON (liste de fiches, clés longues ou courtes id/s/g/t/o/n/c/m/sig)
//   --depot <dossier>    dépôt git du code en service (défaut : le dépôt de ce script, /app)
//   --ref <réf>          référence « en service » (défaut : master, sinon HEAD)
//   --depuis <date ISO>  borne basse des commits quand une fiche n'a pas de date de création
// Aucun test n'est lancé (audit croisé du 03/12) : un test lié sans résultat enregistré est seulement signalé.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { proposer, gitDe, refEnService, parFrequence, outilDeFiche, STATUTS_OUVERTS } from '../server/fermeture-fiches.mjs';

const ICI = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Arguments → options. Pur. */
export function lireArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (/^--(fiches|extrait|depot|ref|depuis)$/.test(a)) o[a.slice(2)] = argv[++i];
  }
  return o;
}
/** Fiche d'un extrait (clés courtes id/s/g/t/o/n/c/m/sig acceptées) → clés des fiches. Pur. */
export function normaliser(x) {
  if (!x || typeof x !== 'object') return null;
  const v = (l, c) => (x[l] !== undefined && x[l] !== '' ? x[l] : x[c] !== '' ? x[c] : undefined);
  return { ...x, id: x.id, statut: v('statut', 's') || 'nouveau', gravite: v('gravite', 'g'), titre: v('titre', 't') || '', outil: v('outil', 'o') || null,
    occurrences: Number(v('occurrences', 'n')) || 1, premiere: v('premiere', 'c') || null, derniere: v('derniere', 'm') || null, signal: v('signal', 'sig') || null };
}
export function lireFiches({ fiches, extrait }) {
  if (extrait) { const j = JSON.parse(readFileSync(extrait, 'utf8')); return (Array.isArray(j) ? j : j.fiches || []).map(normaliser).filter(f => f?.id); }
  const d = [fiches, '/app/data/jacquard-next/donnees/evolution', '/projets/jacquard-next/donnees/evolution', join(ICI, 'data', 'jacquard-next', 'donnees', 'evolution')].find(x => x && existsSync(x));
  if (!d) throw new Error('dossier des fiches introuvable : --fiches <dossier>');
  return readdirSync(d).filter(f => /^[0-9a-f]{12}\.json$/.test(f)).map(f => { try { return normaliser(JSON.parse(readFileSync(join(d, f), 'utf8'))); } catch { return null; } }).filter(Boolean);
}

const court = s => String(s || '').slice(0, 10);
const cel = s => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
/** Décisions → Markdown. Pur. */
export function enMarkdown(decisions, { ref = 'master', le = new Date().toISOString(), total = null } = {}) {
  const grp = k => parFrequence(decisions.filter(d => k(d.decision)));
  const fermer = grp(d => d === 'fait'), verifier = grp(d => d === 'a_verifier'), garder = grp(d => d === 'garder' || d === 'rouvrir');
  const L = [`# Tri des fiches ouvertes de Jacquard Évolution (proposition)`, '',
    `Calculé le ${le.slice(0, 16).replace('T', ' ')} sur \`${ref}\` (en service), règle de server/fermeture-fiches.mjs. **Rien n'a été fermé** : liste à valider.`, '',
    `${decisions.length} fiche(s) ouverte(s)${total != null ? ` sur ${total}` : ''} : **${fermer.length} à fermer**, **${verifier.length} à vérifier**, ${garder.length} à garder.`, ''];
  L.push(`## À fermer, avec preuve (${fermer.length})`, '', '| Fiche | × | Titre | Preuve |', '|---|---|---|---|');
  for (const d of fermer) L.push(`| \`${d.fiche.id}\` | ${d.fiche.occurrences || 1} | ${cel(d.fiche.titre).slice(0, 90)} | ${d.preuve.regle === 'commit_cite_la_fiche' ? 'cité par' : `test ${cel(d.preuve.test)} vert après`} \`${court(d.preuve.commit)}\` du ${court(d.preuve.le)} — ${cel(d.preuve.message).slice(0, 80)} |`);
  L.push('', `## À vérifier (${verifier.length}) — un commit en service touche l'outil, plus aucune occurrence depuis`, '', '| Fiche | × | Outil | Titre | Commit | Dernière occurrence |', '|---|---|---|---|---|---|');
  for (const d of verifier) L.push(`| \`${d.fiche.id}\` | ${d.fiche.occurrences || 1} | ${cel(d.preuve.outil)} | ${cel(d.fiche.titre).slice(0, 80)} | \`${court(d.preuve.commit)}\` du ${court(d.preuve.le)} — ${cel(d.preuve.message).slice(0, 60)} | ${court(d.fiche.derniere)} |`);
  L.push('', `## À garder (${garder.length}), par fréquence`, '', '| Fiche | × | Statut | Gravité | Outil | Titre | Note |', '|---|---|---|---|---|---|---|');
  for (const d of garder) L.push(`| \`${d.fiche.id}\` | ${d.fiche.occurrences || 1} | ${d.fiche.statut || 'nouveau'} | ${cel(d.fiche.gravite)} | ${cel(outilDeFiche(d.fiche) || d.fiche.outil || '')} | ${cel(d.fiche.titre).slice(0, 90)} | ${cel(d.raison)}${d.tests_sans_resultat?.length ? ` ; test sans résultat enregistré : ${d.tests_sans_resultat.join(', ')}` : ''} |`);
  L.push('');
  return L.join('\n');
}

async function principal() {
  const o = lireArgs(process.argv.slice(2));
  const depot = o.depot || (existsSync('/app/.git') ? '/app' : ICI);
  const git = gitDe(depot);
  const ref = o.ref || await refEnService(git);
  const fiches = lireFiches(o);
  const decisions = await proposer(fiches, { git, ref, depuis: o.depuis || null, budgetMs: 10 * 60e3 });
  process.stdout.write(enMarkdown(decisions, { ref, total: fiches.length }));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principal().catch(e => { console.error(`trier-fiches : ${e.message}`); process.exit(1); });
export { STATUTS_OUVERTS };
