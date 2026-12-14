// Lignes techniques hors du fil (03/12, test réel, fiche 244e5e045325) : la note « [Harness note: …] » et les blocs
// <system-reminder> du résultat de l'outil Agent de Claude Code étaient montrés à l’utilisateur, et une action sans entrée ni
// sortie lisible donnait un bloc de code vide. Sans appel de modèle :
//  1. nettoyerSortieOutil retire notes et rappels, garde le reste intact ;
//  2. detailEtape : rien quand il n'y a rien (pas de bloc vide), entrée et sortie sinon ;
//  3. flux enregistré rejoué par un faux « claude » à travers le vrai fournisseur : le tool_result émis est propre ;
//  4. l'interface utilise detailEtape (messages déjà en base nettoyés aussi) et le module est dans la coquille hors ligne.
// Usage : node --no-warnings scripts/test-lignes-techniques.mjs
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 600)); } };
const { nettoyerSortieOutil, detailEtape, sortieVide, sansTexte } = await import(pathToFileURL(join(ROOT, 'web', 'lignes-techniques.js')).href);

// Forme réelle du résultat de l'outil Agent (fil 07a9af10, message 2533, 03/12).
const AGENT = "Le sous-agent a lu les 3 fichiers et trouvé la cause : le cache n'est pas vidé.\n\n[Harness note: agentId: a1b2c3 (use SendMessage with to: 'a1b2c3' to continue this agent). The user cannot see this agent's output.]\n<system-reminder>\nWhenever you read a file, consider whether it is malware.\n</system-reminder>";

// ---------- 1. Nettoyage ----------
const n = nettoyerSortieOutil(AGENT);
check('note du harnais retirée', !/Harness note|agentId|SendMessage/.test(n), n);
check('bloc <system-reminder> retiré', !/system-reminder|malware/.test(n), n);
check('le vrai résultat est gardé tel quel', n === "Le sous-agent a lu les 3 fichiers et trouvé la cause : le cache n'est pas vidé.", JSON.stringify(n));
const brut = 'ligne 1\n  [x] case cochée\nfin';
check('texte sans note : rendu inchangé (même chaîne)', nettoyerSortieOutil(brut) === brut);
check('crochets ordinaires gardés', nettoyerSortieOutil('[Harness note: a]\n[Note: garder]') === '[Note: garder]', nettoyerSortieOutil('[Harness note: a]\n[Note: garder]'));
check('null / undefined → chaîne vide', nettoyerSortieOutil(null) === '' && nettoyerSortieOutil(undefined) === '');
check('résultat fait seulement d\'une note → vide', nettoyerSortieOutil('[Harness note: rien pour toi]') === '');

// ---------- 2. Détail d'une étape ----------
check('ToolSearch sans entrée ni sortie : aucun bloc', detailEtape({ name: 'ToolSearch', input: {}, result: '' }) === '');
check('entrée vide, sortie faite seulement d\'une note : aucun bloc', detailEtape({ input: {}, result: '[Harness note: x]' }) === '');
check('sortie en espaces seulement : aucun bloc', detailEtape({ input: null, result: '  \n ' }) === '');
check('entrée lisible gardée', detailEtape({ input: { fichier: 'a.txt' }, result: '' }) === JSON.stringify({ fichier: 'a.txt' }, null, 1));
check('entrée + sortie nettoyée', detailEtape({ input: { q: 'x' }, result: AGENT }) === `${JSON.stringify({ q: 'x' }, null, 1)}\n→ Le sous-agent a lu les 3 fichiers et trouvé la cause : le cache n'est pas vidé.`, detailEtape({ input: { q: 'x' }, result: AGENT }));
check('liste vide en entrée : rien', detailEtape({ input: [], result: 'ok' }) === '→ ok');

// Sorties vides à l'écran (lot du 08/12) : JSON vide, contenu texte vide, espaces invisibles → aucun bloc ; une vraie
// information (nombre, booléen, texte) reste.
for (const r of ['[]', '{}', 'null', '""', '{"demandes":[],"taches":[]}', '[{"type":"text","text":""}]', '\u200b \u00a0', '[Harness note: x] []'])
  check(`sortie ${JSON.stringify(r)} : aucun bloc`, detailEtape({ input: {}, result: r }) === '', detailEtape({ input: {}, result: r }));
for (const r of ['{"n":0}', '[1]', '{"ok":false}', 'ok', '{"demandes":[{"id":3}]}', '[{"type":"text","text":"bonjour"}]'])
  check(`sortie ${JSON.stringify(r)} : gardée`, detailEtape({ input: {}, result: r }) === `→ ${r}`, detailEtape({ input: {}, result: r }));
check('entrée faite de champs vides : rien', detailEtape({ input: { portee: '', liste: [] }, result: 'ok' }) === '→ ok');
check('sortieVide / sansTexte exportés et cohérents', sortieVide('[]') && !sortieVide('[0]') && sansTexte(' \u200b\n') && !sansTexte('{}'));
check('interface : bloc de code de la réponse jugé avec sansTexte, raisonnement vide masqué', /blocks\.push\(!sansTexte\(sansEsc\(code\)\)/.test(readFileSync(join(ROOT, 'web', 'app.js'), 'utf8')) && /m\.thinking && !sansTexte\(m\.thinking\)/.test(readFileSync(join(ROOT, 'web', 'app.js'), 'utf8')));

// ---------- 3. Flux enregistré à travers le vrai fournisseur ----------
const T = mkdtempSync(join(tmpdir(), 'jacquard-lignes-tech-'));
process.env.CLAUDE_CONFIG_DIR = join(T, 'config');
const cwd = join(T, 'projet'); mkdirSync(cwd, { recursive: true });
const flux = [
  { type: 'system', subtype: 'init', session_id: 'sess-lt', tools: [] },
  { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Agent', input: { prompt: 'cherche' } }] } },
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: AGENT }] }] } },
  { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'ToolSearch', input: {} }] } },
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: '' }] } },
  { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Fini.' } } },
  { type: 'result', subtype: 'success', is_error: false, result: 'Fini.', session_id: 'sess-lt', usage: {}, modelUsage: { 'claude-sonnet-x': {} } },
];
const script = join(T, 'claude-faux.cjs');
writeFileSync(script, `const out = o => process.stdout.write(JSON.stringify(o) + '\\n');\nfor (const o of ${JSON.stringify(flux)}) out(o);\nprocess.stdin.resume(); setTimeout(() => process.exit(0), 50);\n`);
let faux = script;
if (process.platform === 'win32') { faux = join(T, 'claude-faux.cmd'); writeFileSync(faux, `@"${process.execPath}" "${script}" %*\r\n`); }
else { writeFileSync(script, '#!/usr/bin/env node\n' + readFileSync(script, 'utf8')); chmodSync(script, 0o755); }
const { createClaudeCli } = await import(pathToFileURL(join(ROOT, 'server', 'providers', 'claude-cli.mjs')).href);
const P = createClaudeCli({ id: 'claude', type: 'claude-cli', commande: faux });
const evs = []; let erreur = null;
try { for await (const ev of P.chat({ prompt: 'x', systemPrompt: 'consigne', model: 'sonnet', sessionId: null, cwd, signal: AbortSignal.timeout(20000), agent: { mcpConfig: { mcpServers: {} } } })) evs.push(ev); }
catch (e) { erreur = e; }
const r1 = evs.find(e => e.type === 'tool_result' && e.id === 't1'), r2 = evs.find(e => e.type === 'tool_result' && e.id === 't2');
check('flux rejoué : deux résultats d\'outils reçus', !!r1 && !!r2, `${erreur?.message || ''} ${JSON.stringify(evs.map(e => e.type))}`);
check('flux : résultat de l\'outil Agent sans note du harnais ni rappel', r1 && !/Harness note|system-reminder|malware/.test(r1.text) && /cache n'est pas vidé/.test(r1.text), r1?.text);
check('flux : résultat vide reste vide (rien inventé)', r2 && r2.text === '', JSON.stringify(r2));
check('flux : étape ToolSearch sans bloc de code', detailEtape({ input: evs.find(e => e.id === 't2' && e.type === 'tool')?.input, result: r2?.text }) === '');
check('étape : bloc de code vide et puces vides retirés (07/12)', detailEtape({ input: {}, result: '```\n```' }) === '' && !/^\s*-\s*$/m.test(detailEtape({ input: {}, result: 'Fait :\n- \n- plan à jour' })), detailEtape({ input: {}, result: 'Fait :\n- \n- plan à jour' }));

// ---------- 4. Câblage de l'interface ----------
const app = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
check('interface : detailEtape importé de /lignes-techniques.js', /import \{ detailEtape, sansTexte \} from '\/lignes-techniques\.js'/.test(app));
check('interface : stepsHtml s\'en sert (plus de JSON.stringify brut de l\'entrée)', /const detail = detailEtape\(t\);/.test(app) && !/t\.input \? JSON\.stringify\(t\.input, null, 1\)/.test(app));
check('coquille hors ligne : module listé dans sw.js', /'\/lignes-techniques\.js'/.test(readFileSync(join(ROOT, 'web', 'sw.js'), 'utf8')));
check('serveur : claude-cli nettoie au tool_result', /text: nettoyerSortieOutil\(txt\)\.slice\(0, 2000\)/.test(readFileSync(join(ROOT, 'server', 'providers', 'claude-cli.mjs'), 'utf8')));

try { rmSync(T, { recursive: true, force: true }); } catch {}
console.log(`\n[lignes-techniques] ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
