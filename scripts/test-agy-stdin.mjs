// Antigravity (agy) sans limite de ligne de commande (27/11) : le texte passe par l'entrée standard (stream-json), et
// au-delà de ~150 Ko par un fichier lu par Gemini. Puis bascule automatique : un modèle choisi qui échoue avant d'avoir
// répondu est remplacé par la chaîne automatique, avec une ligne « ↪ … » en tête de la réponse.
// Faux binaires seulement (agy, claude, LM Studio) : aucun appel de modèle réel.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, writeFileSync, chmodSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { preparerAppelAgy, createAgyCli, AGY_MAX_DIRECT } from '../server/providers/agy-cli.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), 'jacquard-test-agy-'));

// Contexte de 200 000 caractères avec un indice au milieu et une consigne à la fin.
const long = n => { let t = ''; const b = 'Remplissage sur la locomotion des humanoïdes, sans information utile. '; while (t.length < n / 2) t += b; t += '\nINDICE : 7341\n'; while (t.length < n) t += b; return t + '\nFIN-DU-CONTEXTE'; };

// ---------- 1. Construction de l'appel ----------
{
  const court = preparerAppelAgy('Bonjour é', { sessionId: 'conv-1', modele: 'gemini-4-neon-high', jsonSchema: { type: 'object' } });
  check('Arguments : stream-json, bac à sable, mode Plan', ['--input-format', 'stream-json', '--output-format', 'stream-json', '--sandbox', '--mode', 'plan'].every(a => court.args.includes(a)) && court.args[court.args.indexOf('--mode') + 1] === 'plan', court.args.join(' '));
  check('Arguments : --conversation, --model, --json-schema gardés', court.args[court.args.indexOf('--conversation') + 1] === 'conv-1' && court.args[court.args.indexOf('--model') + 1] === 'gemini-4-neon-high' && court.args[court.args.indexOf('--json-schema') + 1] === '{"type":"object"}', court.args.join(' '));
  check('Plus de texte en argument (ni -p)', !court.args.includes('-p') && !court.args.some(a => a.includes('Bonjour')));
  const m = JSON.parse(court.stdin);
  check('Entrée standard : un message { event: user } avec le texte', court.stdin.endsWith('\n') && m.event === 'user' && m.message.content === 'Bonjour é' && !court.dossier, court.stdin);

  const t1 = long(100000);
  const moyen = preparerAppelAgy(t1, {});
  check('100 000 caractères : tout sur l’entrée standard', JSON.parse(moyen.stdin).message.content === t1 && !moyen.dossier);

  const t2 = long(200000);
  const gros = preparerAppelAgy(t2, {});
  const c2 = JSON.parse(gros.stdin).message.content;
  check(`200 000 caractères (> ${AGY_MAX_DIRECT} o) : fichier de contexte + --add-dir`, gros.dossier && existsSync(join(gros.dossier, 'contexte.md')) && gros.args[gros.args.indexOf('--add-dir') + 1] === gros.dossier, gros.args.join(' '));
  check('Le message désigne le fichier (milieu omis), sous le seuil direct (point 17, 07/12 : début et fin dans le message), aucun argument long', c2.includes(join(gros.dossier, 'contexte.md')) && Buffer.byteLength(c2, 'utf8') <= AGY_MAX_DIRECT && gros.args.every(a => a.length < 1000), c2);
  rmSync(gros.dossier, { recursive: true, force: true });
}

// ---------- 2. Bout à bout avec un faux agy ----------
// Le faux agy lit l'entrée standard (comme le vrai en stream-json), suit le fichier de contexte s'il y en a un, et rend
// ce qu'il a vu : taille, indice trouvé, longueur du plus long argument.
const fauxAgy = `#!${process.execPath}
const fs = require('fs');
const a = process.argv.slice(2);
if (a[0] === '--version') { console.log('9.9.9'); process.exit(0); }
if (a[0] === 'models') { console.log('gemini-4-neon-high\\tGemini 4 Neon (High)\\ngemini-4-neon-low\\tGemini 4 Neon (Low)'); process.exit(0); }
let entree = ''; process.stdin.on('data', d => entree += d); process.stdin.on('end', () => {
  if (a.includes('-p') || a[a.indexOf('--input-format') + 1] !== 'stream-json') { console.error('mauvais appel'); process.exit(2); }
  const m = JSON.parse(entree.trim().split('\\n')[0]);
  let t = m.message.content;
  const f = /(?:dans le|du) fichier (\\S+contexte\\.md)/.exec(t); if (f) t = fs.readFileSync(f[1], 'utf8');
  if (fs.existsSync(${JSON.stringify(join(dir, 'panne'))}) || t.endsWith('PANNE')) { console.error('panne simulée de Gemini'); process.exit(1); }
  const cid = a.includes('--conversation') ? a[a.indexOf('--conversation') + 1] : 'cid-1';
  const delai = /LENT/.test(t) ? 500 : 0;
  setTimeout(() => {
    const rep = 'vu:' + t.length + ' indice:' + (/INDICE : 7341/.test(t) ? 'oui' : 'non') + ' fin:' + t.endsWith('FIN-DU-CONTEXTE') + ' fichier:' + !!f + ' argmax:' + Math.max(...a.map(x => x.length)) + ' cid:' + cid + (/BANANE/.test(t) ? ' mot:BANANE' : '') + (/A_ANNULER/.test(t) ? ' annule:PRESENT' : '');
    console.log(JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: rep } }));
    console.log(JSON.stringify({ event: 'result', result: { conversation_id: cid, status: 'SUCCESS', response: rep, usage: { input_tokens: 10, output_tokens: 2 } } }));
  }, delai);
});
`;
const fa = join(dir, 'agy');
writeFileSync(fa, fauxAgy); chmodSync(fa, 0o755);
const lire = async gen => { const ev = []; for await (const e of gen) ev.push(e); return ev; };
{
  const dossiersAgy = () => readdirSync(tmpdir()).filter(x => x.startsWith('jacquard-agy-')).length;
  const avant = dossiersAgy();
  const p = createAgyCli({ id: 'antigravity', nom: 'Google / Antigravity (abonnement)', commande: fa });
  for (const n of [20000, 200000]) {
    const texte = long(n);
    const ev = await lire(p.chat({ prompt: texte, systemPrompt: 'SYS', model: 'gemini-4-neon', cwd: dir }));
    const rep = ev.find(e => e.type === 'text')?.text || '';
    const total = texte.length + '<instructions>\nSYS\n</instructions>\n\n'.length;
    check(`${n} caractères : le faux agy a tout reçu (indice du milieu, fin) sans argument long`, rep.includes(`vu:${total}`) && /indice:oui fin:true/.test(rep) && Number(/argmax:(\d+)/.exec(rep)?.[1]) < 1000, rep);
    check(`${n} caractères : session et usage remontés`, ev.some(e => e.type === 'session' && e.id === 'cid-1') && ev.at(-1)?.type === 'done' && ev.at(-1).usage?.input_tokens === 10);
    if (n === 200000) check('200 000 caractères : passé par le fichier, dossier temporaire effacé', /fichier:true/.test(rep) && dossiersAgy() === avant, `${dossiersAgy()} ${avant}`);
  }
  let err = null; try { await lire(p.chat({ prompt: 'PANNE', systemPrompt: 'S', cwd: dir })); } catch (e) { err = e; }
  check('Panne d’agy : erreur levée avec la cause', /panne simulée/.test(err?.message || ''), err?.message);
}

// ---------- 3. Bascule automatique (instance isolée) ----------
// Faux claude qui échoue toujours (pas de connexion dans le conteneur de test), faux LM Studio qui répond « pong ».
const bin = join(dir, 'bin'); mkdirSync(bin);
writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "panne simulée de claude" >&2\nexit 1\n`); chmodSync(join(bin, 'claude'), 0o755);
const portLibre = () => new Promise(r => { const x = http.createServer().listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => r(p)); }); });
const P = { srv: await portLibre(), modele: await portLibre() };
const modele = http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'faux' }] })); }
  const j = JSON.parse(b || '{}');
  if (j.stream) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'pong' } }] })}\n\ndata: [DONE]\n\n`); return res.end(); }
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'pong' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
}).listen(P.modele, '127.0.0.1');
const B = `http://127.0.0.1:${P.srv}`;
const HOME = join(dir, 'home'); mkdirSync(HOME);
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
  env: { ...process.env, HOME, USERPROFILE: HOME, PATH: bin + delimiter + process.env.PATH, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(P.srv), JACQUARD_TEST_AGY: fa, JACQUARD_TEST_LMSTUDIO: `http://127.0.0.1:${P.modele}/v1`, JACQUARD_ACCORDS_RELANCER: '0' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let errSrv = ''; srv.stderr.on('data', d => { errSrv += d; });
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return { status: r.status, ...j }; };
const reponses = async (tid, n) => { let m = []; for (let i = 0; i < 150; i++) { m = ((await f(`/api/threads/${tid}`)).messages || []).filter(x => x.role === 'assistant'); if (m.length >= n) break; await pause(200); } return m; };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Bascule', rediger: false } })).project;
  const t = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });

  // Gemini choisi explicitement et en panne → la chaîne automatique prend le relais (LM Studio ici).
  writeFileSync(join(dir, 'panne'), '1');
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'réponds', sel: 'antigravity:gemini-4-neon' } });
  let m = await reponses(t.id, 1);
  rmSync(join(dir, 'panne'), { force: true });
  const r1 = m[0]?.content || '';
  check('Bascule : réponse obtenue malgré la panne du modèle choisi', /pong/.test(r1), r1 || errSrv.slice(-600));
  check('Bascule : ligne « ↪ Google / Antigravity n’a pas pu répondre (…) : réponse par … » en tête', /^↪ Google \/ Antigravity n'a pas pu répondre \(panne simulée de Gemini\) : réponse par LM Studio\./.test(r1), r1);
  check('Bascule : réponse enregistrée sous le fournisseur qui a répondu', m[0]?.author === 'lmstudio', m[0]?.author);
  const act = await fetch(`${B}/api/activity?project=${pr.id}&thread=${t.id}`, { headers: { cookie } }).then(r => r.json());
  const actTxt = JSON.stringify(act);
  check('Bascule journalisée dans l’Activité', /n'a pas pu répondre \(panne simulée de Gemini\) : bascule automatique sur/.test(actTxt), actTxt.slice(0, 300));

  // Le choix explicite reste mémorisé (la bascule ne change pas le modèle du fil).
  const th = (await f(`/api/threads/${t.id}`)).thread;
  check('Le choix du fil reste Gemini (bascule ponctuelle)', th.choix_modele === 'antigravity:gemini-4-neon', th.choix_modele);

  // Gemini qui répond : pas de bascule, pas de ligne ↪.
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Bonjour', sel: 'antigravity:gemini-4-neon' } });
  m = await reponses(t.id, 2);
  check('Sans panne : Gemini répond, sans ligne de bascule', m[1]?.author === 'antigravity' && /^vu:/.test(m[1]?.content || ''), m[1]?.content);

  // Fil choisi = Gemini mais message envoyé en « auto » : le tour suit le choix mémorisé et ne repart pas sur l'ancien
  // (fil relu après la mise à jour du choix).
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Et en auto ?', sel: 'lmstudio:faux' } });
  m = await reponses(t.id, 3);
  check('Choix changé au moment de l’envoi : le tour part sur le nouveau modèle', m[2]?.author === 'lmstudio' && (await f(`/api/threads/${t.id}`)).thread.choix_modele === 'lmstudio:faux', `${m[2]?.author} ${m[2]?.content}`);

  // R15 : message envoyé pendant que Gemini (Antigravity) travaille → pris en compte dans le tour en cours,
  // et un message annulé avant le prochain point d'arrêt ne part pas.
  const t2 = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await f(`/api/threads/${t2.id}/messages`, { method: 'POST', body: { text: 'LENT debut', sel: 'antigravity:gemini-4-neon' } });
  await pause(120);
  const inj1 = await f(`/api/threads/${t2.id}/messages`, { method: 'POST', body: { text: 'A_ANNULER', sel: 'antigravity:gemini-4-neon' } });
  const inj2 = await f(`/api/threads/${t2.id}/messages`, { method: 'POST', body: { text: 'Ajout : BANANE', sel: 'antigravity:gemini-4-neon' } });
  check('R15 Gemini : messages envoyés en cours de tour acceptés par l’injecteur (en_attente = 0)', inj1.en_attente === 0 && inj2.en_attente === 0, JSON.stringify({ inj1, inj2 }));
  // Annulation par l'id stable du message en attente (il n'est pas encore dans le fil : rien à masquer).
  const ret = await f(`/api/threads/${t2.id}/vider-attente`, { method: 'POST', body: { id: inj1.attente_id } });
  check('R15 Gemini : annulation/reprise avant départ retourne le texte', ret.ok && ret.texte === 'A_ANNULER' && !((await f(`/api/threads/${t2.id}`)).messages || []).some(x => x.content === 'A_ANNULER'), JSON.stringify(ret));
  const m2 = await reponses(t2.id, 1);
  for (let i = 0; i < 30 && (await f(`/api/threads/${t2.id}`)).occupe; i++) await pause(100);
  // Livré à la relance (nouvelle étape du même tour) : le début de la réponse, puis le message, puis la suite.
  const tout2 = (await f(`/api/threads/${t2.id}`)).messages || [];
  const repG = tout2.filter(x => x.role === 'assistant').at(-1)?.content || '';
  const iB = tout2.findIndex(x => x.content === 'Ajout : BANANE');
  check('R15 Gemini : message pris en compte dans la MÊME réponse (mot:BANANE) et message annulé ignoré', /mot:BANANE/.test(repG) && !/annule:PRESENT/.test(repG) && !tout2.some(x => /annule:PRESENT/.test(x.content)), repG);
  check('R15 Gemini : le message est à sa place (début de réponse, message, suite de la réponse)', iB > 0 && tout2[iB - 1]?.role === 'assistant' && !/mot:BANANE/.test(tout2[iB - 1].content) && tout2[iB + 1]?.role === 'assistant' && /mot:BANANE/.test(tout2[iB + 1].content) && tout2.filter(x => x.role === 'assistant').length === 2, JSON.stringify(tout2.map(x => [x.role, x.content.slice(0, 40)])));
  const ret2 = await f(`/api/threads/${t2.id}/vider-attente`, { method: 'POST', body: { id: inj2.attente_id } });
  check('R15 Gemini : annulation après livraison → 409 { livre: true }', ret2.status === 409 && ret2.livre === true, JSON.stringify(ret2));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message, errSrv.slice(-600)); }
finally {
  srv.kill(); modele.close(); await pause(800);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
