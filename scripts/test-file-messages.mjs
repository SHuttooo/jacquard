// R15 : message écrit pendant que Jacquard travaille (comme Claude Code et Codex). Faux fournisseurs seulement (aucun appel
// de modèle, aucun réseau) :
//  1. Claude : message gardé chez Jacquard, écrit sur l'entrée de Claude Code PENDANT un outil, puis « lu » (message_livre) ;
//     annulation après livraison → 409 { livre: true } ;
//  2. Claude : message arrivé pendant que le modèle écrit (pas d'outil) → jamais écrit sur « result », part au tour suivant ;
//  3. Échap avec un message en attente → rendu à la zone de saisie (rendus), pas perdu, pas envoyé ; aussi après redémarrage ;
//  4. Gemini (faux agy qui appelle un vrai outil MCP jacquard-fichiers) : message annulé avant départ ignoré, message livré
//     à la fin de la sortie de l'outil avec l'étiquette ⟦jeton⟧ du tour, réponse qui le contient, puis 409 ;
//  5. prise atomique du fichier d'injection (un message n'est jamais livré deux fois, accusé par id) ;
//  6. « Après la fin » (Ctrl+Entrée) : jamais donné en cours de tour, part au tour suivant ;
//  7. Claude, lot d'outils parallèles : rien n'est écrit avant que le lot soit complet (message_stop) ;
//  8. message lu en cours de route : rangé à sa place (début de la réponse, message, suite), pas après toute la réponse.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, writeFileSync, chmodSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { creerBoiteInjection, prendreInjection } from '../server/injection-fichier.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 600)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), 'jacquard-test-file-'));

// ---------- 5. Fichier d'injection : prise atomique, accusé par id ----------
{
  const d = join(dir, 'inj'); mkdirSync(d);
  const b = creerBoiteInjection(d, 'fil1', 'abc123');
  b.synchro({ ajouter: [{ id: 1, texte: 'un', auteur: 'proprio' }, { id: 's1', texte: 'filet', auteur: 'systeme', systeme: true }] });
  const t1 = prendreInjection(d, 'fil1'), t2 = prendreInjection(d, 'fil1');
  check('Injection : prise une seule fois (rename atomique)', /⟦abc123⟧ Message de l’utilisateur/.test(t1) && /un$/m.test(t1) && t2 === '', JSON.stringify([t1, t2]));
  check('Injection : avis automatique étiqueté « pas de l’utilisateur »', /⟦abc123⟧ Avis automatique de Jacquard \(pas de l’utilisateur\)/.test(t1), t1);
  const r = b.synchro({ retirer: 1 });
  check('Injection : accusé par id lu par Jacquard ; retrait refusé après la prise', r.livres.includes(1) && r.livres.includes('s1') && !r.retire, JSON.stringify(r));
  b.synchro({ ajouter: [{ id: 2, texte: 'deux', auteur: 'proprio' }] });
  const r2 = b.synchro({ retirer: 2 });
  check('Injection : retrait possible tant qu’aucun outil ne l’a pris', r2.retire && prendreInjection(d, 'fil1') === '', JSON.stringify(r2));
  b.synchro({ ajouter: [{ id: 3, texte: 'trois', auteur: 'jacquard' }] });
  const v = b.vider();
  check('Injection : fin d’étape → restants rendus, fichier vide', v.restants.map(x => x.id).join() === '3' && prendreInjection(d, 'fil1') === '' && readdirSync(d).length === 0, JSON.stringify(v) + readdirSync(d));
}

// ---------- Faux binaires ----------
const bin = join(dir, 'bin'); mkdirSync(bin);
// Faux Claude Code (stream-json) : écrit sur l'entrée = message joint au résultat de l'outil en cours.
const fauxClaude = `#!${process.execPath}
const a = process.argv.slice(2);
if (a[0] === '--version') { console.log('9.9.9 (Claude Code)'); process.exit(0); }
const out = o => process.stdout.write(JSON.stringify(o) + '\\n');
let buf = ''; const lignes = []; const reveils = [];
process.stdin.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) { lignes.push(String(JSON.parse(l).message.content)); reveils.splice(0).forEach(f => f()); } } });
process.stdin.on('end', () => reveils.splice(0).forEach(f => f()));
const attendre = ms => new Promise(r => { const t = setTimeout(r, ms); reveils.push(() => { clearTimeout(t); r(); }); });
(async () => {
  while (!lignes.length) await attendre(1000);
  const p = lignes[0];
  require('fs').writeFileSync(${JSON.stringify(join(dir, 'demarre'))}, p.slice(0, 200));
  out({ type: 'system', subtype: 'init', session_id: 'sess-1', tools: [] });
  let texte;
  if (/ZZOUTIL/.test(p)) {
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.txt' } }] } });
    for (let i = 0; i < 80 && lignes.length < 2; i++) await attendre(100);
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'contenu' }] } });
    texte = 'injecte:' + lignes.slice(1).join('|');
  } else if (/ZZLOT/.test(p)) {
    // Deux outils dans la même réponse : le 1er annoncé, puis (plus tard) le 2e et la fin de la réponse (message_stop).
    out({ type: 'stream_event', event: { type: 'message_start', message: {} } });
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'l1', name: 'Read', input: { file_path: 'a.txt' } }] } });
    require('fs').writeFileSync(${JSON.stringify(join(dir, 'lot'))}, '1');
    for (let i = 0; i < 25 && lignes.length < 2; i++) await attendre(100);
    const avant = lignes.length - 1;
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'l2', name: 'Read', input: { file_path: 'b.txt' } }] } });
    out({ type: 'stream_event', event: { type: 'message_stop' } });
    for (let i = 0; i < 40 && lignes.length < 2; i++) await attendre(100);
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'l1', content: 'a' }, { type: 'tool_result', tool_use_id: 'l2', content: 'b' }] } });
    texte = 'lot:avant=' + avant + ' apres=' + (lignes.length - 1) + ' ' + lignes.slice(1).join('|');
  } else if (/ZZIMMEDIAT/.test(p)) {
    for (let i = 0; i < 300 && lignes.length < 2; i++) await attendre(100);
    texte = 'immediat:' + lignes.slice(1).join('|');
  } else if (/ZZLONG/.test(p)) { await new Promise(r => setTimeout(r, 60000)); texte = 'fini'; }
  else { if (/ZZLENT/.test(p)) await new Promise(r => setTimeout(r, 1500)); texte = 'recu:' + (p.match(/ZZ\\w+/g) || []).join(',') + ' lignes:' + lignes.length; }
  out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: texte } } });
  out({ type: 'result', subtype: 'success', is_error: false, result: texte, session_id: 'sess-1', usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 0 });
  setTimeout(() => process.exit(0), 50);
})();
`;
writeFileSync(join(bin, 'claude'), fauxClaude); chmodSync(join(bin, 'claude'), 0o755);

// Faux agy : lance le VRAI serveur MCP jacquard-fichiers (config écrite par Jacquard dans ~/.gemini), attend que le message
// voulu soit confié à inject-<fil>.json, appelle un outil, et répond avec la sortie de l'outil (où le message est livré).
const fauxAgy = `#!${process.execPath}
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const a = process.argv.slice(2);
if (a[0] === '--version') { console.log('9.9.9'); process.exit(0); }
if (a[0] === 'models') { console.log('gemini-4-neon-high\\tGemini 4 Neon (High)'); process.exit(0); }
const out = o => console.log(JSON.stringify(o));
let entree = ''; process.stdin.on('data', d => entree += d); process.stdin.on('end', async () => {
  const t = JSON.parse(entree.trim().split('\\n')[0]).message.content;
  const jeton = (/l'étiquette ⟦([0-9a-f]+)⟧/.exec(t) || [])[1] || 'aucun';
  const cid = a.includes('--conversation') ? a[a.indexOf('--conversation') + 1] : 'cid-1';
  let sortie = '';
  fs.writeFileSync(${JSON.stringify(join(dir, 'demarre'))}, t.slice(0, 200));
  if (/ZZOUTIL/.test(t)) {
    const f = path.join(process.env.JACQUARD_TMP_DIR || '', 'inject-' + process.env.JACQUARD_FIL + '.json');
    for (let i = 0; i < 100; i++) { try { if (/BANANE/.test(fs.readFileSync(f, 'utf8'))) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
    const conf = JSON.parse(fs.readFileSync(path.join(process.env.HOME, '.gemini', 'config', 'mcp_config.json'), 'utf8')).mcpServers['jacquard-fichiers'];
    const srv = spawn(conf.command, conf.args, { env: process.env, stdio: ['pipe', 'pipe', 'inherit'] });
    let b = ''; const rep = new Promise(r => srv.stdout.on('data', d => { b += d; for (const l of b.split('\\n')) { try { const m = JSON.parse(l); if (m.id === 2) r(m); } catch {} } }));
    srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\\n');
    srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'lister_fichiers', arguments: {} } }) + '\\n');
    out({ event: 'step_update', step_update: { step_type: 'tool', tool_name: 'call_mcp_tool', state: 'ACTIVE', step_index: 1, conversation_id: cid, tool_info: { parameters: { ServerName: 'jacquard-fichiers', ToolName: 'lister_fichiers', Arguments: {} } } } });
    const m = await rep; srv.kill();
    sortie = String(m.result?.content?.[0]?.text || '');
    out({ event: 'step_update', step_update: { step_type: 'tool', tool_name: 'call_mcp_tool', state: 'DONE', step_index: 1, conversation_id: cid, tool_info: { output: sortie.slice(0, 200) } } });
  }
  const rep = 'jeton:' + (sortie.includes('⟦' + jeton + '⟧ Message de l’utilisateur') ? 'ok' : 'non') + (/BANANE/.test(sortie) ? ' outil:BANANE' : '') + (/A_ANNULER/.test(sortie + t) ? ' annule:PRESENT' : '') + (/ZZOUTIL/.test(t) ? '' : ' relance');
  out({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: rep } });
  out({ event: 'result', result: { conversation_id: cid, status: 'SUCCESS', response: rep, usage: { input_tokens: 10, output_tokens: 2 } } });
});
`;
const fa = join(bin, 'agy'); writeFileSync(fa, fauxAgy); chmodSync(fa, 0o755);

// ---------- Instance isolée ----------
const portLibre = () => new Promise(r => { const x = http.createServer().listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => r(p)); }); });
const PORT = await portLibre(), B = `http://127.0.0.1:${PORT}`;
const HOME = join(dir, 'home'); mkdirSync(HOME);
const TOKEN = 'test-file-messages';
let srv = null, errSrv = '';
const demarrer = async () => {
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
    env: { ...process.env, HOME, USERPROFILE: HOME, PATH: bin + delimiter + process.env.PATH, JACQUARD_TEST_DIR: dir, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_PORT: String(PORT), JACQUARD_TEST_AGY: fa, JACQUARD_ACCORDS_RELANCER: '0' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  srv.stderr.on('data', d => { errSrv += d; });
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
};
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return { status: r.status, ...j }; };
const fil = tid => f(`/api/threads/${tid}`);
const reponses = async (tid, n) => { let m = []; for (let i = 0; i < 150; i++) { const d = await fil(tid); m = (d.messages || []).filter(x => x.role === 'assistant'); if (m.length >= n && !d.occupe) break; await pause(200); } return m; };
// Le faux binaire a démarré : le fournisseur est branché (il se branche avant de lancer le binaire).
const occupe = async () => { for (let i = 0; i < 200; i++) { if (existsSync(join(dir, 'demarre'))) { rmSync(join(dir, 'demarre'), { force: true }); return true; } await pause(50); } return false; };
const metaDe = m => { try { return JSON.parse(m.meta || 'null') || {}; } catch { return {}; } };
try {
  await demarrer();
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'File R15', rediger: false } })).project;
  const nouveau = async () => { rmSync(join(dir, 'demarre'), { force: true }); return (await f('/api/threads', { method: 'POST', body: { project_id: pr.id } })).id; };

  // Trois relais restent en file pendant que le faux Claude attend un message sur son entrée, sans outil.
  {
    const t = await nouveau(), origine = await nouveau();
    await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'ZZIMMEDIAT', sel: 'claude:haiku' } });
    if (!await occupe()) throw new Error('Le faux Claude doit être en cours pour tester les relais');
    for (let n = 1; n <= 3; n++) {
      const r = await fetch(B + '/api/agent/ecrire_fil', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN },
        body: JSON.stringify({ _project: pr.id, _thread: origine, fil: t, texte: ('Contenu de test ' + n + '\n').repeat(5) }) });
      if (!r.ok) throw new Error(`Relais ${n} refusé : ${r.status} ${await r.text()}`);
    }
    const d = await fil(t);
    if (!d.occupe || d.attente.length !== 3) throw new Error('Trois relais doivent être visibles pendant le tour');
    const id = d.attente[1].id;
    if (process.argv.includes('--ui')) {
      const { chromium } = await import('playwright');
      const browser = await chromium.launch({ executablePath: process.env.JACQUARD_CHROMIUM });
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
        const [name, value] = cookie.split('=');
        await page.context().addCookies([{ name, value, url: B }]);
        await page.goto(`${B}/#/p/${pr.id}/t/${t}`);
        const lignes = page.locator('.m-attente-auto');
        const ligne = lignes.nth(1);
        const resume = ligne.locator('summary');
        const contenu = ligne.locator('.m-attente-auto-texte');
        await lignes.nth(2).waitFor();
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 900 });
          const boites = await lignes.evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()));
          check(`Trois lignes compactes à ${width} px`, boites.length === 3 && boites[2].bottom - boites[0].top < 115 && boites.every(b => b.height <= 35 && b.right <= width));
          check('Contenu masqué par défaut', !await contenu.isVisible());
          await resume.click();
          check('Clic : seul le détail choisi est visible', await contenu.isVisible() && await page.locator('.m-attente-auto details[open]').count() === 1);
          await resume.click();
          check('Second clic : détail replié', !await contenu.isVisible());
        }
        await ligne.getByRole('button', { name: 'Envoyer maintenant' }).click();
      } finally { await browser.close(); }
    } else {
      const r = await f(`/api/threads/${t}/messages`, { method: 'POST', body: { attente_id: id } });
      check('Envoyer maintenant : accepté par la route des messages', r.status === 200 && r.mode === 'livre', JSON.stringify(r));
    }
    const m = await reponses(t, 2), apres = await fil(t);
    check('Seul le relais choisi atteint le tour courant et garde son auteur',
      /^immediat:/.test(m[0]?.content || '') && m[0].content.includes('Contenu de test 2') && !/Contenu de test [13]/.test(m[0].content) &&
      apres.messages.some(x => metaDe(x).attente_id === id && x.author === `fil:${origine}` && metaDe(x).lu_en_route));
  }

  // 1. Claude : injecté pendant l'outil, puis « lu » ; annulation après livraison → 409.
  {
    const t = await nouveau();
    await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'ZZOUTIL lis a.txt', sel: 'claude:haiku' } });
    await occupe(t);
    const inj = await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'Ajout : BANANE', sel: 'claude:haiku' } });
    check('Claude : message accepté en cours de tour, gardé « en attente » avec un id (lu au prochain outil)', inj.status === 202 && inj.en_attente === 0 && inj.attente_id > 0 && inj.mode === 'injection', JSON.stringify(inj));
    const m = await reponses(t, 2);
    const d = await fil(t);
    check('Claude : pris en compte dans la MÊME réponse (écrit pendant l’outil)', /injecte:Ajout : BANANE/.test(m.at(-1)?.content || '') && !d.messages.some(x => x.role === 'user' && /ZZOUTIL|BANANE/.test(x.content) && x.id > m.at(-1).id), JSON.stringify(m.map(x => x.content)) + errSrv.slice(-800));
    const u = (d.messages || []).find(x => x.content === 'Ajout : BANANE');
    check('Claude : message entré dans le fil seulement à la livraison (meta lu_en_route + attente_id)', u && metaDe(u).lu_en_route && metaDe(u).attente_id === inj.attente_id && !(d.attente || []).length, JSON.stringify(u));
    // 8. À sa place : le début de la réponse (l'outil lu avant le message), puis le message, puis la suite.
    const iU = d.messages.indexOf(u), avantU = d.messages[iU - 1], apresU = d.messages[iU + 1];
    check('Claude : rangé où il a été lu — début de réponse (outil Read) / message / suite de la réponse', avantU?.role === 'assistant' && metaDe(avantU).debut_de_reponse && (metaDe(avantU).tools || []).map(x => x.name).join() === 'Read' && apresU?.role === 'assistant' && /injecte:Ajout : BANANE/.test(apresU.content) && !(metaDe(apresU).tools || []).length && metaDe(apresU).suite_de_reponse === 1, JSON.stringify(d.messages.map(x => [x.role, x.content.slice(0, 30), metaDe(x).debut_de_reponse || metaDe(x).suite_de_reponse || ''])));
    const ann = await f(`/api/threads/${t}/vider-attente`, { method: 'POST', body: { id: inj.attente_id } });
    check('Annulation après livraison → 409 { livre: true }', ann.status === 409 && ann.livre === true, JSON.stringify(ann));
    const ann2 = await f(`/api/threads/${t}/vider-attente`, { method: 'POST', body: { message_id: u?.id } });
    check('Ancienne annulation par message_id → 409, le message n’est pas masqué', ann2.status === 409 && !(await fil(t)).messages.find(x => x.id === u?.id)?.masque, JSON.stringify(ann2));
  }

  // 2. Claude : message pendant que le modèle écrit (pas d'outil) → rien sur « result », tour suivant.
  {
    const t = await nouveau();
    await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'ZZLENT premier', sel: 'claude:haiku' } });
    await occupe(t);
    const inj = await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'ZZSUITE second', sel: 'claude:haiku' } });
    const v = await fil(t);
    check('Pendant la réponse : visible « en attente » dans le GET du fil (avec id)', (v.attente || []).some(x => x.id === inj.attente_id && x.texte === 'ZZSUITE second'), JSON.stringify(v.attente));
    const m = await reponses(t, 2);
    check('Message arrivé avant « result » : pas écrit sur l’entrée (1 ligne au 1er tour)', /recu:ZZLENT lignes:1/.test(m[0]?.content || ''), m[0]?.content);
    check('… et envoyé dans le tour suivant, juste après', m.length === 2 && /ZZSUITE.* lignes:1/.test(m[1]?.content || ''), JSON.stringify(m.map(x => x.content)));
  }

  // 3. Échap avec un message en attente : rendu à la zone de saisie, pas perdu, pas envoyé.
  {
    const t = await nouveau();
    await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'ZZLONG travail', sel: 'claude:haiku' } });
    await occupe(t);
    const inj = await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'garde-moi ce message', sel: 'claude:haiku' } });
    await f(`/api/threads/${t}/stop`, { method: 'POST' });
    for (let i = 0; i < 100 && (await fil(t)).occupe; i++) await pause(100);
    await pause(400);
    const d = await fil(t);
    check('Échap : le message en attente est rendu (rendus), pas perdu', (d.rendus || []).some(x => x.id === inj.attente_id && x.texte === 'garde-moi ce message') && !(d.attente || []).length, JSON.stringify({ rendus: d.rendus, attente: d.attente }));
    check('Échap : il n’est pas envoyé (aucun message ni tour de plus)', !d.messages.some(x => x.content === 'garde-moi ce message') && d.messages.filter(x => x.role === 'assistant').length === 1, JSON.stringify(d.messages.map(x => [x.role, x.content.slice(0, 40)])));
    const ack = await f(`/api/threads/${t}/vider-attente`, { method: 'POST', body: { rendus: [inj.attente_id] } });
    check('Zone de saisie servie : le serveur l’oublie', ack.oublies === 1 && !((await fil(t)).rendus || []).length, JSON.stringify(ack));

    // Redémarrage pendant qu'un message attend : il revient aussi (gardé en base).
    await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'ZZLONG encore', sel: 'claude:haiku' } });
    await occupe(t);
    const inj2 = await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'survit au redémarrage', sel: 'claude:haiku' } });
    srv.kill('SIGKILL'); await pause(500);
    await demarrer();
    const d2 = await fil(t);
    check('Redémarrage : le message en attente revient dans la zone de saisie', (d2.rendus || []).some(x => x.id === inj2.attente_id && x.texte === 'survit au redémarrage'), JSON.stringify(d2.rendus));
  }

  // 4. Gemini (Antigravity) : message livré à la fin de la sortie d'un vrai outil MCP, étiqueté ⟦jeton⟧.
  {
    const t = await nouveau();
    await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'ZZOUTIL liste', sel: 'antigravity:gemini-4-neon' } });
    await occupe(t);
    const a1 = await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'A_ANNULER', sel: 'antigravity:gemini-4-neon' } });
    await pause(150);
    const r1 = await f(`/api/threads/${t}/vider-attente`, { method: 'POST', body: { id: a1.attente_id } });
    check('Gemini : annulation avant départ (repris du fichier) → texte rendu', r1.status === 200 && r1.texte === 'A_ANNULER', JSON.stringify(r1));
    const a2 = await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'Ajout : BANANE', sel: 'antigravity:gemini-4-neon' } });
    check('Gemini : message accepté pour le prochain outil', a2.mode === 'injection' && a2.en_attente === 0, JSON.stringify(a2));
    const m = await reponses(t, 2);
    const rep = m.at(-1)?.content || '';
    check('Gemini : livré par l’outil MCP, réponse qui le contient, dans le MÊME tour', m.length === 2 && /outil:BANANE/.test(rep) && !/relance/.test(rep), JSON.stringify(m.map(x => x.content)) + errSrv.slice(-800));
    { const d = await fil(t), u = d.messages.find(x => x.content === 'Ajout : BANANE'), i = d.messages.indexOf(u);
      check('Gemini : rangé après l’outil qui l’a porté, avant la suite de la réponse', u && metaDe(d.messages[i - 1]).debut_de_reponse && (metaDe(d.messages[i - 1]).tools || [])[0]?.name === 'mcp__jacquard-fichiers__lister_fichiers' && /outil:BANANE/.test(d.messages[i + 1]?.content || ''), JSON.stringify(d.messages.map(x => [x.role, x.content.slice(0, 30)]))); }
    check('Gemini : étiquette ⟦jeton⟧ du tour, « Message de l’utilisateur »', /jeton:ok/.test(rep), rep);
    check('Gemini : message annulé jamais livré', !/annule:PRESENT/.test(rep), rep);
    const d = await fil(t);
    check('Gemini : le message livré est dans le fil (lu), l’annulé non', d.messages.some(x => x.content === 'Ajout : BANANE' && metaDe(x).attente_id === a2.attente_id) && !d.messages.some(x => x.content === 'A_ANNULER'), JSON.stringify(d.messages.map(x => x.content.slice(0, 40))));
    const r2 = await f(`/api/threads/${t}/vider-attente`, { method: 'POST', body: { id: a2.attente_id } });
    check('Gemini : annulation après livraison → 409', r2.status === 409 && r2.livre === true, JSON.stringify(r2));
  }

  // 6. « Après la fin » : gardé pour le tour suivant, jamais donné pendant l'outil.
  {
    const t = await nouveau();
    await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'ZZOUTIL lis a.txt', sel: 'claude:haiku' } });
    await occupe(t);
    const a = await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'ZZAPRES kiwi', sel: 'claude:haiku', envoi: 'apres' } });
    const v = await fil(t);
    check('Après la fin : accepté en file (mode file, envoi apres), visible avec son mode', a.status === 202 && a.mode === 'file' && a.envoi === 'apres' && (v.attente || []).some(x => x.id === a.attente_id && x.envoi === 'apres' && x.mode === 'file'), JSON.stringify({ a, attente: v.attente }));
    const m = await reponses(t, 2);
    const d = await fil(t);
    check('Après la fin : pas donné pendant l’outil (rien d’injecté)', /^injecte:$/.test(m[0]?.content || '') && m.length === 2, JSON.stringify(m.map(x => x.content)));
    check('Après la fin : parti au tour suivant, juste après la réponse', /recu:ZZAPRES lignes:1/.test(m[1]?.content || '') && d.messages.findIndex(x => x.content === 'ZZAPRES kiwi') > d.messages.indexOf(d.messages.find(x => x.id === m[0].id)), JSON.stringify(d.messages.map(x => [x.role, x.content.slice(0, 30)])));
  }

  // 7. Claude, lot d'outils parallèles : le message attend la fin du lot (message_stop), puis il est joint au lot.
  {
    const t = await nouveau();
    rmSync(join(dir, 'lot'), { force: true });
    await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'ZZLOT deux lectures', sel: 'claude:haiku' } });
    for (let i = 0; i < 100 && !existsSync(join(dir, 'lot')); i++) await pause(50);
    const a = await f(`/api/threads/${t}/messages`, { method: 'POST', body: { text: 'Ajout lot', sel: 'claude:haiku' } });
    const m = await reponses(t, 2);
    const rep = m.at(-1)?.content || '';
    check('Lot parallèle : rien écrit au milieu du lot (avant=0), écrit une fois le lot complet (apres=1)', a.mode === 'injection' && /lot:avant=0 apres=1 Ajout lot/.test(rep), JSON.stringify(m.map(x => x.content)));
    const d = await fil(t), u = d.messages.find(x => x.content === 'Ajout lot'), i = d.messages.indexOf(u);
    check('Lot parallèle : le message est rangé après les DEUX outils du lot', u && (metaDe(d.messages[i - 1]).tools || []).map(x => x.name + ':' + (x.result ?? '?')).join() === 'Read:a,Read:b', JSON.stringify(d.messages.map(x => [x.role, x.content.slice(0, 30), (metaDe(x).tools || []).length])));
  }
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message, errSrv.slice(-800)); }
finally {
  srv?.kill(); await pause(800);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
