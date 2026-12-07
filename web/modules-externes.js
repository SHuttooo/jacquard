// Module externe en plein cadre (#/module/<id>, 01/12) : une application à côté de Jacquard (config/modules-externes.yaml,
// souvent un conteneur jacquard-lab-* du NAS) affichée dans un cadre, avec « Ouvrir dans un onglet » toujours visible.
// Le cadre peut être refusé : page Jacquard en https et module en http (contenu mixte, bloqué par le navigateur), ou site
// qui interdit d'être intégré (X-Frame-Options / CSP frame-ancestors). Dans ces cas : un message clair et le bouton,
// jamais d'erreur.

export async function renderModuleExterne(v, { api, esc, ic = () => '', id }) {
  v.innerHTML = '<div class="pane"><p class="muted">Chargement du module…</p></div>';
  let r = null;
  try { r = await api('/api/modules-externes'); } catch (e) { v.innerHTML = `<div class="pane"><p>Liste des modules illisible : ${esc(e.message)}</p></div>`; return; }
  const m = (r?.modules || []).find(x => x.id === id);
  if (!m) {
    v.innerHTML = `<div class="pane"><h2>Module introuvable</h2><p class="muted">Aucun module « ${esc(id || '')} » dans config/modules-externes.yaml.</p>${(r?.erreurs || []).length ? `<p class="muted">Entrées écartées : ${r.erreurs.map(esc).join(' ; ')}</p>` : ''}</div>`;
    return;
  }
  const mixte = location.protocol === 'https:' && m.url.startsWith('http:');
  v.innerHTML = `<div class="mx">
    <div class="mx-barre">${ic(m.icone)}<b class="mx-nom">${esc(m.nom)}</b><span class="mx-desc muted">${esc(m.description || m.url)}</span>
      <a class="btn sm mx-onglet" href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">Ouvrir dans un onglet</a></div>
    <p class="mx-msg" ${mixte ? '' : 'hidden'}>${mixte
      ? `Ce module est en http alors que Jacquard est ouvert en https : le navigateur refuse de l’afficher ici. Ouvre-le dans un onglet.`
      : ''}</p>
    ${mixte ? '' : `<iframe class="mx-cadre" src="${esc(m.url)}" title="${esc(m.nom)}" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"></iframe>
    <p class="mx-aide muted">Rien ne s’affiche ? Ce site refuse peut-être d’être intégré dans une autre page : ouvre-le dans un onglet.</p>`}
  </div>`;
  const f = v.querySelector('.mx-cadre'); if (!f) return;
  // Pas de « load » au bout de 12 s : module injoignable ou cadre bloqué.
  let charge = false;
  f.addEventListener('load', () => { charge = true; }, { once: true });
  setTimeout(() => {
    if (charge || !f.isConnected) return;
    const msg = v.querySelector('.mx-msg');
    if (msg) { msg.hidden = false; msg.textContent = `Le module ne répond pas ici (${m.url}) : le conteneur est peut-être arrêté, ou le site refuse d’être affiché dans Jacquard. Essaie « Ouvrir dans un onglet ».`; }
  }, 12000);
}
