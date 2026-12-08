// Lot 4 (29/11/2026) : ce qui tourne autour d'un tour de conversation, à la Cursor / Claude Code / Antigravity.
//   - Point de restauration sur chaque message de l’utilisateur (↶) : revenir avant ce message, conversation et fichiers.
//   - « N fichiers modifiés » sous une réponse : diff par fichier ; un clic sur une ligne pour la commenter, puis
//     « Envoyer à l'agent » (Cline, Kilo, Claude Code).
//   - Plan commentable : réponse d'un tour en mode Plan → étapes numérotées, un commentaire par étape, « Continuer ».
//   - Panneau « À côté » (/side, Cursor) : une question à côté du fil, en lecture seule, sans casser le fil.
//   - Sous-fils de ce fil (modèle, état, dernière activité, lien) en tête de l'onglet « En dessous ».
// Côté serveur : server/tours.mjs (routes /api/tours/…) et le paramètre mode_tour de POST /api/threads/:id/messages.

import { nettoyerReponse } from '/nettoyer-reponse.js';
import { segmenterTechnique, blocTechniqueHtml } from '/replis-techniques.js'; // fiche 16 : blocs techniques repliés

let X = null; // { api, esc, md, ic, toast, confirmer, S, envoyer(texte, mode), mettreSaisie(texte), rerendre(), recharger(), provName, ago, etatHtml }
const ECRITURE = /^(Edit|Write|MultiEdit|NotebookEdit|ecrire_fichier)$/;
const COMM_PLAN = new Map(); // id du message → Map(n° d'étape → commentaire)

export function installerTours(ctx) {
  X = ctx;
  document.addEventListener('click', surClic);
}

const metaDe = m => { try { return typeof m.meta === 'string' ? JSON.parse(m.meta || 'null') : m.meta; } catch { return null; } };

// ---------- Bouton « point de restauration » sur un message de l’utilisateur ----------
export function boutonRestaurer(m) {
  if (!m || m._etat || m.masque || typeof m.id !== 'number') return '';
  return `<button class="l4-rest" data-l4-restaurer="${m.id}" title="Point de restauration : revenir avant ce message (conversation et fichiers)" aria-label="Revenir avant ce message">↶</button>`;
}
// Petit repère sous un message envoyé en mode Question ou Plan.
export function marqueMode(m) {
  const mt = metaDe(m)?.mode_tour;
  if (!mt) return '';
  return `<span class="l4-mode-tag" title="${mt === 'plan' ? 'Mode Plan : l’agent lit et propose un plan, sans rien modifier' : 'Mode Question : lecture seule, aucune modification'}">${mt === 'plan' ? 'Plan' : 'Question'} · lecture seule</span>`;
}

// ---------- « N fichiers modifiés » sous une réponse ----------
const cheminOutil = t => { const i = t.input || {}; return i.file_path || i.notebook_path || i.chemin || i.path || ''; };
export function modifsHtml(m, tools = []) {
  const ec = tools.filter(t => ECRITURE.test(t.name) && !t.error);
  if (!ec.length || typeof m.id !== 'number') return '';
  const n = new Set(ec.map(cheminOutil).filter(Boolean)).size || ec.length;
  return `<button class="l4-modifs" data-l4-diff="${m.id}" title="Voir ce qui a changé, fichier par fichier, et commenter une ligne pour l’agent">${X.ic('file')}<span>${n} fichier${n > 1 ? 's' : ''} modifié${n > 1 ? 's' : ''}</span><span class="l4-voir">voir les changements</span></button>`;
}

// ---------- Plan commentable ----------
function userAvant(m) {
  const l = X.S().messages || []; const i = l.indexOf(m);
  for (let k = (i < 0 ? l.length : i) - 1; k >= 0; k--) { const u = l[k]; if (u.role === 'user' && u.author === 'proprio') return u; if (u.role === 'assistant' && u.author !== 'verificateur' && !metaDe(u)?.debut_de_reponse) { /* réponse précédente : on continue jusqu'au message de l’utilisateur */ } }
  return null;
}
function estDernierPlan(m) {
  const l = X.S().messages || []; const i = l.indexOf(m);
  return i >= 0 && !l.slice(i + 1).some(x => x.role === 'user' && x.author === 'proprio');
}
/** Étapes « 1. … » d'un texte : { intro, etapes: [{ n, texte }], suite } ; null s'il n'y a pas au moins deux étapes. */
export function etapesPlan(texte) {
  const lignes = String(texte || '').split('\n');
  const intro = [], etapes = [], suite = [];
  let cur = null, fini = false, blanc = false;
  for (const l of lignes) {
    const mm = !fini && /^(\d{1,2})[.)]\s+(.*)$/.exec(l);
    if (mm) { cur = { n: Number(mm[1]), lignes: [mm[2]] }; etapes.push(cur); blanc = false; continue; }
    if (!cur) { intro.push(l); continue; }
    if (fini) { suite.push(l); continue; }
    if (!l.trim()) { blanc = true; cur.lignes.push(l); continue; }
    // Après une ligne vide, une ligne non indentée qui n'est pas une puce : fin de la liste.
    if (blanc && !/^\s/.test(l) && !/^[-*+]\s/.test(l)) { fini = true; suite.push(l); continue; }
    blanc = false; cur.lignes.push(l);
  }
  if (etapes.length < 2) return null;
  return { intro: intro.join('\n').trim(), etapes: etapes.map(e => ({ n: e.n, texte: e.lignes.join('\n').trim() })), suite: suite.join('\n').trim() };
}
export function estPlan(m) {
  if (m.role !== 'assistant' || m.author === 'verificateur') return false;
  const u = userAvant(m);
  if (metaDe(u)?.mode_tour === 'plan') return true;
  // Jacquard patron réglé en mode Plan (menu des modes) : la dernière réponse est un plan.
  const t = X.S().thread; return !!(t?.permissions === 'plan' && X.estPatron?.() && estDernierPlan(m));
}
/** Corps d'une réponse : la carte du plan si c'en est un, sinon le Markdown habituel. */
// Lignes techniques (« Utilise l'outil mcp__… », blocs de code vides, « Statut : PAS FINI ») : retirées de l'affichage
// seulement (web/nettoyer-reponse.js) ; le message en base reste entier.
export function corpsReponse(m) {
  const texte = nettoyerReponse(m.content);
  // Fiche 16 : preuve, badge « Non vérifié » et bilans techniques repliés en une ligne grise (le texte en base reste entier).
  const segs = segmenterTechnique(texte);
  const defaut = segs.map((s, k) => s.type === 'technique' ? blocTechniqueHtml(s, { md: X.md, esc: X.esc, cle: `t${m.id}-${k}`, ouv: X.ouv }) : `<div class="m-body">${X.md(s.texte)}</div>`).join('');
  if (!estPlan(m)) return defaut;
  const p = etapesPlan(texte); if (!p) return defaut;
  const c = COMM_PLAN.get(m.id) || new Map();
  const actif = estDernierPlan(m) && !X.S().busy?.has?.(m.thread_id);
  const nb = [...c.values()].filter(Boolean).length;
  return `${p.intro ? `<div class="m-body">${X.md(p.intro)}</div>` : ''}<div class="l4-plan" data-l4-plan="${m.id}">
    <div class="l4-plan-h">${X.ic('tree') || ''}<b>Plan proposé</b><span class="muted">${p.etapes.length} étapes${actif ? ' · commente une étape, puis Continuer' : ''}</span></div>
    <ol class="l4-etapes">${p.etapes.map((e, i) => `<li class="l4-etape${c.get(i) ? ' commentee' : ''}"><span class="l4-num">${e.n}</span><div class="l4-et-t">${X.md(e.texte)}${c.get(i) ? `<div class="l4-comm"><b>Ton commentaire :</b> ${X.esc(c.get(i))}</div>` : ''}</div>${actif ? `<button class="btn sm ghost l4-et-b" data-l4-commenter="${m.id}|${i}" title="Commenter cette étape">${c.get(i) ? 'Modifier' : 'Commenter'}</button>` : ''}</li>`).join('')}</ol>
    ${actif ? `<div class="l4-plan-f"><span class="muted">${nb ? `${nb} commentaire${nb > 1 ? 's' : ''}` : 'Aucun commentaire'}</span><span class="grow"></span><button class="btn sm" data-l4-plan-revoir="${m.id}" ${nb ? '' : 'disabled'} title="L’agent refait le plan en tenant compte de tes commentaires (toujours sans rien modifier)">Revoir le plan</button><button class="btn sm primary" data-l4-plan-continuer="${m.id}" title="L’agent exécute ce plan (avec tes commentaires)">Continuer</button></div>` : ''}
  </div>${p.suite ? `<div class="m-body">${X.md(p.suite)}</div>` : ''}`;
}
function texteCommentaires(m) {
  const p = etapesPlan(m.content), c = COMM_PLAN.get(m.id) || new Map();
  return [...c.entries()].filter(([, v]) => v).sort((a, b) => a[0] - b[0]).map(([i, v]) => `- Étape ${p?.etapes[i]?.n ?? i + 1} (« ${String(p?.etapes[i]?.texte || '').split('\n')[0].replace(/[*_`]/g, '').slice(0, 80)} ») : ${v}`).join('\n');
}

// ---------- Fenêtre « commenter » (étape d'un plan) ----------
function boiteTexte({ titre, sous = '', valeur = '', ok = 'Enregistrer', retirer = false }) {
  return new Promise(fin => {
    const md = document.getElementById('modal');
    md.innerHTML = `<form class="dialog l4-boite"><div class="dialog-h">${X.esc(titre)}</div><div class="dialog-b">${sous ? `<div class="l4-sous">${sous}</div>` : ''}<textarea class="l4-ta" rows="4" placeholder="Ton commentaire pour l’agent…">${X.esc(valeur)}</textarea></div>
      <div class="dialog-f">${retirer ? '<button type="button" class="btn ghost" data-r="retirer">Retirer</button><span class="grow"></span>' : ''}<button type="button" class="btn" data-r="annuler">Annuler</button><button class="btn primary">${X.esc(ok)}</button></div></form>`;
    md.hidden = false;
    const ta = md.querySelector('textarea'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    const fermer = v => { md.hidden = true; md.innerHTML = ''; fin(v); };
    md.querySelector('form').onsubmit = e => { e.preventDefault(); fermer(ta.value.trim()); };
    ta.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); fermer(ta.value.trim()); } if (e.key === 'Escape') { e.preventDefault(); fermer(null); } };
    md.querySelector('[data-r="annuler"]').onclick = () => fermer(null);
    md.querySelector('[data-r="retirer"]')?.addEventListener('click', () => fermer(''));
    md.onclick = e => { if (e.target === md) fermer(null); };
  });
}

// ---------- Diff d'une réponse ----------
const COMM_DIFF = []; // { msg, rel, ligne, extrait, texte }
async function ouvrirDiff(msgId) {
  const md = document.getElementById('modal');
  md.innerHTML = `<div class="dialog l4-diff"><div class="dialog-h">Changements de cette réponse</div><div class="dialog-b"><p class="muted">Chargement…</p></div></div>`; md.hidden = false;
  let d; try { d = await X.api(`/api/tours/messages/${msgId}/diff`); } catch (e) { md.querySelector('.dialog-b').innerHTML = `<p class="muted">${X.esc(e.message)}</p>`; return; }
  COMM_DIFF.length = 0;
  const lignesHtml = (f, fi) => (f.blocs || []).map((b, bi) => `<tbody class="l4-bloc">${bi ? '<tr class="l4-sep"><td colspan="4">⋯</td></tr>' : ''}${b.lignes.map(o => `<tr class="l4-l ${o.t === '+' ? 'aj' : o.t === '-' ? 're' : ''}" data-l4-ligne="${fi}|${o.b ?? ''}|${o.a ?? ''}" title="Cliquer pour commenter cette ligne"><td class="l4-na">${o.a ?? ''}</td><td class="l4-nb">${o.b ?? ''}</td><td class="l4-sg">${o.t === ' ' ? '' : o.t === '-' ? '−' : '+'}</td><td class="l4-code">${X.esc(o.l)}</td></tr>`).join('')}</tbody>`).join('');
  const fichiers = d.fichiers || [];
  md.innerHTML = `<div class="dialog l4-diff" role="dialog" aria-label="Changements de cette réponse">
    <div class="l4-diff-h"><b>Changements de cette réponse</b><span class="muted">${fichiers.length} fichier${fichiers.length > 1 ? 's' : ''} · clique une ligne pour la commenter</span><span class="grow"></span><button class="icon-btn" data-l4-fermer title="Fermer (Échap)">${X.ic('x')}</button></div>
    <div class="l4-diff-b">${fichiers.length ? fichiers.map((f, fi) => `<details class="l4-f" open data-fi="${fi}"><summary><span class="l4-f-nom">${X.esc(f.rel)}</span>${f.cree ? '<span class="tag">nouveau</span>' : ''}${f.supprime ? '<span class="tag warn">plus là</span>' : ''}<span class="l4-pm">${f.ajouts != null ? `<span class="aj">+${f.ajouts}</span> <span class="re">−${f.retraits}</span>` : ''}</span><span class="muted l4-f-etat">${X.esc(f.etat || '')}</span></summary>
        ${f.binaire ? '<p class="muted l4-f-note">Fichier binaire : pas de diff ligne à ligne.</p>' : f.trop_gros ? '<p class="muted l4-f-note">Fichier trop gros pour un diff.</p>' : f.remplace ? '<p class="muted l4-f-note">Fichier presque entièrement réécrit : diff trop long pour être utile.</p>' : (f.blocs || []).length ? `<table class="l4-t">${lignesHtml(f, fi)}</table>` : '<p class="muted l4-f-note">Aucune différence de texte (fichier réécrit à l’identique).</p>'}${f.note ? `<p class="muted l4-f-note">${X.esc(f.note)}</p>` : ''}</details>`).join('')
      : '<p class="muted" style="padding:12px 16px">Aucune copie d’avant enregistrée pour cette réponse (modifications faites hors du garde, ou copies effacées).</p>'}</div>
    <div class="l4-diff-f"><div id="l4-comms" class="l4-comms"></div><span class="grow"></span><button class="btn" data-l4-fermer>Fermer</button><button class="btn primary" id="l4-envoyer-comms" disabled>Envoyer à l’agent</button></div></div>`;
  const dlg = md.querySelector('.l4-diff');
  const rendreComms = () => {
    md.querySelector('#l4-comms').innerHTML = COMM_DIFF.map((c, i) => `<span class="l4-chip">${X.esc(c.rel)}:${c.ligne || '—'} <button class="x" data-l4-comm-x="${i}" title="Retirer">×</button></span>`).join('');
    const b = md.querySelector('#l4-envoyer-comms'); b.disabled = !COMM_DIFF.length; b.textContent = COMM_DIFF.length ? `Envoyer à l’agent (${COMM_DIFF.length})` : 'Envoyer à l’agent';
    md.querySelectorAll('tr.l4-l').forEach(tr => tr.classList.toggle('commentee', COMM_DIFF.some(c => c.cle === tr.dataset.l4Ligne)));
  };
  dlg.addEventListener('click', e => {
    const x = e.target.closest('[data-l4-comm-x]'); if (x) { COMM_DIFF.splice(Number(x.dataset.l4CommX), 1); rendreComms(); return; }
    if (e.target.closest('[data-l4-fermer]')) { md.hidden = true; md.innerHTML = ''; return; }
    if (e.target.closest('.l4-cbox')) return;
    const tr = e.target.closest('tr.l4-l'); if (!tr) return;
    // Une ligne → une petite zone de commentaire juste dessous (comme une revue de code).
    md.querySelectorAll('tr.l4-cbox').forEach(r => r.remove());
    const [fi, nb, na] = tr.dataset.l4Ligne.split('|');
    const f = fichiers[Number(fi)], ligne = nb || na;
    const ex = COMM_DIFF.find(c => c.cle === tr.dataset.l4Ligne);
    const r = document.createElement('tr'); r.className = 'l4-cbox';
    r.innerHTML = `<td colspan="4"><div class="l4-cbox-i"><textarea rows="2" placeholder="Commentaire sur ${X.esc(f.rel)}, ligne ${X.esc(ligne)}${nb ? '' : ' (supprimée)'}… (Ctrl+Entrée)">${X.esc(ex?.texte || '')}</textarea><div class="l4-cbox-b"><button class="btn sm" data-a="annuler">Annuler</button><button class="btn sm primary" data-a="ok">Ajouter</button></div></div></td>`;
    tr.after(r);
    const ta = r.querySelector('textarea'); ta.focus();
    const valider = () => {
      const t = ta.value.trim();
      const i = COMM_DIFF.findIndex(c => c.cle === tr.dataset.l4Ligne);
      if (i >= 0) COMM_DIFF.splice(i, 1);
      if (t) COMM_DIFF.push({ cle: tr.dataset.l4Ligne, msg: msgId, rel: f.rel, ligne: ligne ? Number(ligne) : null, supprimee: !nb, extrait: tr.querySelector('.l4-code').textContent, texte: t });
      r.remove(); rendreComms();
    };
    r.querySelector('[data-a="ok"]').onclick = valider;
    r.querySelector('[data-a="annuler"]').onclick = () => r.remove();
    ta.onkeydown = ev => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); valider(); } if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); r.remove(); } };
  });
  md.querySelector('#l4-envoyer-comms').onclick = async () => {
    if (!COMM_DIFF.length) return;
    const texte = `Commentaires sur tes modifications :\n\n${COMM_DIFF.map(c => `**${c.rel}${c.ligne ? `, ligne ${c.ligne}` : ''}**${c.supprimee ? ' (ligne supprimée)' : ''}\n\`\`\`\n${c.extrait}\n\`\`\`\n${c.texte}`).join('\n\n')}\n\nCorrige en tenant compte de ces commentaires.`;
    md.hidden = true; md.innerHTML = ''; COMM_DIFF.length = 0;
    await X.envoyer(texte, 'msg');
  };
  md.onclick = e => { if (e.target === md) { md.hidden = true; md.innerHTML = ''; } };
  rendreComms();
}

// ---------- Restauration ----------
async function restaurer(id) {
  let a; try { a = await X.api(`/api/tours/messages/${id}/restauration`); } catch (e) { return X.toast(e.message, 'bad'); }
  if (a.en_cours) return X.toast('Une réponse est en cours : arrête-la d’abord', 'warn');
  if (!a.messages) return X.toast('Rien à défaire après ce point', 'warn');
  const md = document.getElementById('modal');
  const f = a.fichiers || [];
  md.innerHTML = `<form class="dialog l4-boite"><div class="dialog-h">Revenir avant ce message ?</div><div class="dialog-b">
    <p>Ce message et la suite (${a.messages} message${a.messages > 1 ? 's' : ''}) sont archivés : le modèle ne les voit plus, rien n’est supprimé, et tu peux annuler ce retour. Ton message revient dans la zone de saisie.</p>
    ${f.length ? `<label class="l4-case"><input type="checkbox" id="l4-rf" checked> Remettre aussi les fichiers comme avant (${f.length})</label><ul class="l4-rliste">${f.slice(0, 12).map(x => `<li><code>${X.esc(x.rel)}</code> <span class="muted">${X.esc(x.action)}</span></li>`).join('')}${f.length > 12 ? `<li class="muted">… et ${f.length - 12} autre(s)</li>` : ''}</ul>` : '<p class="muted">Aucun fichier modifié depuis ce point.</p>'}
    </div><div class="dialog-f"><button type="button" class="btn" data-r="non">Annuler</button><button class="btn primary">Revenir ici</button></div></form>`;
  md.hidden = false;
  const fermer = () => { md.hidden = true; md.innerHTML = ''; };
  md.querySelector('[data-r="non"]').onclick = fermer;
  md.onclick = e => { if (e.target === md) fermer(); };
  md.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const fichiers = !!md.querySelector('#l4-rf')?.checked;
    fermer();
    try {
      const r = await X.api(`/api/tours/messages/${id}/restaurer`, { method: 'POST', body: { fichiers } });
      X.toast(`Revenu avant ce message : ${r.masques} message(s) archivé(s)${r.fichiers?.length ? `, ${r.fichiers.length} fichier(s) remis` : ''}`);
      await X.recharger();
      if (r.texte) X.mettreSaisie(r.texte.replace(/\n*\[Pièces jointes, dans le dossier du projet : .+?\]\s*$/, ''));
    } catch (err) { X.toast(err.message, 'bad'); }
  };
  md.querySelector('button.primary').focus();
}

// ---------- Panneau « À côté » (/side) ----------
const COTE = { attenteJusqua: 0, ouvert: false, parent: null, fil: null, msgs: [], liste: [], minuteur: null, occupe: false };
function panneauCote() {
  let el = document.getElementById('l4-cote');
  if (!el) {
    el = document.createElement('aside'); el.id = 'l4-cote'; el.setAttribute('aria-label', 'Question à côté');
    el.innerHTML = `<header class="l4-cote-h"><b>À côté</b><span class="muted">lecture seule · le fil n’est pas touché</span><span class="grow"></span><button class="icon-btn" data-l4-cote-nouveau title="Nouvelle question à côté">${X.ic('edit')}</button><button class="icon-btn" data-l4-cote-fermer title="Fermer (Échap)">${X.ic('x')}</button></header>
      <div class="l4-cote-liste"></div><div class="l4-cote-b"></div>
      <form class="l4-cote-f"><textarea rows="2" placeholder="Une question à côté… (Entrée)"></textarea><button class="send" title="Envoyer">${X.ic('up')}</button></form>`;
    document.body.append(el);
    el.addEventListener('keydown', e => { if (e.key === 'Escape' && COTE.ouvert) { e.preventDefault(); e.stopPropagation(); fermerCote(); } }); // Échap partout dans le panneau, pas seulement dans la saisie
    const ta = el.querySelector('textarea');
    el.querySelector('form').onsubmit = e => { e.preventDefault(); poserCote(ta.value); };
    ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); poserCote(ta.value); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fermerCote(); } };
  }
  return el;
}
export async function ouvrirCote(question = '') {
  const t = X.S().thread; if (!t) return X.toast('Ouvre d’abord un fil', 'warn');
  const el = panneauCote(); el.classList.add('ouvert'); COTE.ouvert = true;
  if (COTE.parent !== t.id) { COTE.parent = t.id; COTE.fil = null; COTE.msgs = []; }
  await chargerCote(); if (COTE.occupe) suivreCote();
  if (question.trim()) await poserCote(question);
  else el.querySelector('textarea').focus();
}
export function fermerCote() { document.getElementById('l4-cote')?.classList.remove('ouvert'); COTE.ouvert = false; clearTimeout(COTE.minuteur); }
async function poserCote(q) {
  q = String(q || '').trim(); if (!q) return;
  const el = panneauCote(); const ta = el.querySelector('textarea');
  const S = X.S();
  try {
    const r = await X.api('/api/tours/cote', { method: 'POST', body: { fil: COTE.parent, cote: COTE.fil || undefined, text: q, sel: S.sel, effort: S.effort || null } });
    ta.value = ''; COTE.fil = r.fil; COTE.occupe = true; COTE.attenteJusqua = Date.now() + 15 * 60e3;
    COTE.msgs.push({ id: 'q' + Date.now(), role: 'user', author: 'proprio', content: q, _envoi: true });
    rendreCote(); suivreCote();
  } catch (e) { X.toast(e.message, 'bad'); }
}
async function chargerCote() {
  if (!COTE.parent) return;
  try { COTE.liste = (await X.api(`/api/tours/cote?fil=${encodeURIComponent(COTE.parent)}`)).fils || []; } catch { COTE.liste = []; }
  if (!COTE.fil && COTE.liste[0]) COTE.fil = COTE.liste[0].id;
  if (COTE.fil) { try { const d = await X.api(`/api/threads/${COTE.fil}`); COTE.msgs = d.messages || []; } catch {} }
  // En attente tant que le tour tourne OU que la dernière question n'a pas encore de réponse
  // (07/12 : le tour peut démarrer après le 1er sondage ; avant, le suivi s'arrêtait et « … » restait figé).
  const derniere = [...COTE.msgs].reverse().find(m => (m.role === 'user' && m.author === 'proprio') || (m.role === 'assistant' && m.content));
  const sansReponse = !!derniere && derniere.role === 'user';
  COTE.occupe = !!COTE.liste.find(x => x.id === COTE.fil)?.en_cours || (sansReponse && Date.now() < COTE.attenteJusqua);
  rendreCote();
}
function suivreCote() {
  clearTimeout(COTE.minuteur);
  COTE.minuteur = setTimeout(async () => { if (!COTE.ouvert) return; await chargerCote(); if (COTE.occupe) suivreCote(); }, 1500);
}
const texteCote = c => String(c || '').replace(/^\(Question posée À CÔTÉ[\s\S]*?>>>\n\n/, '');
function rendreCote() {
  const el = panneauCote();
  el.querySelector('.l4-cote-liste').innerHTML = COTE.liste.length > 1 ? `<select data-l4-cote-choix>${COTE.liste.map(x => `<option value="${X.esc(x.id)}" ${x.id === COTE.fil ? 'selected' : ''}>${X.esc(x.question.slice(0, 70))} · ${X.esc(X.ago(x.cree_le))}</option>`).join('')}</select>` : '';
  el.querySelector('[data-l4-cote-choix]')?.addEventListener('change', e => { COTE.fil = e.target.value; COTE.msgs = []; chargerCote(); });
  const b = el.querySelector('.l4-cote-b');
  const msgs = COTE.msgs.filter(m => (m.role === 'user' && m.author === 'proprio') || (m.role === 'assistant' && m.content));
  b.innerHTML = msgs.length ? msgs.map(m => m.role === 'user' ? `<div class="l4-cq">${X.esc(texteCote(m.content))}</div>` : `<div class="l4-cr"><div class="m-body">${X.md(m.content)}</div><button class="btn sm ghost" data-l4-cote-inserer="${X.esc(String(m.id))}" title="Citer cette réponse dans la zone de saisie du fil">Citer dans le fil</button></div>`).join('') + (COTE.occupe ? '<div class="l4-cr muted">…</div>' : '')
    : '<p class="muted l4-cote-vide">Pose une question sans déranger le fil : l’agent voit les derniers échanges, il ne modifie rien, et la réponse reste ici.</p>';
  b.scrollTop = b.scrollHeight;
}

// ---------- Passer à un fil propre (/handoff, comme Amp) ----------
export async function passerAFilPropre(objectif = '') {
  const t = X.S().thread; if (!t) return X.toast('Ouvre d’abord un fil', 'warn');
  try {
    const r = await X.api('/api/tours/handoff', { method: 'POST', body: { fil: t.id, objectif } });
    X.brouillon(r.fil, r.brouillon);
    X.go({ pid: r.project_id, tid: r.fil });
    X.toast('Nouveau fil : relis le brouillon de reprise, puis envoie');
  } catch (e) { X.toast(e.message, 'bad'); }
}

// ---------- Sous-fils de ce fil (onglet « En dessous ») ----------
export function sousFilsHtml() {
  const S = X.S(); const t = S.thread; if (!t) return '';
  const tous = S.orch?.noeuds || [];
  const sous = (id, niv) => tous.filter(n => n.parent_thread_id === id).flatMap(n => [{ n, niv }, ...(n.kind === 'sous-agent' ? [] : sous(n.id, niv + 1))]);
  const l = sous(t.id, 0);
  if (!l.length) return '';
  const actifs = l.filter(({ n }) => ['en_cours', 'file', 'attend'].includes(n.etat)).length;
  return `<div class="sub-label l4-sf-h">Sous-fils de ce fil <span class="muted">${actifs ? `${actifs} actif${actifs > 1 ? 's' : ''} · ` : ''}${l.length} en tout</span></div>
    <div class="l4-sf">${l.slice(0, 30).map(({ n, niv }) => {
      const ouvrir = n.kind === 'sous-agent' ? '' : `data-thread-go="${X.esc(n.project_id)}:${X.esc(n.id)}"`;
      const moteur = n.kind === 'sous-agent' ? `sous-agent ${n.sous_agent || ''}` : `${n.provider ? X.provName(n.provider) : 'moteur à choisir'}${n.model ? ' · ' + n.model : ''}`;
      const der = n.derniere ? `${n.derniere.texte} · ${X.ago(n.derniere.at)}` : n.maj_le ? `mis à jour ${X.ago(n.maj_le)}` : '';
      return `<${ouvrir ? 'button' : 'div'} class="l4-sf-l e-${X.esc(n.etat)}" ${ouvrir} style="--niv:${niv}" title="${X.esc(n.titre)}${ouvrir ? ' · ouvrir ce fil' : ''}">
        <span class="l4-sf-1"><span class="l4-sf-t">${niv ? '╰ ' : ''}${X.esc(n.titre)}</span>${X.etatHtml(n)}</span>
        <span class="l4-sf-2"><span>${X.esc(moteur)}</span>${der ? `<span class="l4-sf-d">${X.esc(der)}</span>` : ''}</span></${ouvrir ? 'button' : 'div'}>`;
    }).join('')}</div>
    <div class="l4-sf-liens"><button class="lien-btn" data-nav="manager">Agents en cours</button> · <button class="lien-btn" data-nav="carte">Architecture</button></div>`;
}

// ---------- Clics ----------
async function surClic(e) {
  const t = e.target;
  const r = t.closest?.('[data-l4-restaurer]'); if (r) { e.preventDefault(); return restaurer(Number(r.dataset.l4Restaurer)); }
  const d = t.closest?.('[data-l4-diff]'); if (d) { e.preventDefault(); return ouvrirDiff(Number(d.dataset.l4Diff)); }
  const c = t.closest?.('[data-l4-commenter]');
  if (c) {
    e.preventDefault();
    const [mid, i] = c.dataset.l4Commenter.split('|').map(Number);
    const m = (X.S().messages || []).find(x => x.id === mid); if (!m) return;
    const p = etapesPlan(m.content); const et = p?.etapes[i];
    const map = COMM_PLAN.get(mid) || new Map(); COMM_PLAN.set(mid, map);
    const v = await boiteTexte({ titre: `Commenter l’étape ${et?.n ?? i + 1}`, sous: X.esc(String(et?.texte || '').split('\n')[0].replace(/[*_`]/g, '').slice(0, 200)), valeur: map.get(i) || '', retirer: !!map.get(i) });
    if (v === null) return;
    if (v) map.set(i, v); else map.delete(i);
    return X.rerendre();
  }
  const pc = t.closest?.('[data-l4-plan-continuer]');
  if (pc) {
    e.preventDefault();
    const m = (X.S().messages || []).find(x => x.id === Number(pc.dataset.l4PlanContinuer)); if (!m) return;
    const com = texteCommentaires(m);
    pc.disabled = true;
    await X.continuerPlan?.();
    await X.envoyer(`Plan validé : exécute-le maintenant${com ? ', en tenant compte de mes commentaires' : ''}.${com ? `\n\nMes commentaires :\n${com}` : ''}`, 'msg');
    COMM_PLAN.delete(m.id);
    return;
  }
  const pr = t.closest?.('[data-l4-plan-revoir]');
  if (pr) {
    e.preventDefault();
    const m = (X.S().messages || []).find(x => x.id === Number(pr.dataset.l4PlanRevoir)); if (!m) return;
    const com = texteCommentaires(m); if (!com) return;
    await X.envoyer(`Revois le plan en tenant compte de mes commentaires (ne modifie encore rien) :\n${com}`, 'plan');
    COMM_PLAN.delete(m.id);
    return;
  }
  if (t.closest?.('[data-l4-cote-ouvrir]')) { e.preventDefault(); return ouvrirCote(); }
  if (t.closest?.('[data-l4-cote-fermer]')) return fermerCote();
  if (t.closest?.('[data-l4-cote-nouveau]')) { COTE.fil = null; COTE.msgs = []; rendreCote(); return panneauCote().querySelector('textarea').focus(); }
  const ins = t.closest?.('[data-l4-cote-inserer]');
  if (ins) {
    const m = COTE.msgs.find(x => String(x.id) === ins.dataset.l4CoteInserer); if (!m) return;
    X.mettreSaisie(`> ${m.content.trim().split('\n').join('\n> ')}\n\n`, true);
    return X.toast('Réponse citée dans la zone de saisie');
  }
}
