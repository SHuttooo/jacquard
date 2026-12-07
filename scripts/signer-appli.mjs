#!/usr/bin/env node
// Signature des mises à jour de l'appli PC Jacquard (03/12, audit A1). À lancer par l’utilisateur SUR SON PC : la clé privée
// n'est jamais sur le NAS ni dans le dépôt. L'appli refuse toute mise à jour dont le latest*.yml n'est pas signé par
// cette clé (vérifiée avec la clé publique embarquée : electron/maj-cle-publique.cjs).
//
// Une seule fois, créer la paire de clés (refuse d'écraser une clé existante) :
//   node scripts/signer-appli.mjs --creer-cle "%USERPROFILE%\.jacquard-signature\cle-privee.pem"
//   → écrit la clé privée (et cle-publique.pem à côté), affiche la clé publique à coller dans electron/maj-cle-publique.cjs.
//
// À chaque publication (après scripts/publier-appli.mjs / .sh) :
//   node scripts/signer-appli.mjs --cle "%USERPROFILE%\.jacquard-signature\cle-privee.pem" --dossier <dossier des installeurs>
//        [--plateformes win,linux]
//   Pour chaque latest*.yml du dossier : relit l'installeur nommé, contrôle sa taille et son sha512, contrôle que la clé
//   privée correspond à la clé publique embarquée, puis écrit <latest*.yml>.sig (signature Ed25519, base64).
//   Relisez la version et l'empreinte affichées : signer, c'est garantir que cet installeur vient de vous.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync, createPrivateKey, createPublicKey } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { lireLatest, sha512Fichier, FICHIERS_LATEST, SUFFIXE_SIGNATURE, signerLatest, verifierSignature, lireClePublique } = require('../electron/maj-format.cjs');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Chemin de clé privée refusé : dans le dépôt, sur un partage réseau ou un chemin du NAS. Rend la raison ou null. */
export function cheminCleRefuse(chemin, racine = ROOT) {
  const c = resolve(String(chemin || ''));
  const norm = c.replace(/\\/g, '/');
  if (!chemin) return 'chemin de la clé manquant';
  if ((c + sep).toLowerCase().startsWith((resolve(racine) + sep).toLowerCase())) return 'la clé privée ne va jamais dans le dépôt Jacquard';
  if (/^\/\/|^\\\\/.test(String(chemin)) || /^\/\//.test(norm)) return 'la clé privée ne va jamais sur un partage réseau';
  if (/^\/(mnt|volume\d*|app|data)(\/|$)|\/Projets\/jacquard(\/|$)/i.test(norm)) return 'la clé privée ne va jamais sur le NAS';
  return null;
}

/** Crée la paire Ed25519 (jamais d'écrasement). Rend { prive, publique, pemPublique }. */
export function creerCle(chemin, { racine = ROOT } = {}) {
  const refus = cheminCleRefuse(chemin, racine); if (refus) throw new Error(refus);
  if (existsSync(chemin)) throw new Error(`clé déjà présente, rien n'est écrasé : ${chemin}`);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  mkdirSync(dirname(resolve(chemin)), { recursive: true });
  writeFileSync(chemin, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
  const pemPublique = publicKey.export({ type: 'spki', format: 'pem' });
  const publique = join(dirname(resolve(chemin)), 'cle-publique.pem');
  writeFileSync(publique, pemPublique);
  return { prive: resolve(chemin), publique, pemPublique };
}

/** Clé publique PEM correspondant à une clé privée PEM. */
const publiqueDe = pemPrive => createPublicKey(createPrivateKey(pemPrive)).export({ type: 'spki', format: 'pem' });
const memeCle = (a, b) => { const x = lireClePublique(a), y = lireClePublique(b); return !!x && !!y && x.export({ type: 'spki', format: 'der' }).equals(y.export({ type: 'spki', format: 'der' })); };

/**
 * Signe les latest*.yml d'un dossier. o = { dossier, clePrivee (PEM), clePubliqueAppli (PEM ou null), plateformes }.
 * Rend [{ plateforme, latest, version, fichier, size, sha512, signature }]. Lève une erreur sans rien écrire au moindre écart.
 */
export async function signerDossier({ dossier, clePrivee, clePubliqueAppli, plateformes = ['win32', 'linux'] }) {
  const pub = publiqueDe(clePrivee);
  if (!clePubliqueAppli) throw new Error('aucune clé publique dans electron/maj-cle-publique.cjs : collez-y d’abord la clé publique (sinon l’appli ne vérifie rien et reste sans mise à jour)');
  if (!memeCle(pub, clePubliqueAppli)) throw new Error('la clé privée ne correspond pas à la clé publique de l’appli (electron/maj-cle-publique.cjs) : rien n’est signé');
  const plan = [];
  for (const p of plateformes) {
    const nom = FICHIERS_LATEST[p]; if (!nom) throw new Error(`plateforme inconnue : ${p}`);
    const fLatest = join(dossier, nom);
    if (!existsSync(fLatest)) continue;
    const texte = readFileSync(fLatest);
    const info = lireLatest(texte.toString('utf8'));
    if (!info) throw new Error(`${nom} illisible : rien n'est signé`);
    if (!info.size) throw new Error(`${nom} : taille absente : rien n'est signé`);
    const fichier = join(dossier, info.path);
    if (!existsSync(fichier)) throw new Error(`${nom} : installeur ${info.path} absent du dossier : rien n'est signé`);
    const size = statSync(fichier).size, sha512 = await sha512Fichier(fichier);
    if (size !== info.size || sha512 !== info.sha512) throw new Error(`${nom} : l'installeur ${info.path} ne correspond pas (taille ${size}/${info.size}, sha512 ${sha512 === info.sha512 ? 'conforme' : 'différent'}) : rien n'est signé`);
    const signature = signerLatest(nom, texte, clePrivee);
    if (!verifierSignature(nom, texte, signature, clePubliqueAppli).ok) throw new Error(`${nom} : signature non vérifiable : rien n'est signé`);
    plan.push({ plateforme: p, latest: fLatest, version: info.version, fichier: info.path, size, sha512, signature });
  }
  if (!plan.length) throw new Error(`aucun latest.yml / latest-linux.yml dans ${dossier}`);
  for (const s of plan) { writeFileSync(s.latest + SUFFIXE_SIGNATURE + '.copie', s.signature + '\n'); renameSync(s.latest + SUFFIXE_SIGNATURE + '.copie', s.latest + SUFFIXE_SIGNATURE); }
  return plan;
}

function clePubliqueAppli() {
  try { return require('../electron/maj-cle-publique.cjs').CLE_PUBLIQUE || null; } catch { return null; }
}

async function principal(argv) {
  const a = {}; for (let i = 0; i < argv.length; i++) { const k = argv[i]; if (!k.startsWith('--')) continue; const n = argv[i + 1]; if (n && !n.startsWith('--')) { a[k.slice(2)] = n; i++; } else a[k.slice(2)] = true; }
  const expand = s => String(s).replace(/%([^%]+)%/g, (_, k) => process.env[k] ?? `%${k}%`);
  if (typeof a['creer-cle'] === 'string') {
    const r = creerCle(expand(a['creer-cle']));
    console.log(`Clé privée écrite : ${r.prive} (à garder sur ce PC, jamais sur le NAS ni dans le dépôt ; sauvegarde dans Vaultwarden conseillée)`);
    console.log(`Clé publique écrite : ${r.publique}`);
    console.log(`\nÀ coller dans electron/maj-cle-publique.cjs (const CLE_PUBLIQUE = \`…\`;) :\n\n${r.pemPublique}`);
    return;
  }
  if (typeof a.cle !== 'string' || typeof a.dossier !== 'string') throw new Error('usage : --creer-cle <chemin> | --cle <clé privée> --dossier <installeurs> [--plateformes win,linux]');
  const fCle = expand(a.cle);
  const refus = cheminCleRefuse(fCle); if (refus) throw new Error(refus);
  const plateformes = String(a.plateformes || 'win,linux').split(',').map(x => ({ win: 'win32', windows: 'win32', win32: 'win32', linux: 'linux' }[x.trim()])).filter(Boolean);
  const plan = await signerDossier({ dossier: expand(a.dossier), clePrivee: readFileSync(fCle, 'utf8'), clePubliqueAppli: clePubliqueAppli(), plateformes });
  for (const s of plan) console.log(`signé : ${s.plateforme} ${s.version} — ${s.fichier} (${s.size} octets, sha512 ${s.sha512.slice(0, 24)}…) → ${s.latest}${SUFFIXE_SIGNATURE}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  principal(process.argv.slice(2)).catch(e => { console.error(`[signer-appli] ${e.message}`); process.exit(1); });
}
