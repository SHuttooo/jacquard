// Redémarrages automatiques hors noyau (maj.sh auto) : décision (noyau, lots, calme, annonce, verrou), retour arrière,
// tests d'intégration (échecs connus), côté serveur (commit chargé, activité, annonces). Dépôts et dossiers jetables.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decider, resumeCommits, retourArriere, publier, lireJson, AUTO_DEFAUT } from './maj-auto.mjs';
import { bilan, commandesDeNpmTest, scriptDe } from './tests-integration.mjs';
import { createRedemarrageAuto } from '../server/redemarrage-auto.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const MIN = 60e3, T0 = Date.parse('2026-11-27T10:00:00Z');
const A = 'a'.repeat(40), B = 'b'.repeat(40), C2 = 'c'.repeat(40);
// Situation de base : un lot prêt (3 fusions, master immobile depuis 11 min), Jacquard calme.
const base = (x = {}) => ({ maintenant: T0, actif: true, enService: A, head: B, ancetre: true, noyau: [], besoin: true,
  lot: { n: 3, plus_ancien: T0 - 20 * MIN, head: T0 - 11 * MIN }, occupe: 0, activiteAge: 20, promotionEnCours: null, resume: 'fiabilite ; vue', etat: {}, ...x });
const D = x => decider(base(x));

// ---------- Classement noyau / hors noyau, cas simples ----------
check('Coupé (redemarrage_auto inactif) : rien', D({ actif: false }).action === 'rien');
check('Coupé pendant une annonce : annonce retirée', D({ actif: false, etat: { annonce: { id: 'x', etat: 'annonce' } } }).action === 'annuler');
check('Déjà en service : rien', D({ head: A }).action === 'rien');
const n = D({ noyau: ['server/garde.mjs'] });
check('Noyau changé : bloqué, jamais redémarré (phrase de l’utilisateur)', n.action === 'bloque' && /noyau/.test(n.raison) && /garde\.mjs/.test(n.raison), n.raison);
check('Version en service pas ancêtre de master : bloqué', D({ ancetre: false }).action === 'bloque');
check('Dernier essai en échec sur ce commit : bloqué', D({ etat: { echec_head: B } }).action === 'bloque');
check('Commit en service inconnu : rien', D({ enService: null }).action === 'rien');
check('Appliquer / file d’intégration en cours : attendre (même verrou)', D({ promotionEnCours: 'Appliquer' }).action === 'attendre');
check('Seulement web/ (ou docs, tests) : pas de redémarrage', D({ besoin: false, lot: { n: 0 } }).action === 'rien');

// ---------- Lots : 3 fusions + 10 min de calme sur master, ou 45 min, ou 8 fusions ----------
check('1 fusion récente : attendre', D({ lot: { n: 1, plus_ancien: T0 - 10 * MIN, head: T0 - 10 * MIN } }).action === 'attendre');
check('3 fusions mais master bouge encore (5 min) : attendre', D({ lot: { n: 3, plus_ancien: T0 - 20 * MIN, head: T0 - 5 * MIN } }).action === 'attendre');
const a3 = D();
check('3 fusions + master immobile depuis 11 min : annonce', a3.action === 'annoncer' && /3 fusions/.test(a3.annonce.pourquoi), a3.raison);
const a45 = D({ lot: { n: 1, plus_ancien: T0 - 46 * MIN, head: T0 - 46 * MIN } });
check('1 seule fusion mais plus de 45 min : annonce', a45.action === 'annoncer' && /46 min/.test(a45.annonce.pourquoi), a45.annonce?.pourquoi);
const a8 = D({ lot: { n: 8, plus_ancien: T0 - 15 * MIN, head: T0 - 1 * MIN } });
check('Plafond de 8 fusions : annonce même si master vient de bouger', a8.action === 'annoncer' && /plafond/.test(a8.annonce.pourquoi));
check('Réglage local : fusions_min 2 suffit', D({ lot: { n: 2, plus_ancien: T0 - 20 * MIN, head: T0 - 11 * MIN }, conf: { fusions_min: 2 } }).action === 'annoncer');

// ---------- Calme ----------
const occ = D({ occupe: 2 });
check('Jacquard travaille : attendre un moment calme', occ.action === 'attendre' && /2 travail/.test(occ.raison), occ.raison);
check('Activité inconnue (relevé absent) : comme occupé', D({ activiteAge: null, occupe: null }).action === 'attendre');
check('Relevé trop vieux : comme occupé', D({ activiteAge: 600 }).action === 'attendre');
const f = D({ occupe: 1, etat: { attente_calme_depuis: T0 - 61 * MIN } });
check('Toujours occupé après 60 min : annonce forcée (dite dans l’annonce)', f.action === 'annoncer' && f.annonce.force && /conversation tourne/.test(f.annonce.raison));

// ---------- Annonce 2 min avant, puis redémarrage ----------
const e1 = a3.etat;
check('Annonce : 2 min avant', new Date(a3.annonce.a).getTime() - T0 === AUTO_DEFAUT.annonce_s * 1000);
check('Pendant l’annonce : attendre', D({ maintenant: T0 + 60e3, etat: e1 }).action === 'attendre');
const r = D({ maintenant: T0 + 121e3, etat: e1 });
check('Après 2 min : redémarrer (phase notée)', r.action === 'redemarrer' && r.etat.phase?.head === B && r.annonce.etat === 'redemarrage');
check('Activité reprise pendant l’annonce : annonce retirée, redémarrage repoussé', D({ maintenant: T0 + 60e3, etat: e1, occupe: 1 }).action === 'annuler');
const nv = D({ maintenant: T0 + 60e3, etat: e1, head: C2 });
check('Nouveau commit pendant l’annonce : pris dans le même redémarrage', nv.action === 'attendre' && nv.etat.annonce.head === C2);
check('Noyau arrivé pendant l’annonce : annonce retirée', D({ maintenant: T0 + 60e3, etat: e1, noyau: ['config/regles.yaml'] }).action === 'annuler');

// ---------- Verrou ----------
check('Verrou : un redémarrage en cours (< 15 min) n’est jamais relancé', D({ maintenant: T0 + 5 * MIN, etat: r.etat }).action === 'rien');
check('Verrou périmé (passe interrompue > 15 min) : la décision reprend', D({ maintenant: T0 + 20 * MIN, etat: r.etat }).action !== 'rien' || false);

// ---------- Résumé ----------
check('Résumé des fusions lisible', resumeCommits(["abc1234 Merge branch 'fiabilite/reprises-v3'", 'def5678 Correctifs TP4']) === 'fiabilite/reprises-v3 ; Correctifs TP4');

// ---------- Retour arrière (dépôt jetable) ----------
const R = mkdtempSync(join(tmpdir(), 'jacquard-auto-'));
try {
  const g = (...x) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...x], { cwd: R, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  g('init', '-q', '-b', 'master');
  writeFileSync(join(R, 'a.txt'), '1'); g('add', '-A'); g('commit', '-q', '-m', 'un');
  const avant = g('rev-parse', 'HEAD');
  writeFileSync(join(R, 'a.txt'), '2'); g('add', '-A'); g('commit', '-q', '-m', 'deux');
  const apres = g('rev-parse', 'HEAD');
  const data = join(R, 'data'); mkdirSync(join(data, 'dumps'), { recursive: true });
  const sv = join(data, 'dumps', 'jacquard-avant-auto-x.db'); writeFileSync(sv, 'base');
  const fait = retourArriere({ git: a => g(...a), dataDir: data, sauvegarde: sv, de: avant, head: apres, ts: 'T1' });
  check('Retour arrière : master revenu au commit d’avant', g('rev-parse', 'HEAD') === avant && readFileSync(join(R, 'a.txt'), 'utf8') === '1');
  check('Retour arrière : commits gardés sur auto-echec-<ts>', g('rev-parse', 'auto-echec-T1') === apres);
  check('Retour arrière : base remise au prochain démarrage (restaurer.json)', lireJson(join(data, 'deploiements', 'restaurer.json'))?.fichier === sv && fait.length === 3, JSON.stringify(fait));
  // Publication pour l'interface
  const pub = join(data, 'deploiements', 'auto.json');
  publier(pub, { actif: true, action: 'rien', raison: 'à jour', enService: avant, head: avant, evenement: { type: 'redemarrage', resultat: 'ok', vers: avant } });
  check('Résumé publié (dernier redémarrage visible dans Réglages)', lireJson(pub).historique[0].resultat === 'ok' && lireJson(pub).actif === true);

  // ---------- Côté serveur ----------
  const ev = [], notes = [];
  const sa = createRedemarrageAuto({ root: R, dataDir: data, emit: x => ev.push(x), notifier: x => notes.push(x), occupe: () => ({ n: 2, detail: '2 fils' }) });
  const dm = sa.noterDemarrage();
  check('Serveur : commit chargé noté au démarrage', dm.commit === avant && lireJson(join(data, 'deploiements', 'demarre.json')).commit === avant);
  check('Serveur : activité écrite (2 en cours)', sa.noterActivite().occupe === 2 && lireJson(join(data, 'deploiements', 'activite.json')).occupe === 2);
  const an = { id: 'auto-1', etat: 'annonce', le: new Date().toISOString(), a: new Date(Date.now() + 120e3).toISOString(), resume: 'fiabilite', force: false };
  writeFileSync(join(data, 'deploiements', 'annonce.json'), JSON.stringify(an));
  sa.sonder(); sa.sonder();
  check('Serveur : annonce diffusée une seule fois (bandeau + notification)', ev.filter(x => x.partie === 'auto').length === 1 && notes.length === 1 && /2 min/.test(notes[0].titre));
  writeFileSync(join(data, 'deploiements', 'annonce.json'), JSON.stringify({ ...an, etat: 'annulee', raison: 'activité' }));
  sa.sonder();
  check('Serveur : annulation diffusée aussi', ev.filter(x => x.partie === 'auto').length === 2 && ev[1].annonce.etat === 'annulee');
  check('Serveur : état lisible pour Réglages', sa.etat().historique?.length === 1);
} catch (x) { ko++; console.log('ERREUR', x.stack || x.message); }
finally { try { rmSync(R, { recursive: true, force: true }); } catch {} }

// ---------- Tests d'intégration : échecs déjà connus de master ----------
check('Suite lue depuis npm test', commandesDeNpmTest({ scripts: { test: 'node a.mjs && node --no-warnings scripts/test-x.mjs' } }).length === 2 && scriptDe('node --no-warnings scripts/test-x.mjs') === 'scripts/test-x.mjs');
const b1 = bilan([{ script: 'scripts/test-a.mjs', code: 0 }, { script: 'scripts/test-vitesse-coordinateur.mjs', code: 1 }], ['scripts/test-vitesse-coordinateur.mjs']);
check('Échec déjà connu de master : toléré', b1.ok && b1.tolere.length === 1);
const b2 = bilan([{ script: 'scripts/test-a.mjs', code: 1 }], ['scripts/test-vitesse-coordinateur.mjs']);
check('Nouvel échec : bloquant', !b2.ok && b2.nouveaux[0].script === 'scripts/test-a.mjs');

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
