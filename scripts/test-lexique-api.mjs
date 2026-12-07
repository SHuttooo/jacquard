// Routes du lexique de dictée (Réglages › Dictée) sur une instance isolée (port 7796, base et lexique jetables).
// Usage : node scripts/test-lexique-api.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const PORT = 7796, B = `http://127.0.0.1:${PORT}`;
const TDIR = mkdtempSync(join(tmpdir(), 'jacquard-lexique-api-'));
const LEX = mkdtempSync(join(tmpdir(), 'jacquard-lexique-suivi-'));
writeFileSync(join(LEX, 'lexique-dictee.yaml'), '# essai\ntermes:\n  - { terme: Claude, niveau: N1, prompt: true, entendu: [Klo], ambigu: [cloud], indices: [opus] }\n');
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')],
  { env: { ...process.env, JACQUARD_TEST_DIR: TDIR, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: randomBytes(8).toString('hex'), JACQUARD_LEXIQUE_DIR: LEX, JACQUARD_WHISPER_URL: 'http://127.0.0.1:7795' }, stdio: 'ignore' });
try {
  await attendreServeur(B + '/api/login/etat');
  const l = await fetch(B + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify({ identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' }) });
  const cookie = (l.headers.getSetCookie?.() || [l.headers.get('set-cookie')]).map(c => String(c).split(';')[0]).join('; ');
  const api = async (p, body) => { const r = await fetch(B + p, { method: body ? 'POST' : 'GET', headers: { cookie, 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: body && JSON.stringify(body) }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
  let r = await api('/api/dictee/lexique');
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.equal(r.j.termes.length, 1);
  r = await api('/api/dictee/lexique', { action: 'ajouter', terme: 'Qwen', niveau: 'N1', entendu: 'Kwen, Quen', casse: true, prompt: true });
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.ok(r.j.indice.includes('Qwen'));
  r = await api('/api/dictee/lexique', { action: 'ajouter', terme: 'Secret', niveau: 'N3' });
  assert.equal(r.s, 400); assert.match(r.j.error, /N3/);
  r = await api('/api/dictee/essai', { texte: 'teste kwen puis cloud avec Opus' });
  assert.equal(r.j.texte, 'teste Qwen puis Claude avec Opus');
  r = await api('/api/dictee/essai', { texte: 'sauvegarde dans le cloud tout court' });
  assert.equal(r.j.texte, 'sauvegarde dans le cloud tout court');
  assert.ok(readFileSync(join(LEX, 'lexique-dictee.yaml'), 'utf8').includes('# essai'), 'commentaires gardés');
  console.log('test-lexique-api : ok');
} finally { srv.kill(); rmSync(TDIR, { recursive: true, force: true }); rmSync(LEX, { recursive: true, force: true }); }
