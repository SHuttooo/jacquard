import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { envAgent } from '../server/providers/proc.mjs';
import { preparerProfilBanc, controlerProfilBanc, envBancCode, argumentsCliBanc, decompterAppels, prevolParcoursCode } from './prevol-parcours-code.mjs';

const dir = mkdtempSync(join(tmpdir(), 'prevol-code-fictif-'));
try {
  const source = join(dir, 'source'), cible = join(dir, 'cible'); mkdirSync(source);
  writeFileSync(join(source, 'auth.json'), '{"factice":true}');
  writeFileSync(join(source, 'config.toml'), 'model="fixture"'); mkdirSync(join(source, 'plugins'));
  assert.equal(preparerProfilBanc(source, cible), cible);
  assert.deepEqual(readdirSync(cible), ['auth.json'], 'Seule la connexion du profil de test est copiée');
  assert.throws(() => preparerProfilBanc(source, cible), /non vide/);
  assert.throws(() => preparerProfilBanc(source, join(source, 'dedans')), /séparées/);
  mkdirSync(join(cible, 'plugins')); assert.throws(() => controlerProfilBanc(cible), /non isolé/); rmSync(join(cible, 'plugins'), { recursive: true });
  const env = envAgent(envBancCode(cible, { PATH: 'fixture', CODEX_SESSION_ID: 'ancien-chat', CODEX_PERMISSION_PROFILE: ':danger-full-access', OPENAI_API_KEY: 'factice' }));
  assert.equal(env.CODEX_HOME, cible); assert.equal(env.CODEX_SESSION_ID, undefined); assert.equal(env.CODEX_PERMISSION_PROFILE, undefined); assert.equal(env.OPENAI_API_KEY, undefined);
  const args = argumentsCliBanc({ modele: 'sol-factice', effort: 'medium', cwd: dir });
  assert(args.includes('--ignore-user-config')); assert(args.includes('workspace-write')); assert(args.includes('apps')); assert(args.includes('plugins'));
  assert(!args.some(a => /dangerously|approval_policy|ignore-rules|trust/.test(a)), 'Aucun contournement des protections');
  assert.deepEqual(decompterAppels({ total: 1, appels: [{}] }, 6), { autorises: 6, consommes: 1, restants: 5, paires_completes: 2 });
  assert.throws(() => decompterAppels({ total: 0, appels: [{}] }, 6), /incohérent/);
  assert.throws(() => prevolParcoursCode({ binaire: 'auto', profil: cible, travail: dir }), /explicite/);
  console.log('Prévol synthétique : profil isolé, transport hérité retiré après fusion env, clés API retirées, binaire explicite, budget et protections vérifiés. Zéro modèle.');
} finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
