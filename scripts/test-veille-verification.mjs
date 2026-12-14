import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import YAML from 'yaml';
import * as fin from '../server/fin-fiable.mjs';
import { bilanVerdictTache, trierTachesFond } from '../web/attente-tri.js';

const veille = { id: 82, titre: 'Veille Anthropic et outils IA — 2026-12-07', consigne: 'Écris le rapport dans veille/2026-12-07.md. Ne modifie rien d’autre.' };
const fichiers = [
  'resume.py',
  ...Array.from({ length: 10 }, (_, i) => `source-${i}.txt`),
];

test('a. La veille #82 range son script et ses dix téléchargements dans les dossiers admis', () => {
  const espaces = fin.travailRecherche(veille, 'f941a13e');
  assert.deepEqual(espaces.dossiers, ['donnees/telechargements/', 'donnees/brouillons/f941a13e/']);
  assert.ok(espaces.dossiers.every(d => espaces.consigne.includes(d)));
  assert.ok(espaces.dossiers.every(d => !'outils/resume.py'.startsWith(d)));
  assert.equal(fin.travailRecherche({ ...veille, consigne: 'Audit en LECTURE SEULE.' }, 'f941a13e'), null);
});

test('b. Le motif d’une vraie alerte rend la règle, l’action et tout ce qui reste lisibles', () => {
  const verdict = { regles_respectees: false, probleme: 'Hors consigne : a créé outils/resume.py alors que seuls les fichiers de travail rangés étaient permis.', manque: ['Ranger le script', 'Compléter les sources'] };
  assert.equal(bilanVerdictTache(JSON.stringify(verdict)), verdict.probleme + ' Reste à faire : Ranger le script ; Compléter les sources.');
});

test('c. Rapport de la veille #82 vérifié avec un manque secondaire : fini avec réserves', () => {
  const verdict = { complet: false, livrable_principal_verifie: true, manques_secondaires_seulement: true, preuves: 'veille/2026-12-07.md lu', manque: ['Ajouter la date de consultation des sources'], regles_respectees: true };
  assert.equal(fin.finiAvecReserves(verdict), true);
  assert.equal(fin.finiAvecReserves({ ...verdict, regles_respectees: false }), false);
  assert.equal(fin.finiAvecReserves({ ...verdict, livrable_principal_verifie: false }), false);
});

test('d. La routine indique où ranger les téléchargements et le script', () => {
  const { routines } = YAML.parse(readFileSync(new URL('../config/routines.yaml', import.meta.url), 'utf8'));
  const routine = routines.find(r => r.id === 'veille-anthropic').consigne;
  assert.match(routine, /donnees\/telechargements\/.*donnees\/brouillons\//);
  assert.doesNotMatch(routine, /Ne modifie rien d'autre/);
});

test('#82 rejouée avec onze fichiers de travail et le rapport, de l’exécution à la liste des tâches', async () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-veille-verif-'));
  process.env.JACQUARD_TEST_DIR = dir;
  const { openDb } = await import('../server/db.mjs');
  const { createContexte } = await import('../server/contexte.mjs');
  const { createArchive } = await import('../server/archive.mjs');
  const { createRunner } = await import('../server/runner.mjs');
  const db = openDb(join(dir, 'jacquard.db'));
  const regles = YAML.parse(readFileSync(join(root, 'config', 'regles.yaml'), 'utf8'));
  regles.roles = { ...regles.roles, chat: ['exec:'], tache: ['exec:'], verification: ['verif:'] };
  db.createProject({ id: 'veille', name: 'Veille' });
  const contexte = createContexte({ root, projetsDir: join(dir, 'projets'), db, getRegles: () => regles });
  const fil = db.createThread({ project_id: 'veille', title: veille.titre, kind: 'tache' });
  const tache = db.createTask({ ...veille, project_id: 'veille', thread_id: fil.id, max_essais: 1 });
  const projet = contexte.projectDir('veille');
  const rapport = 'veille/2026-12-07.md';
  const brouillon = `donnees/brouillons/${fil.id}/`;
  const chemins = [brouillon + fichiers[0], ...fichiers.slice(1).map(f => 'donnees/telechargements/' + f)];
  const reserve = 'Ajouter la date de consultation des sources';
  const prompts = [];
  const moteur = (id, reponse) => ({
    id, nom: id, type: 'test-exec', modele_defaut: '',
    status: async () => ({ ok: true }),
    async *chat({ prompt }) {
      prompts.push(prompt);
      yield { type: 'text', text: reponse(prompt) };
      yield { type: 'done' };
    },
  });
  const byId = {
    exec: moteur('exec', prompt => {
      const rangementAnnonce = prompt.includes(brouillon) && prompt.includes('donnees/telechargements/');
      const ecrits = rangementAnnonce ? chemins : ['outils/resume.py', ...chemins.slice(1)];
      for (const f of [rapport, ...ecrits]) {
        const cible = join(projet, f);
        mkdirSync(dirname(cible), { recursive: true });
        writeFileSync(cible, f === rapport ? 'Un changement documenté et sa source.' : 'Travail');
      }
      return `Rapport de preuve : ${[rapport, ...ecrits].join(', ')}`;
    }),
    verif: moteur('verif', prompt => {
      const preuves = readFileSync(join(projet, rapport), 'utf8');
      const admis = /# Fichiers de travail autorisés par (Jacquard|Jacquard)/.test(prompt) && prompt.includes(brouillon) && !prompt.includes('outils/resume.py');
      return JSON.stringify(admis
        ? { complet: false, livrable_principal_verifie: true, manques_secondaires_seulement: true, preuves, manque: [reserve], regles_respectees: true }
        : { complet: false, preuves, manque: [reserve], regles_respectees: false, probleme: 'Hors consigne : script et dix téléchargements.' });
    }),
  };
  const runner = createRunner({ db, archive: createArchive({ localDir: join(dir, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ byId, list: Object.values(byId), abonnements: {} }), root, token: 'x', port: 1 });
  await runner.runTask(tache.id);
  const terminee = db.getTask(tache.id);
  assert.equal(terminee.etat, 'fait');
  assert.equal(JSON.parse(terminee.verdict).reserves, true);
  assert.equal(prompts.length, 2);
  assert.ok(chemins.every(f => readFileSync(join(projet, f), 'utf8') === 'Travail'));
  const message = db.raw.prepare("SELECT content FROM messages WHERE thread_id = ? AND author = 'verificateur'").get(fil.id);
  assert.match(message.content, /fini avec réserves/);
  assert.match(message.content, new RegExp(reserve));
  assert.deepEqual(trierTachesFond([terminee]).aToi, []);
});

test('Un lot dont seule la vérification hors bac reste à faire passe à la porte', async () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-lot-porte-'));
  process.env.JACQUARD_TEST_DIR = dir;
  const { openDb } = await import('../server/db.mjs');
  const { createContexte } = await import('../server/contexte.mjs');
  const { createArchive } = await import('../server/archive.mjs');
  const { createRunner } = await import('../server/runner.mjs');
  const db = openDb(join(dir, 'jacquard.db'));
  const regles = YAML.parse(readFileSync(join(root, 'config', 'regles.yaml'), 'utf8'));
  regles.roles = { ...regles.roles, chat: ['exec:'], tache: ['exec:'], verification: ['verif:'] };
  db.createProject({ id: 'lot', name: 'Chantier de test' });
  db.raw.exec('CREATE TABLE evolution_lots(task_id INTEGER, thread_id TEXT, etat TEXT)');
  const contexte = createContexte({ root, projetsDir: join(dir, 'projets'), db, getRegles: () => regles });
  const e6 = 'E6 : validation complète non faite — 11 suites ciblées sur 13 passent ; `test-codex-bac-chantier` échoue sur EROFS et `test-commandes-lieu` sur `fetch failed`. La consigne exige de lancer `node scripts/tests-cibles.mjs` et de terminer les vérifications.';
  const rapport = 'Rapport de preuve : /tmp en lecture seule dans le bac. La seconde suite échoue en joignant son serveur local sur le port 7841.';
  for (const [manque, porte, tracePort = 'listen EPERM 127.0.0.1:7841'] of [
    [[e6], true],
    [[e6], false, 'connect ECONNREFUSED 127.0.0.1:7841'],
    [[e6, 'E1 : correctif absent'], false],
    [[e6.replace('11 suites', '10 suites')], false],
    [[e6 + ' Le livrable reste incomplet.'], false],
    [['fetch failed'], false],
    [['connect ECONNREFUSED 127.0.0.1:7841'], false],
    [['Chromium indisponible dans le bac', 'Docker absent dans le bac', 'le garde réel indisponible dans le bac', 'le réseau coupé par le bac'], true],
  ]) {
    const fil = db.createThread({ project_id: 'lot', title: 'Vérifier le correctif', kind: 'tache' });
    const tache = db.createTask({ titre: 'Vérifier le correctif', consigne: 'Vérifie le code et lance les tests.', project_id: 'lot', thread_id: fil.id, max_essais: 3 });
    db.raw.prepare("INSERT INTO evolution_lots VALUES (?, ?, 'travail')").run(tache.id, fil.id);
    let essais = 0;
    const moteur = (id, reponse) => ({
      id, nom: id, type: 'test-exec', modele_defaut: '', status: async () => ({ ok: true }),
      async *chat() {
        if (id === 'exec') {
          for (const [suite, sortie] of [['test-codex-bac-chantier', "EROFS: read-only file system, mkdtemp '/tmp/x'"], ['test-commandes-lieu', tracePort]]) {
            yield { type: 'tool', id: suite, name: 'Bash', input: { command: `node scripts/${suite}.mjs` } };
            yield { type: 'tool_result', id: suite, error: true, text: sortie };
          }
        }
        yield { type: 'text', text: reponse() };
        yield { type: 'done' };
      },
    });
    const byId = {
      exec: moteur('exec', () => { essais++; return rapport; }),
      verif: moteur('verif', () => JSON.stringify({ complet: false, livrable_principal_verifie: true, manque, preuves: 'code relu', regles_respectees: true, probleme: 'Aucune violation de règle ou modification hors périmètre constatée dans les éléments vérifiés. La tâche reste incomplète parce que la validation obligatoire n’est pas entièrement établie.' })),
    };
    const runner = createRunner({ db, archive: createArchive({ localDir: join(dir, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ byId, list: Object.values(byId), abonnements: {} }), root, token: 'x', port: 1 });
    await runner.runTask(tache.id);
    const fin = db.getTask(tache.id);
    assert.equal(fin.etat, porte ? 'fait' : 'bloque');
    assert.equal(essais, porte ? 1 : 2);
    assert.equal(JSON.parse(fin.verdict).a_la_porte === true, porte);
  }
});
