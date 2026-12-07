// Suite complète de la nuit (02/12/2026, server/evolution-suite-nuit.mjs + scripts/suite-nuit.mjs + Pilote) : base et
// dossiers jetables, faux exécuteur à la place de lourd.sh (aucun vrai npm test lancé, sauf deux mini-scripts).
//   - fenêtre 4 h → 6 h (Paris), jamais pendant un lot, une fois par nuit, NAS occupé → nouvel essai ;
//   - comparaison avec la nuit précédente : seuls les NOUVEAUX rouges deviennent des fiches « gênant » (test + 40 lignes) ;
//   - échecs connus (config/tests-connus.yaml du dossier testé) ignorés ; a_resoudre = rouges apparus et pas redevenus verts ;
//   - résultat court dans etat().suite_nuit.
// Usage : node --no-warnings scripts/test-evolution-suite-nuit.mjs
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import YAML from 'yaml';
import { openDb } from '../server/db.mjs';
import { createPiloteEvolution, heureParis } from '../server/pilote-evolution.mjs';
import { doitLancer, comparerRouges, reglageSuiteNuit, lireConnus, dateParisDe } from '../server/evolution-suite-nuit.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 600)}` : ''); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-suite-nuit-'));
const ROOT = join(import.meta.dirname, '..');
const parisLe = (jour, h) => { const d = Date.parse(`2026-12-${String(jour).padStart(2, '0')}T00:00:00Z`) - 6 * 3600e3; for (let i = 0; i < 48; i++) { const t = d + i * 3600e3; if (heureParis(t) === h && dateParisDe(t) === `2026-12-${String(jour).padStart(2, '0')}`) return t + 5 * 60e3; } throw new Error('heure introuvable'); };
const attendre = ms => new Promise(r => setTimeout(r, ms));

// ---------- 1. Pur ----------
console.log('Décisions');
const R0 = { actif: true, heure: 4, fin: 6 };
vrai(doitLancer({ reglage: R0, heure: 4, date: 'd' }).ok && doitLancer({ reglage: R0, heure: 5, date: 'd' }).ok, '4 h et 5 h : on lance');
vrai(!doitLancer({ reglage: R0, heure: 3, date: 'd' }).ok && !doitLancer({ reglage: R0, heure: 6, date: 'd' }).ok && /hors fenêtre/.test(doitLancer({ reglage: R0, heure: 14, date: 'd' }).raison), '3 h, 6 h, 14 h : hors fenêtre');
vrai(/lot\(s\) du Pilote en cours/.test(doitLancer({ reglage: R0, heure: 4, date: 'd', lotsEnCours: 1 }).raison), 'un lot en cours : la suite attend');
vrai(/déjà passée/.test(doitLancer({ reglage: R0, heure: 5, date: 'd', etat: { date: 'd', statut: 'fini' } }).raison) && doitLancer({ reglage: R0, heure: 5, date: 'd', etat: { date: 'd', statut: 'occupe' } }).ok
  && doitLancer({ reglage: R0, heure: 4, date: 'd2', etat: { date: 'd', statut: 'fini' } }).ok, 'une fois par nuit ; « occupé » se réessaie ; la nuit suivante repart');
vrai(!doitLancer({ reglage: { actif: false }, heure: 4, date: 'd' }).ok && !doitLancer({ reglage: R0, heure: 4, date: 'd', boucleActive: false }).ok, 'coupée (réglage ou boucle Évolution) : jamais');
const c1 = comparerRouges({ avant: { rouges: [{ test: 'a' }], a_resoudre: ['a'] }, rouges: [{ test: 'a' }, { test: 'b' }, { test: 'k' }], connus: ['k'] });
vrai(c1.nouveaux.map(x => x.test).join() === 'b' && c1.a_resoudre.sort().join() === 'a,b', 'nouveaux = absents la nuit d’avant et hors connus ; a_resoudre garde ceux encore rouges', JSON.stringify(c1));
vrai(comparerRouges({ avant: { rouges: [{ test: 'a' }], a_resoudre: ['a'] }, rouges: [] }).a_resoudre.length === 0, 'redevenu vert : sort de a_resoudre');
vrai(lireConnus('# x\nechecs_connus:\n  - scripts/test-x.mjs   # note\n  - "scripts/test-y.mjs"\nautre: 1\n  - z\n').join() === 'scripts/test-x.mjs,scripts/test-y.mjs', 'lireConnus : liste echecs_connus seulement');
vrai(reglageSuiteNuit({ heure: 99 }).heure === 4 && reglageSuiteNuit().delai_h === 3, 'réglages absurdes → défauts');
vrai(reglageSuiteNuit().actif === false && !doitLancer({ reglage: {}, heure: 4, date: 'd' }).ok, 'coupée par défaut dans le code (seul jacquard.yaml l’active)');
const cfg = YAML.parse(readFileSync(join(ROOT, 'config', 'jacquard.yaml'), 'utf8'));
vrai(typeof cfg.evolution?.suite_nuit?.actif === 'boolean' && cfg.evolution.suite_nuit.heure === 4 && cfg.evolution.suite_nuit.fin === 6, `jacquard.yaml › evolution.suite_nuit : 4 h → 6 h, actif: ${cfg.evolution?.suite_nuit?.actif} (coupée tant que les plafonds du NAS ne sont pas validés)`, JSON.stringify(cfg.evolution?.suite_nuit));

// ---------- 2. scripts/suite-nuit.mjs sur un mini-dossier (deux scripts, un rouge) ----------
console.log('Lanceur');
const mini = join(dir, 'mini'); mkdirSync(join(mini, 'scripts'), { recursive: true });
writeFileSync(join(mini, 'scripts', 'test-vert.mjs'), "console.log('vert');\n");
writeFileSync(join(mini, 'scripts', 'test-rouge.mjs'), "for (let i = 0; i < 60; i++) console.log('ligne ' + i);\nconsole.log('ÉCHEC cas x');\nprocess.exit(1);\n");
writeFileSync(join(mini, 'package.json'), JSON.stringify({ scripts: { test: 'node --no-warnings scripts/test-rouge.mjs && node --no-warnings scripts/test-vert.mjs' } }));
const sortieMini = join(dir, 'mini.json');
const sp = spawnSync(process.execPath, [join(ROOT, 'scripts', 'suite-nuit.mjs'), '--dir', mini, '--sortie', sortieMini], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
const rm = existsSync(sortieMini) ? JSON.parse(readFileSync(sortieMini, 'utf8')) : null;
vrai(sp.status === 1 && rm?.n === 2 && rm.rouges.length === 1 && rm.rouges[0].test === 'scripts/test-rouge.mjs', 'suite-nuit.mjs : continue après un rouge (2 scripts passés, 1 rouge), sortie 1', sp.stdout + sp.stderr);
vrai(rm && rm.rouges[0].fin.split('\n').length === 40 && /ÉCHEC cas x/.test(rm.rouges[0].fin) && !/ligne 20\b/.test(rm.rouges[0].fin), '« fin » = 40 dernières lignes de sortie', rm?.rouges?.[0]?.fin);

// ---------- 3. Pilote ----------
console.log('Pilote');
const db = openDb(join(dir, 'j.db'));
if (!db.getProject('jacquard-next')) db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
const nextDir = join(dir, 'next'); mkdirSync(join(nextDir, 'config'), { recursive: true });
// Faille 7 (03/12) : les échecs connus viennent de la version EN SERVICE ; le tests-connus.yaml de next (qu'un lot pourrait
// modifier) est ignoré, même s'il tolère test-a.
writeFileSync(join(nextDir, 'config', 'tests-connus.yaml'), 'echecs_connus:\n  - scripts/test-connu.mjs\n  - scripts/test-a.mjs\n');
const connusEnService = () => 'echecs_connus:\n  - scripts/test-connu.mjs\n';
const evoDir = join(dir, 'evolution');
const fichesCreees = [];
const autoAm = { fiches: () => [], suivreFiche: () => ({ ok: true }), evolution: o => { fichesCreees.push(o); return { ok: true, fiche: `f${fichesCreees.length}` }; } };
let rougesNuit = [], occupe = false; const appels = [];
const executer = (cmd, args, o) => {
  appels.push({ cmd, args, cwd: o.cwd, delai_s: o.delai_s });
  if (occupe) return { code: 75, sortie: 'lourd.sh : ABANDON', occupe: true };
  const s = args[args.indexOf('--sortie') + 1];
  writeFileSync(s, JSON.stringify({ commit: 'abc1234567', n: 150, rouges: rougesNuit.map(t => ({ test: t, code: 1, duree_s: 3, fin: `sortie de ${t}\nÉCHEC` })), debut: 'x', fin: 'y' }));
  return { code: rougesNuit.length ? 1 : 0, sortie: '' };
};
let maintenant = parisLe(3, 14);
const P = createPiloteEvolution({ db, runner: { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() }, autoAm, root: ROOT, chantiers: { assurer: () => null },
  reglages: () => ({ suite_nuit: { actif: true, heure: 4, fin: 6, dossier: nextDir }, quota: { actif: false } }), dossierEvolution: () => evoDir, maintenant: () => maintenant, executer, connusEnService });
P.tick(); await attendre(30);
vrai(appels.length === 0, '14 h : rien lancé');
// Un lot en cours à 4 h : la suite attend.
db.raw.prepare(`INSERT INTO evolution_lots(fiche, titre, thread_id, task_id, etat, cree_le) VALUES ('x', 'lot', 'th', 1, 'verification', ?)`).run(new Date(maintenant).toISOString());
maintenant = parisLe(4, 4); P.tick(); await attendre(30);
vrai(appels.length === 0, '4 h avec un lot en vérification : la suite attend');
db.raw.prepare(`UPDATE evolution_lots SET etat = 'livre'`).run();
// NAS occupé : statut « occupé », nouvel essai au tick suivant.
occupe = true; P.tick(); await attendre(30);
vrai(appels.length === 1 && P.etat().suite_nuit?.statut === 'occupe', 'NAS occupé : statut « occupé »', JSON.stringify(P.etat().suite_nuit));
occupe = false; rougesNuit = ['scripts/test-a.mjs', 'scripts/test-connu.mjs'];
maintenant += 10 * 60e3; P.tick(); await attendre(50);
const a = appels.at(-1);
vrai(appels.length === 2 && a.cmd === process.execPath && a.args.some(x => /scripts[\\/]suite-nuit\.mjs$/.test(x)) && a.args.includes('--dir') && a.args.includes(nextDir) && a.cwd === nextDir && a.delai_s === 3 * 3600,
  'nouvel essai : node scripts/suite-nuit.mjs --dir <next> (via lancerProc du Pilote, donc lourd.sh sur le NAS), délai 3 h', JSON.stringify(a));
const e1 = P.etat().suite_nuit;
vrai(e1?.statut === 'fini' && e1.nouveaux.join() === 'scripts/test-a.mjs' && /150 scripts, 2 rouge\(s\), 1 nouveau/.test(e1.resume), 'première nuit : test-a nouveau, test-connu ignoré (tests-connus.yaml)', JSON.stringify(e1));
vrai(fichesCreees.length === 1 && fichesCreees[0].gravite === 'genant' && /test-a\.mjs est rouge sur next/.test(fichesCreees[0].titre) && /sortie de scripts\/test-a\.mjs/.test(fichesCreees[0].constat) && fichesCreees[0].signal === 'suite-nuit:scripts/test-a.mjs',
  'une fiche « gênant » : nom du test, fin de sortie, signal pour éviter les doublons', JSON.stringify(fichesCreees[0]));
vrai(existsSync(join(evoDir, 'suite-nuit.json')) && JSON.parse(readFileSync(join(evoDir, 'suite-nuit.json'), 'utf8')).rouges.length === 2, 'référence écrite dans donnees/evolution/suite-nuit.json');
maintenant += 20 * 60e3; P.tick(); await attendre(30);
vrai(appels.length === 2, 'même nuit : pas relancée');
// Nuit suivante : test-a encore rouge, test-b nouveau.
rougesNuit = ['scripts/test-a.mjs', 'scripts/test-b.mjs', 'scripts/test-connu.mjs'];
maintenant = parisLe(5, 4); P.tick(); await attendre(50);
const e2 = P.etat().suite_nuit;
vrai(appels.length === 3 && e2.nouveaux.join() === 'scripts/test-b.mjs' && fichesCreees.length === 2 && e2.a_resoudre.sort().join() === 'scripts/test-a.mjs,scripts/test-b.mjs', 'nuit 2 : seul test-b donne une fiche ; a_resoudre = a et b', JSON.stringify(e2));
// Nuit 3 : identique.
maintenant = parisLe(6, 5); P.tick(); await attendre(50);
const e3 = P.etat().suite_nuit;
vrai(appels.length === 4 && fichesCreees.length === 2 && e3.nouveaux.length === 0 && /identique/.test(e3.resume), 'nuit 3 identique : aucune fiche', JSON.stringify(e3));
// Nuit 4 : tout vert sauf le connu.
rougesNuit = ['scripts/test-connu.mjs'];
maintenant = parisLe(7, 4); P.tick(); await attendre(50);
vrai(P.etat().suite_nuit.a_resoudre.length === 0, 'nuit 4 : a et b redevenus verts → plus rien à résoudre');
vrai(P.etat().suite_nuit.commit === 'abc1234567' && P.etat().suite_nuit.n === 150 && P.etat().suite_nuit.hors_connus.length === 0, 'état : commit testé, nombre de scripts, aucun rouge hors connus (verte pour la mise en service seule)', JSON.stringify(P.etat().suite_nuit));
vrai(e1.hors_connus.join() === 'scripts/test-a.mjs', 'nuit 1 : test-a rouge hors connus (le tests-connus.yaml de next ne l’excuse pas)', JSON.stringify(e1));
// 6 h : trop tard.
maintenant = parisLe(8, 6); P.tick(); await attendre(30);
vrai(appels.length === 5, '6 h : hors fenêtre, pas lancée');

// ---------- 4. Redémarrage pendant la suite, suite et lot au même passage (faille 7) ----------
console.log('Redémarrage et passage');
db.raw.prepare(`UPDATE evolution_etat SET v = ? WHERE k = 'suite_nuit'`).run(JSON.stringify({ date: '2026-12-09', statut: 'en_cours', debut: 'x' }));
const P2 = createPiloteEvolution({ db, runner: { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() }, autoAm, root: ROOT, chantiers: { assurer: () => null },
  reglages: () => ({ suite_nuit: { actif: true, heure: 4, fin: 6, dossier: nextDir }, quota: { actif: false } }), dossierEvolution: () => evoDir, maintenant: () => maintenant, executer, connusEnService });
vrai(P2.etat().suite_nuit.statut === 'interrompu', '« en_cours » laissé par le processus précédent → « interrompu » au démarrage', JSON.stringify(P2.etat().suite_nuit));
// Même nuit (9 → 4 h 10) : relancée ; et le passage qui la lance ne lance aucun lot.
let lancerSuite; const executerLent = (cmd, args, o) => new Promise(r => { lancerSuite = () => r(executer(cmd, args, o)); });
const fichesP3 = [{ id: 'cccccccccccc', gravite: 'genant', titre: 'Un tri', statut: 'nouveau', occurrences: 3 }];
const P3 = createPiloteEvolution({ db, runner: { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() }, autoAm: { ...autoAm, fiches: () => fichesP3 }, root: ROOT, chantiers: { assurer: () => null },
  reglages: () => ({ suite_nuit: { actif: true, heure: 4, fin: 6, dossier: nextDir }, quota: { actif: false } }), dossierEvolution: () => evoDir, maintenant: () => maintenant, executer: executerLent, connusEnService });
maintenant = parisLe(9, 4, 10);
const n0 = appels.length;
const pp = P3.passage({ origine: 'test' }); await attendre(30);
vrai(pp.rien && /suite complète de la nuit en cours/.test(pp.info) && !db.raw.prepare(`SELECT COUNT(*) n FROM evolution_lots WHERE fiche = 'cccccccccccc'`).get().n, 'suite interrompue relancée ; le même passage ne lance aucun lot', JSON.stringify(pp));
lancerSuite?.(); await attendre(50);
vrai(appels.length === n0 + 1 && P3.etat().suite_nuit.statut === 'fini', 'puis la suite finit', JSON.stringify(P3.etat().suite_nuit));

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
