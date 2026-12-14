import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium } from 'playwright';

const source = resolve(import.meta.dirname, '../..');
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-ui-codex-'));
const data = join(tmp, 'data'), dossierA = join(tmp, 'compte-a'), dossierB = join(data, 'profils-codex', 'compte-b');
let navigateur, enfant, finServeur;
try {
  for (const dir of [dossierA, dossierB, join(tmp, 'node_modules')]) mkdirSync(dir, { recursive: true });
  // Copier les sources versionnées ; la configuration locale, les comptes et les données de l’instance restent à l’écart.
  const revision = process.argv[2] || 'HEAD';
  assert.ok(revision === 'HEAD' || /^[a-f0-9]{7,40}$/.test(revision));
  const sha = execFileSync('git', ['rev-parse', '--verify', revision + '^{commit}'], { cwd: source, encoding: 'utf8', windowsHide: true }).trim();
  const archive = join(tmp, 'sources.tar');
  execFileSync('git', ['archive', '--output', archive, sha, 'server', 'web', 'config', 'prompts', 'package.json', ':(exclude)config/local.yaml'], { cwd: source, windowsHide: true });
  execFileSync('tar', ['-xf', archive, '-C', tmp], { windowsHide: true });
  console.log('Version figée', sha);
  cpSync(join(source, 'node_modules', 'yaml'), join(tmp, 'node_modules', 'yaml'), { recursive: true, dereference: true });
  writeFileSync(join(tmp, 'config', 'local.yaml'), 'profils_codex: [compte-b]\njacquard:\n  hote: 127.0.0.1\n');
  writeFileSync(join(tmp, 'config', 'fournisseurs.yaml'), JSON.stringify({ defaut: 'codex', fournisseurs: [{ id: 'codex', nom: 'Codex de test', type: 'codex-cli', actif: true, commande: process.execPath, modele_defaut: 'fictif', isolement: false }] }));
  // node app-server accepte exclusivement la lecture des métadonnées des deux profils fictifs.
  // Les méthodes de création de fil et de tour terminent la fixture en erreur.
  writeFileSync(join(tmp, 'app-server'), `
import { basename } from 'node:path';
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const id = basename(process.env.CODEX_HOME);
if (!['compte-a', 'compte-b'].includes(id)) process.exit(2);
const pourcent = id === 'compte-a' ? 19 : 84;
createInterface({input:process.stdin}).on('line', ligne => {
  const {id: numero, method} = JSON.parse(ligne);
  appendFileSync('methodes-fixture.jsonl', JSON.stringify([id, method]) + '\\n');
  if(method === 'initialized') return;
  const result = method === 'initialize' ? {} : method === 'account/read' ? { account: { type:'chatgpt', planType: id === 'compte-a' ? 'plus' : 'pro' } }
    : method === 'account/rateLimits/read' ? { rateLimits: { primary: { usedPercent: pourcent, resetsAt: Number(process.env.ECHEANCE_TEST) + pourcent * 3600 } } } : null;
  if(!result) process.exit(3);
  process.stdout.write(JSON.stringify({id:numero,result})+'\\n');
});`);
  writeFileSync(join(tmp, 'login'), "if(process.argv[2] !== 'status') process.exit(3); console.log('Logged in using ChatGPT');");
  const ecoute = createServer();
  ecoute.listen(0, '127.0.0.1'); await once(ecoute, 'listening');
  const port = ecoute.address().port; await new Promise(ok => ecoute.close(ok));
  const url = 'http://127.0.0.1:' + port;
  const horodatage = Math.floor(Date.now() / 1000);
  const env = Object.fromEntries(['SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'LANG'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
  Object.assign(env, { HOME: tmp, USERPROFILE: tmp, LOCALAPPDATA: tmp, APPDATA: tmp, PATH: dirname(process.execPath), CODEX_HOME: dossierA,
    ECHEANCE_TEST: String(horodatage), JACQUARD_TEST_DIR: data, JACQUARD_TEST_TOKEN: 'test-profils-ui', JACQUARD_PORT: String(port), JACQUARD_SECRETS_DIR: join(tmp, 'secrets'), JACQUARD_ATTENTE_AUTO: '0' });
  // Même les sondes d’arrière-plan restent sur le port de cette instance.
  writeFileSync(join(tmp, 'reseau.cjs'), `
const { Socket } = require('node:net');
const connecter = Socket.prototype.connect;
Socket.prototype.connect = function(...args) {
  const v = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (typeof v !== 'object' || !['127.0.0.1','localhost','::1'].includes(v.host) || Number(v.port) !== Number(process.env.JACQUARD_PORT)) {
    process.nextTick(() => this.destroy(new Error('Connexion extérieure indisponible dans la fixture.')));
    return this;
  }
  return connecter.apply(this,args);
};`);
  enfant = spawn(process.execPath, ['--require', join(tmp, 'reseau.cjs'), join(tmp, 'server', 'index.mjs')], { cwd: tmp, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  finServeur = once(enfant, 'exit');
  let log = '';
  for (const f of [enfant.stdout, enfant.stderr]) f.on('data', b => { log = (log + b).slice(-2000); });
  let pret = false;
  for (let i = 0; i < 200; i++) {
    if (enfant.exitCode != null) throw new Error(log);
    try { if ((await fetch(url + '/api/login/etat')).ok) { pret = true; break; } } catch {}
    await pause(150);
  }
  assert.ok(pret && existsSync(join(data, 'instance.json')) && !/EADDRINUSE/.test(log), log);
  navigateur = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-background-networking'] });
  const ctx = await navigateur.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', timezoneId: 'Europe/Paris', serviceWorkers: 'block' });
  await ctx.route('**/*', route => new URL(route.request().url()).origin === url ? route.continue() : route.abort());
  const page = await ctx.newPage();
  await page.goto(url + '/offline.html');
  const etat = await (await ctx.request.get(url + '/api/login/etat')).json();
  assert.ok(!etat.connecte && etat.comptes === 0);
  const login = await ctx.request.post(url + '/api/login', { headers: { 'x-jacquard-client': '1' }, data: { identifiant: 'camille', nom: 'Camille (test)', phrase: 'phrase temporaire de banc' } });
  assert.ok(login.ok());
  const instance = await (await ctx.request.get(url + '/api/instance')).json();
  assert.equal(instance.id, JSON.parse(readFileSync(join(data, 'instance.json'), 'utf8')).id);
  const select = page.getByLabel('Compte Codex de Jacquard');
  const panneau = page.locator('#reg-b section').filter({ has: select });
  async function ouvrir() {
    await page.locator('[data-act="settings"]').first().click();
    await page.locator('#modal .reg-menu [data-sec="modeles"]').click();
    await select.waitFor();
  }
  async function verifier(id, pct) {
    await page.waitForFunction(([id,pct]) => {
      const s = document.querySelector('#reg-b section select');
      return s?.value === id && s.closest('section').textContent.includes(pct + ' % utilisé');
    }, [id,pct]);
    const quand = await page.evaluate(ts => new Date(ts * 1000).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }), horodatage + pct * 3600);
    assert.ok((await panneau.innerText()).includes(quand), await panneau.innerText());
    console.log(id, pct + ' %', quand);
  }
  await page.goto(url);
  await ouvrir();
  await verifier('defaut',19);
  await select.selectOption('compte-b');
  await verifier('compte-b',84);
  await page.reload();
  await ouvrir();
  await verifier('compte-b',84);
  await select.selectOption('defaut');
  await verifier('defaut',19);
  const methodes = readFileSync(join(tmp, 'methodes-fixture.jsonl'),'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.ok(methodes.every(([,m]) => ['initialize','initialized','account/read','account/rateLimits/read'].includes(m)));
  assert.deepEqual([...new Set(methodes.map(([id]) => id))].sort(), ['compte-a','compte-b']);
  console.log('Edge : choix A/B, échéances, rechargement sur B et retour A confirmés.');
} finally {
  await navigateur?.close();
  if (enfant && enfant.exitCode == null) enfant.kill();
  if (finServeur) await finServeur;
  rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
