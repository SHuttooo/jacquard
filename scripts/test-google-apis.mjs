// Autres API Google (lot 5), SANS réseau : faux serveur Google local, jamais de vrai compte.
// 1) comptes libres + MIGRATION (jetons perso / pro existants repris sans reconnexion), ajout / renommage / retrait ;
// 2) droits incrémentaux (lecture par défaut, écriture à part, comptes déjà connectés intacts) ;
// 3) chaque outil de lecture (Drive + Docs / Sheets / Slides, Tâches, Contacts, YouTube) sur réponses simulées ;
// 4) toute ÉCRITURE = proposition validée par un clic ; un agent ne peut pas valider ; aucun outil d'écriture directe.
import { attendreServeur } from './lib-test-serveur.mjs';
// Droits incrémentaux testés avec les portées MINIMALES (Gmail + Agenda) ; depuis le 06/12, Jacquard demande aussi Drive, Docs,
// Sheets, Contacts et Tâches d'office (scripts/test-google-drive.mjs). Hérité par le serveur lancé plus bas.
process.env.JACQUARD_GOOGLE_PORTEES = 'minimales';
import { createGmail, SCOPES_MINIMALES as SCOPES } from '../server/gmail.mjs';
import { preparerProposition, niveauxAccordes, OUTILS_ECRITURE_EXTERIEURS } from '../server/google-apis.mjs';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-google-apis-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const GROS = 'x'.repeat(30000);

// ---------- Faux serveur Google ----------
const G = { codes: new Map(), gets: [], ecritures: [] };
const fauxGoogle = http.createServer((req, res) => {
  let d = ''; req.on('data', c => d += c); req.on('end', () => {
    const u = new URL(req.url, 'http://x'); const chemin = u.pathname, q = u.searchParams;
    const rep = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    const txt = t => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(t); };
    if (chemin === '/token') {
      const p = new URLSearchParams(d);
      if (p.get('grant_type') === 'authorization_code') { const c = G.codes.get(p.get('code')); if (!c) return rep(400, { error: 'invalid_grant' }); return rep(200, { access_token: `acces-${c.compte}`, refresh_token: `RAFRAICHIR-${c.compte}`, expires_in: 3600, scope: c.scope }); }
      return rep(200, { access_token: 'acces-neuf', expires_in: 3600 });
    }
    if (!/^Bearer acces-/.test(req.headers.authorization || '')) return rep(401, { error: { message: 'pas de jeton' } });
    let corps = {}; try { corps = d ? JSON.parse(d) : {}; } catch { corps = { brut: d }; }
    if (chemin.endsWith('/profile')) return rep(200, { emailAddress: `${(req.headers.authorization.match(/acces-([a-z0-9-]+)/) || [])[1] || 'x'}@example.org` });
    if (req.method !== 'GET') {
      G.ecritures.push({ m: req.method, chemin, q: Object.fromEntries(q), corps });
      if (/permissions$/.test(chemin)) return rep(200, { id: 'perm1' });
      if (chemin.endsWith('/upload/drive/v3/files')) return rep(200, { id: 'nouveau1', name: 'Notes.txt', webViewLink: 'https://drive.example/n1' });
      if (/drive\/v3\/files\//.test(chemin) || /upload\/drive/.test(chemin)) return rep(200, { id: 'f1' });
      if (/tasks\/v1\/lists\/.*\/tasks/.test(chemin)) return rep(200, { id: 't9', title: corps.title || 'Acheter du pain' });
      if (chemin.endsWith(':createContact')) return rep(200, { resourceName: 'people/c9' });
      if (chemin.endsWith(':updateContact')) return rep(200, { resourceName: 'people/c1' });
      if (/youtube\/v3/.test(chemin)) return rep(200, { id: 'y1' });
      return rep(404, { error: { message: `écriture inconnue ${chemin}` } });
    }
    G.gets.push(`${chemin}?${q}`);
    // Drive
    if (chemin === '/drive/v3/files') return rep(200, { files: [{ id: 'ficDoc1', name: 'Budget 2026', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-11-20T10:00:00Z', webViewLink: 'https://docs.example/d1', owners: [{ displayName: 'Moi' }] }, { id: 'ficSheet1', name: 'Suivi', mimeType: 'application/vnd.google-apps.spreadsheet' }] });
    const m = chemin.match(/^\/drive\/v3\/files\/([A-Za-z0-9_-]+)(\/export)?$/);
    if (m) {
      const FICHIERS = { ficDoc1: ['application/vnd.google-apps.document', 'Contenu du document Budget'], ficSheet1: ['application/vnd.google-apps.spreadsheet', 'a,b\n1,2'], ficSlides1: ['application/vnd.google-apps.presentation', 'Diapo 1 : titre'], ficTxt1: ['text/markdown', '# Notes'], ficPdf1: ['application/pdf', ''], ficGros1: ['application/vnd.google-apps.document', GROS], ficDossier1: ['application/vnd.google-apps.folder', ''] };
      const f = FICHIERS[m[1]]; if (!f) return rep(404, { error: { message: 'introuvable' } });
      if (m[2]) return txt(f[1]);
      if (q.get('alt') === 'media') return txt(f[1]);
      return rep(200, { id: m[1], name: `Fichier ${m[1]}`, mimeType: f[0], size: f[0].startsWith('application/vnd.google') ? undefined : '2048', webViewLink: `https://drive.example/${m[1]}` });
    }
    // Tâches
    if (chemin === '/tasks/v1/users/@me/lists') return rep(200, { items: [{ id: 'listeCourses1', title: 'Courses' }, { id: 'listeTravail1', title: 'Travail' }] });
    if (/\/tasks\/v1\/lists\/[^/]+\/tasks$/.test(chemin)) return rep(200, { items: [{ id: 'tache1', title: 'Appeler le garage', notes: 'avant vendredi', due: '2026-12-04T00:00:00.000Z', status: 'needsAction' }] });
    // Contacts
    if (chemin === '/people/v1/people:searchContacts') return rep(200, q.get('query') ? { results: [{ person: { resourceName: 'people/c1', names: [{ displayName: 'Claire Martin' }], emailAddresses: [{ value: 'claire@example.org' }], phoneNumbers: [{ value: '0600000000' }], organizations: [{ name: 'Exemple SA', title: 'RH' }] } }] } : {});
    if (chemin === '/people/v1/people/me/connections') return rep(200, { connections: [{ resourceName: 'people/c2', names: [{ displayName: 'Paul Durand' }] }] });
    if (chemin === '/people/v1/people/c1') return rep(200, { resourceName: 'people/c1', etag: 'E1', names: [{ displayName: 'Claire Martin' }], emailAddresses: [{ value: 'claire@example.org' }] });
    // YouTube
    if (chemin === '/youtube/v3/search') return rep(200, { items: [{ id: { videoId: 'vid12345' }, snippet: { title: 'Cours de robotique', channelTitle: 'Chaîne Exemple', publishedAt: '2026-10-01T00:00:00Z', description: 'Une vidéo' } }] });
    if (chemin === '/youtube/v3/videos') return rep(200, { items: [{ id: 'vid12345', snippet: { title: 'Cours de robotique', channelTitle: 'Chaîne Exemple', description: 'Description longue' }, contentDetails: { duration: 'PT12M' }, statistics: { viewCount: '1200', likeCount: '80', commentCount: '5' } }] });
    if (chemin === '/youtube/v3/commentThreads') return rep(200, { items: [{ snippet: { topLevelComment: { snippet: { authorDisplayName: 'Alice', textDisplay: 'Super vidéo', likeCount: 3 } } } }] });
    if (chemin === '/youtube/v3/playlists') return rep(200, { items: [{ id: 'PLabc12345', snippet: { title: 'À voir' }, contentDetails: { itemCount: 4 } }] });
    if (chemin === '/youtube/v3/playlistItems') return rep(200, { items: [{ snippet: { title: 'Cours de robotique', position: 0, videoOwnerChannelTitle: 'Chaîne Exemple', resourceId: { videoId: 'vid12345' } }, contentDetails: { videoId: 'vid12345' } }], pageInfo: { totalResults: 1 } });
    rep(404, { error: { message: `inconnu ${chemin}` } });
  });
});
await new Promise(r => fauxGoogle.listen(0, '127.0.0.1', r));
const FG = `http://127.0.0.1:${fauxGoogle.address().port}`;
const BASES = { auth: `${FG}/auth`, token: `${FG}/token`, gmail: `${FG}/gmail/v1/users/me`, agenda: `${FG}/calendar/v3`, drive: `${FG}/drive/v3`, upload: `${FG}/upload/drive/v3`, tasks: `${FG}/tasks/v1`, people: `${FG}/people/v1`, youtube: `${FG}/youtube/v3` };
// « Google » : l’utilisateur accepte exactement les portées demandées dans l'adresse.
const accepter = (url, compte) => { const u = new URL(url); const code = `code-${Math.random().toString(36).slice(2)}`; const scope = u.searchParams.get('scope'); G.codes.set(code, { compte, scope }); return { code, state: u.searchParams.get('state'), scope, redirect: u.searchParams.get('redirect_uri') }; };
const RETOUR = 'https://nas.example.ts.net:8444/oauth/google';
const CLIENT = JSON.stringify({ web: { client_id: 'id-test', client_secret: 'SECRET', redirect_uris: [RETOUR] } });
const connecter = async (g, compte, demandes = []) => { const a = accepter(g.urlConnexion(compte, RETOUR, { demandes }), compte); await g.terminerConnexion({ code: a.code, state: a.state }); return a; };
const erreur = async p => { try { await p; return null; } catch (e) { return e; } };

let srv = null;
try {
  // ================= 1. Comptes libres et migration =================
  const md = join(dir, 'mod');
  const g0 = createGmail({ dossier: md, bases: BASES });
  g0.enregistrerClient(CLIENT);
  check('Départ à vide : aucun compte codé en dur', g0.comptes().length === 0 && g0.etat().comptes.length === 0 && g0.parDefaut() === null);
  await connecter(g0, 'perso'); await connecter(g0, 'pro');
  // Simule la version précédente : seuls les jetons <id>.chiffre existent, ni registre ni noms.
  rmSync(join(md, 'comptes.json'), { force: true });
  const g1 = createGmail({ dossier: md, bases: BASES });
  const avant = readdirSync(md).filter(n => n.endsWith('.chiffre')).map(n => readFileSync(join(md, n), 'utf8'));
  check('MIGRATION : jetons perso et pro existants repris tels quels (sans reconnexion)', JSON.stringify(g1.comptes()) === '["perso","pro"]' && g1.etat().comptes.every(c => c.connecte) && g1.existe('perso') && g1.existe('pro'));
  check('Migration : noms affichés dérivés de l’identifiant, adresse lue du jeton', g1.liste().map(c => c.nom).join() === 'Perso,Pro' && g1.etat().comptes.find(c => c.compte === 'pro').adresse === 'pro@example.org');
  check('Migration : fichiers de jetons inchangés (octet pour octet)', JSON.stringify(readdirSync(md).filter(n => n.endsWith('.chiffre')).map(n => readFileSync(join(md, n), 'utf8'))) === JSON.stringify(avant));
  const l0 = await g1.chercher('pro', '').catch(x => x);
  check('Migration : le compte migré lit encore Gmail (même jeton)', Array.isArray(l0) || /inconnu|404/.test(l0?.message || ''), l0?.message);
  check('Migration : portées d’avant (Gmail, Agenda) gardées, aucun nouveau service accordé', g1.aAgenda('perso') && Object.values(g1.etat().comptes[0].services).every(s => !s.lecture && !s.ecriture));
  // Un jeton déposé par l'ancienne version PENDANT la mise à jour (connexion en cours) est repris au prochain appel.
  const ancien = createGmail({ dossier: join(dir, 'ancien'), bases: BASES }); ancien.enregistrerClient(CLIENT); await connecter(ancien, 'perso');
  const tard = createGmail({ dossier: join(dir, 'ancien'), bases: BASES });
  const g2 = createGmail({ dossier: join(dir, 'ancien'), bases: BASES });
  await connecter(g2, 'tardif');
  check('Jeton déposé plus tard par l’ancienne version : repris sans redémarrage', tard.comptes().includes('tardif') && tard.existe('tardif'), tard.comptes().join());
  // Ajout / renommage / retrait
  const a1 = g1.ajouterCompte({ nom: 'Travail  équipe' });
  check('Ajouter un compte : identifiant tiré du nom, nom affiché libre', a1.id === 'travail-equipe' && a1.nom === 'Travail équipe' && g1.comptes().includes('travail-equipe'));
  check('Compte ajouté mais pas encore connecté', !g1.etat().comptes.find(c => c.compte === 'travail-equipe').connecte);
  const a2 = g1.ajouterCompte({ nom: 'Travail équipe' });
  check('Même nom : identifiant unique (suffixe)', a2.id === 'travail-equipe-2');
  check('Identifiant explicite déjà pris ou réservé : refusé', /existe déjà/.test((await erreur(Promise.resolve().then(() => g1.ajouterCompte({ nom: 'x', id: 'perso' })))).message) && /identifiant/.test((await erreur(Promise.resolve().then(() => g1.ajouterCompte({ nom: 'x', id: 'client' })))).message));
  check('Fournisseur inconnu : refusé (structure prête pour d’autres)', /pas encore pris en charge/.test((await erreur(Promise.resolve().then(() => g1.ajouterCompte({ nom: 'x', fournisseur: 'autre' })))).message) && g1.liste().every(c => c.fournisseur === 'google'));
  check('Nom vide : refusé', /nom/.test((await erreur(Promise.resolve().then(() => g1.ajouterCompte({ nom: '  ' })))).message));
  g1.renommerCompte('pro', 'Boulot');
  check('Renommer : le nom change, l’identifiant et le jeton restent', g1.liste().find(c => c.id === 'pro').nom === 'Boulot' && g1.existe('pro'));
  check('Le registre ne contient ni adresse ni jeton', !/example\.org|RAFRAICHIR|acces-/.test(readFileSync(join(md, 'comptes.json'), 'utf8')));
  g1.retirerCompte('pro');
  check('Retirer : compte et jeton supprimés', !g1.comptes().includes('pro') && !existsSync(join(md, 'pro.chiffre')) && g1.existe('perso'));
  check('Retiré, il ne revient pas', !createGmail({ dossier: md, bases: BASES }).comptes().includes('pro'));
  check('Identifiant mal formé : refusé', /invalide/.test((await erreur(g1.chercher('../etc', ''))).message));

  // ================= 2. Droits incrémentaux =================
  const gi = createGmail({ dossier: join(dir, 'inc'), bases: BASES }); gi.enregistrerClient(CLIENT);
  let a = await connecter(gi, 'perso');
  check('Connexion simple : portées de base seulement (Gmail, Agenda), comme avant', a.scope === SCOPES.join(' '), a.scope);
  const e0 = await erreur(gi.driveChercher('perso', { requete: 'x' }));
  check('Service non accordé : erreur « portee » nommant le service, aucun appel à Google', e0?.code === 'portee' && e0.service === 'drive' && e0.niveau === 'lecture' && !G.gets.some(x => x.startsWith('/drive/')), e0?.message);
  a = await connecter(gi, 'perso', ['drive']);
  check('Drive en lecture : portée drive.readonly AJOUTÉE aux droits existants', a.scope.includes('auth/drive.readonly') && SCOPES.every(s => a.scope.includes(s)) && !/auth\/drive(\s|$)/.test(a.scope), a.scope);
  let sv = gi.etat().comptes[0].services;
  check('État : Drive lecture oui, écriture non ; autres services non', sv.drive.lecture && !sv.drive.ecriture && !sv.tasks.lecture && !sv.contacts.lecture && !sv.youtube.lecture && gi.aAgenda('perso'), JSON.stringify(sv));
  a = await connecter(gi, 'perso', ['tasks:ecriture', 'youtube']);
  sv = gi.etat().comptes[0].services;
  check('2e connexion : les droits déjà accordés sont redemandés avec (rien n’est perdu)', a.scope.includes('drive.readonly') && a.scope.includes('auth/tasks') && a.scope.includes('youtube.readonly') && sv.drive.lecture && sv.tasks.ecriture && sv.tasks.lecture && sv.youtube.lecture && !sv.youtube.ecriture, JSON.stringify(sv));
  check('Autorisation inconnue : refusée', /inconnue/.test((await erreur(Promise.resolve().then(() => gi.urlConnexion('perso', RETOUR, { demandes: ['gmail:ecriture'] })))).message));
  check('niveauxAccordes : une écriture couvre la lecture ; sans liste de portées, rien', niveauxAccordes('https://www.googleapis.com/auth/drive').drive.lecture && !niveauxAccordes(undefined).drive.lecture);
  // Connexion annulée : l'ancien jeton reste utilisable.
  const urlA = gi.urlConnexion('perso', RETOUR, { demandes: ['contacts'] });
  const eA = await erreur(gi.terminerConnexion({ code: null, state: new URL(urlA).searchParams.get('state'), error: 'access_denied' }));
  check('Connexion annulée chez Google : compte et droits intacts', /annulée/.test(eA?.message) && gi.existe('perso') && gi.etat().comptes[0].services.drive.lecture);

  // ================= 3. Outils de lecture (module) =================
  await connecter(gi, 'perso', ['drive', 'tasks', 'contacts', 'youtube']);
  let r = await gi.driveChercher('perso', { requete: "Bud'get", type: 'document', max: 5 });
  const qd = decodeURIComponent(G.gets.filter(x => x.startsWith('/drive/v3/files?')).pop().replace(/\+/g, ' '));
  check('Drive : recherche (corbeille exclue, apostrophe échappée, type)', r.length === 2 && r[0].nom === 'Budget 2026' && /trashed = false/.test(qd) && /Bud\\'get/.test(qd) && /mimeType = 'application\/vnd\.google-apps\.document'/.test(qd), qd);
  check('Drive : type inconnu refusé', /type/.test((await erreur(gi.driveChercher('perso', { type: 'exe' }))).message));
  r = await gi.driveLire('perso', 'ficDoc1');
  check('Drive : Google Doc lu en texte (export text/plain)', r.texte_complet === 'Contenu du document Budget' && r.lisible && G.gets.some(x => /ficDoc1\/export\?.*text%2Fplain/.test(x)));
  r = await gi.driveLire('perso', 'ficSheet1');
  check('Drive : Sheets lu en CSV (premier onglet, signalé)', r.texte_complet === 'a,b\n1,2' && /premier onglet/.test(r.note));
  r = await gi.driveLire('perso', 'ficSlides1');
  check('Drive : Slides lu en texte', r.texte_complet === 'Diapo 1 : titre');
  r = await gi.driveLire('perso', 'ficTxt1');
  check('Drive : fichier texte lu (alt=media)', r.texte_complet === '# Notes');
  r = await gi.driveLire('perso', 'ficPdf1');
  check('Drive : PDF / binaire : métadonnées et lien, pas de texte', r.lisible === false && !r.texte_complet && /ouvre le lien/.test(r.note));
  r = await gi.driveLire('perso', 'ficDossier1');
  check('Drive : dossier = sa liste', r.dossier && r.fichiers.length === 2);
  check('Drive : identifiant piégé refusé', /invalide/.test((await erreur(gi.driveLire('perso', '../../x'))).message));
  r = await gi.taches('perso', { liste: 'travail' });
  check('Tâches : listes + tâches (liste trouvée par son titre)', r.listes.length === 2 && r.liste === 'listeTravail1' && r.taches[0].titre === 'Appeler le garage' && r.taches[0].echeance === '2026-12-04' && r.taches[0].statut === 'à faire');
  r = await gi.contacts('perso', { requete: 'claire' });
  check('Contacts : recherche (nom, mail, téléphone, organisation) avec préparation du cache', r[0].nom === 'Claire Martin' && r[0].emails[0] === 'claire@example.org' && r[0].organisation === 'Exemple SA' && G.gets.filter(x => /searchContacts/.test(x)).length === 2);
  r = await gi.contacts('perso', {});
  check('Contacts : sans requête, les derniers modifiés', r[0].id === 'people/c2');
  r = await gi.youtubeChercher('perso', { requete: 'robotique' });
  check('YouTube : recherche de vidéos', r[0].id === 'vid12345' && r[0].lien === 'https://www.youtube.com/watch?v=vid12345' && r[0].chaine === 'Chaîne Exemple');
  r = await gi.youtubeLire('perso', { video_id: 'vid12345', commentaires: true });
  check('YouTube : détails d’une vidéo + commentaires', r.titre === 'Cours de robotique' && r.vues === 1200 && r.duree === 'PT12M' && r.commentaires[0].auteur === 'Alice');
  r = await gi.youtubeLire('perso', { playlist_id: 'PLabc12345' });
  check('YouTube : vidéos d’une playlist', r.videos[0].video_id === 'vid12345' && r.total === 1);
  r = await gi.youtubeLire('perso', {});
  check('YouTube : mes playlists', r.playlists[0].titre === 'À voir' && r.playlists[0].nb_videos === 4);
  check('Aucune lecture n’a écrit chez Google', G.ecritures.length === 0);

  // ================= 4. Écritures : seulement exécutables avec le droit, après proposition =================
  const nW = G.ecritures.length;
  const eW = await erreur(gi.ecrireGoogle('drive_creer', 'perso', { nom: 'x', contenu: 'y', type: 'texte' }));
  check('Écriture sans le droit d’écriture : refusée, rien envoyé', eW?.code === 'portee' && eW.niveau === 'ecriture' && G.ecritures.length === nW, eW?.message);
  await connecter(gi, 'perso', ['drive:ecriture', 'tasks:ecriture', 'contacts:ecriture', 'youtube:ecriture']);
  const exec = async (action, b) => { const p = preparerProposition(action, b); return gi.ecrireGoogle(action, 'perso', p.input); };
  let w0 = G.ecritures.length;
  await exec('drive_creer', { nom: 'Notes.txt', contenu: 'bonjour', type: 'document' });
  let w = G.ecritures.at(-1);
  check('drive_creer : envoi multipart, Google Doc demandé', G.ecritures.length === w0 + 1 && /uploadType=multipart|multipart/.test(JSON.stringify(w.q)) && /google-apps\.document/.test(w.corps.brut) && /bonjour/.test(w.corps.brut));
  await exec('drive_modifier', { id: 'ficTxt1', nom: 'Renommé.md', contenu: '# Nouveau' });
  check('drive_modifier : renommage + remplacement du contenu', G.ecritures.slice(-2).map(x => x.m).join() === 'PATCH,PATCH' && G.ecritures.at(-2).corps.name === 'Renommé.md' && G.ecritures.at(-1).corps.brut === '# Nouveau');
  check('drive_modifier : contenu d’un PDF / Sheets refusé', /non remplaçable/.test((await erreur(exec('drive_modifier', { id: 'ficPdf1', contenu: 'x' }))).message) && /non remplaçable/.test((await erreur(exec('drive_modifier', { id: 'ficSheet1', contenu: 'x' }))).message));
  await exec('drive_partager', { id: 'ficDoc1', email: 'Claire@Example.org', role: 'commenter' });
  w = G.ecritures.at(-1);
  check('drive_partager : une personne, sans e-mail de notification', /permissions$/.test(w.chemin) && w.corps.type === 'user' && w.corps.emailAddress === 'claire@example.org' && w.corps.role === 'commenter' && w.q.sendNotificationEmail === 'false');
  check('Partage : lien public / domaine / adresse invalide refusés avant toute carte', [{ email: 'anyone' }, { email: 'tout-le-monde' }, { email: '' }].every(b => { try { preparerProposition('drive_partager', { id: 'ficDoc1', ...b }); return false; } catch { return true; } }) && preparerProposition('drive_partager', { id: 'ficDoc1', email: 'a@b.fr', role: 'owner' }).input.role === 'reader');
  await exec('tache_creer', { titre: 'Acheter du pain', echeance: '2026-12-05', liste: 'Courses' });
  w = G.ecritures.at(-1);
  check('tache_creer : dans la liste demandée, échéance', /lists\/listeCourses1\/tasks$/.test(w.chemin) && w.corps.title === 'Acheter du pain' && w.corps.due === '2026-12-05T00:00:00.000Z');
  await exec('tache_modifier', { id: 'tache1', termine: true });
  w = G.ecritures.at(-1);
  check('tache_modifier : tâche terminée (PATCH)', w.m === 'PATCH' && w.corps.status === 'completed');
  await exec('contact_creer', { nom: 'Jeanne Test', email: 'j@example.org' });
  check('contact_creer', /createContact/.test(G.ecritures.at(-1).chemin) && G.ecritures.at(-1).corps.names[0].unstructuredName === 'Jeanne Test');
  await exec('contact_modifier', { id: 'people/c1', email: 'claire.pro@example.org', organisation: 'Autre SA' });
  w = G.ecritures.at(-1);
  check('contact_modifier : l’adresse est AJOUTÉE (l’ancienne reste), etag envoyé', /updateContact/.test(w.chemin) && w.corps.etag === 'E1' && w.corps.emailAddresses.map(e => e.value).join() === 'claire@example.org,claire.pro@example.org' && w.q.updatePersonFields === 'emailAddresses,organizations');
  await exec('youtube_commenter', { video_id: 'vid12345', texte: 'Merci !' });
  check('youtube_commenter : commentaire de premier niveau', /commentThreads/.test(G.ecritures.at(-1).chemin) && G.ecritures.at(-1).corps.snippet.topLevelComment.snippet.textOriginal === 'Merci !');
  await exec('youtube_playlist_ajouter', { video_id: 'vid12345', playlist_id: 'PLabc12345' });
  check('youtube_playlist_ajouter', /playlistItems/.test(G.ecritures.at(-1).chemin) && G.ecritures.at(-1).corps.snippet.resourceId.videoId === 'vid12345');
  check('Effets extérieurs repérés pour le garde : partage et publications YouTube', OUTILS_ECRITURE_EXTERIEURS.sort().join() === 'google_drive_partager,google_youtube_commenter,google_youtube_playlist_ajouter');
  // 06/12 (feat/google-drive) : une seule action de suppression, drive_corbeille (corbeille de Drive, récupérable 30 jours),
  // toujours par carte (ECRITURES_CARTE, test-google-drive.mjs) ; aucune suppression définitive.
  { const m = await import('../server/google-apis.mjs'); const sup = Object.keys(m.ACTIONS_ECRITURE).filter(k => /suppr|delete|corbeille/.test(k));
    check('Aucune suppression définitive ; la corbeille de Drive passe toujours par une carte', sup.join() === 'drive_corbeille' && !Object.values(m.ECRITURES_DIRECTES).includes('drive_corbeille') && m.ECRITURES_CARTE.drive_supprimer === 'drive_corbeille', sup.join()); }
  G.ecritures.length = 0;

  // ================= 5. Serveur complet =================
  const PORT = '7862', B = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-apis', sd = join(dir, 'serveur');
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: sd, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0', JACQUARD_GMAIL_DIR: join(sd, 'google'), JACQUARD_TEST_GOOGLE: FG }, stdio: ['ignore', 'ignore', 'pipe'] });
  let journal = ''; srv.stderr.on('data', c => journal += c);
  await attendreServeur(B + '/api/login/etat');
  let cookie = '';
  const f = async (p, { method = 'GET', body } = {}) => { const rr = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = rr.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const t = await rr.text(); let j; try { j = JSON.parse(t); } catch { j = { texte: t }; } if (j && typeof j === 'object' && !Array.isArray(j)) j._code = rr.status; return j; };
  const agent = async (action, body, th, projet) => { const rr = await fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ ...body, _project: projet, _thread: th }) }); const j = await rr.json().catch(() => ({})); if (j && typeof j === 'object' && !Array.isArray(j)) j._code = rr.status; else j.code = rr.status; return j; };
  const ouvertes = async () => (await f('/api/demandes')).filter(d => d.statut === 'ouverte');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Bureau', rediger: false } })).project;
  const fil = (await f('/api/projects/' + pr.id)).coordinateur;
  const connecterServeur = async (id, services) => { const c = await f(`/api/mail/${id}/connexion`, { method: 'POST', body: { services } }); if (!c.url) return c; const ac = accepter(c.url, id); await fetch(`${B}/oauth/google?code=${ac.code}&state=${encodeURIComponent(ac.state)}`); return { ...c, scope: ac.scope }; };

  let x = await agent('drive_chercher', { requete: 'budget' }, fil.id, pr.id);
  // 08/12 (fix/google-sans-interrupteur-projet) : plus d'interrupteur par projet, Google disponible partout (scripts/test-google-partout.mjs).
  check('Drive sans case cochée sur le projet : plus de refus « non activé » (disponible partout)', x._code !== 403 && !/non activé/.test(x.error || ''), JSON.stringify(x));
  await f(`/api/projects/${pr.id}`, { method: 'PATCH', body: { connecteurs: ['drive', 'taches', 'contacts', 'youtube'] /* catalogue : Tâches, Contacts, YouTube s'activent par projet (intégration 29/11) */ } });
  x = await agent('drive_chercher', { requete: 'budget' }, fil.id, pr.id);
  check('Sans client Google : carte unique « créer le client » (pas de silence)', x._code === 409 && x.google === 'client_absent', JSON.stringify(x));
  await f('/api/mail/client', { method: 'POST', body: { json: CLIENT.replace(RETOUR, `${B}/oauth/google`) } });
  x = await agent('drive_chercher', { requete: 'budget' }, fil.id, pr.id);
  check('Client présent mais aucun compte : carte « Ajouter un compte Google »', x._code === 409 && x.google === 'aucun_compte' && (await ouvertes()).some(d => /Ajouter un compte Google/.test(d.titre)), JSON.stringify(x));
  let c = await f('/api/mail/comptes', { method: 'POST', body: { nom: 'Mon Bureau' } });
  check('Réglages : « Ajouter un compte » (nom libre, identifiant dérivé)', c._code === 200 && c.compte.id === 'mon-bureau' && c.etat.comptes[0].nom === 'Mon Bureau', JSON.stringify(c));
  c = await f('/api/mail/comptes/mon-bureau', { method: 'PATCH', body: { nom: 'Bureau' } });
  check('Réglages : renommer un compte', c.comptes?.[0]?.nom === 'Bureau', JSON.stringify(c));
  x = await agent('drive_chercher', { requete: 'budget' }, fil.id, pr.id);
  check('Compte ajouté, pas connecté : carte « Connecter le compte Google « mon-bureau » »', x.google === 'non_connecte' && (await ouvertes()).some(d => /« mon-bureau »/.test(d.titre)));
  await connecterServeur('mon-bureau', []);
  x = await agent('drive_chercher', { requete: 'budget' }, fil.id, pr.id);
  check('Compte connecté sans le droit Drive : carte « autoriser Drive » nommant le service', x._code === 409 && x.google === 'portee' && x.service === 'drive' && (await ouvertes()).some(d => /pour autoriser Drive/.test(d.titre)), JSON.stringify(x));
  const nCartes = (await ouvertes()).length;
  x = await agent('drive_lire', { id: 'ficDoc1' }, fil.id, pr.id);
  check('Pas de doublon de carte pour le même droit manquant', (await ouvertes()).length === nCartes && x.google === 'portee');
  const co = await connecterServeur('mon-bureau', ['drive']);
  check('Réglages › droits : Drive en lecture ajouté à la connexion existante', co.scope.includes('drive.readonly') && SCOPES.every(s => co.scope.includes(s)) && (await f('/api/mail')).comptes[0].services.drive.lecture === true);
  check('La carte « autoriser Drive » se coche à l’accord', !(await ouvertes()).some(d => /pour autoriser Drive/.test(d.titre)));
  x = await agent('drive_chercher', { requete: 'budget', compte: 'mon-bureau' }, fil.id, pr.id);
  check('Agent : recherche Drive', x[0]?.nom === 'Budget 2026', JSON.stringify(x));
  x = await agent('drive_lire', { id: 'ficDoc1' }, fil.id, pr.id);
  check('Agent : lecture d’un Google Doc', x.texte === 'Contenu du document Budget' && !x.tronque && x.texte_complet === undefined, JSON.stringify(x));
  x = await agent('drive_lire', { id: 'ficGros1' }, fil.id, pr.id);
  const cherche = (d, nom) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) { const r = cherche(p, nom); if (r) return r; } else if (e.name === nom) return p; } return null; };
  const surDisque = x.fichier ? cherche(sd, x.fichier.split('/').pop()) : null;
  check('Gros résultat : extrait borné + texte complet sur disque', x.tronque && x.texte.length === 12000 && x.longueur === 30000 && surDisque && statSync(surDisque).size === 30000 && /google-lectures\//.test(x.fichier), JSON.stringify({ ...x, texte: undefined }));
  x = await agent('drive_lire', { id: '../../etc' }, fil.id, pr.id);
  check('Identifiant de fichier piégé : 400', x._code === 400);
  x = await agent('drive_chercher', { requete: 'x', compte: 'inexistant' }, fil.id, pr.id);
  check('Compte inconnu : 400 avec la liste des comptes disponibles', x._code === 400 && /mon-bureau/.test(x.error), JSON.stringify(x));
  x = await agent('comptes_google', {}, fil.id, pr.id);
  check('comptes_google : identifiant, nom, services accordés — aucun jeton', x[0]?.compte === 'mon-bureau' && x[0].services.drive === 'lecture' && !/RAFRAICHIR|acces-/.test(JSON.stringify(x)), JSON.stringify(x));
  // Tâches / contacts / YouTube : droits à part, un à la fois.
  const nGets = G.gets.length;
  x = await agent('taches_google', {}, fil.id, pr.id);
  check('Tâches sans le droit : carte « autoriser Tâches », pas d’appel à Google', x.google === 'portee' && x.service === 'tasks' && !G.gets.slice(nGets).some(g => g.startsWith('/tasks/')));
  await connecterServeur('mon-bureau', ['tasks', 'contacts', 'youtube']);
  check('Droits ajoutés un par un : Drive toujours accordé', (await f('/api/mail')).comptes[0].services.drive.lecture === true);
  x = await agent('taches_google', { liste: 'Courses' }, fil.id, pr.id);
  check('Agent : tâches', x.taches?.[0]?.titre === 'Appeler le garage' && x.liste === 'listeCourses1', JSON.stringify(x));
  // Fiche 30/11 n° 2 : lister_taches (tâches JACQUARD du projet) ne doit jamais tomber sur Google Tasks (même action « taches » avant).
  await f('/api/tasks', { method: 'POST', body: { project_id: pr.id, titre: 'Tâche interne de Jacquard' } });
  const nG2 = G.gets.length;
  x = await agent('taches', {}, fil.id, pr.id);
  check('lister_taches → tâches Jacquard du projet (table tasks), aucun appel à Google', Array.isArray(x) && x.some(t => t.titre === 'Tâche interne de Jacquard') && !G.gets.slice(nG2).some(g => g.startsWith('/tasks/')), JSON.stringify(x));
  x = await agent('contacts', { requete: 'claire' }, fil.id, pr.id);
  check('Agent : contacts', x[0]?.nom === 'Claire Martin', JSON.stringify(x));
  x = await agent('youtube_chercher', { requete: 'robotique' }, fil.id, pr.id);
  check('Agent : recherche YouTube', x[0]?.id === 'vid12345', JSON.stringify(x));
  x = await agent('youtube_lire', { video_id: 'vid12345' }, fil.id, pr.id);
  check('Agent : lecture d’une vidéo', x.vues === 1200, JSON.stringify(x));

  // Écritures : proposition → carte → rien avant le clic.
  G.ecritures.length = 0;
  x = await agent('proposer_google', { action: 'drive_creer', nom: 'Notes.txt', contenu: 'bonjour' }, fil.id, pr.id);
  check('Écriture demandée sans le droit d’écriture : pas de carte d’action, carte « autoriser (écriture) »', x._code === 409 && x.google === 'portee' && x.niveau === 'ecriture' && (await ouvertes()).some(d => /Drive.*\(écriture\)/.test(d.titre)) && !(await ouvertes()).some(d => /Créer dans ton Drive/.test(d.titre)), JSON.stringify(x));
  await connecterServeur('mon-bureau', ['drive:ecriture', 'tasks:ecriture', 'contacts:ecriture', 'youtube:ecriture']);
  check('Écriture accordée : les cartes « autoriser » se cochent', !(await ouvertes()).some(d => /pour autoriser/.test(d.titre)));
  const propose = async (b) => agent('proposer_google', b, fil.id, pr.id);
  const actions = [
    ['drive_creer', { nom: 'Notes.txt', contenu: 'bonjour' }, /Créer dans ton Drive/, false],
    ['drive_modifier', { id: 'ficTxt1', contenu: '# v2' }, /Modifier le fichier Drive « Fichier ficTxt1 »/, false],
    ['drive_partager', { id: 'ficDoc1', email: 'claire@example.org' }, /Action extérieure — Partager/, true],
    ['tache_creer', { titre: 'Appeler Claire', echeance: '2026-12-08' }, /Ajouter à tes tâches/, false],
    ['tache_modifier', { id: 'tache1', termine: true }, /Modifier la tâche/, false],
    ['contact_creer', { nom: 'Jeanne Test' }, /Créer le contact/, false],
    ['contact_modifier', { id: 'people/c1', telephone: '0611111111' }, /Modifier le contact/, false],
    ['youtube_commenter', { video_id: 'vid12345', texte: 'Merci pour la vidéo' }, /Action extérieure — Publier sur YouTube/, true],
    ['youtube_playlist_ajouter', { video_id: 'vid12345', playlist_id: 'PLabc12345' }, /Action extérieure — Ajouter la vidéo YouTube/, true],
  ];
  const numeros = {};
  for (const [a, b, re] of actions) { const rr = await propose({ action: a, ...b }); numeros[a] = Number(String(rr.demande || '').slice(1)); const dm = (await f('/api/demandes')).find(d => d.id === numeros[a]); check(`${a} : proposé = carte « En attente de toi » (${rr.demande}), rien d’exécuté`, rr.en_attente && numeros[a] > 0 && re.test(dm?.titre || '') && /compte mon-bureau/.test(dm?.titre || ''), JSON.stringify(rr) + (dm?.titre || '')); }
  await sleep(300);
  check('Aucune écriture chez Google avant le clic de l’utilisateur (9 propositions)', G.ecritures.length === 0, JSON.stringify(G.ecritures));
  const dm = await f('/api/demandes');
  const { DatabaseSync } = await import('node:sqlite');
  const bdd = new DatabaseSync(join(sd, 'jacquard.db'), { readOnly: true });
  const detail = a => JSON.parse(bdd.prepare('SELECT detail FROM demandes WHERE id = ?').get(numeros[a]).detail);
  check('Effet extérieur marqué dans la demande (partage, 2 publications YouTube), pas pour les autres', ['drive_partager', 'youtube_commenter', 'youtube_playlist_ajouter'].every(a => detail(a).input.effet_exterieur === true && detail(a).outil === `google_${a}`) && ['drive_creer', 'tache_creer', 'contact_creer'].every(a => detail(a).input.effet_exterieur === false));
  // Garde « Vers l'extérieur » (intégration 29/11) : raison marquée EXTÉRIEUR, donc jamais de règle « toujours ».
  check('Garde : effet extérieur → raison « EXTÉRIEUR » sur la carte ; pas pour les autres', ['drive_partager', 'youtube_commenter', 'youtube_playlist_ajouter'].every(a => (detail(a).raisons || []).some(r => /EXTÉRIEUR/.test(r))) && !(detail('drive_creer').raisons || []).some(r => /EXTÉRIEUR/.test(r)), JSON.stringify(detail('drive_partager').raisons));
  check('Garde : aucune carte Google ne propose « Toujours autoriser »', ['drive_partager', 'youtube_commenter', 'drive_creer'].every(a => !(dm.find(d => d.id === numeros[a])?.toujours)), JSON.stringify(dm.filter(d => Object.values(numeros).includes(d.id)).map(d => [d.id, d.toujours])));
  bdd.close();
  const doublon = await propose({ action: 'drive_creer', nom: 'Notes.txt', contenu: 'bonjour' });
  check('Même proposition redéposée : même carte (pas de doublon)', doublon.demande === `Q${numeros.drive_creer}`);
  const bad = await propose({ action: 'drive_partager', id: 'ficDoc1', email: 'anyone' });
  check('Partage à « tout le monde » : refusé avant toute carte', bad._code === 400 && /email/.test(bad.error));
  check('Action inconnue : refusée', (await propose({ action: 'drive_supprimer', id: 'ficDoc1' }))._code === 400);

  // Un agent ne peut pas valider : pas de session, seulement le jeton d'agent.
  const tentative = await fetch(`${B}/api/demandes/${numeros.drive_partager}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN, 'x-jacquard-client': '1' }, body: JSON.stringify({ decision: 'oui' }) });
  await sleep(300);
  check('Un agent (jeton d’agent) ne peut pas valider une demande : refus et RIEN d’exécuté', tentative.status >= 400 && G.ecritures.length === 0, String(tentative.status));
  const tent2 = await agent('demandes', { id: numeros.drive_partager, decision: 'oui' }, fil.id, pr.id);
  await sleep(200);
  check('Aucune route agent ne valide non plus (la demande reste ouverte)', G.ecritures.length === 0 && (await ouvertes()).some(d => d.id === numeros.drive_partager));

  // l’utilisateur décline l'une, valide les autres.
  await f(`/api/demandes/${numeros.youtube_commenter}`, { method: 'POST', body: { decision: 'non' } });
  await sleep(300);
  check('Décliné par l’utilisateur : rien n’est publié', G.ecritures.length === 0);
  for (const a of Object.keys(numeros).filter(k => k !== 'youtube_commenter')) await f(`/api/demandes/${numeros[a]}`, { method: 'POST', body: { decision: 'oui' } });
  for (let i = 0; i < 80 && G.ecritures.length < 8; i++) await sleep(100);
  const vus = G.ecritures.map(e => `${e.m} ${e.chemin.replace(/^\/(upload\/)?/, '')}`);
  check('Validées une à une par l’utilisateur : les 8 écritures sont exécutées (aucune publication refusée)', G.ecritures.length === 8 && !vus.some(v => /commentThreads/.test(v)) && vus.some(v => /permissions/.test(v)) && vus.some(v => /playlistItems/.test(v)) && vus.some(v => /createContact/.test(v)), vus.join(' | '));
  check('Partage exécuté sans e-mail de notification', G.ecritures.find(e => /permissions/.test(e.chemin))?.q.sendNotificationEmail === 'false');
  if (ko) console.log(journal.slice(-1500));

  // ================= 6. Outils MCP =================
  const outils = role => new Promise(res => {
    const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_ROLE: role, JACQUARD_URL: B, JACQUARD_OUTILS_COMPLETS: '1' } }); // liste complète du rôle (lot 2 : sinon outils différés)
    let o = ''; p.stdout.on('data', y => { o += y; if (o.includes('\n')) { try { res(JSON.parse(o.split('\n')[0]).result.tools); } catch { res([]); } p.kill(); } });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n');
  });
  const LECTURE = ['comptes_google', 'chercher_drive', 'lire_fichier_drive', 'lire_taches', 'chercher_contacts', 'chercher_youtube', 'lire_youtube', 'proposer_google'];
  for (const role of ['fil', 'pilote', 'pilote_code', 'code', 'patron', 'coordination']) {
    const t = (await outils(role)).map(y => y.name);
    check(`Rôle ${role} : outils Google (lecture + proposer_google)`, LECTURE.every(n => t.includes(n)), t.filter(n => /google|drive|youtube|contact|tache/.test(n)).join());
  }
  const tout = (await Promise.all(['fil', 'patron', 'coordination', 'code', 'pilote'].map(outils))).flat();
  // 06/12 : drive_creer, drive_modifier, sheets_ecrire, docs_ajouter_texte, taches_ajouter écrivent directement dans un fichier
  // PRIVÉ (testé dans test-google-drive.mjs) ; partager, supprimer, publier, commenter restent sans outil direct.
  check('Aucun outil direct de partage, suppression, publication ou commentaire (cartes seulement)', !tout.some(y => /^(partager|supprimer|publier|commenter|envoyer)_?/.test(y.name) && /drive|contact|youtube|google/.test(y.name)) && !tout.some(y => /^google_/.test(y.name)));
  const pg = tout.find(y => y.name === 'proposer_google');
  check('proposer_google : paramètre compte en texte libre (plus de liste perso / pro), aucune action de suppression', pg.inputSchema.properties.compte.type === 'string' && !pg.inputSchema.properties.compte.enum && !pg.inputSchema.properties.action.enum.some(a => /suppr|delete/.test(a)));
  check('Outils mail : paramètre compte libre aussi', !JSON.stringify(tout.find(y => y.name === 'chercher_mails')?.inputSchema || {}).includes('"perso"'));
} finally {
  srv?.kill(); fauxGoogle.close(); await sleep(500);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(`\ntest-google-apis : ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
