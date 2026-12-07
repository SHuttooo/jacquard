// Tâches récurrentes créées par un agent (point B du coordinateur, 03/12) : « tous les jours 08:00 », « chaque lundi 09:30 »,
// « toutes les 6 heures ». Une tâche = une consigne relancée à chaque échéance dans un FIL DÉDIÉ du projet de l'agent qui l'a
// créée. Stockage en base (table recurrents), jamais dans config/routines.yaml. Vérification toutes les minutes, sans modèle :
// seule une échéance lance un tour. Outils : programmer_recurrent, lister_recurrents, supprimer_recurrent (server/mcp-recurrents.mjs,
// montrés seulement si le garde les connaît). L’utilisateur : Réglages › Routines (liste, désactiver, supprimer).
//
// Garde-fous :
//   - 20 tâches au plus par projet ; intervalle minimum 1 h ; une seule exécution par échéance (pas de rattrapage en rafale) ;
//   - le fil dédié reçoit les MÊMES droits que le fil créateur ou plus étroits : même projet (donc même mode patron ou non),
//     niveau hérité (min du créateur et du projet), même mode (plan), incognito, environnement (choisirPourFil), rôle de la
//     bibliothèque, outils délégués ; le tour part au nom de « jacquard » (jamais de l’utilisateur : aucune phrase d'accord possible) ;
//   - fil marqué (table fils_recurrents, jamais effacée) : le serveur y REFUSE sans carte tout envoi ou action vers l'extérieur
//     (refusFilRecurrent, appelée avant le switch des outils d'agents), ainsi que dans tout fil lancé depuis lui (lancer_fil :
//     chaîne parent_thread_id), et les échappatoires (créer une tâche, un workflow, un projet, ouvrir un fil, une autre récurrente).
import { lireQuand } from './reveils.mjs';
import { niveauHerite } from './heritage.mjs';
import { ACTIONS as ACTIONS_SERVICES } from './services-nas.mjs';

export const MAX_PAR_PROJET = 20;
export const INTERVALLE_MIN_H = 1;
export const NOMS_OUTILS_RECURRENTS = ['programmer_recurrent', 'lister_recurrents', 'supprimer_recurrent'];
// Actions des agents refusées dans un fil de tâche récurrente (et ses sous-fils) : envoi ou action vers l'extérieur, même
// proposée sur carte (proposer_envoi, brouillon, évènement, partage Google, cloud, clic dans le navigateur) ; échappatoires
// qui feraient travailler un fil NON marqué (tâche, workflow, projet, ouvrir_fil au nom de l’utilisateur, nouvelle récurrente).
// Audit croisé du 03/12 : aussi écrire à un autre fil ou projet (ecrire_a_un_fil → « ecrire_fil », ecrire_a_un_projet →
// « ecrire » : un fil non marqué ferait l'envoi à sa place), gestes sur le PC (executer_sur_pc → « pc », et toute action
// pc_*), téléchargements et lecture de page (exfiltration par adresse), navigation, Docker du NAS, déploiement, livraison
// de chantier et réveils (programmer_rappel → « rappel »). Noms = actions de route (/api/agent/<action>, server/mcp*.mjs).
export const ACTIONS_REFUSEES_RECURRENT = ['proposer_envoi', 'brouillon_mail', 'proposer_evenement', 'proposer_google', 'cloud', 'navigateur_agir',
  'drive_creer', 'drive_modifier', 'drive_partager', 'drive_supprimer', 'sheets_ecrire', 'docs_ajouter_texte', 'taches_ajouter', // écritures Google (06/12)
  'creer_tache', 'lancer_workflow', 'creer_projet', 'ouvrir_fil', 'programmer_recurrent',
  'ecrire_fil', 'ecrire', 'pc', 'telecharger', 'recuperer_telechargement', 'lire_page', 'navigateur_aller', 'docker_nas', 'deployer_next', 'livrer_chantier', 'rappel'];
/** Action refusée dans un fil récurrent ? (liste ci-dessus + toute action PC pc_*) */
export const actionRefuseeRecurrent = action => ACTIONS_REFUSEES_RECURRENT.includes(action) || /^pc_/.test(String(action || ''));

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const iso = ms => new Date(ms).toISOString();
const heureParis = d => new Date(d).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const p2 = n => String(n).padStart(2, '0');

export function initRecurrents(db) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS recurrents (id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT, projet TEXT NOT NULL, fil_createur TEXT, fil_tache TEXT,
    role_createur TEXT, mode_createur TEXT, titre TEXT NOT NULL, consigne TEXT NOT NULL, quand TEXT NOT NULL, regle TEXT NOT NULL, prochaine TEXT NOT NULL,
    derniere_execution TEXT, dernier_resultat TEXT, active INTEGER NOT NULL DEFAULT 1, cree_le TEXT NOT NULL)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS fils_recurrents (thread_id TEXT PRIMARY KEY, recurrent_id INTEGER, cree_le TEXT NOT NULL)`);
}

/**
 * « quand » en français simple → { regle, texte } ou { error }. Pur.
 *   « tous les jours 08:00 » (8h, 8h30, « à 8:00 ») → { type: 'jour', h, m }
 *   « chaque lundi 09:30 » (ou « tous les lundis ») → { type: 'semaine', jour: 1, h, m } (0 = dimanche)
 *   « toutes les 6 heures » (« toutes les heures » = 1) → { type: 'heures', n } ; minimum 1 h, maximum 168 h.
 */
export function lireRegle(quand) {
  const q = String(quand || '').toLowerCase().normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!q) return { error: 'quand : « tous les jours 08:00 », « chaque lundi 09:30 » ou « toutes les 6 heures »' };
  const heure = s => { const m = String(s).match(/^(?:à )?(\d{1,2})(?:[:h](\d{2})?)?$/); if (!m) return null; const h = Number(m[1]), mi = Number(m[2] || 0); return h < 24 && mi < 60 ? { h, m: mi } : null; };
  let m = q.match(/^(?:tous les jours|chaque jour)(?: (.+))?$/);
  if (m) { const t = heure(m[1] || ''); if (!t) return { error: 'heure invalide : « tous les jours 08:00 » (heure de Paris)' }; return { regle: { type: 'jour', ...t }, texte: `tous les jours ${p2(t.h)}:${p2(t.m)}` }; }
  m = q.match(/^(?:chaque ([a-zé]+)|tous les ([a-zé]+?)s?)(?: (.+))?$/);
  if (m && JOURS.includes(m[1] || m[2])) {
    const j = JOURS.indexOf(m[1] || m[2]), t = heure(m[3] || '');
    if (!t) return { error: `heure invalide : « chaque ${JOURS[j]} 09:30 » (heure de Paris)` };
    return { regle: { type: 'semaine', jour: j, ...t }, texte: `chaque ${JOURS[j]} ${p2(t.h)}:${p2(t.m)}` };
  }
  m = q.match(/^toutes les (?:(\d+(?:[.,]\d+)?) ?)?(h|heures?|min|minutes?|mn|s|secondes?)$/);
  if (m) {
    const n = m[1] == null ? 1 : Number(m[1].replace(',', '.'));
    const enH = /^(h|heure)/.test(m[2]) ? n : /^(min|mn)/.test(m[2]) ? n / 60 : n / 3600;
    if (!(enH >= INTERVALLE_MIN_H)) return { error: `intervalle trop court : ${INTERVALLE_MIN_H} h au minimum (« toutes les 1 heures » ou plus)` };
    if (!Number.isInteger(enH)) return { error: 'intervalle en heures entières : « toutes les 2 heures »' };
    if (enH > 168) return { error: 'intervalle trop long : au plus 168 heures (une semaine) ; sinon « chaque lundi 09:00 »' };
    return { regle: { type: 'heures', n: enH }, texte: `toutes les ${enH} heure${enH > 1 ? 's' : ''}` };
  }
  return { error: 'quand non compris : « tous les jours 08:00 », « chaque lundi 09:30 » ou « toutes les 6 heures » (heure de Paris)' };
}

/** Date (AAAA-MM-JJ) de Paris à l'instant ms. */
function dateParis(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
const plusJours = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
const jourSemaine = date => new Date(`${date}T12:00:00Z`).getUTCDay();

/** Prochaine échéance STRICTEMENT après « depuis » (ms), heure de Paris (changements d'heure compris). Rend une Date. Pur. */
export function prochaineEcheance(regle, depuis = Date.now()) {
  if (regle?.type === 'heures') return new Date(depuis + regle.n * 3600e3);
  const d0 = dateParis(depuis);
  for (let i = 0; i <= 8; i++) {
    const d = plusJours(d0, i);
    if (regle.type === 'semaine' && jourSemaine(d) !== regle.jour) continue;
    const c = lireQuand(`${d}T${p2(regle.h)}:${p2(regle.m)}`, depuis);
    if (c && c.getTime() > depuis) return c;
  }
  throw new Error('règle de récurrence invalide');
}

/**
 * Le fil (ou un de ses parents par lancer_fil) est-il un fil de tâche récurrente ? Chaque sous-fil est marqué à sa création
 * (marquerSousFilRecurrent) ; la remontée des parents reste en filet. En cas de doute (erreur, chaîne trop longue) : OUI
 * (audit du 03/12 : l'ancienne version rendait « non » au-delà de 15 niveaux ou sur erreur).
 */
export const PROFONDEUR_MAX_FILS = 64;
export function estFilRecurrent(db, th) {
  let id = th;
  try {
    for (let i = 0; id; i++) {
      if (i >= PROFONDEUR_MAX_FILS) return true;
      if (db.raw.prepare(`SELECT 1 FROM fils_recurrents WHERE thread_id = ?`).get(id)) return true;
      id = db.getThread(id)?.parent_thread_id || null;
    }
  } catch { return true; }
  return false;
}
/** À la création d'un sous-fil (lancer_fil) : s'il descend d'un fil récurrent, il est marqué lui-même (table fils_recurrents). */
export function marquerSousFilRecurrent(db, parent, enfant) {
  if (!parent || !enfant) return false;
  if (!estFilRecurrent(db, parent)) return false;
  const rid = (() => { try { return db.raw.prepare(`SELECT recurrent_id FROM fils_recurrents WHERE thread_id = ?`).get(parent)?.recurrent_id ?? null; } catch { return null; } })();
  db.raw.prepare(`INSERT OR IGNORE INTO fils_recurrents(thread_id, recurrent_id, cree_le) VALUES (?, ?, ?)`).run(enfant, rid, new Date().toISOString());
  return true;
}

/**
 * Refus côté serveur, AVANT le switch des outils d'agents : rend null ou { code, corps }.
 * exterieur() : vrai si la demande d'accord du garde (action « permission » du patron) va vers l'extérieur.
 */
export function refusFilRecurrent({ db, th, action, b = {}, exterieur = () => false }) {
  if (!th) return null;
  const ecritureNas = action === 'services_nas' && !!ACTIONS_SERVICES[b.service]?.ecriture?.[b.action];
  if (!actionRefuseeRecurrent(action) && action !== 'permission' && !ecritureNas) return null;
  if (!estFilRecurrent(db, th)) return null;
  const msg = `refusé : ce fil exécute une tâche récurrente programmée par un agent ; aucun envoi ni action vers l'extérieur, aucun paiement, et pas de nouvelle tâche, projet, workflow ou récurrente, même sur carte (« ${action} »). Écris ce qu'il faudrait faire dans ton compte rendu : l’utilisateur décidera.`;
  if (action === 'permission') { let ext = false; try { ext = !!exterieur(); } catch { ext = true; } return ext ? { code: 200, corps: { behavior: 'deny', message: msg } } : null; }
  return { code: 403, corps: { error: msg } };
}

/**
 * Prépare le fil dédié d'une tâche : même projet que le créateur, droits égaux ou plus étroits. Rend { fil, mode, role }.
 * deps : niveauDe(thread) (runner), environnements (choisirPourFil, fixerFil), rolesBib (roleDe, attribuer).
 */
export function preparerFilRecurrent({ db, createur, projet, titre, niveauDe = t => t.niveau || 'lecture', environnements = null, rolesBib = null }) {
  const nivCreateur = niveauDe(createur);
  const niveau = niveauHerite(nivCreateur, projet.niveau);
  const t = db.createThread({ project_id: projet.id, title: `⟳ ${titre}`.slice(0, 60), kind: 'fil', niveau, incognito: createur.incognito ? 1 : 0 });
  // Mode recopié TEL QUEL (audit du 03/12 : tout mode hors « plan » devenait « auto », un élargissement possible).
  const permissions = createur.permissions || 'auto';
  db.updateThread(t.id, { permissions, ...(createur.choix_modele ? { choix_modele: createur.choix_modele } : {}) });
  if (createur.outils_delegues) { try { db.raw.prepare(`UPDATE threads SET outils_delegues = ? WHERE id = ?`).run(createur.outils_delegues, t.id); } catch {} }
  let env = null;
  if (environnements) { const c = environnements.choisirPourFil({ demande: null, parentFil: createur, cibleProjet: projet.id }); if (c?.env) { environnements.fixerFil(t.id, c.env, `recurrent:${createur.id}`); env = c.env; } }
  let role = null;
  if (rolesBib) { role = rolesBib.roleDe(createur.id); if (role) rolesBib.attribuer(t.id, role); }
  const mode = { niveau: niveau || nivCreateur, permissions, incognito: !!createur.incognito, environnement: env, role, kind: createur.kind };
  return { fil: t.id, mode, role: `${createur.kind || 'fil'}${role ? ` · rôle ${role}` : ''}` };
}

const ligne = r => ({ id: r.id, titre: r.titre, quand: r.quand, consigne: r.consigne, projet: r.projet, fil: r.fil_tache, fil_createur: r.fil_createur, role_createur: r.role_createur,
  mode_createur: (() => { try { return JSON.parse(r.mode_createur || 'null'); } catch { return null; } })(), prochaine: r.prochaine, prochaine_paris: heureParis(r.prochaine),
  derniere_execution: r.derniere_execution, dernier_resultat: r.dernier_resultat, active: !!r.active, cree_le: r.cree_le });

/** programmer_recurrent {quand, consigne, titre?} → { status, corps }. preparerFil({ createur, projet, titre }) → { fil, mode, role }. */
export function programmerRecurrent({ db, b = {}, from, th, proprio = 'proprio', preparerFil, now = Date.now() }) {
  const R = db.raw;
  if (!th || !db.getThread(th)) return { status: 400, corps: { error: 'une tâche récurrente se programme depuis un fil' } };
  const projet = db.getProject(from);
  if (!projet) return { status: 404, corps: { error: 'projet inconnu' } };
  if (estFilRecurrent(db, th)) return { status: 403, corps: { error: 'une tâche récurrente ne peut pas en programmer une autre' } };
  const consigne = String(b.consigne || '').trim().slice(0, 4000);
  if (!consigne) return { status: 400, corps: { error: 'consigne : ce que l’agent doit faire à chaque échéance' } };
  const lu = lireRegle(b.quand);
  if (lu.error) return { status: 400, corps: { error: lu.error } };
  const titre = String(b.titre || consigne).replace(/\s+/g, ' ').trim().slice(0, 80);
  const deja = R.prepare(`SELECT * FROM recurrents WHERE projet = ? AND quand = ? AND consigne = ?`).get(from, lu.texte, consigne);
  if (deja) return { status: 200, corps: { ok: true, deja: true, ...ligne(deja), info: 'cette tâche récurrente existe déjà (même consigne, même rythme) : rien de créé' } };
  const n = R.prepare(`SELECT COUNT(*) n FROM recurrents WHERE projet = ?`).get(from).n;
  if (n >= MAX_PAR_PROJET) return { status: 409, corps: { error: `${MAX_PAR_PROJET} tâches récurrentes au plus par projet : supprime-en une (lister_recurrents, supprimer_recurrent) ou demande à l’utilisateur` } };
  const prochaine = prochaineEcheance(lu.regle, now);
  const f = preparerFil({ createur: db.getThread(th), projet, titre });
  const r = R.prepare(`INSERT INTO recurrents(owner, projet, fil_createur, fil_tache, role_createur, mode_createur, titre, consigne, quand, regle, prochaine, active, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`)
    .run(proprio, from, th, f.fil, f.role || null, JSON.stringify(f.mode || null), titre, consigne, lu.texte, JSON.stringify(lu.regle), prochaine.toISOString(), iso(now));
  const id = Number(r.lastInsertRowid);
  R.prepare(`INSERT OR IGNORE INTO fils_recurrents(thread_id, recurrent_id, cree_le) VALUES (?, ?, ?)`).run(f.fil, id, iso(now));
  return { status: 200, corps: { ok: true, id, titre, quand: lu.texte, prochaine: heureParis(prochaine), fil: f.fil,
    info: `Tâche récurrente #${id} : ${lu.texte} (heure de Paris), première fois ${heureParis(prochaine)}, dans un fil dédié de ce projet avec tes droits (ou moins). Dans ce fil, aucun envoi ni action vers l'extérieur n'est permis. L’utilisateur la voit et peut la supprimer (Réglages › Routines).` } };
}

/** Liste : celles d'un projet (agent) ou de tout le compte (owner, l’utilisateur). */
export function listerRecurrents(db, { projet = null, owner = null } = {}) {
  const w = [], a = [];
  if (projet) { w.push('projet = ?'); a.push(projet); }
  if (owner) { w.push('owner = ?'); a.push(owner); }
  return db.raw.prepare(`SELECT * FROM recurrents ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY projet, id`).all(...a).map(ligne);
}

/** Suppression : agent → seulement son projet ; l’utilisateur → son compte. Rend { status, corps }. */
export function supprimerRecurrent(db, id, { projet = null, owner = null } = {}) {
  const r = db.raw.prepare(`SELECT * FROM recurrents WHERE id = ?`).get(Number(id));
  if (!r || (owner && r.owner !== owner)) return { status: 404, corps: { error: 'tâche récurrente introuvable' } };
  if (projet && r.projet !== projet) return { status: 403, corps: { error: 'cette tâche récurrente appartient à un autre projet : tu ne peux supprimer que celles de ton projet' } };
  db.raw.prepare(`DELETE FROM recurrents WHERE id = ?`).run(r.id); // le fil reste marqué (fils_recurrents) : toujours sans envoi
  return { status: 200, corps: { ok: true, id: r.id, info: `tâche récurrente #${r.id} supprimée (son fil reste, en lecture)` } };
}

/** Outils des agents (avant le switch de server/routes-agents.mjs) → [code, corps]. */
export function routeRecurrentsAgent(action, b, { db, from, th, proprio, runner = null, environnements = null, rolesBib = null }) {
  if (action === 'programmer_recurrent') {
    const r = programmerRecurrent({ db, b, from, th, proprio, preparerFil: o => preparerFilRecurrent({ db, ...o, niveauDe: runner?.niveauDe, environnements, rolesBib }) });
    if (r.corps?.ok && !r.corps.deja) { try { runner?.logActivity?.({ project_id: from, thread_id: th, agent: 'jacquard', texte: `Tâche récurrente #${r.corps.id} programmée : ${r.corps.quand} — ${r.corps.titre}` }); runner?.emit?.({ type: 'thread', thread: db.getThread(r.corps.fil) }); } catch {} }
    return [r.status, r.corps];
  }
  if (action === 'lister_recurrents') return [200, { taches: listerRecurrents(db, { projet: from }), max: MAX_PAR_PROJET }];
  if (action === 'supprimer_recurrent') { const r = supprimerRecurrent(db, b.id, { projet: from }); return [r.status, r.corps]; }
  return [404, { error: 'outil inconnu' }];
}

/**
 * Passage du vérificateur : échéances dues → lancer(r) une fois chacune, prochaine recalculée depuis MAINTENANT (une échéance
 * manquée pendant un arrêt ne part qu'une fois). lancer(r) rend { lance: true, fin?: Promise<texte> } ou { saute: raison }.
 */
export function verifierRecurrents({ db, lancer, now = Date.now() }) {
  const R = db.raw, faits = [];
  for (const r of R.prepare(`SELECT * FROM recurrents WHERE active = 1 AND prochaine <= ? ORDER BY prochaine`).all(iso(now))) {
    let regle; try { regle = JSON.parse(r.regle); } catch { continue; }
    const suivante = prochaineEcheance(regle, now).toISOString();
    if (!R.prepare(`UPDATE recurrents SET prochaine = ?, derniere_execution = ? WHERE id = ? AND prochaine = ?`).run(suivante, iso(now), r.id, r.prochaine).changes) continue; // un seul gagnant
    let res;
    try { res = lancer(r) || {}; } catch (e) { res = { saute: `erreur : ${e.message}` }; }
    const resultat = res.saute ? `sauté : ${res.saute}` : 'lancé';
    R.prepare(`UPDATE recurrents SET dernier_resultat = ? WHERE id = ?`).run(resultat.slice(0, 500), r.id);
    if (res.desactiver) R.prepare(`UPDATE recurrents SET active = 0 WHERE id = ?`).run(r.id);
    if (res.fin?.then) res.fin.then(t => R.prepare(`UPDATE recurrents SET dernier_resultat = ? WHERE id = ? AND derniere_execution = ?`).run(`fait : ${String(t || '').replace(/\s+/g, ' ').slice(0, 400)}`, r.id, iso(now)))
      .catch(e => { try { R.prepare(`UPDATE recurrents SET dernier_resultat = ? WHERE id = ? AND derniere_execution = ?`).run(`échec : ${String(e?.message || e).slice(0, 300)}`, r.id, iso(now)); } catch {} });
    faits.push({ id: r.id, resultat, prochaine: suivante });
  }
  return faits;
}

/** Lance le tour d'une échéance dans le fil dédié (auteur « jacquard », jamais l’utilisateur). */
export function lancerTourRecurrent({ db, runner, r }) {
  const t = db.getThread(r.fil_tache);
  if (!t) return { saute: 'fil de la tâche introuvable (tâche désactivée)', desactiver: true };
  if (t.project_id !== r.projet) return { saute: 'fil déplacé dans un autre projet (tâche désactivée)', desactiver: true };
  if (runner.running?.has(t.id)) return { saute: 'le tour précédent travaille encore' };
  const texte = `⟳ Tâche récurrente #${r.id} « ${r.titre} » (${r.quand}) :\n${r.consigne}\n\n(Tâche récurrente programmée par un agent : dans ce fil, aucun envoi ni action vers l'extérieur, aucun paiement, même sur carte. Fais le travail, puis rends compte en quelques lignes.)`;
  try { runner.logActivity?.({ project_id: t.project_id, thread_id: t.id, agent: 'jacquard', texte: `Tâche récurrente #${r.id} lancée : ${r.titre}` }); } catch {}
  const fin = Promise.resolve(runner.runTurn({ thread: t, sel: 'auto', author: 'jacquard', text: texte })).then(x => x?.message?.content || 'tour terminé');
  return { lance: true, fin };
}

/** Branché par une ligne dans server/index.mjs : vérification chaque minute (rien si l'instance a les routines coupées). */
export function demarrerRecurrents({ db, runner, actif = () => true, intervalleMs = 60000 }) {
  initRecurrents(db);
  const tick = () => { if (!actif()) return []; try { return verifierRecurrents({ db, lancer: r => lancerTourRecurrent({ db, runner, r }) }); } catch (e) { console.error('récurrentes', e.message); return []; } };
  const h = setInterval(tick, intervalleMs); h.unref?.();
  return { tick, arreter: () => clearInterval(h) };
}

/** Routes de l’utilisateur (session) : GET /api/recurrents, DELETE /api/recurrents/:id, PUT /api/recurrents/:id { active }. null si autre route. */
export function routeRecurrentsUtilisateur({ db, p, method, b = {}, owner }) {
  initRecurrents(db);
  if (p === '/api/recurrents' && method === 'GET') return [200, listerRecurrents(db, { owner })];
  const m = p.match(/^\/api\/recurrents\/(\d+)$/);
  if (!m) return null;
  if (method === 'DELETE') { const r = supprimerRecurrent(db, m[1], { owner }); return [r.status, r.corps]; }
  if (method === 'PUT') {
    const r = db.raw.prepare(`SELECT * FROM recurrents WHERE id = ? AND owner = ?`).get(Number(m[1]), owner);
    if (!r) return [404, { error: 'tâche récurrente introuvable' }];
    const active = b.active ? 1 : 0;
    // Réactivée : la prochaine échéance repart de maintenant (pas de rattrapage).
    const prochaine = active && !r.active ? prochaineEcheance(JSON.parse(r.regle), Date.now()).toISOString() : r.prochaine;
    db.raw.prepare(`UPDATE recurrents SET active = ?, prochaine = ? WHERE id = ?`).run(active, prochaine, r.id);
    return [200, ligne(db.raw.prepare(`SELECT * FROM recurrents WHERE id = ?`).get(r.id))];
  }
  return null;
}
