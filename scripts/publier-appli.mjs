#!/usr/bin/env node
// Publie une version de l'appli PC Jacquard (03/12, point 11) : version suivante dans package.json, construction
// (electron-builder : NSIS Windows + AppImage Linux), puis copie dans le dossier des installeurs du NAS avec
// latest.yml / latest-linux.yml (écrits EN DERNIER : une appli ne voit jamais une version à moitié copiée).
// L'appli installée la trouve ensuite d'elle-même (electron/maj-appli.cjs, route /api/appli/maj de server/appli-maj.mjs),
// MAIS seulement une fois le latest*.yml SIGNÉ par l’utilisateur sur son PC (la clé privée n'est jamais sur le NAS) :
//   node scripts/signer-appli.mjs --cle "%USERPROFILE%\.jacquard-signature\cle-privee.pem" --dossier <installeurs>
// Une publication efface l'ancienne signature : sans nouvelle signature, aucune appli ne se met à jour.
//
//   node scripts/publier-appli.mjs [--version X.Y.Z | --monter patch|minor|major] [--dossier <installeurs>]
//        [--plateformes win,linux] [--sans-build] [--essai]
//
// Sur le NAS (charge lourde) : sh scripts/publier-appli.sh [mêmes options] — construit dans le conteneur
// electronuserland/builder:wine via scripts/lourd.sh (un seul travail lourd à la fois).
//   --sans-build  publie les fichiers déjà présents dans dist/ (construits ailleurs) pour la version de package.json
//   --essai       calcule et affiche, n'écrit rien (ni package.json ni installeurs)
// Le changement de package.json n'est pas commité ici : c'est au fil de mise en service de le faire.
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync, renameSync, statSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { comparerVersions, ecrireLatest, sha512Fichier, FICHIERS_LATEST, SUFFIXE_SIGNATURE } = require('../electron/maj-format.cjs');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Version suivante : « 0.1.9 » + patch → « 0.1.10 ». */
export function versionSuivante(v, niveau = 'patch') {
  const m = String(v).match(/^(\d+)\.(\d+)\.(\d+)/); if (!m) throw new Error(`version illisible : ${v}`);
  let [a, b, c] = m.slice(1).map(Number);
  if (niveau === 'major') { a++; b = 0; c = 0; } else if (niveau === 'minor') { b++; c = 0; } else if (niveau === 'patch') c++; else throw new Error(`niveau : patch, minor ou major (pas ${niveau})`);
  return `${a}.${b}.${c}`;
}

/** Noms des fichiers produits par electron-builder (artifactName de package.json). */
export function nomsArtefacts(pkg, version) {
  const r = (gabarit, ext) => String(gabarit).replace(/\$\{version\}/g, version).replace(/\$\{ext\}/g, ext).replace(/\$\{productName\}/g, pkg.build?.productName || 'Jacquard');
  return { win32: r(pkg.build?.nsis?.artifactName || '${productName} Setup ${version}.${ext}', 'exe'), linux: r(pkg.build?.appImage?.artifactName || '${productName}-${version}.${ext}', 'AppImage') };
}

function dossierParDefaut() {
  return process.env.JACQUARD_INSTALLEURS || ['/volume1/@home/utilisateur/Projets/jacquard/installeurs', '/mnt/nas/Projets/jacquard/installeurs', '/volume1/@home/utilisateur/Projets/jacquard/installeurs', '/mnt/nas/Projets/jacquard/installeurs', '/installeurs'].find(d => existsSync(d)) || null;
}

/** Copie un fichier puis écrit son latest*.yml (copie à côté + renommage : jamais à moitié visible). */
export async function publierFichier({ source, dossier, nom, version, plateforme, maintenant = new Date() }) {
  const sha512 = await sha512Fichier(source), size = statSync(source).size;
  mkdirSync(dossier, { recursive: true });
  const cible = join(dossier, nom);
  copyFileSync(source, cible + '.copie'); renameSync(cible + '.copie', cible);
  if (await sha512Fichier(cible) !== sha512) throw new Error(`copie altérée : ${cible}`);
  const latest = join(dossier, FICHIERS_LATEST[plateforme]);
  rmSync(latest + SUFFIXE_SIGNATURE, { force: true }); // l'ancienne signature ne vaut pas pour le nouveau latest : à resigner
  writeFileSync(latest + '.copie', ecrireLatest({ version, path: nom, sha512, size, releaseDate: maintenant.toISOString() }));
  renameSync(latest + '.copie', latest);
  return { plateforme, fichier: cible, latest, sha512, size };
}

const construireParDefaut = (args, racine) => spawnSync('npx', args, { cwd: racine, stdio: 'inherit', shell: process.platform === 'win32' });

/** Publication complète. racine / construire / log remplaçables pour les tests (aucune construction réelle). */
export async function principal(argv, { racine = ROOT, construire = construireParDefaut, log = console.log } = {}) {
  const a = {}; for (let i = 0; i < argv.length; i++) { const k = argv[i]; if (!k.startsWith('--')) continue; const n = argv[i + 1]; if (n && !n.startsWith('--')) { a[k.slice(2)] = n; i++; } else a[k.slice(2)] = true; }
  const fPkg = join(racine, 'package.json'), brut = readFileSync(fPkg, 'utf8'), pkg = JSON.parse(brut);
  const plateformes = String(a.plateformes || 'win,linux').split(',').map(x => ({ win: 'win32', windows: 'win32', win32: 'win32', linux: 'linux' }[x.trim()])).filter(Boolean);
  if (!plateformes.length) throw new Error('--plateformes : win, linux');
  const dossier = a.dossier || dossierParDefaut();
  if (!dossier) throw new Error('dossier des installeurs introuvable : --dossier <chemin> ou JACQUARD_INSTALLEURS');
  const version = a['sans-build'] ? pkg.version : (typeof a.version === 'string' ? a.version : versionSuivante(pkg.version, a.monter || 'patch'));
  if (!a['sans-build'] && comparerVersions(version, pkg.version) !== 1) throw new Error(`la version ${version} n'est pas plus récente que ${pkg.version}`);
  const noms = nomsArtefacts(pkg, version);
  const avecDeb = plateformes.includes('linux') && [].concat(pkg.build?.linux?.target || []).some(t => (t?.target || t) === 'deb');
  const nomDeb = String(pkg.build?.deb?.artifactName || '${productName}_${version}_amd64.${ext}').replace(/\$\{version\}/g, version).replace(/\$\{ext\}/g, 'deb').replace(/\$\{productName\}/g, pkg.build?.productName || 'Jacquard');
  log(JSON.stringify({ etape: 'plan', version_avant: pkg.version, version, plateformes, dossier, fichiers: plateformes.map(p => noms[p]) }));
  if (a.essai) return { essai: true, version };
  const sources = Object.fromEntries(plateformes.map(p => [p, join(racine, pkg.build?.directories?.output || 'dist', noms[p])]));
  const sortie = [];
  try {
    if (!a['sans-build']) {
      const avecVersion = brut.replace(/("version":\s*")[^"]+(")/, `$1${version}$2`);
      // Adresse du serveur (08/12) : injectée seulement dans NOTRE construction privée (--url-bureau), jamais gardée dans
      // le package.json du dépôt ; l'appli d'un PC sans code local la lit en repli (electron/adresse-serveur.cjs).
      const urlBureau = typeof a['url-bureau'] === 'string' ? a['url-bureau'].trim() : '';
      if (urlBureau && !/^https?:\/\/[^\s/]+/.test(urlBureau)) throw new Error(`--url-bureau invalide : ${urlBureau}`);
      writeFileSync(fPkg, urlBureau ? JSON.stringify({ ...JSON.parse(avecVersion), urlBureau }, null, 2) + '\n' : avecVersion);
      if (urlBureau) log('[publier-appli] adresse du serveur injectée dans cette construction (package.json remis ensuite sans elle)');
      const args = ['electron-builder', ...(plateformes.includes('win32') ? ['--win', 'nsis'] : []), ...(plateformes.includes('linux') ? ['--linux', 'AppImage', ...(avecDeb ? ['deb'] : [])] : []), '--publish', 'never'];
      const r = construire(args, racine);
      if (urlBureau) writeFileSync(fPkg, avecVersion);
      if (r.status !== 0) throw new Error(`construction en échec (code ${r.status})`);
    }
    // Tous les fichiers construits vérifiés AVANT la moindre copie : jamais une plateforme publiée sans l'autre.
    for (const p of plateformes) if (!existsSync(sources[p])) throw new Error(`fichier construit introuvable : ${sources[p]}`);
    for (const p of plateformes) sortie.push(await publierFichier({ source: sources[p], dossier, nom: noms[p], version, plateforme: p }));
    // Paquet .deb (08/12) : en plus de l'AppImage quand package.json le demande ; simple copie (pas de mise à jour auto).
    if (avecDeb) {
      const deb = join(racine, pkg.build?.directories?.output || 'dist', nomDeb);
      if (existsSync(deb)) { copyFileSync(deb, join(dossier, nomDeb)); log(`[publier-appli] paquet .deb copié : ${nomDeb}`); }
      else log(`[publier-appli] paquet .deb introuvable (${nomDeb}) : AppImage seule`);
    }
  } catch (e) {
    // Construction ou publication ratée : package.json remis à sa version d'avant (une copie partielle n'est pas signée,
    // donc jamais installée ; la prochaine publication reprend la même version).
    if (!a['sans-build']) { writeFileSync(fPkg, brut); e.message += ` — package.json remis à ${pkg.version}`; }
    throw e;
  }
  log(JSON.stringify({ etape: 'publie', version, sortie: sortie.map(s => ({ plateforme: s.plateforme, fichier: s.fichier, size: s.size, sha512: s.sha512.slice(0, 16) + '…' })) }));
  log(`[publier-appli] À SIGNER sur le PC de l’utilisateur (sans signature, aucune appli ne se met à jour) :
  node scripts/signer-appli.mjs --cle "%USERPROFILE%\\.jacquard-signature\\cle-privee.pem" --dossier <dossier des installeurs>`);
  return { version, sortie };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  principal(process.argv.slice(2)).catch(e => { console.error(`[publier-appli] ${e.message}`); process.exit(1); });
}
