// Portabilité de Jacquard (axe A13) : racines logiques, profils de machine, empreintes, scanner de secrets, coffre chiffré.
// Utilisé par scripts/exporter.mjs, scripts/importer.mjs et le serveur (compteurs de contrôle).
//
// Une RACINE LOGIQUE nomme un endroit indépendamment de la machine : {racine:Suivi}/CLAUDE.md veut dire « CLAUDE.md
// dans le dossier Suivi », que Suivi soit /mnt/Suivi (conteneur du NAS), \\nas\donnees\Suivi (PC)
// ou une copie locale. Un profil config/machines/<nom>.yaml dit où est chaque racine sur une machine.
import { readFileSync, existsSync, readdirSync, statSync, createReadStream, openSync, readSync, closeSync } from 'node:fs';
import { join, resolve, relative, sep } from 'node:path';
import { createHash, scryptSync, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import YAML from 'yaml';

export const RACINES = ['code', 'etat', 'comptes', 'Projets', 'Projets/jacquard', 'Suivi', 'Travail', 'Cours', 'Etudes', 'Brut', 'Administratif'];
export const FORMAT = 1;

// ---------- Profils de machine ----------
export function lireProfil(codeRoot, nom, vars = {}) {
  const f = join(codeRoot, 'config', 'machines', `${nom}.yaml`);
  if (!existsSync(f)) throw new Error(`profil de machine inconnu : ${nom} (config/machines/${nom}.yaml)`);
  const p = YAML.parse(readFileSync(f, 'utf8')) || {};
  const sub = s => String(s).replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m));
  const racines = {};
  for (const [k, v] of Object.entries(p.racines || {})) {
    if (!RACINES.includes(k)) throw new Error(`profil ${nom} : racine inconnue « ${k} »`);
    racines[k] = (Array.isArray(v) ? v : [v]).filter(Boolean).map(sub);
  }
  return { nom: p.nom || nom, description: p.description || '', windows: !!p.windows, racines, hote: p.hote || {}, os: p.os || (p.windows ? 'windows' : 'linux'), shell: p.shell || (p.windows ? 'cmd' : 'sh'), outils: p.outils || [], machine_physique: p.machine_physique || null };
}

const norm = (s, win) => { let x = String(s).replace(/\\/g, '/').replace(/\/+$/, ''); return win ? x.toLowerCase() : x; };
const estChemin = s => typeof s === 'string' && (/^\//.test(s) || /^[a-z]:[\\/]/i.test(s) || s.startsWith('\\\\'));

// Table des racines d'un profil (une seule adresse par racine : la première qui existe là où on lit, sinon la première).
// `lire` (facultatif) : { racine: chemin réel } quand on lit les données ailleurs que là où le profil les place
// (ex. export depuis un conteneur à part où /mnt/central est monté en /src/Travail).
export function tableRacines(profil, { lire = {}, existe = existsSync } = {}) {
  const t = [];
  const physique0 = c => { // applique les remplacements « lire » au chemin d'un profil
    let best = null;
    for (const [r, cands] of Object.entries(profil.racines)) for (const cp of cands) if (lire[r] && (norm(c, profil.windows) + '/').startsWith(norm(cp, profil.windows) + '/') && (!best || cp.length > best.cp.length)) best = { cp, r };
    return best ? join(lire[best.r], String(c).slice(best.cp.length)) : c;
  };
  for (const [nom, cands] of Object.entries(profil.racines)) {
    const choisi = lire[nom] ? cands[0] : (cands.find(c => existe(physique0(c))) || cands[0]);
    if (choisi) t.push({ nom, chemin: choisi, physique: lire[nom] || physique0(choisi) });
  }
  return t.sort((a, b) => b.chemin.length - a.chemin.length);
}

// Chemin de la machine → {racine:Nom}/reste (ou null si hors racines).
export function versLogique(chemin, table, win = false) {
  if (!estChemin(chemin)) return null;
  const c = norm(chemin, win);
  for (const r of table) {
    const base = norm(r.chemin, win);
    if (c === base || c.startsWith(base + '/')) return `{racine:${r.nom}}` + String(chemin).replace(/\\/g, '/').slice(base.length).replace(/^(?=[^/])/, '/').replace(/\/$/, '');
  }
  return null;
}
// {racine:Nom}/reste → chemin de la machine (adresse du profil, pas l'endroit où on lit).
export function versPhysique(logique, table, { physique = false } = {}) {
  const m = /^\{racine:([^}]+)\}(.*)$/.exec(String(logique));
  if (!m) return logique;
  const r = table.find(x => x.nom === m[1]);
  if (!r) throw new Error(`racine « ${m[1]} » absente du profil de destination`);
  const base = physique ? r.physique : r.chemin;
  const reste = m[2].replace(/^\//, '');
  if (!reste) return base;
  return /^[a-z]:[\\/]|^\\\\/i.test(base) ? base.replace(/[\\/]$/, '') + '\\' + reste.replace(/\//g, '\\') : base.replace(/\/$/, '') + '/' + reste;
}
// Traduit en profondeur les chaînes (et les clés) d'un objet YAML.
export function traduire(obj, f) {
  if (typeof obj === 'string') return f(obj);
  if (Array.isArray(obj)) return obj.map(x => traduire(x, f));
  if (obj && typeof obj === 'object') return Object.fromEntries(Object.entries(obj).map(([k, v]) => [f(k), traduire(v, f)]));
  return obj;
}

// ---------- Fichiers ----------
export function listerFichiers(dir, { exclure = () => false } = {}) {
  const out = [];
  const walk = d => {
    let ents; try { ents = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = join(d, e.name);
      const rel = relative(dir, p).split(sep).join('/');
      if (exclure(rel, e)) continue;
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out.push(rel);
    }
  };
  walk(dir);
  return out.sort();
}
export function sha256Fichier(f) {
  const h = createHash('sha256');
  const fd = openSync(f, 'r'); const buf = Buffer.allocUnsafe(1 << 20);
  try { let n; while ((n = readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n)); } finally { closeSync(fd); }
  return h.digest('hex');
}
export const sha256 = b => createHash('sha256').update(b).digest('hex');

// ---------- Scanner de secrets ----------
// Il ne relève JAMAIS la valeur trouvée : fichier, ligne, nom du motif, empreinte courte de la valeur.
export const MOTIFS_SECRETS = [
  ['cle-anthropic-openai', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/],
  ['jeton-github', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}/],
  ['jeton-slack', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ['cle-aws', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['cle-privee', /-----BEGIN (?!CERTIFICATE|PUBLIC KEY|CERTIFICATE REQUEST)[A-Z0-9 ]*-----/],
  ['mot-de-passe', /\b(?:password|passwd|pwd|mot_de_passe|motdepasse)\s*[=:]\s*["']?(?![<$%{*]|x{3,}|\.\.\.|process\.env|null\b|undefined\b|none\b|true\b|false\b|["'\s,;)])[^\s"',;)]{6,}/i],
  ['jeton-google', /\bya29\.[0-9A-Za-z_-]{20,}|\b1\/\/0[0-9A-Za-z_-]{30,}|\bAIza[0-9A-Za-z_-]{35}\b/],
  ['jeton-oauth', /"(?:access_token|refresh_token|id_token|client_secret)"\s*:\s*"[^"]{12,}"/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['jeton-jacquard', /\b(?:BAC_JETON|JACQUARD_TOKEN|JACQUARD_BAC_JETON)\s*=\s*[A-Za-z0-9_-]{16,}/],
];
const BINAIRES_IGNORES = /\.(bundle|chiffre|png|jpe?g|gif|webp|ico|mp[34]|wav|ogg|webm|zip|gz|tgz|7z|pdf|woff2?|ttf)$/i;
export function scannerSecrets(dir, { ignorer = () => false, autorises = new Set() } = {}) {
  const trouves = [];
  for (const rel of listerFichiers(dir)) {
    if (ignorer(rel) || BINAIRES_IGNORES.test(rel)) continue;
    const f = join(dir, rel);
    if (statSync(f).size > 200 * 1024 * 1024) { trouves.push({ fichier: rel, ligne: 0, motif: 'trop-gros-pour-scanner' }); continue; }
    const texte = readFileSync(f).toString('latin1'); // marche aussi pour SQLite (texte en clair dans les pages)
    const lignes = texte.split('\n');
    lignes.forEach((l, i) => {
      for (const [nom, re] of MOTIFS_SECRETS) {
        const m = re.exec(l);
        if (!m) continue;
        const empreinte = sha256(m[0]).slice(0, 12);
        if (autorises.has(empreinte)) continue;
        trouves.push({ fichier: rel, ligne: i + 1, motif: nom, empreinte });
      }
    });
  }
  return trouves;
}

// ---------- Coffre chiffré (scrypt + AES-256-GCM) ----------
const MAGIC = 'JACQUARD-COFFRE-1\n';
const KDF = { N: 1 << 17, r: 8, p: 1 };
export function chiffrer(donnees, phrase) {
  if (String(phrase || '').length < 12) throw new Error('phrase de passe du coffre : au moins 12 caractères');
  const sel = randomBytes(16), iv = randomBytes(12);
  const cle = scryptSync(String(phrase), sel, 32, { ...KDF, maxmem: 256 * 1024 * 1024 });
  const c = createCipheriv('aes-256-gcm', cle, iv);
  const corps = Buffer.concat([c.update(donnees), c.final()]);
  const tete = JSON.stringify({ kdf: 'scrypt', ...KDF, sel: sel.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), algo: 'aes-256-gcm' });
  return Buffer.concat([Buffer.from(MAGIC + tete + '\n'), corps]);
}
export function dechiffrer(buf, phrase) {
  const s = buf.subarray(0, 4096).toString('utf8');
  if (!s.startsWith(MAGIC)) throw new Error('ce fichier n\'est pas un coffre Jacquard');
  const fin = s.indexOf('\n', MAGIC.length);
  const t = JSON.parse(s.slice(MAGIC.length, fin));
  const debut = Buffer.byteLength(s.slice(0, fin + 1));
  const cle = scryptSync(String(phrase), Buffer.from(t.sel, 'base64'), 32, { N: t.N, r: t.r, p: t.p, maxmem: 256 * 1024 * 1024 });
  const d = createDecipheriv('aes-256-gcm', cle, Buffer.from(t.iv, 'base64'));
  d.setAuthTag(Buffer.from(t.tag, 'base64'));
  try { return Buffer.concat([d.update(buf.subarray(debut)), d.final()]); } catch { throw new Error('phrase de passe fausse ou coffre abîmé'); }
}
// Emballe des fichiers (chemin relatif → contenu) en un seul tampon, sans dépendance.
export const emballer = fichiers => Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(fichiers).map(([k, v]) => [k, v.toString('base64')]))));
export const deballer = buf => Object.fromEntries(Object.entries(JSON.parse(buf.toString('utf8'))).map(([k, v]) => [k, Buffer.from(v, 'base64')]));

// Phrase de passe : demandée au terminal sans écho, ou lue sur l'entrée standard (une ligne) si ce n'est pas un terminal.
// Jamais écrite, jamais journalisée.
export async function lirePhrase(question) {
  if (!process.stdin.isTTY) {
    const morceaux = []; for await (const c of process.stdin) { morceaux.push(c); if (Buffer.concat(morceaux).includes(10)) break; }
    return Buffer.concat(morceaux).toString('utf8').split(/\r?\n/)[0];
  }
  process.stderr.write(question);
  return new Promise(ok => {
    let s = '';
    process.stdin.setRawMode(true); process.stdin.resume();
    const fin = () => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', lire); process.stderr.write('\n'); ok(s); };
    const lire = d => { for (const ch of d.toString('utf8')) { if (ch === '\r' || ch === '\n') return fin(); if (ch === '\u0003') process.exit(130); if (ch === '\u007f' || ch === '\b') s = s.slice(0, -1); else s += ch; } };
    process.stdin.on('data', lire);
  });
}

// ---------- Compteurs de contrôle ----------
// Mêmes nombres des deux côtés (avant export, après import, et par l'API de chaque instance).
export function compteursBase(fichierDb, DatabaseSync) {
  const db = new DatabaseSync(fichierDb, { readOnly: true });
  try {
    const tables = Object.fromEntries(db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all()
      .map(({ name }) => [name, db.prepare(`SELECT COUNT(*) n FROM "${name.replace(/"/g, '""')}"`).get().n]));
    const un = q => { try { return db.prepare(q).get()?.n ?? null; } catch { return null; } };
    return {
      projets: tables.projects ?? 0,
      projets_actifs: un(`SELECT COUNT(*) n FROM projects WHERE archive = 0`),
      conversations: tables.threads ?? 0,
      messages: tables.messages ?? 0,
      taches: tables.tasks ?? 0,
      lecons: tables.lecons ?? null,
      tables,
    };
  } finally { db.close(); }
}
// Empreinte des mémoires (memoire.md des projets + fichiers de profil) : liste triée → une seule empreinte.
export function empreinteMemoire(liste) {
  const l = [...liste].sort((a, b) => a.chemin.localeCompare(b.chemin));
  return { n: l.length, sha256: sha256(l.map(x => `${x.chemin}\t${x.sha256}`).join('\n')), fichiers: l };
}
export function memoiresProjets(projetsDir) {
  if (!projetsDir || !existsSync(projetsDir)) return [];
  return listerFichiers(projetsDir, { exclure: (rel, e) => e.isDirectory() && (e.name === '.git' || e.name === 'node_modules') })
    .filter(r => /(^|\/)(memoire|CONTEXTE|journal)\.md$/.test(r) && r.split('/').length === 2)
    .map(r => ({ chemin: `projets/${r}`, sha256: sha256Fichier(join(projetsDir, r)) }));
}
