// Cartes de « T'attend » devenues sans objet (point 24 Astrolab, 07/12). Q258 : pause du filet sur le fil db2660f3
// (« Relire les patchs du lot 75 », 22:36:58) ; 13 s plus tard le Pilote lançait « Finir la relecture des patchs lot 75 »
// (a2097389), dont le brief cite db2660f3. La carte attendait pourtant l’utilisateur.
// Règles (lecture seule de la base, pures sur raw) :
//   - un fil est REMPLACÉ par un frère (même parent, non archivé) plus récent que la carte (marge de 2 min) dont le premier
//     message cite le fil (identifiant complet ou ses 8 premiers caractères), ou qui a reçu la même demande
//     (server/remplacement-fil.mjs) ;
//   - une tâche est REPRISE AILLEURS quand une autre tâche du même titre, sur un autre fil, a été créée après elle et n'est
//     ni annulée ni en échec, ou quand elle-même est finie ou annulée ;
//   - jamais pour une carte qui demande une phrase (noyau, mise en service, accord écrit) ou un accord pour une action
//     (permission, suppression, accord, envoi, action extérieure) : celles-là attendent l’utilisateur, quoi qu'il arrive.
import { remplacantDe } from './remplacement-fil.mjs';

const MARGE_MS = 2 * 60e3;
const TYPES_PROTEGES = new Set(['permission', 'suppression', 'accord', 'envoi', 'phrase', 'noyau', 'exterieur', 'deploiement']);

/** Carte qui ne se ferme jamais seule (phrase noyau, accord d'une action extérieure…). Pur. */
export function carteProtegee(d, det = {}) {
  if (TYPES_PROTEGES.has(String(d?.type || ''))) return true;
  if (det?.differee || det?.attente || det?.phrase || det?.noyau || det?.exterieur || det?.accord_exterieur) return true;
  if (/noyau|exterieur|extérieur|deploi|accord|envoi|perm:/i.test(String(d?.cle || ''))) return true;
  if (/\bphrase\b|\bnoyau\b|ok next|ok noyau/i.test(String(d?.titre || ''))) return true;
  return false;
}

/** Fil plus récent qui remplace « thread » depuis « depuis » (ISO), ou null. */
export function filRemplacant(raw, thread, depuis) {
  if (!raw || !thread?.id || !thread.parent_thread_id) return null;
  const apres = new Date(Date.parse(depuis || thread.created_at || 0) - MARGE_MS).toISOString();
  const premier = id => raw.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'user' ORDER BY id LIMIT 1`).get(id)?.content || '';
  const freres = raw.prepare(`SELECT id, title, created_at FROM threads WHERE parent_thread_id = ? AND id != ? AND COALESCE(archive, 0) = 0 AND created_at > ? ORDER BY created_at LIMIT 30`).all(thread.parent_thread_id, thread.id, apres);
  for (const f of freres) { const p = premier(f.id); if (p.includes(thread.id) || p.includes(thread.id.slice(0, 8))) return { id: f.id, title: f.title, created_at: f.created_at, par: 'cite' }; }
  let r = null; try { r = remplacantDe(raw, thread); } catch {}
  return r && r.created_at > apres ? { ...r, par: 'meme_demande' } : null;
}

/** Tâche reprise ailleurs (ou close), ou null. */
export function tacheReprise(raw, taskId) {
  if (!raw || !taskId) return null;
  const t = raw.prepare(`SELECT id, titre, thread_id, etat, created_at FROM tasks WHERE id = ?`).get(Number(taskId));
  if (!t) return null;
  if (['fait', 'verifie', 'annule'].includes(t.etat)) return { id: t.id, etat: t.etat, meme: true };
  const n = raw.prepare(`SELECT id, thread_id, etat FROM tasks WHERE id != ? AND titre = ? AND COALESCE(thread_id, '') != COALESCE(?, '') AND created_at >= ? AND etat NOT IN ('annule', 'bloque', 'alerte') ORDER BY id DESC LIMIT 1`).get(t.id, t.titre, t.thread_id, t.created_at);
  return n ? { id: n.id, etat: n.etat, thread_id: n.thread_id } : null;
}

/**
 * Raison de fermer seule une carte ouverte devenue sans objet, ou null. d = ligne de demandes, det = son détail.
 * fil(id) = db.getThread. Rend { raison, remplacant? }.
 */
export function raisonSansObjet(raw, fil, d, det = {}) {
  if (!d || d.statut !== 'ouverte' || carteProtegee(d, det)) return null;
  const tid = d.thread_id || det.thread_id;
  const t = tid ? fil(tid) : null;
  if (t) { const r = filRemplacant(raw, t, d.cree_le); if (r) return { raison: `le fil a été remplacé par « ${r.title || r.id.slice(0, 8)} » (${r.id.slice(0, 8)}), lancé ensuite pour le même travail`, remplacant: r }; }
  if (det.task_id) { const k = tacheReprise(raw, det.task_id); if (k) return { raison: k.meme ? `la tâche #${k.id} est ${k.etat === 'annule' ? 'annulée' : 'finie'}` : `la tâche a été reprise ailleurs (#${k.id})` }; }
  return null;
}
