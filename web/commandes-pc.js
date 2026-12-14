// Bouton « Exécuter » sur les blocs de commande des réponses de Jacquard (PowerShell, bash, cmd) — 26/11/2026.
// Un clic : la commande complète s'affiche avec l'avis du garde (vérifiée sur le PC, sans rien lancer), l’utilisateur
// confirme, l'appli Jacquard du PC l'exécute sans fenêtre et la sortie s'affiche sous le bloc. Marche aussi depuis le
// navigateur et le téléphone : la commande part toujours vers le PC par l'appli Jacquard du PC.
// Côté serveur : server/commandes-pc.mjs ; côté PC : electron/executeur-pc.cjs.

const ALIAS = { powershell: 'powershell', ps: 'powershell', ps1: 'powershell', pwsh: 'powershell', posh: 'powershell',
  bash: 'bash', sh: 'bash', shell: 'bash', zsh: 'bash', cmd: 'cmd', bat: 'cmd', batch: 'cmd' };
const NOMS = { powershell: 'PowerShell', bash: 'bash', cmd: 'cmd' };
const ACTIFS = new Set(['analyse', 'analyse_en_cours', 'a_confirmer', 'pret', 'en_cours']);

/** Langage d'un bloc : celui annoncé (```powershell…) ; sans annonce, seulement si ça ressemble clairement à une commande. */
export function langageDe(lang, code, os = 'windows') {
  const l = String(lang || '').toLowerCase();
  if (ALIAS[l]) return ALIAS[l];
  if (l) return null; // js, python, yaml… : pas de bouton
  const premiere = String(code || '').trim().split('\n')[0] || '';
  const ps = /^(\$env:\w|\$[A-Za-z_]\w*\s*=|[A-Z][a-z]+-[A-Z][A-Za-z]+\b)/.test(premiere);
  const cli = /^(ssh|scp|git|npm|npx|node|winget|docker|python3?|py|pip3?|tailscale|ipconfig|ping|wsl|claude|ollama)(\s|$)/.test(premiere);
  if (ps) return os === 'windows' ? 'powershell' : null;
  if (cli) return os === 'windows' ? 'powershell' : 'bash';
  return null;
}
const norm = s => String(s ?? '').replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '');
export function cleCommande(threadId, commande) {
  let h = 0x811c9dc5; const s = `${threadId}\u0000${norm(commande)}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

let X = null;                  // { api, esc, ic, toast, threadId, bureau }
const runs = new Map();        // clé du bloc → Map(id → commande), toutes les fois où ce bloc a été cliqué
const ranger = r => { const k = cleCommande(r.thread_id, r.commande); if (!runs.has(k)) runs.set(k, new Map()); runs.get(k).set(r.id, r); return k; };
const liste = cle => [...(runs.get(cle)?.values() || [])].sort((a, b) => b.id - a.id);
const enCoursDe = cle => liste(cle).find(r => ACTIFS.has(r.statut));
// Ce qu'on montre sous le bloc : la dernière vraie exécution (pas une vérification annulée).
const affichee = cle => liste(cle).find(r => ['pret', 'en_cours', 'fini', 'refuse'].includes(r.statut) || (r.statut === 'expire' && r.confirme_le));
const plies = new Set();      // sorties masquées par l’utilisateur (gardé quand la conversation se redessine)
let filCharge = null, pc = null, pcLu = 0, modal = null;

export function installerCommandesPC(ctx) {
  X = ctx;
  rafraichirPC();
  setInterval(rafraichirPC, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) rafraichirPC(); });
  document.addEventListener('click', surClic);
  document.addEventListener('jacquard-proposer-commande', e => {
    const { commande, langage, thread_id } = e.detail || {};
    if (!thread_id || thread_id !== X.threadId() || !Object.hasOwn(NOMS, langage) || !norm(commande)) return;
    proposerCommande(thread_id, commande, langage).catch(err => X.toast(err.message, 'bad'));
  });
}
function ouvrirTerminal(commande) {
  document.dispatchEvent(new CustomEvent('jacquard-ouvrir-terminal', { detail: { commande } }));
}
async function proposerCommande(thread_id, commande, langage) {
  const r = await X.api('/api/pc/commande', { method: 'POST', body: { thread_id, commande, langage } });
  if (X.threadId() === thread_id) ouvrirModal(r);
  else await X.api(`/api/pc/commande/${r.id}/annuler`, { method: 'POST', body: {} });
}
async function rafraichirPC() {
  const avant = JSON.stringify(etatBouton());
  try { pc = await X.api('/api/pc'); } catch { pc = null; }
  pcLu = Date.now();
  if (JSON.stringify(etatBouton()) !== avant) document.querySelectorAll('.cmd-bloc').forEach(majBarre);
}
// État du bouton : caché (aucun PC), grisé (PC éteint, appli trop ancienne), ou actif.
function etatBouton() {
  if (!pc || !pc.associe) return { cache: true };
  if (!pc.en_ligne) return { off: true, titre: 'Ton PC est éteint ou l’appli Jacquard y est fermée' };
  if (!['analyse', 'langages', 'arret', 'partiel'].every(c => (pc.capacites || []).includes(c))) return { off: true, titre: 'Mets à jour l’appli Jacquard du PC pour utiliser ce bouton' };
  return { ok: true };
}

/** Après chaque dessin de la conversation : ajoute le bouton aux blocs de commande et remet les sorties. */
export function decorerCommandes(root) {
  if (!X || !root) return;
  const tid = X.threadId(); if (!tid) return;
  if (tid !== filCharge) { filCharge = tid; chargerFil(tid); }
  if (pc === null && Date.now() - pcLu > 5000) rafraichirPC();
  for (const pre of root.querySelectorAll('.m-bot .m-body:not(.caret) pre, .m-int .m-body pre, .m-pli .m-body pre')) {
    if (pre.closest('.cmd-bloc')) continue;
    const code = pre.querySelector('code'); if (!code) continue;
    const commande = norm(code.textContent);
    const langage = langageDe(pre.dataset.lang, commande, pc?.os || 'windows'); if (!langage || !commande) continue;
    const bloc = document.createElement('div');
    bloc.className = 'cmd-bloc'; bloc.dataset.cle = cleCommande(tid, commande); bloc.dataset.langage = langage;
    pre.replaceWith(bloc); bloc.append(pre);
    const barre = document.createElement('div'); barre.className = 'cmd-barre'; bloc.prepend(barre);
    majBarre(bloc); majSortie(bloc);
  }
}
function majBarre(bloc) {
  const barre = bloc.querySelector('.cmd-barre'); if (!barre) return;
  const e = etatBouton(), lg = NOMS[bloc.dataset.langage];
  const occupe = !!enCoursDe(bloc.dataset.cle);
  const libelle = X.bureau() ? `Exécuter dans ${lg}` : `Exécuter sur le PC`;
  barre.innerHTML = `<span class="cmd-lg">${X.esc(lg)}</span><span class="grow"></span><button type="button" class="cmd-copier" title="Copier la commande">Copier</button>${e.cache ? '' : `<button type="button" class="cmd-exec" ${e.ok && !occupe ? '' : 'disabled'} title="${X.esc(e.titre || (occupe ? 'Déjà en cours' : 'Tu verras la commande complète et l’avis du garde avant qu’elle parte'))}">${X.ic('arrowright')}<span>${X.esc(occupe ? 'En cours…' : libelle)}</span></button>`}`;
}

async function chargerFil(tid) {
  try {
    const l = await X.api(`/api/pc/commandes?thread_id=${encodeURIComponent(tid)}`);
    for (const r of l) ranger(r);
    if (X.threadId() === tid) document.querySelectorAll('.cmd-bloc').forEach(b => { majBarre(b); majSortie(b); });
  } catch {}
}

/** Événement du serveur (une commande a changé d'état). */
export function surEvCommande(ev) {
  const r = ev?.commande; if (!r) return;
  const cle = ranger(r);
  document.dispatchEvent(new CustomEvent('jacquard-commande-terminal', { detail: { commande: r } }));
  if (modal && modal.id === r.id) majModal(r);
  document.querySelectorAll(`.cmd-bloc[data-cle="${cle}"]`).forEach(b => { majBarre(b); majSortie(b); });
}

function duree(ms) { return ms == null ? '' : ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1).replace('.', ',')} s` : `${Math.floor(ms / 60000)} min ${Math.round(ms % 60000 / 1000)} s`; }
function majSortie(bloc) {
  const r = affichee(bloc.dataset.cle);
  let el = bloc.querySelector('.cmd-run');
  if (!r) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.className = 'cmd-run'; bloc.append(el); }
  const ok = r.statut === 'fini' && r.code === 0, enCours = r.statut === 'pret' || r.statut === 'en_cours';
  const etat = r.statut === 'pret' ? 'En attente du PC…' : r.statut === 'en_cours' ? (r.arret ? 'Arrêt en cours…' : 'En cours sur le PC…')
    : r.statut === 'refuse' ? 'Refusée sur le PC' : r.statut === 'expire' ? 'Pas de réponse du PC'
    : r.code === 0 ? 'Terminée' : r.code == null ? 'Arrêtée' : `Terminée avec une erreur (code ${r.code})`;
  const quand = r.fini_le ? new Date(r.fini_le).toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { hour: '2-digit', minute: '2-digit' }) : '';
  const ouvert = !plies.has(bloc.dataset.cle);
  el.className = `cmd-run ${enCours ? 'run' : ok ? 'ok' : 'ko'}`;
  el.innerHTML = `<div class="cmd-run-h"><span class="cmd-pastille"></span><b>${X.esc(etat)}</b><span class="muted">${[duree(r.duree_ms), quand, r.force ? 'lancée malgré l’avis du garde' : ''].filter(Boolean).map(X.esc).join(' · ')}</span><span class="grow"></span>${enCours && !r.arret ? `<button type="button" class="btn sm" data-cmd-arreter="${r.id}">Arrêter</button>` : ''}${r.sortie ? `<button type="button" class="btn sm" data-cmd-copier-sortie>Copier la sortie</button><button type="button" class="btn sm" data-cmd-plier>${ouvert ? 'Masquer' : 'Afficher'}</button>` : ''}</div>${r.sortie && ouvert ? `<pre class="cmd-sortie">${X.esc(r.sortie)}</pre>` : !r.sortie && !enCours ? '<div class="muted cmd-vide">(aucune sortie)</div>' : ''}`;
  const s = el.querySelector('.cmd-sortie'); if (s && enCours) s.scrollTop = s.scrollHeight;
  const terminal = document.createElement('button');
  terminal.type = 'button'; terminal.className = 'btn sm'; terminal.dataset.cmdTerminal = '';
  terminal.textContent = 'Voir le terminal';
  el.querySelector('.cmd-run-h').append(terminal);
}

async function surClic(e) {
  const b = e.target.closest?.('.cmd-bloc button, [data-cmd-arreter]'); if (!b) return;
  const bloc = b.closest('.cmd-bloc');
  if (b.hasAttribute('data-cmd-terminal')) { const r = affichee(bloc.dataset.cle); if (r) ouvrirTerminal(r); return; }
  if (b.classList.contains('cmd-copier')) {
    try { await navigator.clipboard.writeText(norm(bloc.querySelector('pre code').textContent)); X.toast('Commande copiée'); } catch { X.toast('Copie impossible', 'bad'); }
    return;
  }
  if (b.hasAttribute('data-cmd-copier-sortie')) { try { await navigator.clipboard.writeText(affichee(bloc.dataset.cle)?.sortie || ''); X.toast('Sortie copiée'); } catch {} return; }
  if (b.hasAttribute('data-cmd-plier')) { const k = bloc.dataset.cle; if (plies.has(k)) plies.delete(k); else plies.add(k); majSortie(bloc); return; }
  if (b.hasAttribute('data-cmd-arreter')) { b.disabled = true; try { surEvCommande({ commande: await X.api(`/api/pc/commande/${b.dataset.cmdArreter}/arreter`, { method: 'POST', body: {} }) }); } catch (err) { X.toast(err.message, 'bad'); } return; }
  if (b.classList.contains('cmd-exec')) {
    b.disabled = true;
    try {
      await proposerCommande(X.threadId(), norm(bloc.querySelector('pre code').textContent), bloc.dataset.langage);
    } catch (err) { X.toast(err.message, 'bad'); rafraichirPC(); }
    finally { if (b.isConnected) majBarre(bloc); }
  }
}

// ---------- Fenêtre de confirmation (dans le style de Jacquard, jamais une boîte native) ----------
function ouvrirModal(r) {
  fermerModal(false);
  const d = document.createElement('div'); d.id = 'cmd-modal';
  d.innerHTML = `<form class="dialog cmd-dialog" role="alertdialog" aria-modal="true" aria-label="Exécuter sur ton PC">
    <div class="dialog-h">Exécuter sur ton PC</div>
    <div class="dialog-b">
      <p class="muted cmd-ou"></p>
      <div class="cmd-lbl">Commande exacte qui sera lancée</div>
      <pre class="cmd-apercu"></pre>
      <div class="cmd-avis"></div>
      <label class="cmd-longue" hidden><input type="checkbox"> Garder en cours jusqu’à l’arrêt manuel</label>
      <label class="cmd-force" hidden><input type="checkbox"> Je comprends, la lancer quand même</label>
    </div>
    <div class="dialog-f"><button type="button" class="btn" data-non>Annuler</button><button class="btn primary" data-oui disabled>Exécuter</button></div></form>`;
  d.querySelector('.cmd-apercu').textContent = r.commande; // ce que le serveur a gardé : c'est exactement ce qui partira
  const longue = d.querySelector('.cmd-longue');
  longue.hidden = !pc?.capacites?.includes('duree_longue');
  modal = { id: r.id, el: d, t0: Date.now(), suivi: null };
  d.querySelector('[data-non]').onclick = () => fermerModal(true);
  d.onclick = e => { if (e.target === d) fermerModal(true); };
  d.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fermerModal(true); } });
  d.querySelector('.cmd-force input').onchange = () => majModal(modal.dernier);
  d.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const oui = d.querySelector('[data-oui]'); oui.disabled = true;
    try {
      const options = { accepte_avertissement: d.querySelector('.cmd-force input').checked };
      if (!longue.hidden && longue.querySelector('input').checked) options.duree_longue = true;
      const f = await X.api(`/api/pc/commande/${r.id}/executer`, { method: 'POST', body: options });
      surEvCommande({ commande: f }); fermerModal(false); X.toast('Commande envoyée au PC');
      if (f.thread_id === X.threadId()) ouvrirTerminal(f);
      suivre(f.id);
    } catch (err) { X.toast(err.message, 'bad'); oui.disabled = false; }
  };
  document.body.append(d);
  d.querySelector('[data-non]').focus();
  majModal(r);
  // Suivi de l'avis du garde (en plus des événements du serveur, au cas où le flux serait coupé).
  modal.suivi = setInterval(async () => {
    if (!modal) return;
    try { majModal(await X.api(`/api/pc/commande/${modal.id}`)); } catch {}
  }, 1500);
}
function majModal(r) {
  if (!modal || !r || r.id !== modal.id) return;
  modal.dernier = r;
  const d = modal.el, a = r.analyse, avis = d.querySelector('.cmd-avis'), oui = d.querySelector('[data-oui]'), force = d.querySelector('.cmd-force');
  const ou = r.dossier || 'Documents\\Projets';
  d.querySelector('.cmd-ou').textContent = `${NOMS[r.langage] || r.langage} · dans ${ou}${a?.os === 'ubuntu' ? ' (Ubuntu)' : ''} · limite par défaut de 10 minutes`;
  if (r.statut === 'analyse' || r.statut === 'analyse_en_cours') {
    const lent = Date.now() - modal.t0 > 20000;
    avis.className = 'cmd-avis attente'; avis.textContent = lent ? 'Le PC ne répond pas pour l’instant (appli Jacquard fermée ou PC en veille ?).' : 'Le garde de Jacquard vérifie la commande sur ton PC…';
    oui.disabled = true; force.hidden = true; return;
  }
  if (r.statut !== 'a_confirmer') {
    avis.className = 'cmd-avis ko'; avis.textContent = r.statut === 'expire' ? 'Le PC n’a pas répondu à temps : reclique sur le bouton.' : r.statut === 'annule' ? 'Annulée.' : 'Cette commande n’attend plus de confirmation.';
    oui.disabled = true; force.hidden = true; return;
  }
  const raison = a?.raison ? ` : ${a.raison}` : '';
  if (a?.decision === 'deny') {
    avis.className = 'cmd-avis deny'; avis.textContent = `Attention : un agent n’aurait jamais le droit de lancer cette commande, même avec ton accord${raison}. Relis-la bien avant de la lancer.`;
    force.hidden = false; oui.disabled = !force.querySelector('input').checked; oui.className = 'btn danger'; oui.textContent = 'Exécuter quand même';
  } else if (a?.decision === 'ask') {
    avis.className = 'cmd-avis ask'; avis.textContent = `À noter : un agent devrait te demander ton accord pour cette commande${raison}. Ton clic sur « Exécuter » vaut accord.`;
    force.hidden = true; oui.disabled = false; oui.className = 'btn primary'; oui.textContent = 'Exécuter';
  } else {
    avis.className = 'cmd-avis allow'; avis.textContent = 'Le garde la laisserait passer : un agent pourrait la lancer seul.';
    force.hidden = true; oui.disabled = false; oui.className = 'btn primary'; oui.textContent = 'Exécuter';
  }
}
function fermerModal(annuler) {
  if (!modal) return;
  const { id, el, suivi, dernier } = modal; modal = null;
  clearInterval(suivi); el.remove();
  if (annuler && (!dernier || ACTIFS.has(dernier.statut))) X.api(`/api/pc/commande/${id}/annuler`, { method: 'POST', body: {} }).catch(() => {});
}
// Pendant l'exécution : relecture régulière (le flux d'événements suffit d'ordinaire ; ceci couvre une coupure).
function suivre(id) {
  const t = setInterval(async () => {
    try { const r = await X.api(`/api/pc/commande/${id}`); surEvCommande({ commande: r }); if (!ACTIFS.has(r.statut)) clearInterval(t); } catch { clearInterval(t); }
  }, 2000);
  setTimeout(() => clearInterval(t), 11 * 60e3);
}
