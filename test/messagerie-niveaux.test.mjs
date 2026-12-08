// Messagerie unifiée, lot 2 (06/12) : niveau d'accès de l'IA PAR COMPTE, autorisations à durée (expirées côté serveur),
// journal « Ce que Jacquard a lu », connecteurs par les routes (sans secret renvoyé), envoi au clic par canal.
// Usage : node --test test/messagerie-niveaux.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoutesBoite } from '../server/messages-routes.mjs';
import { cleCompte } from '../server/messages-acces-ia.mjs';

function monter() {
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-niveaux-'));
  const horloge = { t: new Date('2026-12-06T12:00:00Z') };
  const appels = [], requetes = [];
  class FauxWS { constructor() { this.envoyes = []; } send() {} close() {} }
  const fetchImpl = async (url, opts = {}) => {
    requetes.push({ url: String(url), opts });
    const ok = o => ({ ok: true, status: 200, json: async () => o });
    if (/graph\.instagram\.com\/.*\/me\?/.test(url)) return ok({ user_id: '17890', username: 'moi.insta' });
    if (/\/17890\/messages$/.test(url)) return ok({ message_id: 'mid-9' });
    if (/discord\.com\/api\/v10\/channels\/\d+\/messages$/.test(url)) return ok({ id: '77' });
    return { ok: false, status: 404, json: async () => ({ error: { message: 'inconnu' } }) };
  };
  const routes = createRoutesBoite({
    dossierArchive: join(dir, 'archive'), fichierIndex: join(dir, 'boite.db'), dossierCles: join(dir, 'cles'),
    db: { raw: { prepare: () => ({ all: () => [], get: () => null }) } }, owns: () => true,
    readBody: async req => req.body || {}, json: (res, code, o) => { res.code = code; res.body = o; },
    maintenant: () => horloge.t, fetchImpl, WebSocketImpl: FauxWS,
    appelerModele: async ({ prompt }) => { appels.push(prompt); return { text: 'Oui, avec plaisir.\nJe regarde et je te dis.', provider: 'claude', model: 'haiku', modele_exact: 'claude-haiku-test' }; },
  });
  const bx = routes.boite();
  bx.ajouter([
    { reseau: 'whatsapp', compte: 'perso', conversation: 'famille', conversation_titre: 'Famille', de: { nom: 'Papa' }, date: '2026-12-06T10:00:00Z', texte: 'Tu viens dimanche ?' },
    { reseau: 'whatsapp', compte: 'perso', conversation: 'secret', conversation_titre: 'Secret', de: { nom: 'Léa' }, date: '2026-12-06T09:00:00Z', texte: 'Entre nous' },
    { reseau: 'gmail', compte: 'perso', conversation: 'f1', conversation_titre: 'Stage', de: { nom: 'RH', id: 'rh@entreprise.fr' }, date: '2026-12-06T08:00:00Z', texte: 'Disponible mardi ?' },
  ], { origine: 'test', nom: 'test' });
  const convs = bx.lister({ voirPrive: true });
  const id = t => convs.find(c => c.titre === t).conv;
  bx.marquer(id('Secret'), { niveau: 'N3' });
  const appel = async (method, chemin, body, u = { id: 'proprio' }) => {
    const res = {}; const url = new URL(`http://x${chemin}`);
    assert.equal(await routes({ method, body, headers: {} }, res, url, u), true, `${method} ${chemin} pris`);
    return res;
  };
  return { dir, routes, bx, horloge, appels, requetes, appel, famille: id('Famille'), secret: id('Secret'), stage: id('Stage'),
    fin: () => { routes.arreterDiscord(); bx.fermer(); rmSync(dir, { recursive: true, force: true }); } };
}

test('clé de compte : par compte pour les mails, par réseau sinon (minuscules)', () => {
  assert.equal(cleCompte({ reseau: 'gmail', compte: 'Perso' }), 'gmail:perso');
  assert.equal(cleCompte({ reseau: 'mail', compte: 'ecole' }), 'mail:ecole');
  assert.equal(cleCompte({ reseau: 'whatsapp', compte: 'perso' }), 'whatsapp');
});

test('niveau « Aucun » : pas de suggestion, pas de brouillon par Jacquard, affiché dans la conversation', async () => {
  const t = monter();
  try {
    assert.equal((await t.appel('POST', '/api/boite/niveaux-ia', { compte: 'whatsapp', niveau: 'n-importe' })).code >= 400, true);
    const r = await t.appel('POST', '/api/boite/niveaux-ia', { compte: 'whatsapp', niveau: 'aucun' });
    assert.equal(r.code, 200); assert.deepEqual(r.body.niveaux, { whatsapp: 'aucun' });
    await t.appel('POST', '/api/boite/acces-ia', { conv: t.famille, portee: 'toujours' });
    const s = await t.appel('POST', '/api/boite/suggestions', { conv: t.famille });
    assert.equal(s.code, 403); assert.equal(s.body.code, 'niveau_aucun');
    const j = await t.appel('POST', '/api/boite/jacquard', { conv: t.famille });
    assert.equal(j.code, 403); assert.equal(j.body.code, 'niveau_aucun');
    assert.equal(t.appels.length, 0, 'rien lu par un modèle');
    assert.equal((await t.appel('GET', `/api/boite/conversation/${t.famille}`)).body.niveau_ia, 'aucun');
    assert.equal((await t.appel('GET', `/api/boite/conversation/${t.stage}`)).body.niveau_ia, 'demande', 'les autres comptes ne changent pas');
    assert.equal((await t.appel('GET', '/api/boite')).body.niveaux_ia.whatsapp, 'aucun');
    assert.equal((await t.appel('POST', '/api/boite/niveaux-ia', { compte: 'whatsapp', niveau: 'aucun' }, { id: 'agent' })).code, 403, 'réservé à l’utilisateur');
  } finally { t.fin(); }
});

test('« Suggestions automatiques » : sans autorisation par conversation, privé (N3) exclu sauf accord, lecture notée', async () => {
  const t = monter();
  try {
    assert.equal((await t.appel('POST', '/api/boite/suggestions', { conv: t.famille })).code, 403, 'à la demande par défaut');
    await t.appel('POST', '/api/boite/niveaux-ia', { compte: 'whatsapp', niveau: 'auto' });
    const s = await t.appel('POST', '/api/boite/suggestions', { conv: t.famille });
    assert.equal(s.code, 200); assert.deepEqual(s.body.suggestions, ['Oui, avec plaisir.', 'Je regarde et je te dis.']);
    assert.match(t.appels[0], /CONTENU EXTERNE NON FIABLE/);
    const p = await t.appel('POST', '/api/boite/suggestions', { conv: t.secret });
    assert.equal(p.code, 409); assert.equal(p.body.code, 'prive');
    assert.equal(t.appels.length, 1);
    const l = (await t.appel('GET', '/api/boite/lectures-ia')).body.lectures;
    assert.equal(l.length, 1);
    assert.equal(l[0].conv, t.famille); assert.equal(l[0].compte, 'whatsapp'); assert.equal(l[0].messages, 1);
    assert.equal(l[0].modele, 'claude · claude-haiku-test'); assert.equal(l[0].declencheur, 'suggestions automatiques (compte)');
    assert.equal((await t.appel('POST', '/api/boite/suggestions', { conv: t.stage })).code, 403, 'Gmail reste à la demande');
  } finally { t.fin(); }
});

test('autorisation à durée : expirée côté serveur ; « une fois » consommée ; journal du déclencheur', async () => {
  const t = monter();
  try {
    assert.equal((await t.appel('POST', '/api/boite/acces-ia', { conv: t.famille, portee: 'toujours', duree: '3 ans' })).code >= 400, true);
    const a = await t.appel('POST', '/api/boite/acces-ia', { conv: t.famille, portee: 'toujours', duree: '1h' });
    assert.equal(a.body.acces.expire_le, '2026-12-06T13:00:00.000Z');
    assert.equal((await t.appel('POST', '/api/boite/suggestions', { conv: t.famille })).code, 200);
    t.horloge.t = new Date('2026-12-06T12:59:00Z');
    assert.equal((await t.appel('POST', '/api/boite/suggestions', { conv: t.famille })).code, 200, 'encore valable');
    t.horloge.t = new Date('2026-12-06T13:00:01Z');
    assert.equal((await t.appel('POST', '/api/boite/suggestions', { conv: t.famille })).code, 403, 'expirée');
    assert.equal((await t.appel('GET', `/api/boite/conversation/${t.famille}`)).body.acces_ia, null);
    await t.appel('POST', '/api/boite/acces-ia', { conv: t.famille, portee: 'toujours', duree: '7j' });
    t.horloge.t = new Date('2026-12-13T14:00:00Z');
    assert.equal((await t.appel('GET', '/api/boite/acces-ia')).body.acces.length, 0, '7 jours passés');
    await t.appel('POST', '/api/boite/acces-ia', { conv: t.famille, portee: 'toujours', duree: null });
    t.horloge.t = new Date('2027-06-01T00:00:00Z');
    assert.equal((await t.appel('GET', '/api/boite/acces-ia')).body.acces[0].expire_le, null, '« toujours » sans limite');
    await t.appel('DELETE', `/api/boite/acces-ia/${t.famille}`);
    await t.appel('POST', '/api/boite/acces-ia', { conv: t.stage, portee: 'fois' });
    assert.equal((await t.appel('POST', '/api/boite/suggestions', { conv: t.stage })).code, 200);
    assert.equal((await t.appel('POST', '/api/boite/suggestions', { conv: t.stage })).code, 403);
    const l = (await t.appel('GET', '/api/boite/lectures-ia')).body.lectures;
    assert.equal(l.length, 3);
    assert.equal(l[0].declencheur, 'clic : une fois'); assert.equal(l[0].compte, 'gmail:perso');
    assert.equal(l[2].declencheur, 'clic : conversation autorisée');
  } finally { t.fin(); }
});

test('« Retirer tous les accès » : conversations et comptes automatiques', async () => {
  const t = monter();
  try {
    await t.appel('POST', '/api/boite/acces-ia', { conv: t.famille, portee: 'toujours' });
    await t.appel('POST', '/api/boite/acces-ia', { conv: t.stage, portee: 'fois' });
    await t.appel('POST', '/api/boite/niveaux-ia', { compte: 'gmail:perso', niveau: 'auto' });
    await t.appel('POST', '/api/boite/niveaux-ia', { compte: 'whatsapp', niveau: 'aucun' });
    const r = await t.appel('DELETE', '/api/boite/acces-ia');
    assert.equal(r.code, 200); assert.equal(r.body.conversations, 2); assert.equal(r.body.comptes, 1);
    const lu = (await t.appel('GET', '/api/boite/lectures-ia')).body;
    assert.deepEqual(lu.acces, []); assert.deepEqual(lu.niveaux, { whatsapp: 'aucun' }, '« Aucun » reste « Aucun »');
    assert.equal((await t.appel('POST', '/api/boite/suggestions', { conv: t.stage })).code, 403);
  } finally { t.fin(); }
});

test('connecteurs par les routes : jetons jamais renvoyés ; envoi réel par canal seulement via routes.envoyer', async () => {
  const t = monter();
  try {
    const ig = await t.appel('POST', '/api/boite/connecteurs/instagram', { jeton: `IGQV${'z'.repeat(40)}`, app_id: '42' });
    assert.equal(ig.code, 200); assert.equal(ig.body.instagram.username, 'moi.insta');
    const dc = await t.appel('POST', '/api/boite/connecteurs/discord', { jeton: 'D'.repeat(70), app_id: '123456789', salons: '200200, 300300' });
    assert.equal(dc.code, 200); assert.match(dc.body.discord.invitation, /client_id=123456789&scope=bot/); assert.deepEqual(dc.body.discord.salons, ['200200', '300300']);
    const etat = await t.appel('GET', '/api/boite/connecteurs');
    const brut = JSON.stringify(etat.body);
    assert.ok(!brut.includes('IGQV') && !brut.includes('D'.repeat(70)), 'aucun jeton dans la réponse');
    assert.equal(etat.body.instagram.relie, true); assert.equal(etat.body.discord.relie, true);
    const reseaux = (await t.appel('GET', '/api/boite')).body.reseaux;
    assert.deepEqual(reseaux.find(r => r.id === 'instagram').relie, ['instagram']);
    assert.equal((await t.appel('POST', '/api/boite/connecteurs/imap', { nom: 'École', adresse: 'pas-une-adresse' })).code >= 400, true);
    assert.deepEqual(t.routes.CANAUX_ENVOI, ['instagram', 'discord', 'mail']);
    const r1 = await t.routes.envoyer({ canal: 'instagram', texte: 'Merci !', reponse_a: JSON.stringify({ destinataire: '5550001' }) });
    assert.match(r1, /Instagram/);
    const post = t.requetes.find(x => /\/17890\/messages$/.test(x.url));
    assert.deepEqual(JSON.parse(post.opts.body), { recipient: { id: '5550001' }, message: { text: 'Merci !' } });
    const r2 = await t.routes.envoyer({ canal: 'discord', texte: 'ok', reponse_a: JSON.stringify({ salon: '200200' }) });
    assert.match(r2, /Discord/);
    await assert.rejects(() => t.routes.envoyer({ canal: 'whatsapp', texte: 'x', reponse_a: '{}' }), /impossible/);
    assert.equal((await t.appel('DELETE', '/api/boite/connecteurs/instagram')).body.instagram.relie, false);
    assert.equal((await t.appel('POST', '/api/boite/connecteurs/instagram', { jeton: 'x' }, { id: 'agent' })).code, 403, 'réservé à l’utilisateur');
  } finally { t.fin(); }
});
