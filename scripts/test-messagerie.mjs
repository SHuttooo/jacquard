// Messagerie unifiée (lot 5), SANS réseau ni compte réel : faux serveur Google local, données simulées.
// 1) module server/messagerie.mjs : adresses, normalisation, boîte unifiée (une source en panne n'empêche pas l'autre,
//    Discord « bientôt »), réponse préparée (Re: une fois, Répondre-à, citation, fil et en-têtes) ;
// 2) server/gmail.mjs : en-têtes de réponse lus, brouillon et envoi DANS le fil (threadId, In-Reply-To, References) ;
// 3) serveur complet : vue (perso + pro), démonstration, brouillon préparé par l’utilisateur = carte « envoi » en attente,
//    brouillon proposé par un agent (proposer_envoi + reponse_a), AUCUN envoi sans le clic de l’utilisateur, aucune route
//    d'envoi atteignable par un agent (ni /api/messagerie, ni /api/envois), aucun outil d'envoi dans le serveur MCP.
import { attendreServeur } from './lib-test-serveur.mjs';
import { createGmail, SCOPES, echeanceJeton } from '../server/gmail.mjs';
import { decouperAdresse, normaliserGmail, boiteUnifiee, preparerReponse, reponseDeEnvoi, sourceSimulee, sourceDiscord, sourceGmail, REQUETE_DEFAUT } from '../server/messagerie.mjs';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-messagerie-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };

// ---------- Faux serveur Google (deux boîtes, des mails avec Message-ID et Répondre-à) ----------
const G = { envoyes: [], brouillons: [], codes: new Map(), requetes: [] };
const MAILS = {
  pro: [{ id: 'p1', threadId: 'tp1', date: 'Sat, 28 Nov 2026 10:00:00 +0100', from: 'Claire RH <claire@entreprise.fr>', replyTo: 'recrutement@entreprise.fr', subject: 'Entretien', mid: '<p1@entreprise.fr>', refs: '<p0@entreprise.fr>', labels: ['INBOX', 'UNREAD', 'IMPORTANT'], texte: 'Bonjour l’utilisateur,\nmardi ou jeudi ?' }],
  perso: [{ id: 'q1', threadId: 'tq1', date: 'Sun, 29 Nov 2026 08:30:00 +0100', from: 'Club <club@rando.org>', subject: 'Re: Sortie dimanche', mid: '<q1@rando.org>', labels: ['INBOX'], texte: 'Départ 8 h.' }],
};
const compteDe = req => (String(req.headers.authorization || '').includes('pro') ? 'pro' : 'perso');
const fauxGoogle = http.createServer((req, res) => {
  let d = ''; req.on('data', c => d += c); req.on('end', () => {
    const u = new URL(req.url, 'http://x'); G.requetes.push(`${req.method} ${u.pathname}${u.search}`);
    const rep = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (u.pathname === '/token') {
      const p = new URLSearchParams(d);
      if (p.get('grant_type') === 'authorization_code') { const c = G.codes.get(p.get('code')); if (!c) return rep(400, { error: 'invalid_grant' }); return rep(200, { access_token: `acces-${c.compte}`, refresh_token: `R-${c.compte}`, expires_in: 3600, scope: SCOPES.join(' ') }); }
      return rep(200, { access_token: 'acces-neuf', expires_in: 3600 });
    }
    if (!/^Bearer acces-/.test(req.headers.authorization || '')) return rep(401, { error: { message: 'pas de jeton' } });
    const cpt = compteDe(req), corps = d ? JSON.parse(d) : {};
    if (u.pathname.endsWith('/profile')) return rep(200, { emailAddress: cpt === 'pro' ? 'proprio.pro@example.org' : 'proprio@example.org' });
    if (u.pathname.endsWith('/gmail/v1/users/me/messages') && req.method === 'GET') return rep(200, { messages: MAILS[cpt].map(m => ({ id: m.id })) });
    const mm = u.pathname.match(/\/messages\/([a-z0-9]+)$/);
    if (mm && req.method === 'GET') {
      const m = MAILS[cpt].find(x => x.id === mm[1]); if (!m) return rep(404, { error: { message: 'introuvable' } });
      const h = [['From', m.from], ['To', 'moi@example.org'], ['Subject', m.subject], ['Date', m.date], ['Message-ID', m.mid], ...(m.replyTo ? [['Reply-To', m.replyTo]] : []), ...(m.refs ? [['References', m.refs]] : [])].map(([name, value]) => ({ name, value }));
      return rep(200, { id: m.id, threadId: m.threadId, snippet: m.texte.slice(0, 40), labelIds: m.labels, payload: { headers: h, mimeType: 'text/plain', body: { data: Buffer.from(m.texte).toString('base64url') } } });
    }
    if (u.pathname.endsWith('/drafts') && req.method === 'POST') { G.brouillons.push({ raw: Buffer.from(corps.message.raw, 'base64url').toString('utf8'), threadId: corps.message.threadId || null }); return rep(200, { id: `d${G.brouillons.length}`, message: { id: 'x' } }); }
    if (u.pathname.endsWith('/messages/send') && req.method === 'POST') { G.envoyes.push({ raw: Buffer.from(corps.raw, 'base64url').toString('utf8'), threadId: corps.threadId || null, compte: cpt }); return rep(200, { id: `s${G.envoyes.length}` }); }
    rep(404, { error: { message: `inconnu ${u.pathname}` } });
  });
});
await new Promise(r => fauxGoogle.listen(0, '127.0.0.1', r));
const FG = `http://127.0.0.1:${fauxGoogle.address().port}`;
const BASES = { auth: `${FG}/auth`, token: `${FG}/token`, gmail: `${FG}/gmail/v1/users/me`, agenda: `${FG}/calendar/v3` };
const accepter = (url, compte) => { const u = new URL(url); const code = `code-${Math.random().toString(36).slice(2)}`; G.codes.set(code, { compte }); return { code, state: u.searchParams.get('state') }; };

let srv = null;
try {
  // ================= 1. Module messagerie =================
  check('Adresse « Nom <a@b> » découpée', JSON.stringify(decouperAdresse('"Claire RH" <Claire@Entreprise.fr>')) === JSON.stringify({ nom: 'Claire RH', adresse: 'claire@entreprise.fr' }));
  check('Adresse nue reconnue', decouperAdresse('rh@ent.fr').adresse === 'rh@ent.fr');
  const n = normaliserGmail({ id: 'a', fil: 't', de: 'X <x@y.fr>', objet: '', date: 'Sat, 28 Nov 2026 10:00:00 +0100', extrait: 'e', libelles: ['UNREAD', 'STARRED'] }, 'pro');
  check('Normalisation Gmail : clé, date ISO, non lu, important, « (sans objet) »', n.cle === 'gmail:pro:a' && n.date === '2026-11-28T09:00:00.000Z' && n.non_lu && n.important && n.objet === '(sans objet)', JSON.stringify(n));
  const panne = { canal: 'gmail', compte: 'pro', id: 'gmail:pro', disponible: () => true, lister: async () => { const e = new Error('autorisation expirée'); e.code = 'expire'; throw e; } };
  const absente = { canal: 'gmail', compte: 'perso', id: 'gmail:perso', disponible: () => false, lister: async () => [] };
  let b = await boiteUnifiee([sourceSimulee('perso'), panne, sourceDiscord()], {});
  check('Boîte unifiée : une source en panne n’empêche pas l’autre ; état par source ; Discord « bientôt »', b.messages.length === 2 && b.sources.find(s => s.compte === 'pro').code === 'expire' && b.sources.find(s => s.canal === 'discord').bientot, JSON.stringify(b.sources));
  b = await boiteUnifiee([sourceSimulee('perso'), sourceSimulee('pro'), absente], {});
  check('Boîte unifiée : perso + pro mêlés, du plus récent au plus ancien, non lus comptés', b.messages.length === 4 && b.messages.every((m, i, l) => !i || l[i - 1].date >= m.date) && new Set(b.messages.map(m => m.compte)).size === 2 && b.non_lus === 2, JSON.stringify(b.messages.map(m => [m.compte, m.date])));
  check('Compte pas connecté : signalé « non_connecte », sans erreur', (await boiteUnifiee([absente], {})).sources[0].code === 'non_connecte');
  check('Filtre par compte', (await boiteUnifiee([sourceSimulee('perso'), sourceSimulee('pro')], { compte: 'pro' })).messages.every(m => m.compte === 'pro'));
  const lu = await sourceSimulee('pro').lire('demo-r1');
  const prep = preparerReponse(lu, { texte: 'Jeudi me va.' });
  check('Réponse : « Répondre à » préféré à l’expéditeur, objet « Re: », texte puis citation', prep.destinataires === 'recrutement@entreprise-exemple.fr' && prep.objet === 'Re: Candidature : proposition d’entretien' && /^Jeudi me va\.\n\nLe .* a écrit :\n> Bonjour l’utilisateur,/.test(prep.texte), JSON.stringify(prep));
  check('Réponse : fil et Message-ID gardés pour rester dans la conversation', prep.reponse_a.fil === 'demo-tr1' && prep.reponse_a.message_id === '<demo-r1@entreprise-exemple.fr>' && prep.compte === 'pro');
  check('« Re: » jamais doublé ; citation facultative', preparerReponse({ ...lu, objet: 'RE: x' }, { texte: 'a', citer: false }).objet === 'RE: x' && preparerReponse(lu, { texte: 'a', citer: false }).texte === 'a');
  check('Réponse Discord refusée (plus tard)', /Discord/.test((() => { try { preparerReponse({ canal: 'discord' }); } catch (e) { return e.message; } })() || ''));
  check('reponseDeEnvoi : JSON illisible ou absent → null', reponseDeEnvoi({ reponse_a: '{x' }) === null && reponseDeEnvoi({}) === null && reponseDeEnvoi({ reponse_a: JSON.stringify(prep.reponse_a) }).fil === 'demo-tr1');
  check('Requête par défaut : boîte de réception récente sans promotions', /in:inbox/.test(REQUETE_DEFAUT) && /-category:promotions/.test(REQUETE_DEFAUT));
  check('Le module messagerie n’a aucune fonction d’envoi', !/envoyer\s*\(|messages\/send/.test(readFileSync(join(ROOT, 'server', 'messagerie.mjs'), 'utf8')) && !/envoyer\s*\(|messages\/send/.test(readFileSync(join(ROOT, 'server', 'messagerie-routes.mjs'), 'utf8')));

  // ================= 2. gmail.mjs : réponse dans le fil =================
  const g = createGmail({ dossier: join(dir, 'mod'), bases: BASES });
  g.enregistrerClient(JSON.stringify({ web: { client_id: 'id', client_secret: 's', redirect_uris: ['https://nas/oauth/google'] } }));
  const a1 = accepter(g.urlConnexion('pro', 'https://nas/oauth/google'), 'pro');
  await g.terminerConnexion({ code: a1.code, state: a1.state });
  const m1 = await sourceGmail(g, 'pro').lire('p1');
  check('Lecture : Répondre-à, Message-ID et References lus', m1.repondre_a === 'recrutement@entreprise.fr' && m1.message_id === '<p1@entreprise.fr>' && m1.references === '<p0@entreprise.fr>', JSON.stringify(m1));
  const l1 = await sourceGmail(g, 'pro').lister({});
  check('Liste Gmail : requête par défaut envoyée à Google, mail non lu et important', l1.length === 1 && l1[0].non_lu && l1[0].important && G.requetes.some(r => r.includes(encodeURIComponent('in:inbox').replace(/%20/g, '+')) || r.includes('in%3Ainbox')), G.requetes.slice(-3).join(' | '));
  const p1 = preparerReponse(m1, { texte: 'Jeudi.' });
  await g.brouillon('pro', { a: p1.destinataires, objet: p1.objet, texte: p1.texte, reponse: reponseDeEnvoi({ reponse_a: JSON.stringify(p1.reponse_a) }) });
  const br = G.brouillons.at(-1);
  check('Brouillon Gmail DANS le fil : threadId, In-Reply-To, References (ancêtres + message)', br.threadId === 'tp1' && /^In-Reply-To: <p1@entreprise\.fr>$/m.test(br.raw) && /^References: <p0@entreprise\.fr> <p1@entreprise\.fr>$/m.test(br.raw) && G.envoyes.length === 0, br.raw.slice(0, 400));
  await g.brouillon('pro', { a: 'x@y.fr', objet: 'Nouveau', texte: 't' });
  check('Mail neuf : ni fil ni en-têtes de réponse (comportement d’avant inchangé)', G.brouillons.at(-1).threadId === null && !/In-Reply-To/.test(G.brouillons.at(-1).raw));
  await g.brouillon('pro', { a: 'x@y.fr', objet: 'Inj', texte: 't', reponse: { message_id: '<a@b>\r\nBcc: espion@x.fr', fil: 't' } });
  check('Pas d’injection d’en-tête par un Message-ID piégé', !/^Bcc:/m.test(G.brouillons.at(-1).raw), G.brouillons.at(-1).raw.slice(0, 300));

  // ================= 2 bis. Jetons du mode Test (7 jours), dates simulées =================
  const T0 = Date.parse('2026-11-20T09:00:00Z'), H = 36e5;
  const tj = { refresh_token: 'r', connecte_le: new Date(T0).toISOString() };
  let ec = echeanceJeton(tj, { maintenant: T0 + 5 * 24 * H });
  check('Échéance : connexion + 7 jours, pas d’alerte à J+5', ec.expire_le === '2026-11-27T09:00:00.000Z' && !ec.alerte && !ec.depasse && ec.restant_h === 48, JSON.stringify(ec));
  ec = echeanceJeton(tj, { maintenant: T0 + (7 * 24 - 23) * H });
  check('Échéance : alerte dans les 24 dernières heures (23 h restantes)', ec.alerte && !ec.depasse && ec.restant_h === 23, JSON.stringify(ec));
  ec = echeanceJeton(tj, { maintenant: T0 + 7 * 24 * H + 1 });
  check('Échéance : dépassée → plus d’alerte, « dépassé »', !ec.alerte && ec.depasse);
  check('Client publié (durée 0) ou compte non connecté : pas d’échéance', echeanceJeton(tj, { jours: 0 }) === null && echeanceJeton({}, {}) === null);
  let horloge = Date.now();
  const gt = createGmail({ dossier: join(dir, 'mod'), bases: BASES, maintenant: () => horloge });
  let cp = gt.etat().comptes.find(c => c.compte === 'pro');
  check('etat() : échéance du compte connecté, sans alerte juste après la connexion', cp.connecte && cp.echeance && !cp.echeance.alerte && !cp.expire, JSON.stringify(cp));
  horloge = Date.now() + 160 * H;
  cp = gt.etat().comptes.find(c => c.compte === 'pro');
  check('etat() à J+6 h16 (simulé) : alerte avec la date d’expiration', cp.echeance.alerte && !cp.expire && cp.echeance.restant_h > 0 && cp.echeance.restant_h <= 24, JSON.stringify(cp.echeance));
  const nReq = G.requetes.length;
  horloge = Date.now() + 170 * H;
  cp = gt.etat().comptes.find(c => c.compte === 'pro');
  const bx = await boiteUnifiee([sourceGmail(gt, 'pro')], {});
  check('Échéance passée : compte « expiré », boîte vide avec un état clair « déconnecté, reconnecte-toi », sans appel à Google', cp.expire && bx.messages.length === 0 && bx.sources[0].code === 'expire' && /déconnecté.*reconnecte-toi/.test(bx.sources[0].erreur) && G.requetes.length === nReq, JSON.stringify(bx.sources));

  // ================= 3. Serveur complet =================
  G.envoyes = []; G.brouillons = [];
  const PORT = '7867', B = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-messagerie', sd = join(dir, 'serveur');
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: sd, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0', JACQUARD_GMAIL_DIR: join(sd, 'google'), JACQUARD_TEST_GOOGLE: FG }, stdio: ['ignore', 'ignore', 'pipe'] });
  let journal = ''; srv.stderr.on('data', c => journal += c);
  await attendreServeur(B + '/api/login/etat');
  let cookie = '';
  const f = async (p, { method = 'GET', body, sansCookie = false } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie && !sansCookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc && !sansCookie) cookie = sc.split(';')[0]; const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { texte: t }; } if (j && typeof j === 'object' && !Array.isArray(j)) j._code = r.status; return j; };
  const agent = async (action, body, th, projet = 'jacquard', chemin = `/api/agent/${action}`) => { const r = await fetch(`${B}${chemin}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN, 'x-jacquard-client': '1' }, body: JSON.stringify({ ...body, _project: projet, _thread: th }) }); const j = await r.json().catch(() => ({})); j._code = r.status; return j; };
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Courrier', rediger: false } })).project;
  const fil = (await f('/api/projects/' + pr.id)).coordinateur;

  for (const nom of ['Perso', 'Pro']) await f('/api/mail/comptes', { method: 'POST', body: { nom } }); // deux comptes ajoutés, pas encore connectés
  let r = await f('/api/messagerie');
  check('Vue sans compte : perso et pro « pas connecté », Discord « bientôt », aucune erreur', r._code === 200 && r.messages.length === 0 && r.sources.filter(s => s.code === 'non_connecte').length === 2 && r.sources.some(s => s.bientot), JSON.stringify(r));
  r = await f('/api/messagerie?demo=1');
  check('Démonstration : mails simulés perso + pro, marqués « demo »', r.demo && r.messages.length === 4 && r.sources.every(s => s.bientot || s.simulee), JSON.stringify(r.sources));
  r = await f('/api/messagerie/pro/demo-r1?demo=1');
  check('Démonstration : lecture d’un mail simulé', r.texte?.includes('entretien') && r.demo, JSON.stringify(r));
  r = await f('/api/messagerie/brouillon?demo=1', { method: 'POST', body: { compte: 'pro', id: 'demo-r1', texte: 'x', demo: true } });
  check('Démonstration : aucun brouillon créé', r._code === 400 && /démonstration/.test(r.error));

  // Connexion des deux comptes (client Web + retour OAuth), comme dans Réglages › Messagerie.
  const retour = `${B}/oauth/google`;
  await f('/api/mail/client', { method: 'POST', body: { json: JSON.stringify({ web: { client_id: 'id', client_secret: 's', redirect_uris: [retour] } }) } });
  for (const cpt of ['perso', 'pro']) { const c = await f(`/api/mail/${cpt}/connexion`, { method: 'POST' }); const ac = accepter(c.url, cpt); await fetch(`${retour}?code=${ac.code}&state=${encodeURIComponent(ac.state)}`); }
  r = await f('/api/messagerie');
  check('Vue : mails perso ET pro dans une seule liste, triés par date', r.messages.length === 2 && r.messages[0].compte === 'perso' && r.messages[1].compte === 'pro' && r.sources.filter(s => s.ok).length === 2, JSON.stringify(r.messages.map(m => [m.compte, m.date])));
  r = await f('/api/messagerie?compte=pro');
  check('Vue : filtre pro', r.messages.length === 1 && r.messages[0].id === 'p1');
  r = await f('/api/messagerie/pro/p1');
  check('Vue : mail lu en entier (texte, Répondre-à)', r.texte?.includes('mardi ou jeudi') && r.repondre_a === 'recrutement@entreprise.fr', JSON.stringify(r));

  // Brouillon préparé par l’utilisateur dans la vue → carte « envoi » en attente, RIEN ne part.
  const nDem0 = (await f('/api/demandes')).filter(d => d.statut === 'ouverte' && d.type === 'envoi').length;
  r = await f('/api/messagerie/brouillon', { method: 'POST', body: { compte: 'pro', id: 'p1', texte: 'Jeudi me convient.' } });
  const e1 = r.envoi;
  await sleep(200);
  check('Brouillon de l’utilisateur : ligne « envois » en attente, destinataire = Répondre-à, Re:, fil gardé', r.ok && e1.statut === 'en_attente' && e1.destinataires === 'recrutement@entreprise.fr' && e1.objet === 'Re: Entretien' && JSON.parse(e1.reponse_a).fil === 'tp1' && e1.compte === 'pro', JSON.stringify(r));
  check('Rien n’est parti, rien dans Gmail non plus', G.envoyes.length === 0 && G.brouillons.length === 0);
  check('Carte « Message à valider » dans « En attente de toi »', (await f('/api/demandes')).filter(d => d.statut === 'ouverte' && d.type === 'envoi').length === nDem0 + 1);
  r = await f('/api/messagerie');
  check('Vue : le brouillon est rattaché au mail (reponse_a)', r.brouillons.some(x => x.id === e1.id && x.reponse_a?.id === 'p1' && x.statut === 'en_attente'), JSON.stringify(r.brouillons));

  // Agent : il ne peut ni lire la vue, ni décider d'un envoi ; il ne peut que PROPOSER (proposer_envoi + reponse_a).
  r = await fetch(`${B}/api/messagerie`, { headers: { 'x-jacquard-token': TOKEN } }); check('Agent sans session : /api/messagerie refusé (401)', r.status === 401, r.status);
  r = await fetch(`${B}/api/envois/${e1.id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN, 'x-jacquard-client': '1' }, body: JSON.stringify({ decision: 'envoyer' }) });
  check('Agent sans session : décision « envoyer » refusée (401), rien ne part', r.status === 401 && G.envoyes.length === 0, r.status);
  for (const a of ['envoyer', 'envoyer_mail', 'messagerie/envoyer', 'send']) { const x = await agent(a, { id: e1.id }, fil.id, pr.id); if (x._code === 200 || G.envoyes.length) { check(`Aucune action agent « ${a} » ne peut envoyer`, false, JSON.stringify(x)); } }
  check('Aucune action agent nommée « envoyer… » n’envoie (4 essais)', G.envoyes.length === 0);
  await f(`/api/projects/${pr.id}`, { method: 'PATCH', body: { connecteurs_off: ['mail'] } });
  r = await agent('proposer_envoi', { canal: 'gmail', compte: 'pro', reponse_a: 'p1', texte: 'Bonjour Claire, jeudi 10 h ?' }, fil.id, pr.id);
  check('Connecteur mail désactivé sur le projet : réponse refusée', r._code === 403 && r.connecteur === 'desactive', JSON.stringify(r));
  await f(`/api/projects/${pr.id}`, { method: 'PATCH', body: { connecteurs_off: [] } });
  r = await agent('proposer_envoi', { canal: 'gmail', compte: 'pro', reponse_a: 'p1', texte: 'Bonjour Claire, jeudi 10 h ?' }, fil.id, pr.id);
  const env = (await f('/api/envois')).find(x => x.id === r.id);
  check('Agent : proposer_envoi + reponse_a → destinataire, Re:, fil et citation repris ; en attente', r.ok && env?.statut === 'en_attente' && env.destinataires === 'recrutement@entreprise.fr' && env.objet === 'Re: Entretien' && /^Bonjour Claire, jeudi 10 h \?\n\nLe .*a écrit :\n> Bonjour l’utilisateur,/.test(env.texte) && JSON.parse(env.reponse_a).message_id === '<p1@entreprise.fr>', JSON.stringify(env));
  check('Toujours rien d’envoyé après la proposition de l’agent', G.envoyes.length === 0);
  r = await agent('proposer_envoi', { canal: 'gmail', compte: 'pro', reponse_a: 'inexistant', texte: 'x' }, fil.id, pr.id);
  check('Agent : mail d’origine introuvable → erreur claire, aucune carte', r._code >= 400 && !r.ok, JSON.stringify(r));

  // Le clic de l’utilisateur : le seul envoi, dans le fil, depuis la bonne boîte. Garde (29/11) : avec l'empreinte de la carte affichée.
  check('Garde : empreinte notée à la création (brouillon de l’utilisateur et proposition de l’agent)', /^[0-9a-f]{32}$/.test(e1.empreinte || '') && /^[0-9a-f]{32}$/.test(env.empreinte || ''), JSON.stringify({ e1: e1.empreinte, env: env.empreinte }));
  r = await f(`/api/envois/${env.id}`, { method: 'POST', body: { decision: 'envoyer' } });
  check('Garde : « Envoyer » sans l’empreinte de la carte affichée → 409, rien ne part', r._code === 409 && G.envoyes.length === 0, JSON.stringify(r));
  r = await f(`/api/envois/${env.id}`, { method: 'POST', body: { decision: 'envoyer', empreinte: env.empreinte } });
  const s1 = G.envoyes[0];
  check('Clic « Envoyer » de l’utilisateur : 1 envoi, boîte pro, dans le fil (threadId + In-Reply-To + References)', r.statut === 'envoye' && G.envoyes.length === 1 && s1.compte === 'pro' && s1.threadId === 'tp1' && /^In-Reply-To: <p1@entreprise\.fr>$/m.test(s1.raw) && /^References: <p0@entreprise\.fr> <p1@entreprise\.fr>$/m.test(s1.raw) && /^To: recrutement@entreprise\.fr$/m.test(s1.raw), JSON.stringify(r) + (s1?.raw || '').slice(0, 300));
  r = await f(`/api/envois/${e1.id}`, { method: 'POST', body: { decision: 'brouillon' } });
  check('« Mettre dans Gmail » : brouillon Gmail dans le fil, rien de plus envoyé', r.statut === 'brouillon' && G.brouillons.at(-1)?.threadId === 'tp1' && G.envoyes.length === 1, JSON.stringify(r));
  r = await f(`/api/envois/${env.id}`, { method: 'POST', body: { decision: 'envoyer', empreinte: env.empreinte } });
  check('Double clic : déjà décidé, pas de second envoi', r._code === 409 && G.envoyes.length === 1);
  if (ko) console.log(journal.slice(-1500));

  // ================= 3 bis. Expiration du mode Test vue par l'interface (horloge du serveur avancée) =================
  const relancer = async h => { srv.kill(); await sleep(800); srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: sd, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0', JACQUARD_GMAIL_DIR: join(sd, 'google'), JACQUARD_TEST_GOOGLE: FG, JACQUARD_TEST_DECALAGE_H: String(h) }, stdio: ['ignore', 'ignore', 'pipe'] }); srv.stderr.on('data', c => journal += c); await attendreServeur(B + '/api/login/etat'); await sleep(3800); };
  await relancer(160);
  r = await f('/api/mail');
  const ep = r.comptes?.find(c => c.compte === 'pro');
  check('J+6 h16 simulé : Réglages › Messagerie montre l’échéance (date) et l’alerte', ep?.echeance?.alerte && /^\d{4}-\d\d-\d\dT/.test(ep.echeance.expire_le) && !ep.expire, JSON.stringify(ep));
  r = await f('/api/messagerie');
  check('J+6 h16 simulé : la vue reçoit l’alerte par compte, les mails restent lisibles', r.messages.length === 2 && r.sources.filter(s => s.echeance?.alerte).length === 2, JSON.stringify(r.sources));
  let dem = (await f('/api/demandes')).filter(d => d.statut === 'ouverte' && /^Reconnecter le compte Google « pro » avant /.test(d.titre));
  check('Carte « Reconnecter le compte Google « pro » avant <jour, heure> » dans « En attente de toi », une seule', dem.length === 1 && /\d{2}:\d{2}/.test(dem[0].titre), JSON.stringify(dem.map(d => d.titre)));
  const c2 = await f('/api/mail/pro/connexion', { method: 'POST' });
  check('Bouton « Reconnecter » : même flux OAuth, pour le bon compte', /^http/.test(c2.url || '') && new URL(c2.url).searchParams.get('state').startsWith('pro.'), JSON.stringify(c2));
  const ac2 = accepter(c2.url, 'pro'); await fetch(`${retour}?code=${ac2.code}&state=${encodeURIComponent(ac2.state)}`);
  dem = (await f('/api/demandes')).filter(d => d.statut === 'ouverte' && /^Reconnecter le compte Google « pro » avant /.test(d.titre));
  check('Reconnecté : la carte d’alerte du compte pro se coche toute seule', dem.length === 0);
  await relancer(24 * 8);
  const nGl = G.requetes.length;
  r = await f('/api/messagerie');
  check('Échéance passée (J+8 simulé) : « déconnecté, reconnecte-toi » par compte, aucune erreur, aucun appel à Google', r._code === 200 && r.messages.length === 0 && r.sources.filter(s => s.code === 'expire' && /reconnecte-toi/.test(s.erreur)).length === 2 && G.requetes.length === nGl, JSON.stringify(r.sources));
  check('Échéance passée : carte « autorisation expirée » (une par compte)', (await f('/api/demandes')).filter(d => d.statut === 'ouverte' && /^Reconnecter le compte Google « (perso|pro) » \(autorisation expirée\)$/.test(d.titre)).length === 2);

  // ================= 4. Outils MCP : la réponse passe par proposer_envoi, aucun outil d'envoi =================
  const outils = role => new Promise(res => {
    const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_ROLE: role, JACQUARD_URL: B, JACQUARD_OUTILS_COMPLETS: '1' } });
    let o = ''; p.stdout.on('data', x => { o += x; if (o.includes('\n')) { try { res(JSON.parse(o.split('\n')[0]).result.tools); } catch { res([]); } p.kill(); } });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n');
  });
  const tf = await outils('fil');
  const pe = tf.find(t => t.name === 'proposer_envoi');
  check('proposer_envoi expose reponse_a et citer', !!pe?.inputSchema?.properties?.reponse_a && !!pe?.inputSchema?.properties?.citer);
  const cc = tf.find(t => t.name === 'chercher_conversations');
  check('chercher_conversations expose mode (auto, mots, sens, mixte)', JSON.stringify(cc?.inputSchema?.properties?.mode?.enum) === JSON.stringify(['auto', 'mots', 'sens', 'mixte']));
  const tous = (await Promise.all(['fil', 'patron', 'coordination', 'code', 'pilote'].map(outils))).flat().map(t => t.name);
  check('Aucun outil d’envoi pour aucun rôle', !tous.some(nm => /^(envoyer|send|repondre_mail|envoi_mail)/.test(nm)));
} finally {
  srv?.kill(); fauxGoogle.close(); await sleep(500);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(`\ntest-messagerie : ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
