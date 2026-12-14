// Connecteurs Google disponibles partout (08/12, fix/google-sans-interrupteur-projet).
// Avant : un connecteur Google (Gmail, Agenda, Drive, Tâches, Contacts, YouTube) devait être coché projet par projet
// (projects.connecteurs) en plus du droit donné par le compte Google : un second interrupteur, et des cartes « Autoriser
// Google Drive pour Jacquard » quand il manquait. Désormais :
//   - projet ordinaire : le connecteur est disponible dès que le compte Google a le droit (vérifié à l'appel par
//     gmail.exiger : sans droit, refus clair « reconnecte ton compte » et UNE carte serveur qui se coche à la reconnexion) ;
//     le projet peut se l'interdire (projects.connecteurs_off, hérité par ses sous-projets) ;
//   - projet sensible (lui ou un parent) ou d'une autre personne : comportement d'avant (liste explicite, sensible = refus),
//     même repérage que runner.secoursPour (fix/secours-confidentialite).
// Les accords par action ne changent pas : partager, supprimer, envoyer, écrire dans un fichier partagé = carte.
export const CLES_GOOGLE = ['gmail', 'mail', 'agenda', 'drive', 'taches', 'contacts', 'youtube'];
export const estCleGoogle = k => CLES_GOOGLE.includes(String(k));
const NOMS = { gmail: 'Gmail', mail: 'Messagerie', agenda: 'Agenda', drive: 'Google Drive', taches: 'Google Tâches', contacts: 'Google Contacts', youtube: 'YouTube' };

export const listeJson = v => { if (Array.isArray(v)) return v.map(String); try { const l = JSON.parse(v || '[]'); return Array.isArray(l) ? l.map(String) : []; } catch { return []; } };

/** Régime Google d'un projet : partout (projet ordinaire) ou liste explicite (sensible, autre personne). */
export function regimeGoogle(db, projectId) {
  const p = projectId ? db.getProject(projectId) : null;
  if (!p) return { existe: false, partout: false, sensible: false, projetSensible: false, autre: false, explicites: new Set(), off: new Set() };
  let anc = []; try { anc = db.ancestors(p.id) || []; } catch {}
  if (!anc.some(a => a?.id === p.id)) anc = [...anc, p];
  const sensible = anc.some(a => a?.sensible);
  let autre = false;
  try { const r = anc[0]; if (r?.owner_id) autre = db.raw.prepare('SELECT personne FROM users WHERE id = ?').get(r.owner_id)?.personne === 'autre'; } catch {}
  return { existe: true, partout: !sensible && !autre, sensible, projetSensible: !!p.sensible, autre,
    explicites: new Set(anc.flatMap(a => listeJson(a.connecteurs))), off: new Set(anc.flatMap(a => listeJson(a.connecteurs_off))),
    offDuProjet: new Set(listeJson(p.connecteurs_off)) };
}

/**
 * Le connecteur Google `cle` est-il utilisable dans ce projet ? → { ok } ou { ok: false, code, raison }.
 * mail : la messagerie de l'API Jacquard ; l'ancien régime accepte aussi « gmail » coché (comme avant).
 */
export function googleDisponible(db, projectId, cle) {
  const r = regimeGoogle(db, projectId), nom = NOMS[cle] || cle;
  if (!r.existe) return { ok: false, code: 'projet', raison: 'projet inconnu' };
  if (r.projetSensible) return { ok: false, code: 'sensible', raison: `${nom} : projet sensible, aucun connecteur` };
  if (!r.partout) {
    const coche = r.explicites.has(cle) || (cle === 'mail' && r.explicites.has('gmail'));
    return coche ? { ok: true, regime: 'liste' } : { ok: false, code: 'non_active', raison: `${nom} non activé pour ce projet (${r.sensible ? 'sous un projet sensible' : 'projet d’une autre personne'} : Réglages › Connecteurs)` };
  }
  if (r.off.has(cle)) return { ok: false, code: 'desactive', raison: `${nom} désactivé pour ce projet par l’utilisateur (Réglages › Connecteurs › ${nom} › « Réactiver sur ce projet »)` };
  return { ok: true, regime: 'partout' };
}

/**
 * Connecteurs effectifs d'un projet pour l'agent (outils MCP des connecteurs claude.ai) : la liste du projet, plus les
 * connecteurs Google du catalogue (ceux qui ont un serveur ; tous avec internes: true) quand le projet est au régime « partout » et ne les a pas désactivés.
 */
export function connecteursEffectifs(db, projectId, catalogue = {}, { internes = false } = {}) {
  const p = projectId ? db.getProject(projectId) : null;
  const propres = listeJson(p?.connecteurs);
  const r = regimeGoogle(db, projectId);
  if (!r.partout) return propres;
  const google = Object.keys(catalogue).filter(k => estCleGoogle(k) && (internes || catalogue[k]?.serveur) && !r.off.has(k));
  return [...new Set([...propres.filter(k => !(estCleGoogle(k) && r.off.has(k))), ...google])];
}

/** Compte Google qui a le droit (service, niveau), d'après gmail.etat() ; le premier compte sinon. */
export function compteAvecDroit(etat, service, niveau = 'lecture', ids = []) {
  const c = (etat?.comptes || []).find(x => x.connecte && !x.expire && x.services?.[service]?.[niveau] && (!ids.length || ids.includes(x.compte)));
  return c?.compte || ids[0] || null;
}
