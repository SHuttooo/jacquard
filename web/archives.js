// Page « Conversations » : toutes les conversations archivées de l’utilisateur (Brut/conversations) — Claude Code, Antigravity,
// Codex, Jacquard, ChatGPT, claude.ai, Gemini, Discord — consultables comme des fils, en lecture seule.
// Liste filtrable (source, période), recherche plein texte, ouverture d'un fil (#/conversations/<clé>).
// Bureau : liste à gauche, fil à droite. Téléphone (< 761 px) : l'un ou l'autre, bouton « Liste » pour revenir.
// L'état (filtres, liste chargée, défilement) vit dans le module : il survit aux changements d'adresse.
const E = { q: '', source: '', periode: '', projet: '', projets: [], jacquardProjet: null, liste: null, total: 0, sources: [], decalage: 0, cleListe: '', fil: null, outils: false, prive: false, scrollListe: 0, erreur: null };
const PAGE = 60, PAGE_FIL = 200;
const PERIODES = [['', 'Tout'], ['7j', '7 jours'], ['30j', '30 jours'], ['3m', '3 mois'], ['12m', '12 mois']];
const COULEURS = { 'claude-code': '#d97757', 'claude-ai': '#c96442', chatgpt: '#10a37f', gemini: '#4285f4', antigravity: '#8b5cf6', codex: '#0ea5e9', discord: '#5865f2', jacquard: '#e5b32b', vocal: '#94a3b8' };
const couleur = s => COULEURS[String(s || '').split('/')[0]] || '#94a3b8';
const jour = iso => iso ? new Date(iso).toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const quand = iso => iso ? new Date(iso).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const court = iso => { if (!iso) return ''; const d = new Date(iso), n = new Date(); return d.toDateString() === n.toDateString() ? d.toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { hour: '2-digit', minute: '2-digit' }) : d.getFullYear() === n.getFullYear() ? d.toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short' }) : d.toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short', year: '2-digit' }); };
const TEL = () => matchMedia('(max-width: 760px)').matches;

import { ic } from './icones.js'; // jeu d'icônes commun (V1 Jacquard)
export async function renderArchives(v, { api, esc, md, toast, confirmer = async t => confirm(t), focus = null }) {
  const params = (extra = {}) => {
    const u = new URLSearchParams();
    if (E.q) u.set('q', E.q);
    if (E.source) u.set('source', E.source);
    if (E.periode) u.set('periode', E.periode);
    // Projet : un groupe de la liste (plusieurs noms d'archive possibles), ou toutes les archives d'un projet Jacquard.
    if (E.jacquardProjet) u.set('jacquard_projet', E.jacquardProjet.id);
    else if (E.projet) { const g = E.projets.find(x => x.nom === E.projet); u.set('projet', (g?.projets || [E.projet]).join('|')); }
    if (E.prive) u.set('prive', '1');
    for (const [k, x] of Object.entries(extra)) if (x != null && x !== '') u.set(k, x);
    return u.toString();
  };
  const cleFiltres = () => JSON.stringify([E.q, E.source, E.periode, E.prive, E.projet, E.jacquardProjet?.id || null]);

  async function chargerListe(suite = false) {
    const decalage = suite ? E.liste.length : 0;
    const r = await api(`/api/archives-conv?${params({ limite: PAGE, decalage })}`);
    E.liste = suite ? [...E.liste, ...r.conversations] : r.conversations;
    E.total = r.total; E.sources = r.sources || E.sources; E.projets = r.projets || E.projets; E.masquesListe = r.extraits_prives_masques || 0;
    E.cleListe = cleFiltres(); E.erreur = null;
  }
  async function chargerFil(cle, suite = false) {
    const decalage = suite ? E.fil.messages.length : 0;
    const r = await api(`/api/archives-conv/fil?${new URLSearchParams({ cle, limite: PAGE_FIL, decalage, ...(E.outils ? { outils: '1' } : {}), ...(E.prive ? { prive: '1' } : {}) })}`);
    if (suite) { E.fil.messages.push(...r.messages); } else E.fil = r;
  }

  // La page était-elle déjà affichée (passage d'un fil à l'autre) ? Sinon (on revient d'une autre vue), le masque privé revient.
  const dejaLa = !!v.querySelector('.ac-page');
  try { const jp = JSON.parse(sessionStorage.getItem('acProjet') || 'null'); if (jp?.jacquard_projet) { E.jacquardProjet = { id: jp.jacquard_projet, nom: jp.nom || jp.jacquard_projet }; E.projet = ''; } sessionStorage.removeItem('acProjet'); } catch {}
  if (!dejaLa && E.prive) { E.prive = false; E.liste = null; }

  // ---------- Squelette ----------
  v.innerHTML = `<div class="ac-page${focus ? ' ac-ouvert' : ''}">
    <section class="ac-col-liste">
      <div class="ac-tete"><h2>Historique IA</h2><span class="muted" id="ac-compte"></span></div>
      <form class="ac-filtres" id="ac-form" role="search">
        <input type="search" id="ac-q" placeholder="Chercher dans toutes les conversations" value="${esc(E.q)}" autocomplete="off" enterkeyhint="search">
        <select id="ac-projet" title="Projet (dossier de travail, projet claude.ai…)"></select>
        <select id="ac-periode" title="Période">${PERIODES.map(([k, n]) => `<option value="${k}" ${E.periode === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
      </form>
      <div class="ac-sources" id="ac-sources"></div>
      <div class="ac-liste" id="ac-liste"><div class="muted ac-vide">Chargement…</div></div>
    </section>
    <section class="ac-col-fil" id="ac-fil"></section>
  </div>`;
  const $ = s => v.querySelector(s);

  // ---------- Liste ----------
  function dessinerProjets() {
    const sel = $('#ac-projet'); if (!sel) return;
    sel.innerHTML = `<option value="">Tous les projets</option>${E.jacquardProjet ? `<option value="jp:${esc(E.jacquardProjet.id)}" selected>${esc(E.jacquardProjet.nom)} (projet Jacquard)</option>` : ''}${E.projets.map(g => `<option value="${esc(g.nom)}" ${!E.jacquardProjet && E.projet === g.nom ? 'selected' : ''}>${esc(g.nom)} (${g.n})</option>`).join('')}`;
  }
  function dessinerSources() {
    dessinerProjets();
    const tot = E.sources.reduce((a, s) => a + s.n, 0);
    $('#ac-sources').innerHTML = [`<button class="chip${!E.source ? ' on' : ''}" data-src="">Toutes <span class="n">${tot}</span></button>`,
      ...E.sources.map(s => `<button class="chip${E.source === s.source ? ' on' : ''}" data-src="${esc(s.source)}"><span class="ac-pastille" style="background:${couleur(s.source)}"></span>${esc(s.nom)} <span class="n">${s.n}</span></button>`)].join('')
      + `<button class="chip ac-prive${E.prive ? ' on' : ''}" data-prive title="Les sujets privés (N3 : santé, intimité, montants…) sont masqués par défaut">${E.prive ? 'Privé visible' : 'Privé masqué'}</button>`;
  }
  function ligne(c) {
    const actif = E.fil?.cle === c.cle || focus === c.cle;
    const ex = c.extrait ? `<div class="ac-extrait">${c.extrait.auteur === 'proprio' ? '<b>Toi</b> : ' : ''}${esc(c.extrait.texte).replace(/«/g, '<mark>').replace(/»/g, '</mark>')}</div>` : '';
    return `<a class="ac-ligne${actif ? ' on' : ''}" href="#/conversations/${encodeURIComponent(c.cle)}" data-cle="${esc(c.cle)}">
      <div class="ac-l1"><span class="ac-pastille" style="background:${couleur(c.source)}" title="${esc(c.source_nom)}"></span><span class="ac-titre${c.titre_masque ? ' muted' : ''}">${esc(c.titre)}</span><span class="ac-date" title="${esc(quand(c.fin || c.debut))}">${court(c.fin || c.debut)}</span></div>
      <div class="ac-l2 muted"><span>${esc(c.source_nom)}</span>${c.projet ? `<span>· ${esc(c.projet)}</span>` : ''}<span>· ${c.trouves ? `${c.trouves} trouvé${c.trouves > 1 ? 's' : ''}` : `${c.messages} msg`}</span>${c.lance_depuis ? '<span title="Lancée depuis un fil de projet">· relais</span>' : ''}</div>
      ${ex}</a>`;
  }
  function dessinerListe() {
    const el = $('#ac-liste');
    if (E.erreur) { el.innerHTML = `<div class="card ac-vide"><div class="card-s">${esc(E.erreur)}</div></div>`; $('#ac-compte').textContent = ''; return; }
    if (!E.liste) return;
    $('#ac-compte').textContent = `${E.total} conversation${E.total > 1 ? 's' : ''}${E.q ? ' trouvée' + (E.total > 1 ? 's' : '') : ''}${E.masquesListe ? ` · ${E.masquesListe} extrait${E.masquesListe > 1 ? 's' : ''} privé${E.masquesListe > 1 ? 's' : ''} masqué${E.masquesListe > 1 ? 's' : ''}` : ''}`;
    el.innerHTML = (E.liste.map(ligne).join('') || `<div class="muted ac-vide">${E.q ? 'Rien trouvé. Essaie un autre mot, ou retire un filtre.' : 'Aucune conversation pour ce filtre.'}</div>`)
      + (E.liste.length < E.total ? `<button class="btn ac-plus" data-plus>Afficher plus (${E.total - E.liste.length} restantes)</button>` : '');
  }
  async function rafraichirListe() {
    $('#ac-liste').classList.add('charge');
    try { await chargerListe(); } catch (e) { E.erreur = e.message || String(e); }
    $('#ac-liste').classList.remove('charge');
    dessinerSources(); dessinerListe();
    $('#ac-liste').scrollTop = 0;
  }

  // ---------- Fil ----------
  const nomAuteur = m => m.auteur === 'proprio' ? 'Toi' : m.role === 'assistant' ? (m.modele || m.auteur || 'Assistant') : m.role === 'tool' ? 'Outil' : m.role === 'system' ? 'Système' : (m.auteur || 'Inconnu');
  function message(m) {
    const moi = m.auteur === 'proprio';
    const pj = m.pieces_jointes?.length ? `<div class="ac-pj">${m.pieces_jointes.map(p => `<span class="chip">${ic('clip')} ${esc(p)}</span>`).join('')}</div>` : '';
    const etiquettes = [m.branche_alternative ? '<span class="ac-etq" title="Réponse régénérée ou message modifié : pas sur la branche finale">branche alternative</span>' : '', m.dicte ? '<span class="ac-etq">dicté</span>' : '', m.tronque ? `<span class="ac-etq">tronqué (${Math.round(m.tronque / 1000)} k caractères)</span>` : ''].join('');
    const corps = m.masque ? `<div class="ac-masque">${esc(m.texte)}</div>` : m.role === 'tool' || m.role === 'system' ? `<pre class="ac-outil">${esc(m.texte)}</pre>` : moi ? `<div class="m-user">${esc(m.texte)}</div>` : `<div class="m-body">${md(m.texte)}</div>`;
    return `<div class="ac-msg ${moi ? 'moi' : m.role === 'tool' || m.role === 'system' ? 'outil' : 'autre'}" data-n="${m.n}">
      <div class="m-who"><span class="tag">${esc(nomAuteur(m))}</span><span class="time" title="${esc(quand(m.quand))}">${esc(quand(m.quand))}</span>${etiquettes}</div>${corps}${pj}</div>`;
  }
  function dessinerFil() {
    const el = $('#ac-fil');
    if (!E.fil) { el.innerHTML = `<div class="ac-accueil muted"><p>Choisis une conversation à gauche.</p><p>Elles viennent de Brut/conversations et sont en lecture seule : rien n'est modifié ici.</p></div>`; return; }
    const f = E.fil;
    const auteurs = Object.entries(f.par_auteur || {}).sort((a, b) => b[1] - a[1]).map(([a, n]) => `${a === 'proprio' ? 'toi' : esc(a)} ${n}`).join(' · ');
    el.innerHTML = `<div class="ac-fil-tete">
        <button class="btn ac-retour" data-retour>← Liste</button>
        <div class="ac-fil-titre"><h3>${esc(f.titre)}</h3>
          <div class="muted"><span class="ac-pastille" style="background:${couleur(f.source)}"></span> ${esc(f.source_nom)}${f.projet ? ` · ${esc(f.projet)}` : ''} · ${esc(jour(f.debut))}${f.fin && jour(f.fin) !== jour(f.debut) ? ` → ${esc(jour(f.fin))}` : ''} · ${f.total} message${f.total > 1 ? 's' : ''}</div>
          <div class="muted ac-fil-meta">${auteurs}${f.outils_et_systeme_caches ? ` · ${f.outils_et_systeme_caches} appels d'outils et messages système cachés` : ''}${f.prives_masques ? ` · ${f.prives_masques} privé${f.prives_masques > 1 ? 's' : ''} masqué${f.prives_masques > 1 ? 's' : ''}` : ''}${f.branches_alternatives ? ` · ${f.branches_alternatives} en branche alternative` : ''}</div>
        </div>
        <div class="ac-fil-act">
          <button class="chip${E.outils ? ' on' : ''}" data-outils title="Montrer aussi les appels d'outils et les messages système">Outils</button>
          <button class="chip" data-copier title="Copier le chemin du fichier dans Brut">Chemin</button>
        </div>
      </div>
      <div class="ac-msgs" id="ac-msgs">${f.messages.map(message).join('') || '<div class="muted">Aucun message lisible dans ce fil.</div>'}
        ${f.messages.length < f.total ? `<button class="btn ac-plus" data-plus-fil>Charger la suite (${f.total - f.messages.length} messages)</button>` : ''}</div>`;
  }
  async function ouvrir(cle) {
    $('#ac-fil').innerHTML = '<div class="muted ac-accueil">Ouverture…</div>';
    v.querySelector('.ac-page').classList.add('ac-ouvert');
    try { await chargerFil(cle); } catch (e) { E.fil = null; $('#ac-fil').innerHTML = `<div class="card ac-accueil"><div class="card-s">${esc(e.message || e)}</div><p><button class="btn" data-retour>← Liste</button></p></div>`; return; }
    dessinerFil();
    $('#ac-fil').scrollTop = 0;
    for (const a of v.querySelectorAll('.ac-ligne')) a.classList.toggle('on', a.dataset.cle === cle);
  }

  // ---------- Événements ----------
  let minuteur = null;
  $('#ac-q').addEventListener('input', () => { clearTimeout(minuteur); minuteur = setTimeout(() => { E.q = $('#ac-q').value.trim(); rafraichirListe(); }, 350); });
  $('#ac-form').addEventListener('submit', e => { e.preventDefault(); clearTimeout(minuteur); E.q = $('#ac-q').value.trim(); rafraichirListe(); $('#ac-q').blur(); });
  $('#ac-periode').addEventListener('change', () => { E.periode = $('#ac-periode').value; rafraichirListe(); });
  $('#ac-projet').addEventListener('change', () => { const x = $('#ac-projet').value; E.jacquardProjet = x.startsWith('jp:') ? E.jacquardProjet : null; E.projet = x.startsWith('jp:') ? '' : x; rafraichirListe(); });
  $('#ac-liste').addEventListener('scroll', () => { E.scrollListe = $('#ac-liste').scrollTop; }, { passive: true });
  // #view est réutilisé d'une page à l'autre : un seul gestionnaire à la fois (sinon chaque ouverture de fil en ajoute un).
  if (v._acClic) v.removeEventListener('click', v._acClic);
  v._acClic = async e => {
    if (!v.querySelector('.ac-page')) return;
    const t = e.target.closest('button, a'); if (!t || !v.contains(t)) return;
    if (t.dataset.src != null && t.classList.contains('chip')) { E.source = t.dataset.src; return rafraichirListe(); }
    if (t.hasAttribute('data-prive')) {
      if (!E.prive && !await confirmer('Afficher les sujets privés (N3 : santé, intimité, montants précis…) dans cette vue ? Ce sera noté dans le journal du garde. Ils seront de nouveau masqués en quittant la page.', { ok: 'Afficher' })) return;
      E.prive = !E.prive; await rafraichirListe(); if (E.fil) await ouvrir(E.fil.cle); return;
    }
    if (t.hasAttribute('data-plus')) { t.disabled = true; try { await chargerListe(true); } catch (er) { toast(er.message, 'bad'); } const s = $('#ac-liste').scrollTop; dessinerListe(); $('#ac-liste').scrollTop = s; return; }
    if (t.hasAttribute('data-plus-fil')) { t.disabled = true; try { await chargerFil(E.fil.cle, true); } catch (er) { toast(er.message, 'bad'); } const s = $('#ac-fil').scrollTop; dessinerFil(); $('#ac-fil').scrollTop = s; return; }
    if (t.hasAttribute('data-outils')) { E.outils = !E.outils; return ouvrir(E.fil.cle); }
    if (t.hasAttribute('data-copier')) { try { await navigator.clipboard.writeText(E.fil.fichier); toast('Chemin copié : ' + E.fil.fichier); } catch { toast(E.fil.fichier); } return; }
    if (t.hasAttribute('data-retour')) { e.preventDefault(); E.fil = null; location.hash = '#/conversations'; return; }
  };
  v.addEventListener('click', v._acClic);

  // ---------- Premier affichage ----------
  if (!E.liste || E.cleListe !== cleFiltres()) await rafraichirListe();
  else { dessinerSources(); dessinerListe(); $('#ac-liste').scrollTop = E.scrollListe; }
  if (focus) await ouvrir(focus); else { E.fil = null; dessinerFil(); }
  if (!TEL() && !focus) $('#ac-q').focus({ preventScroll: true });
}
