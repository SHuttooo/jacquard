// Menu Mode › Accès au PC (30/11) : seul un clic de l’utilisateur dans l'interface change les accès ; un agent ne le peut jamais.
// Instance isolée du serveur en mode « NAS » (aucune confiance par l'adresse 127.0.0.1), appli du PC simulée, rien
// n'est exécuté. Vérifie :
//  - choix par défaut « Projets seulement » ; les 4 choix (aucun, projets, tout, perso) par la route UI (session) ;
//  - un agent ne peut pas ajouter d'accès : sans session, jeton des agents (/api/agent/…), jeton interne (outil, serveur
//    MCP) même avec la session, en-tête Authorization ; aucun outil MCP ne touche aux accès ;
//  - les zones toujours protégées restent refusées, même avec « Tout le PC » : à l'ajout (serveur) et sur le PC
//    (exécuteur : dossier de travail et commande qui cite une zone de secrets) ;
//  - le retrait d'un dossier est effectif (serveur et PC) ; « Personnalisé » vidé revient à « Projets seulement » ;
//  - le réglage part avec chaque travail donné au PC, et l'exécuteur l'applique (refus envoyé au NAS sans rien lancer).
// Lancer : node --no-warnings scripts/test-mode-acces.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const require = createRequire(import.meta.url);
const { choisirDossier, creerExecuteur } = require('../electron/executeur-pc.cjs');
const ZP = require('../server/zones-protegees-pc.cjs');
const { normaliserCheminPC } = await import('../server/acces.mjs');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-mode-acces-'));
const PORT = 7797, B = `http://127.0.0.1:${PORT}`;
const INTERNE = 'jeton-interne-de-test-' + 'm'.repeat(20), AGENT = 'jeton-agent-de-test-' + 'b'.repeat(20);
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
  env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(PORT), JACQUARD_GMAIL_DIR: join(dir, 'gmail'), JACQUARD_TEST_CONFIANCE_BOUCLE: '0', JACQUARD_TEST_JETON_INTERNE: INTERNE, JACQUARD_TEST_TOKEN: AGENT },
  stdio: 'ignore' });
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const f = async (p, { method = 'GET', body, headers = {}, cookie = '' } = {}) => {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(headers['x-jacquard-interne'] ? {} : { 'x-forwarded-for': '100.64.0.2' }), ...(cookie ? { cookie } : {}), ...headers }, body: body && JSON.stringify(body) });
  const sc = r.headers.get('set-cookie');
  return { status: r.status, j: await r.json().catch(() => ({})), cookie: sc ? sc.split(';')[0] : '' };
};
const auditLignes = () => { try { const d = join(dir, 'secrets', 'audit'); return readdirSync(d).flatMap(x => readFileSync(join(d, x), 'utf8').trim().split('\n').map(l => JSON.parse(l))); } catch { return []; } };
const RACINE_PC = 'C:\\Users\\Camille\\Documents\\Projets';
const PC = (t, acces) => choisirDossier({ ...t, acces }, { racine: RACINE_PC, plateforme: 'win32' });

try {
  await attendreServeur(B + '/api/login/etat');
  const c = (await f('/api/login', { method: 'POST', headers: { 'x-jacquard-interne': INTERNE, 'user-agent': 'node' }, body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } })).cookie;
  const c2 = (await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', phrase: 'phrase de test longue' } })).cookie;
  check('Session de l’utilisateur ouverte (comme depuis le téléphone ou le navigateur)', !!c && !!c2);

  console.log('— État de départ');
  let r = await f('/api/acces', { cookie: c2 });
  check('Par défaut : « Projets seulement » (Documents\\Projets)', r.status === 200 && r.j.preset === 'projets' && r.j.projets === RACINE_PC, JSON.stringify(r.j).slice(0, 300));
  check('Le menu liste les zones toujours protégées (clés, navigateurs, Windows, Program Files…)', ['.ssh', 'Navigateurs', 'Windows', 'Program Files', 'Sauvegardes', 'Vaultwarden'].every(m => (r.j.zones || []).some(z => z.includes(m))), JSON.stringify(r.j.zones));
  check('Suggestions de dossiers connus (Documents, Bureau, Téléchargements, Images, D:\\)', ['Documents', 'Bureau', 'Téléchargements', 'Images', 'D:\\'].every(n => r.j.suggestions.some(s => s.nom === n)));

  console.log('— Un agent ne peut jamais changer les accès');
  const tente = async (nom, opts, attendu = s => s === 401 || s === 403 || s === 404) => {
    const a = await f('/api/acces', { method: 'POST', body: { preset: 'tout' }, ...opts });
    const b = await f('/api/acces/dossiers', { method: 'POST', body: { chemin: 'D:\\Jeux' }, ...opts });
    check(nom, attendu(a.status) && attendu(b.status), `${a.status} ${JSON.stringify(a.j)} / ${b.status} ${JSON.stringify(b.j)}`);
  };
  await tente('Sans session (un agent n’en a pas) : refusé', {});
  await tente('Jeton interne (outil, serveur MCP) même avec la session : refusé', { cookie: c2, headers: { 'x-jacquard-interne': INTERNE } });
  await tente('Jeton des agents (x-jacquard-token) avec la session : refusé', { cookie: c2, headers: { 'x-jacquard-token': AGENT } });
  await tente('En-tête Authorization (jeton) avec la session : refusé', { cookie: c2, headers: { authorization: `Bearer ${AGENT}` } });
  for (const route of ['/api/agent/acces', '/api/agent/acces/dossiers', '/api/agent/pc/acces']) {
    const a = await f(route, { method: 'POST', headers: { 'x-jacquard-token': AGENT }, body: { preset: 'tout', chemin: 'D:\\Jeux' } });
    check(`Route d’agent ${route} : aucun changement possible`, a.status !== 200 || !a.j.preset, `${a.status} ${JSON.stringify(a.j)}`);
  }
  const mcp = readFileSync(join(ROOT, 'server', 'mcp.mjs'), 'utf8');
  const noms = [...mcp.matchAll(/name: '([a-z_]+)'/g)].map(m => m[1]);
  // (demander_permission / demander_dossier existent : ils DEMANDENT à l’utilisateur, une carte, sans rien changer ici.)
  check('Aucun outil MCP pour changer les accès', noms.length > 20 && !noms.some(n => /acces|access|dossier_pc|zone|preset/.test(n)) && !/\/api\/acces|acces_pc/.test(mcp), noms.filter(n => /acces|access|dossier_pc|zone|preset/.test(n)).join(','));
  const ra = readFileSync(join(ROOT, 'server', 'routes-agents.mjs'), 'utf8');
  check('Les routes des agents n’appellent jamais le réglage des accès', !/acces\.(routes|ecrire)|\/api\/acces|acces_pc/.test(ra));
  r = await f('/api/acces', { cookie: c2 });
  check('Après toutes ces tentatives : toujours « Projets seulement », aucun dossier', r.j.preset === 'projets' && r.j.dossiers.length === 0, JSON.stringify(r.j).slice(0, 200));
  check('Tentatives refusées notées au journal d’audit', auditLignes().filter(l => l.action === 'acces-refuse').length >= 6, auditLignes().filter(l => l.action === 'acces-refuse').length);

  console.log('— l’utilisateur clique dans le menu');
  r = await f('/api/acces', { method: 'POST', cookie: c2, body: { preset: 'aucun' } });
  check('Clic « Aucun accès au PC »', r.status === 200 && r.j.preset === 'aucun', JSON.stringify(r.j).slice(0, 200));
  r = await f('/api/acces', { method: 'POST', cookie: c2, body: { preset: 'perso' } });
  check('« Personnalisé » sans dossier : refusé (ajoute d’abord un dossier)', r.status === 400);
  r = await f('/api/acces', { method: 'POST', cookie: c2, body: { preset: 'nimporte' } });
  check('Choix inconnu : refusé', r.status === 400);
  r = await f('/api/acces', { method: 'POST', cookie: c2, body: { preset: 'tout' } });
  check('Clic « Tout le PC sauf zones dangereuses »', r.status === 200 && r.j.preset === 'tout');
  for (const [chemin, motif] of [['C:\\Users\\Camille\\.ssh', '.ssh'], ['C:\\Users\\Camille\\.claude', '.claude'], ['C:\\Users\\Camille\\AppData\\Roaming\\Microsoft\\Credentials', 'Identifiants'], ['C:\\Users\\Camille\\AppData\\Local\\Google\\Chrome\\User Data', 'Navigateurs'],
    ['C:\\Users\\Camille\\AppData\\Local\\Microsoft\\Edge\\User Data\\Default', 'Navigateurs'], ['D:\\Vaultwarden', 'Coffre'], ['D:\\Sauvegardes', 'Sauvegardes'], ['C:\\Users\\Camille\\.jacquard', '.jacquard'], ['C:\\Windows\\System32', 'Windows'], ['C:\\Program Files', 'Programmes'], ['C:\\Program Files (x86)\\Steam', 'Programmes'], ['C:\\', 'Tout le PC'], ['relatif\\dossier', 'absolu'], ['C:\\Users\\..\\Windows', '..']]) {
    r = await f('/api/acces/dossiers', { method: 'POST', cookie: c2, body: { chemin } });
    check(`Ajout refusé (zone protégée ou chemin invalide), même avec Tout le PC : ${chemin}`, r.status === 400 && r.j.error.includes(motif), `${r.status} ${JSON.stringify(r.j)}`);
  }
  r = await f('/api/acces/dossiers', { method: 'POST', cookie: c2, body: { chemin: 'D:\\Jeux\\Blender' } });
  check('Ajout d’un dossier (D:\\Jeux\\Blender) : passe en « Personnalisé »', r.status === 200 && r.j.preset === 'perso' && r.j.dossiers.map(d => d.chemin).join() === 'D:\\Jeux\\Blender', JSON.stringify(r.j).slice(0, 300));
  r = await f('/api/acces/dossiers', { method: 'POST', cookie: c2, body: { chemin: 'c:/users/UTILISATEUR/Pictures/' } });
  check('Chemin normalisé (C:\\users\\UTILISATEUR\\Pictures)', r.status === 200 && r.j.dossiers.some(d => d.chemin === 'C:\\users\\UTILISATEUR\\Pictures'), JSON.stringify(r.j.dossiers));
  r = await f('/api/acces/dossiers', { method: 'POST', cookie: c2, body: { chemin: 'D:\\Jeux\\Blender' } });
  check('Pas de doublon', r.j.dossiers.length === 2);
  check('Changements notés au journal d’audit', auditLignes().filter(l => /^acces-pc/.test(l.action || '')).length >= 4);

  console.log('— Le réglage part avec le travail du PC et l’exécuteur l’applique');
  const a = await f('/api/pc/associer', { method: 'POST', cookie: c, headers: { 'x-jacquard-interne': INTERNE } });
  const jeton = a.j.jeton;
  check('PC associé (test)', /^[\w-]{30,}$/.test(jeton || ''), JSON.stringify(a));
  const db = new DatabaseSync(join(dir, 'jacquard.db'));
  const ajouterTravail = dossier => db.prepare(`INSERT INTO pc_travaux(owner, project_id, commande, dossier, cree_le) VALUES ('proprio', 'jacquard', 'Get-Date', ?, ?)`).run(dossier, new Date().toISOString()).lastInsertRowid;
  const travail = async () => (await f('/api/pc/travail', { headers: { 'x-pc-jeton': jeton, 'x-pc-capacites': 'analyse,langages,arret,partiel,acces' } })).j;
  ajouterTravail('D:\\Jeux\\Blender\\scenes');
  let t = await travail();
  check('Le travail porte les accès (Personnalisé, 2 dossiers)', t.acces?.preset === 'perso' && t.acces.dossiers.length === 2 && t.acces.tout === false, JSON.stringify(t.acces));
  check('PC : dossier sous un dossier ajouté → permis', PC(t, t.acces).dossier === 'D:\\Jeux\\Blender\\scenes', JSON.stringify(PC(t, t.acces)));
  check('PC : Documents\\Projets hors de la liste personnalisée → refusé', !!PC({ dossier: RACINE_PC }, t.acces).raison);
  check('PC : sans dossier → le premier dossier ajouté', PC({}, t.acces).dossier === 'D:\\Jeux\\Blender');

  r = await f('/api/acces/dossiers', { method: 'DELETE', cookie: c2, body: { chemin: 'd:\\jeux\\blender' } });
  check('Retrait d’un dossier (casse ignorée)', r.status === 200 && r.j.dossiers.length === 1 && r.j.preset === 'perso', JSON.stringify(r.j.dossiers));
  ajouterTravail('D:\\Jeux\\Blender'); t = await travail();
  check('Retrait effectif : le PC refuse ce dossier au travail suivant', t.acces.dossiers.length === 1 && !!PC(t, t.acces).raison, JSON.stringify([t.acces, PC(t, t.acces)]));
  check('Retrait effectif côté serveur aussi', (await f('/api/acces', { cookie: c2 })).j.dossiers.every(d => !/Blender/.test(d.chemin)));
  r = await f('/api/acces/dossiers', { method: 'DELETE', cookie: c2, body: { chemin: 'C:\\users\\UTILISATEUR\\Pictures' } });
  check('Dernier dossier retiré : retour à « Projets seulement » (jamais à « Tout le PC »)', r.j.preset === 'projets' && r.j.dossiers.length === 0, JSON.stringify(r.j).slice(0, 200));

  await f('/api/acces', { method: 'POST', cookie: c2, body: { preset: 'tout' } });
  ajouterTravail('C:\\Windows\\System32'); t = await travail();
  check('Tout le PC : le travail porte tout=true', t.acces?.tout === true && t.acces.preset === 'tout');
  for (const d of ['C:\\Windows\\System32', 'C:\\Program Files\\Blender Foundation', 'C:\\Users\\Camille\\.ssh', 'C:\\Users\\Camille\\.codex\\sessions', 'C:\\Users\\Camille\\.gemini', 'C:\\Users\\Camille\\AppData\\Local\\Google\\Chrome\\User Data\\Default', 'C:\\Users\\Camille\\AppData\\Roaming\\Mozilla\\Firefox\\Profiles\\x', 'C:\\Users\\Camille\\AppData\\Roaming\\Microsoft\\Credentials', 'E:\\Vaultwarden\\data', 'D:\\Astrolab-sauvegardes'])
    check(`Tout le PC : zone toujours protégée refusée par le PC : ${d}`, /zone toujours protégée/.test(PC({ dossier: d }, t.acces).raison || ''), JSON.stringify(PC({ dossier: d }, t.acces)));
  check('Tout le PC : D:\\Jeux permis', PC({ dossier: 'D:\\Jeux' }, t.acces).dossier === 'D:\\Jeux');
  check('Tout le PC : Téléchargements permis', !!PC({ dossier: 'C:\\Users\\Camille\\Downloads' }, t.acces).dossier);
  // Le NAS ne peut pas élargir : même un réglage forgé (tout + dossiers protégés) ne passe pas sur le PC.
  check('Réglage forgé par un NAS compromis (perso avec C:\\Windows) : refusé par le PC', /zone toujours protégée/.test(PC({ dossier: 'C:\\Windows' }, { preset: 'perso', dossiers: ['C:\\Windows'] }).raison || ''));
  for (const cmd of ['Get-Content $HOME\\.ssh\\id_ed25519', 'type "%LOCALAPPDATA%\\Google\\Chrome\\User Data\\Default\\Login Data"', 'cat ~/.claude/.credentials.json', 'copy C:\\Users\\M\\AppData\\Roaming\\Microsoft\\Credentials\\x D:\\', 'Get-ChildItem D:\\Vaultwarden'])
    check(`Commande qui cite une zone de secrets : repérée (${cmd.slice(0, 40)})`, !!ZP.zoneCitee(cmd));
  const reels = ZP.cheminsReels({ LOCALAPPDATA: 'C:\\Users\\M\\AppData\\Local', APPDATA: 'C:\\Users\\M\\AppData\\Roaming', SystemDrive: 'C:' }, 'C:\\Users\\M');
  check('Chemins réels des zones (pour le garde, N2) : tous reconnus comme protégés', reels.length >= 15 && reels.every(p => ZP.zoneDe(p)), reels.filter(p => !ZP.zoneDe(p)).join(' | '));
  check('Lancer Blender depuis Program Files reste permis (seul y travailler est refusé)', !ZP.zoneCitee('& "C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe" -b scene.blend'));

  await f('/api/acces', { method: 'POST', cookie: c2, body: { preset: 'aucun' } });
  ajouterTravail(RACINE_PC); t = await travail();
  check('Aucun accès : même Documents\\Projets est refusé par le PC', t.acces.preset === 'aucun' && /coupé/.test(PC(t, t.acces).raison || ''));
  await f('/api/acces', { method: 'POST', cookie: c2, body: { preset: 'projets' } });
  ajouterTravail(RACINE_PC + '\\robot'); t = await travail();
  check('Projets seulement : sous-dossier de Documents\\Projets permis', PC(t, t.acces).dossier === RACINE_PC + '\\robot');
  check('Projets seulement : Téléchargements refusé', !!PC({ dossier: 'C:\\Users\\Camille\\Downloads' }, t.acces).raison);
  check('Projets seulement : la racine vient du PC, pas du NAS (dossiers forgés ignorés)', !!PC({ dossier: 'D:\\X' }, { preset: 'projets', dossiers: ['D:\\'] }).raison);
  check('Serveur ancien (pas d’accès dans le travail) : comportement d’avant', PC({ dossier: RACINE_PC + '\\a' }, undefined).dossier && PC({ dossier: 'D:\\' }, undefined).raison);
  check('Normalisation serveur : refuse les guillemets/jokers', (() => { try { normaliserCheminPC('C:\\a*b'); return false; } catch { return true; } })());

  // Boucle réelle de l'exécuteur (fetch simulé vers le NAS) : « Aucun accès » → refus renvoyé, rien n'est lancé.
  const envois = []; let donne = false;
  const ex = creerExecuteur({ origin: 'http://nas', jetonFichier: join(dir, 'jeton-pc.txt'), racine: RACINE_PC, root: ROOT, node: process.execPath, journal: join(dir, 'pc.jsonl'), plateforme: 'win32',
    fetch: async (u, o = {}) => {
      if (String(u).includes('/api/pc/travail?')) { const j = donne ? {} : { id: 99, mode: 'executer', langage: 'powershell', commande: 'Get-Date', dossier: RACINE_PC, acces: { preset: 'aucun', dossiers: [], tout: false } }; donne = true; return { status: 200, json: async () => j }; }
      envois.push(JSON.parse(o.body)); return { status: 200, json: async () => ({}) };
    } });
  (await import('node:fs')).writeFileSync(join(dir, 'jeton-pc.txt'), 'x'.repeat(40));
  ex.demarrer(); for (let i = 0; i < 40 && !envois.length; i++) await new Promise(ok => setTimeout(ok, 50)); ex.arreter();
  check('Exécuteur : « Aucun accès » → refus renvoyé au NAS, rien lancé', envois[0]?.refus === true && /coupé/.test(envois[0]?.sortie || ''), JSON.stringify(envois));
  check('Exécuteur annonce la capacité « acces »', ex.capacites.includes('acces'));
  // 07/12 soir (Q250, Build.bat) : skills d'un dépôt lisibles, secrets de .claude toujours protégés ; Program Files hors
  // des zones « secrets » données au garde (lancer Build.bat permis), toujours zone pour un dossier de travail.
  check('Zone : <dépôt>\\.claude\\skills\\…\\SKILL.md lisible', !ZP.zoneDe('C:/Users/M/Documents/Projets/Astrolab/.claude/skills/x/SKILL.md') && !ZP.zoneCitee('Get-Content "C:\\P\\Astrolab\\.claude\\skills\\x\\SKILL.md"'));
  check('Zone : .claude (jetons, réglages, hooks) toujours protégé', ['C:/Users/M/.claude/.credentials.json', 'C:/Users/M/.claude', 'C:/P/Astrolab/.claude/settings.json', 'C:/P/Astrolab/.claude/hooks/g.ps1'].every(c => ZP.zoneDe(c)) && !!ZP.zoneCitee('type C:\\Users\\M\\.claude\\.credentials.json'));
  { const s = ZP.cheminsSecrets({ SystemDrive: 'C:' }, 'C:\\Users\\M');
    check('Garde : Program Files hors des secrets, .ssh et .claude dedans', !s.some(c => /program files/i.test(c)) && s.some(c => /\.ssh$/.test(c)) && s.some(c => /\.claude$/.test(c)));
    check('Dossier de travail dans Program Files : toujours zone protégée', !!ZP.zoneDe('C:/Program Files/Epic Games/UE_5.6')); }
  check('Zone : .claude de la maison protégé même pour skills, « .. » résolu',
    ['C:/Users/M/.claude/skills/x/SKILL.md', 'C:/Users/M/.claude/commands/a.md', 'C:/P/Astrolab/.claude/skills/../settings.json', 'C:/P/Astrolab/.claude/skills/x/../../hooks/g.ps1', '/home/m/.claude/skills/x'].every(c => ZP.zoneDe(c))
    && ['Get-Content ~\\.claude\\skills\\x\\SKILL.md', 'type %USERPROFILE%\\.claude\\skills\\a', 'gc $env:USERPROFILE\\.claude\\agents\\a.md', 'cat C:\\Users\\M\\.claude\\skills\\a', 'cat /home/m/.claude/skills/a', 'cat $HOME/.claude/skills/a'].every(c => ZP.zoneCitee(c))
    && !ZP.zoneDe('C:/Users/M/Jacquard/code/.claude/skills/a/SKILL.md') && !ZP.zoneCitee('Get-Content C:\\Users\\M\\Jacquard\\code\\.claude\\skills\\a\\SKILL.md'));
} catch (e) { check('Banc sans exception', false, e.stack || e.message); }
finally { srv.kill(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\ntest-mode-acces : ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
