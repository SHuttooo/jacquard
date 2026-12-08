// Réessai automatique quand un exécutant est indisponible et messages d'échec de carte en clair (Fiche 8b & 8c, 07/12/2026).
// Cas réel : fil Études M2 73e39b31 — carte Q224 validée, nas-docker indisponible → notification « Q224 : échec à l'exécution »
// et l'agent renvoyait le travail sur le PC de l’utilisateur (Q225).
// Désormais :
//   1. causeEchecCarteEnClair() rend un motif lisible en français (ex. « le bac à sable du NAS ne répondait pas, je réessaie dès qu’il revient ») ;
//   2. createReessaiExecuteur() garde la commande validée dans SQLite (table executeurs_en_attente) et la relance toute seule
//      dès que l'exécutant revient, une seule fois, sans nouvelle carte et sans renvoyer le travail au PC.
// Pas de double exécution : passage atomique attente → en_cours (UPDATE conditionnel) ; une relance interrompue par un
// redémarrage n'est jamais rejouée ; une remise en attente n'a lieu que si pris === false (commande jamais lancée).

export const REESSAI_DEFAUT = {
  actif: true,
  delai_sonde_ms: 15000,
  expiration_h: 6,
  max_essais: 10,
};

const RE_INDISPO = /aucun ex[ée]cutant disponible|indisponible|injoignable|\b(econnrefused|enotfound|econnreset|ehostunreach)\b|fetch failed|pc [ée]teint|appli (jacquard|jacquard)[^.]*ferm[ée]e|aucun pc associ[ée]/i;
const court = (s, n = 180) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** Nom lisible d'un exécutant pour les notifications à l’utilisateur. */
export function nomExecuteurClair(id) {
  const s = String(id || '').trim().toLowerCase();
  if (!s) return 'l’exécutant';
  if (s === 'nas-docker' || /bac[- ]?[aà][- ]?sable/.test(s)) return 'le bac à sable du NAS';
  if (s === 'pc-windows') return 'le PC Windows';
  if (s === 'pc-ubuntu') return 'le PC Ubuntu';
  if (s === 'pc') return 'le PC';
  if (s === 'cloud-claude') return 'le cloud Claude';
  if (s === 'local') return 'le serveur local';
  return `l’exécutant ${id}`;
}

/**
 * Traduit une raison technique d'échec de carte en une phrase courte et claire pour l’utilisateur.
 * Ex. { info: 'nas-docker : aucun exécutant disponible (nas-docker indisponible)', executeur: 'nas-docker', indisponible: true, reessai: true }
 *   → « le bac à sable du NAS ne répondait pas, je réessaie dès qu’il revient ».
 */
export function causeEchecCarteEnClair({ info = '', executeur = null, indisponible = false, reessai = false } = {}) {
  const brut = String(info || '').replace(/^échec\s*:\s*/i, '').trim();
  const estIndispo = !!indisponible || RE_INDISPO.test(brut);
  if (estIndispo) {
    if (!reessai && /aucun pc associ[ée]/i.test(brut)) return 'aucun PC associé';
    let qui = executeur ? nomExecuteurClair(executeur) : null;
    if (!qui) {
      if (/nas-docker|bac[- ]?[aà][- ]?sable/i.test(brut)) qui = 'le bac à sable du NAS';
      else if (/pc-windows/i.test(brut)) qui = 'le PC Windows';
      else if (/pc-ubuntu/i.test(brut)) qui = 'le PC Ubuntu';
      else if (/\bpc\b|appli (jacquard|jacquard)/i.test(brut)) qui = 'le PC';
      else qui = 'l’exécutant';
    }
    if (reessai) return `${qui} ne répondait pas, je réessaie dès qu’il revient`;
    if (/pc [ée]teint|appli (jacquard|jacquard)[^.]*ferm[ée]e/i.test(brut)) return 'le PC est éteint ou l’appli Jacquard y est fermée';
    return `${qui} ne répond pas`;
  }
  if (/interrompue par un red[ée]marrage/i.test(brut)) return 'interrompue par un redémarrage, non rejouée';
  if (/hors[_ ]d[ée]lai|d[ée]lai de \d+|commande arr[êe]t[ée]e \(d[ée]lai|timeout|pas de r[ée]sultat du pc en 10 minutes/i.test(brut)) return 'la commande a dépassé le délai autorisé';
  if (/a chang[ée] \(ou disparu\) depuis ton accord/i.test(brut)) return court(brut, 180);
  if (/refus[ée] par le garde/i.test(brut)) return court(brut, 180);
  const propre = brut.replace(/^(nas-docker|pc-windows|pc-ubuntu|local|cloud-claude|ex[ée]cutant)\s*:\s*/i, '').trim();
  return propre ? court(propre, 180) : 'échec à l’exécution';
}

/** Phrase complète d'une notification toast / push pour une carte Qn. */
export function texteNotificationCarte({ id, statut = 'echec', raison = '', info = '', executeur = null, indisponible = false, reessai = false } = {}) {
  const estReessai = !!reessai || statut === 'reessai';
  const cause = String(raison || '').trim() || causeEchecCarteEnClair({ info, executeur, indisponible: indisponible || estReessai, reessai: estReessai });
  return `Q${id} : ${cause}`;
}

/**
 * File persistante de réessai automatique quand un exécutant est indisponible au moment d'exécuter une carte validée.
 */
export function createReessaiExecuteur({
  db,
  runner = null,
  executeurDisponible = async () => false,
  executer = async () => ({ ok: false, info: 'exécuteur absent' }),
  reglages = () => ({}),
  notifier = () => {},
  titreFil = () => 'Jacquard',
  lienFil = () => '/',
  journalGarde = null,
  surFin = null,
  maintenant = () => Date.now(),
} = {}) {
  const R = db.raw;
  R.exec(`CREATE TABLE IF NOT EXISTS executeurs_en_attente (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    demande_id INTEGER UNIQUE,
    owner TEXT,
    project_id TEXT,
    thread_id TEXT,
    executeur_id TEXT NOT NULL,
    outil TEXT NOT NULL,
    input TEXT NOT NULL,
    detail TEXT,
    titre TEXT NOT NULL,
    statut TEXT NOT NULL DEFAULT 'attente',
    essais INTEGER NOT NULL DEFAULT 0,
    max_essais INTEGER NOT NULL DEFAULT 10,
    cree_le TEXT NOT NULL,
    expire_le TEXT NOT NULL,
    dernier_essai_le TEXT,
    erreur TEXT
  )`);
  R.exec(`CREATE INDEX IF NOT EXISTS executeurs_en_attente_statut ON executeurs_en_attente(statut, id)`);

  const cfg = () => {
    const u = reglages() || {};
    const exp = Number(u.expiration_h);
    const maxE = Number(u.max_essais);
    return {
      actif: u.actif !== false,
      delai_sonde_ms: Math.max(1000, Number(u.delai_sonde_ms) || REESSAI_DEFAUT.delai_sonde_ms),
      expiration_h: exp > 0 ? Math.min(exp, 72) : REESSAI_DEFAUT.expiration_h,
      max_essais: maxE > 0 ? Math.min(Math.round(maxE), 50) : REESSAI_DEFAUT.max_essais,
    };
  };
  const iso = ms => new Date(ms).toISOString();
  const lireDemande = id => R.prepare(`SELECT * FROM demandes WHERE id = ?`).get(Number(id));

  function ligneFil(th, texte, accord) {
    const t = th && db.getThread ? db.getThread(th) : null;
    if (!t || !db.addMessage) return null;
    const m = db.addMessage({ thread_id: t.id, role: 'evenement', author: 'jacquard', content: texte, meta: { accord } });
    runner?.emit?.({ type: 'message', thread_id: t.id, project_id: t.project_id, message: m });
    return m;
  }

  function prevenirFil(rec, texte, { relancer = true } = {}) {
    const t = rec.thread_id && db.getThread ? db.getThread(rec.thread_id) : null;
    if (!t) return false;
    if (runner?.running?.has(t.id)) {
      runner.enqueue?.(t, texte, 'auto', 'jacquard');
      return true;
    }
    const relancePermise = relancer && process.env.JACQUARD_ACCORDS_RELANCER !== '0' && typeof runner?.runTurn === 'function';
    if (!relancePermise) {
      if (db.addMessage) {
        const m = db.addMessage({ thread_id: t.id, role: 'user', author: 'jacquard', content: texte });
        runner?.emit?.({ type: 'message', thread_id: t.id, project_id: t.project_id, message: m });
      }
      return false;
    }
    runner.runTurn({ thread: t, sel: 'auto', author: 'jacquard', text: texte })
      .catch(e => runner?.emit?.({ type: 'error', thread_id: t.id, error: e.message }));
    return true;
  }

  function majDemande(demandeId, statut, reponse, { raison = null, reessai = false, executeur = null } = {}) {
    const d = lireDemande(demandeId);
    if (!d) return null;
    R.prepare(`UPDATE demandes SET statut = ?, reponse = ? WHERE id = ?`).run(statut, String(reponse || '').slice(0, 1000), d.id);
    runner?.emit?.({
      type: 'demande',
      cle: d.cle,
      statut,
      id: d.id,
      thread_id: d.thread_id,
      project_id: d.project_id,
      ...(raison ? { raison } : {}),
      ...(reessai ? { reessai: true } : {}),
      ...(executeur ? { executeur } : {}),
    });
    return d;
  }

  // Au démarrage : une relance interrompue en plein vol n'est jamais rejouée (pas de double exécution).
  for (const rec of R.prepare(`SELECT * FROM executeurs_en_attente WHERE statut = 'en_cours'`).all()) {
    const cause = 'interrompue par un redémarrage pendant le réessai, non rejouée';
    R.prepare(`UPDATE executeurs_en_attente SET statut = 'echec', erreur = ? WHERE id = ? AND statut = 'en_cours'`).run(cause, rec.id);
    majDemande(rec.demande_id, 'echec', `échec : ${cause}`, { raison: cause, executeur: rec.executeur_id });
    ligneFil(rec.thread_id, `Échec : ${rec.titre} (Q${rec.demande_id}) — ${cause}`, { id: rec.demande_id, statut: 'echec' });
  }

  /**
   * Place une carte déjà validée en attente du retour de son exécutant.
   * Rend { ok: true, reessai: true, id, executeur, cause, expire_le } ou null si désactivé.
   */
  function planifier({ demande, executeur, outil, input = {}, detail = {}, info = '' }) {
    const c = cfg();
    if (!c.actif || !demande?.id) return null;
    const exId = String(executeur || input?.executeur || 'nas-docker');
    const cause = causeEchecCarteEnClair({ info, executeur: exId, indisponible: true, reessai: true });

    const deja = R.prepare(`SELECT * FROM executeurs_en_attente WHERE demande_id = ?`).get(Number(demande.id));
    if (deja && deja.statut === 'attente') {
      return { ok: true, reessai: true, deja: true, id: deja.id, executeur: deja.executeur_id, cause, expire_le: deja.expire_le };
    }

    const t0 = maintenant(), expire = iso(t0 + c.expiration_h * 3600e3);
    let recId;
    if (deja) {
      R.prepare(`UPDATE executeurs_en_attente SET executeur_id = ?, outil = ?, input = ?, detail = ?, titre = ?, statut = 'attente', essais = 0, max_essais = ?, cree_le = ?, expire_le = ?, erreur = ? WHERE id = ?`)
        .run(exId, String(outil || ''), JSON.stringify(input || {}), JSON.stringify(detail || {}), String(demande.titre || '').slice(0, 300), c.max_essais, iso(t0), expire, cause, deja.id);
      recId = deja.id;
    } else {
      recId = Number(R.prepare(`INSERT INTO executeurs_en_attente(demande_id, owner, project_id, thread_id, executeur_id, outil, input, detail, titre, statut, essais, max_essais, cree_le, expire_le, erreur) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'attente', 0, ?, ?, ?, ?)`)
        .run(Number(demande.id), demande.owner || 'proprio', demande.project_id || null, demande.thread_id || null, exId, String(outil || ''), JSON.stringify(input || {}), JSON.stringify(detail || {}), String(demande.titre || '').slice(0, 300), c.max_essais, iso(t0), expire, cause).lastInsertRowid);
    }

    majDemande(demande.id, 'reessai', cause, { raison: cause, reessai: true, executeur: exId });
    journalGarde?.noter?.({ fil: demande.thread_id, projet: demande.project_id, outil, cible: detail?.cible || demande.titre, decision: 'réessai prévu', regle: `Q${demande.id} : ${cause}` });
    runner?.logActivity?.({ project_id: demande.project_id, thread_id: demande.thread_id, agent: 'jacquard', texte: `Q${demande.id} : ${cause}`, niveau: 'alerte' });
    ligneFil(demande.thread_id, `Q${demande.id} : ${cause}`, { id: demande.id, statut: 'reessai' });
    // Informe le fil sans relancer un tour d'échec (évite que l'agent ne renvoie la commande au PC).
    prevenirFil({ thread_id: demande.thread_id }, `[Demande Q${demande.id} en attente de réessai automatique] « ${demande.titre} » : ${cause}. Ne renvoie PAS cette commande au PC de l’utilisateur ni dans « En attente de toi » : Jacquard la relance tout seul dès que ${nomExecuteurClair(exId)} revient et t’enverra le résultat ici.`, { relancer: false });
    try {
      notifier(demande.owner || 'proprio', {
        type: 'attente',
        titre: `Réessai prévu · Q${demande.id} · ${titreFil(demande.thread_id)}`,
        corps: `Q${demande.id} : ${cause}`,
        url: demande.thread_id ? lienFil(demande.project_id, demande.thread_id) : `/#/attente/${demande.id}`,
        tag: `q-${demande.id}`,
        thread_id: demande.thread_id,
      });
    } catch {}

    return { ok: true, reessai: true, id: recId, executeur: exId, cause, expire_le: expire };
  }

  let verrou = null;
  async function tic() {
    if (verrou) return verrou;
    verrou = (async () => {
      const bilan = { executes: 0, echecs: 0, expires: 0, reportes: 0 };
      const liste = R.prepare(`SELECT * FROM executeurs_en_attente WHERE statut = 'attente' ORDER BY id LIMIT 50`).all();
      for (const rec of liste) {
        if (Date.parse(rec.expire_le) <= maintenant()) {
          const cause = `${nomExecuteurClair(rec.executeur_id)} n’est pas revenu à temps : commande non relancée`;
          const ch = R.prepare(`UPDATE executeurs_en_attente SET statut = 'expiree', erreur = ? WHERE id = ? AND statut = 'attente'`).run(cause, rec.id);
          if (!ch.changes) continue;
          majDemande(rec.demande_id, 'echec', `échec : ${cause}`, { raison: cause, executeur: rec.executeur_id });
          ligneFil(rec.thread_id, `Échec : ${rec.titre} (Q${rec.demande_id}) — ${cause}`, { id: rec.demande_id, statut: 'echec' });
          prevenirFil(rec, `[Demande Q${rec.demande_id} expirée] « ${rec.titre} » : ${cause}. Ne renvoie pas la commande au PC sans accord explicite de l’utilisateur ; explique le blocage en une ligne.`);
          try {
            notifier(rec.owner || 'proprio', {
              type: 'attente',
              titre: `Échec · Q${rec.demande_id} · ${titreFil(rec.thread_id)}`,
              corps: `Q${rec.demande_id} : ${cause}`,
              url: rec.thread_id ? lienFil(rec.project_id, rec.thread_id) : `/#/attente/${rec.demande_id}`,
              tag: `q-${rec.demande_id}`,
              thread_id: rec.thread_id,
            });
          } catch {}
          bilan.expires++;
          continue;
        }

        let dispo = false;
        try { dispo = !!(await executeurDisponible(rec.executeur_id)); } catch { dispo = false; }
        if (!dispo) continue;

        const pris = R.prepare(`UPDATE executeurs_en_attente SET statut = 'en_cours', essais = essais + 1, dernier_essai_le = ? WHERE id = ? AND statut = 'attente'`)
          .run(iso(maintenant()), rec.id);
        if (!pris.changes) continue;

        const essaiN = Number(rec.essais || 0) + 1;
        majDemande(rec.demande_id, 'en_cours', `${nomExecuteurClair(rec.executeur_id)} est revenu : réessai en cours…`, { executeur: rec.executeur_id });

        const input = JSON.parse(rec.input || '{}');
        const detail = JSON.parse(rec.detail || '{}');
        let r;
        try {
          r = await executer({ ...rec, input, detail });
        } catch (e) {
          r = { ok: false, info: e.message };
        }

        if (r?.ok) {
          const info = String(r.info || 'fait').slice(0, 300);
          R.prepare(`UPDATE executeurs_en_attente SET statut = 'executee', erreur = NULL WHERE id = ? AND statut = 'en_cours'`).run(rec.id);
          majDemande(rec.demande_id, 'executee', `exécuté (après retour de ${nomExecuteurClair(rec.executeur_id)}) : ${info}`, { executeur: rec.executeur_id });
          journalGarde?.noter?.({ fil: rec.thread_id, projet: rec.project_id, outil: rec.outil, cible: detail?.cible || rec.titre, decision: 'accordé', regle: `Q${rec.demande_id}, exécuté au retour de ${rec.executeur_id} : ${info}` });
          runner?.logActivity?.({ project_id: rec.project_id, thread_id: rec.thread_id, agent: 'jacquard', texte: `Q${rec.demande_id} exécutée après retour de ${nomExecuteurClair(rec.executeur_id)} : ${rec.titre}` });
          ligneFil(rec.thread_id, `Fait : ${rec.titre} (Q${rec.demande_id}) — exécuté après retour de ${nomExecuteurClair(rec.executeur_id)}`, { id: rec.demande_id, statut: 'executee' });
          const sortie = r.sortie != null ? `\nSortie :\n${String(r.sortie).slice(0, 6000)}` : '';
          prevenirFil(rec, `[Demande Q${rec.demande_id} validée par l’utilisateur et EXÉCUTÉE par Jacquard après retour de ${nomExecuteurClair(rec.executeur_id)}] « ${rec.titre} ».\nRésultat : ${info}${sortie}\nNe refais pas cette action, elle est faite. Si la suite de ton travail en dépendait, enchaîne maintenant ; sinon rends compte en une ligne.`);
          if (detail?.attente_id && surFin) try { surFin(detail.attente_id, true, info); } catch {}
          try {
            notifier(rec.owner || 'proprio', {
              type: 'fin',
              titre: `Fait · Q${rec.demande_id} · ${titreFil(rec.thread_id)}`,
              corps: `${rec.titre}`,
              url: rec.thread_id ? lienFil(rec.project_id, rec.thread_id) : `/#/attente/${rec.demande_id}`,
              tag: `q-${rec.demande_id}`,
              thread_id: rec.thread_id,
            });
          } catch {}
          bilan.executes++;
          continue;
        }

        // L'exécutant est retombé indisponible avant d'avoir pris la commande : on remet en attente si sous max_essais.
        if (r?.indisponible && r?.pris === false && essaiN < (rec.max_essais || REESSAI_DEFAUT.max_essais)) {
          const cause = causeEchecCarteEnClair({ info: r.info, executeur: rec.executeur_id, indisponible: true, reessai: true });
          R.prepare(`UPDATE executeurs_en_attente SET statut = 'attente', erreur = ? WHERE id = ? AND statut = 'en_cours'`).run(cause, rec.id);
          majDemande(rec.demande_id, 'reessai', cause, { raison: cause, reessai: true, executeur: rec.executeur_id });
          bilan.reportes++;
          continue;
        }

        const cause = causeEchecCarteEnClair({ info: r?.info || '', executeur: rec.executeur_id, indisponible: !!r?.indisponible, reessai: false });
        R.prepare(`UPDATE executeurs_en_attente SET statut = 'echec', erreur = ? WHERE id = ? AND statut = 'en_cours'`).run(cause, rec.id);
        majDemande(rec.demande_id, 'echec', `échec : ${cause}`, { raison: cause, executeur: rec.executeur_id });
        journalGarde?.noter?.({ fil: rec.thread_id, projet: rec.project_id, outil: rec.outil, cible: detail?.cible || rec.titre, decision: 'échec à l’exécution', regle: `Q${rec.demande_id}, réessai en échec : ${cause}` });
        runner?.logActivity?.({ project_id: rec.project_id, thread_id: rec.thread_id, agent: 'jacquard', texte: `Q${rec.demande_id} en échec : ${cause}`, niveau: 'alerte' });
        ligneFil(rec.thread_id, `Échec : ${rec.titre} (Q${rec.demande_id}) — ${cause}`, { id: rec.demande_id, statut: 'echec' });
        const sortie = r?.sortie != null ? `\nSortie :\n${String(r.sortie).slice(0, 6000)}` : '';
        prevenirFil(rec, `[Demande Q${rec.demande_id} validée par l’utilisateur, mais le réessai a ÉCHOUÉ] « ${rec.titre} ».\nRaison : ${cause}${sortie}\nNe la renvoie pas au PC de l’utilisateur : explique en une ou deux lignes ce qui bloque et ce que tu proposes.`);
        if (detail?.attente_id && surFin) try { surFin(detail.attente_id, false, cause); } catch {}
        try {
          notifier(rec.owner || 'proprio', {
            type: 'attente',
            titre: `Échec · Q${rec.demande_id} · ${titreFil(rec.thread_id)}`,
            corps: `Q${rec.demande_id} : ${cause}`,
            url: rec.thread_id ? lienFil(rec.project_id, rec.thread_id) : `/#/attente/${rec.demande_id}`,
            tag: `q-${rec.demande_id}`,
            thread_id: rec.thread_id,
          });
        } catch {}
        bilan.echecs++;
      }
      return bilan;
    })().finally(() => { verrou = null; });
    return verrou;
  }

  function annuler(demandeId, raison = 'annulée') {
    const r = R.prepare(`UPDATE executeurs_en_attente SET statut = 'annulee', erreur = ? WHERE demande_id = ? AND statut = 'attente'`)
      .run(String(raison || 'annulée').slice(0, 300), Number(demandeId));
    return r.changes > 0;
  }

  const enAttente = () => R.prepare(`SELECT * FROM executeurs_en_attente WHERE statut = 'attente' ORDER BY id`).all();
  const lireParDemande = demandeId => R.prepare(`SELECT * FROM executeurs_en_attente WHERE demande_id = ?`).get(Number(demandeId));

  return { planifier, tic, annuler, enAttente, lireParDemande, cfg };
}
