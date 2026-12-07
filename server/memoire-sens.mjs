// Mémoire vectorielle des conversations archivées (recherche « par le sens »), 100 % locale, sans dépendance ni modèle
// téléchargé : analyse sémantique latente (LSA). Chaque message de l’utilisateur ou d'une IA (pas les sorties d'outils) est
// découpé en morceaux ; un morceau devient un vecteur de K dimensions appris sur SES conversations (TF-IDF puis SVD
// tronquée randomisée). Des mots qui apparaissent dans les mêmes contextes (« candidature », « CV », « entretien »)
// se rapprochent : une question formulée autrement que dans le fil le retrouve quand même, ce que le plein texte rate.
//
// Pourquoi pas un modèle neuronal (e5, MiniLM via transformers.js / ONNX) : il faudrait télécharger le moteur et le
// modèle (des centaines de Mo) et charger le NAS (Pentium 8505) ; la LSA tourne dans l'image actuelle (node:sqlite),
// s'entraîne en ~20 s sur ~28 000 morceaux et répond en quelques dizaines de ms. L'interface « plongement »
// (plonger / modele.k) reste la même si un modèle local arrive un jour (voir docs/memoire-vectorielle.md).
//
// Données : index DÉRIVÉ data/conversations-sens.db, construit depuis l'index plein texte (data/conversations-recherche.db,
// qui écarte déjà doublons et fils privés). Il ne contient aucun message ni extrait : vocabulaire (racines de mots vus au
// moins deux fois), matrice de projection, vecteurs quantifiés (int8) et positions (ligne, début/fin du morceau) ; les extraits sont relus dans l'index plein texte au
// moment de la réponse. N3 : un morceau qui touche un sujet privé (config/prive.yaml) est marqué à l'indexation ET
// re-testé à chaque réponse avec la liste du moment ; sans tout_voir, son extrait est masqué (comme chercher_conversations).
// Incrémental : seuls les messages ajoutés depuis le dernier passage (rowid de l'index plein texte) sont projetés ;
// le modèle est réappris quand le corpus a grossi de moitié (ou --reapprendre), et les vecteurs disparus sont retirés.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { detecteurN3 } from './prive.mjs';
import { periodeDe, requeteFts, chercherConversations } from './recherche-conversations.mjs';

// k = 256 : mesuré sur l'archive réelle (29/11), 128 → 256 fait passer le rappel du sens seul de 46 à 61 % (titres).
export const PARAMS = { k: 256, sur: 16, puissance: 2, dfMin: 2, dfMaxPart: 0.35, vocabMax: 30000, morceau: 1200, morceauxMax: 6, minCar: 25, beta: -0.5, poidsMorceau: 0.5, poidsSensMixte: 0.5, reapprendreSi: 0.5, graine: 1234 };

// ---------------- Texte → termes ----------------
const STOP = new Set(`les des une est pas que qui dans pour sur par avec plus tout tous toute toutes mais ont son ses aux cette ces elle ils elles nous vous leur leurs lui sont etre avoir fait faire comme bien aussi donc alors encore deja tres peu moi toi mon ton mes tes notre votre nos vos meme sans sous entre vers chez apres avant quand comment pourquoi quoi dont ainsi car puis peut faut sera etait avait cela ceci celle celui ceux cet ici oui non ok voila juste trop rien autre autres chaque quel quelle quels quelles lequel laquelle the and for are was were this that with from have has had not but you your they their them what which when where who will would can could should into about there here than then just also only some any all its our out more most other such very been being does did doing done get got make made use used using like want need let see now new one two way well how why yes ill ive dont cest jai quil quelle sil nest ete veux vais va vas fais dit dire voir mettre peux pouvez avez etes suis sommes etaient avons auront aura serait seraient`.split(/\s+/));
const sansAccents = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
// Racine grossière (français/anglais) : pluriels et terminaisons fréquentes, puis 9 caractères au plus.
function racine(w) {
  if (w.length > 5) w = w.replace(/(ements?|ations?|issements?|euses?|ements?|ments?)$/, m => (w.length - m.length >= 4 ? '' : m));
  if (w.length > 4) w = w.replace(/(es|s|x)$/, m => (w.length - m.length >= 4 ? '' : m));
  if (w.length > 5) w = w.replace(/(ee|e|er|ez|ing|ed)$/, m => (w.length - m.length >= 4 ? '' : m));
  return w.slice(0, 9);
}
export function termes(texte) {
  const out = [];
  for (const brut of sansAccents(texte).replace(/https?:\/\/\S+/g, ' ').split(/[^a-z0-9]+/)) {
    if (brut.length < 3 || brut.length > 30 || STOP.has(brut) || /^\d+$/.test(brut) || /^[0-9a-f]{12,}$/.test(brut)) continue;
    out.push(racine(brut));
  }
  return out;
}
// Morceaux d'un message : fenêtres de ~PARAMS.morceau caractères coupées sur une fin de paragraphe ou de phrase.
export function morceaux(texte, { taille = PARAMS.morceau, max = PARAMS.morceauxMax, minCar = PARAMS.minCar } = {}) {
  const s = String(texte || '');
  const out = [];
  let i = 0;
  while (i < s.length && out.length < max) {
    let j = Math.min(s.length, i + taille);
    if (j < s.length) { const c = Math.max(s.lastIndexOf('\n\n', j), s.lastIndexOf('. ', j), s.lastIndexOf('\n', j)); if (c > i + taille / 2) j = c + 1; }
    if (s.slice(i, j).trim().length >= minCar) out.push([i, j]);
    i = j;
  }
  return out;
}

// ---------------- Algèbre (matrices denses en ligne, Float64Array) ----------------
function prng(graine) { let s = graine >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function gauss(r) { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }
// A (creuse, lignes = morceaux) × X (m×l) → n×l
function AX(A, X, l) { const Y = new Float64Array(A.n * l); for (let i = 0; i < A.n; i++) { const o = i * l; for (let p = A.ptr[i]; p < A.ptr[i + 1]; p++) { const a = A.val[p], q = A.col[p] * l; for (let c = 0; c < l; c++) Y[o + c] += a * X[q + c]; } } return Y; }
// Aᵀ × Y (n×l) → m×l
function AtY(A, Y, l) { const Z = new Float64Array(A.m * l); for (let i = 0; i < A.n; i++) { const o = i * l; for (let p = A.ptr[i]; p < A.ptr[i + 1]; p++) { const a = A.val[p], q = A.col[p] * l; for (let c = 0; c < l; c++) Z[q + c] += a * Y[o + c]; } } return Z; }
// Orthonormalise les colonnes (Gram-Schmidt modifié, sur une copie par colonnes).
function orth(Y, n, l) {
  const C = Array.from({ length: l }, (_, c) => { const v = new Float64Array(n); for (let i = 0; i < n; i++) v[i] = Y[i * l + c]; return v; });
  for (let c = 0; c < l; c++) {
    const v = C[c];
    for (let d = 0; d < c; d++) { const u = C[d]; let s = 0; for (let i = 0; i < n; i++) s += u[i] * v[i]; for (let i = 0; i < n; i++) v[i] -= s * u[i]; }
    let nr = 0; for (let i = 0; i < n; i++) nr += v[i] * v[i]; nr = Math.sqrt(nr) || 1;
    for (let i = 0; i < n; i++) v[i] /= nr;
  }
  const Q = new Float64Array(n * l); for (let c = 0; c < l; c++) { const v = C[c]; for (let i = 0; i < n; i++) Q[i * l + c] = v[i]; } return Q;
}
// Valeurs/vecteurs propres d'une matrice symétrique l×l (Jacobi cyclique). Renvoie { val, vec (colonnes) } triés décroissants.
function jacobi(M, l) {
  const a = Float64Array.from(M), V = new Float64Array(l * l); for (let i = 0; i < l; i++) V[i * l + i] = 1;
  for (let balayage = 0; balayage < 60; balayage++) {
    let off = 0; for (let p = 0; p < l; p++) for (let q = p + 1; q < l; q++) off += a[p * l + q] ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < l; p++) for (let q = p + 1; q < l; q++) {
      const apq = a[p * l + q]; if (Math.abs(apq) < 1e-300) continue;
      const th = (a[q * l + q] - a[p * l + p]) / (2 * apq);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < l; k++) { const akp = a[k * l + p], akq = a[k * l + q]; a[k * l + p] = c * akp - s * akq; a[k * l + q] = s * akp + c * akq; }
      for (let k = 0; k < l; k++) { const apk = a[p * l + k], aqk = a[q * l + k]; a[p * l + k] = c * apk - s * aqk; a[q * l + k] = s * apk + c * aqk; }
      for (let k = 0; k < l; k++) { const vkp = V[k * l + p], vkq = V[k * l + q]; V[k * l + p] = c * vkp - s * vkq; V[k * l + q] = s * vkp + c * vkq; }
    }
  }
  const ordre = [...Array(l).keys()].sort((x, y) => a[y * l + y] - a[x * l + x]);
  return { val: ordre.map(i => a[i * l + i]), vec: ordre.map(i => { const v = new Float64Array(l); for (let k = 0; k < l; k++) v[k] = V[k * l + i]; return v; }) };
}

// ---------------- Apprentissage ----------------
// docs : listes de termes. Renvoie le modèle { k, termes: Map(terme → [index, idf]), V: Float32Array(m×k), sigma }.
export function apprendre(docs, p = PARAMS) {
  const df = new Map();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) || 0) + 1);
  const n = docs.length, maxDf = Math.max(p.dfMin, Math.floor(n * p.dfMaxPart));
  const voc = [...df].filter(([, f]) => f >= p.dfMin && f <= maxDf).sort((a, b) => b[1] - a[1]).slice(0, p.vocabMax);
  const termesM = new Map(voc.map(([t, f], i) => [t, [i, Math.log((n + 1) / (f + 1)) + 1]]));
  const m = termesM.size;
  const A = matrice(docs, termesM);
  const k = Math.max(1, Math.min(p.k, m - 1, n - 1)), l = Math.min(k + p.sur, m, n);
  const r = prng(p.graine);
  const Om = new Float64Array(m * l); for (let i = 0; i < Om.length; i++) Om[i] = gauss(r);
  let Y = orth(AX(A, Om, l), n, l);
  for (let q = 0; q < p.puissance; q++) { const Z = orth(AtY(A, Y, l), m, l); Y = orth(AX(A, Z, l), n, l); }
  const W = AtY(A, Y, l); // m×l = Bᵀ
  const C = new Float64Array(l * l);
  for (let j = 0; j < m; j++) { const o = j * l; for (let a = 0; a < l; a++) { const x = W[o + a]; if (!x) continue; for (let b = a; b < l; b++) C[a * l + b] += x * W[o + b]; } }
  for (let a = 0; a < l; a++) for (let b = 0; b < a; b++) C[a * l + b] = C[b * l + a];
  const { val, vec } = jacobi(C, l);
  const sigma = val.slice(0, k).map(v => Math.sqrt(Math.max(v, 1e-12)));
  // V = W U / σ, puis poids σ^β : le plongement x · V d’un morceau appris vaut u·σ^(1+β).
  const V = new Float32Array(m * k);
  for (let j = 0; j < m; j++) { const o = j * l; for (let c = 0; c < k; c++) { const u = vec[c]; let s = 0; for (let a = 0; a < l; a++) s += W[o + a] * u[a]; V[j * k + c] = s / sigma[c] * Math.pow(sigma[c], p.beta); } }
  return { k, termes: termesM, V, sigma, docs: n };
}
function vecteurTfidf(termesDoc, termesM) {
  const tf = new Map();
  for (const t of termesDoc) { const e = termesM.get(t); if (e) tf.set(e[0], (tf.get(e[0]) || 0) + 1); }
  const idf = new Map(); for (const t of termesDoc) { const e = termesM.get(t); if (e) idf.set(e[0], e[1]); }
  let nr = 0; const out = [];
  for (const [j, f] of tf) { const w = (1 + Math.log(f)) * idf.get(j); out.push([j, w]); nr += w * w; }
  nr = Math.sqrt(nr) || 1; for (const x of out) x[1] /= nr;
  return out.sort((a, b) => a[0] - b[0]);
}
function matrice(docs, termesM) {
  const ptr = new Int32Array(docs.length + 1), cols = [], vals = [];
  docs.forEach((d, i) => { for (const [j, w] of vecteurTfidf(d, termesM)) { cols.push(j); vals.push(w); } ptr[i + 1] = cols.length; });
  return { n: docs.length, m: termesM.size, ptr, col: Int32Array.from(cols), val: Float64Array.from(vals) };
}
// Plongement d'un texte (déjà découpé en termes) : vecteur unitaire de k dimensions, ou null si aucun terme connu.
export function plonger(modele, termesDoc) {
  const x = vecteurTfidf(termesDoc, modele.termes);
  if (!x.length) return null;
  const k = modele.k, e = new Float32Array(k);
  for (const [j, w] of x) { const o = j * k; for (let c = 0; c < k; c++) e[c] += w * modele.V[o + c]; }
  let nr = 0; for (let c = 0; c < k; c++) nr += e[c] * e[c]; nr = Math.sqrt(nr);
  if (!nr) return null;
  for (let c = 0; c < k; c++) e[c] /= nr;
  return e;
}
const quantifier = e => { const q = new Int8Array(e.length); for (let c = 0; c < e.length; c++) q[c] = Math.max(-127, Math.min(127, Math.round(e[c] * 127))); return q; };

// ---------------- Base dérivée ----------------
export function ouvrirSens(fichier) {
  mkdirSync(dirname(fichier), { recursive: true });
  const db = new DatabaseSync(fichier);
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS meta (cle TEXT PRIMARY KEY, valeur TEXT);
    CREATE TABLE IF NOT EXISTS modele (id INTEGER PRIMARY KEY CHECK (id = 1), k INTEGER, termes TEXT, v BLOB, sigma TEXT, docs INTEGER, appris_le TEXT, params TEXT);
    CREATE TABLE IF NOT EXISTS vecs (id INTEGER PRIMARY KEY, msg INTEGER NOT NULL, cle TEXT NOT NULL, ligne INTEGER, debut INTEGER, fin INTEGER, n3 INTEGER DEFAULT 0, v BLOB NOT NULL);
    CREATE INDEX IF NOT EXISTS vecs_msg ON vecs(msg);`);
  return db;
}
const metaGet = (db, k) => db.prepare('SELECT valeur FROM meta WHERE cle = ?').get(k)?.valeur ?? null;
const metaSet = (db, k, v) => db.prepare('INSERT INTO meta (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur').run(k, String(v));
function lireModele(db) {
  const r = db.prepare('SELECT * FROM modele WHERE id = 1').get();
  if (!r) return null;
  const termes = new Map(Object.entries(JSON.parse(r.termes)));
  const b = r.v; const V = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  return { k: r.k, termes, V, sigma: JSON.parse(r.sigma), docs: r.docs, appris_le: r.appris_le };
}
function ecrireModele(db, mo, p) {
  db.prepare('INSERT OR REPLACE INTO modele (id, k, termes, v, sigma, docs, appris_le, params) VALUES (1, ?, ?, ?, ?, ?, ?, ?)')
    .run(mo.k, JSON.stringify(Object.fromEntries(mo.termes)), Buffer.from(mo.V.buffer, mo.V.byteOffset, mo.V.byteLength), JSON.stringify(mo.sigma), mo.docs, new Date().toISOString(), JSON.stringify(p));
}

// Morceaux à indexer depuis l'index plein texte : messages de l’utilisateur et des IA (pas d'outils, pas de système).
function* lireMessages(fts, depuis = 0) {
  const it = fts.prepare(`SELECT rowid, texte, cle, ligne FROM msgs WHERE rowid > ? AND role IN ('user', 'assistant') ORDER BY rowid`).iterate(depuis);
  for (const r of it) yield r;
}

// Met la mémoire à jour. Renvoie { morceaux_ajoutes, retires, reappris, total, duree_ms, apprentissage_ms }.
export function mettreAJourSens(fichierFts, fichierSens, { prive = {}, reapprendre = false, params = PARAMS } = {}) {
  const t0 = Date.now();
  if (!existsSync(fichierFts)) throw new Error("index plein texte absent (construit par la routine capter-conversations)");
  const fts = new DatabaseSync(fichierFts, { readOnly: true });
  const db = ouvrirSens(fichierSens);
  const det = detecteurN3(prive);
  try {
    // 1) Retirer les vecteurs dont le message a disparu de l'index plein texte (doublon, fil devenu privé, fil réindexé).
    const vivants = new Set(fts.prepare(`SELECT rowid FROM msgs WHERE role IN ('user', 'assistant')`).all().map(r => r.rowid));
    const morts = [...new Set(db.prepare('SELECT DISTINCT msg FROM vecs').all().map(r => r.msg))].filter(x => !vivants.has(x));
    db.exec('BEGIN');
    const del = db.prepare('DELETE FROM vecs WHERE msg = ?'); for (const x of morts) del.run(x);
    db.exec('COMMIT');
    // 2) Réapprendre ? (pas de modèle, demandé, ou corpus grossi de plus de la moitié depuis l'apprentissage)
    let mo = lireModele(db);
    const total0 = db.prepare('SELECT COUNT(*) n FROM vecs').get().n;
    const dernier = Number(metaGet(db, 'dernier_rowid') || 0);
    const enAttente = fts.prepare(`SELECT COUNT(*) n FROM msgs WHERE rowid > ? AND role IN ('user', 'assistant')`).get(dernier).n;
    const doitApprendre = reapprendre || !mo || (mo.docs > 0 && total0 + enAttente > mo.docs * (1 + params.reapprendreSi));
    let apprentissage_ms = 0, ajoutes = 0;
    const ins = db.prepare('INSERT INTO vecs (msg, cle, ligne, debut, fin, n3, v) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const indexer = (r, mod) => {
      for (const [d, f] of morceaux(r.texte, params)) {
        const bout = r.texte.slice(d, f);
        const e = plonger(mod, termes(bout)); if (!e) continue;
        ins.run(r.rowid, r.cle, r.ligne, d, f, det.test(bout) ? 1 : 0, Buffer.from(quantifier(e).buffer)); ajoutes++;
      }
    };
    if (doitApprendre) {
      const ta = Date.now();
      const docs = [];
      for (const r of lireMessages(fts, 0)) for (const [d, f] of morceaux(r.texte, params)) { const t = termes(r.texte.slice(d, f)); if (t.length >= 3) docs.push(t); }
      if (docs.length < 20) return { morceaux_ajoutes: 0, retires: morts.length, reappris: false, total: total0, duree_ms: Date.now() - t0, note: 'corpus trop petit pour apprendre (20 morceaux au moins)' };
      mo = apprendre(docs, params);
      apprentissage_ms = Date.now() - ta;
      db.exec('BEGIN');
      try {
        ecrireModele(db, mo, params);
        db.exec('DELETE FROM vecs');
        let mx = 0; for (const r of lireMessages(fts, 0)) { indexer(r, mo); mx = r.rowid; }
        metaSet(db, 'dernier_rowid', mx); metaSet(db, 'maj', new Date().toISOString());
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    } else {
      db.exec('BEGIN');
      try {
        let mx = dernier; for (const r of lireMessages(fts, dernier)) { indexer(r, mo); mx = r.rowid; }
        metaSet(db, 'dernier_rowid', mx); if (ajoutes || morts.length) metaSet(db, 'maj', new Date().toISOString());
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
    const total = db.prepare('SELECT COUNT(*) n FROM vecs').get().n;
    return { morceaux_ajoutes: ajoutes, retires: morts.length, reappris: doitApprendre, total, termes: mo.termes.size, k: mo.k, duree_ms: Date.now() - t0, ...(doitApprendre ? { apprentissage_ms } : {}) };
  } finally { db.close(); fts.close(); }
}

// ---------------- Recherche ----------------
// Cache en mémoire du serveur (modèle + vecteurs), relu si la base a changé, libéré après 15 min sans recherche.
let cache = null;
function charger(fichierSens) {
  const st = statSync(fichierSens);
  const wal = (() => { try { return statSync(fichierSens + '-wal').mtimeMs; } catch { return 0; } })();
  const sig = `${fichierSens}:${st.mtimeMs}:${wal}`;
  if (cache?.sig === sig) { cache.vu = Date.now(); return cache; }
  const db = new DatabaseSync(fichierSens, { readOnly: true });
  try {
    const mo = lireModele(db);
    if (!mo) throw new Error('mémoire par le sens pas encore apprise (routine capter-conversations)');
    const rows = db.prepare('SELECT msg, cle, ligne, debut, fin, n3, v FROM vecs').all();
    const k = mo.k, Q = new Int8Array(rows.length * k);
    rows.forEach((r, i) => Q.set(new Int8Array(r.v.buffer, r.v.byteOffset, k), i * k));
    // Centre de chaque conversation (moyenne de ses morceaux, normalisée) : « de quoi parle ce fil dans l'ensemble ».
    const convIdx = new Map(); rows.forEach(r => { if (!convIdx.has(r.cle)) convIdx.set(r.cle, convIdx.size); });
    const cent = new Float32Array(convIdx.size * k);
    rows.forEach((r, i) => { const o = convIdx.get(r.cle) * k; for (let c = 0; c < k; c++) cent[o + c] += Q[i * k + c]; });
    for (let j = 0; j < convIdx.size; j++) { let nr = 0; for (let c = 0; c < k; c++) nr += cent[j * k + c] ** 2; nr = Math.sqrt(nr) || 1; for (let c = 0; c < k; c++) cent[j * k + c] /= nr; }
    cache = { sig, mo, Q, convIdx, cent, meta: rows.map(r => ({ msg: r.msg, cle: r.cle, ligne: r.ligne, debut: r.debut, fin: r.fin, n3: r.n3 })), vu: Date.now() };
  } finally { db.close(); }
  if (!charger.minuterie) { charger.minuterie = setInterval(() => { if (cache && Date.now() - cache.vu > 15 * 60e3) cache = null; }, 60e3); charger.minuterie.unref?.(); }
  return cache;
}
export function viderCacheSens() { cache = null; }

const extraitDe = (texte, max = 320) => { const s = String(texte || '').replace(/\s+/g, ' ').trim(); return s.length > max ? s.slice(0, max) + '…' : s; };

// Recherche par le sens. Mêmes filtres et même forme de réponse que chercherConversations (+ score par conversation).
export function chercherParSens(fichierSens, fichierFts, { requete, source = null, periode = null, auteur = null, projet = null, limite = 10, extraits = 3, prive = null, tout_voir = false } = {}, maintenant = new Date()) {
  if (!String(requete || '').trim()) throw new Error('requête vide');
  if (!existsSync(fichierSens)) throw new Error("la mémoire par le sens n'existe pas encore (construite par la routine capter-conversations)");
  const det = tout_voir ? null : detecteurN3(prive || {});
  const C = charger(fichierSens);
  const q = plonger(C.mo, termes(requete));
  if (!q) return { requete, mode: 'sens', messages_trouves: 0, conversations: [], note: 'aucun mot de la requête dans le vocabulaire appris : essaie d’autres mots ou le mode mots' };
  const k = C.mo.k, n = C.meta.length, sc = new Float32Array(n);
  const qq = Float32Array.from(q, x => x * 127);
  for (let i = 0; i < n; i++) { let s = 0; const o = i * k; for (let c = 0; c < k; c++) s += qq[c] * C.Q[o + c]; sc[i] = s / 16129; }
  // Score d'une conversation = PARAMS.poidsMorceau × meilleur morceau + reste × similarité au centre de la conversation.
  const nc = C.convIdx.size, scC = new Float32Array(nc);
  for (let j = 0; j < nc; j++) { let s = 0; const o = j * k; for (let c = 0; c < k; c++) s += q[c] * C.cent[o + c]; scC[j] = s; }
  const pm = PARAMS.poidsMorceau;
  const ordre = [...Array(n).keys()].sort((a, b) => sc[b] - sc[a]).slice(0, 4000).filter(i => sc[i] > 0.1);
  const fts = new DatabaseSync(fichierFts, { readOnly: true });
  try {
    const per = periodeDe(periode, maintenant);
    const getMsg = fts.prepare('SELECT texte, auteur, role, horodatage FROM msgs WHERE rowid = ?');
    const getConv = fts.prepare('SELECT * FROM convs WHERE cle = ?');
    const convs = new Map(), parConv = new Map();
    let masques = 0, trouves = 0;
    for (const i of ordre) {
      const v = C.meta[i];
      let cv = convs.get(v.cle); if (cv === undefined) { cv = getConv.get(v.cle) || null; convs.set(v.cle, cv); }
      if (!cv) continue;
      if (source && !(cv.dossier === source || String(cv.dossier || '').startsWith(`${source}/`) || cv.source === source)) continue;
      if (projet && !String(cv.projet || '').toLowerCase().includes(String(projet).toLowerCase())) continue;
      const msg = getMsg.get(v.msg); if (!msg) continue;
      if (auteur) {
        if (/^(proprio|moi)$/i.test(auteur)) { if (msg.auteur !== 'proprio') continue; }
        else if (/^(modele|modèle|ia|assistant)$/i.test(auteur)) { if (msg.role !== 'assistant') continue; }
        else if (!String(msg.auteur || '').toLowerCase().includes(String(auteur).toLowerCase())) continue;
      }
      if (per?.de && !(msg.horodatage && msg.horodatage >= per.de)) continue;
      if (per?.a && !(msg.horodatage && msg.horodatage <= per.a)) continue;
      trouves++;
      let g = parConv.get(v.cle);
      if (!g) { if (parConv.size >= 200) continue; g = { cv, score: pm * sc[i] + (1 - pm) * scC[C.convIdx.get(v.cle)], ex: [] }; parConv.set(v.cle, g); }
      if (g.ex.length < Math.max(1, extraits) && !g.ex.some(e => e.ligne === v.ligne)) {
        const bout = String(msg.texte).slice(v.debut, v.fin);
        let texte = extraitDe(bout);
        if (det && (v.n3 || det.test(bout))) { texte = det.masque; masques++; }
        g.ex.push({ ligne: v.ligne, quand: msg.horodatage, auteur: msg.auteur, texte, score: Math.round(sc[i] * 1000) / 1000 });
      }
    }
    const conversations = [...parConv.entries()].sort((a, b) => b[1].score - a[1].score).slice(0, Math.max(1, Math.min(50, limite))).map(([cle, { cv, score, ex }]) => {
      const titrePrive = !!det && det.test(`${cv.titre || ''} ${cv.chemin || ''}`);
      const chemin = titrePrive ? '[privé]' : cv.chemin;
      return {
        conversation: cle, titre: titrePrive ? det.masque_titre : cv.titre, source: cv.dossier, projet: cv.projet, debut: cv.debut, fin: cv.fin, score: Math.round(score * 1000) / 1000,
        ...(cv.lance_depuis ? { lance_depuis: cv.lance_depuis } : {}), ...(cv.parent ? { parent: cv.parent } : {}), fil: titrePrive ? '[privé]' : `Brut/conversations/${chemin}`,
        extraits: ex.map(e => ({ ...e, source_ligne: titrePrive ? '[privé]' : `Brut/conversations/${chemin}#L${e.ligne}` })),
      };
    });
    return { requete, mode: 'sens', messages_trouves: trouves, conversations, ...(masques ? { extraits_prives_masques: masques } : {}) };
  } finally { fts.close(); }
}

// Mots + sens, fusionnés par rang (Reciprocal Rank Fusion, k = 60). Le plein texte passe d'abord en « tous les mots »,
// puis en « un des mots » s'il trouve peu ; une conversation trouvée par les deux remonte.
export function chercherMixte(fichierSens, fichierFts, params = {}, maintenant = new Date()) {
  const limite = Math.max(1, Math.min(50, params.limite || 10));
  const large = { ...params, limite: Math.min(50, limite * 3) };
  let mots = { conversations: [] }, sens = { conversations: [] }, erreurs = [];
  try { mots = chercherConversations(fichierFts, large, maintenant); } catch (e) { erreurs.push(`mots : ${e.message}`); }
  if (mots.conversations.length < limite && !/["*]|\b(AND|OR|NOT|NEAR)\b/.test(String(params.requete || ''))) {
    try {
      const ou = requeteFts(params.requete).split(' ').filter(w => w.replace(/"/g, '').length >= 3).join(' OR ');
      if (ou) { const m2 = chercherConversations(fichierFts, { ...large, requete: ou }, maintenant); const vus = new Set(mots.conversations.map(c => c.conversation)); mots = { ...mots, conversations: [...mots.conversations, ...m2.conversations.filter(c => !vus.has(c.conversation))], extraits_prives_masques: (mots.extraits_prives_masques || 0) + (m2.extraits_prives_masques || 0) }; }
    } catch (e) { erreurs.push(`mots (un des mots) : ${e.message}`); }
  }
  try { sens = chercherParSens(fichierSens, fichierFts, large, maintenant); } catch (e) { erreurs.push(`sens : ${e.message}`); }
  const tab = new Map();
  const ajouter = (liste, via, poids = 1) => liste.forEach((c, r) => {
    const x = tab.get(c.conversation) || { c: { ...c, extraits: [] }, s: 0, via: [] };
    x.s += poids / (60 + r + 1); x.via.push(via);
    for (const e of c.extraits || []) if (x.c.extraits.length < (params.extraits || 3) && !x.c.extraits.some(y => y.ligne === e.ligne)) x.c.extraits.push(e);
    tab.set(c.conversation, x);
  });
  // Le sens pèse moitié moins que les mots (mesuré sur l'archive réelle : il complète le plein texte, il ne le remplace pas).
  ajouter(mots.conversations, 'mots'); ajouter(sens.conversations, 'sens', PARAMS.poidsSensMixte);
  const conversations = [...tab.values()].sort((a, b) => b.s - a.s).slice(0, limite).map(x => ({ ...x.c, trouve_par: x.via }));
  const masques = conversations.reduce((a, c) => a + c.extraits.filter(e => /masqué/.test(e.texte || '')).length, 0);
  return { requete: params.requete, mode: 'mixte', messages_trouves: (mots.messages_trouves || 0) + (sens.messages_trouves || 0), conversations, ...(masques ? { extraits_prives_masques: masques } : {}), ...(erreurs.length ? { avertissements: erreurs } : {}) };
}

// Point d'entrée commun (serveur, outil des agents) : mode « mots » (défaut historique), « sens », « mixte » ou « auto »
// (mots, puis mixte si le plein texte ne trouve rien : une question en langage naturel d'un petit modèle aboutit quand même).
export function chercherSelonMode(fichierFts, fichierSens, params = {}, maintenant = new Date()) {
  const mode = ['mots', 'sens', 'mixte', 'auto'].includes(params.mode) ? params.mode : 'auto';
  const sensDispo = existsSync(fichierSens);
  if (mode === 'mots' || (!sensDispo && mode === 'auto')) return { ...chercherConversations(fichierFts, params, maintenant), mode: 'mots' };
  if (mode === 'sens') return chercherParSens(fichierSens, fichierFts, params, maintenant);
  if (mode === 'mixte') return chercherMixte(fichierSens, fichierFts, params, maintenant);
  let r = null;
  try { r = chercherConversations(fichierFts, params, maintenant); } catch (e) { if (!/fts5|syntax/i.test(e.message)) throw e; }
  if (r && r.conversations.length) return { ...r, mode: 'mots' };
  return { ...chercherMixte(fichierSens, fichierFts, params, maintenant), note: 'rien en plein texte (tous les mots) : résultats par le sens et par un des mots' };
}
