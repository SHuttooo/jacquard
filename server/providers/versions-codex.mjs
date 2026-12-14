import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { envSansCles, which } from './proc.mjs';

const lancer = promisify(execFile);
// Les deux sondes ont des arguments fixes. Le chemin du lanceur npm peut contenir des espaces.
export function commandeSondeCodex(bin, args, options) {
  if (process.platform !== 'win32' || !/\.(cmd|bat)$/i.test(bin)) return [bin, args, options];
  return ['cmd.exe', ['/d', '/v:off', '/s', '/c', `""%JACQUARD_CODEX_CLI%" ${args.join(' ')}"`],
    { ...options, windowsVerbatimArguments:true, env:{ ...options.env, JACQUARD_CODEX_CLI:bin } }];
}
const version = sortie => String(sortie).trim().match(/^(?:codex(?:-cli)?\s+)?v?(\d+\.\d+\.\d+(?:-[\w.-]+)?)(?:\+[\w.-]+)?$/i)?.[1] || null;

// SemVer : la version finale suit toutes ses préversions. Les identifiants
// numériques précèdent les identifiants texte et se comparent comme des entiers.
function comparer(a, b) {
  if (!a || !b) return Number(!!a) - Number(!!b);
  const [baseA, preA] = a.split(/-(.*)/), [baseB, preB] = b.split(/-(.*)/);
  const x = baseA.split('.'), y = baseB.split('.');
  for (let i=0; i<3; i++) if (+x[i] !== +y[i]) return x[i]-y[i];
  if (!preA || !preB) return Number(!!preB) - Number(!!preA);
  const p = preA.split('.'), q = preB.split('.');
  for (let i=0; i<Math.min(p.length,q.length); i++) {
    if (p[i] === q[i]) continue;
    const n = /^\d+$/.test(p[i]), m = /^\d+$/.test(q[i]);
    if (n && m) return p[i]-q[i];
    if (n !== m) return n ? -1 : 1;
    return p[i] < q[i] ? -1 : 1;
  }
  return p.length-q.length;
}

export function creerDetecteurCodex({ env = process.env, windows = process.platform === 'win32',
  lister = readdirSync, stat = statSync, executer = lancer, maintenant = Date.now } = {}) {
  const cache = new Map();
  function dossiers(dir) {
    try { return lister(dir); } catch { return []; } // WindowsApps parfois inaccessible
  }
  function candidats(cmd) {
    if (cmd && cmd !== 'auto') return [which(cmd)].filter(Boolean);
    const chemins = new Set();
    for (const dir of (env.PATH || '').split(windows ? ';' : ':').filter(Boolean))
      for (const nom of windows ? ['codex.exe','codex.cmd','codex.bat'] : ['codex'])
        chemins.add(join(dir.replace(/^"|"$/g,''), nom));
    if (windows) {
      const apps = join(env.ProgramW6432 || env.ProgramFiles || 'C:\\Program Files', 'WindowsApps');
      for (const d of dossiers(apps)) if (/^OpenAI\.Codex_/i.test(d))
        chemins.add(join(apps, d, 'app', 'resources', 'codex.exe'));
      if (env.LOCALAPPDATA) {
        const bin = join(env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin');
        for (const d of dossiers(bin)) chemins.add(join(bin, d, 'codex.exe'));
      }
    }
    return [...chemins];
  }
  async function sonder(chemin_cli) {
    let fichier;
    try { fichier = stat(chemin_cli); } catch { return null; }
    if (!fichier?.isFile() || (!windows && !(fichier.mode & 0o111))) return null;
    const { mtimeMs } = fichier;
    let entree = cache.get(chemin_cli);
    if (!entree || entree.mtimeMs !== mtimeMs || maintenant() >= entree.expire) {
      entree = { mtimeMs, expire:Infinity };
      entree.lecture = executer(...commandeSondeCodex(chemin_cli, ['--version'], { windowsHide:true, timeout:2000, env:envSansCles() }))
        .then(({stdout}) => version(stdout)).catch(() => null).then(v => {
          if (!v) entree.expire = maintenant() + 30000;
          return v;
        });
      cache.set(chemin_cli, entree);
    }
    return { chemin_cli, version_cli: await entree.lecture };
  }
  return async cmd => {
    const choix = await Promise.all(candidats(cmd).map(sonder));
    return choix.filter(Boolean).sort((a,b) => comparer(b.version_cli,a.version_cli))[0] || null;
  };
}

export const detecterCodex = creerDetecteurCodex();

async function versionPubliee() {
  if (process.env.JACQUARD_TEST_DIR) return null;
  const args = ['view', '@openai/codex', 'version'];
  // npm.cmd requiert cmd.exe sous Windows. Arguments constants, aucun texte du fil.
  const windows = process.platform === 'win32';
  const { stdout } = await lancer(windows ? 'cmd.exe' : 'npm',
    windows ? ['/d', '/c', 'npm.cmd', ...args] : args,
    { windowsHide: true, timeout: 5000, env: envSansCles({ npm_config_fetch_retries:'0' }) });
  return stdout;
}

export function creerSuiviPublication(lire = versionPubliee, maintenant = Date.now) {
  let prochain = 0, derniere = null;
  return actuelle => {
    const t = maintenant();
    if (t >= prochain) {
      prochain = t + 86400000;
      // Ne jamais attendre npm dans status(), même au premier accès.
      Promise.resolve().then(lire).then(v => { derniere = version(v) || derniere; }).catch(() => {});
    }
    return { derniere_version_cli: derniere, cli_obsolete: !!actuelle && comparer(derniere, actuelle) > 0 };
  };
}
export const publicationCodex = creerSuiviPublication();
