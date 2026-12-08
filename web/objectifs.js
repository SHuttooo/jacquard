// Objectifs longs (#/objectifs, lot B, server/objectifs.mjs) : liste à gauche (barre d'avancement), fiche à droite
// (pourquoi, échéance, jalons avec critère et preuve, plan proposé à relire, journal). Un jalon ne passe à « atteint »
// qu'avec sa preuve ; le plan proposé par Jacquard (relu par un autre moteur) n'est appliqué que par le bouton « Appliquer ».
// Liens : #/objectifs/<id>. Création aussi depuis un fil : « /objectif <titre> — pourquoi d'ici AAAA-MM-JJ ».
const E = { liste: [], etats: {}, etatsJalon: {}, voirPrive: false };
const court = d => d ? new Date(`${d}T12:00:00Z`).toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';

function style() {
  if (document.getElementById('ob-style')) return;
  const s = document.createElement('style'); s.id = 'ob-style';
  s.textContent = `.ob-barre{height:6px;border-radius:3px;background:var(--line,#ddd);overflow:hidden;margin-top:4px}.ob-barre>i{display:block;height:100%;background:var(--accent,#3a7)}
.ob-item{display:block;width:100%;text-align:left;padding:8px 12px;border:0;background:none;cursor:pointer;border-bottom:1px solid var(--line,#eee)}.ob-item.actif{background:var(--hover,#f3f3f3)}
.ob-item small{color:var(--muted)}
.ob-form{display:grid;grid-template-columns:minmax(90px,130px) 1fr;gap:8px 10px;align-items:center;margin:10px 0}.ob-form label{font-size:13px;color:var(--muted)}
.ob-form input,.ob-form select,.ob-form textarea{width:100%;box-sizing:border-box;min-width:0}
.ob-bloc{margin:14px 0}.ob-bloc h4{margin:0 0 6px}
.ob-jalon{padding:6px 0;border-bottom:1px solid var(--line,#eee);font-size:14px}.ob-jalon .muted{font-size:12px}
.ob-jalon.atteint .ob-t{text-decoration:line-through;opacity:.7}.ob-jalon.retard .ob-e{color:var(--bad,#b33)}
.ob-actions{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}
.ob-plan{border:1px dashed var(--accent,#3a7);border-radius:8px;padding:8px 12px}
.ob-journal{font-size:13px;color:var(--muted);max-height:240px;overflow:auto}
#ob-fiche>:not(.ac-fil-tete){margin-left:16px;margin-right:16px}
@media (max-width:600px){.ob-form{grid-template-columns:1fr}#ob-fiche>:not(.ac-fil-tete){margin-left:12px;margin-right:12px}}`;
  document.head.append(s);
}

export async function renderObjectifs(v, { api, esc, toast, focus = null }) {
  style();
  v.innerHTML = `<div class="ac-page ob-page${focus ? ' ac-ouvert' : ''}">
    <section class="ac-col-liste">
      <div class="ac-tete"><h2>Objectifs</h2><button class="btn" id="ob-nouveau">Nouvel objectif</button></div>
      <label class="muted" style="display:block;padding:4px 12px;font-size:13px"><input type="checkbox" id="ob-prive" ${E.voirPrive ? 'checked' : ''}> Voir les objectifs privés (N3)</label>
      <div class="ac-liste" id="ob-liste"><div class="muted ac-vide">Chargement…</div></div>
    </section>
    <section class="ac-col-fil" id="ob-fiche"></section>
  </div>`;
  const $ = s => v.querySelector(s);
  const q = () => (E.voirPrive ? '?voir_prive=1' : '');
  const auj = new Date().toISOString().slice(0, 10);

  async function charger() {
    try { const d = await api(`/api/objectifs${q()}`); E.liste = d.objectifs; E.etats = d.etats || {}; E.etatsJalon = d.etats_jalon || {}; }
    catch (e) { $('#ob-liste').innerHTML = `<div class="muted ac-vide">${esc(e.message)}</div>`; return; }
    $('#ob-liste').innerHTML = E.liste.length ? E.liste.map(o => `<button class="ob-item${String(o.id) === String(focus) ? ' actif' : ''}" data-ob="${o.id}">
      <div>${esc(o.titre)}</div><small>${esc(E.etats[o.etat] || o.etat)}${o.echeance ? ` · avant le ${esc(court(o.echeance))}` : ''} · ${o.avancement.atteints}/${o.avancement.jalons} jalon(s)</small>
      <div class="ob-barre"><i style="width:${o.pct}%"></i></div></button>`).join('')
      : '<div class="muted ac-vide">Aucun objectif. « Nouvel objectif », ou dans un fil : /objectif reprendre le sport d’ici 2027-03-01</div>';
  }

  function formNouveau() {
    focus = null; v.querySelector('.ob-page').classList.add('ac-ouvert');
    $('#ob-fiche').innerHTML = `<div class="ac-fil-tete"><button class="btn" data-ob-fermer>←</button><h3>Nouvel objectif</h3></div>
      <form class="ob-form" id="ob-f-nouveau">
        <label>Objectif</label><input name="titre" required minlength="4" placeholder="Courir un semi-marathon au printemps 2027">
        <label>Pourquoi</label><textarea name="pourquoi" placeholder="Ce qui compte pour toi"></textarea>
        <label>Échéance</label><input name="echeance" type="date">
        <label>Niveau</label><select name="niveau"><option value="N2">N2 perso</option><option value="N1">N1 libre</option><option value="N3">N3 privé (aucun modèle)</option></select>
        <label></label><label><input type="checkbox" name="plan" checked> Demander un plan de jalons à Jacquard (relu par un autre moteur, appliqué seulement si tu le valides)</label>
        <span></span><div class="ob-actions"><button class="btn primary">Créer</button></div>
      </form>`;
    $('#ob-f-nouveau').onsubmit = async e => {
      e.preventDefault(); const f = new FormData(e.target);
      try { const r = await api('/api/objectifs', { method: 'POST', body: { titre: f.get('titre'), pourquoi: f.get('pourquoi') || null, echeance: f.get('echeance') || null, niveau: f.get('niveau'), plan: !!f.get('plan') } });
        toast('Objectif créé'); location.hash = `#/objectifs/${r.objectif.id}`; } catch (err) { toast(err.message, 'bad'); }
    };
  }

  async function ouvrir(id) {
    focus = id;
    v.querySelectorAll('.ob-item').forEach(b => b.classList.toggle('actif', b.dataset.ob === String(id)));
    let f; try { f = await api(`/api/objectifs/${id}${q()}`); } catch (e) { $('#ob-fiche').innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
    const o = f.objectif;
    if (f.prive) { $('#ob-fiche').innerHTML = `<div class="ac-fil-tete"><button class="btn" data-ob-fermer>←</button><h3>Objectif privé</h3></div><p class="muted">Coche « Voir les objectifs privés » pour l’ouvrir.</p>`; return; }
    const jal = f.jalons.map(j => `<div class="ob-jalon ${j.etat}${j.etat === 'ouvert' && j.echeance && j.echeance < auj ? ' retard' : ''}">
        <div><span class="ob-t">${esc(j.titre)}</span> ${j.echeance ? `<span class="ob-e muted">avant le ${esc(court(j.echeance))}</span>` : ''} <span class="muted">· ${esc(E.etatsJalon[j.etat] || j.etat)}</span></div>
        <div class="muted">Critère : ${esc(j.critere)}${j.preuve ? ` · preuve : ${esc(j.preuve)}` : ''}</div>
        ${j.etat === 'ouvert' ? `<div class="ob-actions"><button class="btn" data-j-atteint="${j.id}">Atteint (avec preuve)</button><button class="btn" data-j-ecarter="${j.id}">Écarter</button></div>` : j.etat === 'abandonne' ? `<div class="ob-actions"><button class="btn" data-j-rouvrir="${j.id}">Rouvrir</button></div>` : ''}
      </div>`).join('') || '<p class="muted">Aucun jalon pour l’instant.</p>';
    const p = f.plan;
    const plan = !p ? (o.niveau === 'N3' ? '' : `<div class="ob-actions"><button class="btn" data-plan="proposer">Proposer un plan</button></div>`)
      : p.statut === 'en_cours' ? '<p class="muted">Plan en préparation (puis relu par un autre moteur)…</p>'
        : `<div class="ob-plan"><b>Plan proposé</b> <span class="muted">par ${esc(p.auteur || '?')}${p.contradicteur ? `, relu par ${esc(p.contradicteur)}` : ' (sans contradicteur)'}</span>
          ${p.failles?.length ? `<div class="muted" style="margin:6px 0">Failles relevées : ${p.failles.map(esc).join(' ; ')}</div>` : ''}
          <textarea id="ob-plan-texte" style="width:100%;min-height:140px;box-sizing:border-box;font-family:inherit">${esc((p.jalons || []).map(j => `${j.titre} | ${j.echeance || ''} | ${j.critere}`).join('\n'))}</textarea>
          <div class="muted" style="font-size:12px">Une ligne par jalon : titre | échéance (AAAA-MM-JJ) | critère vérifiable. Corrige librement avant d’appliquer.</div>
          <div class="ob-actions"><button class="btn primary" data-plan="appliquer">Appliquer le plan</button><button class="btn" data-plan="refuser">Refuser</button></div></div>`;
    $('#ob-fiche').innerHTML = `<div class="ac-fil-tete"><button class="btn" data-ob-fermer>←</button><h3>${esc(o.titre)}</h3></div>
      <div class="ob-bloc"><div class="muted">${esc(E.etats[o.etat] || o.etat)} · ${esc(o.niveau)}${o.echeance ? ` · échéance ${esc(court(o.echeance))}` : ''}</div>
        ${o.pourquoi ? `<p>${esc(o.pourquoi)}</p>` : ''}
        <div class="ob-actions">${Object.entries(E.etats).filter(([k]) => k !== o.etat).map(([k, n]) => `<button class="btn" data-etat="${k}">${esc(n)}</button>`).join('')}</div></div>
      <div class="ob-bloc"><h4>Jalons</h4>${jal}
        <form class="ob-form" id="ob-f-jalon"><label>Nouveau jalon</label><input name="titre" placeholder="Envoyer 5 candidatures" minlength="4" required>
          <label>Critère</label><input name="critere" placeholder="5 candidatures notées dans Candidatures" minlength="6" required>
          <label>Échéance</label><input name="echeance" type="date"><span></span><div><button class="btn">Ajouter</button></div></form></div>
      <div class="ob-bloc"><h4>Plan</h4>${plan}</div>
      ${f.bilan ? `<div class="ob-bloc"><h4>Bilan</h4><div class="muted" style="white-space:pre-line">${esc(f.bilan.detail)}</div></div>` : ''}
      <div class="ob-bloc"><h4>Journal</h4><form id="ob-f-note" class="ob-actions"><input name="texte" placeholder="Noter un avancement…" style="flex:1"><button class="btn">Noter</button></form>
        <div class="ob-journal">${f.journal.slice().reverse().map(x => `<div>${esc(String(x.at).slice(0, 16).replace('T', ' '))} · ${esc(x.quoi)}</div>`).join('')}</div></div>`;
    const recharger = async () => { await charger(); await ouvrir(id); };
    $('#ob-f-jalon').onsubmit = async e => { e.preventDefault(); const d = new FormData(e.target); try { await api(`/api/objectifs/${id}/jalons`, { method: 'POST', body: { titre: d.get('titre'), critere: d.get('critere'), echeance: d.get('echeance') || null } }); await recharger(); } catch (err) { toast(err.message, 'bad'); } };
    $('#ob-f-note').onsubmit = async e => { e.preventDefault(); const t = new FormData(e.target).get('texte'); if (!String(t).trim()) return; try { await api(`/api/objectifs/${id}/journal`, { method: 'POST', body: { texte: t } }); await recharger(); } catch (err) { toast(err.message, 'bad'); } };
    $('#ob-fiche').onclick = async e => {
      const b = e.target.closest('button'); if (!b) return;
      try {
        if (b.dataset.etat) { await api(`/api/objectifs/${id}`, { method: 'PATCH', body: { etat: b.dataset.etat } }); return recharger(); }
        if (b.dataset.jAtteint) { const preuve = prompt('Preuve que le critère est rempli (lien, fichier, fait vérifiable) :'); if (!preuve) return; await api(`/api/objectifs/${id}/jalons/${b.dataset.jAtteint}`, { method: 'PATCH', body: { etat: 'atteint', preuve } }); return recharger(); }
        if (b.dataset.jEcarter) { await api(`/api/objectifs/${id}/jalons/${b.dataset.jEcarter}`, { method: 'PATCH', body: { etat: 'abandonne' } }); return recharger(); }
        if (b.dataset.jRouvrir) { await api(`/api/objectifs/${id}/jalons/${b.dataset.jRouvrir}`, { method: 'PATCH', body: { etat: 'ouvert' } }); return recharger(); }
        if (b.dataset.plan === 'proposer') { await api(`/api/objectifs/${id}/plan`, { method: 'POST', body: { action: 'proposer' } }); toast('Plan en préparation : il t’attendra dans « En attente de toi »'); return recharger(); }
        if (b.dataset.plan === 'refuser') { await api(`/api/objectifs/${id}/plan`, { method: 'POST', body: { action: 'refuser' } }); return recharger(); }
        if (b.dataset.plan === 'appliquer') {
          const jalons = String($('#ob-plan-texte').value).split('\n').map(l => l.split('|').map(x => x.trim())).filter(x => x[0]).map(([titre, echeance, critere]) => ({ titre, echeance: echeance || null, critere: critere || '' }));
          await api(`/api/objectifs/${id}/plan`, { method: 'POST', body: { action: 'appliquer', jalons } }); toast('Plan appliqué'); return recharger();
        }
      } catch (err) { toast(err.message, 'bad'); }
    };
  }

  v.addEventListener('click', e => {
    const it = e.target.closest('[data-ob]'); if (it) { location.hash = `#/objectifs/${it.dataset.ob}`; return; }
    if (e.target.closest('[data-ob-fermer]')) { v.querySelector('.ob-page').classList.remove('ac-ouvert'); location.hash = '#/objectifs'; }
  });
  $('#ob-nouveau').onclick = formNouveau;
  $('#ob-prive').onchange = async e => { E.voirPrive = e.target.checked; await charger(); if (focus) ouvrir(focus); };
  await charger();
  if (focus) await ouvrir(focus);
}
