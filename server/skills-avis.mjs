// Avis des agents sur les skills et les rôles (module « Skills et rôles », 07/12, demande de l’utilisateur : « que tous les
// fils qui utilisent une skill puissent la noter, on fait la moyenne, on récupère les retours », sans trop de tokens).
//   - Outil noter_skill({ avis: [{ nom, type, note 1-5, retour ≤ 200 caractères }] }) : plusieurs en un appel.
//     Refusé pour une skill ou un rôle que le fil n'a pas vraiment utilisé (trace des usages du classement) ; un avis par
//     fil et par élément (le dernier remplace l'ancien) ; texte coupé à 200 caractères.
//   - Rappel ÉCONOME : aucune consigne permanente ; une ligne pour CE tour seulement, quand le fil a dépassé un seuil
//     (8 tours, ou 30 min, depuis le dernier avis ou la dernière demande ; ou une compaction de fin de session) ET a
//     utilisé au moins une skill ou un rôle pas encore noté. Mesure : ~45 tokens, au plus une fois par seuil.
//   - Stockage : table SQLite skills_avis_agents (aucun fichier). Lu par la carte du module, le classement de
//     chercher_skill (L’utilisateur 70 %, agents 30 %) et la revue de la semaine (mal notée par les agents → amélioration
//     réécrite, toujours « À relire »).

export const SEUIL_AVIS = { tours: 8, minutes: 30, max_noms: 6, max_avis: 20, retour_max: 200 };
/** Poids dans le classement : l’utilisateur (étoiles, 👍👎, critiques) 70 %, moyenne des agents 30 %. */
export const POIDS = { proprio: 0.7, agents: 0.3 };

/** Note combinée pour le classement (0-1). noteUtilisateur : note bayésienne du classement ; moyenneAgents : 1-5. Pur. */
export function noteCombinee(noteUtilisateur, moyenneAgents, nAgents) {
  const m = typeof noteUtilisateur === 'number' ? noteUtilisateur : 0.6;
  if (!nAgents || typeof moyenneAgents !== 'number') return m;
  return Math.round((POIDS.proprio * m + POIDS.agents * ((moyenneAgents - 1) / 4)) * 1000) / 1000;
}
/** Ligne de consigne du tour (≈ 45 tokens). Pur. */
export function ligneAvis(elements) {
  const l = elements.slice(0, SEUIL_AVIS.max_noms).map(e => `${e.nom}${e.type === 'role' ? ' (rôle)' : ''}`);
  return `Avis : en fin de réponse, appelle une fois noter_skill({ avis: [{ nom, type, note 1-5, retour court }] }) pour : ${l.join(', ')}. Rien d'autre à ce sujet.`;
}

export function createAvisAgents({ db, maintenant = () => Date.now(), bus = null, outilConnu = () => true, existe = () => true }) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS skills_avis_agents (type TEXT NOT NULL, nom TEXT NOT NULL, thread_id TEXT NOT NULL, project_id TEXT,
    note INTEGER NOT NULL, retour TEXT, modele TEXT, at TEXT NOT NULL, PRIMARY KEY (type, nom, thread_id))`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS skills_avis_fils (thread_id TEXT PRIMARY KEY, dernier_avis TEXT, derniere_demande TEXT, compaction INTEGER NOT NULL DEFAULT 0)`);
  const iso = (t = maintenant()) => new Date(t).toISOString();
  const etatFil = id => db.raw.prepare(`SELECT * FROM skills_avis_fils WHERE thread_id = ?`).get(id) || null;
  const majFil = (id, champs) => {
    const a = etatFil(id) || { dernier_avis: null, derniere_demande: null, compaction: 0 };
    const n = { ...a, ...champs };
    db.raw.prepare(`INSERT OR REPLACE INTO skills_avis_fils(thread_id, dernier_avis, derniere_demande, compaction) VALUES (?, ?, ?, ?)`).run(id, n.dernier_avis, n.derniere_demande, n.compaction ? 1 : 0);
  };

  /** Skills et rôles vraiment utilisés par un fil (trace du classement ; les étoiles du module ne comptent pas). */
  function utilises(thread_id) {
    try {
      return db.raw.prepare(`SELECT categorie AS type, candidat AS nom, MIN(at) premier FROM classement_usages WHERE thread_id = ? AND categorie IN ('skill', 'role')
        AND COALESCE(source, '') NOT LIKE 'etoiles:%' GROUP BY categorie, candidat`).all(thread_id);
    } catch { return []; }
  }
  const dejaNotes = thread_id => new Set(db.raw.prepare(`SELECT type || '|' || nom k FROM skills_avis_agents WHERE thread_id = ?`).all(thread_id).map(x => x.k));

  /** Avis d'un fil. → { enregistres: [noms], refuses: [{ nom, raison }] } */
  function noter({ thread_id, project_id = null, avis, modele = null }) {
    if (!thread_id) throw new Error('noter_skill se fait depuis un fil');
    const th = db.getThread?.(thread_id);
    if (th?.incognito) return { enregistres: [], refuses: [], info: 'fil incognito : rien n’est noté' };
    const l = (Array.isArray(avis) ? avis : avis ? [avis] : []).slice(0, SEUIL_AVIS.max_avis);
    if (!l.length) throw new Error('avis : une liste [{ nom, type, note 1-5, retour }]');
    const vus = new Set(utilises(thread_id).map(u => `${u.type}|${u.nom}`));
    const out = { enregistres: [], refuses: [] };
    for (const a of l) {
      const nom = String(a?.nom || '').trim().toLowerCase().replace(/^.*:/, ''), type = a?.type === 'role' ? 'role' : 'skill';
      const note = Math.round(Number(a?.note));
      if (!nom) { out.refuses.push({ nom: '?', raison: 'nom manquant' }); continue; }
      if (!(note >= 1 && note <= 5)) { out.refuses.push({ nom, raison: 'note : 1 à 5' }); continue; }
      if (!vus.has(`${type}|${nom}`)) { out.refuses.push({ nom, raison: `ce fil n'a pas utilisé ${type === 'role' ? 'ce rôle' : 'cette skill'}` }); continue; }
      if (!existe(type, nom)) { out.refuses.push({ nom, raison: 'inconnu(e)' }); continue; }
      const retour = String(a?.retour || '').replace(/\s+/g, ' ').trim().slice(0, SEUIL_AVIS.retour_max) || null;
      db.raw.prepare(`INSERT OR REPLACE INTO skills_avis_agents(type, nom, thread_id, project_id, note, retour, modele, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(type, nom, thread_id, project_id || th?.project_id || null, note, retour, modele ? String(modele).slice(0, 80) : null, iso());
      out.enregistres.push(nom);
    }
    if (out.enregistres.length) majFil(thread_id, { dernier_avis: iso(), compaction: 0 });
    return out;
  }

  /** Moyenne et derniers retours des agents pour un élément. → { moyenne, n, derniers } */
  function stats(type, nom, { derniers = 5 } = {}) {
    try {
      const g = db.raw.prepare(`SELECT AVG(note) m, COUNT(*) n FROM skills_avis_agents WHERE type = ? AND nom = ?`).get(type, nom);
      const d = derniers ? db.raw.prepare(`SELECT a.note, a.retour, a.thread_id, a.at, a.modele, t.title AS titre, t.project_id FROM skills_avis_agents a LEFT JOIN threads t ON t.id = a.thread_id
        WHERE a.type = ? AND a.nom = ? ORDER BY a.at DESC LIMIT ?`).all(type, nom, derniers) : [];
      return { moyenne: g.n ? Math.round(g.m * 10) / 10 : null, n: g.n, derniers: d };
    } catch { return { moyenne: null, n: 0, derniers: [] }; }
  }

  /**
   * Ligne de consigne pour CE tour, ou null. Seuil : 8 tours de l’utilisateur ou d'un coordinateur, ou 30 min, depuis le
   * dernier avis ou la dernière demande (à défaut : la première utilisation), ou une compaction de fin de session ;
   * et au moins un élément utilisé pas encore noté par ce fil. La demande est notée : pas de nouvelle ligne avant le seuil suivant.
   */
  function pourTour(thread) {
    if (!thread?.id || thread.incognito || !outilConnu()) return null;
    const u = utilises(thread.id); if (!u.length) return null;
    const notes = dejaNotes(thread.id), restants = u.filter(x => !notes.has(`${x.type}|${x.nom}`));
    if (!restants.length) return null;
    const e = etatFil(thread.id);
    const ref = [e?.dernier_avis, e?.derniere_demande].filter(Boolean).sort().pop() || u.map(x => x.premier).sort()[0];
    let tours = 0; try { tours = db.raw.prepare(`SELECT COUNT(*) n FROM messages WHERE thread_id = ? AND role = 'user' AND created_at > ?`).get(thread.id, ref).n; } catch {}
    const minutes = (maintenant() - Date.parse(ref)) / 60e3;
    if (!(e?.compaction || tours >= SEUIL_AVIS.tours || minutes >= SEUIL_AVIS.minutes)) return null;
    majFil(thread.id, { derniere_demande: iso(), compaction: 0 });
    return ligneAvis(restants);
  }
  // Compaction de fin de session (server/fil-contexte.mjs émet { type: 'compaction', etat: 'fini' }) : avis au tour suivant.
  bus?.on?.('ev', ev => { try { if (ev?.type === 'compaction' && ev.etat === 'fini' && ev.thread_id && !ev.elagage) majFil(ev.thread_id, { compaction: 1 }); } catch {} });

  /** Éléments mal notés par les agents (au moins n avis, moyenne ≤ seuil). → Map "type|nom" → stats */
  function malNotes({ min = 2, seuil = 2.5 } = {}) {
    try {
      return new Map(db.raw.prepare(`SELECT type, nom, AVG(note) m, COUNT(*) n FROM skills_avis_agents GROUP BY type, nom HAVING COUNT(*) >= ? AND AVG(note) <= ?`).all(min, seuil)
        .map(r => [`${r.type}|${r.nom}`, { moyenne: Math.round(r.m * 10) / 10, n: r.n }]));
    } catch { return new Map(); }
  }
  return { noter, stats, pourTour, utilises, malNotes };
}
