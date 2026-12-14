// Réactions sur les messages (1/12, « imiter le coordinateur Claude Code ») : au lieu d'un message « reçu, je regarde »,
// Jacquard pose 👀 sur le message de l’utilisateur dès qu'un travail prend plus de quelques secondes, et le retire quand la
// réponse est là. Aucun outil, aucun droit : le serveur le fait seul (rien vers l'extérieur, rien d'écrit hors de la base).
import { statutFinTour } from './statut-tour.mjs';
export const EMOJI_TRAVAIL = '👀', EMOJI_FINI = '✅';
// Réactions que Jacquard peut choisir (outil reagir) : courtes, sympathiques, jamais de texte.
export const EMOJIS_PERMIS = ['👀', '👍', '✅', '🎉', '🙏', '😄', '👌', '🤔', '⚠️', '🔧', '⏳', '❤️', '🚀', '💡'];

export function poserReaction(meta, emoji, par = 'jacquard') {
  const m = { ...(meta || {}) };
  const l = Array.isArray(m.reactions) ? m.reactions.filter(r => !(r.e === emoji && r.par === par)) : [];
  m.reactions = [...l, { e: emoji, par }];
  return m;
}
export function retirerReaction(meta, emoji, par = 'jacquard') {
  const m = { ...(meta || {}) };
  m.reactions = (Array.isArray(m.reactions) ? m.reactions : []).filter(r => !(r.e === emoji && r.par === par));
  if (!m.reactions.length) delete m.reactions;
  return m;
}

/**
 * Branche sur le bus du runner : 👀 sur le dernier message de l’utilisateur quand un tour dure plus de `delaiMs`, retirée à la
 * fin du tour. deps : { db, bus, emit, delaiMs }
 */
// Fiche 13 (07/12) : deux états distincts. DÈS LA RÉCEPTION (début du tour, délai 0) 👀 = « vu, je m'y mets » ; à la fin
// d'un tour réussi ✅ = « fait » (libellés dans web/accuse.js). Seul le message qui a lancé le tour est marqué : si le
// dernier message « user » du fil n'est pas de l’utilisateur (réveil automatique, relais), rien n'est posé.
export function brancherReactions({ db, bus, emit, delaiMs = 0 }) {
  const minuteurs = new Map(), poses = new Map();
  const lire = id => db.raw.prepare(`SELECT id, meta FROM messages WHERE id = ?`).get(id);
  const ecrire = (id, meta) => db.raw.prepare(`UPDATE messages SET meta = ? WHERE id = ?`).run(JSON.stringify(meta), id);
  const metaDe = r => { try { return JSON.parse(r?.meta || '{}') || {}; } catch { return {}; } };
  bus.on('ev', ev => {
    if (ev.type !== 'busy' || !ev.thread_id) return;
    const th = ev.thread_id;
    if (ev.busy) {
      clearTimeout(minuteurs.get(th));
      minuteurs.set(th, setTimeout(() => {
        minuteurs.delete(th);
        try {
          const dernier = db.raw.prepare(`SELECT id, author, meta FROM messages WHERE thread_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1`).get(th);
          if (!dernier || dernier.author !== 'proprio') return;
          const m = dernier;
          ecrire(m.id, poserReaction(metaDe(m), EMOJI_TRAVAIL)); poses.set(th, m.id);
          emit({ type: 'message_maj', thread_id: th, project_id: ev.project_id, id: m.id });
        } catch {}
      }, delaiMs));
      minuteurs.get(th).unref?.();
    } else {
      clearTimeout(minuteurs.get(th)); minuteurs.delete(th);
      const id = poses.get(th); poses.delete(th);
      if (!id) return;
      // Tour fini sans erreur ni arrêt : 👀 devient ✅ (comme une réaction « c'est fait »). Sinon 👀 est seulement retirée.
      // Le tour technique se clôt avant le contrôle de preuve. Relire le résultat du même échange.
      let fini = false;
      try {
        const tour = db.raw.prepare('SELECT etat FROM tours WHERE thread_id = ? ORDER BY id DESC LIMIT 1').get(th);
        const reponse = db.raw.prepare("SELECT content, meta FROM messages WHERE thread_id = ? AND role = 'assistant' AND id > ? ORDER BY id DESC LIMIT 1").get(th, id);
        const fin = statutFinTour(reponse);
        fini = tour?.etat === 'fini' && fin.statut === 'termine' && !fin.suite;
      } catch {}
      try { const m = lire(id); if (m) { let me = retirerReaction(metaDe(m), EMOJI_TRAVAIL); if (fini) me = poserReaction(me, EMOJI_FINI); ecrire(id, me); emit({ type: 'message_maj', thread_id: th, project_id: ev.project_id, id }); } } catch {}
    }
  });
  return { poses };
}

// Réactions de l’utilisateur (01/12, « comme Claude : interagir par-dessus, en rajouter ») : sur n'importe quel message du fil,
// un clic sur une pastille s'y joint ou se retire, le bouton ☺+ en ajoute une. Choix courts, jamais de texte.
export const EMOJIS_UTILISATEUR = ['👍', '👎', '❤️', '😄', '🎉', '🙏', '👀', '✅', '🔥', '🤔', '👌', '🚀', '💡', '⚠️'];
export const REACTIONS_MAX = 8;
/** Bascule la réaction de `par` : posée si absente, retirée si présente. Rend { meta } ou { error }. */
export function basculerReaction(meta, emoji, par = 'proprio') {
  const e = String(emoji || '').trim();
  if (!EMOJIS_UTILISATEUR.includes(e) && !EMOJIS_PERMIS.includes(e)) return { error: `réaction parmi : ${EMOJIS_UTILISATEUR.join(' ')}` };
  const l = Array.isArray(meta?.reactions) ? meta.reactions : [];
  if (l.some(r => r.e === e && r.par === par)) return { meta: retirerReaction(meta, e, par), pose: false };
  if (l.length >= REACTIONS_MAX) return { error: `${REACTIONS_MAX} réactions au plus sur un message` };
  return { meta: poserReaction(meta, e, par), pose: true };
}

/** Outil reagir : Jacquard pose (ou retire) une réaction sur le dernier message de l’utilisateur de SON fil. */
export function reagir(db, th, { emoji, retirer = false } = {}) {
  const e = String(emoji || '').trim();
  if (!EMOJIS_PERMIS.includes(e)) return { code: 400, error: `réaction parmi : ${EMOJIS_PERMIS.join(' ')}` };
  const m = th && db.raw.prepare(`SELECT id, meta FROM messages WHERE thread_id = ? AND role = 'user' AND author = 'proprio' ORDER BY id DESC LIMIT 1`).get(th);
  if (!m) return { code: 404, error: 'aucun message de l’utilisateur dans ton fil' };
  let meta = {}; try { meta = JSON.parse(m.meta || '{}') || {}; } catch {}
  const nv = retirer ? retirerReaction(meta, e) : poserReaction(meta, e);
  if ((nv.reactions || []).length > 4) return { code: 400, error: 'quatre réactions au plus sur un message' };
  db.raw.prepare(`UPDATE messages SET meta = ? WHERE id = ?`).run(JSON.stringify(nv), m.id);
  return { code: 200, ok: true, message: m.id, id: m.id };
}
