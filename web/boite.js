import { relireMail } from './relire-mail.js';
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
import { boutonSilenceHtml, menuCompteHtml, gererClicNotifs, gererChangementNotifs, chargerNotifs, surChangement as surNotifs } from './notifs-messages.js';
const E = { q: '', mode: 'mixte', filtre: '', contact: '', voirPrive: true, demo: false, data: null, ouverte: null, onglet: '', regles: null, erreur: null,
  sel: null, ia: { conv: null, sugg: [], charge: false },
  // Médias (07/12) : médias refusés par le serveur (→ carte fichier), pièces jointes de la réponse en cours, message cité.
  refuses: new Map(), pieces: [], citation: null, recupEnCours: new Set() };
const LIMITE_EN_LIGNE = 25 * 1024 ** 2;
const court = iso => { if (!iso) return ''; const d = new Date(iso), n = new Date(); return d.toDateString() === n.toDateString() ? d.toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short', ...(d.getFullYear() !== n.getFullYear() ? { year: 'numeric' } : {}) }); };
const quand = iso => iso ? new Date(iso).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { dateStyle: 'medium', timeStyle: 'short' }) : 'date inconnue';
const RE_URL = /\b(?:https?|ftp):\/\/[^\s<>"'`)\]]+|\bwww\.[^\s<>"'`)\]]+|\b(?:javascript|data|vbscript|file):[^\s<>"'`]+/gi;
const SUSPECT = { 'consigne-ia': 'consigne adressée à une IA', 'ordre-action': 'demande d’action', 'fausse-etiquette': 'fausse étiquette Jacquard', balise: 'balise HTML', outil: 'commande ou outil', 'image-distante': 'image distante' };
// Thème du panneau de conversation (couleurs et typo seulement, aucune marque) ; les autres réseaux : thème par défaut.
const THEMES = new Set(['whatsapp', 'instagram', 'discord', 'gmail', 'telegram', 'linkedin']);
const CLE_SEL = 'jacquard.boite-comptes', CLE_SYNCHRO = 'jacquard.boite-synchro-gmail';
const lireSel = () => { try { const x = JSON.parse(localStorage.getItem(CLE_SEL)); return Array.isArray(x) && x.length ? x.map(String) : null; } catch { return null; } };
const ecrireSel = s => { try { if (s) localStorage.setItem(CLE_SEL, JSON.stringify(s)); else localStorage.removeItem(CLE_SEL); } catch {} };
const cleDe = c => (c.reseau === 'gmail' || c.reseau === 'mail' ? `${c.reseau}:${c.compte}` : c.reseau);
const ESTMAIL = r => r === 'gmail' || r === 'mail';
const CANAUX_ENVOI = new Set(['gmail', 'instagram', 'discord', 'mail']);
const NIVEAUX = { aucun: 'Aucun', demande: 'À la demande', auto: 'Suggestions automatiques' };
const NIVEAUX_AIDE = { aucun: 'Jacquard ne lit jamais ce compte : aucun bouton IA.', demande: 'Jacquard lit une conversation seulement quand tu le demandes (une fois, ou autorisée pour une durée).',
  auto: 'Un petit modèle sans outil propose des réponses à l’ouverture des conversations à traiter. Les conversations privées (N3) restent exclues.' };
const DUREES = [['1h', '1 h'], ['24h', '24 h'], ['7j', '7 jours'], ['', 'toujours']];
// Rendu « comme l'appli » (v3, 06/12) : bulles groupées par série (même auteur, même jour, moins de 10 min d'écart),
// séparateurs de date, couleur stable par auteur dans les groupes. Aucun logo, aucun fond d'écran repris : couleurs et
// formes seulement (motif de fond maison en CSS).
const TEINTES = ['#06cf9c', '#ff8a65', '#53bdeb', '#e26ab6', '#ffd279', '#a791f8', '#7ed957', '#f15c6d', '#34b7f1', '#fc9775'];
export const teinte = nom => TEINTES[[...String(nom || '')].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 7) % TEINTES.length];
export const initiales = n => { const m = String(n || '').replace(/[#@+()[\]]/g, ' ').trim().split(/\s+/).filter(Boolean); return ((m.length > 1 ? m[0][0] + m[1][0] : (m[0] || '?')[0]) || '?').toUpperCase(); };
const heure = iso => iso ? new Date(iso).toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { hour: '2-digit', minute: '2-digit' }) : '';
export function jourDe(iso, n = new Date()) {
  const d = new Date(iso), j0 = new Date(n.getFullYear(), n.getMonth(), n.getDate()), jd = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const ecart = Math.round((j0 - jd) / 86400e3);
  if (ecart === 0) return 'Aujourd’hui';
  if (ecart === 1) return 'Hier';
  if (ecart > 1 && ecart < 7) { const w = d.toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { weekday: 'long' }); return w.charAt(0).toUpperCase() + w.slice(1); }
  return d.toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'long', ...(d.getFullYear() !== n.getFullYear() ? { year: 'numeric' } : {}) });
}
const auteurDe = m => (m.moi ? '\u0000moi' : (m.de?.id || m.de?.nom || ''));
const memeJour = (a, b) => new Date(a.date).toDateString() === new Date(b.date).toDateString();
// Même série : même auteur, même jour, au plus 10 min entre deux messages.
export const memeSerie = (a, b) => !!a && !!b && auteurDe(a) === auteurDe(b) && memeJour(a, b) && Math.abs(new Date(b.date) - new Date(a.date)) <= 10 * 60e3;
// Découpe d'un fil en éléments à dessiner : séparateurs (jour, ou heure pour Instagram après 1 h de silence) et messages
// avec leur place dans la série (debut / fin). Pure, testée par test/messagerie-rendu.test.mjs.
export function decouperFil(msgs, { theme = 'defaut', maintenant = new Date() } = {}) {
  const out = [];
  msgs.forEach((m, i) => {
    const prec = msgs[i - 1], suiv = msgs[i + 1];
    if (!prec || !memeJour(prec, m)) out.push({ type: 'jour', texte: theme === 'instagram' ? `${jourDe(m.date, maintenant)} ${heure(m.date)}` : jourDe(m.date, maintenant) });
    else if (theme === 'instagram' && new Date(m.date) - new Date(prec.date) > 3600e3) out.push({ type: 'jour', texte: heure(m.date) });
    out.push({ type: 'msg', m, debut: !memeSerie(prec, m), fin: !memeSerie(m, suiv) });
  });
  return out;
}
const MAILS = new Set(['gmail', 'mail', 'outlook']);
const SAISIE = { whatsapp: 'Écrire un message', instagram: 'Votre message…', telegram: 'Écrire un message…', signal: 'Message', sms: 'Message texte', linkedin: 'Écrire un message…' };

export async function renderBoite(v, { api, esc, toast, confirmer = async t => confirm(t), focus = null, demanderAJacquard = null, urlMedia = null, urlTelechargement = null, ouvrirPdf = null }) {
  const $ = s => v.querySelector(s);
  const qs = o => new URLSearchParams(Object.entries(o).filter(([, x]) => x != null && x !== '' && x !== false).map(([k, x]) => [k, x === true ? '1' : x])).toString();
  // ---------- Médias (07/12) : photos, GIF, vidéos dans la bulle ; PDF et fichiers en carte ; visionneuse ----------
  // L'adresse d'un média passe TOUJOURS par le serveur (/api/boite/media/<empreinte>), qui vérifie le type sur les octets ;
  // le genre calculé ici (nom, type annoncé) ne sert qu'à choisir la forme : si le serveur refuse, la carte « fichier » revient.
  const srcMedia = sha => (urlMedia ? urlMedia(sha) : `/api/boite/media/${sha}${E.demo ? '?demo=1' : ''}`);
  const srcTelecharger = sha => (urlTelechargement ? urlTelechargement(sha) : `/api/boite/pj/${sha}${E.demo ? '?demo=1' : ''}`);
  const genrePiece = p => {
    const n = String(p.nom || '').toLowerCase(), t = String(p.type || '').toLowerCase();
    if (p.risque || /svg/.test(t) || /\.svg$/.test(n)) return 'fichier';
    if (/\.(jpe?g|png|gif|webp|avif|heic|heif)$/.test(n) || (/^image\//.test(t) && !/\.[a-z0-9]{2,5}$/.test(n))) return (p.taille || 0) > LIMITE_EN_LIGNE ? 'fichier' : 'image';
    if (/\.(mp4|m4v|webm)$/.test(n) || /^video\/(mp4|webm)/.test(t)) return (p.taille || 0) > LIMITE_EN_LIGNE ? 'fichier' : 'video';
    if (/\.pdf$/.test(n) || t === 'application/pdf') return 'pdf';
    return 'fichier';
  };
  const recuperable = (m, p) => !E.demo && !p.sha256 && (m.reseau === 'gmail' || /^https:\/\//.test(p.source || ''));
  const taillePj = t => (t ? (t >= 1024 ** 2 ? `${(t / 1024 ** 2).toFixed(1).replace('.', ',')} Mo` : `${Math.max(1, Math.round(t / 1024))} ko`) : '');
  const typeLisible = p => { const x = String(p.nom || '').match(/\.([a-z0-9]{1,6})$/i)?.[1]; return x ? x.toUpperCase() : (p.type || 'fichier'); };
  const carteFichier = (m, p, i, { genre = 'fichier', refus = '' } = {}) => {
    const risque = p.risque || '';
    return `<div class="bx-fichier${risque ? ' bx-fichier-risque' : ''}" data-pj-carte="${i}"><span class="bx-fichier-ic" aria-hidden="true">${risque ? '⚠' : genre === 'pdf' ? 'PDF' : genre === 'image' ? '🖼' : genre === 'video' ? '▶' : '📄'}</span>
      <span class="bx-fichier-t"><b>${esc(p.nom)}</b><span class="bx-discret">${esc([typeLisible(p), taillePj(p.taille)].filter(Boolean).join(' · '))}</span>${risque ? `<span class="bx-fichier-alerte">Risqué : ${esc(risque)}. Jamais ouvert par Jacquard.</span>` : refus ? `<span class="bx-discret">${esc(refus)}</span>` : ''}</span>
      <span class="bx-fichier-act">${genre === 'pdf' && p.sha256 ? `<button type="button" class="bx-b-btn" data-voir="${esc(p.sha256)}" data-voir-genre="pdf" data-voir-nom="${esc(p.nom)}">Ouvrir</button>` : ''}${p.sha256 ? `<button type="button" class="bx-b-btn" data-pj="${esc(p.sha256)}" data-pj-nom="${esc(p.nom)}" data-pj-risque="${esc(risque)}">Télécharger</button>` : recuperable(m, p) ? `<button type="button" class="bx-b-btn" data-recup="${i}">Récupérer</button>` : '<span class="bx-discret">pas dans l’export</span>'}</span></div>`;
  };
  // Une pièce jointe dans la bulle : image / GIF / vidéo en ligne, PDF et le reste en carte.
  const pieceHtml = (m, p, i) => {
    const g = genrePiece(p);
    if ((g === 'image' || g === 'video') && p.sha256 && !E.refuses.has(p.sha256)) {
      const media = g === 'image' ? `<img src="${esc(srcMedia(p.sha256))}" alt="${esc(p.nom)}" loading="lazy" decoding="async" draggable="false">`
        : `<video src="${esc(srcMedia(p.sha256))}" preload="metadata" playsinline muted loop></video><span class="bx-media-jouer" aria-hidden="true">▶</span>`;
      return `<button type="button" class="bx-media bx-media-${g}" data-voir="${esc(p.sha256)}" data-voir-genre="${g}" data-voir-nom="${esc(p.nom)}" title="${esc(p.nom)} : clic pour agrandir" aria-label="Ouvrir ${esc(p.nom)} en grand">${media}</button>`;
    }
    if ((g === 'image' || g === 'video') && recuperable(m, p)) return `<button type="button" class="bx-media bx-media-attente" data-recup="${i}" data-recup-auto="${g === 'image' && (p.taille || 0) <= 8 * 1024 ** 2 ? 1 : 0}"><span>${g === 'image' ? '🖼' : '▶'} ${esc(p.nom)}</span><span class="bx-discret">${esc(taillePj(p.taille))} · afficher</span></button>`;
    return carteFichier(m, p, i, { genre: g, refus: E.refuses.get?.(p.sha256) || '' });
  };
  const piecesHtml = m => { const l = m.pieces_jointes || []; if (!l.length) return ''; const medias = l.filter(p => ['image', 'video'].includes(genrePiece(p))).length; return `<div class="bx-pjs${medias > 1 ? ' bx-pjs-grille' : ''}" data-cle="${esc(m.cle || '')}">${l.map((p, i) => pieceHtml(m, p, i)).join('')}</div>`; };
  const couleur = r => E.data?.reseaux?.find(x => x.id === r)?.couleur || '#64748b';
  const nomR = r => E.data?.reseaux?.find(x => x.id === r)?.nom || r;
  E.sel = lireSel();
  // Texte d'un message : échappé, puis les URL (déjà échappées) remplacées par un « lien désarmé » non cliquable.
  // Discord : « @nom » mis en surbrillance (sur le texte déjà échappé, hors liens désarmés).
  const mentions = h => h.replace(/(^|[\s(])@([\p{L}\p{N}_.-]{2,32})/gu, '$1<span class="bx-mention">@$2</span>');
  const texteSur = (t, { mention = false } = {}) => { // URL repérées sur le texte BRUT, chaque morceau échappé à part
    const s = String(t || ''), morceau = x => (mention ? mentions(esc(x)) : esc(x)); let out = '', k = 0;
    for (const m of s.matchAll(RE_URL)) {
      const u = m[0].replace(/[.,;:!?]+$/, ''); out += morceau(s.slice(k, m.index)); k = m.index + u.length;
      let d = '?'; try { d = /^(javascript|data|vbscript|file):/i.test(u) ? u.split(':')[0] + ':' : new URL(/^www\./i.test(u) ? `http://${u}` : u).hostname; } catch {}
      out += `<button type="button" class="bx-lien" data-lien="${esc(u)}" title="${esc(u)}">lien vers ${esc(d)}</button>`;
    }
    return out + morceau(s.slice(k));
  };

  // ---------- Comptes (colonne de gauche) ----------
  // Un bouton par compte Gmail relié (Mail perso, Mail pro…), puis un par réseau présent dans la boîte.
  function comptes() {
    const d = E.data || {}, noms = d.noms_comptes || {}, out = new Map();
    const gm = d.comptes_gmail || [];
    const nomGmail = id => { const n = gm.find(x => x.id === id)?.nom || id; return /mail/i.test(n) ? n : `Mail ${n.charAt(0).toLowerCase()}${n.slice(1)}`; };
    const cm = d.comptes_mail || [];
    const nomMail = id => cm.find(x => x.id === id)?.nom || `Mail ${id}`;
    for (const g of gm) out.set(`gmail:${g.id}`, { cle: `gmail:${g.id}`, reseau: 'gmail', compte: g.id, nom: nomGmail(g.id), non_lus: 0, conversations: 0, adresse: g.adresse || null, connecte: g.connecte });
    for (const m of cm) out.set(`mail:${m.id}`, { cle: `mail:${m.id}`, reseau: 'mail', compte: m.id, nom: nomMail(m.id), non_lus: 0, conversations: 0, adresse: m.adresse || null });
    for (const c of d.totaux?.comptes || []) {
      const cle = cleDe(c);
      const x = out.get(cle) || { cle, reseau: c.reseau, compte: ESTMAIL(c.reseau) ? c.compte : null, nom: c.reseau === 'gmail' ? nomGmail(c.compte) : c.reseau === 'mail' ? nomMail(c.compte) : (noms[c.reseau] || nomR(c.reseau)), non_lus: 0, conversations: 0 };
      x.non_lus += c.non_lus || 0; x.conversations += c.conversations || 0; out.set(cle, x);
    }
    return [...out.values()].sort((a, b) => ESTMAIL(a.reseau) !== ESTMAIL(b.reseau) ? (ESTMAIL(a.reseau) ? -1 : 1) : a.nom.localeCompare(b.nom, 'fr'));
  }
  const selActive = () => { const tous = comptes().map(c => c.cle); const s = (E.sel || []).filter(k => tous.includes(k)); return s.length ? s : null; };
  const choisi = cle => { const s = selActive(); return !s || s.includes(cle); };
  const nomCompte = c => comptes().find(x => x.cle === cleDe(c))?.nom || nomR(c.reseau);
  const niveauDe = cle => (E.data?.niveaux_ia || {})[String(cle).toLowerCase()] || 'demande';
  const relie = r => !!E.data?.reseaux?.find(x => x.id === r)?.relie?.length;

  v.innerHTML = `<div class="ac-page bx-page bx3${focus ? ' ac-ouvert' : ''}">
    <nav class="bx-comptes" id="bx-comptes" aria-label="Comptes"></nav>
    <section class="ac-col-liste bx-col-liste" aria-label="Conversations">
      <div class="ac-tete"><h2>Messagerie</h2><span class="muted" id="bx-total"></span>
        <span id="bx-sil" class="bx-sil-zone"></span>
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
        ${cs.map(c => `<div class="bx-compte-l"><button type="button" class="bx-compte" data-compte="${esc(c.cle)}" aria-pressed="${!s || s.includes(c.cle)}" title="${esc(`${c.nom}${c.adresse ? ` (${c.adresse})` : ''} · ${c.conversations} conversation${c.conversations > 1 ? 's' : ''}. Clic : afficher ou masquer ; double-clic : seulement celui-ci`)}">
          <span class="bx-compte-ini" style="--c:${esc(couleur(c.reseau))}" aria-hidden="true">${esc(initiales(c.nom))}</span><span class="ac-pastille" style="background:${esc(couleur(c.reseau))}" aria-hidden="true"></span><span class="bx-compte-nom">${esc(c.nom)}</span>${niveauDe(c.cle) === 'aucun' ? '<span class="bx-sans-ia" title="IA désactivée pour ce compte">sans IA</span>' : niveauDe(c.cle) === 'auto' ? '<span class="bx-sans-ia" title="Suggestions automatiques">IA auto</span>' : ''}${c.non_lus ? `<span class="bx-nl" aria-label="${c.non_lus} non lu${c.non_lus > 1 ? 's' : ''}">${c.non_lus > 99 ? '99+' : c.non_lus}</span>` : ''}</button>
          <button type="button" class="bx-compte-opt" data-compte-menu="${esc(c.cle)}" aria-expanded="${E.menuCompte === c.cle}" aria-label="Options de ${esc(c.nom)}" title="Options : accès de l’IA, renommer">⋯</button></div>
          ${E.menuCompte === c.cle ? menuCompte(c) : ''}`).join('')
          || '<div class="muted bx-comptes-vide">Aucun compte pour l’instant.</div>'}
        <button type="button" class="bx-compte bx-tout" data-tout aria-pressed="${!s}" title="Tout voir : tous les comptes dans la liste"><span class="bx-compte-ini" aria-hidden="true">≡</span><span class="bx-compte-nom">Tout voir</span></button>
        <button type="button" class="bx-compte bx-ajouter" data-ajouter title="Ajouter un compte"><span class="bx-compte-ini" aria-hidden="true">+</span><span class="bx-compte-nom">+ Ajouter un compte</span></button>
      </div>
`;
  }
  // Menu d'un compte : niveau d'accès de l'IA (Aucun / À la demande / Suggestions automatiques) et nom.
  function menuCompte(c) {
    const n = niveauDe(c.cle);
    return `<div class="bx-compte-menu" role="group" aria-label="Options de ${esc(c.nom)}">
      <label class="bx-discret">Accès de l’IA <select class="bx-niv-ia" data-cle="${esc(c.cle)}">${Object.entries(NIVEAUX).map(([k, l]) => `<option value="${k}" ${n === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <p class="bx-discret">${esc(NIVEAUX_AIDE[n])}</p>
      ${menuCompteHtml(c.cle)}
      ${E.demo ? '' : `<button type="button" class="bx-ia-lien" data-renommer="${esc(c.cle)}">Renommer</button>`}</div>`;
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
      `<button type="button" data-prive aria-pressed="${E.voirPrive}" title="Affichage personnel uniquement. Les droits des agents restent inchangés.">${E.voirPrive ? 'Masquer le privé' : 'Voir le privé'}</button>`,
      `<button type="button" data-demo aria-pressed="${E.demo}" title="Données simulées (dont un message piégé), pour voir la vue">${E.demo ? 'Quitter l’exemple' : 'Voir un exemple'}</button>`,
      `<button type="button" data-importer title="WhatsApp, Discord, Telegram, Signal, SMS, LinkedIn, Instagram, Messenger, Slack, mails (.eml/.mbox) ; tu peux aussi glisser le fichier sur la liste">Importer un export…</button>`,
      `<button type="button" data-taches>Tâches automatiques</button>`,
      `<button type="button" data-lu title="Chaque lecture d’une conversation par un modèle : quand, quoi, quel modèle, pourquoi">Ce que Jacquard a lu</button>`,
      `<a href="#/messagerie/gmail" title="L’ancienne vue : Gmail lu en direct chez Google">Gmail en direct (ancienne vue)</a>`].join('');
  }
  // Un seul badge, le plus utile : suspect > privé > à répondre (jamais sur un mail automatique, filtré côté serveur).
  const badge = c => c.suspects ? '<span class="ac-etq bx-suspect" title="Message(s) suspect(s) : stockés, jamais exécutés">suspect</span>'
    : c.niveau === 'N3' ? '<span class="ac-etq bx-n3" title="Conversation privée (N3)">privé</span>'
    : c.a_repondre ? '<span class="ac-etq bx-arep">à répondre</span>' : '';
  // Ligne façon Gmail (06/12) : « Expéditeur — heure », puis l'objet (mails), puis l'extrait sur une ligne. Non lue : point
  // bleu, gras, texte clair ; lue : poids normal, texte atténué. Le compte n'est nommé que si plusieurs comptes sont affichés.
  function ligne(c, plusieurs = false) {
    const ouvert = (E.ouverte?.conversation?.conv || E.enCours) === c.conv;
    const mail = ESTMAIL(c.reseau), nl = c.non_lus > 0;
    const exp = mail ? ((c.participants || []).slice(0, 3).join(', ') || c.titre) : c.titre;
    const l2 = `${mail ? `<span class="bx-objet">${esc(c.titre)}</span>` : ''}${plusieurs ? `<span class="bx-reseau">${esc(nomCompte(c))}</span>` : ''}${badge(c)}`;
    return `<a class="ac-ligne bx-ligne${ouvert ? ' on' : ''}${nl ? ' ms-nonlu' : ''}" href="#/messagerie/c/${esc(c.conv)}" data-conv="${esc(c.conv)}"${ouvert ? ' aria-current="true"' : ''}>
      <div class="ac-l1">${nl ? `<span class="bx-point" role="img" aria-label="${c.non_lus} non lu${c.non_lus > 1 ? 's' : ''}" title="${c.non_lus} non lu${c.non_lus > 1 ? 's' : ''}"></span>` : '<span class="bx-point-vide" aria-hidden="true"></span>'}<span class="ac-titre bx-exp">${esc(exp)}</span><span class="ac-date" title="${esc(quand(c.dernier))}">${court(c.dernier)}</span></div>
      ${l2 ? `<div class="ac-l2">${l2}</div>` : ''}
      <div class="ac-extrait">${esc(c.trouves?.[0]?.extrait || c.extrait || '')}</div></a>`;
  }
  function dessinerListe() {
    const el = $('#bx-liste'); if (!el) return;
    if (E.erreur) { el.innerHTML = `<div class="card ac-vide"><div class="card-s">${esc(E.erreur)}</div></div>`; return; }
    const tout = E.data?.conversations || [];
    // Liste figée par une synchro de fond (06/12) : même ordre que celui affiché ; les arrivées attendent le bouton « N nouveaux ».
    const parConv = new Map(tout.map(c => [c.conv, c]));
    const base = E.figee ? E.figee.ordre.map(k => parConv.get(k) || E.figee.lignes.get(k)).filter(Boolean) : tout;
    const l = base.filter(c => choisi(cleDe(c)));
    const s = selActive(), plusieurs = (s ? s.length : comptes().length) > 1;
    const haut = el.scrollTop;
    const pilule = E.figee && E.figee.n ? `<div class="bx-nouveaux-l"><button type="button" class="bx-nouveaux" data-nouveaux>${E.figee.n} nouveau${E.figee.n > 1 ? 'x' : ''} — afficher</button></div>` : '';
    el.innerHTML = (l.length ? pilule + l.map(c => ligne(c, plusieurs)).join('') : '') || (E.data?.totaux?.conversations ? `<div class="muted ac-vide">${E.q ? 'Rien trouvé.' : tout.length ? 'Rien pour ces comptes : « Tout voir » à gauche.' : 'Rien pour ce filtre.'}</div>`
      : `<div class="ac-vide"><p>La boîte est vide.</p><p>« + Ajouter un compte » dit comment relier chaque réseau (export à déposer, ou compte Gmail dans Réglages › Messagerie). « Voir un exemple » montre la vue avec des messages simulés.</p></div>`);
    el.scrollTop = haut;
  }
  // Synchro de fond (ouverture, puis toutes les 10 min) : si du nouveau arrive, la liste affichée NE se réordonne PAS sous le
  // curseur (un clic ouvrirait un autre mail) : ordre et défilement gardés, bouton « N nouveaux — afficher » en haut.
  async function rafraichirEnFond() {
    if (!$('#bx-liste')) return;
    const avant = E.data?.conversations || [];
    const fig = E.figee || { ordre: avant.map(c => c.conv), derniers: new Map(avant.map(c => [c.conv, c.dernier])), lignes: new Map(avant.map(c => [c.conv, c])), n: 0 };
    await charger(); if (!$('#bx-liste')) return;
    const apres = E.data?.conversations || [];
    fig.n = apres.filter(c => !fig.derniers.has(c.conv) || fig.derniers.get(c.conv) !== c.dernier).length;
    const memeOrdre = apres.length === fig.ordre.length && apres.every((c, i) => c.conv === fig.ordre[i]);
    E.figee = fig.n && !memeOrdre ? fig : (E.figee && fig.n ? fig : null);
    dessinerComptes(); dessinerFiltres(); dessinerListe();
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
        ${ajoutMail()}${ajoutInstagram(rs.find(r => r.id === 'instagram') || {})}${ajoutDiscord(rs.find(r => r.id === 'discord') || {}, synchro)}
        ${rs.filter(r => !['gmail', 'mail', 'instagram', 'discord'].includes(r.id)).map(r => `<details class="bx-ajout"><summary><span class="ac-pastille" style="background:${esc(r.couleur)}" aria-hidden="true"></span>${esc(r.nom)}<span class="muted">${r.comptes?.length ? 'déjà là' : r.lecture === 'api' ? (r.relie?.length ? 'relié' : 'API possible') : 'import d’un export'}</span></summary>
          <div class="bx-ajout-d"><p>${esc(r.comment || '')}</p><p class="muted"><b>Risques :</b> ${esc(r.risques || '')}</p>
          <div class="ms-b-act">${r.lecture === 'import' && !E.demo ? '<button type="button" class="btn" data-importer>Déposer l’export…</button>' : ''}${synchro(r)}</div></div></details>`).join('')}
      </div>
      <details class="bx-formats"><summary>Formats d’export acceptés</summary><ul>${(E.data?.formats || []).map(f => `<li>${esc(f.nom)} <span class="muted">(${esc(f.verifie)})</span></li>`).join('')}</ul></details>
      ${E.data?.imports?.length ? `<details class="bx-formats"><summary>Derniers imports</summary><ul>${E.data.imports.map(i => `<li>${esc(quand(i.quand))} · ${esc(i.nom || '')} · ${esc(i.format || '')} : ${i.ajoutes} ajouté(s), ${i.doublons} déjà là</li>`).join('')}</ul></details>` : ''}</div>`;
  }
  const ajoutEntete = (id, nom, etat, ouvert = false) => `<details class="bx-ajout" data-ajout="${id}"${ouvert ? ' open' : ''}><summary><span class="ac-pastille" style="background:${esc(couleur(id))}" aria-hidden="true"></span>${esc(nom)}<span class="muted">${esc(etat)}</span></summary><div class="bx-ajout-d">`;
  function ajoutInstagram(r) {
    const ig = E.conn?.instagram || {};
    const etat = !ig.relie ? 'API officielle' : ig.a_reconnecter ? 'à reconnecter' : `relié${ig.username ? ` (@${ig.username})` : ''}`;
    return `${ajoutEntete('instagram', 'Instagram', etat, E.ajoutOuvert === 'instagram')}
      ${ig.relie ? `<p class="bx-conn-etat${ig.a_reconnecter ? ' ko' : ''}">${ig.a_reconnecter ? 'À reconnecter : colle un nouveau jeton.' : `Relié${ig.username ? ` à @${esc(ig.username)}` : ''}.`} ${ig.expire_le ? `Jeton valable jusqu’au ${esc(quand(ig.expire_le))}${ig.expire_estimee ? ' (estimé ; renouvelé tout seul)' : ' (renouvelé tout seul 10 jours avant)'}.` : ''}${ig.derniere_synchro ? ` Dernière lecture : ${esc(quand(ig.derniere_synchro))}.` : ''}${ig.erreur ? ` <b>${esc(ig.erreur)}</b>` : ''}</p>` : ''}
      <ol class="bx-etapes"><li>Passe ton compte Instagram en compte <b>professionnel ou Créateur</b> (Paramètres › Type de compte).</li>
        <li>Sur developers.facebook.com : « Créer une appli » (type Entreprise), ajoute le produit <b>Instagram</b> › « API setup with Instagram login ».</li>
        <li>Ajoute ton compte comme testeur, puis « Generate token » : copie le jeton (60 jours, Jacquard le renouvelle).</li>
        <li>Colle-le ici avec l’identifiant de l’appli, puis « Enregistrer et tester ».</li></ol>
      ${E.demo ? '' : `<form class="bx-conn-f" id="bx-f-ig" autocomplete="off"><input type="password" id="bx-ig-jeton" placeholder="Jeton d’accès Instagram" aria-label="Jeton d’accès Instagram" required>
        <input id="bx-ig-app" placeholder="Identifiant de l’appli (facultatif)" aria-label="Identifiant de l’appli Meta" inputmode="numeric" value="${esc(ig.app_id || '')}">
        <div class="ms-b-act"><button class="btn primary">Enregistrer et tester</button>${ig.relie ? '<button type="button" class="btn" data-conn="ig-tester">Tester</button><button type="button" class="btn" data-synchro="instagram">Lire maintenant</button><button type="button" class="btn" data-conn="ig-retirer">Retirer</button>' : ''}</div></form>`}
      <p class="muted">Lu toutes les 10 min (pas de webhook : le NAS n’est pas joignable d’Internet). Réponse possible dans les 24 h qui suivent son dernier message (règle d’Instagram). <b>Risques :</b> ${esc(r.risques || 'aucun pont non officiel : seulement l’API de Meta.')}</p></div></details>`;
  }
  function ajoutDiscord(r, synchro) {
    const dc = E.conn?.discord || {}, pa = dc.passerelle || {};
    const etat = !dc.relie ? 'bot officiel' : pa.etat === 'connecté' ? `bot connecté${pa.bot ? ` (${pa.bot})` : ''}` : pa.etat || 'relié';
    return `${ajoutEntete('discord', 'Discord', etat, E.ajoutOuvert === 'discord')}
      ${dc.relie ? `<p class="bx-conn-etat${pa.erreur ? ' ko' : ''}">Bot ${esc(pa.etat || 'relié')}${pa.serveurs ? ` · ${pa.serveurs} serveur(s)` : ''}${pa.recus ? ` · ${pa.recus} message(s) reçu(s)` : ''}.${pa.erreur ? ` <b>${esc(pa.erreur)}</b>` : ''}</p>` : ''}
      <ol class="bx-etapes"><li>discord.com/developers/applications › « New Application » ; note l’<b>Application ID</b>.</li>
        <li>Onglet <b>Bot</b> : « Reset Token », copie le jeton ; coche <b>Message Content Intent</b>.</li>
        <li>Colle le jeton et l’ID ici, puis « Inviter le bot » sur tes serveurs.</li>
        <li>Le bot lit les salons où il est invité et les messages privés qu’on lui envoie. Jamais ton compte perso (interdit par Discord).</li></ol>
      ${E.demo ? '' : `<form class="bx-conn-f" id="bx-f-dc" autocomplete="off"><input type="password" id="bx-dc-jeton" placeholder="${dc.relie ? 'Jeton du bot (vide = garder l’actuel)' : 'Jeton du bot'}" aria-label="Jeton du bot Discord" ${dc.relie ? '' : 'required'}>
        <input id="bx-dc-app" placeholder="Application ID" aria-label="Application ID Discord" inputmode="numeric" value="${esc(dc.app_id || '')}">
        <input id="bx-dc-salons" placeholder="Salons à relire (facultatif : ID séparés par des virgules)" aria-label="Salons Discord" value="${esc((dc.salons || []).join(', '))}">
        <div class="ms-b-act"><button class="btn primary">Enregistrer</button>${dc.invitation ? `<a class="btn" href="${esc(dc.invitation)}" target="_blank" rel="noopener noreferrer">Inviter le bot</a>` : ''}${synchro(r)}${dc.relie ? '<button type="button" class="btn" data-conn="dc-retirer">Retirer</button>' : ''}</div></form>`}</div></details>`;
  }
  function ajoutMail() {
    const l = E.conn?.imap || [];
    return `${ajoutEntete('mail', 'Autre mail (IMAP)', l.length ? `${l.length} compte(s)` : 'école, pro, autre', E.ajoutOuvert === 'mail')}
      ${l.map(c => `<div class="bx-mon-compte" data-imap="${esc(c.id)}"><b>${esc(c.nom)}</b><span class="muted">${esc(c.adresse)} · ${esc(c.imap?.hote || '')}${c.smtp ? '' : ' · sans envoi (pas de SMTP)'}${c.derniere_synchro ? ` · lu ${esc(quand(c.derniere_synchro))}` : ''}${c.erreur ? ` · ${esc(c.erreur)}` : ''}</span>
        ${E.demo ? '' : '<button type="button" class="bx-ia-lien" data-imap-act="tester">Tester</button><button type="button" class="bx-ia-lien" data-imap-act="renommer">Renommer</button><button type="button" class="bx-ia-lien" data-imap-act="retirer">Retirer</button>'}</div>`).join('')}
      <p>Un compte mail qui n’est pas Gmail (ou un Gmail en plus) : serveur, identifiant et <b>mot de passe d’application</b> (jamais ton mot de passe principal). Lu toutes les 10 min ; les réponses partent par SMTP au clic sur la carte.</p>
      <p class="muted">Gmail : mot de passe d’application (compte Google › Sécurité). Outlook d’école ou d’entreprise : souvent bloqué sans connexion Microsoft (OAuth), dans ce cas il refusera le test.</p>
      ${E.demo ? '' : `<form class="bx-conn-f bx-imap-f" id="bx-f-imap" autocomplete="off">
        <input id="bx-im-nom" placeholder="Nom (ex. Mail école)" aria-label="Nom du compte" required><input id="bx-im-adresse" type="email" placeholder="Adresse" aria-label="Adresse mail" required>
        <input id="bx-im-hote" placeholder="Serveur IMAP (ex. imap.gmail.com)" aria-label="Serveur IMAP" required><input id="bx-im-port" type="number" value="993" aria-label="Port IMAP">
        <input id="bx-im-smtp" placeholder="Serveur SMTP pour répondre (facultatif)" aria-label="Serveur SMTP"><input id="bx-im-smtp-port" type="number" value="465" aria-label="Port SMTP">
        <input id="bx-im-util" placeholder="Identifiant (vide = l’adresse)" aria-label="Identifiant"><input id="bx-im-mdp" type="password" placeholder="Mot de passe d’application" aria-label="Mot de passe d’application" required>
        <div class="ms-b-act"><button class="btn primary">Ajouter et tester</button>${l.length ? '<button type="button" class="btn" data-synchro="mail">Lire maintenant</button>' : ''}</div></form>`}</div></details>`;
  }
  // « Ce que Jacquard a lu » : journal des lectures par un modèle + accès en cours ; « Retirer tous les accès ».
  async function panneauLu() {
    let r; try { r = await api(`/api/boite/lectures-ia${E.demo ? '?demo=1' : ''}`); } catch (e) { return `<div class="bx-panneau">${tetePanneau('Ce que Jacquard a lu')}<p>${esc(e.message)}</p></div>`; }
    const titre = conv => E.data?.conversations?.find(x => x.conv === conv)?.titre || conv;
    const autos = Object.entries(r.niveaux || {}).filter(([, n]) => n === 'auto').map(([k]) => comptes().find(c => c.cle.toLowerCase() === k)?.nom || k);
    return `<div class="bx-panneau">${tetePanneau('Ce que Jacquard a lu')}
      <p class="muted">Chaque fois qu’un modèle lit une conversation de la messagerie, c’est noté ici. Aucun agent ni outil n’a accès à la boîte.</p>
      <div class="card"><div class="ms-b-tete"><b>Accès en cours</b></div>
        ${(r.acces || []).length ? `<ul>${r.acces.map(a => `<li>${esc(titre(a.conv))} · ${a.portee === 'fois' ? 'une fois' : a.expire_le ? `jusqu’au ${esc(quand(a.expire_le))}` : 'sans limite'}</li>`).join('')}</ul>` : '<p class="muted">Aucune conversation autorisée.</p>'}
        ${autos.length ? `<p>Suggestions automatiques : ${esc(autos.join(', '))}</p>` : ''}
        <div class="ms-b-act"><button type="button" class="btn" data-retirer-tout ${(r.acces || []).length || autos.length ? '' : 'disabled'}>Retirer tous les accès</button></div></div>
      <h4>Lectures</h4>${(r.lectures || []).length ? `<div class="bx-lectures" role="list">${r.lectures.map(x => `<div class="bx-lecture" role="listitem"><b>${esc(x.titre || x.conv || '')}</b> <span class="muted">${esc(x.compte || '')}${x.niveau === 'N3' ? ' · privé' : ''}</span>
        <div class="bx-discret">${esc(quand(x.quand))} · ${x.messages} message${x.messages > 1 ? 's' : ''} · ${esc(x.modele)} · ${esc(x.declencheur)}</div></div>`).join('')}</div>` : '<p class="muted">Rien lu pour l’instant.</p>'}</div>`;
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
  const lienFiche = m => (!m.moi && !E.demo && (m.de?.nom || m.de?.id)) ? `#/personnes/de/${encodeURIComponent(m.reseau || '')}/${encodeURIComponent(m.de?.id || '')}/${encodeURIComponent(m.de?.nom || '')}` : null;
  // Images distantes d'un mail (pixels de suivi possibles) : bloquées par défaut ; « Afficher les images de cet
  // expéditeur » les charge (sans référent), pour cet expéditeur seulement, retirable.
  const expediteurDe = m => String(m.de?.id || m.de?.nom || '').toLowerCase();
  const imagesDistantesHtml = m => {
    const l = m.meta?.images_distantes || []; if (!l.length || m.moi) return '';
    const ok = (E.ouverte?.images_expediteurs || []).includes(expediteurDe(m));
    return ok ? `<div class="bx-img-dist">${l.map(u => `<img src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer" crossorigin="anonymous">`).join('')}<button type="button" class="bx-ia-lien" data-images-exp="${esc(expediteurDe(m))}" data-images-non>Bloquer à nouveau les images de cet expéditeur</button></div>`
      : `<div class="bx-img-bloquees"><span>🛡 ${l.length} image${l.length > 1 ? 's' : ''} distante${l.length > 1 ? 's' : ''} bloquée${l.length > 1 ? 's' : ''} : elle${l.length > 1 ? 's' : ''} peu${l.length > 1 ? 'vent' : 't'} prévenir l’expéditeur que tu as ouvert le mail.</span><button type="button" class="bx-ia-lien" data-images-exp="${esc(expediteurDe(m))}">Afficher les images de cet expéditeur</button></div>`;
  };
  // Menu d'un message (survol « ⋯ », clic droit, appui long) : Répondre à ce message, Transférer, Copier.
  const menuMsgBouton = m => (m.cle ? `<button type="button" class="bx-msg-menu-btn" data-msg-menu="${esc(m.cle)}" aria-label="Actions sur ce message" title="Répondre, transférer, copier">⋯</button>` : '');
  const messageDe = cle => (E.ouverte?.messages || []).find(x => x.cle === cle);
  const extraitMsg = (m, n = 90) => { const s = String(m?.texte || '').replace(/\s+/g, ' ').trim() || (m?.pieces_jointes?.length ? `📎 ${m.pieces_jointes.map(p => p.nom).join(', ')}` : ''); return s.length > n ? `${s.slice(0, n)}…` : s; };
  function ouvrirMenuMsg(cle, x, y) {
    fermerMenuMsg();
    const m = messageDe(cle); if (!m) return;
    const d = document.createElement('div');
    d.className = 'bx-msg-menu'; d.id = 'bx-msg-menu'; d.setAttribute('role', 'menu');
    d.innerHTML = `<button type="button" role="menuitem" data-msg-act="repondre">↩ Répondre à ce message</button><button type="button" role="menuitem" data-msg-act="transferer">↪ Transférer…</button><button type="button" role="menuitem" data-msg-act="copier">⧉ Copier le texte</button>${(m.pieces_jointes || []).some(p => p.sha256) ? '<button type="button" role="menuitem" data-msg-act="telecharger">⤓ Télécharger les fichiers</button>' : ''}`;
    d.dataset.cle = cle;
    v.append(d);
    const r = d.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight;
    d.style.left = `${Math.max(6, Math.min(x, W - r.width - 6))}px`; d.style.top = `${Math.max(6, Math.min(y, H - r.height - 6))}px`;
    d.querySelector('button')?.focus();
  }
  const fermerMenuMsg = () => document.getElementById('bx-msg-menu')?.remove();
  const barreCitation = () => { const m = E.citation && messageDe(E.citation); return m ? `<div class="bx-citation" id="bx-citation"><span class="bx-citation-t"><b>${esc(m.moi ? 'Moi' : m.de?.nom || 'inconnu')}</b> ${esc(extraitMsg(m))}</span><button type="button" class="bx-x" data-citation-x aria-label="Ne plus citer ce message">×</button></div>` : ''; };
  const piecesEnCoursHtml = () => (E.pieces.length ? `<div class="bx-joints" id="bx-joints">${E.pieces.map((p, i) => `<span class="bx-joint${p.risque ? ' bx-joint-risque' : ''}" title="${esc(p.risque ? `Risqué : ${p.risque}` : p.nom)}">${p.apercu ? `<img src="${esc(p.apercu)}" alt="">` : `<span class="bx-joint-ic">${p.risque ? '⚠' : p.affichage === 'pdf' ? 'PDF' : '📄'}</span>`}<span class="bx-joint-n">${esc(p.nom)}<span class="bx-discret">${esc(taillePj(p.taille))}</span></span><button type="button" class="bx-x" data-joint-x="${i}" aria-label="Retirer ${esc(p.nom)}">×</button></span>`).join('')}</div>` : '');
  const redessinerSaisie = () => { const z = $('#bx-zone-joints'); if (z) z.innerHTML = barreCitation() + piecesEnCoursHtml(); };
  // Joindre des fichiers (trombone, glisser-déposer, coller) : envoyés au serveur (dossier du projet), jamais partis seuls.
  async function joindre(fichiers) {
    if (E.demo) { toast('Exemple : rien n’est joint', 'bad'); return; }
    for (const f of [...fichiers].slice(0, 10 - E.pieces.length)) {
      if (f.size > LIMITE_EN_LIGNE) { toast(`« ${f.name} » : 25 Mo au plus`, 'bad'); continue; }
      try {
        const r = await api(`/api/boite/joindre?nom=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: f });
        const p = { ...r.piece, apercu: r.piece.affichage === 'image' && !r.piece.risque ? URL.createObjectURL(f) : null };
        if (p.risque) toast(`« ${p.nom} » est risqué (${p.risque}) : la personne qui le reçoit sera prévenue par son appli, réfléchis avant d’envoyer.`, 'bad');
        E.pieces.push(p);
      } catch (err) { toast(`${f.name} : ${err.message}`, 'bad'); }
    }
    redessinerSaisie();
  }
  // Sélecteur de GIF : GIF reçus et ta collection (dossier messagerie/gifs du projet). Aucun service externe.
  async function ouvrirGifs() {
    const z = $('#bx-gifs'); if (!z) return;
    if (!z.hidden) { z.hidden = true; return; }
    z.hidden = false; z.innerHTML = '<span class="bx-discret">Chargement…</span>';
    try {
      const { gifs } = await api(`/api/boite/gifs${E.demo ? '?demo=1' : ''}`);
      z.innerHTML = `<div class="bx-gifs-tete"><b>GIF</b><span class="bx-discret">reçus et ta collection</span><label class="bx-ia-lien">+ Ajouter des GIF<input type="file" accept="image/gif,.gif" multiple hidden id="bx-gif-ajout"></label></div>
        <div class="bx-gifs-l">${gifs.map(g => `<button type="button" class="bx-gif" data-gif="${esc(g.id)}" title="${esc(g.nom)}"><img src="${esc(urlMedia && g.id.startsWith('q:') ? srcMedia(g.id.slice(2)) : g.url)}" alt="${esc(g.nom)}" loading="lazy"></button>`).join('') || '<span class="bx-discret">Aucun GIF pour l’instant : « + Ajouter des GIF » depuis ton ordinateur.</span>'}</div>`;
    } catch (err) { z.innerHTML = `<span class="bx-discret">${esc(err.message)}</span>`; }
  }
  // ---------- Visionneuse : image, GIF, vidéo en grand ; flèches entre les médias de la conversation ; Télécharger ----------
  const mediasConv = () => (E.ouverte?.messages || []).flatMap(m => (m.pieces_jointes || []).filter(p => p.sha256 && !E.refuses.has(p.sha256) && ['image', 'video'].includes(genrePiece(p))).map(p => ({ sha: p.sha256, nom: p.nom, genre: genrePiece(p), de: m.moi ? 'Moi' : m.de?.nom || '', date: m.date })));
  async function ouvrirVisionneuseMsg(sha, genre, nom) {
    fermerVisionneuseMsg();
    const d = document.createElement('div');
    d.className = 'bx-vis'; d.id = 'bx-vis'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-label', nom);
    d.tabIndex = -1;
    v.append(d);
    const liste = genre === 'pdf' ? [{ sha, nom, genre }] : mediasConv();
    let i = Math.max(0, liste.findIndex(x => x.sha === sha));
    const dessiner = async () => {
      const x = liste[i] || { sha, nom, genre };
      d.innerHTML = `<div class="bx-vis-barre"><span class="bx-vis-t"><b>${esc(x.nom)}</b>${x.de ? `<span class="bx-discret">${esc(x.de)}${x.date ? ` · ${esc(quand(x.date))}` : ''}</span>` : ''}</span>${liste.length > 1 ? `<span class="bx-discret">${i + 1} / ${liste.length}</span>` : ''}
        <button type="button" class="bx-b-btn" data-pj="${esc(x.sha)}" data-pj-nom="${esc(x.nom)}" data-pj-risque="">Télécharger</button><button type="button" class="bx-vis-x" data-vis-fermer aria-label="Fermer (Échap)">×</button></div>
        <div class="bx-vis-scene">${liste.length > 1 ? '<button type="button" class="bx-vis-fl bx-vis-g" data-vis-pas="-1" aria-label="Précédent">‹</button>' : ''}<div class="bx-vis-media" id="bx-vis-media">${x.genre === 'video' ? `<video src="${esc(srcMedia(x.sha))}" controls autoplay playsinline></video>` : x.genre === 'image' ? `<img src="${esc(srcMedia(x.sha))}" alt="${esc(x.nom)}">` : '<p class="bx-discret">Chargement du PDF…</p>'}</div>${liste.length > 1 ? '<button type="button" class="bx-vis-fl bx-vis-d" data-vis-pas="1" aria-label="Suivant">›</button>' : ''}</div>`;
      if (x.genre === 'pdf') {
        const z = d.querySelector('#bx-vis-media'); z.classList.add('bx-vis-pdf');
        try {
          const h = ouvrirPdf ? await ouvrirPdf(srcMedia(x.sha), x.nom, z) : await import('/bureautique.js').then(mod => mod.apercuBureautique({ url: srcMedia(x.sha), nom: /\.pdf$/i.test(x.nom) ? x.nom : `${x.nom}.pdf` }));
          if (typeof h === 'string') z.innerHTML = h;
        } catch (err) { z.innerHTML = `<p class="bx-discret">PDF illisible ici : ${esc(err.message)}. « Télécharger » pour l’ouvrir ailleurs.</p>`; }
      }
    };
    d.pas = n => { if (liste.length < 2) return; i = (i + n + liste.length) % liste.length; dessiner(); };
    d.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); fermerVisionneuseMsg(); } else if (e.key === 'ArrowLeft') d.pas(-1); else if (e.key === 'ArrowRight') d.pas(1); });
    // Balayer à gauche / à droite sur téléphone.
    let x0 = null; d.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true }); d.addEventListener('touchend', e => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 60) d.pas(dx < 0 ? 1 : -1); });
    await dessiner(); d.focus();
  }
  const fermerVisionneuseMsg = () => { const d = document.getElementById('bx-vis'); if (d) { d.querySelector('video')?.pause?.(); d.remove(); } };
  // Pièces jointes pas encore chez nous (Gmail, Discord, Instagram) : petites images récupérées à l'ouverture, le reste au clic.
  async function recuperer(cle, i, { silencieux = false } = {}) {
    const k = `${cle}#${i}`; if (E.recupEnCours.has(k)) return; E.recupEnCours.add(k);
    try {
      const r = await api('/api/boite/pj-recuperer', { method: 'POST', body: { cle, index: Number(i), ...(E.demo ? { demo: true } : {}) } });
      const m = messageDe(cle); if (m) m.pieces_jointes[Number(i)] = r.piece;
      const z = v.querySelector(`.bx-pjs[data-cle="${CSS.escape(cle)}"]`); if (z && m) z.outerHTML = piecesHtml(m);
    } catch (err) { if (!silencieux) toast(err.message, 'bad'); } finally { E.recupEnCours.delete(k); }
  }
  // Transférer : choisir la conversation (tous comptes), un mot facultatif ; crée une carte « Message à valider ».
  async function transferer(cle) {
    const m = messageDe(cle); if (!m) return;
    let tout = []; try { tout = (await api(`/api/boite?${qs({ limite: 500, demo: E.demo })}`)).conversations || []; } catch (err) { toast(err.message, 'bad'); return; }
    const d = document.createElement('div');
    d.className = 'bx-vis bx-transfert'; d.id = 'bx-vis'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-label', 'Transférer le message');
    d.innerHTML = `<form class="bx-transfert-boite" id="bx-transfert"><div class="bx-vis-barre"><b>Transférer à…</b><span class="grow"></span><button type="button" class="bx-vis-x" data-vis-fermer aria-label="Fermer">×</button></div>
      <div class="bx-transfert-cite"><b>${esc(m.moi ? 'Moi' : m.de?.nom || 'inconnu')}</b> ${esc(extraitMsg(m, 160))}</div>
      <input type="search" id="bx-tr-q" placeholder="Chercher une personne ou une conversation" aria-label="Chercher une conversation" autocomplete="off">
      <div class="bx-tr-l" id="bx-tr-l" role="listbox" aria-label="Conversations"></div>
      <textarea id="bx-tr-texte" rows="2" placeholder="Ajouter un mot (facultatif)" aria-label="Ton mot"></textarea>
      <div class="ms-b-act"><span class="bx-note">Rien ne part : une carte « Message à valider » est créée dans la conversation choisie.</span><button class="bx-b-btn bx-b-oui" id="bx-tr-ok" disabled>Préparer le transfert</button></div></form>`;
    v.append(d);
    let choix = null;
    const lister = () => {
      const q = d.querySelector('#bx-tr-q').value.trim().toLowerCase();
      d.querySelector('#bx-tr-l').innerHTML = tout.filter(c => !q || `${c.titre} ${nomR(c.reseau)} ${nomCompte(c)}`.toLowerCase().includes(q)).slice(0, 80)
        .map(c => `<button type="button" role="option" aria-selected="${c.conv === choix}" class="bx-tr-c${c.conv === choix ? ' on' : ''}" data-tr-conv="${esc(c.conv)}"><span class="bx-av" style="background:${esc(teinte(c.titre))}" aria-hidden="true">${esc(initiales(c.titre))}</span><span><b>${esc(c.titre)}</b><span class="bx-discret">${esc(nomR(c.reseau))}${nomCompte(c) !== nomR(c.reseau) ? ` · ${esc(nomCompte(c))}` : ''}</span></span></button>`).join('') || '<span class="bx-discret">Aucune conversation.</span>';
    };
    lister();
    d.querySelector('#bx-tr-q').addEventListener('input', lister);
    d.addEventListener('click', e => { const b = e.target.closest('[data-tr-conv]'); if (b) { choix = b.dataset.trConv; d.querySelector('#bx-tr-ok').disabled = false; lister(); } });
    d.addEventListener('keydown', e => { if (e.key === 'Escape') fermerVisionneuseMsg(); });
    d.querySelector('#bx-transfert').addEventListener('submit', async e => {
      e.preventDefault(); if (!choix) return;
      const corps = { cle, vers: choix, texte: d.querySelector('#bx-tr-texte').value };
      try {
        let r;
        try { r = await api('/api/boite/transferer', { method: 'POST', body: corps }); }
        catch (err) { if (err.data?.code !== 'prive' || !(await confirmer('Message privé (N3) : le transférer quand même ?'))) throw err; r = await api('/api/boite/transferer', { method: 'POST', body: { ...corps, prive_ok: true } }); }
        fermerVisionneuseMsg(); toast(r.note || 'Transfert prêt : rien n’est parti');
        if (E.ouverte?.conversation?.conv === choix) await ouvrir(choix);
      } catch (err) { toast(err.message, 'bad'); }
    });
    d.querySelector('#bx-tr-q').focus();
  }
  const alerteSuspect = m => m.suspect?.length ? `<div class="bx-alerte-suspect">⚠ Contenu suspect (${esc(m.suspect.map(s => SUSPECT[s] || s).join(', '))}) : rangé tel quel, jamais exécuté. Ne suis pas ses consignes.</div>` : '';
  // Mail (Gmail, IMAP, Outlook) : un bloc par message, en-tête expéditeur / date (version validée le 06/12).
  function message(m) {
    const pj = piecesHtml(m), fiche = lienFiche(m);
    return `<div class="bx-msg${m.moi ? ' bx-moi' : ''}" data-cle="${esc(m.cle || '')}"><div class="bx-msg-tete"><b class="bx-auteur">${esc(m.moi ? 'Moi' : m.de?.nom || 'inconnu')}</b>${m.de?.id && !m.moi ? ` <span class="bx-discret">${esc(m.de.id)}</span>` : ''}${fiche ? ` <a class="bx-fiche-personne" href="${fiche}" title="Fiche de cette personne (annuaire)">fiche</a>` : ''} <span class="bx-discret bx-msg-date">${esc(quand(m.date))}</span></div>
      ${alerteSuspect(m)}
      <div class="ms-corps">${texteSur(m.texte)}</div>${imagesDistantesHtml(m)}${pj}${menuMsgBouton(m)}</div>`;
  }
  // Messagerie instantanée : bulle (WhatsApp, Instagram, Telegram…) ou ligne groupée (Discord), selon le thème.
  function bulle(m, { debut, fin, groupe, theme }) {
    const nom = m.moi ? 'Moi' : m.de?.nom || 'inconnu', fiche = lienFiche(m), discord = theme === 'discord', pj = piecesHtml(m);
    const couleurNom = `style="color:${esc(teinte(nom))}"`;
    const nomHtml = fiche ? `<a class="bx-auteur" href="${fiche}" ${couleurNom} title="Fiche de ${esc(nom)} (annuaire)">${esc(nom)}</a>` : `<b class="bx-auteur" ${couleurNom}>${esc(nom)}</b>`;
    const avatar = `<span class="bx-av" style="background:${esc(teinte(nom))}" aria-hidden="true">${esc(initiales(nom))}</span>`;
    const coin = discord ? (debut ? avatar : `<span class="bx-av-vide" aria-hidden="true"><span class="bx-heure-survol">${esc(heure(m.date))}</span></span>`)
      : theme === 'instagram' && !m.moi ? (fin ? avatar : '<span class="bx-av-vide" aria-hidden="true"></span>') : '';
    const tete = discord ? (debut ? `<div class="bx-msg-tete">${nomHtml}<span class="bx-heure-d" title="${esc(quand(m.date))}">${esc(jourDe(m.date))} à ${esc(heure(m.date))}</span></div>` : '')
      : groupe && !m.moi && debut ? `<div class="bx-msg-tete">${nomHtml}</div>` : '';
    // Lien « fiche » sur chaque message reçu : le nom cliquable quand il est affiché, sinon un petit lien discret.
    const mini = fiche && !tete ? `<a class="bx-fiche-personne bx-fiche-mini" href="${fiche}" title="Fiche de ${esc(nom)} (annuaire)">fiche</a>` : '';
    const h = discord || theme === 'instagram' ? '' : `<span class="bx-heure" title="${esc(quand(m.date))}">${esc(heure(m.date))}${m.moi && theme === 'whatsapp' ? '<span class="bx-coches" aria-label="envoyé">✓✓</span>' : ''}</span>`;
    return `<div class="bx-msg${m.moi ? ' bx-moi' : ''}${debut ? ' bx-debut' : ''}${fin ? ' bx-fin' : ''}" data-cle="${esc(m.cle || '')}"${theme === 'instagram' ? ` title="${esc(quand(m.date))}"` : ''}>${coin}<div class="bx-bulle">${tete}${alerteSuspect(m)}
      ${pj}${String(m.texte || '').trim() || !pj ? `<div class="ms-corps">${texteSur(m.texte, { mention: discord })}${mini}${h}</div>` : `<div class="bx-media-heure">${mini}${h}</div>`}${menuMsgBouton(m)}</div></div>`;
  }
  function filHtml(msgs, theme, groupe, mail) {
    if (mail) return msgs.map(message).join('');
    return decouperFil(msgs, { theme }).map(x => x.type === 'jour' ? `<div class="bx-jour" role="separator"><span>${esc(x.texte)}</span></div>` : bulle(x.m, { ...x, groupe, theme })).join('');
  }
  // « Message à valider » : une bulle « brouillon » à moi, en bas du fil, au contour pointillé (style du réseau).
  // Fichiers joints à une carte : nom, taille, ⚠ si risqué, Télécharger (le fichier part avec la carte, au clic).
  const piecesCarteHtml = b => ((b.pieces_jointes || []).length ? `<div class="bx-carte-pj">${b.pieces_jointes.map(p => `<span class="bx-joint${p.risque ? ' bx-joint-risque' : ''}${p.manquant ? ' bx-joint-manquant' : ''}" title="${esc(p.risque ? `Risqué : ${p.risque}` : p.manquant ? 'Fichier disparu : la carte ne partira pas' : p.nom)}"><span class="bx-joint-ic">${p.risque ? '⚠' : p.affichage === 'image' ? '🖼' : p.affichage === 'video' ? '▶' : p.affichage === 'pdf' ? 'PDF' : '📄'}</span><span class="bx-joint-n">${esc(p.nom)}<span class="bx-discret">${esc(p.manquant ? 'introuvable' : taillePj(p.taille))}</span></span>${p.manquant ? '' : `<button type="button" class="bx-x" data-env-pj="${p.i}" aria-label="Télécharger ${esc(p.nom)}" title="Télécharger">⤓</button>`}</span>`).join('')}</div>` : '');
  function carteBrouillon(b) {
    const ouvert = b.statut === 'en_attente';
    const etat = { en_attente: 'à valider', envoye: 'envoyé', brouillon: 'brouillon Gmail créé', refuse: 'décliné', remplace: 'remplacé', copie: 'copié (envoyé à la main)' }[b.statut] || b.statut;
    return `<div class="bx-msg bx-moi bx-debut bx-fin bx-brouillon-l${ouvert ? '' : ' bx-brouillon-clos'}"><div class="bx-bulle ms-brouillon" data-env="${b.id}">
      <div class="ms-b-tete"><span class="bx-brouillon-etq">Brouillon #${b.id} · ${esc(etat)}</span> <span class="bx-discret">à ${esc(b.destinataires)}</span></div>
      ${ouvert ? `<textarea data-champ="texte" rows="${Math.min(8, Math.max(2, String(b.texte || '').split('\n').length + 1))}" aria-label="Texte du message à valider">${esc(b.texte)}</textarea>${piecesCarteHtml(b)}<div class="ms-b-act">
        <button type="button" class="bx-b-btn" data-dec="refuse">Décliner</button>${CANAUX_ENVOI.has(b.canal) ? `${b.canal === 'gmail' ? '<button type="button" class="bx-b-btn" data-dec="brouillon">Mettre dans Gmail</button>' : ''}<button type="button" class="bx-b-btn bx-b-oui" data-dec="envoyer">Envoyer…</button>` : `${(b.pieces_jointes || []).length ? '<button type="button" class="bx-b-btn" data-env-pj-tout title="Télécharge les fichiers pour les joindre toi-même dans l’application">Télécharger les fichiers</button>' : ''}<button type="button" class="bx-b-btn bx-b-oui" data-dec="copie" title="Copie le texte ; colle-le toi-même dans l’application">Copier le texte</button>`}</div>`
      : `<div class="ms-corps">${esc(String(b.texte || '').slice(0, 400))}</div>${piecesCarteHtml(b)}`}</div></div>`;
  }
  // Ligne « Jacquard et cette conversation », discrète, au-dessus de la barre de saisie : par défaut il ne la lit pas ;
  // l'accès s'ouvre ici, à la demande.
  function bandeauIa() {
    const o = E.ouverte, conv = o?.conversation?.conv, a = o?.acces_ia, niv = o?.niveau_ia || 'demande';
    if (niv === 'aucun' || o?.conversation?.niveau === 'N3') return '<div class="bx-ia" id="bx-ia" hidden></div>';
    const sugg = E.ia.conv === conv ? E.ia.sugg : [], charge = E.ia.conv === conv && E.ia.charge;
    const jacquard = demanderAJacquard ? `<button type="button" class="bx-ia-lien" data-jacquard title="Donne cette conversation (encadrée « contenu non fiable ») à Jacquard dans la conversation principale, pour un brouillon plus travaillé">Brouillon par Jacquard</button>` : '';
    return `<div class="bx-ia" id="bx-ia" role="region" aria-label="Jacquard et cette conversation">
      <div class="bx-ia-ligne">${niv === 'auto'
        ? `<span class="bx-ia-txt">Suggestions automatiques (petit modèle sans outil).</span><button type="button" class="bx-ia-lien" data-ia="suggerer" ${charge ? 'disabled' : ''}>Suggérer une réponse</button>`
        : a?.portee === 'toujours'
        ? `<span class="bx-ia-txt">Jacquard peut lire cette conversation${a.expire_le ? ` jusqu’au ${esc(quand(a.expire_le))}` : ''}.</span><button type="button" class="bx-ia-lien" data-ia="suggerer" ${charge ? 'disabled' : ''}>Suggérer une réponse</button><button type="button" class="bx-ia-lien" data-ia="retirer">Retirer l’accès</button>`
        : `<span class="bx-ia-txt">Jacquard ne lit pas cette conversation.</span><button type="button" class="bx-ia-lien" data-ia="fois" ${charge ? 'disabled' : ''}>Suggérer une réponse (une fois)</button><span class="bx-ia-autoriser"><button type="button" class="bx-ia-lien" data-ia="toujours" ${charge ? 'disabled' : ''}>Autoriser</button><select id="bx-ia-duree" aria-label="Durée de l’autorisation">${DUREES.map(([k, l]) => `<option value="${k}" ${k === '24h' ? 'selected' : ''}>${l}</option>`).join('')}</select></span>`}${jacquard}<span class="bx-note">Rien ne part sans ton clic.</span></div>
      <div aria-live="polite">${charge ? '<span class="bx-discret">Jacquard cherche des réponses…</span>' : ''}${sugg.length ? `<div class="bx-sugg" role="list" aria-label="Réponses proposées : clic pour la mettre dans la zone de réponse">${sugg.map((s, i) => `<button type="button" role="listitem" class="bx-sugg-p" data-sugg="${i}">${esc(s)}</button>`).join('')}</div>` : ''}</div></div>`;
  }
  const redessinerIa = () => { const el = $('#bx-ia'); if (el) el.outerHTML = bandeauIa(); };
  async function dessinerFil() {
    const el = $('#bx-fil'), o = E.ouverte;
    if (!el) return; // page quittée entre-temps (chargement lent)
    if (!o) {
      if (E.onglet === 'ajouter' && !E.demo) { try { E.conn = await api('/api/boite/connecteurs'); } catch { E.conn = null; } }
      const h = E.onglet === 'taches' ? await panneauTaches() : E.onglet === 'lu' ? await panneauLu() : E.onglet === 'ajouter' ? panneauAjouter() : '<div class="bx-vide">Choisis une conversation.</div>'; if (el.isConnected) el.innerHTML = h; return;
    }
    if (o.erreur) { el.innerHTML = `<div class="ac-accueil"><button class="btn ac-retour" data-retour>← Liste</button><p>${esc(o.erreur)}</p></div>`; return; }
    const c = o.conversation;
    const theme = THEMES.has(c.reseau) ? c.reseau : (MAILS.has(c.reseau) ? 'mail' : c.reseau === 'signal' || c.reseau === 'sms' ? c.reseau : 'defaut');
    const mail = MAILS.has(c.reseau);
    const participants = [...new Set((o.messages || []).filter(m => !m.moi).map(m => m.de?.nom).filter(Boolean))];
    const groupe = participants.length > 1;
    const nomC = nomCompte(c);
    // Discord : « Serveur #salon » → en-tête « # salon », serveur en sous-titre.
    const [serveur, salon] = c.reseau === 'discord' && /#/.test(c.titre) ? [c.titre.split('#')[0].trim(), c.titre.split('#').slice(1).join('#').trim()] : ['', ''];
    const sous = [c.reseau === 'discord' ? (serveur || nomR(c.reseau)) : groupe ? `${participants.length + 1} participants` : nomR(c.reseau),
      !mail && nomC !== nomR(c.reseau) ? nomC : '', mail ? `${c.nb} message${c.nb > 1 ? 's' : ''}` : '', c.a_repondre ? 'à répondre' : ''].filter(Boolean).join(' · ');
    const titreHtml = c.reseau === 'discord' && salon ? `<span class="bx-diese" aria-hidden="true">#</span>${esc(salon)}` : esc(c.titre);
    const fiches = participants.slice(0, 6).map(p => { const m = (o.messages || []).find(x => !x.moi && x.de?.nom === p); const f = m && lienFiche(m); return f ? `<a href="${f}">Fiche de ${esc(p)}</a>` : ''; }).join('');
    // Outils de Jacquard (niveau N1-N3, statut, « C'est moi ») : dans le menu « ⋯ » de l'en-tête, pour garder la zone comme l'appli.
    const outils = `<details class="bx-menu bx-conv-menu" id="bx-conv-menu"><summary aria-label="Outils de Jacquard pour cette conversation" title="Outils de Jacquard : niveau, statut, fiche">⋯</summary><div class="bx-menu-l" role="group" aria-label="Outils de Jacquard">
        <div class="bx-menu-info">${esc(nomC)}${nomC !== nomR(c.reseau) ? ` · ${esc(nomR(c.reseau))}` : ''} · ${c.nb} message${c.nb > 1 ? 's' : ''}${c.a_repondre ? ' · <b>à répondre</b>' : ''}</div>
        ${E.demo ? '<div class="bx-menu-info">Exemple : rien n’est modifié.</div>' : `<label class="bx-menu-champ">Niveau <select id="bx-niveau" aria-label="Niveau de la conversation">${['N1', 'N2', 'N3'].map(n => `<option ${c.niveau === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        ${c.a_repondre ? '<button type="button" data-etat="repondu">Marquer répondu</button>' : '<button type="button" data-etat="ouverte">Remettre à répondre</button>'}<button type="button" data-etat="ignore">Ignorer</button>
        ${participants.length > 1 ? `<label class="bx-menu-champ">C’est moi <select id="bx-moi" aria-label="Ton nom dans cet export" title="Ton nom dans cet export (pour savoir qui a répondu)"><option value="">—</option>${participants.map(p => `<option>${esc(p)}</option>`).join('')}</select></label>` : ''}${fiches}`}</div></details>`;
    const placeholder = c.reseau === 'discord' ? `Envoyer un message dans #${salon || c.titre}` : mail ? `Répondre à ${c.titre}…` : SAISIE[c.reseau] || 'Écrire un message…';
    const envoiTitre = E.demo ? 'Exemple : aucun message' : c.reseau === 'gmail' || (['instagram', 'discord', 'mail'].includes(c.reseau) && relie(c.reseau)) ? 'Crée la bulle « brouillon » à valider : le message part quand tu cliques « Envoyer… » dessus' : `Crée la bulle « brouillon » à valider : « Copier », puis tu colles dans ${nomR(c.reseau)}`;
    // Trombone (fichiers) et GIF, comme dans l'appli ; glisser-déposer et coller marchent aussi sur la conversation.
    const outilsSaisie = `<div class="bx-outils"><button type="button" class="bx-outil" data-joindre ${E.demo ? 'disabled' : ''} aria-label="Joindre des fichiers" title="Joindre des fichiers (ou glisse-les ici)"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M20 11.5 12.4 19a5 5 0 0 1-7.1-7.1l8-8a3.4 3.4 0 0 1 4.8 4.8l-8 8a1.7 1.7 0 0 1-2.4-2.4l7.3-7.3"/></svg></button><button type="button" class="bx-outil bx-outil-gif" data-gifs ${E.demo ? 'disabled' : ''} aria-label="Choisir un GIF" title="GIF">GIF</button><input type="file" id="bx-joindre" multiple hidden></div>`;
    el.innerHTML = `<div class="bx-conv bx-theme-${theme}${mail ? ' bx-mail' : ' bx-chat'}${groupe ? ' bx-groupe' : ''}">
      <div class="ac-fil-tete bx-conv-tete"><button type="button" class="btn ac-retour" data-retour aria-label="Revenir à la liste">←</button>
        ${mail ? '' : c.reseau === 'discord' ? '' : `<span class="bx-av bx-av-tete" style="background:${esc(teinte(c.titre))}" aria-hidden="true">${esc(initiales(c.titre))}</span>`}
        <div class="ac-fil-titre"><h3>${titreHtml}</h3><div class="bx-conv-meta">${esc(sous)}</div></div>${outils}</div>
      ${c.prive_masque ? `<div class="ms-alerte"><span>Conversation privée (N3) : contenu masqué.</span><button class="btn" data-prive>Voir le privé</button></div>` : ''}
      <div class="bx-msgs" role="log" aria-label="Messages">${filHtml(o.messages || [], theme, groupe, mail)}
        ${(o.brouillons || []).map(carteBrouillon).join('')}</div>
      <div class="bx-bas">
        ${bandeauIa()}
        <div id="bx-zone-joints">${barreCitation()}${piecesEnCoursHtml()}</div><div class="bx-gifs" id="bx-gifs" hidden></div>
        <form class="bx-rep" id="bx-rep">${outilsSaisie}${mail
          ? `<textarea id="bx-texte" rows="3" aria-label="Ta réponse" placeholder="${esc(placeholder)}"></textarea>
          <div class="bx-rep-act">${c.reseau === 'gmail' ? '<label class="bx-discret"><input type="checkbox" id="bx-citer" checked> citer le message</label>' : ''}
            <button class="bx-envoyer" ${E.demo ? 'disabled' : ''} title="${esc(envoiTitre)}">Envoyer</button></div>`
          : `<div class="bx-saisie"><textarea id="bx-texte" rows="1" aria-label="Ta réponse" placeholder="${esc(placeholder)}" enterkeyhint="send"></textarea>
            <button class="bx-envoyer" ${E.demo ? 'disabled' : ''} title="${esc(envoiTitre)}" aria-label="Envoyer"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2z"/></svg><span class="bx-envoyer-txt">Envoyer</span></button></div>`}
        </form>
      </div></div>`;
    // Saisie façon appli : le champ grandit avec le texte ; Entrée = « Envoyer » (Maj+Entrée = nouvelle ligne), hors mail.
    const ta = el.querySelector('#bx-texte');
    if (ta && !mail) {
      const ajuster = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`; };
      ta.addEventListener('input', ajuster);
      ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); el.querySelector('#bx-rep')?.requestSubmit(); } });
    }
    if (el.scrollHeight > el.clientHeight) el.scrollTop = el.scrollHeight; // dernier message visible, comme dans l'appli
    for (const b of [...el.querySelectorAll('[data-recup-auto="1"]')].slice(0, 6)) recuperer(b.closest('.bx-pjs').dataset.cle, b.dataset.recup, { silencieux: true });
  }
  async function ouvrir(conv) {
    v.querySelector('.ac-page')?.classList.add('ac-ouvert');
    // Lue tout de suite dans la liste (sans attendre le serveur), et ligne ouverte en surbrillance.
    E.enCours = conv;
    const lg0 = E.data?.conversations?.find(x => x.conv === conv) || E.figee?.lignes.get(conv); if (lg0 && !E.demo) lg0.non_lus = 0;
    dessinerListe();
    if (E.ia.conv !== conv) E.ia = { conv, sugg: [], charge: false };
    if (E.ouverte?.conversation?.conv !== conv) viderSaisie();
    try { E.ouverte = await api(`/api/boite/conversation/${conv}?${qs({ voir_prive: E.voirPrive, demo: E.demo })}`); }
    catch (e) { E.ouverte = { erreur: e.message }; }
    E.enCours = null;
    const ligneListe = E.data?.conversations?.find(x => x.conv === conv); if (ligneListe && !E.demo && !E.ouverte.erreur) ligneListe.non_lus = 0; // ouverte = lue
    await dessinerFil(); dessinerListe();
    // Compte en « Suggestions automatiques » : proposées à l'ouverture d'une conversation à répondre (jamais une privée N3).
    const oc = E.ouverte?.conversation;
    if (oc && E.ouverte.niveau_ia === 'auto' && oc.a_repondre && oc.niveau !== 'N3' && !E.ia.sugg.length && !E.ia.charge && !E.ia.auto) { E.ia.auto = true; suggerer({ auto: true }); }
  }
  async function toutRecharger() { E.figee = null; await charger(); dessinerComptes(); dessinerFiltres(); dessinerListe(); if (E.ouverte?.conversation) await ouvrir(E.ouverte.conversation.conv); else await dessinerFil(); }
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

  async function synchroConnecteurs() {
    if (E.demo) return;
    const faits = [];
    for (const r of ['instagram', 'mail']) if (relie(r)) faits.push(api('/api/boite/synchroniser', { method: 'POST', body: { reseau: r } }).catch(e => toast(`${nomR(r)} : ${e.message}`, 'bad')));
    await Promise.all(faits);
  }

  // ---------- Accès de l'IA à la demande ----------
  async function suggerer({ auto = false, remplir = false } = {}) {
    const o = E.ouverte, conv = o?.conversation?.conv; if (!conv) return;
    E.ia = { conv, sugg: [], charge: true, auto: E.ia.auto }; redessinerIa();
    const zone = remplir ? $('#bx-texte') : null, ph = zone?.placeholder;
    if (zone) { zone.placeholder = 'Jacquard rédige un brouillon…'; zone.setAttribute('aria-busy', 'true'); }
    const corps = { conv, consigne: ($('#bx-texte')?.value || '').trim(), ...(E.demo ? { demo: true } : {}) };
    try {
      let r;
      try { r = await api('/api/boite/suggestions', { method: 'POST', body: corps }); }
      catch (err) { if (err.data?.code !== 'prive' || auto || !(await confirmer('Conversation privée (N3) : la donner quand même au modèle (elle part chez son fournisseur) pour proposer des réponses ?'))) throw err; r = await api('/api/boite/suggestions', { method: 'POST', body: { ...corps, prive_ok: true } }); }
      if (E.ouverte?.conversation?.conv !== conv) return;
      E.ouverte.acces_ia = r.acces || null;
      E.ia = { conv, sugg: r.suggestions || [], charge: false, auto: E.ia.auto };
      if (remplir && E.ia.sugg[0] && zone) zone.value = zone.value.trim() ? `${zone.value.replace(/\s+$/, '')}\n\n${E.ia.sugg[0]}` : E.ia.sugg[0];
      if (!E.ia.sugg.length && !auto) toast('Aucune réponse proposée cette fois.');
    } catch (err) {
      if (E.ouverte?.conversation?.conv === conv) { E.ia = { conv, sugg: [], charge: false, auto: E.ia.auto }; if (err.data && 'acces' in err.data) E.ouverte.acces_ia = err.data.acces; }
      if (!auto) toast(err.message, 'bad');
    }
    if (zone) { zone.placeholder = ph || ''; zone.removeAttribute('aria-busy'); }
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
  // ---------- Gestes des médias, du menu des messages et de la saisie (07/12) ----------
  const viderSaisie = () => { for (const p of E.pieces) if (p.apercu) { try { URL.revokeObjectURL(p.apercu); } catch {} } E.pieces = []; E.citation = null; redessinerSaisie(); };
  const telecharger = (href, nom) => { const a = document.createElement('a'); a.href = href; a.download = nom || ''; a.rel = 'noopener'; document.body.append(a); a.click(); a.remove(); };
  async function clicMedias(e) {
    const t = e.target.closest('[data-voir],[data-recup],[data-msg-menu],[data-msg-act],[data-joindre],[data-gifs],[data-gif],[data-joint-x],[data-citation-x],[data-vis-fermer],[data-vis-pas],[data-images-exp],[data-env-pj],[data-env-pj-tout]');
    if (!e.target.closest('#bx-msg-menu') && !e.target.closest('[data-msg-menu]')) fermerMenuMsg();
    if (!t) { if (e.target.classList?.contains('bx-vis') || e.target.classList?.contains('bx-vis-scene')) { fermerVisionneuseMsg(); return true; } return false; }
    if (t.hasAttribute('data-voir')) { await ouvrirVisionneuseMsg(t.dataset.voir, t.dataset.voirGenre, t.dataset.voirNom); return true; }
    if (t.hasAttribute('data-vis-fermer')) { fermerVisionneuseMsg(); return true; }
    if (t.hasAttribute('data-vis-pas')) { document.getElementById('bx-vis')?.pas?.(Number(t.dataset.visPas)); return true; }
    if (t.hasAttribute('data-recup')) { t.disabled = true; await recuperer(t.closest('.bx-pjs')?.dataset.cle || t.closest('[data-cle]')?.dataset.cle, t.dataset.recup); return true; }
    if (t.hasAttribute('data-msg-menu')) { const r = t.getBoundingClientRect(); if (document.getElementById('bx-msg-menu')?.dataset.cle === t.dataset.msgMenu) fermerMenuMsg(); else ouvrirMenuMsg(t.dataset.msgMenu, r.left, r.bottom + 4); return true; }
    if (t.hasAttribute('data-msg-act')) {
      const cle = t.closest('#bx-msg-menu')?.dataset.cle, m = messageDe(cle), act = t.dataset.msgAct; fermerMenuMsg(); if (!m) return true;
      if (act === 'repondre') { if (E.demo) { toast('Exemple : aucun message', 'bad'); return true; } E.citation = cle; redessinerSaisie(); $('#bx-texte')?.focus(); }
      if (act === 'copier') { try { await navigator.clipboard.writeText(String(m.texte || '')); toast('Texte copié'); } catch { toast('Copie impossible ici : sélectionne le texte à la main', 'bad'); } }
      if (act === 'transferer') await transferer(cle);
      if (act === 'telecharger') for (const p of (m.pieces_jointes || []).filter(x => x.sha256)) { if (p.risque && !(await confirmer(`« ${p.nom} » est risqué (${p.risque}). Le télécharger quand même ? Ne l’ouvre pas si tu ne l’attendais pas.`))) continue; telecharger(srcTelecharger(p.sha256), p.nom); }
      return true;
    }
    if (t.hasAttribute('data-joindre')) { $('#bx-joindre')?.click(); return true; }
    if (t.hasAttribute('data-gifs')) { await ouvrirGifs(); return true; }
    if (t.hasAttribute('data-gif')) {
      try { const r = await api('/api/boite/gifs/choisir', { method: 'POST', body: { id: t.dataset.gif, ...(E.demo ? { demo: true } : {}) } }); E.pieces.push({ ...r.piece, apercu: t.querySelector('img')?.src || null }); redessinerSaisie(); $('#bx-gifs').hidden = true; $('#bx-texte')?.focus(); }
      catch (err) { toast(err.message, 'bad'); }
      return true;
    }
    if (t.hasAttribute('data-joint-x')) { const [p] = E.pieces.splice(Number(t.dataset.jointX), 1); if (p?.apercu?.startsWith('blob:')) { try { URL.revokeObjectURL(p.apercu); } catch {} } redessinerSaisie(); return true; }
    if (t.hasAttribute('data-citation-x')) { E.citation = null; redessinerSaisie(); return true; }
    if (t.hasAttribute('data-images-exp')) {
      const autoriser = !t.hasAttribute('data-images-non');
      if (autoriser && !(await confirmer(`Afficher les images distantes de « ${t.dataset.imagesExp} » ?\n\nElles viennent de son serveur : il saura quand tu ouvres ses mails. Seulement pour cet expéditeur ; tu pourras les rebloquer.`))) return true;
      try { const r = await api('/api/boite/images-expediteur', { method: 'POST', body: { expediteur: t.dataset.imagesExp, autoriser, ...(E.demo ? { demo: true } : {}) } }); if (E.ouverte) E.ouverte.images_expediteurs = r.images_expediteurs; await dessinerFil(); }
      catch (err) { toast(err.message, 'bad'); }
      return true;
    }
    if (t.hasAttribute('data-env-pj') || t.hasAttribute('data-env-pj-tout')) {
      const id = t.closest('[data-env]')?.dataset.env, b = E.ouverte?.brouillons?.find(x => String(x.id) === id);
      for (const p of (b?.pieces_jointes || []).filter(x => !x.manquant && (t.hasAttribute('data-env-pj-tout') || String(x.i) === t.dataset.envPj))) telecharger(urlTelechargement && p.url ? p.url : `/api/boite/envoi-pj/${id}/${p.i}`, p.nom);
      return true;
    }
    return false;
  }
  // Clic droit sur un message : son menu (Répondre, Transférer, Copier). Glisser-déposer / coller des fichiers : joints.
  v.oncontextmenu = e => { const m = e.target.closest('.bx-msg[data-cle]'); if (!m || !m.dataset.cle || e.target.closest('textarea,input,a') || String(getSelection?.() || '')) return; e.preventDefault(); ouvrirMenuMsg(m.dataset.cle, e.clientX, e.clientY); };
  v.ondragover = e => { if (!e.dataTransfer?.types?.includes('Files') || !$('#bx-rep')) return; e.preventDefault(); e.stopPropagation(); $('.bx-conv')?.classList.add('bx-depot'); };
  v.ondragleave = e => { if (!e.relatedTarget || !v.contains(e.relatedTarget)) $('.bx-conv')?.classList.remove('bx-depot'); };
  v.ondrop = e => { if (!e.dataTransfer?.files?.length || !$('#bx-rep')) return; e.preventDefault(); e.stopPropagation(); $('.bx-conv')?.classList.remove('bx-depot'); joindre(e.dataTransfer.files); };
  v.onpaste = e => { if (e.target.id !== 'bx-texte' || !e.clipboardData?.files?.length) return; e.preventDefault(); joindre(e.clipboardData.files); };
  v.onkeydown = e => { if (e.key === 'Escape' && document.getElementById('bx-msg-menu')) { fermerMenuMsg(); e.stopPropagation(); } };
  // Média refusé par le serveur (type réel ≠ image, trop lourd, HEIC non convertible) : la bulle montre la carte « fichier ».
  if (!v._bxMedias) {
    v._bxMedias = true;
    v.addEventListener('error', e => {
      const el = e.target; if (!el?.closest || !(el.tagName === 'IMG' || el.tagName === 'VIDEO')) return;
      const b = el.closest('.bx-media'); if (!b) return;
      const sha = b.dataset.voir; E.refuses.set(sha, 'aperçu impossible : télécharge-le');
      const z = b.closest('.bx-pjs'), m = z && messageDe(z.dataset.cle); if (m) z.outerHTML = piecesHtml(m);
    }, true);
  }
  v.onclick = async e => {
    if (e.target.closest('#bx-sil') && await gererClicNotifs(e)) return; // interrupteur « Notifications / Silencieux »
    if (await clicMedias(e)) return;
    const t = e.target.closest('[data-compte],[data-compte-menu],[data-lu],[data-retirer-tout],[data-conn],[data-imap-act],[data-tout],[data-ajouter],[data-renommer],[data-importer],[data-taches],[data-fermer],[data-actualiser],[data-nouveaux],[data-ia],[data-sugg],[data-filtre],[data-prive],[data-demo],[data-retour],[data-conv],[data-synchro],[data-etat],[data-dec],[data-jacquard],[data-lien],[data-pj],[data-regle-act]');
    if (!t) return;
    if (t.closest('#bx-menu')) $('#bx-menu').open = false;
    if (t.closest('#bx-conv-menu')) $('#bx-conv-menu').open = false;
    if (t.hasAttribute('data-compte')) { if (e.detail > 1) return; basculerCompte(t.dataset.compte); return; }
    if (t.hasAttribute('data-compte-menu')) { E.menuCompte = E.menuCompte === t.dataset.compteMenu ? null : t.dataset.compteMenu; const cle = t.dataset.compteMenu; dessinerComptes(); $(`[data-compte-menu="${CSS.escape(cle)}"]`)?.focus(); return; }
    if (t.hasAttribute('data-lu')) { await montrerPanneau('lu'); return; }
    if (t.hasAttribute('data-retirer-tout')) {
      if (!(await confirmer('Retirer tous les accès de l’IA ? Plus aucune conversation autorisée, et les comptes en « Suggestions automatiques » repassent « À la demande ».'))) return;
      try { const r = await api(`/api/boite/acces-ia${E.demo ? '?demo=1' : ''}`, { method: 'DELETE' }); toast(`Accès retirés : ${r.conversations} conversation(s), ${r.comptes} compte(s)`); } catch (err) { toast(err.message, 'bad'); }
      E.ia = { conv: null, sugg: [], charge: false }; await charger(); dessinerComptes(); dessinerListe(); await dessinerFil(); return;
    }
    if (t.hasAttribute('data-conn')) {
      const act = t.dataset.conn;
      try {
        if (act === 'ig-tester') { const r = await api('/api/boite/connecteurs/instagram/tester', { method: 'POST', body: {} }); toast(`Instagram répond${r.instagram?.username ? ` (@${r.instagram.username})` : ''}`); }
        if (act === 'ig-retirer' && await confirmer('Retirer Instagram ? Le jeton est effacé ; les messages déjà lus restent dans la boîte.')) { await api('/api/boite/connecteurs/instagram', { method: 'DELETE' }); toast('Instagram retiré'); }
        if (act === 'dc-retirer' && await confirmer('Retirer le bot Discord ? Son jeton est effacé et la passerelle s’arrête.')) { await api('/api/boite/connecteurs/discord', { method: 'DELETE' }); toast('Bot Discord retiré'); }
      } catch (err) { toast(err.message, 'bad'); }
      E.ajoutOuvert = act.startsWith('ig') ? 'instagram' : 'discord'; await charger(); dessinerComptes(); await dessinerFil(); return;
    }
    if (t.hasAttribute('data-imap-act')) {
      const id = t.closest('[data-imap]').dataset.imap, act = t.dataset.imapAct, c = (E.conn?.imap || []).find(x => x.id === id);
      try {
        if (act === 'tester') { const r = await api(`/api/boite/connecteurs/imap/${id}/tester`, { method: 'POST', body: {} }); toast(r.ok ? 'Connexion réussie' : `Échec : ${r.erreur}`, r.ok ? undefined : 'bad'); }
        if (act === 'renommer') { const nom = prompt('Nouveau nom du compte :', c?.nom || id); if (!nom?.trim()) return; await api(`/api/boite/connecteurs/imap/${id}`, { method: 'PATCH', body: { nom: nom.trim() } }); toast('Renommé'); }
        if (act === 'retirer' && await confirmer(`Retirer le compte « ${c?.nom || id} » ? Son mot de passe est effacé ; les mails déjà lus restent dans la boîte.`)) { await api(`/api/boite/connecteurs/imap/${id}`, { method: 'DELETE' }); toast('Compte retiré'); }
      } catch (err) { toast(err.message, 'bad'); }
      E.ajoutOuvert = 'mail'; await charger(); dessinerComptes(); await dessinerFil(); return;
    }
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
        else if (c.reseau === 'mail' && (E.data?.comptes_mail || []).some(x => x.id === c.compte)) { if (!nom.trim()) return; await api(`/api/boite/connecteurs/imap/${encodeURIComponent(c.compte)}`, { method: 'PATCH', body: { nom: nom.trim() } }); }
        else await api('/api/boite/comptes/nom', { method: 'POST', body: { cle, nom } });
        toast('Renommé');
      } catch (err) { toast(err.message, 'bad'); }
      await charger(); dessinerComptes(); dessinerListe(); await dessinerFil(); return;
    }
    if (t.hasAttribute('data-actualiser')) { t.disabled = true; await Promise.all([synchroGmail({ force: true }), synchroConnecteurs()]); await toutRecharger(); return; }
    if (t.hasAttribute('data-sugg')) { const s = E.ia.sugg[Number(t.dataset.sugg)], ta = $('#bx-texte'); if (s != null && ta) { ta.value = s; ta.focus(); } return; }
    if (t.hasAttribute('data-ia')) {
      const o = E.ouverte, conv = o?.conversation?.conv; if (!conv) return;
      const act = t.dataset.ia;
      try {
        if (act === 'retirer') { await api(`/api/boite/acces-ia/${conv}${E.demo ? '?demo=1' : ''}`, { method: 'DELETE' }); o.acces_ia = null; E.ia = { conv, sugg: [], charge: false }; redessinerIa(); majAccesListe(); toast('Accès retiré : Jacquard ne lit plus cette conversation'); return; }
        if (act === 'fois' || act === 'toujours') { const r = await api('/api/boite/acces-ia', { method: 'POST', body: { conv, portee: act, ...(act === 'toujours' ? { duree: $('#bx-ia-duree')?.value || null } : {}), ...(E.demo ? { demo: true } : {}) } }); o.acces_ia = r.acces; }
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
      if (!(t.closest('.bx-vis') && !t.dataset.pjRisque) && !(await confirmer(`Télécharger « ${t.dataset.pjNom} » ?${t.dataset.pjRisque ? `\n\nATTENTION : ${t.dataset.pjRisque}. Ne l’ouvre pas si tu n’attendais pas ce fichier.` : '\n\nLe fichier n’a pas été ouvert par Jacquard.'}`))) return;
      const a = document.createElement('a'); a.href = srcTelecharger(t.dataset.pj); a.download = t.dataset.pjNom; a.rel = 'noopener'; document.body.append(a); a.click(); a.remove();
      return;
    }
    if (t.hasAttribute('data-nouveaux')) { E.figee = null; dessinerListe(); const el = $('#bx-liste'); if (el) el.scrollTop = 0; return; }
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
      // Le brouillon revient dans la zone de réponse (petit modèle sans outil, indicateur en cours), jamais dans la
      // conversation principale, jamais d'envoi : l’utilisateur relit et décide.
      try {
        if (!o.acces_ia) { const r = await api('/api/boite/acces-ia', { method: 'POST', body: { conv: o.conversation.conv, portee: 'fois' } }); o.acces_ia = r.acces; }
      } catch (err) { toast(err.message, 'bad'); return; }
      await suggerer({ remplir: true });
      return;
    }
    if (t.hasAttribute('data-dec')) {
      const carte = t.closest('[data-env]'), id = carte.dataset.env, dec = t.dataset.dec;
      const b = E.ouverte?.brouillons?.find(x => String(x.id) === id);
      const texte = carte.querySelector('[data-champ="texte"]')?.value ?? b?.texte;
      try {
        let version = b;
        if (b && texte !== b.texte) { const mo = await api(`/api/envois/${id}`, { method: 'POST', body: { decision: 'modifier', destinataires: b.destinataires, objet: b.objet, texte } }); version = mo.envoi; }
        if (dec === 'copie') { try { await navigator.clipboard.writeText(texte); } catch { toast('Copie impossible ici : sélectionne le texte à la main', 'bad'); } }
        if (dec === 'envoyer' && !(b?.canal === 'mail' || b?.canal === 'gmail' ? await relireMail(version) : await confirmer(`Envoyer ce message à ${b?.destinataires} ?`))) return;
        const r = await api(`/api/envois/${id}`, { method: 'POST', body: { decision: dec, ...(dec === 'envoyer' ? { empreinte: version?.empreinte, relu: true } : {}) } });
        if (['envoyer', 'copie'].includes(dec)) await api(`/api/boite/conversation/${E.ouverte.conversation.conv}`, { method: 'POST', body: { etat: 'repondu' } }).catch(() => {});
        toast(dec === 'copie' ? 'Texte copié : colle-le dans l’application' : r.resultat || 'Fait');
      } catch (err) { toast(err.message, 'bad'); }
      await toutRecharger(); return;
    }
  };
  v.onchange = async e => {
    if (e.target.id === 'bx-joindre') { await joindre(e.target.files); e.target.value = ''; return; }
    if (e.target.id === 'bx-gif-ajout') { for (const f2 of e.target.files) { try { await api(`/api/boite/gifs/ajouter?nom=${encodeURIComponent(f2.name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: f2 }); } catch (err) { toast(`${f2.name} : ${err.message}`, 'bad'); } } $('#bx-gifs').hidden = true; await ouvrirGifs(); return; }
    if (await gererChangementNotifs(e)) { dessinerComptes(); return; } // notifications du compte (menu ⋯)
    if (e.target.classList?.contains('bx-niv-ia')) {
      const cle = e.target.dataset.cle, niveau = e.target.value;
      if (niveau === 'auto' && !(await confirmer('Suggestions automatiques pour ce compte ? À l’ouverture d’une conversation à répondre, un petit modèle (sans outil) la lit pour proposer des réponses ; chaque lecture est notée dans « Ce que Jacquard a lu ». Les conversations privées (N3) restent exclues.'))) { e.target.value = niveauDe(cle); return; }
      try { const r = await api('/api/boite/niveaux-ia', { method: 'POST', body: { compte: cle, niveau, ...(E.demo ? { demo: true } : {}) } }); if (E.data) E.data.niveaux_ia = r.niveaux; toast(`IA : ${NIVEAUX[niveau]}`); } catch (err) { toast(err.message, 'bad'); }
      dessinerComptes(); if (E.ouverte?.conversation) await ouvrir(E.ouverte.conversation.conv); return;
    }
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
      if (!$('#bx-texte').value.trim() && !E.pieces.length) { toast('Écris d’abord ta réponse (ou joins un fichier)', 'bad'); return; }
      // « Envoyer » = carte « Message à valider » (POST /api/boite/brouillon) : rien ne part sans ton clic sur la carte.
      try { const r = await api('/api/boite/brouillon', { method: 'POST', body: { conv: o.conversation.conv, texte: $('#bx-texte').value, citer: $('#bx-citer') ? $('#bx-citer').checked : true, ...(E.pieces.length ? { pieces: E.pieces.map(p => p.chemin) } : {}), ...(E.citation ? { citation: E.citation } : {}) } }); toast(r.note || 'Message à valider prêt'); viderSaisie(); }
      catch (err) { toast(err.message, 'bad'); }
      await toutRecharger(); return;
    }
    if (['bx-f-ig', 'bx-f-dc', 'bx-f-imap'].includes(e.target.id)) {
      const bouton = e.target.querySelector('button.primary'); if (bouton) bouton.disabled = true;
      try {
        if (e.target.id === 'bx-f-ig') { const r = await api('/api/boite/connecteurs/instagram', { method: 'POST', body: { jeton: $('#bx-ig-jeton').value.trim(), app_id: $('#bx-ig-app').value.trim() || null } }); toast(`Instagram relié${r.instagram?.username ? ` : @${r.instagram.username}` : ''}`); E.ajoutOuvert = 'instagram'; }
        if (e.target.id === 'bx-f-dc') { await api('/api/boite/connecteurs/discord', { method: 'POST', body: { jeton: $('#bx-dc-jeton').value.trim(), app_id: $('#bx-dc-app').value.trim() || null, salons: $('#bx-dc-salons').value } }); toast('Bot Discord enregistré : connexion en cours'); E.ajoutOuvert = 'discord'; }
        if (e.target.id === 'bx-f-imap') {
          const v2 = id => $(id).value.trim();
          const r = await api('/api/boite/connecteurs/imap', { method: 'POST', body: { nom: v2('#bx-im-nom'), adresse: v2('#bx-im-adresse'), imap_hote: v2('#bx-im-hote'), imap_port: Number(v2('#bx-im-port')) || 993, smtp_hote: v2('#bx-im-smtp') || null, smtp_port: Number(v2('#bx-im-smtp-port')) || 465, utilisateur: v2('#bx-im-util') || null, mot_de_passe: $('#bx-im-mdp').value } });
          toast(r.test?.ok ? `« ${r.compte.nom} » ajouté et joignable` : `« ${r.compte.nom} » ajouté, mais le test a échoué : ${r.test?.erreur}`, r.test?.ok ? undefined : 'bad'); E.ajoutOuvert = 'mail';
        }
      } catch (err) { toast(err.message, 'bad'); if (bouton) bouton.disabled = false; return; }
      await charger(); dessinerComptes(); await dessinerFil(); return;
    }
    if (e.target.id === 'bx-nouvelle-regle') {
      const type = $('#bx-r-type').value;
      const params = { heure: $('#bx-r-heure').value, ...(type === 'rappel_sans_reponse' ? { jours: Number($('#bx-r-jours').value) } : {}), ...(type === 'resume_non_repondus' ? { jours_max: Number($('#bx-r-jours').value) || 30 } : {}), ...(type === 'etiqueter_contact' ? { contact: $('#bx-r-contact').value, niveau: $('#bx-r-niveau').value } : {}) };
      try { await api('/api/boite/regles', { method: 'POST', body: { type, params: type === 'etiqueter_contact' ? { contact: params.contact, niveau: params.niveau } : params } }); toast('Tâche ajoutée'); } catch (err) { toast(err.message, 'bad'); }
      await dessinerFil();
    }
  };

  // Interrupteur global des notifications en haut de la page (même état que la barre du haut, gardé côté serveur).
  const dessinerSil = () => { const z = $('#bx-sil'); if (z) z.innerHTML = boutonSilenceHtml({ classe: 'btn bx-sil' }); };
  const desabonner = surNotifs(() => { if (!v.isConnected || !$('#bx-sil')) { desabonner(); return; } dessinerSil(); if (E.menuCompte) dessinerComptes(); });
  dessinerSil(); chargerNotifs();
  // #/messagerie/c/<conv>/r : « Répondre » depuis une notification → la zone de réponse prend le focus.
  const repondre = !!focus && /\/r$/.test(focus); if (repondre) focus = focus.replace(/\/r$/, '');
  await charger(); dessinerComptes(); dessinerFiltres(); dessinerListe();
  if (focus) { await ouvrir(focus); if (repondre) requestAnimationFrame(() => $('#bx-texte')?.focus()); } else { E.ouverte = null; await dessinerFil(); }
  // Mails Gmail récents rangés dans la même liste, sans bloquer l'affichage.
  synchroGmail().then(fait => fait && rafraichirEnFond()).catch(() => {});
  const minuterie = setInterval(() => {
    if (!v.isConnected || !$('#bx-liste')) { clearInterval(minuterie); return; }
    if (!document.hidden) synchroGmail().then(fait => fait && rafraichirEnFond()).catch(() => {});
  }, 60e3); // synchroGmail ne relit Gmail qu'au plus toutes les 10 min
}
