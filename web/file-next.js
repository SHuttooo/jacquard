// File de déploiement de next (03/12, server/file-next.mjs) dans Réglages › Évolution : lots dans l'ordre (titre, branche,
// fil, état, accord), qui a la main et jusqu'à quand ; bouton « Retirer » sur un lot qui attend encore.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function api(path, opts = {}) {
  const r = await fetch(path, { credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, ...opts, body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status });
  return j;
}
const ETAT = { en_attente: 'en attente', en_cours: 'en cours de mise en service', a_reverifier: 'recalé, tests relancés', en_service: 'en service', echec: 'échec', retire: 'retiré' };
const heure = s => String(s || '').slice(0, 16).replace('T', ' ');
const lienFil = l => (l.projet && l.fil ? `#/p/${encodeURIComponent(l.projet)}/t/${encodeURIComponent(l.fil)}` : null);
const nomFil = (id, titre) => (titre ? `${titre}` : `fil ${String(id || '').slice(0, 8)}`);
const accord = a => (a?.requis ? `accord ${a.type || 'requis'}${a.obtenu ? ` obtenu (${a.obtenu})` : ' attendu'}` : 'sans accord');

function ligne(l, { tour = null, retirable = false } = {}) {
  const h = lienFil(l);
  return `<div class="reg-row file-next-lot" data-lot="${esc(l.id)}" data-etat="${esc(l.etat)}" style="align-items:flex-start"><span>
    <span class="lbl">${esc(l.position)}. ${esc(l.titre)}${tour ? ' · a la main' : ''}</span>
    <div class="sub"><code>${esc(l.branche)}</code> · ${h ? `<a href="${esc(h)}">${esc(nomFil(l.fil, l.fil_titre))}</a>` : esc(nomFil(l.fil, l.fil_titre))} · ${esc(ETAT[l.etat] || l.etat)} · ${esc(accord(l.accord))}${l.tache ? ` · tâche ${esc(l.tache)}` : ''}</div>
    ${l.note ? `<div class="sub">${esc(l.note)}</div>` : ''}
  </span>${retirable ? `<button class="btn sm ghost" data-fn-retirer="${esc(l.id)}">Retirer</button>` : ''}</div>`;
}

export async function regFileNext(el, { toast = t => console.log(t) } = {}) {
  if (!el) return;
  let f;
  try { f = await api('/api/file-next'); } catch (err) { el.innerHTML = `<h4>File de déploiement</h4><p class="muted">Indisponible : ${esc(err.message)}</p>`; return; }
  const v = f.verrou && f.verrou.vivant ? f.verrou : null;
  const t = f.tour;
  const qui = v ? `${esc(nomFil(v.fil, v.fil_titre))} a la main jusqu’à ${esc(heure(v.expire_le))}`
    : t ? `Tour de ${esc(nomFil(t.fil, t.fil_titre))} (main pas encore prise)` : 'Personne n’attend : file vide.';
  el.innerHTML = `<h4>File de déploiement</h4>
    <p class="muted" style="margin-top:-6px">Un seul fil met next en service à la fois, dans l’ordre ci-dessous ; le suivant est prévenu dans son fil.</p>
    <div class="reg-row"><span><span class="lbl">Tour</span><div class="sub">${qui}</div></span></div>
    ${(f.lots || []).map(l => ligne(l, { tour: t && t.lot === l.id, retirable: true })).join('') || ''}
    ${(f.finis || []).length ? `<details><summary class="muted">Derniers lots passés (${esc(f.finis.length)})</summary>${f.finis.slice(0, 10).map(l => ligne(l)).join('')}</details>` : ''}`;
  el.querySelectorAll('[data-fn-retirer]').forEach(bt => bt.onclick = async () => {
    if (!confirm('Retirer ce lot de la file ? Il ne sera pas mis en service ; le fil suivant est prévenu.')) return;
    try { await api(`/api/file-next/${bt.dataset.fnRetirer}/retirer`, { method: 'POST', body: {} }); toast('Lot retiré de la file'); } catch (err) { toast(err.message, 'bad'); }
    regFileNext(el, { toast });
  });
}
