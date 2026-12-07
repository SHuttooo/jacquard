// Chemin introuvable → chemins proches (reprise après erreur d'outil, suite de l'écart E2, 1/12).
// Mesure en production (sessions Claude Code du conteneur, 26/11 → 1/12) : « File does not exist » (Read, Edit),
// « Directory does not exist » (Glob) et « Path does not exist » (Grep) sont, après les refus du garde, les erreurs
// d'outil les plus fréquentes (45 en 6 jours). Claude Code ne rend que « Note: your current working directory is … » :
// l'agent cherche alors lui-même (Glob, find, ls…), 1 à 3 appels de plus, ou abandonne. Ici, l'erreur revient avec les
// fichiers du même nom (ou d'un nom très proche) trouvés dans les dossiers que l'agent a le droit de lire, et le contenu
// du dossier existant le plus proche. Rien n'est lu ni ouvert : seulement des noms, et jamais hors de ces dossiers, ni
// dans un dossier secret (.ssh, .git, _prive…), ni un fichier secret (.env, clés). Parcours borné (entrées, profondeur, temps).
import { readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, dirname, basename, relative, isAbsolute, join, extname, sep } from 'node:path';

const DOSSIERS_IGNORES = /^(\.ssh|\.git|\.jacquard|\.codex|\.gemini|\.claude|_prive|node_modules|\.venv|venv|__pycache__|\.cache|\.next|\.turbo)$/i;
const SECRET = /(^|[\\/])(\.env[^\\/]*|[^\\/]*credentials?[^\\/]*|[^\\/]*secret[^\\/]*|id_(rsa|ed25519|ecdsa)[^\\/]*|[^\\/]*\.(pem|key|p12|pfx|kdbx))$/i;
export const ERREUR_CHEMIN = /File does not exist|Directory does not exist|Path does not exist|No such file or directory|ENOENT|introuvable/i;

const sous = (p, base) => { const r = relative(base, p); return r === '' || (!!r && !r.startsWith('..') && !isAbsolute(r)); };

function distance(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 9;
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length];
}
// Score d'un nom trouvé contre le nom cherché (plus petit = plus proche ; null = sans rapport).
function scoreNom(trouve, cherche) {
  const a = trouve.toLowerCase(), b = cherche.toLowerCase();
  if (a === b) return 0;
  const sa = a.slice(0, a.length - extname(a).length), sb = b.slice(0, b.length - extname(b).length);
  if (sa && sa === sb) return 1;                                   // même nom, autre extension
  if (b.length >= 5 && distance(a, b) <= 2) return 2;               // faute de frappe
  if (sb.length >= 5 && (sa.includes(sb) || (sa.length >= 5 && sb.includes(sa)))) return 3; // nom contenu
  return null;
}
// Segments communs avec le chemin demandé, en partant de la fin (départage : le plus « ressemblant » d'abord).
const suffixeCommun = (p, cible) => { const a = p.split(/[\\/]/).reverse(), b = cible.split(/[\\/]/).reverse(); let n = 0; while (n < a.length && n < b.length && a[n].toLowerCase() === b[n].toLowerCase()) n++; return n; };

/**
 * Chemins proches d'un chemin introuvable. racines : dossiers lisibles par l'agent (seuls parcourus et montrés).
 * Rend { proches: [chemins], dossier: { chemin, entrees } | null }.
 */
export function cheminsProches(chemin, { racines = [], interdits = [], cwd = process.cwd(), maxEntrees = 40000, maxMs = 1500, profondeur = 8, max = 5 } = {}) {
  const res = { proches: [], dossier: null };
  if (!chemin) return res;
  const cible = isAbsolute(String(chemin)) ? resolve(String(chemin)) : resolve(cwd, String(chemin));
  const R = [...new Set(racines.filter(Boolean).map(r => resolve(r)))].filter(r => r.split(/[\/]/).filter(Boolean).length >= 2) // jamais « / » ni une racine de disque entière
    .filter(r => { try { return statSync(r).isDirectory(); } catch { return false; } })
    .filter((r, _i, l) => !l.some(o => o !== r && sous(r, o))); // une racine incluse dans une autre : une seule fois
  if (!R.length) return res;
  const I = interdits.filter(Boolean).map(x => resolve(x));
  const interdit = p => I.some(x => sous(p, x));
  const permis = p => R.some(r => sous(p, r)) && !interdit(p);
  // 1. Dossier existant le plus proche (s'il est dans une racine) : ses entrées, pour voir où l'on s'est trompé.
  let d = dirname(cible);
  while (d && !existsSync(d) && dirname(d) !== d) d = dirname(d);
  if (d && existsSync(d) && permis(d)) {
    let e = []; try { e = readdirSync(d, { withFileTypes: true }); } catch {}
    const entrees = e.filter(x => !DOSSIERS_IGNORES.test(x.name) && !SECRET.test(x.name) && !interdit(join(d, x.name))).map(x => x.name + (x.isDirectory() ? '/' : '')).sort().slice(0, 25);
    res.dossier = { chemin: d, entrees, plus: Math.max(0, e.length - 25) };
  }
  // 2. Même nom (ou presque) ailleurs dans les racines.
  const nom = basename(cible);
  if (!nom) return res;
  const t0 = Date.now(), trouves = [];
  let vus = 0;
  const pile = R.map(r => [r, 0]);
  while (pile.length && vus < maxEntrees && Date.now() - t0 < maxMs) {
    const [dd, prof] = pile.shift();
    let e = []; try { e = readdirSync(dd, { withFileTypes: true }); } catch { continue; }
    for (const x of e) {
      vus++;
      if (DOSSIERS_IGNORES.test(x.name)) continue;
      const p = join(dd, x.name);
      if (interdit(p)) continue;
      if (x.isDirectory() && prof < profondeur) pile.push([p, prof + 1]);
      if (SECRET.test(x.name) || p === cible) continue;
      const s = scoreNom(x.name, nom);
      if (s !== null) trouves.push({ p: p + (x.isDirectory() ? sep : ''), s, c: suffixeCommun(p, cible) });
    }
  }
  trouves.sort((a, b) => a.s - b.s || b.c - a.c || a.p.length - b.p.length);
  res.proches = trouves.slice(0, max).map(x => x.p);
  res.incomplet = pile.length > 0;
  return res;
}

/** Note pour l'agent ('' si rien d'utile). */
export function noteCheminProche(chemin, opts = {}) {
  const r = cheminsProches(chemin, opts);
  const morceaux = [];
  if (r.proches.length) morceaux.push(`chemins existants les plus proches : ${r.proches.join(' ; ')}`);
  if (r.dossier) morceaux.push(`contenu de ${r.dossier.chemin} : ${r.dossier.entrees.join(', ') || '(vide)'}${r.dossier.plus ? ` (+${r.dossier.plus})` : ''}`);
  if (!morceaux.length) return '';
  return `Note de Jacquard : « ${chemin} » n'existe pas. ${morceaux.join('. ')}. Prends le bon chemin directement, sans relancer le même.`;
}

/** Racines lisibles d'un agent, lues dans son environnement (posé par server/runner.mjs pour le garde). */
export function racinesDepuisEnv(env = process.env) {
  const l = v => String(v || '').split(';').map(s => s.trim()).filter(Boolean);
  return [...l(env.JACQUARD_DIRS), ...l(env.JACQUARD_READ_DIRS), ...l(env.JACQUARD_CENTRAL), ...l(env.JACQUARD_PROJET_DIR)];
}
/** Dossiers interdits en lecture (JACQUARD_READ_DENY du garde) : jamais parcourus ni montrés. */
export const interditsDepuisEnv = (env = process.env) => String(env.JACQUARD_READ_DENY || '').split(';').map(s => s.trim()).filter(Boolean);
