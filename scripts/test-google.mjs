// Gmail et Agenda par l'API Google de Jacquard (29/11), SANS réseau : faux serveur Google local.
// 1) module server/gmail.mjs : jetons chiffrés, connexion OAuth (state à usage unique, adresse de retour), lecture,
//    brouillon, agenda, expiration ; 2) serveur complet : outils des agents, carte unique quand un compte manque,
//    connexion par l'adresse de retour, événement créé seulement après validation, envoi seulement au clic ;
// 3) outils Google présents pour tous les rôles concernés dans le serveur MCP « jacquard » (Claude ET Gemini/Antigravity).
import { attendreServeur } from './lib-test-serveur.mjs';
process.env.JACQUARD_GOOGLE_PORTEES = 'minimales'; // portées minimales (Gmail + Agenda) : celles que ce test vérifie
import { createGmail, verifierDestinataires, SCOPES_MINIMALES as SCOPES } from '../server/gmail.mjs';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-google-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };

// ---------- Faux serveur Google ----------
const G = { envoyes: [], brouillons: [], evenements: [], codes: new Map(), refusRefresh: false, refus401: false, sansAgenda: false, requetes: [] };
const fauxGoogle = http.createServer((req, res) => {
  let d = ''; req.on('data', c => d += c); req.on('end', () => {
    const u = new URL(req.url, 'http://x'); G.requetes.push(`${req.method} ${u.pathname}`);
    const rep = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (u.pathname === '/token') {
      const p = new URLSearchParams(d);
      if (p.get('grant_type') === 'authorization_code') {
        const c = G.codes.get(p.get('code'));
        if (!c || c.redirect !== p.get('redirect_uri') || !p.get('code_verifier')) return rep(400, { error: 'invalid_grant' });
        return rep(200, { access_token: `acces-${c.compte}`, refresh_token: `RAFRAICHIR-SECRET-${c.compte}`, expires_in: 3600, scope: G.sansAgenda ? SCOPES.filter(s => !/calendar/.test(s)).join(' ') : SCOPES.join(' ') });
      }
      if (G.refusRefresh) return rep(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
      return rep(200, { access_token: 'acces-neuf', expires_in: 3600 });
    }
    if (!/^Bearer acces-/.test(req.headers.authorization || '')) return rep(401, { error: { message: 'pas de jeton' } });
    if (G.refus401) return rep(401, { error: { message: 'Invalid Credentials' } });
    const corps = d ? JSON.parse(d) : {};
    if (u.pathname.endsWith('/profile')) return rep(200, { emailAddress: req.headers.authorization.includes('pro') ? 'proprio.pro@example.org' : 'proprio@example.org' });
    if (u.pathname.endsWith('/gmail/v1/users/me/messages') && req.method === 'GET') return rep(200, { messages: [{ id: 'm1' }] });
    if (u.pathname.endsWith('/gmail/v1/users/me/messages/m1')) return rep(200, { id: 'm1', threadId: 't1', snippet: 'Votre candidature', payload: { headers: [{ name: 'From', value: 'rh@entreprise.fr' }, { name: 'Subject', value: 'Candidature' }], mimeType: 'text/plain', body: { data: Buffer.from('Bonjour l’utilisateur').toString('base64url') } } });
    if (u.pathname.endsWith('/drafts') && req.method === 'POST') { G.brouillons.push(Buffer.from(corps.message.raw, 'base64url').toString('utf8')); return rep(200, { id: `d${G.brouillons.length}`, message: { id: 'x' } }); }
    if (u.pathname.endsWith('/messages/send') && req.method === 'POST') { G.envoyes.push(Buffer.from(corps.raw, 'base64url').toString('utf8')); return rep(200, { id: `s${G.envoyes.length}` }); }
    if (u.pathname === '/calendar/v3/calendars/primary/events' && req.method === 'GET') return rep(200, { items: [{ id: 'e1', summary: 'Entretien', start: { dateTime: '2026-12-02T10:00:00+01:00' }, end: { dateTime: '2026-12-02T11:00:00+01:00' }, location: 'Toulouse' }] });
    if (u.pathname === '/calendar/v3/calendars/primary/events' && req.method === 'POST') {
      if (G.sansAgenda) return rep(403, { error: { message: 'Request had insufficient authentication scopes.', status: 'PERMISSION_DENIED' } });
      G.evenements.push({ ...corps, sendUpdates: u.searchParams.get('sendUpdates') }); return rep(200, { id: `ev${G.evenements.length}`, htmlLink: 'https://calendar.google.com/x' });
    }
    rep(404, { error: { message: `inconnu ${u.pathname}` } });
  });
});
await new Promise(r => fauxGoogle.listen(0, '127.0.0.1', r));
const FG = `http://127.0.0.1:${fauxGoogle.address().port}`;
const BASES = { auth: `${FG}/auth`, token: `${FG}/token`, gmail: `${FG}/gmail/v1/users/me`, agenda: `${FG}/calendar/v3` };
// « Google » : l’utilisateur accepte → un code lié au compte et à l'adresse de retour demandée.
const accepter = (url, compte) => { const u = new URL(url); const code = `code-${Math.random().toString(36).slice(2)}`; G.codes.set(code, { compte, redirect: u.searchParams.get('redirect_uri') }); return { code, state: u.searchParams.get('state'), redirect: u.searchParams.get('redirect_uri'), scope: u.searchParams.get('scope') }; };

let srv = null;
try {
  // ================= 1. Module =================
  const md = join(dir, 'module');
  const g = createGmail({ dossier: md, bases: BASES });
  let e = await g.chercher('perso', '').catch(x => x);
  check('Sans client OAuth : erreur codée « client_absent » (pas de silence)', e?.code === 'client_absent', e?.message);
  g.enregistrerClient(JSON.stringify({ web: { client_id: 'id-test', client_secret: 'SECRET-CLIENT', redirect_uris: ['https://nas.example.ts.net:8444/oauth/google'] } }));
  check('Client « Application Web » enregistré', g.etat().client && g.etat().type_client === 'web');
  check('Adresse de retour absente du client : refus clair', /adresse de retour/.test((() => { try { g.urlConnexion('pro', 'https://autre/oauth/google'); } catch (x) { return x.message; } })() || ''));
  const url = g.urlConnexion('pro', 'https://nas.example.ts.net:8444/oauth/google');
  const a1 = accepter(url, 'pro');
  check('Portées minimales demandées (gmail.readonly, gmail.compose, calendar.events), accès durable, PKCE', a1.scope === SCOPES.join(' ') && /access_type=offline/.test(url) && /code_challenge_method=S256/.test(url));
  check('Faux « state » : refusé', /inconnu/.test((await g.terminerConnexion({ code: a1.code, state: 'pro.faux' }).catch(x => x)).message));
  const r1 = await g.terminerConnexion({ code: a1.code, state: a1.state });
  check('Connexion du compte pro : adresse lue', r1.adresse === 'proprio.pro@example.org' && g.etat().comptes.find(c => c.compte === 'pro').connecte);
  check('« state » à usage unique', /inconnu/.test((await g.terminerConnexion({ code: a1.code, state: a1.state }).catch(x => x)).message));
  const disque = readdirSync(md).map(n => readFileSync(join(md, n), 'utf8')).join('\n');
  check('Jetons et client chiffrés sur le disque (ni refresh_token ni secret en clair)', !disque.includes('RAFRAICHIR-SECRET') && !disque.includes('SECRET-CLIENT') && readdirSync(md).includes('pro.chiffre'), readdirSync(md).join(','));
  check('L’état rendu à l’interface ne contient aucun jeton', !JSON.stringify(g.etat()).includes('RAFRAICHIR') && !JSON.stringify(g.etat()).includes('acces-'));
  const l = await g.chercher('pro', 'from:rh');
  check('Recherche de mails (compte pro)', l.length === 1 && l[0].objet === 'Candidature');
  check('Lecture d’un mail', (await g.lire('pro', 'm1')).texte === 'Bonjour l’utilisateur');
  await g.brouillon('pro', { a: 'rh@entreprise.fr\r\nBcc: espion@x.org', objet: 'Re: Candidature', texte: 'Merci' });
  check('Brouillon créé, sans injection d’en-tête (Bcc glissé dans « à »)', G.brouillons.length === 1 && !/^Bcc:/m.test(G.brouillons[0]) && /^To: rh@entreprise\.fr Bcc/m.test(G.brouillons[0]) && /^From: proprio\.pro@example\.org/m.test(G.brouillons[0]));
  const evs = await g.evenements('pro', { debut: '2026-12-01', fin: '2026-12-08' });
  check('Lecture de l’agenda', evs.length === 1 && evs[0].titre === 'Entretien' && evs[0].lieu === 'Toulouse');
  check('Événement mal formé : refusé avant toute carte', /debut/.test((() => { try { g.normaliserEvenement({ titre: 'x', debut: 'demain' }); } catch (x) { return x.message; } })() || ''));
  await g.creerEvenement('pro', { titre: 'Entretien', debut: '2026-12-03T14:00:00+01:00' });
  check('Création d’événement : sans invités, sendUpdates=none, fin = +1 h', G.evenements.length === 1 && !G.evenements[0].attendees && G.evenements[0].sendUpdates === 'none' && G.evenements[0].end.dateTime === '2026-12-03T14:00:00.000Z');
  // Expiration : jeton d'accès refusé puis rafraîchissement refusé (invalid_grant).
  G.refus401 = true; G.refusRefresh = true;
  e = await g.chercher('pro', '').catch(x => x);
  check('Autorisation expirée : erreur codée « expire », visible dans l’état', e?.code === 'expire' && g.etat().comptes.find(c => c.compte === 'pro').expire, e?.message);
  G.refus401 = false; G.refusRefresh = false;
  check('Compte perso non connecté : erreur codée « non_connecte »', (await g.chercher('perso', '').catch(x => x))?.code === 'non_connecte');
  check('Destinataires : un nom sans adresse est refusé', /Papa/.test((() => { try { verifierDestinataires('Papa, a@b.fr'); } catch (x) { return x.message; } })() || ''));
  check('Destinataires : adresses et « Nom <adresse> » acceptés', verifierDestinataires('Papa <papa@example.fr>; a@b.fr').length === 2);
  // Ancien format en clair (25/11) : repris, chiffré, ancien fichier retiré.
  const vieux = join(dir, 'vieux', 'gmail'); mkdirSync(vieux, { recursive: true });
  writeFileSync(join(vieux, 'perso.json'), JSON.stringify({ refresh_token: 'VIEUX-JETON', adresse: 'm@example.org' }));
  const g2 = createGmail({ dossier: join(dir, 'vieux', 'google'), bases: BASES });
  check('Ancien jeton en clair repris et chiffré', g2.existe('perso') && !existsSync(join(vieux, 'perso.json')) && !readFileSync(join(dir, 'vieux', 'google', 'perso.chiffre'), 'utf8').includes('VIEUX-JETON'));

  // ================= 2. Serveur complet =================
  G.envoyes = []; G.brouillons = []; G.evenements = [];
  const PORT = '7861', B = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-google', sd = join(dir, 'serveur');
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: sd, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0', JACQUARD_GMAIL_DIR: join(sd, 'google'), JACQUARD_TEST_GOOGLE: FG }, stdio: ['ignore', 'ignore', 'pipe'] });
  let journal = ''; srv.stderr.on('data', c => journal += c);
  await attendreServeur(B + '/api/login/etat');
  let cookie = '';
  const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { texte: t }; } if (j && typeof j === 'object' && !Array.isArray(j)) j._code = r.status; return j; };
  const agent = async (action, body, th, projet = 'jacquard') => { const r = await fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ ...body, _project: projet, _thread: th }) }); const j = await r.json().catch(() => ({})); j._code = r.status; return j; };
  const ouvertes = async () => (await f('/api/demandes')).filter(d => d.statut === 'ouverte');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const coord = (await f('/api/projects/jacquard')).coordinateur;
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Candidatures', rediger: false } })).project;
  const fil = (await f('/api/projects/' + pr.id)).coordinateur;

  let r = await agent('mails', { compte: 'pro', requete: '' }, fil.id, pr.id);
  check('Connecteur non activé pour le projet : refus clair', r._code === 403 && /Connecteurs/.test(r.error), JSON.stringify(r));
  await f(`/api/projects/${pr.id}`, { method: 'PATCH', body: { connecteurs: ['gmail', 'agenda'] } });
  const n0 = (await ouvertes()).length;
  r = await agent('mails', { compte: 'pro' }, fil.id, pr.id);
  check('Sans client Google : message clair à l’agent + carte « En attente de toi »', r._code === 409 && r.google === 'client_absent' && /^Q\d+$/.test(r.demande) && /N'essaie pas un autre moyen/.test(r.error), JSON.stringify(r));
  const r2 = await agent('agenda', { compte: 'perso' }, fil.id, pr.id);
  const r3 = await agent('proposer_evenement', { titre: 'RDV', debut: '2026-12-05' }, fil.id, pr.id);
  const cartes = (await ouvertes()).filter(d => /client Google/.test(d.titre));
  check('Pas de doublon : une seule carte pour le client Google, quel que soit l’outil ou le fil', cartes.length === 1 && r3.demande === r.demande && (await ouvertes()).length === n0 + 1, JSON.stringify({ r2, r3, cartes: cartes.map(c => c.titre) }));

  // l’utilisateur enregistre le client puis connecte le compte pro : Google le ramène sur l'adresse de retour de Jacquard.
  const retour = `${B}/oauth/google`;
  let c = await f('/api/mail/client', { method: 'POST', body: { json: JSON.stringify({ web: { client_id: 'id', client_secret: 's', redirect_uris: [retour] } }) } });
  const et = await f('/api/mail');
  check('Réglages : client « Application Web » enregistré, adresse de retour affichée', et.client && et.type_client === 'web' && et.adresse_retour === retour, JSON.stringify(et));
  c = await f('/api/mail/pro/connexion', { method: 'POST' });
  const ac = accepter(c.url, 'pro');
  check('Connexion : redirection OAuth vers l’adresse de retour de Jacquard', ac.redirect === retour, c.url);
  const page = await fetch(`${retour}?code=${ac.code}&state=${encodeURIComponent(ac.state)}`).then(x => x.text());
  check('Retour de Google sans cookie (page publique protégée par le state) : compte connecté', /Compte Google connecté/.test(page) && /proprio\.pro@example\.org/.test(page), page.slice(0, 300));
  check('Faux retour (state inconnu) : refusé', /impossible/.test(await fetch(`${retour}?code=x&state=pro.faux`).then(x => x.text())));
  check('La carte « client Google » se coche toute seule', !(await ouvertes()).some(d => /client Google/.test(d.titre)));

  r = await agent('mails', { compte: 'pro', requete: 'from:rh' }, fil.id, pr.id);
  check('Agent : recherche de mails pro', Array.isArray(r) && r[0]?.objet === 'Candidature', JSON.stringify(r));
  r = await agent('agenda', { compte: 'pro', debut: '2026-12-01', fin: '2026-12-08' }, fil.id, pr.id);
  check('Agent : lecture de l’agenda pro', Array.isArray(r) && r[0]?.titre === 'Entretien', JSON.stringify(r));
  await f('/api/mail/comptes', { method: 'POST', body: { nom: 'Perso' } }); // comptes libres : « perso » est ajouté, pas encore connecté
  r = await agent('mails', { compte: 'perso' }, fil.id, pr.id);
  await agent('mail', { compte: 'perso', id: 'm1' }, fil.id, pr.id);
  check('Compte perso pas connecté : une seule carte « Connecter le compte Google « perso » »', r._code === 409 && r.google === 'non_connecte' && (await ouvertes()).filter(d => /« perso »/.test(d.titre)).length === 1, JSON.stringify(r));
  r = await agent('brouillon_mail', { compte: 'pro', destinataires: 'Papa', texte: 'x' }, fil.id, pr.id);
  check('Brouillon vers un nom sans adresse : refusé', r._code === 400 && /Papa/.test(r.error));
  r = await agent('brouillon_mail', { compte: 'pro', destinataires: 'rh@entreprise.fr', objet: 'Relance', texte: 'Bonjour' }, fil.id, pr.id);
  check('Agent : brouillon créé, rien d’envoyé', r.ok && G.brouillons.length === 1 && G.envoyes.length === 0, JSON.stringify(r));

  // Événement : carte d'accord, création seulement après validation.
  r = await agent('proposer_evenement', { compte: 'pro', titre: 'Entretien Michelin', debut: '2026-12-04T10:00:00+01:00', lieu: 'Clermont-Ferrand' }, fil.id, pr.id);
  const qe = Number(String(r.demande || '').slice(1));
  check('Événement proposé : carte dans « En attente de toi », rien de créé', r.en_attente && qe > 0 && G.evenements.length === 0, JSON.stringify(r));
  const de = (await f('/api/demandes')).find(d => d.id === qe);
  check('La carte montre titre, date et lieu', /Entretien Michelin/.test(de?.titre) && /décembre/.test(de?.titre) && /Clermont-Ferrand/.test(de?.titre), de?.titre);
  await f(`/api/demandes/${qe}`, { method: 'POST', body: { decision: 'oui' } });
  for (let i = 0; i < 50 && !G.evenements.length; i++) await sleep(100);
  check('Validé par l’utilisateur : événement créé (sans invitation)', G.evenements.length === 1 && G.evenements[0].summary === 'Entretien Michelin' && G.evenements[0].sendUpdates === 'none');

  // Envoi : seulement au clic, destinataires vérifiés.
  r = await agent('proposer_envoi', { canal: 'gmail', compte: 'pro', destinataires: 'Madame RH', objet: 'Candidature', texte: 'Bonjour' }, fil.id, pr.id);
  await sleep(300);
  check('Message proposé : rien n’est parti', r.ok && G.envoyes.length === 0);
  // Empreinte du contenu affiché par la carte (29/11) : l'interface l'envoie avec le clic.
  const emp = async id => (await f('/api/envois')).find(x => x.id === id)?.empreinte;
  let v = await f(`/api/envois/${r.id}`, { method: 'POST', body: { decision: 'envoyer', empreinte: await emp(r.id) } });
  check('Clic « Envoyer » avec un destinataire sans adresse : bloqué, message clair', v._code === 400 && /Madame RH/.test(v.error) && G.envoyes.length === 0, JSON.stringify(v));
  const mod = await f(`/api/envois/${r.id}`, { method: 'POST', body: { decision: 'modifier', destinataires: 'rh@entreprise.fr' } });
  v = await f(`/api/envois/${r.id}`, { method: 'POST', body: { decision: 'envoyer', empreinte: mod.envoi?.empreinte } });
  check('Clic « Envoyer » de l’utilisateur : envoyé depuis le compte pro', v.statut === 'envoye' && G.envoyes.length === 1 && /^To: rh@entreprise\.fr/m.test(G.envoyes[0]), JSON.stringify(v));
  r = await agent('proposer_envoi', { canal: 'gmail', compte: 'pro', destinataires: 'rh@entreprise.fr', objet: 'Brouillon', texte: 'Texte' }, fil.id, pr.id);
  v = await f(`/api/envois/${r.id}`, { method: 'POST', body: { decision: 'brouillon' } });
  check('« Mettre en brouillon » passe par l’API Google de Jacquard (plus par Claude)', v.statut === 'brouillon' && G.brouillons.length === 2 && G.envoyes.length === 1, JSON.stringify(v));

  // Expiration côté serveur : carte « Reconnecter », pas de disparition silencieuse.
  G.refus401 = true; G.refusRefresh = true;
  r = await agent('mails', { compte: 'pro' }, fil.id, pr.id);
  check('Autorisation expirée : message clair + carte « Reconnecter »', r._code === 409 && r.google === 'expire' && (await ouvertes()).some(d => /Reconnecter le compte Google « pro »/.test(d.titre)), JSON.stringify(r));
  check('Réglages : le compte apparaît « expiré »', (await f('/api/mail')).comptes.find(x => x.compte === 'pro').expire === true);
  G.refus401 = false; G.refusRefresh = false;
  c = await f('/api/mail/pro/connexion', { method: 'POST' });
  const ac2 = accepter(c.url, 'pro');
  await fetch(`${retour}?code=${ac2.code}&state=${encodeURIComponent(ac2.state)}`);
  check('Reconnexion : carte « Reconnecter » cochée, compte de nouveau valide', !(await ouvertes()).some(d => /Reconnecter le compte Google « pro »/.test(d.titre)) && !(await f('/api/mail')).comptes.find(x => x.compte === 'pro').expire);
  check('Aucun envoi réel en dehors du clic (1 seul envoi au total)', G.envoyes.length === 1);
  if (ko) console.log(journal.slice(-1500));

  // ================= 3. Outils MCP pour tous les modèles =================
  const outils = role => new Promise(res => {
    const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_ROLE: role, JACQUARD_URL: B, JACQUARD_OUTILS_COMPLETS: '1' } }); // liste complète du rôle (lot 2 : sinon outils différés, appelables par utiliser_outil)
    let o = ''; p.stdout.on('data', x => { o += x; if (o.includes('\n')) { try { res(JSON.parse(o.split('\n')[0]).result.tools.map(t => t.name)); } catch { res([]); } p.kill(); } });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n');
  });
  for (const role of ['fil', 'pilote', 'pilote_code', 'code', 'patron']) {
    const t = await outils(role);
    check(`Rôle ${role} : chercher_mails, lire_mail, brouillon_mail, lire_agenda, proposer_evenement, proposer_envoi`, ['chercher_mails', 'lire_mail', 'brouillon_mail', 'lire_agenda', 'proposer_evenement', 'proposer_envoi'].every(n => t.includes(n)), t.filter(n => /mail|agenda|envoi|evenement/.test(n)).join(','));
  }
  const tc = await outils('coordination');
  check('Coordinateur : lecture (mails, agenda) et propositions, pas de brouillon direct', ['chercher_mails', 'lire_mail', 'lire_agenda', 'proposer_evenement', 'proposer_envoi'].every(n => tc.includes(n)) && !tc.includes('brouillon_mail'));
  check('Aucun outil d’envoi direct pour aucun rôle', !(await Promise.all(['fil', 'patron', 'coordination', 'code'].map(outils))).flat().some(n => /^(envoyer|send|creer_evenement)/.test(n)));
} finally {
  srv?.kill(); fauxGoogle.close(); await sleep(500);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(`\ntest-google : ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
