// Tests du chargement différé des outils (lot 2, 29/11) : tools/list = essentiels + chercher_outil + utiliser_outil,
// liste stable (cache), appel des outils non listés, refus de ce qui doit rester direct, modes compact / complet.
//   node --no-warnings scripts/test-outils-differes.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ko = 0, n = 0;
const check = (nom, ok, detail = '') => { n++; if (!ok) ko++; console.log(`${ok ? '✓' : '✗'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); };
const { NON_DIFFERABLES, partagerOutils, modeOutils } = await import(pathToFileURL(join(ROOT, 'server', 'mcp-socle.mjs')).href);

// Faux serveur Jacquard : enregistre les appels /api/agent/<action> et répond { ok, action, args }.
const appels = [];
const srv = http.createServer((req, res) => { let d = ''; req.on('data', c => d += c); req.on('end', () => { const b = JSON.parse(d || '{}'); appels.push({ action: req.url.replace('/api/agent/', ''), b }); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, action: req.url, recu: b })); }); });
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const URL_ = `http://127.0.0.1:${srv.address().port}`;

function rpc(role, msgs, env = {}) {
  return new Promise(ok_ => {
    const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_ROLE: role, JACQUARD_URL: URL_, JACQUARD_TOKEN: 'x', JACQUARD_OUTILS_MODE: '', JACQUARD_OUTILS_COMPLETS: '', JACQUARD_OUTILS_ESSENTIELS: '', ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
    const rep = {}; let buf = '';
    const fin = () => { try { p.kill(); } catch {} ok_(rep); };
    p.stdout.on('data', d => { buf += d; const l = buf.split('\n'); buf = l.pop(); for (const x of l) { try { const m = JSON.parse(x); rep[m.id] = m; if (Object.keys(rep).length === msgs.length) fin(); } catch {} } });
    for (const m of msgs) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
    setTimeout(fin, 10000);
  });
}
const INIT = { id: 1, method: 'initialize', params: {} };
const liste = async (role, env) => (await rpc(role, [INIT, { id: 2, method: 'tools/list' }], env))[2]?.result?.tools || [];
const appel = async (role, name, args, env) => (await rpc(role, [INIT, { id: 3, method: 'tools/call', params: { name, arguments: args } }], env))[3]?.result || {};
const texte = r => r?.content?.[0]?.text || '';

check('Mode par défaut = differe ; COMPLETS=1 = complet ; compact reconnu', modeOutils({}) === 'differe' && modeOutils({ JACQUARD_OUTILS_COMPLETS: '1' }) === 'complet' && modeOutils({ JACQUARD_OUTILS_MODE: 'compact' }) === 'compact');

// ---------- 1. Liste ----------
const complets = await liste('fil', { JACQUARD_OUTILS_MODE: 'complet' });
const fil = await liste('fil');
const noms = l => l.map(t => t.name);
check(`Fil : moins d'outils listés (${fil.length} sur ${complets.length})`, fil.length < complets.length / 2);
check('Fil : chercher_outil et utiliser_outil listés', noms(fil).includes('chercher_outil') && noms(fil).includes('utiliser_outil'));
const caches = complets.filter(t => !noms(fil).includes(t.name)).map(t => t.name);
const desc = fil.find(t => t.name === 'chercher_outil')?.description || '';
check(`Catalogue : chaque outil non listé est nommé dans chercher_outil (${caches.length})`, caches.length > 10 && caches.every(c => desc.includes(c)), caches.filter(c => !desc.includes(c)).join(', '));
check('Fil : demander_a_utilisateur (essentiel) listé en entier', /LUI SEUL/.test(fil.find(t => t.name === 'demander_a_utilisateur')?.description || ''));
const code = await liste('code'), patron = await liste('patron');
check('executer_code toujours listé (le garde le reconnaît par son nom)', noms(code).includes('executer_code') && noms(patron).includes('executer_code'));
check('demander_permission toujours listé (outil de permission du CLI)', noms(patron).includes('demander_permission'));
check('Schémas valides : type object partout', [...fil, ...code, ...patron].every(t => t.inputSchema?.type === 'object'));
const t1 = JSON.stringify(await liste('coordination')), t2 = JSON.stringify(await liste('coordination'));
check('Liste identique d’un démarrage à l’autre (préfixe stable pour le cache)', t1 === t2);
const loc = await liste('fil', { JACQUARD_OUTILS_ESSENTIELS: 'demander_a_utilisateur' });
check(`JACQUARD_OUTILS_ESSENTIELS : liste réduite (${noms(loc).join(', ')})`, noms(loc).length <= 4 && noms(loc).includes('demander_a_utilisateur') && noms(loc).includes('utiliser_outil'));
const taille = l => JSON.stringify(l).length;
const compact = await liste('fil', { JACQUARD_OUTILS_MODE: 'compact' });
check(`Différé plus court que compact (${taille(fil)} < ${taille(compact)} car.) et que complet (${taille(complets)})`, taille(fil) < taille(compact) && taille(compact) < taille(complets));
check('Partage : aucun outil NON_DIFFERABLE derrière utiliser_outil', [...NON_DIFFERABLES].every(nd => !partagerOutils(complets.map(t => ({ ...t })), 'fil', {}).differes.some(t => t.name === nd)));

// ---------- 2. Appels ----------
appels.length = 0;
let r = await appel('fil', 'utiliser_outil', { nom: 'lister_images', arguments: { recherche: 'chat', limite: 3 } });
check('utiliser_outil appelle l’outil non listé (même route /api/agent que l’appel direct)', !r.isError && appels.some(a => a.action === 'lister_images' && a.b.recherche === 'chat' && a.b.limite === 3), JSON.stringify(r).slice(0, 300));
r = await appel('fil', 'utiliser_outil', { nom: 'mcp__jacquard__lister_images', arguments: '{"favoris": true}' });
check('utiliser_outil : préfixe mcp__jacquard__ toléré, arguments en texte JSON acceptés', !r.isError && appels.some(a => a.action === 'lister_images' && a.b.favoris === true), texte(r));
r = await appel('fil', 'utiliser_outil', { nom: 'lister_images', arguments: { limite: 'beaucoup' } });
check('utiliser_outil : arguments vérifiés (type faux → erreur claire + renvoi à chercher_outil)', r.isError && /chercher_outil/.test(texte(r)), texte(r));
r = await appel('code', 'utiliser_outil', { nom: 'executer_code', arguments: { commande: 'ls' } });
check('utiliser_outil refuse executer_code (doit passer en direct, sous le garde)', r.isError && /directement/.test(texte(r)), texte(r));
r = await appel('fil', 'utiliser_outil', { nom: 'deployer_next', arguments: {} });
check('utiliser_outil refuse un outil hors du rôle', r.isError && /non disponible/.test(texte(r)), texte(r));
appels.length = 0;
r = await appel('fil', 'lister_images', { limite: 2 });
check('Un outil non listé reste appelable par son nom (Antigravity, reprises)', !r.isError && appels.some(a => a.action === 'lister_images'));
r = await appel('fil', 'chercher_outil', { noms: ['changer_modele'] });
check('chercher_outil : fiche complète + rappel d’utiliser_outil', /## changer_modele/.test(texte(r)) && /utiliser_outil/.test(texte(r)) && texte(r).includes(complets.find(t => t.name === 'changer_modele').description), texte(r).slice(0, 300));
r = await appel('fil', 'chercher_outil', { recherche: 'rappel programmer' });
check('chercher_outil par mots-clés trouve programmer_rappel', /## programmer_rappel/.test(texte(r)));

// ---------- 3. Autres modes ----------
check('Mode complet : aucun outil de mécanisme', !noms(complets).includes('utiliser_outil') && !noms(complets).includes('chercher_outil'));
check('Mode compact : chercher_outil sans utiliser_outil', noms(compact).includes('chercher_outil') && !noms(compact).includes('utiliser_outil'));

srv.close();
console.log(`\n${n - ko}/${n} vérifications réussies`);
process.exit(ko ? 1 : 0);
