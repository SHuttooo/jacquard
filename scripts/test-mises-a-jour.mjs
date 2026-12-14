// Mises à jour (banc A21) : file d'intégration (conflit et tests rouges écartés), déploiement groupé, notes de
// version, rechargement à chaud, retour arrière (code + base), garde-fous. Dépôt git jetable, aucun agent, aucun réseau.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createMisesAJour, classerChangements, notesDeVersion, themeDe, restaurationEnAttente, empreinteSchema } from '../server/mises-a-jour.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const R = mkdtempSync(join(tmpdir(), 'jacquard-maj-'));
const g = (...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: R, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const lire2 = f => readFileSync(join(R, f), 'utf8');
const ecrire = (f, s) => { mkdirSync(join(R, f, '..'), { recursive: true }); writeFileSync(join(R, f), s); };
const branche = (nom, fichiers, msg, depuis = 'next') => { g('checkout', '-q', '-B', nom, depuis); for (const [f, s] of Object.entries(fichiers)) ecrire(f, s); g('add', '-A'); g('commit', '-q', '-m', msg); };

try {
  // ---------- Règles pures ----------
  let c = classerChangements(['web/app.js', 'web/style.css']);
  check('Interface seule : à chaud', c.decision === 'chaud');
  c = classerChangements(['docs/x.md', 'scripts/test-a.mjs']);
  check('Docs et tests seuls : aucun effet', c.decision === 'aucun');
  c = classerChangements(['web/app.js', 'server/runner.mjs']);
  check('Code serveur : un redémarrage', c.decision === 'redemarrage' && c.raisons[0].includes('server/runner.mjs'));
  c = classerChangements(['config/jacquard.yaml'], { jacquardAvant: 'port: 1\nnotifications: {a: 1}\n', jacquardApres: 'port: 1\nnotifications: {a: 2}\n' });
  check('jacquard.yaml, clé relue à chaud : à chaud', c.decision === 'chaud');
  c = classerChangements(['config/jacquard.yaml'], { jacquardAvant: 'port: 1\n', jacquardApres: 'port: 2\n' });
  check('jacquard.yaml, clé de démarrage : redémarrage', c.decision === 'redemarrage' && /port/.test(c.raisons[0]));
  for (const cle of ['preuve', 'compaction', 'fin', 'relances_auto', 'modele_fond', 'quota_seuils']) {
    const avant = { [cle]: { actif: true }, port: 7777 };
    const apres = { [cle]: { actif: false }, port: 7777 };
    const classer = (a, b) => classerChangements(['config/jacquard.yaml'], { jacquardAvant: a, jacquardApres: b }).decision;
    check(cle + ' : ajout, modification et retrait à chaud', [classer({ port: 7777 }, avant), classer(avant, apres),
      classer(apres, { port: 7777 })].every(d => d === 'chaud'));
    check(cle + ' avec changement de port : redémarrage', classer(avant, { ...apres, port: 7778 }) === 'redemarrage');
  }
  c = classerChangements(['config/regles.yaml', 'deploy/nas/Dockerfile']);
  check('Règles à chaud, image signalée pour l\'hôte', c.decision === 'chaud' && c.hote.includes('deploy/nas/Dockerfile'));
  check('Thème par préfixe', themeDe('Orchestration : un compte rendu n\'attend plus') === 'Orchestration des agents');
  check('Thème par mot-clé', themeDe('PWA installable et push chiffré') === 'Mobilité et notifications');
  const n = notesDeVersion([{ h: 'aaaaaaa1', s: 'Dictée : morceaux plus longs' }, { h: 'bbbbbbb2', s: 'Merge branch x' }, { h: 'ccccccc3', s: 'Orchestration : reprise du fil' }, { h: 'ddddddd4', s: 'Orchestration : retours envoyés plus tôt' }], { titre: 'T', de: 'a', vers: 'b', branches: ['x'], ecartees: [{ branche: 'y', raison: 'conflit' }] });
  check('Notes : regroupées par thème, fusions ignorées', n.includes('### Orchestration des agents') && n.includes('### Dictée') && !n.includes('Merge') && n.indexOf('Orchestration des agents') < n.indexOf('### Dictée'), n);
  check('Notes : commits techniques de la porte ignorés', !/Partie hors noyau|Noyau N1/.test(notesDeVersion([{ h: 'e1', s: 'Partie hors noyau de next (x) : le noyau attend' }, { h: 'e2', s: 'Noyau N1 (validé par la phrase) : x' }, { h: 'e3', s: 'Interface : ok' }])));
  check('Notes : branches intégrées et écartées', n.includes('`x`') && n.includes('`y` (conflit)'));

  // ---------- Dépôt jetable ----------
  g('init', '-q', '-b', 'master');
  ecrire('.gitignore', 'data/\nnode_modules/\n');
  ecrire('package.json', '{"name":"t","private":true,"scripts":{"test":"node t.mjs"}}');
  ecrire('t.mjs', "import { existsSync } from 'node:fs'; if (existsSync('rouge.txt')) { console.log('ÉCHEC rouge'); process.exit(1); } console.log('1 réussis');\n");
  ecrire('server/a.mjs', 'export const a = 1;\n');
  ecrire('server/garde.mjs', '// garde\n');
  ecrire('web/app.js', 'console.log(1);\n');
  ecrire('config/jacquard.yaml', 'port: 7777\n');
  g('add', '-A'); g('commit', '-q', '-m', 'Départ');
  g('branch', 'next');
  branche('b-web', { 'web/app.js': 'console.log(2);\n' }, 'Interface : bouton plus clair');
  branche('b-serveur', { 'server/a.mjs': 'export const a = 2;\n' }, 'Orchestration : reprise du fil');
  branche('b-conflit', { 'server/a.mjs': 'export const a = 3;\n' }, 'Divers : autre valeur');
  branche('b-rouge', { 'rouge.txt': 'x' }, 'Tests : casse tout');
  g('checkout', '-q', 'master');
  const dataDir = join(R, 'data'); mkdirSync(dataDir, { recursive: true });
  const dbPath = join(dataDir, 'jacquard.db');
  const d0 = new DatabaseSync(dbPath); d0.exec('CREATE TABLE messages (id INTEGER PRIMARY KEY, t TEXT); INSERT INTO messages (t) VALUES (\'avant\')'); d0.close();
  const evenements = [], recharges = [];
  const M = createMisesAJour({ root: R, dataDir, dbPath, getConfig: () => ({ mises_a_jour: { tests: ['npm test --silent'], delai_tests_s: 60 } }), emit: e => evenements.push(e), journal: () => {}, recharger: c => { recharges.push(c.decision); return { ok: true }; } });

  check('Branches candidates listées', ['b-web', 'b-serveur', 'b-conflit', 'b-rouge'].every(b => M.branches().some(x => x.nom === b)));
  check('Branches : champ « périmée » (contenue dans HEAD ou plus vieille), les branches neuves ne le sont pas', M.branches().every(b => typeof b.perimee === 'boolean') && ['b-web', 'b-serveur'].every(n => M.branches().find(x => x.nom === n)?.perimee === false));
  // ---------- File d'intégration ----------
  M.integrer({ branches: ['b-web', 'b-serveur', 'b-conflit', 'b-rouge', 'introuvable'] });
  let refus = null; try { M.integrer({ branches: ['b-web'] }); } catch (e) { refus = e; }
  check('Une seule intégration à la fois', refus?.code === 409);
  await M.attendre();
  let e = M.etat();
  const st = Object.fromEntries(e.file.branches.map(b => [b.nom, b]));
  check('File : b-web intégrée', st['b-web'].statut === 'integree');
  check('File : b-serveur intégrée', st['b-serveur'].statut === 'integree');
  check('File : b-conflit écartée (conflit, avec le fichier)', st['b-conflit'].statut === 'ecartee' && /conflit.*server\/a\.mjs/.test(st['b-conflit'].raison), st['b-conflit'].raison);
  check('File : b-rouge écartée (tests rouges)', st['b-rouge'].statut === 'ecartee' && /tests rouges/.test(st['b-rouge'].raison), st['b-rouge'].raison);
  check('File : branche introuvable écartée', st['introuvable'].statut === 'ecartee');
  check('File prête : un seul déploiement, un redémarrage', e.file.statut === 'pret' && e.pret?.decision === 'redemarrage' && e.pret.integrees.length === 2, JSON.stringify(e.file).slice(0, 400));
  check('Aperçu des notes avant déploiement', /Orchestration des agents/.test(e.pret.apercu) && /b-conflit/.test(e.pret.apercu));
  check('La version en service n\'a pas bougé pendant l\'intégration', g('rev-parse', 'HEAD') === g('rev-parse', 'next'));
  check('Événements de progression émis', evenements.filter(x => x.partie === 'file').length >= 5);

  // ---------- Garde-fou : fichiers modifiés à la main ----------
  ecrire('server/a.mjs', 'modifié à la main\n');
  refus = null; try { M.deployer({}); } catch (x) { refus = x; }
  check('Déploiement refusé si la version en service est modifiée à la main', refus?.code === 409 && /à la main/.test(refus.message));
  g('checkout', '-q', '--', 'server/a.mjs');

  // ---------- Déploiement groupé ----------
  const avant = g('rev-parse', 'HEAD');
  const d = M.deployer({ note: 'essai groupé' });
  check('Déploiement : un redémarrage annoncé', d.redemarrer === true && d.statut === 'redemarrage');
  check('Déploiement : code en service à jour', readFileSync(join(R, 'server/a.mjs'), 'utf8').includes('2') && readFileSync(join(R, 'web/app.js'), 'utf8').includes('2'));
  check('Déploiement : version précédente gardée (réf. git)', g('rev-parse', `refs/jacquard/deploiements/${d.id}/avant`) === avant);
  check('Déploiement : copie cohérente de la base', d.sauvegarde && existsSync(d.sauvegarde) && new DatabaseSync(d.sauvegarde, { readOnly: true }).prepare('SELECT t FROM messages').get().t === 'avant');
  const cl = readFileSync(join(R, 'CHANGELOG.md'), 'utf8');
  check('CHANGELOG.md : thèmes, branches, note', /### Orchestration des agents/.test(cl) && /### Interface/.test(cl) && /essai groupé/.test(cl) && /b-rouge/.test(cl), cl);
  check('docs/versions/<id>.md écrit et commité', existsSync(join(R, 'docs', 'versions', `${d.id}.md`)) && g('log', '-1', '--format=%s') === `Notes de version ${d.id}`);
  check('next avancé sur la version en service', g('rev-parse', 'next') === g('rev-parse', 'HEAD'), d.next);
  check('Historique : le déploiement attend le redémarrage', M.etat().historique[0].statut === 'redemarrage');
  // Le nouveau code migre la base (nouvelle table), puis Jacquard redémarre.
  const d1 = new DatabaseSync(dbPath); d1.exec('CREATE TABLE nouvelle (x); INSERT INTO messages (t) VALUES (\'apres\')'); d1.close();
  const dem = M.auDemarrage();
  check('Au démarrage : déploiement en service, changement de schéma détecté', dem.statut === 'en_service' && dem.schema_change === true);

  // ---------- Retour arrière (code + base) ----------
  const p = M.etat().precedent;
  check('Précédent proposé : commit d\'avant le déploiement', p?.vers === avant && !!p.sauvegarde);
  const r = M.revenir({ base: true });
  check('Retour arrière : code d\'avant remis', g('rev-parse', 'HEAD') === avant && readFileSync(join(R, 'server/a.mjs'), 'utf8').includes('1'));
  check('Retour arrière : redémarrage annoncé (base restaurée au démarrage)', r.redemarrer && existsSync(join(M.dir, 'restaurer.json')));
  check('Retour arrière : le déploiement est marqué annulé', M.etat().historique.find(x => x.id === d.id).statut === 'annule');
  const rest = restaurationEnAttente(dataDir, dbPath);
  const dbr = new DatabaseSync(dbPath, { readOnly: true });
  check('Base remise comme avant le déploiement', !!rest && !dbr.prepare(`SELECT 1 FROM sqlite_master WHERE name='nouvelle'`).get() && dbr.prepare('SELECT COUNT(*) n FROM messages').get().n === 1);
  dbr.close();
  const gardees = readdirSync(join(M.dir, 'sauvegardes'));
  check('La base d\'après est gardée (jamais effacée)', gardees.some(f => f.startsWith('jacquard-avant-restauration-')) && gardees.some(f => f.includes('avant-retour')), gardees.join(','));
  check('Au redémarrage suivant : retour en service', M.auDemarrage()?.statut === 'en_service' && M.etat().en_service.commit === avant);
  check('Le retour arrière peut lui-même être annulé (redéploiement)', M.etat().precedent?.vers === d.apres);

  // ---------- Déploiement à chaud (interface seule) ----------
  branche('b-web2', { 'web/app.js': 'console.log(3);\n' }, 'Interface : couleur', 'master');
  g('checkout', '-q', 'master');
  M.integrer({ branches: ['b-web2'], base: 'master' });
  await M.attendre();
  e = M.etat();
  check('Interface seule : déploiement sans redémarrage prévu', e.pret?.decision === 'chaud', JSON.stringify(e.file?.resultat));
  const h = M.deployer({});
  check('Déploiement à chaud : pas de redémarrage, rechargement fait', h.redemarrer === false && h.statut === 'en_service' && recharges.includes('chaud'));
  check('Pas de sauvegarde de base inutile', h.sauvegarde === null);
  check('Événement envoyé aux écrans (rechargement de l\'interface)', evenements.some(x => x.type === 'version' && x.partie === 'client' && x.deploiement === h.id));
  const r2 = M.revenir({});
  check('Retour arrière à chaud aussi', r2.redemarrer === false && readFileSync(join(R, 'web/app.js'), 'utf8').includes('1'));

  // ---------- Fichiers de sécurité et montages en lecture seule ----------
  branche('b-garde', { 'server/garde.mjs': '// garde v2\n' }, 'Sécurité : garde plus strict', 'master');
  g('checkout', '-q', 'master');
  M.integrer({ branches: ['b-garde'], base: 'master', tests: false });
  await M.attendre();
  refus = null; try { M.deployer({}); } catch (x) { refus = x; }
  check('Fichier de sécurité : relecture exigée', refus?.code === 409 && refus.fichiers?.includes('server/garde.mjs'));
  chmodSync(join(R, 'server/garde.mjs'), 0o444);
  refus = null; try { M.deployer({ relu: M.diffSecuritePret().empreinte }); } catch (x) { refus = x; }
  check('Garde monté en lecture seule : renvoyé vers l\'hôte (maj.sh)', refus?.hote === true && /maj\.sh/.test(refus.message), refus?.message);
  chmodSync(join(R, 'server/garde.mjs'), 0o644);
  refus = null; try { M.deployer({ relu: M.diffSecuritePret().empreinte }); } catch (x) { refus = x; }
  check('Noyau inscriptible mais sans permission : JAMAIS fusionné depuis le conteneur', refus?.noyau?.includes('server/garde.mjs') && !lire2('server/garde.mjs').includes('v2'), refus?.message);
  const s = M.deployer({ relu: M.diffSecuritePret().empreinte, noyauPermis: true });
  refus = null; try { M.revenir({}); } catch (x) { refus = x; }
  check('Retour arrière qui toucherait le noyau : refusé dans le conteneur (maj.sh revenir)', refus?.hote === true && /maj\.sh revenir/.test(refus.message) && lire2('server/garde.mjs').includes('v2'));
  check('Relu + inscriptible : déployé', readFileSync(join(R, 'server/garde.mjs'), 'utf8').includes('v2') && s.securite.includes('server/garde.mjs'));
  M.integrer({ branches: ['introuvable'], base: 'master', tests: false }); await M.attendre();
  check('Aucune branche intégrée : rien à déployer (pas de bouton)', M.etat().file.statut === 'vide' && !M.etat().pret);
  check('Empreinte du schéma calculable', typeof empreinteSchema(dbPath) === 'string');
} catch (x) { ko++; console.log('ERREUR', x.stack || x.message); }
finally {
  try { rmSync(R, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`);
  process.exit(ko ? 1 : 0);
}
