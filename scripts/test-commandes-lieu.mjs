// #83, #79, #103 (lot G, 30/11) : où une commande doit tourner, et correction de ses propres cartes et messages.
//  1. executer_sur_pc refuse la syntaxe bash et les chemins Linux, avec quoi faire (PowerShell, chemins Windows, NAS) ;
//  2. une commande que le NAS peut faire n'est jamais demandée à l’utilisateur (demander_a_utilisateur refusé, avertissement sous
//     une réponse), consigne dans le socle des agents et du Pilote Évolution ;
//  4. un agent corrige ou retire SA carte et SON message (fait_pour_utilisateur etat corrige / message), jamais ceux d'un autre fil.
// Partie pure (module) + instance isolée sans modèle (routes /api/agent/*).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { attendreServeur } from './lib-test-serveur.mjs';
import { refusCommandePC, faisableSurNAS, commandesFaisablesNAS, ligneCommandeNAS, CONSIGNE_NAS_D_ABORD } from '../server/commandes-lieu.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };

// ---------------------------------------------------------------- 1. module : refus PC
const bash = [
  ['ls -la /mnt/nas/Travail', /chemin Linux/],
  ['cd /app/data && git status', /Linux/],
  ['grep -r foo . | head -5', /bash/],
  ['#!/bin/bash\necho ok', /bash/],
  ['export FOO=1', /bash/],
  ['rm -rf build', /bash/],
  ['cat <<EOF > a.txt\nx\nEOF', /bash/],
  ['npm test 2>/dev/null', /bash/],
  ['cd C:\\Users\\Camille\\Documents\\Projets && npm test', /&&/],
  ['sudo apt install ffmpeg', /bash/],
  ['bash -c "echo hi"', /bash/],
];
for (const [c, re] of bash) { const r = refusCommandePC(c); check(`PC : refusé « ${c.split('\n')[0]} »`, r && re.test(r.raison) && /PowerShell/.test(r.message), JSON.stringify(r)); }
const r83 = refusCommandePC('ls /mnt/nas/Travail');
check('PC : chemin du NAS → message qui dit de le lancer sur le NAS soi-même', r83?.nas && /sur le NAS/.test(r83.message) && /chemins Windows/.test(r83.message), r83?.message);
check('PC : dossier Linux refusé', !!refusCommandePC('Get-ChildItem', '/app/data'));
const ps = [
  'Get-ChildItem -Recurse C:\\Users\\Camille\\Documents\\Projets | Select-Object -First 5',
  'blender -b scene.blend -o //rendu/ -f 1',
  'nvidia-smi',
  'python -m pip --version',
  'Invoke-WebRequest https://example.com/app/x -OutFile a.html',
  'git -C C:\\Users\\Camille\\Documents\\Projets\\tp4 log --oneline -5',
  '$env:FOO = "1"; node scripts/test.mjs; if ($?) { Write-Output fini }',
  'Remove-Item -Recurse .\\build',
  'cmd /c dir',
];
for (const c of ps) check(`PC : accepté « ${c.slice(0, 60)} »`, refusCommandePC(c) === null, JSON.stringify(refusCommandePC(c)));

// ---------------------------------------------------------------- 2. module : faisable sur le NAS
const nas = [
  'ssh -i ~/.ssh/nas -p 22 utilisateur@nas.local "docker exec jacquard sh -c \'cd /app/data && git log -1\'"',
  'ssh -i ~/.ssh/nas -p 22 utilisateur@nas.local "ls /volume1/docker"',
  'git -C /app/data/jacquard-next log --oneline -3',
  'node /app/data/_q2.mjs',
  'ls /mnt/nas/Travail',
];
for (const c of nas) check(`NAS : faisable « ${c.slice(0, 70)} »`, !!faisableSurNAS(c), c);
const hote = [
  'ssh -i ~/.ssh/nas -p 22 utilisateur@nas.local "sudo sh /volume1/docker/apps/jacquard/code/scripts/maj.sh"',
  'ssh -p 22 utilisateur@nas.local "docker compose -f /volume1/docker/apps/jacquard/docker-compose.yml up -d"',
  'ssh utilisateur@192.168.1.10 "docker restart jacquard"',
  'Get-ChildItem C:\\Users\\Camille\\Downloads',
  'winget install Blender.Blender',
  '',
];
for (const c of hote) check(`NAS : pas faisable par l'agent « ${c.slice(0, 70)} »`, faisableSurNAS(c) === null, JSON.stringify(faisableSurNAS(c)));
const texte = "Lance ceci :\n```powershell\nssh -i ~/.ssh/nas -p 22 utilisateur@nas.local \"docker exec jacquard sh -c 'cd /app/data/jacquard-next && git log -1'\"\n```\net ceci sur ton PC :\n```powershell\nGet-ChildItem C:\\Users\\Camille\n```\n```json\n{\"a\": \"/app/x\"}\n```";
const cn = commandesFaisablesNAS(texte);
check('Message : seul le bloc faisable sur le NAS est relevé (pas le bloc PC, pas le JSON)', cn.length === 1 && /docker exec jacquard/.test(cn[0].raison), JSON.stringify(cn));
check('Message : ligne d’avertissement lisible', /^⚠ Jacquard : la commande de ce message peut tourner sur le NAS/.test(ligneCommandeNAS(cn)), ligneCommandeNAS(cn));
check('Message sans commande : rien', commandesFaisablesNAS('Tout est fait, rien à lancer.').length === 0);

// Consignes : socle des agents (prompts/jacquard.md) et Pilote Évolution.
const socle = readFileSync(join(ROOT, 'prompts', 'jacquard.md'), 'utf8');
check('Socle : « NAS d’abord » (ne jamais demander à l’utilisateur une commande faisable sur le NAS)', /Server first: never ask the user \(or the PC\)/.test(socle) && !/always give the complete command from PowerShell on the PC/.test(socle));
check('Socle : corriger soi-même une carte ou un message devenu faux', /fix it yourself \(fait_pour_utilisateur/.test(socle));
const pilote = readFileSync(join(ROOT, 'server', 'pilote-evolution.mjs'), 'utf8');
check('Pilote Évolution : la consigne du lot cite la règle NAS d’abord', /`5\. \$\{CONSIGNE_NAS_D_ABORD\}`/.test(pilote) && /Ne demande jamais à l’utilisateur/.test(CONSIGNE_NAS_D_ABORD));
const runnerSrc = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
check('Runner : avertissement sous la réponse branché (commandesFaisablesNAS)', /commandesFaisablesNAS\(out\)/.test(runnerSrc) && /ligneCommandeNAS\(cn\)/.test(runnerSrc));

// ---------------------------------------------------------------- routes (instance isolée)
const dir = mkdtempSync(join(tmpdir(), 'jacquard-lieu-'));
const PORT = '7841', B = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-lieu';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let srv = null, cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return j; };
const agent = async (action, body, th, projet = 'jacquard') => { const r = await fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ ...body, _project: projet, _thread: th }) }); const j = await r.json().catch(() => ({})); j._code = r.status; return j; };
try {
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0' }, stdio: 'ignore' });
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const coord = (await f('/api/projects/jacquard')).coordinateur;
  const autre = (await f('/api/projects', { method: 'POST', body: { name: 'Autre projet lieu', rediger: false } })).project;
  const filAutre = (await f('/api/projects/' + autre.id)).coordinateur;

  // 1. Outil pc (executer_sur_pc) : refus de la syntaxe AVANT tout le reste (PC absent ou pas, aucune carte déposée).
  const avant = (await f('/api/demandes')).length;
  const p1 = await agent('pc', { commande: 'ls -la /mnt/nas/Travail', raison: 'essai' }, coord.id);
  check('executer_sur_pc en bash / chemin du NAS : refusé (400) avec quoi faire, aucune carte', p1._code === 400 && p1.syntaxe === 'linux' && p1.nas && /sur le NAS/.test(p1.error || '') && (await f('/api/demandes')).length === avant, JSON.stringify(p1));
  const p2 = await agent('pc', { commande: 'Get-ChildItem C:\\Users\\Camille\\Documents\\Projets', raison: 'essai' }, coord.id);
  check('executer_sur_pc en PowerShell : passe le contrôle (ici PC absent → 409)', p2._code === 409 && !p2.syntaxe, JSON.stringify(p2));
  const d1 = await agent('demander_a_utilisateur', { type: 'geste', titre: 'Lancer la commande de rangement sur ton PC', commande: 'find . -name "*.tmp" | xargs rm', ou: 'pc' }, coord.id);
  check('Carte « ou: pc » en bash : refusée, avec PowerShell / chemins Windows', d1._code === 400 && /PowerShell/.test(d1.error || '') && d1.syntaxe === 'linux', JSON.stringify(d1));
  const d2 = await agent('demander_a_utilisateur', { type: 'geste', titre: 'Lancer la commande git sur le NAS', commande: 'ssh -i ~/.ssh/nas -p 22 utilisateur@nas.local "docker exec jacquard sh -c \'git -C /app/data/jacquard-next log -1\'"', ou: 'manuel' }, coord.id);
  check('Carte avec une commande faisable sur le NAS : refusée (« lance-la toi-même »)', d2._code === 400 && d2.nas && /Lance-la toi-même/.test(d2.error || ''), JSON.stringify(d2));
  const d2b = await agent('demander_a_utilisateur', { type: 'geste', titre: 'Lancer la commande git sur le NAS', commande: 'git -C /app/data/jacquard-next log -1', ou: 'nas', raison_main: 'fil en lecture seule : je ne peux pas lancer de commande' }, coord.id);
  check('… sauf avec raison_main (fil qui ne peut pas la lancer)', d2b._code === 200 && /^Q\d+$/.test(d2b.demande || ''), JSON.stringify(d2b));
  const d3 = await agent('demander_a_utilisateur', { type: 'geste', titre: 'Redémarrer Jacquard sur le NAS (hôte)', commande: 'ssh -i ~/.ssh/nas -p 22 utilisateur@nas.local "sudo sh /volume1/docker/apps/jacquard/code/scripts/maj.sh"', ou: 'manuel' }, coord.id);
  check('Carte pour l’hôte du NAS (sudo maj.sh) : acceptée', d3._code === 200 && /^Q\d+$/.test(d3.demande || ''), JSON.stringify(d3));

  // 4. Correction de SA carte.
  const q = Number(String(d3.demande).slice(1));
  const c0 = await agent('fait_pour_utilisateur', { numero: `Q${q}`, etat: 'corrige', titre: 'Redémarrer Jacquard sur le NAS (hôte, mise à jour)', raison: 'le titre ne disait pas que c’est la mise à jour' }, filAutre.id, autre.id);
  check('Correction par un AUTRE fil : refusée (403)', c0._code === 403 && /tes propres cartes/.test(c0.error || ''), JSON.stringify(c0));
  const c1 = await agent('fait_pour_utilisateur', { numero: `Q${q}`, etat: 'corrige', titre: 'Redémarrer Jacquard sur le NAS (hôte, mise à jour)', raison: 'court' }, coord.id);
  check('Correction sans vraie raison : refusée', c1._code === 400, JSON.stringify(c1));
  const c2 = await agent('fait_pour_utilisateur', { numero: `Q${q}`, etat: 'corrige', titre: 'Redémarrer Jacquard sur le NAS (hôte, mise à jour)', detail: 'Mise à jour de 18 h : lance-la quand tu ne joues pas.', raison: 'le titre ne disait pas que c’est la mise à jour' }, coord.id);
  const dq = (await f('/api/demandes')).find(d => d.id === q);
  check('Correction de SA carte : même numéro, nouveau titre et détail, toujours ouverte', c2._code === 200 && c2.corrigee && dq?.statut === 'ouverte' && /mise à jour\)$/.test(dq.titre) && /18 h/.test(JSON.stringify(dq)), JSON.stringify({ c2, dq }));
  const fil = await f(`/api/threads/${coord.id}`);
  check('Trace dans le fil : « Corrigé par l’agent : Qn »', fil.messages.some(m => m.role === 'evenement' && new RegExp(`Corrigé par l’agent : Q${q}`).test(m.content)));
  const c3 = await agent('fait_pour_utilisateur', { numero: `Q${q}`, etat: 'corrige', commande: 'git -C /app/data/jacquard-next status', ou: 'nas', raison: 'en fait il suffit d’un git status' }, coord.id);
  check('Correction vers une commande faisable sur le NAS : refusée (lance-la toi-même)', c3._code === 400 && c3.nas, JSON.stringify(c3));

  // 4. Message de l'agent devenu faux : retiré ou corrigé, seulement le sien.
  const db = new DatabaseSync(join(dir, 'jacquard.db'));
  const ins = db.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, created_at) VALUES (?, ?, ?, ?, ?, ?)`);
  const m1 = Number(ins.run(randomUUID(), coord.id, 'assistant', 'claude', 'Les tests sont verts (42/42).', new Date().toISOString()).lastInsertRowid);
  const m2 = Number(ins.run(randomUUID(), coord.id, 'assistant', 'claude', 'Le fichier est dans Travail/rapport.md.', new Date().toISOString()).lastInsertRowid);
  const mM = Number(ins.run(randomUUID(), coord.id, 'user', 'proprio', 'Fais le rapport.', new Date().toISOString()).lastInsertRowid);
  db.close();
  const x0 = await agent('fait_pour_utilisateur', { message: m1, etat: 'plus_besoin', raison: 'les tests n’avaient pas tourné' }, filAutre.id, autre.id);
  check('Message d’un autre fil : refusé', x0._code === 404, JSON.stringify(x0));
  const x1 = await agent('fait_pour_utilisateur', { message: mM, etat: 'plus_besoin', raison: 'je veux retirer ce message' }, coord.id);
  check('Message de l’utilisateur : jamais (403)', x1._code === 403, JSON.stringify(x1));
  const x2 = await agent('fait_pour_utilisateur', { message: m1, etat: 'plus_besoin', raison: 'les tests n’avaient pas tourné' }, coord.id);
  const x3 = await agent('fait_pour_utilisateur', { message: m2, etat: 'corrige', correction: 'Le fichier est dans Travail/rapports/rapport-30-11.md.', raison: 'mauvais chemin donné' }, coord.id);
  const fil2 = await f(`/api/threads/${coord.id}`);
  const a = fil2.messages.find(m => m.id === m1), b = fil2.messages.find(m => m.id === m2);
  check('Son message retiré : marqué en tête, texte d’origine gardé', x2._code === 200 && /^> ⚠ Message retiré par l’agent \(les tests n’avaient pas tourné\)/.test(a?.content || '') && /42\/42/.test(a?.content || ''), JSON.stringify({ x2, a: a?.content }));
  check('Son message corrigé : correction ajoutée sous le texte', x3._code === 200 && /✎ Correction de l’agent \(mauvais chemin donné\)/.test(b?.content || '') && /rapport-30-11/.test(b?.content || ''), JSON.stringify({ x3, b: b?.content }));
  const x4 = await agent('fait_pour_utilisateur', { message: m1, etat: 'plus_besoin', raison: 'les tests n’avaient pas tourné' }, coord.id);
  check('Retirer deux fois : 409', x4._code === 409, JSON.stringify(x4));
} catch (e) { check('déroulé sans exception', false, e.stack); }
finally { srv?.kill(); await sleep(700); try { rmSync(dir, { recursive: true, force: true }); } catch {} }

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
