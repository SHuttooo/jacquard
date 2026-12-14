// Plan du bac au-delà de la borne d'environnement (10/12). Le relais MCP de Codex lance server/mcp.mjs et
// server/mcp-fichiers.mjs sur l'hôte ; un JACQUARD_BAC_BASH de plus de 128 Kio faisait échouer ce lancement (E2BIG, avalé)
// et Codex démarrait sans aucun outil de Jacquard. Ce test reproduit l'échec de l'ancien passage (variable), puis vérifie
// le fichier du tour (0400, dossier 0700, effacé à la fin, caché aux autres bacs), la remontée d'une erreur de lancement, et,
// DEPUIS le bac de Codex (bubblewrap), qu'un outil MCP de Jacquard répond par le relais avec un plan de 200 Kio.
import { spawnSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, statSync, utimesSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import { envAvecPlanBac, lirePlanBac, nettoyerPlans, SEUIL_ENV_BAC, PREFIXE_PLAN_BAC } from '../server/env-plan-bac.mjs';
import { relaisMcpCodex, bacCodex } from '../server/providers/codex-cli.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, info); } };
const d = mkdtempSync(join(tmpdir(), 'test-plan-bac-'));
const gros = { filesystem: { allowWrite: ['/x'], denyRead: Array.from({ length: 5000 }, (_, i) => `/tmp/entree-de-test-numero-${i}-xxxxxxxx`), denyWrite: [] } };
const grosJson = JSON.stringify(gros);
const mode = p => (statSync(p).mode & 0o777);
const agentDe = (sandbox, command = process.execPath) => ({ tools: ['Bash'], hooksSettings: { sandbox }, mcpConfig: { mcpServers: { jacquard: { command, args: [join(root, 'server', 'mcp.mjs')], env: { JACQUARD_URL: 'http://127.0.0.1:1', JACQUARD_TOKEN: 'essai', JACQUARD_PROJECT: 'p', JACQUARD_THREAD: 'essai-plan-bac' } } } } });
// Un client MCP minimal par le socket du relais : initialize puis tools/list ; rend la réponse brute.
const listerOutils = (lanceur) => new Promise(res => {
  const p = lanceur(); let o = '', er = '', fini = false, envoye = false;
  const fin = v => { if (!fini) { fini = true; try { p.kill('SIGKILL'); } catch {} res(v); } };
  p.stderr?.on('data', x => er += x);
  p.stdout.on('data', x => { o += x; if (!envoye && /"id":1\b/.test(o)) { envoye = true; p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n' + JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n'); } if (/"id":2\b/.test(o) && o.trim().endsWith('}')) fin({ o, er }); });
  p.on('close', () => fin({ o, er }));
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }) + '\n');
  setTimeout(() => fin({ o, er, delai: true }), 30000);
});
const sockDe = relais => relais.args[relais.args.findIndex(a => /mcp_servers\.jacquard\.args=/.test(a))].match(/"([^"]+\.sock)"/)[1];
try {
  check('Plan d\'essai au-delà de 128 Kio', grosJson.length > 131072, String(grosJson.length));
  const r = spawnSync(process.execPath, ['-e', '0'], { env: { PATH: process.env.PATH, JACQUARD_BAC_BASH: grosJson } });
  check('Ancien passage reproduit : variable de 200 Kio → E2BIG au lancement', r.error?.code === 'E2BIG', String(r.error?.code));
  // Petit plan : inchangé, aucun fichier.
  const petit = { PATH: '/bin', JACQUARD_BAC_BASH: JSON.stringify({ filesystem: { allowWrite: ['/a'] } }) };
  const ep = envAvecPlanBac(petit, { base: d });
  check('Petit plan : variable comme avant, aucun fichier', ep.env === petit && !ep.fichier && readdirSync(d).length === 0);
  // Gros plan : fichier du tour.
  const eg = envAvecPlanBac({ PATH: process.env.PATH, JACQUARD_BAC_BASH: grosJson, AUTRE: 'x' }, { base: d });
  check('Gros plan : variable retirée, JACQUARD_BAC_BASH_FICHIER posé, autres variables gardées', !('JACQUARD_BAC_BASH' in eg.env) && eg.env.JACQUARD_BAC_BASH_FICHIER === eg.fichier && eg.env.AUTRE === 'x');
  check('Fichier en lecture seule (0400), dossier du tour en 0700, préfixe caché', mode(eg.fichier) === 0o400 && mode(dirname(eg.fichier)) === 0o700 && dirname(eg.fichier).split('/').pop().startsWith(PREFIXE_PLAN_BAC), mode(eg.fichier).toString(8));
  check('Relu à l\'identique (lirePlanBac)', JSON.stringify(lirePlanBac(eg.env)) === grosJson);
  const eg2 = envAvecPlanBac({ JACQUARD_BAC_BASH: grosJson }, { base: d });
  check('Propre au tour : un autre tour a son propre fichier', eg2.fichier !== eg.fichier);
  const r2 = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(require("fs").readFileSync(process.env.JACQUARD_BAC_BASH_FICHIER).length))'], { env: eg.env });
  check('Nouveau passage : lancement possible, plan lisible', !r2.error && Number(r2.stdout) === grosJson.length, String(r2.error?.code || r2.stdout));
  eg.fermer(); eg2.fermer();
  check('Fin du tour : fichier et dossier effacés', !existsSync(eg.fichier) && !existsSync(dirname(eg.fichier)));
  check('Variable prioritaire sur le fichier ; illisible → null', lirePlanBac({ JACQUARD_BAC_BASH: '{"a":1}', JACQUARD_BAC_BASH_FICHIER: '/x' }).a === 1 && lirePlanBac({ JACQUARD_BAC_BASH_FICHIER: join(d, 'absent.json') }) === null);
  const vieux = join(d, PREFIXE_PLAN_BAC + 'vieux'); mkdirSync(vieux); const t = new Date(Date.now() - 2 * 864e5); utimesSync(vieux, t, t);
  const recent = join(d, PREFIXE_PLAN_BAC + 'recent'); mkdirSync(recent);
  nettoyerPlans(d); check('Filet : dossiers de plan de plus d\'un jour effacés, le récent gardé', !existsSync(vieux) && existsSync(recent));
  check('Seuil sous la borne Linux', SEUIL_ENV_BAC < 131072);
  // Bac de Codex : un dossier de plan d'un autre tour, dans /tmp, n'est pas remonté.
  const autre = mkdtempSync(join(tmpdir(), PREFIXE_PLAN_BAC));
  try { const l = bacCodex({ bin: '/bin/true', cwd: d, tmp: d }); check('Bac de Codex : les plans des autres tours restent cachés', !l.args.includes(autre)); } finally { rmSync(autre, { recursive: true, force: true }); }
  // Relais : erreur de lancement remontée (commande absente).
  { const tb = mkdtempSync(join(tmpdir(), 'jacquard-codex-bac-')); const rel = await relaisMcpCodex(agentDe(gros, '/chemin/absent/node'), tb);
    try { await new Promise(res => { const c = net.connect(sockDe(rel)); c.on('close', res); c.on('error', res); setTimeout(res, 3000); }); await new Promise(r => setTimeout(r, 300));
      check('Relais : un serveur MCP qui ne se lance pas est signalé (erreurs du relais)', rel.erreurs.length === 1 && /lancement impossible/.test(rel.erreurs[0]) && /ENOENT/.test(rel.erreurs[0]), JSON.stringify(rel.erreurs)); }
    finally { rel.fermer(); rmSync(tb, { recursive: true, force: true }); } }
  // Depuis le bac de Codex : un outil MCP de Jacquard répond par le relais, plan de 200 Kio.
  if (process.platform === 'linux' && spawnSync('bwrap', ['--version']).status === 0) {
    const tmpBac = mkdtempSync(join(tmpdir(), 'jacquard-codex-bac-'));
    const relais = await relaisMcpCodex(agentDe(gros), tmpBac);
    try {
      const plan = { allowWrite: [tmpBac], denyRead: gros.filesystem.denyRead.slice(0, 50), denyWrite: [] };
      const l = bacCodex({ bin: process.execPath, args: [join(tmpBac, 'relais-mcp.mjs'), sockDe(relais)], cwd: tmpBac, ecrire: true, tmp: tmpBac, planFil: plan, env: { PATH: process.env.PATH } });
      const rep = await listerOutils(() => spawn(l.bin, l.args, { stdio: ['pipe', 'pipe', 'pipe'] }));
      check('Depuis le bac de Codex (plan de 200 Kio) : un outil MCP de Jacquard répond (tools/list avec lire_fil)', /"id":2/.test(rep.o) && /lire_fil/.test(rep.o), (rep.er || rep.o).slice(0, 300));
      check('Relais : aucune erreur de lancement', relais.erreurs.length === 0, JSON.stringify(relais.erreurs));
      const plans = readdirSync(tmpdir()).filter(n => n.startsWith(PREFIXE_PLAN_BAC)).map(n => join(tmpdir(), n));
      relais.fermer();
      check('Fin du tour Codex : son fichier de plan est effacé', plans.every(p => !existsSync(p) || statSync(p).mtimeMs < Date.now() - 60e3), JSON.stringify(plans));
    } finally { relais.fermer(); rmSync(tmpBac, { recursive: true, force: true }); }
  } else console.log('(bubblewrap absent : essai depuis le bac sauté)');
} finally { rmSync(d, { recursive: true, force: true }); }
console.log(`${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
