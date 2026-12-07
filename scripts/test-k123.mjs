// K1, K2, K3 (« ok navigateur K1 K2 K3 », 30/11) : garde du navigateur partagé et du contrôle du PC.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const base = mkdtempSync(join(tmpdir(), 'jacquard-k123-')); const W = join(base, 'w'); mkdirSync(W, { recursive: true });
const env0 = { JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_DIRS: W, JACQUARD_PROJET_DIR: W, JACQUARD_LOG: join(base, 'g.log'), HOME: base, JACQUARD_MCP_OK: 'mcp__playwright__browser_type' };
const g = (tool, input) => { const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name: tool, tool_input: input, cwd: W }), env: { ...process.env, ...env0, JACQUARD_LOG: env0.JACQUARD_LOG }, encoding: 'utf8', cwd: W }); const m = (r.stdout || '').match(/"permissionDecision":"(\w+)"/); return { d: r.status === 2 ? 'deny' : (m ? m[1] : 'allow'), o: (r.stdout + r.stderr).slice(0, 200) }; };
let ok = 0, ko = 0;
const c = (n, r, refus) => { const b = refus ? r.d === 'deny' : r.d !== 'deny'; b ? ok++ : ko++; console.log(b ? 'OK  ' : 'ÉCHEC', n, b ? '' : r.o); };
try {
  { const r = g('mcp__playwright__browser_type', { element: 'Champ mot de passe', ref: 'e3', text: 'x' }); c('K1 : taper dans un champ « mot de passe » → refus net (raison K1)', { ...r, d: /mot de passe, un code/.test(r.o) ? 'deny' : 'allow' }, true); }
  { const r = g('mcp__playwright__browser_type', { element: 'Numéro de carte', ref: 'e4', text: '4111' }); c('K1 : numéro de carte → refus net (raison K1)', { ...r, d: /mot de passe, un code/.test(r.o) ? 'deny' : 'allow' }, true); }
  c('K1 : outil navigateur_agir avec un code PIN → refus net', g('mcp__jacquard__navigateur_agir', { action: 'taper', element: 'code PIN', texte: '1234' }), true);
  c('K1 : taper une recherche ordinaire → pas de refus net', g('mcp__playwright__browser_type', { element: 'Champ de recherche', ref: 'e1', text: 'météo Poitiers' }), false);
  c('K2 : lire le profil du navigateur de session → refus', g('Read', { file_path: '/app/data/navigateur-profil/Default/Cookies' }), true);
  c('K2 : commande vers le profil → refus', g('Bash', { command: 'ls /app/data/navigateur-profil' }), true);
  c('K3 : pc_ouvrir vers .ssh → refus', g('mcp__jacquard__pc_ouvrir', { chemin: 'C:\\Users\\M\\.ssh\\id_rsa' }), true);
  c('K3 : pc_recuperer_fichier d’un profil Chrome → refus', g('mcp__jacquard__pc_recuperer_fichier', { chemin: 'C:\\Users\\M\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Login Data' }), true);
  c('K3 : pc_deposer_fichier dans Administratif → refus', g('mcp__jacquard__pc_deposer_fichier', { source: 'donnees/a.pdf', vers: 'D:\\Administratif\\a.pdf' }), true);
} finally { rmSync(base, { recursive: true, force: true }); }
console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
