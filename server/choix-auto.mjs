// Filet des choix (07/12, panneau « T'attend » fluide) : un agent ne doit pas poser à l’utilisateur un choix A/B qu'il peut
// trancher (consigne « pas de question A/B »). S'il le fait quand même, la carte ne reste pas : après DELAI_MIN minutes
// sans réponse, le serveur retient l'option RECOMMANDÉE, ferme la carte et le note dans le fil. Jamais pour un choix
// irrémédiable (envoi, suppression, argent, noyau, mise en service : server/decision.mjs) : celui-là attend l’utilisateur.
// Le fil a déjà continué sur la recommandation (lot E) : rien n'est relancé ; si l’utilisateur veut autre chose, il l'écrit.
import { choixIrremediable } from './decision.mjs';

export const DELAI_CHOIX_MIN = 10;

/** Ce choix peut-il être tranché seul ? Rend { ok, raison }. Pur (tests). */
export function choixTranchable(choix = {}, { cree_le = null, maintenant = Date.now(), delaiMin = DELAI_CHOIX_MIN } = {}) {
  if (!choix || !Array.isArray(choix.options) || choix.options.length < 2) return { ok: false, raison: 'pas un choix' };
  if (choix.reponse) return { ok: false, raison: 'déjà répondu' };
  const reco = Number(choix.recommande) || 0;
  if (!reco || !choix.options[reco - 1]) return { ok: false, raison: 'pas de recommandation' };
  if (choix.attend || choix.attendre || choixIrremediable(choix)) return { ok: false, raison: 'irrémédiable : attend l’utilisateur' };
  const age = cree_le ? (maintenant - Date.parse(cree_le)) / 60000 : 0;
  if (!(age >= delaiMin)) return { ok: false, raison: 'trop récent' };
  return { ok: true, option: reco };
}

/**
 * Passe sur les cartes « choix » ouvertes et tranche celles qui peuvent l'être. db : base Jacquard ; demande : { fermer } ;
 * runner : { emit }. Rend la liste des cartes tranchées [{ id, message, option }].
 */
export function trancherChoixEnAttente({ db, demande, runner, maintenant = Date.now(), delaiMin = DELAI_CHOIX_MIN }) {
  const R = db.raw, faits = [];
  const ouvertes = R.prepare(`SELECT id, cle, thread_id, project_id, cree_le FROM demandes WHERE statut = 'ouverte' AND type = 'choix' AND cle LIKE 'choix:%'`).all();
  for (const d of ouvertes) {
    const mid = Number(String(d.cle).slice(6));
    const msg = R.prepare(`SELECT id, thread_id, meta FROM messages WHERE id = ?`).get(mid);
    if (!msg) continue;
    let meta = {}; try { meta = JSON.parse(msg.meta || '{}'); } catch { continue; }
    const v = choixTranchable(meta.choix, { cree_le: d.cree_le, maintenant, delaiMin });
    if (!v.ok) continue;
    const opt = meta.choix.options[v.option - 1];
    const reponse = `${v.option}. ${opt.titre} (recommandée, retenue d'office après ${delaiMin} min sans réponse)`;
    meta.choix.reponse = reponse; meta.choix.auto = true;
    R.prepare(`UPDATE messages SET meta = ? WHERE id = ?`).run(JSON.stringify(meta), msg.id);
    demande.fermer(d.cle, 'repondue', reponse, 'jacquard');
    const t = db.getThread(msg.thread_id);
    if (t) {
      const m = db.addMessage({ thread_id: t.id, role: 'evenement', author: 'jacquard', content: `⏱ Sans réponse en ${delaiMin} min : option ${v.option} « ${opt.titre} » retenue (la recommandée, réversible). L’utilisateur peut encore écrire autre chose dans ce fil.`, meta: { choix_auto: msg.id } });
      runner.emit({ type: 'message_maj', thread_id: t.id, project_id: t.project_id, id: msg.id });
      runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: m });
    }
    faits.push({ id: d.id, message: msg.id, option: v.option });
  }
  return faits;
}
