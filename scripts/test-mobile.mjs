// Tests de la mobilité (banc A9) sur une instance isolée (port 7797, base jetable) : file « demandes » persistante
// (survit au redémarrage, appareil et heure de la réponse), déclencheurs de notifications, chiffrement Web Push,
// nettoyage des secrets, dernier fil ouvert. Aucun service de push réel n'est appelé (aucun appareil abonné).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createECDH, createHmac, createDecipheriv, randomBytes } from 'node:crypto';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const PORT = 7797, B = `http://127.0.0.1:${PORT}`, TOKEN = randomBytes(8).toString('hex');
const TDIR = mkdtempSync(join(tmpdir(), 'jacquard-mobile-'));
let ok = 0, ko = 0, cookie = '', srv;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, info); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const f = async (p, { method = 'GET', body, ua } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}), ...(ua ? { 'user-agent': ua } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return Object.assign(j ?? {}, { _status: r.status }); };
const agent = (action, body) => fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify(body) }).then(r => r.json());
async function demarrer() {
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: TDIR, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: TOKEN }, stdio: 'ignore' });
  await attendreServeur(B + '/api/login/etat'); return;
}
const arreter = async () => { srv.kill(); await new Promise(r => srv.once('exit', r)); };
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

try {
  // --- Unitaires : nettoyage et chiffrement ---
  const P = await import(pathToFileURL(join(ROOT, 'server', 'push.mjs')).href);
  const n = P.nettoyer('jeton gh\u0070_ABCDEFGHIJKLMNOPQRSTUV12 mot de passe: secret123 clé sk\u002dproj-AAAAAAAAAAAAAAAAAAAA ok');
  check('nettoyer : jetons et mots de passe masqués', !/gh\u0070_|secret123|sk-proj/.test(n) && n.endsWith('ok'), n);
  check('nettoyer : une ligne, 140 caractères au plus', P.nettoyer('a\nb '.repeat(200)).length <= 140 && !P.nettoyer('a\nb').includes('\n'));
  const ua = createECDH('prime256v1'); ua.generateKeys(); const auth = randomBytes(16);
  const pk = P.chiffrer('{"titre":"Terminé"}', { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') });
  const sel = pk.subarray(0, 16), asPub = pk.subarray(21, 21 + pk[20]), ct = pk.subarray(21 + pk[20]);
  const h = (k, ...d) => { const x = createHmac('sha256', k); d.forEach(y => x.update(y)); return x.digest(); };
  const ikm = h(h(auth, ua.computeSecret(asPub)), Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub, Buffer.from([1])), prk = h(sel, ikm);
  const d = createDecipheriv('aes-128-gcm', h(prk, Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])).subarray(0, 16), h(prk, Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])).subarray(0, 12));
  d.setAuthTag(ct.subarray(-16)); const pt = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]);
  check('chiffrer : aes128gcm déchiffrable par l’abonné (RFC 8291)', pt.subarray(0, -1).toString() === '{"titre":"Terminé"}' && pt.at(-1) === 2 && pk.readUInt32BE(16) === 4096);

  // --- Instance ---
  await demarrer();
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const proj = (await f('/api/projects', { method: 'POST', body: { name: 'mobile-test', rediger: false } })).project;
  const fil = await f('/api/threads', { method: 'POST', body: { project_id: proj.id } });
  check('push : abonnement sans clés refusé si l’adresse n’est pas https', (await f('/api/push', { method: 'POST', body: { abonnement: { endpoint: 'http://x' } } }))._status === 400);

  // Accord en attente → demande ouverte + notification « a besoin de toi » avec l'adresse de la carte.
  const att = agent('permission', { _project: proj.id, _thread: fil.id, tool_name: 'Bash', input: { command: 'rm fichier.txt' } });
  await sleep(600);
  let l = await f('/api/demandes');
  const q1 = Object.values(l).find(x => x?.type && x.statut === 'ouverte' && /rm fichier/.test(JSON.stringify(x)));
  check('demandes : accord enregistré, ouvert, vivant', q1 && q1.vivante === 1 && q1.fil, JSON.stringify(q1));
  let j = await f('/api/push/journal');
  const jn = Object.values(j).find(x => x?.type === 'attente');
  check('déclencheur : accord → notification « a besoin de toi » (titre du fil, adresse de la carte)', jn && /besoin de toi/.test(jn.titre) && jn.url === `/#/attente/${q1?.id}`, JSON.stringify(jn));
  // Réponse depuis le « téléphone » : appareil et heure enregistrés, l'agent reçoit la réponse.
  const r = await f(`/api/demandes/${q1.id}`, { method: 'POST', body: { decision: 'non' }, ua: ANDROID });
  const rep = await att;
  const q1b = Object.values(await f('/api/demandes')).find(x => x?.id === q1.id);
  check('demandes : refus depuis Android → agent refusé, appareil et heure enregistrés', r.ok && rep.behavior === 'deny' && q1b.statut === 'repondue' && /^Android/.test(q1b.par_appareil) && q1b.repondu_le, JSON.stringify(q1b));
  check('demandes : déjà traitée → 409', (await f(`/api/demandes/${q1.id}`, { method: 'POST', body: { decision: 'oui' } }))._status === 409);

  // Redémarrage pendant une attente : la demande survit, orpheline ; « oui » relance le fil.
  const att2 = agent('permission', { _project: proj.id, _thread: fil.id, tool_name: 'Write', input: { file_path: '/hors/a.txt', content: 'x' } }).catch(() => null);
  await sleep(600);
  await arreter(); await att2; await demarrer();
  l = await f('/api/demandes');
  const q2 = Object.values(l).find(x => x?.type && /hors\/a\.txt/.test(JSON.stringify(x)));
  check('redémarrage : la demande reste ouverte et listée (vivante = 0)', q2?.statut === 'ouverte' && q2.vivante === 0, JSON.stringify(q2));
  const r2 = await f(`/api/demandes/${q2.id}`, { method: 'POST', body: { decision: 'oui' }, ua: ANDROID });
  await sleep(400);
  const msgs = (await f(`/api/threads/${fil.id}`)).messages || [];
  check('redémarrage : « Autoriser » relance le fil avec la réponse (le garde redemandera)', r2.relance === true && msgs.some(m => new RegExp(`Q${q2.id}.*OUI`).test(m.content)), JSON.stringify(r2));
  await f(`/api/threads/${fil.id}/stop`, { method: 'POST' }).catch(() => {});

  // Message proposé → notification, refus par numéro, rien n'est envoyé.
  const env = await agent('proposer_envoi', { _project: proj.id, _thread: fil.id, canal: 'gmail', destinataires: 'test@example.com', objet: 'Bonjour', texte: 'Bonjour !' });
  await sleep(300);
  const q3 = Object.values(await f('/api/demandes')).find(x => x?.type === 'envoi' && x.detail?.envoi === env.id);
  check('demandes : message proposé avec son contenu complet (destinataire, objet, texte)', q3?.envoi?.destinataires === 'test@example.com' && q3.envoi.texte === 'Bonjour !' && q3.envoi.objet === 'Bonjour', JSON.stringify(q3?.envoi));
  check('déclencheur : message proposé → « a besoin de toi » refusable', Object.values(await f('/api/push/journal')).some(x => x?.url === `/#/attente/${q3?.id}`));
  check('demandes : « oui » refusé pour un mail (il faut la carte complète)', (await f(`/api/demandes/${q3.id}`, { method: 'POST', body: { decision: 'oui' } }))._status === 400);
  await f(`/api/demandes/${q3.id}`, { method: 'POST', body: { decision: 'non' }, ua: ANDROID });
  const e = Object.values(await f('/api/envois')).find(x => x?.id === env.id);
  check('demandes : message refusé par numéro → statut refuse, rien envoyé', e?.statut === 'refuse' && !/envoy/.test(e.resultat), JSON.stringify(e));

  // Question à options → notification ; tâche finie → notification « terminé ».
  await agent('choix', { _project: proj.id, _thread: fil.id, question: 'Lequel ?', options: [{ titre: 'A' }, { titre: 'B' }], recommande: 1 });
  await sleep(300);
  check('déclencheur : question à options → « a besoin de toi »', Object.values(await f('/api/push/journal')).some(x => x?.type === 'attente' && /Question/.test(x.corps)));
  const tache = await f('/api/tasks', { method: 'POST', body: { project_id: proj.id, titre: 'Tâche de test', consigne: 'x' } });
  await f(`/api/tasks/${tache.id}`, { method: 'PATCH', body: { etat: 'fait' } });
  await sleep(300);
  check('déclencheur : tâche finie → « Tâche terminée »', Object.values(await f('/api/push/journal')).some(x => x?.type === 'fin' && /Tâche terminée/.test(x.titre)));

  // Pièces jointes : le contenu compte, pas le nom ; rangées par fil.
  const up = (nom, octets) => fetch(`${B}/api/projects/${proj.id}/pieces-jointes?nom=${encodeURIComponent(nom)}&fil=${fil.id}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-jacquard-client': '1', cookie }, body: octets }).then(async r => ({ s: r.status, j: await r.json().catch(() => ({})) }));
  check('pièces jointes : exécutable renommé en .jpg refusé', (await up('a.jpg', new Uint8Array([0x4d, 0x5a, 0, 0]))).s === 400);
  check('pièces jointes : script #! refusé quel que soit le nom', (await up('a.txt', new TextEncoder().encode('#!/bin/sh id'))).s === 400);
  check('pièces jointes : fausse image refusée', (await up('a.png', new TextEncoder().encode('texte'))).s === 400);
  const okPj = await up('a.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]));
  check('pièces jointes : vraie image acceptée, rangée dans le dossier du fil', okPj.s === 201 && okPj.j.type === 'image' && okPj.j.chemin.includes(`/${fil.id.slice(0, 8)}/`), JSON.stringify(okPj));

  // Dernier fil ouvert (reprise sur un autre appareil).
  await f('/api/moi/dernier', { method: 'PUT', body: { thread_id: fil.id }, ua: ANDROID });
  const dern = await f('/api/moi/dernier');
  check('reprise : dernier fil ouvert gardé côté serveur', dern.thread_id === fil.id && dern.project_id === proj.id && /^Android/.test(dern.appareil), JSON.stringify(dern));
  check('reprise : fil inconnu refusé', (await f('/api/moi/dernier', { method: 'PUT', body: { thread_id: 'nope' } }))._status === 404);
  check('test de notification : réponse sans appareil abonné', (await f('/api/push/test', { method: 'POST', body: {} })).ok === false);
} catch (err) { ko++; console.log('ÉCHEC exception', err.stack); }
finally { try { await arreter(); } catch {} }
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
