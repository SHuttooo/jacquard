// Page « Messagerie » (#/messagerie, lot 5) : une seule boîte pour Gmail perso et pro (Discord plus tard), lecture d'un
// mail, et réponses en BROUILLONS. Rien ne part sans le bouton « Envoyer » d'un brouillon, qui passe par la route habituelle
// des envois (POST /api/envois/:id, session de l’utilisateur, phrase de confiance sur le téléphone) ; les agents n'ont pas ce
// bouton : ils ne peuvent que proposer un brouillon (proposer_envoi avec reponse_a), qui arrive ici et dans « En attente ».
// Sans compte connecté : bouton « Voir un exemple » (données simulées, aucun brouillon possible).
const E = { q: '', compte: '', demo: false, liste: null, sources: [], brouillons: [], non_lus: 0, ouvert: null, erreur: null };
const PALETTE = ['#4285f4', '#10a37f', '#d9822b', '#a855f7', '#e5484d', '#0ea5e9'];
const couleur = c => c === 'discord' ? '#5865f2' : PALETTE[[...String(c)].reduce((a, ch) => a + ch.charCodeAt(0), 0) % PALETTE.length];
const court = iso => { if (!iso) return ''; const d = new Date(iso), n = new Date(); return d.toDateString() === n.toDateString() ? d.toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short' }); };
const quand = iso => iso ? new Date(iso).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { dateStyle: 'full', timeStyle: 'short' }) : '';
const NOMS = { discord: 'Discord' }; // rempli avec les noms choisis par l’utilisateur (Réglages › Connecteurs)

export async function renderMessagerie(v, { api, esc, toast, confirmer = async t => confirm(t), focus = null, demanderAJacquard = null }) {
  const $ = s => v.querySelector(s);
  const qs = o => new URLSearchParams(Object.entries(o).filter(([, x]) => x != null && x !== '')).toString();
  v.innerHTML = `<div class="ac-page ms-page${focus ? ' ac-ouvert' : ''}">
    <section class="ac-col-liste">
      <div class="ac-tete"><h2>Messagerie</h2><span class="muted" id="ms-compte"></span></div>
      <form class="ac-filtres" id="ms-form" role="search"><input type="search" id="ms-q" placeholder="Chercher (syntaxe Gmail : from:, is:unread…)" value="${esc(E.q)}" autocomplete="off" enterkeyhint="search"></form>
      <div class="ac-sources" id="ms-sources"></div>
      <div id="ms-alertes"></div>
      <div class="ac-liste" id="ms-liste"><div class="muted ac-vide">Chargement…</div></div>
    </section>
    <section class="ac-col-fil" id="ms-fil"></section>
  </div>`;

  async function charger() {
    E.erreur = null;
    try {
      const r = await api(`/api/messagerie?${qs({ requete: E.q, compte: E.compte || null, demo: E.demo ? '1' : null })}`);
      E.liste = r.messages; E.sources = r.sources; for (const x of r.sources) NOMS[x.compte] = x.nom || x.compte; E.brouillons = r.brouillons || []; E.non_lus = r.non_lus || 0;
    } catch (e) { E.erreur = e.message || String(e); E.liste = []; }
  }
  const brouillonsDe = m => E.brouillons.filter(b => b.reponse_a?.compte === m.compte && b.reponse_a?.id === m.id);
  function dessinerSources() {
    const connecte = E.sources.some(s => s.ok);
    $('#ms-sources').innerHTML = [`<button class="chip${!E.compte ? ' on' : ''}" data-cpt="">Tout</button>`,
      ...E.sources.map(s => `<button class="chip${E.compte === s.compte ? ' on' : ''}" data-cpt="${esc(s.compte)}" ${s.bientot ? 'disabled title="Discord arrive plus tard"' : ''}><span class="ac-pastille" style="background:${couleur(s.compte)}"></span>${esc(NOMS[s.compte] || s.compte)}${s.bientot ? ' <span class="n">bientôt</span>' : s.ok ? ` <span class="n">${s.n}</span>` : ` <span class="n" title="${esc(s.erreur || 'pas connecté')}">${s.code === 'expire' ? 'déconnecté' : 'pas connecté'}</span>`}</button>`),
      `<a class="chip" href="#/messagerie" title="Tous les réseaux, archivés sur le NAS">Boîte unifiée</a>`,
      ...(!connecte || E.demo ? [`<button class="chip ac-prive${E.demo ? ' on' : ''}" data-demo title="Données simulées, pour voir la vue avant de connecter un compte">${E.demo ? 'Exemple affiché' : 'Voir un exemple'}</button>`] : [])].join('');
  }
  // Jetons Google en mode Test : 7 jours. Alerte 24 h avant (date et heure), puis « déconnecté » ; reconnexion en un clic.
  const dateH = iso => new Date(iso).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  function dessinerAlertes() {
    const el = $('#ms-alertes'); if (!el) return;
    el.innerHTML = E.demo ? '' : E.sources.filter(s => s.canal === 'gmail' && (s.code === 'expire' || s.echeance?.alerte)).map(s => s.code === 'expire'
      ? `<div class="ms-alerte ms-alerte-ko" data-alerte="${esc(s.compte)}"><span><b>Compte ${esc(NOMS[s.compte])} déconnecté</b> : l’autorisation Google a expiré${s.echeance?.expire_le ? ` (${esc(dateH(s.echeance.expire_le))})` : ''}. Reconnecte-toi pour revoir ces mails.</span><button class="btn primary" data-reco="${esc(s.compte)}">Reconnecter</button></div>`
      : `<div class="ms-alerte" data-alerte="${esc(s.compte)}"><span><b>Compte ${esc(NOMS[s.compte])}</b> : l’autorisation Google expire ${esc(dateH(s.echeance.expire_le))} (dans ${Math.max(1, Math.round(s.echeance.restant_h))} h). Reconnecte-le avant pour ne rien perdre.</span><button class="btn" data-reco="${esc(s.compte)}">Reconnecter maintenant</button></div>`).join('');
  }
  async function reconnecter(compte) {
    // Même flux que Réglages › Messagerie › Connecter : Google s'ouvre sur le bon compte, retour automatique dans Jacquard.
    const et = await api('/api/mail');
    if (et.type_client !== 'web') { location.hash = '#/reglages/messagerie'; return; }
    const r = await api(`/api/mail/${compte}/connexion`, { method: 'POST' });
    if (r.url) location.href = r.url;
  }
  function ligne(m) {
    const nb = brouillonsDe(m).filter(b => b.statut === 'en_attente').length;
    return `<a class="ac-ligne${E.ouvert?.cle === m.cle ? ' on' : ''}${m.non_lu ? ' ms-nonlu' : ''}" href="#/messagerie/${esc(m.compte)}/${encodeURIComponent(m.id)}" data-cle="${esc(m.cle)}">
      <div class="ac-l1"><span class="ac-pastille" style="background:${couleur(m.compte)}" title="${esc(NOMS[m.compte] || m.compte)}"></span><span class="ac-titre">${esc(m.de_nom || m.de)}</span><span class="ac-date" title="${esc(quand(m.date))}">${court(m.date)}</span></div>
      <div class="ac-l2"><span class="ms-objet">${esc(m.objet)}</span>${m.important ? '<span class="ac-etq">important</span>' : ''}${nb ? `<span class="ac-etq ms-etq-b">brouillon à valider</span>` : ''}</div>
      <div class="ac-extrait">${esc(m.extrait)}</div></a>`;
  }
  function dessinerListe() {
    const el = $('#ms-liste');
    $('#ms-compte').textContent = E.liste ? `${E.liste.length} message${E.liste.length > 1 ? 's' : ''}${E.non_lus ? ` · ${E.non_lus} non lu${E.non_lus > 1 ? 's' : ''}` : ''}${E.demo ? ' · exemple' : ''}` : '';
    if (E.erreur) { el.innerHTML = `<div class="card ac-vide"><div class="card-s">${esc(E.erreur)}</div></div>`; return; }
    const aucun = !E.sources.some(s => s.ok);
    el.innerHTML = E.liste.map(ligne).join('') || (aucun && !E.demo
      ? `<div class="ac-vide"><p>Aucun compte Google connecté à Jacquard.</p><p><a href="#/reglages/messagerie">Réglages › Messagerie</a> : ajoute et connecte tes comptes. En attendant, « Voir un exemple » montre la vue avec des mails simulés.</p></div>`
      : `<div class="muted ac-vide">${E.q ? 'Rien trouvé.' : 'Boîte vide pour ce filtre.'}</div>`);
  }

  // ---------- Un message + ses brouillons ----------
  function carteBrouillon(b) {
    const ouvert = b.statut === 'en_attente';
    const etat = { en_attente: 'à valider', envoye: 'envoyé', brouillon: 'brouillon Gmail créé', refuse: 'décliné', remplace: 'remplacé', copie: 'copié' }[b.statut] || b.statut;
    return `<div class="card ms-brouillon" data-env="${b.id}">
      <div class="ms-b-tete"><b>Brouillon #${b.id}</b> <span class="ac-etq">${esc(etat)}</span> <span class="muted">depuis ${esc(NOMS[b.compte] || b.compte || 'ce compte')}${b.thread_id ? ' · proposé par un agent' : ''}</span></div>
      ${ouvert ? `<label>À <input data-champ="destinataires" value="${esc(b.destinataires)}"></label>
      <label>Objet <input data-champ="objet" value="${esc(b.objet || '')}"></label>
      <textarea data-champ="texte" rows="8">${esc(b.texte)}</textarea>
      <div class="ms-b-act"><button class="btn" data-dec="modifier">Enregistrer</button><button class="btn" data-dec="brouillon" title="Le range dans les brouillons Gmail, rien ne part">Mettre dans Gmail</button><button class="btn" data-dec="refuse">Décliner</button><button class="btn primary" data-dec="envoyer">Envoyer…</button></div>`
      : `<div class="muted">À ${esc(b.destinataires)} — ${esc(b.objet || '')}</div>${b.resultat ? `<div class="muted">${esc(b.resultat)}</div>` : ''}`}
    </div>`;
  }
  function dessinerFil() {
    const el = $('#ms-fil'), m = E.ouvert;
    if (!m) { el.innerHTML = `<div class="ac-accueil muted"><p>Choisis un message à gauche.</p><p>Une réponse devient un <b>brouillon</b> : rien ne part sans ton clic sur « Envoyer ».</p></div>`; return; }
    if (m.erreur) { el.innerHTML = `<div class="ac-accueil"><p>${esc(m.erreur)}</p></div>`; return; }
    const bs = brouillonsDe(m);
    el.innerHTML = `<div class="ac-fil-tete"><button class="btn ac-retour" data-retour>Liste</button><div class="ac-fil-titre"><h3>${esc(m.objet)}</h3>
        <div class="muted"><span class="ac-pastille" style="background:${couleur(m.compte)}"></span>${esc(NOMS[m.compte])} · de ${esc(m.de)} · ${esc(quand(m.date))}${m.cc ? ` · cc ${esc(m.cc)}` : ''}</div></div></div>
      <div class="ac-msgs">
        <div class="ms-corps">${esc(m.texte || m.extrait || '')}</div>
        ${(m.pieces_jointes || []).length ? `<div class="ac-pj">${m.pieces_jointes.map(p => `<span class="chip">${esc(p.nom)}</span>`).join('')}</div>` : ''}
        ${bs.map(carteBrouillon).join('')}
        <form class="card ms-repondre" id="ms-rep">
          <div class="ms-b-tete"><b>Répondre</b> <span class="muted">à ${esc(m.repondre_a || m.de_adresse || m.de)} — devient un brouillon à valider</span></div>
          <textarea id="ms-texte" rows="6" placeholder="Ta réponse (la citation du message suit si la case est cochée)"></textarea>
          <div class="ms-b-act"><label class="muted"><input type="checkbox" id="ms-citer" checked> citer le message</label>
            ${demanderAJacquard ? '<button type="button" class="btn" data-jacquard title="Jacquard lit le mail et propose un brouillon ici (rien ne part)">Demander un brouillon à Jacquard</button>' : ''}
            <button class="btn primary" ${E.demo ? 'disabled title="Exemple : aucun brouillon"' : ''}>Préparer le brouillon</button></div>
        </form>
      </div>`;
  }
  async function ouvrir(compte, id) {
    E.ouvert = { cle: `gmail:${compte}:${id}`, compte, id, objet: 'Chargement…', de: '', texte: '' };
    v.querySelector('.ac-page').classList.add('ac-ouvert');
    dessinerFil(); dessinerListe();
    try { E.ouvert = await api(`/api/messagerie/${compte}/${encodeURIComponent(id)}${E.demo ? '?demo=1' : ''}`); }
    catch (e) { E.ouvert = { cle: `gmail:${compte}:${id}`, compte, id, erreur: e.message }; }
    dessinerFil(); dessinerListe();
  }
  async function toutRecharger() { await charger(); dessinerSources(); dessinerAlertes(); dessinerListe(); dessinerFil(); }

  // ---------- Gestes ----------
  v.onclick = async e => {
    const t = e.target.closest('[data-cpt],[data-demo],[data-retour],[data-dec],[data-jacquard],[data-reco],.ac-ligne');
    if (!t) return;
    if (t.hasAttribute('data-reco')) { try { await reconnecter(t.dataset.reco); } catch (err) { toast(err.message, 'bad'); } return; }
    if (t.matches('.ac-ligne')) { e.preventDefault(); const m = E.liste.find(x => x.cle === t.dataset.cle); if (m) { history.replaceState(history.state, '', `#/messagerie/${m.compte}/${encodeURIComponent(m.id)}`); ouvrir(m.compte, m.id); } return; }
    if (t.hasAttribute('data-cpt')) { E.compte = t.dataset.cpt; await toutRecharger(); return; }
    if (t.hasAttribute('data-demo')) { E.demo = !E.demo; E.ouvert = null; await toutRecharger(); return; }
    if (t.hasAttribute('data-retour')) { E.ouvert = null; v.querySelector('.ac-page').classList.remove('ac-ouvert'); history.replaceState(history.state, '', '#/messagerie/gmail'); dessinerFil(); return; }
    if (t.hasAttribute('data-jacquard')) {
      const m = E.ouvert; if (!m || E.demo) { toast('Exemple : rien à demander à Jacquard', 'bad'); return; }
      const consigne = ($('#ms-texte')?.value || '').trim();
      try { await demanderAJacquard(`Prépare une réponse au mail ${m.id} de ma boîte ${m.compte} (« ${m.objet} », de ${m.de}). Lis-le avec lire_mail (compte ${m.compte}), puis propose la réponse avec proposer_envoi (canal gmail, compte ${m.compte}, reponse_a « ${m.id} »). N'envoie rien : je validerai le brouillon.${consigne ? `\nCe que je veux dire : ${consigne}` : ''}`); toast('Demandé à Jacquard : son brouillon arrivera ici et dans « En attente ».'); }
      catch (err) { toast(err.message, 'bad'); }
      return;
    }
    if (t.hasAttribute('data-dec')) {
      const carte = t.closest('[data-env]'), id = carte.dataset.env, dec = t.dataset.dec;
      const champs = Object.fromEntries([...carte.querySelectorAll('[data-champ]')].map(x => [x.dataset.champ, x.value]));
      const b = E.brouillons.find(x => String(x.id) === id);
      try {
        // Les champs modifiés sont enregistrés d'abord : c'est exactement ce texte-là qui part (ou va dans Gmail).
        // Empreinte du contenu affiché (garde, 29/11) : si le contenu a changé depuis, le serveur n'envoie rien (409).
        let emp = b?.empreinte || null;
        if (b && (champs.destinataires !== b.destinataires || champs.objet !== (b.objet || '') || champs.texte !== b.texte)) { const m = await api(`/api/envois/${id}`, { method: 'POST', body: { decision: 'modifier', ...champs } }); emp = m?.envoi?.empreinte || emp; }
        if (dec === 'envoyer' && !(await confirmer(`Envoyer ce mail à ${champs.destinataires} depuis ta boîte ${NOMS[b?.compte] || b?.compte || 'Gmail'} ? Il partira tout de suite.`))) return;
        if (dec !== 'modifier') { const r = await api(`/api/envois/${id}`, { method: 'POST', body: { decision: dec, ...(dec === 'envoyer' ? { empreinte: emp } : {}) } }); toast(r.resultat || 'Fait'); } else toast('Brouillon enregistré');
      } catch (err) { toast(err.message, 'bad'); }
      await toutRecharger();
    }
  };
  v.onsubmit = async e => {
    e.preventDefault();
    if (e.target.id === 'ms-form') { E.q = $('#ms-q').value.trim(); await toutRecharger(); return; }
    if (e.target.id === 'ms-rep') {
      const m = E.ouvert; if (!m || E.demo) return;
      try { const r = await api('/api/messagerie/brouillon', { method: 'POST', body: { compte: m.compte, id: m.id, texte: $('#ms-texte').value, citer: $('#ms-citer').checked } }); toast(r.note || 'Brouillon prêt'); }
      catch (err) { toast(err.message, 'bad'); }
      await toutRecharger();
    }
  };

  await charger(); dessinerSources(); dessinerAlertes(); dessinerListe();
  const f = String(focus || '').split('/');
  if (f[0] && f[1]) await ouvrir(f[0], decodeURIComponent(f.slice(1).join('/'))); else { E.ouvert = null; dessinerFil(); }
}
