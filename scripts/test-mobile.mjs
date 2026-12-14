// Tests de la mobilité (banc A9) sur une instance isolée (port local dédié, base jetable) : file « demandes » persistante
// (survit au redémarrage, appareil et heure de la réponse), déclencheurs de notifications, chiffrement Web Push,
// nettoyage des secrets, dernier fil ouvert. Aucun service de push réel n'est appelé (aucun appareil abonné).
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { once } from 'node:events';
import { attendreServeur } from './lib-test-serveur.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, symlinkSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createECDH, createHmac, createDecipheriv, randomBytes } from 'node:crypto';
import YAML from 'yaml';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const reservation = createServer();
reservation.listen(0, '127.0.0.1');
await once(reservation, 'listening');
const PORT = reservation.address().port;
await new Promise(resoudre => reservation.close(resoudre));
const B = `http://127.0.0.1:${PORT}`, TOKEN = randomBytes(8).toString('hex');
const TDIR = mkdtempSync(join(tmpdir(), 'jacquard-mobile-'));
const copie = join(TDIR, 'code'), home = join(TDIR, 'home'), data = join(TDIR, 'data');
mkdirSync(copie); mkdirSync(home); mkdirSync(data);
cpSync(join(ROOT, 'config'), join(copie, 'config'), { recursive: true, filter: p => !/local\.yaml$/i.test(p) });
const modele = 'mobile-synthetique';
const regles = YAML.parse(readFileSync(join(copie, 'config/regles.yaml'), 'utf8'));
for (const role of Object.keys(regles.roles)) regles.roles[role] = [`mobile:${modele}`];
writeFileSync(join(copie, 'config/regles.yaml'), YAML.stringify(regles));
writeFileSync(join(copie, 'config/local.yaml'), 'jacquard:\n  hote: 127.0.0.1\n  historique_projets: { actif: false }\nevolution:\n  autonome: false\naccords:\n  relancer: true\n  relancer_sur_refus: false\n');
for (const nom of ['server','web','scripts','prompts','plugin','docs','node_modules','modeles']) {
  symlinkSync(join(ROOT, nom), join(copie, nom), 'junction');
}
let ok = 0, ko = 0, cookie = '', srv;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, info); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const reponseReprise = `Reprise mobile synthétique ${TOKEN}`;
const appelsModele = [];
let texteAccord;
const fournisseur = createHttpServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ data: [{ id: modele }] }));
  }
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
    res.writeHead(404);
    return res.end();
  }
  let corps = '';
  for await (const partie of req) corps += partie;
  const demande = JSON.parse(corps);
  const dernierMessage = String(demande.messages.at(-1)?.content || '');
  const porteAccord = texteAccord && dernierMessage.includes(texteAccord);
  appelsModele.push({ modele: demande.model, porteAccord });
  const contenu = porteAccord ? reponseReprise : 'Réponse de la fixture mobile.';
  if (demande.stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    return res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: contenu }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: contenu }, finish_reason: 'stop' }] }));
});
const f = async (p, { method = 'GET', body, ua } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}), ...(ua ? { 'user-agent': ua } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return Object.assign(j ?? {}, { _status: r.status }); };
const agent = (action, body) => fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify(body) }).then(r => r.json());
async function demarrer() {
  srv = spawn(process.execPath, ['--preserve-symlinks-main', '--preserve-symlinks', '--disable-warning=ExperimentalWarning', join(copie, 'server', 'index.mjs')], {
    cwd: copie, windowsHide: true, stdio: 'ignore', env: { ...process.env, HOME: home, USERPROFILE: home,
      JACQUARD_TEST_DIR: data, JACQUARD_TEST_REEL: '', JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: TOKEN,
      JACQUARD_ACCORDS_RELANCER: '1', JACQUARD_ATTENTE_AUTO: '0' },
  });
  assert.ok(await attendreServeur(B + '/api/login/etat'), 'Le serveur isolé doit répondre');
}
const arreter = async () => {
  if (!srv || srv.exitCode != null || srv.signalCode != null) return;
  const fin = once(srv, 'exit'); srv.kill(); await fin;
};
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
  fournisseur.listen(0, '127.0.0.1');
  await once(fournisseur, 'listening');
  writeFileSync(join(copie, 'config/fournisseurs.yaml'), YAML.stringify({ fournisseurs: [{
    id: 'mobile', nom: 'Fournisseur synthétique du banc mobile', type: 'openai-local', local: true,
    url: `http://127.0.0.1:${fournisseur.address().port}/v1`, modele_defaut: modele,
  }] }));
  await demarrer();
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const proj = (await f('/api/projects', { method: 'POST', body: { name: 'mobile-test', rediger: false } })).project;
  const fil = await f('/api/threads', { method: 'POST', body: { project_id: proj.id } });
  check('push : abonnement sans clés refusé si l’adresse n’est pas https', (await f('/api/push', { method: 'POST', body: { abonnement: { endpoint: 'http://x' } } }))._status === 400);

  // Accord en attente → demande ouverte + notification « a besoin de toi » avec l'adresse de la carte.
  async function accordDiffere(marqueur) {
    const rep = await agent('permission', { _project: proj.id, _thread: fil.id, tool_name: 'Bash', input: { command: `echo ${marqueur}` } });
    const carte = Object.values(await f('/api/demandes')).find(x => x?.detail?.cible === `echo ${marqueur}` && x.thread_id === fil.id);
    assert.ok(carte, 'La demande différée doit exister : ' + JSON.stringify(rep));
    assert.equal(rep.behavior, 'deny'); // l’agent reprend la main, la commande attend la décision
    assert.ok(rep.message.includes('Q' + carte.id), rep.message);
    return carte;
  }
  const q1 = await accordDiffere('mobile-premiere-carte');
  check('demandes : permission différée ouverte, action figée et aucun agent en attente', q1.statut === 'ouverte' && q1.differee === 1 && q1.vivante === 0 && q1.fil, JSON.stringify(q1));
  const jn = Object.values(await f('/api/push/journal')).find(x => x?.url === `/#/attente/${q1.id}`);
  check('déclencheur : accord → notification « a besoin de toi » avec adresse de la carte', jn?.type === 'attente' && /besoin de toi/.test(jn.titre), JSON.stringify(jn));
  const r = await f(`/api/demandes/${q1.id}`, { method: 'POST', body: { decision: 'non' }, ua: ANDROID });
  const q1b = Object.values(await f('/api/demandes')).find(x => x?.id === q1.id);
  check('demandes : refus depuis Android, appareil et heure enregistrés', r._status === 200 && q1b.statut === 'refusee' && /^Android/.test(q1b.par_appareil) && q1b.repondu_le, JSON.stringify(q1b));
  check('demandes : déjà traitée → 409', (await f(`/api/demandes/${q1.id}`, { method: 'POST', body: { decision: 'non' } }))._status === 409);

  const avant = await accordDiffere('mobile-carte-apres-redemarrage');
  // WebFetch demande un accord ponctuel. Le fournisseur synthétique répond en texte simple.
  const cible = 'https://mobile-reprise.fixture.invalid/';
  const permissionReprise = await agent('permission', {
    _project: proj.id, _thread: fil.id, tool_name: 'WebFetch', input: { url: cible, prompt: 'fixture de reprise' },
  });
  const idReprise = /\bQ(\d+)\b/.exec(permissionReprise.message)?.[1];
  assert.ok(permissionReprise.behavior === 'deny' && idReprise, JSON.stringify(permissionReprise));
  texteAccord = `[Demande Q${idReprise} VALIDÉE par l’utilisateur]`;
  await arreter(); await demarrer();
  const q2 = Object.values(await f('/api/demandes')).find(x => x?.id === avant.id);
  check('redémarrage : même carte différée ouverte, même action et même identifiant', q2?.statut === 'ouverte' && q2.vivante === 0 && q2.differee === 1 && q2.cle === avant.cle && q2.detail.empreinte === avant.detail.empreinte, JSON.stringify(q2));
  const r2 = await f(`/api/demandes/${avant.id}`, { method: 'POST', body: { decision: 'non' }, ua: ANDROID });
  const apres = Object.values(await f('/api/demandes')).find(x => x?.id === avant.id);
  check('redémarrage : refus depuis le mobile enregistré pour cette action', r2._status === 200 && apres?.statut === 'refusee' && /^Android/.test(apres.par_appareil), JSON.stringify(apres));

  const carteReprise = Object.values(await f('/api/demandes')).find(x => String(x?.id) === idReprise);
  assert.ok(carteReprise?.statut === 'ouverte' && carteReprise.thread_id === fil.id && carteReprise.vivante === 0, JSON.stringify(carteReprise));
  assert.equal(appelsModele.length, 0, 'Le fil attend toujours son accord après le redémarrage');
  const accepter = () => f(`/api/demandes/${idReprise}`, { method: 'POST', body: { decision: 'oui' }, ua: ANDROID });
  const accord = await accepter();
  const doublon = await accepter();
  const carteValidee = Object.values(await f('/api/demandes')).find(x => String(x?.id) === idReprise);
  check('redémarrage : accord ponctuel validé depuis Android et deuxième clic refusé', accord._status === 200 && accord.statut === 'validee' && doublon._status === 409 && /^Android/.test(carteValidee?.par_appareil) && carteValidee.repondu_le, JSON.stringify({ accord, doublon, carteValidee }));
  const estReponseReprise = m => m.role === 'assistant' && m.content === reponseReprise;
  const lireFil = () => f(`/api/threads/${fil.id}`);
  let filRepris;
  const limite = Date.now() + 15000;
  do {
    filRepris = await lireFil();
    if (!filRepris.occupe && filRepris.messages?.some(estReponseReprise)) break;
    await sleep(100);
  } while (Date.now() < limite);
  check('redémarrage : la réponse du fournisseur est enregistrée dans le fil d’origine', filRepris.thread?.id === fil.id && !filRepris.occupe && filRepris.messages?.some(estReponseReprise), JSON.stringify(filRepris.messages));

  // Message proposé → notification, refus par numéro, rien n'est envoyé.
  const env = await agent('proposer_envoi', { _project: proj.id, _thread: fil.id, canal: 'gmail', destinataires: 'destinataire@fixture.invalid', objet: 'Bonjour', texte: 'Bonjour !' });
  await sleep(300);
  const q3 = Object.values(await f('/api/demandes')).find(x => x?.type === 'envoi' && x.detail?.envoi === env.id);
  check('demandes : message proposé avec son contenu complet (destinataire, objet, texte)', q3?.envoi?.destinataires === 'destinataire@fixture.invalid' && q3.envoi.texte === 'Bonjour !' && q3.envoi.objet === 'Bonjour', JSON.stringify(q3?.envoi));
  check('déclencheur : message proposé → « a besoin de toi » refusable', Object.values(await f('/api/push/journal')).some(x => x?.url === `/#/attente/${q3?.id}`));
  check('demandes : « oui » refusé pour un mail (il faut la carte complète)', (await f(`/api/demandes/${q3.id}`, { method: 'POST', body: { decision: 'oui' } }))._status === 400);
  await f(`/api/demandes/${q3.id}`, { method: 'POST', body: { decision: 'non' }, ua: ANDROID });
  const e = Object.values(await f('/api/envois')).find(x => x?.id === env.id);
  check('demandes : message refusé par numéro → statut refuse, rien envoyé', e?.statut === 'refuse' && !/envoy/.test(e.resultat), JSON.stringify(e));

  // Question à options → notification ; tâche finie → notification « terminé ».
  const options = [{ titre: 'A' }, { titre: 'B' }];
  const avantChoix = Object.values(await f('/api/demandes')).filter(x => x?.id).length;
  const direct = await agent('choix', { _project: proj.id, _thread: fil.id, question: 'Choix réversible de test ?', options, recommande: 1 });
  check('choix réversible recommandé : pas de carte sur le mobile', direct.sans_carte === true && Object.values(await f('/api/demandes')).filter(x => x?.id).length === avantChoix);
  const question = await agent('choix', { _project: proj.id, _thread: fil.id, question: 'Choix définitif de test ?', options, recommande: 1, attendre: true, irremediable: true });
  const numero = /^Q(\d+)$/.exec(question.demande)?.[1];
  check('déclencheur : question bloquante → notification vers la carte de ce choix', question.en_attente === true && numero && Object.values(await f('/api/push/journal')).some(x => x?.type === 'attente' && x.url === `/#/attente/${numero}`));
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
  const finReprise = await lireFil();
  const appelsReprise = appelsModele.filter(a => a.porteAccord);
  check('redémarrage : un seul appel au fournisseur pour cet accord et une seule reprise du fil',
    appelsReprise.length === 1 && appelsReprise[0].modele === modele &&
    !finReprise.occupe && finReprise.messages?.filter(m => m.author === 'jacquard' && m.content.startsWith(texteAccord)).length === 1 &&
    finReprise.messages?.filter(estReponseReprise).length === 1, JSON.stringify(appelsModele));
} catch (err) { ko++; console.log('ÉCHEC exception', err.stack); }
finally {
  await arreter();
  if (fournisseur.listening) await new Promise(resoudre => fournisseur.close(resoudre));
  rmSync(TDIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
