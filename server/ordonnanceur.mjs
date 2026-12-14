// Échéances persistantes. Chaque prise et son reçu sont écrits ensemble.
const ISO = ms => new Date(ms).toISOString();

export function createOrdonnanceur({ raw, maintenant = () => Date.now(), planifier = (f, ms) => { const m = setTimeout(f, ms); m.unref?.(); return m; }, annuler = m => clearTimeout(m) } = {}) {
  raw.exec(`CREATE TABLE IF NOT EXISTS echeances (
    cle TEXT PRIMARY KEY, quoi TEXT NOT NULL, thread_id TEXT, task_id INTEGER, du_le INTEGER NOT NULL,
    donnees TEXT, cree_le TEXT NOT NULL, maj_le TEXT NOT NULL)`);
  raw.exec(`CREATE INDEX IF NOT EXISTS echeances_du ON echeances(du_le)`);
  raw.exec(`CREATE TABLE IF NOT EXISTS echeances_livraisons (
    id INTEGER PRIMARY KEY, cle TEXT NOT NULL, quoi TEXT NOT NULL, prise_le INTEGER NOT NULL,
    etat TEXT NOT NULL, detail TEXT, fini_le INTEGER)`);
  const accuser = raw.prepare("UPDATE echeances_livraisons SET etat = ?, detail = ?, fini_le = ? WHERE id = ? AND etat = 'en_cours'");
  function prendre(e) {
    raw.exec('SAVEPOINT prise_echeance');
    try {
      const row = raw.prepare('DELETE FROM echeances WHERE cle = ? AND du_le = ? RETURNING *').get(e.cle, e.du_le);
      const id = row && raw.prepare("INSERT INTO echeances_livraisons(cle, quoi, prise_le, etat) VALUES (?, ?, ?, 'en_cours')")
        .run(row.cle, row.quoi, maintenant()).lastInsertRowid;
      raw.exec('RELEASE prise_echeance');
      return row && { ...row, livraison: id };
    } catch (error) {
      raw.exec('ROLLBACK TO prise_echeance; RELEASE prise_echeance');
      throw error;
    }
  }
  const gestionnaires = new Map();
  let minuteur = null, prochain = null, demarre = false, enCours = false;

  const lire = r => r && ({ ...r, donnees: JSON.parse(r.donnees || 'null') });

  /**
   * Programme (ou avance) l'échéance cle. garder : 'plus_tot' (défaut : une échéance plus proche n'est jamais repoussée) ou
   * 'remplacer'. fusion(ancien, neuf) : données gardées quand l'échéance existe déjà. Rend { cle, du_le, nouveau }.
   */
  function programmer(cle, quoi, quand, { thread_id = null, task_id = null, donnees = null, garder = 'plus_tot', fusion = null } = {}) {
    const du = Math.max(0, Math.round(Number(quand) || maintenant()));
    const now = ISO(maintenant());
    const deja = lire(raw.prepare(`SELECT * FROM echeances WHERE cle = ?`).get(String(cle)));
    if (deja) {
      const d = garder === 'plus_tot' ? Math.min(deja.du_le, du) : du;
      const dn = fusion ? fusion(deja.donnees, donnees) : (donnees ?? deja.donnees);
      raw.prepare(`UPDATE echeances SET quoi = ?, thread_id = ?, task_id = ?, du_le = ?, donnees = ?, maj_le = ? WHERE cle = ?`)
        .run(String(quoi), thread_id ?? deja.thread_id, task_id ?? deja.task_id, d, dn == null ? null : JSON.stringify(dn), now, String(cle));
      armer();
      return { cle, du_le: d, nouveau: false };
    }
    raw.prepare(`INSERT INTO echeances(cle, quoi, thread_id, task_id, du_le, donnees, cree_le, maj_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(String(cle), String(quoi), thread_id, task_id, du, donnees == null ? null : JSON.stringify(donnees), now, now);
    armer();
    return { cle, du_le: du, nouveau: true };
  }
  const retirer = cle => { const n = raw.prepare(`DELETE FROM echeances WHERE cle = ?`).run(String(cle)).changes; if (n) armer(); return n > 0; };
  const prevue = cle => lire(raw.prepare(`SELECT * FROM echeances WHERE cle = ?`).get(String(cle))) || null;
  const liste = () => raw.prepare(`SELECT * FROM echeances ORDER BY du_le`).all().map(lire);
  const enregistrer = (quoi, f) => { gestionnaires.set(String(quoi), f); armer(); };

  /** Exécute les échéances arrivées (chacune PRISE en base avant d'être lancée). Rend la liste des clés exécutées. */
  function passer() {
    if (enCours) return [];
    enCours = true;
    const faites = [];
    try {
      // Seulement les échéances que CETTE instance sait traiter (plusieurs ordonnanceurs peuvent partager une base de test).
      const quois = [...gestionnaires.keys()];
      if (!quois.length) return [];
      const dues = raw.prepare(`SELECT cle, du_le FROM echeances WHERE du_le <= ? AND quoi IN (${quois.map(() => '?').join(',')}) ORDER BY du_le LIMIT 50`).all(maintenant(), ...quois);
      for (const e of dues) {
        const prise = prendre(e);
        if (!prise) continue;
        const echec = err => {
          const message = String(err?.message || err).slice(0, 400);
          accuser.run('echec', message, maintenant(), prise.livraison);
          console.error('Échéance ' + prise.cle, message);
        };
        const fini = () => accuser.run('livree', null, maintenant(), prise.livraison);
        try {
          const resultat = gestionnaires.get(prise.quoi)(lire(prise));
          if (resultat && typeof resultat.then === 'function') resultat.then(fini, echec);
          else fini();
        } catch (err) { echec(err); }
        faites.push(e.cle);
      }
    } finally { enCours = false; }
    armer();
    return faites;
  }
  /** Un seul minuteur : la prochaine échéance (plafonné à 1 h, pour suivre une horloge qui saute). */
  function armer() {
    if (!demarre) return;
    const quois = [...gestionnaires.keys()];
    const p = quois.length ? raw.prepare(`SELECT MIN(du_le) AS d FROM echeances WHERE quoi IN (${quois.map(() => '?').join(',')})`).get(...quois)?.d : null;
    if (p == null) { if (minuteur) { annuler(minuteur); minuteur = null; prochain = null; } return; }
    if (minuteur && prochain != null && prochain <= p) return;
    if (minuteur) annuler(minuteur);
    prochain = p;
    minuteur = planifier(() => { minuteur = null; prochain = null; passer(); }, Math.min(Math.max(0, p - maintenant()), 3600e3));
  }
  function demarrer() {
    if (demarre) return;
    // Le serveur a déjà pris le verrou exclusif de cette instance. Une livraison
    // engagée avant la coupure reste visible ; son effet pourrait avoir eu lieu.
    raw.prepare("UPDATE echeances_livraisons SET etat = 'interrompue', fini_le = ? WHERE etat = 'en_cours'").run(maintenant());
    demarre = true;
    armer();
    passer();
  }
  function arreter() { demarre = false; if (minuteur) annuler(minuteur); minuteur = null; prochain = null; }
  return { programmer, retirer, prevue, liste, enregistrer, passer, demarrer, arreter };
}
