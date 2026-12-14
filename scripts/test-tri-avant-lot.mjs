// Tri léger avant lot (08/12). Nuit du 07 au 08/12 : 5 lots sur 12 vides (fiche déjà corrigée, non reproductible, avis 3/5,
// fourre-tout). Avant un chantier, le Pilote trie la fiche : règles gratuites (commit de next qui cite la fiche, erreur
// automatique muette depuis 72 h, avis), puis petit modèle (ACTIONNABLE / DÉJÀ CORRIGÉE / NON ACTIONNABLE / À DÉCOUPER).
// Une fiche écartée passe « à vérifier », sans lot ni place. Dépôt git et dossiers jetables, faux modèle, aucun réseau.
//   node scripts/test-tri-avant-lot.mjs
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createCompetences } from '../server/competences.mjs';
import { createAutoAmelioration } from '../server/auto-amelioration.mjs';
import { createRetoursEvolution } from '../server/retours-evolution.mjs';
import { createPiloteEvolution, heureParis, SUITE_GARDE } from '../server/pilote-evolution.mjs';
import { createChantiers, ENV_GIT_AGENT } from '../server/chantiers.mjs';
import { triSansModele, lireTri, triValable, estErreurAuto, promptTri, REGLAGES_TRI, verdictPourFiche } from '../server/tri-fiche.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };
const attendre = async (f, ms = 4000) => { const t0 = Date.now(); for (;;) { const x = f(); if (x) return x; if (Date.now() - t0 > ms) return null; await new Promise(r => setTimeout(r, 20)); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-tri-lot-'));
const root = join(dir, 'depot');
const env = { ...process.env, ...ENV_GIT_AGENT };
const g = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const parisA = h => { const d = Date.parse('2026-12-08T00:00:00Z'); for (let i = 0; i < 48; i++) { const t = d + i * 3600e3; if (heureParis(t) === h) return t; } return d; };

try {
  // ------------------------------------------------------------------ 1. Pur
  const T0 = Date.parse('2026-12-08T10:00:00Z');
  check('règle : un commit de next cite la fiche → déjà corrigée', triSansModele({ id: 'aaaaaaaaaaaa', titre: 'x' }, { commitsCitant: () => ['abc1234 fix (aaaaaaaaaaaa)'], maintenant: T0 })?.verdict === 'deja_corrige');
  check('règle : avis « notée 3/5 » → pas actionnable', triSansModele({ id: 'b', titre: 'Réponse notée 3/5 par l’utilisateur dans « X »' }, { maintenant: T0 })?.verdict === 'non_actionnable');
  check('règle : critiques regroupées (source critique) → pas actionnable', triSansModele({ id: 'b', titre: 'L’utilisateur corrige ou critique des réponses dans « Jacquard »', source: 'critique' }, { maintenant: T0 })?.verdict === 'non_actionnable');
  const muette = { id: 'c', titre: "L'outil fiche_projet échoue : paramètre manquant", signal: 'outil:fiche_projet', origine: 'serveur', derniere: '2026-12-04T10:00:00Z' };
  check('règle : erreur automatique muette depuis plus de 72 h → à vérifier', triSansModele(muette, { maintenant: T0 })?.verdict === 'a_verifier');
  check('règle : erreur automatique revenue il y a 10 h → au modèle', triSansModele({ ...muette, derniere: '2026-12-08T00:00:00Z' }, { maintenant: T0 }) === null);
  check('règle : demande de l’utilisateur jamais écartée pour silence', triSansModele({ ...muette, origine: 'proprio', source: 'bouton' }, { maintenant: T0 }) === null && !estErreurAuto({ ...muette, origine: 'proprio' }));
  check('règle : fiche priorisée à la main jamais écartée sur un indice (avis, silence)', triSansModele({ ...muette, titre: 'notée 2/5', priorite: 1 }, { maintenant: T0 }) === null);
  check('règle : fiche priorisée déjà citée par un commit → déjà corrigée quand même', triSansModele({ id: 'd', priorite: 1 }, { commitsCitant: () => ['abc d'] })?.verdict === 'deja_corrige');
  check('modèle : ACTIONNABLE', lireTri('TRI : ACTIONNABLE — le motif est trop large').verdict === 'actionnable');
  check('modèle : DÉJÀ CORRIGÉE (gras, accents absents)', lireTri('**TRI : DEJA CORRIGEE** — f339a1ff').verdict === 'deja_corrige');
  check('modèle : NON ACTIONNABLE', lireTri('TRI : NON ACTIONNABLE — avis subjectif').verdict === 'non_actionnable');
  const dec = lireTri('TRI : À DÉCOUPER — les photos famille sont lentes ; l\'oral d\'anglais est mal noté');
  check('modèle : À DÉCOUPER → sous-fiches lues', dec.verdict === 'a_decouper' && dec.parties.length === 2, JSON.stringify(dec));
  check('modèle : réponse illisible → ACTIONNABLE (le tri n’empêche jamais un vrai lot)', lireTri('je pense que oui').verdict === 'actionnable');
  // 08/12 : réponses réelles du petit modèle (fiches 962da9b1db09 et 4395978fc337), deux conclusions sur UNE ligne.
  check('modèle : « DÉJÀ CORRIGÉE — x ? Non … donc TRI : ACTIONNABLE » sur une ligne → ACTIONNABLE (dernière conclusion)',
    lireTri('TRI : DÉJÀ CORRIGÉE — 3043fa60 ? Non : aucun commit ne touche l\'affichage des icônes, donc TRI : ACTIONNABLE — la liste affiche la même étoile').verdict === 'actionnable');
  check('modèle : la raison s\'arrête au TRI suivant', lireTri('TRI : DÉJÀ CORRIGÉE — a ? Non, TRI : ACTIONNABLE — défaut précis').raison === 'défaut précis');
  check('modèle : une seule conclusion DÉJÀ CORRIGÉE reste lue', lireTri('TRI : DÉJÀ CORRIGÉE — f339a1ff corrige le motif').verdict === 'deja_corrige');
  check('fiche priorisée : « déjà corrigée » du modèle n\'écarte pas (lot lancé)', verdictPourFiche({ priorite: 0.8 }, { verdict: 'deja_corrige', raison: 'x' }).verdict === 'actionnable');
  check('fiche priorisée : « non actionnable » du modèle n\'écarte pas', verdictPourFiche({ priorite: 2 }, { verdict: 'non_actionnable', raison: 'x' }).verdict === 'actionnable');
  check('fiche priorisée : la découpe reste appliquée', verdictPourFiche({ priorite: 1 }, { verdict: 'a_decouper', parties: ['a', 'b'] }).verdict === 'a_decouper');
  check('fiche non priorisée : « déjà corrigée » du modèle écarte toujours', verdictPourFiche({}, { verdict: 'deja_corrige', raison: 'x' }).verdict === 'deja_corrige');
  check('modèle : découpe sans sous-fiches → ACTIONNABLE', lireTri('TRI : À DÉCOUPER — trop vague').verdict === 'actionnable');
  check('verdict gardé tant que la fiche ne change pas, 24 h au plus', triValable({ derniere: 'A', pilote: { tri: { verdict: 'actionnable', le: new Date(T0).toISOString(), derniere: 'A' } } }, { maintenant: T0 + 3600e3 })
    && !triValable({ derniere: 'B', pilote: { tri: { verdict: 'actionnable', le: new Date(T0).toISOString(), derniere: 'A' } } }, { maintenant: T0 })
    && !triValable({ derniere: 'A', pilote: { tri: { verdict: 'actionnable', le: new Date(T0).toISOString(), derniere: 'A' } } }, { maintenant: T0 + 25 * 3600e3 }));
  for (const [nom, le] of [['illisible', 'date inconnue'], ['futur', new Date(T0 + 1).toISOString()], ['à échéance', new Date(T0 - 24 * 3600e3).toISOString()]]) {
    const tri = { verdict: 'actionnable', le, derniere: 'A' };
    check(`verdict ${nom} écarté`, triValable({ derniere: 'A', pilote: { tri } }, { maintenant: T0, reglages: { validite_h: 24 } }) === null);
  }
  check('invite : fiche et derniers commits de next', /# Fiche f1 \[genant\] : Titre/.test(promptTri({ id: 'f1', titre: 'Titre', gravite: 'genant' }, { commits: ['abc un'] })) && /- abc un/.test(promptTri({ id: 'f1' }, { commits: ['abc un'] })));
  check('réglage par défaut : petit modèle, effort bas', REGLAGES_TRI.modele === 'claude:haiku' && REGLAGES_TRI.effort === 'low' && REGLAGES_TRI.actif === true);

  // ------------------------------------------------------------------ 2. Pilote
  for (const d of ['server', 'scripts', 'config']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'data/\nnode_modules\n');
  writeFileSync(join(root, 'server', 'outil.mjs'), 'export const v = 1;\n');
  writeFileSync(join(root, 'config', 'protege.yaml'), "noyau:\n  - '^server/garde\\.mjs$'\n");
  for (const t of SUITE_GARDE) writeFileSync(join(root, t), '// garde\n');
  g(['init', '-q', '-b', 'master']); g(['add', '-A']); g(['commit', '-qm', 'base']);
  g(['branch', 'next']); g(['worktree', 'add', '-q', join(root, 'data', 'jacquard-next'), 'next']);
  const chantiers = createChantiers({ root });
  const db = openDb(join(dir, 'u.db'));
  db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
  const proj = db.createProject({ name: 'Projet essai', niveau: 'edition' });
  const bus = new EventEmitter();
  const runner = { bus, emit: ev => bus.emit('ev', ev), runTask: () => {}, chantiers };
  const evoDir = join(dir, 'next-donnees', 'evolution');
  let maintenant = parisA(10);
  const autoAm = createAutoAmelioration({ db, competences: createCompetences({ root, dataDir: join(dir, 'data'), db }), runner, dossierEvolution: () => evoDir, maintenant: () => maintenant });
  const retours = createRetoursEvolution({ db, autoAm, runner, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc') }).brancher();
  let reponseTri = 'TRI : ACTIONNABLE — défaut précis', appelsTri = [], triActif = true;
  const appelerMoteur = async o => { appelsTri.push(o); await new Promise(r => setTimeout(r, 15)); return { ok: true, texte: reponseTri, modele_exact: 'claude:haiku-x' }; };
  const P = createPiloteEvolution({ db, runner, autoAm, retours, root, chantiers, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc'), maintenant: () => maintenant,
    reglages: () => ({ essai: { actif: false }, par_passage: 1, plafond_jour: 50, simultanes: 1, intervalle_h: 0, relecture: false, banc_interface: false, tri: { actif: triActif } }),
    executer: () => ({ code: 0, sortie: 'ok' }), essaiDemarrage: async () => ({ ok: true }),
    appelerMoteur });
  const fiche = id => autoAm.fiches().find(f => f.id === id) || {};
  const lots = () => db.raw.prepare('SELECT * FROM evolution_lots ORDER BY id').all();
  const signaler = (titre, extra = {}) => retours.signaler({ source: 'agent', titre, gravite: 'genant', project_id: proj.id, ...extra })?.fiche;
  const fermerLots = () => db.raw.prepare(`UPDATE evolution_lots SET etat = 'abandonne'`).run();

  // a) fiche déjà citée par un commit de next → écartée sans modèle, sans lot.
  const fA = signaler('Le total arrondit mal les centimes');
  g(['commit', '-q', '--allow-empty', '-m', `fix : arrondi des centimes (fiche ${fA})`], join(root, 'data', 'jacquard-next'));
  let r = P.passage({ origine: 'test' });
  check('déjà citée par un commit de next → « à vérifier », aucun lot, aucun appel au modèle', fiche(fA).statut === 'a_verifier' && !lots().length && !appelsTri.length && fiche(fA).pilote?.tri?.verdict === 'deja_corrige', JSON.stringify({ r, st: fiche(fA).statut, lots: lots().length }));

  // b) fiche « avis » → écartée sans modèle.
  const fB = signaler('Réponse notée 3/5 par l’utilisateur dans « Trancher le meilleur choix »');
  r = P.passage({ origine: 'test' });
  check('avis 3/5 → « à vérifier » (pas actionnable), aucun lot', fiche(fB).statut === 'a_verifier' && !lots().length && /pas un défaut précis/.test(fiche(fB).pilote?.tri?.raison || ''), JSON.stringify(fiche(fB).pilote));

  // c) fiche ordinaire → petit modèle ; ACTIONNABLE → lot lancé à la fin du tri.
  const fC = signaler('La date du rappel est décalée d’un jour');
  r = P.passage({ origine: 'test' });
  check('fiche ordinaire : le passage attend le tri (aucun lot tout de suite)', r.rien && r.tri === fC && !lots().length, JSON.stringify(r));
  await attendre(() => appelsTri.length);
  check('tri sur le petit modèle, sans outil de chantier (sélection claude:haiku, effort bas, kind tri_fiche)', appelsTri.length === 1 && appelsTri[0].selection === 'claude:haiku' && appelsTri[0].effort === 'low' && appelsTri[0].run?.kind === 'tri_fiche' && /décalée/.test(appelsTri[0].prompt), JSON.stringify(appelsTri.map(a => [a.selection, a.effort, a.run, a.prompt.slice(0, 80)])));
  const lC = await attendre(() => lots().find(l => l.fiche === fC));
  check('ACTIONNABLE → chantier lancé aussitôt après le tri', !!lC && fiche(fC).pilote?.tri?.verdict === 'actionnable', JSON.stringify(lots()));
  fermerLots();

  // d) DÉJÀ CORRIGÉE par le modèle → aucun lot.
  reponseTri = 'TRI : DÉJÀ CORRIGÉE — f339a1ff met l’outil dans le noyau';
  const fD = signaler('Le résumé du fil coupe le dernier mot');
  P.passage({ origine: 'test' });
  await attendre(() => fiche(fD).statut === 'a_verifier');
  check('DÉJÀ CORRIGÉE (modèle) → « à vérifier » avec la raison, aucun lot', fiche(fD).statut === 'a_verifier' && !lots().some(l => l.fiche === fD) && /f339a1ff/.test(fiche(fD).pilote?.tri?.raison || ''));

  // e) À DÉCOUPER → sous-fiches créées, l'originale à vérifier.
  reponseTri = 'TRI : À DÉCOUPER — l’export CSV perd les accents ; le compteur de tâches reste à zéro';
  const fE = signaler('Plusieurs soucis vus dans le tableau de bord');
  P.passage({ origine: 'test' });
  await attendre(() => fiche(fE).statut === 'a_verifier');
  const nees = autoAm.fiches().filter(f => /export CSV perd|compteur de tâches/.test(f.titre));
  check('À DÉCOUPER → 2 sous-fiches nées, l’originale à vérifier, aucun lot pour elle', nees.length === 2 && fiche(fE).statut === 'a_verifier' && !lots().some(l => l.fiche === fE), JSON.stringify(nees.map(f => f.titre)));
  await attendre(() => lots().some(l => nees.some(n => n.id === l.fiche)), 1000); fermerLots();
  for (const n of nees) retours.lireFiche && autoAm.suivreFiche(n.id, { statut: 'ecarte', raison: 'test' });

  // f) tri en panne (modèle indisponible) → le lot part quand même.
  reponseTri = null;
  const vraiAppel = appelerMoteur;
  const fF = signaler('Le titre du projet ne se met pas à jour');
  const P2 = P; // même pilote : on change la réponse du faux modèle
  appelsTri.length = 0;
  reponseTri = 'réponse sans ligne tri';
  P2.passage({ origine: 'test' });
  const lF = await attendre(() => lots().find(l => l.fiche === fF));
  check('réponse illisible du modèle → le lot part quand même (le tri ne bloque jamais un vrai défaut)', !!lF);
  fermerLots();

  // g) verdict gardé : pas de second appel au modèle pour la même fiche inchangée.
  const avant = appelsTri.length;
  autoAm.suivreFiche(fF, { statut: 'nouveau', raison: 'test : relance' });
  P.passage({ origine: 'test' });
  const lF2 = await attendre(() => lots().filter(l => l.fiche === fF).length >= 2);
  check('verdict ACTIONNABLE gardé (fiche inchangée) → relancée sans nouvel appel au modèle', !!lF2 && appelsTri.length === avant, `${appelsTri.length} vs ${avant}`);
  fermerLots();

  // h) tri coupé dans les réglages → comportement d'avant (lot immédiat, aucun appel).
  triActif = false; appelsTri.length = 0;
  const fH = signaler('Le bouton Exporter ne répond pas');
  r = P.passage({ origine: 'test' });
  check('evolution.tri.actif: false → lot lancé tout de suite, aucun appel au modèle', lots().some(l => l.fiche === fH) && !appelsTri.length, JSON.stringify(r));
  fermerLots(); triActif = true;

  // i) sans moteur joignable → lot lancé tout de suite (pas de tri modèle possible).
  const P3 = createPiloteEvolution({ db, runner, autoAm, retours, root, chantiers, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc'), maintenant: () => maintenant,
    reglages: () => ({ essai: { actif: false }, par_passage: 1, plafond_jour: 50, simultanes: 1, intervalle_h: 0, relecture: false, banc_interface: false }),
    executer: () => ({ code: 0, sortie: 'ok' }), essaiDemarrage: async () => ({ ok: true }) });
  const fI = signaler('Le compteur de pièces jointes est faux');
  P3.passage({ origine: 'test' });
  check('aucun moteur pour trier → lot lancé tout de suite', lots().some(l => l.fiche === fI));
  void vraiAppel;
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
