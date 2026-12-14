// Prévol local uniquement : aucun exec de modèle, thread/start ou accès réseau.
import { copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync, readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { resolve, join, relative, isAbsolute, sep, dirname, basename } from 'node:path';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { CLES_API_PAYANTES, envAgent } from '../server/providers/proc.mjs';
import { argumentsSandboxBanc } from '../server/providers/sandbox-banc-code.mjs';

const contenu = (base, chemin) => { const r = relative(base, chemin); return r === '' || (!isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep)); };
const utilisateur = () => { const p = resolve(homedir(), '.codex'); return existsSync(p) ? realpathSync(p) : p; };
export function controlerProfilBanc(profil) {
  if (!profil || !isAbsolute(profil)) throw new Error('Profil CLI explicite et absolu requis.');
  const p = realpathSync(profil);
  if (contenu(utilisateur(), p)) throw new Error('Le profil utilisateur ne peut pas servir au banc.');
  if (!existsSync(join(p, 'auth.json'))) throw new Error('auth.json du profil d’essai absent.');
  for (const nom of ['config.toml', 'plugins', 'skills']) if (existsSync(join(p, nom))) throw new Error('Profil du banc non isolé : ' + nom);
  return p;
}
export function preparerProfilBanc(source, destination) {
  const src = realpathSync(source), dst = resolve(destination);
  let parent = dst;
  while (!existsSync(parent)) parent = dirname(parent);
  const dstReel = resolve(realpathSync(parent), relative(parent, dst));
  if (contenu(utilisateur(), src) || contenu(utilisateur(), dstReel)) throw new Error('Ne pas utiliser le profil utilisateur.');
  if (contenu(src, dst) || contenu(dst, src)) throw new Error('Source et destination du profil doivent être séparées.');
  if (existsSync(dst) && readdirSync(dst).length) throw new Error('Destination du profil non vide.');
  if (!existsSync(join(src, 'auth.json'))) throw new Error('Connexion du profil d’essai absente.');
  mkdirSync(dst, { recursive: true }); copyFileSync(join(src, 'auth.json'), join(dst, 'auth.json'));
  return controlerProfilBanc(dst);
}
export function envBancCode(profil, herite = process.env) {
  const e = { ...herite };
  // Ne pas rattacher la CLI enfant au chat/aux outils de l'application par les
  // variables de transport héritées. La politique du banc reste workspace-write.
  // null retire aussi ces variables lorsque lancer()/envAgent fusionne son env
  // avec process.env ; une simple suppression les réintroduirait à la fusion.
  for (const k of Object.keys(e)) if (k.startsWith('CODEX_') || CLES_API_PAYANTES.includes(k)) e[k] = null;
  e.CODEX_HOME = profil; return e;
}
export function argumentsCliBanc({ modele, effort, cwd }) {
  return ['exec', '--json', ...argumentsSandboxBanc(), '--ignore-user-config', '--disable', 'apps', '--disable', 'plugins', '--disable', 'remote_plugin',
    '--sandbox', 'workspace-write', '-c', 'cli_auth_credentials_store="file"', '-m', modele,
    '-c', 'model_reasoning_effort=' + JSON.stringify(effort), '-C', cwd, '-'];
}
export function decompterAppels(rapport, autorises) {
  if (!Number.isInteger(autorises) || autorises < 0 || !Number.isInteger(rapport.total) || rapport.total < 0 || rapport.total !== rapport.appels?.length) throw new Error('Décompte d’appels incohérent.');
  if (rapport.total > autorises) throw new Error('Budget d’appels déjà dépassé.');
  return { autorises, consommes: rapport.total, restants: autorises - rapport.total, paires_completes: Math.floor((autorises - rapport.total) / 2) };
}
export function prevolParcoursCode({ binaire, profil, travail }) {
  if (!binaire || !isAbsolute(binaire)) throw new Error('Binaire CLI explicite et absolu requis (pas auto/PATH).');
  const bin = realpathSync(binaire), home = controlerProfilBanc(profil), racine = realpathSync(travail);
  if (process.platform !== 'win32') throw new Error('Ce prévol du lanceur natif est limité au poste Windows.');
  const env = envAgent(envBancCode(home));
  const lancer = args => {
    const r = spawnSync(bin, args, { cwd: racine, env, encoding: 'utf8', windowsHide: true, timeout: 20000, maxBuffer: 1024 * 1024 });
    if (r.error || r.status !== 0) throw new Error('Prévol CLI refusé : ' + (r.error?.message || r.stderr).slice(0, 900)); return r.stdout;
  };
  const version = lancer(['--version']).trim();
  if (!/^codex-cli \S+$/.test(version)) throw new Error('Version de la CLI non reconnue.');
  const aide = lancer(['sandbox', '--help']);
  const dossier = mkdtempSync(join(racine, 'prevol-'));
  try {
    const temoin = 'JACQUARD_PREVOL_' + randomUUID();
    writeFileSync(join(dossier, 'temoin.txt'), temoin, 'utf8');
    const args = [...argumentsSandboxBanc(), '-c', 'cli_auth_credentials_store="file"', 'sandbox', ...(aide.includes('--permission-profile') ? ['--permission-profile', ':read-only'] : []), ...(aide.includes('--cd') ? ['-C', dossier] : []), '--'];
    const commandes = [
      [join(process.env.SystemRoot || 'C:\\Windows', 'System32/cmd.exe'), '/d', '/c', 'type', join(dossier, 'temoin.txt')],
      [join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), '-NoProfile', '-NonInteractive', '-Command', 'Get-Content -LiteralPath $env:JACQUARD_PREVOL_TEMOIN'],
    ];
    for (const commande of commandes) {
      const r = spawnSync(bin, [...args, ...commande], { cwd: dossier, env: { ...env, JACQUARD_PREVOL_TEMOIN: join(dossier, 'temoin.txt') }, encoding: 'utf8', windowsHide: true, timeout: 20000 });
      if (r.error || r.status !== 0 || r.stdout.trim() !== temoin) throw new Error('Lecture native locale impossible : ' + (r.error?.message || r.stderr).slice(0, 900));
    }
    let preuveMxc = {};
    if (argumentsSandboxBanc().length) {
      // Même fichier synthétique, sans accès ni essai hors du dossier du prévol.
      const ecrit = join(dossier, 'ecrit.txt');
      const commande = [commandes[1][0], '-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; Set-Content -LiteralPath $env:JACQUARD_PREVOL_ECRIT -Value TEMOIN_ECRIT"];
      const executer = profil => spawnSync(bin, [...args.map(x => x === ':read-only' ? profil : x), ...commande], {
        cwd: dossier, env: { ...env, JACQUARD_PREVOL_ECRIT: ecrit }, encoding: 'utf8', windowsHide: true, timeout: 60000,
      });
      const refus = executer(':read-only');
      if (refus.error || refus.status === 0 || existsSync(ecrit)) throw new Error('Le sandbox MXC doit refuser l’écriture en lecture seule.');
      const permis = executer(':workspace');
      if (permis.error || permis.status !== 0 || !existsSync(ecrit) || readFileSync(ecrit, 'utf8').trim() !== 'TEMOIN_ECRIT') {
        throw new Error('Écriture synthétique MXC impossible : ' + (permis.error?.message || permis.stderr).slice(0, 900));
      }
      preuveMxc = { sandbox_windows: 'mxc', ecriture_native: true, lecture_seule_refuse_ecriture: true };
    }
    controlerProfilBanc(home);
    return { ok: true, sans_modele: true, binaire: bin, version, binaire_sha256: createHash('sha256').update(readFileSync(bin)).digest('hex'),
      profil: home, commandes_locales: { cmd: true, powershell: true }, ...preuveMxc, politique_sonde: 'read-only', politique_tour: 'non vérifiée sans génération' };
  } finally {
    if (dirname(dossier) !== racine || !basename(dossier).startsWith('prevol-')) throw new Error('Dossier du prévol non confiné.');
    rmSync(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
