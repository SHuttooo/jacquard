// Lot A (30/11, retours de l’utilisateur) :
//   1. rôle « chercheur » : écrit SES livrables dans donnees/ du projet et nulle part ailleurs (ni Bash, ni chantier, ni
//      racines), même rangé sous Jacquard ; pages qui refusent les robots relues par telecharger (texte, navigateur sans tête
//      en GET seulement, relais qui refuse le réseau local) ;
//   2. lire_fil : compte rendu d'un sous-fil rendu entier (15 000 car.), message coupé lisible par morceaux, total borné ;
//   3. (retiré le 09/12 : plus de plafond de fiches, voir scripts/test-evolution-sans-plafond.mjs).
// Lancer : node --no-warnings scripts/test-cc-lot-a.mjs
import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import http from 'node:http';
import net from 'node:net';
import YAML from 'yaml';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
const dir = mkdtempSync(join(tmpdir(), 'jacquard-lot-a-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i.slice(0, 600) : JSON.stringify(i).slice(0, 600)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));

try {
  // ============================================================ 1. Chercheur : écriture limitée à donnees/
  console.log('1. Rôle chercheur');
  const { chargerRoles, restrictions, restreindreHarnais, resoudre, createRolesFils } = await imp('roles.mjs');
  const roles = chargerRoles(ROOT).roles;
  const ch = roles.find(r => r.id === 'chercheur');
  check('chercheur : niveau Édition, écriture « donnees », réseau lecture', ch?.droits.niveau_max === 'edition' && ch.droits.ecriture === 'donnees' && ch.droits.reseau === 'lecture', ch?.droits);
  check('chercheur : ni Bash ni PowerShell ni NotebookEdit', ['Bash', 'PowerShell', 'NotebookEdit'].every(o => ch.droits.outils_natifs_retires.includes(o)));
  check('chercheur : telecharger dans ses outils de Jacquard', ch.droits.outils_jacquard.includes('telecharger'));
  const rs = restrictions(ch);
  check('restrictions : ecriture transmise au runner', rs.ecriture === 'donnees');
  check('restreindreHarnais : ecriture posée, niveau plafonné à Édition', (h => h.ecriture === 'donnees' && h.niveau_max === 'edition')(restreindreHarnais({ niveau_max: 'execution', reseau: 'libre', outils_retires: [], connecteurs: null }, rs)));
  const B = { id: 'base-y', nom: 'Base', court: 'base', description: 'rôle de base pour les essais', quand: 'essais', consigne: 'Consigne de base assez longue pour passer. '.repeat(4), compte_rendu: 'cr', fin: 'fin', droits: { profil: 'fil', niveau_max: 'edition', ecriture: 'donnees', reseau: 'lecture' }, modele: { type: 'chat' }, brief: { but: 'b', contexte: 'c', fini_quand: 'f' } };
  const comp = resoudre([[B, { id: 'enfant-y', base: 'base-y', droits: { niveau_max: 'execution' } }]]).roles.find(r => r.id === 'enfant-y');
  check('rôle composé : la restriction d’écriture de la base reste (jamais élargie)', comp?.droits.ecriture === 'donnees' && comp.droits.niveau_max === 'edition', comp?.droits);
  const mauvais = resoudre([[{ ...B, id: 'mauvais-y', droits: { ...B.droits, ecriture: 'partout' } }]]);
  check('valeur d’écriture inconnue : rôle refusé', !mauvais.roles.some(r => r.id === 'mauvais-y') && mauvais.erreurs.some(e => /ecriture/.test(JSON.stringify(e))), mauvais.erreurs);

  // Vrai runner (aucun appel de modèle) : configuration de l'agent d'un fil « chercheur ».
  process.env.JACQUARD_TEST_DIR = join(dir, 'unit'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });
  const { openDb } = await imp('db.mjs');
  const { createContexte } = await imp('contexte.mjs');
  const { createRunner } = await imp('runner.mjs');
  const { createArchive } = await imp('archive.mjs');
  const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
  const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'j.db'));
  if (!db.getProject('jacquard')) db.createProject({ id: 'jacquard', name: 'Jacquard', parent_id: null });
  db.raw.prepare(`UPDATE projects SET kind = 'racine', owner_id = 'proprio' WHERE id = 'jacquard'`).run();
  const projet = db.createProject({ name: 'Études chien', parent_id: 'jacquard', niveau: 'execution' });
  const contexte = createContexte({ root: ROOT, projetsDir: join(dir, 'projets'), db, getRegles: () => regles });
  const prov = { claude: { id: 'claude', nom: 'Claude', type: 'claude-cli', modele_defaut: 'sonnet', status: async () => ({ ok: true }) } };
  const runner = createRunner({ db, archive: createArchive({ localDir: join(process.env.JACQUARD_TEST_DIR, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ list: Object.values(prov), byId: prov, abonnements: {} }), root: ROOT, token: 'x', port: 1 });
  const rf = createRolesFils({ db, root: ROOT });
  const pdir = contexte.projectDir(projet.id); mkdirSync(pdir, { recursive: true });
  const thC = db.createThread({ project_id: projet.id, title: 'Comparer les croquettes' }); rf.attribuer(thC.id, 'chercheur');
  const thN = db.createThread({ project_id: projet.id, title: 'Fil sans rôle' });
  const aC = runner.apercuAgent(db.getThread(thC.id)), aN = runner.apercuAgent(db.getThread(thN.id));
  const dirs = a => String(a.env.JACQUARD_DIRS || '').split(';').filter(Boolean);
  check('fil chercheur : seul donnees/ du projet en écriture (JACQUARD_DIRS)', JSON.stringify(dirs(aC)) === JSON.stringify([join(pdir, 'donnees')]), dirs(aC));
  check('fil chercheur : donnees/ créé', existsSync(join(pdir, 'donnees')));
  check('fil chercheur : le reste du projet reste LISIBLE (JACQUARD_READ_DIRS)', String(aC.env.JACQUARD_READ_DIRS).split(';').includes(pdir), aC.env.JACQUARD_READ_DIRS);
  check('fil chercheur : aucune racine centrale en écriture (JACQUARD_CENTRAL vide)', !aC.env.JACQUARD_CENTRAL);
  check('fil chercheur : Write et Edit donnés, ni Bash ni PowerShell', aC.tools.includes('Write') && aC.tools.includes('Edit') && !aC.tools.includes('Bash') && !aC.tools.includes('PowerShell'), aC.tools);
  check('fil chercheur : pas de chantier git', !aC.env.JACQUARD_CHANTIER);
  check('fil sans rôle du même projet : inchangé (tout le projet en écriture, Bash)', dirs(aN).includes(pdir) && aN.tools.includes('Bash'), dirs(aN));
  // Sous Jacquard (projet racine) : jamais le mode patron pour ce rôle.
  const thJ = db.createThread({ project_id: 'jacquard', title: 'Recherche sous Jacquard' }); rf.attribuer(thJ.id, 'chercheur');
  const aJ = runner.apercuAgent(db.getThread(thJ.id));
  check('chercheur rangé sous Jacquard : pas de mode patron, écriture = donnees/ seulement', aJ.env.JACQUARD_MODE !== 'patron' && dirs(aJ).length === 1 && dirs(aJ)[0] === join(contexte.projectDir('jacquard'), 'donnees'), { mode: aJ.env.JACQUARD_MODE, dirs: dirs(aJ) });
  // Le VRAI garde, avec l'environnement du fil chercheur.
  const garde = (tool, input) => {
    const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name: tool, tool_input: input, cwd: pdir, session_id: 'essai-lot-a' }), encoding: 'utf8', env: { ...process.env, ...aC.env, ...aC.mcpConfig.mcpServers.jacquard.env, JACQUARD_LOG: '', JACQUARD_ASKLOG: '' } });
    return (r.stdout.match(/"permissionDecision":"(\w+)"/) || [])[1] || 'ok';
  };
  writeFileSync(join(pdir, 'notes.md'), 'x');
  check('garde : Write dans donnees/rapport.md permis', garde('Write', { file_path: join(pdir, 'donnees', 'rapport.md'), content: '# Rapport' }) !== 'deny');
  check('garde : Write ailleurs dans le projet refusé', garde('Write', { file_path: join(pdir, 'notes.md'), content: 'x' }) === 'deny');
  check('garde : Edit d’un fichier hors donnees/ refusé', garde('Edit', { file_path: join(pdir, 'notes.md'), old_string: 'x', new_string: 'y' }) === 'deny');
  check('garde : lecture du projet permise', garde('Read', { file_path: join(pdir, 'notes.md') }) !== 'deny');
  // Modèle local : même limite.
  const { outilsLocaux } = await imp('outils-locaux.mjs');
  const L = outilsLocaux({ dir: pdir, niveau: 'edition', ecritureSous: 'donnees', db, owner: 'proprio', sensible: false, onAfficher: () => {} });
  const essai = async (chemin) => { try { await L.exec('ecrire_fichier', { chemin, contenu: 'ok' }, { id: 'e' }); return 'ok'; } catch (e) { return e.message; } };
  check('modèle local : ecrire_fichier dans donnees/ permis', (await essai('donnees/synthese.md')) === 'ok' && existsSync(join(pdir, 'donnees', 'synthese.md')));
  check('modèle local : ecrire_fichier hors donnees/ refusé', /donnees\//.test(await essai('autre.md')) && !existsSync(join(pdir, 'autre.md')));

  // ============================================================ 1 bis. telecharger : pages web et repli navigateur
  console.log('1 bis. telecharger : pages et refus des robots');
  const T = await imp('telechargement.mjs');
  const reponse = (corps, { status = 200, type = 'text/html; charset=utf-8' } = {}) => ({ status, headers: { 'content-type': type }, corps: Readable.from(corps == null ? [] : [Buffer.from(corps)]), fermer() {} });
  const base = join(dir, 'tel'); mkdirSync(base);
  const HTML = '<html><head><title>Croquettes &amp; chiots</title><script>envoyer("x")</script><style>p{}</style></head><body><h1>Guide</h1><p>Prix&nbsp;: 12&euro;</p><script>fetch("/beacon",{method:"POST"})</script></body></html>';
  const r1 = await T.telecharger({ adresse: 'https://www.chien.com/croquettes.html', base, requete: () => reponse(HTML), navigateur: null });
  const t1 = readFileSync(join(base, r1.fichier), 'utf8');
  check('page HTML : rangée en texte (.txt), titre gardé', r1.page && r1.fichier === 'donnees/telechargements/croquettes.txt' && /^# Croquettes & chiots/.test(t1), r1);
  check('page HTML : ni script ni style dans le texte, entités décodées', !/envoyer|beacon|p\{\}/.test(t1) && /Prix : 12€/.test(t1), t1);
  let recu = null;
  const r2 = await T.telecharger({ adresse: 'https://www.maisonsdumonde.com/FR/fr/p/lampe.htm', base, requete: () => reponse('Access Denied', { status: 403 }), navigateur: async (...a) => { recu = a; return { status: 200, type: 'text/html', texte: '# Lampe\n\nLampe en rotin, 49 €', adresse_finale: 'https://www.maisonsdumonde.com/FR/fr/p/lampe.htm' }; } });
  check('403 : repli par le navigateur sans tête, texte rangé', r2.par_navigateur && r2.page && /Lampe en rotin/.test(readFileSync(join(base, r2.fichier), 'utf8')), r2);
  check('…le navigateur ne reçoit que l’adresse vérifiée et les règles (ni méthode, ni corps, ni en-tête)', recu?.[0] instanceof URL && JSON.stringify(Object.keys(recu[1]).sort()) === '["domaines","interdits","souille"]', recu?.[1]);
  for (const st of [401, 429, 503]) { let vu = false; await T.telecharger({ adresse: 'https://exemple.fr/p', base, requete: () => reponse('', { status: st }), navigateur: async () => { vu = true; return { status: 200, type: 'text/html', texte: 'ok' }; } }).catch(() => {}); check(`${st} : repli tenté`, vu); }
  let vu404 = false; const e404 = await T.telecharger({ adresse: 'https://exemple.fr/p', base, requete: () => reponse('', { status: 404 }), navigateur: async () => { vu404 = true; } }).catch(x => x);
  check('404 : pas de repli, échec clair', !vu404 && /404/.test(e404.message));
  const e3 = await T.telecharger({ adresse: 'https://exemple.fr/p', base, requete: () => reponse('', { status: 403 }), navigateur: async () => { throw new Error('chromium absent'); } }).catch(x => x);
  check('repli impossible : erreur qui dit 403 et pourquoi', /403/.test(e3.message) && /navigateur sans tête/.test(e3.message) && /chromium absent/.test(e3.message), e3.message);
  const n0 = readdirSync(join(base, 'donnees/telechargements')).length;
  const e4 = await T.telecharger({ adresse: 'https://exemple.fr/p', base, requete: () => reponse('', { status: 403 }), navigateur: async () => ({ status: 403, texte: 'Access denied' }) }).catch(x => x);
  check('le navigateur aussi refusé : échec clair, rien d’écrit', /403/.test(e4.message) && readdirSync(join(base, 'donnees/telechargements')).length === n0, e4.message);
  check('adresse locale : refusée avant tout repli', await T.telecharger({ adresse: 'http://192.168.1.10/admin', base, requete: () => reponse('', { status: 403 }), navigateur: async () => ({ status: 200, texte: 'x' }) }).then(() => false, e => e instanceof T.RefusTelechargement));
  // Relais du navigateur : refuse toute connexion vers le réseau local (nom ou adresse), et tout ce qui n'est pas GET.
  const relais = await T.relaisSansReseauLocal({ resoudre: (h, o, cb) => cb(null, [{ address: /prive/.test(h) ? '192.168.1.10' : '93.184.216.34', family: 4 }]) });
  const brut = txt => new Promise(res => { const s = net.connect(relais.port, '127.0.0.1', () => s.write(txt)); let d = ''; s.on('data', c => { d += c; s.destroy(); res(d); }); s.on('error', () => res(d)); setTimeout(() => { s.destroy(); res(d); }, 3000); });
  check('relais : CONNECT vers 127.0.0.1 refusé', /^HTTP\/1\.1 403/.test(await brut('CONNECT 127.0.0.1:22 HTTP/1.1\r\nHost: x\r\n\r\n')));
  check('relais : CONNECT vers un nom qui pointe sur 192.168.* refusé', /^HTTP\/1\.1 403/.test(await brut('CONNECT nas.prive.fr:443 HTTP/1.1\r\nHost: x\r\n\r\n')));
  check('relais : POST en clair refusé (405)', /^HTTP\/1\.1 405/.test(await brut('POST http://exemple.fr/x HTTP/1.1\r\nHost: exemple.fr\r\nContent-Length: 0\r\n\r\n')));
  await relais.fermer();
  // Vrai navigateur (Chromium de l'image) contre un serveur LOCAL : il ne doit rien lui demander.
  let touche = 0; const loc = http.createServer((q, s) => { touche++; s.end('<html><body>secret</body></html>'); }); loc.listen(0, '127.0.0.1'); await new Promise(r => loc.once('listening', r));
  let pw = true; try { await import('playwright'); } catch { pw = false; }
  if (pw) {
    const rn = await T.lirePageNavigateur(new URL(`http://127.0.0.1:${loc.address().port}/`), { delaiMs: 15000 }).then(x => x, e => e);
    if (rn instanceof Error && /Executable doesn't exist|browserType\.launch/i.test(rn.message)) console.log('(navigateur sans tête absent ici : vérifié sur le NAS)');
    else check('navigateur sans tête (lancé pour de vrai) : une page du réseau local n’est jamais chargée', touche === 0 && rn instanceof Error && !/Executable|launch/i.test(rn.message), rn?.message || rn?.texte);
  } else console.log('(playwright absent : partie navigateur non vérifiée ici)');
  loc.close();

  // ============================================================ 2. lire_fil
  console.log('2. lire_fil');
  const { rendreMessages, morceauMessage, LIRE_FIL } = await imp('routes-agents.mjs');
  const msg = (id, n, role = 'assistant') => ({ id, author: role === 'user' ? 'proprio' : 'claude', role, created_at: '2026-11-30T10:00:00Z', content: `m${id} `.padEnd(n, 'x') });
  const cr = msg(99, 12000);
  const r12 = rendreMessages([msg(1, 3000, 'user'), cr], { entiers: new Set([99]), autres: LIRE_FIL.autres, fil: 'abc' });
  check('compte rendu de 12 000 caractères : rendu ENTIER', r12.messages[1].texte.length === 12000 && !r12.messages[1].coupe);
  check('…les autres coupés à 2 500, avec la façon de lire la suite', r12.messages[0].texte.length === 2500 && /message: 1, depuis: 2500/.test(r12.messages[0].coupe.suite) && !!r12.note_coupe, r12.messages[0].coupe);
  const long = [...Array.from({ length: 30 }, (_, i) => msg(i + 1, 5000, i % 2 ? 'assistant' : 'user')), msg(100, 30000)];
  const rl = rendreMessages(long, { entiers: new Set([100]), fil: 'abc' });
  const total = rl.messages.reduce((n, x) => n + x.texte.length, 0);
  check(`30 messages + compte rendu de 30 000 : réponse bornée (${total} ≤ ${LIRE_FIL.total})`, total <= LIRE_FIL.total, total);
  check('…compte rendu : 15 000 premiers caractères, suite indiquée', rl.messages.at(-1).texte.length === LIRE_FIL.dernier && /depuis: 15000/.test(rl.messages.at(-1).coupe.suite));
  check('…les plus anciens raccourcis d’abord, les récents gardent 2 500', rl.messages[0].texte.length === LIRE_FIL.ancien && rl.messages.at(-2).texte.length === 2500);
  const m1 = morceauMessage(msg(7, 30000), 0), m2 = morceauMessage(msg(7, 30000), m1.suite);
  check('message par morceaux : 20 000 puis 10 000, fin signalée', m1.message.texte.length === 20000 && m1.suite === 20000 && m2.message.texte.length === 10000 && m2.suite === null && m1.message.texte + m2.message.texte === msg(7, 30000).content);

  // Route réelle (serveur isolé, sans modèle).
  const sdir = join(dir, 'srv'); mkdirSync(sdir);
  const TOKEN = 'jeton-test-lot-a';
  const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: sdir, JACQUARD_PORT: '7796', JACQUARD_TEST_TOKEN: TOKEN }, stdio: 'ignore' });
  const U = 'http://127.0.0.1:7796';
  let cookie = '';
  const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(U + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, j: await r.json().catch(() => ({})) }; };
  const agent = (action, body) => fetch(`${U}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, j: await r.json().catch(() => ({})) }));
  try {
    await attendreServeur(U + '/api/login/etat');
    await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
    const tj = (await f('/api/threads', { method: 'POST', body: { project_id: 'jacquard' } })).j, TH = tj.id || tj.thread?.id;
    const sous = (await f('/api/threads', { method: 'POST', body: { project_id: 'jacquard' } })).j, SF = sous.id || sous.thread?.id;
    const sdb = openDb(join(sdir, 'jacquard.db'));
    sdb.addMessage({ thread_id: SF, role: 'user', author: 'proprio', content: 'Fais le rapport complet.' });
    const compteRendu = 'Compte rendu. ' + 'Détail du rapport. '.repeat(1500); // ≈ 28 500 caractères
    const mcr = sdb.addMessage({ thread_id: SF, role: 'assistant', author: 'claude', content: compteRendu });
    const court = await agent('lire_fil', { _project: 'jacquard', _thread: TH, fil: SF, court: true });
    const dern = court.j.messages?.at(-1);
    check('lire_fil (coordinateur) : compte rendu rendu sur 15 000 caractères, suite indiquée', court.status === 200 && dern?.texte.length === LIRE_FIL.dernier && /message:/.test(dern?.coupe?.suite || ''), court.j.error || dern?.coupe);
    const suite = await agent('lire_fil', { _project: 'jacquard', _thread: TH, fil: SF, message: String(mcr.id), depuis: LIRE_FIL.dernier });
    check('lire_fil { message, depuis } : la suite exacte du compte rendu', suite.status === 200 && suite.j.message?.texte === compteRendu.slice(LIRE_FIL.dernier, LIRE_FIL.dernier + LIRE_FIL.morceau) && suite.j.message.total_car === compteRendu.length, suite.j.error || suite.j.message?.de_car);
    const absent = await agent('lire_fil', { _project: 'jacquard', _thread: TH, fil: SF, message: '999999' });
    check('lire_fil { message inconnu } : 404 clair', absent.status === 404 && /introuvable/.test(absent.j.error || ''));
    const pages = await agent('lire_fil', { _project: 'jacquard', _thread: TH, fil: SF });
    check('lire_fil par pages : compte rendu long rendu sur 15 000 aussi', pages.status === 200 && pages.j.messages?.at(-1)?.texte.length === LIRE_FIL.dernier);
    const sfl = (await f('/api/threads', { method: 'POST', body: { project_id: 'jacquard' } })).j, SFL = sfl.id || sfl.thread?.id;
    for (let i = 1; i <= 12; i++) sdb.addMessage({ thread_id: SFL, role: i % 2 ? 'user' : 'assistant', author: i % 2 ? 'proprio' : 'claude', content: `msg ${i}` });
    const courtDef = await agent('lire_fil', { _project: 'jacquard', _thread: TH, fil: SFL, court: true });
    const courtParPage = await agent('lire_fil', { _project: 'jacquard', _thread: TH, fil: SFL, court: true, par_page: 10 });
    const courtZero = await agent('lire_fil', { _project: 'jacquard', _thread: TH, fil: SFL, court: true, par_page: 0 });
    check('lire_fil (coordinateur) : par_page explicite est respecté (10 au lieu de 8)', courtDef.status === 200 && courtDef.j.messages?.length === 8 && courtParPage.status === 200 && courtParPage.j.messages?.length === 10 && courtParPage.j.page === 1, JSON.stringify({ def: courtDef.j.messages?.length, pp: courtParPage.j.messages?.length, page: courtParPage.j.page }));
    check('lire_fil (coordinateur) : par_page: 0 déclenche la pagination bornée à 5 (pas la branche courte à 8)', courtZero.status === 200 && courtZero.j.messages?.length === 5 && courtZero.j.page === 1, JSON.stringify({ len: courtZero.j.messages?.length, page: courtZero.j.page }));
    // Bout en bout par le vrai serveur MCP (server/mcp.mjs) : alias limite / lignes → par_page jusqu'à la réponse.
    const mp = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { cwd: ROOT, env: { ...process.env, JACQUARD_URL: U, JACQUARD_TOKEN: TOKEN, JACQUARD_PROJECT: 'jacquard', JACQUARD_THREAD: TH, JACQUARD_ROLE: 'coordination', JACQUARD_OUTILS_MODE: 'complet' }, stdio: ['pipe', 'pipe', 'ignore'] });
    let mbuf = ''; const matt = new Map(); let mid = 0;
    mp.stdout.on('data', x => { mbuf += x; let i; while ((i = mbuf.indexOf('\n')) >= 0) { const l = mbuf.slice(0, i); mbuf = mbuf.slice(i + 1); try { const m = JSON.parse(l); const fn = matt.get(m.id); if (fn) { matt.delete(m.id); fn(m); } } catch {} } });
    const mrpc = (method, params) => new Promise(r => { const id = ++mid; const tm = setTimeout(() => { matt.delete(id); r({ timeout: true }); }, 15000); matt.set(id, m => { clearTimeout(tm); r(m); }); mp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    try {
      await mrpc('initialize', {});
      const appeler = async a => { const r = (await mrpc('tools/call', { name: 'lire_fil', arguments: a })).result; return { ok: !r?.isError, j: r?.isError ? { error: r?.content?.[0]?.text } : JSON.parse(r?.content?.[0]?.text || '{}') }; };
      const rLim = await appeler({ fil: SFL, limite: 10 });
      check('MCP lire_fil { fil, limite: 10 } : aboutit de bout en bout et rend 10 messages', rLim.ok && rLim.j.messages?.length === 10 && rLim.j.page === 1, JSON.stringify(rLim));
      const rLig = await appeler({ fil: SFL, lignes: 6 });
      check('MCP lire_fil { fil, lignes: 6 } : aboutit de bout en bout et rend 6 messages', rLig.ok && rLig.j.messages?.length === 6 && rLig.j.page === 1, JSON.stringify(rLig));
      const rLim0 = await appeler({ fil: SFL, limite: 0 });
      check('MCP lire_fil { fil, limite: 0 } : aboutit de bout en bout et borne à 5 messages', rLim0.ok && rLim0.j.messages?.length === 5 && rLim0.j.page === 1, JSON.stringify(rLim0));
    } finally { mp.kill(); }
  } finally { srv.kill(); await pause(500); }

  // 3. (Évolution au-delà du plafond) : remplacé le 09/12 par scripts/test-evolution-sans-plafond.mjs (plus de plafond).
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
