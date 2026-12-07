// Essai RÉEL (vrais modèles, abonnements) du 02/12, sur une instance d'essai (dossier temporaire, jamais la base de prod) :
//  A. Vision sous agy : la VRAIE page du fil « Simulateur DCA » (copiée) est convertie en PNG par un fil Gemini qui doit
//     contrôler la planche : controles_rendu présent, image regardée par Claude (voir_image), modèle exact tracé.
//  B. Routage par spécialité : une présentation demandée en « auto » part sur Gemini Neon (skill presentation-stylee),
//     modèle explicite, modèle exact lu dans la transcription d'agy.
// Sous le verrou des charges lourdes : sh scripts/lourd.sh --nom essai-dca -- node scripts/essai-dca-presentation.mjs <page.html>
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, readFileSync, statSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = process.argv[2];
const dir = mkdtempSync(join(tmpdir(), 'jacquard-dca-'));
const PORT = '7821', B = `http://127.0.0.1:${PORT}`, TOKEN = 'essai-dca-jeton-0123456789abcdef';
let cookie = '', ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 700)}` : ''); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
const attendre = async (cond, s) => { for (let i = 0; i < s; i++) { const v = await cond(); if (v) return v; await new Promise(r => setTimeout(r, 1000)); } return null; };
async function dire(tid, texte, sel, s = 600) {
  const avant = (await f(`/api/threads/${tid}`)).messages.filter(m => m.role === 'assistant').length;
  await f(`/api/threads/${tid}/messages`, { method: 'POST', body: { text: texte, sel } });
  return attendre(async () => { const d = await f(`/api/threads/${tid}`); return !d.occupe && d.messages.filter(m => m.role === 'assistant').length > avant ? d.messages.filter(m => m.role === 'assistant').pop() : null; }, s);
}
const trouver = (base, nom, max = 6) => { const out = []; const w = (d, n) => { if (n > max) return; let l = []; try { l = readdirSync(d); } catch { return; } for (const x of l) { const p = join(d, x); if (x === nom) out.push(p); else { try { if (statSync(p).isDirectory()) w(p, n + 1); } catch {} } } }; w(base, 0); return out; };
const metaDe = m => (typeof m?.meta === 'string' ? JSON.parse(m.meta) : m?.meta) || {};
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { cwd: ROOT, env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_TEST_LMSTUDIO: 'http://127.0.0.1:9/v1', JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0', JACQUARD_JOURNAL_URL: 'http://127.0.0.1:9', JACQUARD_JOURNAL_JETON_FICHIER: '/nonexistent' }, stdio: ['ignore', 'ignore', process.env.VERBEUX ? 'inherit' : 'ignore'] });
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const p = (await f('/api/projects', { method: 'POST', body: { name: 'Essai DCA vision', rediger: false, niveau: 'execution' } })).project;
  const db = new DatabaseSync(join(dir, 'jacquard.db'));
  // Le dossier du projet est créé au premier tour : un tour court (Haiku) le fait naître, puis la vraie page y est copiée.
  const th0 = await f('/api/threads', { method: 'POST', body: { project_id: p.id } });
  await dire(th0.id, 'Réponds seulement « prêt ».', 'claude:haiku', 180);
  const ctx = trouver(dir, 'CONTEXTE.md').find(x => readFileSync(x, 'utf8').startsWith('# Essai DCA vision'));
  vrai(!!ctx, `dossier du projet : ${ctx ? dirname(ctx) : '?'}`);
  const base = dirname(ctx); mkdirSync(join(base, 'donnees', 'dca'), { recursive: true });
  copyFileSync(PAGE, join(base, 'donnees', 'dca', 'dca.page.html'));

  console.log('\n== A. Vision sous agy (vraie page du fil DCA)');
  const thA = await f('/api/threads', { method: 'POST', body: { project_id: p.id } });
  const mA = await dire(thA.id, "Convertis donnees/dca/dca.page.html en png avec convertir_document, puis regarde la planche avec lire_fichier (question : débordements, lisibilité clair/sombre, éléments vides). Donne : le nombre de contrôles rouges de controles_rendu, ce que la planche montre, et ton statut (FINI ou PAS FINI). Ne modifie pas la page.", 'antigravity:gemini-4-neon');
  const toolsA = metaDe(mA).tools || [];
  console.log('  réponse :', String(mA?.content || '').slice(0, 900).replace(/\n+/g, ' | '));
  console.log('  outils :', toolsA.map(t => t.name).join(', '));
  const conv = toolsA.find(t => /convertir_document/.test(t.name));
  const lu = toolsA.filter(t => /lire_fichier/.test(t.name)).find(t => /regardée pour toi/.test(t.result || '')) || toolsA.find(t => /lire_fichier/.test(t.name));
  vrai(conv && (/controles_rendu|controles_rouges/.test(conv.result || '') || /contr[ôo]les? rouges?/i.test(mA?.content || '')), 'convertir_document a rendu controles_rendu (lu par Gemini)', conv?.result);
  vrai(lu && /regardée pour toi par claude-/.test(lu.result || ''), 'lire_fichier sur le PNG : image regardée par Claude, modèle cité', lu?.result);
  const vis = db.prepare(`SELECT texte FROM activity WHERE thread_id = ? AND texte LIKE 'Image regardée%' ORDER BY id DESC LIMIT 1`).get(thA.id);
  vrai(!!vis, `journal : « ${vis?.texte} »`);
  const runA = db.prepare(`SELECT modele_exact, modele_preuve FROM runs WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(thA.id) || {};
  vrai(/^gemini-4-neon-/.test(runA.modele_exact || '') && JSON.parse(runA.modele_preuve || '{}').verifie, `modèle exact du fil : ${runA.modele_exact} (${JSON.parse(runA.modele_preuve || '{}').source})`);

  console.log('\n== B. Présentation routée par spécialité');
  const thB = await f('/api/threads', { method: 'POST', body: { project_id: p.id } });
  const mB = await dire(thB.id, "Fais une petite présentation stylée de 3 diapos (pptx) sur l'investissement en DCA, dans donnees/presentation-dca/. Vérifie-la puis dis-moi ce qui est fait.", 'auto', 900);
  const spec = db.prepare(`SELECT texte FROM activity WHERE thread_id = ? AND texte LIKE 'Spécialité%' ORDER BY id DESC LIMIT 1`).get(thB.id);
  const runB = db.prepare(`SELECT provider, model, modele_exact, modele_demande, modele_preuve FROM runs WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(thB.id) || {};
  console.log('  réponse :', String(mB?.content || '').slice(0, 700).replace(/\n+/g, ' | '));
  vrai(/presentation-stylee.*antigravity:gemini-4-neon/.test(spec?.texte || ''), `routage : « ${spec?.texte} »`);
  vrai(runB.provider === 'antigravity' && /^gemini-4-neon-/.test(runB.modele_exact || '') && JSON.parse(runB.modele_preuve || '{}').verifie, `modèle exact : ${runB.modele_exact} (demandé ${runB.modele_demande}, ${JSON.parse(runB.modele_preuve || '{}').source})`);
  vrai(metaDe(mB).specialite?.skill === 'presentation-stylee' && metaDe(mB).specialite?.usage_id, 'réponse marquée (skill + usage classé, pour 👍/👎)');
  const pptx = trouver(join(base, 'donnees'), 'presentation-dca').flatMap(d => readdirSync(d).filter(x => /\.pptx$/.test(x)));
  console.log('  fichiers pptx :', pptx.join(', ') || '(aucun)');
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { try { srv.kill(); } catch {} await new Promise(r => setTimeout(r, 1500)); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
