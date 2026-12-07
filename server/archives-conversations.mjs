// Côté serveur : import des exports de conversations (outil MCP importer_conversations, routine importer-depot).
// C'est le serveur qui écrit dans Brut (jamais un agent) : l'import tourne dans un processus enfant
// (scripts/importer-conversations.mjs) pour ne pas bloquer le serveur pendant un gros export.
// Chemins acceptés : sous les racines lisibles (config « racines »), le dossier central, Brut (dont Brut/_depot) ou le dépôt.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, mkdirSync, renameSync, realpathSync } from 'node:fs';
import { join, resolve, isAbsolute, sep, basename } from 'node:path';
import YAML from 'yaml';
import { NOMS_INTERDITS } from './importeurs/commun.mjs';

export function lireConf(root) {
  const lire = f => (existsSync(join(root, 'config', f)) ? YAML.parse(readFileSync(join(root, 'config', f), 'utf8')) || {} : {});
  const conf = lire('jacquard.yaml');
  const local = lire('local.yaml');
  Object.assign(conf, local.jacquard || {});
  conf.identites = local.identites || conf.identites || {};
  return conf;
}

const abs = (root, p) => (isAbsolute(p) || /^\\\\/.test(p) ? p : join(root, p));
export function dossierBrut(root, conf = lireConf(root)) {
  return conf.brut ? abs(root, conf.brut) : null;
}

// Dossiers d'où un export peut être importé (lecture seule).
export function racinesPermises(root, conf = lireConf(root)) {
  const l = [root];
  for (const r of conf.racines || []) if (r?.chemin) l.push(abs(root, r.chemin));
  if (conf.dossier_central) l.push(conf.dossier_central);
  const b = dossierBrut(root, conf);
  if (b) l.push(b);
  return l.map(p => { try { return realpathSync(p); } catch { return resolve(p); } });
}

export function cheminPermis(root, chemin, conf = lireConf(root)) {
  let reel;
  try { reel = realpathSync(resolve(chemin)); } catch { return { ok: false, raison: 'introuvable' }; }
  if (NOMS_INTERDITS.test(reel.replace(/\\/g, '/'))) return { ok: false, raison: 'fichier de jetons ou de clés : refusé' };
  const dedans = racinesPermises(root, conf).some(r => reel === r || reel.startsWith(r.endsWith(sep) ? r : r + sep));
  return dedans ? { ok: true, reel } : { ok: false, raison: 'chemin hors des racines lisibles de Jacquard' };
}

// Lance le script d'import et renvoie son rapport JSON.
export function lancerImport(root, { chemins, source = 'auto', essai = true, machine = null, brut = null, corpus = true, timeoutMs = 45 * 60e3 }) {
  return new Promise((ok, ko) => {
    const args = [join(root, 'scripts', 'importer-conversations.mjs'), ...chemins, '--json', '--source', source];
    if (essai) args.push('--essai');
    if (machine) args.push('--machine', machine);
    if (brut) args.push('--brut', brut);
    if (!corpus) args.push('--sans-corpus');
    const p = spawn(process.execPath, ['--no-warnings', ...args], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const t = setTimeout(() => { p.kill(); ko(new Error('import trop long (arrêté)')); }, timeoutMs);
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('close', code => {
      clearTimeout(t);
      try { ok(JSON.parse(out)); } catch { ko(new Error(`import échoué (code ${code}) : ${err.slice(-500) || out.slice(-500)}`)); }
    });
  });
}

// Outil MCP importer_conversations({ chemin, source, essai }).
export async function outilImporter(root, b) {
  const conf = lireConf(root);
  const brut = dossierBrut(root, conf);
  if (!brut) throw new Error("Brut n'est pas configuré (réglage « brut » de config/jacquard.yaml) : import impossible pour l'instant");
  if (!b.chemin) throw new Error('chemin manquant');
  const v = cheminPermis(root, String(b.chemin), conf);
  if (!v.ok) throw new Error(`${b.chemin} : ${v.raison}`);
  const essai = b.essai !== false;
  return lancerImport(root, { chemins: [v.reel], source: b.source || 'auto', essai, brut });
}

const dateParis = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date());

// Routine nocturne : importe chaque export déposé dans Brut/_depot, puis le DÉPLACE vers _depot/_traites/AAAA-MM-JJ/
// (jamais effacé). Un export illisible ou non reconnu reste dans _depot et est signalé.
export async function importerDepot(root, { brut: brutForce = null } = {}) {
  const conf = lireConf(root);
  const brut = brutForce || dossierBrut(root, conf);
  if (!brut) return { ok: false, message: 'Brut non configuré' };
  const depot = join(brut, '_depot');
  mkdirSync(depot, { recursive: true });
  const entrees = readdirSync(depot).filter(n => !n.startsWith('_') && !n.startsWith('.') && !NOMS_INTERDITS.test(n));
  if (!entrees.length) return { ok: true, imports: [], deplaces: [], restes: [] };
  const res = await lancerImport(root, { chemins: entrees.map(n => join(depot, n)), essai: false, brut });
  const traites = join(depot, '_traites', dateParis());
  const deplaces = [], restes = [];
  for (const r of res.imports || []) {
    const nom = basename(r.chemin);
    if (['nouveau', 'mis-a-jour', 'sans-nouveaute', 'deja-importe'].includes(r.statut)) {
      mkdirSync(traites, { recursive: true });
      let cible = join(traites, nom);
      for (let i = 2; existsSync(cible); i++) cible = join(traites, nom.replace(/(\.[^.]+)?$/, `-${i}$1`));
      try { renameSync(r.chemin, cible); deplaces.push(nom); } catch (e) { restes.push({ nom, raison: `déplacement impossible : ${e.message}` }); }
    } else restes.push({ nom, raison: r.erreur || r.statut });
  }
  return { ok: true, imports: res.imports || [], corpus: res.corpus || null, deplaces, restes };
}
