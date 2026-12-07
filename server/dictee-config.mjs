// Réglages de la dictée (config/dictee.yaml), partagés par le serveur, l'appli de bureau et scripts/dictee-serveur.mjs.
import { existsSync, readFileSync, statSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FICHIER = join(ROOT, 'config', 'dictee.yaml');
const DEFAUT = {
  vocabulaire: ['Jacquard', 'L’utilisateur', 'NAS', 'Forgejo', 'Tailscale', 'Argon', 'Opus', 'Sonnet', 'Haiku', 'Fable', 'Claude Code', 'Antigravity', 'TP', 'M2', 'Octave', 'MATLAB', 'chantier', 'noyau', 'garde'],
  remplacements: {},
  serveur: { modele: 'ggml-large-v3-turbo-q8_0.bin', port: 8178, threads: 4, flash_attn: true },
  beam: 1,
  partiels_ms: 500,
};

let cache = null, lu = 0, mtime = 0;
export function dicteeConfig() {
  const now = Date.now();
  if (cache && now - lu < 30000) return cache;
  lu = now;
  try {
    const m = existsSync(FICHIER) ? statSync(FICHIER).mtimeMs : 0;
    if (cache && m === mtime) return cache;
    mtime = m;
    const c = m ? YAML.parse(readFileSync(FICHIER, 'utf8')) || {} : {};
    cache = { ...DEFAUT, ...c, serveur: { ...DEFAUT.serveur, ...(c.serveur || {}) } };
  } catch (e) {
    console.error('config/dictee.yaml illisible :', e.message);
    cache = cache || DEFAUT;
  }
  return cache;
}

// ---------------------------------------------------------------------------------------------------------------
// Lexique personnel de l’utilisateur (créé le 30/11/2026) : <dossier Suivi>/lexique-dictee.yaml (+ lexique-dictee-mots.txt).
// Données de l’utilisateur, pas du code : il vit dans Suivi, à côté du profil. Le serveur donne le dossier au démarrage
// (definirDossierLexique), JACQUARD_LEXIQUE_DIR le remplace (tests). Relu à chaud comme config/dictee.yaml.
//   - termes « prompt: true » : ajoutés à l'indice donné à whisper (dans la limite de prompt_max_caracteres) ;
//   - « entendu » : formes fautives remplacées par le terme ; « casse: true » : majuscules corrigées aussi ;
//   - mots inconnus de l’utilisateur (absents de lexique-dictee-mots.txt) à une lettre près d'un nom « casse: true » :
//     remplacés par ce nom (ex. « Novarobot » → « Novarobo »). Un mot qu'il emploie déjà n'est jamais touché ;
//   - « ambigu » + « indices » : un vrai mot (« cloud », « load ») n'est remplacé que si un indice est à 8 mots au plus
//     (« demande à cloud » reste, « cloud avec Opus » → « Claude avec Opus »). Indices : débuts de mots, sans accents.
// Modifiable depuis Réglages › Dictée (lexiqueEdition / modifierLexique) : une copie du fichier est gardée avant chaque
// changement dans Suivi/_historique/lexique-dictee/.
// Niveaux : seules les lignes N1 et N2 sont lues (lexique_niveau_max dans config/dictee.yaml : N1 pour exclure le perso).
// Une ligne N3, ou sans niveau, est ignorée : le lexique ne doit rien contenir de privé.
let dossierLexique = process.env.JACQUARD_LEXIQUE_DIR || null;
let lex = null, lexLu = 0, lexCle = '';
export function definirDossierLexique(dossier) {
  dossierLexique = process.env.JACQUARD_LEXIQUE_DIR || dossier || null; lex = null;
}
const NIVEAUX = { N1: 1, N2: 2 };
const sansAccent = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
function mtimeDe(f) { try { return existsSync(f) ? statSync(f).mtimeMs : 0; } catch { return 0; } }
export function lexique() {
  const now = Date.now();
  if (lex && now - lexLu < 30000) return lex;
  lexLu = now;
  const conf = dicteeConfig();
  const fy = dossierLexique ? join(dossierLexique, 'lexique-dictee.yaml') : null;
  const fm = dossierLexique ? join(dossierLexique, 'lexique-dictee-mots.txt') : null;
  const cle = `${fy}|${mtimeDe(fy)}|${mtimeDe(fm)}|${conf.lexique_niveau_max || 'N2'}|${mtime}`;
  if (lex && cle === lexCle) return lex;
  lexCle = cle;
  const max = NIVEAUX[String(conf.lexique_niveau_max || 'N2').toUpperCase()] || 2;
  let termes = [], ignores = 0;
  try {
    if (fy && existsSync(fy)) {
      const y = YAML.parse(readFileSync(fy, 'utf8')) || {};
      for (const t of Array.isArray(y.termes) ? y.termes : []) {
        const n = NIVEAUX[String(t?.niveau || '').toUpperCase()];
        if (!t?.terme || !n || n > max) { ignores++; continue; }
        const liste = v => (Array.isArray(v) ? v : []).map(String).filter(Boolean);
        termes.push({ terme: String(t.terme), niveau: String(t.niveau).toUpperCase(), famille: t.famille ? String(t.famille) : '', prompt: t.prompt === true, casse: t.casse === true, entendu: liste(t.entendu), ambigu: liste(t.ambigu), indices: liste(t.indices) });
      }
    }
  } catch (e) { console.error('lexique de dictée illisible :', e.message); termes = lex?.termes || []; }
  let mots = new Set();
  try { if (fm && existsSync(fm)) mots = new Set(readFileSync(fm, 'utf8').split(/\r?\n/).filter(l => l && !l.startsWith('#')).map(sansAccent)); } catch {}
  lex = { termes, mots, ignores, correcteur: null };
  return lex;
}

// « Prompt » whisper : les termes « prompt » du lexique (ou, sans lexique, le vocabulaire de config/dictee.yaml), sans
// doublon, dans la limite de prompt_max_caracteres, puis la fin du texte déjà dicté (suite de phrase cohérente).
// Banc du 30/11 (etat/lexique-dictee/banc) : passer de ~30 à ~40 termes rendait whisper moins bon (mots de la liste
// recopiés dans le texte) ; la précision gagnée vient des corrections. Garder ~30 termes « prompt ».
export function promptDictee(contexte = '') {
  const c = dicteeConfig(), max = Number(c.prompt_max_caracteres) || 300;
  const vus = new Set(), liste = [];
  let long = 0;
  // Ordre : celui de la liste de config/dictee.yaml d'abord (banc 2 du 30/11 : même liste dans un autre ordre = 61 % de
  // termes justes au lieu de 71 %), puis les autres termes « prompt » dans l'ordre du fichier.
  const rang = new Map((c.vocabulaire || []).map((m, i) => [String(m).toLowerCase().replace(/\s+/g, ''), i]));
  const duLexique = lexique().termes.filter(t => t.prompt).map(t => t.terme)
    .map((m, i) => [m, rang.get(m.toLowerCase().replace(/\s+/g, '')) ?? 1000 + i]).sort((a, b) => a[1] - b[1]).map(x => x[0]);
  for (const m of (duLexique.length ? duLexique : c.vocabulaire || []).map(String).filter(Boolean)) {
    const k = m.toLowerCase();
    if (vus.has(k) || long + m.length + 2 > max) continue;
    vus.add(k); liste.push(m); long += m.length + 2;
  }
  const v = liste.join(', ');
  return `${v ? v + '.' : ''} ${String(contexte || '').slice(-200)}`.trim();
}

const echapper = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const espaces = s => s.replace(/\s+/g, ' ').trim().toLowerCase();
const distance = (a, b) => {
  if (Math.abs(a.length - b.length) > 2) return 9;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
};
// Un seul passage : toutes les formes (remplacements de config/dictee.yaml + lexique), les plus longues d'abord.
function correcteur() {
  const L = lexique();
  if (L.correcteur && L.correcteur.conf === cache) return L.correcteur;
  const table = new Map();
  const ajouter = (de, vers) => { const k = espaces(de); if (k && !table.has(k)) table.set(k, String(vers)); };
  // Le lexique de l’utilisateur passe avant les remplacements généraux de config/dictee.yaml.
  for (const t of L.termes) for (const e of t.entendu) ajouter(e, t.terme);
  for (const [de, vers] of Object.entries(dicteeConfig().remplacements || {})) ajouter(de, vers);
  for (const t of L.termes) if (t.casse) ajouter(t.terme, t.terme);
  const formes = [...table.keys()].sort((a, b) => b.length - a.length).map(k => echapper(k).replace(/ /g, '\\s+'));
  const re = formes.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${formes.join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null;
  // Rapprochement à une lettre près : noms « casse » d'un seul mot, 5 lettres et plus.
  const proches = L.termes.filter(t => t.casse && /^[\p{L}\p{N}]{5,}$/u.test(t.terme)).map(t => ({ terme: t.terme, n: sansAccent(t.terme) }));
  // Mots ambigus (« cloud ») : remplacés seulement avec un indice proche.
  const ambigus = new Map();
  for (const t of L.termes) for (const a of t.ambigu) ambigus.set(sansAccent(a), { terme: t.terme, indices: t.indices.map(sansAccent).filter(Boolean) });
  L.correcteur = { conf: cache, re, table, proches, ambigus };
  return L.correcteur;
}
function corrigerAmbigus(t, ambigus) {
  const mots = [...t.matchAll(/[\p{L}\p{N}]+/gu)];
  let out = '', pos = 0;
  mots.forEach((m, i) => {
    const a = ambigus.get(sansAccent(m[0]));
    if (!a || !a.indices.length) return;
    const voisins = mots.slice(Math.max(0, i - 8), i + 9).filter((_, j) => j !== Math.min(i, 8)).map(x => sansAccent(x[0]));
    if (!voisins.some(v => a.indices.some(ind => v.startsWith(ind)))) return;
    out += t.slice(pos, m.index) + a.terme; pos = m.index + m[0].length;
  });
  return out + t.slice(pos);
}
export function corrigerDictee(texte) {
  let t = String(texte || '').replace(/\s+/g, ' ').trim();
  const C = correcteur(), mots = lexique().mots;
  if (C.re) t = t.replace(C.re, m => C.table.get(espaces(m)) ?? m);
  if (C.ambigus.size) t = corrigerAmbigus(t, C.ambigus);
  if (C.proches.length && mots.size) {
    t = t.replace(/[\p{L}\p{N}]{5,}/gu, m => {
      const n = sansAccent(m);
      if (mots.has(n) || C.table.has(m.toLowerCase())) return m;
      let best = null, nb = 0;
      for (const p of C.proches) {
        if (p.n === n) return m;
        const d = distance(n, p.n);
        if (d <= (p.n.length >= 8 ? 2 : 1)) { if (!best || d < best.d) { best = { ...p, d }; nb = 1; } else if (d === best.d) nb++; }
      }
      return best && nb === 1 ? best.terme : m;
    });
  }
  return t;
}

// ---------- Édition depuis Réglages › Dictée ----------
// Chaque terme tient sur une ligne du fichier (« - { terme: …, … } ») : ajouter, modifier ou retirer touche cette ligne
// seulement, les commentaires et le classement restent. Copie du fichier avant chaque changement (Suivi/_historique).
export function lexiqueEdition() {
  const L = lexique(), c = dicteeConfig();
  return { dossier: dossierLexique, fichier: dossierLexique ? join(dossierLexique, 'lexique-dictee.yaml') : null, termes: L.termes, mots: L.mots.size, ignores: L.ignores, indice: promptDictee(), indice_max: Number(c.prompt_max_caracteres) || 450 };
}
const plain = s => /^[\p{L}\p{N}][\p{L}\p{N} .'’+-]*$/u.test(s) && !/^(true|false|null|yes|no|on|off|~|[\d.+-]+)$/i.test(s) && !/[.]$/.test(s) ? s : JSON.stringify(s);
export function ligneTerme(t) {
  const champs = [`terme: ${plain(t.terme)}`, `niveau: ${t.niveau}`];
  if (t.famille) champs.push(`famille: ${plain(t.famille)}`);
  if (t.prompt) champs.push('prompt: true');
  if (t.casse) champs.push('casse: true');
  for (const k of ['entendu', 'ambigu', 'indices']) if (t[k]?.length) champs.push(`${k}: [${t[k].map(plain).join(', ')}]`);
  return `  - { ${champs.join(', ')} }`;
}
const nettoyer = v => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[,;\n]/)).map(x => String(x).replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, 60);
// op = { action: 'ajouter' | 'modifier' | 'retirer', terme, ancien?, niveau, famille, prompt, casse, entendu, ambigu, indices }
export function modifierLexique(op = {}) {
  if (!dossierLexique) throw new Error('dossier Suivi inconnu : lexique indisponible');
  const f = join(dossierLexique, 'lexique-dictee.yaml');
  const terme = String(op.terme || '').replace(/\s+/g, ' ').trim();
  const ancien = String(op.ancien || terme).trim();
  if (!terme || terme.length > 80) throw new Error('terme manquant ou trop long');
  const t = { terme, niveau: String(op.niveau || 'N1').toUpperCase(), famille: String(op.famille || 'reglages').trim(), prompt: op.prompt === true, casse: op.casse === true, entendu: nettoyer(op.entendu), ambigu: nettoyer(op.ambigu), indices: nettoyer(op.indices) };
  if (op.action !== 'retirer' && !NIVEAUX[t.niveau]) throw new Error('niveau N1 ou N2 seulement : rien de privé (N3) dans le lexique');
  const texte = existsSync(f) ? readFileSync(f, 'utf8') : '# Lexique personnel de l’utilisateur pour la dictée de Jacquard (voir server/dictee-config.mjs).\ntermes:\n';
  const lignes = texte.split(/\r?\n/);  // fichier enregistré sous Windows (CRLF) : réécrit en LF
  const cle = s => { try { const y = YAML.parse(s.replace(/^\s*-\s*/, '')); return y && typeof y === 'object' ? String(y.terme ?? '').toLowerCase() : null; } catch { return null; } };
  const idx = lignes.findIndex(l => /^\s*-\s*\{/.test(l) && cle(l) === ancien.toLowerCase());
  const existe = lignes.findIndex(l => /^\s*-\s*\{/.test(l) && cle(l) === terme.toLowerCase());
  if (op.action === 'ajouter') {
    if (existe >= 0) throw new Error(`« ${terme} » est déjà dans le lexique : modifie-le`);
    if (!lignes.some(l => /^# --- Ajoutés depuis Réglages ---/.test(l))) { while (lignes.length && lignes.at(-1) === '') lignes.pop(); lignes.push('', '  # --- Ajoutés depuis Réglages ---', ''); }
    while (lignes.length && lignes.at(-1) === '') lignes.pop();
    lignes.push(ligneTerme(t), '');
  } else if (op.action === 'modifier' || op.action === 'retirer') {
    if (idx < 0) throw new Error(`« ${ancien} » introuvable sur une ligne du lexique (fichier modifié à la main ?)`);
    if (op.action === 'modifier' && existe >= 0 && existe !== idx) throw new Error(`« ${terme} » existe déjà`);
    if (op.action === 'retirer') lignes.splice(idx, 1); else lignes[idx] = ligneTerme(t);
  } else throw new Error('action inconnue');
  const nouveau = lignes.join('\n');
  const y = YAML.parse(nouveau);  // le fichier doit rester lisible, sinon rien n'est écrit
  if (!Array.isArray(y?.termes)) throw new Error('lexique illisible après modification : rien écrit');
  if (op.action !== 'retirer' && !y.termes.some(x => String(x?.terme) === terme)) throw new Error('modification non relue : rien écrit');
  if (existsSync(f)) {
    const h = join(dossierLexique, '_historique', 'lexique-dictee');
    mkdirSync(h, { recursive: true });
    copyFileSync(f, join(h, `lexique-dictee-${new Date().toISOString().replace(/[:.]/g, '-')}.yaml`));
  }
  writeFileSync(f, nouveau);
  lex = null;
  return lexiqueEdition();
}

// Binaire whisper-server : la version Vulkan (carte graphique) si elle est installée, sinon l'ancienne (processeur).
export function binaireWhisper() {
  const exe = process.platform === 'win32' ? '.exe' : '';
  const cands = [
    process.env.JACQUARD_WHISPER_BIN,
    join(ROOT, 'tools', 'whisper-vulkan', `whisper-server${exe}`),
    join(ROOT, 'tools', 'whisper', 'bin', 'Release', `whisper-server${exe}`),
  ].filter(Boolean);
  return cands.find(f => existsSync(f)) || null;
}

export function modeleWhisper() {
  const dir = join(ROOT, 'tools', 'whisper');
  const cands = [
    process.env.JACQUARD_WHISPER_MODEL,
    join(dir, dicteeConfig().serveur.modele || ''),
    join(dir, 'ggml-large-v3-turbo-q8_0.bin'),
    join(dir, 'ggml-large-v3-turbo-q5_0.bin'),
    join(dir, 'ggml-large-v3-turbo.bin'),
  ].filter(Boolean);
  return cands.find(f => existsSync(f) && statSync(f).isFile()) || null;
}

// Champs communs envoyés à /inference de whisper-server (ils restent mémorisés par le serveur : on les renvoie tous).
export function champsInference(lang = 'fr', contexte = '') {
  const c = dicteeConfig();
  return {
    response_format: 'json',
    language: lang,
    temperature: '0',
    beam_size: String(Number(c.beam) > 1 ? Number(c.beam) : -1),
    prompt: promptDictee(contexte),
  };
}

// Chauffe : la toute première transcription prépare la carte graphique (~2 s). On la fait dès le démarrage du serveur,
// sur 1 s de silence, pour que la première vraie dictée soit déjà rapide. Réessaie le temps que le modèle se charge.
export async function chaufferWhisper(base, essais = 60) {
  const n = 16000, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < essais; i++) {
    await new Promise(r => setTimeout(r, 1000));
    try {
      const fd = new FormData();
      fd.append('file', new Blob([b], { type: 'audio/wav' }), 'chauffe.wav');
      for (const [k, v] of Object.entries(champsInference())) fd.append(k, v);
      const r = await fetch(`${base}/inference`, { method: 'POST', body: fd, signal: AbortSignal.timeout(30000) });
      if (r.ok) return true;
    } catch {}
  }
  return false;
}
