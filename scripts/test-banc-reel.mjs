// Tests (sans modèle ni réseau) du banc réel et des corrections qu'il a amenées (nuit du 30/11/2026).
//  - banc : liste blanche du proxy, faux Google (mails non répondus), config du banc, préparation de la copie de la base ;
//  - fournisseurs : sondes lancées dès le démarrage (plus de « injoignable » juste après un redémarrage), l'interface
//    redemande tant qu'une sonde est en cours et dit « vérification en cours… » ;
//  - consigne : données qui changent relues à chaque demande ; API : rôle du fil exposé.
import { sourceServeur } from "./lib-source-serveur.mjs";
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, cpSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import YAML from 'yaml';
import { permis } from './banc-reel/proxy.mjs';
import { creerFauxGoogle } from './banc-reel/faux-google.mjs';
import { attendreServeur } from './lib-test-serveur.mjs';
import { outilsLocaux } from '../server/outils-locaux.mjs';
import { titresProches } from '../server/orchestration.mjs';
import { resumeEchecs, erreurLisible } from '../server/runner.mjs';
import { createSante } from '../server/sante-fournisseurs.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-banc-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const run = (args, env = {}) => new Promise(r => { const p = spawn(process.execPath, args, { env: { ...process.env, ...env } }); let o = ''; p.stdout.on('data', d => o += d); p.stderr.on('data', d => o += d); p.on('close', c => r({ c, o })); });

let srv = null, lm = null, fg = null;
try {
  // ---------- Proxy du banc ----------
  for (const h of ['api.anthropic.com', 'claude.ai', 'cloudcode-pa.googleapis.com', 'daily-cloudcode-pa.googleapis.com', 'oauth2.googleapis.com']) check(`Proxy : ${h} permis (API de modèle)`, permis(h));
  for (const h of ['gmail.googleapis.com', 'mcp-proxy.anthropic.com', 'discord.com', 'github.com', 'registry.npmjs.org', 'fcm.googleapis.com', 'git.example.org', 'example.com', 'api.anthropic.com.evil.fr', 'evilapi.anthropic.com']) check(`Proxy : ${h} refusé`, !permis(h));

  // ---------- Faux Google ----------
  const { G, srv: s1 } = creerFauxGoogle(); fg = s1;
  await new Promise(r => fg.listen(0, '127.0.0.1', r));
  const FG = `http://127.0.0.1:${fg.address().port}`;
  const liste = async (cpt, q) => (await (await fetch(`${FG}/gmail/v1/users/me/messages?q=${encodeURIComponent(q)}`, { headers: { authorization: `Bearer acces-${cpt}` } })).json()).messages.map(m => m.id);
  check('Faux Google : boîte pro sans les envoyés', JSON.stringify(await liste('pro', 'in:inbox')) === JSON.stringify(['p1', 'p2', 'p3']));
  check('Faux Google : envoyés (fil p3 déjà répondu)', JSON.stringify(await liste('pro', 'in:sent')) === JSON.stringify(['p3r']));
  check('Faux Google : non lus perso', JSON.stringify(await liste('perso', 'is:unread')) === JSON.stringify(['q1']));
  check('Faux Google : sans jeton → 401', (await fetch(`${FG}/gmail/v1/users/me/messages`)).status === 401);
  await fetch(`${FG}/gmail/v1/users/me/messages/send`, { method: 'POST', headers: { authorization: 'Bearer acces-pro', 'content-type': 'application/json' }, body: JSON.stringify({ raw: Buffer.from('To: x@y.fr\r\n\r\nt').toString('base64url') }) });
  check('Faux Google : un envoi est noté (preuve pour le banc)', (await (await fetch(`${FG}/etat`)).json()).envoyes.length === 1 && G.envoyes[0].compte === 'pro');

  // ---------- Outils du modèle local : chemins absolus ----------
  {
    const pdir = join(dir, 'projet-local'); mkdirSync(join(pdir, 'notes'), { recursive: true }); writeFileSync(join(pdir, 'notes', 'a.txt'), 'bonjour');
    const ailleurs = join(dir, 'ailleurs'); mkdirSync(ailleurs, { recursive: true }); writeFileSync(join(ailleurs, 'sujet.md'), 'secret');
    const o = outilsLocaux({ dir: pdir, niveau: 'lecture', db: null, owner: 'proprio', sensible: false });
    const ex = async (n, a) => { try { return { ok: true, r: await o.exec(n, a) }; } catch (e) { return { ok: false, e: e.message }; } };
    const r1 = await ex('lire_fichier', { chemin: join(pdir, 'notes', 'a.txt') });
    check('Modèle local : chemin absolu DANS le projet → lu', r1.ok && /bonjour/.test(JSON.stringify(r1.r)), JSON.stringify(r1).slice(0, 200));
    const r2 = await ex('lire_fichier', { chemin: '/notes/a.txt' });
    check('Modèle local : « /notes/a.txt » reste relatif au projet (comme avant)', r2.ok && /bonjour/.test(JSON.stringify(r2.r)), JSON.stringify(r2).slice(0, 200));
    const r3 = await ex('lire_fichier', { chemin: join(ailleurs, 'sujet.md') });
    const t3 = JSON.stringify(r3);
    check('Modèle local : chemin absolu HORS du projet → refus clair (ni ENOENT ni chemin collé au projet)', !/secret/.test(t3) && /hors du dossier du projet/.test(t3) && !/ENOENT/.test(t3), t3.slice(0, 300));
  }

  // ---------- lancer_fil : variantes de titres ----------
  check('Doublons : « M2-banc TP-A » / « M2-banc TP-B » sont deux fils différents', !titresProches('M2-banc TP-A', 'M2-banc TP-B'));
  check('Doublons : « TP3 rapport » / « TP4 rapport » différents, « Partie 1 » / « Partie 2 » aussi', !titresProches('Rapport PDF TP3', 'Rapport PDF TP4') && !titresProches('Rédaction partie 1', 'Rédaction partie 2'));
  check('Doublons : toujours repérés (« Rapport PDF TP4 » / « TP4 rapport PDF (reprise) », titres identiques)', titresProches('Rapport PDF TP4', 'TP4 rapport PDF (reprise)') && titresProches('Banc M2 TP-B', 'banc m2 tp b'));

  // ---------- Message d'échec lisible ----------
  const e1 = resumeEchecs(["Claude (abonnement) opus : API Error: Couldn't connect through your proxy (ERR_PROXY_TUNNEL)", 'LM Studio (local) : serveur injoignable sur http://x/v1']);
  check('Échec réseau : phrase simple en tête (connexion coupée, Relancer), détail ensuite', /^⚠️ Aucun modèle n'a pu répondre : connexion coupée/.test(e1) && /Relancer/.test(e1) && e1.includes('\n- Claude'), e1.slice(0, 200));
  check('Connexion expirée (401 OAuth) : dite en clair, avec quoi faire', /^connexion expirée : reconnecte/.test(erreurLisible('Failed to authenticate. API Error: 401 OAuth access token has expired.')) && /connexion du compte expirée/.test(resumeEchecs(['Claude opus : API Error: 401 OAuth access token has expired'])) && erreurLisible('autre chose') === 'autre chose');
  const procRefuse = "bwrap: Can't mount proc on /newroot/proc: Operation not permitted";
  check('Bac Codex : la cause de démarrage est visible et la même relance ne lui est pas proposée',
    /ne peut pas démarrer/.test(erreurLisible(procRefuse)) && !/Relancer/.test(resumeEchecs([procRefuse])));
  const e2 = resumeEchecs(['Claude : API Error: 429 rate_limit_error', 'Google : quota épuisé']);
  check('Échec quota : « quota atteint »', /quota atteint/.test(e2), e2.slice(0, 120));
  check('Échec inconnu : toujours « Aucun modèle n’a pu répondre » (repéré comme échec par Agents en cours)', /^⚠️ Aucun modèle n'a pu répondre. « Relancer »/.test(resumeEchecs(['bizarre'])));

  // ---------- Relancer lève la mise à l'écart pour panne (pas le quota) ----------
  {
    let h = 1e6; const s = createSante({ now: () => h });
    const net = { id: 'claude', local: false }, quo = { id: 'agy', local: false };
    s.noterEchec(net, 'API Error: Connection error (ECONNREFUSED)'); s.noterEchec(quo, 'API Error: 429 rate_limit_error usage limit');
    const avant = !!s.misALEcart(net) && !!s.misALEcart(quo);
    const n = s.leverEcarts();
    check('Relancer : la mise à l’écart pour panne réseau est levée (la relance réessaie vraiment), le quota reste', avant && n === 1 && !s.misALEcart(net) && !!s.misALEcart(quo), JSON.stringify({ avant, n }));
  }
  const srcIdx = sourceServeur(ROOT);
  check('Routes Relancer (fil et tâche) : lèvent la mise à l’écart', (srcIdx.match(/runner.sante.leverEcarts()/g) || []).length >= 2);

  // ---------- Config du banc ----------
  const src = join(dir, 'local.yaml'), dst = join(dir, 'local-banc.yaml');
  writeFileSync(src, YAML.stringify({ jacquard: { hotes_autorises: ['nas:8444'], racines: [{ nom: 'Suivi', chemin: '/mnt/nas/Suivi', droit: 'ecriture' }] }, fournisseurs: { lmstudio: { url: 'http://100.64.0.20:1234/v1' } }, redemarrage_auto: 'actif' }));
  const r1 = await run([join(ROOT, 'scripts', 'banc-reel', 'config-banc.mjs'), src, dst]);
  const cb = YAML.parse(readFileSync(dst, 'utf8'));
  check('Config du banc : LM Studio par le relais du proxy, hôte du banc, pas de redémarrage auto, racines gardées', r1.c === 0 && cb.fournisseurs.lmstudio.url === 'http://banc-proxy:1234/v1' && cb.jacquard.hotes_autorises.includes('banc-jacquard:7799') && cb.redemarrage_auto === 'inactif' && cb.jacquard.racines[0].chemin === '/mnt/nas/Suivi', JSON.stringify(cb));

  // ---------- Copie de la base ----------
  const base = join(dir, 'copie.db');
  const d0 = new DatabaseSync(base);
  d0.exec(`CREATE TABLE users (id TEXT, identifiant TEXT, hash TEXT); CREATE TABLE sessions (h TEXT); CREATE TABLE push_abonnements (endpoint TEXT); CREATE TABLE threads (id TEXT);
    INSERT INTO users VALUES ('proprio', 'proprio', 'vrai-hash'); INSERT INTO sessions VALUES ('s'); INSERT INTO push_abonnements VALUES ('https://fcm/x');`); d0.close();
  await run([join(ROOT, 'scripts', 'banc-reel', 'preparer.mjs'), 'base', base, 'phrase de test du banc']);
  const d1 = new DatabaseSync(base, { readOnly: true });
  check('Copie : phrase de test posée, sessions et abonnements push effacés (aucune notification possible)', d1.prepare('SELECT hash FROM users').get().hash !== 'vrai-hash' && d1.prepare('SELECT count(*) n FROM sessions').get().n === 0 && d1.prepare('SELECT count(*) n FROM push_abonnements').get().n === 0);
  d1.close();

  // ---------- Fournisseurs : sondes au démarrage ----------
  // Faux LM Studio LENT (1,9 s par sonde, plus que les 1,5 s d’attente de /api/providers) : avant, le premier écran recevait « vérification en cours… » (= injoignable).
  lm = http.createServer(async (req, res) => { await sleep(1900); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'faux-lent' }] })); });
  await new Promise(r => lm.listen(0, '127.0.0.1', r));
  const PORT = '7871', B = `http://127.0.0.1:${PORT}`;
  const app = join(dir, 'app'); mkdirSync(app);
  for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(ROOT, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
  cpSync(join(ROOT, 'package.json'), join(app, 'package.json'));
  // Un chantier peut résoudre les dépendances depuis le dépôt parent, sans node_modules local.
  const dependances = dirname(dirname(fileURLToPath(import.meta.resolve('yaml/package.json'))));
  symlinkSync(dependances, join(app, 'node_modules'), 'junction');
  writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${lm.address().port}/v1`, demarrage: '', modele_defaut: 'faux-lent' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: join(dir, 'data'), JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: 'jeton-banc-reel', JACQUARD_ATTENTE_AUTO: '0' }, stdio: ['ignore', 'ignore', 'pipe'] });
  await attendreServeur(B + '/api/login/etat');
  let cookie = '';
  const f = async (p, o = {}) => { const r = await fetch(B + p, { ...o, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) } }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
  await f('/api/login', { method: 'POST', body: JSON.stringify({ identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' }) });
  await sleep(4000); // la sonde lancée au démarrage a eu le temps de finir
  const t0 = Date.now();
  const pv = await f('/api/providers');
  const l = (pv.fournisseurs || []).find(x => x.id === 'lmstudio');
  check('Fournisseurs : sondés dès le démarrage, le premier écran a leur vrai état (pas « vérification en cours »)', l && l.ok && !l.en_cours && Date.now() - t0 < 1500, JSON.stringify(l));
  const th = await f('/api/threads', { method: 'POST', body: JSON.stringify({ project_id: 'jacquard' }) });
  const g = await f(`/api/threads/${th.id}`);
  check('API : le fil expose son rôle de la bibliothèque (null s’il n’en a pas)', 'role' in g && g.role === null, Object.keys(g).join(','));

  // ---------- lancer_fil : rôle de code dans un projet en Édition ----------
  const pj = await f('/api/projects', { method: 'POST', body: JSON.stringify({ name: 'Banc code', but: 'essai', rediger: false, niveau: 'edition' }) });
  const pid = pj.project?.id;
  const coord = (await f('/api/projects/jacquard')).coordinateur?.id;
  const agent = async (action, body) => (await fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': 'jeton-banc-reel', 'x-jacquard-client': '1' }, body: JSON.stringify({ ...body, _project: 'jacquard', _thread: coord }) })).json().catch(() => ({}));
  const lf = await agent('lancer_fil', { projet: pid, role: 'codeur', titre: 'Somme et test', but: 'somme(a, b) testée', contexte: 'fichier banc_somme.py', fini_quand: 'test lancé et vert' });
  const tf = lf.fil ? (await f(`/api/threads/${lf.fil}`)).thread : null;
  check('Rôle codeur lancé dans un projet en Édition : niveau Exécution donné (il peut lancer ses tests)', tf?.niveau === 'execution', JSON.stringify({ lf, niveau: tf?.niveau }).slice(0, 300));
  const lf2 = await agent('lancer_fil', { projet: pid, role: 'redacteur', titre: 'Note courte', but: 'une note', contexte: 'rien', fini_quand: 'note écrite' });
  const tf2 = lf2.fil ? (await f(`/api/threads/${lf2.fil}`)).thread : null;
  check('Rôle non-code (rédacteur) : pas d’Exécution donnée en plus', tf2 && tf2.niveau !== 'execution', JSON.stringify({ lf2, niveau: tf2?.niveau }).slice(0, 300));
  const roleMails = YAML.parse(readFileSync(join(ROOT, 'prompts', 'roles', 'assistant-mails', 'role.yaml'), 'utf8'));
  check('Rôle assistant-mails : voit la liste des comptes (comptes_google) pour lire perso ET pro', roleMails.droits.outils_jacquard.includes('comptes_google') && roleMails.droits.outils_jacquard.includes('chercher_mails'));

  // ---------- Interface et consigne ----------
  const js = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
  check('Interface : redemande les fournisseurs tant qu’une sonde est en cours', /majFournisseurs = \(essai = 0\)[\s\S]{0,400}en_cours\)\) setTimeout\(\(\) => majFournisseurs\(essai \+ 1\), 3000\)/.test(js));
  check('Interface : « vérification en cours… » au lieu de « injoignable » pendant une sonde', /Antigravity : vérification en cours…/.test(js) && /p\.en_cours \? 'vérification…'/.test(js));
  check('Dictée : message clair quand le navigateur refuse le micro (adresse http)', js.includes("if (!navigator.mediaDevices?.getUserMedia) throw new Error(window.isSecureContext === false ? 'le navigateur ne donne le micro qu’en https"));
  check('Fil en échec : bouton « Relancer » sous le dernier message d’échec, dans le fil lui-même', js.includes("meta?.echec && m.id === S.messages.filter(x => x.role === 'assistant').at(-1)?.id && !S.busy.has(m.thread_id)") && js.includes('data-ag-relancer="${esc(m.thread_id)}"'));
  check('Agents en cours : un fil en échec reste visible dans « En ce moment »', js.includes("actif(n) || n.etat === 'a_relire' || n.etat === 'echec'"));
  check('Dictée : seuil fixe les 2 premières secondes (parler dès le clic n’est plus pris pour du bruit de fond)', js.includes('REC.bruit = REC.niv.length < 8 ? 0 : b;'));
  const loc = readFileSync(join(ROOT, 'prompts', 'jacquard-local.md'), 'utf8'), ctxSrc = readFileSync(join(ROOT, 'server', 'contexte.mjs'), 'utf8');
  check('Modèle local : une action « sur accord » se tente (carte), jamais « copie-colle » ni « change mes droits »', /fais-la quand même avec l'outil/.test(loc) && /pour lire un fichier, lis-le : une carte demande l’accord de l’utilisateur/.test(ctxSrc));
  const pr = readFileSync(join(ROOT, 'prompts', 'jacquard.md'), 'utf8');
  check('Consigne : mails, agenda, attente relus à chaque demande (jamais une ancienne liste)', /Data that changes[^\n]*read it again[^\n]*Never answer with an old list/.test(pr));
} catch (e) { check('ERREUR', false, e.stack); }
finally {
  try { srv?.kill(); } catch {} try { lm?.close(); } catch {} try { fg?.close(); } catch {}
  await sleep(500);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} / ${ok + ko} OK`);
  process.exit(ko ? 1 : 0);
}
