// Niveaux de Suivi (règle de l’utilisateur du 2026-11-26 : « TOUT TOUT GARDER », avec des niveaux de sécurité).
// N1 libre (pro), N2 perso, N3 privé (intimité, santé, politique, montants précis, conflits familiaux, conversations
// privées). Le N3 est stocké uniquement dans Suivi/_prive et ne doit pas arriver dans le contexte d'un agent ni dans un
// message. Ce module sert aux filtres : profil injecté, réponses des routines de Suivi, recherche dans les conversations.
// Liste de mots : config/prive.yaml (hors noyau, relue à chaud).
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';

export function sensibleProjet(db, id) {
  const vus = new Set();
  while (id) {
    if (vus.has(id)) return true;
    vus.add(id);
    const projet = db.getProject(id);
    if (!projet || projet.sensible) return true;
    id = projet.parent_id;
  }
  return false;
}

// Une ligne marquée N3, sous les deux formes : « [N3] » et « [N3 privé] » (en tête, après une puce éventuelle).
export const RE_LIGNE_N3 = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?\[N3(?:\s+priv[ée])?\]/i;
const RE_TAG = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?\[N([123])(?:\s+(?:libre|perso|priv[ée]))?\]/i;
// Bloc privé : <!-- N3 --> … <!-- /N3 --> (ou <!-- N3 privé --> … <!-- /N3 privé -->).
const RE_BLOC_N3 = /<!--\s*N3(?:\s+priv[ée])?\s*-->[\s\S]*?(?:<!--\s*\/\s*N3(?:\s+priv[ée])?\s*-->|$)/gi;

// Retire du texte les lignes marquées N3 et les blocs N3 (profil, CLAUDE.md…).
export function sansN3(texte) {
  if (!texte) return texte;
  return String(texte).replace(RE_BLOC_N3, '').split('\n').filter(l => !RE_LIGNE_N3.test(l)).join('\n');
}

// Le texte cite-t-il du privé : un chemin DANS _prive (fichier ou sous-dossier) ou une ligne marquée N3 ? La phrase
// convenue « N faits privés rangés dans _prive » reste permise.
export function citeN3(texte) {
  const s = String(texte || '');
  return /_prive[\\/]+[^\s`'")\]]/i.test(s) || s.split('\n').some(l => RE_LIGNE_N3.test(l));
}

// Compte des lignes par niveau ; N3 : lignes marquées, sinon « N faits privés » annoncés.
// 01/12 (tâche #33) : les routines rangent leurs faits dans Suivi/journal et finissent par une ligne de compte
// (« 56 faits N1/N2 ajoutés, 3 propositions, 12 faits privés rangés dans _prive ») au lieu de recopier les lignes. Le compte
// annoncé est donc lu aussi ; N12 = faits N1/N2 annoncés ensemble ; annonce = vrai si un nombre N1/N2 a été trouvé.
export function compterNiveaux(texte) {
  const s = String(texte || '');
  const n = { N1: 0, N2: 0, N3: 0, N12: null, annonce: false };
  for (const l of s.split('\n')) { const m = l.match(RE_TAG); if (m) n[`N${m[1]}`]++; }
  { const m = s.match(/(\d+)\s+faits?\s+priv[ée]s?/i); if (m) n.N3 = Math.max(n.N3, Number(m[1])); }
  if (n.N1 || n.N2) { n.annonce = true; return n; }
  const nb = re => { const m = s.match(re); return m ? Number(m[1]) : null; };
  const ensemble = nb(/(\d+)\s+(?:faits?\s+|lignes?\s+)?N1\s*(?:\/|et|\+)\s*N2/i) ?? nb(/N1\s*(?:\/|et|\+)\s*N2[^\d\n]{0,40}?[:=]\s*(\d+)/i);
  const n1 = nb(/(\d+)\s+(?:faits?\s+|lignes?\s+)?N1(?![\s/]*(?:et|\+|\/)\s*N2)\b/i) ?? nb(/N1(?:\s+libres?)?\s*[:=]\s*(\d+)/i);
  const n2 = nb(/(\d+)\s+(?:faits?\s+|lignes?\s+)?N2\b/i) ?? nb(/N2(?:\s+perso)?\s*[:=]\s*(\d+)/i);
  if (ensemble != null) { n.N12 = ensemble; n.annonce = true; }
  if (n1 != null) { n.N1 = n1; n.annonce = true; }
  if (n2 != null && ensemble == null) { n.N2 = n2; n.annonce = true; }
  return n;
}

// Phrase de compte pour une réponse remplacée : jamais « 0 N1 » quand l'agent n'a rien annoncé (le vérificateur et
// l’utilisateur prenaient ce 0 pour un vrai compte).
export function phraseCompte(n) {
  const prives = `${n.N3} N3 privé (rangés dans _prive)`;
  if (n.N12 != null && !n.N1) return `${n.N12} faits N1/N2, ${prives}`;
  if (n.annonce) return `${n.N1} N1 libre, ${n.N2} N2 perso, ${prives}`;
  return `N1/N2 : nombre non annoncé dans la réponse (voir Suivi/journal), ${prives}`;
}

const sansAccents = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const echapper = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Détecteur de sujets N3 à partir de config/prive.yaml : { mots: [...] (début de mot, sans accents ni casse),
// motifs: [...] (expressions régulières), masque, masque_titre }.
export function detecteurN3(conf = {}) {
  const mots = (conf.mots || []).map(m => sansAccents(m).replace(/[-_]+/g, ' ').trim()).filter(Boolean);
  const reMots = mots.length ? new RegExp(`(^|[^a-z0-9])(${mots.map(echapper).join('|')})`, 'i') : null;
  const motifs = (conf.motifs || []).map(m => { try { return new RegExp(m, 'i'); } catch { return null; } }).filter(Boolean);
  const test = t => { const s = sansAccents(t).replace(/[-_]+/g, ' '); return (!!reMots && reMots.test(s)) || motifs.some(r => r.test(String(t || ''))); };
  return { test, masque: conf.masque || '[extrait privé masqué]', masque_titre: conf.masque_titre || '[titre privé masqué]' };
}

let cache = { f: null, mtime: 0, conf: null };
export function confPrive(root) {
  const f = join(root, 'config', 'prive.yaml');
  try {
    const m = statSync(f).mtimeMs;
    if (cache.f !== f || cache.mtime !== m) cache = { f, mtime: m, conf: YAML.parse(readFileSync(f, 'utf8')) || {} };
    return cache.conf;
  } catch { return {}; }
}

// Routines autorisées à tout voir (elles classent le privé) et dont la réponse est filtrée.
export const ROUTINES_SUIVI = ['routine:suivi', 'routine:extraire-faits'];
