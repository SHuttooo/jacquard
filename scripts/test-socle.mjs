// Tests du socle (29/11) : outils MCP compactés + chercher_outil, sorties bornées, prompt système stable, état en fin de
// message (et pas redonné s'il n'a pas changé), nouveau fil sans l'historique du parent. Aucun appel de modèle.
// Usage : node --no-warnings scripts/test-socle.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-socle-'));
process.env.JACQUARD_TEST_DIR = tmp;

// ---------- 1. Outils MCP ----------
const { compacterOutils, squelette, borneSortie, FREQUENTS } = await imp('mcp-socle.mjs');
function rpc(role, msgs, env = {}) {
  return new Promise(ok_ => {
    const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_ROLE: role, JACQUARD_URL: 'http://127.0.0.1:1', JACQUARD_TOKEN: 'x', ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
    const rep = {}; let buf = '';
    const fin = () => { try { p.kill(); } catch {} ok_(rep); };
    p.stdout.on('data', d => { buf += d; const l = buf.split('\n'); buf = l.pop(); for (const x of l) { try { const m = JSON.parse(x); rep[m.id] = m; if (Object.keys(rep).length === msgs.length) fin(); } catch {} } });
    for (const m of msgs) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
    setTimeout(fin, 10000);
  });
}
const liste = async (role, env) => (await rpc(role, [{ id: 1, method: 'initialize', params: {} }, { id: 2, method: 'tools/list' }], env))[2]?.result?.tools || [];
const complets = await liste('fil', { JACQUARD_OUTILS_COMPLETS: '1' });
const compacts = await liste('fil', { JACQUARD_OUTILS_MODE: 'compact' }); // mode compact (le différé du lot 2 : test-outils-differes.mjs)
const taille = l => JSON.stringify(l).length;
check(`Fil : outils compactés plus courts (${taille(compacts)} < 70 % de ${taille(complets)} car.)`, taille(compacts) < 0.7 * taille(complets));
check('Mêmes noms d\'outils (garde, règles et Antigravity inchangés) + chercher_outil', complets.every(t => compacts.some(c => c.name === t.name)) && compacts.some(t => t.name === 'chercher_outil') && !complets.some(t => t.name === 'chercher_outil'));
check('Schémas MCP valides : type object partout, champs requis gardés', compacts.every(t => t.inputSchema?.type === 'object') && complets.every(t => JSON.stringify(compacts.find(c => c.name === t.name).inputSchema.required || []) === JSON.stringify(t.inputSchema.required || [])));
const rare = compacts.find(t => t.name === 'changer_modele');
check('Outil rare : résumé + renvoi à chercher_outil, squelette sans descriptions', /chercher_outil/.test(rare?.description) && !JSON.stringify(rare.inputSchema).includes('description') && rare.inputSchema.properties.effort.enum.length === 5, JSON.stringify(rare));
const freq = compacts.find(t => t.name === 'demander_a_utilisateur');
check('Outil fréquent : décrit en entier (abrégé relu), paramètres décrits', !/chercher_outil\]/.test(freq.description) && /LUI SEUL/.test(freq.description) && !!freq.inputSchema.properties.type.description);
const r = await rpc('fil', [{ id: 1, method: 'initialize', params: {} }, { id: 3, method: 'tools/call', params: { name: 'chercher_outil', arguments: { noms: ['changer_modele', 'mcp__jacquard__generer_image'] } } }, { id: 4, method: 'tools/call', params: { name: 'chercher_outil', arguments: { recherche: 'image générer' } } }], { JACQUARD_OUTILS_MODE: 'compact' });
const t3 = r[3]?.result?.content?.[0]?.text || '';
const plein = complets.find(t => t.name === 'changer_modele');
check('chercher_outil rend la description ENTIÈRE et le schéma détaillé', t3.includes(plein.description) && t3.includes('"description"') && /## generer_image/.test(t3), t3.slice(0, 300));
check('chercher_outil par mots-clés trouve generer_image', /## generer_image/.test(r[4]?.result?.content?.[0]?.text || ''));
const coord = await liste('coordination', { JACQUARD_OUTILS_MODE: 'compact' });
check('Coordinateur : ouvrir_fil reste décrit en entier, avec « contexte » (court contexte, pas l\'historique)', !/chercher_outil\]/.test(coord.find(t => t.name === 'ouvrir_fil')?.description || '') && !!coord.find(t => t.name === 'ouvrir_fil')?.inputSchema.properties.contexte);
check('Squelette : un paramètre nommé « description » est gardé', 'description' in squelette({ type: 'object', properties: { description: { type: 'string', description: 'x' } } }).properties);
check('Liste fréquente : demander_permission toujours décrit en entier', FREQUENTS.has('demander_permission') && compacterOutils([{ name: 'demander_permission', description: 'x'.repeat(500), inputSchema: { type: 'object', properties: {} } }], 'patron')[0].description.length === 500);

// ---------- 2. Sorties volumineuses ----------
const gros = Array.from({ length: 3000 }, (_, i) => `ligne ${i}`).join('\n');
const b = borneSortie(gros, { outil: 'lire_fil', dir: tmp });
const chemin = (b.match(/Texte complet : (\S+?) \(/) || [])[1];
check('Sortie de 3 000 lignes coupée à 2 000, texte complet sur disque', b.split('\n').length < 2010 && chemin && existsSync(chemin) && readFileSync(chemin, 'utf8') === gros, b.slice(-200));
check('Sortie courte rendue telle quelle', borneSortie('court', { dir: tmp }) === 'court');

// ---------- 3. Prompt système stable, état en fin de message ----------
const { openDb } = await imp('db.mjs');
const { createContexte } = await imp('contexte.mjs');
const { createArchive } = await imp('archive.mjs');
const { createRunner } = await imp('runner.mjs');
const YAML = (await import('yaml')).default;
const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
const db = openDb(join(tmp, 'j.db'));
const contexte = createContexte({ root: ROOT, projetsDir: join(tmp, 'projets'), db, getRegles: () => regles });
const s1 = contexte.systemPrompt({ project_id: 'jacquard', niveau: 'lecture', incognito: false, threadKind: 'fil' });
const s2 = contexte.systemPrompt({ project_id: 'jacquard', niveau: 'execution', incognito: false, threadKind: 'fil' });
check('Prompt système identique quel que soit le niveau (le niveau est dans le message)', s1 === s2);
const vus = [];
let n = 0;
const faux = { id: 'faux', nom: 'Faux', type: 'faux', supportsHistory: false, status: async () => ({ ok: true }),
  async *chat({ prompt, systemPrompt }) { vus.push({ prompt, systemPrompt }); yield { type: 'session', id: 'S-faux' }; yield { type: 'text', text: `réponse ${++n}` }; yield { type: 'done', usage: { input_tokens: 10, output_tokens: 2 } }; } };
regles.roles = { ...(regles.roles || {}), chat: ['faux:x'], tache: ['faux:x'] };
const prov = { faux };
const runner = createRunner({ db, archive: createArchive({ localDir: join(tmp, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ list: [faux], byId: prov }), root: ROOT, token: 'x', port: 1 });
// Parent avec un long historique, puis un fil « lancé » (nouveau fil) : il ne doit pas en hériter.
const parent = db.createThread({ project_id: 'jacquard', title: 'Parent' });
for (let i = 0; i < 6; i++) db.addMessage({ thread_id: parent.id, role: i % 2 ? 'assistant' : 'user', author: i % 2 ? 'faux' : 'proprio', content: `SECRET-PARENT-${i} ` + 'bla '.repeat(200) });
const th = db.createThread({ project_id: 'jacquard', title: 'Fil' });
db.raw.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(parent.id, th.id);
try {
  await runner.runTurn({ thread: db.getThread(th.id), sel: 'faux:x', text: 'Première demande', author: 'proprio' });
  await runner.runTurn({ thread: db.getThread(th.id), sel: 'faux:x', text: 'Deuxième demande', author: 'proprio', extraSystem: 'CONSIGNE-DU-TOUR' });
  await runner.runTurn({ thread: db.getThread(th.id), sel: 'faux:x', text: 'Troisième demande', author: 'proprio' });
} catch (e) { check('Tours du faux modèle', false, e.stack); }
const [v1, v2, v3] = vus;
check('Trois tours joués', vus.length === 3, vus.length);
// Auteur obligatoire (30/11) : plus de « proprio » par défaut dans runTurn et enqueue.
{
  let e1 = null; try { await runner.runTurn({ thread: db.getThread(th.id), sel: 'faux:x', text: 'sans auteur' }); } catch (x) { e1 = x.message; }
  check('runTurn sans auteur : refusé, aucun tour joué', /auteur obligatoire/.test(e1 || '') && vus.length === 3, e1);
  let e2 = null; try { runner.enqueue(db.getThread(th.id), 'sans auteur', 'auto'); } catch (x) { e2 = x.message; }
  check('enqueue sans auteur : refusé', /auteur obligatoire/.test(e2 || ''), e2);
  const { readdirSync } = await import('node:fs');
  const oublis = [];
  for (const f of readdirSync(join(ROOT, 'server')).filter(x => x.endsWith('.mjs'))) {
    const src = readFileSync(join(ROOT, 'server', f), 'utf8');
    for (const m of src.matchAll(/runTurn\(\{/g)) {
      if (/function\s+$/.test(src.slice(Math.max(0, m.index - 20), m.index))) continue;
      const appel = src.slice(m.index, src.indexOf('})', m.index));
      if (!/\bauthor\b/.test(appel)) oublis.push(`${f}:${src.slice(0, m.index).split('\n').length}`);
    }
    for (const m of src.matchAll(/\.enqueue\(([^;]*?)\);/g)) if (m[1].split(',').length < 4) oublis.push(`${f}:${src.slice(0, m.index).split('\n').length} (enqueue)`);
  }
  check('Tous les appels de runTurn / enqueue du serveur donnent un auteur', !oublis.length, oublis.join(', '));
}
if (v3) {
  check('Nouveau fil : rien de l\'historique du parent dans son premier message', !/SECRET-PARENT/.test(v1.prompt));
  check('1er tour : <etat_actuel> en FIN de message (après la demande), heure et consommation à la fin', v1.prompt.indexOf('Première demande') < v1.prompt.indexOf('<etat_actuel>') && v1.prompt.indexOf('<etat_actuel>') < v1.prompt.indexOf('<maintenant>'), v1.prompt.slice(0, 200));
  check('Prompt système identique aux trois tours, consigne du tour hors du système', v1.systemPrompt === v2.systemPrompt && v2.systemPrompt === v3.systemPrompt && !v2.systemPrompt.includes('CONSIGNE-DU-TOUR'));
  check('Consigne du tour donnée en fin de message (<etat_actuel>)', /<etat_actuel>[\s\S]*CONSIGNE-DU-TOUR[\s\S]*<\/etat_actuel>/.test(v2.prompt) && !v3.prompt.includes('CONSIGNE-DU-TOUR'));
  check('Session reprise : état stable inchangé non redonné (déjà dans son historique)', !/Niveau de sécurité ACTUEL/.test(v3.prompt) && /Niveau de sécurité ACTUEL/.test(v1.prompt), v3.prompt);
  check('Le message commence par la demande (début stable, rien de variable en tête)', v3.prompt.startsWith('Troisième demande'), v3.prompt.slice(0, 80));
}

try { rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
