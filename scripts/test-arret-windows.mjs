// Essai réel sous Windows : « Arrêter » coupe la commande ET tout ce qu'elle a lancé (PowerShell, Git Bash, cmd),
// sans fenêtre. Léger : trois commandes d'attente (ping, sleep), arrêtées au bout de 3 s. Lancer sur le PC :
//   node --no-warnings scripts/test-arret-windows.mjs
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

if (process.platform !== 'win32') { console.log('Essai réservé à Windows : rien à faire ici.'); process.exit(0); }
const ex = createRequire(import.meta.url)('../electron/executeur-pc.cjs');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-arret-'));
let ok = 0, ko = 0;
const t = (nom, cond, detail = '') => { if (cond) { ok++; console.log('  ✓', nom); } else { ko++; console.log('  ✗', nom, detail); } };
// Processus encore vivants (ping.exe, sleep.exe) dont la ligne de commande porte la marque.
const vivants = marque => Number(spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  `@(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(PING|ping|sleep)\\.exe$' -and $_.CommandLine -like '*${marque}*' }).Count`],
  { encoding: 'utf8', windowsHide: true }).stdout.trim() || -1);

const cas = [
  ['PowerShell', 'powershell', 'ping -n 60 127.0.0.77 | Out-Null; "jamais"', '127.0.0.77', 1],
  ['bash (Git Bash)', 'bash', 'sleep 61.17 & sleep 61.27; echo jamais', '61.', 2],
  ['cmd', 'cmd', 'ping -n 60 127.0.0.78 >nul & echo jamais', '127.0.0.78', 1],
];
for (const [nom, langage, commande, marque, attendus] of cas) {
  console.log(nom);
  if (langage === 'bash' && !ex.bashWindows()) { console.log('  (Git Bash absent : sauté)'); continue; }
  const ctrl = new AbortController();
  const t0 = Date.now();
  const fin = ex.executer({ langage, commande, dossier: dir, signal: ctrl.signal });
  await new Promise(k => setTimeout(k, 3000));
  const avant = vivants(marque);
  t(`la commande tourne (${avant} processus fils vus)`, avant >= attendus, `vu ${avant}`);
  ctrl.abort();
  const r = await fin;
  await new Promise(k => setTimeout(k, 1500));
  const apres = vivants(marque);
  t('« Arrêter » répond vite', Date.now() - t0 < 12000, `${Date.now() - t0} ms`);
  t('signalée « arrêtée à ta demande », rien d’autre affiché', /arrêtée à ta demande/.test(r.sortie) && !/jamais/.test(r.sortie), r.sortie);
  t('aucun processus fils ne survit', apres === 0, `encore ${apres}`);
  if (apres > 0) spawnSync('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(PING|ping|sleep)\\.exe$' -and $_.CommandLine -like '*${marque}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`], { windowsHide: true });
}
console.log(`\n${ok} réussis, ${ko} en échec`);
process.exit(ko ? 1 : 0);
