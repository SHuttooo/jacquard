// Tests du pont des outils de Jacquard pour les modèles locaux (lot 2, 29/11) : outils différés (≈ 1 k tokens), appels par
// utiliser_outil, outils dangereux retirés, et une vraie boucle openai-local contre un faux LM Studio.
//   node --no-warnings scripts/test-outils-jacquard-local.mjs
import http from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
const { avecOutilsJacquard, RETIRES_LOCAL } = await imp('outils-jacquard-local.mjs');
const { outilsLocaux } = await imp('outils-locaux.mjs');
const { createOpenAILocal } = await imp('providers/openai-local.mjs');
let ko = 0, n = 0;
const check = (nom, ok, detail = '') => { n++; if (!ok) ko++; console.log(`${ok ? '✓' : '✗'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); };

const appels = [];
const jacquard = http.createServer((req, res) => { let d = ''; req.on('data', c => d += c); req.on('end', () => { const b = JSON.parse(d || '{}'); appels.push({ action: req.url.replace('/api/agent/', ''), b }); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify([{ id: 'p1', nom: 'Projet un' }])); }); });
await new Promise(r => jacquard.listen(0, '127.0.0.1', r));
const dir = mkdtempSync(join(tmpdir(), 'jacquard-local-'));
writeFileSync(join(dir, 'notes.md'), 'bonjour');
const env = { JACQUARD_URL: `http://127.0.0.1:${jacquard.address().port}`, JACQUARD_TOKEN: 'x', JACQUARD_PROJECT: 'p', JACQUARD_THREAD: 't', JACQUARD_ROLE: 'code', JACQUARD_TMP_DIR: dir };
const nouveau = () => avecOutilsJacquard(outilsLocaux({ dir, niveau: 'edition', db: null, onAfficher: () => {} }), { mcp: join(ROOT, 'server', 'mcp.mjs'), env });

try {
  const t = nouveau();
  await t.preparer();
  const noms = t.defs.map(d => d.name);
  const tok = Math.round(JSON.stringify(t.defs).length / 3.5);
  check(`Outils : 5 locaux + essentiels + chercher_outil/utiliser_outil (${noms.length}, ≈ ${tok} tokens)`, ['lister_fichiers', 'lire_fichier', 'ecrire_fichier', 'demander_a_utilisateur', 'chercher_outil', 'utiliser_outil'].every(x => noms.includes(x)) && tok < 1900, // 1800 → 1900 le 06/12 : 10 outils Drive au catalogue de chercher_outil
    noms.join(', '));
  check('Pas de doublon (afficher_fichier / chercher_archive : version locale)', new Set(noms).size === noms.length);
  const cat = t.defs.find(d => d.name === 'chercher_outil')?.description || '';
  check('Catalogue sans les outils retirés aux modèles locaux', RETIRES_LOCAL.every(x => !cat.includes(x + ',') && !cat.endsWith(x)) && !noms.some(x => RETIRES_LOCAL.includes(x)), cat);
  check('Format OpenAI : name, description, parameters de type object', t.defs.every(d => d.name && typeof d.description === 'string' && d.parameters?.type === 'object'));
  const r = await t.exec('utiliser_outil', { nom: 'lister_taches', arguments: {} });
  check('utiliser_outil → /api/agent/taches avec le projet et le fil du tour', appels.some(a => a.action === 'taches' && a.b._project === 'p' && a.b._thread === 't') && /Projet un/.test(r), r);
  let e = null; try { await t.exec('utiliser_outil', { nom: 'executer_sur_pc', arguments: { commande: 'dir', raison: 'x' } }); } catch (x) { e = x.message; }
  check('executer_sur_pc refusé à un modèle local', /pas disponible/.test(e || ''), e);
  e = null; try { await t.exec('executer_code', { commande: 'ls' }); } catch (x) { e = x.message; }
  check('executer_code refusé à un modèle local', /pas disponible/.test(e || ''), e);
  check('Outil local exécuté localement (lire_fichier)', await t.exec('lire_fichier', { chemin: 'notes.md' }) === 'bonjour');
  check('Phrase d’activité pour un outil de Jacquard', /tâches/i.test(t.phrase('utiliser_outil', { nom: 'lister_taches' })), t.phrase('utiliser_outil', { nom: 'lister_taches' }));
  t.fermer();

  // Boucle complète openai-local : le faux LM Studio demande utiliser_outil, puis répond.
  let corps = [];
  const lm = http.createServer((req, res) => { let d = ''; req.on('data', c => d += c); req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'qwen' }] }));
    const b = JSON.parse(d); corps.push(b);
    const dejaOutil = b.messages.some(m => m.role === 'tool');
    res.end(JSON.stringify({ usage: { prompt_tokens: 100, completion_tokens: 5 }, choices: [{ message: dejaOutil ? { content: 'fini' } : { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'utiliser_outil', arguments: JSON.stringify({ nom: 'lister_taches', arguments: {} }) } }] } }] }));
  }); });
  await new Promise(r => lm.listen(0, '127.0.0.1', r));
  const prov = createOpenAILocal({ id: 'lmstudio', url: `http://127.0.0.1:${lm.address().port}/v1`, modele_defaut: 'qwen' });
  const evts = [];
  for await (const ev of prov.chat({ history: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'liste les projets' }], model: 'qwen', agent: { localTools: nouveau() } })) evts.push(ev);
  check('Boucle locale : l’outil différé est appelé puis le modèle conclut', evts.some(x => x.type === 'tool' && x.name === 'utiliser_outil') && evts.some(x => x.type === 'tool_result' && /Projet un/.test(x.text)) && evts.some(x => x.type === 'text' && x.text === 'fini'), JSON.stringify(evts).slice(0, 400));
  check('Le modèle local reçoit les outils différés (chercher_outil dans la requête)', corps[0]?.tools?.some(x => x.function.name === 'chercher_outil'));
  lm.close();
} catch (e) { ko++; console.log('✗ ERREUR', e.stack); }
finally { jacquard.close(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${n - ko}/${n} vérifications réussies`);
process.exit(ko ? 1 : 0);
