// Page « Images » : générer une image avec tes abonnements (Gemini « Nano Banana » via Antigravity, ChatGPT via Codex)
// et parcourir la bibliothèque. Aucune API payante : le serveur passe par les CLI connectés à tes comptes.
const quand = iso => new Date(iso).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const duree = ms => ms == null ? '' : ms < 60e3 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60e3)} min ${Math.round((ms % 60e3) / 1000)} s`;

export async function renderImages(v, { api, esc, toast, confirmer = async t => confirm(t), focus = null }) {
  const E = { reglages: null, liste: [], four: [], choix: localStorage.getItem('imgFour') || 'auto', refs: [], q: '', favoris: false, prompt: '' };
  try { E.prompt = sessionStorage.getItem('imgPrompt') || ''; } catch {}

  async function charger() {
    const [l, f] = await Promise.all([
      api(`/api/images?limite=120${E.q ? `&q=${encodeURIComponent(E.q)}` : ''}${E.favoris ? '&favoris=1' : ''}`),
      E.four.length ? Promise.resolve({ fournisseurs: E.four, dossier: E.dossier }) : api('/api/images/fournisseurs'),
    ]);
    E.liste = l.images; E.four = f.fournisseurs; E.dossier = f.dossier;
    if (!E.reglages) { try { E.reglages = await api('/api/images/reglages'); } catch { E.reglages = null; } }
  }
  try { await charger(); } catch (e) { v.innerHTML = `<div class="pane"><h2>Images</h2><div class="card"><div class="card-s">${esc(e.message)}</div></div></div>`; return; }

  const nomF = id => ({ auto: 'Auto', antigravity: 'Gemini', codex: 'ChatGPT' })[id] || id;
  function carte(i) {
    const vis = i.statut === 'pret' ? `<img src="${i.url}" alt="${esc(i.prompt.slice(0, 80))}" loading="lazy" data-ouvrir="${i.id}">`
      : i.statut === 'en_cours' ? `<div class="img-attente"><span class="pulse"></span><span>${esc(nomF(i.fournisseur))} dessine…</span><small>30 s à quelques minutes</small></div>`
      : `<div class="img-echec" title="${esc(i.erreur || '')}"><b>Échec</b><small>${esc(String(i.erreur || '').slice(0, 220))}</small></div>`;
    return `<figure class="img-carte${E.refs.includes(i.id) ? ' ref' : ''}" data-id="${i.id}">
      <div class="img-vis">${vis}</div>
      <figcaption><p title="${esc(i.prompt)}">${esc(i.prompt.slice(0, 140))}${i.prompt.length > 140 ? '…' : ''}</p>
        <div class="img-meta"><span>${esc(i.fournisseur_nom || '')}</span><span>${quand(i.cree_le)}${i.duree_ms ? ' · ' + duree(i.duree_ms) : ''}</span></div>
        <div class="img-act">
          <button class="chip${i.favori ? ' on' : ''}" data-fav="${i.id}" title="Favori">${i.favori ? '★' : '☆'}</button>
          ${i.statut === 'pret' ? `<button class="chip" data-ref="${i.id}" title="Utiliser comme référence pour une variante ou une retouche">${E.refs.includes(i.id) ? 'Référence ✓' : 'Retoucher'}</button><a class="chip" href="${i.url}?telecharger=1" title="Télécharger">↓</a>` : ''}
          <button class="chip" data-reprompt="${i.id}" title="Reprendre cette description">Réutiliser</button>
          <button class="chip" data-retirer="${i.id}" title="Retirer de la bibliothèque (le fichier reste sur le NAS)">Retirer</button>
        </div></figcaption></figure>`;
  }

  function dessiner() {
    const fo = E.four;
    const seg = [['auto', 'Auto', fo.some(f => f.ok), 'Gemini d’abord, ChatGPT en secours'], ...fo.map(f => [f.id === 'antigravity' ? 'gemini' : 'chatgpt', f.id === 'antigravity' ? 'Gemini' : 'ChatGPT', f.ok, `${f.nom} : ${f.detail}`])];
    if (!seg.find(s => s[0] === E.choix && s[2])) E.choix = 'auto';
    v.innerHTML = `<div class="pane img-page">
      <div class="img-tete"><h2>Images</h2><span class="muted">Avec tes abonnements seulement · rangées dans ${esc(String(E.dossier || '').replace(/\\/g, '/').split('/').slice(-3).join('/'))}</span>
        ${E.reglages ? `<label class="muted img-reglage" title="Images que les agents d’un même projet peuvent demander par heure. 0 = aucun plafond : seule la vraie limite de ton abonnement compte.">Plafond des agents <input type="number" id="img-limite" min="0" max="1000" step="1" value="${E.reglages.limite_horaire_agents}" style="width:5em"> / h (0 = aucun)</label>` : ''}</div>
      <form class="img-gen" id="img-gen">
        <textarea id="img-prompt" rows="3" placeholder="Décris l’image : sujet, style, cadrage, format (carré, 16:9…), texte éventuel">${esc(E.prompt)}</textarea>
        <div class="img-gen-bas">
          <div class="seg">${seg.map(([k, n, ok, t]) => `<button type="button" class="${E.choix === k ? 'on' : ''}" data-four="${k}" ${ok ? '' : 'disabled'} title="${esc(t)}">${n}</button>`).join('')}</div>
          ${E.refs.length ? `<span class="img-refs">${E.refs.map(id => `<span class="chip on" data-ref="${id}" title="Retirer cette référence">réf. ${esc(id.slice(-4))} ✕</span>`).join('')}</span>` : ''}
          <button class="btn primary" type="submit">Générer</button>
        </div>
        ${fo.filter(f => !f.ok).map(f => `<div class="muted img-indispo">${esc(f.nom)} : ${esc(f.detail)}</div>`).join('')}
      </form>
      <div class="img-filtres"><input type="search" id="img-q" placeholder="Chercher dans les descriptions" value="${esc(E.q)}"><button class="chip${E.favoris ? ' on' : ''}" data-favoris>★ Favoris</button><span class="muted">${E.liste.length} image${E.liste.length > 1 ? 's' : ''}</span></div>
      <div class="img-grille" id="img-grille">${E.liste.map(carte).join('') || '<div class="muted">Aucune image pour l’instant. Décris-en une au-dessus, ou demande à Jacquard dans un fil (« génère une image de… »).</div>'}</div>
    </div>`;
    brancher();
  }

  function brancher() {
    const lim = v.querySelector('#img-limite');
    if (lim) lim.onchange = async () => { try { E.reglages = await api('/api/images/reglages', { method: 'POST', body: { limite_horaire_agents: Number(lim.value) || 0 } }); lim.value = E.reglages.limite_horaire_agents; toast(E.reglages.limite_horaire_agents ? `Plafond des agents : ${E.reglages.limite_horaire_agents} images par heure` : 'Aucun plafond maison : seule la limite de ton abonnement compte'); } catch (err) { toast(err.message, 'bad'); } };
    const ta = v.querySelector('#img-prompt');
    ta.oninput = () => { E.prompt = ta.value; try { sessionStorage.setItem('imgPrompt', ta.value); } catch {} };
    ta.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); v.querySelector('#img-gen').requestSubmit(); } };
    v.querySelectorAll('[data-four]').forEach(b => b.onclick = () => { E.choix = b.dataset.four; localStorage.setItem('imgFour', E.choix); v.querySelectorAll('[data-four]').forEach(x => x.classList.toggle('on', x === b)); });
    v.querySelector('#img-gen').onsubmit = async e => {
      e.preventDefault();
      const prompt = ta.value.trim(); if (!prompt) return ta.focus();
      try {
        const r = await api('/api/images', { method: 'POST', body: { prompt, fournisseur: E.choix, references: E.refs, parent_id: E.refs[0] || null } });
        E.liste.unshift(r.image); E.refs = []; E.prompt = ''; try { sessionStorage.removeItem('imgPrompt'); } catch {}
        dessiner(); toast('Génération lancée : l’image arrive ici dès qu’elle est prête');
      } catch (err) { toast(err.message, 'bad'); }
    };
    let tq; v.querySelector('#img-q').oninput = e => { clearTimeout(tq); tq = setTimeout(async () => { E.q = e.target.value.trim(); await charger(); dessiner(); v.querySelector('#img-q').focus(); }, 300); };
    v.querySelector('[data-favoris]').onclick = async () => { E.favoris = !E.favoris; await charger(); dessiner(); };
    v.querySelectorAll('[data-fav]').forEach(b => b.onclick = async () => { const i = E.liste.find(x => x.id === b.dataset.fav); try { Object.assign(i, await api(`/api/images/${i.id}`, { method: 'PATCH', body: { favori: !i.favori } })); dessiner(); } catch (err) { toast(err.message, 'bad'); } });
    v.querySelectorAll('[data-ref]').forEach(b => b.onclick = () => { const id = b.dataset.ref; E.refs = E.refs.includes(id) ? E.refs.filter(x => x !== id) : [...E.refs, id].slice(-4); dessiner(); if (E.refs.includes(id)) { const t = v.querySelector('#img-prompt'); t.focus(); t.scrollIntoView({ block: 'center' }); } });
    v.querySelectorAll('[data-reprompt]').forEach(b => b.onclick = () => { const i = E.liste.find(x => x.id === b.dataset.reprompt); E.prompt = i.prompt; dessiner(); v.querySelector('#img-prompt').focus(); });
    v.querySelectorAll('[data-retirer]').forEach(b => b.onclick = async () => {
      if (!await confirmer('Retirer cette image de la bibliothèque ? Le fichier reste dans le dossier images du NAS.')) return;
      try { await api(`/api/images/${b.dataset.retirer}`, { method: 'PATCH', body: { masque: true } }); E.liste = E.liste.filter(x => x.id !== b.dataset.retirer); dessiner(); } catch (err) { toast(err.message, 'bad'); }
    });
    v.querySelectorAll('[data-ouvrir]').forEach(im => im.onclick = () => ouvrir(im.dataset.ouvrir));
  }

  // Grand format : image entière, description complète, actions.
  function ouvrir(id) {
    const i = E.liste.find(x => x.id === id);
    if (!i || i.statut !== 'pret') return;
    const o = document.createElement('div');
    o.className = 'img-boite';
    o.innerHTML = `<div class="img-boite-in"><img src="${i.url}" alt=""><div class="img-boite-txt"><p>${esc(i.prompt)}</p>
      <div class="img-meta"><span>${esc(i.fournisseur_nom || '')}</span><span>${quand(i.cree_le)}</span>${i.references?.length ? `<span>${i.references.length} référence(s)</span>` : ''}</div>
      <div class="img-act"><a class="btn sm" href="${i.url}?telecharger=1">Télécharger</a><button class="btn sm" data-b-ref>Retoucher</button><button class="btn sm" data-b-fermer>Fermer</button></div></div></div>`;
    const fermer = () => { o.remove(); document.removeEventListener('keydown', esc_); if (location.hash !== '#/images') history.replaceState(history.state, '', '#/images'); };
    const esc_ = e => { if (e.key === 'Escape') fermer(); };
    o.onclick = e => { if (e.target === o || e.target.closest('[data-b-fermer]')) fermer(); };
    o.querySelector('[data-b-ref]').onclick = () => { fermer(); if (!E.refs.includes(id)) E.refs.push(id); dessiner(); v.querySelector('#img-prompt').focus(); };
    document.addEventListener('keydown', esc_);
    document.body.appendChild(o);
  }

  // Mises à jour en direct (fin de génération, image demandée par un agent) tant que la page est affichée.
  const surImage = e => {
    if (!v.querySelector('#img-grille')) return window.removeEventListener('jacquard-image', surImage);
    const im = e.detail; if (!im || im.masque) return;
    const k = E.liste.findIndex(x => x.id === im.id);
    if (k >= 0) E.liste[k] = im; else E.liste.unshift(im);
    const el = v.querySelector(`.img-carte[data-id="${im.id}"]`);
    // Seule la carte change : le texte en cours de saisie et le défilement ne bougent pas.
    if (el) { const t = document.createElement('div'); t.innerHTML = carte(im); el.replaceWith(t.firstElementChild); brancher(); }
    else dessiner();
    if (im.statut === 'echec') toast(`Image non générée : ${String(im.erreur || '').slice(0, 140)}`, 'bad');
  };
  window.addEventListener('jacquard-image', surImage);

  dessiner();
  // À l'ouverture : tout en haut, sur les images les plus récentes (13/12).
  try { v.scrollTop = 0; (v.closest('.main, main') || document.scrollingElement)?.scrollTo?.(0, 0); } catch {}
  if (focus) {
    if (!E.liste.find(x => x.id === focus)) { try { const r = await api(`/api/images?limite=200`); E.liste = r.images; dessiner(); } catch {} }
    ouvrir(focus);
  }
}
