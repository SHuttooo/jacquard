// Onglet « Tables » de #/base (#105, 30/11) : les tables de jacquard.db en LECTURE SEULE. À gauche la liste (nombre de
// lignes) ; à droite l'aperçu paginé (50 lignes) avec une recherche simple. Aucun bouton de modification : le serveur
// ouvre la base en lecture seule et masque les colonnes sensibles (sessions, clés d'accès, abonnements push, hash, jetons).
import { ic } from './icones.js'; // jeu d'icônes commun (V1 Jacquard)
const T = { table: null, page: 0, q: '', liste: null };

function style() {
  if (document.getElementById('bt-style')) return;
  const s = document.createElement('style'); s.id = 'bt-style';
  s.textContent = `.bt-filtre{width:100%;margin:0 0 8px;padding:5px 8px;border:1px solid var(--border);border-radius:var(--r-sm,6px);background:var(--bg-2,transparent);color:var(--text)}
.bt-n{margin-left:auto;font-variant-numeric:tabular-nums}
.bt-barre{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:6px 0 10px}
.bt-barre input{flex:1 1 220px;padding:5px 8px;border:1px solid var(--border);border-radius:var(--r-sm,6px);background:var(--bg-2,transparent);color:var(--text)}
.bt-grille{overflow:auto;max-height:calc(100vh - 230px);border:1px solid var(--border);border-radius:var(--r-sm,6px)}
.bt-grille table{border-collapse:collapse;font-size:12.5px;min-width:100%}
.bt-grille th,.bt-grille td{border-bottom:1px solid var(--border);padding:4px 8px;text-align:left;vertical-align:top;max-width:420px;white-space:pre-wrap;word-break:break-word}
.bt-grille th{position:sticky;top:0;background:var(--bg,#fff);z-index:1;font-weight:600;white-space:nowrap}
.bt-grille td.bt-masque{color:var(--muted);font-style:italic}
.bt-grille td.bt-nul{color:var(--muted)}
.bt-note{font-size:12px;color:var(--muted);margin:6px 0}`;
  document.head.append(s);
}

export async function renderTables(listeEl, vueEl, { api, esc }) {
  style();
  listeEl.innerHTML = '<p class="muted">Chargement des tables…</p>';
  try { T.liste = (await api('/api/base/tables')).tables; } catch (e) { listeEl.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  const dessinerListe = (filtre = '') => {
    const f = filtre.toLowerCase();
    const l = T.liste.filter(t => !f || t.nom.toLowerCase().includes(f));
    listeEl.querySelector('#bt-items').innerHTML = l.map(t => `<button class="item ${T.table === t.nom ? 'active' : ''}" data-bt-table="${esc(t.nom)}" title="${t.colonnes} colonne(s)${t.masquees.length ? ` · masquées : ${esc(t.masquees.join(', '))}` : ''}">
      <span class="lbl">${esc(t.nom)}${t.masquees.length ? ` <span class="muted" aria-label="colonnes masquées" title="colonnes masquées">${ic('lock')}</span>` : ''}</span><span class="meta bt-n">${t.lignes == null ? '?' : t.lignes.toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'))}</span></button>`).join('') || '<p class="muted">Aucune table.</p>';
  };
  listeEl.innerHTML = `<input class="bt-filtre" id="bt-filtre" placeholder="Filtrer les tables…" autocomplete="off"><div class="bt-note">${T.liste.length} tables · lecture seule</div><div id="bt-items"></div>`;
  dessinerListe();
  listeEl.querySelector('#bt-filtre').oninput = e => dessinerListe(e.target.value);
  listeEl.onclick = e => { const b = e.target.closest('[data-bt-table]'); if (!b) return; T.table = b.dataset.btTable; T.page = 0; T.q = ''; dessinerListe(listeEl.querySelector('#bt-filtre').value); apercu(); };

  async function apercu() {
    if (!T.table) { vueEl.innerHTML = '<p class="muted">Choisis une table à gauche. Rien ne peut être modifié ici ; les colonnes sensibles sont masquées.</p>'; return; }
    vueEl.innerHTML = '<p class="muted">Chargement…</p>';
    let d;
    try { d = await api(`/api/base/tables/${encodeURIComponent(T.table)}?page=${T.page}${T.q ? `&q=${encodeURIComponent(T.q)}` : ''}`); }
    catch (e) { vueEl.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
    const masquees = d.colonnes.filter(c => c.masquee).map(c => c.nom);
    const debut = d.total ? d.page * d.par_page + 1 : 0, fin = Math.min(d.total, (d.page + 1) * d.par_page);
    vueEl.innerHTML = `<div class="ex-file-h"><h2>${esc(d.table)}</h2><span class="muted">${d.total.toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'))} ligne(s)${d.recherche ? ` contenant « ${esc(d.recherche)} »` : ''}</span></div>
      <form class="bt-barre" id="bt-form" role="search"><input type="search" id="bt-q" placeholder="Chercher dans cette table…" value="${esc(T.q)}" autocomplete="off">
        <button class="btn sm" type="submit">Chercher</button>
        <button class="btn sm" type="button" data-bt-page="-1" ${d.page <= 0 ? 'disabled' : ''}>Précédentes</button>
        <span class="muted" id="bt-pos">${debut}–${fin} sur ${d.total.toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'))} · page ${d.page + 1}/${d.pages}</span>
        <button class="btn sm" type="button" data-bt-page="1" ${d.page + 1 >= d.pages ? 'disabled' : ''}>Suivantes</button></form>
      ${masquees.length ? `<div class="bt-note">Colonnes masquées (jamais envoyées à la page) : ${esc(masquees.join(', '))}</div>` : ''}
      <div class="bt-grille"><table><thead><tr>${d.colonnes.map(c => `<th title="${esc(c.type)}">${esc(c.nom)}${c.masquee ? ' ' + ic('lock') : ''}</th>`).join('')}</tr></thead>
      <tbody>${d.lignes.map(l => `<tr>${l.map((v, i) => d.colonnes[i].masquee ? `<td class="bt-masque">${esc(v)}</td>` : v == null ? '<td class="bt-nul">∅</td>' : `<td>${esc(String(v))}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${d.colonnes.length}" class="muted">${d.recherche ? 'Rien trouvé.' : 'Table vide.'}</td></tr>`}</tbody></table></div>`;
    vueEl.querySelector('#bt-form').onsubmit = e => { e.preventDefault(); T.q = vueEl.querySelector('#bt-q').value.trim(); T.page = 0; apercu(); };
    vueEl.querySelectorAll('[data-bt-page]').forEach(b => b.onclick = () => { T.page = Math.max(0, T.page + Number(b.dataset.btPage)); apercu(); });
  }
  apercu();
}
