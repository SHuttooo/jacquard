// Google Drive, Docs, Sheets, Contacts, Tâches dans Jacquard (06/12, branche feat/google-drive), SANS réseau : faux serveur
// Google local, jamais de vrai compte. Ce qui est vérifié :
// 1) portées : Drive, Docs, Sheets, Contacts (lecture), Tâches demandées à chaque connexion ; un jeton qui ne les a pas est
//    « à reconnecter » (état, Réglages), et un outil appelé sans le droit rend une carte claire (pas d'erreur muette) ;
// 2) écritures DIRECTES dans un fichier privé (créer, modifier, Sheets, Docs, tâche) ; fichier partagé, fichier d'un autre,
//    dossier partagé = carte, rien d'écrit ;
// 3) partage = carte « Vers l'extérieur », corbeille = carte, JAMAIS d'exécution directe ; exécutés seulement au clic ;
// 4) lectures : récents, Sheets (plage), téléchargement dans le projet ;
// 5) catalogue : mêmes outils pour Claude, Gemini / Antigravity, Codex (même serveur MCP) et le modèle local (utiliser_outil),
//    connus du garde, et routage d'une demande « Drive / Sheets » vers un moteur qui a les outils de Jacquard.
delete process.env.JACQUARD_GOOGLE_PORTEES; // portées complètes (le fonctionnement en service)
import { attendreServeur } from './lib-test-serveur.mjs';
import { createGmail, SCOPES, SCOPES_MINIMALES, porteesManquantes } from '../server/gmail.mjs';
import { preparerProposition, ciblePrivee, normaliserValeurs, niveauxAccordes, ECRITURES_DIRECTES, ECRITURES_CARTE, OUTILS_ECRITURE_EXTERIEURS } from '../server/google-apis.mjs';
import { NOMS_OUTILS_DRIVE, NOMS_LECTURE_DRIVE } from '../server/mcp-google.mjs';
import { gardeConnait } from '../server/mcp-evolution.mjs';
import { RETIRES_LOCAL } from '../server/outils-jacquard-local.mjs';
import { besoinsDuTour, moteurPeut, ordonnerParCapacites } from '../server/capacites-moteurs.mjs';
import { OUTILS_CONTENU_EXTERNE } from '../server/contenu-externe.mjs';
import { actionRefuseeRecurrent } from '../server/recurrents.mjs';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, rmSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-google-drive-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const erreur = async p => { try { await p; return null; } catch (e) { return e; } };

// ---------- Faux serveur Google ----------
const DOC = 'application/vnd.google-apps.document', SHEET = 'application/vnd.google-apps.spreadsheet', DOSSIER = 'application/vnd.google-apps.folder';
const FICHIERS = {
  ficPrive1: { mimeType: DOC, ownedByMe: true, shared: false, texte: 'Doc privé', parents: ['racine'] },
  ficPartage1: { mimeType: DOC, ownedByMe: true, shared: true, texte: 'Doc partagé' },
  ficAutrui1: { mimeType: DOC, ownedByMe: false, shared: true, texte: 'Doc de Claire' },
  ficSheet1: { mimeType: SHEET, ownedByMe: true, shared: false, texte: 'a,b\n1,2' },
  ficSheetPartage1: { mimeType: SHEET, ownedByMe: true, shared: true, texte: 'x' },
  ficPdf1: { mimeType: 'application/pdf', ownedByMe: true, shared: false, texte: '%PDF-1.4 faux', size: '14' },
  dossierPrive1: { mimeType: DOSSIER, ownedByMe: true, shared: false },
  dossierPartage1: { mimeType: DOSSIER, ownedByMe: true, shared: true },
};
const G = { codes: new Map(), gets: [], ecritures: [], scopeForce: null };
const fauxGoogle = http.createServer((req, res) => {
  let d = ''; req.on('data', c => d += c); req.on('end', () => {
    const u = new URL(req.url, 'http://x'); const chemin = decodeURIComponent(u.pathname), q = u.searchParams;
    const rep = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    const txt = t => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(t); };
    if (chemin === '/token') {
      const p = new URLSearchParams(d);
      if (p.get('grant_type') === 'authorization_code') { const c = G.codes.get(p.get('code')); if (!c) return rep(400, { error: 'invalid_grant' }); return rep(200, { access_token: `acces-${c.compte}`, refresh_token: `RAFRAICHIR-${c.compte}`, expires_in: 3600, scope: c.scope }); }
      return rep(200, { access_token: 'acces-neuf', expires_in: 3600 });
    }
    if (!/^Bearer acces-/.test(req.headers.authorization || '')) return rep(401, { error: { message: 'pas de jeton' } });
    let corps = {}; try { corps = d ? JSON.parse(d) : {}; } catch { corps = { brut: d }; }
    if (chemin.endsWith('/profile')) return rep(200, { emailAddress: 'moi@example.org' });
    if (req.method !== 'GET') {
      G.ecritures.push({ m: req.method, chemin, q: Object.fromEntries(q), corps, brut: d });
      if (/permissions$/.test(chemin)) return rep(200, { id: 'perm1' });
      if (chemin === '/upload/drive/v3/files') return rep(200, { id: 'nouveau1', name: 'Créé', webViewLink: 'https://drive.example/nouveau1' });
      if (/^\/(upload\/)?drive\/v3\/files\//.test(chemin)) return rep(200, { id: 'f1' });
      if (/^\/sheets\/v4\/spreadsheets\/[^/]+\/values\/.+:append$/.test(chemin)) return rep(200, { updates: { updatedRange: 'Feuille 1!A3:B3', updatedCells: 2 } });
      if (/^\/sheets\/v4\/spreadsheets\/[^/]+\/values\//.test(chemin)) return rep(200, { updatedRange: corps.range, updatedCells: (corps.values || []).flat().length });
      if (/^\/docs\/v1\/documents\/[^/]+:batchUpdate$/.test(chemin)) return rep(200, { replies: [{}] });
      if (/^\/tasks\/v1\/lists\/.*\/tasks$/.test(chemin)) return rep(200, { id: 't9', title: corps.title });
      return rep(404, { error: { message: `écriture inconnue ${chemin}` } });
    }
    G.gets.push(`${chemin}?${q}`);
    if (chemin === '/drive/v3/files') return rep(200, { files: [{ id: 'ficPrive1', name: 'Budget', mimeType: DOC, modifiedTime: '2026-12-06T10:00:00Z', webViewLink: 'https://docs.example/p1', owners: [{ displayName: 'Moi' }] }, { id: 'ficPartage1', name: 'Projet commun', mimeType: DOC, shared: true }] });
    const m = chemin.match(/^\/drive\/v3\/files\/([A-Za-z0-9_-]+)(\/export)?$/);
    if (m) {
      const f = FICHIERS[m[1]]; if (!f) return rep(404, { error: { message: 'introuvable' } });
      if (m[2] || q.get('alt') === 'media') return txt(f.texte || '');
      return rep(200, { id: m[1], name: `Fichier ${m[1]}`, mimeType: f.mimeType, ownedByMe: f.ownedByMe, shared: f.shared, parents: f.parents || ['racine'], ...(f.size ? { size: f.size } : {}), webViewLink: `https://drive.example/${m[1]}` });
    }
    const s = chemin.match(/^\/sheets\/v4\/spreadsheets\/([A-Za-z0-9_-]+)(\/values\/(.+))?$/);
    if (s) {
      if (!s[2]) return rep(200, { properties: { title: 'Suivi' }, sheets: [{ properties: { title: 'Feuille 1', gridProperties: { rowCount: 1000, columnCount: 26 } } }, { properties: { title: 'Totaux' } }] });
      return rep(200, { range: s[3], majorDimension: 'ROWS', values: [['Nom', 'Total'], ['A', '3']] });
    }
    if (chemin === '/tasks/v1/users/@me/lists') return rep(200, { items: [{ id: 'listeCourses1', title: 'Courses' }] });
    rep(404, { error: { message: `inconnu ${chemin}` } });
  });
});
await new Promise(r => fauxGoogle.listen(0, '127.0.0.1', r));
const FG = `http://127.0.0.1:${fauxGoogle.address().port}`;
const BASES = { auth: `${FG}/auth`, token: `${FG}/token`, gmail: `${FG}/gmail/v1/users/me`, agenda: `${FG}/calendar/v3`, drive: `${FG}/drive/v3`, upload: `${FG}/upload/drive/v3`, tasks: `${FG}/tasks/v1`, people: `${FG}/people/v1`, youtube: `${FG}/youtube/v3`, sheets: `${FG}/sheets/v4`, docs: `${FG}/docs/v1` };
// « Google » : accepte exactement les portées demandées (ou celles imposées par G.scopeForce : ancien jeton).
const accepter = (url, compte) => { const u = new URL(url); const code = `code-${Math.random().toString(36).slice(2)}`; const scope = G.scopeForce || u.searchParams.get('scope'); G.codes.set(code, { compte, scope }); return { code, state: u.searchParams.get('state'), scope: u.searchParams.get('scope') }; };
const RETOUR = 'https://nas.example.ts.net:8444/oauth/google';
const CLIENT = JSON.stringify({ web: { client_id: 'id-test', client_secret: 'SECRET', redirect_uris: [RETOUR] } });

let srv = null;
try {
  // ================= 1. Portées et détection « à reconnecter » =================
  const A = 'https://www.googleapis.com/auth/';
  check('Portées demandées : Gmail + Agenda + Drive, Docs, Sheets, Contacts (lecture), Tâches', ['gmail.readonly', 'gmail.compose', 'calendar.events', 'drive', 'documents', 'spreadsheets', 'contacts.readonly', 'tasks'].every(p => SCOPES.includes(A + p)) && SCOPES.length === 8);
  check('porteesManquantes : ancien jeton (Gmail + Agenda) → Drive, Docs, Sheets, Contacts, Tâches manquent', porteesManquantes(SCOPES_MINIMALES.join(' ')).length === 5);
  check('porteesManquantes : une portée large couvre l’étroite (contacts ⊃ contacts.readonly)', porteesManquantes([...SCOPES.filter(s => !/contacts/.test(s)), `${A}contacts`].join(' ')).length === 0);
  check('porteesManquantes : jeton sans liste de portées = on ne sait pas, rien signalé', porteesManquantes(undefined).length === 0);
  check('Droits : Drive en écriture vaut aussi pour Sheets et Docs', (n => n.sheets.ecriture && n.docs.ecriture && n.drive.ecriture)(niveauxAccordes(`${A}drive`)) && !niveauxAccordes(`${A}drive.readonly`).sheets.ecriture);
  const g = createGmail({ dossier: join(dir, 'mod'), bases: BASES });
  g.enregistrerClient(CLIENT);
  G.scopeForce = SCOPES_MINIMALES.join(' '); // connecté AVANT ce lot : le jeton n'a que Gmail + Agenda
  let a = accepter(g.urlConnexion('perso', RETOUR), 'perso'); await g.terminerConnexion({ code: a.code, state: a.state });
  let cpt = g.etat().comptes.find(c => c.compte === 'perso');
  check('Jeton sans les nouvelles portées : état « à reconnecter » + liste lisible de ce qui manque', cpt.connecte && cpt.a_reconnecter === true && ['Drive', 'Docs', 'Sheets', 'Contacts', 'Tâches'].every(n => cpt.manque.includes(n)), JSON.stringify(cpt));
  check('Ce compte garde Gmail et Agenda (rien de cassé)', g.existe('perso') && g.aAgenda('perso') && !cpt.expire);
  const e1 = await erreur(g.driveRecents('perso', {}));
  check('Outil Drive sans le droit : erreur « portee » nommant Drive, aucun appel à Google', e1?.code === 'portee' && e1.service === 'drive' && !G.gets.some(x => x.startsWith('/drive/')), e1?.message);
  G.scopeForce = null;
  a = accepter(g.urlConnexion('perso', RETOUR), 'perso');
  check('Reconnexion : toutes les portées demandées d’un coup', SCOPES.every(s => a.scope.split(' ').includes(s)), a.scope);
  await g.terminerConnexion({ code: a.code, state: a.state });
  cpt = g.etat().comptes.find(c => c.compte === 'perso');
  check('Après reconnexion : plus « à reconnecter »', !cpt.a_reconnecter && !cpt.manque && cpt.services.drive.ecriture && cpt.services.sheets.ecriture && cpt.services.docs.ecriture && cpt.services.tasks.ecriture && cpt.services.contacts.lecture, JSON.stringify(cpt));
  check('Contacts : lecture seulement (contacts.readonly)', !cpt.services.contacts.ecriture);

  // ================= 2. Règles d'écriture (sans réseau) =================
  check('ciblePrivee : à moi, partagé avec personne → privé', ciblePrivee({ ownedByMe: true, shared: false }).prive);
  check('ciblePrivee : partagé / à quelqu’un d’autre / Drive partagé / corbeille → pas privé', [{ ownedByMe: true, shared: true }, { ownedByMe: false }, { ownedByMe: true, driveId: 'x' }, { ownedByMe: true, trashed: true }, null].every(m => !ciblePrivee(m).prive));
  check('normaliserValeurs : tableau, CSV, bornes', JSON.stringify(normaliserValeurs([['a', 1, null]])) === '[["a",1,""]]' && JSON.stringify(normaliserValeurs('a,b\n1,2')) === '[["a","b"],["1","2"]]' && /trop de cellules/.test((() => { try { normaliserValeurs(Array.from({ length: 30000 }, () => ['x'])); } catch (e) { return e.message; } })()));
  check('Partage et corbeille : jamais en écriture directe', !Object.keys(ECRITURES_DIRECTES).some(k => /partager|supprimer|corbeille/.test(k)) && ECRITURES_CARTE.drive_partager === 'drive_partager' && ECRITURES_CARTE.drive_supprimer === 'drive_corbeille');
  check('Partage = effet extérieur (carte « Vers l’extérieur ») ; corbeille = carte simple', OUTILS_ECRITURE_EXTERIEURS.includes('google_drive_partager') && !OUTILS_ECRITURE_EXTERIEURS.includes('google_drive_corbeille') && preparerProposition('drive_corbeille', { id: 'ficPrive1' }).phrase.includes('corbeille'));
  check('Partage : une personne, jamais de lien public', /email/.test((() => { try { preparerProposition('drive_partager', { id: 'ficPrive1', email: 'anyone' }); } catch (e) { return e.message; } })()));
  check('Tâches récurrentes : aucune écriture Google', ['drive_creer', 'drive_modifier', 'drive_partager', 'drive_supprimer', 'sheets_ecrire', 'docs_ajouter_texte', 'taches_ajouter'].every(actionRefuseeRecurrent) && !actionRefuseeRecurrent('sheets_lire'));
  check('Contenu de tiers balisé comme données (récents, Sheets)', OUTILS_CONTENU_EXTERNE.has('drive_lister_recents') && OUTILS_CONTENU_EXTERNE.has('sheets_lire'));

  // ================= 3. Serveur complet : écritures directes, cartes, lectures =================
  const PORT = '7863', B = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-drive', sd = join(dir, 'serveur');
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: sd, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0', JACQUARD_GMAIL_DIR: join(sd, 'google'), JACQUARD_TEST_GOOGLE: FG }, stdio: ['ignore', 'ignore', 'pipe'] });
  let journal = ''; srv.stderr.on('data', c => journal += c);
  await attendreServeur(B + '/api/login/etat');
  let cookie = '';
  const f = async (p, { method = 'GET', body } = {}) => { const rr = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = rr.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const t = await rr.text(); let j; try { j = JSON.parse(t); } catch { j = { texte: t }; } if (j && typeof j === 'object' && !Array.isArray(j)) j._code = rr.status; return j; };
  const agent = async (action, body, th, projet) => { const rr = await fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ ...body, _project: projet, _thread: th }) }); const j = await rr.json().catch(() => ({})); if (j && typeof j === 'object' && !Array.isArray(j)) j._code = rr.status; return j; };
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Bureau', rediger: false } })).project;
  const fil = (await f('/api/projects/' + pr.id)).coordinateur;
  await f(`/api/projects/${pr.id}`, { method: 'PATCH', body: { connecteurs: ['drive', 'taches', 'contacts'] } });
  await f('/api/mail/client', { method: 'POST', body: { json: CLIENT.replace(RETOUR, `${B}/oauth/google`) } });
  await f('/api/mail/comptes', { method: 'POST', body: { nom: 'Perso' } });
  const connecterServeur = async (id, forcer = null) => { const c = await f(`/api/mail/${id}/connexion`, { method: 'POST', body: { services: [] } }); G.scopeForce = forcer; const ac = accepter(c.url, id); G.scopeForce = null; await fetch(`${B}/oauth/google?code=${ac.code}&state=${encodeURIComponent(ac.state)}`); return ac; };
  await connecterServeur('perso', SCOPES_MINIMALES.join(' '));
  let m = await f('/api/mail');
  check('Réglages (/api/mail) : compte connecté avant ce lot = « à reconnecter » avec la liste', m.comptes[0].a_reconnecter === true && m.comptes[0].manque.includes('Drive'), JSON.stringify(m.comptes[0]));
  const ag = (a, b) => agent(a, b, fil.id, pr.id);
  let x = await ag('comptes_google', {});
  check('comptes_google (agents) : « a_reconnecter » + droits manquants', x[0]?.a_reconnecter === true && x[0].droits_manquants?.includes('Sheets'), JSON.stringify(x));
  x = await ag('drive_recents', {});
  check('Outil Drive avant reconnexion : carte « Reconnecter … pour autoriser Drive », pas d’erreur muette', x._code === 409 && x.google === 'portee' && /carte/.test(x.error) && (await f('/api/demandes')).some(d => d.statut === 'ouverte' && /pour autoriser Drive/.test(d.titre)), JSON.stringify(x));
  const ac = await connecterServeur('perso');
  m = await f('/api/mail');
  check('Reconnecté : toutes les portées, plus rien à reconnecter, carte « autoriser » cochée', SCOPES.every(s => ac.scope.includes(s)) && !m.comptes[0].a_reconnecter && !(await f('/api/demandes')).some(d => d.statut === 'ouverte' && /pour autoriser Drive/.test(d.titre)), JSON.stringify(m.comptes[0]));

  // Lectures
  x = await ag('drive_recents', { max: 5 });
  check('drive_lister_recents : ordre « recency », fichiers partagés signalés', Array.isArray(x) && x[0]?.id === 'ficPrive1' && x[1]?.partage === true && G.gets.some(q => /orderBy=recency/.test(q)), JSON.stringify(x));
  x = await ag('sheets_lire', { id: 'ficSheet1' });
  check('sheets_lire sans plage : onglets + début du premier', x.onglets?.length === 2 && x.onglets[0].titre === 'Feuille 1' && x.valeurs?.[1]?.[1] === '3' && /Feuille 1/.test(x.plage), JSON.stringify(x));
  x = await ag('sheets_lire', { id: 'ficSheet1', plage: 'Totaux!A1:B2' });
  check('sheets_lire avec plage : la plage demandée', x.plage === 'Totaux!A1:B2', JSON.stringify(x));
  x = await ag('drive_telecharger', { id: 'ficPdf1' });
  const dl = x.chemin && join(sd, 'projets', pr.id, x.chemin);
  check('drive_telecharger : fichier écrit dans le dossier du projet (drive/), rien écrit chez Google', x.ok && /^drive\//.test(x.chemin) && dl && existsSync(dl) && readFileSync(dl, 'utf8') === '%PDF-1.4 faux' && G.ecritures.length === 0, JSON.stringify(x));
  x = await ag('drive_telecharger', { id: 'ficPdf1' });
  check('drive_telecharger : jamais par-dessus un fichier existant', x.ok && x.chemin !== dl.slice(join(sd, 'projets', pr.id).length + 1).replace(/\\/g, '/'), JSON.stringify(x));
  x = await ag('drive_telecharger', { id: 'ficPdf1', dossier: '../../dehors' });
  check('drive_telecharger : hors du projet refusé', x._code === 400, JSON.stringify(x));

  // Écritures directes (cible privée)
  const n0 = G.ecritures.length, cartes0 = (await f('/api/demandes')).length;
  x = await ag('drive_creer', { nom: 'Notes réunion', contenu: 'bonjour', type: 'document' });
  check('drive_creer (racine) : fait tout de suite, sans carte', x.ok === true && /créé dans Drive/.test(x.info) && G.ecritures.length === n0 + 1 && /mimeType.*document/.test(G.ecritures.at(-1).brut), JSON.stringify(x));
  x = await ag('drive_creer', { nom: 'Budget', contenu: 'a,b\n1,2', type: 'tableur', dossier_id: 'dossierPrive1' });
  check('drive_creer tableur dans un dossier privé : Google Sheet depuis un CSV, direct', x.ok === true && /text\/csv/.test(G.ecritures.at(-1).brut) && /spreadsheet/.test(G.ecritures.at(-1).brut), JSON.stringify(x));
  // Accents (essai réel du 07/12) : Doc / Sheet convertis = BOM en tête du contenu, sinon Drive lit en Latin-1 ; fichier texte : tel quel.
  x = await ag('drive_creer', { nom: 'Accents', contenu: 'création é à ç', type: 'document' });
  check('drive_creer Doc : contenu précédé du BOM (accents gardés à la conversion)', x.ok === true && String(G.ecritures.at(-1).brut).includes('﻿création é à ç'), JSON.stringify(x));
  x = await ag('drive_creer', { nom: 'accents.txt', contenu: 'création é à ç', type: 'texte' });
  check('drive_creer fichier texte : pas de BOM ajouté', x.ok === true && String(G.ecritures.at(-1).brut).includes('création é à ç') && !String(G.ecritures.at(-1).brut).includes('﻿'), JSON.stringify(x));
  x = await ag('drive_modifier', { id: 'ficPrive1', nom: 'Budget 2027', dossier_id: 'dossierPrive1' });
  const mv = G.ecritures.at(-1);
  check('drive_modifier (privé) : renommé + déplacé tout de suite', x.ok === true && mv.m === 'PATCH' && mv.corps.name === 'Budget 2027' && mv.q.addParents === 'dossierPrive1' && mv.q.removeParents === 'racine', JSON.stringify({ x, mv }));
  x = await ag('sheets_ecrire', { id: 'ficSheet1', plage: 'Feuille 1!A1', valeurs: [['Nom', 'Total'], ['B', '=2*3']] });
  const sw = G.ecritures.at(-1);
  check('sheets_ecrire (privé, remplacer) : PUT valeurs USER_ENTERED, direct', x.ok === true && sw.m === 'PUT' && /\/sheets\/v4\/spreadsheets\/ficSheet1\/values\/Feuille 1!A1$/.test(sw.chemin) && sw.q.valueInputOption === 'USER_ENTERED' && sw.corps.values[1][1] === '=2*3', JSON.stringify({ x, sw }));
  x = await ag('sheets_ecrire', { id: 'ficSheet1', plage: 'Feuille 1!A1', valeurs: [['C', 4]], mode: 'ajouter' });
  check('sheets_ecrire (ajouter) : append INSERT_ROWS', x.ok === true && /:append$/.test(G.ecritures.at(-1).chemin) && G.ecritures.at(-1).q.insertDataOption === 'INSERT_ROWS', JSON.stringify(x));
  x = await ag('docs_ajouter_texte', { id: 'ficPrive1', texte: '\nCompte rendu du 06/12' });
  check('docs_ajouter_texte (privé) : insertText en fin de document, direct', x.ok === true && /:batchUpdate$/.test(G.ecritures.at(-1).chemin) && G.ecritures.at(-1).corps.requests[0].insertText.endOfSegmentLocation, JSON.stringify(x));
  x = await ag('taches_ajouter', { titre: 'Rappeler le garage', echeance: '2026-12-09' });
  check('taches_ajouter : tâche créée tout de suite', x.ok === true && G.ecritures.at(-1).corps.title === 'Rappeler le garage' && G.ecritures.at(-1).corps.due === '2026-12-09T00:00:00.000Z', JSON.stringify(x));
  check('Écritures directes : aucune carte déposée', (await f('/api/demandes')).length === cartes0);

  // Cible partagée → carte, rien d'écrit
  const nP = G.ecritures.length;
  const carte = async (a, b, re) => { const r = await ag(a, b); const d = (await f('/api/demandes')).find(q => `Q${q.id}` === r.demande); return { r, d, ok: r.en_attente === true && !!d && re.test(d.titre) }; };
  let c = await carte('drive_modifier', { id: 'ficPartage1', contenu: 'v2' }, /fichier partagé.*Modifier le fichier Drive « Fichier ficPartage1 »/);
  check('drive_modifier sur un fichier PARTAGÉ : carte (raison dite), rien écrit', c.ok && G.ecritures.length === nP, JSON.stringify(c.r) + (c.d?.titre || ''));
  c = await carte('docs_ajouter_texte', { id: 'ficAutrui1', texte: 'x' }, /quelqu’un d’autre/);
  check('docs_ajouter_texte sur le Doc de quelqu’un d’autre : carte, rien écrit', c.ok && G.ecritures.length === nP, JSON.stringify(c.r) + (c.d?.titre || ''));
  c = await carte('sheets_ecrire', { id: 'ficSheetPartage1', plage: 'A1', valeurs: [['x']] }, /partagé.*Sheet « Fichier ficSheetPartage1 »/);
  check('sheets_ecrire sur un Sheet partagé : carte, rien écrit', c.ok && G.ecritures.length === nP, JSON.stringify(c.r) + (c.d?.titre || ''));
  c = await carte('drive_creer', { nom: 'Secret', contenu: 's', dossier_id: 'dossierPartage1' }, /partagé.*Créer dans ton Drive/);
  check('drive_creer dans un dossier PARTAGÉ : carte, rien écrit', c.ok && G.ecritures.length === nP, JSON.stringify(c.r) + (c.d?.titre || ''));
  c = await carte('drive_modifier', { id: 'ficPrive1', dossier_id: 'dossierPartage1' }, /dossier d’arrivée/);
  check('Déplacer un fichier privé vers un dossier partagé : carte, rien écrit', c.ok && G.ecritures.length === nP, JSON.stringify(c.r) + (c.d?.titre || ''));

  // Partage et corbeille : TOUJOURS une carte
  const part = await carte('drive_partager', { id: 'ficPrive1', email: 'claire@example.org', role: 'writer' }, /Action extérieure — Partager le fichier Drive « Fichier ficPrive1 » avec claire@example.org/);
  check('drive_partager (même fichier privé) : carte « Action extérieure », rien fait', part.ok && G.ecritures.length === nP, JSON.stringify(part.r) + (part.d?.titre || ''));
  const corb = await carte('drive_supprimer', { id: 'ficPrive1' }, /corbeille/);
  check('drive_supprimer (même fichier privé) : carte « corbeille », rien fait', corb.ok && G.ecritures.length === nP, JSON.stringify(corb.r) + (corb.d?.titre || ''));
  x = await ag('drive_partager', { id: 'ficPrive1', email: 'tout le monde' });
  check('drive_partager vers « tout le monde » : refusé avant toute carte', x._code === 400 && /email/.test(x.error));
  const { DatabaseSync } = await import('node:sqlite');
  const bdd = new DatabaseSync(join(sd, 'jacquard.db'), { readOnly: true });
  const detail = d => JSON.parse(bdd.prepare('SELECT detail FROM demandes WHERE id = ?').get(d.id).detail);
  check('Carte de partage marquée EXTÉRIEUR (jamais « toujours ») ; corbeille non extérieure', detail(part.d).input.effet_exterieur === true && (detail(part.d).raisons || []).some(r => /EXTÉRIEUR/.test(r)) && detail(corb.d).input.effet_exterieur === false && detail(corb.d).outil === 'google_drive_corbeille');
  bdd.close();
  const tentative = await fetch(`${B}/api/demandes/${part.d.id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN, 'x-jacquard-client': '1' }, body: JSON.stringify({ decision: 'oui' }) });
  await sleep(300);
  check('Un agent ne peut pas valider le partage', tentative.status >= 400 && G.ecritures.length === nP);
  await f(`/api/demandes/${part.d.id}`, { method: 'POST', body: { decision: 'oui' } });
  await f(`/api/demandes/${corb.d.id}`, { method: 'POST', body: { decision: 'oui' } });
  for (let i = 0; i < 60 && G.ecritures.length < nP + 2; i++) await sleep(100);
  const perm = G.ecritures.find(e => /permissions$/.test(e.chemin)), tr = G.ecritures.find(e => e.corps?.trashed === true);
  check('Après le clic de l’utilisateur : partage fait (sans e-mail de notification), corbeille faite', perm?.q.sendNotificationEmail === 'false' && perm.corps.emailAddress === 'claire@example.org' && !!tr, JSON.stringify(G.ecritures.slice(nP)));
  if (ko) console.log(journal.slice(-1500));

  // ================= 4. Catalogue identique pour tous les moteurs =================
  // Le garde (server/garde.mjs, NOYAU) apprend les 10 outils dans un commit à part : tant qu'il ne les connaît pas, mcp.mjs
  // les cache (DRIVE_CONNUS) et on vérifie qu'ils restent cachés partout ; dès qu'il les connaît, toutes les vérifications ci-dessous.
  const gardeDrive = NOMS_OUTILS_DRIVE.every(n => gardeConnait(n));
  if (!gardeDrive) console.log('  (garde.mjs ne connaît pas encore les outils Drive : on vérifie qu’ils restent cachés à tous les rôles)');
  check('Garde : les 10 outils connus ensemble, ou aucun (jamais à moitié)', gardeDrive || !NOMS_OUTILS_DRIVE.some(n => gardeConnait(n)), NOMS_OUTILS_DRIVE.filter(n => gardeConnait(n)).join());
  if (gardeDrive) {
  check('Garde : les 10 nouveaux outils sont connus (sinon refus « outil inconnu »)', NOMS_OUTILS_DRIVE.every(n => gardeConnait(n)), NOMS_OUTILS_DRIVE.filter(n => !gardeConnait(n)).join());
  const garde = readFileSync(join(ROOT, 'server', 'garde.mjs'), 'utf8');
  const srcExt = (garde.match(/const OUTILS_SOURCE_EXTERNE = new Set\(\[([^\]]+)\]/) || [])[1] || '';
  check('Garde : lectures Drive = contenu externe (fil marqué « exposé »)', NOMS_LECTURE_DRIVE.every(n => srcExt.includes(`'${n}'`)));
  const GARDE_ENV = { JACQUARD_DIRS: dir, JACQUARD_READ_DIRS: '', JACQUARD_TMP_DIR: dir, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_ASKLOG: '', JACQUARD_ALLOW: '', JACQUARD_SNAP: '', JACQUARD_MODE: '', JACQUARD_PERMISSIONS: '', JACQUARD_CENTRAL: '', JACQUARD_MCP_OK: '' };
  const juge = (tool, ti) => { const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name: tool, tool_input: ti, cwd: dir }), encoding: 'utf8', env: { ...process.env, ...GARDE_ENV, TMPDIR: dir } }); try { return JSON.parse(r.stdout || '{}').hookSpecificOutput || {}; } catch { return {}; } };
  const refusInconnu = NOMS_OUTILS_DRIVE.filter(n => /inconnu du garde/.test(juge(`mcp__jacquard__${n}`, { id: 'ficPrive1' }).permissionDecisionReason || '') || /inconnu du garde/.test(juge('mcp__jacquard__utiliser_outil', { nom: n, arguments: { id: 'ficPrive1' } }).permissionDecisionReason || ''));
  check('Garde (crochet réel) : aucun refus « outil inconnu », en direct ou par utiliser_outil', refusInconnu.length === 0, refusInconnu.join());
  }
  const outils = (role, env = {}) => new Promise(res => {
    const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_ROLE: role, JACQUARD_URL: B, JACQUARD_OUTILS_COMPLETS: '1', ...env } });
    // Lignes COMPLÈTES seulement (la réponse arrive en plusieurs morceaux).
    let o = ''; p.stdout.on('data', c => { o += c; const l = o.split('\n').slice(0, -1).find(x => x.includes('"id":2')); if (l) { p.kill(); res(JSON.parse(l).result.tools); } });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  });
  for (const role of ['fil', 'code', 'pilote', 'pilote_code', 'patron']) {
    const t = (await outils(role)).map(y => y.name);
    if (gardeDrive) check(`Rôle ${role} : les 10 outils Drive / Sheets / Docs / Tâches`, NOMS_OUTILS_DRIVE.every(n => t.includes(n)), NOMS_OUTILS_DRIVE.filter(n => !t.includes(n)).join());
    else check(`Rôle ${role} : outils Drive cachés tant que le garde ne les connaît pas`, !NOMS_OUTILS_DRIVE.some(n => t.includes(n)), NOMS_OUTILS_DRIVE.filter(n => t.includes(n)).join());
  }
  const tc = (await outils('coordination')).map(y => y.name);
  if (gardeDrive) check('Coordinateur : lecture (récents, Sheets) + ajouter une tâche ; il délègue les écritures de fichiers', ['drive_lister_recents', 'sheets_lire', 'taches_ajouter'].every(n => tc.includes(n)) && !tc.includes('drive_creer'), tc.filter(n => /drive|sheets|docs|taches/.test(n)).join());
  else check('Coordinateur : outils Drive cachés tant que le garde ne les connaît pas', !NOMS_OUTILS_DRIVE.some(n => tc.includes(n)), NOMS_OUTILS_DRIVE.filter(n => tc.includes(n)).join());
  // Claude, Gemini / Antigravity et Codex reçoivent le MÊME serveur MCP « jacquard » (server/mcp.mjs) : la liste ne dépend que
  // du rôle. Le modèle local passe par le même serveur avec RETIRES_LOCAL en moins, en mode différé (utiliser_outil).
  check('Modèle local : aucun outil Drive retiré (RETIRES_LOCAL)', !NOMS_OUTILS_DRIVE.some(n => RETIRES_LOCAL.includes(n)));
  const tl = await outils('fil', { JACQUARD_OUTILS_COMPLETS: '', JACQUARD_OUTILS_MODE: 'differe', JACQUARD_OUTILS_RETIRES: RETIRES_LOCAL.join(','), JACQUARD_OUTILS_ESSENTIELS: 'demander_a_utilisateur,lire_memoire' });
  const catalogue = tl.find(y => y.name === 'chercher_outil')?.description || '';
  if (gardeDrive) check('Modèle local (mode différé) : les 10 outils au catalogue de chercher_outil, appelables par utiliser_outil', NOMS_OUTILS_DRIVE.every(n => catalogue.includes(n)) && tl.some(y => y.name === 'utiliser_outil'), NOMS_OUTILS_DRIVE.filter(n => !catalogue.includes(n)).join());
  else check('Modèle local : outils Drive absents du catalogue tant que le garde ne les connaît pas', !NOMS_OUTILS_DRIVE.some(n => catalogue.includes(n)), NOMS_OUTILS_DRIVE.filter(n => catalogue.includes(n)).join());
  const fourn = ['claude-cli', 'agy-cli', 'codex-cli'].map(n => readFileSync(join(ROOT, 'server', 'providers', `${n}.mjs`), 'utf8'));
  check('Claude, Antigravity, Codex : même serveur MCP « jacquard » (aucune liste d’outils propre au moteur)', fourn.every(s => /mcp\.mjs|mcp_servers|mcpConfig|mcp-config|JACQUARD_MCP/.test(s)));

  // ================= 5. Routage =================
  check('Demande « Drive / Sheets / Docs » : capacité google exigée', ['range ça dans mon Drive', 'mets à jour mon Google Sheet', 'ajoute au Google Doc'].every(t => besoinsDuTour(t).has('google')) && !besoinsDuTour('fais un plan').has('google'));
  check('Les 4 moteurs ont les outils Google ; un fournisseur sans outils de Jacquard non', ['claude-cli', 'agy-cli', 'codex-cli', 'openai-local'].every(t => moteurPeut({ type: t }, 'google')) && !moteurPeut({ type: 'openai-local', outils_jacquard_local: false }, 'google'));
  const ch = ordonnerParCapacites([{ provider: { id: 'lm', type: 'openai-local', outils_jacquard_local: false }, model: 'qwen' }, { provider: { id: 'agy', type: 'agy-cli' }, model: 'gemini' }], new Set(['google']));
  check('Routage : un moteur sans outils de Jacquard passe derrière un moteur qui les a', ch.change && ch.chain[0].provider.id === 'agy', JSON.stringify(ch));
} catch (e) {
  ko++; console.log('ÉCHEC (exception)', e.stack);
} finally {
  if (srv) srv.kill();
  fauxGoogle.close();
  await sleep(200);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
