// Candidatures (#/candidatures, #125, 01/12) : liste à gauche (filtre par état, relances dues en tête), fiche à droite
// (entreprise, poste, date, état, lien, contact, notes, documents, relances). Données N2 dans Suivi (server/candidatures.mjs) :
// rien de secret, aucun montant. Relance due après N jours : un geste arrive dans « En attente de toi » ; Jacquard n'envoie
// jamais rien. « Préparer avec Jacquard » donne la consigne (skill et gabarit « candidature ») à coller dans un fil.
// Liens : #/candidatures/<id>, #/candidatures/nouvelle.
const E = { etat: '', q: '', liste: [], etats: {}, reglages: {}, ouverte: null };
const court = d => d ? new Date(`${d}T12:00:00`).toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short', year: 'numeric' }) : '';

function style() {
  if (document.getElementById('cd-style')) return;
  const s = document.createElement('style'); s.id = 'cd-style';
  s.textContent = `.cd-form{display:grid;grid-template-columns:minmax(90px,140px) 1fr;gap:8px 10px;align-items:center;margin:10px 0}
.cd-form label{font-size:13px;color:var(--muted)}.cd-form input,.cd-form select,.cd-form textarea{width:100%;box-sizing:border-box;min-width:0}
.cd-form textarea{min-height:80px}
.cd-bloc{margin:14px 0}.cd-bloc h4{margin:0 0 6px}
.cd-doc,.cd-rel{display:flex;gap:8px;align-items:center;font-size:13px;padding:3px 0;flex-wrap:wrap}.cd-doc code{word-break:break-all}
.cd-actions{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}
.cd-due{background:var(--warn-bg,#fff3cd);color:var(--warn,#8a5a00)}
.cd-n2{font-size:12px;color:var(--muted);margin:4px 0 8px}
.cd-consigne{width:100%;min-height:150px;box-sizing:border-box;font-family:inherit}
#cd-fiche>:not(.ac-fil-tete){margin-left:16px;margin-right:16px}
@media (max-width:600px){.cd-form{grid-template-columns:1fr}#cd-fiche>:not(.ac-fil-tete){margin-left:12px;margin-right:12px}}`;
  document.head.append(s);
}

export async function renderCandidatures(v, { api, esc, toast, focus = null }) {
  style();
  v.innerHTML = `<div class="ac-page cd-page${focus ? ' ac-ouvert' : ''}">
    <section class="ac-col-liste">
      <div class="ac-tete"><h2>Candidatures</h2><span class="muted" id="cd-compte"></span></div>
      <form class="ac-filtres" id="cd-form-q" role="search"><input type="search" id="cd-q" placeholder="Entreprise, poste, contact…" value="${esc(E.q)}" autocomplete="off" enterkeyhint="search"></form>
      <div class="ac-sources" id="cd-filtres"></div>
      <div class="ac-liste" id="cd-liste"><div class="muted ac-vide">Chargement…</div></div>
    </section>
    <section class="ac-col-fil" id="cd-fiche"></section>
  </div>`;
  const $ = s => v.querySelector(s);

  async function charger() {
    try { const d = await api(`/api/candidatures?${new URLSearchParams({ ...(E.etat ? { etat: E.etat } : {}), ...(E.q ? { q: E.q } : {}) })}`); E.liste = d.candidatures; E.etats = d.etats || {}; E.reglages = d.reglages || {}; return true; }
    catch (e) { $('#cd-liste').innerHTML = `<div class="card ac-vide"><div class="card-s">${esc(e.message)}</div></div>`; return false; }
  }
  function dessinerListe() {
    const dues = E.liste.filter(c => c.relance?.due).length;
    $('#cd-compte').textContent = `${E.liste.length} candidature${E.liste.length > 1 ? 's' : ''}${dues ? ` · ${dues} à relancer` : ''}`;
    $('#cd-filtres').innerHTML = `<button class="chip${!E.etat ? ' on' : ''}" data-cd-etat="">Toutes</button>${Object.entries(E.etats).map(([k, n]) => `<button class="chip${E.etat === k ? ' on' : ''}" data-cd-etat="${k}">${esc(n)}</button>`).join('')}
      <button class="chip" data-cd-nouvelle>Nouvelle candidature</button>
      <button class="chip" data-cd-relances title="Dépose dans « En attente de toi » un geste « Relancer… » pour chaque candidature sans réponse depuis ${E.reglages.relance_jours || 10} jours (rien n'est envoyé)">Relances dues</button>`;
    $('#cd-liste').innerHTML = E.liste.map(c => `<a class="ac-ligne${E.ouverte?.id === c.id ? ' on' : ''}" href="#/candidatures/${c.id}" data-cd="${c.id}">
      <div class="ac-l1"><span class="ac-titre">${esc(c.entreprise)}</span><span class="ac-date">${esc(court(c.date))}</span></div>
      <div class="ac-l2"><span class="ac-etq">${esc(c.etat_nom)}</span>${c.relance?.due ? `<span class="ac-etq cd-due">à relancer (${c.relance.jours} j)</span>` : ''}${c.documents?.length ? `<span class="ac-etq">${c.documents.length} doc.</span>` : ''}</div>
      <div class="ac-extrait">${esc(c.poste || '')}</div></a>`).join('')
      || `<div class="ac-vide"><p>${E.q || E.etat ? 'Aucune candidature ne correspond.' : 'Aucune candidature pour l’instant.'}</p><p class="muted">« Nouvelle candidature » pour en ajouter une. Les données restent dans Suivi (niveau N2).</p></div>`;
  }

  function formulaire(c = {}) {
    const opt = Object.entries(E.etats).map(([k, n]) => `<option value="${k}"${(c.etat || 'a_envoyer') === k ? ' selected' : ''}>${esc(n)}</option>`).join('');
    return `<div class="cd-form">
      <label for="cd-entreprise">Entreprise</label><input id="cd-entreprise" value="${esc(c.entreprise || '')}" maxlength="120" required>
      <label for="cd-poste">Poste</label><input id="cd-poste" value="${esc(c.poste || '')}" maxlength="160">
      <label for="cd-date">Date d’envoi</label><input id="cd-date" type="date" value="${esc(c.date || '')}">
      <label for="cd-etat">État</label><select id="cd-etat">${opt}</select>
      <label for="cd-lien">Offre (lien)</label><input id="cd-lien" type="url" value="${esc(c.lien || '')}" placeholder="https://…">
      <label for="cd-contact">Contact</label><input id="cd-contact" value="${esc(c.contact || '')}" maxlength="160" placeholder="Nom, rôle">
      <label for="cd-source">Source</label><input id="cd-source" value="${esc(c.source || '')}" maxlength="120" placeholder="LinkedIn, salon, réseau…">
      <label for="cd-notes">Notes</label><textarea id="cd-notes" maxlength="3000">${esc(c.notes || '')}</textarea>
    </div>`;
  }
  const valeurs = () => ({ entreprise: $('#cd-entreprise').value, poste: $('#cd-poste').value, date: $('#cd-date').value, etat: $('#cd-etat').value, lien: $('#cd-lien').value, contact: $('#cd-contact').value, source: $('#cd-source').value, notes: $('#cd-notes').value });
  const n2 = `<p class="cd-n2">Niveau N2 (perso), rangé dans Suivi/candidatures. Rien de secret, aucun montant (salaire : N3, à part).</p>`;

  function nouvelle() {
    v.querySelector('.ac-page').classList.add('ac-ouvert');
    E.ouverte = null;
    $('#cd-fiche').innerHTML = `<div class="ac-fil-tete"><a class="btn ac-retour" href="#/candidatures">Liste</a><div class="ac-fil-titre"><h3>Nouvelle candidature</h3></div></div>${n2}${formulaire()}
      <div class="cd-actions"><button class="btn primary" data-cd-creer>Ajouter</button></div>`;
  }
  async function ouvrir(id) {
    v.querySelector('.ac-page').classList.add('ac-ouvert');
    let c;
    try { c = (await api(`/api/candidatures/${id}`)).candidature; } catch (e) { $('#cd-fiche').innerHTML = `<div class="ac-vide">${esc(e.message)}</div>`; return; }
    E.ouverte = c; dessinerListe();
    const r = c.relance || {};
    $('#cd-fiche').innerHTML = `<div class="ac-fil-tete"><a class="btn ac-retour" href="#/candidatures">Liste</a><div class="ac-fil-titre"><h3>${esc(c.entreprise)}${c.poste ? ` — ${esc(c.poste)}` : ''}</h3></div></div>${n2}
      ${r.due ? `<div class="card cd-due" id="cd-alerte">Sans réponse depuis ${r.jours} jours : relance conseillée${c.relance_proposee?.numero ? ` (${esc(c.relance_proposee.numero)} dans « En attente de toi »)` : ''}. Jacquard n’envoie rien : prépare-la, envoie-la toi-même, puis « Relance faite ».</div>` : r.prochaine ? `<p class="muted">Relance conseillée à partir du ${esc(court(r.prochaine))} si pas de réponse.</p>` : ''}
      ${formulaire(c)}
      <div class="cd-actions"><button class="btn primary" data-cd-enregistrer>Enregistrer</button>
        <button class="btn" data-cd-relance-faite title="Tu as relancé toi-même : la relance est notée (date du jour)">Relance faite</button>
        <button class="btn" data-cd-preparer="lettre">Préparer lettre et CV avec Jacquard</button>
        <button class="btn" data-cd-preparer="relance">Préparer la relance</button>
        <button class="btn" data-cd-preparer="entretien">Préparer l’entretien</button></div>
      <div class="cd-bloc"><h4>Documents</h4><div id="cd-docs">${(c.documents || []).map((d, i) => `<div class="cd-doc"><b>${esc(d.nom)}</b> <code>${esc(d.chemin)}</code> <button class="btn sm" data-cd-doc-retirer="${i}" title="Retire le lien (le fichier n’est pas touché)">Retirer</button></div>`).join('') || '<p class="muted">Aucun document lié (CV, lettre…).</p>'}</div>
        <div class="pe-form"><input id="cd-doc-nom" placeholder="Nom (CV, lettre…)" maxlength="80"><input id="cd-doc-chemin" placeholder="Chemin (NAS ou PC) ou lien"><button class="btn sm" data-cd-doc-ajouter>Lier</button></div></div>
      <div class="cd-bloc"><h4>Relances</h4>${(c.relances || []).map(x => `<div class="cd-rel">${esc(court(x.date))}${x.note ? ` — ${esc(x.note)}` : ''}</div>`).join('') || '<p class="muted">Aucune relance.</p>'}</div>
      <div class="cd-bloc" id="cd-prep" hidden><h4>Consigne pour Jacquard</h4><p class="muted">À coller dans un fil (de préférence un projet au gabarit « candidature ») : il suit la skill « candidature » et ne t’envoie rien sans ton clic.</p><textarea class="cd-consigne" id="cd-consigne" readonly></textarea><div class="cd-actions"><button class="btn sm" data-cd-copier>Copier</button></div></div>`;
  }

  async function rafraichir() { if (await charger()) dessinerListe(); }
  async function envoyer(url, corps, method = 'POST') {
    try { return await api(url, { method, body: JSON.stringify(corps) }); }
    catch (e) { toast(e.message); return null; }
  }

  v.onclick = async e => {
    const t = e.target;
    const f = t.closest('[data-cd-etat]'); if (f) { E.etat = f.dataset.cdEtat; return rafraichir(); }
    if (t.closest('[data-cd-nouvelle]')) { location.hash = '#/candidatures/nouvelle'; return; }
    if (t.closest('[data-cd-relances]')) { const r = await envoyer('/api/candidatures/relances', {}); if (r) { toast(r.proposees.length ? `${r.proposees.length} relance(s) proposée(s) dans « En attente de toi »` : 'Aucune relance due'); rafraichir(); } return; }
    if (t.closest('[data-cd-creer]')) { const r = await envoyer('/api/candidatures', valeurs()); if (r?.candidature) { toast('Candidature ajoutée'); await charger(); location.hash = `#/candidatures/${r.candidature.id}`; } return; }
    const c = E.ouverte; if (!c) return;
    if (t.closest('[data-cd-enregistrer]')) { const r = await envoyer(`/api/candidatures/${c.id}`, valeurs(), 'PATCH'); if (r?.candidature) { toast('Enregistré'); await rafraichir(); ouvrir(c.id); } return; }
    if (t.closest('[data-cd-relance-faite]')) { const r = await envoyer(`/api/candidatures/${c.id}/relance`, {}); if (r?.candidature) { toast('Relance notée'); await rafraichir(); ouvrir(c.id); } return; }
    const p = t.closest('[data-cd-preparer]');
    if (p) { const r = await envoyer(`/api/candidatures/${c.id}/preparer`, { quoi: p.dataset.cdPreparer }); if (r?.consigne) { $('#cd-prep').hidden = false; $('#cd-consigne').value = r.consigne; $('#cd-prep').scrollIntoView({ block: 'nearest' }); } return; }
    if (t.closest('[data-cd-copier]')) { try { await navigator.clipboard.writeText($('#cd-consigne').value); toast('Consigne copiée'); } catch { $('#cd-consigne').select(); } return; }
    if (t.closest('[data-cd-doc-ajouter]')) {
      const documents = [...(c.documents || []), { nom: $('#cd-doc-nom').value, chemin: $('#cd-doc-chemin').value }];
      const r = await envoyer(`/api/candidatures/${c.id}`, { documents }, 'PATCH'); if (r?.candidature) { await rafraichir(); ouvrir(c.id); } return;
    }
    const rd = t.closest('[data-cd-doc-retirer]');
    if (rd) { const documents = (c.documents || []).filter((_, i) => i !== Number(rd.dataset.cdDocRetirer)); const r = await envoyer(`/api/candidatures/${c.id}`, { documents }, 'PATCH'); if (r?.candidature) { await rafraichir(); ouvrir(c.id); } }
  };
  $('#cd-form-q').addEventListener('submit', e => { e.preventDefault(); E.q = $('#cd-q').value.trim(); rafraichir(); });

  if (await charger()) dessinerListe();
  if (focus === 'nouvelle') nouvelle();
  else if (focus) await ouvrir(focus);
  else { E.ouverte = null; $('#cd-fiche').innerHTML = `<div class="ac-vide"><p>Choisis une candidature, ou « Nouvelle candidature ».</p><p class="muted">Relance conseillée après ${esc(E.reglages.relance_jours || 10)} jours sans réponse (${esc(E.reglages.relances_max ?? 1)} au plus) : un geste arrive dans « En attente de toi », rien n’est envoyé.</p></div>`; }
}
