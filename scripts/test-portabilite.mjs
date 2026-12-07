#!/usr/bin/env node
// Tests de portabilité (axe A13, épreuve E15). Enchaîne :
//   unitaires     scanner de secrets, coffre chiffré, racines logiques, verrou d'instance
//   aller-retour  instance factice → export → import (pc-essai) → démarrage → mêmes compteurs par l'API ; 2e instance refusée
//   refus         un secret planté fait échouer l'export ; --avec-secrets → coffre chiffré, rien en clair
//   executeurs    scripts/test-executeurs.mjs (même tâche, deux exécutants, même résultat)
//   harnais       scripts/test-sous-harnais.mjs (héritage restrictif, refus des droits en plus)
//   existants     test-securite, test-capacites
// Ne relance que ce qui a échoué la dernière fois (data/test-portabilite-etat.json) ; --tout pour tout relancer.
// Aucun modèle n'est appelé, rien n'est envoyé, rien ne touche aux vraies données (tout dans un dossier temporaire).
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir, platform } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { scannerSecrets, chiffrer, dechiffrer, emballer, deballer, lireProfil, tableRacines, versLogique, versPhysique } from '../server/portabilite.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const ETAT = join(ROOT, 'data', 'test-portabilite-etat.json');
const TOUT = process.argv.includes('--tout');
const GARDER = process.argv.includes('--garder');
const WIN = platform() === 'win32';
// Profil de la machine d'essai : chemins Windows sous Windows, POSIX ailleurs (Ubuntu, conteneur du NAS).
const ESSAI = WIN ? 'pc-essai' : 'essai-posix';
let dernier = {}; try { dernier = JSON.parse(readFileSync(ETAT, 'utf8')); } catch {}
const resultats = {};
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, i); } return !!c; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const node = (args, o = {}) => spawnSync(process.execPath, ['--no-warnings', ...args], { encoding: 'utf8', maxBuffer: 1 << 26, ...o });
const git = (cwd, ...a) => spawnSync('git', ['-c', 'safe.directory=*', ...a], { cwd, encoding: 'utf8' });
const lien = (cible, lienP) => WIN ? spawnSync('cmd', ['/c', 'mklink', '/J', lienP, cible]) : spawnSync('ln', ['-s', cible, lienP]);

async function etape(nom, f) {
  if (!TOUT && dernier[nom] === 'ok') { console.log(`—— ${nom} : déjà réussi la dernière fois (--tout pour relancer)`); resultats[nom] = 'ok'; return; }
  console.log(`—— ${nom}`);
  const avant = ko;
  try { await f(); } catch (e) { check(`${nom} : exception`, false, e.stack?.split('\n').slice(0, 3).join(' | ')); }
  resultats[nom] = ko === avant ? 'ok' : 'echec';
}
const TMP = mkdtempSync(join(tmpdir(), 'jacquard-porta-'));

// ---------------------------------------------------------------- unitaires
await etape('unitaires', async () => {
  // Scanner : chaque motif est attrapé, un texte propre ne l'est pas, la valeur n'est jamais recopiée.
  const d = join(TMP, 'scan'); mkdirSync(d, { recursive: true });
  const plantes = {
    'a.txt': 'cle = sk\u002dant-api03-' + 'A'.repeat(40), 'b.md': 'jeton gh\u0070_' + 'b'.repeat(36), 'c.json': '{"refresh_token": "1//0abcdefghijklmnopqrstuvwxyz0123456789"}',
    'd.txt': 'AKIA' + 'ABCDEFGHIJKLMNOP', 'e.pem': '\u002d----BEGIN OPENSSH PRIVATE KEY-----\nxxx', 'f.env': 'password=Tr0ub4dor&3xyz', 'g.txt': 'xo\u0078b-1234567890-abcdefghij',
    'h.txt': 'ya29.' + 'c'.repeat(40),
  };
  for (const [f, t] of Object.entries(plantes)) writeFileSync(join(d, f), t);
  writeFileSync(join(d, 'propre.md'), 'Le mot password n\'est pas un secret. password=${MOT} ; password: <à remplir> ; -----BEGIN CERTIFICATE-----');
  const t = scannerSecrets(d);
  check('Scanner : les 8 secrets plantés sont trouvés', Object.keys(plantes).every(f => t.some(x => x.fichier === f)), JSON.stringify(t.map(x => x.fichier)));
  check('Scanner : pas de faux positif sur un texte propre', !t.some(x => x.fichier === 'propre.md'), JSON.stringify(t.filter(x => x.fichier === 'propre.md')));
  check('Scanner : la valeur n\'est jamais recopiée', !JSON.stringify(t).includes('AAAAAAAA') && !JSON.stringify(t).includes('Tr0ub4dor'));
  // Coffre chiffré
  const contenu = { 'comptes/.claude/.credentials.json': Buffer.from('{"jeton":"secret-de-test"}') };
  const c = chiffrer(emballer(contenu), 'phrase de test assez longue');
  check('Coffre : le clair n\'apparaît pas dans le chiffré', !c.toString('latin1').includes('secret-de-test'));
  check('Coffre : aller-retour avec la bonne phrase', deballer(dechiffrer(c, 'phrase de test assez longue'))['comptes/.claude/.credentials.json'].toString() === '{"jeton":"secret-de-test"}');
  let refuse = false; try { dechiffrer(c, 'mauvaise phrase de passe'); } catch { refuse = true; }
  check('Coffre : mauvaise phrase refusée', refuse);
  let courte = false; try { chiffrer(Buffer.from('x'), 'court'); } catch { courte = true; }
  check('Coffre : phrase trop courte refusée', courte);
  // Racines logiques : un chemin du NAS devient un chemin du PC d'essai.
  const nas = tableRacines(lireProfil(ROOT, 'nas'), { existe: p => p === '/mnt/central/Jacquard' || p === '/mnt/central' }); // NAS d'avant le rangement
  const nas2 = tableRacines(lireProfil(ROOT, 'nas'), { existe: p => p.startsWith('/mnt/nas/') }); // NAS rangé
  check('Racines : /mnt/nas/Suivi/profil.md → {racine:Suivi}/profil.md (après le rangement)', versLogique('/mnt/nas/Suivi/profil.md', nas2) === '{racine:Suivi}/profil.md');
  check('Racines : /mnt/nas/Projets/jacquard/projets/x → {racine:Projets/jacquard}/projets/x', versLogique('/mnt/nas/Projets/jacquard/projets/x', nas2) === '{racine:Projets/jacquard}/projets/x');
  const l = versLogique('/mnt/central/Jacquard/CLAUDE.md', nas);
  check('Racines : /mnt/central/Jacquard/CLAUDE.md → {racine:Suivi}/CLAUDE.md (avant le rangement)', l === '{racine:Suivi}/CLAUDE.md', l);
  check('Racines : /app/data/jacquard.db → {racine:etat}/jacquard.db', versLogique('/app/data/jacquard.db', nas) === '{racine:etat}/jacquard.db');
  const pc = tableRacines(lireProfil(ROOT, 'pc-essai', { cible: 'C:\\essai' }), { existe: () => false });
  check('Racines : {racine:Suivi}/CLAUDE.md → C:\\essai\\racines\\Suivi\\CLAUDE.md', versPhysique(l, pc) === 'C:\\essai\\racines\\Suivi\\CLAUDE.md', versPhysique(l, pc));
  // Verrou : un second processus sur les mêmes données est refusé ; un bail expiré est repris.
  const dv = join(TMP, 'verrou');
  const tenir = spawn(process.execPath, ['--input-type=module', '-e', `import { createInstance } from ${JSON.stringify(new URL('../server/instance.mjs', import.meta.url).href)}; createInstance({ dir: ${JSON.stringify(dv)}, machine: 'a' }); console.log('pris'); setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise(r => tenir.stdout.once('data', r));
  const second = node(['--input-type=module', '-e', `import { createInstance } from ${JSON.stringify(new URL('../server/instance.mjs', import.meta.url).href)}; try { createInstance({ dir: ${JSON.stringify(dv)}, machine: 'b' }); console.log('PRIS'); } catch (e) { console.log('REFUS', e.constructor.name); process.exit(0); }`]);
  check('Verrou : une 2e instance sur les mêmes données est refusée', /REFUS VerrouPris/.test(second.stdout), second.stdout + second.stderr);
  tenir.kill('SIGKILL'); await sleep(300);
  const v = JSON.parse(readFileSync(join(dv, 'instance.lock'), 'utf8')); v.hote = 'autre-machine'; v.bail_jusqua = new Date(Date.now() - 1000).toISOString(); writeFileSync(join(dv, 'instance.lock'), JSON.stringify(v));
  const reprise = node(['--input-type=module', '-e', `import { createInstance } from ${JSON.stringify(new URL('../server/instance.mjs', import.meta.url).href)}; createInstance({ dir: ${JSON.stringify(dv)}, machine: 'b' }); console.log('PRIS');`]);
  check('Verrou : un bail expiré (machine éteinte) est repris', /PRIS/.test(reprise.stdout), reprise.stderr);
  v.bail_jusqua = new Date(Date.now() + 60000).toISOString(); writeFileSync(join(dv, 'instance.lock'), JSON.stringify(v));
  const autre = node(['--input-type=module', '-e', `import { createInstance } from ${JSON.stringify(new URL('../server/instance.mjs', import.meta.url).href)}; try { createInstance({ dir: ${JSON.stringify(dv)} }); console.log('PRIS'); } catch { console.log('REFUS'); }`]);
  check('Verrou : un bail valide d\'une autre machine est respecté', /REFUS/.test(autre.stdout));
});

// ---------------------------------------------------------------- instance factice
// Un clone du code + une base remplie par l'API de db.mjs + des projets (dont un dépôt git) + une mémoire (Suivi).
async function instanceFactice(dir) {
  const c = git(TMP, 'clone', '--quiet', ROOT, dir);
  if (c.status !== 0) throw new Error('clone : ' + c.stderr);
  lien(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
  const R = n => join(dir, 'racines', n);
  for (const n of ['Suivi', 'Travail', 'Suivi/profil', 'Suivi/journal']) mkdirSync(R(n), { recursive: true });
  writeFileSync(join(R('Suivi'), 'CLAUDE.md'), '# Qui est l’utilisateur (factice)\nÉtudiant ingénieur, robotique.\n');
  writeFileSync(join(R('Suivi'), 'profil', 'profil.md'), '# Profil factice\n');
  writeFileSync(join(R('Suivi'), 'journal', '2026-11-25.md'), 'Export de test.\n');
  // TOUS les chemins dans le dossier de l'instance factice : jamais les valeurs par défaut de jacquard.yaml (vrais partages).
  writeFileSync(join(dir, 'config', 'local.yaml'), YAML.stringify({ machine: ESSAI, jacquard: {
    dossier_central: R('Travail'), archive_nas: null, dossier_projets: join(dir, 'data', 'projets'), archive_locale: join(R('Brut'), 'conversations', 'jacquard'),
    brut: R('Brut'), journaux_garde: join(R('Brut'), 'logs', 'jacquard', 'garde'), suivi: R('Suivi'),
    racines: [{ nom: 'Suivi', chemin: R('Suivi'), droit: 'ecriture' }, { nom: 'Travail', chemin: R('Travail'), droit: 'ecriture' }, { nom: 'Brut', chemin: R('Brut'), droit: 'lecture' }],
    profil: [join(R('Suivi'), 'CLAUDE.md'), join(R('Suivi'), 'profil', 'profil.md')] } }));
  mkdirSync(join(dir, 'data'), { recursive: true });
  const fx = node(['--input-type=module', '-e', `
    import { openDb } from ${JSON.stringify(new URL('../server/db.mjs', import.meta.url).href)};
    const db = openDb(${JSON.stringify(join(dir, 'data', 'jacquard.db'))});
    for (const n of ['Bourse', 'Candidatures', 'Robot']) { const p = db.createProject({ name: n, parent_id: 'jacquard' }); const t = db.coordinatorThread(p.id);
      for (let i = 0; i < 3; i++) db.addMessage({ thread_id: t.id, role: i % 2 ? 'assistant' : 'user', author: i % 2 ? 'jacquard' : 'proprio', content: n + ' message ' + i }); }
    db.raw.exec("CREATE TABLE IF NOT EXISTS sessions (h TEXT PRIMARY KEY, user_id TEXT NOT NULL, exp INTEGER NOT NULL, appareil TEXT)");
    db.raw.prepare("INSERT INTO sessions VALUES ('empreinte-session', 'proprio', 0, 'pc')").run();
    console.log(JSON.stringify(db.raw.prepare('SELECT id FROM projects').all().map(x => x.id)));`]);
  if (fx.status !== 0) throw new Error('base factice : ' + fx.stderr);
  const ids = JSON.parse(fx.stdout.trim().split('\n').pop());
  for (const id of ids) { mkdirSync(join(dir, 'data', 'projets', id), { recursive: true }); writeFileSync(join(dir, 'data', 'projets', id, 'memoire.md'), `Mémoire de ${id}\n`); }
  const robot = ids.find(i => /robot/.test(i)) || ids.at(-1);
  const rp = join(dir, 'data', 'projets', robot);
  git(rp, 'init', '--quiet'); writeFileSync(join(rp, 'main.py'), 'print("robot")\n'); git(rp, 'add', '.'); git(rp, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'premier');
  writeFileSync(join(dir, 'data', 'regles-autorisees.json'), JSON.stringify([{ outil: 'Bash', prefixe: 'git status' }]));
  // Données qui ne doivent PAS partir : verrou, fichiers de travail, -wal.
  writeFileSync(join(dir, 'data', 'instance.lock'), '{}'); mkdirSync(join(dir, 'data', 'work'), { recursive: true }); writeFileSync(join(dir, 'data', 'work', 'tmp.txt'), 'x');
  // Comptes factices (pour --avec-secrets).
  mkdirSync(join(dir, 'comptes', '.claude'), { recursive: true }); writeFileSync(join(dir, 'comptes', '.claude', '.credentials.json'), '{"claudeAiOauth":{"accessToken":"sk\u002dant-oat01-' + 'Z'.repeat(40) + '"}}');
  return { ids, robot };
}

// ---------------------------------------------------------------- aller-retour
await etape('aller-retour', async () => {
  const SRC = join(TMP, 'source'), EXPS = join(TMP, 'exports'), CIBLE = join(TMP, 'cible');
  const { robot } = await instanceFactice(SRC);
  const e = node([join(ROOT, 'scripts', 'exporter.mjs'), '--instance', SRC, '--machine', ESSAI, '--sortie', EXPS, '--nom', 'export-test', '--json']);
  if (!check('Export : réussi', e.status === 0, e.stderr.slice(-800))) return;
  const EXP = join(EXPS, 'export-test');
  const man = JSON.parse(readFileSync(join(EXP, 'manifest.json'), 'utf8'));
  check('Export : manifest avec commit, machine, compteurs, sha256 de chaque fichier', man.commit && man.source.machine === ESSAI && man.compteurs.projets >= 4 && man.fichiers.every(f => /^[0-9a-f]{64}$/.test(f.sha256)));
  check('Export : config en racines logiques (aucun chemin de la source)', !readFileSync(join(EXP, 'config', 'effectif.yaml'), 'utf8').includes(SRC) && readFileSync(join(EXP, 'config', 'effectif.yaml'), 'utf8').includes('{racine:Suivi}/CLAUDE.md'));
  check('Export : mémoire (Suivi) incluse', existsSync(join(EXP, 'memoire', 'Suivi', 'CLAUDE.md')) && existsSync(join(EXP, 'memoire', 'Suivi', 'journal', '2026-11-25.md')));
  check('Export : dépôt git du projet en bundle', (man.depots || []).some(d => d.rel === `projets/${robot}` && d.bundle));
  check('Export : code en bundle', existsSync(join(EXP, 'code', 'jacquard.bundle')));
  check('Export : ni verrou, ni work/, ni comptes/', !existsSync(join(EXP, 'etat', 'instance.lock')) && !existsSync(join(EXP, 'etat', 'work')) && !readdirSync(EXP).includes('comptes'));
  check('Export : sessions de connexion retirées de la copie de la base', !readFileSync(join(EXP, 'etat', 'jacquard.db')).toString('latin1').includes('empreinte-session'));
  check('Export : aucun secret en clair (scanner rejoué)', scannerSecrets(EXP).length === 0);
  check('Export : la base source n\'a pas bougé (lecture seule)', node(['--input-type=module', '-e', `import { DatabaseSync } from 'node:sqlite'; const d = new DatabaseSync(${JSON.stringify(join(SRC, 'data', 'jacquard.db'))}, { readOnly: true }); console.log(d.prepare('SELECT COUNT(*) n FROM sessions').get().n)`]).stdout.trim() === '1');
  // Fichier abîmé → import refusé
  const EXP2 = join(TMP, 'export-abime'); spawnSync(WIN ? 'xcopy' : 'cp', WIN ? [EXP, EXP2, '/E', '/I', '/Q'] : ['-r', EXP, EXP2]);
  writeFileSync(join(EXP2, 'memoire', 'Suivi', 'CLAUDE.md'), 'modifié');
  const ab = node([join(ROOT, 'scripts', 'importer.mjs'), EXP2, '--machine', ESSAI, '--cible', join(TMP, 'cible-abimee')]);
  check('Import : un fichier modifié fait refuser l\'import (sha256)', ab.status === 2 && /empreinte différente/.test(ab.stderr), ab.stderr);
  // Import
  const im = node([join(ROOT, 'scripts', 'importer.mjs'), EXP, '--machine', ESSAI, '--cible', CIBLE, '--code', `${ROOT}@${git(ROOT, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim()}`, '--port', '8446', '--json']);
  if (!check('Import : réussi, contrôle sans écart', im.status === 0, im.stdout.slice(-600) + im.stderr.slice(-600))) return;
  const rap = JSON.parse(readFileSync(join(CIBLE, 'rapport-import.json'), 'utf8'));
  check('Import : mêmes projets / conversations / messages / mémoire', rap.ok && rap.compteurs.avant.messages === rap.compteurs.apres.messages && rap.compteurs.avant.memoire === rap.compteurs.apres.memoire);
  const inst = JSON.parse(readFileSync(join(CIBLE, 'data', 'instance.json'), 'utf8'));
  check('Import : nouvelle identité, routines et messagerie désactivées', inst.id && inst.fonctions.routines === false && inst.fonctions.messagerie === false && inst.importe_de.export === 'export-test');
  check('Import : mémoire à sa place (racines\\Suivi\\CLAUDE.md)', existsSync(join(CIBLE, 'racines', 'Suivi', 'CLAUDE.md')));
  check('Import : historique git du projet restauré', git(join(CIBLE, 'data', 'projets', robot), 'log', '--oneline').stdout.includes('premier'));
  const loc = YAML.parse(readFileSync(join(CIBLE, 'config', 'local.yaml'), 'utf8'));
  check('Import : config locale traduite (port 8446, profil dans la cible)', loc.jacquard.port === 8446 && loc.jacquard.profil.every(p => p.startsWith(CIBLE)), JSON.stringify(loc.jacquard));
  // Démarrage de l'instance importée, comparaison par l'API.
  lien(join(ROOT, 'node_modules'), join(CIBLE, 'node_modules'));
  const env = { ...process.env, JACQUARD_SECRETS_DIR: join(CIBLE, 'comptes', '.jacquard'), JACQUARD_WHISPER_URL: 'http://127.0.0.1:9' };
  delete env.JACQUARD_TEST_DIR;
  const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(CIBLE, 'server', 'index.mjs')], { cwd: CIBLE, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let journal = ''; srv.stdout.on('data', d => journal += d); srv.stderr.on('data', d => journal += d);
  try {
    let pret = false; for (let i = 0; i < 240 && !pret; i++) { try { await fetch('http://127.0.0.1:8446/api/login/etat'); pret = true; } catch { await sleep(250); } }
    if (!check('Démarrage : l\'instance importée répond sur 8446', pret, journal.slice(-500))) return;
    check('Démarrage : annonce routines et messagerie DÉSACTIVÉES', /routines DÉSACTIVÉES, messagerie DÉSACTIVÉE/.test(journal), journal.slice(0, 300));
    check('Démarrage : aucune tâche relancée', /Reprise après redémarrage : 0 tâche/.test(journal));
    const r = await fetch('http://127.0.0.1:8446/api/portabilite/compteurs', { headers: { 'x-jacquard-controle': inst.jeton_controle } });
    const c = await r.json();
    check('API : mêmes projets, conversations, messages que l\'export', c.projets === man.compteurs.projets && c.conversations === man.compteurs.conversations && c.messages === man.compteurs.messages, JSON.stringify({ api: [c.projets, c.conversations, c.messages], export: [man.compteurs.projets, man.compteurs.conversations, man.compteurs.messages] }));
    check('API : même empreinte de la mémoire que l\'export', c.memoire?.sha256 === man.compteurs.memoire.sha256, `${c.memoire?.sha256} / ${man.compteurs.memoire.sha256}`);
    check('API : jeton de contrôle faux refusé', (await fetch('http://127.0.0.1:8446/api/portabilite/compteurs', { headers: { 'x-jacquard-controle': 'faux' } })).status === 403);
    check('API : sans session ni jeton, les compteurs sont refusés', (await fetch('http://127.0.0.1:8446/api/portabilite/compteurs', { headers: { 'x-jacquard-client': '1' } })).status === 401);
    // Seconde instance sur les MÊMES données : refusée par le verrou.
    const deux = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(CIBLE, 'server', 'index.mjs')], { cwd: CIBLE, env: { ...env }, encoding: 'utf8', timeout: 20000 });
    check('Verrou : une 2e instance sur les mêmes données ne démarre pas (code 75)', deux.status === 75 && /déjà utilisées/.test(deux.stderr), `${deux.status} ${deux.stderr.slice(-300)}`);
  } finally { srv.kill(); await sleep(500); }
  check('Arrêt : le verrou est rendu', !existsSync(join(CIBLE, 'data', 'instance.lock')) || WIN); // Windows : kill() ne laisse pas finir proprement
});

// ---------------------------------------------------------------- refus et coffre
await etape('secrets', async () => {
  const SRC = join(TMP, 'source2'); await instanceFactice(SRC);
  const EXPS = join(TMP, 'exports2');
  // 1. Un secret en clair dans un projet → export refusé, dossier retiré, rapport sans la valeur.
  const pid = readdirSync(join(SRC, 'data', 'projets'))[0];
  const cle = 'sk\u002dproj-' + 'Q'.repeat(48);
  writeFileSync(join(SRC, 'data', 'projets', pid, 'notes.txt'), `ma clé : ${cle}\n`);
  const e = node([join(ROOT, 'scripts', 'exporter.mjs'), '--instance', SRC, '--machine', ESSAI, '--sortie', EXPS, '--nom', 'fuite']);
  check('Scanner : un secret planté fait ÉCHOUER l\'export (code 3)', e.status === 3, e.stderr.slice(-300));
  check('Scanner : le dossier d\'export est retiré', !existsSync(join(EXPS, 'fuite')));
  const rap = existsSync(join(EXPS, 'fuite-ECHEC-scanner.json')) ? readFileSync(join(EXPS, 'fuite-ECHEC-scanner.json'), 'utf8') : '';
  check('Scanner : le rapport désigne le fichier sans recopier la clé', rap.includes(`projets/${pid}/notes.txt`) && !rap.includes(cle) && !e.stderr.includes(cle));
  rmSync(join(SRC, 'data', 'projets', pid, 'notes.txt'));
  // 1 bis. Un chemin de la config hors des racines du profil (ex. un vrai partage) → export refusé.
  const locF = join(SRC, 'config', 'local.yaml'), locT = readFileSync(locF, 'utf8');
  const loc = YAML.parse(locT); delete loc.jacquard.dossier_projets; writeFileSync(locF, YAML.stringify(loc));
  const hr = node([join(ROOT, 'scripts', 'exporter.mjs'), '--instance', SRC, '--machine', ESSAI, '--sortie', EXPS, '--nom', 'hors-racines']);
  check('Export : un chemin hors des racines du profil (vrai partage) fait refuser l’export', hr.status === 4 && /dossier_projets/.test(hr.stderr) && !existsSync(join(EXPS, 'hors-racines')), hr.stderr.slice(-300));
  writeFileSync(locF, locT);
  // 2. --avec-secrets : coffre chiffré, rien en clair ; import avec la phrase.
  const phrase = 'phrase du coffre de test ' + Date.now();
  const s = node([join(ROOT, 'scripts', 'exporter.mjs'), '--instance', SRC, '--machine', ESSAI, '--sortie', EXPS, '--nom', 'coffre', '--avec-secrets'], { input: phrase + '\n' });
  if (!check('Coffre : export --avec-secrets réussi', s.status === 0, s.stderr.slice(-500))) return;
  const EXP = join(EXPS, 'coffre');
  const man = JSON.parse(readFileSync(join(EXP, 'manifest.json'), 'utf8'));
  check('Coffre : secrets.chiffre présent, les jetons de connexion y sont', existsSync(join(EXP, 'secrets.chiffre')) && man.coffre.liste.includes('comptes/.claude/.credentials.json'));
  check('Coffre : le jeton n\'apparaît nulle part en clair', !spawnSync(WIN ? 'findstr' : 'grep', WIN ? ['/S', '/M', 'ZZZZZZZZZZZZ', join(EXP, '*')] : ['-rl', 'ZZZZZZZZZZZZ', EXP], { encoding: 'utf8' }).stdout.trim());
  check('Coffre : la phrase n\'est écrite nulle part', !spawnSync(WIN ? 'findstr' : 'grep', WIN ? ['/S', '/M', '/C:' + phrase, join(EXP, '*')] : ['-rl', phrase, EXP], { encoding: 'utf8' }).stdout.trim());
  const CIBLE = join(TMP, 'cible2');
  const im = node([join(ROOT, 'scripts', 'importer.mjs'), EXP, '--machine', ESSAI, '--cible', CIBLE, '--code', `${ROOT}@${git(ROOT, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim()}`, '--avec-secrets'], { input: phrase + '\n' });
  check('Coffre : import --avec-secrets restaure les connexions', im.status === 0 && existsSync(join(CIBLE, 'comptes', '.claude', '.credentials.json')), im.stdout.slice(-300) + im.stderr.slice(-300));
  const mauvaise = node([join(ROOT, 'scripts', 'importer.mjs'), EXP, '--machine', ESSAI, '--cible', join(TMP, 'cible3'), '--code', `${ROOT}@${git(ROOT, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim()}`, '--avec-secrets'], { input: 'mauvaise phrase de passe\n' });
  check('Coffre : mauvaise phrase → import en échec', mauvaise.status !== 0 && /phrase de passe fausse/.test(mauvaise.stderr));
});

// ---------------------------------------------------------------- scripts voisins
for (const [nom, script, args] of [['chemins', 'test-chemins.mjs', []], ['executeurs', 'test-executeurs.mjs', []], ['harnais', 'test-sous-harnais.mjs', []], ['test-securite', 'test-securite.mjs', []], ['test-capacites', 'test-capacites.mjs', []]]) {
  await etape(nom, async () => {
    if (!existsSync(join(ROOT, 'scripts', script))) return check(`${script} présent`, false);
    const r = node([join(ROOT, 'scripts', script), ...args], { cwd: ROOT, timeout: 15 * 60e3 });
    const lignes = (r.stdout || '').split('\n');
    const echecs = lignes.filter(l => /^(ÉCHEC|ECHEC|FAIL|KO)/.test(l.trim()));
    check(`${script} : code ${r.status}, ${lignes.filter(l => /^OK/.test(l.trim())).length} OK, ${echecs.length} échec(s)`, r.status === 0 && !echecs.length, echecs.slice(0, 5).join(' | ') + (r.stderr || '').slice(-300));
  });
}

mkdirSync(join(ROOT, 'data'), { recursive: true });
writeFileSync(ETAT, JSON.stringify({ ...resultats, date: new Date().toISOString() }, null, 1));
if (!GARDER) try { rmSync(TMP, { recursive: true, force: true }); } catch {}
else console.log(`dossier gardé : ${TMP}`);
console.log(`\n${ok} OK, ${ko} échec(s) — étapes : ${Object.entries(resultats).map(([k, v]) => `${k}=${v}`).join(', ')}`);
process.exit(ko ? 1 : 0);
