// Essai de démarrage d'un dépôt Jacquard (chantier, next…) en UNE commande locale, sans curl ni réseau extérieur :
//   node scripts/essai-demarrage.mjs [--port 7998] [--base <copie de jacquard.db>] [--delai 60]
// Démarre server/index.mjs du dossier courant sur un dossier d'essai temporaire (JACQUARD_TEST_DIR ; base vide, ou COPIE
// cohérente de --base, jamais la base elle-même), interroge /api/sante, arrête le serveur, efface le dossier, et écrit
// une ligne JSON : { ok, http, sante, secondes } (code de sortie 0 si la santé est bonne, 1 sinon).
// Essai réel du 30/11 (scripts/essai-capacites-evolution.mjs) : un agent qui faisait « node server/index.mjs & curl
// http://127.0.0.1:… » était refusé par le garde (curl = programme réseau) ; ce script fait la même chose sans réseau sortant.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const arg = process.argv.slice(2);
const opt = (n, d) => { const i = arg.indexOf(n); return i >= 0 && arg[i + 1] ? arg[i + 1] : d; };
const PORT = Number(opt('--port', 7998)), DELAI = Number(opt('--delai', 60)), BASE = opt('--base', null);
const racine = resolve(process.cwd());
const serveur = join(racine, 'server', 'index.mjs');
const sortir = (o, code) => { console.log(JSON.stringify(o)); process.exit(code); };
if (!existsSync(serveur)) sortir({ ok: false, erreur: `pas de server/index.mjs dans ${racine} : lance-moi depuis la racine du dépôt` }, 1);
const d = mkdtempSync(join(tmpdir(), 'essai-demarrage-'));
if (BASE) {
  try { const { DatabaseSync } = await import('node:sqlite'); const s = new DatabaseSync(BASE, { readOnly: true }); try { s.exec(`VACUUM INTO '${join(d, 'jacquard.db').replace(/'/g, "''")}'`); } finally { s.close(); } }
  catch (e) { rmSync(d, { recursive: true, force: true }); sortir({ ok: false, erreur: `copie de la base impossible : ${e.message}` }, 1); }
}
const p = spawn(process.execPath, ['--no-warnings', serveur], { cwd: racine, env: { ...process.env, JACQUARD_TEST_DIR: d, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0', JACQUARD_FEEDBACK_MS: '600000' }, stdio: ['ignore', 'pipe', 'pipe'] });
let journal = '', mort = null;
p.stdout.on('data', x => { journal = (journal + x).slice(-3000); }); p.stderr.on('data', x => { journal = (journal + x).slice(-3000); }); p.on('exit', c => { mort = c; });
const fin = async (o, code) => { try { p.kill('SIGTERM'); } catch {} await new Promise(r => setTimeout(r, 800)); try { rmSync(d, { recursive: true, force: true }); } catch {} sortir(o, code); };
const t0 = Date.now();
while (Date.now() - t0 < DELAI * 1000) {
  await new Promise(r => setTimeout(r, 1000));
  if (mort !== null) await fin({ ok: false, erreur: `le serveur s'arrête au démarrage (code ${mort})`, journal: journal.split('\n').slice(-6).join(' | ') }, 1);
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/sante`, { signal: AbortSignal.timeout(3000) });
    const j = await r.json().catch(() => ({}));
    await fin({ ok: r.status === 200 && j.ok === true, http: r.status, sante: j, secondes: Math.round((Date.now() - t0) / 1000) }, r.status === 200 && j.ok === true ? 0 : 1);
  } catch {}
}
await fin({ ok: false, erreur: `pas de réponse à /api/sante en ${DELAI} s`, journal: journal.split('\n').slice(-6).join(' | ') }, 1);
