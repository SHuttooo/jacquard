// Premier tour d'un fil de code, capturé à l'entrée d'un seul fournisseur synthétique.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import YAML from 'yaml';
import { openDb } from '../server/db.mjs';
import { createContexte } from '../server/contexte.mjs';
import { createRunner } from '../server/runner.mjs';
import { createArchive } from '../server/archive.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const d = mkdtempSync(join(tmpdir(), 'jacquard-code-solo-'));
process.env.JACQUARD_TEST_DIR = d;
const db = openDb(join(d, 'test.db'));
try {
  const regles = YAML.parse(readFileSync(join(root, 'config', 'regles.yaml'), 'utf8'));
  const contexte = createContexte({ root, projetsDir: join(d, 'projets'), db, getRegles: () => regles });
  const projet = db.createProject({ name: 'Code fictif', kind: 'code', architecture: 'solo', niveau: 'execution' });
  const dossier = contexte.projectDir(projet.id);
  writeFileSync(join(dossier, 'AGENTS.md'), '# Instructions synthétiques\nPréserver le contrat public.');
  const captures = [];
  const moteur = { type: 'codex-cli', id: 'codex', nom: 'Codex synthétique', modele_defaut: 'test',
    status: async () => ({ ok: true }), async *chat(req) {
      captures.push(req);
      yield { type: 'text', text: 'Terminé.' };
      yield { type: 'done' };
    } };
  const runner = createRunner({ db, root, port: 1, token: 'fixture', contexte, getRegles: () => regles,
    archive: createArchive({ localDir: join(d, 'archive') }), getProviders: () => ({ byId: { codex: moteur }, list: [moteur] }),
    reglages: () => ({ preuve: { actif: false }, fin: { actif: false } }) });
  const fil = db.createThread({ project_id: projet.id, title: 'Corriger le tri', niveau: 'execution' });
  const demande = 'Corrige le tri de la fixture et vérifie le résultat.';
  await runner.runTurn({ thread: fil, sel: 'codex:test', text: demande, author: 'proprio' });
  assert.equal(captures.length, 1);
  const { prompt, systemPrompt } = captures[0];
  assert.equal(prompt.split(demande).length - 1, 1);
  assert.ok(!prompt.includes(systemPrompt));
  assert.match(prompt, /AGENTS\.md/);
  assert.match(prompt, /Niveau de sécurité ACTUEL/);
  assert.match(systemPrompt, /proposer_envoi/);
  assert.doesNotMatch(prompt, /plus de deux gestes|3 à 8 étapes/);
  assert.match(prompt, /travail de plusieurs tours/);
  assert.ok(!prompt.includes('(à compléter par Jacquard)'));
  assert.ok(!prompt.includes("Ce que l'agent doit retenir d'une session à l'autre"));
  assert.match(systemPrompt, /appelle memoriser/);

  // Un vrai renseignement, même ajouté dans le gabarit d'origine, reste transmis.
  const ctxPath = join(dossier, 'CONTEXTE.md'), memPath = join(dossier, 'memoire.md');
  writeFileSync(ctxPath, readFileSync(ctxPath, 'utf8') + 'Conserver le format V1.');
  writeFileSync(memPath, readFileSync(memPath, 'utf8') + 'La fixture est stable.');
  const suivant = db.createThread({ project_id: projet.id, title: 'Vérifier le contrat', niveau: 'execution' });
  await runner.runTurn({ thread: suivant, sel: 'codex:test', text: demande, author: 'proprio' });
  assert.equal(captures.length, 2);
  assert.match(captures[1].prompt, /Conserver le format V1/);
  assert.match(captures[1].prompt, /La fixture est stable/);
  const prive = contexte.blocSession({ project_id: projet.id, niveau: 'execution', incognito: true });
  assert.match(prive, /# Plan du fil/);
  console.log(`Tour initial synthétique : système ${systemPrompt.length} caractères ; message ${prompt.length} caractères.`);
} finally {
  db.raw.close();
  rmSync(d, { recursive: true, force: true });
}
