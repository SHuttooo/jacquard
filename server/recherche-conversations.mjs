// Recherche plein texte dans les conversations archivées (Brut/conversations/*/fils), pour tous les agents (outil MCP
// chercher_conversations). Index SQLite FTS5 dans l'état de Jacquard (data/conversations-recherche.db), DÉRIVÉ : il peut
// être effacé et reconstruit. Mise à jour incrémentale : seuls les octets ajoutés à un fil depuis le dernier passage
// sont lus. Les conversations marquées doublon_de ne sont pas indexées (déjà là sous une autre source).
import { DatabaseSync } from 'node:sqlite';
import { existsSync, statSync, openSync, readSync, closeSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { chargerIndex } from './importeurs/moteur.mjs';
import { detecteurN3 } from './prive.mjs';

export function ouvrirRecherche(fichier) {
  mkdirSync(dirname(fichier), { recursive: true });
  const db = new DatabaseSync(fichier);
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS convs (cle TEXT PRIMARY KEY, dossier TEXT, source TEXT, id TEXT, titre TEXT, titre_source TEXT, projet TEXT,
      lance_depuis TEXT, parent TEXT, debut TEXT, fin TEXT, chemin TEXT, octets INTEGER DEFAULT 0, lignes INTEGER DEFAULT 0, nb_proprio INTEGER DEFAULT 0);
    CREATE VIRTUAL TABLE IF NOT EXISTS msgs USING fts5(texte, cle UNINDEXED, ligne UNINDEXED, auteur UNINDEXED, role UNINDEXED, horodatage UNINDEXED,
      tokenize = 'unicode61 remove_diacritics 2');`);
  return db;
}

function lireDepuis(f, debut, fin) {
  const n = fin - debut;
  if (n <= 0) return '';
  const fd = openSync(f, 'r');
  try { const b = Buffer.alloc(n); readSync(fd, b, 0, n, debut); return b.toString('utf8'); } finally { closeSync(fd); }
}

// Met l'index à jour depuis Brut. Renvoie { conversations, messages_ajoutes, duree_ms }.
export function mettreAJourRecherche(brut, fichier) {
  const t0 = Date.now();
  const CONV = join(brut, 'conversations');
  const idx = chargerIndex(CONV);
  const db = ouvrirRecherche(fichier);
  const get = db.prepare('SELECT octets, lignes FROM convs WHERE cle = ?');
  const upsert = db.prepare(`INSERT INTO convs (cle, dossier, source, id, titre, titre_source, projet, lance_depuis, parent, debut, fin, chemin, octets, lignes, nb_proprio)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(cle) DO UPDATE SET titre = excluded.titre, titre_source = excluded.titre_source,
    projet = excluded.projet, lance_depuis = excluded.lance_depuis, parent = excluded.parent, debut = excluded.debut, fin = excluded.fin,
    chemin = excluded.chemin, octets = excluded.octets, lignes = excluded.lignes, nb_proprio = excluded.nb_proprio`);
  const ins = db.prepare('INSERT INTO msgs (texte, cle, ligne, auteur, role, horodatage) VALUES (?, ?, ?, ?, ?, ?)');
  const suppr = db.prepare('DELETE FROM msgs WHERE cle = ?');
  const supprConv = db.prepare('DELETE FROM convs WHERE cle = ?');
  let ajoutes = 0, convs = 0;
  db.exec('BEGIN');
  try {
    for (const [cle, x] of idx.conversations) {
      // Fil marqué privé (prive: true dans l'index, règle N3 du 2026-11-26) : retiré de la recherche.
      if (x.doublon_de || x.prive) { suppr.run(cle); supprConv.run(cle); continue; }
      const f = join(CONV, x.chemin);
      let taille; try { taille = statSync(f).size; } catch { continue; }
      convs++;
      let { octets = 0, lignes = 0 } = get.get(cle) || {};
      if (taille < octets) { suppr.run(cle); octets = 0; lignes = 0; }
      if (taille > octets) {
        const bloc = lireDepuis(f, octets, taille);
        const fin = bloc.lastIndexOf('\n');
        if (fin >= 0) {
          const complet = bloc.slice(0, fin + 1);
          for (const l of complet.split('\n').slice(0, -1)) {
            lignes++;
            if (!l || l.startsWith('{"type":"conversation"')) continue;
            let m; try { m = JSON.parse(l); } catch { continue; }
            if (!m.texte || m.role === 'system') continue;
            ins.run(String(m.texte).slice(0, 20000), cle, lignes, m.auteur || null, m.role || null, m.horodatage || null);
            ajoutes++;
          }
          octets += Buffer.byteLength(complet, 'utf8');
        }
      }
      upsert.run(cle, x.dossier, x.source, String(x.id), x.titre || null, x.titre_source || null, x.projet || null, x.lance_depuis || null, x.parent_conv_id || null,
        x.debut || null, x.fin || null, x.chemin, octets, lignes, x.nb_messages_proprio || 0);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); db.close(); throw e; }
  db.close();
  return { conversations: convs, messages_ajoutes: ajoutes, duree_ms: Date.now() - t0 };
}

// Période : « 2026-11 », « 2026-11-20 », « 2026-11-01..2026-11-20 », « 7j », « 30j », « 12m ».
export function periodeDe(p, maintenant = new Date()) {
  if (!p) return null;
  const s = String(p).trim();
  let m = s.match(/^(\d+)\s*(j|d|jours?|days?|s|sem|semaines?|m|mois)$/i);
  if (m) {
    const n = Number(m[1]); const u = m[2].toLowerCase();
    const jours = /^(s|sem)/.test(u) ? n * 7 : /^m/.test(u) ? n * 30 : n;
    return { de: new Date(maintenant - jours * 86400e3).toISOString(), a: null };
  }
  m = s.match(/^(\d{4}(?:-\d{2}(?:-\d{2})?)?)\s*(?:\.\.|→|au|à)\s*(\d{4}(?:-\d{2}(?:-\d{2})?)?)$/);
  if (m) return { de: m[1], a: m[2] + '￿' };
  if (/^\d{4}(-\d{2}(-\d{2})?)?$/.test(s)) return { de: s, a: s + '￿' };
  throw new Error(`période illisible : ${p} (ex. 2026-11, 2026-11-01..2026-11-20, 7j, 3m)`);
}

// Requête FTS : mots simples → tous requis (avec préfixe pour le dernier) ; syntaxe FTS gardée si l'appelant en met.
export function requeteFts(q) {
  const s = String(q || '').trim();
  if (!s) throw new Error('requête vide');
  if (/["*]|\b(AND|OR|NOT|NEAR)\b/.test(s)) return requeteFtsAvecSyntaxe(s);
  const mots = s.split(/[\s,;:!?()[\]{}<>«»'’]+/).map(w => w.replace(/["^]/g, '')).filter(w => w.length > 0);
  return mots.map(w => `"${w}"`).join(' ');
}

// Syntaxe FTS gardée (« phrase exacte », préfixe*, AND / OR / NOT), mais chaque mot nu est mis entre guillemets : un mot
// avec tiret ou deux-points (« grands-mères ») était lu comme un filtre de colonne → « no such column: mères » (fiche
// 7eee8d628da3). Guillemet non fermé, opérateur en tête ou en queue, caractère isolé : retirés au lieu de planter.
const OPERATEURS_FTS = new Set(['AND', 'OR', 'NOT']);
function requeteFtsAvecSyntaxe(s) {
  const morceaux = [];
  for (const m of s.matchAll(/"([^"]*)"|"([^"]*)$|[^\s"]+/g)) {
    if (m[1] !== undefined || m[2] !== undefined) {   // phrase (fermée ou non fermée)
      const mots = (m[1] ?? m[2]).split(/[^\p{L}\p{N}_]+/u).filter(Boolean);
      if (mots.length) morceaux.push({ t: `"${mots.join(' ')}"` });
      continue;
    }
    const brut = m[0];
    if (OPERATEURS_FTS.has(brut)) { morceaux.push({ op: brut }); continue; }
    const prefixe = brut.endsWith('*');
    const mots = brut.split(/[^\p{L}\p{N}_]+/u).filter(Boolean);
    if (!mots.length) continue;
    // « grands-mères » → phrase « grands mères » (le tokeniseur FTS coupe sur le tiret) ; « mère* » → préfixe.
    morceaux.push({ t: `"${mots.join(' ')}"${prefixe ? '*' : ''}` });
  }
  // Opérateurs : jamais en tête, jamais en queue, jamais deux d'affilée (erreur de syntaxe FTS5 sinon).
  const sortie = [];
  for (const p of morceaux) {
    if (p.op) { if (!sortie.length || sortie[sortie.length - 1].op) continue; }
    sortie.push(p);
  }
  while (sortie.length && sortie[sortie.length - 1].op) sortie.pop();
  if (!sortie.length) throw new Error('requête vide');
  return sortie.map(p => p.op || p.t).join(' ');
}

// Cherche. Renvoie les conversations trouvées (titre, source, projet, dates, chemin) avec leurs meilleurs extraits.
// Sujets privés (N3) : sans tout_voir, un extrait qui touche un sujet de config/prive.yaml est remplacé par le masque, et un
// titre (ou nom de fil) privé aussi. tout_voir est réservé aux routines suivi et extraire-faits (décidé par le serveur).
export function chercherConversations(fichier, { requete, source = null, periode = null, auteur = null, projet = null, limite = 10, extraits = 3, prive = null, tout_voir = false } = {}, maintenant = new Date()) {
  const det = tout_voir ? null : detecteurN3(prive || {});
  if (!existsSync(fichier)) throw new Error("l'index de recherche n'existe pas encore (il est construit par la routine capter-conversations)");
  const db = new DatabaseSync(fichier, { readOnly: true });
  try {
    const where = ['msgs MATCH ?'];
    const args = [requeteFts(requete)];
    if (source) { where.push('(c.dossier = ? OR c.dossier LIKE ? OR c.source = ?)'); args.push(source, `${source}/%`, source); }
    if (projet) { where.push('c.projet LIKE ?'); args.push(`%${projet}%`); }
    if (auteur) {
      if (/^(proprio|moi)$/i.test(auteur)) { where.push("m.auteur = 'proprio'"); }
      else if (/^(modele|modèle|ia|assistant)$/i.test(auteur)) { where.push("m.role = 'assistant'"); }
      else { where.push('m.auteur LIKE ?'); args.push(`%${auteur}%`); }
    }
    const per = periodeDe(periode, maintenant);
    if (per?.de) { where.push('m.horodatage >= ?'); args.push(per.de); }
    if (per?.a) { where.push('m.horodatage <= ?'); args.push(per.a); }
    // 1) les conversations les plus pertinentes (meilleur message de chacune), 2) leurs meilleurs extraits.
    const tetes = db.prepare(`SELECT cle, MIN(score) score, COUNT(*) n FROM (SELECT m.cle cle, bm25(msgs) score FROM msgs m JOIN convs c ON c.cle = m.cle
      WHERE ${where.join(' AND ')} ORDER BY score LIMIT 20000) GROUP BY cle ORDER BY score LIMIT ?`).all(...args, Math.max(1, Math.min(50, limite)));
    const details = db.prepare(`SELECT m.ligne, m.auteur, m.horodatage, snippet(msgs, 0, '«', '»', '…', 24) extrait, m.texte texte,
        c.titre, c.dossier, c.projet, c.debut, c.fin, c.chemin, c.lance_depuis, c.parent
      FROM msgs m JOIN convs c ON c.cle = m.cle WHERE ${where.join(' AND ')} AND m.cle = ? ORDER BY bm25(msgs) LIMIT ?`);
    const parConv = new Map();
    let masques = 0;
    for (const t of tetes) {
      const ds = details.all(...args, t.cle, Math.max(1, extraits));
      if (!ds.length) continue;
      const r = ds[0];
      const titrePrive = !!det && det.test(`${r.titre || ''} ${r.chemin || ''}`);
      if (titrePrive) { r.titre = det.masque_titre; for (const d of ds) d.chemin = '[privé]'; r.chemin = '[privé]'; }
      if (det) for (const d of ds) if (det.test(d.texte) || det.test(d.extrait)) { d.extrait = det.masque; masques++; }
      parConv.set(t.cle, {
        conversation: t.cle, titre: r.titre, source: r.dossier, projet: r.projet, debut: r.debut, fin: r.fin, messages_trouves: t.n,
        ...(r.lance_depuis ? { lance_depuis: r.lance_depuis } : {}), ...(r.parent ? { parent: r.parent } : {}), fil: `Brut/conversations/${r.chemin}`,
        extraits: ds.map(d => ({ ligne: d.ligne, quand: d.horodatage, auteur: d.auteur, texte: d.extrait, source_ligne: `Brut/conversations/${d.chemin}#L${d.ligne}` })),
      });
    }
    const total = db.prepare(`SELECT COUNT(*) n FROM msgs m JOIN convs c ON c.cle = m.cle WHERE ${where.join(' AND ')}`).get(...args).n;
    return { requete, messages_trouves: total, conversations: [...parConv.values()], ...(masques ? { extraits_prives_masques: masques } : {}) };
  } finally { db.close(); }
}
