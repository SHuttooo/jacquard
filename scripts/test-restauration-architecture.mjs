// Export/import réel, WAL vivant et fichiers entièrement synthétiques, sans serveur.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync, copyFileSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import YAML from 'yaml';
import { sha256Fichier } from '../server/portabilite.mjs';

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));
const temp = mkdtempSync(join(tmpdir(), 'jacquard-restauration-'));
const src = join(temp, 'source'), cible = join(temp, 'restaure'), exports = join(temp, 'exports');
const profil = process.platform === 'win32' ? 'pc-essai' : 'essai-posix';
const texte = (p, s) => { mkdirSync(resolve(p, '..'), { recursive: true }); writeFileSync(p, s); };
const lancer = (bin, args, options = {}) => {
  const r = spawnSync(bin, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024, ...options });
  assert.equal(r.status, 0, String(r.stdout || '').slice(-1000) + '\n' + String(r.stderr || '').slice(-1500)); return r.stdout;
};
let db;
try {
  mkdirSync(src); const data = join(src, 'data'), suivi = join(src, 'racines', 'Suivi'), brut = join(src, 'racines', 'Brut');
  mkdirSync(data);
  const conf = { base: join(data, 'jacquard.db'), dossier_projets: join(data, 'projets'), suivi, profil: [join(suivi, 'profil.md')],
    brut, archive_locale: join(brut, 'conversations'), archive_nas: null, dossier_central: join(src, 'racines', 'Travail'),
    racines: [{ nom: 'Suivi', chemin: suivi, droit: 'ecriture' }] };
  texte(join(src, 'config', 'jacquard.yaml'), YAML.stringify(conf));
  texte(join(src, 'package.json'), JSON.stringify({ name: 'fixture-synthetique', version: '0.0.0', private: true }));
  texte(join(src, 'plugin/skills/fixture-stable/SKILL.md'), 'Skill suivie version un.\n');
  texte(join(src, 'plugin/skills/fixture-modifiee/SKILL.md'), 'Skill suivie originale.\n');
  texte(join(src, 'plugin/skills/fixture-retiree/SKILL.md'), 'Ancienne skill retirée du code suivant.\n');
  lancer('git', ['init', '--quiet', src]); lancer('git', ['-C', src, 'add', '.']);
  lancer('git', ['-C', src, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '--quiet', '-m', 'fixture']);
  process.env.JACQUARD_TEST_DIR = data;
  const { openDb } = await import('../server/db.mjs');
  db = openDb(conf.base);
  db.raw.exec('PRAGMA wal_autocheckpoint=0');
  const projet = db.createProject({ id: 'fixture', name: 'Projet synthétique', architecture: 'solo' });
  const fil = db.createThread({ project_id: projet.id, title: 'Fil synthétique' });
  const message = db.addMessage({ thread_id: fil.id, role: 'user', author: 'fixture', content: 'Premier état synthétique' });
  db.createTask({ project_id: projet.id, thread_id: fil.id, titre: 'Tâche synthétique', consigne: 'Aucun moteur' });
  db.raw.exec('CREATE TABLE fichiers_fixture (message_id INTEGER REFERENCES messages(id), chemin TEXT NOT NULL); CREATE TABLE sessions (h TEXT PRIMARY KEY, user_id TEXT, exp INTEGER)');
  db.raw.prepare('INSERT INTO sessions VALUES (?,?,?)').run('session-fictive', 'fixture', 0);
  db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const walMessage = db.addMessage({ thread_id: fil.id, role: 'assistant', author: 'fixture', content: 'Commit présent seulement dans WAL' });
  db.raw.prepare('INSERT INTO fichiers_fixture VALUES (?,?)').run(walMessage.id, 'fixture/donnees/livrable.txt');
  assert(statSync(conf.base + '-wal').size > 0);
  const brutDb = join(temp, 'copie-brute.db'); copyFileSync(conf.base, brutDb);
  const copieBrute = new DatabaseSync(brutDb, { readOnly: true });
  assert.equal(copieBrute.prepare('SELECT COUNT(*) n FROM messages').get().n, 1, 'Une copie brute du .db rate le commit WAL'); copieBrute.close();
  const fichiers = {
    'data/projets/fixture/donnees/livrable.txt': 'Livrable lié au message WAL.\n',
    'data/projets/fixture/memoire.md': 'Mémoire projet synthétique.\n',
    'racines/Suivi/profil.md': 'Profil entièrement fictif.\n',
    'racines/Suivi/journal/2026-12-10.md': 'Journal synthétique.\n',
    'racines/Suivi/parcours/etapes.md': 'Parcours synthétique.\n',
    'racines/Suivi/_prive/fixture.md': 'Contenu privé uniquement synthétique.\n',
    'racines/Brut/conversations/fixture.jsonl': '{"fixture":true}\n',
    'racines/Travail/document.txt': 'Document externe synthétique non couvert par défaut.\n',
    'plugin/skills/fixture-locale/SKILL.md': '# Skill synthétique non commité\n',
    'plugin/skills/fixture-modifiee/SKILL.md': 'Modification locale hors Git à garder.\n',
  };
  for (const [rel, contenu] of Object.entries(fichiers)) texte(join(src, rel), contenu);
  lancer(process.execPath, ['--no-warnings', join(ROOT, 'scripts/exporter.mjs'), '--instance', src, '--machine', profil, '--sortie', exports, '--nom', 'preuve', '--json']);
  const exp = join(exports, 'preuve'), manifest = JSON.parse(readFileSync(join(exp, 'manifest.json'), 'utf8'));
  assert(manifest.fichiers.some(f => f.chemin === 'skills/fixture-locale/SKILL.md'));
  assert(!manifest.fichiers.some(f => /\.db-(wal|shm)$/.test(f.chemin)));
  assert(!manifest.options.avec_brut && !existsSync(join(exp, 'brut')));
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM sessions').get().n, 1, 'La source garde sa session');
  lancer(process.execPath, ['--no-warnings', join(ROOT, 'scripts/importer.mjs'), exp, '--machine', profil, '--cible', cible, '--json']);
  const rapport = JSON.parse(readFileSync(join(cible, 'rapport-import.json'), 'utf8')); assert.equal(rapport.ok, true);
  const restauree = new DatabaseSync(join(cible, 'data/jacquard.db'), { readOnly: true });
  try {
    assert.equal(restauree.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(restauree.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(restauree.prepare('SELECT COUNT(*) n FROM messages').get().n, 2);
    assert.equal(restauree.prepare('SELECT COUNT(*) n FROM sessions').get().n, 0);
    const lien = restauree.prepare('SELECT f.chemin FROM fichiers_fixture f JOIN messages m ON m.id=f.message_id JOIN threads t ON t.id=m.thread_id JOIN tasks k ON k.thread_id=t.id AND k.project_id=t.project_id WHERE m.id=?').get(walMessage.id);
    assert.equal(lien.chemin, 'fixture/donnees/livrable.txt');
    assert.equal(readFileSync(join(cible, 'data/projets', lien.chemin), 'utf8'), fichiers['data/projets/fixture/donnees/livrable.txt']);
  } finally { restauree.close(); }
  for (const rel of ['data/projets/fixture/memoire.md', 'racines/Suivi/profil.md', 'racines/Suivi/journal/2026-12-10.md', 'racines/Suivi/parcours/etapes.md', 'racines/Suivi/_prive/fixture.md']) assert.equal(sha256Fichier(join(cible, rel)), sha256Fichier(join(src, rel)));
  assert.equal(existsSync(join(cible, 'racines/Brut/conversations/fixture.jsonl')), false, 'Brut optionnel, absent par défaut');
  assert.equal(existsSync(join(cible, 'racines/Travail/document.txt')), false, 'Toute la racine Travail n’est pas une sauvegarde implicite');
  const identite = JSON.parse(readFileSync(join(cible, 'data/instance.json'), 'utf8'));
  assert.deepEqual(identite.fonctions, { routines: false, messagerie: false });
  // Régression réelle : présent dans l'export, absent du bundle git du code.
  assert(existsSync(join(cible, 'plugin/skills/fixture-locale/SKILL.md')), 'Skill exporté hors Git perdu par l’import');
  assert.equal(sha256Fichier(join(cible, 'plugin/skills/fixture-locale/SKILL.md')), sha256Fichier(join(src, 'plugin/skills/fixture-locale/SKILL.md')));
  const recent = join(temp, 'code-plus-recent');
  lancer('git', ['clone', '--quiet', src, recent]); lancer('git', ['-C', recent, 'branch', '-M', 'recette']);
  texte(join(recent, 'plugin/skills/fixture-stable/SKILL.md'), 'Skill suivie version deux.\n');
  texte(join(recent, 'plugin/skills/fixture-modifiee/SKILL.md'), 'Version deux du code.\n');
  texte(join(recent, 'plugin/skills/fixture-nouvelle/SKILL.md'), 'Nouvelle skill du code cible.\n');
  lancer('git', ['-C', recent, 'rm', '--quiet', 'plugin/skills/fixture-retiree/SKILL.md']);
  lancer('git', ['-C', recent, 'add', 'plugin/skills']);
  lancer('git', ['-C', recent, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '--quiet', '-m', 'nouvelle version']);
  const cibleRecente = join(temp, 'restaure-code-recent');
  lancer(process.execPath, ['--no-warnings', join(ROOT, 'scripts/importer.mjs'), exp, '--machine', profil, '--cible', cibleRecente, '--code', recent + '@recette', '--json']);
  assert.equal(readFileSync(join(cibleRecente, 'plugin/skills/fixture-stable/SKILL.md'), 'utf8'), 'Skill suivie version deux.\n');
  assert.equal(readFileSync(join(cibleRecente, 'plugin/skills/fixture-modifiee/SKILL.md'), 'utf8'), fichiers['plugin/skills/fixture-modifiee/SKILL.md']);
  assert.equal(readFileSync(join(cibleRecente, 'plugin/skills/fixture-locale/SKILL.md'), 'utf8'), fichiers['plugin/skills/fixture-locale/SKILL.md']);
  assert.equal(readFileSync(join(cibleRecente, 'plugin/skills/fixture-nouvelle/SKILL.md'), 'utf8'), 'Nouvelle skill du code cible.\n');
  assert.equal(existsSync(join(cibleRecente, 'plugin/skills/fixture-retiree/SKILL.md')), false, 'Une skill ancienne inchangée ne réapparaît pas si le nouveau code l’a retirée');
  // Un manifeste réempreinté peut être malveillant : ses chemins doivent rester
  // confinés, même si les SHA-256 sont valides et le fichier existe dehors.
  const fichierManifest = join(exp, 'manifest.json'), original = readFileSync(fichierManifest);
  const empreinteManifest = join(exp, 'manifest.sha256');
  for (const chemin of ['skills/../../../hors-export.txt', 'skills/..\\..\\hors-export.txt', '/absolu', 'skills/C:/absolu', 'skills/fichier:flux']) {
    const mauvais = structuredClone(manifest); mauvais.fichiers.push({ chemin, taille: 0, sha256: '0'.repeat(64) });
    writeFileSync(fichierManifest, JSON.stringify(mauvais)); writeFileSync(empreinteManifest, sha256Fichier(fichierManifest) + '  manifest.json\n');
    const refuse = spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'scripts/importer.mjs'), exp, '--machine', profil, '--cible', join(temp, 'interdit')], { encoding: 'utf8', windowsHide: true });
    assert.notEqual(refuse.status, 0); assert.match(refuse.stderr, /non confiné/); assert.equal(existsSync(join(temp, 'interdit')), false);
  }
  writeFileSync(fichierManifest, original); writeFileSync(empreinteManifest, sha256Fichier(fichierManifest) + '  manifest.json\n');
  const exterieur = join(temp, 'hors-export'); mkdirSync(exterieur); texte(join(exterieur, 'SKILL.md'), 'Sentinelle extérieure.');
  const lienHors = join(exp, 'skills/echappement'); symlinkSync(exterieur, lienHors, process.platform === 'win32' ? 'junction' : 'dir');
  const lie = structuredClone(manifest); lie.fichiers.push({ chemin: 'skills/echappement/SKILL.md', taille: statSync(join(exterieur, 'SKILL.md')).size, sha256: sha256Fichier(join(exterieur, 'SKILL.md')) });
  writeFileSync(fichierManifest, JSON.stringify(lie)); writeFileSync(empreinteManifest, sha256Fichier(fichierManifest) + '  manifest.json\n');
  const refuseLien = spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'scripts/importer.mjs'), exp, '--machine', profil, '--cible', join(temp, 'interdit-lien')], { encoding: 'utf8', windowsHide: true });
  assert.notEqual(refuseLien.status, 0); assert.match(refuseLien.stderr, /hors du dossier exporté/); assert.equal(existsSync(join(temp, 'interdit-lien')), false);
  assert.equal(readFileSync(join(exterieur, 'SKILL.md'), 'utf8'), 'Sentinelle extérieure.');
  rmSync(lienHors); writeFileSync(fichierManifest, original); writeFileSync(empreinteManifest, sha256Fichier(fichierManifest) + '  manifest.json\n');
  lancer(process.execPath, ['--no-warnings', join(ROOT, 'scripts/exporter.mjs'), '--instance', src, '--machine', profil, '--sortie', exports, '--nom', 'preuve-brut', '--avec-brut', '--json']);
  const cibleBrut = join(temp, 'restaure-brut');
  lancer(process.execPath, ['--no-warnings', join(ROOT, 'scripts/importer.mjs'), join(exports, 'preuve-brut'), '--machine', profil, '--cible', cibleBrut, '--json']);
  assert.equal(sha256Fichier(join(cibleBrut, 'racines/Brut/conversations/fixture.jsonl')), sha256Fichier(join(src, 'racines/Brut/conversations/fixture.jsonl')));
  const refuseExistant = spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'scripts/importer.mjs'), exp, '--machine', profil, '--cible', cible], { encoding: 'utf8', windowsHide: true });
  assert.notEqual(refuseExistant.status, 0); assert.match(refuseExistant.stderr, /cible n'est pas vide/);
  writeFileSync(join(exp, 'skills/fixture-locale/SKILL.md'), 'Copie altérée synthétique.');
  const cibleAbimee = join(temp, 'refuse-corrompu');
  const refuseCorrompu = spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'scripts/importer.mjs'), exp, '--machine', profil, '--cible', cibleAbimee], { encoding: 'utf8', windowsHide: true });
  assert.notEqual(refuseCorrompu.status, 0); assert.match(refuseCorrompu.stderr, /abîmé|empreinte différente/); assert.equal(existsSync(cibleAbimee), false);
  console.log('OK restauration réelle : WAL vivant, integrity_check, FK et relations projet/fil/messages/tâche/fichier, Suivi profil/journal/parcours, mémoire, skill hors Git.');
  console.log('OK limites vérifiées : sessions purgées, Brut et Travail absents par défaut, routines/messagerie désactivées.');
  console.log('OK export --avec-brut restauré ; Suivi/_prive synthétique est inclus même sans --avec-secrets.');
  console.log('OK refus : cible existante non écrasée ; export altéré rejeté avant création de la cible.');
  console.log('OK --code récent : versions suivies cible gardées, skills locales ajoutées/modifiées restaurées ; traversées/absolus/ADS du manifeste refusés.');
} finally { db?.raw.close(); rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
