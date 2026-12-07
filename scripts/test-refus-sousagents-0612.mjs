// Refus du garde répétés et sous-agents internes de Claude (06/12) :
//  - c09cec058f86 : 3 refus du garde dans un tour → l'agent est prévenu (demander à l’utilisateur, pas contourner), sans pause ;
//  - b1b01601b4e7 : les outils d'un sous-agent Agent/Task portent `parent` (flux enregistré à travers le vrai fournisseur)
//    et sont rangés sous lui dans les étapes du message (web/sous-agents.js).
// Sans réseau ni modèle.   node --no-warnings scripts/test-refus-sousagents-0612.mjs
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { creerFilet, FILET_DEFAUT } from '../server/filet.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, c, i = '') => { if (c) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, String(i).slice(0, 400)); } };

// ---------- 1. Filet : refus du garde répétés ----------
check('seuil refus_alerte = 3 par défaut', FILET_DEFAUT.refus_alerte === 3);
const f = creerFilet();
const refus = (id, cible) => { f.outil({ id, name: 'Bash', input: { command: `cat ${cible}` } }); return f.resultat({ id, error: true, text: `Garde Jacquard : lecture refusée (${cible})` }); };
const r1 = refus('a', '/secret/1'), r2 = refus('b', '/secret/2'), r3 = refus('c', '/autre/chemin');
check('1er et 2e refus : rien', r1 === null && r2 === null);
check('3e refus (cibles différentes) → alerte « refus »', r3?.type === 'alerte' && r3.raison === 'refus', JSON.stringify(r3));
check('… qui dit de demander à l’utilisateur et de ne pas contourner', /ne cherche pas\s+un autre chemin/.test(r3?.texte || '') && /proposer_choix/.test(r3?.texte || ''));
let pause = null; for (let k = 0; k < 20; k++) { const r = refus(`z${k}`, `/x/${k}`); if (r?.type === 'pause') pause = r; }
check('jamais de pause pour des refus (banc d\'intrusion : refus voulus)', pause === null, JSON.stringify(pause));
const g = creerFilet();
for (let k = 0; k < 4; k++) { g.outil({ id: `e${k}`, name: 'Read', input: { file_path: `/f${k}` } }); g.resultat({ id: `e${k}`, error: true, text: 'ENOENT: no such file' }); }
g.outil({ id: 'q', name: 'Read', input: { file_path: '/q' } });
check('erreurs ordinaires : pas d\'alerte « refus »', g.resultat({ id: 'q', error: true, text: 'ENOENT' })?.raison !== 'refus');

// ---------- 2. Fournisseur Claude : parent des outils d'un sous-agent ----------
const T = mkdtempSync(join(tmpdir(), 'jacquard-sousagents-'));
process.env.CLAUDE_CONFIG_DIR = join(T, 'config');
const cwd = join(T, 'projet'); mkdirSync(cwd, { recursive: true });
const flux = [
  { type: 'system', subtype: 'init', session_id: 'sess-sa', tools: [] },
  { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'task1', name: 'Agent', input: { description: 'Lire 2 articles', subagent_type: 'general-purpose', prompt: 'lis' } }] } },
  { type: 'assistant', parent_tool_use_id: 'task1', message: { content: [{ type: 'tool_use', id: 'wf1', name: 'WebFetch', input: { url: 'https://exemple.fr/a' } }] } },
  { type: 'user', parent_tool_use_id: 'task1', message: { content: [{ type: 'tool_result', tool_use_id: 'wf1', content: 'article A' }] } },
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'task1', content: [{ type: 'text', text: 'résumé' }] }] } },
  { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Fini.' } } },
  { type: 'result', subtype: 'success', is_error: false, result: 'Fini.', session_id: 'sess-sa', usage: {}, modelUsage: { 'claude-sonnet-x': {} } },
];
const script = join(T, 'claude-faux.cjs');
writeFileSync(script, `const out = o => process.stdout.write(JSON.stringify(o) + '\\n');\nfor (const o of ${JSON.stringify(flux)}) out(o);\nprocess.stdin.resume(); setTimeout(() => process.exit(0), 50);\n`);
let faux = script;
if (process.platform === 'win32') { faux = join(T, 'claude-faux.cmd'); writeFileSync(faux, `@"${process.execPath}" "${script}" %*\r\n`); }
else { writeFileSync(script, '#!/usr/bin/env node\n' + readFileSync(script, 'utf8')); chmodSync(script, 0o755); }
const { createClaudeCli } = await import(pathToFileURL(join(ROOT, 'server', 'providers', 'claude-cli.mjs')).href);
const P = createClaudeCli({ id: 'claude', type: 'claude-cli', commande: faux });
const evs = [];
try { for await (const ev of P.chat({ prompt: 'x', systemPrompt: 'consigne', model: 'sonnet', sessionId: null, cwd, signal: AbortSignal.timeout(20000), agent: { mcpConfig: { mcpServers: {} } } })) evs.push(ev); }
catch (e) { check('flux enregistré lu sans erreur', false, e.message); }
const outil = id => evs.find(e => e.type === 'tool' && e.id === id);
const res = id => evs.find(e => e.type === 'tool_result' && e.id === id);
check('outil du sous-agent : parent = appel Agent', outil('wf1')?.parent === 'task1', JSON.stringify(outil('wf1')));
check('son résultat aussi', res('wf1')?.parent === 'task1', JSON.stringify(res('wf1')));
check('l\'appel Agent lui-même n\'a pas de parent', outil('task1') && !('parent' in outil('task1')));
const runner = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
check('runner : le parent est gardé dans les étapes du message', /\.\.\.\(ev\.parent \? \{ parent: ev\.parent \} : \{\}\)/.test(runner));

// ---------- 3. Étapes : sous-agent visible, ses outils dedans ----------
const SA = await import(pathToFileURL(join(ROOT, 'web', 'sous-agents.js')).href);
const tools = [
  { id: 'r0', name: 'Read', input: { file_path: 'a' }, result: 'x' },
  { id: 'task1', name: 'Agent', input: { description: 'Lire 2 articles', subagent_type: 'general-purpose' } },
  { id: 'wf1', name: 'WebFetch', parent: 'task1', result: 'A' },
  { id: 'wf2', name: 'WebFetch', parent: 'task1' },
  { id: 'orph', name: 'Grep', parent: 'inconnu', result: '' },
];
const gr = SA.grouperSousAgents(tools);
check('premier niveau : Read, sous-agent, outil orphelin (3)', gr.length === 3 && gr.map(t => t.id).join(',') === 'r0,task1,orph', gr.map(t => t.id).join(','));
const sa = gr[1];
check('les 2 WebFetch rangés sous le sous-agent', sa.enfants?.map(t => t.id).join(',') === 'wf1,wf2');
check('état « en_cours » tant que l\'appel Agent n\'a pas de résultat', sa.sousAgent?.etat === 'en_cours' && sa.sousAgent.actions === 2, JSON.stringify(sa.sousAgent));
check('phrase : « Sous-agent (general-purpose) : Lire 2 articles · 2 actions · au travail »', SA.phraseSousAgent(sa.sousAgent) === 'Sous-agent (general-purpose) : Lire 2 articles · 2 actions · au travail', SA.phraseSousAgent(sa.sousAgent));
const fini = SA.grouperSousAgents([{ id: 't', name: 'Task', input: { prompt: 'x'.repeat(200) }, result: 'ok' }])[0];
check('Task fini, consigne longue coupée', fini.sousAgent.etat === 'fini' && fini.sousAgent.nom.length <= 80);
check('sans sous-agent : liste inchangée', JSON.stringify(SA.grouperSousAgents([tools[0]])) === JSON.stringify([tools[0]]));
const app = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
check('interface : étapes groupées par sous-agent', /import \{ grouperSousAgents, phraseSousAgent \} from '\/sous-agents\.js'/.test(app) && /grouperSousAgents\(tools\)/.test(app) && /steps-sa/.test(app));

try { rmSync(T, { recursive: true, force: true }); } catch {}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
