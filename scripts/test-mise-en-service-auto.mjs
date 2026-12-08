// Mise en service seule « si vert » (P2, 02/12/2026 : server/accord-deploiement.mjs › verifierAuto + server/mise-en-service-auto.mjs).
// Dépôt git jetable (master = en service, next), base jetable, fausse porte d'Appliquer : aucun vrai déploiement.
// Couvre : mode par défaut « ok next » ; refus hors fenêtre ; refus fichier noyau et fichier exclu ; plafond 2 par jour ;
// lot pas vérifié ; commit hors lot ; suite de la nuit rouge ; déploiement appelé (même chemin que deployer_next) quand
// tout est vert ; résumé après coup ; retour arrière → fiche bloquante + pause jusqu'à « ok auto ».
// Nouveaux tests (03/12) : un scripts/test-*.mjs AJOUTÉ passe seul ; modifié, supprimé, renommé, tests-connus.yaml ou lanceur : exclu.
// Usage : node --no-warnings scripts/test-mise-en-service-auto.mjs
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { openDb } from '../server/db.mjs';
import { reglagesAccord, verifierAuto, dansFenetre, EXCLUS_AUTO } from '../server/accord-deploiement.mjs';
import { createMiseEnServiceAuto, lotNonVert, heureParisDecimale, dateParis } from '../server/mise-en-service-auto.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 700)}` : ''); } };
const ROOT = join(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-auto-si-vert-'));
const parisA = (h, jour = 3) => { const d = Date.parse(`2026-12-0${jour}T00:00:00Z`) - 3 * 3600e3; for (let i = 0; i < 30; i++) { const t = d + i * 3600e3; if (Math.floor(heureParisDecimale(t)) === h) return t + 10 * 60e3; } throw new Error('heure'); };

// ---------- 1. Réglages et décision pure ----------
console.log('Réglages (noyau)');
const protegeEnService = readFileSync(join(ROOT, 'config', 'protege.yaml'), 'utf8');
// Versions « ok next » et « si vert » du protege.yaml du dépôt, quel que soit le mode qu'il porte.
const OKNEXT = protegeEnService.replace(/^  mode: \w+/m, '  mode: ok_next');
const rDefaut = reglagesAccord(OKNEXT);
vrai(rDefaut.mode === 'ok_next' && rDefaut.actif && rDefaut.phrases[0] === 'ok next', 'protege.yaml en mode ok_next : lu ok_next, « ok next » toujours valable', JSON.stringify({ mode: rDefaut.mode }));
vrai(['ok_next', 'auto_si_vert'].includes(reglagesAccord(protegeEnService).mode), `protege.yaml du dépôt : mode ${reglagesAccord(protegeEnService).mode}`);
vrai(reglagesAccord('').mode === 'ok_next' && reglagesAccord('accord_deploiement:\n  mode: n_importe_quoi\n').mode === 'ok_next', 'mode absent ou inconnu → ok_next');
const AUTO = protegeEnService.replace(/^  mode: \w+/m, '  mode: auto_si_vert');
const R = reglagesAccord(AUTO);
vrai(R.mode === 'auto_si_vert' && R.auto.par_jour === 8 && R.auto.fenetre.join() === '00:00,07:00' && R.auto.calme_min === 30 && R.auto.suite === 'derniere_verte', 'auto_si_vert (livraison au fil de l’eau, 07/12) : 8 par 24 h, 00:00 → 07:00, calme 30 min, dernière suite verte');
vrai(reglagesAccord('accord_deploiement:\n  mode: auto_si_vert\n  auto:\n    par_jour: 9\n').auto.par_jour === 8, 'par_jour plafonné à 8 même si protege.yaml dit plus');
{ const d = reglagesAccord('accord_deploiement:\n  mode: auto_si_vert\n').auto, x = reglagesAccord('accord_deploiement:\n  auto:\n    suite: autre\n').auto;
  vrai(d.par_jour === 2 && d.suite === 'meme_commit' && d.fenetre.join() === '02:00,06:00' && x.suite === 'meme_commit', 'sans réglage : 2 par 24 h, 02:00 → 06:00, suite sur le même commit (défaut strict)'); }
vrai(reglagesAccord('accord_deploiement:\n  auto:\n    exclus: ["^web/x"]\n').auto.exclus.length === EXCLUS_AUTO.length + 1, 'exclus de protege.yaml : AJOUTÉS à la liste du code, jamais en moins');
vrai(dansFenetre(2, ['02:00', '06:00']) && dansFenetre(5.99, ['02:00', '06:00']) && !dansFenetre(6, ['02:00', '06:00']) && !dansFenetre(1.9, ['02:00', '06:00']) && dansFenetre(23.5, ['23:00', '01:00']), 'fenêtre [début, fin[, y compris à cheval sur minuit');
const suiteVerte = { statut: 'fini', date: '2026-12-03', commit: 'n1', n: 40, hors_connus: [], a_resoudre: [] };
const vert = { reglages: R, commits: ['c1'], next: 'n1', fichiers: ['server/x.mjs', 'web/app.js'], noyau: [], commitsHorsLots: [], lotsNonVerts: [], faits24h: 0, heure: 3, calmeDepuisMin: 120, sante: true, lourdLibre: true, suiteRouges: [], pause: null,
  suite: suiteVerte, dateNuit: '2026-12-03', erreursGit: [], revenus: [], lotsEnCours: 0, toursEnCours: 0 };
vrai(verifierAuto(vert).ok, 'tout vert à 3 h : ok');
vrai(/ok next/.test(verifierAuto({ ...vert, reglages: rDefaut }).raison), 'mode ok_next : refus');
const R2 = { ...R, auto: { ...R.auto, par_jour: 2, fenetre: ['02:00', '06:00'] } }; // réglages stricts d'avant le 07/12
vrai(/hors de la fenêtre/.test(verifierAuto({ ...vert, reglages: R2, heure: 14 }).raison) && /hors de la fenêtre/.test(verifierAuto({ ...vert, reglages: R2, heure: 6 }).raison), 'mode strict 02:00 → 06:00 : refus hors fenêtre (14 h, 6 h)');
vrai(/noyau touché/.test(verifierAuto({ ...vert, noyau: ['server/garde.mjs'] }).raison), 'refus fichier noyau');
for (const f of ['config/jacquard.yaml', 'server/garde-evaluer.mjs', 'server/accords-exterieurs.mjs', 'server/gmail.mjs', 'server/messagerie-routes.mjs', 'server/routes-pc.mjs', 'electron/main.cjs', 'deploy/nas/maj.sh', 'server/mise-en-service-auto.mjs',
  // Chaîne qui décide du « vert » (audit du 03/12) : jamais mise en service seule.
  'server/pilote-evolution.mjs', 'server/roles-permanents.mjs', 'server/evolution-quota.mjs', 'server/evolution-suite-nuit.mjs', 'server/chantiers.mjs', 'server/perimetre.mjs',
  'server/attente.mjs', 'server/appli-maj.mjs', 'server/sante-profonde.mjs', 'prompts/roles/auditeur/role.yaml', 'package.json', 'package-lock.json', 'scripts/test-mise-en-service-auto.mjs',
  'scripts/suite-nuit.mjs', 'scripts/tests-cibles.mjs', 'scripts/essai-demarrage.mjs', 'scripts/publier-appli.mjs', 'config/tests-connus.yaml',
  // Nouvelle chaîne du « vert » et des accords (défaut 8, audit croisé du 03/12).
  'server/relecture-croisee.mjs', 'server/file-next.mjs', 'server/file-next-auto.mjs', 'server/routes-file-next.mjs', 'server/recalage-file.mjs',
  'server/fermeture-fiches.mjs', 'server/preuve.mjs', 'server/fin-fiable.mjs', 'server/recurrents.mjs', 'server/pc-en-attente.mjs',
  'server/mcp-deuxieme-avis.mjs', 'server/accord-transmis.mjs'])
  vrai(/toujours « ok next »/.test(verifierAuto({ ...vert, fichiers: ['server/x.mjs', f] }).raison || ''), `refus fichier exclu : ${f}`);
vrai(verifierAuto({ ...vert, fichiers: ['server/preuves-routines.mjs', 'server/file-next-vue.mjs'] }).ok, 'motifs exacts : preuves-routines.mjs, file-next-vue.mjs ne sont pas exclus');
// Nouveaux tests (accord écrit du 03/12 14 h 55 « ok tests ajoutés hors exclusions ») : décision pure.
vrai(verifierAuto({ ...vert, fichiers: ['server/x.mjs', 'scripts/test-neuf.mjs'], ajouts: ['scripts/test-neuf.mjs'] }).ok, 'pur : code + NOUVEAU scripts/test-*.mjs (ajouts) : passe');
vrai(/test-neuf.*toujours « ok next »/.test(verifierAuto({ ...vert, fichiers: ['server/x.mjs', 'scripts/test-neuf.mjs'] }).raison || ''), 'pur : test présent sans statut A (modifié, supprimé) : exclu');
for (const f of ['config/tests-connus.yaml', 'scripts/tests-cibles.mjs', 'scripts/lancer-tests.sh', 'scripts/lourd.sh', 'package.json', 'scripts/suite-nuit.mjs', 'scripts/test-sous/x.mjs', 'scripts/test-a.sh'])
  vrai(/toujours « ok next »/.test(verifierAuto({ ...vert, fichiers: ['scripts/test-neuf.mjs', f], ajouts: ['scripts/test-neuf.mjs', f] }).raison || ''), `pur : ${f} ajouté avec un nouveau test : exclu`);
{ const rX = reglagesAccord(AUTO.replace(/^    exclus: \[\]/m, '    exclus: ["^scripts/test-interdit"]'));
  vrai(rX.auto.exclus.length === EXCLUS_AUTO.length + 1 && /toujours « ok next »/.test(verifierAuto({ ...vert, reglages: rX, fichiers: ['scripts/test-interdit.mjs'], ajouts: ['scripts/test-interdit.mjs'] }).raison || ''), 'pur : motif en plus de protege.yaml sur un nouveau test : reste exclu'); }
vrai(/plafond de 2/.test(verifierAuto({ ...vert, reglages: R2, faits24h: 2 }).raison), 'mode strict : refus plafond 2 par 24 h');
// Suite de la nuit exigée, finie, de cette nuit, sur ce commit, non vide, verte (03/12, faille 1).
vrai(/pas finie \(pas lancée\)/.test(verifierAuto({ ...vert, suite: null }).raison), 'refus sans suite de la nuit (avant 4 h : pas encore passée)');
for (const st of ['en_cours', 'erreur', 'interrompu', 'occupe']) vrai(/pas finie/.test(verifierAuto({ ...vert, suite: { ...suiteVerte, statut: st } }).raison), `refus suite « ${st} »`);
const strict = { ...vert, reglages: { ...R, auto: { ...R.auto, suite: 'meme_commit' } } };
vrai(/pas passée cette nuit/.test(verifierAuto({ ...strict, suite: { ...suiteVerte, date: '2026-12-02' } }).raison), 'suite meme_commit : refus suite d’une nuit précédente');
vrai(/next est à/.test(verifierAuto({ ...strict, suite: { ...suiteVerte, commit: 'autre' }, suiteAncetre: true }).raison), 'suite meme_commit : refus suite sur un autre commit que next (même ancêtre)');
// Livraison au fil de l'eau (07/12) : dernière suite verte de cette nuit ou de la précédente, sur next ou un ancêtre.
const filEau = { ...vert, dateVeille: '2026-12-02' };
vrai(verifierAuto({ ...filEau, suite: { ...suiteVerte, commit: 'ancien' }, suiteAncetre: true }).ok, 'derniere_verte : suite verte de cette nuit sur un ancêtre de next → ok');
vrai(verifierAuto({ ...filEau, suite: { ...suiteVerte, date: '2026-12-02', commit: 'ancien' }, suiteAncetre: true }).ok, 'derniere_verte : suite verte de la nuit précédente sur un ancêtre → ok');
vrai(/trop ancienne/.test(verifierAuto({ ...filEau, suite: { ...suiteVerte, date: '2026-12-01', commit: 'ancien' }, suiteAncetre: true }).raison), 'derniere_verte : suite d’il y a deux nuits → refus');
vrai(/pas un ancêtre/.test(verifierAuto({ ...filEau, suite: { ...suiteVerte, commit: 'autre' }, suiteAncetre: false }).raison), 'derniere_verte : suite sur un commit qui n’est pas un ancêtre de next → refus');
vrai(/pas verte/.test(verifierAuto({ ...filEau, suite: { ...suiteVerte, commit: 'ancien', hors_connus: ['scripts/test-a.mjs'] }, suiteAncetre: true }).raison), 'derniere_verte : suite ancêtre mais rouge → refus');
vrai(/aucun lot vérifié/.test(verifierAuto({ ...filEau, suite: { ...suiteVerte, commit: 'ancien' }, suiteAncetre: true, commitsHorsLots: ['c9'] }).raison), 'derniere_verte : commit hors lot vérifié → refus');
vrai(/plafond de 8/.test(verifierAuto({ ...filEau, faits24h: 8 }).raison) && verifierAuto({ ...filEau, faits24h: 7 }).ok, 'plafond de 8 mises en service seules par 24 h');
vrai(/hors de la fenêtre/.test(verifierAuto({ ...filEau, heure: 7 }).raison) && verifierAuto({ ...filEau, heure: 0.1 }).ok, 'fenêtre 0 h → 7 h');
vrai(/vide/.test(verifierAuto({ ...vert, suite: { ...suiteVerte, n: 0 } }).raison), 'refus suite vide');
vrai(/pas verte \(scripts\/test-a/.test(verifierAuto({ ...vert, suite: { ...suiteVerte, hors_connus: ['scripts/test-a.mjs'] } }).raison) && /pas verte/.test(verifierAuto({ ...vert, suite: { ...suiteVerte, hors_connus: undefined } }).raison), 'refus suite avec rouge hors échecs connus (ou liste absente)');
// Faille 3 : commit déjà revenu en arrière ; faille 4 : git en échec ; faille 5 : lots / tours en cours.
vrai(/déjà revenu en arrière/.test(verifierAuto({ ...vert, revenus: ['n1'] }).raison) && verifierAuto({ ...vert, revenus: ['n0'] }).ok, 'refus du même next déjà revenu en arrière (un autre next passe)');
vrai(/git en échec/.test(verifierAuto({ ...vert, erreursGit: ['diff'] }).raison), 'refus si une commande git a échoué (jamais « liste vide »)');
vrai(/lot\(s\) du Pilote/.test(verifierAuto({ ...vert, lotsEnCours: 1 }).raison) && /tour\(s\) d'agent/.test(verifierAuto({ ...vert, toursEnCours: 2 }).raison), 'refus si un lot du Pilote ou un tour d’agent est en cours');
vrai(/ne viennent d'aucun lot/.test(verifierAuto({ ...vert, commitsHorsLots: ['abcdef1234'] }).raison), 'refus commit de next hors lot du Pilote');
vrai(/pas vérifié complètement/.test(verifierAuto({ ...vert, lotsNonVerts: [{ id: 4, raison: 'x' }] }).raison), 'refus lot pas vert');
vrai(/rouge non résolu/.test(verifierAuto({ ...vert, suiteRouges: ['scripts/test-a.mjs'] }).raison), 'refus rouge non résolu de la suite de la nuit');
vrai(/lourd\.lock/.test(verifierAuto({ ...vert, lourdLibre: false }).raison) && /calme/.test(verifierAuto({ ...vert, calmeDepuisMin: 5 }).raison) && /santé/.test(verifierAuto({ ...vert, sante: false }).raison) && /pause/.test(verifierAuto({ ...vert, pause: { depuis: 'x' } }).raison),
  'refus next occupé, l’utilisateur actif, santé, pause');
const lotOk = { etat: 'livre', tests: JSON.stringify({ resultats: [{ test: 'a', ok: true }] }), essai: JSON.stringify({ ok: true }), audit: JSON.stringify({ verdict: 'ok', modele_reel: 'codex:gpt-6.2-sol' }), fichiers: JSON.stringify(['server/x.mjs']) };
vrai(lotNonVert(lotOk) === null, 'lot complet : vert');
// Faille 6 : relecture en repli (Sonnet) ou modèle réel inconnu → pas feu vert pour la mise en service seule.
vrai(/pas faite par Codex \(modèle réel : claude:sonnet/.test(lotNonVert({ ...lotOk, audit: JSON.stringify({ verdict: 'ok', modele_reel: 'claude:sonnet' }) }))
  && /pas faite par Codex/.test(lotNonVert({ ...lotOk, audit: JSON.stringify({ verdict: 'ok' }) }))
  && /repli/.test(lotNonVert({ ...lotOk, audit: JSON.stringify({ verdict: 'ok', modele_reel: 'codex:gpt-6.2-sol', repli: ['codex:gpt-6.2-sol'] }) })), 'relecture « OK » mais en repli, par Sonnet ou modèle inconnu : pas vert');
vrai(/relecture/.test(lotNonVert({ ...lotOk, audit: JSON.stringify({ saute: true }) })) && /essai/.test(lotNonVert({ ...lotOk, essai: JSON.stringify({ ok: true, saute: 'x' }).replace('true', 'false') })) && /tests/.test(lotNonVert({ ...lotOk, tests: JSON.stringify({ resultats: [] }) }))
  && /banc/.test(lotNonVert({ ...lotOk, fichiers: JSON.stringify(['web/app.js']) })) && lotNonVert({ ...lotOk, fichiers: JSON.stringify(['web/app.js']), banc: JSON.stringify({ statut: 'ok' }) }) === null, 'lot sans relecture OK, sans essai, sans tests, interface sans banc : pas vert');

// ---------- 2. Bout en bout sur un dépôt jetable ----------
console.log('Bout en bout');
const repo = join(dir, 'repo'); mkdirSync(join(repo, 'server'), { recursive: true });
const g = (...a) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', ...a], { cwd: repo, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
g('init', '-q', '-b', 'master'); writeFileSync(join(repo, 'server', 'a.mjs'), '1\n'); g('add', '-A'); g('commit', '-q', '-m', 'base'); g('branch', 'next');
const db = openDb(join(dir, 'j.db'));
if (!db.getProject('jacquard-next')) db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
db.raw.exec(`CREATE TABLE IF NOT EXISTS evolution_lots (id INTEGER PRIMARY KEY AUTOINCREMENT, fiche TEXT NOT NULL, titre TEXT, thread_id TEXT, task_id INTEGER, etat TEXT NOT NULL,
    branche TEXT, fichiers TEXT, tests TEXT, essai TEXT, banc TEXT, audit_task INTEGER, audit TEXT, livraison TEXT, erreur TEXT, cree_le TEXT NOT NULL, maj_le TEXT)`);
// Un lot livré dans next : branche chantier, fusion --no-ff comme chantiers.livrer.
let nLot = 0;
function livrerLot(fichier, contenu, { vertComplet = true } = {}) {
  const br = `chantier/l${++nLot}`;
  g('checkout', '-q', 'next'); const avant = g('rev-parse', 'HEAD');
  g('checkout', '-q', '-b', br); mkdirSync(join(repo, fichier, '..'), { recursive: true }); writeFileSync(join(repo, fichier), contenu); g('add', '-A'); g('commit', '-q', '-m', `lot ${nLot}`);
  g('checkout', '-q', 'next'); g('merge', '-q', '--no-ff', '-m', `Livraison ${br}`, br); const apres = g('rev-parse', 'HEAD'); g('checkout', '-q', 'master');
  db.raw.prepare(`INSERT INTO evolution_lots(fiche, titre, etat, branche, fichiers, tests, essai, audit, livraison, cree_le) VALUES (?, ?, 'livre', ?, ?, ?, ?, ?, ?, ?)`)
    .run(`fiche${nLot}`, `lot ${nLot}`, br, JSON.stringify([fichier]), lotOk.tests, vertComplet ? lotOk.essai : JSON.stringify({ ok: false }), lotOk.audit, JSON.stringify({ ok: true, next_avant: avant, next_apres: apres }), new Date().toISOString());
  return apres;
}
db.raw.exec(`CREATE TABLE IF NOT EXISTS tours (id INTEGER PRIMARY KEY AUTOINCREMENT, etat TEXT, started_at TEXT)`);
const appels = []; let tacheEtat = null; const historiqueSante = [];
const promo = { appliquer: o => { appels.push(o); tacheEtat = { id: `T${appels.length}`, statut: 'en_cours', source: o.source }; return tacheEtat; }, etatTache: () => tacheEtat, etat: () => ({ sante: historiqueSante }) };
const fiches = []; const autoAm = { evolution: o => { fiches.push(o); return { ok: true, fiche: 'fx' }; } };
// Suite de la nuit : par défaut finie et verte sur le next du moment (cette nuit) ; « suite » la remplace pour un cas.
// Bout en bout en mode strict historique (2 par 24 h, 02:00 → 06:00, suite sur le même commit) ; le mode « fil de l'eau »
// du dépôt : faits git (ancêtre) et attend() plus bas.
const STRICT = AUTO.replace(/^    par_jour: \d+/m, '    par_jour: 2').replace(/^    fenetre: .*/m, "    fenetre: ['02:00', '06:00']").replace(/^    suite: \w+/m, '    suite: meme_commit');
vrai(reglagesAccord(STRICT).auto.par_jour === 2 && reglagesAccord(STRICT).auto.suite === 'meme_commit', 'bout en bout : mode strict reconstitué');
let protege = STRICT, maintenant = parisA(14), suite = null, sain = true, profondeOk = true, appelsProfonde = 0;
const suiteDuMoment = () => suite || { statut: 'fini', date: dateParis(maintenant), commit: g('rev-parse', 'next'), n: 40, hors_connus: [], a_resoudre: [] };
const A = createMiseEnServiceAuto({ db, root: repo, promo: () => promo, protegeYaml: () => protege, sante: () => sain, santeProfonde: () => { appelsProfonde++; return { ok: profondeOk, controles: { mini_tour: { ok: profondeOk } } }; },
  autoAm, suiteNuit: suiteDuMoment, lourdLibre: () => true, maintenant: () => maintenant });
// Ce que fait la porte d'Appliquer : bascule, redémarrage, observation « saine » du contrôle de santé.
const deployer = ({ sainApres = true } = {}) => { g('merge', '-q', '--ff-only', 'next'); tacheEtat = { ...tacheEtat, statut: 'reussi', resultat: { deploiement: `D${tacheEtat.id}`, redemarrer: true } }; if (sainApres) historiqueSante.unshift({ id: `D${tacheEtat.id}`, statut: 'sain' }); };
const fil = () => JSON.parse(db.raw.prepare(`SELECT v FROM evolution_etat WHERE k = 'fil_mise_en_service'`).get()?.v || 'null');
const messages = re => (fil() ? db.listMessages(fil()).filter(m => re.test(m.content)) : []);

protege = OKNEXT; livrerLot('server/b.mjs', 'b\n'); maintenant = parisA(3);
vrai(/ok next/.test(A.passage().raison) && appels.length === 0, 'protege.yaml en mode ok_next : rien, même à 3 h avec un lot vert');
protege = STRICT; maintenant = parisA(14);
vrai(/hors de la fenêtre/.test(A.passage().raison) && appels.length === 0, 'auto_si_vert à 14 h : refus hors fenêtre');
maintenant = parisA(3);
const p1 = A.passage();
vrai(p1.ok && appels.length === 1 && appels[0].source === g('rev-parse', 'next') && /auto \(mode auto_si_vert/.test(appels[0].par) && !appels[0].accord, '3 h, tout vert : promo.appliquer sur le commit de next (chemin de deployer_next)', JSON.stringify({ p1, appels }));
vrai(!A.passage().ok && appels.length === 1, 'pendant la mise en service : pas de seconde');
// Faille 10 : « en service » seulement après le verdict de santé (observation saine + santé profonde).
deployer({ sainApres: false }); maintenant += 5 * 60e3; A.passage();
vrai(messages(/Mis en service seul/).length === 0 && appelsProfonde === 0, 'bascule faite mais observation de santé pas finie : rien annoncé', JSON.stringify(historiqueSante));
historiqueSante.unshift({ id: `D${tacheEtat.id}`, statut: 'sain' }); maintenant += 5 * 60e3; A.passage();
vrai(messages(/Mis en service seul/).length === 1 && messages(/maj\.sh revenir/).length === 1 && appelsProfonde === 1, 'après l’observation saine et la santé profonde bonne : résumé posté (et comment revenir en arrière)');
// Deuxième lot la même nuit : autorisé (2 par jour), le troisième non.
livrerLot('server/c.mjs', 'c\n'); maintenant += 20 * 60e3;
vrai(A.passage().ok && appels.length === 2, 'deuxième lot la même nuit : mis en service');
deployer(); maintenant += 10 * 60e3; A.passage();
livrerLot('server/d.mjs', 'd\n'); maintenant += 10 * 60e3;
const p3 = A.passage();
vrai(!p3.ok && /plafond de 2/.test(p3.raison) && appels.length === 2, 'troisième : refus, plafond de 2 par 24 h', JSON.stringify(p3));
// Nuit suivante : un lot qui touche le noyau, un fichier exclu, un rouge de la suite, un commit hors lot.
maintenant = parisA(3, 4);
vrai(A.passage().ok && appels.length === 3, 'nuit suivante : d passe (plafond remis à zéro)'); deployer(); maintenant += 10 * 60e3; A.passage();
livrerLot('server/garde.mjs', 'x\n'); maintenant += 10 * 60e3;
vrai(/noyau touché/.test(A.passage().raison) && appels.length === 3, 'lot qui touche server/garde.mjs (noyau) : refus');
g('checkout', '-q', 'next'); g('revert', '--no-edit', 'HEAD^2'); g('checkout', '-q', 'master'); // retiré à la main : commit hors lot
vrai(/ne viennent d'aucun lot/.test(A.passage().raison), 'commit de next qui ne vient d’aucun lot (fait à la main) : refus');
g('merge', '-q', '--ff-only', 'next'); // l’utilisateur a mis ce next en service avec « ok next »
livrerLot('config/jacquard.yaml', 'x: 1\n'); maintenant += 10 * 60e3;
vrai(/toujours « ok next »/.test(A.passage().raison), 'lot qui touche config/ : refus'); g('merge', '-q', '--ff-only', 'next');
livrerLot('server/e.mjs', 'e\n', { vertComplet: false }); maintenant += 10 * 60e3;
vrai(/pas vérifié complètement \(essai/.test(A.passage().raison), 'lot sans essai de démarrage bon : refus'); g('merge', '-q', '--ff-only', 'next');
livrerLot('server/f.mjs', 'f\n'); suite = { ...suiteDuMoment(), a_resoudre: ['scripts/test-z.mjs'] }; maintenant += 10 * 60e3;
vrai(/rouge non résolu/.test(A.passage().raison), 'rouge non résolu de la suite de la nuit : refus');
suite = null; suite = { ...suiteDuMoment(), statut: 'en_cours' };
{ const x = A.passage(); vrai(/pas finie|suite de la nuit en cours/.test(x.raison) && appels.length === 3, 'suite de la nuit pas finie : refus (suite d’abord, mise en service ensuite)', JSON.stringify(x)); }
suite = null; suite = { ...suiteDuMoment(), commit: g('rev-parse', 'next^') };
{ const x = A.passage(); vrai(/next est à/.test(x.raison) && appels.length === 3, 'suite passée sur un next plus ancien : refus', JSON.stringify(x)); }
// Mode « fil de l'eau » du dépôt : la même suite (sur next^) est un ancêtre réel de next (fait git) ; un commit inconnu non.
protege = AUTO;
vrai(A.faits().suiteAncetre === true && A.attend() === true, 'fil de l’eau : suite sur next^ = ancêtre (git), mise en service attendue');
suite = { ...suiteDuMoment(), commit: 'deadbeefdeadbeef' };
vrai(A.faits().suiteAncetre === false && A.attend() === false, 'fil de l’eau : suite sur un commit inconnu → pas un ancêtre, rien d’attendu');
suite = null; suite = { ...suiteDuMoment(), commit: g('rev-parse', 'next^') };
db.raw.prepare(`INSERT INTO evolution_lots(fiche, titre, etat, cree_le) VALUES ('fy', 'en travail', 'travail', ?)`).run(new Date(maintenant).toISOString());
vrai(/lot\(s\) du Pilote/.test(verifierAuto({ reglages: reglagesAccord(AUTO), ...A.faits() }).raison) && A.attend() === true, 'fil de l’eau : un lot en cours retient la mise en service, attend() le signale au Pilote');
db.raw.exec(`UPDATE evolution_lots SET etat = 'echec' WHERE etat = 'travail'`);
protege = OKNEXT; vrai(A.attend() === false, 'mode ok_next : attend() toujours faux');
protege = STRICT;
suite = null;
db.raw.prepare(`INSERT INTO tours(etat, started_at) VALUES ('en_cours', ?)`).run(new Date(maintenant).toISOString());
vrai(/tour\(s\) d'agent/.test(A.passage().raison) && appels.length === 3, 'un tour d’agent en cours : refus');
db.raw.exec(`UPDATE tours SET etat = 'fini'`);
db.raw.prepare(`INSERT INTO evolution_lots(fiche, titre, etat, cree_le) VALUES ('fx', 'en travail', 'travail', ?)`).run(new Date(maintenant).toISOString());
vrai(/lot\(s\) du Pilote/.test(A.passage().raison) && appels.length === 3, 'un lot du Pilote en cours : refus');
db.raw.exec(`UPDATE evolution_lots SET etat = 'echec' WHERE etat = 'travail'`);
// Retour arrière : déployé, puis la version en service ne contient plus le commit.
const p5 = A.passage(); const avantRetour = g('rev-parse', 'master'); const nextRevenu = g('rev-parse', 'next');
vrai(p5.ok && appels.length === 4, 'f mis en service (tout vert à nouveau)', JSON.stringify(p5));
deployer(); maintenant += 5 * 60e3; A.passage();
g('reset', '-q', '--hard', avantRetour); // contrôle de santé KO → retour à la version d'avant
maintenant += 5 * 60e3; A.passage();
vrai(fiches.length === 1 && fiches[0].gravite === 'bloquant' && /revenue en arrière/.test(fiches[0].titre), 'retour arrière : fiche « bloquant »', JSON.stringify(fiches));
vrai(messages(/Retour arrière/).length === 1 && A.etat().pause, 'message posté et mode en pause');
maintenant += 10 * 60e3;
vrai(/pause/.test(A.passage().raison) && appels.length === 4, 'en pause : plus rien ne part');
{ const m = db.addMessage({ thread_id: fil(), role: 'user', author: 'proprio', content: 'OK auto !' }); db.raw.prepare(`UPDATE messages SET created_at = ? WHERE id = ?`).run(new Date(maintenant).toISOString(), m.id); }
maintenant = parisA(3, 5); // nuit suivante (un retour arrière compte dans le plafond de 2), l’utilisateur calme depuis
const p6 = A.passage();
vrai(!A.etat().pause && messages(/reprise/).length === 1, '« ok auto » de l’utilisateur dans le fil : pause levée', JSON.stringify(p6));
// Faille 3 : le même next ne repart pas après « ok auto » tant qu'il n'a pas changé.
vrai(!p6.ok && /déjà revenu en arrière/.test(p6.raison) && appels.length === 4 && g('rev-parse', 'next') === nextRevenu, 'mais le même next (déjà revenu en arrière) ne repart pas seul', JSON.stringify(p6));
livrerLot('server/g.mjs', 'g\n'); maintenant += 10 * 60e3;
const p7 = A.passage();
vrai(p7.ok && appels.length === 5, 'next a changé (nouveau lot vert) : il repart seul', JSON.stringify(p7));
deployer(); maintenant += 5 * 60e3; A.passage();
// Santé profonde mauvaise après la bascule : pas annoncé en service, fiche bloquante, pause.
livrerLot('server/h.mjs', 'h\n'); maintenant = parisA(3, 6); // nuit suivante (plafond de 2 par 24 h)
const p8 = A.passage(); profondeOk = false;
deployer(); for (let i = 0; i < 4; i++) { maintenant += 2 * 60e3; A.passage(); }
const nFiches = fiches.length;
vrai(p8.ok && messages(/Santé pas bonne/).length === 1 && A.etat().pause && fiches.at(-1)?.gravite === 'bloquant' && /santé pas bonne/.test(fiches.at(-1)?.titre || '') && messages(/Mis en service seul/).length === 5,
  'santé profonde mauvaise après la bascule : pas annoncé « en service », fiche bloquante, pause', JSON.stringify({ p8, n: messages(/Mis en service seul/).length, nFiches }));
profondeOk = true;

// ---------- 2 bis. Liste des fichiers (faille 4) : chemin accentué et git en échec ----------
console.log('Liste des fichiers');
maintenant += 60e3; { const m = db.addMessage({ thread_id: fil(), role: 'user', author: 'proprio', content: 'ok auto' }); db.raw.prepare(`UPDATE messages SET created_at = ? WHERE id = ?`).run(new Date(maintenant).toISOString(), m.id); }
maintenant = parisA(3, 7); A.passage(); g('merge', '-q', '--ff-only', 'next');
vrai(!A.etat().pause, 'pause levée par « ok auto »');
livrerLot('config/réglages-é.yaml', 'x: 1\n'); maintenant += 10 * 60e3;
const f9 = A.faits();
vrai(f9.fichiers.includes('config/réglages-é.yaml') && /toujours « ok next »/.test(A.passage().raison || ''), 'chemin accentué lu tel quel (-z, core.quotePath=false) : refusé comme exclu', JSON.stringify(f9.fichiers));
g('merge', '-q', '--ff-only', 'next'); livrerLot('server/i.mjs', 'i\n');
const B = createMiseEnServiceAuto({ db, root: repo, promo: () => promo, protegeYaml: () => protege, sante: () => true, santeProfonde: () => ({ ok: true }), autoAm, suiteNuit: suiteDuMoment, lourdLibre: () => true, maintenant: () => maintenant,
  git: (args, cwd = repo) => { if (args.includes('diff')) throw new Error('git en panne'); return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } });
const pB = B.passage();
vrai(!pB.ok && /git en échec : diff/.test(pB.raison) && appels.length === 6, 'git diff en échec : refus (pas de liste vide)', JSON.stringify(pB));

// ---------- 2 ter. Nouveaux tests (accord du 03/12 14 h 55) : statut git lu, ajout seul = passe ; M, D, R = exclu ----------
console.log('Nouveaux tests (statut git)');
g('merge', '-q', '--ff-only', 'next');
const surNext = fn => { g('checkout', '-q', 'next'); fn(); g('add', '-A'); g('commit', '-q', '-m', 'lot test'); g('checkout', '-q', 'master'); };
const decide = f => verifierAuto({ ...vert, fichiers: f.fichiers, ajouts: f.ajouts });
surNext(() => { writeFileSync(join(repo, 'server', 'j.mjs'), 'j\n'); mkdirSync(join(repo, 'scripts'), { recursive: true }); writeFileSync(join(repo, 'scripts', 'test-j.mjs'), 'j\n'); });
const fA = A.faits();
vrai(fA.ajouts.includes('scripts/test-j.mjs') && fA.fichiers.includes('server/j.mjs') && decide(fA).ok, '(1) code hors exclusions + NOUVEAU test : statut A lu, passe seul', JSON.stringify({ f: fA.fichiers, a: fA.ajouts, d: decide(fA) }));
g('merge', '-q', '--ff-only', 'next');
surNext(() => writeFileSync(join(repo, 'scripts', 'test-j.mjs'), 'j modifié\n'));
const fM = A.faits();
vrai(!fM.ajouts.length && /scripts\/test-j\.mjs : .*toujours « ok next »/.test(decide(fM).raison || ''), '(2) test existant MODIFIÉ (M) : exclu', JSON.stringify({ f: fM.fichiers, d: decide(fM) }));
g('merge', '-q', '--ff-only', 'next');
surNext(() => g('rm', '-q', 'scripts/test-j.mjs'));
const fD = A.faits();
vrai(fD.fichiers.includes('scripts/test-j.mjs') && !fD.ajouts.length && /toujours « ok next »/.test(decide(fD).raison || ''), 'test SUPPRIMÉ (D) : exclu', JSON.stringify({ f: fD.fichiers, d: decide(fD) }));
g('merge', '-q', '--ff-only', 'next');
surNext(() => { mkdirSync(join(repo, 'scripts'), { recursive: true }); writeFileSync(join(repo, 'scripts', 'test-k.mjs'), 'contenu assez long pour que git voie un renommage\n'.repeat(5)); });
g('merge', '-q', '--ff-only', 'next');
surNext(() => g('mv', 'scripts/test-k.mjs', 'scripts/test-k2.mjs'));
const fR = A.faits();
vrai(fR.fichiers.includes('scripts/test-k.mjs') && fR.fichiers.includes('scripts/test-k2.mjs') && /scripts\/test-k\.mjs : .*toujours « ok next »/.test(decide(fR).raison || ''), 'test RENOMMÉ (R) : ancien chemin vu (D), exclu', JSON.stringify({ f: fR.fichiers, a: fR.ajouts, d: decide(fR) }));
g('merge', '-q', '--ff-only', 'next');
surNext(() => { writeFileSync(join(repo, 'scripts', 'test-l.mjs'), 'l\n'); mkdirSync(join(repo, 'config'), { recursive: true }); writeFileSync(join(repo, 'config', 'tests-connus.yaml'), 'connus: []\n'); });
const fC = A.faits();
vrai(fC.ajouts.includes('scripts/test-l.mjs') && /config\/tests-connus\.yaml : .*toujours « ok next »/.test(decide(fC).raison || ''), '(3) nouveau test + tests-connus.yaml (même ajouté) : exclu', JSON.stringify({ f: fC.fichiers, d: decide(fC) }));
g('merge', '-q', '--ff-only', 'next');
surNext(() => { writeFileSync(join(repo, 'scripts', 'test-m.mjs'), 'm\n'); writeFileSync(join(repo, 'scripts', 'tests-cibles.mjs'), 'lanceur\n'); });
const fL = A.faits();
vrai(fL.ajouts.includes('scripts/tests-cibles.mjs') && /scripts\/tests-cibles\.mjs : .*toujours « ok next »/.test(decide(fL).raison || ''), '(3) nouveau test + lanceur de tests (même ajouté) : exclu', JSON.stringify({ f: fL.fichiers, d: decide(fL) }));
g('merge', '-q', '--ff-only', 'next');

// ---------- 3. Branchement ----------
const idx = readFileSync(join(ROOT, 'server', 'index.mjs'), 'utf8');
vrai(/createMiseEnServiceAuto\(\{[^]*?promo: \(\) => promo[^]*?HEAD:config\/protege\.yaml/.test(idx) && /miseEnServiceAuto\.demarrer\(\)/.test(idx), 'index.mjs : branché sur promo (même porte que deployer_next) et protege.yaml en service');
vrai(idx.includes('santeProfonde: () => santeProfonde.verifier()'), 'index.mjs : santé profonde branchée (« en service » annoncé après son verdict)');

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
