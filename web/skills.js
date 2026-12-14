// Module « Skills et rôles » (#/skills, 07/12, server/skills-module.mjs) : une seule page. Onglets Skills / Rôles,
// recherche, filtres par compétence, cartes (origine, compétences et leurs notes, moteur et effort conseillés,
// utilisations, étoiles cliquables, interrupteur Activée), « À relire » (méthodes importées TOUJOURS désactivées jusqu'à
// ta validation, mises à jour proposées, revue de la semaine), « Quoi de neuf » (veille de la semaine, lecture seule).
// Clic sur une carte : éditeur (une skill intégrée ne se modifie pas : copie possible ; elle peut être désactivée).
const E = { type: 'skill', q: '', competence: '', page: null, ouvert: null, toutesComp: false };

function style() {
  if (document.getElementById('sk-style')) return;
  const s = document.createElement('style'); s.id = 'sk-style';
  s.textContent = `.sk-page{padding:12px 16px;max-width:1200px;margin:0 auto}
.sk-tete{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px}.sk-tete h2{margin:0 12px 0 0}
.sk-onglets{display:flex;gap:4px}.sk-onglets button{border:1px solid var(--border,#ddd);background:none;color:var(--text-2,inherit);border-radius:16px;padding:4px 12px;cursor:pointer}
.sk-onglets button.on{background:var(--o-accent,var(--accent,#3a7));color:var(--o-on-accent,#fff);border-color:transparent}
.sk-recherche{flex:1;min-width:180px}.sk-recherche input{width:100%;box-sizing:border-box}
.sk-comps{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0 12px}.sk-chip{font-size:12px;border:1px solid var(--border,#ddd);border-radius:12px;padding:1px 8px;background:none;color:var(--text-2,inherit);cursor:pointer}.sk-chip.plus{border-style:dashed}
.sk-chip.on{background:var(--o-accent,var(--accent,#3a7));color:var(--o-on-accent,#fff);border-color:transparent}.sk-chip i{font-style:normal;opacity:.7;margin-left:3px}
.sk-bloc{border:1px solid var(--border,#e3e3e3);border-radius:10px;padding:8px 12px;margin:10px 0}.sk-bloc>summary{cursor:pointer;font-weight:600}
.sk-relire{border-top:1px solid var(--border,#eee);padding:8px 0;font-size:14px}.sk-relire:first-of-type{border-top:0}
.sk-revue-l{display:flex;flex-wrap:wrap;gap:6px;align-items:center;border-top:1px solid var(--border,#eee);padding:5px 0;font-size:13px}.sk-revue-l:first-of-type{border-top:0}.sk-revue-l .muted{flex:1 1 240px;min-width:0}.sk-revue-l .sk-actions{margin:0}
.sk-relire pre{white-space:pre-wrap;max-height:220px;overflow:auto;background:var(--surface-2,#f6f6f6);padding:6px 8px;border-radius:6px;font-size:12px}
.sk-reco{font-size:13px;border-left:3px solid var(--accent,#3a7);padding-left:8px;margin:4px 0}
.sk-grille{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:10px}
.sk-carte{border:1px solid var(--border,#e3e3e3);border-radius:10px;padding:10px 12px;cursor:pointer;display:flex;flex-direction:column;gap:5px;background:var(--surface,transparent);color:var(--text,inherit)}
.sk-carte.off{opacity:.55}.sk-carte:hover{border-color:var(--accent,#3a7)}
.sk-carte h4{margin:0;font-size:15px;display:flex;gap:6px;align-items:center;justify-content:space-between}
.sk-desc{font-size:13px;color:var(--muted);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.sk-meta{font-size:12px;color:var(--muted);display:flex;flex-wrap:wrap;gap:4px 10px}
.sk-badge{font-size:11px;border-radius:8px;padding:0 6px;background:var(--surface-2,transparent);color:var(--text-2,inherit);border:1px solid var(--border,#ddd)}.sk-badge.relire{background:transparent;color:var(--warn,#8a5a00);border-color:var(--o-attn-line,#f3c64b)}
.sk-etoiles{display:inline-flex;gap:1px}.sk-etoiles button{border:0;background:none;padding:0 1px;cursor:pointer;font-size:16px;line-height:1;color:#c9c9c9}
.sk-etoiles button.p{color:#e8a400}.sk-etoiles button{color:var(--muted,#c9c9c9)}.sk-etoiles button.p{color:#e8a400}.sk-etoiles.petit button{font-size:12px}
.sk-switch{display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer}.sk-switch input{margin:0}
.sk-edit{position:fixed;inset:0;background:#0006;display:flex;justify-content:flex-end;z-index:50}
.sk-edit>div{background:var(--bg,#fff);color:var(--text,inherit);width:min(720px,100%);height:100%;overflow:auto;padding:14px 18px;box-sizing:border-box}
.sk-form{display:grid;grid-template-columns:minmax(90px,130px) 1fr;gap:8px 10px;align-items:start;margin:10px 0}.sk-form label{font-size:13px;color:var(--muted);padding-top:4px}
.sk-form input,.sk-form select,.sk-form textarea{width:100%;box-sizing:border-box;min-width:0}.sk-form textarea{min-height:90px}.sk-form textarea[name=corps]{min-height:320px;font-family:ui-monospace,monospace;font-size:13px}
.sk-actions{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
.sk-qui{font-size:11px;margin-right:4px;min-width:42px;display:inline-block}.sk-agents{font-size:12px}
.sk-avis{font-size:12px}.sk-avis>summary{cursor:pointer}.sk-avis-l{border-top:1px solid var(--border,#eee);padding:4px 0}.sk-avis-l a{color:var(--accent,inherit)}
.sk-hist{font-size:12px;color:var(--muted)}
@media (max-width:600px){.sk-form{grid-template-columns:1fr}.sk-page{padding:10px}}`;
  document.head.append(s);
}

const escDefaut = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** Étoiles cliquables : remplies seulement pour une vraie note (n), vides sinon. Pur. */
export function etoilesHtml(n, { type, nom, competence = null, petit = false, esc = escDefaut } = {}) {
  return `<span class="sk-etoiles${petit ? ' petit' : ''}" title="${n ? `${n}/5` : 'pas encore noté'} : clique pour noter">${[1, 2, 3, 4, 5].map(i => `<button data-noter="${i}" data-type="${type}" data-nom="${esc(nom)}"${competence ? ` data-comp="${esc(competence)}"` : ''} class="${n && i <= Math.round(n) ? 'p' : ''}" aria-label="${i} étoile(s)">★</button>`).join('')}</span>`;
}
/** Ligne de note d'une carte : « 4,2/5 · 3 avis » (avis entiers, réels) ; sans avis : « pas encore noté », étoiles vides
 *  (l'a priori sert au classement, pas à l'affichage) ; ta note seule (3 étoiles = aucun vote) : « ta note : 3/5 ». Pur. */
export function noteHtml(x, { type, esc = escDefaut } = {}) {
  const avis = Math.max(0, Math.round(Number(x.avis) || 0));
  const n = avis && x.etoiles ? x.etoiles : null;
  const texte = n ? `${String(n).replace('.', ',')}/5 · ${avis} avis` : x.ta_note ? `ta note : ${x.ta_note}/5 · pas encore d’avis` : 'pas encore noté';
  return `<span class="muted sk-qui">Toi</span>${etoilesHtml(n || x.ta_note || null, { type, nom: x.nom, esc })}<span class="muted sk-note" style="font-size:12px;margin-left:6px">${texte}</span>`;
}
const virgule = v => String(v).replace('.', ',');
/** « Agents : 3,8/5 · 4 avis » (moyenne des avis des fils, nombre entier) ; sans avis : « pas encore d’avis ». Pur. */
/** Revue de la semaine : un seul bloc replié, une ligne courte par élément (nom, raison, Ignorer / Voir). Pur. */
export function revueHtml(l, { esc = x => String(x ?? '') } = {}) {
  if (!l?.length) return '';
  return `<details class="sk-bloc sk-revue"><summary>Revue de la semaine (${l.length})</summary>${l.map(x => `<div class="sk-revue-l">
    <b>${esc(x.nom)}</b><span class="muted"> · ${esc(x.type === 'role' ? 'rôle' : 'skill')} · ${esc(x.raison || '')}</span>
    <span class="sk-actions"><button class="btn" data-relire="${esc(String(x.id))}" data-decision="refuser">Ignorer</button><button class="btn" data-ouvrir="${esc(x.nom)}" data-type="${esc(x.type || 'skill')}">Voir</button></span></div>`).join('')}</details>`;
}
export function agentsHtml(x) {
  const n = Math.max(0, Math.round(Number(x.agents?.n) || 0));
  return `<div class="sk-agents"><span class="muted sk-qui">Agents</span><span class="muted" style="font-size:12px">${n && x.agents.moyenne != null ? `${virgule(x.agents.moyenne)}/5 · ${n} avis` : 'pas encore d’avis'}</span></div>`;
}
/** Dépliant « Avis des agents » : les 5 derniers, avec le fil d'origine (lien). Pur. */
export function avisAgentsHtml(x, { esc = escDefaut } = {}) {
  const l = (x.avis_agents || []).slice(0, 5);
  if (!l.length) return '';
  return `<details class="sk-avis" data-stop><summary class="muted">Avis des agents (${l.length}${x.agents?.n > l.length ? ` sur ${x.agents.n}` : ''})</summary>${l.map(a => `<div class="sk-avis-l"><b>${a.note}/5</b> ${esc(a.retour || '(sans retour)')}
    <div class="muted" style="font-size:11px">${a.project_id ? `<a href="#/p/${encodeURIComponent(a.project_id)}/t/${encodeURIComponent(a.thread_id)}">${esc(a.titre || 'fil')}</a>` : esc(a.titre || 'fil')}${a.at ? ` · ${esc(new Date(a.at).toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR')))}` : ''}</div></div>`).join('')}</details>`;
}
/** Filtres de compétences : celles partagées par 2 éléments ou plus, le reste derrière « + n autres ». Pur. */
export function competencesHtml(liste, { choisie = '', ouvert = false, esc = escDefaut } = {}) {
  const l = (liste || []).filter(c => c && c.nom);
  if (!l.length) return '';
  const partagees = l.filter(c => c.n >= 2 || c.nom === choisie), autres = l.filter(c => !(c.n >= 2 || c.nom === choisie));
  const puce = c => `<button class="sk-chip${choisie === c.nom ? ' on' : ''}" data-comp-filtre="${esc(c.nom)}">${esc(c.nom)}<i>${c.n}</i></button>`;
  return `<span class="muted" style="font-size:12px;align-self:center">Compétences :</span>${partagees.map(puce).join('')}${autres.length
    ? (ouvert ? `${autres.map(puce).join('')}<button class="sk-chip plus" data-comp-plus="0">moins</button>` : `<button class="sk-chip plus" data-comp-plus="1">+ ${autres.length} autre${autres.length > 1 ? 's' : ''}</button>`) : ''}`;
}

export function veilleSkillsHtml({ semaine = {}, quoi_de_neuf: nouveautes = [], mcp = null }, { esc = escDefaut } = {}) {
  const { bilan, dernier, prochain, planifiee, suivi_actif, en_cours } = semaine;
  const date = valeur => esc(new Date(valeur).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR')));
  const source = valeur => {
    try { return new URL(valeur).protocol === 'https:' ? esc(valeur) : ''; } catch { return ''; }
  };
  const etat = suivi_actif ? 'Suivi automatique actif' : planifiee ? 'Planifié, suivi automatique inactif' : planifiee === false ? 'Passage automatique désactivé' : 'État du suivi inconnu';
  const passage = dernier ? `Dernier passage hebdomadaire le ${date(dernier)}` : 'Aucun passage hebdomadaire enregistré';
  const resultat = bilan?.catalogues_lus > 0
    ? `${bilan.catalogues_lus} collection(s) consultée(s) au dernier passage · ${bilan.quoi_de_neuf || 0} nouveauté(s)`
    : 'Aucun bilan de consultation des collections disponible pour le dernier passage';
  const suggestions = mcp?.suggestions || [];
  return `<details class="sk-bloc" open><summary>Veille des nouveautés, skills et MCP</summary>
    <div class="muted">${etat}${suivi_actif && prochain ? ` · prochain passage estimé le ${date(prochain)}` : ''}${en_cours ? ' · Passage en cours' : ''}</div>
    <div class="muted">${passage} · ${resultat}</div>
    ${bilan?.veille?.erreur ? `<p class="muted">Recherche de skills par besoin : ${esc(bilan.veille.erreur)}</p>` : ''}
    ${bilan?.erreurs?.length ? `<p class="muted">${bilan.erreurs.map(esc).join(' · ')}</p>` : ''}
    <div class="sk-actions"><button class="btn" id="sk-semaine" ${en_cours ? 'disabled' : ''}>Lancer le passage hebdomadaire</button><button class="btn" id="sk-veille-actualiser">Actualiser le bilan</button></div>
    <h4>Nouveautés enregistrées</h4>
    ${nouveautes.length ? nouveautes.map(n => {
      const lien = source(n.url);
      return `<div class="sk-relire"><b>${esc(n.nom)}</b> <span class="muted">· ${esc(n.depot)}${n.etoiles ? ` · ★ ${esc(n.etoiles)}` : ''}</span><div class="muted">${esc(n.description || '')}</div>
        ${lien ? `<div class="sk-actions"><a class="btn" href="${lien}" target="_blank" rel="noopener noreferrer">Lire la source</a><button class="btn" data-importer-url="${lien}">Importer pour relecture</button></div>` : ''}</div>`;
    }).join('') : '<p class="muted">Aucune nouveauté enregistrée.</p>'}
    <h4>Suggestions de serveurs MCP</h4>
    ${mcp == null ? '<p class="muted">Suggestions indisponibles.</p>' : suggestions.length ? suggestions.map(s => {
      const lien = source(s.url);
      return `<div class="sk-relire"><b>${esc(s.nom)}</b>${s.at ? ` <span class="muted">· ${date(s.at)}</span>` : ''}
        <div class="muted">${esc(s.description || '')}</div>
        ${lien ? `<a href="${lien}" target="_blank" rel="noopener noreferrer">Lire la source</a>` : ''}</div>`;
    }).join('') : '<p class="muted">Aucune suggestion de serveur MCP enregistrée.</p>'}</details>`;
}

export async function renderSkills(v, { api, esc, toast, focus = null }) {
  style();
  const $ = s => v.querySelector(s);
  const etoiles = (n, o = {}) => etoilesHtml(n, { ...o, esc });
  const ORIGINE = { integree: 'intégrée', 'a-toi': 'à toi', agent: 'écrite par un agent', importee: 'importée', projet: 'du projet' };
  const comp = c => `${c.nom}${c.niveau ? `:${c.niveau}` : ''}`;

  v.innerHTML = `<div class="sk-page">
    <div class="sk-tete"><h2>Skills et rôles</h2>
      <div class="sk-onglets"><button data-onglet="skill">Skills</button><button data-onglet="role">Rôles</button></div>
      <div class="sk-recherche"><input id="sk-q" type="search" placeholder="Chercher (nom, description, compétence)…" value="${esc(E.q)}"></div>
      <button class="btn" id="sk-nouvelle">Nouvelle skill</button><button class="btn" id="sk-importer">Importer une méthode</button>
    </div>
    <div class="sk-comps" id="sk-comps"></div>
    <div id="sk-relire"></div><div id="sk-revue"></div><div id="sk-neuf"></div>
    <div class="sk-grille" id="sk-grille"><div class="muted">Chargement…</div></div>
  </div>`;

  async function charger() {
    v.querySelectorAll('[data-onglet]').forEach(b => b.classList.toggle('on', b.dataset.onglet === E.type));
    let mcp;
    try { [E.page, mcp] = await Promise.all([
      api(`/api/skills-roles?type=${E.type}&q=${encodeURIComponent(E.q)}&competence=${encodeURIComponent(E.competence)}`),
      api('/api/classement').then(r => r.veille).catch(() => null),
    ]); }
    catch (e) { $('#sk-grille').innerHTML = `<div class="muted">${esc(e.message)}</div>`; return; }
    const P = E.page;
    $('#sk-comps').innerHTML = competencesHtml(P.competences, { choisie: E.competence, ouvert: E.toutesComp, esc });
    const rl = P.a_relire || [];
    $('#sk-relire').innerHTML = rl.length ? `<details class="sk-bloc" open><summary>À relire (${rl.length})</summary>${rl.map(x => `<div class="sk-relire">
        <div><b>${esc(x.titre || x.nom)}</b> <span class="sk-badge">${esc({ import: 'importée, désactivée', 'mise-a-jour': 'mise à jour proposée', revue: 'revue de la semaine', agent: 'active' }[x.genre] || x.genre)}</span></div>
        ${x.raison ? `<div class="muted">${esc(x.raison)}</div>` : ''}
        ${x.source ? `<div class="muted" style="font-size:12px">Source : ${esc(x.source)}${x.licence ? ` · licence ${esc(x.licence)}` : ''}</div>` : ''}
        ${x.retraits?.length || x.contenu?.retraits?.length ? `<div class="muted" style="font-size:12px">Retiré au nettoyage : ${esc([...(x.retraits || x.contenu.retraits)].join(', '))}</div>` : ''}
        ${x.recommandation ? `<div class="sk-reco">Avis d’un deuxième modèle (il recommande, tu décides) : ${esc(x.recommandation)}</div>` : ''}
        ${x.contenu?.corps ? `<details><summary class="muted">Texte proposé</summary><pre>${esc(x.contenu.corps)}</pre></details>` : ''}
        <div class="sk-actions">${x.genre === 'agent'
          ? `<button class="btn" data-relire="${esc(String(x.id))}" data-decision="vu">Garder</button><button class="btn" data-relire="${esc(String(x.id))}" data-decision="refuser">Désactiver</button>`
          : `${x.genre === 'revue' && !x.contenu ? '' : `<button class="btn primary" data-relire="${esc(String(x.id))}" data-decision="accepter">${x.genre === 'import' ? 'Valider et activer' : 'Appliquer'}</button>`}<button class="btn" data-relire="${esc(String(x.id))}" data-decision="refuser">${x.genre === 'import' ? 'Refuser' : 'Ignorer'}</button>${x.genre === 'revue' ? `<button class="btn" data-relire="${esc(String(x.id))}" data-decision="vu">Vu</button>` : ''}`}
          ${x.nom ? `<button class="btn" data-ouvrir="${esc(x.nom)}" data-type="${esc(x.type || 'skill')}">Voir</button>` : ''}</div></div>`).join('')}</details>` : '';
    $('#sk-revue').innerHTML = revueHtml(P.revue_semaine, { esc });
    $('#sk-neuf').innerHTML = veilleSkillsHtml({ ...P, mcp }, { esc });
    $('#sk-grille').innerHTML = P.cartes.length ? P.cartes.map(x => `<div class="sk-carte${x.actif ? '' : ' off'}" data-ouvrir="${esc(x.nom)}" data-type="${E.type}">
        <h4><span>${esc(x.titre ? `${x.titre}` : x.nom)}</span><label class="sk-switch" title="${esc(x.verrou || (x.statut === 'a_relire' ? 'à relire : « Valider et activer » dans À relire' : 'Activée : donnée aux agents'))}" data-stop><input type="checkbox" data-actif data-type="${E.type}" data-nom="${esc(x.nom)}" ${x.actif ? 'checked' : ''} ${x.verrou ? 'disabled' : ''}>${x.actif ? 'Activée' : 'Désactivée'}</label></h4>
        ${x.titre ? `<div class="muted" style="font-size:12px">${esc(x.nom)}</div>` : ''}
        <div class="sk-desc">${esc(x.description || '')}</div>
        <div class="sk-meta"><span class="sk-badge">${esc(ORIGINE[x.origine] || x.origine)}</span>${x.statut === 'a_relire' ? '<span class="sk-badge relire">à relire</span>' : ''}${x.exploration ? '<span class="sk-badge">à essayer</span>' : ''}
          ${x.moteur ? `<span>moteur : ${esc(x.moteur)}</span>` : ''}${x.effort ? `<span>effort : ${esc(x.effort)}</span>` : ''}<span>${x.usages || 0} utilisation(s)</span></div>
        ${x.competences.length ? `<div class="sk-meta">${x.competences.slice(0, 6).map(c => `<span class="sk-chip" title="${c.deduite ? 'déduite' : 'déclarée'}${c.etoiles ? ` · ${c.etoiles}/5` : ''}">${esc(comp(c))}${c.etoiles ? `<i>★${c.etoiles}</i>` : ''}</span>`).join('')}</div>` : ''}
        <div data-stop>${noteHtml(x, { type: E.type, esc })}</div>${agentsHtml(x)}${avisAgentsHtml(x, { esc })}
      </div>`).join('') : `<div class="muted">Rien ne correspond${E.q || E.competence ? ' à ta recherche' : ''}.</div>`;
    if (focus) { const f = focus; focus = null; ouvrir(E.type, f).catch(() => {}); }
  }

  // ---------------------------------------------------------------- Éditeur (panneau à droite)
  function panneau(html) {
    const d = document.createElement('div'); d.className = 'sk-edit'; d.innerHTML = `<div>${html}</div>`;
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-fermer]')) d.remove(); });
    v.append(d); return d;
  }
  const carte = (type, nom) => (E.page?.cartes || []).find(x => x.nom === nom) || null;
  async function ouvrir(type, nom) {
    const c = carte(type, nom) || {};
    if (type === 'role') {
      const r = await api(`/api/skills-roles/role/${encodeURIComponent(nom)}`);
      const d = panneau(`<div class="sk-actions"><button class="btn" data-fermer>← Fermer</button></div><h3>${esc(r.nom)} <span class="muted">(${esc(r.id)})</span></h3>
        <p class="muted">${esc(r.quand || '')}</p>${histo(c)}${notesComp(c, 'role')}
        <p class="muted" style="font-size:13px">Droits, outils et modèle restent ceux du rôle : ici tu retouches sa présentation, ses compétences et sa consigne (surcharge dans le projet choisi).</p>
        <form class="sk-form" id="sk-f-role">
          <label>Projet</label><input name="projet" value="jacquard" title="la retouche vaut pour ce projet et ses sous-projets">
          <label>Description</label><textarea name="description">${esc(r.description || '')}</textarea>
          <label>Quand</label><textarea name="quand">${esc(r.quand || '')}</textarea>
          <label>Compétences</label><input name="competences" value="${esc((r.competences || []).map(comp).join(', '))}" placeholder="recherche-web, comparatif-prix:expert">
          <label>Mots-clés</label><input name="mots" value="${esc((r.mots || []).join(', '))}">
          <label>Effort</label><input name="effort" value="${esc(r.effort || '')}" placeholder="bas, moyen, haut">
          <label>Ajout à la consigne</label><textarea name="consigne_ajout"></textarea>
          <span></span><div class="sk-actions"><button class="btn primary">Enregistrer</button></div>
        </form><details><summary class="muted">Consigne actuelle</summary><pre style="white-space:pre-wrap;font-size:12px">${esc(r.consigne || '')}</pre></details>`);
      d.querySelector('#sk-f-role').addEventListener('submit', async e => {
        e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
        if (!f.consigne_ajout) delete f.consigne_ajout;
        try { await api(`/api/skills-roles/role/${encodeURIComponent(nom)}`, { method: 'PUT', body: f }); toast('Rôle retouché'); d.remove(); charger(); } catch (err) { toast(err.message); }
      });
      return;
    }
    const k = await api(`/api/competences/${encodeURIComponent(c.portee || 'jacquard')}/${encodeURIComponent(nom)}`);
    const modifiable = !!k.modifiable;
    const d = panneau(`<div class="sk-actions"><button class="btn" data-fermer>← Fermer</button></div><h3>${esc(nom)}</h3>
      <div class="sk-meta"><span class="sk-badge">${esc(ORIGINE[c.origine] || c.origine || '')}</span>${k.source ? `<span>source : ${esc(k.source)}</span>` : ''}${k.maj_le ? `<span>mis à jour le ${esc(new Date(k.maj_le).toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR')))}</span>` : ''}</div>
      ${histo(c)}${notesComp(c, 'skill')}
      ${modifiable ? '' : '<p class="muted" style="font-size:13px">Skill intégrée : elle ne se modifie pas ici (tu peux la désactiver, ou en faire une copie à toi).</p>'}
      <form class="sk-form" id="sk-f-skill">
        <label>Description</label><textarea name="description" ${modifiable ? '' : 'readonly'}>${esc(k.description || '')}</textarea>
        <label>Compétences</label><input name="competences" value="${esc((c.competences || []).filter(x => !x.deduite).map(comp).join(', '))}" placeholder="recherche-web, comparatif-prix:expert" ${modifiable ? '' : 'readonly'}>
        <label>Moteur conseillé</label><input name="moteur" value="${esc(k.moteur || '')}" placeholder="claude:sonnet, antigravity:flash…" ${modifiable ? '' : 'readonly'}>
        <label>Effort conseillé</label><input name="effort" value="${esc(k.effort || '')}" placeholder="bas, moyen, haut" ${modifiable ? '' : 'readonly'}>
        <label>Méthode</label><textarea name="corps" ${modifiable ? '' : 'readonly'}>${esc(k.corps || '')}</textarea>
        <span></span><div class="sk-actions">${modifiable ? '<button class="btn primary">Enregistrer</button>' : ''}<button class="btn" type="button" id="sk-copier">Copier dans mes skills</button></div>
      </form>`);
    const f = d.querySelector('#sk-f-skill');
    f.addEventListener('submit', async e => {
      e.preventDefault(); const x = Object.fromEntries(new FormData(f));
      try { await api(`/api/competences/${encodeURIComponent(k.portee || c.portee)}/${encodeURIComponent(nom)}`, { method: 'PUT', body: { description: x.description, corps: x.corps, entete: { competences: x.competences, moteur: x.moteur, effort: x.effort } } }); toast('Skill enregistrée'); d.remove(); charger(); } catch (err) { toast(err.message); }
    });
    d.querySelector('#sk-copier').addEventListener('click', async () => {
      const n = prompt('Nom de la copie (minuscules-et-tirets)', `${nom}-perso`.slice(0, 40)); if (!n) return;
      const x = Object.fromEntries(new FormData(f));
      try { await api(`/api/competences/jacquard/${encodeURIComponent(n)}`, { method: 'PUT', body: { description: x.description, corps: x.corps, entete: { competences: x.competences, moteur: x.moteur, effort: x.effort } } }); toast(`Copie « ${n} » créée`); d.remove(); charger(); } catch (err) { toast(err.message); }
    });
  }
  const histo = c => (c.historique?.length ? `<div class="sk-hist">Historique : ${c.historique.map(h => `${esc(h.semaine)} · ${h.usages} util.${h.etoiles ? ` · ${h.etoiles}/5` : ''}`).join(' — ')}</div>` : '');
  const notesComp = (c, type) => (c.competences?.length ? `<div class="sk-bloc"><b style="font-size:13px">Note par compétence</b>${c.competences.map(k => `<div style="display:flex;gap:8px;align-items:center;font-size:13px;margin:3px 0"><span style="min-width:160px">${esc(comp(k))}${k.deduite ? ' <i class="muted">(déduite)</i>' : ''}</span>${etoiles(k.etoiles, { type, nom: c.nom, competence: k.nom, petit: true })}<span class="muted">${k.etoiles ? `${k.etoiles}/5` : ''} · ${k.usages || 0} util.</span></div>`).join('')}</div>` : '');

  function formNouvelle() {
    const d = panneau(`<div class="sk-actions"><button class="btn" data-fermer>← Fermer</button></div><h3>Nouvelle skill</h3>
      <form class="sk-form" id="sk-f-nouvelle">
        <label>Nom</label><input name="nom" required pattern="[a-z0-9][a-z0-9-]{1,39}" placeholder="comparatif-prix">
        <label>Quand l’utiliser</label><textarea name="description" required minlength="20" placeholder="Quand l’utilisateur demande de comparer des prix ou des offres"></textarea>
        <label>Compétences</label><input name="competences" placeholder="comparatif-prix, recherche-web">
        <label>Moteur conseillé</label><input name="moteur" placeholder="(facultatif)">
        <label>Effort conseillé</label><input name="effort" placeholder="(facultatif)">
        <label>Méthode</label><textarea name="corps" required placeholder="Les étapes, concrètes"></textarea>
        <span></span><div class="sk-actions"><button class="btn primary">Créer</button></div></form>`);
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault(); const x = Object.fromEntries(new FormData(e.target));
      try { await api(`/api/competences/jacquard/${encodeURIComponent(x.nom)}`, { method: 'PUT', body: { description: x.description, corps: x.corps, entete: { competences: x.competences, moteur: x.moteur, effort: x.effort } } }); toast('Skill créée'); d.remove(); charger(); } catch (err) { toast(err.message); }
    });
  }
  function formImporter(url = '') {
    const d = panneau(`<div class="sk-actions"><button class="btn" data-fermer>← Fermer</button></div><h3>Importer une méthode</h3>
      <p class="muted" style="font-size:13px">Rien n’est installé ni exécuté : Jacquard en fait une MÉTHODE réécrite (sans script, lien, commande ni bloc de code), notée avec sa source, et la range <b>désactivée</b> dans « À relire » jusqu’à ta validation.</p>
      <form class="sk-form" id="sk-f-importer">
        <label>Lien GitHub</label><input name="url" value="${esc(url)}" placeholder="un fichier SKILL.md sur github.com (facultatif)">
        <label>ou texte collé</label><textarea name="texte" placeholder="Colle ici la méthode (Markdown)"></textarea>
        <label>Nom</label><input name="nom" placeholder="(facultatif)">
        <label>Compétences</label><input name="competences" placeholder="(facultatif) recherche-web, comparatif-prix">
        <span></span><div class="sk-actions"><button class="btn primary">Importer</button></div></form><div id="sk-imp-res"></div>`);
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault(); const x = Object.fromEntries(new FormData(e.target)); const b = e.target.querySelector('button'); b.disabled = true; b.textContent = 'Réécriture…';
      try { const r = await api('/api/skills-roles/importer', { method: 'POST', body: x }); toast(`« ${r.nom} » importée, désactivée : à relire`); d.remove(); charger(); }
      catch (err) { d.querySelector('#sk-imp-res').innerHTML = `<p class="muted">${esc(err.message)}</p>`; b.disabled = false; b.textContent = 'Importer'; }
    });
  }

  // ---------------------------------------------------------------- Gestes
  let minuteur = null;
  v.addEventListener('input', e => { if (e.target.id === 'sk-q') { clearTimeout(minuteur); minuteur = setTimeout(() => { E.q = e.target.value; charger(); }, 250); } });
  v.addEventListener('change', async e => {
    const t = e.target; if (!t.matches('[data-actif]')) return;
    try { await api('/api/skills-roles/etat', { method: 'PUT', body: { type: t.dataset.type, nom: t.dataset.nom, actif: t.checked } }); toast(t.checked ? 'Activée' : 'Désactivée : plus donnée aux agents'); }
    catch (err) { toast(err.message); t.checked = !t.checked; }
    charger();
  });
  v.addEventListener('click', async e => {
    const t = e.target.closest('button,a,[data-ouvrir],[data-stop]'); if (!t) return;
    if (t.matches('[data-stop]') || t.closest('.sk-switch')) { if (!t.matches('button')) return; }
    if (t.dataset.onglet) { E.type = t.dataset.onglet; E.competence = ''; return charger(); }
    if (t.dataset.compPlus !== undefined) { E.toutesComp = t.dataset.compPlus === '1'; $('#sk-comps').innerHTML = competencesHtml(E.page?.competences, { choisie: E.competence, ouvert: E.toutesComp, esc }); return; }
    if (t.dataset.compFiltre !== undefined) { E.competence = E.competence === t.dataset.compFiltre ? '' : t.dataset.compFiltre; return charger(); }
    if (t.dataset.noter) {
      e.stopPropagation();
      try { await api('/api/skills-roles/noter', { method: 'POST', body: { type: t.dataset.type, nom: t.dataset.nom, etoiles: Number(t.dataset.noter), competence: t.dataset.comp || null } }); toast(`Noté ${t.dataset.noter}/5${t.dataset.comp ? ` pour ${t.dataset.comp}` : ''}`); v.querySelector('.sk-edit')?.remove(); charger(); } catch (err) { toast(err.message); }
      return;
    }
    if (t.dataset.relire) {
      try { await api(`/api/skills-roles/relire/${encodeURIComponent(t.dataset.relire)}`, { method: 'POST', body: { decision: t.dataset.decision } }); toast({ accepter: 'Validée', refuser: 'Écartée (rien n’est effacé)', vu: 'Noté' }[t.dataset.decision]); charger(); } catch (err) { toast(err.message); }
      return;
    }
    if (t.id === 'sk-nouvelle') return formNouvelle();
    if (t.id === 'sk-importer') return formImporter();
    if (t.dataset.importerUrl) return formImporter(t.dataset.importerUrl);
    if (t.id === 'sk-veille-actualiser') return charger();
    if (t.id === 'sk-semaine') {
      t.disabled = true;
      try { await api('/api/skills-roles/semaine', { method: 'POST', body: {} }); toast('Passage de la semaine lancé (quelques minutes)'); await charger(); }
      catch (err) { t.disabled = false; toast(err.message); }
      return;
    }
    if (t.dataset.ouvrir && !e.target.closest('[data-stop]')) { try { await ouvrir(t.dataset.type || E.type, t.dataset.ouvrir); } catch (err) { toast(err.message); } }
  });
  await charger();
}
