#!/usr/bin/env node
// Capture continue des conversations de la machine courante vers Brut (ajout seul, idempotent : relancé deux fois de
// suite, le second passage n'ajoute rien). Prévu pour le Planificateur de tâches Windows (toutes les heures, voir
// deploy/windows/) ou un timer systemd utilisateur sous Ubuntu (deploy/linux/).
//
//   node scripts/synchro-conversations.mjs [--brut D | --racine D] [--machine pc|pc-ubuntu|…] [--etat FICHIER]
//        [--essai] [--sans-titres] [--titres-max N] [--fournisseur lmstudio|ollama] [--modele NOM] [--copies-brutes]
//        [--recherche FICHIER.db] [--sens FICHIER.db] [--json] [--titres-differes | --titres-si-charge] [--titres-seuls]
//
// --titres-differes : aucun modèle appelé, les titres à générer sont notés dans Brut/conversations/_index/titres-a-faire.json
//   (mode de la tâche horaire depuis le 2026-11-26 : pas de RAM/GPU pris pendant un jeu).
// --titres-si-charge : modèle utilisé seulement s'il est DÉJÀ chargé en mémoire (Ollama /api/ps, LM Studio), sinon sauté.
// --sens : après l'index plein texte (--recherche), met à jour la mémoire par le sens (server/memoire-sens.mjs : vecteurs
//   locaux, incrémental ; réapprentissage quand le corpus a grossi de moitié). Utilisé par la routine du NAS, pas sur le PC.
// --titres-seuls : pas de capture, seulement les titres en attente (passage manuel : deploy/windows/titres-a-faire.ps1).
//
// Sources lues (si présentes) : ~/.claude/projects et ~/.claude/history.jsonl (Claude Code, + titres de l'application de
// bureau), ~/.codex (sessions + session_index), ~/.gemini/antigravity. Brut : --brut, sinon le réglage « brut » de
// config/jacquard.yaml (PC : \\nas\donnees\Brut). Machine : « pc » sous Windows (nom historique),
// « pc-ubuntu » sous Linux (sauf JACQUARD_MACHINE). Titres : un modèle LOCAL (LM Studio, puis Ollama) pour les
// conversations sans vrai titre, au plus --titres-max par passage ; si aucun ne répond, l'heuristique reste.
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { appendFileSync, mkdirSync } from 'node:fs';
import { synchroniser, sourcesLocales, titrerParModele, indexerCopiesBrutes, enrichirDepuisFils, noterTitresAFaire } from '../server/importeurs/incremental.mjs';
import { generateurTitres, FOURNISSEURS_TITRES } from '../server/importeurs/titres.mjs';
import { lireConf, dossierBrut } from '../server/archives-conversations.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const a = process.argv.slice(2);
const opt = { essai: false, json: false, titres: true, titresMax: null, fournisseur: null, modele: null, copiesBrutes: false, titresDifferes: false, siCharge: false, titresSeuls: false };
for (let i = 0; i < a.length; i++) {
  const x = a[i];
  if (x === '--brut') opt.brut = a[++i];
  else if (x === '--racine') opt.racine = a[++i];
  else if (x === '--machine') opt.machine = a[++i];
  else if (x === '--etat') opt.etat = a[++i];
  else if (x === '--claude-projets') opt.claudeProjets = a[++i];
  else if (x === '--essai') opt.essai = true;
  else if (x === '--json') opt.json = true;
  else if (x === '--sans-titres') opt.titres = false;
  else if (x === '--titres-max') opt.titresMax = Number(a[++i]);
  else if (x === '--fournisseur') opt.fournisseur = a[++i];
  else if (x === '--modele') opt.modele = a[++i];
  else if (x === '--copies-brutes') opt.copiesBrutes = true;
  else if (x === '--titres-differes') opt.titresDifferes = true;
  else if (x === '--titres-si-charge') opt.siCharge = true;
  else if (x === '--titres-seuls') opt.titresSeuls = true;
  else if (x === '--recherche') opt.recherche = a[++i];
  else if (x === '--sens') opt.sens = a[++i];
  else if (x === '-h' || x === '--help') { console.log(a0()); process.exit(0); }
}
function a0() { return 'Usage : synchro-conversations.mjs [--brut D | --racine D] [--machine M] [--etat F] [--essai] [--sans-titres] [--titres-max N] [--fournisseur lmstudio|ollama] [--modele NOM] [--copies-brutes] [--recherche FICHIER.db] [--sens FICHIER.db] [--json] [--titres-differes | --titres-si-charge] [--titres-seuls]'; }

const conf = lireConf(ROOT);
const sc = conf.suivi_conversations || {};
const brut = opt.brut ? resolve(opt.brut) : opt.racine ? join(resolve(opt.racine), 'Brut') : dossierBrut(ROOT, conf);
if (!brut) { console.error('Dossier Brut inconnu : --brut, --racine ou réglage « brut ».'); process.exit(2); }
const machine = opt.machine || process.env.JACQUARD_MACHINE || sc.machine || (process.platform === 'win32' ? 'pc' : 'pc-ubuntu');
const dossierEtat = process.platform === 'win32' ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'jacquard') : join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'jacquard');
const etatFichier = opt.etat || join(dossierEtat, `synchro-conversations-${machine}.json`);
const journalFichier = join(dirname(etatFichier), `synchro-conversations-${machine}.log`);
const lignes = [];
const journal = m => { lignes.push(`${new Date().toISOString()} ${m}`); if (!opt.json) console.error(m); };

const t0 = Date.now();
const sources = sourcesLocales({ machine, brut, claudeProjets: opt.claudeProjets || null });
journal(`synchro ${machine} → ${brut} : ${sources.map(s => s.source).join(', ') || 'aucune source'}${opt.essai ? ' (essai)' : ''}`);
let res = { sources: [] };
if (opt.titresSeuls) journal('titres seuls : pas de capture');
else try { res = synchroniser({ brut, machine, sources, etatFichier, essai: opt.essai, journal }); }
catch (e) { journal(`ERREUR ${e.message}`); res = { sources: [], erreur: e.message }; }
for (const s of res.sources) journal(`${s.source.padEnd(12)} ${s.statut.padEnd(15)} ${s.fichiers_changes}/${s.fichiers_vus} fichiers, ${s.conversations?.nouvelles || 0} nouvelles, ${s.conversations?.mises_a_jour || 0} complétées, ${s.conversations?.enrichies || 0} retitrées, ${s.messages_nouveaux} messages (${s.duree_ms} ms)${s.erreur ? ' — ' + s.erreur : ''}`);

// Titres heuristiques et rattachements pour les conversations déjà archivées (source plus relue).
if (!res.erreur && !opt.titresSeuls) { try { const e = enrichirDepuisFils(brut, { essai: opt.essai }); if (e.enrichies) journal(`index : ${e.enrichies} conversation(s) enrichie(s) depuis leurs fils`); } catch (e) { journal(`enrichissement : ${e.message}`); } }

// Titres par un modèle local (le PC seulement : LM Studio / Ollama).
let titres = null;
const noterAFaire = pourquoi => {
  try { const r = noterTitresAFaire(brut, { essai: opt.essai }); titres = { ...(titres || {}), a_faire: r.a_faire }; journal(`titres : ${r.a_faire} à faire (${pourquoi}), notés dans _index/titres-a-faire.json`); }
  catch (e) { journal(`titres à faire : ${e.message}`); }
};
if (opt.titres && !opt.essai && opt.titresDifferes) noterAFaire('tâche horaire sans modèle local');
else if (opt.titres && !opt.essai) {
  let fournisseurs = sc.titres?.fournisseurs || FOURNISSEURS_TITRES;
  if (opt.fournisseur) fournisseurs = [...fournisseurs.filter(f => f.id === opt.fournisseur), ...fournisseurs.filter(f => f.id !== opt.fournisseur)];
  if (opt.modele) fournisseurs = fournisseurs.map((f, i) => (i === 0 ? { ...f, modele: opt.modele } : f));
  const gen = await generateurTitres(fournisseurs, { journal, siCharge: opt.siCharge });
  if (gen) {
    try { titres = await titrerParModele(brut, gen, { plafond: opt.titresMax ?? sc.titres?.plafond ?? 40, journal }); journal(`titres (${gen.fournisseur}) : ${titres.titres} générés sur ${titres.candidats} candidats, ${titres.echecs} échecs`); }
    catch (e) { journal(`titres : ${e.message}`); }
    noterAFaire('reste après ce passage');
  } else { journal(`titres : aucun modèle local ${opt.siCharge ? 'déjà chargé' : 'ne répond'}, titres heuristiques gardés`); noterAFaire('pas de modèle'); }
}
let copies = null;
if (opt.copiesBrutes) { copies = indexerCopiesBrutes(brut, { essai: opt.essai }); journal(`copies brutes : ${copies.total} fichiers, ${copies.nouvelles} nouvelles lignes d'index`); }
let recherche = null;
if (opt.recherche && !opt.essai) { try { const { mettreAJourRecherche } = await import('../server/recherche-conversations.mjs'); recherche = mettreAJourRecherche(brut, resolve(opt.recherche)); journal(`recherche : ${recherche.messages_ajoutes} messages indexés (${recherche.duree_ms} ms)`); } catch (e) { journal(`recherche : ${e.message}`); } }
let sens = null;
if (opt.sens && opt.recherche && !opt.essai) {
  try {
    const { mettreAJourSens } = await import('../server/memoire-sens.mjs');
    const { confPrive } = await import('../server/prive.mjs');
    sens = mettreAJourSens(resolve(opt.recherche), resolve(opt.sens), { prive: confPrive(ROOT) });
    journal(`sens : ${sens.morceaux_ajoutes} morceaux projetés, ${sens.retires} retirés${sens.reappris ? `, modèle réappris (${sens.apprentissage_ms} ms)` : ''} (${sens.duree_ms} ms)`);
  } catch (e) { journal(`sens : ${e.message}`); }
}
// Mémoire des projets (config/projets-epingles.yaml, champ pc) : CLAUDE.md et mémoire Claude Code copiés dans
// Brut/projets/<id>/memoire (ajout ou mise à jour seulement ; quelques petits fichiers .md, rien de lourd).
let memoires = null;
if (!opt.titresSeuls) {
  try {
    const { lireConfEpingles, copierMemoires } = await import('../server/projets-epingles.mjs');
    memoires = copierMemoires(brut, lireConfEpingles(ROOT), { essai: opt.essai });
    const n = Object.values(memoires).reduce((a, x) => a + x.copies, 0);
    if (n) journal(`mémoires de projets : ${n} fichier(s) copié(s) (${Object.entries(memoires).filter(([, x]) => x.copies).map(([k, x]) => `${k} ${x.copies}`).join(', ')})`);
  } catch (e) { journal(`mémoires de projets : ${e.message}`); }
}
journal(`fini en ${Math.round((Date.now() - t0) / 100) / 10} s`);
try { mkdirSync(dirname(journalFichier), { recursive: true }); appendFileSync(journalFichier, lignes.join('\n') + '\n'); } catch {}
if (opt.json) process.stdout.write(JSON.stringify({ ...res, titres, copies, recherche, sens, memoires }));
process.exit(res.sources.some(s => s.statut === 'erreur') || res.erreur ? 1 : 0);
