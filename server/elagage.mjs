// Élagage des vieilles sorties d'outils (lot 1, 29/11), inspiré de Kilo Code / OpenCode (on protège les ~40 k tokens de
// sorties les plus récents et on n'élague que si cela rapporte au moins 20 k) et de Crush (la sortie est écrite sur disque,
// seul un renvoi avec le chemin reste dans le contexte).
//
// OÙ L'ÉLAGAGE A UN EFFET RÉEL (mesuré le 29/11) :
// - Claude (claude --resume) : la session du CLI (~/.claude/projects/<dossier>/<session>.jsonl) tient TOUTES les sorties
//   d'outils ; c'est là que le contexte grossit. Jacquard ne la voit pas dans sa base (meta.tools[].result sert à l'affichage,
//   pas au modèle). Ici on réécrit ce fichier : effet réel, jusqu'à la moitié de la taille d'un gros fil.
// - Modèles locaux (openai-local, outils de Jacquard) : l'historique est tenu en mémoire pendant le tour ; les vieux
//   messages « tool » y sont élagués de la même façon (effet réel mais borné : 10 appels d'outils au plus par tour).
// - Antigravity / Codex : la session est dans le CLI, hors de portée de Jacquard (pas de format stable à réécrire) ; Jacquard
//   y renvoie le texte du fil (messages, sans sorties d'outils) à chaque session neuve : rien à élaguer côté Jacquard.
// - Texte des réponses des agents (blocs de code recopiés) : géré dans fil-contexte.mjs (elaguer).
import { mkdirSync, writeFileSync, readFileSync, renameSync, existsSync, readdirSync, statSync, copyFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

export const CAR_PAR_TOKEN = 3.5;
const tok = n => Math.ceil(n / CAR_PAR_TOKEN);
export const SEUIL_CAR = 1500;            // une sortie plus courte n'est jamais élaguée (le renvoi ferait presque aussi long)
export const TOKENS_IMAGE = 1500;         // coût estimé d'une image dans une sortie d'outil
export const GARDE_JOURS = 14;            // les sorties écrites sur disque sont purgées au bout de ce délai

export const marqueurSortie = (outil, n, chemin) =>
  `[sortie de ${outil || 'outil'} élaguée, ${n} caractères, ${chemin ? `relire si besoin : ${chemin}` : "relancer l'outil si besoin"}]`;
export const estMarqueur = t => typeof t === 'string' && t.startsWith('[sortie de ') && /élaguée, \d+ caractères/.test(t.slice(0, 200));

const sur = s => String(s || '').replace(/[^\w.-]/g, '_').slice(0, 60) || 'x';
/** Dossier des sorties d'un fil : <tmp du projet>/sorties-outils/<fil> (lisible par l'agent : c'est son dossier temporaire). */
export const dossierSortiesFil = (tmpBase, fil) => join(tmpBase, 'sorties-outils', sur(fil || 'sans-fil'));

/** Écrit un texte sur disque ; rend le chemin, ou null si l'écriture échoue. Purge au passage les vieilles sorties. */
export function ecrireSortie(dossier, outil, texte, { nom = null } = {}) {
  try {
    mkdirSync(dossier, { recursive: true });
    const f = join(dossier, `${sur(outil)}-${nom ? sur(nom) : new Date().toISOString().replace(/[:.]/g, '-')}.txt`);
    writeFileSync(f, String(texte), 'utf8');
    return f;
  } catch { return null; }
}

/** Supprime les fichiers de sorties de plus de GARDE_JOURS jours dans un dossier (sans récursion). */
export function purgerSorties(dossier, jours = GARDE_JOURS) {
  let n = 0;
  try {
    const limite = Date.now() - jours * 86400000;
    for (const f of readdirSync(dossier)) { const p = join(dossier, f); try { if (statSync(p).isFile() && statSync(p).mtimeMs < limite) { unlinkSync(p); n++; } } catch {} }
  } catch {}
  return n;
}

// ---------- Session Claude Code (claude --resume) ----------

/** Cherche le fichier de la session `id` dans <racine>/.claude/projects/*; rend le chemin ou null. */
export function trouverSessionClaude(racine, id) {
  if (!racine || !id || !/^[\w-]+$/.test(String(id))) return null;
  const base = join(racine, '.claude', 'projects');
  try { for (const d of readdirSync(base)) { const f = join(base, d, `${id}.jsonl`); if (existsSync(f)) return f; } } catch {}
  return null;
}

const texteResultat = c => typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b?.type === 'text').map(b => b.text || '').join('\n') : '';
const nbImages = c => Array.isArray(c) ? c.filter(b => b?.type === 'image').length : 0;
const estPrompt = o => o?.type === 'user' && o?.message?.role === 'user' && !(Array.isArray(o.message.content) && o.message.content.some(b => b?.type === 'tool_result'))
  && !o.isMeta && !o.isSidechain;

/**
 * Analyse (sans rien modifier) d'une session Claude Code : quelles sorties d'outils on peut élaguer.
 * Règles (OpenCode) : les `protegerTokens` de sorties les plus récents et les 2 derniers échanges sont intouchables ; les
 * sorties plus anciennes de plus de SEUIL_CAR caractères sont candidates. Rend aussi le total (tokens) des sorties.
 */
// derniersEchanges (01/12) : nombre de derniers messages de l'utilisateur dont les sorties sont intouchables (2 par défaut).
// À froid (avant un tour), le nouveau message n'est pas encore dans la session : 1 suffit (il fera le second).
export function analyserSessionClaude(fichier, { protegerTokens = 40000, seuilCar = SEUIL_CAR, derniersEchanges = 2 } = {}) {
  const brut = readFileSync(fichier, 'utf8');
  const lignes = brut.split('\n');
  const recs = lignes.map(l => { if (!l.trim()) return null; try { return JSON.parse(l); } catch { return null; } });
  const noms = new Map();
  recs.forEach(o => { if (o?.type === 'assistant' && Array.isArray(o.message?.content)) for (const b of o.message.content) if (b?.type === 'tool_use') noms.set(b.id, b.name); });
  // Les 2 derniers vrais messages (prompts) de l'utilisateur : tout ce qui suit le plus ancien des deux est protégé.
  const prompts = []; recs.forEach((o, i) => { if (o && estPrompt(o)) prompts.push(i); });
  const nP = Math.max(1, derniersEchanges);
  const borneProtegee = prompts.length >= nP ? prompts[prompts.length - nP] : (prompts[0] ?? 0);
  const toutes = [];
  recs.forEach((o, i) => {
    if (o?.type !== 'user' || !Array.isArray(o.message?.content)) return;
    o.message.content.forEach((b, j) => {
      if (b?.type !== 'tool_result') return;
      const t = texteResultat(b.content), im = nbImages(b.content);
      const tokens = tok(t.length) + im * TOKENS_IMAGE;
      toutes.push({ i, j, id: b.tool_use_id, outil: noms.get(b.tool_use_id) || 'outil', car: t.length, images: im, tokens, deja: estMarqueur(t) || estMarqueur(typeof b.content === 'string' ? b.content : '') });
    });
  });
  let recents = 0, total = 0;
  const candidates = [];
  for (let k = toutes.length - 1; k >= 0; k--) {
    const x = toutes[k];
    if (x.deja) continue;
    total += x.tokens;
    const protege = x.i >= borneProtegee || recents < protegerTokens;
    recents += x.tokens;
    if (!protege && (x.car >= seuilCar || x.images)) candidates.push(x);
  }
  const gain = candidates.reduce((n, x) => n + x.tokens - tok(160), 0);
  return { fichier, recs, lignes, candidates, total_tokens: total, gain_tokens: Math.max(0, gain), nb_sorties: toutes.length, taille_octets: Buffer.byteLength(brut) };
}

/**
 * Applique l'analyse : chaque sortie candidate est écrite sur disque (dossier) puis remplacée par un renvoi ; l'original du
 * fichier de session est gardé à côté (« .avant-elagage », une seule copie). Écriture atomique ; refus si la session a été
 * modifiée depuis l'analyse (tour en cours). Rend { elagues, gain_tokens, ecrits, sauvegarde }.
 */
export function appliquerElagageSession(analyse, { dossier, ecrire = true } = {}) {
  const { fichier, recs, lignes, candidates } = analyse;
  if (!candidates.length) return { elagues: 0, gain_tokens: 0, ecrits: 0 };
  const m0 = statSync(fichier).mtimeMs;
  if (Date.now() - m0 < 3000) throw new Error('session modifiée à l’instant : élagage reporté');
  let ecrits = 0, gain = 0;
  const touchees = new Set();
  for (const x of candidates) {
    const o = recs[x.i], b = o.message.content[x.j];
    const t = texteResultat(b.content);
    let chemin = null;
    if (ecrire && dossier && t.length) { chemin = ecrireSortie(dossier, x.outil, t, { nom: String(x.id).slice(-12) }); if (chemin) ecrits++; }
    b.content = marqueurSortie(x.outil, t.length, chemin) + (x.images ? ` (${x.images} image(s) retirée(s))` : '');
    gain += x.tokens - tok(b.content.length);
    touchees.add(x.i);
  }
  for (const i of touchees) {
    const o = recs[i];
    delete o.toolUseResult; // copie d'affichage (l'API ne lit que message.content) : la garder doublerait le fichier
    lignes[i] = JSON.stringify(o);
  }
  if (statSync(fichier).mtimeMs !== m0) throw new Error('session modifiée pendant l’élagage : abandon');
  const sauvegarde = `${fichier}.avant-elagage`;
  try { copyFileSync(fichier, sauvegarde); } catch {}
  const tmp = `${fichier}.elagage.tmp`;
  writeFileSync(tmp, lignes.join('\n'), 'utf8');
  renameSync(tmp, fichier);
  return { elagues: candidates.length, gain_tokens: Math.max(0, gain), ecrits, sauvegarde };
}

// ---------- Historique OpenAI (modèles locaux, boucle d'outils de Jacquard) ----------

/**
 * Élague, dans un tableau de messages au format OpenAI, les vieux messages « tool » (hors `protegerTokens` récents), si le
 * gain atteint `gainMinTokens`. Modifie le tableau en place ; rend { elagues, gain_tokens }.
 */
export function elaguerMessagesOutils(msgs, { protegerTokens = 40000, gainMinTokens = 20000, dossier = null, seuilCar = SEUIL_CAR } = {}) {
  const noms = new Map();
  for (const m of msgs) for (const tc of m.tool_calls || []) noms.set(tc.id, tc.function?.name);
  let recents = 0, gain = 0; const cand = [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.role !== 'tool' || typeof m.content !== 'string' || estMarqueur(m.content)) continue;
    const t = tok(m.content.length);
    if (recents >= protegerTokens && m.content.length >= seuilCar) { cand.push(i); gain += t - tok(160); }
    recents += t;
  }
  if (!cand.length || gain < gainMinTokens) return { elagues: 0, gain_tokens: 0 };
  for (const i of cand) {
    const m = msgs[i], outil = noms.get(m.tool_call_id) || 'outil';
    const chemin = dossier ? ecrireSortie(dossier, outil, m.content, { nom: String(m.tool_call_id || i).slice(-12) }) : null;
    m.content = marqueurSortie(outil, m.content.length, chemin);
  }
  return { elagues: cand.length, gain_tokens: gain };
}
