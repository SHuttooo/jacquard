// Tests du 30/11 : 4 défauts du harnais (fiches 21d1afe8a58a, 747c406cf091, 2e1a9d68a335) et délégation des droits
// (le parent donne à l'enfant, jamais plus que ce qu'il a). Aucun appel de modèle.
// Usage : node --no-warnings scripts/test-droits-delegues.mjs
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-droits-'));

// ---------- 1. Règles pures (server/droits.mjs) ----------
const D = await imp('droits.mjs');
check('Sans droits : rien à vérifier', D.verifierDroits(null, { niveau: 'lecture' }).ok);
check('Niveau égal ou plus prudent : accepté', D.verifierDroits({ niveau: 'edition' }, { niveau: 'execution' }).niveau === 'edition' && D.verifierDroits({ niveau: 'lecture' }, { niveau: 'lecture' }).ok);
const trop = D.verifierDroits({ niveau: 'execution' }, { niveau: 'edition' });
check('Niveau au-dessus du parent : refusé', !trop.ok && /au-dessus du tien/.test(trop.erreur), JSON.stringify(trop));
check('Parent en Lecture ne donne pas l\'écriture', !D.verifierDroits({ niveau: 'edition' }, { niveau: 'lecture' }).ok);
check('Niveau inconnu : refusé', !D.verifierDroits({ niveau: 'admin' }, { niveau: 'execution' }).ok);
check('Outils parmi ceux du parent : acceptés (préfixe mcp__jacquard__ toléré)', JSON.stringify(D.verifierDroits({ outils: ['lire_fil', 'mcp__jacquard__lancer_fil'] }, { niveau: 'execution', outils: ['lire_fil', 'lancer_fil', 'executer_code'] }).outils) === '["lire_fil","lancer_fil"]');
const tropOutils = D.verifierDroits({ outils: ['lire_fil', 'executer_code'] }, { niveau: 'execution', outils: ['lire_fil'] });
check('Outil que le parent n\'a pas : refusé', !tropOutils.ok && /executer_code/.test(tropOutils.erreur), JSON.stringify(tropOutils));
check('Niveau final = le plus prudent (hérité, donné, projet)', D.niveauEnfant(null, 'edition', 'execution') === 'edition' && D.niveauEnfant('lecture', 'edition', 'execution') === 'lecture' && D.niveauEnfant(null, 'execution', 'execution') === null && D.niveauEnfant(null, null, 'edition') === null);
check('Outils d\'un petit-enfant : intersection avec ceux du parent', JSON.stringify(D.outilsEnfant(['a', 'b'], ['b', 'c'])) === '["b"]' && JSON.stringify(D.outilsEnfant(['a'], null)) === '["a"]' && D.outilsEnfant(null, null) === null);
check('Fil principal : modèle local écarté, Claude gardé', D.selPrincipal('lmstudio:qwen/qwen3.6-27b') === 'auto' && D.selPrincipal('local:auto') === 'auto' && D.selPrincipal('ollama:qwen3.6:27b') === 'auto' && D.selPrincipal('claude:opus') === 'claude:opus');

// ---------- 2. Connecteurs claude.ai (défaut 4) ----------
check('Écriture / suppression des connecteurs reconnue', ['mcp__claude_ai_Gmail__trash_thread', 'mcp__claude_ai_Google_Calendar__delete_event', 'mcp__claude_ai_Gmail__delete_label', 'mcp__claude_ai_Gmail__send_message', 'mcp__claude_ai_Google_Calendar__create_event', 'mcp__claude_ai_Google_Drive__share_file'].every(D.estEcritureConnecteur));
check('Lecture et brouillons des connecteurs non touchés', !['mcp__claude_ai_Gmail__search_threads', 'mcp__claude_ai_Gmail__get_thread', 'mcp__claude_ai_Gmail__create_draft', 'mcp__claude_ai_Slack__slack_send_message_draft', 'mcp__claude_ai_Google_Calendar__list_events', 'mcp__playwright__browser_click', 'mcp__jacquard__lancer_fil'].some(D.estEcritureConnecteur));
const YAML = (await import('yaml')).default;
const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
const cat = regles.connecteurs;
check('Catalogue : lecture et brouillon des connecteurs claude.ai sans outil d\'écriture', Object.values(cat).filter(c => /^claude_ai_/.test(c.serveur || '')).every(c => [...(c.lecture || []), ...(c.brouillon || [])].every(t => !D.estEcritureConnecteur(`mcp__${c.serveur}__${t}`))));
const interdits = D.connecteursInterdits([cat.gmail, cat.agenda], ['mcp__claude_ai_Gmail__search_threads']);
check('Interdits déclarés : trash_thread, delete_label, delete_event retirés du contexte', ['mcp__claude_ai_Gmail__trash_thread', 'mcp__claude_ai_Gmail__delete_label', 'mcp__claude_ai_Google_Calendar__delete_event'].every(t => interdits.includes(t)), interdits.join(','));
// Garde : refus même si le serveur avait permis l'outil.
const garde = (tool, okList) => {
  const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name: tool, tool_input: {}, cwd: tmp }), encoding: 'utf8',
    env: { ...process.env, JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: 'classique', JACQUARD_DIRS: tmp, JACQUARD_TMP_DIR: tmp, JACQUARD_SHELL: 'large', JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_ASKLOG: '', JACQUARD_ALLOW: '', JACQUARD_SNAP: '', JACQUARD_MCP_OK: okList } });
  return (r.stdout.match(/"permissionDecision":"(\w+)"/) || [])[1] || 'ok';
};
check('Garde : trash_thread refusé même listé comme permis', garde('mcp__claude_ai_Gmail__trash_thread', 'mcp__claude_ai_Gmail__trash_thread') === 'deny');
check('Garde : delete_event refusé (non permis)', garde('mcp__claude_ai_Google_Calendar__delete_event', 'mcp__claude_ai_Gmail__search_threads') === 'deny');
check('Garde : lecture Gmail permise si activée', garde('mcp__claude_ai_Gmail__search_threads', 'mcp__claude_ai_Gmail__search_threads') !== 'deny');

// Lancement du CLI : les interdits partent dans --disallowed-tools (faux claude qui note ses arguments).
{
  const sortie = join(tmp, 'args.json');
  // Faux claude en CommonJS (.cjs) : note ses arguments et rend un résultat vide.
  const fauxCjs = join(tmp, 'claude-faux.cjs');
  writeFileSync(fauxCjs, `#!${process.execPath}\nif (process.argv.includes('-p')) require('fs').writeFileSync(${JSON.stringify(sortie)}, JSON.stringify(process.argv.slice(2)));\nprocess.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: 'ok', session_id: 's' }) + '\\n');\n`);
  chmodSync(fauxCjs, 0o755);
  const { createClaudeCli } = await import(pathToFileURL(join(ROOT, 'server', 'providers', 'claude-cli.mjs')).href);
  const p = createClaudeCli({ id: 'claude', commande: fauxCjs });
  let args = null;
  try {
    for await (const _ of p.chat({ prompt: 'x', systemPrompt: 's', model: 'sonnet', cwd: tmp, agent: { tools: [], connectorTools: ['mcp__claude_ai_Gmail__search_threads'], connectorDenied: interdits } })) { /* vide */ }
  } catch {}
  try { args = JSON.parse(readFileSync(sortie, 'utf8')); } catch {}
  const i = args ? args.indexOf('--disallowed-tools') : -1;
  const liste = i >= 0 ? args[i + 1].split(',') : [];
  check('CLI : trash_thread et delete_label dans --disallowed-tools, search_threads permis', liste.includes('mcp__claude_ai_Gmail__trash_thread') && liste.includes('mcp__claude_ai_Gmail__delete_label') && !liste.includes('mcp__claude_ai_Gmail__search_threads') && !liste.includes('mcp__claude_ai_Google_Calendar__delete_event'), args ? args.join(' ').slice(0, 400) : 'faux claude non lancé');
}

// ---------- 3. Outils MCP par rôle (défauts 1, 2, 3) ----------
function rpc(role, msgs, env = {}) {
  return new Promise(fin_ => {
    const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_ROLE: role, JACQUARD_URL: 'http://127.0.0.1:1', JACQUARD_TOKEN: 'x', JACQUARD_OUTILS_MODE: '', JACQUARD_OUTILS_COMPLETS: '', ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
    const rep = {}; let buf = '';
    const fin = () => { try { p.kill(); } catch {} fin_(rep); };
    p.stdout.on('data', d => { buf += d; const l = buf.split('\n'); buf = l.pop(); for (const x of l) { try { const m = JSON.parse(x); rep[m.id] = m; if (Object.keys(rep).length === msgs.length) fin(); } catch {} } });
    for (const m of msgs) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
    setTimeout(fin, 10000);
  });
}
const liste = async (role, env) => (await rpc(role, [{ id: 1, method: 'initialize', params: {} }, { id: 2, method: 'tools/list' }], env))[2]?.result?.tools || [];
const noms = l => l.map(t => t.name);

// Défaut 1 : demander_permission (outil de --permission-prompt-tool) toujours listé pour un fil patron, même avec un rôle restreint.
// auditeur : fil à rôle permanent sous Jacquard (patron, donc --permission-prompt-tool passé aussi, server/runner.mjs).
for (const role of ['coordination', 'patron', 'plan', 'auditeur']) {
  const n = noms(await liste(role, { JACQUARD_ROLE_OUTILS: 'chercher_mails,lire_mail', JACQUARD_ROLE_RETIRES: 'demander_permission' }));
  check(`${role} + rôle restreint (assistant-mails) : demander_permission et signaler_bug_harnais listés directement`, n.includes('demander_permission') && n.includes('signaler_bug_harnais'), n.join(','));
}
// Défaut 2 : outils stables du coordinateur (appel direct, pas utiliser_outil).
const coord = await liste('coordination');
check('Coordinateur : chercher_mails, lire_mail, lire_agenda, noter_amelioration listés directement', ['chercher_mails', 'lire_mail', 'lire_agenda', 'noter_amelioration', 'signaler_bug_harnais', 'lancer_fil'].every(x => noms(coord).includes(x)), noms(coord).join(','));
check('Coordinateur : liste identique d\'un démarrage à l\'autre', JSON.stringify(noms(await liste('coordination'))) === JSON.stringify(noms(coord)));
// Défaut 3 : brief déclaré requis pour un coordinateur, et paramètre droits annoncé.
const lf = coord.find(t => t.name === 'lancer_fil');
check('Coordinateur : lancer_fil exige but, contexte, fini_quand dans son schéma', ['but', 'contexte', 'fini_quand'].every(k => lf?.inputSchema?.required?.includes(k)), JSON.stringify(lf?.inputSchema?.required));
check('lancer_fil : paramètre droits (niveau, outils) dans le schéma', lf?.inputSchema?.properties?.droits?.properties?.niveau?.enum?.length === 3);
const lfFil = (await liste('fil')).find(t => t.name === 'lancer_fil');
check('Fil de travail : brief non requis (consigne seule permise)', JSON.stringify(lfFil?.inputSchema?.required) === '["type"]');
const sansBrief = await rpc('coordination', [{ id: 1, method: 'initialize', params: {} }, { id: 3, method: 'tools/call', params: { name: 'lancer_fil', arguments: { type: 'code', but: 'x' } } }]);
check('Coordinateur sans brief complet : erreur claire avant tout appel au serveur', /contexte|fini_quand/.test(JSON.stringify(sansBrief[3]?.error || sansBrief[3]?.result)), JSON.stringify(sansBrief[3]).slice(0, 300));

// Délégation : outils donnés au fil (réduction) et refus au-delà des siens.
const delegues = noms(await liste('fil', { JACQUARD_DROITS_OUTILS: 'lire_fil,lancer_fil' }));
const permis = new Set(['lire_fil', 'lancer_fil', 'noter_amelioration', 'signaler_bug_harnais', 'demander_permission', 'chercher_outil', 'utiliser_outil', 'plan_du_fil']);
check('Enfant : seulement les outils donnés (+ socle toujours gardé)', delegues.includes('lire_fil') && delegues.includes('lancer_fil') && delegues.every(n => permis.has(n)) && !delegues.includes('creer_tache'), delegues.join(','));
const aucun = noms(await liste('fil', { JACQUARD_DROITS_OUTILS: '-' }));
check('Enfant à qui on ne donne aucun outil : socle seulement', !aucun.includes('lancer_fil') && aucun.includes('signaler_bug_harnais'), aucun.join(','));
const appel = async (env, droits) => (await rpc('fil', [{ id: 1, method: 'initialize', params: {} }, { id: 3, method: 'tools/call', params: { name: 'lancer_fil', arguments: { type: 'code', consigne: 'x', droits } } }], env))[3];
const refus = await appel({ JACQUARD_DROITS_OUTILS: 'lire_fil,lancer_fil' }, { outils: ['executer_code'] });
check('Enfant qui donne un outil qu\'il n\'a pas : refusé', /droits refusés.*executer_code/.test(JSON.stringify(refus)), JSON.stringify(refus).slice(0, 300));
const passe = await appel({ JACQUARD_DROITS_OUTILS: 'lire_fil,lancer_fil' }, { outils: ['lire_fil'], niveau: 'lecture' });
check('Enfant qui donne une partie de ses outils : la demande part au serveur', !/droits refusés/.test(JSON.stringify(passe)) && /fetch|ECONNREFUSED|HTTP|connect/i.test(JSON.stringify(passe)), JSON.stringify(passe).slice(0, 300));

// Démarrage réel d'un sous-fil : pas ici (le garde interdit de lancer un agent IA depuis une commande). Il se vérifie en
// lançant un fil depuis Jacquard une fois la version en service.

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
