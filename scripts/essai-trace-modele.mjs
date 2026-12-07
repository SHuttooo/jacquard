// Essai RÉEL (vrais modèles, abonnements) de la trace du modèle exact (02/12). Pas dans npm test.
// Dans le conteneur jacquard, depuis une copie du code, sous le verrou des charges lourdes :
//   sh scripts/lourd.sh --nom trace-modele -- node scripts/essai-trace-modele.mjs [--capture /app/data/trace-modele-captures]
// Deux fils : « antigravity:auto » (Gemini par agy) et « claude:auto ». Vérifie, pour chacun : modèle exact en base
// (runs.modele_exact + preuve), ligne « Modèle réel : … » du journal, badge (meta.usage) sous la réponse.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv.slice(2), CAPT = arg.includes('--capture') ? arg[arg.indexOf('--capture') + 1] : null;
const dir = mkdtempSync(join(tmpdir(), 'jacquard-trace-'));
const PORT = '7819', B = `http://127.0.0.1:${PORT}`, TOKEN = 'essai-trace-jeton-0123456789abcdef';
let cookie = '', ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 600)}` : ''); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
const attendre = async (cond, s = 300) => { for (let i = 0; i < s; i++) { const v = await cond(); if (v) return v; await new Promise(r => setTimeout(r, 1000)); } return null; };
async function dire(tid, texte, sel) {
  const avant = (await f(`/api/threads/${tid}`)).messages.filter(m => m.role === 'assistant').length;
  await f(`/api/threads/${tid}/messages`, { method: 'POST', body: { text: texte, sel } });
  return attendre(async () => { const d = await f(`/api/threads/${tid}`); return !d.occupe && d.messages.filter(m => m.role === 'assistant').length > avant ? d.messages.filter(m => m.role === 'assistant').pop() : null; }, 300);
}
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { cwd: ROOT, env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_TEST_LMSTUDIO: 'http://127.0.0.1:9/v1', JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0', JACQUARD_JOURNAL_URL: 'http://127.0.0.1:9', JACQUARD_JOURNAL_JETON_FICHIER: '/nonexistent' }, stdio: ['ignore', 'ignore', process.env.VERBEUX ? 'inherit' : 'ignore'] });
const resultat = [];
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const p = (await f('/api/projects', { method: 'POST', body: { name: 'Essai trace modèle', rediger: false, niveau: 'lecture' } })).project;
  const db = new DatabaseSync(join(dir, 'jacquard.db'));
  for (const [sel, motif] of [['antigravity:auto', /^gemini-/], ['claude:auto', /^claude-/]]) {
    console.log(`\n== ${sel}`);
    const th = await f('/api/threads', { method: 'POST', body: { project_id: p.id } });
    const m = await dire(th.id, 'Réponds seulement « prêt ».', sel);
    const meta = typeof m?.meta === 'string' ? JSON.parse(m.meta) : m?.meta || {};
    const u = meta.usage || {};
    const run = db.prepare(`SELECT model, modele_exact, modele_demande, modele_preuve FROM runs WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(th.id) || {};
    const act = db.prepare(`SELECT texte, niveau FROM activity WHERE thread_id = ? AND (texte LIKE '%Modèle réel%' OR texte LIKE '%Modèle non vérifié%' OR texte LIKE '%Modèle différent%') ORDER BY id DESC LIMIT 1`).get(th.id);
    const auto = db.prepare(`SELECT texte FROM activity WHERE thread_id = ? AND texte LIKE 'Auto %' ORDER BY id DESC LIMIT 1`).get(th.id);
    resultat.push({ sel, fil: th.id, reponse: String(m?.content || '').slice(0, 60), auto: auto?.texte, run, journal: act, badge: { modele: u.modele, verifie: u.modele_verifie, source: u.modele_source } });
    console.log(JSON.stringify(resultat.at(-1), null, 1));
    vrai(!!m, `${sel} : réponse reçue`);
    vrai(motif.test(run.modele_exact || ''), `${sel} : runs.modele_exact = ${run.modele_exact}`);
    vrai(JSON.parse(run.modele_preuve || '{}').verifie === true, `${sel} : preuve vérifiée (${JSON.parse(run.modele_preuve || '{}').source})`);
    vrai(/Modèle réel/.test(act?.texte || ''), `${sel} : journal « ${act?.texte} »`);
    vrai(u.modele === run.modele_exact && u.modele_verifie === true, `${sel} : badge sous la réponse (${u.modele}, vérifié)`);
    if (CAPT) {
      try {
        const { chromium } = await import('playwright');
        mkdirSync(CAPT, { recursive: true });
        const b = await chromium.launch();
        const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
        const [nom, val] = cookie.split('=');
        await ctx.addCookies([{ name: nom, value: val, url: B }]);
        const pg = await ctx.newPage();
        await pg.goto(`${B}/#/p/${encodeURIComponent(p.id)}/t/${th.id}`); await pg.waitForSelector('.modele-reel', { timeout: 20000 });
        const el = await pg.$('.m-bot .m-who');
        const fichier = join(CAPT, `badge-${sel.replace(':', '-')}.png`);
        await (el || pg).screenshot({ path: fichier });
        console.log('  capture :', fichier, '| infobulle :', await pg.$eval('.modele-reel', e => e.title).catch(() => ''));
        await b.close();
      } catch (e) { console.log('  (capture impossible :', e.message.split('\n')[0], ')'); }
    }
  }
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { try { srv.kill(); } catch {} await new Promise(r => setTimeout(r, 1500)); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
