// Trois idées reprises de T3 Code (30/11/2026), côté interface :
//   1. « Voir les modifs » du fil : diff lisible fichier par fichier (ajouts et retraits colorés, gros fichiers repliés,
//      compteur +/−), « Valider » (commit local, message proposé par l'agent et modifiable), « Ouvrir la PR » (prépare une
//      carte d'accord : rien ne part avant ton clic sur cette carte). Serveur : server/modifs-fil.mjs.
//   2. Repère « ↔ passé à Sonnet » dans le fil quand le modèle change (événement bascule_modele, server/runner.mjs).
//   3. Demandes d'accord des sous-fils remontées dans le fil parent (même carte, même réponse, une seule décision) :
//      server/remontee-accords.mjs ; la carte elle-même est celle de « En attente de toi » (attenteCarte).

let X = null;   // { api, esc, ic, toast, S(), go(o), attenteCarte(d), recharger() }
let resume = null, resumeTid = null, minuteur = null;

export function installerModifsFil(ctx) {
  X = ctx;
  const top = document.querySelector('#top .top-right');
  if (top && !document.getElementById('modifs-btn')) {
    const b = document.createElement('button');
    b.className = 'icon-btn modifs-btn'; b.id = 'modifs-btn'; b.hidden = true; b.type = 'button';
    b.dataset.modifsOuvrir = '1'; b.title = 'Voir les modifs du fil (diff, valider, ouvrir la PR)'; b.setAttribute('aria-label', 'Voir les modifs du fil');
    top.prepend(b);
  }
  document.addEventListener('click', surClic);
}

/** Compteur du bouton : relu à l'ouverture d'un fil et après chaque réponse (regroupé). */
export function majModifs(delai = 300) {
  clearTimeout(minuteur);
  minuteur = setTimeout(async () => {
    const S = X.S(), t = S.thread, b = document.getElementById('modifs-btn');
    if (!b) return;
    if (!t || S.special || S.tab !== 'conv') { b.hidden = true; return; }
    let r; try { r = await X.api(`/api/threads/${t.id}/modifs?resume=1`); } catch { r = null; }
    if (X.S().thread?.id !== t.id) return;
    resume = r; resumeTid = t.id;
    if (!r?.depot) { b.hidden = true; return; }
    const n = r.nb_fichiers || 0, c = (r.commits || []).length;
    b.hidden = false;
    b.innerHTML = `${X.ic('file')}<span class="mf-pm">${n ? `<span class="aj">+${r.ajouts}</span><span class="re">−${r.retraits}</span>` : c ? `${c} commit${c > 1 ? 's' : ''}` : 'modifs'}</span>`;
    b.title = `Voir les modifs du fil : ${n} fichier${n > 1 ? 's' : ''} non validé${n > 1 ? 's' : ''}${c ? `, ${c} commit${c > 1 ? 's' : ''} sur ${r.depot.branche_fil}` : ''}`;
  }, delai);
}

const lignesHtml = f => (f.blocs || []).map((b, bi) => `<tbody class="l4-bloc">${bi ? `<tr class="l4-sep"><td colspan="4">⋯ ${X.esc(b.entete || '')}</td></tr>` : ''}${b.lignes.map(o => `<tr class="l4-l ${o.t === '+' ? 'aj' : o.t === '-' ? 're' : ''}"><td class="l4-na">${o.a ?? ''}</td><td class="l4-nb">${o.b ?? ''}</td><td class="l4-sg">${o.t === ' ' ? '' : o.t === '-' ? '−' : '+'}</td><td class="l4-code">${X.esc(o.l)}</td></tr>`).join('')}</tbody>`).join('');
function fichierHtml(f, i) {
  const tags = `${f.cree ? '<span class="tag">nouveau</span>' : ''}${f.supprime ? '<span class="tag warn">supprimé</span>' : ''}${f.renomme ? `<span class="tag">renommé de ${X.esc(f.ancien || '')}</span>` : ''}${f.sensible ? '<span class="tag warn">sensible</span>' : ''}${f.replie ? '<span class="tag">gros : replié</span>' : ''}`;
  const corps = f.sensible ? `<p class="muted l4-f-note">${X.esc(f.note)}</p>` : f.binaire ? `<p class="muted l4-f-note">${X.esc(f.note || 'Fichier binaire : pas de diff ligne à ligne.')}</p>`
    : (f.blocs || []).length ? `<table class="l4-t">${lignesHtml(f)}</table>${f.tronque ? '<p class="muted l4-f-note">Diff tronqué à l’affichage (le compteur reste exact).</p>' : ''}` : '<p class="muted l4-f-note">Aucune différence de texte.</p>';
  return `<details class="l4-f mf-f" data-mf-f="${i}"${f.replie ? '' : ' open'}><summary><span class="l4-f-nom">${X.esc(f.rel)}</span>${tags}<span class="l4-pm"><span class="aj">+${f.ajouts || 0}</span> <span class="re">−${f.retraits || 0}</span></span></summary>${corps}</details>`;
}

export async function ouvrirModifs() {
  const S = X.S(), t = S.thread; if (!t) return;
  const md = document.getElementById('modal');
  md.innerHTML = `<div class="dialog l4-diff mf-dlg"><div class="dialog-h">Modifs du fil</div><div class="dialog-b"><p class="muted">Chargement…</p></div></div>`; md.hidden = false;
  let d; try { d = await X.api(`/api/threads/${t.id}/modifs`); } catch (e) { md.querySelector('.dialog-b').innerHTML = `<p class="muted">${X.esc(e.message)}</p>`; return; }
  if (!d.depot) { md.querySelector('.dialog-b').innerHTML = `<p class="muted">${X.esc(d.refus || 'Ce fil n’a pas de dépôt git.')}</p>`; return; }
  const fichiers = d.fichiers || [], dp = d.depot, commits = d.commits || [];
  const prPossible = (dp.distants || []).length && commits.length && !d.non_commite;
  md.innerHTML = `<div class="dialog l4-diff mf-dlg" role="dialog" aria-label="Modifs du fil">
    <div class="l4-diff-h"><b>Modifs du fil</b><span class="mf-tot"><span class="aj">+${d.ajouts}</span> <span class="re">−${d.retraits}</span> · ${fichiers.length} fichier${fichiers.length > 1 ? 's' : ''}</span><span class="muted">branche <code>${X.esc(dp.branche_fil)}</code>${dp.sur_branche_fil ? '' : ' (créée au premier « Valider »)'}${dp.base ? ` → <code>${X.esc(dp.base)}</code>` : ''}</span><span class="grow"></span>
      <button class="btn sm ghost" data-mf-tout="1" title="Tout déplier">Tout déplier</button><button class="btn sm ghost" data-mf-tout="0" title="Tout replier">Tout replier</button><button class="icon-btn" data-mf-fermer title="Fermer (Échap)">${X.ic('x')}</button></div>
    <div class="l4-diff-b">${d.note ? `<p class="muted mf-note">${X.esc(d.note)}</p>` : ''}${fichiers.length ? fichiers.map(fichierHtml).join('') : '<p class="muted mf-note">Rien à valider : tout est commité.</p>'}
      ${commits.length ? `<div class="mf-commits"><b>Commits du fil</b> (pas encore dans ${X.esc(dp.base || 'la base')})<ul>${commits.slice(0, 30).map(c => `<li><code>${X.esc(c.hash)}</code> ${X.esc(c.sujet)}</li>`).join('')}</ul></div>` : ''}</div>
    <div class="l4-diff-f mf-f-bas">
      ${d.non_commite ? `<label class="mf-msg">Message de commit <span class="muted">(${d.message_propose?.source === 'agent' ? 'proposé par l’agent' : d.message_propose?.source === 'bilan' ? 'tiré de la dernière réponse' : 'proposé par Jacquard'}, modifiable)</span><textarea id="mf-message" rows="2">${X.esc(d.message_propose?.message || '')}</textarea></label>
      <button class="btn primary" id="mf-valider">Valider (commit local)</button>` : ''}
      ${commits.length ? `<div class="mf-pr"><label>Titre de la PR<input id="mf-pr-titre" value="${X.esc(commits[0]?.sujet || d.message_propose?.message || '')}"></label><label>Texte<textarea id="mf-pr-corps" rows="3">${X.esc(commits.map(c => `- ${c.sujet}`).join('\n'))}</textarea></label>
        <button class="btn" id="mf-pr"${prPossible ? '' : ' disabled'} title="${prPossible ? 'Prépare une carte « Vers l’extérieur » : la PR ne part qu’à ton clic sur cette carte' : !(dp.distants || []).length ? 'Pas de dépôt distant (git remote)' : 'Valide d’abord les modifications en cours'}">Ouvrir la PR…</button>
        <span class="muted mf-pr-note">Vers l’extérieur : une carte d’accord est créée, avec le commit, le titre et le texte figés. Rien ne part avant ton clic sur la carte.</span></div>` : ''}
      <span class="grow"></span><button class="btn" data-mf-fermer>Fermer</button></div></div>`;
}

async function valider(b) {
  const t = X.S().thread; if (!t) return;
  const message = document.getElementById('mf-message')?.value || '';
  b.disabled = true;
  try { const r = await X.api(`/api/threads/${t.id}/modifs/valider`, { method: 'POST', body: { message } }); X.toast(r.rien ? r.message : `Validé : commit ${r.commit} sur ${r.branche}`); }
  catch (e) { X.toast(e.message, 'bad'); b.disabled = false; return; }
  majModifs(0); ouvrirModifs();
}
async function preparerPR(b) {
  const t = X.S().thread; if (!t) return;
  b.disabled = true;
  try {
    const r = await X.api(`/api/threads/${t.id}/modifs/pr`, { method: 'POST', body: { titre: document.getElementById('mf-pr-titre')?.value || '', corps: document.getElementById('mf-pr-corps')?.value || '' } });
    X.toast(r.deja ? `Carte ${r.carte} déjà prête : valide-la pour ouvrir la PR` : `Carte ${r.carte} créée : la PR part seulement si tu la valides`);
    const md = document.getElementById('modal'); md.hidden = true; md.innerHTML = '';
    location.hash = `#/attente/${r.demande}`;
  } catch (e) { X.toast(e.message, 'bad'); b.disabled = false; }
}

function surClic(e) {
  const t = e.target;
  if (t.closest?.('[data-modifs-ouvrir]')) { e.preventDefault(); return ouvrirModifs(); }
  const dlg = t.closest?.('.mf-dlg'); if (!dlg) return;
  if (t.closest('[data-mf-fermer]')) { const md = document.getElementById('modal'); md.hidden = true; md.innerHTML = ''; return; }
  const tout = t.closest('[data-mf-tout]'); if (tout) { dlg.querySelectorAll('details.mf-f').forEach(d => d.open = tout.dataset.mfTout === '1'); return; }
  const v = t.closest('#mf-valider'); if (v) return valider(v);
  const p = t.closest('#mf-pr'); if (p) return preparerPR(p);
}

// ---------- Repère de changement de modèle ----------
export function basculeHtml(m, meta, heure) {
  const b = meta.bascule_modele || {};
  const de = b.de ? [b.de.provider, b.de.model].filter(Boolean).join(' · ') : '';
  return `<div class="m-ev mf-bascule" title="Le modèle a changé${de ? ` (avant : ${X.esc(de)})` : ''} : il a reçu un résumé du fil (décisions, fichiers, état) et les derniers messages en entier"><span class="m-ev-l"></span><b>${X.esc(m.content)}</b>${heure}<span class="m-ev-l"></span></div>`;
}

// ---------- Demandes des sous-fils, remontées dans ce fil ----------
export function remonteesHtml() {
  const S = X.S(), t = S.thread; if (!t) return '';
  const l = (S.demandes || []).filter(d => d.statut === 'ouverte' && d.thread_id !== t.id && Array.isArray(d.chaine_fils) && d.chaine_fils.includes(t.id));
  if (!l.length) return '';
  return `<section class="mf-remontees" aria-label="Demandes de tes sous-fils"><div class="mf-rem-h">${X.ic('arrowup')}<b>${l.length === 1 ? 'Un sous-fil attend ta réponse' : `${l.length} demandes de sous-fils attendent ta réponse`}</b><span class="muted">répondre ici = répondre dans le sous-fil (une seule décision)</span></div>
    ${l.map(d => { const sf = d.sous_fil || {}; return `<div class="mf-rem" data-rem-q="${d.id}"><div class="mf-rem-o">${X.esc(sf.role || 'sous-fil')} · <button class="lien-btn" data-goto-thread="${X.esc(sf.project_id || d.project_id)}:${X.esc(sf.id || d.thread_id)}" title="Ouvrir le sous-fil">« ${X.esc(sf.titre || d.fil || 'sous-fil')} »</button>${sf.niveau > 1 ? `<span class="muted"> (niveau ${sf.niveau})</span>` : ''} demande :</div>${X.attenteCarte(d)}</div>`; }).join('')}</section>`;
}
