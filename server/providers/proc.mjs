// Lance un outil CLI, lui passe le prompt sur stdin, et rend ses lignes de sortie une à une.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

// Résultat gardé 5 min (vitesse, 26/11) : « which » est synchrone et était relancé à chaque tour et à chaque ouverture des Réglages.
const cacheWhich = new Map();
export function which(cmd) {
  const c = cacheWhich.get(cmd);
  if (c && Date.now() - c.at < 300e3 && (c.p == null || existsSync(c.p))) return c.p;
  const p = whichBrut(cmd);
  cacheWhich.set(cmd, { at: Date.now(), p });
  return p;
}
function whichBrut(cmd) {
  if (existsSync(cmd)) return cmd;
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', [cmd], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const lines = out.split(/\r?\n/).filter(Boolean);
    // Préfère un .exe (lançable sans shell), sinon .cmd / .bat.
    return lines.find(l => /\.exe$/i.test(l)) || lines[0] || null;
  } catch {
    return null;
  }
}

/**
 * Lance `bin args`, écrit `stdin`, et produit chaque ligne de stdout.
 * Lève une erreur avec stderr si le code de sortie n'est pas 0.
 */
// Clés qui feraient facturer à l'API au lieu de l'abonnement (le PC a une OPENAI_API_KEY permanente) : jamais transmises
// aux CLI des abonnements. Règle de l’utilisateur : abonnements seulement, aucune dépense.
export const CLES_API_PAYANTES = ['OPENAI_API_KEY', 'CODEX_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENAI_API_KEY', 'MISTRAL_API_KEY'];
// Environnement d'un processus lancé pour un agent : celui du serveur, complété par `env` ; une clé mise à null dans `env`
// est RETIRÉE (ex. l'identité git du conteneur, GIT_AUTHOR_* de docker-compose, hors des chantiers de Jacquard).
// Secrets du SERVEUR seul (jamais utiles à un agent) : retirés de l'environnement hérité. Le jeton du bac à sable laisserait
// un agent y lancer des commandes sans passer par le garde ; les jetons internes ne sont de toute façon jamais dans
// process.env (server/securite.mjs), ils figurent ici par prudence. Un appelant peut toujours en passer un exprès dans `env`.
export const SECRETS_SERVEUR = ['JACQUARD_BAC_JETON', 'BAC_JETON', 'JACQUARD_TEST_JETON_INTERNE', 'JACQUARD_JETON_INTERNE'];
export function envAgent(env = {}) {
  const herite = { ...process.env };
  for (const k of SECRETS_SERVEUR) delete herite[k];
  const e = { ...herite, ...env };
  for (const [k, v] of Object.entries(e)) if (v === null || v === undefined) delete e[k];
  return e;
}
export function envSansCles(env = {}) {
  const e = envAgent(env);
  for (const k of CLES_API_PAYANTES) delete e[k];
  return e;
}

/** Lance `bin args` comme runLines le fait (même environnement), sans rien écrire : sert au processus prêt d'avance (chaud.mjs). */
export function lancer(bin, args, { cwd, env, sansClesApi = false } = {}) {
  return spawn(bin, args, {
    cwd,
    env: sansClesApi ? envSansCles(env) : envAgent(env),
    shell: /\.(cmd|bat)$/i.test(bin),
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    // Linux (NAS) : l'agent ouvre son propre groupe de processus, pour qu'un arrêt tue aussi ses sous-processus (agy/Gemini
    // en lance qui survivaient à child.kill() et continuaient d'agir, fil « DCA » du 02/12). Windows : taskkill /T suffit.
    detached: process.platform !== 'win32',
  });
}
/** Arrête un processus ET ses enfants (serveurs MCP, navigateur, commandes) — audit B11. */
export function tuerArbre(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {}); return; }
  // Linux : tout le groupe (sous-processus compris), TERM puis KILL 2 s plus tard s'il reste quelqu'un.
  const groupe = sig => { try { process.kill(-child.pid, sig); return true; } catch { return false; } };
  if (!groupe('SIGTERM')) { try { child.kill('SIGTERM'); } catch {} }
  setTimeout(() => { if (!groupe('SIGKILL')) { try { child.kill('SIGKILL'); } catch {} } }, 2000).unref?.();
}

// enfantPret : processus déjà lancé avec ces mêmes arguments (Claude « chaud », chaud.mjs) ; rien n'y a encore été écrit.
export async function* runLines(bin, args, { stdin = '', cwd, signal, env, garderStdin = false, onChild, sansClesApi = false, enfantPret = null, stderrInitial = '' } = {}) {
  const child = enfantPret || lancer(bin, args, { cwd, env, sansClesApi });
  // Arrêt : on tue le processus ET ses enfants (serveurs MCP, navigateur, commandes) — audit B11.
  // Arrêt : tout l'arbre (tuerArbre) ; ensuite plus AUCUNE ligne n'est rendue à l'appelant (un sous-processus qui garde la
  // sortie ouverte ne peut plus faire agir le fil, 02/12).
  const onAbort = () => { try { tuerArbre(child); } catch {} };
  signal?.addEventListener('abort', onAbort, { once: true });

  // Début ET fin de stderr : le début dit souvent la cause (option refusée, connexion), la fin le dernier état (fiabilité).
  let stderr = stderrInitial, stderrDebut = stderrInitial;
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', d => { if (stderrDebut.length < 800) stderrDebut += d.slice(0, 800 - stderrDebut.length); stderr += d; if (stderr.length > 20000) stderr = stderr.slice(-20000); });

  const exited = new Promise(resolve => {
    child.on('close', code => resolve(code));
    child.on('error', err => { stderr += String(err); resolve(-1); });
  });

  child.stdin.on('error', () => {});
  // garderStdin : l'appelant écrit lui-même (messages ajoutés en cours de tour) et ferme quand il a fini.
  if (garderStdin) { if (stdin) child.stdin.write(stdin, 'utf8'); } else child.stdin.end(stdin, 'utf8');
  onChild?.(child);

  child.stdout.setEncoding('utf8');
  let buf = '';
  for await (const chunk of child.stdout) {
    if (signal?.aborted) break;
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (signal?.aborted) break;
      if (line.trim()) yield line;
    }
  }
  if (buf.trim() && !signal?.aborted) yield buf.trim();

  const code = await exited;
  signal?.removeEventListener('abort', onAbort);
  if (signal?.aborted) return;
  if (code !== 0) {
    const t = stderr.trim();
    const extrait = t.length > 2200 ? `${stderrDebut.trim().slice(0, 700)} […] ${t.slice(-1500)}` : t;
    const e = new Error(`${bin} a quitté avec le code ${code}${t ? ' : ' + extrait : ''}`);
    e.code_sortie = code;
    e.stderr = stderr;
    throw e;
  }
}

export function tryJson(line) {
  try { return JSON.parse(line); } catch { return null; }
}

// Modèle réellement transmis à une CLI : « auto », « défaut » ou vide ne sont jamais passés tels quels (27/11 : agy
// répondait « model auto is not recognized »). Rend null = laisser la CLI prendre son modèle par défaut.
export function modeleReel(m, defaut = '') {
  const v = String(m ?? '').trim();
  const d = String(defaut ?? '').trim();
  const ok = x => x && !/^(auto|d[ée]faut|default)$/i.test(x) && !/:auto$/i.test(x);
  return ok(v) ? v : ok(d) ? d : null;
}
// Effort transmis à une CLI : seulement une valeur connue, jamais vide.
export function effortReel(e) {
  const v = String(e ?? '').trim().toLowerCase();
  return ['low', 'medium', 'high', 'xhigh', 'max'].includes(v) ? v : null;
}
