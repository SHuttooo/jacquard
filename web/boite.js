// Page « Messagerie » unifiée (#/messagerie, 30/11 ; v2 du 06/12) : WhatsApp, Discord, Telegram, Signal, SMS, LinkedIn,
// Instagram, Messenger, Slack, Outlook de l'école et Gmail dans UNE boîte, tout gardé sur le NAS (archive chiffrée).
// v2 : trois colonnes — COMPTES à gauche (Mail perso, Mail pro, puis un par réseau ; sélection multiple gardée sur
// l'appareil), LISTE des conversations au milieu, CONVERSATION ouverte à droite, aux couleurs du réseau (classes
// .bx-theme-*, sans logo). Les mails Gmail arrivent dans la même liste (synchronisation Gmail → boîte à l'ouverture).
// Sécurité (« tu ne devras pas les lire, juste les stocker ») :
// - tout texte venu d'un message est échappé (esc) et affiché en texte brut : aucune balise, aucune image distante ;
// - les liens ne sont jamais cliquables directement : domaine réel affiché, ouverture seulement après confirmation ;
// - les pièces jointes ne s'ouvrent jamais : téléchargement par clic, avec l'avertissement de risque ;
// - « Envoyer » crée une carte « Message à valider » : Gmail part au clic « Envoyer » de la carte ; les autres réseaux :
//   « Copier » (L’utilisateur colle lui-même dans l'application). Rien ne part sans son clic ;
// - Jacquard ne lit AUCUNE conversation par défaut : « Suggérer une réponse (une fois) » ou « Autoriser pour cette
//   conversation » ouvrent l'accès à CELLE-CI seulement (server/messages-acces-ia.mjs), « Retirer l'accès » le referme.
// L'ancienne boîte Gmail en direct reste à #/messagerie/gmail.
const E = { q: '', mode: 'mixte', filtre: '', contact: '', voirPrive: false, demo: false, data: null, ouverte: null, onglet: '', regles: null, erreur: null,
  sel: null, ia: { conv: null, sugg: [], charge: false } };
const court = iso => { if (!iso) return ''; const d = new Date(iso), n = new Date(); return d.toDateString() === n.toDateString() ? d.toLocaleTimeString((window.JACQUARD_LOCALE || 'fr-FR'), { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString((window.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short', ...(d.getFullYear() !== n.getFullYear() ? { year: 'numeric' } : {}) }); };
const quand = iso => iso ? new Date(iso).toLocaleString((window.JACQUARD_LOCALE || 'fr-FR'), { dateStyle: 'medium', timeStyle: 'short' }) : 'date inconnue';
const RE_URL = /\b(?:https?|ftp):\/\/[^\s<>"'`)\]]+|\bwww\.[^\s<>"'`)\]]+|\b(?:javascript|data|vbscript|file):[^\s<>"'`]+/gi;
const SUSPECT = { 'consigne-ia': 'consigne adressée à une IA', 'ordre-action': 'demande d’action', 'fausse-etiquette': 'fausse étiquette Jacquard', balise: 'balise HTML', outil: 'commande ou outil', 'image-distante': 'image distante' };
// Thème du panneau de conversation (couleurs et typo seulement, aucune marque) ; les autres réseaux : thème par défaut.
const THEMES = new Set(['whatsapp', 'instagram', 'discord', 'gmail', 'telegram', 'linkedin']);
const CLE_SEL = 'jacquard.boite-comptes', CLE_SYNCHRO = 'jacquard.boite-synchro-gmail';
const lireSel = () => { try { const x = JSON.parse(localStorage.getItem(CLE_SEL)); return Array.isArray(x) && x.length ? x.map(String) : null; } catch { return null; } };
const ecrireSel = s => { try { if (s) localStorage.setItem(CLE_SEL, JSON.stringify(s)); else localStorage.removeItem(CLE_SEL); } catch {} };
const cleDe = c => (c.reseau === 'gmail' ? `gmail:${c.compte}` : c.reseau);

export async function renderBoite(v, { api, esc, toast, confirmer = async t => confirm(t), focus = null, demanderAJacquard = null }) {
  const $ = s => v.querySelector(s);
  const qs = o => new URLSearchParams(Object.entries(o).filter(([, x]) => x != null && x !== '' && x !== false).map(([k, x]) => [k, x === true ? '1' : x])).toString();
  const couleur = r => E.data?.reseaux?.find(x => x.id === r)?.couleur || '#64748b';
  const nomR = r => E.data?.reseaux?.find(x => x.id === r)?.nom || r;
  E.sel = lireSel();
  // Texte d'un message : échappé, puis les URL (déjà échappées) remplacées par un « lien désarmé » non cliquable.
  const texteSur = t => { // URL repérées sur le texte BRUT, chaque morceau échappé à part
    const s = String(t || ''); let out = '', k = 0;
    for (const m of s.matchAll(RE_URL)) {
      const u = m[0].replace(/[.,;:!?]+$/, ''); out += esc(s.slice(k, m.index)); k = m.index + u.length;
      let d = '?'; try { d = /^(javascript|data|vbscript|file):/i.test(u) ? u.split(':')[0] + ':' : new URL(/^www\./i.test(u) ? `http://${u}` : u).hostname; } catch {}
      out += `<button type="button" class="bx-lien" data-lien="${esc(u)}" title="${esc(u)}">lien vers ${esc(d)}</button>`;
    }
    return out + esc(s.slice(k));
  };

  // ---------- Comptes (colonne de gauche) ----------
  // Un bouton par compte Gmail relié (Mail perso, Mail pro…), puis un par réseau présent dans la boîte.
  function comptes() {
    const d = E.data || {}, noms = d.noms_comptes || {}, out = new Map();
    const gm = d.comptes_gmail || [];
    const nomGmail = id => { const n = gm.find(x => x.id === id)?.nom || id; return /mail/i.test(n) ? n : `Mail ${n.charAt(0).toLowerCase()}${n.slice(1)}`; };
    for (const g of gm) out.set(`gmail:${g.id}`, { cle: `gmail:${g.id}`, reseau: 'gmail', compte: g.id, nom: nomGmail(g.id), non_lus: 0, conversations: 0, adresse: g.adresse || null, connecte: g.connecte });
    for (const c of d.totaux?.comptes || []) {
      const cle = cleDe(c);
      const x = out.get(cle) || { cle, reseau: c.reseau, compte: c.reseau === 'gmail' ? c.compte : null, nom: c.reseau === 'gmail' ? nomGmail(c.compte) : (noms[c.reseau] || nomR(c.reseau)), non_lus: 0, conversations: 0 };
      x.non_lus += c.non_lus || 0; x.conversations += c.conversations || 0; out.set(cle, x);
    }
    return [...out.values()].sort((a, b) => (a.reseau === 'gmail') !== (b.reseau === 'gmail') ? (a.reseau === 'gmail' ? -1 : 1) : a.nom.localeCompare(b.nom, 'fr'));
  }
  const selActive = () => { const tous = comptes().map(c => c.cle); const s = (E.sel || []).filter(k => tous.includes(k)); return s.length ? s : null; };
  const choisi = cle => { const s = selActive(); return !s || s.includes(cle); };
  const nomCompte = c => comptes().find(x => x.cle === cleDe(c))?.nom || nomR(c.reseau);

  v.innerHTML = `<div class="ac-page bx-page bx3${focus ? ' ac-ouvert' : ''}">
    <nav class="bx-comptes" id="bx-comptes" aria-label="Comptes"></nav>
    <section class="ac-col-liste bx-col-liste" aria-label="Conversations">
      <div class="ac-tete"><h2>Messagerie</h2><span class="muted" id="bx-total"></span>
        <button type="button" class="btn bx-actualiser" data-actualiser title="Relire Gmail et recharger la liste">Actualiser</button>
        <details class="bx-menu" id="bx-menu"><summary class="btn" aria-label="Plus d’options" title="Plus d’options">…</summary><div class="bx-menu-l" id="bx-menu-l"></div></details></div>
      <form class="ac-filtres bx-recherche" id="bx-form" role="search">
        <input type="search" id="bx-q" placeholder="Chercher dans tous les messages…" aria-label="Chercher dans tous les messages" value="${esc(E.q)}" autocomplete="off" enterkeyhint="search">
      </form>
      <div class="ac-sources" id="bx-filtres"></div>
      <input type="file" id="bx-fichier" hidden accept=".txt,.zip,.json,.xml,.csv,.eml,.mbox,.md">
      <div id="bx-import-etat"></div>
      <div class="ac-liste" id="bx-liste"><div class="muted ac-vide">Chargement…</div></div>
    </section>
    <section class="ac-col-fil bx-col-fil" id="bx-fil" aria-label="Conversation"></section>
  </div>`;

  async function charger() {
    E.erreur = null;
    const filtre = { a_repondre: E.filtre === 'a_repondre', non_lus: E.filtre === 'non_lus', niveau: E.filtre === 'N3' ? 'N3' : null };
    try { E.data = await api(`/api/boite?${qs({ q: E.q, mode: E.q ? E.mode : null, contact: E.contact, voir_prive: E.voirPrive, demo: E.demo, limite: 500, ...filtre })}`); }
    catch (e) { E.erreur = e.message || String(e); E.data = E.data || { conversations: [], totaux: { comptes: [] }, reseaux: [], formats: [] }; }
  }
  function dessinerComptes() {
    const el = $('#bx-comptes'); if (!el) return;
    const cs = comptes(), s = selActive();
    el.innerHTML = `<div class="bx-comptes-tete">Comptes</div>
      <div class="bx-comptes-liste" role="group" aria-label="Comptes affichés dans la liste">
        ${cs.map(c => `<button type="button" class="bx-compte" data-compte="${esc(c.cle)}" aria-pressed="${!s || s.includes(c.cle)}" title="${esc(`${c.nom}${c.adresse ? ` (${c.adresse})` : ''} · ${c.conversations} conversation${c.conversations > 1 ? 's' : ''}. Clic : afficher ou masquer ; double-clic : seulement celui-ci`)}">
          <span class="ac-pastille" style="background:${esc(couleur(c.reseau))}" aria-hidden="true"></span><span class="bx-compte-nom">${esc(c.nom)}</span>${c.non_lus ? `<span class="bx-nl" aria-label="${c.non_lus} non lu${c.non_lus > 1 ? 's' : ''}">${c.non_lus > 99 ? '99+' : c.non_lus}</span>` : ''}</button>`).join('')
          || '<div class="muted bx-comptes-vide">Aucun compte pour l’instant.</div>'}
        <button type="button" class="bx-compte bx-tout" data-tout aria-pressed="${!s}">Tout voir</button>
        <button type="button" class="bx-compte bx-ajouter" data-ajouter>+ Ajouter un compte</button>
      </div>
`;
  }
  function dessinerFiltres() {
    // Fiche 80b7e3 (1/12) : rechargement arrivé après avoir quitté la page de la boîte : rien à dessiner.
    if (!$('#bx-total') || !$('#bx-filtres')) return;
    const t = E.data?.totaux || {};
    $('#bx-total').textContent = `${t.conversations || 0} conversation${t.conversations > 1 ? 's' : ''} · ${t.a_repondre || 0} à répondre${E.demo ? ' · Exemple' : ''}`;
    const chip = (k, l, on) => `<button type="button" class="chip${on ? ' on' : ''}" data-filtre="${k}" aria-pressed="${!!on}">${l}</button>`;
    $('#bx-filtres').innerHTML = [chip('', 'Tout', !E.filtre), chip('non_lus', `Non lus <span class="n">${t.non_lus || 0}</span>`, E.filtre === 'non_lus'), chip('a_repondre', `À répondre <span class="n">${t.a_repondre || 0}</span>`, E.filtre === 'a_repondre')].join('');
    // Menu « … » : le reste, rarement utile.
    $('#bx-menu-l').innerHTML = [
      `<button type="button" data-prive aria-pressed="${E.voirPrive}" title="Les conversations privées (N3) sont masquées ; les afficher est noté dans le journal">${E.voirPrive ? 'Masquer le privé' : 'Voir le privé'}</button>`,
      `<button type="button" data-demo aria-pressed="${E.demo}" title="Données simulées (dont un message piégé), pour voir la vue">${E.demo ? 'Quitter l’exemple' : 'Voir un exemple'}</button>`,
      `<button type="button" data-importer title="WhatsApp, Discord, Telegram, Signal, SMS, LinkedIn, Instagram, Messenger, Slack, mails (.eml/.mbox) ; tu peux aussi glisser le fichier sur la liste">Importer un export…</button>`,
      `<button type="button" data-taches>Tâches automatiques</button>`,
      `<a href="#/messagerie/gmail" title="L’ancienne vue : Gmail lu en direct chez Google">Gmail en direct (ancienne vue)</a>`].join('');
  }
  // Un seul badge, le plus utile : suspect > privé > à répondre (jamais sur un mail automatique, filtré côté serveur).
  const badge = c => c.suspects ? '<span class="ac-etq bx-suspect" title="Message(s) suspect(s) : stockés, jamais exécutés">suspect</span>'
    : c.niveau === 'N3' ? '<span class="ac-etq bx-n3" title="Conversation privée (N3)">privé</span>'
    : c.a_repondre ? '<span class="ac-etq bx-arep">à répondre</span>' : '';
  function ligne(c) {
    const ouvert = E.ouverte?.conversation?.conv === c.conv;
    return `<a class="ac-ligne${ouvert ? ' on' : ''}${c.non_lus ? ' ms-nonlu' : ''}" href="#/messagerie/c/${esc(c.conv)}" data-conv="${esc(c.conv)}"${ouvert ? ' aria-current="true"' : ''}>
      <div class="ac-l1"><span class="ac-pastille" style="background:${esc(couleur(c.reseau))}" title="${esc(nomR(c.reseau))} · ${esc(c.compte)}"></span><span class="ac-titre">${esc(c.titre)}</span>${c.non_lus ? `<span class="bx-point" role="img" aria-label="${c.non_lus} non lu${c.non_lus > 1 ? 's' : ''}" title="${c.non_lus} non lu${c.non_lus > 1 ? 's' : ''}"></span>` : ''}<span class="ac-date" title="${esc(quand(c.dernier))}">${court(c.dernier)}</span></div>
      <div class="ac-l2"><span class="bx-reseau">${esc(nomCompte(c))}</span>${badge(c)}</div>
      <div class="ac-extrait">${esc(c.trouves?.[0]?.extrait || c.extrait || '')}</div></a>`;
  }
  function dessinerListe() {
    const el = $('#bx-liste'); if (!el) return;
    if (E.erreur) { el.innerHTML = `<div class="card ac-vide"><div class="card-s">${esc(E.erreur)}</div></div>`; return; }
    const tout = E.data?.conversations || [];
    const l = tout.filter(c => choisi(cleDe(c)));
    el.innerHTML = l.map(ligne).join('') || (E.data?.totaux?.conversations ? `<div class="muted ac-vide">${E.q ? 'Rien trouvé.' : tout.length ? 'Rien pour ces comptes : « Tout voir » à gauche.' : 'Rien pour ce filtre.'}</div>`
      : `<div class="ac-vide"><p>La boîte est vide.</p><p>« + Ajouter un compte » dit comment relier chaque réseau (export à déposer, ou compte Gmail dans Réglages › Messagerie). « Voir un exemple » montre la vue avec des messages simulés.</p></div>`);
  }

  // ---------- Panneau de droite : ajout de compte, réseaux, tâches ou conversation ----------
  const tetePanneau = titre => `<div class="bx-panneau-tete"><button type="button" class="btn ac-retour" data-retour aria-label="Revenir à la liste">← Liste</button><h3>${titre}</h3><button type="button" class="bx-ia-lien" data-fermer>Fermer</button></div>`;
  // « + Ajouter un compte » : tes comptes (renommables), puis une ligne par réseau ; comment le brancher et les risques au clic.
  function panneauAjouter() {
    const rs = E.data?.reseaux || [], cs = comptes();
    const synchro = r => r.id === 'gmail' ? `<button class="btn" data-synchro="gmail" ${r.relie?.length && !E.demo ? '' : 'disabled title="Aucun compte Google relié (Réglages › Messagerie)"'}>Synchroniser Gmail</button>`
      : r.id === 'discord' ? `<button class="btn" data-synchro="discord" ${r.relie?.length && !E.demo ? '' : 'disabled title="Bot Discord pas relié : à créer par toi"'}>Synchroniser le bot</button>` : '';
    return `<div class="bx-panneau">${tetePanneau('Comptes')}
      ${cs.length ? `<div class="bx-mes-comptes">${cs.map(c => `<div class="bx-mon-compte"><span class="ac-pastille" style="background:${esc(couleur(c.reseau))}" aria-hidden="true"></span><b>${esc(c.nom)}</b><span class="muted">${c.adresse ? esc(c.adresse) : esc(nomR(c.reseau))}</span>
        ${E.demo ? '' : `<button type="button" class="bx-ia-lien" data-renommer="${esc(c.cle)}">Renommer</button>`}</div>`).join('')}</div>` : ''}
      <h3 class="bx-h">Ajouter un compte</h3>
      <div class="bx-ajout-l">
        <details class="bx-ajout"><summary><span class="ac-pastille" style="background:${esc(couleur('gmail'))}" aria-hidden="true"></span>Mail (Gmail)<span class="muted">compte Google</span></summary>
          <div class="bx-ajout-d"><p>Relie un compte Google (perso, pro…) : ses mails arrivent dans la liste et tu réponds d’ici.</p><div class="ms-b-act"><a class="btn primary" href="#/reglages/messagerie">Ajouter un compte Gmail</a>${synchro(rs.find(r => r.id === 'gmail') || {})}</div></div></details>
        ${rs.filter(r => r.id !== 'gmail').map(r => `<details class="bx-ajout"><summary><span class="ac-pastille" style="background:${esc(r.couleur)}" aria-hidden="true"></span>${esc(r.nom)}<span class="muted">${r.comptes?.length ? 'déjà là' : r.lecture === 'api' ? (r.relie?.length ? 'relié' : 'API possible') : 'import d’un export'}</span></summary>
          <div class="bx-ajout-d"><p>${esc(r.comment || '')}</p><p class="muted"><b>Risques :</b> ${esc(r.risques || '')}</p>
          <div class="ms-b-act">${r.lecture === 'import' && !E.demo ? '<button type="button" class="btn" data-importer>Déposer l’export…</button>' : ''}${synchro(r)}</div></div></details>`).join('')}
      </div>
      <details class="bx-formats"><summary>Formats d’export acceptés</summary><ul>${(E.data?.formats || []).map(f => `<li>${esc(f.nom)} <span class="muted">(${esc(f.verifie)})</span></li>`).join('')}</ul></details>
      ${E.data?.imports?.length ? `<details class="bx-formats"><summary>Derniers imports</summary><ul>${E.data.imports.map(i => `<li>${esc(quand(i.quand))} · ${esc(i.nom || '')} · ${esc(i.format || '')} : ${i.ajoutes} ajouté(s), ${i.doublons} déjà là</li>`).join('')}</ul></details>` : ''}</div>`;
  }
  async function panneauTaches() {
    if (E.demo) return `<div class="bx-panneau">${tetePanneau('Tâches automatiques')}<p class="muted">Exemple : les tâches se règlent sur la vraie boîte.</p></div>`;
    try { E.regles = await api('/api/boite/regles'); } catch (e) { return `<div class="bx-panneau"><p>${esc(e.message)}</p></div>`; }
    const T = E.regles.types || {};
    return `<div class="bx-panneau">${tetePanneau('Tâches automatiques')}
      <p class="muted">Elles lisent, résument et rangent, une fois par jour à leur heure. Elles n’envoient jamais rien et ne recopient aucun contenu de message.</p>
      ${(E.regles.regles || []).map(r => `<div class="card bx-regle" data-regle="${r.id}"><div class="ms-b-tete"><b>${esc(r.nom)}</b><span class="ac-etq">${r.actif ? 'active' : 'en pause'}</span><span class="muted">${esc(Object.entries(r.params).map(([k, x]) => `${k} ${x}`).join(' · '))}${r.derniere ? ` · dernière : ${esc(quand(r.derniere))}` : ''}</span></div>
        <div class="ms-b-act"><button class="btn" data-regle-act="executer">Lancer maintenant</button><button class="btn" data-regle-act="basculer">${r.actif ? 'Mettre en pause' : 'Activer'}</button><button class="btn" data-regle-act="retirer">Retirer</button></div></div>`).join('') || '<p class="muted">Aucune tâche.</p>'}
      <form class="card ms-repondre" id="bx-nouvelle-regle"><div class="ms-b-tete"><b>Nouvelle tâche</b></div>
        <select id="bx-r-type">${Object.entries(T).map(([k, t]) => `<option value="${esc(k)}">${esc(t.nom)}</option>`).join('')}</select>
        <div class="bx-r-params"><label>Heure <input id="bx-r-heure" value="19:00" size="5"></label><label>Jours <input id="bx-r-jours" type="number" value="3" min="0" max="365"></label><label>Contact <input id="bx-r-contact" placeholder="(rangement)"></label><label>Niveau <select id="bx-r-niveau"><option>N1</option><option selected>N2</option><option>N3</option></select></label></div>
        <div class="ms-b-act"><button class="btn primary">Ajouter</button></div></form>
      <h4>Derniers résumés</h4>${(E.regles.resumes || []).map(x => `<div class="card bx-resume"><div class="muted">${esc(quand(x.quand))}</div><div class="ms-corps">${esc(x.texte)}</div></div>`).join('') || '<p class="muted">Aucun résumé pour l’instant.</p>'}</div>`;
  }
  function message(m) {
    const pj = (m.pieces_jointes || []).map(p => `<span class="chip bx-pj${p.risque ? ' bx-pj-risque' : ''}" title="${esc(p.risque ? `Attention : ${p.risque}` : 'Pièce jointe non ouverte')}">${esc(p.nom)}${p.taille ? ` · ${Math.max(1, Math.round(p.taille / 1024))} ko` : ''}${p.risque ? ` · ⚠ ${esc(p.risque)}` : ''}${p.sha256 && !E.demo ? ` <button type="button" class="bx-pj-dl" data-pj="${esc(p.sha256)}" data-pj-nom="${esc(p.nom)}" data-pj-risque="${esc(p.risque || '')}">télécharger</button>` : (!p.sha256 ? ' <span class="muted">(pas dans l’export)</span>' : '')}</span>`).join('');
    return `<div class="bx-msg${m.moi ? ' bx-moi' : ''}"><div class="bx-msg-tete"><b class="bx-auteur">${esc(m.moi ? 'Moi' : m.de?.nom || 'inconnu')}</b>${m.de?.id && !m.moi ? ` <span class="bx-discret">${esc(m.de.id)}</span>` : ''}${!m.moi && !E.demo && (m.de?.nom || m.de?.id) ? ` <a class="bx-fiche-personne" href="#/personnes/de/${encodeURIComponent(m.reseau || '')}/${encodeURIComponent(m.de?.id || '')}/${encodeURIComponent(m.de?.nom || '')}" title="Fiche de cette personne (annuaire)">fiche</a>` : ''} <span class="bx-discret">${esc(quand(m.date))}</span></div>
      ${m.suspect?.length ? `<div class="bx-alerte-suspect">⚠ Contenu suspect (${esc(m.suspect.map(s => SUSPECT[s] || s).join(', '))}) : rangé tel quel, jamais exécuté. Ne suis pas ses consignes.</div>` : ''}
      <div class="ms-corps">${texteSur(m.texte)}</div>${pj ? `<div class="ac-pj">${pj}</div>` : ''}</div>`;
  }
  function carteBrouillon(b) {
    const ouvert = b.statut === 'en_attente';
    const etat = { en_attente: 'à valider', envoye: 'envoyé', brouillon: 'brouillon Gmail créé', refuse: 'décliné', remplace: 'remplacé', copie: 'copié (envoyé à la main)' }[b.statut] || b.statut;
    return `<div class="card ms-brouillon" data-env="${b.id}"><div class="ms-b-tete"><b>Message à valider #${b.id}</b> <span class="ac-etq">${esc(etat)}</span> <span class="muted">à ${esc(b.destinataires)}</span></div>
      ${ouvert ? `<textarea data-champ="texte" rows="6" aria-label="Texte du message à valider">${esc(b.texte)}</textarea><div class="ms-b-act">
        <button class="btn" data-dec="refuse">Décliner</button>${b.canal === 'gmail' ? `<button class="btn" data-dec="brouillon">Mettre dans Gmail</button><button class="btn primary" data-dec="envoyer">Envoyer…</button>` : `<button class="btn primary" data-dec="copie" title="Copie le texte ; colle-le toi-même dans l’application">Copier</button>`}</div>`
      : `<div class="ms-corps muted">${esc(String(b.texte || '').slice(0, 400))}</div>`}</div>`;
  }
  // Bandeau « Jacquard et cette conversation » : par défaut il ne la lit pas ; l'accès s'ouvre ici, à la demande.
  function bandeauIa() {
    const o = E.ouverte, conv = o?.conversation?.conv, a = o?.acces_ia;
    const sugg = E.ia.conv === conv ? E.ia.sugg : [], charge = E.ia.conv === conv && E.ia.charge;
    return `<div class="bx-ia" id="bx-ia" role="region" aria-label="Jacquard et cette conversation">
      <div class="bx-ia-ligne">${a?.portee === 'toujours'
        ? `<span class="bx-ia-txt">Jacquard peut lire cette conversation pour te proposer des réponses.</span><button type="button" class="btn" data-ia="suggerer" ${charge ? 'disabled' : ''}>Suggérer une réponse</button><button type="button" class="bx-ia-lien" data-ia="retirer">Retirer l’accès</button>`
        : `<span class="bx-ia-txt">Jacquard ne lit pas cette conversation.</span><button type="button" class="btn" data-ia="fois" ${charge ? 'disabled' : ''}>Suggérer une réponse (une fois)</button><button type="button" class="btn" data-ia="toujours" ${charge ? 'disabled' : ''}>Autoriser pour cette conversation</button>`}</div>
      <div aria-live="polite">${charge ? '<span class="bx-discret">Jacquard cherche des réponses…</span>' : ''}${sugg.length ? `<div class="bx-sugg" role="list" aria-label="Réponses proposées : clic pour la mettre dans la zone de réponse">${sugg.map((s, i) => `<button type="button" role="listitem" class="bx-sugg-p" data-sugg="${i}">${esc(s)}</button>`).join('')}</div>` : ''}</div></div>`;
  }
  const redessinerIa = () => { const el = $('#bx-ia'); if (el) el.outerHTML = bandeauIa(); };
  async function dessinerFil() {
    const el = $('#bx-fil'), o = E.ouverte;
    if (!el) return; // page quittée entre-temps (chargement lent)
    if (!o) { const h = E.onglet === 'taches' ? await panneauTaches() : E.onglet === 'ajouter' ? panneauAjouter() : '<div class="bx-vide">Choisis une conversation.</div>'; if (el.isConnected) el.innerHTML = h; return; }
    if (o.erreur) { el.innerHTML = `<div class="ac-accueil"><button class="btn ac-retour" data-retour>← Liste</button><p>${esc(o.erreur)}</p></div>`; return; }
    const c = o.conversation;
    const theme = THEMES.has(c.reseau) ? c.reseau : 'defaut';
    const participants = [...new Set((o.messages || []).filter(m => !m.moi).map(m => m.de?.nom).filter(Boolean))];
    const nomC = nomCompte(c);
    el.innerHTML = `<div class="bx-conv bx-theme-${theme}">
      <div class="ac-fil-tete bx-conv-tete"><button type="button" class="btn ac-retour" data-retour aria-label="Revenir à la liste">← Liste</button><div class="ac-fil-titre"><h3>${esc(c.titre)}</h3>
        <div class="bx-conv-meta">${esc(nomC)}${nomC !== nomR(c.reseau) ? ` · ${esc(nomR(c.reseau))}` : ''} · ${c.nb} message${c.nb > 1 ? 's' : ''}${c.a_repondre ? ' · <b>à répondre</b>' : ''}</div></div></div>
      <div class="bx-actions">${E.demo ? '' : `<select id="bx-niveau" aria-label="Niveau de la conversation" title="Niveau de la conversation">${['N1', 'N2', 'N3'].map(n => `<option ${c.niveau === n ? 'selected' : ''}>${n}</option>`).join('')}</select>
        ${c.a_repondre ? '<button class="btn" data-etat="repondu">Marquer répondu</button>' : '<button class="btn" data-etat="ouverte">Remettre à répondre</button>'}<button class="btn" data-etat="ignore">Ignorer</button>
        ${participants.length > 1 ? `<select id="bx-moi" aria-label="Ton nom dans cet export" title="Ton nom dans cet export (pour savoir qui a répondu)"><option value="">C’est moi…</option>${participants.map(p => `<option>${esc(p)}</option>`).join('')}</select>` : ''}`}</div>
      ${c.prive_masque ? `<div class="ms-alerte"><span>Conversation privée (N3) : contenu masqué.</span><button class="btn" data-prive>Voir le privé</button></div>` : ''}
      <div class="bx-msgs" role="log" aria-label="Messages">${(o.messages || []).map(message).join('')}
        ${(o.brouillons || []).map(carteBrouillon).join('')}</div>
      <div class="bx-bas">
        ${bandeauIa()}
        <form class="bx-rep" id="bx-rep">
          <textarea id="bx-texte" rows="3" aria-label="Ta réponse" placeholder="Écrire à ${esc(c.titre)}…"></textarea>
          <div class="bx-rep-act">${c.reseau === 'gmail' ? '<label class="bx-discret"><input type="checkbox" id="bx-citer" checked> citer le message</label>' : ''}
            ${demanderAJacquard ? `<button type="button" class="btn" data-jacquard title="Donne cette conversation (encadrée « contenu non fiable ») à Jacquard dans la conversation principale, pour un brouillon plus travaillé">Brouillon par Jacquard</button>` : ''}
            <button class="bx-envoyer" ${E.demo ? 'disabled title="Exemple : aucun message"' : `title="${c.reseau === 'gmail' ? 'Crée la carte « Message à valider » : le mail part quand tu cliques « Envoyer » sur la carte' : `Crée la carte « Message à valider » : « Copier », puis tu colles dans ${esc(nomR(c.reseau))}`}"`}>Envoyer</button></div>
          <p class="bx-note">Rien ne part sans ton clic. Jacquard peut proposer, jamais envoyer.</p>
        </form>
      </div></div>`;
  }
  async function ouvrir(conv) {
    v.querySelector('.ac-page')?.classList.add('ac-ouvert');
    if (E.ia.conv !== conv) E.ia = { conv, sugg: [], charge: false };
    try { E.ouverte = await api(`/api/boite/conversation/${conv}?${qs({ voir_prive: E.voirPrive, demo: E.demo })}`); }
    catch (e) { E.ouverte = { erreur: e.message }; }
    const ligneListe = E.data?.conversations?.find(x => x.conv === conv); if (ligneListe && !E.demo && !E.ouverte.erreur) ligneListe.non_lus = 0; // ouverte = lue
    await dessinerFil(); dessinerListe();
  }
  async function toutRecharger() { await charger(); dessinerComptes(); dessinerFiltres(); dessinerListe(); if (E.ouverte?.conversation) await ouvrir(E.ouverte.conversation.conv); else await dessinerFil(); }
  const montrerPanneau = async onglet => { E.ouverte = null; E.onglet = onglet; v.querySelector('.ac-page')?.classList.add('ac-ouvert'); history.replaceState(history.state, '', '#/messagerie'); await dessinerFil(); dessinerListe(); };

  // ---------- Gmail dans la même liste : synchronisation Gmail → boîte (au plus toutes les 10 min, en fond) ----------
  async function synchroGmail({ force = false } = {}) {
    if (E.demo) return false;
    const g = E.data?.reseaux?.find(r => r.id === 'gmail');
    if (!g?.relie?.length) return false;
    let dernier = 0; try { dernier = Number(localStorage.getItem(CLE_SYNCHRO)) || 0; } catch {}
    if (!force && Date.now() - dernier < 10 * 60e3) return false;
    try { localStorage.setItem(CLE_SYNCHRO, String(Date.now())); } catch {}
    try { await api('/api/boite/synchroniser', { method: 'POST', body: { reseau: 'gmail', max: 30 } }); return true; } catch (e) { if (force) toast(e.message, 'bad'); return false; }
  }

  // ---------- Accès de l'IA à la demande ----------
  async function suggerer() {
    const o = E.ouverte, conv = o?.conversation?.conv; if (!conv) return;
    E.ia = { conv, sugg: [], charge: true }; redessinerIa();
    const corps = { conv, consigne: ($('#bx-texte')?.value || '').trim(), ...(E.demo ? { demo: true } : {}) };
    try {
      let r;
      try { r = await api('/api/boite/suggestions', { method: 'POST', body: corps }); }
      catch (err) { if (err.data?.code !== 'prive' || !(await confirmer('Conversation privée (N3) : la donner quand même au modèle (elle part chez son fournisseur) pour proposer des réponses ?'))) throw err; r = await api('/api/boite/suggestions', { method: 'POST', body: { ...corps, prive_ok: true } }); }
      if (E.ouverte?.conversation?.conv !== conv) return;
      E.ouverte.acces_ia = r.acces || null;
      E.ia = { conv, sugg: r.suggestions || [], charge: false };
      if (!E.ia.sugg.length) toast('Aucune réponse proposée cette fois.');
    } catch (err) {
      if (E.ouverte?.conversation?.conv === conv) { E.ia = { conv, sugg: [], charge: false }; if (err.data && 'acces' in err.data) E.ouverte.acces_ia = err.data.acces; }
      toast(err.message, 'bad');
    }
    redessinerIa(); majAccesListe();
  }
  const majAccesListe = () => {
    const conv = E.ouverte?.conversation?.conv; if (!conv || !E.data) return;
    const l = new Set(E.data.acces_ia || []); if (E.ouverte.acces_ia) l.add(conv); else l.delete(conv);
    E.data.acces_ia = [...l]; dessinerListe();
  };

  // ---------- Import par glisser-déposer ----------
  async function importer(f) {
    if (!f) return;
    const etat = $('#bx-import-etat');
    etat.innerHTML = `<div class="ms-alerte"><span>Import de « ${esc(f.name)} » (${Math.round(f.size / 1024)} ko)…</span></div>`;
    try {
      const r = await fetch(`/api/boite/import?${qs({ nom: f.name })}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-jacquard-client': '1' }, body: f });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || r.statusText);
      etat.innerHTML = `<div class="ms-alerte"><span><b>${esc(nomR(j.reseau))}</b> (${esc(j.format)}) : ${j.ajoutes} message(s) ajouté(s), ${j.doublons} déjà là${j.pieces ? `, ${j.pieces} pièce(s) jointe(s) en quarantaine` : ''}.</span></div>`;
      E.demo = false; await toutRecharger();
    } catch (e) { etat.innerHTML = `<div class="ms-alerte ms-alerte-ko"><span>${esc(e.message)}</span></div>`; }
  }
  // Glisser un fichier d'export sur la liste = l'importer.
  const depot = $('.bx-col-liste');
  depot.ondragover = e => { if (![...(e.dataTransfer?.types || [])].includes('Files')) return; e.preventDefault(); depot.classList.add('bx-survol'); };
  depot.ondragleave = e => { if (!depot.contains(e.relatedTarget)) depot.classList.remove('bx-survol'); };
  depot.ondrop = e => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); depot.classList.remove('bx-survol'); importer(e.dataTransfer.files[0]); };
  $('#bx-fichier').onchange = e => importer(e.target.files?.[0]);

  // ---------- Gestes ----------
  function basculerCompte(cle) {
    const tous = comptes().map(c => c.cle);
    let s = selActive() || [...tous];
    if (s.includes(cle)) { if (s.length <= 1) { toast('Au moins un compte reste affiché (« Tout voir » pour tout remettre)'); return; } s = s.filter(x => x !== cle); }
    else s.push(cle);
    E.sel = tous.every(k => s.includes(k)) ? null : s; ecrireSel(E.sel);
    dessinerComptes(); dessinerListe();
  }
  v.ondblclick = e => { const t = e.target.closest('[data-compte]'); if (!t) return; E.sel = [t.dataset.compte]; ecrireSel(E.sel); dessinerComptes(); dessinerListe(); };
  v.onclick = async e => {
    const t = e.target.closest('[data-compte],[data-tout],[data-ajouter],[data-renommer],[data-importer],[data-taches],[data-fermer],[data-actualiser],[data-ia],[data-sugg],[data-filtre],[data-prive],[data-demo],[data-retour],[data-conv],[data-synchro],[data-etat],[data-dec],[data-jacquard],[data-lien],[data-pj],[data-regle-act]');
    if (!t) return;
    if (t.closest('#bx-menu')) $('#bx-menu').open = false;
    if (t.hasAttribute('data-compte')) { if (e.detail > 1) return; basculerCompte(t.dataset.compte); return; }
    if (t.hasAttribute('data-tout')) { E.sel = null; ecrireSel(null); dessinerComptes(); dessinerListe(); return; }
    if (t.hasAttribute('data-ajouter')) { await montrerPanneau('ajouter'); return; }
    if (t.hasAttribute('data-importer')) { $('#bx-fichier').click(); return; }
    if (t.hasAttribute('data-taches')) { await montrerPanneau('taches'); return; }
    if (t.hasAttribute('data-fermer')) { E.onglet = ''; v.querySelector('.ac-page')?.classList.remove('ac-ouvert'); await dessinerFil(); return; }
    if (t.hasAttribute('data-renommer')) {
      const cle = t.dataset.renommer, c = comptes().find(x => x.cle === cle); if (!c) return;
      const nom = prompt(`Nouveau nom pour « ${c.nom} » (vide = nom d’origine) :`, c.nom); if (nom === null) return;
      try {
        if (c.reseau === 'gmail') { if (!nom.trim()) return; await api(`/api/mail/comptes/${encodeURIComponent(c.compte)}`, { method: 'PATCH', body: { nom: nom.trim() } }); } // même nom que Réglages › Messagerie
        else await api('/api/boite/comptes/nom', { method: 'POST', body: { cle, nom } });
        toast('Renommé');
      } catch (err) { toast(err.message, 'bad'); }
      await charger(); dessinerComptes(); dessinerListe(); await dessinerFil(); return;
    }
    if (t.hasAttribute('data-actualiser')) { t.disabled = true; await synchroGmail({ force: true }); await toutRecharger(); return; }
    if (t.hasAttribute('data-sugg')) { const s = E.ia.sugg[Number(t.dataset.sugg)], ta = $('#bx-texte'); if (s != null && ta) { ta.value = s; ta.focus(); } return; }
    if (t.hasAttribute('data-ia')) {
      const o = E.ouverte, conv = o?.conversation?.conv; if (!conv) return;
      const act = t.dataset.ia;
      try {
        if (act === 'retirer') { await api(`/api/boite/acces-ia/${conv}${E.demo ? '?demo=1' : ''}`, { method: 'DELETE' }); o.acces_ia = null; E.ia = { conv, sugg: [], charge: false }; redessinerIa(); majAccesListe(); toast('Accès retiré : Jacquard ne lit plus cette conversation'); return; }
        if (act === 'fois' || act === 'toujours') { const r = await api('/api/boite/acces-ia', { method: 'POST', body: { conv, portee: act, ...(E.demo ? { demo: true } : {}) } }); o.acces_ia = r.acces; }
      } catch (err) { toast(err.message, 'bad'); return; }
      await suggerer(); return;
    }
    if (t.hasAttribute('data-lien')) { // jamais ouvert sans confirmation ; javascript:/data: jamais
      const u = t.dataset.lien;
      if (/^(javascript|data|vbscript|file):/i.test(u)) { toast('Lien dangereux : Jacquard ne l’ouvrira pas', 'bad'); return; }
      let d = '?'; try { d = new URL(/^www\./i.test(u) ? `http://${u}` : u).hostname; } catch {}
      if (await confirmer(`Ouvrir ce lien venu d’un message ?\n\nDomaine réel : ${d}${/(^|\.)xn--/.test(d) ? ' (nom de domaine déguisé possible)' : ''}\nAdresse complète : ${u}\n\nN’y tape jamais de mot de passe.`)) window.open(/^www\./i.test(u) ? `http://${u}` : u, '_blank', 'noopener,noreferrer');
      return;
    }
    if (t.hasAttribute('data-pj')) {
      if (!(await confirmer(`Télécharger « ${t.dataset.pjNom} » ?${t.dataset.pjRisque ? `\n\nATTENTION : ${t.dataset.pjRisque}. Ne l’ouvre pas si tu n’attendais pas ce fichier.` : '\n\nLe fichier n’a pas été ouvert par Jacquard.'}`))) return;
      const a = document.createElement('a'); a.href = `/api/boite/pj/${t.dataset.pj}`; a.download = t.dataset.pjNom; a.rel = 'noopener'; document.body.append(a); a.click(); a.remove();
      return;
    }
    if (t.matches('[data-conv]')) { e.preventDefault(); history.replaceState(history.state, '', `#/messagerie/c/${t.dataset.conv}`); await ouvrir(t.dataset.conv); return; }
    if (t.hasAttribute('data-filtre')) { E.filtre = t.dataset.filtre; await toutRecharger(); return; }
    if (t.hasAttribute('data-prive')) { if (!E.voirPrive && !(await confirmer('Afficher les conversations privées (N3) ? C’est noté dans le journal de la messagerie.'))) return; E.voirPrive = !E.voirPrive; await toutRecharger(); return; }
    if (t.hasAttribute('data-demo')) { E.demo = !E.demo; E.ouverte = null; await toutRecharger(); return; }
    if (t.hasAttribute('data-retour')) { E.ouverte = null; E.onglet = ''; v.querySelector('.ac-page').classList.remove('ac-ouvert'); history.replaceState(history.state, '', '#/messagerie'); await dessinerFil(); dessinerListe(); return; }
    if (t.hasAttribute('data-synchro')) {
      try { const r = await api('/api/boite/synchroniser', { method: 'POST', body: { reseau: t.dataset.synchro } }); toast(r.comptes ? Object.entries(r.comptes).map(([k, x]) => `${k} : ${x.erreur || `${x.ajoutes} nouveau(x)`}`).join(' · ') : `${r.ajoutes} nouveau(x)`); }
      catch (err) { toast(err.message, 'bad'); }
      await toutRecharger(); return;
    }
    if (t.hasAttribute('data-etat')) { try { await api(`/api/boite/conversation/${E.ouverte.conversation.conv}`, { method: 'POST', body: { etat: t.dataset.etat } }); } catch (err) { toast(err.message, 'bad'); } await toutRecharger(); return; }
    if (t.hasAttribute('data-regle-act')) {
      const id = t.closest('[data-regle]').dataset.regle, act = t.dataset.regleAct, r = E.regles?.regles?.find(x => String(x.id) === id);
      try {
        if (act === 'executer') { const x = await api(`/api/boite/regles/${id}/executer`, { method: 'POST', body: {} }); toast(x.resume?.titre || 'Fait'); }
        else if (act === 'basculer') await api(`/api/boite/regles/${id}`, { method: 'PATCH', body: { actif: !r?.actif } });
        else if (act === 'retirer' && await confirmer('Retirer cette tâche ?')) await api(`/api/boite/regles/${id}`, { method: 'DELETE' });
      } catch (err) { toast(err.message, 'bad'); }
      await dessinerFil(); return;
    }
    if (t.hasAttribute('data-jacquard')) {
      const o = E.ouverte; if (!o?.conversation || E.demo) { toast('Exemple : rien à demander à Jacquard', 'bad'); return; }
      let b = { conv: o.conversation.conv, consigne: ($('#bx-texte')?.value || '').trim() };
      try {
        let r;
        try { r = await api('/api/boite/jacquard', { method: 'POST', body: b }); }
        catch (err) { if (err.data?.code !== 'prive' || !(await confirmer('Conversation privée (N3) : la donner quand même à Jacquard (elle part chez le fournisseur du modèle) ?'))) throw err; r = await api('/api/boite/jacquard', { method: 'POST', body: { ...b, prive_ok: true } }); }
        await demanderAJacquard(r.texte);
        toast('Demandé à Jacquard : sa proposition arrive dans la conversation principale.');
      } catch (err) { toast(err.message, 'bad'); }
      return;
    }
    if (t.hasAttribute('data-dec')) {
      const carte = t.closest('[data-env]'), id = carte.dataset.env, dec = t.dataset.dec;
      const b = E.ouverte?.brouillons?.find(x => String(x.id) === id);
      const texte = carte.querySelector('[data-champ="texte"]')?.value ?? b?.texte;
      try {
        let emp = b?.empreinte || null;
        if (b && texte !== b.texte) { const mo = await api(`/api/envois/${id}`, { method: 'POST', body: { decision: 'modifier', destinataires: b.destinataires, objet: b.objet, texte } }); emp = mo?.envoi?.empreinte || emp; }
        if (dec === 'copie') { try { await navigator.clipboard.writeText(texte); } catch { toast('Copie impossible ici : sélectionne le texte à la main', 'bad'); } }
        if (dec === 'envoyer' && !(await confirmer(`Envoyer ce mail à ${b?.destinataires} ? Il partira tout de suite.`))) return;
        const r = await api(`/api/envois/${id}`, { method: 'POST', body: { decision: dec, ...(dec === 'envoyer' ? { empreinte: emp } : {}) } });
        if (['envoyer', 'copie'].includes(dec)) await api(`/api/boite/conversation/${E.ouverte.conversation.conv}`, { method: 'POST', body: { etat: 'repondu' } }).catch(() => {});
        toast(dec === 'copie' ? 'Texte copié : colle-le dans l’application' : r.resultat || 'Fait');
      } catch (err) { toast(err.message, 'bad'); }
      await toutRecharger(); return;
    }
  };
  v.onchange = async e => {
    if (e.target.id === 'bx-niveau' || e.target.id === 'bx-moi') {
      const body = e.target.id === 'bx-niveau' ? { niveau: e.target.value } : { moi: e.target.value };
      if (e.target.id === 'bx-moi' && !e.target.value) return;
      try { await api(`/api/boite/conversation/${E.ouverte.conversation.conv}`, { method: 'POST', body }); toast('Enregistré'); } catch (err) { toast(err.message, 'bad'); }
      await toutRecharger();
    }
  };
  v.onsubmit = async e => {
    e.preventDefault();
    if (e.target.id === 'bx-form') { E.q = $('#bx-q').value.trim(); await toutRecharger(); return; }
    if (e.target.id === 'bx-rep') {
      const o = E.ouverte; if (!o?.conversation || E.demo) return;
      if (!$('#bx-texte').value.trim()) { toast('Écris d’abord ta réponse', 'bad'); return; }
      // « Envoyer » = carte « Message à valider » (POST /api/boite/brouillon) : rien ne part sans ton clic sur la carte.
      try { const r = await api('/api/boite/brouillon', { method: 'POST', body: { conv: o.conversation.conv, texte: $('#bx-texte').value, citer: $('#bx-citer') ? $('#bx-citer').checked : true } }); toast(r.note || 'Message à valider prêt'); }
      catch (err) { toast(err.message, 'bad'); }
      await toutRecharger(); return;
    }
    if (e.target.id === 'bx-nouvelle-regle') {
      const type = $('#bx-r-type').value;
      const params = { heure: $('#bx-r-heure').value, ...(type === 'rappel_sans_reponse' ? { jours: Number($('#bx-r-jours').value) } : {}), ...(type === 'resume_non_repondus' ? { jours_max: Number($('#bx-r-jours').value) || 30 } : {}), ...(type === 'etiqueter_contact' ? { contact: $('#bx-r-contact').value, niveau: $('#bx-r-niveau').value } : {}) };
      try { await api('/api/boite/regles', { method: 'POST', body: { type, params: type === 'etiqueter_contact' ? { contact: params.contact, niveau: params.niveau } : params } }); toast('Tâche ajoutée'); } catch (err) { toast(err.message, 'bad'); }
      await dessinerFil();
    }
  };

  await charger(); dessinerComptes(); dessinerFiltres(); dessinerListe();
  if (focus) await ouvrir(focus); else { E.ouverte = null; await dessinerFil(); }
  // Mails Gmail récents rangés dans la même liste, sans bloquer l'affichage.
  synchroGmail().then(async fait => { if (!fait || !$('#bx-liste')) return; await charger(); if (!$('#bx-liste')) return; dessinerComptes(); dessinerFiltres(); dessinerListe(); }).catch(() => {});
}
