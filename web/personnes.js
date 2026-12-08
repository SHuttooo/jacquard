// Annuaire (#/personnes, #60, 30/11) : liste des personnes à gauche, fiche à droite (identifiants, projets liés, notes,
// historique des échanges tiré de la messagerie unifiée). Fusions PROPOSÉES (même nom, même identifiant donné à deux
// fiches…) : jamais faites sans le clic de l’utilisateur. Fiches privées (N3) masquées sans « Voir le privé ».
// Liens : #/personnes/<id> (une fiche), #/personnes/de/<réseau>/<id>/<nom> (l'expéditeur d'un message, depuis la messagerie).
// Tout texte venu d'un message est échappé (esc) : affiché en texte brut, aucun lien ni image.
const E = { q: '', voirPrive: false, liste: null, types: {}, nbSugg: 0, ouverte: null, vue: 'fiche' };
const quand = iso => iso ? new Date(iso).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { dateStyle: 'medium', timeStyle: 'short' }) : '';
const court = iso => iso ? new Date(iso).toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short', year: 'numeric' }) : '';

function style() {
  if (document.getElementById('pe-style')) return;
  const s = document.createElement('style'); s.id = 'pe-style';
  s.textContent = `.pe-ids{display:flex;flex-direction:column;gap:4px;margin:8px 0}
.pe-id{display:flex;gap:8px;align-items:center;font-size:13px}.pe-id .ac-etq{min-width:86px;text-align:center}
.pe-id .pe-faible{color:var(--muted)}.pe-id button{margin-left:auto}
.pe-bloc{margin:14px 0}.pe-bloc h4{margin:0 0 6px}
.pe-notes{width:100%;min-height:70px;box-sizing:border-box}
.pe-projets{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.pe-msg{border-bottom:1px solid var(--border);padding:6px 0;font-size:13px}.pe-msg .muted{font-size:12px}
.pe-msg.pe-moi{padding-left:18px}
.pe-sugg{border:1px solid var(--border);border-radius:var(--r-sm,6px);padding:8px 10px;margin:8px 0}
.pe-sugg .ms-b-act{margin-top:6px}
.pe-form{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.pe-form input{flex:1 1 160px}`;
  document.head.append(s);
}

export async function renderPersonnes(v, { api, esc, toast, confirmer = async t => confirm(t), focus = null, projets = [] }) {
  style();
  const nomProjet = id => projets.find(p => p.id === id)?.name || id;
  v.innerHTML = `<div class="ac-page pe-page${focus ? ' ac-ouvert' : ''}">
    <section class="ac-col-liste">
      <div class="ac-tete"><h2>Personnes</h2><span class="muted" id="pe-compte"></span></div>
      <form class="ac-filtres" id="pe-form" role="search"><input type="search" id="pe-q" placeholder="Nom, mail, numéro…" value="${esc(E.q)}" autocomplete="off" enterkeyhint="search"></form>
      <div class="ac-sources" id="pe-filtres"></div>
      <div class="ac-liste" id="pe-liste"><div class="muted ac-vide">Chargement…</div></div>
    </section>
    <section class="ac-col-fil" id="pe-fiche"></section>
  </div>`;
  const $ = s => v.querySelector(s);

  async function charger() {
    try { const d = await api(`/api/personnes?${new URLSearchParams({ ...(E.q ? { q: E.q } : {}), ...(E.voirPrive ? { voir_prive: '1' } : {}) })}`); E.liste = d.personnes; E.types = d.types || {}; E.nbSugg = d.suggestions || 0; }
    catch (e) { E.liste = []; $('#pe-liste').innerHTML = `<div class="card ac-vide"><div class="card-s">${esc(e.message)}</div></div>`; return false; }
    return true;
  }
  function dessinerListe() {
    $('#pe-compte').textContent = `${E.liste.length} personne${E.liste.length > 1 ? 's' : ''}`;
    $('#pe-filtres').innerHTML = `<button class="chip${E.vue === 'suggestions' ? ' on' : ''}" data-pe-sugg title="Fiches qui sont peut-être la même personne : à fusionner (ou pas) par toi">Doublons possibles <span class="n">${E.nbSugg}</span></button>
      <button class="chip ac-prive${E.voirPrive ? ' on' : ''}" data-pe-prive title="Les fiches privées (N3) sont masquées ; les afficher est noté dans le journal">${E.voirPrive ? 'Privé affiché' : 'Voir le privé'}</button>
      <button class="chip" data-pe-nouvelle>Nouvelle fiche</button>`;
    $('#pe-liste').innerHTML = E.liste.map(p => `<a class="ac-ligne${E.ouverte?.personne?.id === p.id ? ' on' : ''}" href="#/personnes/${p.id}" data-pe="${p.id}">
      <div class="ac-l1"><span class="ac-titre">${esc(p.nom)}</span><span class="ac-date" title="${esc(quand(p.dernier))}">${court(p.dernier)}</span></div>
      <div class="ac-l2">${p.reseaux.map(r => `<span class="bx-reseau">${esc(r)}</span>`).join(' ')}${p.messages ? `<span class="ac-etq">${p.messages} message${p.messages > 1 ? 's' : ''}</span>` : ''}${p.prive ? '<span class="ac-etq bx-n3">privé</span>' : ''}${p.projets.length ? `<span class="ac-etq">${p.projets.length} projet${p.projets.length > 1 ? 's' : ''}</span>` : ''}</div>
      <div class="ac-extrait">${esc(p.identifiants.filter(i => i.fort).slice(0, 3).map(i => i.affichage).join(' · '))}</div></a>`).join('')
      || `<div class="ac-vide"><p>${E.q ? 'Personne ne correspond.' : 'Aucune personne pour l’instant.'}</p><p class="muted">Les fiches se créent toutes seules à partir des messages de la messagerie (même adresse ou même numéro = même personne).</p></div>`;
  }

  // ---------- Fiche ----------
  async function ouvrir(id) {
    v.querySelector('.ac-page').classList.add('ac-ouvert');
    E.vue = 'fiche';
    try { E.ouverte = await api(`/api/personnes/${id}${E.voirPrive ? '?voir_prive=1' : ''}`); } catch (e) { E.ouverte = { erreur: e.message }; }
    dessinerFiche(); dessinerListe();
  }
  function dessinerFiche() {
    const el = $('#pe-fiche'), o = E.ouverte;
    if (E.vue === 'suggestions') return;
    if (!o) { el.innerHTML = `<div class="ac-accueil"><p>Choisis une personne à gauche.</p><p class="muted">Une fiche par personne : adresses, numéros, pseudos, projets liés, et tout l’historique des échanges de la messagerie. Rangé sur le NAS avec la boîte (jamais dans Suivi), invisible pour les agents.</p></div>`; return; }
    if (o.erreur) { el.innerHTML = `<div class="ac-accueil"><p>${esc(o.erreur)}</p></div>`; return; }
    const p = o.personne;
    if (p.prive_masque) { el.innerHTML = `<div class="ac-fil-tete"><button class="btn ac-retour" data-pe-retour>Liste</button><div class="ac-fil-titre"><h3>[personne privée]</h3></div></div><div class="ms-alerte"><span>Fiche privée (N3) : contenu masqué.</span><button class="btn" data-pe-prive>Voir le privé</button></div>`; return; }
    el.innerHTML = `<div class="ac-fil-tete"><button class="btn ac-retour" data-pe-retour>Liste</button><div class="ac-fil-titre"><h3 id="pe-nom">${esc(p.nom)}</h3>
        <div class="muted">${p.messages} message${p.messages > 1 ? 's' : ''} reçu${p.messages > 1 ? 's' : ''} · ${p.conversations} conversation${p.conversations > 1 ? 's' : ''}${p.premier ? ` · depuis le ${esc(court(p.premier))}` : ''}</div></div></div>
      <div class="bx-actions"><button class="btn" data-pe-renommer>Renommer</button>
        <select id="pe-niveau" title="Niveau de la fiche (N3 = privée, masquée sans « Voir le privé »)"><option value="">Niveau auto (${esc(p.niveau)})</option>${['N1', 'N2', 'N3'].map(n => `<option ${p.niveau_pose === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      ${o.suggestions.length ? `<div class="ms-alerte"><span>Peut-être la même personne que ${o.suggestions.map(s => `<a href="#/personnes/${s.autre}">${esc(s.nom)}</a> (${esc(s.raison)})`).join(', ')}.</span><button class="btn" data-pe-sugg>Voir les doublons</button></div>` : ''}
      <div class="pe-bloc"><h4>Identifiants</h4><div class="pe-ids">${p.identifiants.map(i => `<div class="pe-id"><span class="ac-etq">${esc(i.type_nom)}</span><span class="${i.fort ? '' : 'pe-faible'}" title="${i.fort ? 'identifiant sûr : le même = la même personne' : 'nom affiché seulement : ne relie que ce réseau'}">${esc(i.affichage)}</span>${i.source === 'manuel' ? '<span class="muted">(ajouté par toi)</span>' : ''}<button class="btn sm" data-pe-retirer-id="${i.id}" title="Retirer cet identifiant de la fiche">Retirer</button></div>`).join('') || '<span class="muted">Aucun.</span>'}</div>
        <form class="pe-form" id="pe-ajout-id"><select id="pe-id-type">${Object.entries(E.types).map(([k, n]) => `<option value="${esc(k)}">${esc(n)}</option>`).join('')}</select><input id="pe-id-valeur" placeholder="adresse, numéro, pseudo…" autocomplete="off"><button class="btn">Ajouter</button></form></div>
      <div class="pe-bloc"><h4>Projets liés</h4><div class="pe-projets">${p.projets.map(id => `<span class="chip">${esc(nomProjet(id))} <button type="button" class="bx-pj-dl" data-pe-retirer-projet="${esc(id)}" title="Délier">×</button></span>`).join('') || '<span class="muted">Aucun.</span>'}
        <select id="pe-projet"><option value="">Lier un projet…</option>${projets.filter(x => !p.projets.includes(x.id)).map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></div></div>
      <div class="pe-bloc"><h4>Notes</h4><textarea class="pe-notes" id="pe-notes" placeholder="Qui c’est, comment vous vous connaissez… (jamais de mot de passe ici)">${esc(p.notes || '')}</textarea><div class="ms-b-act"><button class="btn" data-pe-notes>Enregistrer les notes</button></div></div>
      <div class="pe-bloc"><h4>Conversations</h4>${o.conversations.map(c => `<div class="pe-msg"><a href="#/messagerie/c/${esc(c.conv)}">${esc(c.titre)}</a> <span class="muted">${esc(c.reseau_nom)} · ${esc(c.compte)} · ${c.d_elle} de ${esc(p.nom)} sur ${c.nb} · ${esc(court(c.dernier))}</span></div>`).join('') || '<p class="muted">Aucune conversation dans la messagerie.</p>'}</div>
      <div class="pe-bloc"><h4>Derniers échanges</h4>${o.messages.map(m => `<div class="pe-msg${m.moi ? ' pe-moi' : ''}"><div class="muted"><b>${esc(m.de || '')}</b> · ${esc(m.reseau_nom)} · <a href="#/messagerie/c/${esc(m.conv)}">${esc(m.conversation || '')}</a> · ${esc(quand(m.date))}</div><div>${esc(m.extrait)}</div></div>`).join('') || '<p class="muted">Aucun message.</p>'}</div>`;
  }

  // ---------- Doublons possibles (fusion par l’utilisateur) ----------
  async function dessinerSuggestions() {
    E.vue = 'suggestions'; v.querySelector('.ac-page').classList.add('ac-ouvert');
    const el = $('#pe-fiche');
    let l = [];
    try { l = (await api(`/api/personnes/suggestions${E.voirPrive ? '?voir_prive=1' : ''}`)).suggestions; } catch (e) { el.innerHTML = `<p>${esc(e.message)}</p>`; return; }
    const carte = p => `<b>${esc(p.nom)}</b> <span class="muted">${esc(p.identifiants.filter(i => i.fort).map(i => i.affichage).join(' · ') || 'nom seulement')} · ${p.messages} message(s)</span>`;
    el.innerHTML = `<div class="ac-fil-tete"><button class="btn ac-retour" data-pe-retour>Liste</button><div class="ac-fil-titre"><h3>Doublons possibles</h3><div class="muted">Rien n’est fusionné sans toi. « Fusionner » garde la première fiche et y ramène tout (identifiants, messages, notes, projets).</div></div></div>
      ${l.map(s => `<div class="pe-sugg" data-pe-a="${s.a.id}" data-pe-b="${s.b.id}"><div>${carte(s.a)}</div><div>${carte(s.b)}</div><div class="muted">Raison : ${esc(s.raison)}</div>
        <div class="ms-b-act"><button class="btn primary" data-pe-fusion="ab">Fusionner dans « ${esc(s.a.nom)} »</button><button class="btn" data-pe-fusion="ba">Fusionner dans « ${esc(s.b.nom)} »</button><button class="btn" data-pe-ecarter>Ce ne sont pas les mêmes</button></div></div>`).join('') || '<p class="muted">Aucun doublon possible.</p>'}`;
    dessinerListe();
  }

  // ---------- Gestes ----------
  const patch = async body => { await api(`/api/personnes/${E.ouverte.personne.id}`, { method: 'PATCH', body }); };
  v.onclick = async e => {
    const t = e.target.closest('[data-pe],[data-pe-sugg],[data-pe-prive],[data-pe-nouvelle],[data-pe-retour],[data-pe-renommer],[data-pe-retirer-id],[data-pe-retirer-projet],[data-pe-notes],[data-pe-fusion],[data-pe-ecarter]');
    if (!t) return;
    try {
      if (t.hasAttribute('data-pe')) { e.preventDefault(); history.replaceState(history.state, '', `#/personnes/${t.dataset.pe}`); await ouvrir(t.dataset.pe); return; }
      if (t.hasAttribute('data-pe-sugg')) { history.replaceState(history.state, '', '#/personnes'); await dessinerSuggestions(); return; }
      if (t.hasAttribute('data-pe-prive')) { if (!E.voirPrive && !(await confirmer('Afficher les fiches privées (N3) ? C’est noté dans le journal.'))) return; E.voirPrive = !E.voirPrive; await charger(); dessinerListe(); if (E.ouverte?.personne) await ouvrir(E.ouverte.personne.id); return; }
      if (t.hasAttribute('data-pe-retour')) { E.ouverte = null; E.vue = 'fiche'; v.querySelector('.ac-page').classList.remove('ac-ouvert'); history.replaceState(history.state, '', '#/personnes'); dessinerFiche(); dessinerListe(); return; }
      if (t.hasAttribute('data-pe-nouvelle')) {
        const nom = (prompt('Nom de la personne') || '').trim(); if (!nom) return;
        const r = await api('/api/personnes', { method: 'POST', body: { nom } }); await charger(); await ouvrir(r.id); return;
      }
      if (t.hasAttribute('data-pe-renommer')) { const nom = (prompt('Nouveau nom', E.ouverte.personne.nom) || '').trim(); if (!nom) return; await patch({ nom }); await charger(); await ouvrir(E.ouverte.personne.id); return; }
      if (t.hasAttribute('data-pe-retirer-id')) { if (!(await confirmer('Retirer cet identifiant de la fiche ? Les messages déjà rattachés restent sur la fiche.'))) return; await api(`/api/personnes/${E.ouverte.personne.id}/identifiants/${t.dataset.peRetirerId}`, { method: 'DELETE' }); await ouvrir(E.ouverte.personne.id); return; }
      if (t.hasAttribute('data-pe-retirer-projet')) { await patch({ projets: E.ouverte.personne.projets.filter(x => x !== t.dataset.peRetirerProjet) }); await ouvrir(E.ouverte.personne.id); return; }
      if (t.hasAttribute('data-pe-notes')) { await patch({ notes: $('#pe-notes').value }); toast('Notes enregistrées'); return; }
      if (t.hasAttribute('data-pe-fusion') || t.hasAttribute('data-pe-ecarter')) {
        const c = t.closest('[data-pe-a]'), a = Number(c.dataset.peA), b = Number(c.dataset.peB);
        if (t.hasAttribute('data-pe-ecarter')) { await api('/api/personnes/fusion/ecarter', { method: 'POST', body: { a, b } }); toast('Noté : ce ne sont pas les mêmes'); }
        else { const [garder, retirer] = t.dataset.peFusion === 'ab' ? [a, b] : [b, a]; if (!(await confirmer('Fusionner ces deux fiches ? Tout passe sur la fiche gardée.'))) return; await api('/api/personnes/fusion', { method: 'POST', body: { garder, retirer } }); toast('Fiches fusionnées'); }
        await charger(); await dessinerSuggestions(); return;
      }
    } catch (err) { toast(err.message, 'bad'); }
  };
  v.onchange = async e => {
    try {
      if (e.target.id === 'pe-niveau') { await patch({ niveau: e.target.value || null }); toast('Niveau enregistré'); await charger(); await ouvrir(E.ouverte.personne.id); }
      if (e.target.id === 'pe-projet' && e.target.value) { await patch({ projets: [...E.ouverte.personne.projets, e.target.value] }); await ouvrir(E.ouverte.personne.id); }
    } catch (err) { toast(err.message, 'bad'); }
  };
  v.onsubmit = async e => {
    e.preventDefault();
    if (e.target.id === 'pe-form') { E.q = $('#pe-q').value.trim(); await charger(); dessinerListe(); return; }
    if (e.target.id === 'pe-ajout-id') {
      try { await api(`/api/personnes/${E.ouverte.personne.id}/identifiants`, { method: 'POST', body: { type: $('#pe-id-type').value, valeur: $('#pe-id-valeur').value } }); toast('Identifiant ajouté'); }
      catch (err) { toast(err.message, 'bad'); }
      await charger(); await ouvrir(E.ouverte.personne.id);
    }
  };

  if (!(await charger())) return;
  dessinerListe();
  // Lien depuis un message : #/personnes/de/<réseau>/<id>/<nom>.
  if (focus && focus.startsWith('de/')) {
    const [, reseau, id, ...nom] = focus.split('/');
    try { const r = await api(`/api/personnes/de?${new URLSearchParams({ reseau: decodeURIComponent(reseau || ''), id: decodeURIComponent(id || ''), nom: decodeURIComponent(nom.join('/')) })}`); history.replaceState(history.state, '', `#/personnes/${r.id}`); await ouvrir(r.id); }
    catch (err) { E.ouverte = { erreur: err.message }; dessinerFiche(); }
    return;
  }
  if (focus === 'doublons') { await dessinerSuggestions(); return; }
  if (focus && /^\d+$/.test(focus)) { await ouvrir(focus); return; }
  E.ouverte = null; dessinerFiche();
}
