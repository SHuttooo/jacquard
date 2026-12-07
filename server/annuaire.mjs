// Annuaire des personnes (#60, 30/11) : une fiche par personne (nom, adresses mail, téléphone, identifiants WhatsApp,
// Discord…, projets liés, notes) et l'historique des échanges tiré de la messagerie unifiée (server/messages-boite.mjs).
//
// Où : dans l'index de la boîte (data/boite-messages.db, sur le NAS), à côté des messages ; ce fichier est déjà refusé
// en lecture aux agents (LECTURE_INTERDITE dans index.mjs) et il est reconstructible pour la partie tirée des messages.
// Rien dans Suivi : un annuaire contient des numéros et des adresses (données personnelles de tiers).
//
// Dédoublonnage :
// - un identifiant FORT (adresse mail, numéro de téléphone, identifiant propre au réseau : id Discord, @Telegram…) n'appartient
//   qu'à une fiche : le même mail ou le même numéro vu sur deux réseaux = la même personne, automatiquement ;
// - un nom affiché seul (export WhatsApp sans numéro, Signal…) est un identifiant FAIBLE : il rattache les messages du même
//   nom sur le même réseau, mais jamais un identifiant fort à une fiche existante ;
// - dans le doute (même nom sur deux fiches, un expéditeur qui porte le mail de l'une et le numéro de l'autre, un nom qui
//   arrive avec un numéro), RIEN n'est fusionné : une fusion est PROPOSÉE, l’utilisateur la fait (ou l'écarte) d'un clic.
// Niveaux : une fiche N3 (posée par l’utilisateur, ou dont tous les messages sont N3) est masquée sans « voir le privé ».
import { NIVEAUX, RESEAUX } from './messages-modele.mjs';
import { masquer } from './importeurs/secrets.mjs';

export const TYPES = {
  mail: 'Adresse mail', tel: 'Téléphone', whatsapp: 'WhatsApp', discord: 'Discord', telegram: 'Telegram', signal: 'Signal', linkedin: 'LinkedIn',
  instagram: 'Instagram', messenger: 'Messenger', slack: 'Slack', sms: 'SMS', autre: 'Autre',
};
const SCHEMA = `CREATE TABLE IF NOT EXISTS personnes (id INTEGER PRIMARY KEY, nom TEXT NOT NULL, notes TEXT, projets TEXT DEFAULT '[]', niveau TEXT, origine TEXT DEFAULT 'messages', cree_le TEXT, modifie_le TEXT);
CREATE TABLE IF NOT EXISTS identifiants (id INTEGER PRIMARY KEY, personne INTEGER NOT NULL, type TEXT NOT NULL, valeur TEXT NOT NULL, affichage TEXT, fort INTEGER DEFAULT 1, source TEXT DEFAULT 'messages', cree_le TEXT, UNIQUE (type, valeur));
CREATE INDEX IF NOT EXISTS identifiants_personne ON identifiants(personne);
CREATE TABLE IF NOT EXISTS expediteurs (reseau TEXT NOT NULL, de_nom TEXT NOT NULL, de_id TEXT NOT NULL DEFAULT '', personne INTEGER NOT NULL, PRIMARY KEY (reseau, de_nom, de_id));
CREATE INDEX IF NOT EXISTS expediteurs_personne ON expediteurs(personne);
CREATE TABLE IF NOT EXISTS fusions_proposees (a INTEGER NOT NULL, b INTEGER NOT NULL, raison TEXT, quand TEXT, PRIMARY KEY (a, b));
CREATE TABLE IF NOT EXISTS fusions_ecartees (a INTEGER NOT NULL, b INTEGER NOT NULL, quand TEXT, PRIMARY KEY (a, b));`;

// ---------------- Normalisation des identifiants ----------------
const RE_MAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
export function normMail(v) { const m = String(v ?? '').match(/<([^<>]+)>\s*$/); const s = (m ? m[1] : String(v ?? '')).trim().toLowerCase(); return RE_MAIL.test(s) ? s : null; }
// Numéro : chiffres seulement, « 00 » → « + », numéro français à 10 chiffres (0X…) → +33X…. Au moins 8 chiffres.
export function normTel(v) {
  const s = String(v ?? '').trim();
  if (!/^\+?[\d\s().\- ]{8,25}$/.test(s)) return null;
  let d = s.replace(/[^\d+]/g, '');
  if (d.startsWith('00')) d = '+' + d.slice(2);
  if (!d.startsWith('+') && /^0[1-9]\d{8}$/.test(d)) d = '+33' + d.slice(1);
  const chiffres = d.replace(/\D/g, '');
  return chiffres.length >= 8 && chiffres.length <= 15 ? (d.startsWith('+') ? d : chiffres) : null;
}
export const normNom = n => String(n ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const typeDuReseau = r => (TYPES[r] && !['mail', 'tel'].includes(r) ? r : ['gmail', 'outlook', 'mail'].includes(r) ? 'mail' : 'autre');

// Identifiants d'un expéditeur : forts (mail, téléphone, id du réseau) et faible (nom affiché sur ce réseau).
export function identifiantsExpediteur(reseau, deNom, deId) {
  const out = [], vus = new Set();
  const add = (type, valeur, affichage, fort) => { const k = `${type}\u0001${valeur}`; if (valeur && !vus.has(k)) { vus.add(k); out.push({ type, valeur, affichage: String(affichage ?? valeur).slice(0, 200), fort: fort ? 1 : 0 }); } };
  for (const v of [deId, deNom]) {
    if (!v) continue;
    const m = normMail(v); if (m) { add('mail', m, m, true); continue; }
    const t = normTel(v); if (t) add('tel', t, String(v).trim(), true);
  }
  if (deId && !normMail(deId) && !normTel(deId)) add(typeDuReseau(reseau), String(deId).trim().toLowerCase().slice(0, 200), deId, true);
  const nn = normNom(deNom);
  // Mail : l'adresse suffit, le nom affiché n'ajoute rien (et varie d'un client à l'autre).
  if (nn && !normMail(deNom) && !normTel(deNom) && !(typeDuReseau(reseau) === 'mail' && out.length)) add(typeDuReseau(reseau), `nom:${nn}`, `${deNom} (nom affiché)`, false);
  return out;
}

export function creerAnnuaire(boite, { maintenant = () => new Date() } = {}) {
  const db = boite.db;
  db.exec(SCHEMA);
  const now = () => maintenant().toISOString();
  const journaliser = (action, detail) => { try { boite.journaliser(action, detail); } catch {} };
  const paire = (a, b) => (a < b ? [a, b] : [b, a]);
  const proposer = (a, b, raison) => {
    if (!a || !b || a === b) return;
    const [x, y] = paire(a, b);
    if (db.prepare('SELECT 1 FROM fusions_ecartees WHERE a = ? AND b = ?').get(x, y)) return;
    db.prepare('INSERT OR IGNORE INTO fusions_proposees (a, b, raison, quand) VALUES (?, ?, ?, ?)').run(x, y, String(raison).slice(0, 300), now());
  };
  const idDe = (type, valeur) => db.prepare('SELECT personne FROM identifiants WHERE type = ? AND valeur = ?').get(type, valeur)?.personne ?? null;
  const ajouterId = (personne, i, source = 'messages') => db.prepare('INSERT OR IGNORE INTO identifiants (personne, type, valeur, affichage, fort, source, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?)').run(personne, i.type, i.valeur, i.affichage, i.fort, source, now()).changes;
  const creerPersonne = (nom, origine = 'messages') => Number(db.prepare('INSERT INTO personnes (nom, origine, cree_le, modifie_le) VALUES (?, ?, ?, ?)').run(String(nom || 'Inconnu').slice(0, 200), origine, now(), now()).lastInsertRowid);
  const nomDe = id => db.prepare('SELECT nom FROM personnes WHERE id = ?').get(id)?.nom || `#${id}`;

  // Rattache les expéditeurs pas encore connus (incrémental : seulement les nouveaux). L’utilisateur lui-même est ignoré.
  function rafraichir() {
    const moi = new Set((boite.mesNoms?.() || []).map(normNom));
    const nouveaux = db.prepare(`SELECT DISTINCT m.reseau, IFNULL(m.de_nom, '') de_nom, IFNULL(m.de_id, '') de_id FROM messages m
      LEFT JOIN expediteurs e ON e.reseau = m.reseau AND e.de_nom = IFNULL(m.de_nom, '') AND e.de_id = IFNULL(m.de_id, '')
      WHERE m.moi = 0 AND e.personne IS NULL`).all();
    let crees = 0, rattaches = 0;
    if (!nouveaux.length) return { crees, rattaches, propositions: 0 };
    const avant = db.prepare('SELECT COUNT(*) n FROM fusions_proposees').get().n;
    db.exec('BEGIN');
    try {
      for (const x of nouveaux) {
        if (!x.de_nom && !x.de_id) continue;
        if (x.de_nom && moi.has(normNom(x.de_nom)) && !x.de_id) continue;
        const ids = identifiantsExpediteur(x.reseau, x.de_nom, x.de_id);
        const forts = ids.filter(i => i.fort), faibles = ids.filter(i => !i.fort);
        const parFort = [...new Set(forts.map(i => idDe(i.type, i.valeur)).filter(Boolean))];
        const parFaible = [...new Set(faibles.map(i => idDe(i.type, i.valeur)).filter(Boolean))];
        let p;
        if (parFort.length) {
          // Même mail / numéro / id = même personne. Deux fiches différentes portées par le même expéditeur : doute → proposition.
          p = parFort[0];
          for (const autre of parFort.slice(1)) proposer(p, autre, `le même expéditeur (${RESEAUX[x.reseau]?.nom || x.reseau}) porte un identifiant de chacune`);
          for (const i of forts) if (!idDe(i.type, i.valeur)) ajouterId(p, i);
          for (const i of faibles) { const q = idDe(i.type, i.valeur); if (!q) ajouterId(p, i); else if (q !== p) proposer(p, q, `même nom affiché sur ${RESEAUX[x.reseau]?.nom || x.reseau}`); }
          // Fiche nommée par un numéro ou une adresse (export sans nom) : elle prend le premier vrai nom vu.
          const nomActuel = db.prepare('SELECT nom FROM personnes WHERE id = ?').get(p)?.nom || '';
          if ((normTel(nomActuel) || normMail(nomActuel)) && x.de_nom && !normTel(x.de_nom) && !normMail(x.de_nom)) db.prepare('UPDATE personnes SET nom = ? WHERE id = ?').run(x.de_nom.slice(0, 200), p);
          rattaches++;
        } else if (parFaible.length && !forts.length) {
          p = parFaible[0]; rattaches++; // même nom sur le même réseau, sans rien d'autre : mêmes messages, même fiche
        } else {
          p = creerPersonne(x.de_nom || x.de_id); crees++;
          for (const i of forts) ajouterId(p, i);
          for (const i of faibles) { const q = idDe(i.type, i.valeur); if (!q) ajouterId(p, i); else proposer(q, p, `même nom affiché sur ${RESEAUX[x.reseau]?.nom || x.reseau}, mais un numéro ou une adresse en plus`); }
        }
        db.prepare('INSERT OR IGNORE INTO expediteurs (reseau, de_nom, de_id, personne) VALUES (?, ?, ?, ?)').run(x.reseau, x.de_nom, x.de_id, p);
      }
      // Même nom (sans accents ni casse) sur deux fiches : proposition.
      const parNom = new Map();
      for (const r of db.prepare('SELECT id, nom FROM personnes').all()) { const n = normNom(r.nom); if (n.length < 3 || normTel(r.nom) || normMail(r.nom)) continue; (parNom.get(n) || parNom.set(n, []).get(n)).push(r.id); }
      for (const l of parNom.values()) for (let i = 1; i < l.length; i++) proposer(l[0], l[i], 'même nom');
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { crees, rattaches, propositions: db.prepare('SELECT COUNT(*) n FROM fusions_proposees').get().n - avant };
  }

  // Statistiques par personne, en une requête : messages reçus d'elle, conversations, dernier échange, part N3.
  const STATS = `SELECT e.personne, COUNT(m.cle) nb, COUNT(DISTINCT m.conv) convs, MAX(m.date) dernier, MIN(m.date) premier, SUM(CASE WHEN m.niveau = 'N3' THEN 1 ELSE 0 END) n3,
    GROUP_CONCAT(DISTINCT m.reseau) reseaux FROM expediteurs e JOIN messages m ON m.reseau = e.reseau AND IFNULL(m.de_nom, '') = e.de_nom AND IFNULL(m.de_id, '') = e.de_id`;
  const estPrivee = (p, s) => p.niveau === 'N3' || (!p.niveau && s && s.nb > 0 && s.n3 === s.nb);
  const resume = (p, s, voirPrive) => {
    const prive = estPrivee(p, s);
    const masque = prive && !voirPrive;
    const ids = masque ? [] : db.prepare('SELECT id, type, valeur, affichage, fort, source FROM identifiants WHERE personne = ? ORDER BY fort DESC, type').all(p.id);
    return { id: p.id, nom: masque ? '[personne privée]' : p.nom, niveau: p.niveau || (prive ? 'N3' : 'N2'), niveau_pose: p.niveau || null, prive, prive_masque: masque,
      identifiants: ids.map(i => ({ id: i.id, type: i.type, type_nom: TYPES[i.type] || i.type, valeur: i.valeur, affichage: i.affichage || i.valeur, fort: !!i.fort, source: i.source })),
      projets: masque ? [] : JSON.parse(p.projets || '[]'), messages: s?.nb || 0, conversations: s?.convs || 0, dernier: s?.dernier || null, premier: s?.premier || null,
      reseaux: s?.reseaux ? s.reseaux.split(',') : [], origine: p.origine };
  };

  function lister({ q = '', voirPrive = false, limite = 500 } = {}) {
    rafraichir();
    const stats = new Map(db.prepare(`${STATS} GROUP BY e.personne`).all().map(s => [s.personne, s]));
    let l = db.prepare('SELECT * FROM personnes').all();
    const qq = normNom(q);
    if (qq) {
      const parId = new Set(db.prepare('SELECT personne FROM identifiants WHERE valeur LIKE ? OR affichage LIKE ?').all(`%${String(q).trim().toLowerCase()}%`, `%${String(q).trim()}%`).map(r => r.personne));
      l = l.filter(p => normNom(p.nom).includes(qq) || parId.has(p.id));
      if (!voirPrive) l = l.filter(p => !estPrivee(p, stats.get(p.id))); // une recherche ne révèle pas une fiche privée
    }
    const out = l.map(p => resume(p, stats.get(p.id), voirPrive)).sort((a, b) => String(b.dernier || '').localeCompare(String(a.dernier || '')) || a.nom.localeCompare(b.nom, 'fr'));
    return out.slice(0, Math.max(1, Math.min(2000, limite)));
  }

  function suggestions({ voirPrive = false } = {}) {
    rafraichir();
    const stats = new Map(db.prepare(`${STATS} GROUP BY e.personne`).all().map(s => [s.personne, s]));
    const get = id => db.prepare('SELECT * FROM personnes WHERE id = ?').get(id);
    return db.prepare('SELECT * FROM fusions_proposees ORDER BY quand DESC').all().map(f => {
      const a = get(f.a), b = get(f.b); if (!a || !b) return null;
      return { a: resume(a, stats.get(a.id), voirPrive), b: resume(b, stats.get(b.id), voirPrive), raison: f.raison, quand: f.quand };
    }).filter(Boolean);
  }

  function fiche(id, { voirPrive = false, limite = 40 } = {}) {
    rafraichir();
    const p = db.prepare('SELECT * FROM personnes WHERE id = ?').get(Number(id));
    if (!p) return null;
    const s = db.prepare(`${STATS} WHERE e.personne = ? GROUP BY e.personne`).get(p.id);
    const r = resume(p, s, voirPrive);
    if (r.prive_masque) return { personne: { ...r, notes: null }, conversations: [], messages: [], suggestions: [] };
    if (voirPrive && r.prive) journaliser('voir_prive_personne', { personne: p.id });
    // Conversations où elle a écrit ; dans chacune, ses messages et ceux de l’utilisateur (les échanges), du plus récent au plus ancien.
    const convs = db.prepare(`SELECT c.conv, c.reseau, c.compte, c.titre, c.niveau, c.dernier, c.nb, COUNT(m.cle) d_elle FROM expediteurs e
      JOIN messages m ON m.reseau = e.reseau AND IFNULL(m.de_nom, '') = e.de_nom AND IFNULL(m.de_id, '') = e.de_id JOIN conversations c ON c.conv = m.conv
      WHERE e.personne = ? GROUP BY c.conv ORDER BY c.dernier DESC LIMIT 200`).all(p.id);
    const masqueConv = c => c.niveau === 'N3' && !voirPrive;
    const ids = convs.map(c => c.conv);
    const msgs = ids.length ? db.prepare(`SELECT m.cle, m.conv, m.reseau, m.de_nom, m.moi, m.date, m.texte, m.niveau, EXISTS (SELECT 1 FROM expediteurs e WHERE e.personne = ? AND e.reseau = m.reseau AND e.de_nom = IFNULL(m.de_nom, '') AND e.de_id = IFNULL(m.de_id, '')) d_elle
      FROM messages m WHERE m.conv IN (${ids.map(() => '?').join(',')}) ORDER BY m.date DESC LIMIT 400`).all(p.id, ...ids).filter(m => m.d_elle || m.moi).slice(0, Math.max(1, Math.min(200, limite))) : [];
    const titre = new Map(convs.map(c => [c.conv, c]));
    const sugg = db.prepare('SELECT * FROM fusions_proposees WHERE a = ? OR b = ?').all(p.id, p.id).map(f => { const autre = f.a === p.id ? f.b : f.a; return { autre, nom: nomDe(autre), raison: f.raison }; });
    return {
      personne: { ...r, notes: p.notes || '' },
      conversations: convs.map(c => ({ conv: c.conv, reseau: c.reseau, reseau_nom: RESEAUX[c.reseau]?.nom || c.reseau, compte: c.compte, titre: masqueConv(c) ? '[conversation privée]' : c.titre, niveau: c.niveau, dernier: c.dernier, nb: c.nb, d_elle: c.d_elle, prive_masque: masqueConv(c) })),
      messages: msgs.map(m => { const c = titre.get(m.conv); const mq = (m.niveau === 'N3' || c?.niveau === 'N3') && !voirPrive;
        return { cle: m.cle, conv: m.conv, reseau: m.reseau, reseau_nom: RESEAUX[m.reseau]?.nom || m.reseau, conversation: mq ? '[conversation privée]' : c?.titre, moi: !!m.moi, de: m.moi ? 'Moi' : m.de_nom, date: m.date,
          extrait: mq ? '[message privé (N3) masqué]' : String(m.texte || '').replace(/\s+/g, ' ').slice(0, 300) }; }),
      suggestions: sugg,
    };
  }

  // Fiche d'un expéditeur (lien depuis un message de la messagerie).
  function deExpediteur(reseau, deNom, deId) {
    rafraichir();
    return db.prepare('SELECT personne FROM expediteurs WHERE reseau = ? AND de_nom = ? AND de_id = ?').get(String(reseau || ''), String(deNom || ''), String(deId || ''))?.personne ?? null;
  }

  // ---------------- Gestes de l’utilisateur ----------------
  const verifierNotes = t => { const s = String(t ?? '').slice(0, 5000); if (masquer(s).secrets?.length) { const e = new Error('les notes ressemblent à un secret (mot de passe, clé) : pas ici, garde-le dans ton gestionnaire de mots de passe'); e.code = 'secret'; throw e; } return s; };
  function creer({ nom, notes = '', projets = [] } = {}) {
    if (!String(nom || '').trim()) throw new Error('nom vide');
    const id = creerPersonne(String(nom).trim(), 'manuel');
    db.prepare('UPDATE personnes SET notes = ?, projets = ? WHERE id = ?').run(verifierNotes(notes), JSON.stringify((Array.isArray(projets) ? projets : []).map(String).slice(0, 50)), id);
    journaliser('personne_creee', { personne: id });
    return id;
  }
  function modifier(id, { nom, notes, projets, niveau } = {}) {
    const p = db.prepare('SELECT * FROM personnes WHERE id = ?').get(Number(id)); if (!p) throw new Error('personne introuvable');
    if (nom !== undefined) { if (!String(nom).trim()) throw new Error('nom vide'); db.prepare('UPDATE personnes SET nom = ? WHERE id = ?').run(String(nom).trim().slice(0, 200), p.id); }
    if (notes !== undefined) db.prepare('UPDATE personnes SET notes = ? WHERE id = ?').run(verifierNotes(notes), p.id);
    if (projets !== undefined) { if (!Array.isArray(projets)) throw new Error('projets : une liste'); db.prepare('UPDATE personnes SET projets = ? WHERE id = ?').run(JSON.stringify([...new Set(projets.map(x => String(x).slice(0, 100)))].slice(0, 50)), p.id); }
    if (niveau !== undefined) { if (niveau !== null && !NIVEAUX.includes(niveau)) throw new Error('niveau : N1, N2 ou N3'); db.prepare('UPDATE personnes SET niveau = ? WHERE id = ?').run(niveau, p.id); journaliser('niveau_personne', { personne: p.id, niveau }); }
    db.prepare('UPDATE personnes SET modifie_le = ? WHERE id = ?').run(now(), p.id);
  }
  function ajouterIdentifiant(id, { type, valeur } = {}) {
    const p = db.prepare('SELECT id FROM personnes WHERE id = ?').get(Number(id)); if (!p) throw new Error('personne introuvable');
    if (!TYPES[type]) throw new Error(`type inconnu : ${Object.keys(TYPES).join(', ')}`);
    const brut = String(valeur ?? '').trim().slice(0, 200);
    let v = brut.toLowerCase();
    if (type === 'mail') { v = normMail(brut); if (!v) throw new Error('adresse mail invalide'); }
    if (type === 'tel' || (type === 'whatsapp' && normTel(brut))) { const t = normTel(brut); if (!t) throw new Error('numéro invalide'); v = t; type = 'tel'; }
    if (!v) throw new Error('valeur vide');
    const deja = idDe(type, v);
    if (deja === p.id) return { deja: true };
    if (deja) { const e = new Error(`déjà sur la fiche « ${nomDe(deja)} » : même identifiant = même personne, fusionne les deux fiches`); e.code = 'doublon'; e.autre = deja; proposer(p.id, deja, `${TYPES[type]} ${v} donné à la main`); throw e; }
    ajouterId(p.id, { type, valeur: v, affichage: brut, fort: 1 }, 'manuel');
    return { ok: true };
  }
  function retirerIdentifiant(id, iid) {
    const r = db.prepare('DELETE FROM identifiants WHERE id = ? AND personne = ?').run(Number(iid), Number(id));
    if (!r.changes) throw new Error('identifiant introuvable');
  }
  // Fusion : geste de l’utilisateur seulement (jamais automatique). Tout passe sur « garder » ; rien n'est perdu (notes jointes).
  function fusionner(garder, retirer) {
    garder = Number(garder); retirer = Number(retirer);
    if (!garder || !retirer || garder === retirer) throw new Error('deux fiches différentes');
    const a = db.prepare('SELECT * FROM personnes WHERE id = ?').get(garder), b = db.prepare('SELECT * FROM personnes WHERE id = ?').get(retirer);
    if (!a || !b) throw new Error('personne introuvable');
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE OR IGNORE identifiants SET personne = ? WHERE personne = ?').run(garder, retirer);
      db.prepare('DELETE FROM identifiants WHERE personne = ?').run(retirer);
      db.prepare('UPDATE expediteurs SET personne = ? WHERE personne = ?').run(garder, retirer);
      const projets = [...new Set([...JSON.parse(a.projets || '[]'), ...JSON.parse(b.projets || '[]')])];
      const notes = [a.notes, b.notes && `(de la fiche « ${b.nom} ») ${b.notes}`].filter(Boolean).join('\n\n').slice(0, 5000);
      const niveau = [a.niveau, b.niveau].filter(Boolean).sort((x, y) => NIVEAUX.indexOf(y) - NIVEAUX.indexOf(x))[0] || null;
      db.prepare('UPDATE personnes SET projets = ?, notes = ?, niveau = ?, modifie_le = ? WHERE id = ?').run(JSON.stringify(projets), notes || null, niveau, now(), garder);
      for (const f of db.prepare('SELECT * FROM fusions_proposees WHERE a = ? OR b = ?').all(retirer, retirer)) {
        db.prepare('DELETE FROM fusions_proposees WHERE a = ? AND b = ?').run(f.a, f.b);
        const autre = f.a === retirer ? f.b : f.a; if (autre !== garder) proposer(garder, autre, f.raison);
      }
      db.prepare('DELETE FROM fusions_ecartees WHERE a = ? OR b = ?').run(retirer, retirer);
      db.prepare('DELETE FROM personnes WHERE id = ?').run(retirer);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    journaliser('fusion_personnes', { garder, retirer });
    return garder;
  }
  function ecarter(a, b) {
    const [x, y] = paire(Number(a), Number(b));
    db.prepare('DELETE FROM fusions_proposees WHERE a = ? AND b = ?').run(x, y);
    db.prepare('INSERT OR IGNORE INTO fusions_ecartees (a, b, quand) VALUES (?, ?, ?)').run(x, y, now());
  }

  return { rafraichir, lister, suggestions, fiche, deExpediteur, creer, modifier, ajouterIdentifiant, retirerIdentifiant, fusionner, ecarter };
}
