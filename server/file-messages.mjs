// Messages écrits pendant que Jacquard travaille (R15), comme Claude Code et Codex :
// - le message est GARDÉ chez Jacquard, visible « en attente » sous la conversation, modifiable ou annulable (id stable) ;
// - deux façons de l'envoyer pendant un tour, comme Codex : « Orienter » (par défaut) ou « Après la fin » (Ctrl+Entrée) ;
// - Orienter : le fournisseur le prend au prochain point d'arrêt entre deux outils, jamais au milieu d'un lot d'outils
//   parallèles (Claude : une fois le lot d'outils annoncé ; Gemini : sortie d'un outil MCP jacquard / jacquard-fichiers) ; il
//   passe alors à « lu » (événement message_livre) et entre dans le fil À L'ENDROIT où il a été lu (le runner range ce
//   qui précède dans un message à part, server/runner.mjs) ;
// - Après la fin, ou Orienter pas pris avant la fin du tour : il part dans un nouveau tour, juste après (comme les
//   « rejected steers » de Codex) ;
// - tour coupé par le délai avec reprise automatique : les « Orienter » partent AVEC la reprise, les « Après la fin »
//   restent en file pour la fin de la reprise ;
// - Échap (arrêt) : ce qui n'est pas parti revient dans la zone de saisie, jamais perdu en silence ;
// - gardé en base (table messages_attente) : après un redémarrage, il revient aussi dans la zone de saisie.
// Les avis automatiques de Jacquard (filet, arrêt propre) passent par le même canal, mais ne sont ni affichés ni gardés.

const compatible = (sel, fournisseur) => !sel || sel === 'auto' || sel.split(':')[0] === fournisseur;

export function createFileMessages({ db, emit, archive = null }) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS messages_attente (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL,
    texte TEXT NOT NULL, sel TEXT, author TEXT, etat TEXT NOT NULL DEFAULT 'attente', cree_le TEXT NOT NULL)`);
  // Mode d'envoi (« orienter » ou « apres ») : colonne ajoutée le 29/11 (bases existantes).
  if (!db.raw.prepare(`PRAGMA table_info(messages_attente)`).all().some(c => c.name === 'envoi')) db.raw.exec(`ALTER TABLE messages_attente ADD COLUMN envoi TEXT`);
  // Message automatique de Jacquard (réveil par un sous-fil, rappel…) : jamais renvoyé dans la zone de saisie de l’utilisateur ;
  // s'il ne peut plus partir, il est rangé dans le fil (le coordinateur le lira au tour suivant) au lieu de rester « envoi… ».
  const estAuto = a => a === 'jacquard' || /^(projet|fil):/.test(String(a || ''));
  // Lignes écrites avant le 30/11 sans auteur : à l'époque, seule la route de l'interface (L’utilisateur) en écrivait sans.
  // Depuis, l'auteur est obligatoire (ajouter, runTurn, enqueue).
  const AUTEUR_ANCIEN = 'proprio';
  function ranger(tid, x) {
    const th = db.getThread?.(tid);
    if (!th) return null;
    try {
      const m = db.addMessage({ thread_id: tid, role: 'user', author: x.author || 'jacquard', content: x.texte, meta: { automatique: true, action: false } });
      try { archive?.record(m, th); } catch {}
      emit({ type: 'message', thread_id: tid, project_id: th.project_id, message: m });
      return m;
    } catch (e) { console.error('file-messages ranger', e.message); return null; }
  }
  // Démarrage : aucun tour ne tourne ; ce qui attendait de l’utilisateur revient dans sa zone de saisie, ce qui venait de Jacquard
  // est rangé dans le fil.
  for (const r of db.raw.prepare(`SELECT id, thread_id, texte, author FROM messages_attente WHERE etat = 'attente'`).all()) {
    if (estAuto(r.author)) { ranger(r.thread_id, r); db.raw.prepare(`DELETE FROM messages_attente WHERE id = ?`).run(r.id); }
    else db.raw.prepare(`UPDATE messages_attente SET etat = 'rendu' WHERE id = ?`).run(r.id);
  }

  const files = new Map();  // thread_id -> [{ id, texte, sel, author, etat: 'attente'|'fournisseur', apres, systeme, urgent, tourSuivant }]
  const canaux = new Map(); // thread_id -> { fournisseur, branche: { surNouveau, retirer } | null }
  let nSys = 0;
  const liste = tid => files.get(tid) || [];
  const pid = tid => db.getThread(tid)?.project_id ?? null;
  // mode : ce qui va se passer maintenant (« injection » : lu au prochain point d'arrêt ; « file » : tour suivant).
  // envoi : ce que l’utilisateur a choisi (« orienter » ou « apres »).
  const mode = (tid, x) => { const c = canaux.get(tid); return c?.branche && !x.apres && !x.tourSuivant && compatible(x.sel, c.fournisseur) ? 'injection' : 'file'; };
  const titreOrigine = (tid, x) => {
    const id = x.author?.startsWith('fil:') && x.author.slice(4);
    return (id && db.getThread(id)?.title) || x.texte.match(/\bfil « ([^»\n]+) »/i)?.[1] || db.getThread(tid)?.title || 'Jacquard';
  };
  const visibles = tid => liste(tid).filter(x => !x.systeme).map(x => ({ id: x.id, texte: x.texte, mode: mode(tid, x), envoi: x.apres ? 'apres' : 'orienter', auteur: x.author || 'proprio', ...(estAuto(x.author) ? { titre_origine: titreOrigine(tid, x) } : {}) }));
  const emettre = (tid, extra = {}) => emit({ type: 'queue', thread_id: tid, project_id: pid(tid), attente: visibles(tid), ...extra });
  const enlever = (tid, x) => {
    const l = liste(tid).filter(y => y !== x);
    if (l.length) files.set(tid, l); else files.delete(tid);
    if (!x.systeme) db.raw.prepare(`DELETE FROM messages_attente WHERE id = ?`).run(x.id);
  };
  const signaler = tid => { try { canaux.get(tid)?.branche?.surNouveau?.(); } catch (e) { console.error('injection', e.message); } };
  const dejaLivre = (tid, id) => !!db.raw.prepare(`SELECT id FROM messages WHERE thread_id = ? AND role = 'user' AND meta LIKE ?`).get(tid, `%"attente_id":${Number(id)}}%`);

  /** Message de l’utilisateur (ou réveil automatique) écrit pendant un tour. envoi : 'orienter' (défaut) ou 'apres'. */
  function ajouter(thread, { texte, sel = null, author, envoi = 'orienter' }) {
    if (!author) throw new Error('file de messages : auteur obligatoire');
    const apres = envoi === 'apres';
    const r = db.raw.prepare(`INSERT INTO messages_attente(thread_id, texte, sel, author, etat, cree_le, envoi) VALUES (?, ?, ?, ?, 'attente', ?, ?)`)
      .run(thread.id, texte, sel, author, new Date().toISOString(), apres ? 'apres' : 'orienter');
    const x = { id: Number(r.lastInsertRowid), texte, sel, author, etat: 'attente', ...(apres ? { apres: true } : {}) };
    files.set(thread.id, [...liste(thread.id), x]);
    emettre(thread.id);
    signaler(thread.id);
    return { id: x.id, mode: mode(thread.id, x), position: visibles(thread.id).length };
  }

  /** Avis automatique de Jacquard pour l'agent en plein travail (filet, arrêt propre). false : pas d'injection possible. */
  function systeme(tid, texte, { urgent = false } = {}) {
    if (!canaux.get(tid)?.branche) return false;
    files.set(tid, [...liste(tid), { id: `s${++nSys}`, texte, author: 'jacquard', systeme: true, urgent, etat: 'attente' }]);
    signaler(tid);
    return true;
  }

  /** Passe un message automatique en mode Orienter, en gardant son auteur et son id. */
  function envoyerMaintenant(tid, id) {
    const x = liste(tid).find(x => x.id === id && !x.systeme && estAuto(x.author));
    if (!x) return dejaLivre(tid, id)
      ? { code: 409, error: 'Jacquard a déjà lu ce message' }
      : { code: 404, error: 'Message automatique en attente introuvable' };
    if (x.etat === 'attente') {
      db.raw.prepare(`UPDATE messages_attente SET envoi = 'orienter', sel = 'auto' WHERE id = ?`).run(id);
      x.apres = false;
      x.sel = 'auto';
      x.urgent = true;
      delete x.tourSuivant;
      emettre(tid);
      signaler(tid);
    }
    return { code: 200, ok: true, mode: liste(tid).includes(x) ? mode(tid, x) : 'livre' };
  }

  /** Canal d'un essai de fournisseur : agent.injection = canal.injection ; canal.fermer() à la fin de l'essai. */
  function ouvrirCanal(thread, fournisseur) {
    const tid = thread.id, c = { fournisseur, branche: null };
    canaux.set(tid, c);
    const actif = () => canaux.get(tid) === c;
    const injection = {
      // Le fournisseur déclare qu'il sait recevoir un message en cours de tour.
      brancher(b) { if (!actif()) return; c.branche = b; emettre(tid); if (liste(tid).some(x => x.etat === 'attente' && mode(tid, x) === 'injection')) signaler(tid); },
      // Prend ce qui attend (point d'arrêt) ; reste annulable par branche.retirer tant que le fournisseur ne l'a pas livré.
      prendre({ urgent = false, systemeSeulement = false } = {}) {
        if (!actif()) return [];
        const l = liste(tid).filter(x => x.etat === 'attente' && mode(tid, x) === 'injection' && (!urgent || x.urgent) && (!systemeSeulement || x.systeme));
        for (const x of l) x.etat = 'fournisseur';
        return l.map(x => ({ id: x.id, texte: x.texte, auteur: x.systeme ? 'systeme' : (x.author || 'proprio'), systeme: !!x.systeme }));
      },
      // Réellement donné à l'agent : le message entre dans le fil (« lu ») ; c'est seulement ici que le marqueur est posé.
      livre(ids) {
        let n = 0;
        for (const id of ids) {
          const x = liste(tid).find(y => y.id === id);
          if (!x) continue;
          enlever(tid, x); n++;
          if (x.systeme) continue;
          const th = db.getThread(tid) || thread;
          const author = x.author || (th.owner_id && th.owner_id !== 'proprio' ? th.owner_id : 'proprio');
          // lu_en_route : à sa vraie place, après ce qui précède dans la réponse (enregistré juste avant par le runner).
          // L'ancien marqueur en_cours_de_tour (affiché après toute la réponse) reste compris pour les anciens messages.
          const m = db.addMessage({ thread_id: tid, role: 'user', author, content: x.texte, meta: { lu_en_route: true, attente_id: x.id } });
          try { archive?.record(m, th); } catch {}
          emit({ type: 'message_livre', thread_id: tid, project_id: th.project_id, id: x.id, message_id: m.id });
          emit({ type: 'message', thread_id: tid, project_id: th.project_id, message: m });
        }
        if (n) emettre(tid);
      },
      // Pas pu le donner dans ce tour : il partira dans le tour suivant.
      rendre(ids) {
        for (const id of ids) { const x = liste(tid).find(y => y.id === id); if (x) { x.etat = 'attente'; x.tourSuivant = true; delete x.urgent; } }
        if (ids.length) emettre(tid);
      },
    };
    return {
      injection,
      fermer() {
        if (actif()) canaux.delete(tid);
        for (const x of liste(tid)) if (x.etat === 'fournisseur') x.etat = 'attente';
        emettre(tid);
      },
    };
  }

  /**
   * Annuler / reprendre pour modification. { id } (stable), { index } ou { texte } (anciens clients), rien = tout.
   * Déjà livré à l'agent : 409 { livre: true } (on ne peut plus le retirer).
   */
  function annuler(tid, o = {}) {
    if (o.message_id != null) return { code: 409, ok: false, livre: true, error: 'déjà lu par Jacquard : trop tard pour le retirer' };
    const vis = liste(tid).filter(x => !x.systeme);
    let cibles, une = true;
    if (o.id != null) cibles = vis.filter(x => String(x.id) === String(o.id));
    else if (o.index != null) cibles = vis.slice(Number(o.index), Number(o.index) + 1);
    else if (o.texte != null) cibles = vis.filter(x => x.texte === o.texte).slice(0, 1);
    else { cibles = vis; une = false; }
    if (une && !cibles.length) {
      if (o.id != null && dejaLivre(tid, o.id)) return { code: 409, ok: false, livre: true, error: 'déjà lu par Jacquard : trop tard pour le retirer' };
      return { code: 404, ok: false, error: 'message en attente introuvable' };
    }
    const textes = [], livres = [];
    for (const x of cibles) {
      if (x.etat === 'fournisseur') {
        let ok = false;
        try { ok = !!canaux.get(tid)?.branche?.retirer?.(x.id); } catch {}
        if (!ok) { livres.push(x.id); continue; } // déjà pris par l'agent : il sera marqué « lu »
      }
      enlever(tid, x); textes.push(x.texte);
    }
    emettre(tid);
    if (une && livres.length) return { code: 409, ok: false, livre: true, error: 'déjà lu par Jacquard : trop tard pour le retirer' };
    return { code: 200, ok: true, texte: textes[0] ?? null, textes, livres, attente: visibles(tid) };
  }

  /**
   * Fin d'un tour. rendre = arrêt (Échap, filet) : ce qui n'est pas parti revient dans la zone de saisie.
   * reprise = délai dépassé avec reprise automatique : tout reste en file ; la reprise prend les « Orienter »
   * (prendreOrienter), les « Après la fin » attendent la fin de la reprise.
   * Sinon : renvoie { texte, sel, author } du tour suivant à lancer (ou null).
   */
  function finTour(thread, { rendre = false, reprise = false } = {}) {
    const tid = thread.id;
    canaux.delete(tid);
    const l = liste(tid).filter(x => !x.systeme); // avis automatiques : propres au tour qui finit
    files.delete(tid);
    if (!l.length) return null;
    if (reprise && !rendre) {
      for (const x of l) { x.etat = 'attente'; delete x.tourSuivant; }
      files.set(tid, l);
      emettre(tid);
      return null;
    }
    if (rendre) {
      const maj = db.raw.prepare(`UPDATE messages_attente SET etat = 'rendu' WHERE id = ?`);
      const del = db.raw.prepare(`DELETE FROM messages_attente WHERE id = ?`);
      const siens = l.filter(x => !estAuto(x.author));
      for (const x of l) { if (estAuto(x.author)) { del.run(x.id); ranger(tid, x); } else maj.run(x.id); }
      if (siens.length) emit({ type: 'attente_rendue', thread_id: tid, project_id: pid(tid), rendus: siens.map(x => ({ id: x.id, texte: x.texte })) });
      emettre(tid);
      return null;
    }
    const del = db.raw.prepare(`DELETE FROM messages_attente WHERE id = ?`);
    for (const x of l) del.run(x.id);
    emettre(tid, { depart: l.map(x => x.texte) });
    const auto = l.every(x => estAuto(x.author));
    // Réveils automatiques : toujours en « auto » (le fil a pu changer de modèle depuis), jamais attachés à un choix de l’utilisateur.
    // Auteur du tour suivant : le dernier message humain s'il y en a un (un réveil automatique glissé après lui ne doit pas
    // faire passer sa demande pour un message de Jacquard), sinon le dernier réveil.
    const humains = l.filter(x => !estAuto(x.author));
    return { texte: l.map(x => x.texte).join('\n\n'), sel: auto ? 'auto' : l.at(-1).sel, author: (humains.at(-1) || l.at(-1)).author || AUTEUR_ANCIEN, auto };
  }

  /**
   * Le tour suivant (envoyé par finTour) n'a pas pu partir : plus rien ne doit rester « en envoi » à l'écran.
   * Ce qui venait de l’utilisateur revient dans sa zone de saisie ; un réveil automatique est rangé dans le fil.
   */
  function departEchoue(thread, suite, erreur = '') {
    const tid = thread.id;
    if (!suite?.texte) return;
    if (suite.auto) ranger(tid, { texte: suite.texte, author: suite.author });
    else {
      const r = db.raw.prepare(`INSERT INTO messages_attente(thread_id, texte, sel, author, etat, cree_le, envoi) VALUES (?, ?, ?, ?, 'rendu', ?, 'orienter')`)
        .run(tid, suite.texte, suite.sel ?? null, suite.author ?? null, new Date().toISOString());
      emit({ type: 'attente_rendue', thread_id: tid, project_id: pid(tid), rendus: [{ id: Number(r.lastInsertRowid), texte: suite.texte }] });
    }
    emit({ type: 'depart_annule', thread_id: tid, project_id: pid(tid), texte: suite.texte, auto: !!suite.auto, erreur: String(erreur).slice(0, 300) });
  }

  /** Reprise automatique (délai) : les messages « Orienter » en attente partent avec elle ; ils sortent de la file. */
  function prendreOrienter(tid) {
    if (canaux.get(tid)) return []; // un tour tourne : il les prendra lui-même au point d'arrêt
    const l = liste(tid).filter(x => !x.systeme && !x.apres && x.etat === 'attente');
    if (!l.length) return [];
    const reste = liste(tid).filter(x => !l.includes(x));
    if (reste.length) files.set(tid, reste); else files.delete(tid);
    const del = db.raw.prepare(`DELETE FROM messages_attente WHERE id = ?`);
    for (const x of l) del.run(x.id);
    emettre(tid);
    return l.map(x => ({ id: x.id, texte: x.texte, sel: x.sel, author: x.author }));
  }

  /** Messages pris pour une reprise qui n'a pas pu partir : ils reviennent dans la zone de saisie (jamais perdus). */
  function rendreListe(tid, l) {
    if (!l?.length) return;
    const ins = db.raw.prepare(`INSERT OR REPLACE INTO messages_attente(id, thread_id, texte, sel, author, etat, cree_le, envoi) VALUES (?, ?, ?, ?, ?, 'rendu', ?, 'orienter')`);
    for (const x of l) ins.run(x.id, tid, x.texte, x.sel ?? null, x.author ?? null, new Date().toISOString());
    emit({ type: 'attente_rendue', thread_id: tid, project_id: pid(tid), rendus: l.map(x => ({ id: x.id, texte: x.texte })) });
  }

  const rendus = tid => db.raw.prepare(`SELECT id, texte FROM messages_attente WHERE thread_id = ? AND etat = 'rendu' ORDER BY id`).all(tid);
  /** La zone de saisie a repris ces messages : on les oublie. */
  function accuserRendus(tid, ids) {
    if (ids === true) return db.raw.prepare(`DELETE FROM messages_attente WHERE thread_id = ? AND etat = 'rendu'`).run(tid).changes;
    const del = db.raw.prepare(`DELETE FROM messages_attente WHERE thread_id = ? AND etat = 'rendu' AND id = ?`);
    let n = 0; for (const id of [].concat(ids || [])) n += del.run(tid, Number(id)).changes;
    return n;
  }

  return { ajouter, systeme, ouvrirCanal, envoyerMaintenant, annuler, finTour, departEchoue, prendreOrienter, rendreListe, visibles, rendus, accuserRendus, emettre };
}
