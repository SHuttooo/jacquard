// File de déploiement visible (03/12, feat/coordinateur-jacquard, point A) : les lots à mettre dans next, dans l'ordre,
// et un verrou (« le tour ») tenu par un seul fil à la fois. Tout est en base (tables file_next, file_next_verrou) :
// la file et le verrou survivent au redémarrage ; un verrou expiré est libre.
//  - ajouter : un fil met son lot en fin de file (il en est le propriétaire) ;
//  - prendre : seul le fil dont c'est le tour (propriétaire du premier lot actif) prend le verrou ; le reprendre le prolonge ;
//  - liberer : rend le verrou, met l'état du lot, et PRÉVIENT le fil du lot suivant (message + réveil s'il est au repos) ;
//  - controleTour : contrôle pur fait au début de deployer_next (hors noyau : accord-deploiement.mjs n'est pas touché).
// Hors noyau. Aucun modèle, aucun réseau.

export const ETATS_LOT = ['en_attente', 'en_cours', 'a_reverifier', 'en_service', 'echec', 'retire'];
export const ETATS_ACTIFS = ['en_attente', 'en_cours', 'a_reverifier']; // lots qui attendent encore leur mise en service
// « a_reverifier » (03/12, recalage après une mise en service, server/recalage-file.mjs) : la branche vient d'être recalée
// sur le nouveau master, ses tests ciblés tournent ; le lot garde sa place mais ne peut pas prendre la main avant d'être
// redevenu vert (« en_attente »).
export const ETATS_PRETS = ['en_attente', 'en_cours'];
export const ETATS_FIN = ['en_service', 'echec', 'retire'];  // états donnés par file_next_liberer
export const VERROU_DUREE_MS = 2 * 3600e3;
// Un lot actif dont rien n'a bougé depuis 24 h (fil abandonné) ne bloque plus deployer_next pour les autres : il reste
// visible dans la file (L’utilisateur le retire), mais controleTour le saute.
export const LOT_PERIME_MS = 24 * 3600e3;
// File plafonnée (accord de l’utilisateur du 03/12, « file plafonnée à 3 ») : au plus MAX_VERTS lots en attente de mise en
// service ; au-delà, aucun lot vert n'est ajouté d'office et le Pilote ne prend plus de fiche (réglage file_next.max_verts).
export const MAX_VERTS = 3;
// Lot qui attend « ok next » depuis plus de 24 h (06/12 : deux lots du 03/12 ont bloqué le Pilote 3 jours) : rangé à part.
// Il reste dans la file et sa demande reste dans « En attente de toi », mais il n'occupe plus une des MAX_VERTS places ;
// au plus MAX_VERTS lots rangés à part en plus (la file ne grossit jamais sans fin). Pur.
export const ATTENTE_ACCORD_MS = 24 * 3600e3;
export function rangeAPart(l, now = Date.now()) {
  return !!l && l.etat === 'en_attente' && !!l.accord_requis && !l.accord_obtenu && Date.parse(l.cree_le) < now - ATTENTE_ACCORD_MS;
}

/**
 * File d'après git (06/12, bug « file next pleine » : du 05/12 11:20 au 06/12, le Pilote n'a plus rien lancé parce que la
 * file comptait 3 lots « en_attente » alors que next = master — deux lots verts du 03/12 jamais repris (les mises en
 * service passées hors de file_next_liberer ne vident pas la file) et le lot 10 du Pilote dont le commit était sorti de
 * next). Décision pour UN lot actif, d'après l'état réel du dépôt (calculé par l'appelant). Pur. → { action, raison } :
 *  - ni commit ni branche → retire ;
 *  - commit déjà dans master → en_service (mis en service par un autre chemin que la file) ;
 *  - lot du Pilote (livré dans next) dont le commit n'est plus dans next → reproposer (ne compte plus comme en attente) ;
 *  - autre lot « en_attente » pas à jour de master → a_reverifier (recalage sur master + tests ciblés, recalage-file.mjs) ;
 *  - sinon → garder.
 */
export function decisionReelle({ lot, commit, dansMaster = false, dansNext = false, masterDedans = true }) {
  const c = String(commit || lot?.commit || '').slice(0, 8);
  if (!commit) return { action: 'retire', raison: `branche ${lot?.branche || '?'} et commit ${c || '?'} introuvables dans le dépôt` };
  if (dansMaster) return { action: 'en_service', raison: `commit ${c} déjà dans master (mis en service par un autre chemin)` };
  if (lot?.origine === 'pilote' && !dansNext) return { action: 'reproposer', raison: `livré dans next puis sorti de next (commit ${c} absent de next) : à reproposer` };
  if (lot?.origine !== 'pilote' && lot?.etat === 'en_attente' && !masterDedans) return { action: 'a_reverifier', raison: `master a avancé depuis ce lot (commit ${c}) : recalage sur master puis tests ciblés` };
  return { action: 'garder', raison: '' };
}

const iso = ms => new Date(ms).toISOString();
const court = s => String(s ?? '').trim();

/** Nom lisible d'un fil pour les messages (« titre (abcd1234) »). */
export function nomFil(fil, titre = '') {
  const id = String(fil || '').slice(0, 8);
  return titre ? `« ${String(titre).slice(0, 80)} » (${id})` : `fil ${id}`;
}

/** Verrou encore valable à l'instant now ? Pur. */
export function verrouVivant(verrou, now = Date.now()) {
  return !!verrou && !!verrou.thread_id && Date.parse(verrou.expire_le) > now;
}

/** Premier lot actif de la file (celui dont c'est le tour quand personne ne tient le verrou). Pur. */
export function premierActif(lots) {
  return [...(lots || [])].filter(l => ETATS_PRETS.includes(l.etat)).sort((a, b) => a.position - b.position || a.id - b.id)[0] || null;
}

/** Origines des lots proposés d'office (Pilote, chantier vert, rattrapage) : ils attendent « ok next » sans fil vivant. */
export const ORIGINES_OFFICE = ['pilote', 'chantier_vert', 'livrer_chantier', 'rattrapage'];
/** Lots qui comptent pour le tour : un lot actif immobile depuis LOT_PERIME_MS (fil abandonné) est sauté, SAUF un lot
 * proposé d'office qui attend l'accord de l’utilisateur (il peut attendre plusieurs jours sans être abandonné). Pur. */
export function lotsVivants(lots, now = Date.now()) {
  return (lots || []).filter(l => ORIGINES_OFFICE.includes(l.origine) || !(Date.parse(l.maj_le) < now - LOT_PERIME_MS));
}
/** Lot dont c'est le tour quand personne ne tient le verrou : premier lot actif non périmé. Même règle partout. Pur. */
export const teteDeFile = (lots, now = Date.now()) => premierActif(lotsVivants(lots, now));

/**
 * Contrôle de deployer_next (pur). lots : la file ; verrou : la ligne du verrou (ou null) ; thread_id : le fil qui déploie.
 * Rend { ok: true } ou { ok: false, tour: { thread_id, titre }, erreur } :
 *  - verrou vivant tenu par un autre fil → refus ;
 *  - file non vide : il FAUT tenir le verrou (audit croisé du 03/12) ; le fil en tête sans verrou → refus « prends d'abord
 *    la main » (sansVerrou), les autres → « ce n'est pas ton tour » ;
 *  - file vide (ou seulement des lots périmés) → ok (comportement d'avant inchangé quand la file est vide).
 */
export function controleTour({ lots = [], verrou = null, thread_id, now = Date.now(), titreDe = () => '' } = {}) {
  const refus = (fil) => ({ ok: false, tour: { thread_id: fil, titre: titreDe(fil) || '' }, erreur: `ce n'est pas ton tour (tour de ${nomFil(fil, titreDe(fil))}) : file_next_voir` });
  if (verrouVivant(verrou, now)) return verrou.thread_id === thread_id ? { ok: true, verrou: true } : refus(verrou.thread_id);
  const tete = teteDeFile(lots, now);
  if (!tete) return { ok: true, vide: true };
  if (tete.thread_id === thread_id) return { ok: false, sansVerrou: true, tour: { thread_id, titre: titreDe(thread_id) || '' }, erreur: "c'est ton tour, mais prends d'abord la main : file_next_prendre, puis deployer_next" };
  return refus(tete.thread_id);
}

/**
 * Lot vert proposé d'office (03/12, rapport de l'essai réel, souci 10) : que faire de la branche ? Pur.
 *  - un lot actif de la même branche, même commit → 'deja' ; autre commit → 'maj' (le lot en attente suit la branche) ;
 *  - un lot fini (en service, échec, retiré) de la même branche ET du même commit → 'deja_passe' (rien à reproposer :
 *    L’utilisateur l'a retiré, ou il est déjà en service) ;
 *  - sinon 'ajouter'.
 */
export function decisionVert({ lots = [], branche, commit = null }) {
  const memes = (lots || []).filter(l => l.branche === branche);
  const actif = memes.find(l => ETATS_ACTIFS.includes(l.etat));
  if (actif) return !commit || !actif.commit_sha || String(actif.commit_sha).startsWith(String(commit).slice(0, 12)) || String(commit).startsWith(String(actif.commit_sha)) ? { action: 'deja', lot: actif } : { action: 'maj', lot: actif };
  const passe = commit ? memes.find(l => l.commit_sha && (String(l.commit_sha).startsWith(String(commit).slice(0, 12)) || String(commit).startsWith(String(l.commit_sha)))) : null;
  return passe ? { action: 'deja_passe', lot: passe } : { action: 'ajouter' };
}

/** Valeur « accord requis » donnée par l'agent → { requis, type }. Pur. */
export function lireAccordRequis(v) {
  if (v === true) return { requis: 1, type: 'ok next' };
  if (v == null || v === false || v === '' || /^(non|aucun|false|0)$/i.test(String(v).trim())) return { requis: 0, type: null };
  const t = String(v).trim().toLowerCase();
  return { requis: 1, type: /^(oui|true|1)$/.test(t) ? 'ok next' : t.slice(0, 40) };
}

/**
 * db : base ouverte (db.raw). prevenir(thread_id, texte) : message dans le fil + réveil (injecté ; défaut : rien).
 * maintenant() : horloge (tests). dureeMs : durée du verrou.
 */
export function createFileNext({ db, prevenir = () => false, maintenant = () => Date.now(), dureeMs = VERROU_DUREE_MS, maxVerts = () => MAX_VERTS } = {}) {
  let plafond = maxVerts;
  let apresService = () => {};
  const R = db.raw;
  R.exec(`CREATE TABLE IF NOT EXISTS file_next (
    id INTEGER PRIMARY KEY AUTOINCREMENT, position INTEGER NOT NULL, titre TEXT NOT NULL, branche TEXT NOT NULL,
    thread_id TEXT, project_id TEXT, etat TEXT NOT NULL DEFAULT 'en_attente',
    accord_requis INTEGER NOT NULL DEFAULT 0, accord_type TEXT, accord_obtenu TEXT, tache TEXT,
    cree_le TEXT NOT NULL, maj_le TEXT NOT NULL, fini_le TEXT, note TEXT)`);
  R.exec(`CREATE TABLE IF NOT EXISTS file_next_verrou (
    id INTEGER PRIMARY KEY CHECK (id = 1), thread_id TEXT NOT NULL, project_id TEXT, lot_id INTEGER, pris_le TEXT NOT NULL, expire_le TEXT NOT NULL)`);
  // Lots verts proposés d'office (03/12) : commit, fiche, tests et origine du lot (colonnes ajoutées aux bases existantes).
  for (const c of ['commit_sha TEXT', 'fiche TEXT', 'tests TEXT', 'origine TEXT', 'deploye_commit TEXT']) { try { R.exec(`ALTER TABLE file_next ADD COLUMN ${c}`); } catch {} }

  const titreDe = th => { if (!th) return ''; try { return db.getThread(th)?.title || ''; } catch { return ''; } };
  const lots = () => R.prepare(`SELECT * FROM file_next ORDER BY position, id`).all();
  const lot = id => R.prepare(`SELECT * FROM file_next WHERE id = ?`).get(Number(id)) || null;
  const verrou = () => R.prepare(`SELECT * FROM file_next_verrou WHERE id = 1`).get() || null;
  const vivant = () => { const v = verrou(); return verrouVivant(v, maintenant()) ? v : null; };
  const majLot = (id, champs) => {
    const cles = Object.keys(champs);
    R.prepare(`UPDATE file_next SET ${cles.map(k => `${k} = ?`).join(', ')}, maj_le = ? WHERE id = ?`).run(...cles.map(k => champs[k] ?? null), iso(maintenant()), Number(id));
  };
  const forme = l => l && ({
    id: l.id, position: l.position, titre: l.titre, branche: l.branche, fil: l.thread_id, fil_titre: titreDe(l.thread_id), projet: l.project_id,
    etat: l.etat, accord: { requis: !!l.accord_requis, type: l.accord_type || null, obtenu: l.accord_obtenu || null },
    tache: l.tache || null, cree_le: l.cree_le, maj_le: l.maj_le, fini_le: l.fini_le || null, note: l.note || null,
    commit: l.commit_sha || null, fiche: l.fiche || null, tests: (() => { try { return JSON.parse(l.tests || 'null'); } catch { return null; } })(), origine: l.origine || null,
    deploye_commit: l.deploye_commit || null, // lu par la reprise au démarrage (audit croisé du 03/12)
  });
  const formeVerrou = v => v && ({ fil: v.thread_id, fil_titre: titreDe(v.thread_id), projet: v.project_id, lot: v.lot_id, pris_le: v.pris_le, expire_le: v.expire_le, vivant: verrouVivant(v, maintenant()) });

  /** Qui a la main : verrou vivant, sinon propriétaire du premier lot actif. */
  function tour() {
    const v = vivant(); if (v) return { thread_id: v.thread_id, titre: titreDe(v.thread_id), par: 'verrou', jusqu_a: v.expire_le, lot: v.lot_id };
    const t = teteDeFile(lots(), maintenant()); return t ? { thread_id: t.thread_id, titre: titreDe(t.thread_id), par: 'file', lot: t.id } : null;
  }

  function voir({ tous = false } = {}) {
    const l = lots(), actifs = l.filter(x => ETATS_ACTIFS.includes(x.etat));
    // Les lots finis restent visibles quelques jours (les 20 derniers) ; tous = l'historique complet.
    const finis = l.filter(x => !ETATS_ACTIFS.includes(x.etat)).sort((a, b) => String(b.fini_le || b.maj_le).localeCompare(String(a.fini_le || a.maj_le)));
    const t = tour();
    return { lots: actifs.map(forme), finis: (tous ? finis : finis.slice(0, 20)).map(forme), verrou: formeVerrou(verrou()), tour: t ? { fil: t.thread_id, fil_titre: t.titre, par: t.par, jusqu_a: t.jusqu_a || null, lot: t.lot } : null };
  }

  function ajouter({ titre, branche, accord_requis = null, note = null, thread_id, project_id = null, commit = null, fiche = null, tests = null, origine = null }) {
    titre = court(titre); branche = court(branche);
    if (titre.length < 3) return { ok: false, code: 400, error: 'titre manquant : dis en quelques mots ce que contient le lot' };
    if (!branche || /\s/.test(branche)) return { ok: false, code: 400, error: 'branche manquante ou invalide (ex. feat/coord-a)' };
    if (!thread_id) return { ok: false, code: 400, error: 'file_next_ajouter : seulement depuis un fil' };
    const deja = R.prepare(`SELECT * FROM file_next WHERE branche = ? AND etat IN ('en_attente', 'en_cours', 'a_reverifier') LIMIT 1`).get(branche);
    if (deja) return { ok: false, code: 409, error: `la branche ${branche} est déjà dans la file (lot ${deja.id}, ${deja.etat})`, lot: forme(deja) };
    // Plafond (audit croisé du 03/12) : l'ajout manuel le respecte aussi. Lot du Pilote : ses places seulement (07/12).
    const p = origine === 'pilote' ? pleine({ origine }) : pleine();
    if (p.pleine) return { ok: false, plein: true, code: 409, error: `file next pleine (${p.n}/${p.max} lots attendent leur mise en service) : ${branche} n'est pas ajoutée ; attends qu'une place se libère ou demande à l’utilisateur de retirer un lot (file_next_voir)` };
    const a = lireAccordRequis(accord_requis), now = iso(maintenant());
    const pos = (R.prepare(`SELECT MAX(position) m FROM file_next`).get()?.m || 0) + 1;
    const id = Number(R.prepare(`INSERT INTO file_next(position, titre, branche, thread_id, project_id, etat, accord_requis, accord_type, cree_le, maj_le, note, commit_sha, fiche, tests, origine) VALUES (?, ?, ?, ?, ?, 'en_attente', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(pos, titre.slice(0, 200), branche.slice(0, 200), thread_id, project_id, a.requis, a.type, now, now, note ? String(note).slice(0, 1000) : null,
        commit ? String(commit).slice(0, 40) : null, fiche ? String(fiche).slice(0, 12) : null, tests?.length ? JSON.stringify([...tests].slice(0, 20)) : null, origine ? String(origine).slice(0, 40) : null).lastInsertRowid);
    const devant = lots().filter(x => ETATS_ACTIFS.includes(x.etat) && x.id !== id && x.position < pos).length;
    return { ok: true, lot: forme(lot(id)), devant, info: devant ? `${devant} lot(s) devant toi : tu seras prévenu dans ce fil quand ce sera ton tour.` : "Tu es en tête : file_next_prendre pour prendre la main, puis deployer_next." };
  }

  function prendre({ thread_id, project_id = null, lot: lotId = null }) {
    if (!thread_id) return { ok: false, code: 400, error: 'file_next_prendre : seulement depuis un fil' };
    const now = maintenant(), v = vivant();
    if (v && v.thread_id !== thread_id) return { ok: false, code: 409, error: `ce n'est pas ton tour : ${nomFil(v.thread_id, titreDe(v.thread_id))} tient la main jusqu'à ${v.expire_le} (file_next_voir)`, tour: { fil: v.thread_id, jusqu_a: v.expire_le } };
    const tete = teteDeFile(lots(), now);
    if (!tete) return { ok: false, code: 409, error: 'file vide : ajoute d’abord ton lot avec file_next_ajouter' };
    // Reprise par le détenteur : on prolonge, sur le même lot.
    if (v && v.thread_id === thread_id) {
      const exp = iso(now + dureeMs);
      R.prepare(`UPDATE file_next_verrou SET expire_le = ? WHERE id = 1`).run(exp);
      return { ok: true, prolonge: true, lot: forme(lot(v.lot_id)), verrou: formeVerrou(verrou()), info: `Main prolongée jusqu'à ${exp}.` };
    }
    if (tete.thread_id !== thread_id) return { ok: false, code: 409, error: `ce n'est pas ton tour (tour de ${nomFil(tete.thread_id, titreDe(tete.thread_id))}, lot ${tete.id} « ${tete.titre} ») : tu seras prévenu dans ce fil quand ce sera le tien (file_next_voir)`, tour: { fil: tete.thread_id, lot: tete.id } };
    if (lotId != null && Number(lotId) !== tete.id) return { ok: false, code: 409, error: `le lot ${lotId} n'est pas en tête de file : c'est le lot ${tete.id} « ${tete.titre} » (le tien) qui passe d'abord` };
    const exp = iso(now + dureeMs);
    R.prepare(`INSERT INTO file_next_verrou(id, thread_id, project_id, lot_id, pris_le, expire_le) VALUES (1, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET thread_id = excluded.thread_id, project_id = excluded.project_id, lot_id = excluded.lot_id, pris_le = excluded.pris_le, expire_le = excluded.expire_le`)
      .run(thread_id, project_id, tete.id, iso(now), exp);
    return { ok: true, lot: forme(tete), verrou: formeVerrou(verrou()), info: `Tu as la main jusqu'à ${exp} (file_next_prendre la prolonge). Ensuite : deployer_next, puis file_next_liberer avec l'état final.` };
  }

  /** Après un départ ou un retrait : prévient le fil du lot désormais en tête (s'il est différent de celui qui part). */
  function passerLaMain(depuis = null) {
    const suivant = teteDeFile(lots(), maintenant());
    if (!suivant || !suivant.thread_id || suivant.thread_id === depuis) return null;
    const texte = `C'est ton tour dans la file de déploiement : lot ${suivant.id} « ${suivant.titre} » (branche ${suivant.branche}). Prends la main avec file_next_prendre, puis deployer_next ; à la fin, file_next_liberer avec l'état (en_service, echec ou retire).`;
    let reveille = false; try { reveille = !!prevenir(suivant.thread_id, texte, suivant); } catch {}
    return { lot: suivant.id, fil: suivant.thread_id, reveille };
  }

  function liberer({ thread_id, etat, note = null, lot: lotId = null }) {
    if (!ETATS_FIN.includes(etat)) return { ok: false, code: 400, error: `etat : ${ETATS_FIN.join(', ')}` };
    const v = verrou();
    let cible = null;
    if (v && v.thread_id === thread_id && (lotId == null || Number(lotId) === v.lot_id)) cible = lot(v.lot_id);
    else if (lotId != null && etat === 'retire') {
      // Retirer son propre lot sans avoir la main (il ne passera pas).
      const l = lot(lotId);
      if (!l || l.thread_id !== thread_id) return { ok: false, code: 403, error: `lot ${lotId} : pas un lot de ce fil` };
      if (!ETATS_ACTIFS.includes(l.etat)) return { ok: false, code: 409, error: `lot ${lotId} déjà ${l.etat}` };
      cible = l;
    } else return { ok: false, code: 409, error: v && verrouVivant(v, maintenant()) ? `tu n'as pas la main (${nomFil(v.thread_id, titreDe(v.thread_id))} la tient)` : "tu n'as pas la main : file_next_prendre d'abord (ou lot + etat retire pour retirer ton lot)" };
    const now = iso(maintenant());
    if (cible) majLot(cible.id, { etat, fini_le: now, note: note ? String(note).slice(0, 1000) : cible.note });
    // Verrou rendu et main passée AVANT le recalage (audit croisé du 03/12) ; le recalage part ensuite, hors de cette
    // réponse (setImmediate), et relit le verrou avant chaque lot : il ne réécrit jamais la branche d'un fil qui a la main.
    if (v && v.thread_id === thread_id && (!cible || v.lot_id === cible.id)) R.prepare(`DELETE FROM file_next_verrou WHERE id = 1`).run();
    const suivant = vivant() ? null : passerLaMain(thread_id);
    if (cible && etat === 'en_service') { const l = forme(lot(cible.id)); setImmediate(() => { try { apresService(l); } catch {} }); } // recalage des autres lots (03/12)
    return { ok: true, lot: forme(lot(cible?.id)), suivant, info: suivant ? `Main passée au lot ${suivant.lot} (${nomFil(suivant.fil, titreDe(suivant.fil))}), prévenu dans son fil.` : 'Main rendue ; personne d’autre n’attend.' };
  }

  /** Retrait par l’utilisateur (interface) : n'importe quel lot actif ; si c'était le lot du verrou, le verrou tombe. */
  function retirer(id, { note = 'retiré par l’utilisateur' } = {}) {
    const l = lot(id); if (!l) return { ok: false, code: 404, error: 'lot introuvable' };
    if (!ETATS_ACTIFS.includes(l.etat)) return { ok: false, code: 409, error: `lot déjà ${l.etat}` };
    majLot(l.id, { etat: 'retire', fini_le: iso(maintenant()), note });
    const v = verrou(); if (v && v.lot_id === l.id) R.prepare(`DELETE FROM file_next_verrou WHERE id = 1`).run();
    const suivant = vivant() ? null : passerLaMain(null);
    return { ok: true, lot: forme(lot(l.id)), suivant };
  }

  /**
   * Lot VERT proposé par le serveur (Pilote, chantier vert, livrer_chantier) : entre de lui-même dans la file, sans doublon
   * (decisionVert), toujours avec l'accord « ok next » requis. Ne prend jamais la main et ne déploie rien.
   */
  function proposerVert({ titre, branche, commit = null, fiche = null, tests = [], thread_id, project_id = null, origine = 'vert' }) {
    const d = decisionVert({ lots: lots(), branche: court(branche), commit });
    if (d.action === 'deja' || d.action === 'deja_passe') return { ok: true, [d.action]: true, lot: forme(d.lot) };
    const pv = origine === 'pilote' ? pleine({ origine }) : pleine(); // Pilote : ses places seulement (07/12)
    if (d.action === 'ajouter' && pv.pleine) return { ok: false, plein: true, code: 409, error: `file next pleine (${pv.n}/${pv.max} lots attendent leur mise en service) : ${court(branche)} attend qu'une place se libère` };
    if (d.action === 'maj') {
      majLot(d.lot.id, { commit_sha: commit ? String(commit).slice(0, 40) : null, tests: tests?.length ? JSON.stringify([...tests].slice(0, 20)) : d.lot.tests, ...(fiche ? { fiche: String(fiche).slice(0, 12) } : {}) });
      return { ok: true, maj: true, lot: forme(lot(d.lot.id)) };
    }
    return ajouter({ titre, branche, accord_requis: 'ok next', thread_id, project_id, commit, fiche, tests, origine, note: `Proposé d'office (${origine}) : lot vert${commit ? ` au commit ${String(commit).slice(0, 10)}` : ''}${tests?.length ? `, tests verts : ${[...tests].slice(0, 6).join(', ')}` : ''}.` });
  }

  /**
   * File pleine ? { pleine, n, max, lots } (lots actifs non périmés : même règle que lotsVivants / teteDeFile).
   * { origine: 'pilote' } (07/12) : places du Pilote Évolution, comptées sur SES lots seulement ; les lots des autres fils
   * (chantier_vert…) restent dans la file et visibles (autres), mais ne le bloquent plus (le Pilote vérifie lui-même un
   * vrai conflit de fichiers avant de livrer).
   */
  function pleine({ origine = null } = {}) {
    let max = MAX_VERTS; try { const v = Number(plafond()); if (Number.isFinite(v) && v >= 1) max = Math.floor(v); } catch {}
    const now = maintenant();
    const vivants = lotsVivants(lots(), now).filter(l => ETATS_ACTIFS.includes(l.etat));
    const pilote = origine === 'pilote';
    const tous = pilote ? vivants.filter(l => l.origine === 'pilote') : vivants;
    if (pilote) {
      const aPart = tous.filter(l => rangeAPart(l, now)), actifs = tous.filter(l => !rangeAPart(l, now));
      return { pleine: actifs.length >= max || tous.length >= 2 * max, n: actifs.length, max, lots: actifs.map(forme), a_part: aPart.map(forme),
        autres: vivants.filter(l => l.origine !== 'pilote').map(forme) };
    }
    const aPart = tous.filter(l => rangeAPart(l, now)), actifs = tous.filter(l => !rangeAPart(l, now));
    // Rangés à part : hors des places, sauf s'ils sont eux-mêmes trop nombreux (plafond dur : 2 × max au total).
    const pleine = actifs.length >= max || tous.length >= 2 * max;
    return { pleine, n: actifs.length, max, lots: actifs.map(forme), a_part: aPart.map(forme) };
  }
  const reglerMaxVerts = fn => { if (typeof fn === 'function') plafond = fn; };
  /** Appelé après chaque lot libéré « en_service » (recalage des lots encore en attente). */
  const reglerApresService = fn => { if (typeof fn === 'function') apresService = fn; };
  /**
   * Changement d'état par le SERVEUR (recalage) : a_reverifier, en_attente (redevenu vert), en_service (déjà en service),
   * retire (conflit, tests rouges). Jamais pour le lot qui tient la main.
   */
  function changerEtat(id, etat, { note = null, commit = null, tests = null } = {}) {
    const l = lot(id); if (!l) return { ok: false, code: 404, error: 'lot introuvable' };
    if (!ETATS_ACTIFS.includes(l.etat)) return { ok: false, code: 409, error: `lot déjà ${l.etat}` };
    if (!['a_reverifier', 'en_attente', 'en_service', 'retire'].includes(etat)) return { ok: false, code: 400, error: 'etat interdit' };
    const v = vivant(); if (v && v.lot_id === l.id) return { ok: false, code: 409, error: 'lot en cours de déploiement (verrou tenu)' };
    majLot(l.id, { etat, ...(ETATS_FIN.includes(etat) ? { fini_le: iso(maintenant()) } : {}), ...(note ? { note: String(note).slice(0, 1000) } : {}),
      ...(commit ? { commit_sha: String(commit).slice(0, 40) } : {}), ...(tests ? { tests: JSON.stringify([...tests].slice(0, 20)) } : {}) });
    return { ok: true, lot: forme(lot(l.id)) };
  }

  /** Contrôle au début de deployer_next. */
  function controle(thread_id) { return controleTour({ lots: lots(), verrou: verrou(), thread_id, now: maintenant(), titreDe }); }

  /** deployer_next réussi : si le fil tient le verrou, son lot passe en_cours avec la tâche, l'accord et le commit déployé. */
  function deploiementLance(thread_id, { tache = null, accord = null, commit = null } = {}) {
    const v = vivant(); if (!v || v.thread_id !== thread_id || !v.lot_id) return null;
    const l = lot(v.lot_id); if (!l || !ETATS_ACTIFS.includes(l.etat)) return null;
    majLot(l.id, { etat: 'en_cours', tache: tache != null ? String(tache) : l.tache, accord_obtenu: accord != null ? String(accord) : l.accord_obtenu, ...(commit ? { deploye_commit: String(commit).slice(0, 40) } : {}) });
    return forme(lot(l.id));
  }

  /**
   * Au démarrage (audit croisé du 03/12) : un verrou laissé par un redémarrage pendant un déploiement bloquait la file
   * jusqu'à son expiration. Il est libéré, avec une ligne de journal, si le déploiement n'a pas abouti :
   *  - lot fini ou disparu, ou lot encore « en_attente » (aucun deployer_next noté) ;
   *  - lot « en_cours » dont le commit déployé n'est pas en service (abouti(lot) === false : santé revenue sur l'ancien
   *    commit, ou mise en service jamais faite) → le lot repasse « en_attente ».
   * Un déploiement abouti (ou inconnu) garde son verrou : l'agent du fil le libère. Le fil en tête est prévenu.
   */
  function recupererAuDemarrage({ abouti = () => null, journal = () => {} } = {}) {
    const v = verrou(); if (!v) return null;
    const l = v.lot_id ? lot(v.lot_id) : null;
    let raison = null;
    if (!l || !ETATS_ACTIFS.includes(l.etat)) raison = `lot ${v.lot_id ?? '?'} déjà ${l?.etat || 'absent'}`;
    else if (l.etat !== 'en_cours') raison = `lot ${l.id} : aucun déploiement lancé avant le redémarrage`;
    else { let a = null; try { a = abouti(forme(l), l); } catch {} if (a === false) { raison = `lot ${l.id} : déploiement non abouti (commit ${String(l.deploye_commit || '?').slice(0, 8)} pas en service)`; majLot(l.id, { etat: 'en_attente', note: `${l.note ? l.note + ' — ' : ''}remis en attente au démarrage : ${raison}` }); } }
    if (!raison) return { libere: false };
    R.prepare(`DELETE FROM file_next_verrou WHERE id = 1`).run();
    journal(`File de déploiement : verrou de ${nomFil(v.thread_id, titreDe(v.thread_id))} libéré au démarrage (${raison})`);
    const suivant = passerLaMain(null);
    return { libere: true, raison, fil: v.thread_id, suivant };
  }

  return { changerEtat, reglerApresService, pleine, reglerMaxVerts, recupererAuDemarrage, proposerVert, voir, ajouter, prendre, liberer, retirer, controle, deploiementLance, tour, lots: () => lots().map(forme), verrou: () => formeVerrou(verrou()) };
}
