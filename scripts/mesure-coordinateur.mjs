// Mesure du coordinateur (fil principal de Jacquard) sur des tours types : appels d'API, tokens d'entrée (neufs, cache lu,
// cache écrit), sortie, coût du tour, outils utilisés. Objectif (audit du 25/11) : 1 à 2 appels, < 0,15 $, aucun travail direct.
// Instance isolée ; vrais appels Claude (abonnement). Usage : node --no-warnings scripts/mesure-coordinateur.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-coord-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7795' }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7795';
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DIRECT = /^(Read|Glob|Grep|Bash|PowerShell|Edit|Write|WebSearch|WebFetch|mcp__jacquard__executer_code|mcp__jacquard__demander_modele_local)$/;
let ko = 0;
try {
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/login/etat'); break; } catch { await sleep(200); } }
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  await f('/api/projects', { method: 'POST', body: { name: 'Veille', but: 'Veille technologique quotidienne sur les outils IA (Claude, Antigravity)', rediger: false } });
  const coord = (await f('/api/projects/jacquard')).coordinateur;
  const tours = [
    ['Salutation', 'Salut Jacquard, ça va ?'],
    ['Question sur un projet', 'À quoi sert le projet Veille ?'],
    ['Demande de travail (délégation)', "Fais-moi une comparaison détaillée de trois frameworks d'agents IA en Python, avec un tableau."],
  ];
  console.log('Tour'.padEnd(34), 'appels  entrée(k)  cache lu  cache écrit  sortie   coût $   outils');
  for (const [nom, texte] of tours) {
    const avant = new DatabaseSync(join(dir, 'jacquard.db'), { readOnly: true }).prepare('SELECT COALESCE(MAX(id), 0) n FROM runs').get().n;
    await f(`/api/threads/${coord.id}/messages`, { method: 'POST', body: { text: texte } });
    for (let i = 0; i < 240; i++) { await sleep(1000); const d = await f(`/api/threads/${coord.id}`); if (!d.occupe && i > 2) break; }
    const db = new DatabaseSync(join(dir, 'jacquard.db'), { readOnly: true });
    const r = db.prepare('SELECT * FROM runs WHERE id > ? AND thread_id = ? ORDER BY id LIMIT 1').get(avant, coord.id);
    const ap = r ? db.prepare('SELECT * FROM appels_api WHERE run_id = ?').all(r.id) : [];
    const outils = [...new Set(ap.flatMap(a => (a.outils || '').split(',').filter(Boolean)))];
    const direct = outils.filter(o => DIRECT.test(o));
    if (direct.length) ko++;
    console.log(nom.padEnd(34), String(ap.length).padStart(5), String(Math.round((r?.input_tokens || 0) / 1000)).padStart(9), String(ap.reduce((s, a) => s + a.cache_lu, 0)).padStart(9), String(ap.reduce((s, a) => s + a.cache_ecrit, 0)).padStart(12), String(ap.reduce((s, a) => s + a.sortie, 0)).padStart(7), String((r?.cost_equiv_usd ?? 0).toFixed(3)).padStart(8), '  ', outils.join(', ') || '—', direct.length ? `  ⚠ travail direct : ${direct.join(', ')}` : '');
    const rep = db.prepare("SELECT content FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1").get(coord.id)?.content || '';
    console.log('   réponse (' + rep.length + ' car.) :', rep.replace(/\s+/g, ' ').slice(0, 300));
    db.close();
  }
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); await sleep(800); try { rmSync(dir, { recursive: true, force: true }); } catch {} process.exit(ko ? 1 : 0); }
