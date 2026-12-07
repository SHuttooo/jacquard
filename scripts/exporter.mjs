#!/usr/bin/env node
// Exporter Jacquard en UN SEUL DOSSIER (axe A13) : état, config (racines logiques), mémoire, projets (dépôts en git bundle),
// skills, harnais, routines ; Brut seulement avec --avec-brut ; secrets EXCLUS sauf --avec-secrets (coffre chiffré).
// Un scanner de secrets passe sur tout l'export et le fait échouer s'il trouve du clair.
//
//   node scripts/exporter.mjs [--instance <dossier du code>] [--machine nas|pc|pc-essai] [--sortie <dossier>]
//        [--lire Racine=chemin ...] [--var cible=<dossier>] [--avec-brut] [--avec-secrets] [--tar] [--json]
//
// Lecture seule sur l'instance : la base SQLite est copiée par l'API de sauvegarde (jamais de copie brute à chaud).
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync, statSync, readdirSync, rmSync, renameSync } from 'node:fs';
import { join, resolve, dirname, isAbsolute, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { hostname } from 'node:os';
import { DatabaseSync, backup } from 'node:sqlite';
import YAML from 'yaml';
import { lireProfil, tableRacines, versLogique, versPhysique, traduire, listerFichiers, sha256Fichier, scannerSecrets, chiffrer, emballer, lirePhrase, compteursBase, empreinteMemoire, memoiresProjets, sha256, FORMAT } from '../server/portabilite.mjs';

const OUTIL = resolve(fileURLToPath(import.meta.url), '..', '..');

// ---------- Arguments ----------
const args = process.argv.slice(2);
const opt = { lire: {}, vars: {} };
for (let i = 0; i < args.length; i++) {
  const a = args[i], v = () => args[++i];
  if (a === '--instance') opt.instance = v();
  else if (a === '--machine') opt.machine = v();
  else if (a === '--sortie') opt.sortie = v();
  else if (a === '--lire') { const [k, ...r] = v().split('='); opt.lire[k] = r.join('='); }
  else if (a === '--var') { const [k, ...r] = v().split('='); opt.vars[k] = r.join('='); }
  else if (a === '--avec-brut') opt.brut = true;
  else if (a === '--avec-secrets') opt.secrets = true;
  else if (a === '--tar') opt.tar = true;
  else if (a === '--json') opt.json = true;
  else if (a === '--nom') opt.nom = v();
  else if (a === '--autoriser') opt.autoriser = v(); // fichier d'empreintes de faux positifs (une par ligne)
  else { console.error(`option inconnue : ${a}`); process.exit(64); }
}
const INST = resolve(opt.instance || OUTIL);
const log = (...m) => { if (!opt.json) console.log(...m); };

// ---------- Instance source ----------
const lireYaml = f => existsSync(f) ? (YAML.parse(readFileSync(f, 'utf8')) || {}) : {};
const conf = lireYaml(join(INST, 'config', 'jacquard.yaml'));
const LOCAL = lireYaml(join(INST, 'config', 'local.yaml'));
Object.assign(conf, LOCAL.jacquard || {});
let instanceJson = {}; // l'état peut être ailleurs que dans le code (montage etat:/app/data) : on regarde après la table
const machine = opt.machine || LOCAL.machine || (process.platform === 'win32' ? 'pc-windows' : 'pc-ubuntu');
const profil = lireProfil(OUTIL, machine, { cible: INST, ...opt.vars });
const table = tableRacines(profil, { lire: opt.lire });
const racine = n => table.find(r => r.nom === n);
const codeP = racine('code')?.chemin || INST;
// Chemin tel que le voit l'instance → chemin où on le lit ici.
const vuParInstance = p => (isAbsolute(p) || /^[a-z]:[\\/]|^\\\\/i.test(p)) ? p : (/^[a-z]:|^\\\\/i.test(codeP) ? codeP + '\\' + p.replace(/\//g, '\\') : codeP.replace(/\/$/, '') + '/' + p);
const ici = p => { const l = versLogique(vuParInstance(p), table, profil.windows); return l ? versPhysique(l, table, { physique: true }) : vuParInstance(p); };
const logique = p => versLogique(vuParInstance(p), table, profil.windows);

const ETAT = racine('etat')?.physique || join(INST, 'data');
try { instanceJson = JSON.parse(readFileSync(join(ETAT, 'instance.json'), 'utf8')); } catch {}
const PROJETS = ici(conf.dossier_projets || 'data/projets');
const BASE = ici(conf.base || 'data/jacquard.db');
if (!existsSync(BASE)) { console.error(`base introuvable : ${BASE}`); process.exit(2); }

// ---------- Dossier d'export ----------
const d = new Date(); const pad = n => String(n).padStart(2, '0');
const NOM = opt.nom || `jacquard-export-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
const SORTIE = resolve(opt.sortie || join(INST, '..', 'jacquard-exports'));
const OUT = join(SORTIE, NOM);
if (existsSync(OUT)) { console.error(`existe déjà : ${OUT}`); process.exit(2); }
mkdirSync(OUT, { recursive: true });
const notes = [], exclus = [];
const git = (cwd, ...a) => spawnSync('git', ['-c', `safe.directory=*`, ...a], { cwd, encoding: 'utf8', maxBuffer: 1 << 26 });
const copier = (src, dst) => { mkdirSync(dirname(dst), { recursive: true }); copyFileSync(src, dst); };
const ecrireYaml = (f, o) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, YAML.stringify(o)); };

// Copie de base SQLite : API de sauvegarde, connexion en lecture seule.
async function sauverBase(src, dst, { purger = false } = {}) {
  mkdirSync(dirname(dst), { recursive: true });
  const s = new DatabaseSync(src, { readOnly: true });
  try { await backup(s, dst); } finally { s.close(); }
  const c = new DatabaseSync(dst);
  try {
    c.exec('PRAGMA journal_mode = DELETE');
    // Sessions de connexion : propres à une machine, jamais exportées (empreintes de cookies).
    if (purger) for (const t of ['sessions']) { try { const n = c.prepare(`DELETE FROM ${t}`).run().changes; if (n) notes.push(`${t} : ${n} ligne(s) retirée(s) de la copie`); } catch {} }
    c.exec('VACUUM');
  } finally { c.close(); }
}

// 1. Code : dépôt git entier en bundle + commit exact.
log('· code');
let commit = null, branche = null, modifies = 0;
{
  const h = git(INST, 'rev-parse', 'HEAD');
  if (h.status === 0) {
    commit = h.stdout.trim();
    branche = git(INST, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();
    modifies = git(INST, 'status', '--porcelain', '--untracked-files=no').stdout.split('\n').filter(Boolean).length;
    mkdirSync(join(OUT, 'code'), { recursive: true });
    const b = git(INST, 'bundle', 'create', join(OUT, 'code', 'jacquard.bundle'), 'HEAD', '--branches', '--tags');
    if (b.status !== 0) notes.push(`git bundle du code impossible : ${b.stderr.trim().slice(0, 200)}`);
    if (modifies) notes.push(`${modifies} fichier(s) du code modifiés sans commit sur la source (non inclus : seul le commit l'est)`);
  } else notes.push('le code source n\'est pas un dépôt git : code non inclus');
}

// 2. État (data/) : bases par sauvegarde, dépôts en bundle, le reste copié. Projets à part (point 4).
log('· état');
// dumps/ : copies de sauvegarde faites pendant le rangement (pas l'état vivant) ; exports/ : les exports eux-mêmes.
// conversations-recherche.db : index de recherche des conversations, reconstruit par la routine de capture.
const ETAT_IGNORES = /^(work|dumps|exports|jacquard-next\.tmp|wt-[^/]+|node_modules|tmp)(\/|$)|(^|\/)instance\.lock$|\.db-(wal|shm|journal)$|^conversations-recherche\.db$/;
const depots = [];
if (existsSync(ETAT)) {
  const projetsDansEtat = relative(ETAT, PROJETS);
  const dansProj = rel => projetsDansEtat && !projetsDansEtat.startsWith('..') && (rel === projetsDansEtat.split('\\').join('/') || rel.startsWith(projetsDansEtat.split('\\').join('/') + '/'));
  // Dépôts git au premier niveau de l'état (jacquard-next) : bundle seulement.
  for (const e of readdirSync(ETAT, { withFileTypes: true })) if (e.isDirectory() && existsSync(join(ETAT, e.name, '.git')) && !ETAT_IGNORES.test(e.name)) depots.push({ src: join(ETAT, e.name), rel: `etat/${e.name}` });
  const fichiers = listerFichiers(ETAT, { exclure: (rel, e) => ETAT_IGNORES.test(rel) || dansProj(rel) || (e.isDirectory() && depots.some(x => x.rel === `etat/${rel}`)) });
  for (const rel of fichiers) {
    const src = join(ETAT, rel);
    if (/\.db$/.test(rel)) {
      // Base orpheline (seulement -wal/-shm) déjà écartée ; une vraie base : sauvegarde.
      try { await sauverBase(src, join(OUT, 'etat', rel), { purger: resolve(src) === resolve(BASE) }); } catch (e) { notes.push(`base ${rel} non copiée : ${e.message}`); }
    } else copier(src, join(OUT, 'etat', rel));
  }
  for (const rel of readdirSync(ETAT)) if (ETAT_IGNORES.test(rel)) exclus.push(`etat/${rel}`);
}
if (!existsSync(join(OUT, 'etat', relative(ETAT, BASE).split('\\').join('/')))) {
  // La base est hors de l'état : on la met quand même dans etat/.
  await sauverBase(BASE, join(OUT, 'etat', basename(BASE)), { purger: true });
}

// 3. Config : tous les YAML du code (traduits en racines logiques) + local.yaml + la config EFFECTIVE (tous les chemins).
log('· config');
const versLog = s => { const l = versLogique(s, table, profil.windows); return l || s; };
const nonTraduits = new Set();
const trad = o => traduire(o, s => { const l = versLogique(s, table, profil.windows); if (!l && /^(\/|[a-z]:[\\/]|\\\\)/i.test(s) && s.length > 3) nonTraduits.add(s); return l || s; });
for (const rel of listerFichiers(join(INST, 'config'), { exclure: (r, e) => e.isDirectory() && r === 'machines' })) {
  if (!/\.ya?ml$/.test(rel) || rel === 'local.yaml') continue;
  ecrireYaml(join(OUT, 'config', rel), trad(lireYaml(join(INST, 'config', rel))));
}
if (existsSync(join(INST, 'config', 'local.yaml'))) ecrireYaml(join(OUT, 'config', 'local.yaml'), trad(LOCAL));
const CLES_CHEMINS = ['base', 'archive_locale', 'archive_nas', 'dossier_projets', 'dossier_central', 'profil', 'dossier_gmail', 'brut', 'suivi', 'journaux_garde', 'journal_serveur'];
// Chaque chemin de la config EFFECTIVE (jacquard.yaml + local.yaml) doit tomber dans une racine du profil : sinon
// l'instance lit ailleurs que ce que le profil décrit (ex. un partage réseau réel), et l'import l'y renverrait.
const effectif = {}, horsRacines = [];
const versLogiqueStrict = (k, p) => { if (p == null || p === '') return p; const l = logique(String(p)); if (!l) horsRacines.push(`${k} = ${p}`); return l || p; };
for (const k of CLES_CHEMINS) if (conf[k] != null) effectif[k] = Array.isArray(conf[k]) ? conf[k].map(p => versLogiqueStrict(k, p)) : versLogiqueStrict(k, conf[k]);
if (Array.isArray(conf.racines)) effectif.racines = conf.racines.map(r => ({ ...r, chemin: versLogiqueStrict(`racines.${r.nom}`, r.chemin) }));
if (horsRacines.length) { rmSync(OUT, { recursive: true, force: true }); console.error(`EXPORT REFUSÉ : chemins hors des racines du profil « ${profil.nom} » :
  ${horsRacines.join('\n  ')}
(mauvais --machine, ou --lire Racine=chemin manquant)`); process.exit(4); }
ecrireYaml(join(OUT, 'config', 'effectif.yaml'), { chemins: effectif, machine_source: profil.nom });

// 4. Projets : fichiers de travail + dépôts git en bundle (historique complet).
log('· projets');
if (existsSync(PROJETS)) {
  for (const e of readdirSync(PROJETS, { withFileTypes: true })) if (e.isDirectory() && existsSync(join(PROJETS, e.name, '.git'))) depots.push({ src: join(PROJETS, e.name), rel: `projets/${e.name}`, travail: true });
  for (const rel of listerFichiers(PROJETS, { exclure: (r, e) => e.isDirectory() && (e.name === '.git' || e.name === 'node_modules' || e.name === '.venv' || e.name === '__pycache__') })) copier(join(PROJETS, rel), join(OUT, 'projets', rel));
}
for (const dp of depots) {
  const f = join(OUT, 'depots', `${dp.rel.replace(/\//g, '__')}.bundle`);
  mkdirSync(dirname(f), { recursive: true });
  const b = git(dp.src, 'bundle', 'create', f, '--all');
  dp.bundle = relative(OUT, f).split('\\').join('/');
  dp.commit = git(dp.src, 'rev-parse', 'HEAD').stdout.trim() || null;
  dp.branche = git(dp.src, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim() || null;
  if (b.status !== 0) { notes.push(`bundle ${dp.rel} : ${b.stderr.trim().slice(0, 160)}`); dp.bundle = null; }
  delete dp.src;
}

// 5. Mémoire : la racine Suivi (profil, journal, décisions…) + les fichiers de profil donnés aux agents.
log('· mémoire');
const memoire = [];
const ajouterMemoire = (physique, log_) => {
  if (!existsSync(physique) || !statSync(physique).isFile()) return;
  const m = /^\{racine:([^}]+)\}\/?(.*)$/.exec(log_);
  const dst = join(OUT, 'memoire', m[1].replace(/\//g, '__'), m[2]);
  if (existsSync(dst)) return;
  copier(physique, dst);
  memoire.push({ logique: log_, fichier: relative(OUT, dst).split('\\').join('/') });
};
const suivi = racine('Suivi');
if (suivi && existsSync(suivi.physique)) {
  for (const rel of listerFichiers(suivi.physique, { exclure: (r, e) => (e.isDirectory() && /^(archive|\.versions|node_modules|\.git)$/.test(e.name)) })) {
    if (statSync(join(suivi.physique, rel)).size > 20 * 1024 * 1024) { notes.push(`mémoire : ${rel} > 20 Mo, non incluse`); continue; }
    ajouterMemoire(join(suivi.physique, rel), `{racine:Suivi}/${rel}`);
  }
}
for (const p of conf.profil || []) { const l = logique(p); if (l) ajouterMemoire(ici(p), l); else notes.push(`profil hors racines, non inclus : ${p}`); }

// 6. Skills et harnais (les skills de projet et les harnais.yaml sont déjà dans projets/).
log('· skills');
for (const rel of listerFichiers(join(INST, 'plugin', 'skills'))) copier(join(INST, 'plugin', 'skills', rel), join(OUT, 'skills', rel));

// 7. Brut (sur demande).
if (opt.brut) {
  log('· brut');
  const b = racine('Brut');
  if (b && existsSync(b.physique)) for (const rel of listerFichiers(b.physique)) copier(join(b.physique, rel), join(OUT, 'brut', rel));
  else notes.push('--avec-brut : racine Brut introuvable');
} else exclus.push('brut (option --avec-brut)');

// 8. Secrets : exclus par défaut ; sinon coffre chiffré (scrypt + AES-256-GCM), phrase demandée à l'exécution.
const SECRETS = [/^\.claude\/\.credentials\.json$/, /^\.claude\.json$/, /^\.codex\/auth\.json$/, /^\.codex\/config\.toml$/, /^\.gemini\/[^/]+\.json$/, /^\.jacquard\/(?!audit\/)/];
exclus.push('comptes/ (.claude, .codex, .gemini, .jacquard : connexions, jetons OAuth, clés)', '.env', 'sessions de connexion');
let coffre = null;
if (opt.secrets) {
  log('· secrets (coffre chiffré)');
  const comptes = racine('comptes')?.physique;
  const fichiers = {};
  if (comptes && existsSync(comptes)) for (const rel of listerFichiers(comptes, { exclure: (r, e) => e.isDirectory() && /^(\.cache|\.npm|node_modules|projects|sessions|shell-snapshots|todos|statsig|logs|\.local)$/.test(e.name) })) if (SECRETS.some(re => re.test(rel))) fichiers[`comptes/${rel}`] = readFileSync(join(comptes, rel));
  for (const env of ['deploy/nas/.env', '.env']) if (existsSync(join(INST, env))) fichiers[`code/${env}`] = readFileSync(join(INST, env));
  const phrase = await lirePhrase('Phrase de passe du coffre (12 caractères au moins) : ');
  if (process.stdin.isTTY) { const p2 = await lirePhrase('Encore une fois : '); if (p2 !== phrase) { console.error('les deux phrases diffèrent'); rmSync(OUT, { recursive: true, force: true }); process.exit(2); } }
  writeFileSync(join(OUT, 'secrets.chiffre'), chiffrer(emballer(fichiers), phrase));
  coffre = { fichier: 'secrets.chiffre', n: Object.keys(fichiers).length, liste: Object.keys(fichiers), chiffrement: 'scrypt(N=2^17,r=8,p=1) + AES-256-GCM' };
}

// 9. Scanner : aucun secret en clair, sinon l'export échoue (et le dossier est retiré : il n'existe que depuis cette commande).
log('· scanner de secrets');
const autorises = new Set(opt.autoriser && existsSync(opt.autoriser) ? readFileSync(opt.autoriser, 'utf8').split(/\s+/).filter(Boolean) : []);
const trouves = scannerSecrets(OUT, { ignorer: rel => rel === 'secrets.chiffre', autorises });
if (trouves.length) {
  const rap = join(SORTIE, `${NOM}-ECHEC-scanner.json`);
  writeFileSync(rap, JSON.stringify({ export: NOM, date: new Date().toISOString(), trouves }, null, 1));
  rmSync(OUT, { recursive: true, force: true });
  console.error(`EXPORT REFUSÉ : ${trouves.length} secret(s) en clair possible(s). Détail (sans les valeurs) : ${rap}`);
  for (const t of trouves.slice(0, 20)) console.error(`  ${t.fichier}:${t.ligne}  ${t.motif}  (${t.empreinte || ''})`);
  process.exit(3);
}

// 10. Compteurs et manifeste.
log('· manifeste');
const baseExport = join(OUT, 'etat', existsSync(join(OUT, 'etat', relative(ETAT, BASE).split('\\').join('/'))) ? relative(ETAT, BASE).split('\\').join('/') : basename(BASE));
const compteurs = compteursBase(baseExport, DatabaseSync);
let regles = 0; try { regles = JSON.parse(readFileSync(join(OUT, 'etat', 'regles-autorisees.json'), 'utf8')).length; } catch {}
compteurs.regles_autorisees = regles;
compteurs.memoire = empreinteMemoire([
  ...memoiresProjets(join(OUT, 'projets')),
  ...(conf.profil || []).map((p, i) => ({ p, i })).filter(({ p }) => existsSync(ici(p))).map(({ p, i }) => ({ chemin: `profil/${i}-${basename(String(p).replace(/\\/g, '/'))}`, sha256: sha256Fichier(ici(p)) })),
]);
compteurs.memoire_fichiers = memoire.length;
compteurs.projets_dossiers = existsSync(join(OUT, 'projets')) ? readdirSync(join(OUT, 'projets')).length : 0;
const fichiers = listerFichiers(OUT).map(rel => ({ chemin: rel, taille: statSync(join(OUT, rel)).size, sha256: sha256Fichier(join(OUT, rel)) }));
let version = null; try { version = JSON.parse(readFileSync(join(INST, 'package.json'), 'utf8')).version; } catch {}
const manifest = {
  format: FORMAT, application: 'jacquard', version, commit, branche,
  date: new Date().toISOString(),
  source: { machine: profil.nom, hote: hostname(), instance: instanceJson.id || null, racines: Object.fromEntries(table.map(r => [r.nom, r.chemin])) },
  options: { avec_brut: !!opt.brut, avec_secrets: !!opt.secrets },
  compteurs, depots, memoire, coffre,
  exclus, notes, chemins_non_traduits: [...nonTraduits].sort(),
  scanner: { motifs: 10, trouves: 0, ignores: ['secrets.chiffre (chiffré)', '*.bundle (compressés : historique git non scanné)', 'images, PDF, archives'] },
  fichiers,
};
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
writeFileSync(join(OUT, 'manifest.sha256'), sha256Fichier(join(OUT, 'manifest.json')) + '  manifest.json\n');
let tar = null;
if (opt.tar) {
  tar = `${OUT}.tar.gz`;
  const t = spawnSync('tar', ['-czf', tar, '-C', SORTIE, NOM], { encoding: 'utf8' });
  if (t.status !== 0) { notes.push(`tar : ${t.stderr}`); tar = null; }
}
const resume = { ok: true, dossier: OUT, tar, fichiers: fichiers.length, octets: fichiers.reduce((s, f) => s + f.taille, 0), compteurs: { ...compteurs, tables: undefined, memoire: { n: compteurs.memoire.n, sha256: compteurs.memoire.sha256 } }, notes };
if (opt.json) console.log(JSON.stringify(resume)); else { log(`Export prêt : ${OUT}`); log(`  ${resume.fichiers} fichiers, ${(resume.octets / 1e6).toFixed(1)} Mo ; projets ${compteurs.projets}, conversations ${compteurs.conversations}, messages ${compteurs.messages}, mémoire ${compteurs.memoire.n} fichier(s)`); for (const n of notes) log(`  note : ${n}`); }
