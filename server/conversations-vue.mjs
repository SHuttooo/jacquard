// Vue « Conversations » de l'interface : toutes les conversations archivées de l’utilisateur (Brut/conversations : Claude Code,
// Antigravity, Codex, Jacquard, ChatGPT, claude.ai, Gemini, Discord…) consultables comme des fils, en LECTURE SEULE.
// - La liste vient de l'index de recherche dérivé (data/conversations-recherche.db, table convs, construit par la routine
//   capter-conversations) : doublons et fils marqués privés (prive: true dans l'index) n'y sont déjà pas.
// - Un fil est relu directement dans Brut (le fichier .jsonl), jamais modifié.
// - Niveaux N1/N2/N3 : par défaut, un titre ou un message qui touche un sujet privé (config/prive.yaml) est masqué, comme
//   pour l'outil chercher_conversations. L’utilisateur peut lever le masque pour UN fil ou UNE recherche (prive=1) ; le
//   serveur le note dans le journal du garde. Réservé au compte principal (décidé par le serveur).
import { DatabaseSync } from 'node:sqlite';
import { existsSync, openSync, readSync, closeSync, fstatSync, realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { requeteFts, periodeDe } from './recherche-conversations.mjs';
import { detecteurN3 } from './prive.mjs';

const NOMS_SOURCES = {
  'claude-code': 'Claude Code', 'claude-ai': 'claude.ai', chatgpt: 'ChatGPT', gemini: 'Gemini', antigravity: 'Antigravity',
  codex: 'Codex', discord: 'Discord', jacquard: 'Jacquard', vocal: 'Vocal',
};
export const nomSource = dossier => {
  const [s, m] = String(dossier || '').split('/');
  return (NOMS_SOURCES[s] || s || '?') + (m ? ` · ${m}` : '');
};

const ouvrir = fichier => {
  if (!existsSync(fichier)) { const e = new Error("l'index des conversations n'existe pas encore (il est construit par la routine capter-conversations, toutes les heures)"); e.code = 'SANS_INDEX'; throw e; }
  return new DatabaseSync(fichier, { readOnly: true });
};

// projet : nom(s) exact(s) tel(s) que dans l'index, séparés par « | » (un nom peut contenir une virgule ou un espace).
// rattachements : [{ source, projet }] d'un projet Jacquard (config/projets-epingles.yaml) : l'un OU l'autre.
function filtres({ source, periode, projet, rattachements }, maintenant) {
  const where = [], args = [];
  if (source) {
    const l = String(source).split(',').map(s => s.trim()).filter(Boolean).slice(0, 12);
    if (l.length) { where.push(`(${l.map(() => '(c.dossier = ? OR c.dossier LIKE ? OR c.source = ?)').join(' OR ')})`); for (const s of l) args.push(s, `${s}/%`, s); }
  }
  if (projet) {
    const l = String(projet).split('|').map(s => s.trim()).filter(Boolean).slice(0, 30);
    if (l.length) { where.push(`c.projet IN (${l.map(() => '?').join(', ')})`); args.push(...l); }
  }
  if (Array.isArray(rattachements)) {
    const l = rattachements.filter(r => r?.source && r?.projet).slice(0, 30);
    if (!l.length) where.push('0');
    else { where.push(`(${l.map(() => '((c.dossier = ? OR c.dossier LIKE ? OR c.source = ?) AND c.projet = ?)').join(' OR ')})`); for (const r of l) args.push(r.source, `${r.source}/%`, r.source, r.projet); }
  }
  const per = periodeDe(periode, maintenant);
  // Une conversation est dans la période si elle la chevauche (début avant la fin de période, fin après son début).
  if (per?.de) { where.push('COALESCE(c.fin, c.debut) >= ?'); args.push(per.de); }
  if (per?.a) { where.push('COALESCE(c.debut, c.fin) <= ?'); args.push(per.a); }
  return { where, args };
}

const ligneConv = (r, det) => {
  const titrePrive = !!det && det.test(`${r.titre || ''}`);
  return {
    cle: r.cle, titre: titrePrive ? det.masque_titre : (r.titre || 'Sans titre'), ...(titrePrive ? { titre_masque: true } : {}),
    source: r.dossier, source_nom: nomSource(r.dossier), projet: r.projet || null, debut: r.debut, fin: r.fin,
    messages: Math.max(0, (r.lignes || 0) - 1), // lignes du fil (outils compris), en-tête retiré
    messages_proprio: r.nb_proprio || 0, ...(r.lance_depuis ? { lance_depuis: r.lance_depuis } : {}),
  };
};

/**
 * Liste des conversations (plus récentes d'abord), ou résultats d'une recherche plein texte (plus pertinentes d'abord).
 * Rend { total, conversations: [...], sources: [{ source, nom, n }], requete? }.
 */
export function listerConversations(fichier, { q = '', source = null, periode = null, projet = null, rattachements = null, groupes = {}, limite = 50, decalage = 0, prive = {}, tout_voir = false } = {}, maintenant = new Date()) {
  const det = tout_voir ? null : detecteurN3(prive || {});
  const db = ouvrir(fichier);
  try {
    limite = Math.max(1, Math.min(200, Number(limite) || 50));
    decalage = Math.max(0, Number(decalage) || 0);
    const { where, args } = filtres({ source, periode, projet, rattachements }, maintenant);
    // Projets (dossiers de lancement, projets claude.ai…) pour le filtre de la vue, regroupés selon config « groupes ».
    const parNom = new Map();
    for (const r of db.prepare(`SELECT projet, COUNT(*) n FROM convs WHERE projet IS NOT NULL AND projet != '' GROUP BY projet ORDER BY n DESC`).all()) {
      const nom = groupes?.[r.projet] || r.projet;
      const g = parNom.get(nom) || { nom, projets: [], n: 0 };
      g.projets.push(r.projet); g.n += r.n; parNom.set(nom, g);
    }
    const projets = [...parNom.values()].sort((a, b) => b.n - a.n).slice(0, 80);
    const sources = db.prepare(`SELECT dossier source, COUNT(*) n FROM convs GROUP BY dossier ORDER BY n DESC`).all()
      .map(s => ({ ...s, nom: nomSource(s.source) }));
    if (!String(q).trim()) {
      const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const total = db.prepare(`SELECT COUNT(*) n FROM convs c ${w}`).get(...args).n;
      const rows = db.prepare(`SELECT c.* FROM convs c ${w} ORDER BY COALESCE(c.fin, c.debut) DESC, c.cle LIMIT ? OFFSET ?`).all(...args, limite, decalage);
      return { total, conversations: rows.map(r => ligneConv(r, det)), sources, projets };
    }
    // Recherche : meilleur message de chaque conversation (bm25), puis un extrait.
    const w2 = ['msgs MATCH ?', ...where];
    const a2 = [requeteFts(q), ...args];
    const total = db.prepare(`SELECT COUNT(DISTINCT m.cle) n FROM msgs m JOIN convs c ON c.cle = m.cle WHERE ${w2.join(' AND ')}`).get(...a2).n;
    const tetes = db.prepare(`SELECT cle, MIN(score) score, COUNT(*) n FROM (SELECT m.cle cle, bm25(msgs) score FROM msgs m JOIN convs c ON c.cle = m.cle
      WHERE ${w2.join(' AND ')} ORDER BY score LIMIT 50000) GROUP BY cle ORDER BY score LIMIT ? OFFSET ?`).all(...a2, limite, decalage);
    const conv = db.prepare(`SELECT * FROM convs WHERE cle = ?`);
    const extrait = db.prepare(`SELECT m.ligne, m.auteur, m.horodatage, snippet(msgs, 0, '«', '»', '…', 20) extrait, m.texte texte
      FROM msgs m WHERE msgs MATCH ? AND m.cle = ? ORDER BY bm25(msgs) LIMIT 1`);
    let masques = 0;
    const conversations = tetes.map(t => {
      const r = conv.get(t.cle);
      const x = extrait.get(a2[0], t.cle);
      const l = ligneConv(r, det);
      let texte = x?.extrait || '';
      if (det && x && (det.test(x.texte) || det.test(x.extrait))) { texte = det.masque; masques++; }
      return { ...l, trouves: t.n, extrait: x ? { ligne: x.ligne, auteur: x.auteur, quand: x.horodatage, texte } : null };
    });
    return { total, requete: q, conversations, sources, projets, ...(masques ? { extraits_prives_masques: masques } : {}) };
  } finally { db.close(); }
}

// Lit les lignes d'un .jsonl sans charger plus que nécessaire en mémoire d'un coup (sessions de plusieurs dizaines de Mo).
function* lignesJsonl(f) {
  const fd = openSync(f, 'r');
  try {
    const taille = fstatSync(fd).size;
    const tampon = Buffer.alloc(1 << 20);
    let pos = 0, reste = '';
    while (pos < taille) {
      const n = readSync(fd, tampon, 0, tampon.length, pos);
      if (n <= 0) break;
      pos += n;
      const bloc = reste + tampon.toString('utf8', 0, n);
      const lignes = bloc.split('\n');
      reste = lignes.pop();
      for (const l of lignes) yield l;
    }
    if (reste) yield reste;
  } finally { closeSync(fd); }
}

const MAX_TEXTE = 30000;

/**
 * Un fil archivé, en lecture seule : en-tête + messages [decalage, decalage+limite[ (ordre du fichier = ordre du fil).
 * outils=false : appels d'outils et messages système/automatiques retirés (comptés à part).
 */
// apres (date ISO) : seulement les messages plus récents (passages suivants d'une routine) ; auteur : un seul auteur
// (« proprio » : ses messages). cle : clé de l'index (« dossier|id ») ou chemin du fil sous Brut/conversations.
/**
 * Lignes [de, a] d'un fichier de Brut/conversations (jsonl d'un fil, ou note .md/.txt), rendues en messages lisibles
 * (auteur, date, texte), sans les appels d'outils ni les messages système. Le chemin doit rester sous
 * Brut/conversations, hors _prive, _index et exports. Masque N3 sauf tout_voir. 400 lignes au plus par appel.
 */
export function lireLignesBrut(brut, chemin, { de = 1, a = null, prive = {}, tout_voir = false, max = 400, maxTexte = 1500 } = {}) {
  const det = tout_voir ? null : detecteurN3(prive || {});
  const base = (() => { try { return realpathSync(join(brut, 'conversations')); } catch { return resolve(join(brut, 'conversations')); } })();
  let f;
  try { f = realpathSync(String(chemin)); } catch { const e = new Error('fichier absent de Brut'); e.code = 'INTROUVABLE'; throw e; }
  const rel = f.startsWith(base + sep) ? f.slice(base.length + 1) : null;
  if (!rel || /(^|[\\/])(_prive|_index|exports)([\\/]|$)/.test(rel)) throw new Error('chemin hors des conversations lisibles de Brut : refusé');
  de = Math.max(1, Number(de) || 1);
  const fin = a == null ? de + max - 1 : Math.max(de, Math.min(Number(a) || de, de + max - 1));
  const texteDe = m => {
    if (typeof m.texte === 'string') return m.texte;
    const c = m.content ?? m.message?.content;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.filter(x => x && x.type === 'text').map(x => x.text || '').join('\n');
    return '';
  };
  const messages = []; let ligne = 0, total = 0, masques = 0;
  for (const l of lignesJsonl(f)) {
    ligne++; total = ligne;
    if (ligne < de || ligne > fin || !l.trim()) continue;
    let m = null;
    if (/\.jsonl$/i.test(f)) { try { m = JSON.parse(l); } catch { continue; } } else m = { texte: l };
    const role = m.role || m.message?.role || m.type || null;
    if (['tool', 'system', 'conversation', 'summary'].includes(role) || m.type === 'conversation') continue;
    let texte = texteDe(m).trim();
    if (!texte) continue;
    const priv = !!det && det.test(texte);
    if (priv) { masques++; texte = det.masque; }
    messages.push({ ligne, quand: m.horodatage || m.timestamp || null, auteur: m.auteur || role, texte: texte.slice(0, maxTexte), ...(texte.length > maxTexte ? { tronque: texte.length } : {}), ...(priv ? { masque: true } : {}) });
  }
  return { fichier: f, de, a: Math.min(fin, total), lignes_du_fichier: total, messages, ...(masques ? { prives_masques: masques } : {}) };
}

export function lireConversation(brut, fichier, cle, { decalage = 0, limite = 200, outils = false, prive = {}, tout_voir = false, apres = null, auteur = null } = {}) {
  const det = tout_voir ? null : detecteurN3(prive || {});
  const db = ouvrir(fichier);
  let r;
  try {
    r = db.prepare(`SELECT * FROM convs WHERE cle = ?`).get(String(cle));
    if (!r && /[\\/]/.test(String(cle))) r = db.prepare(`SELECT * FROM convs WHERE chemin = ?`).get(String(cle).replace(/\\/g, '/').replace(/^.*?(?:^|\/)conversations\//, ''));
  } finally { db.close(); }
  if (!r) { const e = new Error('conversation introuvable dans l’index'); e.code = 'INTROUVABLE'; throw e; }
  // Le chemin vient de l'index, mais on vérifie quand même qu'il reste sous Brut/conversations.
  const base = (() => { try { return realpathSync(join(brut, 'conversations')); } catch { return resolve(join(brut, 'conversations')); } })();
  let f;
  try { f = realpathSync(join(base, r.chemin)); } catch { const e = new Error('fichier du fil absent de Brut'); e.code = 'INTROUVABLE'; throw e; }
  if (!(f.startsWith(base.endsWith(sep) ? base : base + sep))) throw new Error('chemin hors de Brut/conversations : refusé');
  limite = Math.max(1, Math.min(1000, Number(limite) || 200));
  decalage = Math.max(0, Number(decalage) || 0);
  let entete = null, total = 0, caches = 0, masques = 0, alternatifs = 0;
  const messages = [];
  const parAuteur = {};
  let ligne = 0;
  for (const l of lignesJsonl(f)) {
    ligne++;
    if (!l.trim()) continue;
    let m; try { m = JSON.parse(l); } catch { continue; }
    if (m.type === 'conversation' && !entete) { entete = m; continue; }
    if (!outils && (m.role === 'tool' || m.role === 'system')) { caches++; continue; }
    if (auteur && String(m.auteur || '') !== auteur) continue;
    if (apres && m.horodatage && String(m.horodatage) <= String(apres)) continue;
    const i = total++;
    parAuteur[m.auteur || m.role || '?'] = (parAuteur[m.auteur || m.role || '?'] || 0) + 1;
    if (m.branche_alternative) alternatifs++;
    if (i < decalage || i >= decalage + limite) continue;
    let texte = String(m.texte ?? '');
    const prive = !!det && det.test(texte);
    if (prive) masques++;
    messages.push({
      n: i, ligne, id: m.id || null, quand: m.horodatage || null, role: m.role || null, auteur: m.auteur || null, modele: m.modele || null,
      texte: prive ? det.masque : texte.slice(0, MAX_TEXTE), ...(prive ? { masque: true } : texte.length > MAX_TEXTE ? { tronque: texte.length } : {}),
      ...(m.pieces_jointes?.length ? { pieces_jointes: m.pieces_jointes.slice(0, 20).map(String) } : {}),
      ...(m.branche_alternative ? { branche_alternative: true } : {}), ...(m.est_dicte ? { dicte: true } : {}),
    });
  }
  const titrePrive = !!det && det.test(`${r.titre || entete?.titre || ''}`);
  return {
    cle: r.cle, titre: titrePrive ? det.masque_titre : (r.titre || entete?.titre || 'Sans titre'), source: r.dossier, source_nom: nomSource(r.dossier),
    projet: r.projet || null, debut: r.debut || entete?.debut || null, fin: r.fin || entete?.fin || null,
    canal: entete?.canal || null, ...(r.lance_depuis ? { lance_depuis: r.lance_depuis } : {}), ...(r.parent ? { parent: r.parent } : {}),
    fichier: `Brut/conversations/${r.chemin}`,
    total, decalage, messages, par_auteur: parAuteur, ...(caches ? { outils_et_systeme_caches: caches } : {}),
    ...(alternatifs ? { branches_alternatives: alternatifs } : {}), ...(masques || titrePrive ? { prives_masques: masques + (titrePrive ? 1 : 0) } : {}),
  };
}
