// Tests de executer_script (lot 2, 29/11) : un script dans un VRAI bac à sable (server/bac-a-sable.mjs lancé ici, instance
// jetable) enchaîne des outils de Jacquard par le relais de fichiers ; seuls ses console.log reviennent à l'agent.
//   node --no-warnings scripts/test-script-outils.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ko = 0, n = 0;
const check = (nom, ok, detail = '') => { n++; if (!ok) ko++; console.log(`${ok ? '✓' : '✗'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 500) : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const racine = mkdtempSync(join(tmpdir(), 'jacquard-bac-'));
const projet = join(racine, 'p1'); mkdirSync(projet);
const JETON = randomBytes(16).toString('hex');
const PORT_BAC = 17000 + Math.floor(Math.random() * 2000);
const bac = spawn(process.execPath, [join(ROOT, 'server', 'bac-a-sable.mjs')], { env: { PATH: process.env.PATH, BAC_JETON: JETON, BAC_RACINE: racine, BAC_PORT: String(PORT_BAC) }, stdio: 'ignore' });

// Faux serveur Jacquard : archive volumineuse (500 résultats), tâches, et l'outil executer relayé vers le bac à sable.
const ARCHIVE = Array.from({ length: 500 }, (_, i) => ({ fil: `f${i}`, titre: i % 50 === 0 ? `Rapport TP4 n° ${i}` : `Discussion ${i}`, extrait: 'texte '.repeat(40) }));
const appels = [];
const srv = http.createServer((req, res) => { let d = ''; req.on('data', c => d += c); req.on('end', async () => {
  const b = JSON.parse(d || '{}'), action = req.url.replace('/api/agent/', '');
  appels.push({ action, b });
  const rep = o => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (action === 'chercher') return rep(ARCHIVE);
  if (action === 'taches') return rep([{ id: 1, titre: 'Rapport', etat: 'fait' }, { id: 2, titre: 'Tests', etat: 'en_cours' }]);
  if (action === 'executer') {
    const r = await fetch(`http://127.0.0.1:${PORT_BAC}/executer`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-bac-jeton': JETON }, body: JSON.stringify({ projet: 'p1', dossier: '.', commande: b.commande, delai_s: b.delai_s }) });
    return rep(await r.json());
  }
  rep({ error: 'inconnu' });
}); });
await new Promise(r => srv.listen(0, '127.0.0.1', r));

function appel(code, role = 'code') {
  return new Promise(ok_ => {
    const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_ROLE: role, JACQUARD_URL: `http://127.0.0.1:${srv.address().port}`, JACQUARD_TOKEN: 'x', JACQUARD_DOSSIER_PROJET: projet, JACQUARD_TMP_DIR: racine }, stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = '';
    const fin = r => { try { p.kill(); } catch {} ok_(r); };
    p.stdout.on('data', d => { buf += d; for (const l of buf.split('\n')) { try { const m = JSON.parse(l); if (m.id === 2) fin(m); } catch {} } });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'executer_script', arguments: { code, delai_s: 60 } } }) + '\n');
    setTimeout(() => fin({ result: { isError: true, content: [{ text: 'délai du test' }] } }), 90000);
  });
}
const texte = m => m?.result?.content?.[0]?.text || '';

try {
  for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${PORT_BAC}/sante`); break; } catch { await sleep(100); } }
  // 1. Enchaîner deux outils et ne rendre qu'un résumé.
  let m = await appel(`const a = await jacquard.outil('chercher_archive', { question: 'TP4' });
const t = await jacquard.outil('lister_taches', {});
const tp4 = a.filter(x => /TP4/.test(x.titre));
console.log(JSON.stringify({ resultats: a.length, tp4: tp4.map(x => x.fil), taches_en_cours: t.filter(x => x.etat === 'en_cours').length }));`);
  const tx = texte(m);
  const brut = JSON.stringify(ARCHIVE).length + 200;
  check('Script : deux outils enchaînés dans le bac, résultat filtré rendu', !m.result?.isError && /"resultats":500/.test(tx) && /"tp4":\["f0","f50"/.test(tx) && /taches_en_cours":1/.test(tx) && /chercher_archive×1/.test(tx), tx);
  check(`Contexte épargné : ${tx.length} car. rendus au lieu de ${brut} (≈ ${Math.round(tx.length / 3.5)} tokens au lieu de ≈ ${Math.round(brut / 3.5)})`, tx.length * 20 < brut);
  check('La commande lancée passe par l’outil executer du serveur (garde du bac, quotas)', appels.some(a => a.action === 'executer' && /^node \.scripts-jacquard\/[\w-]+\/lanceur\.mjs$/.test(a.b.commande)), JSON.stringify(appels.map(a => a.b.commande).filter(Boolean)));
  check('Les appels d’outils portent le fil et le projet de l’agent (mêmes contrôles qu’un appel direct)', appels.some(a => a.action === 'chercher' && a.b.question === 'TP4'));
  const reste = existsSync(join(projet, '.scripts-jacquard')) ? readdirSync(join(projet, '.scripts-jacquard')) : [];
  check('Dossier du script supprimé à la fin', reste.length === 0, reste.join(', '));
  // 2. Refus.
  m = await appel(`try { await jacquard.outil('executer_code', { commande: 'id' }); console.log('PASSE'); } catch (e) { console.log('REFUS', e.message); }
try { await jacquard.outil('proposer_envoi', { canal: 'gmail', destinataires: 'x', texte: 'y' }); console.log('PASSE'); } catch (e) { console.log('REFUS', e.message); }
try { await jacquard.outil('chercher_conversations', { requete: 'x', demander_acces_prive: true }); console.log('PASSE'); } catch (e) { console.log('REFUS', e.message); }
try { await jacquard.outil('lister_projets', {}); console.log('PASSE'); } catch (e) { console.log('REFUS', e.message); }`);
  const t2 = texte(m);
  check('Refusés : outil d’exécution, envoi, levée du privé, outil hors du rôle', (t2.match(/REFUS/g) || []).length === 4 && !/PASSE/.test(t2), t2);
  // 3. Erreur du script et arguments faux.
  m = await appel(`const r = await jacquard.outil('lister_taches', { tous: 'peut-être' }).catch(e => 'ERR ' + e.message); console.log(r); throw new Error('boum');`);
  const t3 = texte(m);
  check('Arguments vérifiés comme un appel direct ; erreur du script rendue avec le code de sortie', /ERR .*tous/.test(t3) && /Code de sortie 1/.test(t3) && /boum/.test(t3), t3);
  // 4. Rôle sans exécution : outil absent.
  const lp = await new Promise(ok_ => { const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_ROLE: 'fil', JACQUARD_URL: 'http://127.0.0.1:1', JACQUARD_TOKEN: 'x', JACQUARD_OUTILS_MODE: 'complet' }, stdio: ['pipe', 'pipe', 'ignore'] }); let b = ''; p.stdout.on('data', d => { b += d; for (const l of b.split('\n')) { try { const x = JSON.parse(l); if (x.id === 2) { p.kill(); ok_(x.result.tools.map(t => t.name)); } } catch {} } }); p.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n'); });
  // executer_code est donné au fil ordinaire depuis la simulation du 01/12 (en Édition : direct dans le bac à sable depuis le 07/12, le garde juge la commande) ;
  // executer_script reste aux rôles de code.
  check('executer_script réservé aux rôles de code (pas un fil ordinaire)', !lp.includes('executer_script') && lp.includes('executer_code'));
} catch (e) { ko++; console.log('✗ ERREUR', e.stack); }
finally { srv.close(); try { bac.kill(); } catch {} try { rmSync(racine, { recursive: true, force: true }); } catch {} }
console.log(`\n${n - ko}/${n} vérifications réussies`);
process.exit(ko ? 1 : 0);
