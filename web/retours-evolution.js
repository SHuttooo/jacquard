// Boîte « Retours → Évolution » et Pilote Évolution dans l'interface (30/11, server/retours-evolution.mjs, server/pilote-evolution.mjs).
//  - « Envoyer à Évolution… » sur chaque message et chaque fil (menu du message, clic droit) : commentaire facultatif,
//    gravité ; le retour entre dans la boîte (dédoublonné). window.jacquardEvolution.envoyer({ message_id | thread_id }).
//  - Réglages du projet › Évolution : interrupteur de la boucle autonome, chantiers en cours, et la boîte triée par
//    gravité puis fréquence, avec la source, le lien, le statut (nouveau, en cours, fait, écarté avec raison).
import { regFileNext } from './file-next.js'; // file de déploiement de next (03/12)
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function api(path, opts = {}) {
  const r = await fetch(path, { credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, ...opts, body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status });
  return j;
}
let X = { toast: (t) => console.log(t) };
const GRAV = { bloquant: 'Bloquant', genant: 'Gênant', idee: 'Idée' };
const STATUT = { nouveau: 'Nouveau', en_cours: 'En cours', a_verifier: 'À vérifier', fait: 'Fait', ecarte: 'Écarté' };
const PREUVE = { commit_cite_la_fiche: 'commit en service qui cite la fiche', test_vert_apres_commit_outil: 'test vert après le correctif', commit_outil_sans_nouvelle_occurrence: 'correctif en service, plus vu depuis : à vérifier' };
const ETAT_LOT = { travail: 'chantier en travail', verification: 'vérification (tests, essai)', banc: 'banc demandé', relecture: 'relecture de l’Auditeur', vert: 'vert, livraison', livre: 'livré dans next', echec: 'pas livré', noyau: 'refusé : noyau', noyau_pret: 'noyau : prêt, carte de la semaine', noyau_abandonne: 'noyau : abandonné (3 semaines)', noyau_refuse: 'noyau : refusé par l’utilisateur', vide: 'rien à livrer', a_refaire: 'à refaire (conflit ou tests rouges au recalage)' };

export function veillePilotesHtml(veille) {
  const date = valeur => esc(new Date(valeur).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR')));
  if (!veille) return '<h3>Veille des Pilotes</h3><p class="muted">État de la veille indisponible.</p>';
  const { bilan, suivi_actif, planifiee, intervalle_s, reveils = [] } = veille;
  const etat = suivi_actif ? 'Suivi automatique actif' : planifiee ? 'Planifiée, suivi automatique inactif' : 'Veille automatique désactivée';
  return `<h3>Veille des Pilotes</h3>
    <p>${etat}${planifiee && intervalle_s > 0 ? ` · vérification périodique toutes les ${esc(intervalle_s / 60)} min` : ''}</p>
    <h4>Dernière vérification périodique</h4>
    ${bilan ? `<p>${date(bilan.le)} · ${esc(bilan.examines)} pilote(s) examiné(s), ${esc(bilan.reveils)} réveil(s) demandé(s), ${esc(bilan.pauses)} pause(s).</p>`
      : '<p class="muted">Aucun bilan de vérification périodique enregistré.</p>'}
    <h4>Réveils demandés récemment</h4>
    ${reveils.length ? `<ul>${reveils.map(r => `<li><a href="#/p/${encodeURIComponent(r.project_id)}/t/${encodeURIComponent(r.thread_id)}">${esc(r.title || 'Ouvrir le fil')}</a> · ${date(r.at)}</li>`).join('')}</ul>`
      : '<p class="muted">Aucun réveil de Pilote enregistré.</p>'}`;
}

// ------------------------------------------------------------------ Envoyer à Évolution (message ou fil)
function envoyer({ message_id = null, thread_id = null } = {}) {
  if (!message_id && !thread_id) return;
  document.querySelector('#evo-envoi')?.remove();
  const d = document.createElement('div');
  d.id = 'evo-envoi';
  d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Envoyer à Évolution');
  d.style.cssText = 'position:fixed;inset:0;z-index:60;background:var(--o-scrim,rgba(0,0,0,.6));display:flex;align-items:flex-start;justify-content:center;padding-top:14vh';
  d.innerHTML = `<div class="dialog" style="width:min(520px,calc(100vw - 32px))"><div class="dialog-h">Envoyer à Évolution</div>
    <div class="dialog-b"><p class="muted" style="margin-top:0">${message_id ? `Le message #${esc(message_id)}` : 'Ce fil'} part dans la boîte « Retours → Évolution » (un même retour n’est compté qu’une fois). Projet sensible : seul un résumé neutre sort du projet.</p>
      <textarea id="evo-com" placeholder="Qu’est-ce qui ne va pas ? (facultatif)" style="width:100%;min-height:90px;box-sizing:border-box"></textarea>
      <div style="display:flex;gap:8px;align-items:center;margin-top:8px"><label for="evo-grav" class="muted">Gravité</label><select id="evo-grav"><option value="genant">Gênant</option><option value="bloquant">Bloquant</option><option value="idee">Idée</option></select></div></div>
    <div class="dialog-f"><button class="btn" id="evo-non">Annuler</button><button class="btn primary" id="evo-oui">Envoyer</button></div></div>`;
  document.body.appendChild(d);
  const fermer = () => d.remove();
  d.addEventListener('click', e => { if (e.target === d) fermer(); });
  d.addEventListener('keydown', e => { if (e.key === 'Escape') fermer(); });
  d.querySelector('#evo-non').onclick = fermer;
  d.querySelector('#evo-oui').onclick = async () => {
    const b = d.querySelector('#evo-oui'); b.disabled = true;
    try {
      const r = await api('/api/evolution/retours', { method: 'POST', body: { message_id, thread_id, commentaire: d.querySelector('#evo-com').value, gravite: d.querySelector('#evo-grav').value } });
      X.toast(r.deja ? `Déjà dans la boîte d’Évolution (${r.occurrences}e fois)` : 'Envoyé à Évolution');
      fermer();
    } catch (err) { b.disabled = false; X.toast(err.message, 'bad'); }
  };
  setTimeout(() => d.querySelector('#evo-com')?.focus(), 0);
}

// ------------------------------------------------------------------ Réglages › Évolution
const lienFil = l => (l.projet && l.fil ? `#/p/${encodeURIComponent(l.projet)}/t/${encodeURIComponent(l.fil)}` : null);
function ligneRetour(x) {
  const src = (x.sources || []).map(s => `${esc(s.libelle)}${s.n > 1 ? ` ×${s.n}` : ''}`).join(' · ');
  const liens = (x.sources || []).flatMap(s => s.liens || []).slice(-3).map(l => lienFil(l)).filter(Boolean);
  const actions = x.statut === 'fait' || x.statut === 'ecarte' ? `<button class="btn sm ghost" data-evo-statut="${esc(x.id)}:nouveau">Rouvrir</button>`
    : `<button class="btn sm ghost" data-evo-statut="${esc(x.id)}:ecarte">Écarter…</button>`;
  return `<div class="reg-row evo-retour" data-evo-id="${esc(x.id)}" data-gravite="${esc(x.gravite)}" data-statut="${esc(x.statut)}" style="align-items:flex-start"><span>
    <span class="lbl">${esc(GRAV[x.gravite] || x.gravite)} · ${esc(x.occurrences)}× · ${esc(STATUT[x.statut] || x.statut)}${x.noyau ? ' · noyau' : ''}${x.neutre ? ' · projet sensible' : ''}</span>
    <div class="sub" style="color:var(--o-text,inherit)">${esc(x.titre)}</div>
    <div class="sub">${src || esc(x.origine || '')}${x.projet_nom ? ` · ${esc(x.projet_nom)}` : ''} · dernière : ${esc(String(x.derniere || '').slice(0, 16).replace('T', ' '))}${liens.length ? ` · ${liens.map((h, i) => `<a href="${esc(h)}">source ${i + 1}</a>`).join(' ')}` : ''}</div>
    ${x.raison ? `<div class="sub">Raison : ${esc(x.raison)}</div>` : ''}${x.commit ? `<div class="sub">Commit : <code>${esc(String(x.commit).slice(0, 10))}</code></div>` : ''}${x.preuve_fermeture ? `<div class="sub">Preuve (${esc(PREUVE[x.preuve_fermeture.regle] || x.preuve_fermeture.regle)}) : <code>${esc(String(x.preuve_fermeture.commit || '').slice(0, 10))}</code>${x.preuve_fermeture.le ? ` du ${esc(String(x.preuve_fermeture.le).slice(0, 10))}` : ''}${x.preuve_fermeture.test ? ` · test ${esc(x.preuve_fermeture.test)}` : ''}${x.preuve_fermeture.message ? ` — ${esc(x.preuve_fermeture.message)}` : ''}</div>` : ''}
    ${x.pilote?.etat ? `<div class="sub">Pilote : ${esc(ETAT_LOT[x.pilote.etat] || x.pilote.etat)}${x.pilote.raison ? ` — ${esc(x.pilote.raison)}` : ''}${x.pilote.a_voir ? ' · à voir avec toi' : ''}</div>` : ''}
  </span>${actions}</div>`;
}
export async function regEvolution(el, proj, etat = { statut: 'ouvertes' }) {
  if (!el) return;
  el.innerHTML = '<p class="muted">Chargement…</p>';
  let p, b;
  try { [p, b] = await Promise.all([api('/api/evolution/pilote'), api(`/api/evolution/retours?statut=${encodeURIComponent(etat.statut || '')}`)]); }
  catch (err) { el.innerHTML = `<p class="muted">Évolution indisponible : ${esc(err.message)}</p>`; return; }
  const c = b.compte || {};
  const lots = (p.lots || []).slice(0, 8);
  el.innerHTML = `<h3>Évolution</h3>
    <p class="muted" style="margin-top:-6px">Jacquard s’améliore seul : tout ce qui cloche arrive dans la boîte ci-dessous ; la boucle prend les fiches prioritaires, les corrige dans un chantier, vérifie (tests ciblés et garde, essai de démarrage, banc si l’interface change, relecture de l’Auditeur) et livre dans next. La mise en service attend toujours ton « ok next ».</p>
    <div class="reg-row"><span><span class="lbl">Boucle autonome d’Évolution</span><div class="sub">${p.actif ? `Active : au plus ${esc(p.reglages.plafond_jour)} chantiers par jour, ${esc(p.reglages.simultanes)} à la fois ; passage toutes les ${esc(p.reglages.intervalle_h)} h le jour, chaque heure la nuit. ${esc(p.lances_24h)} lancé(s) en 24 h.` : 'Coupée : plus aucun nouveau chantier, rien n’est livré.'}</div></span><label class="switch"><input type="checkbox" id="evo-actif" ${p.actif ? 'checked' : ''} aria-label="Boucle autonome d’Évolution"><span></span></label></div>
    <div class="reg-row"><span><span class="lbl">Mise en service</span><div class="sub">${esc(p.deploiement)}${p.fil_mise_en_service ? ` · <a href="#/p/jacquard-next/t/${esc(p.fil_mise_en_service)}">fil des mises en service</a>` : ''}</div></span><button class="btn sm" id="evo-passage">Passage maintenant</button></div>
    <p class="muted">${esc(p.lots_au_travail ?? 0)} lots au travail / ${esc(p.lots_en_file ?? 0)} en file</p>
    <div id="evo-file-next"></div>
    ${lots.length ? `<h4>Chantiers récents</h4>${lots.map(l => `<div class="reg-row"><span><span class="lbl">Lot ${esc(l.id)} · ${esc(l.attente_tache ? 'En file' : ETAT_LOT[l.etat] || l.etat)}</span><div class="sub">${esc(l.titre)}${l.attente_tache ? ` — ${esc(l.attente_tache)}` : ''}${l.erreur ? ` — ${esc(l.erreur)}` : ''}${l.tests ? ` · ${esc(l.tests.n)} test(s)${l.tests.rouges.length ? `, rouge : ${esc(l.tests.rouges.join(', '))}` : ''}` : ''}${l.banc ? ` · banc ${esc(l.banc.statut)}${l.banc.captures?.length ? ` (${esc(l.banc.captures.length)} capture(s))` : ''}` : ''}</div></span>${l.thread_id ? `<a class="btn sm ghost" href="#/p/jacquard-next/t/${esc(l.thread_id)}">Fil</a>` : ''}</div>`).join('')}` : ''}
    <h4>Retours → Évolution</h4>
    <div class="seg-p" style="margin-bottom:8px">${[['ouvertes', `Ouvertes (${(c.nouveau || 0) + (c.en_cours || 0) + (c.a_verifier || 0)})`], ['en_cours', `En cours (${c.en_cours || 0})`], ['a_verifier', `À vérifier (${c.a_verifier || 0})`], ['fait', `Faites (${c.fait || 0})`], ['ecarte', `Écartées (${c.ecarte || 0})`], ['', `Toutes (${c.total || 0})`]].map(([k, t]) => `<button data-evo-filtre="${k}" class="${(etat.statut || '') === k ? 'on' : ''}">${esc(t)}</button>`).join('')}</div>
    <div id="evo-liste">${(b.retours || []).map(ligneRetour).join('') || '<p class="muted">Rien ici.</p>'}</div>`;
  const recharger = o => regEvolution(el, proj, { ...etat, ...o });
  regFileNext(el.querySelector('#evo-file-next'), { toast: X.toast });
  el.querySelector('#evo-actif').onchange = async e => { try { await api('/api/evolution/pilote', { method: 'PUT', body: { actif: e.target.checked } }); X.toast(e.target.checked ? 'Boucle d’Évolution activée' : 'Boucle d’Évolution coupée'); } catch (err) { X.toast(err.message, 'bad'); } recharger({}); };
  el.querySelector('#evo-passage').onclick = async () => { try { const r = await api('/api/evolution/pilote/passage', { method: 'POST', body: {} }); X.toast(r.lances?.length ? `${r.lances.length} chantier(s) lancé(s)` : (r.info || 'Rien à lancer')); } catch (err) { X.toast(err.message, 'bad'); } recharger({}); };
  el.querySelectorAll('[data-evo-filtre]').forEach(bt => bt.onclick = () => recharger({ statut: bt.dataset.evoFiltre }));
  el.querySelectorAll('[data-evo-statut]').forEach(bt => bt.onclick = async () => {
    const [id, statut] = bt.dataset.evoStatut.split(':');
    let raison = '';
    if (statut === 'ecarte') { raison = (prompt('Pourquoi écarter ce retour ? (une phrase)') || '').trim(); if (raison.length < 8) { if (raison) X.toast('Une phrase de 8 caractères au moins', 'warn'); return; } }
    try { await api(`/api/evolution/retours/${id}/statut`, { method: 'POST', body: { statut, raison } }); X.toast(statut === 'ecarte' ? 'Écarté' : 'Rouvert'); } catch (err) { X.toast(err.message, 'bad'); }
    recharger({});
  });
}

export function installerRetoursEvolution(deps = {}) {
  X = { ...X, ...deps };
  window.jacquardEvolution = { envoyer };
}
export { envoyer as envoyerAEvolution };
