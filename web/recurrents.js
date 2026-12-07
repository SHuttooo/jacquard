// Tâches récurrentes créées par un agent (point B, 03/12, server/recurrents.mjs) : Réglages › Routines, sous les routines.
// l’utilisateur voit chaque tâche (projet, rythme, prochaine échéance, dernier résultat, qui l'a créée), la désactive ou la supprime.
export async function renderRecurrents(el, { api, esc, toast, actionReglage }) {
  if (!el) return;
  let list = [];
  try { list = await api('/api/recurrents'); } catch (e) { el.innerHTML = `<p class="muted">Tâches récurrentes indisponibles : ${esc(e.message)}</p>`; return; }
  el.innerHTML = `<h4>Tâches récurrentes créées par les agents</h4>${list.map(r => `<div class="reg-row"><span><span class="lbl">${esc(r.titre)}</span>`
    + `<div class="sub">${esc(r.projet)} · ${esc(r.quand)}${r.active ? ` · prochaine : ${esc(r.prochaine_paris)}` : ' · désactivée'}${r.role_createur ? ` · créée par ${esc(r.role_createur)}` : ''}</div>`
    + `<div class="sub">${esc(r.consigne.slice(0, 200))}</div>`
    + (r.dernier_resultat ? `<div class="sub">Dernière : ${esc(String(r.derniere_execution || '').slice(0, 16).replace('T', ' '))} — ${esc(r.dernier_resultat.slice(0, 200))}</div>` : '')
    + `</span><span style="display:flex;gap:6px"><button class="btn sm" data-rec-actif="${r.id}" data-val="${r.active ? 0 : 1}">${r.active ? 'Désactiver' : 'Réactiver'}</button>`
    + `<button class="btn sm" data-rec-suppr="${r.id}">Supprimer</button></span></div>`).join('') || '<p class="muted">Aucune tâche récurrente.</p>'}`
    + `<p class="muted">Programmées par les agents (outil programmer_recurrent), 20 par projet au plus, 1 h minimum. Dans leurs fils, aucun envoi ni action vers l’extérieur n’est permis.</p>`;
  el.querySelectorAll('[data-rec-actif]').forEach(b => b.onclick = () => actionReglage(b, async () => {
    await api(`/api/recurrents/${b.dataset.recActif}`, { method: 'PUT', body: { active: b.dataset.val === '1' } });
    toast(b.dataset.val === '1' ? 'Tâche récurrente réactivée' : 'Tâche récurrente désactivée'); renderRecurrents(el, { api, esc, toast, actionReglage });
  }));
  el.querySelectorAll('[data-rec-suppr]').forEach(b => b.onclick = () => actionReglage(b, async () => {
    if (!confirm('Supprimer cette tâche récurrente ? Elle ne sera plus relancée.')) return;
    await api(`/api/recurrents/${b.dataset.recSuppr}`, { method: 'DELETE' });
    toast('Tâche récurrente supprimée'); renderRecurrents(el, { api, esc, toast, actionReglage });
  }));
}
