// Connecteurs Google sans interrupteur par projet (08/12, fix/google-sans-interrupteur-projet, server/google-partout.mjs).
// SANS réseau : faux serveur Google local, jamais de vrai compte.
// 1) règle pure : projet ordinaire = partout ; désactivé (hérité) = refus ; sensible / sous sensible = comme avant ;
// 2) serveur : compte avec le droit → disponible dans tous les projets (même un sous-projet sans rien coché), le compte qui a
//    le droit est choisi ; compte sans le droit → refus clair « reconnecte ton compte » + UNE carte serveur ;
//    projet désactivé → refus ; projet sensible → comportement d'avant ;
// 3) plus de carte d'agent « Autoriser Google Drive pour Jacquard » ; regler_connecteurs « activer drive » = rien à faire, aucune carte.
// Lancer : node --no-warnings scripts/test-google-partout.mjs
import { attendreServeur } from './lib-test-serveur.mjs';
process.env.JACQUARD_GOOGLE_PORTEES = 'minimales';
import { openDb } from '../server/db.mjs';
import { googleDisponible, connecteursEffectifs, compteAvecDroit, regimeGoogle } from '../server/google-partout.mjs';
import { validerDemande } from '../server/attente.mjs';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-google-partout-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };

// ---------- 1. Règle pure ----------
{
  const db = openDb(join(dir, 'regle.db'));
  const cree = (id, parent_id = 'jacquard', o = {}) => db.createProject({ id, name: id, parent_id, ...o });
  if (!db.getProject('jacquard')) db.createProject({ id: 'jacquard', name: 'Jacquard', parent_id: null, kind: 'racine' });
  cree('ordinaire'); cree('enfant', 'ordinaire'); cree('coupe'); cree('sous-coupe', 'coupe'); cree('secret', 'jacquard', { sensible: 1 }); cree('sous-secret', 'secret'); cree('sous-secret-coche', 'secret');
  db.updateProject('coupe', { connecteurs_off: ['drive'] });
  db.updateProject('sous-secret-coche', { connecteurs: ['drive'] });
  const CAT = { gmail: { serveur: 'claude_ai_Gmail' }, agenda: { serveur: 'claude_ai_Google_Calendar' }, drive: { serveur: 'claude_ai_Google_Drive' }, slack: { serveur: 'claude_ai_Slack' }, mail: { interne: true }, taches: { interne: true } };
  check('règle : projet ordinaire sans rien coché → Drive disponible', googleDisponible(db, 'ordinaire', 'drive').ok);
  check('règle : sous-projet sans rien coché → disponible', googleDisponible(db, 'enfant', 'drive').ok && googleDisponible(db, 'enfant', 'mail').ok && googleDisponible(db, 'enfant', 'agenda').ok);
  const d = googleDisponible(db, 'coupe', 'drive');
  check('règle : Drive désactivé sur le projet → refus « désactivé »', !d.ok && d.code === 'desactive' && /désactivé pour ce projet/.test(d.raison), JSON.stringify(d));
  check('règle : désactivé sur le parent → refusé aussi au sous-projet', googleDisponible(db, 'sous-coupe', 'drive').code === 'desactive');
  check('règle : désactiver Drive ne coupe pas l’agenda', googleDisponible(db, 'coupe', 'agenda').ok);
  check('règle : projet sensible → refus (comme avant)', googleDisponible(db, 'secret', 'drive').code === 'sensible');
  check('règle : sous un projet sensible, rien coché → refus (comme avant)', googleDisponible(db, 'sous-secret', 'drive').code === 'non_active' && !regimeGoogle(db, 'sous-secret').partout);
  check('règle : sous un projet sensible, Drive coché → disponible (comme avant)', googleDisponible(db, 'sous-secret-coche', 'drive').ok);
  check('règle : projet inconnu → refus', !googleDisponible(db, 'nexiste-pas', 'drive').ok);
  const eff = connecteursEffectifs(db, 'ordinaire', CAT);
  check('runner : outils claude.ai Gmail, Agenda, Drive donnés partout, pas Slack', ['gmail', 'agenda', 'drive'].every(k => eff.includes(k)) && !eff.includes('slack') && !eff.includes('mail'), JSON.stringify(eff));
  check('runner : Drive désactivé → retiré des outils du projet', !connecteursEffectifs(db, 'coupe', CAT).includes('drive') && connecteursEffectifs(db, 'coupe', CAT).includes('gmail'));
  check('runner : projet sensible → seulement sa liste (vide)', connecteursEffectifs(db, 'secret', CAT).length === 0);
  check('runner : internes (mail, tâches) listés pour le résumé d’accès', connecteursEffectifs(db, 'ordinaire', CAT, { internes: true }).includes('mail'));
  const etat = { comptes: [{ compte: 'perso', connecte: true, services: {} }, { compte: 'pro', connecte: true, services: { drive: { lecture: true } } }] };
  check('compte par défaut : celui qui a le droit (pro), pas le premier', compteAvecDroit(etat, 'drive', 'lecture', ['perso', 'pro']) === 'pro');
  check('compte par défaut : aucun n’a le droit → le premier (refus clair ensuite)', compteAvecDroit(etat, 'tasks', 'lecture', ['perso', 'pro']) === 'perso');
  try { db.raw.close?.(); } catch {}
}

// ---------- 2. Cartes d'agent inutiles ----------
for (const t of ['Autoriser Google Drive pour Jacquard', 'Activer Drive pour le projet Candidatures', 'Reconnecter le compte Google pro avec le droit Drive', 'Donner l’accès à Gmail au projet Brumes'])
  check(`carte d’agent refusée : « ${t} »`, /pas de carte pour un accès Google/.test(String(validerDemande({ type: 'geste', titre: t, detail: 'x' }))));
check('carte serveur « Reconnecter le compte Google … pour autoriser Drive » : acceptée', validerDemande({ type: 'geste', titre: 'Reconnecter le compte Google « perso » pour autoriser Drive', detail: 'x', carteServeur: true }) === null);
for (const t of ['Partager le fichier Drive avec Paul ?', 'Installer Python sur le PC', 'Connecter la manette ESP32', 'Relire le rapport docs/x.md'])
  check(`autre carte acceptée : « ${t} »`, !/accès Google/.test(String(validerDemande({ type: t.endsWith('?') ? 'accord' : t.startsWith('Relire') ? 'relecture' : 'geste', titre: t, detail: 'x' }) || '')));

// ---------- 3. Serveur avec faux Google ----------
const G = { codes: new Map(), gets: [] };
const fauxGoogle = http.createServer((req, res) => {
  let d = ''; req.on('data', c => d += c); req.on('end', () => {
    const u = new URL(req.url, 'http://x'), chemin = u.pathname;
    const rep = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (chemin === '/token') {
      const p = new URLSearchParams(d);
      if (p.get('grant_type') === 'authorization_code') { const c = G.codes.get(p.get('code')); if (!c) return rep(400, { error: 'invalid_grant' }); return rep(200, { access_token: `acces-${c.compte}`, refresh_token: `RAFRAICHIR-${c.compte}`, expires_in: 3600, scope: c.scope }); }
      return rep(200, { access_token: 'acces-neuf', expires_in: 3600 });
    }
    if (!/^Bearer acces-/.test(req.headers.authorization || '')) return rep(401, { error: { message: 'pas de jeton' } });
    G.gets.push({ chemin, jeton: req.headers.authorization });
    if (chemin.endsWith('/profile')) return rep(200, { emailAddress: 'x@example.org' });
    if (chemin === '/drive/v3/files') return rep(200, { files: [{ id: 'ficDoc1', name: 'Budget 2026', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-11-20T10:00:00Z', webViewLink: 'https://drive.example/ficDoc1' }] });
    rep(404, { error: { message: `inconnu ${chemin}` } });
  });
});
await new Promise(r => fauxGoogle.listen(0, '127.0.0.1', r));
const FG = `http://127.0.0.1:${fauxGoogle.address().port}`;
const accepter = (url, compte) => { const u = new URL(url); const code = `code-${Math.random().toString(36).slice(2)}`; const scope = u.searchParams.get('scope'); G.codes.set(code, { compte, scope }); return { code, state: u.searchParams.get('state') }; };
const RETOUR = 'https://nas.example.ts.net:8444/oauth/google';
const CLIENT = JSON.stringify({ web: { client_id: 'id-test', client_secret: 'SECRET', redirect_uris: [RETOUR] } });

let srv;
try {
  const PORT = '7868', B = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-partout', sd = join(dir, 'serveur');
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: sd, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0', JACQUARD_GMAIL_DIR: join(sd, 'google'), JACQUARD_TEST_GOOGLE: FG }, stdio: ['ignore', 'ignore', 'pipe'] });
  let journal = ''; srv.stderr.on('data', c => journal += c);
  await attendreServeur(B + '/api/login/etat');
  let cookie = '';
  const f = async (p, { method = 'GET', body } = {}) => { const rr = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = rr.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const t = await rr.text(); let j; try { j = JSON.parse(t); } catch { j = { texte: t }; } if (j && typeof j === 'object' && !Array.isArray(j)) j._code = rr.status; return j; };
  const agent = async (action, body, th, projet) => { const rr = await fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ ...body, _project: projet, _thread: th }) }); const j = await rr.json().catch(() => ({})); if (j && typeof j === 'object' && !Array.isArray(j)) j._code = rr.status; return j; };
  const ouvertes = async () => (await f('/api/demandes')).filter(d => d.statut === 'ouverte');
  const connecter = async (id, services) => { const c = await f(`/api/mail/${id}/connexion`, { method: 'POST', body: { services } }); const a = accepter(c.url, id); await fetch(`${B}/oauth/google?code=${a.code}&state=${encodeURIComponent(a.state)}`); };
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const projet = async (name, parent_id) => (await f('/api/projects', { method: 'POST', body: { name, rediger: false, ...(parent_id ? { parent_id } : {}) } })).project;
  const A = await projet('Bureau'), C = await projet('Sous-bureau', A.id), D = await projet('Coupé'), S = await projet('Secret');
  const fil = async p => (await f('/api/projects/' + p.id)).coordinateur.id;
  const [fA, fC, fD, fS] = await Promise.all([A, C, D, S].map(fil));
  check('serveur : aucun connecteur coché sur les projets créés', [A, C, D, S].every(p => JSON.parse(p.connecteurs || '[]').length === 0), JSON.stringify([A, C].map(p => p.connecteurs)));

  await f('/api/mail/client', { method: 'POST', body: { json: CLIENT.replace(RETOUR, `${B}/oauth/google`) } });
  await f('/api/mail/comptes', { method: 'POST', body: { nom: 'perso' } });
  await connecter('perso', []);
  let x = await agent('drive_chercher', { requete: 'budget' }, fA, A.id);
  check('compte sans le droit Drive : refus clair « reconnecte ton compte » (pas « non activé pour ce projet »)', x._code === 409 && x.google === 'portee' && /reconnecte/i.test(x.error) && !/non activé pour ce projet/.test(x.error), JSON.stringify(x));
  check('compte sans le droit : UNE carte serveur « Reconnecter … pour autoriser Drive »', (await ouvertes()).filter(d => /pour autoriser Drive/.test(d.titre)).length === 1);
  await f('/api/mail/comptes', { method: 'POST', body: { nom: 'pro' } });
  await connecter('pro', ['drive']);
  x = await agent('drive_chercher', { requete: 'budget' }, fA, A.id);
  check('compte avec le droit : Drive disponible sans rien cocher, compte qui a le droit choisi', Array.isArray(x) && x[0]?.nom === 'Budget 2026' && /acces-pro/.test(G.gets.at(-1)?.jeton || ''), JSON.stringify(x));
  x = await agent('drive_chercher', { requete: 'budget' }, fC, C.id);
  check('compte avec le droit : disponible aussi dans un sous-projet', Array.isArray(x) && x[0]?.nom === 'Budget 2026', JSON.stringify(x));
  x = await agent('mails', { requete: 'x' }, fA, A.id);
  check('messagerie : plus de refus « non activée pour ce projet »', x._code !== 403, JSON.stringify(x));

  let up = await f(`/api/projects/${D.id}`, { method: 'PATCH', body: { connecteurs_off: ['drive', 'pas-un-connecteur'] } });
  check('Réglages : désactiver Drive sur un projet (sans phrase), liste nettoyée', up._code === 200 && JSON.parse(up.connecteurs_off).join() === 'drive', JSON.stringify(up));
  x = await agent('drive_chercher', { requete: 'budget' }, fD, D.id);
  check('projet désactivé : refus « désactivé pour ce projet »', x._code === 403 && x.connecteur === 'desactive' && /désactivé pour ce projet/.test(x.error), JSON.stringify(x));
  up = await f(`/api/projects/${D.id}`, { method: 'PATCH', body: { connecteurs_off: [] } });
  x = await agent('drive_chercher', { requete: 'budget' }, fD, D.id);
  check('projet réactivé : de nouveau disponible', up._code === 200 && Array.isArray(x) && x.length === 1, JSON.stringify(x));

  up = await f(`/api/projects/${S.id}`, { method: 'PATCH', body: { sensible: true } });
  x = await agent('drive_chercher', { requete: 'budget' }, fS, S.id);
  check('projet sensible : refus, comme avant', x._code === 403 && x.connecteur === 'sensible', JSON.stringify(x));
  x = await agent('mails', { requete: 'x' }, fS, S.id);
  check('projet sensible : messagerie refusée, comme avant', x._code === 403, JSON.stringify(x));

  // Cartes inutiles : un agent ne dépose plus « Autoriser Google Drive pour Jacquard » ; regler_connecteurs n'en crée pas.
  const n0 = (await ouvertes()).length;
  x = await agent('demander_a_utilisateur', { type: 'geste', titre: 'Autoriser Google Drive pour Jacquard', detail: 'Reconnecte ton compte en cochant Drive.' }, fA, A.id);
  check('demander_a_utilisateur « Autoriser Google Drive pour Jacquard » : refusé, aucune carte', !x.numero && /accès Google/.test(x.error || '') && (await ouvertes()).length === n0, JSON.stringify(x));
  const racine = (await f('/api/projects')).find?.(p => !p.parent_id) || { id: 'jacquard' };
  const fR = await fil(racine);
  x = await agent('connecteurs', { projet: A.id, activer: ['drive'] }, fR, racine.id);
  check('regler_connecteurs activer Drive : déjà disponible partout, aucune carte', x.ok && x.inchange && /tous les projets/.test(x.info) && (await ouvertes()).length === n0, JSON.stringify(x));
  if (ko) console.log(journal.split('\n').slice(-30).join('\n'));
} finally {
  srv?.kill(); fauxGoogle.close(); await sleep(500);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(`\ntest-google-partout : ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
