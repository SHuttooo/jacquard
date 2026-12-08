// Onglet « En cours » du panneau de droite (26/11/2026), repris du panneau de session de Claude Code bureau :
// tout ce qui tourne, une ligne chacun, avec sa durée et un bouton Stop. Les processus et serveurs lancés par les
// agents montrent leur port et le fil qui les a lancés ; « orphelin » = le fil a fini mais le processus tourne encore.
// Ce qui a fini depuis 24 h est replié en bas (« 11 finis · 1 échec »). Ce qui attend l’utilisateur reste dans
// « En attente de toi » : ici, un simple lien. Côté serveur : server/en-cours.mjs, GET /api/en-cours.

let X = null;            // { api, esc, ic, toast, ouvrirFil(pid, tid), rendre() }
let E = null;            // dernier instantané
let charge = 0, minuteur = null, rafraichir = null;

export function installerEnCours(ctx) {
  X = ctx;
  chargerEnCours();
  // Les durées avancent toutes seules ; l'instantané est relu toutes les 15 s (ou sur événement).
  setInterval(() => { if (!document.hidden && X.visible()) majDurees(); }, 1000);
  setInterval(() => { if (!document.hidden) chargerEnCours(); }, 15000);
  document.addEventListener('click', surClic);
}
export const enCours = () => E;

// Portée (27/11/2026) : le panneau montre le niveau juste en dessous de l'endroit ouvert (projet ou fil), pas tout.
let cle = null;
const porteeCle = () => { const p = X.portee?.() || {}; return `${p.pid || ''}|${p.tid || ''}`; };
export async function chargerEnCours() {
  const k = porteeCle(), [pid, tid] = k.split('|');
  const qs = new URLSearchParams(); if (pid) qs.set('projet', pid); if (tid) qs.set('fil', tid);
  let r; try { r = await X.api(`/api/en-cours${qs.toString() ? '?' + qs : ''}`); } catch { return; }
  if (k !== porteeCle()) return;   // on a changé d'endroit entre-temps : la réponse ne vaut plus
  E = r; cle = k; charge = Date.now();
  badge();
  if (X.visible()) X.rendre();
}
// Un événement du serveur (fil qui démarre ou finit, tâche, commande PC, arrêt) : relecture groupée.
export function surEvEnCours() { clearTimeout(rafraichir); rafraichir = setTimeout(chargerEnCours, 400); }

function badge() {
  const b = document.getElementById('en-cours-n'); if (!b || !E) return;
  b.textContent = E.total ? String(E.total) : '';
  b.classList.toggle('orphelin', !!E.orphelins);
  b.title = E.orphelins ? `${E.orphelins} processus orphelin(s) : un fil a fini mais son processus tourne encore` : '';
}

const duree = ms => {
  if (ms == null || ms < 0) return '';
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${String(m).padStart(2, '0')}` : m ? `${m} min ${String(s % 60).padStart(2, '0')}` : `${s} s`;
};
const depuis = iso => iso ? duree(Date.now() - Date.parse(iso)) : '';
// #96 : euros (équivalent API, comme la page Usage), calculés par le serveur.
const eur = v => v == null ? '' : `${Number(v).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { minimumFractionDigits: v > 0 && v < 0.1 ? 3 : 2, maximumFractionDigits: v > 0 && v < 0.1 ? 3 : 2 })} €`;
const coutAgent = c => !c || (c.session_eur == null && c.fil_eur == null) ? '' : `<span class="ec-cout" title="Coût en équivalent API (tes abonnements ne sont pas facturés à l’usage) : session en cours de l’agent, puis tout son fil (${c.tours || 0} tour${(c.tours || 0) > 1 ? 's' : ''})">${c.session_eur != null ? `${eur(c.session_eur)} session` : ''}${c.session_eur != null && c.fil_eur != null && c.fil_eur !== c.session_eur ? ' · ' : ''}${c.fil_eur != null && c.fil_eur !== c.session_eur ? `${eur(c.fil_eur)} fil` : ''}</span>`;
const portTxt = p => `${p.ecoute === 'localhost' ? 'localhost' : p.ecoute === 'toutes' ? '0.0.0.0' : ''}:${p.port}`;
const ETAT = { en_cours: 'travaille', file: 'en file', attend: 'attend ton accord', verification: 'vérification', pret: 'part vers le PC', analyse: 'vérification du garde', analyse_en_cours: 'vérification du garde' };

function ligne({ icone, titre, sous, temps, iso, stop, lien, classe = '', etat, info = '' }) {
  const { esc, ic } = X;
  return `<div class="ec-l ${classe}"${lien ? ` data-ec-ouvrir="${esc(lien)}" tabindex="0"` : ''}${info ? ` title="${esc(info)}"` : ''}>
    <span class="ec-i">${ic(icone)}</span>
    <span class="ec-t"><b>${esc(titre)}</b>${sous ? `<span class="ec-s">${sous}</span>` : ''}</span>
    ${etat ? `<span class="ec-e">${esc(etat)}</span>` : ''}
    <span class="ec-d"${iso ? ` data-ec-depuis="${esc(iso)}"` : ''}>${esc(temps || '')}</span>
    ${stop ? `<button class="ec-stop" data-ec-stop="${esc(stop)}" title="Arrêter" aria-label="Arrêter"><i></i></button>` : '<span class="ec-stop-vide"></span>'}
  </div>`;
}

export function rendreEnCours(el) {
  if (!X) return;
  const { esc } = X;
  if (E && cle !== porteeCle()) { E = null; chargerEnCours(); }
  if (!E) { el.innerHTML = '<div class="muted" style="font-size:13px">Chargement…</div>'; return; }
  const sec = (nom, n, corps, aide = '') => n ? `<div class="sub-label ec-sec">${nom} <span class="ec-n">${n}</span>${aide}</div>${corps}` : '';
  const filLien = (pid, tid) => pid && tid ? `${pid}:${tid}` : '';
  const agents = E.agents.map(a => ligne({
    icone: a.sous_agent ? 'brain' : 'cpu', titre: a.titre || 'Fil', sous: `${esc(a.projet || '')}${a.cout && coutAgent(a.cout) ? ` · ${coutAgent(a.cout)}` : ''}${a.moteur ? `<span class="tech"> · ${esc(a.moteur)}</span>` : ''}`, // coût d'abord : la ligne se coupe à droite // modèle exact : détail technique (30/11)
    etat: a.etat === 'en_cours' ? '' : ETAT[a.etat] || a.etat, iso: a.depuis, temps: depuis(a.depuis),
    stop: a.sous_agent || a.etat === 'attend' ? '' : `fil:${a.id}`, lien: a.sous_agent ? '' : filLien(a.project_id, a.id), classe: `e-${a.etat}`,
  })).join('');
  const taches = E.taches.map(t => ligne({
    icone: 'task', titre: `#${t.id} ${t.titre}`, sous: `${esc(t.projet || '')}${t.essais ? ` · essai ${t.essais}/${t.max_essais}` : ''}`,
    etat: ETAT[t.etat] || '', iso: t.updated_at, temps: '', stop: t.thread_id ? `fil:${t.thread_id}` : '', lien: filLien(t.project_id, t.thread_id),
  })).join('');
  // Processus : le port en titre (ou la commande), puis d'où il vient ; la commande complète en infobulle.
  // Origine inconnue (pas lancé par un agent) : montré pour information, jamais arrêtable d'ici.
  const proc = E.processus.map(p => ligne({
    icone: p.ports.length ? 'server' : 'terminal', titre: p.ports.length ? p.ports.map(portTxt).join(', ') : p.commande,
    sous: [p.origine === 'orphelin' ? '<span class="ec-orph">orphelin</span>' : '', p.titre_fil ? esc(p.titre_fil) : p.origine === 'inconnue' ? 'pas lancé par un agent' : '', p.ports.length ? `<code>${esc(p.commande)}</code>` : '', p.processus > 1 ? `${p.processus} processus` : ''].filter(Boolean).join(' · '),
    info: `${p.commande_complete}${p.dossier ? '\ndans ' + p.dossier : ''}${p.origine === 'orphelin' ? '\nLe fil qui l’a lancé ne travaille plus : ce processus a sans doute été oublié.' : ''}`,
    iso: p.depuis, temps: depuis(p.depuis), stop: p.origine === 'inconnue' ? '' : `proc:${p.pid}`, classe: p.origine === 'orphelin' ? 'orphelin' : p.origine === 'inconnue' ? 'inconnu' : '',
    lien: p.fil && p.projet ? filLien(p.projet, p.fil) : '',
  })).join('');
  const pc = E.pc.map(c => ligne({
    icone: 'monitor', titre: c.titre || String(c.commande).split('\n')[0], sous: `PC${c.titre_fil ? ' · ' + esc(c.titre_fil) : ''}${c.origine === 'bouton' ? ' · bouton Exécuter' : ''}`,
    etat: c.arret ? 'arrêt demandé' : c.statut === 'en_cours' ? '' : ETAT[c.statut] || c.statut, iso: c.debut_le || c.cree_le, temps: depuis(c.debut_le || c.cree_le),
    stop: c.arret ? '' : `pc:${c.id}`,
  })).join('');
  const travaux = (E.travaux || []).map(w => ligne({ icone: 'terminal', titre: w.commande || w.id, sous: esc(w.executeur || ''), iso: w.debut, temps: depuis(w.debut), stop: '' })).join('');
  const vide = !E.total;
  const finis = E.compte_finis ? `<details class="ec-finis"><summary><span>Finis 24 h ${E.compte_finis}</span>${E.compte_echecs ? ` · <span class="ec-echec">${E.compte_echecs} échec${E.compte_echecs > 1 ? 's' : ''}</span>` : ''}</summary>
      ${E.finis.map(f => `<div class="ec-f ${f.ok ? '' : 'ko'}"${f.fil && f.project_id ? ` data-ec-ouvrir="${esc(f.project_id + ':' + f.fil)}" tabindex="0"` : ''} title="${esc(f.erreur || '')}"><span class="ec-pt"></span><span class="ec-t">${esc(f.titre || '')}<span class="ec-s">${f.type === 'pc' ? 'PC' : `<span class="tech">${esc(f.moteur || '')}</span>${f.cout_eur != null ? ` · <span class="ec-cout">${eur(f.cout_eur)}</span>` : ''}`}${f.erreur ? ' · ' + esc(f.erreur.slice(0, 90)) : ''}</span></span><span class="ec-d tech">${esc(duree(f.duree_ms))}</span></div>`).join('')}</details>` : '';
  el.innerHTML = `<div class="en-cours">
    <div class="sub-label ec-titre">En cours${E.total ? ` <span class="ec-n">${E.total}</span>` : ''}${E.portee ? ' <span class="muted" style="font-weight:normal;text-transform:none">· tout ce qui est en dessous</span>' : ''}${E.agents.length || E.taches.length || E.pc.length ? ' <button class="btn sm ghost ec-tout" data-tout-arreter title="Arrêter tous les agents, leurs sous-fils, les tâches et les commandes PC">Tout arrêter</button>' : ''}</div>
    ${E.attente ? `<button class="ec-attente" data-rt="attente">${E.attente} demande${E.attente > 1 ? 's' : ''} t’attend${E.attente > 1 ? 'ent' : ''} → En attente de toi</button>` : ''}
    ${sec('Agents', E.agents.length, agents, E.cout_agents_eur != null ? ` <span class="ec-cout-tot" title="Sessions en cours des agents ci-dessous, en équivalent API">${eur(E.cout_agents_eur)}</span>` : '')}
    ${sec('Tâches', E.taches.length, taches)}
    ${sec('Processus et serveurs', E.processus.length, proc, E.orphelins ? ` <span class="ec-orph">${E.orphelins} orphelin${E.orphelins > 1 ? 's' : ''}</span>` : '')}
    ${sec('Sur le PC', E.pc.length, pc)}
    ${sec('Exécuteurs', (E.travaux || []).length, travaux)}
    ${vide ? `<div class="muted ec-vide">Rien ne tourne.${E.processus_dispo ? '' : ' (La liste des processus n’est disponible que sur la machine Linux de Jacquard.)'}</div>` : ''}
    ${finis}
  </div>`;
}

function majDurees() {
  document.querySelectorAll('[data-ec-depuis]').forEach(d => { d.textContent = depuis(d.dataset.ecDepuis); });
}

async function surClic(e) {
  const s = e.target.closest?.('[data-ec-stop]');
  if (s) {
    e.preventDefault(); e.stopPropagation();
    const [type, id] = s.dataset.ecStop.split(/:(.*)/s);
    s.disabled = true; s.classList.add('en-cours');
    try {
      // #70 : le fil ET tout son arbre (sous-fils, tâches, commandes PC) ; rien ne repart seul derrière.
      if (type === 'fil') { const r = await X.api(`/api/fils/${encodeURIComponent(id)}/arreter-arbre`, { method: 'POST' }); const n = (r.ids || []).length; X.toast(n > 1 ? `Agent arrêté avec ses ${n - 1} sous-fil${n > 2 ? 's' : ''}` : 'Agent arrêté'); }
      else if (type === 'proc') { const r = await X.api(`/api/en-cours/processus/${id}/arreter`, { method: 'POST' }); X.toast(`Arrêté : ${r.commande}${r.ports?.length ? ` (port ${r.ports.join(', ')})` : ''}`); }
      else if (type === 'pc') { await X.api(`/api/en-cours/pc/${id}/arreter`, { method: 'POST' }); X.toast('Arrêt demandé au PC'); }
    } catch (err) { X.toast(err.message, 'bad'); s.disabled = false; s.classList.remove('en-cours'); }
    chargerEnCours();
    return;
  }
  // « Tout arrêter » (#70) : chaque arbre de fils actif, la file des tâches et les commandes PC.
  const ta = e.target.closest?.('[data-tout-arreter]');
  if (ta) {
    e.preventDefault(); e.stopPropagation();
    if (X.confirmer && !await X.confirmer('Tout arrêter ? Tous les agents au travail, leurs sous-fils, les tâches en file et les commandes PC s’arrêtent ; rien ne repart tout seul. Rien n’est supprimé.')) return;
    ta.disabled = true;
    try { const r = await X.api('/api/tout-arreter', { method: 'POST' }); X.toast(`Tout arrêté : ${(r.arretes || []).length} travail(s) interrompu(s)${(r.taches || []).length ? `, ${r.taches.length} tâche(s) annulée(s)` : ''}`); }
    catch (err) { X.toast(err.message, 'bad'); }
    ta.disabled = false; chargerEnCours();
    return;
  }
  const o = e.target.closest?.('[data-ec-ouvrir]');
  if (o && o.closest('.en-cours')) { const [pid, tid] = o.dataset.ecOuvrir.split(':'); X.ouvrirFil(pid, tid); }
}
