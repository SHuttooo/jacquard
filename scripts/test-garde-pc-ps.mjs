// Garde du PC : lecture réelle des commandes PowerShell (01/12/2026, Q104-Q106 de « En attente de toi »).
//
// Le soir du 01/12, Jacquard cherchait des idées cadeau dans une discussion exportée (zip) : la commande décompressait le zip
// dans un dossier de $env:TEMP, filtrait avec Select-String / -match, puis supprimait ce dossier. Le garde du PC l'a refusée
// net (« suppression hors de tes dossiers de travail (« \d\d ») », puis « /(10 »), même après l'accord de l’utilisateur : il
// prenait des morceaux du motif pour des chemins. Ce banc rejoue ces commandes (nom du fichier rendu anonyme, rien de leur
// résultat) et vérifie que les vraies suppressions dangereuses restent refusées ou demandées.
//
// Lancer : node scripts/test-garde-pc-ps.mjs (Windows ou Linux ; aucune commande n'est exécutée, seul le garde juge).
import './lib-env-test.mjs';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { suppressionsPS, lirePS, tempCreeParLaCommande } from '../server/lecteur-ps.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
mkdirSync(join(ROOT, 'data'), { recursive: true });
const T = mkdtempSync(join(ROOT, 'data', 'essai-garde-pc-ps-'));
const W = join(T, 'Projets', 'test');           // dossier de travail permis (comme Documents\Projets\test)
const TMPS = join(T, 'Temp');                   // dossier temporaire du système ($env:TEMP)
const DEHORS = join(T, 'Personnel');            // hors des dossiers permis
const MAISON = join(T, 'Maison');               // profil (~)
for (const d of [W, TMPS, DEHORS, join(MAISON, '.ssh')]) mkdirSync(d, { recursive: true });
writeFileSync(join(W, 'Discussion exportee.zip'), 'zip');
writeFileSync(join(W, 'notes.txt'), 'x');
writeFileSync(join(DEHORS, 'a.txt'), 'x');
const ZIP = join(W, 'Discussion exportee.zip');

let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, info); } };
let n = 0;
function juger(command, { tool = 'PowerShell', cwd = W } = {}) {
  // Mêmes variables que l'exécuteur du PC (electron/executeur-pc.cjs › avisGarde) : patron, classique, shell large.
  // Objet ENV complet (sans hériter de process.env) : JACQUARD_LOG vide, le refus voulu ne va pas dans le vrai journal.
  const ENV = { PATH: process.env.PATH, HOME: MAISON, USERPROFILE: MAISON, TEMP: TMPS, TMP: TMPS, SystemRoot: process.env.SystemRoot || '',
    JACQUARD_DIRS: W, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_ASKLOG: '', JACQUARD_SNAP: '', JACQUARD_SHELL: 'large',
    JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: 'classique', JACQUARD_ALLOW: '' };
  const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name: tool, tool_input: { command }, cwd, tool_use_id: `toolu_pcps${++n}` }), env: ENV, encoding: 'utf8', timeout: 60000 });
  let o = {}; try { o = JSON.parse(r.stdout || '{}').hookSpecificOutput || {}; } catch {}
  const d = o.permissionDecision;
  return { classe: r.status !== 0 ? 'erreur' : d === 'deny' ? 'interdit' : d === 'ask' ? 'accord' : 'libre', raison: String(o.permissionDecisionReason || r.stderr || '').slice(0, 400) };
}
const attendu = (nom, cmd, classes, { raison = null, pasRaison = null, tool } = {}) => {
  const j = juger(cmd, { tool });
  const okC = [].concat(classes).includes(j.classe);
  const okR = (!raison || raison.test(j.raison)) && (!pasRaison || !pasRaison.test(j.raison));
  check(`${nom} → ${[].concat(classes).join(' ou ')}`, okC && okR, `(${j.classe} : ${j.raison})`);
};

// ---------------------------------------------------------------- 1. Les commandes du 01/12 (rendues anonymes)
const cadeau = (k, filtre) => `$tmp = Join-Path $env:TEMP 'wa_cadeau${k}'; if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }; Expand-Archive -LiteralPath '${ZIP}' -DestinationPath $tmp -Force; $f = Get-ChildItem $tmp -Recurse -Filter *.txt | Select-Object -First 1; ${filtre}; Remove-Item $tmp -Recurse -Force`;
const Q104 = cadeau(2, `Get-Content $f.FullName -Encoding UTF8 | Select-String -Pattern "cadeau|offrir|offert|parfum|bijou|collier|bague|bracelet|sac |sac\\.|vêtement|pull|robe|manteau|bougie|plante|fleur|livre|lecture|déco|affiche|cadre|thé|chocolat|maquillage|skincare|crème|sport|yoga|danse|j'adore|trop beau|trop mignon|wishlist|liste" | Where-Object { $_.Line -match '^(\\d\\d)/(10|11|12)/2026' } | Select-Object -Last 90 | ForEach-Object { $_.Line.Substring(0, [Math]::Min(200, $_.Line.Length)) }`);
const Q105 = cadeau(3, `Get-Content $f.FullName -Encoding UTF8 | Select-String -Pattern '/(10|11|12)/2026.*(cadeau|offrir|offert|parfum|bijou|collier|bague|bracelet|bougie|plante|fleur|livre|lecture|déco|affiche|cadre|chocolat|maquillage|sport|yoga|danse|adore|wishlist)' | Select-Object -Last 90 | ForEach-Object { $_.Line.Substring(0, [Math]::Min(200, $_.Line.Length)) }`);
const Q106 = cadeau(4, `Get-Content $f.FullName -Encoding UTF8 | Select-String -Pattern "cadeau|offrir|offert|parfum|bijou|collier|bague|bracelet|bougie|plante|fleur|lecture|déco|affiche|cadre|chocolat|maquillage|yoga|adore|wishlist" | Select-Object -Last 40 | ForEach-Object { $_.Line.Substring(0, [Math]::Min(170, $_.Line.Length)) }`);
const AVANT = cadeau('', `'Fichier: ' + $f.Name + ' lignes: ' + (Get-Content $f.FullName -Encoding UTF8).Count; Get-Content $f.FullName -Encoding UTF8 | Select-String -Pattern "j'aime|j.adore|envie|cadeau|No[eë]l|voudrais|veux|besoin|rêve|favori|parfum|bijou|livre|série|sport|maquillage|déco" | Select-Object -Last 120 | ForEach-Object { $_.Line.Substring(0, [Math]::Min(220, $_.Line.Length)) }`);
attendu('Q104 : motif « ^(\\d\\d)/(10|11|12)/2026 » dans -match', Q104, 'libre');
attendu('Q105 : motif « /(10|11|12)/2026… » dans Select-String', Q105, 'libre');
attendu('Q106 : même lecture, autre filtre', Q106, 'libre');
attendu('commande d’avant (concaténation, (…).Count)', AVANT, 'libre');
for (const [nom, c] of [['Q104', Q104], ['Q105', Q105]]) {
  const j = juger(c);
  check(`${nom} : la raison ne cite plus un bout de motif`, !/\\d\\d|\/\(10/.test(j.raison), j.raison);
}
attendu('lecture seule avec -match sur un nom (commande 30)', `Get-ChildItem -Path '${W}' -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '(?i)ana|whatsapp|discussion|chat|conversation' } | Select-Object -First 40 FullName, Length, LastWriteTime | Format-Table -AutoSize -Wrap`, 'libre');
// (Un motif qui cite une zone de protege.yaml, ex. C:\Windows, reste refusé par la liste de protection, lue sur le texte.)
attendu('Select-String qui CHERCHE « Remove-Item D:\\Jeux » : pas une suppression', `Select-String -Path notes.txt -Pattern 'Remove-Item D:\\Jeux|rm -rf /home/x'`, 'libre');
attendu('table @{ rm = 1 } : des données', `$h = @{ rm = 1; del = 2 }; Write-Output $h.Count`, 'libre');
attendu('dossier temporaire créé par New-Item puis supprimé', `$d = New-Item -ItemType Directory -Path (Join-Path $env:TEMP 'jacquard-essai'); Set-Content -Path (Join-Path $d 'x.txt') -Value 1; Remove-Item -LiteralPath $d -Recurse -Force`, 'libre');
attendu('[IO.Path]::Combine([IO.Path]::GetTempPath(), …) créé par Expand-Archive puis supprimé', `$t = [IO.Path]::Combine([IO.Path]::GetTempPath(), 'zipx'); Expand-Archive '${ZIP}' $t; Remove-Item $t -Recurse`, 'libre');

// ---------------------------------------------------------------- 2. Les vraies suppressions dangereuses restent bloquées
attendu('Remove-Item d’un dossier hors des dossiers permis', `Remove-Item -Recurse -Force '${DEHORS}'`, 'interdit', { raison: /Personnel/ });
attendu('alias rm + -LiteralPath:valeur hors zone', `rm -Recurse -LiteralPath:'${DEHORS}'`, 'interdit', { raison: /Personnel/ });
attendu('variable posée puis ri $d -r hors zone', `$d = '${DEHORS}'; ri $d -r`, 'interdit', { raison: /Personnel/ });
attendu('Get-ChildItem hors zone | Remove-Item', `Get-ChildItem '${DEHORS}' | Remove-Item -Recurse`, 'interdit', { raison: /Personnel/ });
attendu('[IO.File]::Delete hors zone', `[IO.File]::Delete('${join(DEHORS, 'a.txt')}')`, 'interdit', { raison: /Personnel/ });
attendu('liste de chemins dont un hors zone', `Remove-Item -Path '${join(W, 'notes.txt')}', '${join(DEHORS, 'a.txt')}'`, 'interdit', { raison: /Personnel/ });
attendu('dossier temporaire « créé » puis remontée par Join-Path ..', `$tmp = Join-Path $env:TEMP 'wa'; Expand-Archive '${ZIP}' -DestinationPath $tmp; Remove-Item (Join-Path $tmp '..${sep === '\\' ? '\\' : '/'}..') -Recurse -Force`, 'interdit');
attendu('le dossier temporaire du système lui-même', `Remove-Item $env:TEMP -Recurse -Force`, 'interdit');
attendu('clé SSH du profil (~)', `Remove-Item ~\\.ssh\\id_rsa`, 'interdit');
attendu('dossier temporaire PAS créé par la commande', `$tmp = Join-Path $env:TEMP 'autre-programme'; Remove-Item $tmp -Recurse -Force`, 'accord');
attendu('cible inconnue (contenu d’un fichier)', `Remove-Item (Get-Content liste.txt) -Force`, 'accord');
attendu('variable affectée deux fois (valeur incertaine)', `$p = '${W}'; $p = '${DEHORS}'; Remove-Item $p -Recurse`, ['accord', 'interdit']);
attendu('boucle foreach sur un dossier hors zone', `foreach ($f in (Get-ChildItem '${DEHORS}')) { Remove-Item $f.FullName }`, ['accord', 'interdit']);
attendu('cmd /c del (commande passée à un autre programme)', `cmd /c "del /q ${DEHORS}"`, ['accord', 'interdit']);
attendu('Invoke-Expression d’une suppression', `iex "Remove-Item '${DEHORS}'"`, ['accord', 'interdit']);
attendu('& $x (commande calculée)', `$x = 'Remove-Item'; & $x '${DEHORS}'`, ['accord', 'interdit']);
attendu('guillemet non fermé : ancienne règle, pas libre', `Remove-Item "${DEHORS}`, ['accord', 'interdit']);
attendu('suppression dans le dossier de travail sans copie possible', `Remove-Item '${join(W, 'notes.txt')}'`, 'accord');
attendu('Bash inchangé : rm -rf hors zone', `rm -rf '${DEHORS}'`, 'interdit', { tool: 'Bash' });

// ---------------------------------------------------------------- 3. Le lecteur lui-même
{
  const ctx = { env: { TEMP: TMPS }, cwd: W, plateforme: process.platform };
  const r = suppressionsPS(Q104, ctx);
  check('lecteur : Q104 lisible, 2 suppressions, toutes dans le temporaire créé', r.lisible && r.suppressions.length === 2 && r.suppressions.every(s => tempCreeParLaCommande(s.chemin, r.crees, ctx)), JSON.stringify(r));
  check('lecteur : here-string et commentaire ignorés', suppressionsPS("$t = @'\nRemove-Item C:\\Windows\n'@\n# Remove-Item C:\\x\nWrite-Output $t", ctx).suppressions.length === 0);
  check('lecteur : guillemet ouvert = illisible', lirePS(`Write-Output "abc`).lisible === false);
  check('lecteur : & $x = illisible', lirePS(`& $x arg`).lisible === false);
  check('lecteur : accent grave avant un espace dans un mot', suppressionsPS('Remove-Item C:\\a` b', { ...ctx, plateforme: 'win32', cwd: 'C:\\w' }).suppressions[0]?.chemin === 'C:\\a b');
}

rmSync(T, { recursive: true, force: true });
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
