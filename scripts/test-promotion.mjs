// Porte de promotion (banc A21) : Appliquer asynchrone avec verrou, classement noyau / hors noyau, essai de démarrage,
// contrôle de santé avec retour arrière automatique, noyau signé par la phrase (serveur ou hôte). Dépôt jetable.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMisesAJour } from '../server/mises-a-jour.mjs';
import { createPromotion, motifsNoyau, separerNoyau, resumeNoyau, cleNoyau, signer, signatureValide } from '../server/promotion.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const R = mkdtempSync(join(tmpdir(), 'jacquard-promo-'));
const g = (...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: R, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ecrire = (f, s) => { mkdirSync(join(R, f, '..'), { recursive: true }); writeFileSync(join(R, f), s); };
const lire = f => readFileSync(join(R, f), 'utf8');
const sur = (nom, fichiers, msg) => { g('checkout', '-q', nom); for (const [f, s] of Object.entries(fichiers)) ecrire(f, s); g('add', '-A'); g('commit', '-q', '-m', msg); g('checkout', '-q', 'master'); };
const PHRASE = 'une phrase de test assez longue';
const SERVEUR = ok => `import http from 'node:http';\n${ok ? '' : "throw new Error('plantage au démarrage');\n"}http.createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ ok: true })); }).listen(Number(process.env.JACQUARD_PORT || 7777), '127.0.0.1');\n`;

try {
  // ---------- Règles pures ----------
  const PROTEGE = "intouchables: []\nnoyau:\n  - '^server/garde\\.mjs$'\n  - '^config/regles\\.yaml$'\n  - '^deploy/nas/(Dockerfile|docker-compose\\.yml)$'\n";
  let m = motifsNoyau(PROTEGE);
  let s = separerNoyau(['server/garde.mjs', 'config/regles.yaml', 'config/protege.yaml', 'server/a.mjs', 'web/app.js'], m);
  check('Noyau lu dans la config (+ protege.yaml toujours)', s.noyau.join() === 'server/garde.mjs,config/regles.yaml,config/protege.yaml' && s.hors.join() === 'server/a.mjs,web/app.js', JSON.stringify(s));
  m = motifsNoyau('intouchables: []\n');
  check('Sans liste : valeur de secours (garde, protege, regles)', separerNoyau(['server/garde.mjs', 'config/regles.yaml', 'server/a.mjs'], m).noyau.length === 2);
  const rs = resumeNoyau({ fichiers: ['server/garde.mjs'], commits: [{ h: 'a', s: 'Sécurité : garde plus strict' }], stats: { 'server/garde.mjs': '+3 −1' } });
  check('Résumé du noyau en français (fichiers, quoi, pourquoi, risque)', rs.risque === 'élevé' && /server\/garde\.mjs \(\+3 −1\)/.test(rs.texte) && /Pourquoi/.test(rs.texte) && /garde plus strict/.test(rs.texte), rs.texte);
  const d0 = { id: 'N1', cible: 'abc', blobs: { 'server/garde.mjs': { mode: '100644', blob: 'x' } } };
  d0.signature = signer(cleNoyau(PHRASE), d0);
  check('Signature valide avec la clé de la phrase', signatureValide(cleNoyau(PHRASE), d0));
  check('Signature refusée avec une autre phrase', !signatureValide(cleNoyau('une autre phrase bien longue'), d0));
  check('Demande modifiée après signature : refusée', !signatureValide(cleNoyau(PHRASE), { ...d0, blobs: { 'server/garde.mjs': { mode: '100644', blob: 'y' } } }));

  // ---------- Dépôt jetable ----------
  g('init', '-q', '-b', 'master');
  ecrire('.gitignore', 'data/\nnode_modules/\n');
  ecrire('t.mjs', "import { existsSync } from 'node:fs'; if (existsSync('rouge.txt')) { console.log('ÉCHEC rouge'); process.exit(1); } console.log('1 réussis');\n");
  ecrire('server/index.mjs', SERVEUR(true));
  ecrire('server/a.mjs', 'export const a = 1;\n');
  ecrire('server/garde.mjs', '// garde v1\n');
  ecrire('config/regles.yaml', 'garde: {}\n');
  ecrire('config/protege.yaml', PROTEGE);
  ecrire('web/app.js', 'console.log(1);\n');
  g('add', '-A'); g('commit', '-q', '-m', 'Départ'); g('branch', 'next');
  const dataDir = join(R, 'data'); mkdirSync(dataDir, { recursive: true });
  const redem = [], journal = [];
  const cfg = { mises_a_jour: { tests: ['node t.mjs'], tests_appliquer: ['node t.mjs'], port_essai: 7823, sante_delai_s: 0, sante_essais: 2, sante_observation_s: 0, max_demarrages: 2 } };
  const maj = createMisesAJour({ root: R, dataDir, getConfig: () => cfg, journal: t => journal.push(t) });
  const promo = createPromotion({ maj, root: R, dataDir, port: 7822, journal: t => journal.push(t), verifierPhrase: (u, p) => u === 'proprio' && p === PHRASE, redemarrer: id => redem.push(id) });

  const promotionEnCours = { id: 'suivi', statut: 'en_cours', journal: [] };
  maj.ecrire('tache.json', promotionEnCours);
  const tacheAvantLecture = readFileSync(join(maj.dir, 'tache.json'), 'utf8');
  const observateur = createPromotion({ maj, root: R, dataDir });
  check('Consulter une promotion active conserve son état et son journal',
    observateur.etat().tache.statut === 'en_cours' && readFileSync(join(maj.dir, 'tache.json'), 'utf8') === tacheAvantLecture);
  const apresRedemarrage = createPromotion({ maj, root: R, dataDir, reprendreTacheInterrompue: true });
  check('Le serveur qui redémarre signale la tâche interrompue',
    apresRedemarrage.etatTache().statut === 'interrompue' && maj.lire('tache.json').journal.length === 1);

  // ---------- Lot mixte : la partie hors noyau passe, le noyau attend ----------
  sur('next', { 'server/a.mjs': 'export const a = 2;\n', 'web/app.js': 'console.log(2);\n' }, 'Orchestration : reprise du fil');
  sur('next', { 'server/garde.mjs': '// garde v2\n', 'config/regles.yaml': 'garde: { strict: true }\n' }, 'Sécurité : garde plus strict');
  // La version en service a un correctif que next n'a pas : il ne doit pas se perdre.
  ecrire('web/aide.html', 'aide');
  g('add', '-A'); g('commit', '-q', '-m', 'Interface : page d’aide (correctif direct)');
  const avant = g('rev-parse', 'HEAD');
  const t0 = Date.now();
  const t = promo.appliquer({ source: 'next', note: 'lot mixte' });
  const duree = Date.now() - t0;
  check(`Appliquer rend la main tout de suite (${duree} ms, tâche « ${t.statut} »)`, duree < 1500 && t.statut === 'en_cours');
  let refus = null; try { promo.appliquer({ source: 'next' }); } catch (e) { refus = e; }
  check('Second clic : « déjà en cours », pas mis en file', refus?.code === 409 && /déjà en cours/.test(refus.message));
  await promo.attendre();
  let e = promo.etatTache();
  check('Tâche réussie, étapes et journal consultables', e.statut === 'reussi' && e.etapes.some(x => x.nom === 'tests' && x.statut === 'ok') && e.etapes.some(x => x.nom === 'essai de démarrage' && x.statut === 'ok'), JSON.stringify(e));
  check('Hors noyau en service', lire('server/a.mjs').includes('2') && lire('web/app.js').includes('2'));
  check('Correctif de la version en service conservé (fusion, pas remplacement)', existsSync(join(R, 'web/aide.html')));
  check('Noyau PAS en service', lire('server/garde.mjs').includes('v1') && !lire('config/regles.yaml').includes('strict'));
  check('Un seul redémarrage demandé', redem.length === 1);
  const dem = promo.demandes()[0];
  check('Application séparée du noyau, résumée, en attente de la phrase', dem?.statut === 'attend_phrase' && dem.fichiers.slice().sort().join() === 'config/regles.yaml,server/garde.mjs' && /risque élevé/.test(dem.resume) && /garde plus strict/.test(dem.resume), JSON.stringify(dem).slice(0, 300));
  const hist = maj.etat().historique[0];
  check('Notes de version : les vrais changements, pas le commit technique', /reprise du fil/i.test(hist.notes) && !/Partie hors noyau/.test(hist.notes), hist.notes);
  check('Le noyau n\'est pas annoncé comme appliqué dans les notes', !/garde plus strict/i.test(hist.notes));

  // ---------- Santé : retour arrière automatique ----------
  const deployee = g('rev-parse', 'HEAD');
  maj.auDemarrage();
  let r = await promo.controleSante({ sante: async () => false });
  check('Santé en échec : retour arrière automatique', r?.statut === 'echec' && g('rev-parse', 'HEAD') === avant && lire('server/a.mjs').includes('1'), JSON.stringify(r));
  check('Retour arrière auto : redémarrage demandé et journalisé', redem.length === 2 && journal.some(j => /retour arrière automatique/.test(j)));
  check('Santé visible (historique)', promo.etat().sante[0]?.statut === 'echec');
  maj.auDemarrage();

  // Re-déploiement, puis santé bonne, puis plantages en boucle pendant l'observation.
  promo.refuserNoyau(dem.id);
  promo.appliquer({ source: 'next' }); await promo.attendre();
  maj.auDemarrage();
  r = await promo.controleSante({ sante: async () => true });
  check('Santé bonne : version gardée (observation)', r?.statut === 'observation' && lire('server/a.mjs').includes('2'));
  // Simule deux redémarrages de plus (plantage) : le compteur dépasse max_demarrages.
  const f = join(maj.dir, 'en_essai.json');
  const en = JSON.parse(readFileSync(f, 'utf8')); en.statut = 'observation'; en.demarrages = 2; writeFileSync(f, JSON.stringify(en));
  r = await promo.controleSante({ sante: async () => true });
  check('Plantage en boucle : retour arrière automatique', r?.statut === 'echec' && /plantage en boucle/.test(r.raison) && lire('server/a.mjs').includes('1'), JSON.stringify(r));
  maj.auDemarrage();

  // ---------- Essai de démarrage : une version qui plante n'entre jamais en service ----------
  promo.demandes().filter(d => d.statut === 'attend_phrase').forEach(d => promo.refuserNoyau(d.id));
  sur('next', { 'server/index.mjs': SERVEUR(false) }, 'Serveur : réécriture risquée');
  const avant2 = g('rev-parse', 'HEAD');
  promo.appliquer({ source: 'next' }); await promo.attendre();
  e = promo.etatTache();
  check('Plantage au démarrage détecté par l\'essai, rien déployé', e.statut === 'echoue' && /s'arrête au démarrage/.test(e.erreur) && g('rev-parse', 'HEAD') === avant2, e.erreur);
  sur('next', { 'server/index.mjs': SERVEUR(true) }, 'Serveur : réparé');
  sur('next', { 'rouge.txt': 'x' }, 'Divers : casse les tests');
  promo.appliquer({ source: 'next' }); await promo.attendre();
  e = promo.etatTache();
  check('Tests rouges : rien déployé', e.statut === 'echoue' && /tests rouges/.test(e.erreur) && g('rev-parse', 'HEAD') === avant2);
} catch (x) { ko++; console.log('ERREUR', x.stack || x.message); }

// ---------- Noyau : phrase, signature, serveur ou hôte ----------
try {
  const g2 = g;
  g2('checkout', '-q', 'next'); try { g2('rm', '-q', 'rouge.txt'); g2('commit', '-q', '-m', 'Tests : réparés'); } catch {} g2('checkout', '-q', 'master');
  const dataDir = join(R, 'data');
  const maj = createMisesAJour({ root: R, dataDir, getConfig: () => ({ mises_a_jour: { tests_appliquer: ['node t.mjs'], essai_demarrage: false } }) });
  const promo = createPromotion({ maj, root: R, dataDir, verifierPhrase: (u, p) => u === 'proprio' && p === PHRASE, redemarrer: () => {} });
  promo.demandes().filter(d => d.statut === 'attend_phrase').forEach(d => promo.refuserNoyau(d.id));
  const avantLot = g('rev-parse', 'HEAD');
  promo.appliquer({ source: 'next' }); await promo.attendre();
  const d = promo.demandes().find(x => x.statut === 'attend_phrase');
  check('Nouvelle demande du noyau créée', !!d, JSON.stringify(promo.etatTache()));
  let refus = null; try { promo.validerNoyau({ id: d.id, phrase: 'mauvaise phrase de test' }); } catch (x) { refus = x; }
  check('Mauvaise phrase : refusée', refus?.code === 401 && lire('server/garde.mjs').includes('v1'));
  // Sur le NAS, le garde est en lecture seule : la demande est signée puis laissée à l'hôte.
  chmodSync(join(R, 'server/garde.mjs'), 0o444);
  const v = promo.validerNoyau({ id: d.id, phrase: PHRASE });
  check('Garde en lecture seule : demande signée, renvoyée à l\'hôte (maj.sh noyau)', v.par_hote === true && /maj\.sh noyau/.test(v.commande) && promo.lireDemande(d.id).statut === 'signee');
  chmodSync(join(R, 'server/garde.mjs'), 0o644);
  // L'hôte (scripts/maj.mjs) revérifie avec SA copie de la clé.
  refus = null; try { promo.executerNoyau(promo.lireDemande(d.id), cleNoyau('une autre phrase bien longue')); } catch (x) { refus = x; }
  check('Hôte : clé différente → refus, rien appliqué', refus?.code === 403 && lire('server/garde.mjs').includes('v1'));
  // Une demande forgée (sans la phrase) ne passe pas non plus.
  const forgee = { ...promo.lireDemande(d.id), statut: 'signee', signature: 'ab'.repeat(32) };
  check('Demande forgée par un agent : signature invalide', !signatureValide(cleNoyau(PHRASE), forgee));
  const dd = { ...promo.lireDemande(d.id) }; dd.statut = 'signee'; delete dd.raison;
  const x = promo.executerNoyau({ ...dd, signature: signer(cleNoyau(PHRASE), dd) }, cleNoyau(PHRASE));
  check('Hôte : bonne clé → noyau appliqué', x.statut === 'appliquee' && lire('server/garde.mjs').includes('v2') && lire('config/regles.yaml').includes('strict'));
  check('Noyau : version d\'avant gardée (retour arrière possible)', maj.etat().precedent?.depuis === x.deploiement.id);
  // Mise à jour faite en deux temps (hors noyau puis noyau) : UN geste ramène à la version d'avant les deux.
  const pr = maj.etat().precedent;
  check('Retour arrière : vise la version d\'avant toute la mise à jour (2 parties)', pr.lots.length === 2 && pr.vers === avantLot, JSON.stringify(pr));
  chmodSync(join(R, 'server/garde.mjs'), 0o644);
  let refusR = null; try { maj.revenir({}); } catch (x) { refusR = x; }
  check('Sans l’hôte, le retour qui touche le noyau est refusé dans le conteneur', refusR?.hote === true && lire('server/garde.mjs').includes('v2'));
  const rv = maj.revenir({ noyauPermis: true });
  check('Un seul retour arrière défait hors noyau + noyau', g('rev-parse', 'HEAD') === avantLot && lire('server/garde.mjs').includes('v1') && !lire('config/regles.yaml').includes('strict') && /\+/.test(rv.annule || ''));
  // Noyau sans le garde (regles.yaml seul, inscriptible dans le conteneur) : garde en lecture seule (NAS) → toujours
  // renvoyé à l'hôte, jamais appliqué depuis le conteneur.
  promo.demandes().filter(x => x.statut === 'attend_phrase').forEach(x => promo.refuserNoyau(x.id));
  sur('next', { 'server/garde.mjs': lire('server/garde.mjs'), 'config/regles.yaml': 'garde: { tres_strict: true }\n' }, 'Règles : plus strictes');
  promo.appliquer({ source: 'next' }); await promo.attendre();
  const d3 = promo.demandes().find(x => x.statut === 'attend_phrase');
  check('Demande du noyau sans le garde (regles.yaml seul)', !!d3 && Object.keys(d3.blobs).join() === 'config/regles.yaml', JSON.stringify(d3 && Object.keys(d3.blobs)));
  chmodSync(join(R, 'server/garde.mjs'), 0o444);
  const v3 = promo.validerNoyau({ id: d3.id, phrase: PHRASE });
  check('Conteneur (garde en lecture seule) : noyau sans le garde renvoyé à l\'hôte, rien appliqué ici', v3.par_hote === true && !lire('config/regles.yaml').includes('tres_strict') && promo.lireDemande(d3.id).statut === 'signee', JSON.stringify({ par_hote: v3.par_hote }));
  chmodSync(join(R, 'server/garde.mjs'), 0o644);

  // « Mettre à jour » (file d'intégration) : le lot est coupé comme Appliquer, sans passer par next.
  promo.demandes().filter(x => x.statut === 'attend_phrase').forEach(x => promo.refuserNoyau(x.id));
  g('branch', '-f', 'integration', 'master');
  sur('integration', { 'web/lot.js': 'export const lot = 1;\n', 'server/garde.mjs': '// garde v4\n', 'deploy/nas/Dockerfile': 'FROM node:24\n' }, 'Lot mixte : interface + garde + image');
  const integ = g('rev-parse', 'integration');
  writeFileSync(join(R, 'data', 'deploiements', 'file.json'), JSON.stringify({ id: 'F1', statut: 'pret', base: 'master', resultat: { commit: integ, integrees: ['b-lot'], ecartees: [] } }));
  check('Aperçu du lot : la partie noyau est annoncée', JSON.stringify(maj.etat().pret?.noyau) === JSON.stringify(['deploy/nas/Dockerfile', 'server/garde.mjs']), JSON.stringify(maj.etat().pret?.noyau));
  const gardeAvant = lire('server/garde.mjs');
  promo.appliquer({ source: 'integration' }); await promo.attendre();
  const tl = promo.etatTache();
  check('Lot de la file : partie hors noyau déployée', tl.statut === 'reussi' && lire('web/lot.js').includes('lot = 1') && lire('server/garde.mjs') === gardeAvant && !existsSync(join(R, 'deploy/nas/Dockerfile')), JSON.stringify(tl.etapes));
  const d5 = promo.demandes().find(x => x.statut === 'attend_phrase');
  check('Lot de la file : partie noyau → demande à valider par la phrase', d5 && Object.keys(d5.blobs).sort().join() === 'deploy/nas/Dockerfile,server/garde.mjs' && tl.resultat.demande_noyau === d5.id, JSON.stringify(d5 && Object.keys(d5.blobs)));
  check('Dockerfile touché : la demande donne la commande de reconstruction (chemin réel du compose)', /\/volume1\/docker\/apps\/jacquard\/code\/deploy\/nas && docker compose build jacquard && docker compose up -d jacquard/.test(d5?.reconstruire?.commande || '') && /reconstruire/i.test(d5.resume));
  check('Lot de la file : plus « prêt à déployer » (pas de second clic)', maj.lire('file.json').statut === 'deploye' && !maj.etat().pret);
  writeFileSync(join(R, 'data', 'deploiements', 'demandes', `${d5.id}.json`), JSON.stringify({ ...d5, statut: 'appliquee' }));
  const rc = promo.marquerReconstruit(d5.id);
  check('Image reconstruite : marquée (la commande disparaît de l’écran)', !!rc.reconstruit_le && !!promo.lireDemande(d5.id).reconstruit_le);
  let rf = null; try { promo.marquerReconstruit('N0'); } catch (x) { rf = x; }
  check('Reconstruit sur une demande inconnue : refusé', rf?.code === 404);
} catch (x) { ko++; console.log('ERREUR', x.stack || x.message); }
finally {
  try { rmSync(R, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`);
  process.exit(ko ? 1 : 0);
}
