// Format des fichiers de mise à jour de l'appli PC Jacquard (03/12, point 11) : latest.yml (Windows) et latest-linux.yml
// (Linux), même forme que ceux d'electron-builder (version, files[].url/sha512/size, path, sha512, releaseDate).
// Partagé par l'appli (electron/maj-appli.cjs), le serveur (server/appli-maj.mjs) et la publication
// (scripts/publier-appli.mjs). Aucune dépendance : testé par scripts/test-maj-appli.mjs.
// Signature (03/12, audit A1) : chaque latest*.yml est accompagné de <latest*.yml>.sig, signature Ed25519 (base64) du
// message « jacquard-appli-maj-v1 \n <nom du latest> \n <texte exact du latest> ». La clé privée reste sur le PC de l’utilisateur
// (scripts/signer-appli.mjs) ; l'appli vérifie avec la clé publique embarquée (electron/maj-cle-publique.cjs).
// Le latest*.yml porte le sha512 de l'installeur : la signature couvre donc l'installeur.
'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');

const FICHIERS_LATEST = { win32: 'latest.yml', linux: 'latest-linux.yml' };
// Un nom de fichier servi : lettres, chiffres, espace, point, tiret, soulignement ; jamais de dossier.
const NOM_SUR = /^[\w][\w .-]{0,150}$/;
const nomSur = n => typeof n === 'string' && NOM_SUR.test(n) && !n.includes('..');

/** Compare deux versions « 1.2.3 » (suffixe « -x » = préversion, plus ancienne). Rend -1, 0 ou 1. null si illisible. */
function comparerVersions(a, b) {
  const lire = v => { const m = String(v || '').trim().replace(/^v/i, '').match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([\w.]+))?$/); return m ? { n: [m[1], m[2] || 0, m[3] || 0].map(Number), pre: m[4] || null } : null; };
  const x = lire(a), y = lire(b); if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] < y.n[i] ? -1 : 1;
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1; if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/** Lit un latest.yml (forme electron-builder). Rend { version, path, sha512, size, releaseDate } ou null. */
function lireLatest(texte) {
  const t = String(texte || ''); const r = {};
  for (const l of t.split(/\r?\n/)) {
    const m = l.match(/^([A-Za-z]\w*):\s*(.*)$/); if (!m) continue;
    r[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  // files: le premier fichier porte url / sha512 / size ; path / sha512 du haut sont l'ancien format (repli).
  const f = {}; let dans = false;
  for (const l of t.split(/\r?\n/)) {
    if (/^files:\s*$/.test(l)) { dans = true; continue; }
    if (dans && /^\S/.test(l)) break;
    if (!dans) continue;
    const m = l.match(/^\s*-?\s*(url|sha512|size):\s*(.*)$/); if (!m) continue;
    if (m[1] === 'url' && f.url) break; // deuxième fichier : on s'arrête au premier
    f[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  const out = { version: r.version || null, path: f.url || r.path || null, sha512: f.sha512 || r.sha512 || null, size: Number(f.size || r.size) || null, releaseDate: r.releaseDate || null };
  if (!out.version || !out.path || !out.sha512 || !nomSur(out.path) || comparerVersions(out.version, '0.0.0') === null) return null;
  return out;
}

/** Écrit un latest.yml (forme electron-builder). */
function ecrireLatest({ version, path, sha512, size, releaseDate = new Date().toISOString() }) {
  return `version: ${version}\nfiles:\n  - url: ${path}\n    sha512: ${sha512}\n    size: ${size}\npath: ${path}\nsha512: ${sha512}\nreleaseDate: '${releaseDate}'\n`;
}

/** sha512 en base64 d'un fichier (comme electron-builder), lu par morceaux. */
function sha512Fichier(f) {
  return new Promise((ok, ko) => {
    const h = crypto.createHash('sha512'); const s = fs.createReadStream(f);
    s.on('data', d => h.update(d)); s.on('error', ko); s.on('end', () => ok(h.digest('base64')));
  });
}

const PREFIXE_SIGNATURE = 'jacquard-appli-maj-v1';
const SUFFIXE_SIGNATURE = '.sig';
/** Message signé : préfixe + nom du latest (lie la signature à la plateforme) + texte exact. */
const messageSigne = (nomLatest, texte) => Buffer.concat([Buffer.from(`${PREFIXE_SIGNATURE}\n${nomLatest}\n`, 'utf8'), Buffer.isBuffer(texte) ? texte : Buffer.from(String(texte), 'utf8')]);

/** Clé publique Ed25519 lisible (PEM SPKI) ? Rend l'objet KeyObject ou null. */
function lireClePublique(pem) {
  if (!pem || typeof pem !== 'string' || !/BEGIN PUBLIC KEY/.test(pem)) return null;
  try { const k = crypto.createPublicKey(pem); return k.asymmetricKeyType === 'ed25519' ? k : null; } catch { return null; }
}

/** Signe un latest*.yml avec la clé privée (PEM PKCS#8 Ed25519). Rend la signature en base64. */
function signerLatest(nomLatest, texte, clePriveePem) {
  const k = crypto.createPrivateKey(clePriveePem);
  if (k.asymmetricKeyType !== 'ed25519') throw new Error(`clé privée de type ${k.asymmetricKeyType}, Ed25519 attendue`);
  return crypto.sign(null, messageSigne(nomLatest, texte), k).toString('base64');
}

/** Vérifie la signature d'un latest*.yml. Rend { ok: true } ou { ok: false, raison }. Ne lève jamais. */
function verifierSignature(nomLatest, texte, signature, clePubliquePem) {
  const k = lireClePublique(clePubliquePem);
  if (!k) return { ok: false, raison: 'clé publique de signature non configurée ou illisible' };
  const s = String(signature || '').trim();
  if (!s) return { ok: false, raison: 'signature absente' };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return { ok: false, raison: 'signature illisible' };
  try { return crypto.verify(null, messageSigne(nomLatest, texte), k, Buffer.from(s, 'base64')) ? { ok: true } : { ok: false, raison: 'signature invalide' }; }
  catch (e) { return { ok: false, raison: `signature invalide (${e.message})` }; }
}

module.exports = { comparerVersions, lireLatest, ecrireLatest, sha512Fichier, nomSur, FICHIERS_LATEST, SUFFIXE_SIGNATURE, messageSigne, lireClePublique, signerLatest, verifierSignature };
