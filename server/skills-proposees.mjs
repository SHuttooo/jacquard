// Skills PROPOSÉES selon le sujet du fil (#122, 01/12) : quand un fil travaille visiblement sur un TP M2, l'agent reçoit
// une fois (dans <etat_actuel>, pour ce tour) la consigne de PROPOSER la méthode « tp-m2 » à l’utilisateur en une ligne, et
// de ne la suivre qu'après son accord. Rien n'est imposé : pas de skill chargée d'office, pas de réglage du fil modifié.
// Une seule proposition par fil et par skill (table skills_proposees) : on ne lui redemande pas à chaque message.
// Détection sans modèle (zéro token) : nom du projet, titre du fil, message de l’utilisateur, dossiers donnés au projet.

const sansAccents = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const M2 = /\brob\s*-?\s*5\b/;
const TP = /\btp\s*-?\s*\d{1,2}\b|\btravaux pratiques\b|\brapport de tp\b/;
const COURS = /\b(identification|automatique|robexp|machine learning|segway|kalman|moindres carres|rls)\b/;
const DOSSIER_COURS = /\/etudes\/cours\b/;

/** Le fil travaille-t-il sur un TP M2 ? → { nom: 'tp-m2', raison } ou null. Pur. */
export function detecterTpRob5({ projet = '', fil = '', texte = '', dossiers = [] } = {}) {
  const p = sansAccents(projet), f = sansAccents(fil), t = sansAccents(texte).slice(0, 4000);
  const d = (dossiers || []).map(x => sansAccents(String(x).replace(/\\/g, '/')));
  const tout = `${p} ${f} ${t}`;
  if (M2.test(tout) && (TP.test(tout) || COURS.test(tout) || /\brapport\b/.test(tout))) return { nom: 'tp-m2', raison: 'M2 et TP ou cours cités' };
  if (TP.test(`${f} ${t}`) && d.some(x => DOSSIER_COURS.test(x))) return { nom: 'tp-m2', raison: 'TP dans un projet relié à Etudes/Cours' };
  if (TP.test(`${f} ${t}`) && COURS.test(`${p} ${f} ${t}`) && /\b(etudes|cours|rob)\b/.test(p)) return { nom: 'tp-m2', raison: 'TP d’un cours M2 dans un projet d’études' };
  return null;
}

export const DETECTEURS = [detecterTpRob5];

/** Consigne d'un tour pour proposer une skill (une ligne, sans imposer). Pur. */
export function consigneProposition({ nom, raison }) {
  return `Skill proposée (pas imposée) : « ${nom} », la méthode de l’utilisateur pour ses TP M2 (${raison}). Dans ta réponse, propose-la-lui en UNE ligne (« Je peux suivre ta méthode ${nom} ? ») ; ne la suis (lire_skill ${nom}) que s’il accepte ou s’il te le demande, et ce qu’il demande dans le fil passe avant.`;
}

export function createSkillsProposees({ db, existe = () => true, maintenant = () => new Date().toISOString() }) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS skills_proposees (thread_id TEXT NOT NULL, nom TEXT NOT NULL, raison TEXT, at TEXT NOT NULL, PRIMARY KEY (thread_id, nom))`);
  const deja = (th, nom) => !!db.raw.prepare(`SELECT 1 FROM skills_proposees WHERE thread_id = ? AND nom = ?`).get(String(th), nom);
  /** Consigne à ajouter à ce tour, ou '' (rien à proposer, déjà proposé, skill absente). */
  function pourTour(thread, texte, { projet = '', dossiers = [] } = {}) {
    if (!thread?.id || thread.incognito) return '';
    for (const det of DETECTEURS) {
      const r = det({ projet, fil: thread.title || '', texte, dossiers });
      if (!r || !existe(r.nom) || deja(thread.id, r.nom)) continue;
      db.raw.prepare(`INSERT OR IGNORE INTO skills_proposees(thread_id, nom, raison, at) VALUES (?, ?, ?, ?)`).run(String(thread.id), r.nom, r.raison, maintenant());
      return consigneProposition(r);
    }
    return '';
  }
  const liste = th => db.raw.prepare(`SELECT nom, raison, at FROM skills_proposees WHERE thread_id = ? ORDER BY at`).all(String(th));
  return { pourTour, liste };
}
