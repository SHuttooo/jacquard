#!/usr/bin/env node
// Captures d'écran pour le README et la page de présentation, sur une instance de DÉMONSTRATION :
// copie isolée de Jacquard, base neuve remplie de données fictives (« Camille »), faux modèle local, ports à part.
// Ne touche jamais une vraie installation.
// Usage : node scripts/demo-captures.mjs [dossier de sortie]   (Playwright requis : npx playwright install chromium ; CHROMIUM=<chemin> pour un autre navigateur)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from '../test/ui/lib.mjs';

const RACINE = resolve(import.meta.dirname, '..');
const OUT = resolve(process.argv[2] || join(RACINE, 'docs', 'images')); mkdirSync(OUT, { recursive: true });
const MOCK = 8891, PORT = 8892, B = `http://127.0.0.1:${PORT}`;
const run = mkdtempSync(join(tmpdir(), 'jacquard-demo-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(RACINE, d), join(app, d), { recursive: true, filter: (s) => !s.endsWith('local.yaml') });
cpSync(join(RACINE, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: { langue: 'en' }, fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const DATA = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: 'jeton-demo', JACQUARD_ATTENTE_AUTO: '0' };
delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;

let proc;
async function demarrer() {
  proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: 'ignore' });
  for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } }
  throw new Error('la démo ne démarre pas');
}
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise((r) => proc.once('exit', r)); } }

// ---------- Données fictives ----------
const il = (h) => new Date(Date.now() - h * 3600e3).toISOString();
async function remplir() {
  const { openDb } = await import(join(app, 'server', 'db.mjs'));
  const db = openDb(join(DATA, 'jacquard.db'));
  const P = (id, name, but) => db.createProject({ id, name, parent_id: 'jacquard', but, owner_id: 'proprio' });
  P('robot-suiveur', 'Line-following robot', 'A small robot that follows a black line, driven by a PID controller.');
  P('association', 'Astronomy club website', 'The club website: calendar, sign-ups, photos.');
  P('maison', 'Home', 'Bills, maintenance, renovation.');
  P('veille', 'AI watch', 'What comes out on agents and robotics, summarized every Monday.');
  const msg = (t, role, content, h, model = null) => db.raw.prepare(`INSERT INTO messages(uid, thread_id, role, author, model, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(crypto.randomUUID(), t, role, role === 'user' ? 'proprio' : 'jacquard', model, content, il(h));
  const coord = db.coordinatorThread('jacquard').id;
  msg(coord, 'user', 'Give me this week\'s update on my projects.', 0.4);
  msg(coord, 'assistant', `Three projects moved forward, one is waiting for you.

| Project | Where it stands | Next |
|---|---|---|
| Line-following robot | PID tuned, laps at 0.8 m/s without leaving the track | Test on a tight turn |
| Astronomy club website | Calendar and sign-ups online | Review the home page |
| Home | Electricity bill filed, due on the 15th | — |

The home page review is in **Waiting for you**.`, 0.39, 'claude-opus');
  const t = db.createThread({ project_id: 'robot-suiveur', title: 'Tune the follower PID' }).id;
  msg(t, 'user', 'The robot wobbles in the turns, can you tune the PID?', 1.2);
  msg(t, 'assistant', `Done: the robot no longer leaves the track, even on the tight turn.

\`\`\`mermaid
flowchart LR
  C[IR sensors] --> E[Position error]
  E --> PID[PID: Kp 0.9 · Ki 0.02 · Kd 0.35]
  PID --> M[Left / right motors]
  M --> C
\`\`\`

I lowered Kp and added some derivative: the oscillation is gone. Response curve and settings in \`pid-settings.md\`.`, 1.1, 'claude-sonnet');
  db.createThread({ project_id: 'association', title: 'Put the calendar online' });
  db.createThread({ project_id: 'veille', title: 'Summarize the Monday watch' });
  db.raw.close?.();
}

const mock = await fauxModele(MOCK);
try {
  await demarrer(); await arreter();
  await remplir();
  await demarrer();
  const br = await chromium.launch((process.env.CHROMIUM || process.env.JACQUARD_CHROMIUM) ? { executablePath: process.env.CHROMIUM || process.env.JACQUARD_CHROMIUM } : {});
  const vues = [
    { nom: 'bureau-sombre', theme: 'sombre', viewport: { width: 1440, height: 900 }, hash: '#/' },
    { nom: 'bureau-clair', theme: 'clair', viewport: { width: 1440, height: 900 }, hash: '#/p/robot-suiveur' },
    { nom: 'telephone', theme: 'basalte', viewport: { width: 390, height: 844 }, mobile: true, hash: '#/' },
  ];
  let premier = true;
  for (const v of vues) {
    const ctx = await br.newContext({ viewport: v.viewport, deviceScaleFactor: 2, isMobile: !!v.mobile, hasTouch: !!v.mobile, serviceWorkers: 'block' });
    await ctx.addInitScript((th) => { localStorage.setItem('jacquard.palette', JSON.stringify(th)); }, v.theme);
    const page = await ctx.newPage();
    await page.goto(B + '/offline.html');
    const r = await page.evaluate(async () => { const x = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify({ identifiant: 'camille', nom: 'Camille', phrase: 'demo passphrase 123' }) }); return x.status + ' ' + await x.text(); });
    if (!r.startsWith('200')) throw new Error('connexion de démonstration refusée : ' + r);
    premier = false;
    await page.goto(B + '/' + v.hash); await page.waitForTimeout(2500);
    if (v.hash === '#/p/robot-suiveur') {
      const lien = page.locator('text=Tune the follower PID').first();
      if (await lien.count()) { await lien.click(); await page.waitForTimeout(2500); }
    }
    await page.screenshot({ path: join(OUT, `${v.nom}.png`) });
    console.log('capture', join(OUT, `${v.nom}.png`));
    await ctx.close();
  }
  await br.close();
} finally { await arreter(); mock.close(); }
