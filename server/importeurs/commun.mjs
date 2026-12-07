// Outils communs aux lecteurs d'exports : une « entrée » (zip, dossier ou fichier) vue comme une liste de fichiers.
import { readdirSync, statSync, readFileSync, openSync, readSync, closeSync } from 'node:fs';
import { join, basename, relative, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { ouvrirZip } from './zip.mjs';
import { masquer } from './secrets.mjs';

// Coupe un texte APRÈS l'avoir masqué (couper avant laisserait un bout de secret en clair).
export const couper = (t, n) => { const s = masquer(String(t ?? '')).texte; return s.length > n ? s.slice(0, n) + '…' : s; };

export const sha256 = d => createHash('sha256').update(d).digest('hex');

export function sha256Fichier(chemin) {
  const h = createHash('sha256');
  const fd = openSync(chemin, 'r');
  const b = Buffer.alloc(4 << 20);
  try { let n; while ((n = readSync(fd, b, 0, b.length, null)) > 0) h.update(b.subarray(0, n)); } finally { closeSync(fd); }
  return h.digest('hex');
}

const IGNORES = new Set(['node_modules', '.git', '$RECYCLE.BIN', '#recycle', '@eaDir']);
// Jamais lus ni copiés, même si on donne un dossier entier (comptes, jetons, clés).
export const NOMS_INTERDITS = /(^|\/)(\.credentials\.json|credentials\.json|\.env(\..*)?|id_(rsa|ed25519|ecdsa)(\.pub)?|.*\.(pem|key|p12|pfx|kdbx)|auth\.json|token\.json|oauth.*\.json|cookies?(\.sqlite)?)$/i;

function parcourir(dossier, base = dossier, out = []) {
  let liste;
  try { liste = readdirSync(dossier, { withFileTypes: true }); } catch { return out; }
  for (const e of liste) {
    if (IGNORES.has(e.name)) continue;
    const p = join(dossier, e.name);
    if (e.isDirectory()) parcourir(p, base, out);
    else if (e.isFile()) out.push(relative(base, p).replace(/\\/g, '/'));
  }
  return out;
}

// type : zip | dossier | fichier. fichiers : chemins relatifs avec « / ».
export function ouvrirEntree(chemin) {
  const st = statSync(chemin);
  if (st.isDirectory()) {
    const fichiers = parcourir(chemin).filter(f => !NOMS_INTERDITS.test(f)).sort();
    return {
      type: 'dossier', chemin, nom: basename(chemin), fichiers,
      lire: rel => readFileSync(join(chemin, rel)),
      taille: rel => statSync(join(chemin, rel)).size,
      cheminReel: rel => join(chemin, rel),
      fermer() {},
    };
  }
  if (/\.zip$/i.test(chemin)) {
    const z = ouvrirZip(chemin);
    const parNom = new Map(z.entrees.map(e => [e.nom, e]));
    return {
      type: 'zip', chemin, nom: basename(chemin), fichiers: z.entrees.map(e => e.nom).filter(f => !NOMS_INTERDITS.test(f)).sort(),
      lire: rel => z.lire(parNom.get(rel) || rel),
      taille: rel => parNom.get(rel)?.tailleD ?? 0,
      cheminReel: null,
      fermer: () => z.fermer(),
    };
  }
  const nom = basename(chemin);
  return {
    type: 'fichier', chemin, nom, fichiers: NOMS_INTERDITS.test(nom) ? [] : [nom],
    lire: () => readFileSync(chemin),
    taille: () => st.size,
    cheminReel: () => chemin,
    fermer() {},
  };
}

export const texteDe = (entree, rel) => entree.lire(rel).toString('utf8').replace(/^﻿/, '');
export function jsonDe(entree, rel) { return JSON.parse(texteDe(entree, rel)); }
export function jsonlDe(entree, rel) {
  const out = [];
  for (const l of texteDe(entree, rel).split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch {} }
  return out;
}

export const EXT_TEXTE = new Set(['.json', '.jsonl', '.md', '.txt', '.html', '.htm', '.csv', '.tsv', '.xml', '.yaml', '.yml', '.log', '.pbtxt', '.py', '.js', '.mjs', '.ts', '.sh', '.ps1', '.ini', '.toml', '.css', '.sql']);
export const estTexte = rel => EXT_TEXTE.has(extname(rel).toLowerCase());

// Date ISO depuis : secondes epoch (ChatGPT), millisecondes, chaîne ISO.
export function iso(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') { const d = new Date(v < 1e11 ? v * 1000 : v); return isNaN(d) ? null : d.toISOString(); }
  const d = new Date(v);
  return isNaN(d) ? null : d.toISOString();
}

export function slug(s, max = 50) {
  return String(s || 'sans-titre').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/, '') || 'sans-titre';
}

export const idCourt = id => String(id || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || 'x';

// Résumé d'un appel d'outil en une ligne (jamais la sortie complète).
export function resumeOutil(nom, entree) {
  let detail = '';
  if (entree && typeof entree === 'object') {
    const v = entree.command ?? entree.file_path ?? entree.path ?? entree.pattern ?? entree.url ?? entree.query ?? entree.description ?? entree.prompt ?? Object.values(entree).find(x => typeof x === 'string');
    detail = typeof v === 'string' ? v : JSON.stringify(entree);
  } else if (typeof entree === 'string') detail = entree;
  detail = masquer(detail.replace(/\s+/g, ' ').trim()).texte;
  return `🔧 ${nom}${detail ? ' : ' + (detail.length > 160 ? detail.slice(0, 160) + '…' : detail) : ''}`;
}

// Retire le HTML (réponses Gemini en HTML) pour un texte lisible.
export function sansHtml(h) {
  return String(h || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|tr|pre)>/gi, '\n').replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
