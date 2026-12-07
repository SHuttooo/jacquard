// Correctifs tirés de l'audit des conversations (27/11) : fils au titre proche, arrêter un fil, retirer ses propres
// accords devenus inutiles, séparateur entre blocs de texte. Instance isolée, aucun appel de modèle.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { attendreServeur } from './lib-test-serveur.mjs';
import { titresProches } from '../server/orchestration.mjs';
import { createClaudeCli } from '../server/providers/claude-cli.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-audit-conv-'));

// ---------- 0. Outils des fils directs sous Jacquard (« patron ») : outils de travail, plus ceux du coordinateur ----------
{
  const { outilsDuRole } = await import('./mesure-socle.mjs');
  const noms = (await outilsDuRole('patron', { JACQUARD_OUTILS_MODE: 'complet' })).map(t => t.name);
  const garder = ['demander_permission', 'lancer_fil', 'arreter_fil', 'executer_code', 'executer_sur_pc', 'chercher_conversations', 'creer_projet', 'demander_a_utilisateur', 'fait_pour_utilisateur', 'voir_attente', 'lister_projets', 'programmer_rappel', 'lire_skill', 'regler_connecteurs'];
  const retirer = ['ouvrir_fil', 'ouvrir_projet', 'changer_architecture', 'allocations', 'ajuster_allocation', 'preparer_version', 'lancer_workflow', 'livrer_chantier', 'classement_modeles'];
  check('Patron : garde ses outils de travail (dont demander_permission)', garder.every(n => noms.includes(n)), garder.filter(n => !noms.includes(n)).join(','));
  check('Patron : plus les outils propres au coordinateur', retirer.every(n => !noms.includes(n)), retirer.filter(n => noms.includes(n)).join(','));
  const coord = (await outilsDuRole('coordination', { JACQUARD_OUTILS_MODE: 'complet' })).map(t => t.name);
  check('Coordinateur : inchangé (ouvrir_fil, preparer_version, arreter_fil)', ['ouvrir_fil', 'preparer_version', 'arreter_fil', 'lancer_fil'].every(n => coord.includes(n)));
}

// ---------- 1. Titres proches ----------
for (const [a, b, att] of [
  ['Rapport PDF TP4 identification', 'Rapport PDF TP4', true],
  ['Rapport PDF du TP4 (identification)', 'rapport pdf tp4 identification', true],
  ['Rapport PDF TP4', 'Explication du code TP4', false],
  ['Recréer les projets', 'Résumé des projets', false],
  ['Audit sécurité du garde', 'Audit de sécurité du garde de Jacquard', true],
  ['', 'x', false],
]) check(`titres ${att ? '' : 'non '}proches : « ${a} » / « ${b} »`, titresProches(a, b) === att);

// ---------- 2. Séparateur entre deux blocs de texte (faux CLI Claude) ----------
if (process.platform !== 'win32') {
  const faux = join(dir, 'faux-claude');
  const evs = [
    { type: 'system', subtype: 'init', session_id: 'S', tools: [] },
    { type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
    { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Je lis le fichier (scipy absent, je lis le .mat autrement).' } } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
    { type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
    { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Résultats calculés.' } } },
    { type: 'stream_event', event: { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } } },
    { type: 'stream_event', event: { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '\n- un point' } } },
    { type: 'result', subtype: 'success', is_error: false, result: 'Résultats calculés.', session_id: 'S', usage: { input_tokens: 1, output_tokens: 1 } },
  ];
  writeFileSync(faux, `#!/usr/bin/env node\nprocess.stdin.resume(); process.stdin.once('data', () => { for (const l of ${JSON.stringify(evs.map(e => JSON.stringify(e)))}) process.stdout.write(l + '\\n'); process.exit(0); });\n`);
  chmodSync(faux, 0o755);
  const cli = createClaudeCli({ id: 'claude', commande: faux });
  let texte = '';
  try { for await (const ev of cli.chat({ prompt: 'x', systemPrompt: 's', cwd: dir, agent: {} })) if (ev.type === 'text') texte += ev.text; } catch (e) { texte = 'ERREUR ' + e.message; }
  check('Deux blocs de texte séparés par une ligne vide (plus de « …autrement).Résultats »)', texte === 'Je lis le fichier (scipy absent, je lis le .mat autrement).\n\nRésultats calculés.\n- un point', JSON.stringify(texte));
} else console.log('(séparateur : test du faux CLI seulement sous Linux)');

// ---------- 2 bis. Identité git : hors chantier, celle du dépôt (pas celle du conteneur) ----------
{
  const { envAgent } = await import('../server/providers/proc.mjs');
  const { SANS_IDENTITE_GIT } = await import('../server/runner.mjs');
  const { ENV_GIT_AGENT } = await import('../server/chantiers.mjs');
  const { execFileSync } = await import('node:child_process');
  const { mkdirSync } = await import('node:fs');
  const e = envAgent({ ...SANS_IDENTITE_GIT, A: 'b' });
  check('envAgent : une clé à null est retirée, les autres gardées', !('GIT_AUTHOR_NAME' in e) && !('GIT_COMMITTER_EMAIL' in e) && e.A === 'b' && e.PATH === process.env.PATH);
  // Le conteneur fixe GIT_AUTHOR_* (docker-compose) : on le simule dans l'environnement du serveur.
  const avant = { ...process.env };
  Object.assign(process.env, { GIT_AUTHOR_NAME: 'Jacquard', GIT_AUTHOR_EMAIL: 'jacquard@localhost', GIT_COMMITTER_NAME: 'Jacquard', GIT_COMMITTER_EMAIL: 'jacquard@localhost' });
  const depot = join(dir, 'tp');
  mkdirSync(depot, { recursive: true });
  const git = (env, ...a) => execFileSync('git', ['-C', depot, ...a], { encoding: 'utf8', env }).trim();
  try {
    git(envAgent(SANS_IDENTITE_GIT), 'init', '-q');
    git(envAgent(SANS_IDENTITE_GIT), 'config', 'user.name', 'utilisateur');
    git(envAgent(SANS_IDENTITE_GIT), 'config', 'user.email', 'etudiant@example.invalid');
    writeFileSync(join(depot, 'q1.m'), '% Q1\n');
    git(envAgent(SANS_IDENTITE_GIT), 'add', '-A');
    git(envAgent(SANS_IDENTITE_GIT), 'commit', '-qm', 'Q1 : identification');
    check('Dépôt de l’utilisateur : commit à SON identité malgré GIT_AUTHOR_* du conteneur', git(process.env, 'log', '-1', '--format=%an <%ae> / %cn') === 'utilisateur <etudiant@example.invalid> / utilisateur', git(process.env, 'log', '-1', '--format=%an <%ae> / %cn'));
    writeFileSync(join(depot, 'q2.m'), '% Q2\n');
    git(envAgent(ENV_GIT_AGENT), 'add', '-A');
    git(envAgent(ENV_GIT_AGENT), 'commit', '-qm', 'chantier');
    check('Chantier de Jacquard : identité de l’agent (inchangé)', git(process.env, 'log', '-1', '--format=%an') === ENV_GIT_AGENT.GIT_AUTHOR_NAME);
  } catch (x) { ko++; console.log('ERREUR git', x.message); }
  finally { for (const k of Object.keys(SANS_IDENTITE_GIT)) { if (k in avant) process.env[k] = avant[k]; else delete process.env[k]; } }
}

// ---------- 3. Serveur réel : lancer_fil, arreter_fil, accords ----------
const sdir = join(dir, 'srv');
const TOKEN = 'jeton-test-audit-conv', PORT = '7781', B = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: sdir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0' }, stdio: 'ignore' });
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, j: await r.json().catch(() => ({})) }; };
const agent = (action, body) => fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, j: await r.json().catch(() => ({})) }));
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Cours M2', niveau: 'edition', rediger: false } })).j.project;
  const sdb = new DatabaseSync(join(sdir, 'jacquard.db'));
  const now = new Date().toISOString();
  const fil = (id, titre, parent = null) => sdb.prepare(`INSERT INTO threads(id, project_id, title, kind, created_at, updated_at, permissions, parent_thread_id) VALUES (?, ?, ?, 'fil', ?, ?, 'auto', ?)`).run(id, pr.id, titre, now, now, parent);
  fil('parent', 'TP4 identification');
  fil('enfant', 'Rapport PDF TP4 identification', 'parent');
  fil('autre', 'Autre sujet');
  const acc = (id, th) => sdb.prepare(`INSERT INTO demandes(id, cle, type, owner, project_id, thread_id, priorite, titre, detail, cree_le, statut) VALUES (?, ?, 'permission', 'proprio', ?, ?, 'normale', 'Lance une commande : ls', ?, ?, 'ouverte')`)
    .run(id, `accord:t${id}`, pr.id, th, JSON.stringify({ differee: 1, outil: 'natif:Bash', input: { command: 'ls' }, raisons: ['hors liste'], cible: 'ls', expire_le: new Date(Date.now() + 3600e3).toISOString() }), now);
  acc(901, 'enfant'); acc(902, 'autre');
  sdb.close();

  const d = await agent('lancer_fil', { _project: pr.id, _thread: 'parent', titre: 'Rapport PDF du TP4', consigne: 'fais le rapport', type: 'redaction' });
  check('lancer_fil : un fil actif au titre proche est rendu au lieu d’un doublon', d.status === 200 && d.j.deja === true && d.j.fil === 'enfant' && /forcer/.test(d.j.note || ''), JSON.stringify(d));

  const r0 = await agent('fait_pour_utilisateur', { _project: pr.id, _thread: 'parent', numero: 'Q901', etat: 'fait' });
  check('Accord du garde : « fait » refusé (seul l’utilisateur valide), message clair', r0.status === 400 && /seul l’utilisateur/.test(r0.j.error || ''), JSON.stringify(r0));
  const r1 = await agent('fait_pour_utilisateur', { _project: pr.id, _thread: 'parent', numero: 'Q901', etat: 'plus_besoin', raison: 'numpy absent : le calcul passe par le PC' });
  check('Accord demandé par un fil lancé : retiré par le parent (plus besoin, rien exécuté)', r1.status === 200 && r1.j.statut === 'ecartee', JSON.stringify(r1));
  const r2 = await agent('fait_pour_utilisateur', { _project: pr.id, _thread: 'parent', numero: 'Q902', etat: 'plus_besoin', raison: 'je pense que ce n’est plus utile' });
  check('Accord d’un fil sans lien : refusé (403)', r2.status === 403, JSON.stringify(r2));
  const r3 = await agent('fait_pour_utilisateur', { _project: pr.id, _thread: 'autre', numero: 'Q902', etat: 'plus_besoin', raison: 'x' });
  check('Raison trop courte : refusée', r3.status === 400, JSON.stringify(r3));
  const vdb = new DatabaseSync(join(sdir, 'jacquard.db'), { readOnly: true });
  const q901 = vdb.prepare(`SELECT statut, reponse FROM demandes WHERE id = 901`).get();
  const ligne = vdb.prepare(`SELECT content FROM messages WHERE thread_id = 'enfant' AND role = 'evenement' ORDER BY id DESC LIMIT 1`).get();
  vdb.close();
  check('Trace : statut, raison et ligne dans le fil d’origine', q901.statut === 'ecartee' && /retiré par l’agent/.test(q901.reponse) && /Accord retiré/.test(ligne?.content || ''), JSON.stringify({ q901, ligne }));

  const a1 = await agent('arreter_fil', { _project: pr.id, _thread: 'autre', fil: 'enfant', raison: 'doublon' });
  check('arreter_fil : refusé pour un fil qu’on n’a pas lancé', a1.status === 403, JSON.stringify(a1));
  const a2 = await agent('arreter_fil', { _project: pr.id, _thread: 'parent', fil: 'enfant', raison: 'doublon du rapport' });
  check('arreter_fil : le parent arrête son fil, rien n’est supprimé', a2.status === 200 && a2.j.ok && a2.j.fil === 'enfant', JSON.stringify(a2));
  const d2 = await agent('lancer_fil', { _project: pr.id, _thread: 'autre', titre: 'Rapport PDF TP4', consigne: 'x', type: 'redaction', forcer: false });
  check('Un fil arrêté ne bloque plus un nouveau lancement (pas rendu comme doublon)', !(d2.j.deja && d2.j.fil === 'enfant'), JSON.stringify(d2).slice(0, 300));
  const a3 = await agent('arreter_fil', { _project: pr.id, _thread: 'parent', fil: 'parent' });
  check('arreter_fil : pas son propre fil', a3.status === 400, JSON.stringify(a3));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally {
  srv.kill(); await new Promise(r => setTimeout(r, 800));
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
