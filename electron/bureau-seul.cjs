// Desktop-only mode ("no server"): the installed app carries the whole Jacquard server and runs it on this computer.
// - The code shipped in the app (resources/jacquard-code, prepared by scripts/preparer-bureau.mjs) is copied to a writable
//   folder (~/Jacquard by default) on first launch and after each app update. Your data stays: data/, comptes/,
//   config/local.yaml and anything you added are never overwritten.
// - The server runs on the Node.js built into the app (ELECTRON_RUN_AS_NODE): nothing else to install but your
//   subscription's command-line tool (Claude Code, Codex).
// - Already running Jacquard on a server (NAS)? Put `url_bureau: https://…` in config/local.yaml or set JACQUARD_URL:
//   the app is then only a window onto that server and starts nothing here.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const GARDER = new Set(['data', 'comptes', 'journal', 'secrets', 'donnees']);
const TAMPON = '.version-bureau';

/** Code shipped inside the installed app, or null (development, or an app built without it). */
function embarque(app) {
  if (!app.isPackaged) return null;
  const d = path.join(process.resourcesPath, 'jacquard-code');
  return fs.existsSync(path.join(d, 'server', 'index.mjs')) ? d : null;
}

/** Folder where Jacquard lives on this computer (JACQUARD_HOME, else ~/Jacquard). */
function dossierMaison() {
  return process.env.JACQUARD_HOME || path.join(os.homedir(), 'Jacquard');
}

function copier(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (GARDER.has(e.name)) continue;
    // The shipped code never holds config/local.yaml (scripts/preparer-bureau.mjs): your settings stay.
    fs.cpSync(path.join(src, e.name), path.join(dst, e.name === 'modules-node' ? 'node_modules' : e.name), { recursive: true, force: true, dereference: true });
  }
}

const LOCAL_YAML = `# Jacquard on this computer (desktop app). Your settings: this file is never overwritten by updates.
# Full reference: config/jacquard.yaml and docs/installation.md.
jacquard:
  langue: en          # en | fr (interface and agent replies)
  moteur_principal: auto   # engine used first: auto (first installed) | claude | codex | antigravity | mistral | lmstudio | ollama

# Antigravity (Google) stays off until you pick it as main engine in Settings › General: see README › Honest limits.
fournisseurs:
  antigravity: { actif: false }

# Folders agents may see, with their right (lecture = read, ecriture = read and write, sur_accord = ask first).
# Example:
# racines:
#   - { nom: Documents, chemin: ~/Documents, droit: lecture }
`;

/**
 * Chooses the folder the server runs from. `candidat` is the folder the app would have used before (JACQUARD_ROOT,
 * jacquard-root.txt, package.json › jacquardRoot): if it holds a Jacquard checkout, it wins (you run your own copy).
 * Otherwise the shipped code is installed or updated in ~/Jacquard.
 */
function installer(app, candidat) {
  const code = embarque(app);
  if (candidat && fs.existsSync(path.join(candidat, 'server', 'index.mjs'))) return candidat;
  if (!code) return candidat;
  const dst = dossierMaison();
  let version = '';
  try { version = fs.readFileSync(path.join(code, TAMPON), 'utf8').trim(); } catch {}
  let deja = '';
  try { deja = fs.readFileSync(path.join(dst, TAMPON), 'utf8').trim(); } catch {}
  if (!deja || deja !== version || !fs.existsSync(path.join(dst, 'server', 'index.mjs'))) {
    console.log(`[jacquard] installing Jacquard ${version || ''} in ${dst}…`);
    fs.rmSync(path.join(dst, 'node_modules'), { recursive: true, force: true }); // dependencies of the new version only
    copier(code, dst);
    try { fs.writeFileSync(path.join(dst, TAMPON), version); } catch {}
  }
  for (const d of ['data']) fs.mkdirSync(path.join(dst, d), { recursive: true });
  const local = path.join(dst, 'config', 'local.yaml');
  if (!fs.existsSync(local)) fs.writeFileSync(local, LOCAL_YAML);
  return dst;
}

/** Usual places for command-line tools: an app started from the Dock or a desktop menu does not get your shell's PATH. */
function cheminEtendu(env) {
  const h = os.homedir(), sep = path.delimiter;
  const plus = process.platform === 'win32'
    ? [path.join(process.env.APPDATA || '', 'npm'), path.join(h, '.local', 'bin'), path.join(process.env.LOCALAPPDATA || '', 'Programs', 'nodejs')]
    : [path.join(h, '.local', 'bin'), path.join(h, '.npm-global', 'bin'), path.join(h, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];
  const k = Object.keys(env).find(x => x.toUpperCase() === 'PATH') || 'PATH';
  const deja = String(env[k] || '').split(sep).filter(Boolean);
  env[k] = [...deja, ...plus.filter(p => p && !deja.includes(p))].join(sep);
  return env;
}

/** How to start the server: the app's own Node.js once installed, your Node.js in development. */
function lanceur(app, nodeAbsolu) {
  const env = cheminEtendu({ ...process.env, JACQUARD_ELECTRON: '1' });
  if (app.isPackaged) return { cmd: process.execPath, env: { ...env, ELECTRON_RUN_AS_NODE: '1' } };
  return { cmd: nodeAbsolu(), env };
}

module.exports = { embarque, installer, lanceur, dossierMaison };
