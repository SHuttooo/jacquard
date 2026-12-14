#!/usr/bin/env node
// Importer un export Jacquard (axe A13) dans un dossier cible, pour une machine donnée.
//
//   node scripts/importer.mjs <dossier d'export> --machine pc-essai|pc|nas --cible <dossier>
//        [--code <dépôt git local>[@<branche>]] [--port 8445] [--avec-secrets] [--json]
//
// 1. vérifie le manifeste et l'empreinte sha256 de CHAQUE fichier ; 2. restaure (code depuis le bundle ou --code,
// état, projets et leurs dépôts, mémoire à sa place selon le profil de machine, config traduite) ; 3. nouvelle identité
// d'instance, routines et messagerie DÉSACTIVÉES ; 4. rapport de contrôle (mêmes nombres, mêmes empreintes).
// N'écrase jamais rien : la cible doit être vide ou absente.
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync, readdirSync, statSync, realpathSync, lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve, dirname, basename, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { hostname, tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import YAML from 'yaml';
import { lireProfil, tableRacines, versPhysique, traduire, listerFichiers, sha256Fichier, dechiffrer, deballer, lirePhrase, compteursBase, empreinteMemoire, memoiresProjets, FORMAT } from '../server/portabilite.mjs';

const OUTIL = resolve(fileURLToPath(import.meta.url), '..', '..');
const args = process.argv.slice(2);
const opt = { port: 8445 };
for (let i = 0; i < args.length; i++) {
  const a = args[i], v = () => args[++i];
  if (a === '--machine') opt.machine = v();
  else if (a === '--cible') opt.cible = v();
  else if (a === '--code') opt.code = v();
  else if (a === '--port') opt.port = Number(v());
  else if (a === '--avec-secrets') opt.secrets = true;
  else if (a === '--json') opt.json = true;
  else if (!a.startsWith('--') && !opt.dossier) opt.dossier = a;
  else { console.error(`option inconnue : ${a}`); process.exit(64); }
}
if (!opt.dossier || !opt.machine || !opt.cible) { console.error('usage : importer.mjs <export> --machine <profil> --cible <dossier> [--code <dépôt>[@branche]] [--port 8445]'); process.exit(64); }
const log = (...m) => { if (!opt.json) console.log(...m); };
const EXP = resolve(opt.dossier);
const CIBLE = resolve(opt.cible);
const echec = (msg, code = 2) => { console.error(`IMPORT REFUSÉ : ${msg}`); process.exit(code); };
const git = (cwd, ...a) => { const r = spawnSync('git', ['-c', 'safe.directory=*', '-c', 'core.autocrlf=false', ...a], { cwd, encoding: 'utf8', maxBuffer: 1 << 26 }); return { ...r, stdout: r.stdout || '', stderr: r.stderr || String(r.error?.message || '') }; };
const copier = (src, dst) => { mkdirSync(dirname(dst), { recursive: true }); copyFileSync(src, dst); };
const dans = (base, chemin) => { const r = relative(base, chemin); return r === '' || (!isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep)); };
function cheminManifeste(rel) {
  if (typeof rel !== 'string' || /[\\:\0]/.test(rel) || rel.split('/').some(s => !s || s === '.' || s === '..') || !dans(EXP, resolve(EXP, rel))) echec('chemin du manifeste non confiné');
  return join(EXP, rel);
}

// ---------- 1. Vérification ----------
log('· vérification du manifeste');
if (!existsSync(join(EXP, 'manifest.json'))) echec('manifest.json absent');
const manifest = JSON.parse(readFileSync(join(EXP, 'manifest.json'), 'utf8'));
if (manifest.application !== 'jacquard' || manifest.format !== FORMAT) echec(`format inconnu (${manifest.application} v${manifest.format})`);
if (existsSync(join(EXP, 'manifest.sha256'))) { const att = readFileSync(join(EXP, 'manifest.sha256'), 'utf8').split(/\s+/)[0]; if (att !== sha256Fichier(join(EXP, 'manifest.json'))) echec('manifest.json modifié (empreinte différente)'); }
const abimes = [];
for (const f of manifest.fichiers) {
  const p = cheminManifeste(f.chemin);
  if (!existsSync(p)) abimes.push(`${f.chemin} : absent`);
  else if (!dans(realpathSync(EXP), realpathSync(p))) echec('fichier du manifeste hors du dossier exporté');
  else if (statSync(p).size !== f.taille || sha256Fichier(p) !== f.sha256) abimes.push(`${f.chemin} : empreinte différente`);
}
const attendus = new Set([...manifest.fichiers.map(f => f.chemin), 'manifest.json', 'manifest.sha256']);
const enTrop = listerFichiers(EXP).filter(r => !attendus.has(r));
if (abimes.length) echec(`${abimes.length} fichier(s) abîmé(s) : ${abimes.slice(0, 5).join(' ; ')}`);
log(`  ${manifest.fichiers.length} fichiers vérifiés (sha256)${enTrop.length ? ` ; ${enTrop.length} fichier(s) en trop ignoré(s)` : ''}`);

// ---------- 2. Cible ----------
if (existsSync(CIBLE) && readdirSync(CIBLE).length) echec(`la cible n'est pas vide : ${CIBLE} (je n'écrase rien)`);
const profil = lireProfil(OUTIL, opt.machine, { cible: CIBLE });
const table = tableRacines(profil, { existe: () => false }); // première adresse de chaque racine
const ou = l => versPhysique(l, table);

// Code : --code <dépôt>[@branche] (ex. une branche plus récente) ou le bundle de l'export au commit exact.
log('· code');
mkdirSync(dirname(CIBLE), { recursive: true });
let codeSource;
if (opt.code) {
  const [depot, br] = opt.code.split(/@(?=[^@\\/:]+$)/);
  const c = git(dirname(CIBLE), 'clone', '--quiet', ...(br ? ['--branch', br] : []), resolve(depot), CIBLE);
  if (c.status !== 0) echec(`git clone ${opt.code} : ${c.stderr.trim()}`);
  codeSource = `${depot}${br ? '@' + br : ''}`;
} else {
  if (!existsSync(join(EXP, 'code', 'jacquard.bundle'))) echec('pas de code dans l\'export : donne --code <dépôt>');
  const c = git(dirname(CIBLE), 'clone', '--quiet', join(EXP, 'code', 'jacquard.bundle'), CIBLE);
  if (c.status !== 0) echec(`git clone du bundle : ${c.stderr.trim()}`);
  if (manifest.commit) git(CIBLE, 'checkout', '--quiet', manifest.commit);
  codeSource = `bundle @ ${manifest.commit}`;
}
const commitCible = git(CIBLE, 'rev-parse', 'HEAD').stdout.trim();
const ETAT = ou('{racine:etat}');

// Config effective traduite pour la destination.
const effectif = YAML.parse(readFileSync(join(EXP, 'config', 'effectif.yaml'), 'utf8')) || {};
const C = effectif.chemins || {};
const dest = v => (typeof v === 'string' && v.startsWith('{racine:')) ? ou(v) : v;
const PROJETS = C.dossier_projets ? (String(C.dossier_projets).startsWith('{racine:') ? dest(C.dossier_projets) : join(CIBLE, C.dossier_projets)) : join(ETAT, 'projets');

// ---------- 3. État ----------
log('· état');
const fichiers = manifest.fichiers.map(f => f.chemin);
for (const rel of fichiers.filter(r => r.startsWith('etat/'))) copier(join(EXP, rel), join(ETAT, rel.slice(5)));

// ---------- 4. Projets et dépôts ----------
log('· projets');
for (const dp of manifest.depots || []) {
  if (!dp.bundle) continue;
  const lieu = dp.rel.startsWith('projets/') ? join(PROJETS, dp.rel.slice(8)) : join(ETAT, dp.rel.replace(/^etat\//, ''));
  mkdirSync(dirname(lieu), { recursive: true });
  const c = git(dirname(lieu), 'clone', '--quiet', join(EXP, dp.bundle), lieu);
  if (c.status !== 0) { console.error(`  dépôt ${dp.rel} : ${c.stderr.trim()}`); continue; }
  if (dp.branche && dp.branche !== 'HEAD') git(lieu, 'checkout', '--quiet', dp.branche);
}
for (const rel of fichiers.filter(r => r.startsWith('projets/'))) copier(join(EXP, rel), join(PROJETS, rel.slice(8))); // fichiers de travail par-dessus

// ---------- 5. Mémoire : à sa place selon le profil ----------
log('· mémoire');
for (const m of manifest.memoire || []) copier(join(EXP, m.fichier), ou(m.logique));

// ---------- 6. Skills, Brut ----------
// Avec --code, une skill identique au commit source appartient à l'ancienne
// version : conserver celle du nouveau code, y compris si elle y a été retirée.
// Seules les skills ajoutées/modifiées localement sont superposées.
const skills = fichiers.filter(r => r.startsWith('skills/'));
function skillsLocales() {
  if (!opt.code || !manifest.commit || !skills.length) return skills;
  if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(manifest.commit) || !fichiers.includes('code/jacquard.bundle')) throw new Error('provenance des skills source absente ou invalide');
  const tmp = mkdtempSync(join(tmpdir(), 'jacquard-skills-source-'));
  try {
    const depot = join(tmp, 'source.git');
    const clone = git(tmp, 'clone', '--bare', '--quiet', join(EXP, 'code/jacquard.bundle'), depot);
    if (clone.status !== 0) throw new Error('bundle source illisible pour comparer les skills');
    return skills.filter(rel => {
      const nom = 'plugin/skills/' + rel.slice(7);
      const suivi = git(depot, '--literal-pathspecs', 'ls-tree', '--full-tree', manifest.commit, '--', nom);
      if (suivi.status !== 0) throw new Error('commit source illisible pour comparer les skills');
      if (!suivi.stdout.trim()) return true;
      const blob = spawnSync('git', ['-C', depot, 'show', '--no-textconv', `${manifest.commit}:${nom}`], { maxBuffer: 1 << 26, windowsHide: true });
      if (blob.status !== 0) throw new Error('skill source illisible dans le bundle');
      return createHash('sha256').update(blob.stdout).digest('hex') !== sha256Fichier(join(EXP, rel));
    });
  } finally {
    if (dirname(tmp) !== resolve(tmpdir()) || !basename(tmp).startsWith('jacquard-skills-source-')) throw new Error('dossier temporaire de comparaison non confiné');
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
function destinationSkill(rel) {
  const dst = resolve(CIBLE, 'plugin', 'skills', rel.slice(7));
  if (!dans(resolve(CIBLE, 'plugin', 'skills'), dst)) echec('skill hors du dossier cible');
  // Le nouveau code peut lui-même contenir un lien : ne jamais le suivre pour
  // écrire hors de la copie, même si le chemin lexical reste dans plugin/skills.
  let courant = CIBLE;
  for (const segment of relative(CIBLE, dst).split(sep)) {
    courant = join(courant, segment);
    try { if (lstatSync(courant).isSymbolicLink()) echec('lien symbolique interdit pour restaurer une skill'); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  return dst;
}
let aRestaurer;
try { aRestaurer = skillsLocales(); } catch (e) { echec(e.message); }
for (const rel of aRestaurer) copier(cheminManifeste(rel), destinationSkill(rel));
for (const rel of fichiers.filter(r => r.startsWith('brut/'))) copier(join(EXP, rel), join(ou('{racine:Brut}'), rel.slice(5)));

// ---------- 7. Config locale de la machine ----------
log('· config');
let localSrc = {};
try { localSrc = YAML.parse(readFileSync(join(EXP, 'config', 'local.yaml'), 'utf8')) || {}; } catch {}
const local = traduire(localSrc, s => s.startsWith('{racine:') ? ou(s) : s);
local.machine = profil.nom;
local.jacquard = { ...(local.jacquard || {}) };
for (const [k, v] of Object.entries(C)) local.jacquard[k] = k === 'racines' ? v.map(r => ({ ...r, chemin: dest(r.chemin) })) : Array.isArray(v) ? v.map(dest) : (String(v).startsWith('{racine:') ? dest(v) : v);
// Garde-fou : la config RÉSULTANTE (jacquard.yaml du code + local.yaml écrit ici) ne doit pointer QUE dans les racines de
// la destination. Sinon une valeur par défaut du code (ex. \\nas\… dans jacquard.yaml) ferait écrire
// l'instance importée dans les vraies données.
{
  const base = YAML.parse(readFileSync(join(CIBLE, 'config', 'jacquard.yaml'), 'utf8')) || {};
  const fin = { ...base, ...local.jacquard };
  const abs_ = p => /^(\/|[a-z]:[\\/]|\\\\)/i.test(String(p));
  const n = p => String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const dansRacine = p => !abs_(p) || table.some(r => n(p) === n(r.chemin) || n(p).startsWith(n(r.chemin) + '/'));
  const fautifs = [];
  for (const k of ['base', 'archive_locale', 'archive_nas', 'dossier_projets', 'dossier_central', 'dossier_gmail', 'brut', 'suivi', 'journaux_garde', 'journal_serveur']) if (fin[k] && !dansRacine(fin[k])) fautifs.push(`${k} = ${fin[k]}`);
  for (const p of fin.profil || []) if (!dansRacine(p)) fautifs.push(`profil = ${p}`);
  for (const r of fin.racines || []) if (r?.chemin && !dansRacine(r.chemin)) fautifs.push(`racines.${r.nom} = ${r.chemin}`);
  if (fautifs.length) echec(`la config de l'instance importée sortirait des racines de « ${profil.nom} » :
  ${fautifs.join('\n  ')}`);
}
local.jacquard.port = opt.port;
if (profil.windows) { local.jacquard.hote = '127.0.0.1'; delete local.jacquard.hotes_autorises; delete local.url_bureau; }
// Chemins enregistrés en base sur la machine source → racines de la destination (traduction à l'exécution, contexte.mjs).
const chemins = {};
// Une valeur restée en chemin de la SOURCE (ex. « \\drive…\donnees → /mnt/nas » écrit pour le NAS) est
// re-pointée vers la racine correspondante de la destination.
const srcRacines = Object.entries(manifest.source?.racines || {}).sort((a, b) => b[1].length - a[1].length);
const reDest = v => { for (const [nom, src] of srcRacines) { const r = table.find(x => x.nom === nom); if (r && (v === src || String(v).startsWith(src + '/'))) return versPhysique(`{racine:${nom}}${String(v).slice(src.length)}`, table); } return v; };
for (const [k, v] of Object.entries(local.jacquard.chemins || {})) {
  const d = reDest(v);
  if (d !== v) { chemins[k] = d; continue; }
  // Valeur parente de plusieurs racines (ex. /mnt/nas) : une entrée par racine en dessous.
  const sep = /^[a-z]:|^\\\\/i.test(k) ? '\\' : '/';
  const enDessous = srcRacines.filter(([, src]) => src.startsWith(String(v).replace(/\/$/, '') + '/'));
  if (enDessous.length) for (const [nom, src] of enDessous) chemins[k + src.slice(String(v).replace(/\/$/, '').length).replace(/\//g, sep)] = table.find(x => x.nom === nom)?.chemin ?? src;
  else chemins[k] = v;
}
for (const [nom, src] of Object.entries(manifest.source?.racines || {})) { const r = table.find(x => x.nom === nom); if (r && src !== r.chemin) chemins[src] = r.chemin; }
local.jacquard.chemins = chemins;
// Fournisseurs vus depuis le NAS (IP Tailscale du PC) : sur le PC, on revient aux adresses de fournisseurs.yaml.
if (profil.windows && local.fournisseurs) for (const f of Object.values(local.fournisseurs)) if (f && typeof f === 'object') delete f.url;
mkdirSync(join(CIBLE, 'config'), { recursive: true });
writeFileSync(join(CIBLE, 'config', 'local.yaml'), `# Écrit par scripts/importer.mjs (${new Date().toISOString()}) depuis ${basename(EXP)} pour la machine « ${profil.nom} ».\n` + YAML.stringify(local));

// ---------- 8. Nouvelle identité d'instance, routines et messagerie désactivées ----------
const instance = {
  id: randomUUID(), machine: profil.nom, hote: hostname(), cree_le: new Date().toISOString(),
  importe_de: { instance: manifest.source?.instance || null, machine: manifest.source?.machine || null, hote: manifest.source?.hote || null, export: basename(EXP), date_export: manifest.date, commit: manifest.commit },
  fonctions: { routines: false, messagerie: false },
  jeton_controle: randomBytes(24).toString('hex'),
};
mkdirSync(ETAT, { recursive: true });
writeFileSync(join(ETAT, 'instance.json'), JSON.stringify(instance, null, 1));

// ---------- 9. Secrets (coffre) ----------
let secrets = 'non inclus dans l\'export : reconnecter Claude / Codex / Gmail sur cette machine';
if (manifest.coffre) {
  if (!opt.secrets) secrets = 'coffre présent mais non ouvert (relancer avec --avec-secrets)';
  else {
    const phrase = await lirePhrase('Phrase de passe du coffre : ');
    const f = deballer(dechiffrer(readFileSync(join(EXP, manifest.coffre.fichier)), phrase));
    for (const [rel, buf] of Object.entries(f)) {
      const dst = rel.startsWith('comptes/') ? join(ou('{racine:comptes}'), rel.slice(8)) : join(CIBLE, rel.replace(/^code\//, ''));
      mkdirSync(dirname(dst), { recursive: true }); writeFileSync(dst, buf, { mode: 0o600 });
    }
    secrets = `${Object.keys(f).length} fichier(s) restauré(s) depuis le coffre`;
  }
}

// ---------- 10. Contrôle ----------
log('· contrôle');
const nomBase = basename(String(C.base || 'jacquard.db').replace(/\\/g, '/'));
const baseDest = String(C.base || '').startsWith('{racine:') ? dest(C.base) : join(ETAT, nomBase);
const apres = compteursBase(baseDest, DatabaseSync);
const avant = manifest.compteurs;
const profilDest = (local.jacquard.profil || []).map((p, i) => ({ chemin: `profil/${i}-${basename(String(p).replace(/\\/g, '/'))}`, f: p })).filter(x => existsSync(x.f)).map(x => ({ chemin: x.chemin, sha256: sha256Fichier(x.f) }));
const memApres = empreinteMemoire([...memoiresProjets(PROJETS), ...profilDest]);
const memFichiers = (manifest.memoire || []).map(m => ({ logique: m.logique, ok: existsSync(ou(m.logique)) && sha256Fichier(ou(m.logique)) === manifest.fichiers.find(f => f.chemin === m.fichier)?.sha256 }));
const ecarts = [];
for (const k of ['projets', 'conversations', 'messages', 'taches']) if (avant[k] !== apres[k]) ecarts.push(`${k} : ${avant[k]} → ${apres[k]}`);
for (const [t, n] of Object.entries(avant.tables || {})) if (apres.tables[t] !== n) ecarts.push(`table ${t} : ${n} → ${apres.tables[t]}`);
if (avant.memoire?.sha256 !== memApres.sha256) ecarts.push(`empreinte mémoire : ${avant.memoire?.sha256?.slice(0, 12)} → ${memApres.sha256.slice(0, 12)}`);
const memKo = memFichiers.filter(m => !m.ok);
if (memKo.length) ecarts.push(`${memKo.length} fichier(s) de mémoire différents : ${memKo.slice(0, 3).map(m => m.logique).join(', ')}`);
const nbProj = existsSync(PROJETS) ? readdirSync(PROJETS).length : 0;
if ((avant.projets_dossiers ?? nbProj) !== nbProj) ecarts.push(`dossiers de projets : ${avant.projets_dossiers} → ${nbProj}`);
const rapport = {
  ok: ecarts.length === 0, date: new Date().toISOString(), export: EXP, cible: CIBLE, machine: profil.nom, code: { source: codeSource, commit: commitCible },
  instance: { id: instance.id, fonctions: instance.fonctions, importe_de: instance.importe_de },
  compteurs: { avant: { projets: avant.projets, conversations: avant.conversations, messages: avant.messages, taches: avant.taches, memoire: avant.memoire?.sha256 }, apres: { projets: apres.projets, conversations: apres.conversations, messages: apres.messages, taches: apres.taches, memoire: memApres.sha256 } },
  memoire_fichiers: { n: memFichiers.length, identiques: memFichiers.length - memKo.length },
  dossiers_projets: nbProj, secrets, ecarts, port: opt.port,
};
writeFileSync(join(CIBLE, 'rapport-import.json'), JSON.stringify(rapport, null, 1));
if (opt.json) console.log(JSON.stringify(rapport));
else {
  log(`${rapport.ok ? 'Import réussi' : 'IMPORT AVEC ÉCARTS'} : ${CIBLE}`);
  log(`  projets ${apres.projets}/${avant.projets}, conversations ${apres.conversations}/${avant.conversations}, messages ${apres.messages}/${avant.messages}, mémoire ${memFichiers.length - memKo.length}/${memFichiers.length} fichier(s) identiques`);
  log(`  instance ${instance.id} (${profil.nom}) : routines et messagerie DÉSACTIVÉES ; secrets : ${secrets}`);
  for (const e of ecarts) log(`  écart : ${e}`);
}
process.exit(rapport.ok ? 0 : 1);
