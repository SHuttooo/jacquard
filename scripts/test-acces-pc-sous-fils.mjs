// Accès PC et forge des sous-fils (07/12, projet Astrolab) : rôles gardien-pc, testeur, auditeur voient pc_lire et
// executer_sur_pc ; la forge s'ajoute au bac des fils d'Astrolab seulement ; le garde PC refuse toujours l'interdit.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chargerRoles, restrictions, outilsEffectifs } from '../server/roles.mjs';
import { domainesAvecForge, HOTE_FORGE } from '../server/forge-fils.mjs';
import { cartePC, raisonCartePC } from '../server/pc-sans-carte.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const outilsMcp = role => new Promise(res => {
  const p = spawn(process.execPath, ['--no-warnings', join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_ROLE: role, JACQUARD_OUTILS_COMPLETS: '1', JACQUARD_ROLE_OUTILS: '', JACQUARD_ROLE_RETIRES: '' }, stdio: ['pipe', 'pipe', 'ignore'] });
  let out = ''; const fin = v => { try { p.kill(); } catch {} res(v); };
  p.stdout.on('data', d => { out += d; const l = out.split('\n').find((x, i, a) => i < a.length - 1 && x.includes('"tools":[')); if (l) { try { fin(JSON.parse(l).result.tools.map(t => t.name)); } catch { fin([]); } } });
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) + '\n');
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  setTimeout(() => fin([]), 8000);
});

const { roles, erreurs } = chargerRoles(ROOT);
assert.deepEqual(erreurs, []);
for (const id of ['gardien-pc', 'testeur', 'auditeur']) {
  const r = roles.find(x => x.id === id);
  assert.ok(r, `rôle ${id} présent`);
  for (const profil of ['fil', 'code']) {
    const profilOutils = await outilsMcp(profil);
    const vus = outilsEffectifs(profilOutils, restrictions(r));
    assert.ok(vus.includes('pc_lire') && vus.includes('executer_sur_pc'), `${id} sur ${profil} voit pc_lire et executer_sur_pc`);
  }
}
console.log('rôles : pc_lire et executer_sur_pc visibles (gardien-pc, testeur, auditeur)');

// Forge : seulement Astrolab (et ses sous-projets), jamais réseau aucun ni environnement fermé / liste.
const base = ['github.com'];
assert.ok(domainesAvecForge(base, { ids: ['astrolab-lots', 'astrolab'], H: { reseau: 'libre' } }).includes(HOTE_FORGE));
assert.ok(domainesAvecForge(base, { ids: ['jacquard'], H: { reseau: 'libre' } }).includes(HOTE_FORGE)); // 07/12 soir : tous les projets
assert.ok(!domainesAvecForge(base, { ids: [], H: { reseau: 'libre' } }).includes(HOTE_FORGE));
assert.ok(!domainesAvecForge(base, { ids: ['astrolab'], H: { reseau: 'aucun' } }).includes(HOTE_FORGE));
assert.ok(!domainesAvecForge(base, { ids: ['astrolab'], H: {}, envFil: { reseau: 'aucun' } }).includes(HOTE_FORGE));
assert.ok(!domainesAvecForge(base, { ids: ['astrolab'], H: {}, envFil: { reseau: 'liste' } }).includes(HOTE_FORGE));
assert.ok(domainesAvecForge(base, { ids: ['astrolab'], H: {}, envFil: { reseau: 'registres' } }).includes(HOTE_FORGE));
console.log('forge : ajoutée pour tous les projets, jamais sans réseau ni en liste fermée');

// Garde PC toujours actif : l'interdit reste une carte / un refus.
const code = { kind: 'code', id: 'astrolab' };
for (const c of ['git push origin main', 'Remove-Item -Recurse x', 'git reset --hard HEAD~1', 'curl -X POST https://x'])
  assert.ok(raisonCartePC(c) && cartePC({ cmd: c, projet: code, niveau: 'execution' }).carte, c);
assert.equal(cartePC({ cmd: 'git fetch origin', projet: code, niveau: 'execution' }).carte, false);
console.log('garde PC : interdit toujours en carte');
console.log('test-acces-pc-sous-fils : OK');
