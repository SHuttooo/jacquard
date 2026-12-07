// Carnets de sources (01/12/2026, équivalent des carnets de NotebookLM ; audit : https://(lien retiré)).
// Un carnet = le dossier « sources/ » d'un projet : PDF, Word, PowerPoint, Excel, pages web enregistrées, Markdown, texte,
// sous-titres (.srt, .vtt). Jacquard en extrait le texte PAGE PAR PAGE (PDF : poppler ; Office : l'atelier, MarkItDown),
// le découpe en passages et l'indexe en plein texte (SQLite FTS5, sans modèle ni réseau), dans un index DÉRIVÉ
// data/carnets/<projet>.db (les fichiers de l’utilisateur ne sont jamais modifiés).
// Outil des agents : chercher_archive avec dans: 'sources' → passages numérotés [1], [2]… avec source et page, à citer.
// Index incrémental : un fichier n'est relu que si sa taille ou sa date a changé ; un fichier retiré sort de l'index.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative, extname, basename } from 'node:path';
import { spawnSync } from 'node:child_process';

export const DOSSIER_SOURCES = 'sources';
export const EXTENSIONS = { pdf: 'pdf', md: 'texte', markdown: 'texte', txt: 'texte', csv: 'texte', srt: 'soustitres', vtt: 'soustitres', html: 'html', htm: 'html', docx: 'office', odt: 'office', pptx: 'office', odp: 'office', xlsx: 'office', ods: 'office', doc: 'office', rtf: 'office' };
const TAILLE_PASSAGE = 900, RECOUVREMENT = 150, MAX_FICHIER = 60e6, MAX_FICHIERS = 400;
const sansAccents = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '');

/** Fichiers sources d'un projet (récursif, 2 niveaux, rien de caché). */
export function listerSources(dossierProjet) {
  const racine = join(dossierProjet, DOSSIER_SOURCES), out = [];
  if (!existsSync(racine)) return out;
  const marche = (d, n) => {
    let es; try { es = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      if (e.name.startsWith('.') || out.length >= MAX_FICHIERS) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) { if (n < 2) marche(p, n + 1); continue; }
      const type = EXTENSIONS[extname(e.name).slice(1).toLowerCase()];
      if (!type) continue;
      try { const st = statSync(p); if (st.size <= MAX_FICHIER) out.push({ chemin: relative(dossierProjet, p).split('\\').join('/'), plein: p, type, taille: st.size, mtime: Math.floor(st.mtimeMs) }); } catch {}
    }
  };
  marche(racine, 0);
  return out;
}

/** Texte d'une source, en pages : [{ page (1…) | null, texte }]. relire(buffer, ext) : MarkItDown de l'atelier. */
export async function extrairePages(f, { relire = null } = {}) {
  if (f.type === 'pdf') {
    const r = spawnSync('pdftotext', ['-enc', 'UTF-8', '-layout', f.plein, '-'], { encoding: 'utf8', timeout: 120000, maxBuffer: 200e6 });
    if (r.status !== 0) throw new Error('PDF illisible (protégé ou abîmé ?)');
    const pages = r.stdout.split('\f').map((t, i) => ({ page: i + 1, texte: t.replace(/[ \t]+\n/g, '\n').replace(/[ \t]{3,}/g, '  ').trim() }));
    if (pages.at(-1) && !pages.at(-1).texte) pages.pop();
    if (!pages.some(p => p.texte)) throw new Error('PDF sans texte (scan ?) : fais d’abord un OCR avec pdf_operation');
    return pages;
  }
  const brut = readFileSync(f.plein);
  if (f.type === 'texte') return [{ page: null, texte: brut.toString('utf8') }];
  if (f.type === 'soustitres') return [{ page: null, texte: brut.toString('utf8').replace(/^\uFEFF?WEBVTT.*$/m, '').replace(/^\d+\s*$/gm, '').replace(/^[\d:.,]+\s*-->\s*[\d:.,]+.*$/gm, '').replace(/<[^>]+>/g, '').replace(/\n{2,}/g, '\n') }];
  if (f.type === 'html') return [{ page: null, texte: brut.toString('utf8').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|h\d|li|tr)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/[ \t]+/g, ' ') }];
  if (f.type === 'office') {
    if (!relire) throw new Error('document Office : l’atelier (MarkItDown) est nécessaire et ne répond pas');
    const md = await relire(brut, extname(f.plein).slice(1).toLowerCase());
    // Présentations : une « page » par diapo (MarkItDown écrit « <!-- Slide number: n --> »).
    const parDiapo = md.split(/<!--\s*Slide number:\s*(\d+)\s*-->/i);
    if (parDiapo.length > 2) { const out = []; for (let i = 1; i < parDiapo.length; i += 2) out.push({ page: Number(parDiapo[i]), texte: parDiapo[i + 1].trim() }); return out; }
    return [{ page: null, texte: md }];
  }
  return [];
}

/** Passages d'une page (découpe sur les paragraphes, ~900 caractères, léger recouvrement). Pur. */
export function decouper(texte, { taille = TAILLE_PASSAGE, recouvrement = RECOUVREMENT } = {}) {
  const t = String(texte || '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!t) return [];
  if (t.length <= taille) return [t];
  const out = []; let i = 0;
  while (i < t.length) {
    let fin = Math.min(t.length, i + taille);
    if (fin < t.length) { const cesure = Math.max(t.lastIndexOf('\n\n', fin), t.lastIndexOf('. ', fin), t.lastIndexOf('\n', fin)); if (cesure > i + taille * 0.5) fin = cesure + 1; }
    out.push(t.slice(i, fin).trim());
    if (fin >= t.length) break;
    i = Math.max(fin - recouvrement, i + 1);
  }
  return out.filter(Boolean);
}

// Requête FTS5 sûre depuis une question en langue naturelle : mots de 2 lettres ou plus, sans accents, en préfixe, OU.
const VIDES = new Set('le la de du un et en au ou se ce on il je tu ne les des une est pas que qui dans pour sur par avec plus tout mais ont son ses aux cette ces elle ils nous vous leur sont etre avoir fait faire comme bien aussi donc quoi quel quelle quels quelles comment pourquoi entre sans sous chez the and for with what how'.split(' '));
export function requete(question) {
  const mots = [...new Set(sansAccents(question).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [])].filter(m => !VIDES.has(m)).slice(0, 16);
  return mots.length ? mots.map(m => `"${m}"*`).join(' OR ') : null;
}

export function createCarnets({ dataDir, relire = null }) {
  const ouverts = new Map();
  const base = pid => {
    if (ouverts.has(pid)) return ouverts.get(pid);
    mkdirSync(join(dataDir, 'carnets'), { recursive: true });
    const db = new DatabaseSync(join(dataDir, 'carnets', `${String(pid).replace(/[^\w.-]/g, '_')}.db`));
    db.exec(`CREATE TABLE IF NOT EXISTS docs (chemin TEXT PRIMARY KEY, taille INTEGER, mtime INTEGER, pages INTEGER, passages INTEGER, erreur TEXT, indexe_le TEXT);
      CREATE VIRTUAL TABLE IF NOT EXISTS passages USING fts5(texte, chemin UNINDEXED, page UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');`);
    ouverts.set(pid, db);
    return db;
  };
  return {
    /** Met l'index du carnet à jour (fichiers ajoutés, modifiés, retirés). Rend { sources, ajoutes, retires, erreurs }. */
    async indexer(pid, dossierProjet) {
      const db = base(pid), fichiers = listerSources(dossierProjet);
      const connus = new Map(db.prepare('SELECT chemin, taille, mtime FROM docs').all().map(d => [d.chemin, d]));
      let ajoutes = 0, retires = 0; const erreurs = [];
      for (const c of connus.keys()) if (!fichiers.some(f => f.chemin === c)) { db.prepare('DELETE FROM passages WHERE chemin = ?').run(c); db.prepare('DELETE FROM docs WHERE chemin = ?').run(c); retires++; }
      for (const f of fichiers) {
        const k = connus.get(f.chemin);
        if (k && k.taille === f.taille && k.mtime === f.mtime) continue;
        db.prepare('DELETE FROM passages WHERE chemin = ?').run(f.chemin);
        let pages = [], erreur = null;
        try { pages = await extrairePages(f, { relire }); } catch (e) { erreur = e.message; erreurs.push({ source: f.chemin, erreur }); }
        let n = 0;
        const ins = db.prepare('INSERT INTO passages (texte, chemin, page) VALUES (?, ?, ?)');
        db.exec('BEGIN');
        try { for (const p of pages) for (const morceau of decouper(p.texte)) { ins.run(morceau, f.chemin, p.page); n++; } db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
        db.prepare('INSERT OR REPLACE INTO docs (chemin, taille, mtime, pages, passages, erreur, indexe_le) VALUES (?, ?, ?, ?, ?, ?, ?)').run(f.chemin, f.taille, f.mtime, pages.length, n, erreur, new Date().toISOString());
        ajoutes++;
      }
      return { sources: fichiers.length, ajoutes, retires, erreurs };
    },
    /** Sources du carnet (état de l'index). */
    sources(pid) { return base(pid).prepare('SELECT chemin, pages, passages, erreur, indexe_le FROM docs ORDER BY chemin').all(); },
    /** Passages les plus pertinents : [{ n, source, page, extrait }]. sources : limiter à ces chemins (facultatif). */
    chercher(pid, question, { limite = 8, sources = null } = {}) {
      const q = requete(question);
      if (!q) return [];
      const db = base(pid);
      let lignes = db.prepare(`SELECT chemin, page, texte, bm25(passages) AS score FROM passages WHERE passages MATCH ? ORDER BY score LIMIT ?`).all(q, Math.min(Math.max(Number(limite) || 8, 1), 20) * 3);
      if (Array.isArray(sources) && sources.length) lignes = lignes.filter(l => sources.some(s => l.chemin === s || l.chemin.endsWith('/' + s) || basename(l.chemin) === s));
      // Diversité : au plus 3 passages d'une même source.
      const parSource = new Map(), out = [];
      for (const l of lignes) { const c = parSource.get(l.chemin) || 0; if (c >= 3) continue; parSource.set(l.chemin, c + 1); out.push(l); if (out.length >= limite) break; }
      return out.map((l, i) => ({ n: i + 1, source: l.chemin, page: l.page ?? null, extrait: l.texte.length > 900 ? `${l.texte.slice(0, 900)}…` : l.texte }));
    },
    fermer() { for (const d of ouverts.values()) try { d.close(); } catch {} ouverts.clear(); },
  };
}

/** Forme d'une citation à recopier dans une réponse : [n] renvoie à « source, p. X ». */
export const citation = p => `${p.source}${p.page ? `, p. ${p.page}` : ''}`;
