// Environnements de travail (30/11, phase 2 du menu Mode) : Fermé ⊆ Personnalisé ⊆ Standard ; plafond par projet réglé
// par l’utilisateur ; Jacquard choisit l'environnement de chaque fil lancé (lancer_fil), jamais plus large que le sien ni que le
// plafond — vérifié par le SERVEUR. Vérifie :
//  - application réelle (server/environnements.mjs › appliquer, branché dans server/runner.mjs) : Fermé = harnais réseau
//    « aucun », WebFetch/WebSearch retirés, bac à sable Bash sans aucun domaine, et le garde refuse WebFetch, curl, npm…
//    (vrai garde lancé) ; registres = domaines du bac d'aujourd'hui ; liste = liste ∩ registres (jamais plus large) ;
//    Standard = rien ne change ; jamais d'élargissement d'un harnais déjà plus étroit ;
//  - un fil lancé ne peut pas être plus large que son parent ni que le plafond (refus 400), et hérite sans précision ;
//  - un agent ne peut changer ni un plafond ni « Personnalisé » (sans session, jeton interne, jeton des agents) ;
//  - « Fermé » coupe aussi le PC : le travail du PC de ce fil porte l'accès « aucun ».
// Lancer : node --no-warnings scripts/test-environnements.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const { appliquer, definition, inclus, plusEtroit, normaliserPerso } = await import('../server/environnements.mjs');
const { sandboxBash, DOMAINES_BAC_BASH } = await import('../server/runner.mjs');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-env-'));
const PORT = 7798, B = `http://127.0.0.1:${PORT}`;
const INTERNE = 'jeton-interne-de-test-' + 'e'.repeat(20), AGENT = 'jeton-agent-de-test-' + 'c'.repeat(20);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };

console.log('— Application (pure) et vrai garde');
const H0 = { niveau_max: 'execution', reseau: 'libre', outils_retires: [], connecteurs: null, protege_en_plus: [] };
let a = appliquer(H0, definition('standard'), DOMAINES_BAC_BASH);
check('Standard : harnais et domaines inchangés (comportement d’aujourd’hui)', a.H === H0 && a.domainesBash === DOMAINES_BAC_BASH);
a = appliquer(H0, definition('ferme'), DOMAINES_BAC_BASH);
check('Fermé : réseau du harnais « aucun », WebFetch et WebSearch retirés, connecteurs coupés', a.H.reseau === 'aucun' && a.H.outils_retires.includes('WebFetch') && a.H.outils_retires.includes('WebSearch') && Array.isArray(a.H.connecteurs) && !a.H.connecteurs.length, JSON.stringify(a.H));
const sbF = sandboxBash({ root: dir, tmp: join(dir, 'tmp'), domaines: a.domainesBash });
check('Fermé : bac à sable Bash sans aucun domaine (tout le réseau bloqué)', Array.isArray(sbF.network.allowedDomains) && sbF.network.allowedDomains.length === 0, JSON.stringify(sbF.network));
check('Sans environnement : bac à sable Bash = domaines d’aujourd’hui', JSON.stringify(sandboxBash({ root: dir, tmp: join(dir, 'tmp') }).network.allowedDomains) === JSON.stringify(DOMAINES_BAC_BASH));
a = appliquer(H0, definition('perso', { reseau: 'registres' }), DOMAINES_BAC_BASH);
check('Personnalisé « registres » : WebFetch/WebSearch et navigateur retirés, Bash = registres', a.H.outils_retires.includes('WebFetch') && a.H.sans_navigateur && JSON.stringify(a.domainesBash) === JSON.stringify(DOMAINES_BAC_BASH));
a = appliquer(H0, definition('perso', { reseau: 'liste', domaines: 'pypi.org, example.com, evil.test.io' }), DOMAINES_BAC_BASH);
check('Personnalisé « liste » : seuls les domaines listés ET déjà permis passent (pypi.org)', JSON.stringify(a.domainesBash) === '["pypi.org"]', JSON.stringify(a.domainesBash));
const sbL = sandboxBash({ root: dir, tmp: join(dir, 'tmp'), domaines: a.domainesBash });
check('Liste : les autres domaines sont bloqués par le bac à sable (github.com, example.com absents)', !sbL.network.allowedDomains.includes('github.com') && !sbL.network.allowedDomains.includes('example.com'));
check('Liste : jamais plus large qu’aujourd’hui (example.com non ajouté)', a.domainesBash.every(d => DOMAINES_BAC_BASH.includes(d)));
a = appliquer({ ...H0, reseau: 'aucun' }, definition('standard'), DOMAINES_BAC_BASH);
check('Un harnais déjà plus étroit n’est jamais élargi', a.H.reseau === 'aucun');
check('Ordre : Fermé ⊆ Personnalisé ⊆ Standard', inclus('ferme', 'perso') && inclus('perso', 'standard') && !inclus('standard', 'perso') && !inclus('perso', 'ferme') && plusEtroit('standard', 'ferme', 'perso') === 'ferme');
let err = ''; try { normaliserPerso({ reseau: 'liste', domaines: 'http://bad domain' }); } catch (e) { err = e.message; }
check('Domaine invalide refusé', /domaine invalide/.test(err), err);

// Vrai garde, avec ce que le runner lui passe pour un fil « Fermé » (JACQUARD_RESEAU=aucun).
const juger = (tool_name, tool_input, reseau) => {
  const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name, tool_input, cwd: dir, session_id: 'essai-env', tool_use_id: 'toolu_env' + Math.random().toString(36).slice(2) }), env: { PATH: process.env.PATH, HOME: process.env.HOME || tmpdir(), JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: 'auto', JACQUARD_SHELL: 'large', JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_DIRS: dir, JACQUARD_LOG: '', JACQUARD_ASKLOG: '', JACQUARD_RESEAU: reseau }, encoding: 'utf8', timeout: 60000 });
  let o = {}; try { o = JSON.parse(r.stdout || '{}').hookSpecificOutput || {}; } catch {}
  return o.permissionDecision || 'allow';
};
const fermeH = appliquer(H0, definition('ferme'), DOMAINES_BAC_BASH).H;
for (const [outil, entree] of [['WebFetch', { url: 'https://example.com/', prompt: 'x' }], ['WebSearch', { query: 'météo' }], ['Bash', { command: 'curl https://example.com' }], ['Bash', { command: 'npm install left-pad' }], ['Bash', { command: 'git clone https://github.com/a/b' }], ['Bash', { command: 'pip install requests' }]])
  check(`Fermé : le garde refuse ${outil} ${JSON.stringify(entree).slice(0, 50)}`, juger(outil, entree, fermeH.reseau) === 'deny');
check('Standard : WebFetch d’une page normale reste permis (rien de changé)', juger('WebFetch', { url: 'https://example.com/', prompt: 'x' }, 'libre') !== 'deny');

console.log('— Serveur : plafond, lancer_fil, agents');
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
  env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(PORT), JACQUARD_GMAIL_DIR: join(dir, 'gmail'), JACQUARD_TEST_CONFIANCE_BOUCLE: '0', JACQUARD_TEST_JETON_INTERNE: INTERNE, JACQUARD_TEST_TOKEN: AGENT, JACQUARD_ATTENTE_AUTO: '0' }, stdio: 'ignore' });
const f = async (p, { method = 'GET', body, headers = {}, cookie = '' } = {}) => {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(headers['x-jacquard-interne'] ? {} : { 'x-forwarded-for': '100.64.0.2' }), ...(cookie ? { cookie } : {}), ...headers }, body: body && JSON.stringify(body) });
  const sc = r.headers.get('set-cookie');
  return { status: r.status, j: await r.json().catch(() => ({})), cookie: sc ? sc.split(';')[0] : '' };
};
const agent = (action, body) => f(`/api/agent/${action}`, { method: 'POST', headers: { 'x-jacquard-token': AGENT }, body });
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', headers: { 'x-jacquard-interne': INTERNE, 'user-agent': 'node' }, body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const c = (await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', phrase: 'phrase de test longue' } })).cookie;
  const pr = (await f('/api/projects', { method: 'POST', cookie: c, body: { name: 'Banc environnements' } })).j.project || {};
  check('Projet de test créé', !!pr.id, JSON.stringify(pr));
  let v = (await f('/api/environnements', { cookie: c })).j;
  check('Par défaut : plafond Standard partout', v.defaut === 'standard' && v.projets.every(p => p.plafond === 'standard'), JSON.stringify(v).slice(0, 300));

  for (const [nom, opts] of [['sans session', {}], ['jeton interne + session', { cookie: c, headers: { 'x-jacquard-interne': INTERNE } }], ['jeton des agents + session', { cookie: c, headers: { 'x-jacquard-token': AGENT } }]]) {
    const r1 = await f('/api/environnements/plafond', { method: 'POST', body: { projet: pr.id, env: 'standard' }, ...opts });
    const r2 = await f('/api/environnements/perso', { method: 'POST', body: { reseau: 'complet' }, ...opts });
    check(`Un agent ne change ni plafond ni Personnalisé (${nom})`, [401, 403].includes(r1.status) && [401, 403].includes(r2.status), `${r1.status} ${r2.status}`);
  }
  const ra = await agent('environnements', { _project: 'jacquard', plafond: 'standard' });
  check('Aucune route d’agent pour les environnements', ra.status !== 200, ra.status);

  let r = await f('/api/environnements/perso', { method: 'POST', cookie: c, body: { reseau: 'liste', domaines: 'pypi.org, github.com', pc: 'menu' } });
  check('L’utilisateur définit « Personnalisé » (liste : pypi.org, github.com)', r.status === 200 && r.j.perso.reseau === 'liste' && r.j.perso.domaines.length === 2, JSON.stringify(r.j.perso));
  r = await f('/api/environnements/plafond', { method: 'POST', cookie: c, body: { projet: pr.id, env: 'perso' } });
  check('L’utilisateur fixe le plafond du projet à « Personnalisé »', r.status === 200 && r.j.projets.find(p => p.id === pr.id)?.plafond === 'perso');

  // Fil appelant (coordinateur de Jacquard, Standard).
  const th = (await f('/api/threads', { method: 'POST', cookie: c, body: { project_id: 'jacquard' } })).j;
  const brief = { type: 'recherche', but: 'Vérifier un point', contexte: 'banc des environnements', fini_quand: 'réponse donnée', titre: 'Essai env ' };
  r = await agent('lancer_fil', { _project: 'jacquard', _thread: th.id, projet: pr.id, ...brief, titre: brief.titre + '1', environnement: 'standard' });
  check('lancer_fil « standard » dans un projet plafonné à Personnalisé : refusé par le serveur', r.status === 400 && /plafond|plus large/.test(r.j.error || ''), JSON.stringify(r));
  r = await agent('lancer_fil', { _project: 'jacquard', _thread: th.id, projet: pr.id, ...brief, titre: brief.titre + '2' });
  check('lancer_fil sans environnement : celui du parent borné par le plafond (Personnalisé)', r.status === 200 && r.j.environnement === 'perso', JSON.stringify(r));
  const filPerso = r.j.fil;
  r = await agent('lancer_fil', { _project: 'jacquard', _thread: th.id, projet: pr.id, ...brief, titre: brief.titre + '3', environnement: 'ferme' });
  check('lancer_fil « ferme » (plus étroit) : accepté', r.status === 200 && r.j.environnement === 'ferme', JSON.stringify(r));
  const filFerme = r.j.fil;
  r = await agent('lancer_fil', { _project: pr.id, _thread: filFerme, ...brief, titre: brief.titre + '4', environnement: 'perso' });
  check('Depuis un fil Fermé : lancer un fil « perso » (plus large que le parent) est refusé', r.status === 400 && /le tien|plus large/.test(r.j.error || ''), JSON.stringify(r));
  r = await agent('lancer_fil', { _project: pr.id, _thread: filFerme, ...brief, titre: brief.titre + '5' });
  check('Depuis un fil Fermé, sans précision : le fil lancé est Fermé aussi', r.status === 200 && r.j.environnement === 'ferme', JSON.stringify(r));
  r = await agent('lancer_fil', { _project: 'jacquard', _thread: th.id, projet: pr.id, ...brief, titre: brief.titre + '6', environnement: 'nimporte' });
  check('Environnement inconnu : refusé', r.status === 400);
  v = (await f(`/api/environnements?fil=${filFerme}`, { cookie: c })).j;
  check('Vue d’un fil Fermé : réseau aucun, PC aucun, plafond Personnalisé', v.fil?.env === 'ferme' && v.fil.reseau === 'aucun' && v.fil.pc === 'aucun' && v.fil.plafond === 'perso', JSON.stringify(v.fil));
  v = (await f(`/api/environnements?fil=${filPerso}`, { cookie: c })).j;
  check('Vue d’un fil Personnalisé : liste de sites', v.fil?.env === 'perso' && v.fil.reseau === 'liste', JSON.stringify(v.fil));
  // Un fil créé autrement (ex. tâche) sous un fil Fermé hérite par parent_thread_id, même sans réglage propre.
  const db = new DatabaseSync(join(dir, 'jacquard.db'));
  const tEnfant = (await f('/api/threads', { method: 'POST', cookie: c, body: { project_id: pr.id } })).j;
  db.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(filFerme, tEnfant.id);
  v = (await f(`/api/environnements?fil=${tEnfant.id}`, { cookie: c })).j;
  check('Héritage par le fil parent (sans réglage propre) : Fermé', v.fil?.env === 'ferme', JSON.stringify(v.fil));
  // Baisser le plafond resserre aussitôt les fils déjà lancés.
  await f('/api/environnements/plafond', { method: 'POST', cookie: c, body: { projet: pr.id, env: 'ferme' } });
  v = (await f(`/api/environnements?fil=${filPerso}`, { cookie: c })).j;
  check('Plafond baissé à Fermé : un fil déjà lancé en Personnalisé devient Fermé', v.fil?.env === 'ferme', JSON.stringify(v.fil));
  await f('/api/environnements/plafond', { method: 'POST', cookie: c, body: { projet: pr.id, env: 'perso' } });

  console.log('— PC : Fermé coupe l’accès au PC');
  const a2 = await f('/api/pc/associer', { method: 'POST', cookie: c, headers: { 'x-jacquard-interne': INTERNE } });
  const jeton = a2.j.jeton;
  const travail = async tid => { db.prepare(`INSERT INTO pc_travaux(owner, project_id, thread_id, commande, dossier, cree_le) VALUES ('proprio', ?, ?, 'Get-Date', 'C:\\Users\\Camille\\Documents\\Projets', ?)`).run(pr.id, tid, new Date().toISOString()); return (await f('/api/pc/travail', { headers: { 'x-pc-jeton': jeton, 'x-pc-capacites': 'analyse,langages,arret,partiel,acces' } })).j; };
  let t = await travail(filFerme);
  check('Travail du PC d’un fil Fermé : accès « aucun »', t.acces?.preset === 'aucun' && t.acces.environnement === true, JSON.stringify(t.acces));
  t = await travail(filPerso);
  check('Travail du PC d’un fil Personnalisé (PC selon le menu) : « Projets seulement »', t.acces?.preset === 'projets', JSON.stringify(t.acces));
  t = await travail(th.id);
  check('Travail du PC du fil principal (Standard) : « Projets seulement » (inchangé)', t.acces?.preset === 'projets', JSON.stringify(t.acces));
} catch (e) { check('Banc sans exception', false, e.stack || e.message); }
finally { srv.kill(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\ntest-environnements : ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
