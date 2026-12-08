// Onglet « Archives » d'un projet (config/projets-epingles.yaml) : ses conversations archivées (Claude Code, claude.ai…),
// sa mémoire (CLAUDE.md, mémoire Claude Code, mémoire d'un paquet importé) et ses fichiers, tout en LECTURE SEULE.
// Les sujets privés (N3) sont masqués par défaut ; « Privé masqué » les montre pour cet onglet (noté par le serveur).
const P = { pid: null, sous: 'conversations', prive: false, racine: null, chemin: '', fichier: null, donnees: null };
const quand = iso => iso ? new Date(iso).toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const taille = n => n == null ? '' : n < 1024 ? `${n} o` : n < 1048576 ? `${Math.round(n / 1024)} Ko` : `${(n / 1048576).toFixed(1)} Mo`;

import { ic } from './icones.js'; // jeu d'icônes commun (V1 Jacquard)
export async function renderArchivesProjet(v, { api, esc, md, toast, confirmer = async t => confirm(t), pid, nom }) {
  if (P.pid !== pid) Object.assign(P, { pid, sous: 'conversations', prive: false, racine: null, chemin: '', fichier: null, donnees: null });
  const base = `/api/projects/${encodeURIComponent(pid)}/archives`;
  const pr = () => (P.prive ? '&prive=1' : '');
  v.innerHTML = `<div class="pane ap-page"><div class="muted">Chargement des archives…</div></div>`;
  try { P.donnees = await api(`${base}?limite=60${pr()}`); } catch (e) { v.innerHTML = `<div class="pane"><div class="card"><div class="card-s">${esc(e.message)}</div></div></div>`; return; }
  const D = P.donnees;
  const racinesFichiers = D.racines.filter(r => r.id !== 'memoire');

  function entete() {
    const n = D.conversations?.total ?? 0;
    const sources = [...new Set(D.projet.archives.map(a => a.source))].join(', ');
    return `<div class="ap-tete"><h2>Archives de ${esc(nom)}</h2>
      <span class="muted">Lecture seule · ${D.projet.archives.map(a => `${esc(a.source)} « ${esc(a.projet)} »`).join(' + ') || 'aucune source de conversations'}</span></div>
      <div class="seg ap-seg">
        <button class="${P.sous === 'conversations' ? 'on' : ''}" data-sous="conversations">Conversations <span class="n">${n}</span></button>
        <button class="${P.sous === 'memoire' ? 'on' : ''}" data-sous="memoire">Mémoire <span class="n">${D.memoire.length}</span></button>
        <button class="${P.sous === 'fichiers' ? 'on' : ''}" data-sous="fichiers">Fichiers</button>
        <button class="chip ap-prive${P.prive ? ' on' : ''}" data-prive title="Les sujets privés (N3) sont masqués par défaut">${P.prive ? 'Privé visible' : 'Privé masqué'}</button>
      </div>`;
  }
  function conversations() {
    if (D.erreur_conversations) return `<div class="card"><div class="card-s">${esc(D.erreur_conversations)}</div></div>`;
    const c = D.conversations;
    if (!c || !c.conversations.length) return `<div class="muted ap-vide">Aucune conversation archivée pour l'instant${D.projet.archives.length ? ` (${esc(sourcesTxt())})` : ''}.</div>`;
    return `<div class="ap-liste">${c.conversations.map(x => `<a class="ac-ligne" href="#/conversations/${encodeURIComponent(x.cle)}">
        <div class="ac-l1"><span class="ac-titre${x.titre_masque ? ' muted' : ''}">${esc(x.titre)}</span><span class="ac-date">${quand(x.fin || x.debut)}</span></div>
        <div class="ac-l2 muted"><span>${esc(x.source_nom)}</span><span>· ${x.messages} msg</span></div></a>`).join('')}</div>
      ${c.total > c.conversations.length ? `<p class="muted">${c.conversations.length} sur ${c.total}. <a href="#/conversations" data-toutes>Toutes dans la vue Conversations</a> (filtre « ${esc(nom)} »).</p>` : ''}`;
  }
  const sourcesTxt = () => D.projet.archives.map(a => `${a.source} « ${a.projet} »`).join(' + ');
  function memoire() {
    if (!D.memoire.length) return `<div class="muted ap-vide">Pas encore de mémoire copiée. Elle arrive dans Brut/projets/${esc(pid)}/memoire (CLAUDE.md et mémoire Claude Code par la synchro du PC, ou un paquet projet importé).</div>`;
    return `<div class="ap-deux"><div class="ap-liste">${D.memoire.map(f => `<button class="ap-f${P.fichier === 'memoire:' + f.chemin ? ' on' : ''}" data-lire="memoire" data-chemin="${esc(f.chemin)}"><span>${esc(f.chemin)}</span><span class="muted">${taille(f.taille)}</span></button>`).join('')}</div><div class="ap-apercu" id="ap-apercu"><div class="muted">Choisis un fichier.</div></div></div>`;
  }
  async function fichiers() {
    if (!racinesFichiers.length) return '<div class="muted ap-vide">Aucun dossier de fichiers pour ce projet.</div>';
    if (!P.racine || !racinesFichiers.find(r => r.id === P.racine)) P.racine = (racinesFichiers.find(r => r.existe) || racinesFichiers[0]).id;
    const r = racinesFichiers.find(x => x.id === P.racine);
    let liste = '';
    if (!r.existe) liste = `<div class="muted ap-vide">Dossier absent pour l'instant (${esc(r.chemin)}).</div>`;
    else {
      try {
        const l = await api(`${base}/liste?racine=${encodeURIComponent(r.id)}&chemin=${encodeURIComponent(P.chemin)}`);
        const parts = P.chemin ? P.chemin.split('/') : [];
        liste = `<div class="ex-path"><button data-dos="">${esc(r.nom)}</button>${parts.map((x, i) => `/<button data-dos="${esc(parts.slice(0, i + 1).join('/'))}">${esc(x)}</button>`).join('')}</div>
          <div class="ap-liste">${l.entrees.map(x => x.dossier
            ? `<button class="ap-f" data-dos="${esc((P.chemin ? P.chemin + '/' : '') + x.nom)}"><span>${ic('folder')} ${esc(x.nom)}</span></button>`
            : `<button class="ap-f${P.fichier === r.id + ':' + (P.chemin ? P.chemin + '/' : '') + x.nom ? ' on' : ''}" data-lire="${esc(r.id)}" data-chemin="${esc((P.chemin ? P.chemin + '/' : '') + x.nom)}"><span>${esc(x.nom)}</span><span class="muted">${taille(x.taille)}</span></button>`).join('') || '<div class="muted">Dossier vide.</div>'}</div>`;
      } catch (e) { liste = `<div class="card"><div class="card-s">${esc(e.message)}</div></div>`; }
    }
    return `<div class="ex-roots">${racinesFichiers.map(x => `<button data-racine="${esc(x.id)}" class="${x.id === P.racine ? 'on' : ''}" title="${esc(x.chemin)}">${esc(x.nom)}</button>`).join('')}</div>
      <div class="ap-deux">${liste ? `<div>${liste}</div>` : ''}<div class="ap-apercu" id="ap-apercu"><div class="muted">Choisis un fichier.</div></div></div>`;
  }
  async function apercu(racine, chemin) {
    const el = v.querySelector('#ap-apercu'); if (!el) return;
    P.fichier = `${racine}:${chemin}`;
    for (const b of v.querySelectorAll('[data-lire]')) b.classList.toggle('on', `${b.dataset.lire}:${b.dataset.chemin}` === P.fichier);
    el.innerHTML = '<div class="muted">Lecture…</div>';
    try {
      const f = await api(`${base}/lire?racine=${encodeURIComponent(racine)}&chemin=${encodeURIComponent(chemin)}${pr()}`);
      const tete = `<div class="ap-ftete"><b>${esc(f.nom)}</b><span class="muted">${taille(f.taille)}${f.tronque ? ' · début seulement' : ''}${f.prives_masques ? ` · ${f.prives_masques} passage(s) privé(s) masqué(s)` : ''}</span></div>`;
      el.innerHTML = tete + (f.binaire ? '<div class="muted">Fichier non textuel : pas d’aperçu ici.</div>' : /\.md$/i.test(f.nom) ? `<div class="m-body">${md(f.texte)}</div>` : `<pre class="ac-outil ap-pre">${esc(f.texte)}</pre>`);
    } catch (e) { el.innerHTML = `<div class="card"><div class="card-s">${esc(e.message)}</div></div>`; }
  }
  async function dessiner() {
    const corps = P.sous === 'memoire' ? memoire() : P.sous === 'fichiers' ? await fichiers() : conversations();
    v.innerHTML = `<div class="pane ap-page">${entete()}<div class="ap-corps">${corps}</div></div>`;
    if (P.fichier) { const [r, ...c] = P.fichier.split(':'); if ((P.sous === 'memoire') === (r === 'memoire')) apercu(r, c.join(':')); }
  }

  if (v._apClic) v.removeEventListener('click', v._apClic);
  v._apClic = async e => {
    if (!v.querySelector('.ap-page')) return;
    const t = e.target.closest('button, a'); if (!t) return;
    if (t.dataset.sous) { P.sous = t.dataset.sous; P.fichier = null; return dessiner(); }
    if (t.dataset.racine) { P.racine = t.dataset.racine; P.chemin = ''; P.fichier = null; return dessiner(); }
    if (t.dataset.dos != null && !t.dataset.lire) { P.chemin = t.dataset.dos; P.fichier = null; return dessiner(); }
    if (t.dataset.lire) return apercu(t.dataset.lire, t.dataset.chemin);
    if (t.hasAttribute('data-toutes')) { e.preventDefault(); try { sessionStorage.setItem('acProjet', JSON.stringify({ jacquard_projet: pid, nom })); } catch {} location.hash = '#/conversations'; return; }
    if (t.hasAttribute('data-prive')) {
      if (!P.prive && !await confirmer('Afficher les sujets privés (N3) dans les archives de ce projet ? Ce sera noté dans le journal du garde.', { ok: 'Afficher' })) return;
      P.prive = !P.prive;
      try { P.donnees = await api(`${base}?limite=60${pr()}`); Object.assign(D, P.donnees); } catch (er) { toast(er.message, 'bad'); }
      return dessiner();
    }
  };
  v.addEventListener('click', v._apClic);
  await dessiner();
}
