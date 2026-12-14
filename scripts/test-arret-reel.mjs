// Arrêt réel d'un agent (02/12, fil « DCA ») : l’utilisateur tape « stop », Jacquard répond « Arrêté » mais l'agent Gemini (agy)
// continuait : ses sous-processus survivaient à child.kill() et leurs lignes étaient encore traitées (11 actions après l'arrêt).
// Ici : un faux agent qui lance un sous-processus émettant des « actions » sans fin, comme agy.
//   1. après l'arrêt, plus AUCUNE ligne n'est rendue au runner (server/providers/proc.mjs › runLines) ;
//   2. le sous-processus est réellement tué (groupe de processus, TERM puis KILL) ;
//   3. un fil arrêté par l’utilisateur refuse les outils de Jacquard jusqu'à son prochain tour (runner.estArrete + routes-agents).
// Linux seulement (le NAS) : sous Windows, taskkill /T tue déjà l'arbre.
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runLines, tuerArbre } from '../server/providers/proc.mjs';

let ok = 0, ko = 0;
const check = (nom, c, info = '') => { if (c) { ok++; console.log('OK   ', nom); } else { ko++; console.log('ÉCHEC', nom, String(info).slice(0, 300)); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const vivant = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

if (process.platform === 'win32') { console.log('Linux seulement (sous Windows, taskkill /T tue l’arbre) : rien à vérifier ici.'); process.exit(0); }

const D = mkdtempSync(join(tmpdir(), 'arret-reel-'));
const PIDF = join(D, 'petit-enfant.pid'), TRACE = join(D, 'actions.log');
// Faux agy : écrit son début, lance un « outil » (petit-enfant) qui hérite de sa sortie et émet une action toutes les 50 ms
// en l'écrivant AUSSI dans un fichier (preuve qu'il tourne encore), puis attend indéfiniment.
const AGENT = join(D, 'faux-agy.mjs');
writeFileSync(AGENT, `
import { spawn } from 'node:child_process';
console.log(JSON.stringify({ type: 'debut' }));
const c = spawn(process.execPath, ['-e', \`
  const fs = require('fs'); fs.writeFileSync(${JSON.stringify(PIDF)}, String(process.pid));
  let n = 0; setInterval(() => { n++; fs.appendFileSync(${JSON.stringify(TRACE)}, 'action ' + n + '\\\\n'); console.log(JSON.stringify({ type: 'tool_use', name: 'Bash', n })); }, 50);
\`], { stdio: ['ignore', 'inherit', 'inherit'] });
setInterval(() => {}, 1000);
`);

// ---------- 1 et 2 : runLines ----------
{
  const ac = new AbortController();
  const recues = []; let apresArret = 0, arreteA = 0, fini = false;
  const it = runLines(process.execPath, [AGENT], { signal: ac.signal });
  const lecture = (async () => {
    try { for await (const l of it) { if (ac.signal.aborted) apresArret++; else recues.push(l); if (recues.length === 5 && !arreteA) { arreteA = Date.now(); ac.abort('stop'); } } }
    catch (e) { /* une fin en erreur après l'arrêt est acceptée */ }
    fini = true;
  })();
  for (let i = 0; i < 100 && !fini; i++) await sleep(100);
  check('Le faux agent a bien émis des actions avant l’arrêt', recues.length >= 5 && recues.some(l => /tool_use/.test(l)), recues.join(' | '));
  check('Après « Arrêté » : aucune ligne de plus rendue au runner', apresArret === 0, `${apresArret} ligne(s) après l'arrêt`);
  check('Le flux se termine vite après l’arrêt (moins de 5 s)', fini && Date.now() - arreteA < 5000, `${Date.now() - arreteA} ms`);
  const pid = existsSync(PIDF) ? Number(readFileSync(PIDF, 'utf8')) : 0;
  await sleep(2600); // TERM tout de suite, KILL 2 s plus tard
  check('Le sous-processus de l’agent (outil lancé par agy) est réellement tué', pid > 0 && !vivant(pid), `pid ${pid} ${pid && vivant(pid) ? 'encore vivant' : ''}`);
  const n1 = existsSync(TRACE) ? readFileSync(TRACE, 'utf8').split('\n').length : 0; await sleep(400);
  const n2 = existsSync(TRACE) ? readFileSync(TRACE, 'utf8').split('\n').length : 0;
  check('Plus aucune action exécutée après l’arrêt (le journal du sous-processus ne grandit plus)', n1 === n2, `${n1} → ${n2}`);
  if (pid && vivant(pid)) try { process.kill(pid, 'SIGKILL'); } catch {}
}

// ---------- tuerArbre seul (utilisé aussi pour les processus prêts d'avance) ----------
{
  const { spawn } = await import('node:child_process');
  const PF = join(D, 'pe2.pid');
  // Petit-enfant et enfant écrits dans des fichiers (pas de guillemets imbriqués dans -e).
  const PE = join(D, 'pe2.cjs'), EN = join(D, 'en2.cjs');
  writeFileSync(PE, `require('fs').writeFileSync(${JSON.stringify(PF)}, String(process.pid)); setInterval(() => {}, 1000);`);
  writeFileSync(EN, `require('child_process').spawn(process.execPath, [${JSON.stringify(PE)}], { stdio: 'ignore' }); setInterval(() => {}, 1000);`);
  const c = spawn(process.execPath, [EN], { detached: true, stdio: 'ignore' });
  for (let i = 0; i < 30 && !existsSync(PF); i++) await sleep(100);
  const pe = existsSync(PF) ? Number(readFileSync(PF, 'utf8')) : 0;
  tuerArbre(c); await sleep(2600);
  check('tuerArbre : le processus et son petit-enfant sont tués (groupe entier)', pe > 0 && !vivant(pe) && !vivant(c.pid), `enfant ${c.pid} ${vivant(c.pid)}, petit-enfant ${pe} ${pe && vivant(pe)}`);
}

// ---------- 3 : fil arrêté → outils de Jacquard refusés jusqu'au prochain tour ----------
{
  const src = readFileSync(new URL('../server/runner.mjs', import.meta.url), 'utf8');
  const routes = readFileSync(new URL('../server/routes-agents.mjs', import.meta.url), 'utf8');
  check('runner : stop() marque le fil « arrêté par l’utilisateur »', /function stop\(thread_id, raison\)[\s\S]{0,250}arretsUtilisateur\.set\(thread_id/.test(src));
  check('runner : un nouveau tour lève l’arrêt (et seulement lui)', /arretsUtilisateur\.delete\(thread\.id\)[^\n]*\n\s*running\.set\(thread\.id, ac\)/.test(src));
  check('runner : estArrete exporté', /return \{ estArrete,/.test(src));
  check('routes des agents : tout outil d’un fil arrêté est refusé (409) avant de s’exécuter', /if \(th && runner\.estArrete\?\.\(th\)[^\n]*return json\(res, 409/.test(routes) && routes.indexOf('runner.estArrete') < routes.indexOf('switch (action)'));
}

console.log(`\n[arret-reel] ${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
