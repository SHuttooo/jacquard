'use strict';
// Backend du panneau local Electron uniquement. Aucun HTTP, jeton NAS, callback
// de fournisseur ou source de clavier distante : le main possède le gestionnaire.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');

const REPLAY_MAX = 256 * 1024;
const SAISIE_MAX = 64 * 1024;
function dimensions(cols = 100, rows = 30) {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 2 || cols > 500 || rows < 1 || rows > 300) throw new Error('Dimensions du terminal invalides');
  return { cols, rows };
}
function detecterProfils({ plateforme = process.platform, env = process.env, existe = fs.existsSync } = {}) {
  if (plateforme === 'win32') {
    const profils = [];
    const powershell = path.win32.join(env.SystemRoot || env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const pwsh = env.ProgramFiles && path.win32.join(env.ProgramFiles, 'PowerShell', '7', 'pwsh.exe');
    const natif = existe(powershell) ? powershell : pwsh && existe(pwsh) ? pwsh : null;
    if (natif) profils.push({ id: 'powershell', exe: natif, args: ['-NoLogo', '-NoProfile', '-NoExit'], nom: 'PowerShell' });
    for (const base of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')].filter(Boolean)) {
      const exe = path.win32.join(base, 'Git', 'usr', 'bin', 'bash.exe');
      if (existe(exe)) { profils.push({ id: 'git-bash', exe, args: ['--noprofile', '--norc', '-i'], nom: 'Git Bash' }); break; }
    }
    return profils;
  }
  const connus = [
    { id: 'bash', exe: '/bin/bash', nom: 'Bash' }, { id: 'zsh', exe: '/bin/zsh', nom: 'zsh' },
    { id: 'sh', exe: '/bin/sh', nom: 'sh' }, { id: 'bash', exe: '/usr/bin/bash', nom: 'Bash' }, { id: 'zsh', exe: '/usr/bin/zsh', nom: 'zsh' },
  ];
  const ordre = plateforme === 'darwin' ? ['zsh', 'bash', 'sh'] : ['bash', 'sh', 'zsh'];
  if (!['darwin', 'linux'].includes(plateforme)) {
    const local = connus.find(p => p.exe === env.SHELL && existe(p.exe));
    if (local) ordre.splice(0, 0, local.id);
  }
  const vus = new Set(), profils = [];
  for (const id of ordre) {
    const p = connus.find(p => p.id === id && existe(p.exe));
    if (p && !vus.has(id)) { vus.add(id); profils.push({ ...p, args: ['-i'] }); }
  }
  return profils;
}
function profilsDisponibles(options) { return detecterProfils(options).map(({ id, nom }) => ({ id, nom })); }
function choisirShell(env, profil) {
  const disponibles = detecterProfils({ env });
  const shell = profil == null ? disponibles[0] : disponibles.find(p => p.id === profil);
  if (!shell) throw new Error('Profil de shell local indisponible');
  return shell;
}

function tuerPosix(pid) {
  // Les jobs interactifs ont des groupes de processus distincts : on parcourt
  // aussi la descendance, plutôt que de tuer le seul groupe du shell.
  const table = spawnSync('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8', timeout: 3000 });
  const enfants = new Map();
  for (const ligne of String(table.stdout || '').split('\n')) {
    const [p, parent] = ligne.trim().split(/\s+/).map(Number);
    if (p && parent) { if (!enfants.has(parent)) enfants.set(parent, []); enfants.get(parent).push(p); }
  }
  const visiter = p => { for (const e of enfants.get(p) || []) visiter(e); try { process.kill(-p, 'SIGKILL'); } catch {} try { process.kill(p, 'SIGKILL'); } catch {} };
  visiter(pid);
}

function creerGestionnaire({ onSortie = () => {}, onFin = () => {}, dossier = os.homedir(), env = process.env, maxReplay = REPLAY_MAX, maxSessions = 8 } = {}) {
  if (!Number.isInteger(maxReplay) || maxReplay < 1024 || maxReplay > REPLAY_MAX) throw new Error('Limite de replay invalide');
  if (!Number.isInteger(maxSessions) || maxSessions < 1 || maxSessions > 32) throw new Error('Limite de sessions invalide');
  // Le worker ConPTY et ses DLL ont besoin de chemins physiques dans l'installeur Electron.
  const appEmpaquetee = path.basename(path.dirname(__dirname)) === 'app.asar';
  const pty = appEmpaquetee
    ? require(path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'node-pty'))
    : require('node-pty');
  const sessions = new Map(), parFil = new Map();
  let ferme = false;
  const obtenir = id => { const s = sessions.get(id); if (!s) throw new Error('Terminal local introuvable'); return s; };
  const snapshot = (s, leger = false) => ({ id: s.id, fil: s.fil, cols: s.cols, rows: s.rows, shell: s.shell, profil: s.profil, dossier: s.dossier,
    actif: s.actif, selectionne: parFil.get(s.fil) === s.id, ...(!leger ? { replay: s.replay } : {}), tronque: s.tronque, sequence: s.sequence, ...(s.fin ? { fin: s.fin } : {}) });
  function retirer(s) {
    const onglets = [...sessions.values()].filter(x => x.fil === s.fil);
    const index = onglets.findIndex(x => x.id === s.id);
    const voisin = onglets[index + 1] || onglets[index - 1];
    sessions.delete(s.id);
    if (parFil.get(s.fil) === s.id) { if (voisin) parFil.set(s.fil, voisin.id); else parFil.delete(s.fil); }
  }
  const publier = (fn, ...args) => { try { fn(...args); } catch {} };
  function terminer(s, fin) {
    if (!s.actif) return;
    s.actif = false; s.fin = fin;
    if (process.platform === 'win32') {
      // node-pty 1.1.0 / ConPTY DLL oublie de libérer le worker de drainage
      // lorsqu'aucune donnée ne suit kill(). Son dispose idempotent attend lui-
      // même le drainage (1 s). Pont de compatibilité local à la version verrouillée.
      if (!s.arret) { try { s.terminal.kill(); } catch {} }
      s.terminal._agent?._conoutSocketWorker?.dispose();
    }
    s.resolveFin(snapshot(s)); publier(onFin, s.id, fin);
  }
  function creer(options = {}) {
    if (ferme) throw new Error('Gestionnaire de terminaux fermé');
    const { fil } = options;
    if (typeof fil !== 'string' || !fil.trim() || fil.length > 200) throw new Error('Fil du terminal invalide');
    const shell = choisirShell(env, options.profil);
    const precedent = parFil.get(fil);
    if (options.nouveau !== true && precedent && sessions.get(precedent)?.actif) return snapshot(sessions.get(precedent));
    if (sessions.size >= maxSessions) {
      const ancien = [...sessions.values()].find(s => !s.actif);
      if (!ancien) throw new Error('Trop de terminaux locaux ouverts');
      retirer(ancien);
    }
    const taille = dimensions(options.cols, options.rows);
    const cwd = path.resolve(options.dossier || dossier);
    if (!fs.statSync(cwd).isDirectory()) throw new Error('Dossier local du terminal introuvable');
    const environnement = {};
    for (const [k,v] of Object.entries(env)) if (v !== undefined && v !== null) environnement[k] = String(v);
    Object.assign(environnement, { TERM: 'xterm-256color', COLORTERM: 'truecolor', CHERE_INVOKING: '1' });
    if (process.platform === 'win32' && shell.nom === 'Git Bash') {
      // Git usr/bin contient bash, stty et les commandes POSIX ; garder aussi le
      // PATH Windows pour node/git et les outils installés par l’utilisateur.
      const cle = Object.keys(environnement).find(k => k.toLowerCase() === 'path') || 'PATH';
      environnement[cle] = path.dirname(shell.exe) + path.delimiter + (environnement[cle] || '');
      environnement.MSYSTEM = environnement.MSYSTEM || 'MINGW64';
    }
    const lance = process.platform === 'win32' ? require('./processus-longue-duree.cjs').superviserTerminal({ ...shell, env: environnement }) : { ...shell, env: environnement };
    const terminal = pty.spawn(lance.exe, lance.args, { name: 'xterm-256color', ...taille, cwd, env: lance.env, useConpty: true, useConptyDll: true });
    const s = { id: randomUUID(), fil, ...taille, shell: shell.nom, profil: shell.id, dossier: cwd, terminal, actif: true, replay: '', tronque: false, sequence: 0 };
    s.redimensionnement = require('./redimensionnement-pty.cjs').creerRedimensionnement({
      retenirEdition: process.platform === 'win32' && shell.id === 'git-bash',
      appliquer(taille) {
        terminal.resize(taille.cols, taille.rows);
        Object.assign(s, taille);
      },
      taille
    });
    s.termine = new Promise(resolve => { s.resolveFin = resolve; });
    sessions.set(s.id, s); parFil.set(fil, s.id);
    terminal.onData(texte => {
      if (!sessions.has(s.id)) return;
      if (!s.arret) s.redimensionnement.sortie(texte);
      s.sequence++;
      s.replay += texte;
      if (s.replay.length > maxReplay) {
        s.tronque = true;
        s.replay = s.replay.slice(-maxReplay);
        // Ne pas commencer au milieu d'une paire UTF-16.
        if (/^[\uDC00-\uDFFF]/.test(s.replay)) s.replay = s.replay.slice(1);
      }
      publier(onSortie, s.id, texte, s.sequence);
    });
    terminal.onExit(({ exitCode, signal }) => terminer(s, { code: exitCode, signal: signal || null }));
    return snapshot(s);
  }
  function saisir(id, texte) {
    const s = obtenir(id);
    if (!s.actif || s.arret) throw new Error('Terminal local arrêté');
    if (typeof texte !== 'string' || texte.length > SAISIE_MAX) throw new Error('Saisie du terminal trop longue ou invalide');
    s.terminal.write(texte); return true;
  }
  function redimensionner(id, cols, rows) {
    const s = obtenir(id); const taille = dimensions(cols, rows);
    if (!s.actif || s.arret) return snapshot(s);
    s.redimensionnement.demander(taille);
    return snapshot(s);
  }
  async function arreter(id) {
    const s = obtenir(id);
    if (!s.actif) return snapshot(s);
    if (!s.arret) {
      s.arret = true;
      if (process.platform !== 'win32') tuerPosix(s.terminal.pid);
      try { s.terminal.kill(); } catch {}
    }
    return s.termine;
  }
  function restaurer(fil) { const id = parFil.get(fil); return id && sessions.has(id) ? snapshot(sessions.get(id)) : null; }
  function lister(fil) { return [...sessions.values()].filter(s => s.fil === fil).map(s => snapshot(s, true)); }
  function choisir(fil, id) { const s = obtenir(id); if (s.fil !== fil) throw new Error('Terminal local hors de ce fil'); parFil.set(fil, id); return snapshot(s); }
  async function fermerSession(fil, id) { const s = obtenir(id); if (s.fil !== fil) throw new Error('Terminal local hors de ce fil'); await arreter(id); retirer(s); return restaurer(fil); }
  async function fermer() { ferme = true; await Promise.all([...sessions.values()].map(s => arreter(s.id))); sessions.clear(); parFil.clear(); }
  const profils = () => profilsDisponibles({ env });
  return { creer, ouvrir: creer, saisir, redimensionner, arreter, restaurer, lister, choisir, fermerSession, profils, profilsDisponibles: profils, fermer };
}
module.exports = { creerGestionnaire, profilsDisponibles, listerProfils: profilsDisponibles };
