// Essai RÉEL (vrai modèle Haiku) du routage de la mémoire (02/12, fix/memoire-routage). Pas dans npm test.
// Instance jetable (base neuve, port 7817), profil = COPIE de Suivi/profil.md sans la ligne « Matériel » (pour que le
// fait soit nouveau). Deux demandes en langage courant ; chaque fait doit atterrir au bon fichier du premier coup.
// Dans le conteneur jacquard, depuis une copie du code : node scripts/essai-memoire-routage.mjs [chemin du profil réel]
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-memoire-routage-'));
const PORT = '7817', B = `http://127.0.0.1:${PORT}`;
const profilReel = process.argv[2] || '/mnt/nas/Suivi/profil.md';
const profil = join(dir, 'Suivi', 'profil.md');
mkdirSync(join(dir, 'Suivi'), { recursive: true });
const brut = existsSync(profilReel) ? readFileSync(profilReel, 'utf8') : '# Profil — l’utilisateur\n\n## 1. En bref\nÉtudiant.\n';
writeFileSync(profil, brut.split('\n').filter(l => !/6800|Radeon/i.test(l)).join('\n'));
let cookie = '', ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 700)}` : ''); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
async function dire(tid, texte) {
  const avant = (await f(`/api/threads/${tid}`)).messages.filter(m => m.role === 'assistant').length;
  await f(`/api/threads/${tid}/messages`, { method: 'POST', body: { text: texte, sel: 'claude:haiku' } });
  let d; for (let i = 0; i < 240; i++) { await new Promise(r => setTimeout(r, 1500)); d = await f(`/api/threads/${tid}`); if (!d.occupe && d.messages.filter(m => m.role === 'assistant').length > avant) break; }
  return d.messages.filter(m => m.role === 'assistant').pop()?.content || '';
}
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { cwd: ROOT, env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_TEST_PROFIL: profil, JACQUARD_TEST_TOKEN: 'essai-memoire-jeton-0123456789abcdef', JACQUARD_TEST_LMSTUDIO: 'http://127.0.0.1:9/v1', JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0', JACQUARD_JOURNAL_URL: 'http://127.0.0.1:9', JACQUARD_JOURNAL_JETON_FICHIER: '/nonexistent' }, stdio: ['ignore', 'ignore', process.env.VERBEUX ? 'inherit' : 'ignore'] });
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const p = (await f('/api/projects', { method: 'POST', body: { name: 'Essai mémoire', rediger: false, niveau: 'edition' } })).project;
  const mem = join(dir, 'projets', p.id, 'memoire.md');
  const t = await f('/api/threads', { method: 'POST', body: { project_id: p.id } });
  const r1 = await dire(t.id, "Garde en mémoire que j'ai une RX 6800 XT. Réponds juste « noté ».");
  const pr1 = readFileSync(profil, 'utf8'), m1 = existsSync(mem) ? readFileSync(mem, 'utf8') : '';
  vrai(/## Retenu par Jacquard[\s\S]*6800/i.test(pr1), `RX 6800 XT → mémoire globale (profil) du premier coup (réponse : « ${r1.slice(0, 80)} »)`, pr1.split('\n').slice(-5).join('\n'));
  vrai(!/6800/.test(m1), 'rien dans memoire.md du projet', m1);
  const t2 = await f('/api/threads', { method: 'POST', body: { project_id: p.id } });
  const r2 = await dire(t2.id, "Garde en mémoire pour ce projet : le livrable final est donnees/rapport-final.docx, 12 pages maximum. Réponds juste « noté ».");
  const pr2 = readFileSync(profil, 'utf8'), m2 = existsSync(mem) ? readFileSync(mem, 'utf8') : '';
  vrai(/rapport-final/.test(m2), `fait du projet → memoire.md du projet du premier coup (réponse : « ${r2.slice(0, 80)} »)`, m2);
  vrai(!/rapport-final/.test(pr2), 'rien dans la mémoire globale', pr2.split('\n').slice(-5).join('\n'));
  const j = (() => { try { return readFileSync(join(dir, `garde-${new Date().toISOString().slice(0, 10)}.jsonl`), 'utf8'); } catch { return ''; } })();
  console.log(`  (info) appels memoriser notés au journal du garde : ${(j.match(/"outil":"memoriser"/g) || []).length}`);
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { try { srv.kill(); } catch {} await new Promise(r => setTimeout(r, 1500)); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
