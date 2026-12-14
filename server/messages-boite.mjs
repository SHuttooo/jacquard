// Messagerie unifiée (30/11) : stockage, index, recherche (mots + sens), niveaux N1/N2/N3, statuts « à répondre ».
//
// Deux couches (docs/messagerie-unifiee.md) :
// 1. L'ARCHIVE (source de vérité, « tout garder ») : Brut/messages/<réseau>/<compte>/<AAAA-MM>/<lot>.jsonl.chiffre,
//    écrite par le serveur seul, en ajout seul, CHIFFRÉE (AES-256-GCM, clé aléatoire dans le dossier des secrets de
//    Jacquard, ~/.jacquard/messages/cle, 0600). Les exports d'origine (_exports/) et les pièces jointes (_quarantaine/, rangées
//    par empreinte SHA-256, jamais ouvertes) sont chiffrés de la même façon.
// 2. L'INDEX (dérivé, reconstructible depuis l'archive : reconstruire()) : data/boite-messages.db, SQLite + FTS5, avec la
//    mémoire par le sens (LSA de server/memoire-sens.mjs, apprise sur les messages eux-mêmes). Les secrets repérés
//    (masquer() des importeurs) sont masqués dans l'index ; l'archive chiffrée garde l'original.
// Les agents n'ont AUCUN accès : pas d'outil, chemins refusés à la lecture (bac à sable : LECTURE_INTERDITE dans index.mjs).
//
// Niveaux : N1 libre, N2 perso (défaut), N3 privé (détecteur config/prive.yaml, ou niveau posé par l’utilisateur sur une
// conversation). Un message N3 n'apparaît jamais en clair dans une liste, une recherche ou un résumé automatique sans
// « voir le privé » (geste de l’utilisateur, journalisé).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, chmodSync, renameSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { randomBytes, createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { normaliserMessage, RESEAUX, NIVEAUX, idStable, texteLisible, expediteurAutomatique, nettoyerTexte } from './messages-modele.mjs';
import { detecteurN3 } from './prive.mjs';
import { termes, morceaux, apprendre, plonger, PARAMS } from './memoire-sens.mjs';
import { masquer } from './importeurs/secrets.mjs';
import { requeteFts } from './recherche-conversations.mjs';

const SCHEMA = `CREATE TABLE IF NOT EXISTS messages (cle TEXT PRIMARY KEY, conv TEXT NOT NULL, reseau TEXT, compte TEXT, conversation TEXT, id TEXT, de_nom TEXT, de_id TEXT,
  moi INTEGER DEFAULT 0, date TEXT, texte TEXT, pj TEXT, liens TEXT, lu INTEGER DEFAULT 0, repondu INTEGER DEFAULT 0, niveau TEXT DEFAULT 'N2',
  suspect TEXT, meta TEXT, lot TEXT, importe_le TEXT);
CREATE INDEX IF NOT EXISTS messages_conv ON messages(conv, date);
CREATE INDEX IF NOT EXISTS messages_source ON messages(reseau, compte, id);
CREATE INDEX IF NOT EXISTS messages_de ON messages(de_nom);
CREATE TABLE IF NOT EXISTS conversations (conv TEXT PRIMARY KEY, reseau TEXT, compte TEXT, conversation TEXT, titre TEXT, participants TEXT, dernier TEXT,
  nb INTEGER DEFAULT 0, non_lus INTEGER DEFAULT 0, a_repondre INTEGER DEFAULT 0, niveau TEXT DEFAULT 'N2', niveau_force TEXT, etat TEXT DEFAULT 'ouverte',
  moi_noms TEXT, suspects INTEGER DEFAULT 0, pj INTEGER DEFAULT 0);
CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(texte, de, titre, cle UNINDEXED, conv UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');
CREATE TABLE IF NOT EXISTS imports (id INTEGER PRIMARY KEY, quand TEXT, reseau TEXT, compte TEXT, nom TEXT, sha256 TEXT, format TEXT, ajoutes INTEGER, doublons INTEGER, rejets INTEGER, origine TEXT);
CREATE TABLE IF NOT EXISTS pieces (sha256 TEXT PRIMARY KEY, nom TEXT, taille INTEGER, risque TEXT, chemin TEXT, quand TEXT);
CREATE TABLE IF NOT EXISTS sens_modele (id INTEGER PRIMARY KEY CHECK (id = 1), k INTEGER, termes TEXT, v BLOB, docs INTEGER, appris_le TEXT);
CREATE TABLE IF NOT EXISTS sens_vecs (cle TEXT PRIMARY KEY, conv TEXT, v BLOB);
CREATE TABLE IF NOT EXISTS curseurs (source TEXT PRIMARY KEY, valeur TEXT, quand TEXT);
CREATE TABLE IF NOT EXISTS regles (id INTEGER PRIMARY KEY, nom TEXT, type TEXT, params TEXT, actif INTEGER DEFAULT 1, derniere TEXT, cree_le TEXT);
CREATE TABLE IF NOT EXISTS resumes (id INTEGER PRIMARY KEY, regle INTEGER, quand TEXT, titre TEXT, texte TEXT, donnees TEXT);
CREATE TABLE IF NOT EXISTS journal (id INTEGER PRIMARY KEY, quand TEXT, action TEXT, detail TEXT);`;

const MASQUE_N3 = '[message privé (N3) masqué — « Voir le privé » pour l’afficher]';
const ordreNiveau = n => NIVEAUX.indexOf(n);
const plusHaut = (a, b) => (ordreNiveau(a) >= ordreNiveau(b) ? a : b);

// ---------------- Chiffrement ----------------
// Tables créées dans UNE transaction (07/12) : une à une, chaque CREATE était un commit synchronisé ; sur le disque du NAS,
// ouvrir une boîte neuve prenait ~0,95 s et bloquait le serveur (« Voir un exemple » lent, t19 ; première lecture de la
// cloche, t22). En une fois : un seul commit.
export function schemaEnUneFois(db, sql) {
  db.exec('BEGIN');
  try { db.exec(sql); db.exec('COMMIT'); } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}

export function creerCoffre(dossierCle) {
  let cle = null;
  const f = join(dossierCle, 'cle');
  const laCle = () => {
    if (cle) return cle;
    mkdirSync(dossierCle, { recursive: true, mode: 0o700 });
    if (!existsSync(f)) { writeFileSync(f, randomBytes(32).toString('base64'), { mode: 0o600 }); try { chmodSync(f, 0o600); } catch {} }
    cle = Buffer.from(readFileSync(f, 'utf8').trim(), 'base64');
    if (cle.length !== 32) throw new Error('clé de la messagerie illisible (32 octets attendus)');
    return cle;
  };
  return {
    chiffrer(donnees) {
      const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', laCle(), iv);
      const data = Buffer.concat([c.update(Buffer.isBuffer(donnees) ? donnees : Buffer.from(String(donnees), 'utf8')), c.final()]);
      return JSON.stringify({ v: 1, algo: 'aes-256-gcm', iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
    },
    dechiffrer(texte) {
      const o = JSON.parse(String(texte));
      const d = createDecipheriv('aes-256-gcm', laCle(), Buffer.from(o.iv, 'base64'));
      d.setAuthTag(Buffer.from(o.tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(o.data, 'base64')), d.final()]);
    },
  };
}
const ecrireAtomique = (f, contenu) => { mkdirSync(dirname(f), { recursive: true }); const t = `${f}.tmp-${randomBytes(4).toString('hex')}`; writeFileSync(t, contenu, { mode: 0o600 }); renameSync(t, f); };

// ---------------- Boîte ----------------
// archive : dossier de l'archive (Brut/messages) ; index : fichier SQLite ; cles : dossier de la clé ;
// prive : () => conf de config/prive.yaml ; niveaux : { 'reseau' | 'reseau:compte' : 'N1' | 'N2' | 'N3' } (défaut N2).
export function creerBoite({ archive, index, cles, prive = () => ({}), niveaux = () => ({}), maintenant = () => new Date(), jetable = false }) {
  mkdirSync(archive, { recursive: true });
  const coffre = creerCoffre(cles);
  mkdirSync(dirname(index), { recursive: true });
  const db = new DatabaseSync(index);
  // Boîte jetable (l'exemple, dans un dossier temporaire) : rien à garder après un arrêt, donc aucun disque synchronisé.
  db.exec(jetable ? 'PRAGMA journal_mode = MEMORY; PRAGMA synchronous = OFF' : 'PRAGMA journal_mode = WAL');
  schemaEnUneFois(db, SCHEMA);
  const now = () => maintenant().toISOString();
  const det = () => detecteurN3(prive() || {});
  const niveauDefaut = (reseau, compte) => { const n = niveaux() || {}; const v = n[`${reseau}:${compte}`] || n[reseau] || n.defaut || 'N2'; return NIVEAUX.includes(v) ? v : 'N2'; };
  const journaliser = (action, detail = {}) => db.prepare('INSERT INTO journal (quand, action, detail) VALUES (?, ?, ?)').run(now(), action, JSON.stringify(detail).slice(0, 4000));

  // --- Archive chiffrée (ajout seul) ---
  function archiverLot(msgs) {
    const parMois = new Map();
    for (const m of msgs) { const k = `${m.reseau}/${m.compte}/${(m.date || now()).slice(0, 7)}`; (parMois.get(k) || parMois.set(k, []).get(k)).push(m); }
    const chemins = new Map();
    for (const [k, l] of parMois) {
      const rel = `${k}/${now().replace(/[-:.TZ]/g, '').slice(0, 14)}-${randomBytes(4).toString('hex')}.jsonl.chiffre`;
      ecrireAtomique(join(archive, rel), coffre.chiffrer(l.map(m => JSON.stringify(m)).join('\n') + '\n'));
      for (const m of l) chemins.set(m.cle, rel);
    }
    return chemins;
  }
  function garderOriginal(octets, nom) {
    const sha = createHash('sha256').update(octets).digest('hex');
    const rel = `_exports/${sha}.chiffre`;
    if (!existsSync(join(archive, rel))) ecrireAtomique(join(archive, rel), coffre.chiffrer(octets));
    return { sha256: sha, chemin: rel, nom: String(nom || '').slice(0, 200) };
  }
  // Pièce jointe : rangée à part, par empreinte (dédoublonnée), chiffrée ; jamais ouverte ni décompressée par Jacquard.
  function garderPieceJointe(octets, nom, risque = null) {
    const sha = createHash('sha256').update(octets).digest('hex');
    const rel = `_quarantaine/${sha}.bin.chiffre`;
    if (!existsSync(join(archive, rel))) ecrireAtomique(join(archive, rel), coffre.chiffrer(octets));
    db.prepare('INSERT OR IGNORE INTO pieces (sha256, nom, taille, risque, chemin, quand) VALUES (?, ?, ?, ?, ?, ?)').run(sha, String(nom).slice(0, 120), octets.length, risque, rel, now());
    return sha;
  }
  function lirePieceJointe(sha) {
    if (!/^[0-9a-f]{64}$/.test(String(sha))) throw new Error('empreinte invalide');
    const p = db.prepare('SELECT * FROM pieces WHERE sha256 = ?').get(sha);
    if (!p) throw new Error('pièce jointe absente de la quarantaine (seulement nommée dans l’export)');
    return { ...p, octets: coffre.dechiffrer(readFileSync(join(archive, p.chemin), 'utf8')) };
  }

  // --- Ajout de messages (import, synchronisation) ---
  const insMsg = db.prepare(`INSERT OR IGNORE INTO messages (cle, conv, reseau, compte, conversation, id, de_nom, de_id, moi, date, texte, pj, liens, lu, repondu, niveau, suspect, meta, lot, importe_le)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insFts = db.prepare('INSERT INTO fts (texte, de, titre, cle, conv) VALUES (?, ?, ?, ?, ?)');
  const existe = db.prepare('SELECT 1 FROM messages WHERE cle = ?');
  const getConv = db.prepare('SELECT * FROM conversations WHERE conv = ?');
  function brouillonPrive({ conv, transfert }) {
    if (conv && getConv.get(conv)?.niveau === 'N3') return true;
    if (!transfert) return false;
    const m = db.prepare('SELECT niveau, conv FROM messages WHERE cle = ?').get(transfert);
    return !m || m.niveau === 'N3' || getConv.get(m.conv)?.niveau === 'N3';
  }
  // Les outils lisent directement le fournisseur, parfois avant la synchronisation locale.
  const priveParId = db.prepare(`SELECT 1 FROM messages m JOIN conversations c ON c.conv=m.conv
    WHERE m.reseau=? AND m.compte=? AND m.id=? AND (m.niveau='N3' OR c.niveau='N3') LIMIT 1`);
  function mailPrive(reseau, compte, m) {
    if (m.niveau === 'N3' || niveauDefaut(reseau, compte) === 'N3' || det().test(JSON.stringify(m))) return true;
    const id = reseau === 'mail' ? m.message_id || m.id : m.id;
    const fil = m.fil || m.references?.match(/<[^>]+>/)?.[0];
    return !!priveParId.get(reseau, compte, String(id)) ||
      !!fil && getConv.get(idStable('conv', reseau, compte, fil))?.niveau === 'N3';
  }
  function indexer(m, lot, d, titre) {
    const conv = getConv.get(m.conv);
    const n3 = d.test(`${m.texte} ${titre || ''}`);
    const niveau = conv?.niveau_force || (n3 ? 'N3' : niveauDefaut(m.reseau, m.compte));
    const moiNoms = conv?.moi_noms ? JSON.parse(conv.moi_noms) : [];
    const moi = m.moi || moiNoms.includes(m.de.nom);
    const texteIndex = masquer(m.texte).texte; // secrets (mots de passe, jetons) masqués dans l'index en clair
    const r = insMsg.run(m.cle, m.conv, m.reseau, m.compte, m.conversation, m.id, m.de.nom, m.de.id, moi ? 1 : 0, m.date, texteIndex, JSON.stringify(m.pieces_jointes), JSON.stringify(m.liens),
      (m.lu || moi) ? 1 : 0, m.repondu ? 1 : 0, niveau, m.suspect.length ? JSON.stringify(m.suspect) : null, JSON.stringify(m.meta), lot, now());
    if (r.changes) insFts.run(texteIndex, m.de.nom, titre || '', m.cle, m.conv);
    if (!conv) db.prepare('INSERT OR IGNORE INTO conversations (conv, reseau, compte, conversation, titre, niveau) VALUES (?, ?, ?, ?, ?, ?)').run(m.conv, m.reseau, m.compte, m.conversation, titre || m.conversation, niveau);
    else if (titre && (!conv.titre || conv.titre === conv.conversation)) db.prepare('UPDATE conversations SET titre = ? WHERE conv = ?').run(titre, m.conv);
    return r.changes;
  }
  function recalculer(conv) {
    const c = getConv.get(conv); if (!c) return;
    const l = db.prepare('SELECT reseau, de_nom, de_id, moi, date, lu, niveau, suspect, pj, repondu, meta, texte FROM messages WHERE conv = ? ORDER BY date').all(conv);
    if (!l.length) return;
    const dernier = l.at(-1);
    const participants = [...new Set(l.filter(x => !x.moi).map(x => x.de_nom))].slice(0, 20);
    const niveau = c.niveau_force || l.reduce((n, x) => plusHaut(n, x.niveau), 'N1');
    // « Répondu » vaut pour les messages déjà là : un nouveau message reçu rouvre la conversation (sauf « ignorée »).
    // Mail automatique (noreply, newsletter, alerte, banque…) : jamais « à répondre ».
    const aRepondre = c.etat !== 'ignore' && !dernier.moi && !dernier.repondu && !expediteurAutomatique(dernier) ? 1 : 0;
    db.prepare(`UPDATE conversations SET dernier = ?, nb = ?, non_lus = ?, a_repondre = ?, niveau = ?, participants = ?, suspects = ?, pj = ? WHERE conv = ?`)
      .run(dernier.date, l.length, l.filter(x => !x.lu && !x.moi).length, aRepondre, niveau, JSON.stringify(participants), l.filter(x => x.suspect).length, l.reduce((s, x) => s + (JSON.parse(x.pj || '[]').length), 0), conv);
  }

  let apresAjout = null;
  function lireNouveaux(cles) {
    const q = db.prepare('SELECT m.cle, m.conv, m.reseau, m.compte, m.de_nom, m.de_id, m.moi, m.lu, m.date, m.texte, m.niveau, m.meta, c.titre, c.niveau conv_niveau FROM messages m LEFT JOIN conversations c ON c.conv = m.conv WHERE m.cle = ?');
    return cles.map(k => q.get(k)).filter(Boolean).map(r => ({ ...r, moi: !!r.moi, lu: !!r.lu, meta: (() => { try { return JSON.parse(r.meta || '{}') || {}; } catch { return {}; } })() }));
  }
  // messages : formes brutes (normaliserMessage) ; renvoie { ajoutes, doublons, rejets, erreurs, conversations }.
  function ajouter(bruts, { titres = {}, origine = 'import', nom = '', format = '', sha256 = null } = {}) {
    const d = det();
    const norm = [], erreurs = [];
    const vus = new Set();
    let doublons = 0;
    for (const b of bruts) {
      let m; try { m = normaliserMessage(b); } catch (e) { erreurs.push(e.message); continue; }
      if (vus.has(m.cle) || existe.get(m.cle)) { doublons++; continue; }
      vus.add(m.cle); norm.push(m);
    }
    const chemins = norm.length ? archiverLot(norm) : new Map();
    const convs = new Set(), nouvellesCles = [];
    let ajoutes = 0;
    db.exec('BEGIN');
    try {
      for (const m of norm) { const n = indexer(m, chemins.get(m.cle), d, titres[m.conversation] || m.conversation_titre || null); ajoutes += n; if (n) nouvellesCles.push(m.cle); convs.add(m.conv); }
      for (const c of convs) recalculer(c);
      const r = norm[0] || bruts[0] || {};
      db.prepare('INSERT INTO imports (quand, reseau, compte, nom, sha256, format, ajoutes, doublons, rejets, origine) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(now(), r.reseau || null, r.compte || null, String(nom).slice(0, 200), sha256, format, ajoutes, doublons, erreurs.length, origine);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    // Notifications (06/12) : les messages vraiment nouveaux (pas les doublons), lus depuis l'index (secrets déjà masqués).
    if (apresAjout && nouvellesCles.length) { try { apresAjout(lireNouveaux(nouvellesCles), { origine, nom }); } catch (e) { console.error('boîte : après ajout', e.message); } }
    return { ajoutes, doublons, rejets: erreurs.length, erreurs: erreurs.slice(0, 5), conversations: convs.size };
  }

  // --- Lecture (interface de l’utilisateur seulement) ---
  const masquerSi = (n3, voir, t) => (n3 && !voir ? MASQUE_N3 : t);
  const convPublic = (c, voir) => {
    const prive = c.niveau === 'N3';
    const der = db.prepare('SELECT reseau, texte, de_nom, de_id, moi, suspect, meta FROM messages WHERE conv = ? ORDER BY date DESC LIMIT 1').get(c.conv) || {};
    const auto = expediteurAutomatique(der);
    return { conv: c.conv, reseau: c.reseau, reseau_nom: RESEAUX[c.reseau]?.nom || c.reseau, compte: c.compte, titre: prive && !voir ? '[conversation privée]' : texteLisible(c.reseau, c.titre), participants: prive && !voir ? [] : JSON.parse(c.participants || '[]'),
      dernier: c.dernier, nb: c.nb, non_lus: c.non_lus, a_repondre: !!c.a_repondre && !auto, automatique: auto, niveau: c.niveau, niveau_force: c.niveau_force || null, etat: c.etat, suspects: c.suspects, pj: c.pj, prive_masque: prive && !voir,
      extrait: masquerSi(prive, voir, `${der.moi ? 'Moi : ' : ''}${texteLisible(c.reseau, der.texte || '').replace(/\s+/g, ' ').slice(0, 160)}`) };
  };
  function filtres({ reseau, compte, contact, a_repondre, niveau, non_lus } = {}) {
    const w = [], a = [];
    if (reseau) { w.push('c.reseau = ?'); a.push(reseau); }
    if (compte) { w.push('c.compte = ?'); a.push(compte); }
    if (contact) { w.push('(c.participants LIKE ? OR c.titre LIKE ?)'); a.push(`%${contact}%`, `%${contact}%`); }
    if (a_repondre) w.push('c.a_repondre = 1');
    if (non_lus) w.push('c.non_lus > 0');
    if (niveau) { w.push('c.niveau = ?'); a.push(niveau); }
    return { w, a };
  }
  function lister(o = {}) {
    const { w, a } = filtres(o);
    const l = db.prepare(`SELECT * FROM conversations c ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY c.dernier DESC LIMIT ?`).all(...a, Math.max(1, Math.min(500, o.limite || 100)));
    return l.map(c => convPublic(c, !!o.voirPrive));
  }
  function totaux() {
    const t = db.prepare('SELECT COUNT(*) conversations, SUM(nb) messages, SUM(a_repondre) a_repondre, SUM(non_lus) non_lus FROM conversations').get();
    const parReseau = db.prepare('SELECT reseau, compte, COUNT(*) conversations, SUM(nb) messages, SUM(a_repondre) a_repondre, SUM(non_lus) non_lus, MAX(dernier) dernier FROM conversations GROUP BY reseau, compte ORDER BY reseau, compte').all();
    return { conversations: t.conversations || 0, messages: t.messages || 0, a_repondre: t.a_repondre || 0, non_lus: t.non_lus || 0, comptes: parReseau.map(r => ({ ...r, reseau_nom: RESEAUX[r.reseau]?.nom || r.reseau })) };
  }
  function conversation(conv, { voirPrive = false } = {}) {
    const c = getConv.get(String(conv)); if (!c) return null;
    const prive = c.niveau === 'N3';
    const msgs = db.prepare('SELECT * FROM messages WHERE conv = ? ORDER BY date, rowid').all(c.conv).map(m => ({
      cle: m.cle, id: m.id, de: { nom: texteLisible(m.reseau, m.de_nom), id: m.de_id }, moi: !!m.moi, date: m.date, lu: !!m.lu, niveau: m.niveau,
      texte: masquerSi(prive || m.niveau === 'N3', voirPrive, texteLisible(m.reseau, m.texte)), pieces_jointes: prive && !voirPrive ? [] : JSON.parse(m.pj || '[]'), liens: prive && !voirPrive ? [] : JSON.parse(m.liens || '[]'),
      suspect: m.suspect ? JSON.parse(m.suspect) : [], meta: prive && !voirPrive ? {} : JSON.parse(m.meta || '{}'), reseau: m.reseau, compte: m.compte }));
    if (voirPrive && prive) journaliser('voir_prive', { conv: c.conv });
    return { conversation: convPublic(c, voirPrive), messages: msgs };
  }
  function messagesBruts(conv, limite = 50) { // pour l'encadré remis à un agent (geste de l’utilisateur) et la réponse Gmail
    return db.prepare('SELECT * FROM messages WHERE conv = ? ORDER BY date DESC, rowid DESC LIMIT ?').all(String(conv), limite).reverse().map(m => ({
      cle: m.cle, reseau: m.reseau, compte: m.compte, id: m.id, de: { nom: m.de_nom, id: m.de_id }, moi: !!m.moi, date: m.date, texte: m.texte, niveau: m.niveau,
      pieces_jointes: JSON.parse(m.pj || '[]'), suspect: m.suspect ? JSON.parse(m.suspect) : [], meta: JSON.parse(m.meta || '{}') }));
  }
  function marquer(conv, { lu, etat, niveau, moi } = {}) {
    const c = getConv.get(String(conv)); if (!c) throw new Error('conversation introuvable');
    if (lu) db.prepare('UPDATE messages SET lu = 1 WHERE conv = ?').run(c.conv);
    if (etat) { if (!['ouverte', 'repondu', 'ignore'].includes(etat)) throw new Error('état : ouverte, repondu ou ignore'); db.prepare('UPDATE conversations SET etat = ? WHERE conv = ?').run(etat, c.conv); if (etat !== 'ouverte') db.prepare('UPDATE messages SET repondu = 1 WHERE conv = ? AND moi = 0').run(c.conv); else db.prepare('UPDATE messages SET repondu = 0 WHERE conv = ?').run(c.conv); }
    if (niveau !== undefined) {
      if (niveau !== null && !NIVEAUX.includes(niveau)) throw new Error('niveau : N1, N2 ou N3');
      db.prepare('UPDATE conversations SET niveau_force = ? WHERE conv = ?').run(niveau, c.conv);
      if (niveau) db.prepare('UPDATE messages SET niveau = ? WHERE conv = ?').run(niveau, c.conv);
      else { const d = det(), up = db.prepare('UPDATE messages SET niveau = ? WHERE cle = ?'); for (const x of db.prepare('SELECT cle, reseau, compte, texte FROM messages WHERE conv = ?').all(c.conv)) up.run(d.test(`${x.texte} ${c.titre || ''}`) ? 'N3' : niveauDefaut(x.reseau, x.compte), x.cle); }
      journaliser('niveau', { conv: c.conv, niveau });
    }
    if (moi !== undefined) { // « c'est moi » : nom de l’utilisateur dans cette conversation (export sans identité)
      const noms = [...new Set([...(c.moi_noms ? JSON.parse(c.moi_noms) : []), String(moi).slice(0, 200)])].filter(Boolean);
      db.prepare('UPDATE conversations SET moi_noms = ? WHERE conv = ?').run(JSON.stringify(noms), c.conv);
      // Retenu pour les prochains imports (même nom dans d'autres exports) : seulement le nom, jamais de contenu.
      const tous = new Set(JSON.parse(db.prepare("SELECT valeur FROM curseurs WHERE source = 'moi_noms'").get()?.valeur || '[]')); tous.add(String(moi).slice(0, 200));
      db.prepare("INSERT OR REPLACE INTO curseurs (source, valeur, quand) VALUES ('moi_noms', ?, ?)").run(JSON.stringify([...tous].slice(-50)), now());
      db.prepare(`UPDATE messages SET moi = 1, lu = 1 WHERE conv = ? AND de_nom IN (${noms.map(() => '?').join(',')})`).run(c.conv, ...noms);
    }
    recalculer(c.conv);
    return convPublic(getConv.get(c.conv), false);
  }

  // --- Recherche : mots (FTS5), sens (LSA), mixte (fusion par rang) ---
  function chercherMots(q, o = {}) {
    const { w, a } = filtres(o);
    const lignes = db.prepare(`SELECT f.cle, f.conv, bm25(fts) score, snippet(fts, 0, '«', '»', '…', 20) extrait FROM fts f JOIN conversations c ON c.conv = f.conv
      WHERE fts MATCH ? ${w.length ? 'AND ' + w.join(' AND ') : ''} ORDER BY score LIMIT 300`).all(requeteFts(q), ...a);
    return lignes.map((l, i) => ({ ...l, rang: i }));
  }
  function chargerModele() {
    const r = db.prepare('SELECT * FROM sens_modele WHERE id = 1').get();
    if (!r) return null;
    const t = JSON.parse(r.termes);
    return { k: r.k, termes: new Map(t), V: new Float32Array(r.v.buffer.slice(r.v.byteOffset, r.v.byteOffset + r.v.byteLength)), docs: r.docs };
  }
  const texteSens = m => `${m.de_nom || ''} ${m.texte || ''}`;
  // Apprend (ou réapprend quand le corpus a grossi de moitié) et projette les messages pas encore plongés.
  function mettreAJourSens({ reapprendre = false } = {}) {
    let mo = chargerModele();
    const n = db.prepare('SELECT COUNT(*) n FROM messages').get().n;
    if (n < 3) return { appris: false, vecteurs: 0, note: 'trop peu de messages' };
    let appris = false;
    if (reapprendre || !mo || n > mo.docs * 1.5) {
      const docs = db.prepare('SELECT de_nom, texte FROM messages').all().map(m => termes(texteSens(m)));
      // Messages courts, boîte qui commence petite : peu de dimensions (≈ 1 pour 30 messages, de 4 à 96) et β = 0,5 pour que
      // les grands thèmes dominent. Mesuré sur un corpus simulé de 241 messages : k = 8 retrouve « entretien avec le
      // recruteur » pour « candidature » (rang 7 sur 241), k = 31 ne le retrouve plus (rang 79+).
      mo = apprendre(docs, { ...PARAMS, k: Math.min(96, Math.max(4, Math.round(n / 30))), sur: 8, dfMin: 1, dfMaxPart: 0.5, vocabMax: 20000, beta: 0.5 });
      // Dimensions presque vides (boîte petite ou répétitive) : retirées, sinon la pondération σ^β amplifie du bruit.
      const smax = mo.sigma[0] || 1;
      for (let c = 0; c < mo.k; c++) if (mo.sigma[c] < smax * 0.02) for (let j = 0; j < mo.termes.size; j++) mo.V[j * mo.k + c] = 0;
      db.prepare('INSERT OR REPLACE INTO sens_modele (id, k, termes, v, docs, appris_le) VALUES (1, ?, ?, ?, ?, ?)').run(mo.k, JSON.stringify([...mo.termes]), Buffer.from(mo.V.buffer), n, now());
      db.exec('DELETE FROM sens_vecs');
      appris = true;
    }
    const ins = db.prepare('INSERT OR REPLACE INTO sens_vecs (cle, conv, v) VALUES (?, ?, ?)');
    let vecteurs = 0;
    db.exec('BEGIN');
    for (const m of db.prepare('SELECT m.cle, m.conv, m.de_nom, m.texte FROM messages m LEFT JOIN sens_vecs s ON s.cle = m.cle WHERE s.cle IS NULL').all()) {
      const bouts = morceaux(texteSens(m), { minCar: 3 }).map(([i, j]) => texteSens(m).slice(i, j));
      const e = plonger(mo, termes(bouts.join(' ') || texteSens(m)));
      if (!e) continue;
      ins.run(m.cle, m.conv, Buffer.from(e.buffer)); vecteurs++;
    }
    db.exec('COMMIT');
    return { appris, vecteurs };
  }
  function chercherSens(q, o = {}) {
    const mo = chargerModele(); if (!mo) return [];
    const e = plonger(mo, termes(q)); if (!e) return [];
    const { w, a } = filtres(o);
    const l = db.prepare(`SELECT s.cle, s.conv, s.v FROM sens_vecs s JOIN conversations c ON c.conv = s.conv ${w.length ? 'WHERE ' + w.join(' AND ') : ''}`).all(...a);
    const sc = l.map(x => { const v = new Float32Array(x.v.buffer.slice(x.v.byteOffset, x.v.byteOffset + x.v.byteLength)); let s = 0; for (let i = 0; i < v.length; i++) s += v[i] * e[i]; return { cle: x.cle, conv: x.conv, score: s }; });
    return sc.filter(x => x.score > (o.seuil ?? 0.15)).sort((x, y) => y.score - x.score).slice(0, 300).map((x, i) => ({ ...x, rang: i }));
  }
  // Résultat groupé par conversation ; extraits N3 masqués sans « voir le privé ».
  function chercher(q, o = {}) {
    if (!String(q || '').trim()) throw new Error('requête vide');
    const mode = ['mots', 'sens', 'mixte'].includes(o.mode) ? o.mode : 'mixte';
    let lm = []; if (mode !== 'sens') { try { lm = chercherMots(q, o); } catch { lm = []; } }
    // En mixte, le sens n'ajoute que des messages nettement proches (sur un petit corpus, la LSA est bruitée).
    // En mixte, le sens ne s'ajoute qu'une fois la boîte assez fournie pour apprendre (≥ 200 messages) et seulement pour des
    // messages nettement proches : sur un petit corpus, la LSA est du bruit. Le mode « sens » seul reste disponible.
    const docs = mode === 'mixte' ? (db.prepare('SELECT docs FROM sens_modele WHERE id = 1').get()?.docs || 0) : Infinity;
    const ls = mode === 'sens' || (mode === 'mixte' && docs >= 200) ? chercherSens(q, { ...o, seuil: mode === 'mixte' ? 0.35 : 0.15 }) : [];
    const score = new Map();
    for (const [l, poids] of [[lm, 1], [ls, 1]]) for (const x of l) { const p = score.get(x.cle) || { cle: x.cle, conv: x.conv, s: 0, extrait: null, par: [] }; p.s += poids / (60 + x.rang); if (x.extrait) p.extrait = x.extrait; p.par.push(l === lm ? 'mots' : 'sens'); score.set(x.cle, p); }
    const parConv = new Map();
    for (const p of [...score.values()].sort((a, b) => b.s - a.s)) {
      if (!parConv.has(p.conv)) { if (parConv.size >= Math.max(1, Math.min(100, o.limite || 30))) continue; parConv.set(p.conv, { s: p.s, hits: [] }); }
      const g = parConv.get(p.conv); if (g.hits.length < 3) g.hits.push(p);
    }
    const getM = db.prepare('SELECT cle, de_nom, moi, date, texte, niveau FROM messages WHERE cle = ?');
    let masques = 0;
    const conversations = [...parConv.entries()].map(([conv, g]) => {
      const c = getConv.get(conv); const pub = convPublic(c, !!o.voirPrive);
      return { ...pub, score: Math.round(g.s * 10000) / 10000, trouves: g.hits.map(h => { const m = getM.get(h.cle); const n3 = m.niveau === 'N3' || c.niveau === 'N3'; if (n3 && !o.voirPrive) masques++;
        return { cle: m.cle, de: m.de_nom, moi: !!m.moi, date: m.date, par: [...new Set(h.par)], extrait: masquerSi(n3, !!o.voirPrive, h.extrait || String(m.texte).replace(/\s+/g, ' ').slice(0, 200)) }; }) };
    });
    if (o.voirPrive && conversations.some(c => c.niveau === 'N3')) journaliser('voir_prive_recherche', { q: String(q).slice(0, 100) });
    return { requete: q, mode, conversations, ...(masques ? { extraits_prives_masques: masques } : {}) };
  }

  // --- Reconstruction de l'index depuis l'archive chiffrée (preuve que l'archive suffit) ---
  function lotsDe(dossier = archive, out = []) {
    for (const e of readdirSync(dossier, { withFileTypes: true })) {
      if (e.name.startsWith('_')) continue;
      const p = join(dossier, e.name);
      if (e.isDirectory()) lotsDe(p, out); else if (e.name.endsWith('.jsonl.chiffre')) out.push(p);
    }
    return out;
  }
  function relireArchive() {
    const msgs = [];
    for (const f of lotsDe()) for (const l of coffre.dechiffrer(readFileSync(f, 'utf8')).toString('utf8').split('\n')) if (l.trim()) msgs.push(JSON.parse(l));
    return msgs;
  }
  function reconstruire() {
    const etats = db.prepare('SELECT conv, titre, niveau_force, etat, moi_noms FROM conversations').all();
    db.exec('DELETE FROM messages; DELETE FROM fts; DELETE FROM conversations; DELETE FROM sens_vecs; DELETE FROM sens_modele;');
    const msgs = relireArchive();
    const d = det();
    db.exec('BEGIN');
    for (const e of etats) db.prepare('INSERT INTO conversations (conv, titre, niveau_force, etat, moi_noms) VALUES (?, ?, ?, ?, ?)').run(e.conv, e.titre, e.niveau_force, e.etat, e.moi_noms);
    for (const m of msgs) indexer(m, null, d, m.conversation_titre);
    for (const m of msgs) db.prepare('UPDATE conversations SET reseau = ?, compte = ?, conversation = ? WHERE conv = ?').run(m.reseau, m.compte, m.conversation, m.conv);
    for (const c of new Set(msgs.map(m => m.conv))) recalculer(c);
    db.exec('COMMIT');
    return { messages: msgs.length };
  }

  // Mail déjà rangé reconnu automatique après coup (en-têtes List-Unsubscribe… lus à la synchro suivante) : meta.auto posé
  // dans l'index (l'archive chiffrée, en ajout seul, n'est pas réécrite) et la conversation recalculée. Rend true si changé.
  function marquerAutomatique(reseau, compte, id, raison) {
    const r = db.prepare('SELECT cle, conv, meta FROM messages WHERE reseau = ? AND compte = ? AND id = ?').get(reseau, compte, String(id));
    if (!r || !raison) return false;
    let meta = {}; try { meta = JSON.parse(r.meta || '{}') || {}; } catch {}
    if (meta.auto) return false;
    meta.auto = String(raison).slice(0, 60);
    db.prepare('UPDATE messages SET meta = ? WHERE cle = ?').run(JSON.stringify(meta), r.cle);
    recalculer(r.conv);
    return true;
  }

  // v2 (06/12) : une fois, les conversations de mails déjà rangées sont recalculées (mails automatiques ≠ « à répondre »).
  if (!db.prepare("SELECT 1 FROM curseurs WHERE source = 'mails_auto_v1'").get()) {
    try { for (const { conv } of db.prepare("SELECT conv FROM conversations WHERE reseau IN ('gmail', 'outlook', 'mail')").all()) recalculer(conv); } catch {}
    db.prepare("INSERT OR REPLACE INTO curseurs (source, valeur, quand) VALUES ('mails_auto_v1', '1', ?)").run(now());
  }
  // v3 (07/12) : nouvelles heuristiques (sous-domaine d'envoi, lien de désinscription, mail@ / rappel@…) : un recalcul de
  // plus, une seule fois (curseur mails_auto_v2). Idempotent : recalculer ne fait que relire les messages rangés.
  if (!db.prepare("SELECT 1 FROM curseurs WHERE source = 'mails_auto_v2'").get()) {
    try { for (const { conv } of db.prepare("SELECT conv FROM conversations WHERE reseau IN ('gmail', 'outlook', 'mail') AND a_repondre = 1").all()) recalculer(conv); } catch {}
    db.prepare("INSERT OR REPLACE INTO curseurs (source, valeur, quand) VALUES ('mails_auto_v2', '1', ?)").run(now());
  }
  // Corps d'un mail relu chez Gmail (07/12) : le texte rangé avait perdu ses retours à la ligne. L'index seulement (l'archive
  // chiffrée, en ajout seul, garde l'original) ; meta.relu évite de relire à chaque ouverture. Rend true si changé.
  function remplacerTexte(cle, texte) {
    const r = db.prepare('SELECT cle, conv, de_nom, meta FROM messages WHERE cle = ?').get(String(cle));
    if (!r) return false;
    let meta = {}; try { meta = JSON.parse(r.meta || '{}') || {}; } catch {}
    meta.relu = 1;
    const t = nettoyerTexte(String(texte || ''));
    const texteIndex = masquer(t).texte;
    const titre = getConv.get(r.conv)?.titre || '';
    db.exec('BEGIN');
    try {
      if (t.trim()) {
        db.prepare('UPDATE messages SET texte = ?, meta = ? WHERE cle = ?').run(texteIndex, JSON.stringify(meta), r.cle);
        db.prepare('DELETE FROM fts WHERE cle = ?').run(r.cle);
        insFts.run(texteIndex, r.de_nom, titre, r.cle, r.conv);
      } else db.prepare('UPDATE messages SET meta = ? WHERE cle = ?').run(JSON.stringify(meta), r.cle);
      recalculer(r.conv);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return !!t.trim();
  }
  return {
    archive, index, coffre, db, journaliser, ajouter, lister, totaux, conversation, messagesBruts, mailPrive, brouillonPrive, marquer, chercher, mettreAJourSens, reconstruire, relireArchive,
    garderOriginal, garderPieceJointe, lirePieceJointe, recalculer, marquerAutomatique, remplacerTexte,
    // Médias (07/12) : un message par sa clé (transfert, citation) ; pièces jointes mises à jour après récupération
    // (Gmail, Discord, Instagram → quarantaine). L'index seulement : l'archive garde le message d'origine.
    message: cle => { const m = db.prepare('SELECT * FROM messages WHERE cle = ?').get(String(cle)); return m ? { cle: m.cle, conv: m.conv, reseau: m.reseau, compte: m.compte, id: m.id, de: { nom: m.de_nom, id: m.de_id }, moi: !!m.moi, date: m.date, texte: m.texte, niveau: m.niveau, pieces_jointes: JSON.parse(m.pj || '[]'), meta: JSON.parse(m.meta || '{}') } : null; },
    majPieces: (cle, pj) => db.prepare('UPDATE messages SET pj = ? WHERE cle = ?').run(JSON.stringify(pj), String(cle)).changes,
    pieceConnue: sha => !!db.prepare('SELECT 1 FROM pieces WHERE sha256 = ?').get(String(sha)),
    surAjout: f => { apresAjout = typeof f === 'function' ? f : null; },
    mesNoms: () => { try { return JSON.parse(db.prepare("SELECT valeur FROM curseurs WHERE source = 'moi_noms'").get()?.valeur || '[]'); } catch { return []; } },
    curseur: (source, valeur) => { if (valeur === undefined) return db.prepare('SELECT valeur FROM curseurs WHERE source = ?').get(source)?.valeur ?? null; db.prepare('INSERT OR REPLACE INTO curseurs (source, valeur, quand) VALUES (?, ?, ?)').run(source, String(valeur), now()); return valeur; },
    imports: (n = 20) => db.prepare('SELECT * FROM imports ORDER BY id DESC LIMIT ?').all(n),
    journal: (n = 50) => db.prepare('SELECT * FROM journal ORDER BY id DESC LIMIT ?').all(n),
    fermer: () => { try { db.close(); } catch {} },
  };
}
