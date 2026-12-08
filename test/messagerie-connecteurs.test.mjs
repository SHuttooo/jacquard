// Messagerie unifiée, lot 2 (06/12) : connecteurs officiels sans réseau (API Instagram, passerelle Discord, IMAP simulés).
// Usage : node --test test/messagerie-connecteurs.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerBoite } from '../server/messages-boite.mjs';
import { creerConnecteurInstagram, normaliserMessageInstagram, IG_API } from '../server/connecteur-instagram.mjs';
import { normaliserMessageDiscord, creerPasserelleDiscord, lienInvitation, enregistrerConfDiscord, envoyerDiscord, INTENTS } from '../server/connecteur-discord-bot.mjs';
import { ouvrirImap, creerComptesImap, construireMail } from '../server/connecteur-imap.mjs';

const JOUR = 86400e3;
const dossier = () => mkdtempSync(join(tmpdir(), 'jacquard-connecteurs-'));
const reponse = (o, status = 200) => ({ ok: status < 400, status, json: async () => o });

// ---------------- Instagram ----------------
function fauxInstagram() {
  const appels = [];
  const f = async (url, opts = {}) => {
    const u = new URL(url); appels.push({ url: u, opts });
    const jeton = u.searchParams.get('access_token');
    if (u.pathname.endsWith('/refresh_access_token')) return reponse({ access_token: `RAFRAICHI${'x'.repeat(30)}`, token_type: 'bearer', expires_in: 60 * 86400 });
    if (jeton === 'PERIME'.padEnd(30, 'x')) return reponse({ error: { message: 'Error validating access token', code: 190 } }, 400);
    if (u.pathname.endsWith('/me')) return reponse({ user_id: '17890', username: 'proprio.v' });
    if (u.pathname.endsWith('/me/conversations')) return reponse({ data: [{ id: 'cv1', updated_time: '2026-12-06T10:05:00+0000' }] });
    if (u.pathname.endsWith('/cv1')) return reponse({ messages: { data: [{ id: 'm2' }, { id: 'm1' }] } });
    if (u.pathname.endsWith('/m1')) return reponse({ id: 'm1', created_time: '2026-12-06T10:00:00+0000', from: { id: '5550001', username: 'paul' }, to: { data: [{ id: '17890', username: 'proprio.v' }] }, message: 'Salut, ça va ?' });
    if (u.pathname.endsWith('/m2')) return reponse({ id: 'm2', created_time: '2026-12-06T10:05:00+0000', from: { id: '17890', username: 'proprio.v' }, to: { data: [{ id: '5550001', username: 'paul' }] }, message: 'Oui et toi' });
    if (u.pathname.endsWith('/17890/messages') && opts.method === 'POST') return reponse({ recipient_id: '5550001', message_id: 'mid-1' });
    return reponse({ error: { message: 'inconnu' } }, 404);
  };
  return { f, appels };
}

test('Instagram : normalisation d’un message (moi / l’autre, titre, pièces jointes)', () => {
  const m = normaliserMessageInstagram({ id: 'm1', created_time: '2026-12-06T10:00:00+0000', from: { id: '5550001', username: 'paul' }, message: 'Coucou', attachments: { data: [{ name: 'photo.jpg', mime_type: 'image/jpeg' }] } }, { igId: '17890', compte: 'proprio-v', conv: 'cv1' });
  assert.equal(m.reseau, 'instagram'); assert.equal(m.conversation, 'cv1'); assert.equal(m.moi, false);
  assert.equal(m.de.nom, '@paul'); assert.equal(m.conversation_titre, '@paul'); assert.equal(m.pieces_jointes[0].nom, 'photo.jpg');
  const moi = normaliserMessageInstagram({ id: 'm2', from: { id: '17890', username: 'proprio.v' }, to: { data: [{ id: '5550001', username: 'paul' }] }, message: 'Oui' }, { igId: '17890', conv: 'cv1' });
  assert.equal(moi.moi, true); assert.equal(moi.conversation_titre, '@paul', 'titre = l’autre personne');
});

test('Instagram : jeton vérifié, jamais renvoyé, rafraîchi après 24 h, expiré → à reconnecter', async () => {
  const dir = dossier(); let t = new Date('2026-12-06T08:00:00Z');
  const { f, appels } = fauxInstagram();
  const ig = creerConnecteurInstagram({ fichier: join(dir, 'cles', 'instagram.json'), fetch: f, maintenant: () => t });
  try {
    await assert.rejects(() => ig.enregistrer({ jeton: 'court' }), /illisible/);
    const jeton = `IGQV${'a'.repeat(40)}`;
    const e = await ig.enregistrer({ jeton, app_id: '12 34 56' });
    assert.equal(e.relie, true); assert.equal(e.username, 'proprio.v'); assert.equal(e.app_id, '123456'); assert.equal(e.expire_estimee, true);
    assert.ok(!JSON.stringify(ig.etat()).includes(jeton), 'le jeton ne sort jamais dans l’état');
    assert.equal((await ig.rafraichirSiBesoin()).raison, 'jeton de moins de 24 h');
    t = new Date(t.getTime() + 2 * JOUR);
    assert.equal((await ig.rafraichirSiBesoin()).fait, true, 'échéance seulement estimée : rafraîchi dès 24 h');
    const ref = appels.find(a => a.url.pathname.endsWith('/refresh_access_token'));
    assert.equal(ref.url.searchParams.get('grant_type'), 'ig_refresh_token'); assert.equal(ref.url.searchParams.get('access_token'), jeton);
    const sur = JSON.parse(readFileSync(join(dir, 'cles', 'instagram.json'), 'utf8'));
    assert.match(sur.jeton, /^RAFRAICHI/); assert.equal(sur.expire_estimee, false);
    assert.equal(new Date(sur.expire_le).getTime(), t.getTime() + 60 * JOUR);
    t = new Date(t.getTime() + 5 * JOUR);
    assert.equal((await ig.rafraichirSiBesoin()).raison, 'pas encore', 'plus de 10 jours restants : rien');
    t = new Date(t.getTime() + 52 * JOUR);
    assert.equal((await ig.rafraichirSiBesoin()).fait, true, 'moins de 10 jours restants : rafraîchi');
    t = new Date(t.getTime() + 61 * JOUR);
    assert.equal((await ig.rafraichirSiBesoin()).raison, 'expiré');
    assert.equal(ig.etat().a_reconnecter, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Instagram : lecture des conversations vers la boîte (sans doublon), envoi au format de l’API', async () => {
  const dir = dossier(); const t = new Date('2026-12-06T12:00:00Z');
  const { f, appels } = fauxInstagram();
  const ig = creerConnecteurInstagram({ fichier: join(dir, 'cles', 'instagram.json'), fetch: f, maintenant: () => t });
  const bx = creerBoite({ archive: join(dir, 'a'), index: join(dir, 'i.db'), cles: join(dir, 'c') });
  try {
    await assert.rejects(() => ig.synchroniser(bx), /pas relié/);
    await ig.enregistrer({ jeton: `IGQV${'b'.repeat(40)}` });
    const r = await ig.synchroniser(bx);
    assert.equal(r.ajoutes, 2); assert.equal(r.conversations, 1);
    const c = bx.lister({}).find(x => x.reseau === 'instagram');
    assert.equal(c.titre, '@paul'); assert.equal(c.compte, 'proprio.v');
    const n = appels.length;
    const r2 = await ig.synchroniser(bx);
    assert.equal(r2.conversations, 0, 'conversation inchangée : pas rouverte');
    assert.equal(appels.length - n, 1, 'seulement /me/conversations');
    await assert.rejects(() => ig.envoyer({ destinataire: '5550001', texte: 'é'.repeat(600) }), /1000 octets/);
    await assert.rejects(() => ig.envoyer({ destinataire: '../me', texte: 'x' }), /destinataire/);
    const e = await ig.envoyer({ destinataire: '5550001', texte: 'Avec plaisir' });
    assert.equal(e.message_id, 'mid-1');
    const post = appels.find(a => a.opts.method === 'POST');
    assert.equal(post.url.href, `${IG_API}/17890/messages`);
    assert.match(post.opts.headers.authorization, /^Bearer IGQV/);
    assert.deepEqual(JSON.parse(post.opts.body), { recipient: { id: '5550001' }, message: { text: 'Avec plaisir' } });
  } finally { bx.fermer(); rmSync(dir, { recursive: true, force: true }); }
});

// ---------------- Discord (bot officiel) ----------------
test('Discord : normalisation (salon, message privé, bot = moi), lien d’invitation, jeton', () => {
  const salons = new Map([['200', { nom: 'general' }], ['300', { destinataire: 'Léa' }]]), serveurs = new Map([['10', 'Les potes']]);
  const s = normaliserMessageDiscord({ id: '1', channel_id: '200', guild_id: '10', author: { id: '7', username: 'paul', global_name: 'Paul' }, content: 'yo', timestamp: '2026-12-06T10:00:00Z', attachments: [{ filename: 'a.png', size: 10 }] }, { botId: '99', salons, serveurs });
  assert.equal(s.reseau, 'discord'); assert.equal(s.compte, 'bot'); assert.equal(s.conversation, '200');
  assert.equal(s.conversation_titre, '#general (Les potes)'); assert.equal(s.de.nom, 'Paul'); assert.equal(s.moi, false); assert.equal(s.pieces_jointes[0].nom, 'a.png');
  const mp = normaliserMessageDiscord({ id: '2', channel_id: '300', author: { id: '99', username: 'jacquard' }, content: 'ok' }, { botId: '99', salons, serveurs });
  assert.equal(mp.conversation_titre, 'Message privé · Léa'); assert.equal(mp.moi, true); assert.equal(mp.meta.type, 'mp');
  assert.equal(lienInvitation('abc'), null);
  const l = new URL(lienInvitation('123456789012345678'));
  assert.equal(l.searchParams.get('scope'), 'bot'); assert.equal(Number(l.searchParams.get('permissions')), 1024 | 2048 | 65536);
  const dir = dossier();
  try {
    assert.throws(() => enregistrerConfDiscord(join(dir, 'd.json'), { jeton: 'trop-court' }), /illisible/);
    const c = enregistrerConfDiscord(join(dir, 'd.json'), { jeton: 'M'.repeat(70), app_id: '1234567', salons: ['200200', 'pas-un-id'] });
    assert.deepEqual(c.salons, ['200200']);
    assert.equal(enregistrerConfDiscord(join(dir, 'd.json'), { jeton: '', app_id: '1234567' }).jeton, 'M'.repeat(70), 'vide = garder le jeton');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Discord : passerelle (identify avec intents, messages rangés, intent refusé = arrêt net)', async () => {
  const instances = [];
  class FauxWS { constructor(url) { this.url = url; this.envoyes = []; instances.push(this); } send(t) { this.envoyes.push(JSON.parse(t)); } close() {} }
  const ranges = [];
  const p = creerPasserelleDiscord({ jeton: 'J'.repeat(70), ranger: l => ranges.push(...l), WebSocketImpl: FauxWS, delaiReconnexion: () => 60e3 });
  p.demarrer();
  const ws = instances[0];
  const recevoir = o => ws.onmessage({ data: JSON.stringify(o) });
  recevoir({ op: 10, d: { heartbeat_interval: 45000 } });
  const id = ws.envoyes.find(x => x.op === 2);
  assert.ok(id, 'IDENTIFY envoyé'); assert.equal(id.d.intents, INTENTS); assert.equal(id.d.intents & (1 << 15), 1 << 15, 'MESSAGE_CONTENT');
  recevoir({ op: 0, s: 1, t: 'READY', d: { session_id: 's1', resume_gateway_url: 'wss://reprise', user: { id: '99', username: 'jacquard-bot' } } });
  recevoir({ op: 0, s: 2, t: 'GUILD_CREATE', d: { id: '10', name: 'Les potes', channels: [{ id: '200', name: 'general' }] } });
  recevoir({ op: 0, s: 3, t: 'MESSAGE_CREATE', d: { id: '5', channel_id: '200', guild_id: '10', author: { id: '7', username: 'paul' }, content: 'salut le bot' } });
  assert.equal(ranges.length, 1); assert.equal(ranges[0].conversation_titre, '#general (Les potes)');
  assert.equal(p.etat().etat, 'connecté'); assert.equal(p.etat().bot, 'jacquard-bot'); assert.equal(p.etat().recus, 1);
  recevoir({ op: 1 });
  assert.deepEqual(ws.envoyes.at(-1), { op: 1, d: 3 }, 'battement demandé : séquence courante');
  ws.onclose({ code: 4014 });
  assert.equal(p.etat().etat, 'erreur'); assert.match(p.etat().erreur, /Message Content/);
  assert.equal(instances.length, 1, 'pas de reconnexion en boucle');
  p.arreter();
  const sans = creerPasserelleDiscord({ jeton: 'J'.repeat(70), ranger: () => {}, WebSocketImpl: null });
  sans.demarrer(); assert.match(sans.etat().erreur, /Node/);
});

test('Discord : envoi d’un message par le bot (mentions neutralisées, limites)', async () => {
  const appels = [];
  const f = async (url, o) => { appels.push({ url, o }); return reponse({ id: '42' }); };
  await assert.rejects(() => envoyerDiscord({ jeton: 'x', salon: 'abc', texte: 'a', fetch: f }), /salon/);
  await assert.rejects(() => envoyerDiscord({ jeton: 'x', salon: '200200', texte: 'a'.repeat(2001), fetch: f }), /2000/);
  const r = await envoyerDiscord({ jeton: 'TOK', salon: '200200', texte: '@everyone salut', fetch: f });
  assert.equal(r.message_id, '42');
  assert.match(appels[0].url, /\/channels\/200200\/messages$/);
  assert.equal(appels[0].o.headers.authorization, 'Bot TOK');
  assert.deepEqual(JSON.parse(appels[0].o.body).allowed_mentions, { parse: [] });
});

// ---------------- IMAP / SMTP ----------------
const MAIL = (id, sujet, texte) => Buffer.from(`From: Claire <claire@ecole-exemple.fr>\r\nTo: moi@ecole-exemple.fr\r\nSubject: ${sujet}\r\nMessage-ID: <${id}@ecole-exemple.fr>\r\nDate: Sat, 06 Dec 2026 10:00:00 +0000\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${texte}\r\n`, 'utf8');
function fauxServeurImap(boite = { 1: MAIL('a1', 'Devoir', 'Le devoir est pour lundi.'), 2: MAIL('a2', 'Sortie', 'Sortie vendredi, prévoir 5 €.') }, { mdp = 'appli-mdp' } = {}) {
  const commandes = [];
  const connecter = () => {
    const s = new EventEmitter();
    const dire = t => setImmediate(() => s.emit('data', Buffer.isBuffer(t) ? t : Buffer.from(t, 'latin1')));
    s.write = ligne => {
      const [tag, ...reste] = ligne.trim().split(' '); const cmd = reste.join(' '); commandes.push(cmd);
      if (/^LOGIN/.test(cmd)) dire(cmd.includes(`"${mdp}"`) ? `${tag} OK connecte\r\n` : `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`);
      else if (/^EXAMINE/.test(cmd)) dire(`* 2 EXISTS\r\n* OK [UIDVALIDITY 7] ok\r\n${tag} OK [READ-ONLY] EXAMINE fini\r\n`);
      else if (/^UID SEARCH/.test(cmd)) { const de = Number(cmd.match(/UID (\d+):\*/)?.[1] || 1); const l = Object.keys(boite).map(Number).filter(u => u >= de); dire(`* SEARCH ${(l.length ? l : [Math.max(...Object.keys(boite).map(Number))]).join(' ')}\r\n${tag} OK\r\n`); }
      else if (/^UID FETCH/.test(cmd)) { const u = Number(cmd.split(' ')[2]); const b = boite[u]; dire(Buffer.concat([Buffer.from(`* ${u} FETCH (UID ${u} BODY[] {${b.length}}\r\n`, 'latin1'), b, Buffer.from(`)\r\n${tag} OK\r\n`, 'latin1')])); }
      else if (/^LOGOUT/.test(cmd)) dire(`* BYE\r\n${tag} OK\r\n`);
      else dire(`${tag} BAD inconnu\r\n`);
      return true;
    };
    s.end = () => {};
    dire('* OK IMAP pret\r\n');
    return s;
  };
  return { connecter, commandes, boite };
}

test('IMAP : compte ajouté (mot de passe chiffré), lecture en lecture seule vers la boîte, reprise après le dernier UID', async () => {
  const dir = dossier();
  const bx = creerBoite({ archive: join(dir, 'a'), index: join(dir, 'i.db'), cles: join(dir, 'c') });
  const srv = fauxServeurImap();
  const comptes = creerComptesImap({ fichier: join(dir, 'c', 'imap-comptes.json'), coffre: () => bx.coffre, ouvrir: o => ouvrirImap({ ...o, connecter: srv.connecter }) });
  try {
    assert.throws(() => comptes.ajouter({ nom: 'École', adresse: 'pas-une-adresse', imap_hote: 'imap.ecole.fr', mot_de_passe: 'x' }), /adresse/);
    assert.throws(() => comptes.ajouter({ nom: 'École', adresse: 'moi@ecole-exemple.fr', imap_hote: 'imap.ecole.fr' }), /mot de passe/);
    const c = comptes.ajouter({ nom: 'Mail école', adresse: 'moi@ecole-exemple.fr', imap_hote: 'imap.ecole.fr', smtp_hote: 'smtp.ecole.fr', smtp_port: 465, mot_de_passe: 'appli-mdp' });
    assert.equal(c.id, 'mail-ecole'); assert.equal(c.smtp.securite, 'tls');
    const brut = readFileSync(join(dir, 'c', 'imap-comptes.json'), 'utf8');
    assert.ok(!brut.includes('appli-mdp'), 'mot de passe chiffré sur disque');
    assert.ok(!JSON.stringify(comptes.lister()).includes('mdp'), 'jamais renvoyé');
    await comptes.tester('mail-ecole');
    const r = await comptes.synchroniser(bx, 'mail-ecole');
    assert.equal(r.ajoutes, 2);
    const l = bx.lister({}).filter(x => x.reseau === 'mail');
    assert.equal(l.length, 2); assert.ok(l.every(x => x.compte === 'mail-ecole'));
    assert.ok(l.some(x => x.titre === 'Devoir'));
    assert.ok(srv.commandes.some(x => /^EXAMINE/.test(x)), 'EXAMINE (lecture seule)');
    assert.ok(srv.commandes.every(x => !/^(SELECT|STORE|EXPUNGE|UID STORE)/.test(x)), 'rien de modifié chez le fournisseur');
    assert.ok(srv.commandes.filter(x => /^UID FETCH/.test(x)).every(x => /BODY\.PEEK/.test(x)), 'BODY.PEEK : pas marqué lu');
    srv.boite[3] = MAIL('a3', 'Rappel', 'N’oublie pas le livre.');
    srv.commandes.length = 0;
    const r2 = await comptes.synchroniser(bx, 'mail-ecole');
    assert.equal(r2.ajoutes, 1, 'seulement le nouveau');
    assert.ok(srv.commandes.some(x => x === 'UID SEARCH UID 3:*'));
    const r3 = await comptes.synchroniser(bx, 'mail-ecole');
    assert.equal(r3.ajoutes, 0);
    comptes.modifier('mail-ecole', { nom: 'École' }); assert.equal(comptes.lire1('mail-ecole').nom, 'École');
    comptes.retirer('mail-ecole'); assert.equal(comptes.lister().length, 0);
  } finally { bx.fermer(); rmSync(dir, { recursive: true, force: true }); }
});

test('IMAP : mauvais mot de passe → erreur « auth » ; mail de réponse bien formé', async () => {
  const dir = dossier();
  const bx = creerBoite({ archive: join(dir, 'a'), index: join(dir, 'i.db'), cles: join(dir, 'c') });
  const srv = fauxServeurImap(undefined, { mdp: 'le-bon' });
  const comptes = creerComptesImap({ fichier: join(dir, 'c', 'imap-comptes.json'), coffre: () => bx.coffre, ouvrir: o => ouvrirImap({ ...o, connecter: srv.connecter }) });
  try {
    comptes.ajouter({ nom: 'Perso', adresse: 'moi@exemple.fr', imap_hote: 'imap.exemple.fr', mot_de_passe: 'le-mauvais' });
    await assert.rejects(() => comptes.tester('perso'), e => e.code === 'auth');
    const m = construireMail({ de: 'moi@exemple.fr', a: 'claire@ecole-exemple.fr', objet: 'Re: Été', texte: 'Merci !\n.\nÀ lundi', en_reponse_a: '<a1@ecole-exemple.fr>' });
    assert.match(m.brut, /Subject: =\?UTF-8\?B\?/); assert.match(m.brut, /In-Reply-To: <a1@ecole\.fr>/);
    assert.throws(() => construireMail({ de: 'moi@exemple.fr', a: 'x@y.fr\r\nBcc: z@w.fr', objet: 'x', texte: 'y' }), /en-tête/);
  } finally { bx.fermer(); rmSync(dir, { recursive: true, force: true }); }
});
