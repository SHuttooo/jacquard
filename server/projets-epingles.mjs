// Projets épinglés et archives rattachées à un projet (demande de l’utilisateur du 26/11/2026).
// Tout vient de config/projets-epingles.yaml (hors noyau, relu à chaud) : quels projets sont épinglés (et dans quel
// ordre), quelles conversations archivées leur appartiennent (source + projet noté dans l'index de Brut), quels dossiers
// montrer en lecture, et d'où copier la mémoire Claude Code (PC). Rien n'est codé en dur : changer un rattachement =
// changer le fichier.
//
// Données d'un projet dans Brut (écrites seulement par le serveur, la synchro du PC ou l'import d'un paquet) :
//   Brut/projets/<id>/projet.json    fiche du paquet importé (nom, description, instructions…)
//   Brut/projets/<id>/fichiers/      fichiers du projet (paquet)
//   Brut/projets/<id>/memoire/       mémoire (.md) : paquet, CLAUDE.md et mémoire Claude Code copiés depuis le PC
import { existsSync, readFileSync, statSync, readdirSync, mkdirSync, writeFileSync, realpathSync, openSync, readSync, closeSync } from 'node:fs';
import { join, resolve, sep, extname, basename, dirname } from 'node:path';
import { homedir } from 'node:os';
import YAML from 'yaml';
import { NOMS_INTERDITS, ouvrirEntree, slug as slugDe, EXT_TEXTE } from './importeurs/commun.mjs';

// ---------- Configuration ----------
let cache = { f: null, mtime: -1, conf: null };
export function lireConfEpingles(root) {
  const f = join(root, 'config', 'projets-epingles.yaml');
  let m = 0; try { m = statSync(f).mtimeMs; } catch { return normaliser({}); }
  if (cache.f !== f || cache.mtime !== m) {
    let brute = {}; try { brute = YAML.parse(readFileSync(f, 'utf8')) || {}; } catch (e) { console.error('projets-epingles.yaml illisible :', e.message); }
    cache = { f, mtime: m, conf: normaliser(brute) };
  }
  return cache.conf;
}
const ID_OK = /^[a-z0-9][a-z0-9-]{0,60}$/;
function entree(x) {
  if (!x || !ID_OK.test(String(x.id || ''))) return null;
  const archives = (Array.isArray(x.archives) ? x.archives : []).filter(a => a && a.source && a.projet).map(a => ({ source: String(a.source), projet: String(a.projet) }));
  return { id: String(x.id), nom: String(x.nom || x.id), but: x.but ? String(x.but) : '', archives, pc: x.pc ? String(x.pc) : null, fichiers: (Array.isArray(x.fichiers) ? x.fichiers : []).map(String) };
}
export function normaliser(c) {
  const epingles = (c.epingles || []).map(entree).filter(Boolean);
  const vus = new Set(epingles.map(e => e.id));
  const rattachements = (c.rattachements || []).map(entree).filter(e => e && !vus.has(e.id));
  const groupes = {}; for (const [k, v] of Object.entries(c.groupes || {})) groupes[String(k)] = String(v);
  return { epingles, rattachements, groupes };
}
export function entreeProjet(conf, id) {
  return conf.epingles.find(e => e.id === id) || conf.rattachements.find(e => e.id === id) || null;
}

// ---------- Projets Jacquard ----------
// Crée les projets épinglés absents (sous la racine), met l'ordre d'épinglage (1, 2, …) et retire la marque des autres.
// Ne renomme ni ne déplace un projet existant. Rend la liste des changements.
export function appliquerEpingles(db, conf, { racine = 'jacquard', proprio = 'proprio' } = {}) {
  const R = db.raw, changes = [];
  conf.epingles.forEach((e, i) => {
    let p = db.getProject(e.id);
    if (!p) {
      const parent = db.getProject(racine) ? racine : null;
      p = db.createProject({ id: e.id, name: e.nom, parent_id: parent, but: e.but, owner_id: proprio });
      if (p.id !== e.id) return; // id pris par ailleurs (ne devrait pas arriver)
      changes.push(`créé : ${e.id}`);
    }
    if (p.archive) return; // un projet archivé par l’utilisateur reste archivé
    if ((p.epingle || 0) !== i + 1) { R.prepare(`UPDATE projects SET epingle = ? WHERE id = ?`).run(i + 1, e.id); changes.push(`épinglé ${i + 1} : ${e.id}`); }
  });
  const garder = conf.epingles.map(e => e.id);
  for (const p of R.prepare(`SELECT id FROM projects WHERE epingle > 0`).all())
    if (!garder.includes(p.id)) { R.prepare(`UPDATE projects SET epingle = 0 WHERE id = ?`).run(p.id); changes.push(`désépinglé : ${p.id}`); }
  return changes;
}

// ---------- Dossiers d'un projet (lecture seule) ----------
const reel = p => { try { return realpathSync(p); } catch { return resolve(p); } };
const dedans = (base, f) => f === base || f.startsWith(base.endsWith(sep) ? base : base + sep);
export function racinesProjet(brut, e) {
  const l = [];
  if (brut) {
    l.push({ id: 'memoire', nom: 'Mémoire', dir: join(brut, 'projets', e.id, 'memoire') });
    l.push({ id: 'fichiers', nom: 'Fichiers importés', dir: join(brut, 'projets', e.id, 'fichiers') });
  }
  e.fichiers.forEach((d, i) => l.push({ id: `d${i}`, nom: basename(d.replace(/[\\/]+$/, '')) || d, dir: d }));
  return l.map(r => ({ ...r, existe: existsSync(r.dir) }));
}
// Chemin sûr sous une racine (pas de « .. », pas de lien qui sort, pas de fichier de clés).
export function cheminSous(dir, rel = '') {
  const base = reel(dir);
  const f = reel(join(base, String(rel || '').replace(/^[\\/]+/, '')));
  if (!dedans(base, f)) throw new Error('chemin hors du dossier du projet : refusé');
  if (NOMS_INTERDITS.test(f.replace(/\\/g, '/'))) throw new Error('fichier de jetons ou de clés : refusé');
  return f;
}
const CACHES = /^(\.git|node_modules|__pycache__|\.venv|venv|\.next|dist|build|\.claude)$/i;
export function listerDossier(dir, rel = '', max = 500) {
  const f = cheminSous(dir, rel);
  const l = [];
  for (const n of readdirSync(f)) {
    if (n.startsWith('.') && n !== '.claude' || CACHES.test(n) || NOMS_INTERDITS.test(n)) continue;
    let st; try { st = statSync(join(f, n)); } catch { continue; }
    l.push({ nom: n, dossier: st.isDirectory(), taille: st.isDirectory() ? null : st.size, modifie: st.mtime.toISOString() });
    if (l.length >= max) break;
  }
  l.sort((a, b) => (b.dossier - a.dossier) || a.nom.localeCompare(b.nom, 'fr'));
  return l;
}
// Fichiers .md d'une racine, à plat (mémoire : peu de fichiers).
export function listerMd(dir, max = 300) {
  const out = [];
  if (!existsSync(dir)) return out;
  (function parcourir(d, rel) {
    for (const n of readdirSync(d)) {
      if (out.length >= max || n.startsWith('.') || NOMS_INTERDITS.test(n)) continue;
      const f = join(d, n); let st; try { st = statSync(f); } catch { continue; }
      if (st.isDirectory()) parcourir(f, rel ? `${rel}/${n}` : n);
      else if (/\.(md|txt)$/i.test(n)) out.push({ chemin: rel ? `${rel}/${n}` : n, taille: st.size, modifie: st.mtime.toISOString() });
    }
  })(dir, '');
  return out.sort((a, b) => a.chemin.localeCompare(b.chemin, 'fr'));
}
export function lireFichier(dir, rel, max = 1 << 20) {
  const f = cheminSous(dir, rel);
  const st = statSync(f);
  if (st.isDirectory()) throw new Error('c’est un dossier');
  const texte = EXT_TEXTE.has(extname(f).toLowerCase()) || /^(readme|license|makefile|dockerfile)$/i.test(basename(f));
  if (!texte) return { nom: basename(f), taille: st.size, binaire: true };
  const b = Buffer.alloc(Math.min(st.size, max));
  const fd = openSync(f, 'r');
  try { readSync(fd, b, 0, b.length, 0); } finally { closeSync(fd); }
  const contenu = b.toString('utf8');
  return { nom: basename(f), taille: st.size, texte: contenu, ...(st.size > max ? { tronque: true } : {}) };
}

// ---------- Copie de la mémoire Claude Code (PC → Brut) ----------
// Claude Code range la mémoire d'un dossier dans ~/.claude/projects/<dossier, caractères spéciaux → « - »>/memory/.
export const dossierClaudeCode = pc => String(pc).replace(/[^A-Za-z0-9]/g, '-');
function copierSiDifferent(src, dst, essai) {
  const nouveau = readFileSync(src);
  if (existsSync(dst) && readFileSync(dst).equals(nouveau)) return false;
  if (!essai) { mkdirSync(dirname(dst), { recursive: true }); writeFileSync(dst, nouveau); }
  return true;
}
// Copie (ajout ou mise à jour, jamais de suppression) : <pc>/CLAUDE.md → memoire/CLAUDE.md,
// ~/.claude/projects/<dossier>/memory/*.md → memoire/claude-code/*.md. Rend { <id>: { copies, vus } }.
export function copierMemoires(brut, conf, { home = homedir(), essai = false } = {}) {
  const res = {};
  for (const e of [...conf.epingles, ...conf.rattachements]) {
    if (!e.pc) continue;
    const r = res[e.id] = { copies: 0, vus: 0 };
    const dest = join(brut, 'projets', e.id, 'memoire');
    const claudeMd = join(e.pc, 'CLAUDE.md');
    if (existsSync(claudeMd)) { r.vus++; if (copierSiDifferent(claudeMd, join(dest, 'CLAUDE.md'), essai)) r.copies++; }
    const mem = join(home, '.claude', 'projects', dossierClaudeCode(e.pc), 'memory');
    if (existsSync(mem)) for (const n of readdirSync(mem)) {
      if (!/\.md$/i.test(n) || NOMS_INTERDITS.test(n)) continue;
      r.vus++; if (copierSiDifferent(join(mem, n), join(dest, 'claude-code', n), essai)) r.copies++;
    }
  }
  return res;
}

// ---------- Paquet projet (jacquard-paquet-projet v1) ----------
// Un .zip (ou dossier) avec projet.json { format: "jacquard-paquet-projet", version: 1, source, id, nom, description,
// instructions, exporte_le }, conversations.json (format de l'export claude.ai, lu par l'importeur claude-ai),
// fichiers/ et memoire/. Ici : la fiche, les fichiers et la mémoire vont dans Brut/projets/<id>/ (jamais d'écrasement :
// un fichier différent déjà présent garde sa place et le nouveau prend un nom daté). Les conversations sont importées à
// part par le moteur (source claude-ai).
export function lirePaquet(chemin) {
  const e = ouvrirEntree(chemin);
  try {
    const fiche = e.fichiers.find(f => /(^|\/)projet\.json$/i.test(f) && f.split('/').length <= 2);
    if (!fiche) return null;
    let p; try { p = JSON.parse(e.lire(fiche).toString('utf8').replace(/^﻿/, '')); } catch { return null; }
    if (p?.format !== 'jacquard-paquet-projet') return null;
    return { prefixe: fiche.replace(/projet\.json$/i, ''), fiche: p };
  } finally { e.fermer(); }
}
export function idPaquet(fiche) { return slugDe(fiche.id_jacquard || fiche.nom || fiche.id || 'projet').slice(0, 60); }
export function deballerPaquet(chemin, brut, { essai = false, maintenant = new Date() } = {}) {
  const lu = lirePaquet(chemin);
  if (!lu) return null;
  const { prefixe, fiche } = lu;
  if (Number(fiche.version) !== 1) return { erreur: `version de paquet non prise en charge : ${fiche.version}` };
  const id = idPaquet(fiche);
  const base = join(brut, 'projets', id);
  const r = { id, nom: fiche.nom || id, fichiers: 0, memoire: 0, inchanges: 0, renommes: 0, essai };
  const e = ouvrirEntree(chemin);
  const jour = maintenant.toISOString().slice(0, 10);
  const poser = (rel, contenu) => {
    let dst = cheminSous(base, rel);
    if (existsSync(dst)) {
      if (readFileSync(dst).equals(contenu)) { r.inchanges++; return false; }
      const ext = extname(dst); dst = `${dst.slice(0, dst.length - ext.length)} (${jour})${ext}`; r.renommes++;
      if (existsSync(dst) && readFileSync(dst).equals(contenu)) { r.inchanges++; return false; }
    }
    if (!essai) { mkdirSync(dirname(dst), { recursive: true }); writeFileSync(dst, contenu); }
    return true;
  };
  try {
    if (!essai) mkdirSync(base, { recursive: true });
    poser('projet.json', Buffer.from(JSON.stringify(fiche, null, 2)));
    for (const f of e.fichiers) {
      if (!f.startsWith(prefixe)) continue;
      const rel = f.slice(prefixe.length);
      const m = rel.match(/^(fichiers|memoire)\/(.+[^/])$/i);
      if (!m) continue;
      if (poser(`${m[1].toLowerCase()}/${m[2]}`, e.lire(f))) r[m[1].toLowerCase()]++;
    }
  } finally { e.fermer(); }
  return r;
}
