import { relireMail } from './relire-mail.js';
import { installerSeparations } from '/separations-espace.js';
// Jacquard — interface. Navigation : Jacquard → projets → sous-projets → fils. Tout se met à jour en direct.
import { ICONS, icons, ic } from './icones.js';
import { lecturesLocales, autoriserHorsLigne, retirerHorsLigne, CLE_COMPTE_LOCAL } from './lectures-locales.js';
import { architectureFilHtml } from './architecture-fil.js';
import { installerTerminalFil, synchroniserTerminalFil } from '/terminal-fil.js';
import { installerCommandesPC, decorerCommandes, surEvCommande } from '/commandes-pc.js';
import { installerClassement, retourSkillHtml, noteSkillHtml, trierParNote, remplirClassements } from '/classement.js';
import { installerEnCours, rendreEnCours, surEvEnCours } from '/en-cours.js';
import { installerRecents, surEvRecents, renderRecentsPage, rafraichirActif as recentsActif } from '/recents.js';
import { installerVisionneuse } from '/visionneuse.js';
import { miseEnPage, formules, repliImageFil } from '/md-mise-en-page.js';
import { montresHtml, remplirMontres, oublierMontre } from '/montres-chat.js';
import { brancherCommandes } from '/commandes-slash.js';
import { grouperSousAgents, phraseSousAgent } from '/sous-agents.js';
import { installerMaths } from '/maths-rendu.js';
import { installerPont, barreVersions } from '/pages-pont.js';
import { configurerNotifs, chargerNotifs, surChangement as surNotifs, etatNotifs, quoiDeNeufHtml, marquerToutVu, boutonSilenceHtml, gererClicNotifs, gererChangementNotifs, reglagesHtml as notifsReglagesHtml } from '/notifs-messages.js';
import { detailEtape, sansTexte } from '/lignes-techniques.js'; // notes du harnais et blocs vides retirés des étapes (fiche 244e5e045325)
import { fusionnerDom } from '/fusion-dom.js'; // rendu en direct sans recréer les pages intégrées (02/12)
import { elargirTableaux } from '/tableaux-larges.js'; // tableaux larges : hors de la colonne, jusqu'à la largeur de la vue (fiche c119f6522cb3)
installerMaths(); // formules LaTeX des messages, dessinées par KaTeX au premier besoin
import { apercuBureautique, barreMarkdown } from '/bureautique.js';
import { htmlOnglets, installerMenuOnglets, ajusterBarre } from '/onglets-haut.js';
import { installerBarreModifiable, ordonner, ordreFils, ordreProjets, ordreEpingles, ordreOnglets, appliquerOrdreNav, iconesNav, reglageIcones, ouvrirPlus, fermerPlus } from '/barre-modifiable.js';
import { installerMenuContextuel, ouvrirMenu, fermerMenu, actionsMessage, ouvrirMenuAvec } from '/menu-contextuel.js';
import { installerZip, apercuZip, estZip } from '/zip-apercu.js'; // intérieur d'une archive .zip, comme un dossier (04/12)
import { installerActionsFichier, entreesOu } from '/actions-fichier.js'; // explorateur Jacquard / Windows, appli du PC (04/12)
import { installerFichiersGlisser, fichierInterne, fichierDuTransfert, urlTelechargement, typeDe, MIME_FICHIER } from '/fichiers-glisser.js';
import { installerRetoursEvolution, regEvolution, envoyerAEvolution, veillePilotesHtml } from '/retours-evolution.js';
import { renderRecurrents } from '/recurrents.js'; // tâches récurrentes créées par un agent (point B, 03/12)
import { apparenceHtml, brancherApparence, boutonTech } from '/themes.js';
import { installerCouleurs, majProjets, choixCouleurHtml } from '/couleurs.js';
import { installerPanneau, rendrePanneau, rendreFlux, estLivrable } from '/panneau-droit.js';
import { grouperFilsDirects } from '/fils-groupes.js';
import { arbreFils } from '/arbre-fils.js';
import { arbreListeFils, etatFil, raisonEtat, vueEtat, tachesParFil, compterFils, iconeRoleHtml, FILTRES, LIBELLES_FILTRES, allegerFinis } from '/fils-roles.js';
import { accuseDe } from '/accuse.js'; // accusé de réception à deux états : « vu, je m'y mets » puis « fait » (fiche 13)
import { heureHtml, dateComplete, separateurJour, nomRelais } from '/horodatage.js'; // heure, date au survol, séparateur de jour, auteur d'un relais (fiche 15)
import { statutProjetCarte, libelleEchecs } from '/statut-projet.js'; // un échec = un compteur, jamais l'état du projet (03/12)
import { boiteDemandes, raisonsImportante } from '/demandes-boite.js';
import { trierTachesFond, texteReprise, peutAttendre, resumeAttente, texteTachesFond, titreCourt, lireVerdictTache, bilanVerdictTache } from '/attente-tri.js'; // « T'attend » allégé (06/12)
import { installerModifsFil, majModifs, basculeHtml, remonteesHtml } from '/modifs-fil.js';
import { installerPlan, planDuFilOuvert } from '/plan-fil.js';
import { installerSurvol, survolPlanMaj } from '/plan-survol.js';
import { installerBrouillon, chargerInfo as chargerInfoBrouillon, infoBrouillon, carteHtml as carteBrouillon, ligneHtml as ligneBrouillon, brouillonOuvert, fermerBrouillon, rendreBrouillon, surEvBrouillon, surChangementFil as brouillonChangeFil } from '/brouillon-projet.js';
import { poigneeSepHtml, installerPoigneeSep } from '/poignee-sep.js';
import { installerSousFilPanneau, fermer as fermerSousFilPanneau } from '/sous-fil-panneau.js';
// Fil intégré dans le panneau « sous-fil » d'un autre fil (?integre=1) : sans barres latérales ni en-tête (01/12).
if (new URLSearchParams(location.search).has('integre')) document.body.classList.add('integre');
// Le panneau ne vole jamais le focus (07/12, l’utilisateur : la suite de sa frappe partait dans le sous-fil ouvert tout seul à droite) :
// dans un fil intégré, un focus() de code ne passe que si ce cadre a déjà le focus (clic de l’utilisateur dedans).
if (document.body.classList.contains('integre')) {
  const focusNatif = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (...a) { if (document.hasFocus()) return focusNatif.apply(this, a); };
}
import { installerModeAcces, ouvrirMenuMode, resumeAcces, lienModeMobile, renderEnvironnements } from '/mode-acces.js';
import { libelleNiveau, outilsDuModele, choixLocalRecent } from '/niveau-modele.js';
import { installerNavigateur } from '/navigateur-direct.js';
import { commandeVocale } from '/commandes-voix.js';
import { DELAIS as DELAIS_DICTEE, transcrireBorne, attendreFin, garderPartiels } from '/dictee-delais.js'; // la dictée ne reste jamais bloquée
import { doitEnvoyer, decisionMainsLibres } from '/mains-libres.js'; // bot Jacquard : mains libres (docs/bot.md)
import { installerTours, boutonRestaurer, marqueMode, modifsHtml, corpsReponse, sousFilsHtml, ouvrirCote, passerAFilPropre } from '/tours.js';
import { nettoyerReponse } from '/nettoyer-reponse.js';
import { installerBarreAppli } from './barre-appli.js'; // barre de titre de l'appli de bureau (07/12)
import { installerMicro, ouvrirMicro, microReglageHtml, brancherMicroReglage } from '/micro.js';
import { configurerAbsence, chargerAbsence, surAbsence, boutonAbsenceHtml, gererClicAbsence, gererSubmitAbsence, appliquerAbsenceEvent } from '/absence.js';
installerVisionneuse();
// Couleurs des projets et des types de fichiers (web/couleurs.js) : décorent la page d'elles-mêmes.
installerCouleurs({ refresh: () => refreshProjects() });
let ROOT_PID = 'jacquard';
let MOI = null;
// Connecté (vu par /api/login/etat) : seul un 401 reçu APRÈS la connexion veut dire « session expirée » et recharge la page.
// Avant la connexion (écran de login), un 401 est normal : recharger ferait boucler la page (03/12).
let CONNECTE = false;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem('jacquard.' + k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('jacquard.' + k, JSON.stringify(v)); } catch {} } };
// Thèmes (Réglages › Général › Apparence) et détails techniques repliés : web/themes.js, appliqués avant le premier affichage.

// Toute requête de l'appli porte l'en-tête x-jacquard-client : le serveur refuse les écritures sans lui (anti-CSRF).
const _fetch = window.fetch.bind(window);
window.fetch = (u, o = {}) => { const h = new Headers(o.headers || {}); h.set('x-jacquard-client', '1'); return _fetch(u, { ...o, headers: h, credentials: 'same-origin' }); };

// ---------- Icônes : un seul jeu pour toute l'interface, dans web/icones.js (V1 Jacquard, 06/12) ----------

// ---------- Chemins cités (explorateur de fichiers, 01/12) ----------
// Un chemin complet ou un dossier de projet, avec espaces et parenthèses permis (« oral (9).pptx ») ; pas une adresse web.
function estCheminCite(c) {
  if (!c || c.length > 400 || /^[a-z][a-z0-9+.-]*:\/\//i.test(c) || /[<>|*?"\n]/.test(c)) return false;
  if (/^\\\\[\w.$-]+\\[^\\]/.test(c)) return true;                                 // \\serveur\partage\…
  if (/^[a-z]:\\[^\s\\]/i.test(c) || /^[a-z]:\\$/i.test(c)) return true;               // C:\…
  if (/^(\/mnt\/nas|\/volume1|\/app\/data\/projets|\/home\/[\w.-]+|\/media)\//.test(c)) return true; // Linux, NAS
  if (/^~\/(Projets|Suivi|Travail|Cours|Etudes|Brut|Administratif)(\/|$)/.test(c)) return true;
  // Relatif au projet, dans un dossier connu : donnees/…, livrables/…, sorties/… (fichier ou dossier)
  if (/^(donnees|livrables|sorties|memoire|documents|travail)\/[^\s/][^/]*(\/[^/]+)*\/?$/.test(c) && (/\s|\(|\/$/.test(c) || !/\.[a-z0-9]{1,6}$/i.test(c))) return true;
  return false;
}
// Texte échappé (&amp; etc.) : un chemin en clair s'arrête au premier blanc ou balise.
const CHEMIN_TEXTE = /(^|[\s(«])((?:\\\\[\w.$-]+\\|[A-Za-z]:\\|\/mnt\/nas\/|\/volume1\/|~\/(?:Projets|Suivi|Travail|Cours|Etudes)\/)[^\s<>"]*)/g;

// Adresse web nue dans une réponse (02/12, comparaison avec ChatGPT) : on montre le nom du site (« amazon.fr »), pas
// l'URL entière ; l'adresse complète reste au survol. Un lien Markdown [nom](url) garde son nom.
function nomDeSite(u) { try { return new URL(u.replace(/&amp;/g, '&')).hostname.replace(/^www\./, ''); } catch { return u; } }
// ---------- Markdown (HTML échappé d'abord) ----------
// Contexte des images relatives : { pid, dossier } (dossier du .md affiché, relatif au projet). Sans contexte (chat) :
// le projet ouvert, racine du dossier du projet. L'aperçu d'un .md le fixe le temps de son rendu (mdDans).
let MD_CTX = null;
function mdDans(ctx, src) { const avant = MD_CTX; MD_CTX = ctx; try { return md(src); } finally { MD_CTX = avant; } }
// Code échappé → texte d'origine (pour juger s'il reste quelque chose à lire).
const sansEsc = h => h.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
function md(src) {
  const blocks = [];
  let s = esc(String(src ?? '').replace(/^﻿/, '')).replace(/```(\w*)\n?([\s\S]*?)```/g, (_, l, code) => { blocks.push(!sansTexte(sansEsc(code)) ? `<pre${l ? ` data-lang="${l}"` : ''}><code>${code.replace(/\n$/, '')}</code></pre>` : ''); return `\u0000${blocks.length - 1}\u0000`; }); // bloc de code vide : rien (07/12)
  // Images (relatives au fichier ou au projet) et mise en page : figure, légende, galerie (web/md-mise-en-page.js).
  // Formules LaTeX ($…$, $$…$$) : mises de côté avant le reste, dessinées par KaTeX (web/maths-rendu.js).
  // « <br> » écrit par le modèle (souvent dans une cellule de tableau) : un vrai retour à la ligne, pas du texte (02/12).
  s = s.replace(/&lt;br\s*\/?&gt;/gi, '\u0001');
  s = formules(s, h => { blocks.push(h); return `\u0000${blocks.length - 1}\u0000`; });
  s = miseEnPage(s, MD_CTX || { pid: S.pid, dossier: '' }, h => { blocks.push(h); return `\u0000${blocks.length - 1}\u0000`; });
  // Tout ce qui se clique l'est : fichiers (aperçu), commits (Forgejo), liens, tâches #N, adresses mail.
  const codeLien = c => {
    // Chemin complet (NAS, Windows, Linux) ou dossier : l'explorateur de fichiers au bon endroit (web/fichiers.js).
    const brutC = c.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
    if (estCheminCite(brutC)) return `<a class="lien-f lien-x" data-chemin-x="${c}" title="Ouvrir dans Fichiers"><code>${c}</code></a>`;
    const m = c.match(/^([\w./~-]+\.[a-z0-9]{1,6})(?::(\d+))?$/i);
    // Fichier cité : petite carte avec icône (nom en clair, dossier en gris), comme chez Claude (02/12).
    if (m && /[/.]/.test(m[1]) && !/^https?:/.test(m[1])) { const i = m[1].lastIndexOf('/'), nom = m[1].slice(i + 1), dos = i > 0 ? m[1].slice(0, i) : ''; return `<a class="lien-f fichier-cite" data-fichier="${m[1]}"${m[2] ? ` data-ligne="${m[2]}"` : ''} title="Ouvrir l'aperçu : ${c}">${ic('file')}<span class="fc-nom">${nom}${m[2] ? `:${m[2]}` : ''}</span>${dos ? `<span class="fc-sep">&nbsp;· </span><span class="fc-dos" title="Où est ce fichier ? Explorateur Jacquard, Explorateur Windows…">${dos}/</span>` : ''}</a>`; }
    if (/^[0-9a-f]{7,40}$/.test(c)) return `<a class="lien-c" href="https://git.example.org/proprio/jacquard/commit/${c}" target="_blank" rel="noopener" title="Voir ce commit"><code>${c}</code></a>`;
    return `<code>${c}</code>`;
  };
  const inline = t => t
    .replace(/`([^`\n]+)`/g, (_, c) => codeLien(c))
    // Chemins écrits en clair (sans accents graves) : \\nas\…, C:\…, /mnt/nas/…, /volume1/…, ~/Projets/…
    .replace(CHEMIN_TEXTE, (tout, avant, ch) => { const f = ch.match(/[.,;:!?)»]+$/)?.[0] || ''; const c = f ? ch.slice(0, -f.length) : ch; return `${avant}<a class="lien-f lien-x" data-chemin-x="${c}" title="Ouvrir dans Fichiers">${c}</a>${f}`; })
    .replace(/(^|\s|(?<!\])\()(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, (_, av, u) => `${av}<a class="lien-site" href="${u}" target="_blank" rel="noopener" title="${u}">${nomDeSite(u)}</a>`)
    .replace(/(^|[\s(])#(\d{1,5})\b/g, '$1<a class="lien-t" data-tache="$2" title="Voir les tâches">#$2</a>')
    .replace(/(^|[\s(:])([\w.+-]+@[\w-]+\.[\w.-]*\w)/g, '$1<a class="lien-m" data-mail="$2" title="Préparer un mail (brouillon, jamais envoyé sans toi)">$2</a>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    // Lien vers un fil de Jacquard (relais des fils : « [ouvrir le fil](#/p/<projet>/t/<fil>) »).
    .replace(/\[([^\]]+)\]\((#\/p\/[\w%.-]+\/t\/[\w-]+)\)/g, '<a href="$2">$1</a>')
    // Image de la bibliothèque (outil generer_image) : vignette dans le fil ; un clic l'ouvre en grand (visionneuse.js).
    .replace(/\[([^\]]+)\]\(#\/images\/([\w-]+)\)/g, '<a class="img-fil" href="#/images/$2" title="$1 (agrandir)"><img src="/api/images/$2/fichier" alt="$1" loading="lazy"></a>');
  // Titres et début de liste deviennent des blocs à part, même sans ligne vide autour.
  s = s.replace(/^(#{1,6} .*)$/gm, '\n$1\n')
    .replace(/^((?![-*] |\d+[.)] ).+)\n(?=[-*] |\d+[.)] )/gm, '$1\n\n')
    .replace(/^((?:[-*] |\d+[.)] ).+)\n(?![-*] |\d+[.)] |\s{2,}|\n)/gm, '$1\n\n');
  const out = [];
  for (let para of s.split(/\n{2,}/)) {
    para = para.replace(/^\n+|\n+$/g, '');
    if (!para.trim()) continue;
    const lines = para.split('\n');
    const t = para.trim();
    if (/^\u0000\d+\u0000$/.test(t)) { out.push(t); continue; }
    if (lines.every(l => /^\s*[-*] /.test(l) || /^\s{2,}\S/.test(l))) { out.push('<ul>' + lines.filter(l => /^\s*[-*] /.test(l) && l.replace(/^\s*[-*] /, '').trim()).map(l => `<li>${inline(l.replace(/^\s*[-*] /, ''))}</li>`).join('') + '</ul>'); continue; }
    if (lines.every(l => /^\s*\d+[.)] /.test(l))) { out.push('<ol>' + lines.filter(l => l.replace(/^\s*\d+[.)] /, '').trim()).map(l => `<li>${inline(l.replace(/^\s*\d+[.)] /, ''))}</li>`).join('') + '</ol>'); continue; }
    if (lines.length > 1 && /^\|.*\|$/.test(lines[0].trim()) && /^\|[\s:-]+\|/.test(lines[1].trim())) {
      const row = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));
      out.push(`<div class="md-tab"><table><tr>${row(lines[0]).map(c => `<th>${c}</th>`).join('')}</tr>${lines.slice(2).map(l => `<tr>${row(l).map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table></div>`);
      continue;
    }
    if (lines.every(l => /^&gt; ?/.test(l))) { out.push(`<blockquote>${inline(lines.map(l => l.replace(/^&gt; ?/, '')).join('<br>'))}</blockquote>`); continue; }
    const h = t.match(/^(#{1,6}) (.*)$/m);
    if (h && lines.length === 1) { out.push(`<h${Math.min(3, h[1].length)}>${inline(h[2])}</h${Math.min(3, h[1].length)}>`); continue; }
    out.push(`<p>${inline(para).replace(/\n/g, '<br>')}</p>`);
  }
  sourcesRepliees(out);
  return out.join('').replace(/\u0001/g, '<br>').replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[i]);
}

// Liste « Sources » en fin de réponse (titre « Sources : », « **Sources** », « ## Sources »… puis une liste de liens) :
// repliée par défaut sur deux lignes (« Sources (12) » puis les liens à la suite, séparés par des points médians), un
// petit bouton déplie la liste complète. Les autres listes ne changent pas.
const SOURCES_OUVERTES = new Set();
function sourcesRepliees(out) {
  const n = out.length; if (n < 2 || !/^<[uo]l>/.test(out[n - 1])) return;
  if (!/^<(p|h\d)>/.test(out[n - 2])) return;
  const titre = out[n - 2].replace(/<[^>]+>/g, '').trim();
  if (!/^(sources?|références|liens)(\s*\(\d+\))?\s*:?$/i.test(titre)) return;
  const lis = out[n - 1].match(/<li>[\s\S]*?<\/li>/g) || [];
  if (lis.length < 3 || lis.filter(l => /<a /.test(l)).length < lis.length / 2) return;
  let h = 5381; for (const c of lis.join('')) h = (h * 33 + c.charCodeAt(0)) | 0;
  const cle = (h >>> 0).toString(36), ouvert = SOURCES_OUVERTES.has(cle), t = ouvert ? 'Replier les sources' : 'Afficher toutes les sources';
  const nom = titre.replace(/(\s*\(\d+\))?\s*:?$/, '');
  out.splice(n - 2, 2, `<div class="sources${ouvert ? ' ouvert' : ''}" data-src="${cle}"><div class="src-l"><ul><li class="src-t">${nom} (${lis.length})</li>${lis.join('')}</ul></div><button type="button" class="src-bascule" data-src-bascule aria-expanded="${ouvert}" title="${t}" aria-label="${t}">${ouvert ? 'replier' : 'tout voir'}</button></div>`);
}
// Image d'un message ou d'un .md : un clic l'ouvre en grand (nouvel onglet) ; introuvable : sa légende prend la place.
document.addEventListener('click', e => { const im = e.target.closest?.('img.md-img'); if (im && !im.closest('a')) window.open(im.src, '_blank', 'noopener'); });
document.addEventListener('error', e => { const im = e.target; if (im?.tagName === 'IMG' && im.classList.contains('md-img')) {
  // Un agent écrit l'image dans le dossier de son fil (fils/<id8>/x.png) et cite « x.png » : un seul réessai là-bas.
  if (!im.dataset.reessai && S?.thread?.id) { const u = repliImageFil(im.getAttribute('src'), S.thread.id); if (u) { im.dataset.reessai = '1'; im.src = u; return; } } const sp = document.createElement('span'); sp.className = 'md-img-ko'; sp.textContent = '🖼 ' + (im.alt || 'image introuvable'); im.replaceWith(sp); } }, true);
document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-src-bascule]'); if (!b) return;
  const bloc = b.closest('.sources'), ouvert = !bloc.classList.contains('ouvert');
  // Remonté : le message qui contient ces sources sert de repère (il ne bouge pas, la liste s'ouvre vers le bas) ;
  // collé en bas : la vue reste en bas.
  const v = $('#view'), msg = bloc.closest('.conv > [data-cle]');
  if (msg && convActive(v) && !DEF.colle) DEF.ancre = { cle: msg.dataset.cle, dec: msg.getBoundingClientRect().top - v.getBoundingClientRect().top };
  bloc.classList.toggle('ouvert', ouvert); ouvert ? SOURCES_OUVERTES.add(bloc.dataset.src) : SOURCES_OUVERTES.delete(bloc.dataset.src);
  const t = ouvert ? 'Replier les sources' : 'Afficher toutes les sources';
  b.textContent = ouvert ? 'replier' : 'tout voir'; b.title = t; b.setAttribute('aria-label', t); b.setAttribute('aria-expanded', String(ouvert));
  if (convActive(v)) placer(v);
});

// ---------- API ----------
let copiesLocales;
const vuesConsultees = new Map();
const chargementsVues = new Map();
// Les autres modules mêlent des données dont la provenance privée n'est pas attestée.
let mutationsLocales = 0;
function invaliderCopiesLocales() {
  chargementsVues.clear();
  vuesConsultees.clear();
  S.projCache?.clear();
  return copiesLocales?.vider();
}
function fermerCopiesCompte() {
  if (copiesLocales?.actif()) retirerHorsLigne();
  CONNECTE = false;
  copiesLocales = null;
  chargementsVues.clear();
  document.body.hidden = true;
  location.reload();
}
window.addEventListener('storage', ev => {
  if (ev.key === CLE_COMPTE_LOCAL && copiesLocales && !copiesLocales.actif()) fermerCopiesCompte();
});
let interactionVue = 0;
let interactionOuverture = 0;
for (const evenement of ['input', 'pointerdown', 'keydown']) {
  document.addEventListener(evenement, ev => { if (ev.target.closest?.('#view')) interactionVue++; }, true);
}
async function api(path, opts = {}) {
  const ressource = path.split('?')[0].replace(/^\/api\//, '');
  if (!copiesLocales || mutationsLocales || opts.method || S.special !== 'images' || ressource !== 'images' || /[?&](?:voir_prive|prive)=(?:1|true)(?:&|$)/.test(path)) return apiReseau(path, opts);
  const cache = copiesLocales, version = cache.version(), hash = location.hash;
  vuesConsultees.set(path, hash);
  if (vuesConsultees.size > 64) vuesConsultees.delete(vuesConsultees.keys().next().value);
  const interaction = interactionVue;
  const ancien = await cache.lire(path);
  if (ancien && Date.now() - ancien.date < 3000 && version === cache.version()) return ancien.valeur;
  let frais = chargementsVues.get(path);
  if (!frais) {
    frais = apiReseau(path, opts, !!ancien).then(async valeur => {
      if (valeur.copie_locale === true) await cache.garder(path, valeur, version);
      else if (ancien && version === cache.version()) await invaliderCopiesLocales();
      return valeur;
    }).catch(async erreur => {
      if ([403, 404].includes(erreur.status)) {
        if (version === cache.version()) await invaliderCopiesLocales();
        if (ancien && hash === location.hash) planifierVueLocale(hash, interactionVue);
      }
      throw erreur;
    }).finally(() => { if (chargementsVues.get(path) === frais) chargementsVues.delete(path); });
    chargementsVues.set(path, frais);
  }
  if (!ancien || version !== cache.version()) return frais;
  frais.then(valeur => {
    if (hash !== location.hash || version !== cache.version() || !S.special || !CONNECTE) return;
    if (JSON.stringify(ancien.valeur) === JSON.stringify(valeur)) return;
    // Un formulaire en cours garde le focus et sa saisie.
    if (document.querySelector('#view :is(input,textarea,[contenteditable=true]):focus,dialog[open]')) return;
    if (interaction === interactionVue && interactionVue === interactionOuverture) planifierVueLocale(hash, interaction);
  }).catch(() => {});
  return ancien.valeur;
}
let rafraichissementVue;
function planifierVueLocale(hash, interaction) {
  clearTimeout(rafraichissementVue);
  rafraichissementVue = setTimeout(() => { if (location.hash === hash && S.special && interaction === interactionVue) renderView(); }, 80);
}
function synchroniserVue() {
  if (!CONNECTE || document.hidden || !navigator.onLine || navigator.connection?.saveData) return;
  for (const [path, hash] of vuesConsultees) {
    if (hash === location.hash) api(path).catch(() => {});
  }
}
window.addEventListener('online', synchroniserVue);
setInterval(synchroniserVue, 60000);
async function apiReseau(path, opts = {}, silencieux = false) {
  const mutation = opts.method && !['GET', 'HEAD'].includes(opts.method) && !path.endsWith('/lu')
    && (/^\/api\/(threads|projects|images|comptes|fichiers|recents)(?:\/|\?|$)/.test(path) || path === '/api/login/sortir');
  const cache = copiesLocales, vCache = cache?.version();
  if (path === '/api/login/sortir') retirerHorsLigne();
  if (mutation) { mutationsLocales++; await invaliderCopiesLocales(); }
  try {
    const r = await fetch(path, { cache: 'no-store', headers: { 'content-type': 'application/json' }, ...opts, body: opts.body && typeof opts.body !== 'string' && !(opts.body instanceof Blob) ? JSON.stringify(opts.body) : opts.body });
    const j = await r.json().catch(() => ({}));
    const compte = r.headers.get('X-Jacquard-Compte');
    if (copiesLocales && (!copiesLocales.actif() || (compte && compte !== encodeURIComponent(copiesLocales.identite)))) {
      await invaliderCopiesLocales();
      fermerCopiesCompte();
      throw new Error('Compte connecté modifié.');
    }
    if (r.status === 401 && CONNECTE && !path.startsWith('/api/login')) { await invaliderCopiesLocales(); fermerCopiesCompte(); }
    // Action sensible hors du PC (Jacquard sur le NAS, téléphone) : on redemande la phrase, puis on refait la demande une fois.
    if (r.status === 403 && j.confiance && !silencieux && !opts._reessai && await demanderPhrase(j.error)) return apiReseau(path, { ...opts, _reessai: true });
    // Cause toujours écrite (08/12, « Modèle non disponible : » vide) : en HTTP/2 statusText est vide, et une réponse du relais
    // (502, 504) n'est pas du JSON. Sans raison du serveur, on écrit le code HTTP et on le marque « sans_raison ».
    if (!r.ok) throw Object.assign(new Error(j.error || r.statusText || `le serveur n'a pas répondu (HTTP ${r.status})`), { status: r.status, data: j, sans_raison: !j.error });
    if (cache && vCache && !mutationsLocales && (!opts.method || opts.method === 'GET') && compte === encodeURIComponent(cache.identite)) {
      if (/^\/api\/recents(?:\?|$)/.test(path) && Array.isArray(j.fils) && !/[?&](?:q|masques)=/.test(path)) {
        const recentes = j.fils.filter(f => !f.prive && !f.sensible && !f.masque)
          .map(f => ({ id: f.id, projet: f.projet, pid: f.project_id, titre: f.titre, activite: f.activite }));
        await cache.garder('recents/' + path, recentes, vCache);
      }
      if (/^\/api\/fichiers\/liste(?:\?|$)/.test(path) && Array.isArray(j.items)) {
        const cle = 'fichiers/' + JSON.stringify([j.lieu, j.chemin || '']);
        if (j.copie_locale === true) {
          const items = j.items.slice(0, 500).map(({ nom, dossier, taille }) => ({ nom, dossier, taille }));
          await cache.garder(cle, { lieu: j.lieu, chemin: j.chemin || '', items }, vCache);
        } else if (await cache.lire(cle) && vCache === cache.version()) await invaliderCopiesLocales();
      }
    }
    return j;
  } finally { if (mutation) { await invaliderCopiesLocales(); mutationsLocales--; } }
}
// ---------- Clés d'accès (passkeys) : Windows Hello, empreinte Android ----------
// La clé privée ne quitte jamais l'appareil ; le serveur vérifie une signature (server/webauthn.mjs).
const PK = {
  dispo: !!(window.PublicKeyCredential && navigator.credentials && isSecureContext),
  nb: 0, // clés de ce compte pour cette adresse (donné par /api/login/etat)
  nomMoyen: () => /Android|iPhone|iPad/i.test(navigator.userAgent) ? 'l\'empreinte (ou le visage)' : /Windows/i.test(navigator.userAgent) ? 'Windows Hello' : 'la clé d\'accès de l\'appareil',
  octets: s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)), c => c.charCodeAt(0)),
  texte: b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  async defi(usage) { const r = await fetch('/api/login/passkey/defi', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ usage }) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || 'refusé'), { status: r.status, data: j }); return j.publicKey; },
  // navigator.credentials.get → réponse JSON envoyée au serveur.
  async signer(usage) {
    const o = await PK.defi(usage);
    const c = await navigator.credentials.get({ publicKey: { ...o, challenge: PK.octets(o.challenge), allowCredentials: (o.allowCredentials || []).map(x => ({ ...x, id: PK.octets(x.id) })) } });
    return { id: c.id, rawId: PK.texte(c.rawId), type: c.type, response: { clientDataJSON: PK.texte(c.response.clientDataJSON), authenticatorData: PK.texte(c.response.authenticatorData), signature: PK.texte(c.response.signature), userHandle: c.response.userHandle ? PK.texte(c.response.userHandle) : null } };
  },
  async connexion() {
    const reponse = await PK.signer('connexion');
    const r = await fetch('/api/login/passkey/connexion', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reponse }) });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'connexion refusée');
  },
  async confirmer() {
    const reponse = await PK.signer('confirmation');
    const r = await fetch('/api/login/passkey/confirmer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reponse }) });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'refusé');
  },
  // Ajoute une clé sur CET appareil (demande la phrase si la connexion par phrase date de plus de 5 minutes).
  async ajouter() {
    let o;
    try { o = await PK.defi('ajout'); }
    catch (e) { if (e.status === 403 && e.data?.confiance && await demanderPhrase(e.message, { sansCle: true })) o = await PK.defi('ajout'); else throw e; }
    const c = await navigator.credentials.create({ publicKey: { ...o, challenge: PK.octets(o.challenge), user: { ...o.user, id: PK.octets(o.user.id) }, excludeCredentials: (o.excludeCredentials || []).map(x => ({ ...x, id: PK.octets(x.id) })) } });
    const reponse = { id: c.id, rawId: PK.texte(c.rawId), type: c.type, response: { clientDataJSON: PK.texte(c.response.clientDataJSON), attestationObject: PK.texte(c.response.attestationObject), transports: c.response.getTransports?.() || [] } };
    const r = await api('/api/login/passkey/ajouter', { method: 'POST', body: { reponse } });
    LS.set('passkeyIci', true); PK.nb++;
    return r;
  },
  // Message lisible pour les refus du navigateur (annulé, délai, pas de Windows Hello configuré…).
  erreur: e => e?.name === 'NotAllowedError' ? 'annulé ou délai dépassé' : e?.name === 'InvalidStateError' ? 'cet appareil a déjà une clé pour Jacquard' : e?.name === 'NotSupportedError' ? 'pas pris en charge sur cet appareil' : (e?.message || String(e)),
};
function demanderPhrase(raison, { sansCle = false } = {}) {
  const cle = !sansCle && PK.dispo && PK.nb > 0;
  return new Promise(fin => {
    const d = document.createElement('div');
    d.id = 'confiance';
    d.innerHTML = `<form class="dialog"><div class="dialog-h">Confirme que c'est toi</div><div class="dialog-b">
      <p class="muted">${esc(raison || 'Action sensible')}. ${cle ? `Confirme avec ${esc(PK.nomMoyen())}, ou retape ta phrase` : 'Retape ta phrase'} : c'est valable 10 minutes sur cet appareil.</p>
      ${cle ? `<p><button type="button" class="btn primary" data-cle>${ic('lock')} Confirmer avec ${esc(PK.nomMoyen())}</button></p>` : ''}
      <input type="password" name="phrase" autocomplete="current-password" placeholder="Ta phrase"${cle ? '' : ' required'}>
      <div class="err muted"></div></div>
      <div class="dialog-f"><button type="button" class="btn" data-non>Annuler</button><button class="btn${cle ? '' : ' primary'}">Confirmer avec la phrase</button></div></form>`;
    document.body.append(d);
    const inp = d.querySelector('input');
    const close = ok => { d.remove(); fin(ok); };
    d.querySelector('[data-non]').onclick = () => close(false);
    d.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(false); } });
    const parCle = async () => {
      d.querySelector('.err').textContent = '';
      try { await PK.confirmer(); close(true); }
      catch (e) { if (/inconnue/.test(e.message)) LS.set('passkeyIci', false); d.querySelector('.err').textContent = `${PK.erreur(e)} — tu peux aussi retaper ta phrase.`; inp.focus(); }
    };
    if (cle) { d.querySelector('[data-cle]').onclick = parCle; if (LS.get('passkeyIci', false)) parCle(); else inp.focus(); } else inp.focus();
    d.querySelector('form').onsubmit = async e => {
      e.preventDefault();
      if (!inp.value) { d.querySelector('.err').textContent = 'Tape ta phrase.'; inp.focus(); return; }
      const r = await fetch('/api/login/confirmer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phrase: inp.value }) });
      if (r.ok) close(true); else { d.querySelector('.err').textContent = 'Phrase incorrecte.'; inp.select(); }
    };
  });
}
const TOASTS_RECENTS = new Map(); // texte → heure : le même toast deux fois de suite (< 1,5 s) n'en fait qu'un
const TOASTS_ACTIONS = new Map(); // Qn : le retour HTTP et son événement SSE partagent un seul avis.
function toast(text, kind = '', action = '', priorite = 0) {
  const precedent = action && TOASTS_ACTIONS.get(action);
  if (precedent && precedent.priorite > priorite) return;
  const t0 = Date.now(), cle = kind + '|' + text;
  if (t0 - (TOASTS_RECENTS.get(cle) || 0) < 1500) return;
  TOASTS_RECENTS.set(cle, t0); if (TOASTS_RECENTS.size > 50) TOASTS_RECENTS.delete(TOASTS_RECENTS.keys().next().value);
  const d = precedent?.element || document.createElement('div');
  if (precedent) clearTimeout(precedent.minuteur);
  d.className = 'toast ' + kind;
  d.textContent = text;
  $('#toasts').append(d);
  const minuteur = setTimeout(() => { d.remove(); if (action) TOASTS_ACTIONS.delete(action); }, kind ? 7000 : 4000);
  if (action) TOASTS_ACTIONS.set(action, { element: d, priorite, minuteur });
}
// ---------- Boîtes de confirmation et de saisie dans le style de Jacquard (jamais les boîtes natives de Windows) ----------
// Couche à part (#boite) : elle passe par-dessus une fenêtre déjà ouverte (Réglages…) sans l'effacer.
// confirmer(texte, { ok, danger }) → true/false ; demander(texte, defaut) → texte saisi ou null.
function boite({ texte, ok = 'OK', annuler = 'Annuler', danger = false, saisie = null }) {
  return new Promise(fin => {
    const prec = document.activeElement;
    const d = document.createElement('div');
    d.id = 'boite';
    d.innerHTML = `<form class="dialog" role="alertdialog" aria-modal="true"><div class="dialog-b"><p class="boite-t"></p>${saisie != null ? '<input class="boite-i">' : ''}</div>
      <div class="dialog-f"><button type="button" class="btn" data-non></button><button class="btn ${danger ? 'danger' : 'primary'}" data-oui></button></div></form>`;
    d.querySelector('.boite-t').textContent = texte;
    d.querySelector('[data-non]').textContent = annuler;
    d.querySelector('[data-oui]').textContent = ok;
    const inp = d.querySelector('.boite-i'); if (inp) inp.value = saisie;
    const fermer = v => { d.remove(); prec?.focus?.(); fin(v); };
    d.querySelector('form').onsubmit = e => { e.preventDefault(); fermer(inp ? inp.value : true); };
    d.querySelector('[data-non]').onclick = () => fermer(inp ? null : false);
    d.onclick = e => { if (e.target === d) fermer(inp ? null : false); };
    d.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fermer(inp ? null : false); } });
    document.body.append(d);
    (inp || d.querySelector('[data-oui]')).focus(); inp?.select();
  });
}
const confirmer = (texte, o = {}) => boite({ texte, ...o });
// Pont des pages interactives (web/pages-pont.js) : thème, état, message dans le fil après accord.
installerPont({ api: (u, o) => api(u, o), confirmer: (t, o) => confirmer(t, o), filCourant: () => (S.special ? null : S.thread?.id || null), envoyer: (tid, texte) => api(`/api/threads/${tid}/messages`, { method: 'POST', body: { text: texte, sel: S.sel || 'auto' } }) });
const demander = (texte, defaut = '') => boite({ texte, saisie: defaut, ok: 'Valider' });
// Clic sur son nom en bas à gauche : un petit menu (comme le menu de compte de Claude), pas une boîte de déconnexion.
function menuCompte(ancre) {
  popover(ancre, `<div class="pop-h"><b>${esc(MOI?.nom || 'Jacquard')}</b><span class="muted">${MOI?.role === 'admin' ? 'administrateur' : 'utilisateur'}${MOI?.identifiant ? ' · ' + esc(MOI.identifiant) : ''}</span></div>
    <button class="pop-item" data-v="reglages">${ic('settings')}<span>Réglages</span></button>
    <button class="pop-item" data-v="comptes">${ic('lock')}<span>Compte et phrase de passe</span></button>
    <button class="pop-item" data-v="raccourcis">${ic('menu')}<span>Raccourcis clavier</span></button>
    <div class="pop-sep"></div>
    <button class="pop-item" data-v="sortir">${ic('arrowright')}<span>Se déconnecter</span></button>`, async v => {
    if (v === 'reglages') return openReglages();
    if (v === 'comptes') return openReglages('comptes');
    if (v === 'raccourcis') return openReglages('raccourcis');
    if (v === 'sortir' && await confirmer(`Se déconnecter de ${MOI?.nom || 'Jacquard'} sur cet appareil ?`, { ok: 'Se déconnecter' })) sortir();
  });
}
const hhmm = iso => new Date(iso).toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { hour: '2-digit', minute: '2-digit' });
const ago = iso => { const s = (Date.now() - new Date(iso)) / 1000; return s < 60 ? 'à l\'instant' : s < 3600 ? `il y a ${Math.round(s / 60)} min` : s < 86400 ? `il y a ${Math.round(s / 3600)} h` : new Date(iso).toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR')); };

// ---------- État ----------
const S = {
  projects: [], providers: [], regles: { roles: {}, niveaux: {} },
  pid: ROOT_PID, tid: null, tab: 'conv',
  proj: null,          // détail du projet courant
  thread: null, messages: [],
  live: {},            // thread_id -> { provider, model, text, thinking, tools: [] }
  attente: {},         // thread_id -> messages écrits pendant une réponse
  busy: new Set(),     // fils en cours
  evenementsFils: new Map(), versionFils: 0, versionOrch: 0,
  activity: [],
  tasksAll: [],
  quotas: [],
  sel: LS.get('sel', 'auto'),
  effort: LS.get('effort', null),
  mode: 'msg',
  rightTab: LS.get('rightTab', 'dessous'),
};

const TABS = [
  { id: 'conv', nom: 'Conversation' },
  { id: 'taches', nom: 'Tâches' },
  { id: 'donnees', nom: 'Fichiers' },
  { id: 'contexte', nom: 'Contexte' },
  { id: 'journal', nom: 'Journal' },
  { id: 'historique', nom: 'Historique' }, // versions Git du projet (07/12, web/historique-projet.js)
  { id: 'archives', nom: 'Archives' }, // seulement pour un projet qui a des archives rattachées (config/projets-epingles.yaml)
];
// Onglets dans l'ordre choisi (glisser-déposer) ; Ctrl+1…6 suit l'ordre affiché.
const ongletsVisibles = () => ordonner(TABS.filter(t => t.id !== 'archives' || S.proj?.archives), t => t.id, ordreOnglets());
const ETATS = { a_faire: 'À faire', en_cours: 'En cours', verification: 'Vérification', verifie: 'À valider', fait: 'Fait', bloque: 'Bloquée', attend_accord: 'Attend ton accord', alerte: 'Alerte', annule: 'Annulée' };
const provName = id => S.providers.find(p => p.id === id)?.nom?.replace(/\s*\(.*\)/, '') || (id === 'jacquard' ? 'Jacquard' : id);
const isLocal = id => !!S.providers.find(p => p.id === id)?.local;
const projById = id => S.projects.find(p => p.id === id);

// Messagerie (lot 5) : « Demander un brouillon à Jacquard » écrit dans la conversation principale ; l'agent ne fait que proposer.
async function demanderAJacquard(texte) {
  const tid = (S.pid === ROOT_PID && S.proj?.coordinateur?.id) || (await api(`/api/projects/${encodeURIComponent(ROOT_PID)}`)).coordinateur?.id;
  if (!tid) throw new Error('conversation principale introuvable');
  await api(`/api/threads/${tid}/messages`, { method: 'POST', body: { text: texte, sel: 'auto' } });
}

// « En parler à Jacquard » (explorateur de fichiers) : ouvre la conversation principale avec le chemin dans la saisie.
function parlerAJacquard(texte) {
  go({ pid: ROOT_PID });
  setTimeout(() => { const i = $('#input'); if (!i) return; i.value = i.value.trim() ? `${i.value}\n${texte}` : texte; grow(); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300);
}
// Chemin cité par Jacquard (NAS, Windows, Linux, relatif au projet) : ouvre l'explorateur au bon endroit (web/fichiers.js).
async function ouvrirFichierCite(rel, pid = S.pid) {
  if (pid && !S.special && /\.[a-z0-9]{1,6}$/i.test(rel)) {
    const r = await fetch(`/api/projects/${encodeURIComponent(pid)}/brut?chemin=${encodeURIComponent(rel)}`, { method: 'HEAD' }).catch(() => null);
    if (r?.ok) return openPreview(pid, rel);
    // Nom cité sans son dossier (04/12) : le serveur le retrouve (dossier cité par le fil, sinon nom unique dans le projet).
    const fil = S.thread?.project_id === pid ? S.thread.id : '';
    const tr = await fetch(`/api/projects/${encodeURIComponent(pid)}/trouver?chemin=${encodeURIComponent(rel)}${fil ? `&fil=${encodeURIComponent(fil)}` : ''}`).then(x => x.ok ? x.json() : null).catch(() => null);
    if (tr?.chemin) return openPreview(pid, tr.chemin);
  }
  return ouvrirCheminFichiers(rel, pid);
}
function ouvrirCheminFichiers(chemin, pid = S.pid) { return import('/fichiers.js').then(m => m.ouvrirChemin(api, chemin, pid, toast)); }

// ---------- Navigation ----------
function route() {
  const h = location.hash.replace(/^#\/?/, '').split('/');
  if (h[0] === 'usage') return { special: 'usage' };
  if (h[0] === 'reglages') return { special: 'reglages', sec: h[1] || 'general' };
  if (h[0] === 'base') return { special: 'base' };
  if (h[0] === 'bourse') return { special: 'bourse' };
  if (h[0] === 'images') return { special: 'images', focus: h[1] || null };
  if (h[0] === 'conversations') { let f = null; try { f = h[1] ? decodeURIComponent(h.slice(1).join('/')) : null; } catch {} return { special: 'conversations', focus: f }; }
  // #/messagerie : boîte unifiée (tous réseaux) ; #/messagerie/c/<conv> : une conversation ; #/messagerie/gmail : Gmail en
  // direct (ancienne vue) ; #/messagerie/<compte>/<id> : un mail en direct (anciens liens).
  if (h[0] === 'messagerie') return { special: 'messagerie', focus: h[1] && h[2] ? `${h[1]}/${h.slice(2).join('/')}` : (h[1] || null) };
  if (h[0] === 'carte') return { special: 'carte', focus: h[1] === 'fil' ? h[2] : null };
  // #/personnes : annuaire (#60, web/personnes.js) ; #/personnes/<id> ; #/personnes/de/<réseau>/<id>/<nom> (depuis un message).
  if (h[0] === 'personnes') return { special: 'personnes', focus: h.length > 1 ? h.slice(1).join('/') : null };
  // #/candidatures : suivi des candidatures (#125, web/candidatures.js) ; #/candidatures/<id> ; #/candidatures/nouvelle.
  if (h[0] === 'candidatures') return { special: 'candidatures', focus: h[1] || null };
  // #/objectifs : objectifs longs (lot B, web/objectifs.js) ; #/objectifs/<id>.
  if (h[0] === 'objectifs') return { special: 'objectifs', focus: h[1] || null };
  // #/skills : module « Skills et rôles » (07/12, web/skills.js) ; #/skills/<nom> ouvre une skill.
  if (h[0] === 'skills') return { special: 'skills', focus: h[1] ? decodeURIComponent(h[1]) : null };
  // #/fichiers/<lieu>/<chemin encodé> : explorateur du NAS et du PC (web/fichiers.js).
  if (h[0] === 'fichiers') { const dec = x => { try { return decodeURIComponent(x || ''); } catch { return x || ''; } }; return { special: 'fichiers', focus: { lieu: h[1] ? dec(h[1]) : null, chemin: dec(h.slice(2).join('/')) } }; }
  if (h[0] === 'recents') return { special: 'recents' };
  if (h[0] === 'livrables') return { special: 'livrables' }; // galerie des livrables (web/livrables.js)
  // #/module/<id> : module externe (config/modules-externes.yaml) en plein cadre (web/modules-externes.js).
  if (h[0] === 'module') return { special: 'module', focus: h[1] ? decodeURIComponent(h[1]) : null };
  // « Agents en cours » (29/11) : #/agents ; #/manager reste un alias (anciens liens).
  if (h[0] === 'agents' || h[0] === 'manager') return { special: 'manager' };
  if (h[0] === 'attente') return { special: 'attente', focus: h[1] || null };
  // #/dire/<texte> : lien d'une proposition du veilleur (server/veilleur.mjs) : préremplit la saisie, n'envoie rien.
  if (h[0] === 'dire') { let t = ''; try { t = decodeURIComponent(h.slice(1).join('/')); } catch {} return { special: 'dire', texte: t }; }
  if (h[0] === 'reprendre') return { special: 'reprendre' };
  if (h[0] === 'partage') return { special: 'partage' };
  const r = { pid: ROOT_PID, tid: null, tab: 'conv' };
  for (let i = 0; i < h.length; i += 2) {
    if (h[i] === 'p' && h[i + 1]) r.pid = decodeURIComponent(h[i + 1]);
    if (h[i] === 't' && h[i + 1]) r.tid = h[i + 1];
    if (h[i] === 'v' && h[i + 1]) r.tab = h[i + 1];
  }
  return r;
}
function go({ pid = S.pid, tid = null, tab = 'conv' } = {}) {
  location.hash = `#/p/${encodeURIComponent(pid)}${tid ? `/t/${tid}` : ''}${tab !== 'conv' ? `/v/${tab}` : ''}`;
}
// Une erreur de chargement (fil, projet) s'affiche au lieu de laisser l'écran figé sans rien dire.
async function onRoute() {
  const hash = location.hash;
  try { await onRoute0(); }
  catch (e) {
    if (hash !== location.hash) return;
    // Fil effacé entre-temps (fil vide abandonné, onglet resté ouvert) : on retombe sur la conversation du projet.
    const r = route(); if (e.status === 404 && r.tid && !r.special) { location.replace(`#/p/${encodeURIComponent(r.pid)}`); return; }
    console.error(e); toast(`Impossible d'actualiser cette page : ${e.message || e}`, 'bad');
    const local = $('#view [data-copie-locale]');
    if (local && !e.status) { local.textContent = 'Copie locale · connexion indisponible'; return; }
    if (e.status === 403 || e.status === 404) $('#view').textContent = e.message;
  }
}
async function onRoute0() {
  const r = route();
  const seq = S.navSeq = (S.navSeq || 0) + 1;
  interactionOuverture = interactionVue;
  // Ancienne adresse #/reglages (favori, lien) : les Réglages s'ouvrent en fenêtre par-dessus la vue où l'on était.
  if (r.special === 'reglages') { history.replaceState(history.state, '', S.dernierHash || '#/'); await onRoute0(); openReglages(r.sec); return; }
  // Ancienne adresse #/attente/Qn (notification, favori) : le panneau « En attente de toi » s'ouvre par-dessus la vue où l'on était.
  if (r.special === 'attente') { history.replaceState(history.state, '', S.dernierHash || '#/'); await onRoute0(); ouvrirAttente(r.focus); return; }
  // Proposition du veilleur (#/dire/<texte>) : retour à la vue où l'on était, panneau « En attente » fermé, texte mis dans la saisie (rien n'est envoyé).
  if (r.special === 'dire') { history.replaceState(history.state, '', S.dernierHash || '#/'); await onRoute0(); if (S.attentePop) fermerAttente(); const inp = $('#input'); if (inp && r.texte) { inp.value = r.texte.slice(0, 2000); inp.dispatchEvent(new Event('input')); inp.focus(); } return; }
  S.dernierHash = location.hash || '#/';
  // Retour (en haut à gauche d'une page Fichiers, Images…) : ramène à la vue d'où l'on vient (le fil), pas à l'accueil (02/12).
  if (!r.special) S.hashRetour = location.hash || '#/';
  document.body.classList.remove('side-open', 'right-open');
  if (r.special === 'partage') { recevoirPartage(); return; }
  if (r.special === 'reprendre') { const d = await api('/api/moi/dernier').catch(() => ({})); if (d.thread_id) { location.replace(`#/p/${encodeURIComponent(d.project_id)}/t/${d.thread_id}`); } else location.replace('#/'); return; }
  // Pages de modules (Bourse, Messagerie, Personnes, Fichiers, modules externes…) : panneau « Fils » fermé d'office,
  // sans toucher à la préférence des fils (jacquard.noRight). Le bouton habituel le rouvre sur la page en cours (right-force).
  document.body.classList.toggle('page-module', !!r.special); document.body.classList.remove('right-force');
  if (r.special) {
    S.special = r.special; S.focusDemande = r.focus;
    renderTop();
    if (!S.proj) await loadProject();
    if (seq !== S.navSeq) return;
    renderSide(); renderView(); renderPermissions(); return;
  }
  S.special = null;
  const projChanged = r.pid !== S.pid || !S.proj;
  S.pid = r.pid; S.tab = r.tab;
  // Clic sur un projet (retours du 27/11, point 15) : avant, l'adresse changeait tout de suite et le contenu 1-2 s après,
  // sans signe de vie (projet puis fil chargés l'un après l'autre). Maintenant : la barre et le titre changent aussitôt,
  // la vue dit « Ouverture de … », et le projet et son fil se chargent en même temps (fil du coordinateur connu d'une
  // visite précédente). Un clic plus récent l'emporte toujours sur une réponse lente.
  S.projCache ||= new Map();
  const memo = S.projCache.get(r.pid);
  if (projChanged) apercuOuverture(r.pid, memo);
  const tidVoulu = r.tid || (projChanged ? memo?.coordinateur?.id : S.proj?.coordinateur?.id) || null;
  $('#composer').inert = !!(tidVoulu && tidVoulu !== S.thread?.id);
  if (tidVoulu && tidVoulu !== S.thread?.id && S.tab === 'conv') {
    const v = $('#view');
    const apercu = document.createElement('section');
    apercu.className = 'pane';
    apercu.textContent = 'Ouverture du fil…';
    v.replaceChildren(apercu);
    copiesLocales?.lire('fil/' + tidVoulu).then(copie => {
      if (!copie || seq !== S.navSeq || !apercu.isConnected) return;
      const titre = document.createElement('h2');
      titre.textContent = copie.valeur.titre;
      const etat = document.createElement('small');
      etat.dataset.copieLocale = '';
      etat.textContent = 'Copie locale · actualisation en cours';
      apercu.replaceChildren(titre, etat);
      for (const texte of copie.valeur.messages) {
        const p = document.createElement('p'); p.style.whiteSpace = 'pre-wrap'; p.textContent = texte; apercu.append(p);
      }
      v.scrollTop = v.scrollHeight;
    });
  }
  const pThread = tidVoulu && tidVoulu !== S.thread?.id ? loadThread(tidVoulu).then(() => tidVoulu) : null;
  const [tidCharge] = await Promise.all([pThread, projChanged ? loadProject() : null]);
  if (seq !== S.navSeq) return; // un autre clic est arrivé entre-temps : c'est lui qui affiche
  const tid = r.tid || S.proj?.coordinateur?.id;
  if (tid !== S.thread?.id && tid !== tidCharge) await loadThread(tid);
  if (seq !== S.navSeq) return;
  $('#composer').inert = false;
  renderAll();
  renderPermissions();
  loadThreadUsage();
  if (S.thread && S.thread.id !== S.dernierEnvoye) { S.dernierEnvoye = S.thread.id; api('/api/moi/dernier', { method: 'PUT', body: { thread_id: S.thread.id } }).catch(() => {}); }
  if (S.tab === 'conv' && !TEL()) $('#input').focus();
}
// Signe immédiat qu'un projet s'ouvre : projet en surbrillance dans la barre, titre, et la vue qui le dit.
function apercuOuverture(pid, memo) {
  const nom = memo?.project?.name || (S.projects || []).find(p => p.id === pid)?.name || '';
  document.body.classList.add('ouverture');
  try { renderSide(); } catch {}
  const v = $('#view');
  if (!v) return;
  const section = document.createElement('section');
  section.className = 'pane vue-ouverture';
  section.textContent = nom ? `Ouverture de « ${nom} »…` : 'Ouverture du projet…';
  v.replaceChildren(section);
  copiesLocales?.lire('projet/' + pid).then(copie => {
    if (!copie || !section.isConnected || S.pid !== pid) return;
    const titre = document.createElement('h2');
    titre.textContent = copie.valeur.nom;
    const etat = document.createElement('small'); etat.dataset.copieLocale = '';
    etat.textContent = 'Copie locale · actualisation en cours';
    section.replaceChildren(titre, etat);
    for (const fil of copie.valeur.fils) {
      const ligne = document.createElement('p'), lien = document.createElement('a');
      lien.href = '#/p/' + encodeURIComponent(pid) + '/t/' + encodeURIComponent(fil.id);
      lien.textContent = fil.titre;
      ligne.append(lien); section.append(ligne);
    }
  });
}
async function loadProject() {
  const pid = S.pid;
  const version = copiesLocales?.version();
  let p, repli = false;
  try { p = await api(`/api/projects/${encodeURIComponent(pid)}`); }
  catch (erreur) { if (S.pid !== pid) return; if (erreur.status !== 404 || pid === ROOT_PID) throw erreur; repli = true; S.pid = ROOT_PID; p = await api('/api/projects/' + ROOT_PID); }
  if (!repli && S.pid !== pid) return; // réponse lente d'un projet quitté entre-temps : ignorée
  S.proj = p;
  if (!mutationsLocales && p.project?.id && Array.isArray(p.chemin) && p.chemin.length && !p.project.sensible && !p.chemin.some(a => a.sensible || a.archive)) void copiesLocales?.garder('projet/' + p.project.id, {
    nom: p.project.name, fils: (p.fils || []).filter(f => !f.incognito && !f.prive).slice(0, 40).map(f => ({ id: f.id, titre: f.title })),
  }, version);
  document.body.classList.remove('ouverture');
  try { (S.projCache ||= new Map()).set(S.proj.project?.id || pid, S.proj); } catch {}
  if (S.proj.project.non_lus) api(`/api/projects/${S.pid}/lu`, { method: 'POST' }).then(refreshProjects);
  loadActivity();
}
// Brouillon par fil (26/11, demande de l’utilisateur) : ce qui est tapé dans la zone de saisie reste attaché au fil (ou au
// projet sans fil) quand on change d'endroit, et revient au retour ; effacé à l'envoi. Gardé dans ce navigateur seulement.
const cleBrouillon = tid => tid || (S.pid ? 'p:' + S.pid : null);
function changerBrouillon(tid) {
  const i = $('#input'); if (!i) return;
  const neuf = cleBrouillon(tid);
  if (neuf === S.brouillonCle) return;
  const b = LS.get('brouillons', {});
  if (S.brouillonCle !== undefined && S.brouillonCle) { const v = i.value; if (v.trim()) b[S.brouillonCle] = v; else delete b[S.brouillonCle]; }
  const ancienne = S.brouillonCle;
  S.brouillonCle = neuf;
  // Le fil vient d'être créé par l'envoi (clé « p:projet » → id du fil) : ce qui a été tapé depuis ne doit pas être perdu.
  const tape = (ancienne && /^p:/.test(ancienne) && neuf && !/^p:/.test(neuf) && i.value.trim()) ? i.value : '';
  if (tape) { delete b[ancienne]; i.value = tape; b[neuf] = tape; }
  else i.value = (neuf && b[neuf]) || '';
  LS.set('brouillons', b);
  // Hauteur recalculée après l'affichage : la zone peut être masquée à cet instant (retour depuis Usage, Réglages…), et
  // une hauteur calculée masquée vaudrait 0 (zone invisible).
  requestAnimationFrame(() => { try { grow(); } catch {} });
}
function noterBrouillon() {
  const i = $('#input'); if (!i || !S.brouillonCle) return;
  const b = LS.get('brouillons', {}); const v = i.value;
  if (v.trim()) b[S.brouillonCle] = v; else delete b[S.brouillonCle];
  LS.set('brouillons', b);
}
document.addEventListener('input', ev => { if (ev.target?.id === 'input') { clearTimeout(S.brouT); S.brouT = setTimeout(noterBrouillon, 300); } });
// Fil vide (07/12, demande de l’utilisateur) : un « Nouveau fil » ouvert puis quitté sans rien y écrire (ni brouillon) est
// effacé, comme s'il n'avait jamais été ouvert. Pas s'il reste ouvert dans un autre onglet de l'appli. Le serveur revérifie.
function abandonnerSiVide(t, nbMessages) {
  if (!t || t.kind !== 'fil' || t.title !== 'Nouveau fil' || nbMessages) return;
  setTimeout(() => {
    if (LS.get('brouillons', {})[t.id]?.trim() || S.thread?.id === t.id || window.jacquardOnglets?.ouvert?.(t.id)) return;
    api(`/api/threads/${t.id}/abandonner`, { method: 'POST', body: {} }).then(r => { if (r.efface) { refreshProject().catch(() => {}); refreshProjects(); } }).catch(() => {});
  }, 50);
}
document.addEventListener('jacquard:nouveau-fil', () => newThread());
document.addEventListener('jacquard:onglet-ferme', e => { const tid = e.detail?.tid; if (tid && tid !== S.thread?.id) api(`/api/threads/${tid}`).then(d => abandonnerSiVide(d.thread, d.messages?.length)).catch(() => {}); });
async function loadThread(tid) {
  if (S.thread && S.thread.id !== tid) abandonnerSiVide(S.thread, S.messages.length);
  changerBrouillon(tid);
  if (!tid) { S.thread = null; S.messages = []; return; }
  const seq = S.navSeq, version = copiesLocales?.version();
  const d = await api(`/api/threads/${tid}`);
  if (seq !== S.navSeq) return;
  if (!mutationsLocales && d.thread?.id === tid && !d.thread.incognito && d.copie_locale === true && Array.isArray(d.messages)) {
    const messages = d.messages.slice(-30).filter(m => !m.masque && (m.role === 'assistant' || (m.role === 'user' && m.author === 'proprio')) && typeof m.content === 'string').map(m => m.content.slice(0, 4000));
    void copiesLocales?.garder('fil/' + tid, { titre: d.thread.title, pid: d.thread.project_id, messages }, version);
  } else if (d.copie_locale === false && await copiesLocales?.lire('fil/' + tid) && version === copiesLocales.version()) {
    await invaliderCopiesLocales();
    if (seq !== S.navSeq) return;
  }
  // Bulles « envoi… » déjà confirmées par la base : le vrai message reprend leur place (même bulle).
  // Celles pas encore en base (envoi en vol, ou échec) restent en dernier.
  let prov = S.messages.filter(m => m._etat && m.thread_id === tid);
  if (prov.length) { S.messages = prov; for (const r of d.messages.slice(-20)) if (!CLES.has(r.id)) confirmerEnvoi(r); prov = S.messages.filter(m => m._etat === 'echec' || Date.now() - (m._t || 0) < 15000); }
  S.messages = prov.length ? [...d.messages, ...prov] : d.messages;
  S.thread = d.thread; S.ctx = d.contexte || null; S.budget = d.budget || null;
  S.plan = d.plan ? { ...d.plan, thread_id: d.thread.id } : null; // plan du fil épinglé en haut (web/plan-fil.js)
  brouillonChangeFil(tid); chargerInfoBrouillon(tid); // brouillon de gros projet du fil (web/brouillon-projet.js)
  majModifs(); // bouton « Voir les modifs » (compteur +/−)
  // Messages en attente (R15) : relus du serveur (ils survivent au rechargement) ; ceux rendus par un arrêt (Échap) ou un
  // redémarrage reviennent dans la zone de saisie.
  if (Array.isArray(d.attente)) S.attente[tid] = d.attente;
  if (d.rendus?.length) setTimeout(() => rendreSaisie(tid, d.rendus), 0);
  if (d.occupe) { S.busy.add(tid); if (!S.live[tid]) S.live[tid] = d.live || { provider: d.thread.provider || '…', model: d.thread.model || '', text: '', thinking: '', tools: [] }; }
  else { S.busy.delete(tid); delete S.live[tid]; }
  // Modèle du fil : mémorisé côté serveur (le même sur le PC, le téléphone et l'appli) ; ancien choix local en secours ;
  // un fil sans choix garde le dernier modèle choisi. (Avant le 26/11, un fil n'était jamais restauré quand on était en Auto.)
  const memo = d.thread.choix_modele || LS.get('selByThread', {})[tid];
  if (memo) { S.sel = memo; if (d.thread.choix_modele) S.effort = d.thread.choix_effort || null; }
  suggChercher();
}
// Arrêt (Échap) pendant que des messages attendaient : ils reviennent dans la zone de saisie, pas envoyés (comme Claude
// Code et Codex : jamais perdus en silence). Le serveur les oublie une fois repris ici.
const RENDUS_VUS = new Set();
function rendreSaisie(tid, rendus) {
  if (S.thread?.id !== tid) return;
  const neufs = (rendus || []).filter(x => !RENDUS_VUS.has(x.id));
  if (!neufs.length) return;
  neufs.forEach(x => RENDUS_VUS.add(x.id));
  S.attente[tid] = (S.attente[tid] || []).filter(a => !neufs.some(x => x.id === a.id));
  const inp = $('#input');
  if (inp) { const txt = neufs.map(x => x.texte).join('\n'); inp.value = inp.value.trim() ? txt + '\n' + inp.value : txt; grow(); noterBrouillon(); inp.focus(); }
  toast(neufs.length > 1 ? 'Tes messages en attente sont revenus dans la zone de saisie (pas envoyés)' : 'Ton message en attente est revenu dans la zone de saisie (pas envoyé)');
  api(`/api/threads/${tid}/vider-attente`, { method: 'POST', body: { rendus: neufs.map(x => x.id) } }).catch(() => {});
  redrawConv();
}
// Usage du fil courant : gardé pour la fenêtre du rond de quota (ligne « Ce fil »).
async function loadThreadUsage() {
  S.filUsage = null; rendreChipsCtx();
  if (!S.thread || S.special) return;
  const tid = S.thread.id;
  const u = await api(`/api/threads/${tid}/usage`).catch(() => null);
  if (S.thread?.id === tid && u?.total?.appels) S.filUsage = u.total;
}
async function refreshProjects() {
  S.projects = await api('/api/projects');
  // Nom affiché (V1 Jacquard, 06/12) : la racine s'appelle encore « Jacquard » en base ; l'interface dit « Jacquard ».
  for (const p of S.projects || []) if (p && /^Jacquard\b/.test(p.name || '')) p.name = p.name.replace(/^Jacquard\b/, 'Jacquard'); // dont « Jacquard — évolution »
  majProjets(S.projects);
  renderSide();
}
async function refreshProject() {
  if (S.special) return;
  S.proj = await api(`/api/projects/${encodeURIComponent(S.pid)}`);
  renderSide(); renderTop(); renderRight();
  if (S.tab !== 'conv') renderView();
}

// ---------- Rendu : barre latérale ----------
function contexteEtatsFils() {
  return {
    busy: S.busy, evenements: S.evenementsFils, versionOrch: S.versionOrch,
    orch: new Map((S.orch?.noeuds || []).map(n => [n.id, n])),
    attente: new Set((S.demandes || []).filter(d => d.statut === 'ouverte' && d.thread_id && !d.plus_tard).map(d => d.thread_id)), // remise à plus tard : n'attend pas avant son retour
    taches: tachesParFil(S.attenteTaches, S.tasksAll, S.proj?.taches),
  };
}
function renderSide() {
  $$('.side-nav [data-nav]').forEach(b => b.classList.toggle('active', S.special === b.dataset.nav));
  // Projets épinglés, dans l'ordre de config/projets-epingles.yaml.
  // Ordre choisi en glissant-déposant (barre-modifiable.js), sinon celui de config/projets-epingles.yaml.
  const ep = ordonner((S.projects || []).filter(p => p.epingle > 0).sort((a, b) => a.epingle - b.epingle), p => p.id, ordreEpingles());
  appliquerOrdreNav();
  recentsActif();
  $('#sec-epingles').hidden = !ep.length;
  const nEp = Math.max(1, Number(LS.get('epingles-lignes', 99)) || 99), vusEp = S.epinglesTout ? ep : ep.slice(0, nEp);
  $('#epingles').innerHTML = vusEp.map(k => projItem(k).replace('class="item"', `class="item${!S.special && S.pid === k.id ? ' active' : ''}"`)).join('')
    + (ep.length > vusEp.length ? `<button class="rc-plus ep-plus" data-ep-tout>+ ${ep.length - vusEp.length}</button>` : S.epinglesTout && ep.length > nEp ? '<button class="rc-plus ep-plus" data-ep-tout>Moins</button>' : '')
    + poigneeSepHtml('epingles', `Glisser pour voir plus ou moins de projets épinglés (${Math.min(nEp, ep.length)}) · clic : replier / déplier`);
  if (!S.epPoignee) { S.epPoignee = true; installerPoigneeSep('epingles', { get: () => Math.min(Math.max(1, Number(LS.get('epingles-lignes', 99)) || 99), (S.epinglesN || 99)), set: n => LS.set('epingles-lignes', n), min: 1, max: 30, replie: 2, hauteur: 34, rendre: () => renderSide() }); }
  S.epinglesN = ep.length;
  $('.jacquard-item').classList.toggle('active', !S.special && S.pid === ROOT_PID && S.thread?.kind === 'coordinateur');
  // « Jacquard — évolution » (jacquard-next) : le N-1 de Jacquard, juste sous Jacquard, à part des sous-projets ordinaires.
  const evo = $('.evolution-item');
  if (evo) { evo.hidden = !(S.projects || []).some(p => p.id === 'jacquard-next'); evo.classList.toggle('active', !S.special && S.pid === 'jacquard-next'); }
  const pr = S.proj;
  if (!pr) return;
  const chain = pr.chemin;
  const parent = chain.length > 1 ? chain[chain.length - 2] : null;
  const cur = pr.project;
  // Arborescence lisible (30/11, demande de l’utilisateur) : le chemin complet en haut de la barre, un niveau par ligne, indenté
  // avec un trait de rattachement ; chaque niveau cliquable, noms complets ; la description du projet repliée sous la
  // flèche (et au survol). Les sous-projets et les fils du projet ouvert sont indentés sous lui.
  // « Jacquard — évolution » a déjà sa ligne juste sous Jacquard : le chemin part de là (marquée « dans le chemin »).
  const niveaux = chain.filter(p => p.parent_id && p.id !== 'jacquard-next');
  $('.evolution-item')?.classList.toggle('dans-chemin', chain.some(p => p.id === 'jacquard-next') && cur.id !== 'jacquard-next');
  const desc = [cur.but, S.regles.architectures?.[cur.architecture]?.nom || cur.architecture].filter(Boolean);
  $('#scope').innerHTML = cur.parent_id ? `<nav class="ariane" aria-label="Où tu es">${niveaux.map((p, i) => i < niveaux.length - 1
    ? `<button class="ar-n" data-go="${esc(p.id)}" style="--niv:${i}" title="${esc(p.name + (p.but ? ' — ' + p.but : ''))}">${ic('folder')}<span class="ar-nom">${esc(p.name)}</span></button>`
    : `<div class="ar-cur" style="--niv:${i}" title="${esc(cur.name + (cur.but ? '\n' + cur.but : ''))}">${ic('folder')}<span class="ar-nom">${esc(cur.name)}</span>${cur.sensible ? `<span class="ar-lock" title="Projet sensible : modèles locaux uniquement">${ic('lock')}</span>` : ''}${desc.length ? `<button class="ar-info" data-ar-desc aria-expanded="${LS.get('ar-desc', false)}" title="Description du projet"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>` : ''}<button class="ar-reg" data-act="reglages-projet" title="Réglages du projet" aria-label="Réglages du projet">${ic('settings')}</button></div>
      ${desc.length ? `<div class="ar-desc" style="--niv:${i}"${LS.get('ar-desc', false) ? '' : ' hidden'}>${cur.but ? `<div>${esc(cur.but)}</div>` : ''}<span class="arch">${esc(desc.at(-1) === cur.but ? '' : desc.at(-1))}</span></div>` : ''}`).join('')}</nav>` : '';
  $('#tree-in').style.setProperty('--niv', String(Math.max(0, niveaux.length - 1)));
  const racine = cur.id === ROOT_PID;
  $('#lbl-children').textContent = racine ? 'Projets · chacun son Pilote' : 'Sous-projets';
  $('#lbl-threads').textContent = racine ? 'Fils directs de Jacquard' : 'Fils du projet'; // le nom complet est juste au-dessus (chemin)
  $('#tree-in').classList.toggle('tree', !racine);
  const kids = ordonner(pr.enfants.filter(k => k.id !== 'jacquard-next'), k => k.id, ordreProjets(cur.id));
  // Poignée d'ajustement aussi sur ce menu (01/12 soir, l’utilisateur : « la barre ajustable doit aussi être là ») : la ligne sous
  // les projets règle combien on en voit (le projet ouvert reste toujours visible), la ligne sous les fils règle combien de fils.
  const nPr = Math.max(1, Number(LS.get('projets-lignes', 99)) || 99);
  const vusPr = S.projetsTout ? kids : kids.filter((k, i) => i < nPr || k.id === S.pid);
  $('#children').innerHTML = (kids.length ? vusPr.map(k => projItem(k)).join('')
    + (kids.length > vusPr.length ? `<button class="rc-plus pr-plus" data-pr-tout>+ ${kids.length - vusPr.length}</button>` : S.projetsTout && kids.length > nPr ? '<button class="rc-plus pr-plus" data-pr-tout>Moins</button>' : '')
    : `<div class="empty-side">Aucun sous-projet. <kbd>Ctrl</kbd>+<kbd>Maj</kbd>+<kbd>N</kbd> pour en créer un.</div>`)
    + (kids.length > 1 ? poigneeSepHtml('projets', `Glisser pour voir plus ou moins de projets (${Math.min(nPr, kids.length)}) · clic : replier / déplier`) : '');
  S.projetsN = kids.length;
  if (!S.prPoignee) { S.prPoignee = true;
    installerPoigneeSep('projets', { get: () => Math.min(Math.max(1, Number(LS.get('projets-lignes', 99)) || 99), S.projetsN || 99), set: n => LS.set('projets-lignes', n), min: 1, max: 40, replie: 3, hauteur: 31, rendre: () => renderSide() });
    installerPoigneeSep('fils', { get: () => Math.min(Math.max(1, Number(LS.get('fils-lignes', 5)) || 5), S.filsN || 99), set: n => { LS.set('fils-lignes', n); LS.set('fils-tous', false); }, min: 1, max: 60, replie: 3, hauteur: 31, rendre: () => renderSide() }); }
  // Liste des fils (08/12, fiche 962da9b1db09, web/fils-roles.js) : le Pilote en tête, chaque fil rangé sous son Pilote ou
  // son fil parent (indenté, repliable, repli gardé sur l'appareil) ; entre frères, d'abord ceux qui travaillent ou
  // t'attendent, puis (à état égal) les fils à rôle (07/12), puis le plus récent ; un ordre choisi en glissant départage.
  // « En cours » ne garde que les fils au travail et leur chemin. Les autres filtres gardent aussi le fil ouvert.
  // Liste allégée (30/11) : seulement dans « Finis » (les 5 plus récents, le reste derrière « Plus… »). Dans « Tous », rien
  // n'est caché ; un fil à rôle n'est jamais replié (comme dans l'ancienne liste).
  const fils = pr.fils.filter(t => !t.bot); // le bot Jacquard a sa place tout en haut du menu (nav-bot)
  $('.nav-bot')?.classList.toggle('active', !!S.bot && S.thread?.id === S.bot.thread?.id);
  const autresFils = fils.filter(t => t.kind !== 'coordinateur');
  const tousFils = LS.get('fils-tous', false), PLI = Math.max(1, Number(LS.get('fils-lignes', 5)) || 5);
  S.filsN = autresFils.length;
  const etats = contexteEtatsFils();
  const parFil = new Map(fils.map(t => [t.id, etatFil(t, etats)]));
  const etatDe = t => parFil.get(t.id);
  // Par défaut « Tous » : un fil qui vient de finir reste visible.
  const filtreFils = FILTRES[LS.get('fils-filtre', 'tous')] ? LS.get('fils-filtre', 'tous') : 'tous';
  const compte = compterFils(fils.map(t => ({ t, etat: etatDe(t) })));
  // « Finis » allégé : les PLI plus récents choisis parmi les fils finis seulement (web/fils-roles.js, allegerFinis).
  const { pliable, plies, montre } = allegerFinis(autresFils, etatDe, { filtre: filtreFils, pli: PLI, tous: tousFils, ouvert: S.thread?.id || null });
  const rangChoisi = new Map(ordonner(autresFils, t => t.id, ordreFils(cur.id), { nouveauxDevant: true }).map((t, i) => [t.id, i]));
  const plisFils = new Set(LS.get('fils-replies', []));
  const arbre = arbreListeFils(fils, etatDe, { filtre: filtreFils, plis: plisFils, ouvert: S.thread?.id || null, montre, rangChoisi: ordreFils(cur.id).length ? rangChoisi : null });
  $('#threads').classList.toggle('arbre', arbre.some(x => x.niv > 0 || x.nEnfants));
  const filtreHtml = autresFils.length ? `<div class="fils-filtre" role="group" aria-label="Fils à montrer">${Object.entries(FILTRES).map(([k, nom]) => `<button type="button" aria-pressed="${k === filtreFils}" class="ff-b${k === filtreFils ? ' on' : ''}" data-fils-filtre="${k}" title="${LIBELLES_FILTRES[k]}">${nom} <span class="ff-n">${compte[k]}</span></button>`).join('')}</div>` : '';
  const rendreLigne = ({ t, niv, etat, nEnfants: nE, replie, pliFixe, contexte }) => {
    const E = vueEtat(etat), busy = E.groupe === 'actifs';
    const icon = t.kind === 'coordinateur' ? (cur.id === ROOT_PID ? 'hub' : 'chat') : t.kind === 'tache' ? 'task' : 'chat';
    const pli = nE && !pliFixe ? `<span class="fil-pli" data-fil-plier="${t.id}" role="button" aria-expanded="${!replie}" title="${replie ? `Déplier les ${nE} sous-fil${nE > 1 ? 's' : ''}` : 'Replier les sous-fils'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></span>` : '';
    const resolu = etat === 'fini' && t.kind !== 'coordinateur' && !!t.resolu_le, deCote = !busy && t.de_cote_jusqua && Date.parse(t.de_cote_jusqua) > Date.now();
    const marque = contexte ? '<span class="fil-marque">Parent</span>' : deCote ? `<span class="fil-marque de-cote" title="Mis de côté jusqu’au ${esc(new Date(t.de_cote_jusqua).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { dateStyle: 'short', timeStyle: 'short' }))} (rappel ici)">⏰</span>` : resolu ? '<span class="fil-marque resolu" title="Résolu : travail fini, il n’attend plus rien (il se rouvre si tu écris dedans)">✓</span>' : '';
    const raison = raisonEtat(etat, etats.orch.get(t.id) || { etat_fil: t.etat }, etats.taches.get(t.id));
    const statut = [contexte ? 'Parent d’un fil en cours' : '', E.nom, raison].filter(Boolean).join(' · ');
    const roleIc = t.role && t.kind !== 'coordinateur' ? iconeRoleHtml(t.role, t.role_nom, ic, esc) : '';
    return `<button class="item${S.thread?.id === t.id ? ' active' : ''}${niv ? ' sous-fil' : ''}${nE ? ' a-sous-fils' : ''}${resolu ? ' fil-resolu' : ''}${deCote ? ' fil-de-cote' : ''}${t.role ? ' fil-a-role' : ''} fil-e-${etat}" data-thread="${t.id}" data-niv="${niv}" data-etat="${etat}" style="--niv:${niv}" title="${esc(t.title)}${t.role ? ` · rôle : ${esc(t.role_nom || t.role)}` : ''} · ${esc(statut)}">${pli}${roleIc || ic(icon)}<span class="lbl">${esc(t.kind === 'coordinateur' ? (cur.id === ROOT_PID ? 'Conversation principale' : 'Pilote') : t.title)}</span>
      ${t.incognito ? `<span title="Incognito">${ic('eyeoff')}</span>` : ''}${marque}${t.kind === 'coordinateur' && E.groupe === 'finis' ? '' : `<span class="fil-etat etat-pastille" data-etat-vis="${etat}" aria-hidden="true"></span><span class="etat-lecteur">${esc(statut)}</span>`}${t.kind !== 'coordinateur' ? `<span class="arch-btn" data-archiver="${t.id}" title="Archiver ce fil (réversible)">${ic('x')}</span>` : ''}</button>`;
  };
  const { principaux, groupes } = grouperFilsDirects(arbre, { projet: cur.id, racine: ROOT_PID, ouvert: S.thread?.id, taches: pr.taches });
  const cleGroupes = 'fils-groupes-ouverts:' + cur.id;
  const ouverts = new Set(LS.get(cleGroupes, []));
  const groupesHtml = groupes.map(g => `<details data-fils-groupe="${g.id}"${ouverts.has(g.id) ? ' open' : ''}><summary class="item"><span aria-hidden="true">▸</span><span class="lbl">${esc(g.nom)} (${g.nombre})</span></summary>${g.lignes.map(rendreLigne).join('')}</details>`).join('');
  $('#threads').innerHTML = filtreHtml + principaux.map(rendreLigne).join('') + groupesHtml + (plies ? `<button class="item fils-plus" data-fils-plus title="Afficher tous les fils de ce projet"><span class="lbl">Plus… (${plies})</span></button>` : pliable && tousFils ? '<button class="item fils-plus" data-fils-plus><span class="lbl">Moins</span></button>' : '') || '<div class="empty-side">Aucun fil.</div>';
  for (const g of $$('[data-fils-groupe]', $('#threads'))) g.ontoggle = () => {
    if (!g.isConnected) return;
    if (g.open) ouverts.add(g.dataset.filsGroupe);
    else ouverts.delete(g.dataset.filsGroupe);
    LS.set(cleGroupes, [...ouverts]);
  };
  if (autresFils.length > 1) $('#threads').insertAdjacentHTML('beforeend', poigneeSepHtml('fils', `Glisser pour voir plus ou moins de fils (${Math.min(PLI, autresFils.length)}) · clic : replier / déplier`));
}
function projItem(k) {
  return `<button class="item" data-go="${esc(k.id)}" title="${esc(k.name + (k.but ? ' — ' + k.but : ''))}">${ic('folder')}<span class="lbl">${esc(k.name)}</span>
    ${k.occupe ? '<span class="etat-pastille" data-etat-vis="en_cours" title="Un agent travaille" aria-hidden="true"></span><span class="etat-lecteur">Un agent travaille</span>' : ''}${k.non_lus ? `<span class="badge" title="Messages reçus">${k.non_lus}</span>` : ''}${k.taches.attente ? `<span class="badge attn" title="Attend ton avis">${k.taches.attente}</span>` : ''}</button>`;
}

// ---------- Rendu : en-tête ----------
function renderTop() {
  synchroniserTerminalFil();
  if (S.special) {
    $('#crumbs').innerHTML = `<button ${S.hashRetour ? `data-retour-hash="${esc(S.hashRetour)}"` : `data-go="${esc(S.pid)}"`}>${ic('arrowup')} Retour</button><span class="sep">/</span><button class="cur">${({ usage: 'Usage', reglages: 'Réglages', base: 'Base', bourse: 'Bourse', images: 'Images', conversations: 'Historique IA', messagerie: 'Messagerie', personnes: 'Personnes', candidatures: 'Candidatures', objectifs: 'Objectifs', skills: 'Skills et rôles', carte: 'Architecture', manager: 'Agents en cours', recents: 'Récents', livrables: 'Livrables', fichiers: 'Fichiers', module: 'Module externe' })[S.special]}</button>`;
    $('#tabs').innerHTML = '';
    ajusterBarre();
    $('#composer').hidden = true;
    return;
  }
  const chain = S.proj?.chemin || [];
  const parts = chain.map((p, i) => `<button data-go="${esc(p.id)}" title="${esc(p.name)}" class="${i === chain.length - 1 && (!S.thread || S.thread.kind === 'coordinateur') ? 'cur' : ''}">${esc(p.name)}</button>`);
  // Niveau d'accès du projet ouvert, visible (défaut #3, web/niveau-modele.js).
  const projNiv = S.proj?.project;
  if (projNiv && projNiv.id !== ROOT_PID && parts.length) { const L = libelleNiveau({ project: projNiv, nomNiveau: S.regles.niveaux?.[projNiv.niveau]?.nom }); parts[parts.length - 1] += `<span class="niv-badge ${L.classe}" id="niv-projet" title="${esc(L.titre.replace(/\nCliquer.*$/, ''))}">${esc(L.court)}</span>`; }
  // Niveaux : projets puis fils parents, chacun { html, nom, attr } ; le fil courant en dernier.
  const niveaux = chain.map((p, i) => ({ html: parts[i], nom: p.name, attr: `data-go="${esc(p.id)}"` }));
  if (S.thread && S.thread.kind !== 'coordinateur') {
    for (const a of ancetresFil(S.thread)) niveaux.push({ nom: a.titre, attr: `data-goto-thread="${esc(a.project_id || S.pid)}:${esc(a.id)}"`, html: `<button data-goto-thread="${esc(a.project_id || S.pid)}:${esc(a.id)}" title="${esc(a.titre)}" class="crumb-fil">${esc(a.titre)}</button>` });
    niveaux.push({ nom: S.thread.title, html: `<button class="cur" title="${esc(S.thread.title)}">${esc(S.thread.title)}</button>` });
  }
  let vus = niveaux;
  if (niveaux.length > 3) {
    const milieu = niveaux.slice(1, -2);
    S.crumbsMilieu = milieu;
    vus = [niveaux[0], { html: `<button class="crumb-plus" data-crumbs-plus title="${esc(milieu.map(x => x.nom).join(' › '))}" aria-label="Niveaux intermédiaires : ${esc(milieu.map(x => x.nom).join(', '))}">…</button>` }, ...niveaux.slice(-2)];
  }
  // Téléphone : « ‹ parent » (retour au niveau du dessus) + fil courant ; le reste est caché par la feuille de style.
  const parent = niveaux.length > 1 ? niveaux.at(-2) : null;
  $('#crumbs').innerHTML = (parent?.attr ? `<button class="crumb-retour" ${parent.attr} title="Revenir à « ${esc(parent.nom)} »">‹ ${esc(parent.nom)}</button>` : '')
    + vus.map(x => x.html).join('<span class="sep">/</span>');
  $('#crumbs').classList.toggle('a-retour', !!parent?.attr);
  const nT = S.proj?.taches.filter(t => !['fait', 'annule'].includes(t.etat)).length || 0;
  const nD = S.proj?.donnees.length || 0;
  // Trois onglets au plus, les autres derrière « … » (fiche 570fe13d763f, web/onglets-haut.js) : le fil d'Ariane garde la place.
  $('#tabs').innerHTML = htmlOnglets({ liste: ongletsVisibles(), actif: S.tab, esc, compte: id => id === 'taches' ? nT : id === 'donnees' ? nD : 0 });
  installerMenuOnglets();
  ajusterBarre();
  $('#composer').hidden = S.tab !== 'conv';
}

// ---------- Rendu : vue centrale ----------
function renderView() {
  const v = $('#view');
  v.classList.remove('vue-cadre'); // posée par une vue en plein cadre (Bourse › Portefeuille) : chaque vue repart sans
  if (S.special === 'usage') return renderUsage(v);
  if (S.special === 'base') return renderBase(v);
  if (S.special === 'carte') return renderCarte(v);
  if (S.special === 'manager') return renderManager(v);
  if (S.special === 'recents') return renderRecentsPage(v);
  if (S.special === 'module') return import('/modules-externes.js').then(m => m.renderModuleExterne(v, { api, esc, ic, id: route().focus })).catch(e => { v.innerHTML = `<div class="pane"><p>${esc(e.message)}</p></div>`; });
  if (S.special === 'livrables') return import('/livrables.js').then(m => m.renderLivrables(v, { api, esc, ago, ouvrir: (pid, rel) => openPreview(pid, rel) })).catch(e => { v.innerHTML = `<div class="pane"><p>${esc(e.message)}</p></div>`; });
  if (S.special === 'images') return import('/images.js').then(m => m.renderImages(v, { api, esc, toast, confirmer, focus: route().focus })).catch(e => { v.innerHTML = `<div class="pane"><p>${esc(e.message)}</p></div>`; });
  if (S.special === 'messagerie') {
    const f = route().focus, direct = f === 'gmail' || (!!f && !f.startsWith('c/'));
    return (direct ? import('/messagerie.js').then(m => m.renderMessagerie(v, { api, esc, toast, confirmer, focus: f === 'gmail' ? null : f, demanderAJacquard }))
      : import('/boite.js').then(m => m.renderBoite(v, { api, esc, toast, confirmer, focus: f ? f.slice(2) : null, demanderAJacquard }))).catch(e => { v.innerHTML = `<div class="pane"><p>${esc(e.message)}</p></div>`; });
  }
  if (S.special === 'fichiers') return import('/fichiers.js').then(m => m.renderFichiers(v, { api, esc, toast, ic, icons, apercuFichier, fmtTaille, ago, focus: route().focus, parler: parlerAJacquard })).catch(e => { v.innerHTML = `<div class="pane"><p>${esc(e.message)}</p></div>`; });
  if (S.special === 'skills') return import('/skills.js').then(m => m.renderSkills(v, { api, esc, toast, focus: route().focus })).catch(e => { v.innerHTML = `<div class="pane"><p>${esc(e.message)}</p></div>`; });
  if (S.special === 'objectifs') return import('/objectifs.js').then(m => m.renderObjectifs(v, { api, esc, toast, focus: route().focus })).catch(e => { v.innerHTML = `<div class="pane"><p>${esc(e.message)}</p></div>`; });
  if (S.special === 'candidatures') return import('/candidatures.js').then(m => m.renderCandidatures(v, { api, esc, toast, focus: route().focus })).catch(e => { v.innerHTML = `<div class="pane"><p>${esc(e.message)}</p></div>`; });
  if (S.special === 'personnes') return import('/personnes.js').then(m => m.renderPersonnes(v, { api, esc, toast, confirmer, focus: route().focus, projets: S.projects || [] })).catch(e => { v.innerHTML = `<div class="pane"><p>${esc(e.message)}</p></div>`; });
  if (S.special === 'conversations') return import('/archives.js').then(m => m.renderArchives(v, { api, esc, md, toast, confirmer, focus: route().focus })).catch(e => { v.innerHTML = `<div class="pane"><p>${esc(e.message)}</p></div>`; });
  if (S.special === 'bourse') return import('/bourse.js').then(m => m.renderBourse(v, { api, esc, toast, md, confirmer })).catch(e => { v.innerHTML = `<div class="pane"><p>${esc(e.message)}</p></div>`; });
  if (S.tab === 'conv') return renderConv(v);
  if (S.tab === 'taches') return renderTasks(v);
  if (S.tab === 'donnees') return renderData(v);
  if (S.tab === 'contexte') return renderContext(v);
  if (S.tab === 'journal') return renderJournal(v);
  if (S.tab === 'historique') return import('/historique-projet.js').then(m => m.renderHistoriqueProjet(v, { api, esc, toast, confirmer, ago, ouvrir: (pid, rel) => openPreview(pid, rel), pid: S.pid, nom: S.proj?.project?.name || S.pid })).catch(e => { v.innerHTML = `<div class="pane"><p>${esc(e.message)}</p></div>`; });
  if (S.tab === 'archives') return import('/archives-projet.js').then(m => m.renderArchivesProjet(v, { api, esc, md, toast, confirmer, pid: S.pid, nom: S.proj?.project?.name || S.pid })).catch(e => { v.innerHTML = `<div class="pane"><p>${esc(e.message)}</p></div>`; });
}

/** Ligne système du fil en quelques mots (le texte entier reste au survol et au clic). Pur, testé par test-plan-fil. */
export function evenementCourt(t) {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  let m;
  if ((m = /^Demande fermée seule : .*\((Q\d+)\)/.exec(s))) return `Demande ${m[1]} fermée : le fil a continué sans elle`;
  if ((m = /Rétrospective : .*leçon : « ([^»]+) »/.exec(s))) return `🔧 Leçon retenue : « ${m[1].trim()} »`;
  if ((m = /^(🔧 )?Rétrospective : /.exec(s))) return '🔧 Rétrospective du fil';
  if ((m = /^Signalé à Évolution : (.*)$/.exec(s))) return `Signalé à Évolution : ${m[1].length > 60 ? m[1].slice(0, 59) + '…' : m[1]}`;
  return s.length > 90 ? s.slice(0, 89).replace(/\s+\S*$/, '') + '…' : s;
}
/** Fils parents du fil ouvert, du plus haut au plus proche (sans le Pilote / la conversation principale). */
function ancetresFil(t) {
  const connus = new Map();
  for (const x of S.proj?.fils || []) connus.set(x.id, { id: x.id, titre: x.title, parent: x.parent_thread_id, kind: x.kind, project_id: x.project_id || S.pid });
  for (const n of S.orch?.noeuds || []) if (!connus.has(n.id)) connus.set(n.id, { id: n.id, titre: n.titre, parent: n.parent_thread_id, kind: n.kind, project_id: n.project_id });
  const out = []; let p = t.parent_thread_id, k = 0;
  while (p && k++ < 20) { const a = connus.get(p); if (!a || a.kind === 'coordinateur') break; out.unshift(a); p = a.parent; }
  return out;
}
function attenteAutomatiqueHtml(x) {
  const titre = esc(x.titre_origine || 'Jacquard');
  return `<div class="m-attente-auto">
    <details>
      <summary title="${titre}"><span aria-hidden="true">↻</span><strong>${titre}</strong><span>En attente</span></summary>
      <div class="m-attente-auto-texte">${esc(x.texte)}</div>
      <div class="m-attente-auto-actions"><a href="#" data-attente-mod="${x.id}">Modifier</a> <a href="#" data-attente-del="${x.id}">Annuler</a></div>
    </details>
    <button type="button" class="m-attente-auto-envoyer" data-attente-envoyer="${x.id}">Envoyer maintenant</button>
  </div>`;
}

function renderConv(v) {
  const live = S.thread && S.live[S.thread.id];
  if (!S.messages.length && !live && !(S.envois || []).some(e => e.thread_id === S.thread?.id && !ENVOI_CACHE.has(e.statut))) {
    const cur = S.proj?.project;
    v.innerHTML = `<div class="welcome"><h1>${cur?.id === ROOT_PID ? `Bonjour ${esc(MOI?.nom || '')}.` : esc(cur?.name || '')}</h1>
      <p>${cur?.id === ROOT_PID ? 'Dis-moi ce que tu veux faire : je le range dans le bon projet, ou j\'en crée un.' : esc(cur?.but || 'Le Pilote de ce projet t\'écoute. Donne un objectif, ou passe en mode Tâche pour une vérification et une relance automatiques.')}</p>
      <button class="btn primary installer" data-installer>Installer Jacquard sur l’écran d’accueil</button>
      <div id="reprendre"></div>
      <div class="tel-sugg">${['Où en sont mes candidatures ?', 'Fais le point de la journée', 'Rappelle-moi demain 8 h de…'].map(t => `<button class="chip" data-sugg="${esc(t)}">${esc(t)}</button>`).join('')}</div>
      <div class="shortcuts">${SHORTCUTS.slice(0, 8).map(([k, d]) => `<span>${k}</span><span>${d}</span>`).join('')}</div></div>`;
    api('/api/moi/dernier').then(d => { const el = $('#reprendre'); if (el && d.thread_id && d.thread_id !== S.thread?.id) el.innerHTML = `<button class="btn reprendre" data-goto-thread="${esc(d.project_id)}:${esc(d.thread_id)}">${ic('arrowright')}<span>Reprendre là où j’étais<small>${esc(d.titre)} · ${esc(String(d.appareil || '').split(' · ')[0])} · ${ago(d.at)}</small></span></button>`; }).catch(() => {});
    return;
  }
  const att = (S.thread && S.attente[S.thread.id]) || [];
  // Ce que l’utilisateur est en train de modifier dans une carte de message est gardé quand la conversation se redessine.
  const saisie = {}; $$(".envoi [data-f][data-sale]", v).forEach(x => { (saisie[x.closest(".envoi").dataset.envoiId] ||= {})[x.dataset.f] = x.value; });
  const focus = document.activeElement?.closest?.(".envoi") ? [document.activeElement.closest(".envoi").dataset.envoiId, document.activeElement.dataset.f, document.activeElement.selectionStart] : null;
  // Autre fil : on part du bas. Message envoyé : on suit la réponse.
  if (DEF.tid !== S.thread?.id) { DEF.tid = S.thread?.id; DEF.colle = true; DEF.ancre = null; }
  if (S.forceBas) { DEF.colle = true; S.forceBas = false; }
  let conv = v.firstElementChild;
  const neuf = !conv || !conv.classList.contains('conv') || v.childElementCount !== 1 || conv.dataset.tid !== String(S.thread?.id ?? '');
  // Position de lecture (si l’utilisateur a remonté) : relevée AVANT de toucher au contenu, rétablie juste après.
  const ancre = !DEF.colle && !neuf ? DEF.ancre || lireAncre(v) : DEF.ancre;
  if (neuf) { v.innerHTML = '<div class="conv"></div>'; conv = v.firstElementChild; conv.dataset.tid = S.thread?.id ?? ''; }
  // Fil long : seuls les derniers messages sont dans la page (fluidité sur téléphone) ; les plus anciens s'ajoutent
  // en remontant. La réponse en cours vit dans son propre bloc (#conv-live), redessiné seul pendant le flux.
  if (S.nVisTid !== S.thread?.id) { S.nVisTid = S.thread?.id; S.nVis = PAGE_MSG; S.premierVis = null; }
  const rg = ordonnerMessages(), occupe = !!live || S.busy.has(S.thread?.id);
  // l’utilisateur lit plus haut : la fenêtre ne glisse pas (un nouveau message en bas ne retire pas ceux du haut).
  if (!DEF.colle && S.premierVis != null) { const i = S.messages.findIndex(m => m.id === S.premierVis); if (i >= 0) S.nVis = Math.max(S.nVis, S.messages.length - i); }
  const deb = Math.max(0, S.messages.length - S.nVis);
  S.premierVis = S.messages[deb]?.id ?? null;
  // Rendu par morceaux : seuls les messages qui ont changé sont remplacés. Les autres gardent leur nœud (hauteur,
  // images déjà chargées, blocs dépliés), ce qui évite que la page change de taille à chaque événement du flux.
  const items = [];
  if (deb > 0) items.push({ cle: 'plus', html: `<button class="btn ghost plus-anciens" data-plus-anciens>Afficher ${Math.min(PAGE_MSG, deb)} messages plus anciens (${deb} en tout)</button>` });
  const file = [];
  const pfHtml = planDuFilOuvert();
  let pfPose = !pfHtml;
  // Brouillon de gros projet : carte cliquable après la réponse de l'agent qui l'a proposé (web/brouillon-projet.js).
  const broInfo = S.thread ? infoBrouillon(S.thread.id) : null, broHtml = broInfo?.existe ? carteBrouillon(S.thread.id) : '';
  let broPose = !broHtml;
  let dernierJourIso = null; // séparateur de jour entre deux messages de jours différents (fiche 15)
  // Plan du fil (07/12, l’utilisateur : « le plan en bas, c'est moche ») : en HAUT de la réponse de l'agent, juste sous le
  // message de l’utilisateur qui a lancé le tour (le dernier écrit avant la dernière mise à jour du plan) ; les sous-fils
  // viennent juste dessous, dans la réponse. Sans ce message dans la page : au-dessus de la réponse en cours, comme avant.
  const vis = S.messages.slice(deb), majPlan = String(S.plan?.maj_le || '');
  const envoisDuFil = (S.envois || []).filter(e => e.thread_id === S.thread?.id && !ENVOI_CACHE.has(e.statut));
  const horodate = e => Date.parse(e.decided_at || e.created_at) || 0;
  const debutVisible = deb ? Date.parse(vis[0]?.created_at) || 0 : 0;
  const recus = envoisDuFil.filter(e => e.statut !== 'en_attente' && horodate(e) >= debutVisible)
    .sort((a, b) => horodate(a) - horodate(b) || a.id - b.id);
  let prochainRecu = 0;
  function insererRecus(avant) {
    while (prochainRecu < recus.length && horodate(recus[prochainRecu]) < avant) {
      const e = recus[prochainRecu++], date = e.decided_at || e.created_at;
      if (date && horodate(e)) {
        const jour = separateurJour(date, dernierJourIso, esc);
        if (jour) items.push({ cle: 'jour-envoi-' + e.id, html: jour });
        dernierJourIso = date;
      }
      items.push({ cle: 'e' + e.id, html: envoiCarte(e) });
    }
  }
  const ancrePlan = pfHtml ? vis.filter(m => m.role === 'user' && !m._etat && !enFile(m, rg, occupe) && (!majPlan || String(m.created_at || '') <= majPlan)).at(-1)?.id ?? null : null;
  const cartesBas = [];
  for (const m of vis) {
    if (enFile(m, rg, occupe)) { file.push(m); continue; }
    let h;
    if (m._etat) h = msgEnvoiHtml(m);
    else { h = msgHtml(m, rg); if (m.masque && h) h = `<div class="masque" title="Archivé par un retour arrière : le modèle ne le voit plus">${h}</div>`; }
    // Question ou accord encore ouvert (07/12, l’utilisateur : « tout en bas ») : la carte quitte sa place dans l'historique et
    // se pose tout en bas, juste au-dessus de la zone de saisie (après la réponse de l'agent).
    if (h && m.role === 'evenement' && /^<div class="m-ev acc-carte/.test(h)) { cartesBas.push({ cle: cleMsg(m), html: h }); continue; }
    if (h) { insererRecus(Date.parse(m.created_at)); const sj = separateurJour(m.created_at, dernierJourIso, esc); if (sj) items.push({ cle: 'jour-' + m.id, html: sj }); dernierJourIso = m.created_at; items.push({ cle: cleMsg(m), html: h }); }
    if (!pfPose && m.id === ancrePlan) { items.push({ cle: 'plan', html: pfHtml }); pfPose = true; }
    if (!broPose && h && m.role === 'assistant' && !m._etat && broInfo.agent_le && String(m.created_at || '') >= String(broInfo.agent_le)) { items.push({ cle: 'brouillon', html: broHtml }); broPose = true; }
  }
  if (!broPose) items.push({ cle: 'brouillon', html: broHtml });
  // Cartes déclinées, remplacées ou retirées : plus affichées dans le fil (elles s'empilaient en bas à chaque rechargement).
  insererRecus(Infinity);
  for (const e of envoisDuFil.filter(e => e.statut === 'en_attente').reverse()) items.push({ cle: 'e' + e.id, html: envoiCarte(e) });
  // Plan sans message de départ visible : au-dessus de la réponse en cours (01/12, « comme Claude »).
  if (!pfPose) items.push({ cle: 'plan', html: pfHtml });
  items.push({ cle: 'live', live: live ? liveHtml(live) : '' });
  items.push(...cartesBas);
  // File : ce que l’utilisateur a écrit pendant la réponse reste SOUS elle, atténué, jusqu'à la fin de la réponse.
  for (const m of file) items.push({ cle: cleMsg(m), html: m._etat ? msgEnvoiHtml(m) : msgHtml(m, rg, true) });
  // En attente (R15, comme Claude Code et Codex) : gardé par Jacquard jusqu'au prochain point d'arrêt entre deux outils
  // (« lu au prochain outil ») ou jusqu'à la fin de la réponse (« après la réponse ») ; modifiable et annulable d'ici là.
  // Deux modes, comme Codex : « Orienter » (Entrée, lu au prochain arrêt entre deux outils) et « Après la fin »
  // (Ctrl+Entrée, tour suivant) ; un petit indicateur dans la bulle dit lequel.
  att.forEach(x => {
    if (x.titre_origine || /^(jacquard$|fil:|projet:)/.test(x.auteur || '')) {
      items.push({ cle: 'att' + x.id, html: attenteAutomatiqueHtml(x) });
      return;
    }
    const apres = x.envoi === 'apres';
    const quand = apres ? 'part après la fin de la réponse' : x.mode === 'injection' ? 'Jacquard le lira au prochain arrêt entre deux outils' : 'part dès que possible (fin de la réponse en cours)';
    // (L'indicateur est dans la ligne d'état, hors de la bulle : la bulle garde sa taille quand le message part.)
    items.push({ cle: CLES_ATT.get(S.thread.id + '|' + x.id) || 'att' + x.id, html: `<div class="m-user-wrap m-attente m-file${apres ? ' m-apres' : ' m-orienter'}"><span class="m-menu" aria-hidden="true" style="visibility:hidden"></span><div class="m-user" title="${apres ? 'Après la fin' : 'Orienter'} : ${quand}">${esc(x.texte)}</div><span class="m-etat" title="En attente (${apres ? 'après la fin' : 'orienter'}) : ${quand}. Modifiable ou annulable avant qu’il parte.">en attente · <b class="m-mode">${apres ? '⏭ après la fin' : '↳ orienter'}</b> · <a href="#" data-attente-mod="${x.id}">modifier</a> · <a href="#" data-attente-del="${x.id}">annuler</a></span></div>` });
  });
  const bud = bandeauBudget(); if (bud) items.push({ cle: 'budget', html: bud });
  // Demandes d'accord des sous-fils, remontées ici (même carte, même réponse) : web/modifs-fil.js.
  const rem = remonteesHtml(); if (rem) items.push({ cle: 'remontees', html: rem });
  // Une demande = UNE carte (07/12 soir, Q248 vue deux fois) : celle déjà affichée en carte « Est-ce que tu acceptes ? » dans
  // le fil (accord différé du garde) n'est pas répétée dans ce bloc.
  const enCarte = new Set((S.messages || []).map(m => metaDe(m)?.accord?.id).filter(x => x != null));
  const ici = (S.demandes || []).filter(d => d.statut === 'ouverte' && d.thread_id === S.thread?.id && !d.attente && !(enCarte.has(d.id) && d.differee && !d.renforce && (d.type === 'permission' || d.type === 'suppression'))); // (questions et gestes : déjà en carte dans le fil)
  if (ici.length) items.push({ cle: 'demandes-fil', html: `<section class="mf-remontees dq-fil" aria-label="Jacquard te demande"><div class="mf-rem-h">${ic('bell')}<b>${ici.length === 1 ? 'Jacquard te demande ton accord' : `Jacquard te demande ${ici.length} accords`}</b><span class="muted">il reprend tout seul dès que tu as répondu</span></div>${demandesHtml(true, new Set(ici.map(d => d.id)))}</section>` });
  reconcilier(conv, items);
  for (const [id, f] of Object.entries(saisie)) for (const [k, val] of Object.entries(f)) { const x = v.querySelector(`.envoi[data-envoi-id="${id}"] [data-f="${k}"]`); if (x && x.value !== val) { x.value = val; x.dataset.sale = 1; } }
  if (focus) { const x = v.querySelector(`.envoi[data-envoi-id="${focus[0]}"] [data-f="${focus[1]}"]`); if (x && document.activeElement !== x) { x.focus({ preventScroll: true }); try { x.setSelectionRange(focus[2], focus[2]); } catch {} } }
  surveillerVue(v);
  elargirTableaux(v);
  placer(v, ancre);
  boutonBas(v);
  observerAnciens(v);
  decorerCommandes(v);
  remplirMontres(v, previewHtml);
}
const PAGE_MSG = 40;
// Ordre du fil = ordre de la base (id croissant), quel que soit l'ordre d'arrivée des événements (direct, relecture,
// reconnexion) ; un même message n'apparaît qu'une fois ; les messages pas encore confirmés restent en dernier.
// Exception : un message écrit PENDANT une réponse (lu par l'agent en cours de route, meta.en_cours_de_tour) est
// enregistré avant la réponse en base, mais il est affiché après elle (comme Claude Code) : juste après la réponse
// suivante du fil, dans l'ordre où ils ont été écrits. Tant que la réponse n'est pas finie, il reste en file sous elle.
const metaDe = m => { try { return typeof m.meta === 'string' ? JSON.parse(m.meta || 'null') : m.meta; } catch { return null; } };
const ecritEnCours = m => m.role === 'user' && !m._etat && !!metaDe(m)?.en_cours_de_tour;
function rangsMessages(l) {
  const rg = new Map(); let file = [];
  for (const m of l.filter(m => typeof m.id === 'number').sort((a, b) => a.id - b.id)) {
    if (ecritEnCours(m)) { file.push(m); continue; }
    rg.set(m, m.id);
    if (m.role === 'assistant' && m.author !== 'verificateur' && file.length) { for (const x of file) rg.set(x, m.id + 0.5); file = []; }
  }
  for (const x of file) rg.set(x, x.id); // réponse pas encore arrivée : place d'origine (affiché en file tant que le fil travaille)
  return rg;
}
function ordonnerMessages() {
  const vus = new Set();
  const l = S.messages.filter(m => !(m.id != null && vus.has(m.id)) && (vus.add(m.id), true));
  const rg = rangsMessages(l), rang = m => rg.get(m) ?? Infinity, id = m => typeof m.id === 'number' ? m.id : Infinity;
  let trie = l.length === S.messages.length;
  for (let i = 1; trie && i < l.length; i++) if (rang(l[i]) < rang(l[i - 1]) || (rang(l[i]) === rang(l[i - 1]) && id(l[i]) < id(l[i - 1]))) trie = false;
  if (!trie) S.messages = l.map((m, i) => [m, i]).sort((a, b) => rang(a[0]) - rang(b[0]) || id(a[0]) - id(b[0]) || a[1] - b[1]).map(x => x[0]);
  return rg;
}
// Messages en file sous la réponse en cours : écrits pendant la réponse et pas encore suivis d'une réponse, ou
// bulle « envoi… » partie pendant la réponse.
const enFile = (m, rg, occupe) => occupe && (m._etat ? !!m._file : ecritEnCours(m) && rg.get(m) === m.id);
// Un message envoyé garde la clé de sa bulle « envoi… » une fois confirmé : c'est la même bulle qui passe à l'état
// normal, sur place (pas de bulle retirée puis remise ailleurs).
const CLES = new Map(); // id du vrai message -> clé de la bulle provisoire
const CLES_ATT = new Map(); // « fil|texte » d'un message en file d'attente -> clé de la bulle « envoi… » qu'il remplace
const cleMsg = m => CLES.get(m.id) || 'm' + m.id;
// Le vrai message (direct ou relecture du fil) remplace la bulle provisoire qui lui correspond.
function confirmerEnvoi(reel) {
  // Message de l’utilisateur OU réveil automatique de Jacquard (auteur « jacquard », « fil:… », « projet:… ») : même bulle « envoi… ».
  if (reel.role !== 'user') return false;
  const prov = S.messages.filter(m => m._etat && m.thread_id === reel.thread_id);
  const p = prov.find(m => m.content === reel.content) || prov.find(m => m.content.trim() === String(reel.content).trim()) || (prov.length === 1 && String(reel.content).startsWith(prov[0].content) ? prov[0] : null);
  if (!p) return false;
  CLES.set(reel.id, cleMsg(p));
  S.messages = S.messages.filter(m => m !== p);
  return true;
}
// Une bulle « envoi… » ne reste jamais indéfiniment (bug du 30/11 : réveil automatique de Jacquard jamais confirmé) :
// passé un délai, on relit le fil ; si le vrai message est là elle devient ce message, sinon une bulle de départ de file
// disparaît et une bulle d'envoi direct passe à « non envoyé · Réessayer ».
const DELAI_DEPART = 12000, DELAI_ENVOI = 45000;
async function resynchroniserFil(tid) {
  const d = await api(`/api/threads/${tid}`).catch(() => null);
  if (!d || S.thread?.id !== tid) return;
  const ids = new Set(S.messages.map(m => m.id)), prov = S.messages.filter(m => m._etat);
  const neufs = d.messages.slice(-20).filter(r => !ids.has(r.id));
  S.messages = [...S.messages.filter(m => !m._etat), ...neufs, ...prov];
  for (const r of neufs) confirmerEnvoi(r);
}
async function balayerEnvois() {
  const tid = S.thread?.id; if (!tid) return;
  const vieux = S.messages.filter(m => m._etat === 'envoi' && m.thread_id === tid && Date.now() - (m._t || 0) > (m._depart ? DELAI_DEPART : DELAI_ENVOI));
  if (!vieux.length) return;
  await resynchroniserFil(tid);
  for (const m of vieux) {
    if (!S.messages.includes(m) || m._etat !== 'envoi') continue;
    if (m._depart) S.messages = S.messages.filter(x => x !== m);
    else { m._etat = 'echec'; m._err = 'Pas de confirmation du serveur'; }
  }
  if (S.thread?.id === tid) redrawConv();
}
setInterval(() => { balayerEnvois().catch(() => {}); }, 4000);
// Met les enfants de .conv dans l'état voulu en ne remplaçant que ce qui a changé (clé = data-cle).
function reconcilier(conv, items) {
  const avant = new Map(); for (const el of conv.children) if (el.dataset.cle) avant.set(el.dataset.cle, el);
  const garde = new Set();
  let prec = null;
  // Réponse qui vient de finir : son message enregistré reprend le bloc de la réponse en cours au lieu d'un bloc neuf
  // (même image, même page intégrée, déjà chargées : rien ne clignote à la fin de la réponse).
  const vieuxLive = avant.get('live');
  let adoptable = vieuxLive?._inner && items.find(i => i.live !== undefined)?.live === '' ? vieuxLive : null;
  for (const it of items) {
    let el = avant.get(it.cle);
    if (it.live !== undefined) {
      if (!el) { el = document.createElement('div'); el.id = 'conv-live'; el.dataset.cle = 'live'; }
      // Pendant que Jacquard écrit, seuls les blocs qui changent sont remplacés (02/12) : une page intégrée, une image, un
      // composant déjà dessiné restent en place au lieu d'être recréés à chaque morceau de texte (page blanche).
      if (el._inner !== it.live) { const t = document.createElement('template'); t.innerHTML = it.live; fusionnerDom(el, t.content); el._inner = it.live; poserMontresLive(el); }
    } else if (!el && adoptable && /^<div class="m-bot"/.test(it.html.trim()) && fondreElement(adoptable, it.html, it.cle, true)) {
      el = adoptable; adoptable = null; avant.delete('live');
      el.removeAttribute('id'); el.dataset.cle = it.cle; delete el._inner; el._h = it.html;
    } else if (!el || el._h !== it.html) {
      // Même sorte d'élément : mis à jour sur place, bloc par bloc (la bulle « envoi… » devient le message confirmé sans
      // être retirée puis remise ; un message dont seul le pied change garde ses images et ses pages intégrées) ;
      // sinon remplacé.
      if (!el || !fondreElement(el, it.html, it.cle)) {
        const t = document.createElement('template'); t.innerHTML = it.html.trim();
        let n = t.content.childNodes.length === 1 && t.content.firstElementChild;
        if (!n) { n = document.createElement('div'); n.style.display = 'contents'; n.append(t.content); }
        n.dataset.cle = it.cle; marquerSources(n);
        if (el) el.replaceWith(n);
        el = n;
      }
      el._h = it.html;
    }
    garde.add(el);
    const ici = prec ? prec.nextSibling : conv.firstChild;
    // Un bloc qui contient une page intégrée n'est jamais déplacé (la déplacer la recharge) : ce qui le précède à tort
    // passe derrière lui.
    if (ici !== el && el.parentNode === conv && el.querySelector('iframe')) {
      const apres = el.nextSibling;
      for (let x = ici; x && x !== el;) { const s = x.nextSibling; conv.insertBefore(x, apres); x = s; }
    } else if (ici !== el) conv.insertBefore(el, ici);
    prec = el;
  }
  for (const el of [...conv.children]) if (!garde.has(el)) el.remove();
}
// HTML d'origine des premiers niveaux d'un bloc neuf, relevé avant toute transformation (formules, graphes, pages) :
// une mise à jour où ces parties n'ont pas changé les garde telles quelles (web/fusion-dom.js).
function marquerSources(el, prof = 3) {
  if (!prof) return;
  for (const c of el.children) { c._src = c.outerHTML; marquerSources(c, prof - 1); }
}
// Fond le nouveau HTML d'un élément du fil dans l'élément en place. Un bloc de réponse en cours repris par son message
// (enveloppe) reçoit le message dans son premier enfant. Faux si la forme a changé (l'appelant remplace).
function fondreElement(el, html, cle, enveloppe = !!el._enveloppe) {
  const t = document.createElement('template'); t.innerHTML = html.trim();
  const un = t.content.childNodes.length === 1 ? t.content.firstElementChild : null;
  const cible = enveloppe ? el.firstElementChild : el;
  let n = un;
  if (!n && !enveloppe) { n = document.createElement('div'); n.style.display = 'contents'; n.append(t.content); }
  if (!n || !cible || cible.tagName !== n.tagName) return false;
  if (!enveloppe) n.dataset.cle = cle;
  for (const a of [...cible.attributes]) if (!n.hasAttribute(a.name)) cible.removeAttribute(a.name);
  for (const a of n.attributes) if (cible.getAttribute(a.name) !== a.value) cible.setAttribute(a.name, a.value);
  fusionnerDom(cible, n);
  if (enveloppe) el._enveloppe = true;
  return true;
}
// « Plus anciens » : au clic, ou tout seul quand le bouton arrive à l'écran en remontant ; la position est gardée
// (le message lu sert d'ancre).
function plusAnciens() { S.nVis += PAGE_MSG; renderConv($('#view')); }
let obsAnciens = null;
function observerAnciens(v) {
  const b = v.querySelector('[data-plus-anciens]'); obsAnciens?.disconnect(); if (!b || !('IntersectionObserver' in window)) return;
  obsAnciens = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting) && v.scrollTop > 0 && v.scrollTop < v.clientHeight) { obsAnciens.disconnect(); plusAnciens(); } }, { root: v });
  obsAnciens.observe(b);
}
document.addEventListener('click', e => { if (e.target.closest?.('[data-plus-anciens]')) plusAnciens(); });
// Pendant une réponse en flux, seul le bloc de la réponse en cours est redessiné (le reste du fil ne bouge pas).
// Fichiers montrés pendant la réponse en cours : un seul bloc gardé entre deux dessins (la réponse est redessinée à chaque
// mot ; une page ou une vidéo ne doit pas se recharger pour autant).
const MONTRES_LIVE = { cle: '', el: null };
function poserMontresLive(racine) {
  const slot = racine.querySelector('.m-montres-slot');
  if (!slot) { // déjà posés et gardés par fusionnerDom : on ne les remplace que s'ils ont changé
    const l = S.thread && S.live[S.thread.id], h = montresHtml(l?.montres, S.thread?.project_id || S.pid);
    if (MONTRES_LIVE.el && MONTRES_LIVE.cle !== h && racine.contains(MONTRES_LIVE.el)) { const t = document.createElement('template'); t.innerHTML = h || '<div></div>'; const n = t.content.firstElementChild; n._src = MONTRES_LIVE.el._src; MONTRES_LIVE.el.replaceWith(n); MONTRES_LIVE.el = n; MONTRES_LIVE.cle = h; remplirMontres(racine, previewHtml); }
    return;
  }
  const srcSlot = slot._src || slot.outerHTML;
  const l = S.thread && S.live[S.thread.id], h = montresHtml(l?.montres, S.thread?.project_id || S.pid);
  if (MONTRES_LIVE.cle !== h || !MONTRES_LIVE.el) { const t = document.createElement('template'); t.innerHTML = h || '<div></div>'; MONTRES_LIVE.el = t.content.firstElementChild; MONTRES_LIVE.cle = h; }
  MONTRES_LIVE.el._src = srcSlot; // la fusion suivante reconnaît la place (même HTML de départ) et garde les cadres
  if (MONTRES_LIVE.el !== slot) slot.replaceWith(MONTRES_LIVE.el);
  remplirMontres(racine, previewHtml);
}
function redrawLive() {
  const v = $('#view'), el = v && v.querySelector('#conv-live');
  if (!el || S.tab !== 'conv' || S.special || !S.thread) return renderConv(v);
  const ancre = DEF.colle ? null : DEF.ancre || lireAncre(v);
  const live = S.live[S.thread.id], h = live ? liveHtml(live) : '';
  // Fusion bloc par bloc, jamais tout le HTML d'un coup : une image ou une page intégrée déjà là n'est ni recréée ni
  // rechargée à chaque morceau de texte (elle clignotait).
  if (el._inner !== h) { const t = document.createElement('template'); t.innerHTML = h; fusionnerDom(el, t.content); el._inner = h; poserMontresLive(el); decorerCommandes(el); elargirTableaux(v); }
  placer(v, ancre);
  boutonBas(v);
}

// Message envoyé, affiché tout de suite (comme l'appli Claude) : « envoi… », puis remplacé par le vrai message ;
// en cas d'échec, « non envoyé » avec Réessayer.
function msgEnvoiHtml(m) {
  // Même bulle que les messages envoyés (pas la carte « .envoi » des messages proposés par un agent), atténuée.
  // « echec » reste aussi en classe simple (sélecteur historique de la bulle en échec).
  const ech = m._etat === 'echec';
  return `<div class="m-user-wrap m-${m._etat}${ech ? ' echec' : ''}${m._file && S.busy.has(m.thread_id) ? ' m-file' : ''}"><span class="m-menu" aria-hidden="true" style="visibility:hidden"></span><div class="m-user">${esc(m.content)}</div><span class="m-etat${ech ? ' err' : ''}">${ech ? `<span title="${esc(m._err || '')}">non envoyé</span> · <button class="lien-btn" data-reessayer="${m.id}">Réessayer</button>` : '<span class="m-points" aria-hidden="true"><i></i><i></i><i></i></span>envoi…'}</span></div>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-reessayer]'); if (!b) return;
  const m = S.messages.find(x => x.id === b.dataset.reessayer); if (!m) return;
  // Même bulle : elle repasse en « envoi… » sur place, puis devient le message confirmé.
  send(m.content, m);
});
// ---------- Défilement du fil ----------
// Deux états seulement. « Collé » : l’utilisateur est en bas, la vue y reste quoi qu'il arrive (texte qui s'écrit, outils,
// images qui arrivent, blocs qui s'ouvrent, clavier du téléphone). « Remonté » : le message qu'il lit reste au pixel
// près à la même place. On ne passe de l'un à l'autre que par un geste de l’utilisateur (molette, doigt, clavier, barre de
// défilement), jamais à cause d'un redessin.
const DEF = { colle: true, ancre: null, tid: undefined, intention: 0, doigt: false, barre: false, prog: null, conv: null, ro: null, dernier: 0 };
const SEUIL_COLLE = 48;
const convActive = v => !!v && S.tab === 'conv' && !S.special && !!v.firstElementChild?.classList.contains('conv');
// Le premier message qui commence dans la vue (à défaut, celui qui la traverse) et sa distance au haut de la vue.
function lireAncre(v) {
  const r0 = v.getBoundingClientRect();
  let coupe = null;
  for (const el of v.querySelectorAll('.conv > [data-cle]')) {
    const r = el.getBoundingClientRect();
    if (el.dataset.cle === 'plus' || r.height === 0 || r.bottom <= r0.top) continue; // le bouton « plus anciens » n'est pas une ancre
    if (r.top >= r0.top - 1) return { cle: el.dataset.cle, dec: r.top - r0.top };
    coupe ||= { cle: el.dataset.cle, dec: r.top - r0.top };
    if (r.top > r0.bottom) break;
  }
  return coupe;
}
function placer(v, ancre = DEF.ancre) {
  if (!convActive(v)) return;
  if (DEF.colle) {
    const bas = v.scrollHeight - v.clientHeight;
    if (Math.abs(v.scrollTop - bas) > 0.5) { v.scrollTop = bas; DEF.prog = v.scrollTop; }
    DEF.ancre = null;
  } else {
    const el = ancre && v.querySelector(`.conv > [data-cle="${CSS.escape(ancre.cle)}"]`);
    if (el) { const d = el.getBoundingClientRect().top - v.getBoundingClientRect().top - ancre.dec; if (Math.abs(d) >= 0.5) { v.scrollTop += d; DEF.prog = v.scrollTop; } }
    // L'ancre est gardée telle quelle (même message, même écart voulu) : la relire après chaque correction ferait
    // dériver la vue des arrondis de scrollTop, quelques dixièmes de pixel à chaque fois.
    DEF.ancre = el ? ancre : lireAncre(v);
  }
  DEF.dernier = v.scrollTop;
}
function surveillerVue(v) {
  if (v._defile) { if (DEF.conv !== v.firstElementChild) { if (DEF.conv) DEF.ro?.unobserve(DEF.conv); DEF.conv = v.firstElementChild; DEF.ro?.observe(DEF.conv); } return; }
  v._defile = true;
  const geste = () => { DEF.intention = performance.now() + 300; };
  const quitterBas = () => { if (convActive(v) && v.scrollHeight > v.clientHeight + 1) { DEF.colle = false; DEF.ancre = lireAncre(v); } };
  v.addEventListener('wheel', e => { geste(); if (e.deltaY < 0) quitterBas(); }, { passive: true });
  let y0 = null;
  v.addEventListener('touchstart', e => { DEF.doigt = true; y0 = e.touches[0]?.clientY ?? null; geste(); }, { passive: true });
  v.addEventListener('touchmove', e => { geste(); const y = e.touches[0]?.clientY; if (y0 != null && y - y0 > 8) quitterBas(); }, { passive: true });
  const finDoigt = () => { DEF.doigt = false; geste(); };
  v.addEventListener('touchend', finDoigt, { passive: true }); v.addEventListener('touchcancel', finDoigt, { passive: true });
  // Barre de défilement : le clic tombe sur la vue elle-même, pas sur un message.
  v.addEventListener('pointerdown', e => { if (e.target === v && e.pointerType === 'mouse') { DEF.barre = true; geste(); } });
  addEventListener('pointerup', () => { if (DEF.barre) { DEF.barre = false; geste(); } });
  document.addEventListener('keydown', e => {
    if (!convActive(v) || e.target.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
    if (!['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' '].includes(e.key)) return;
    geste(); if (['PageUp', 'ArrowUp', 'Home'].includes(e.key) || (e.key === ' ' && e.shiftKey)) quitterBas();
  });
  v.addEventListener('scroll', () => {
    if (!convActive(v)) return;
    const d = v.scrollHeight - v.scrollTop - v.clientHeight;
    const prog = DEF.prog != null && Math.abs(v.scrollTop - DEF.prog) < 1; DEF.prog = null;
    const geste = !prog && (DEF.doigt || DEF.barre || performance.now() < DEF.intention);
    if (geste) {
      DEF.intention = Math.max(DEF.intention, performance.now() + 150); // l'élan (inertie) continue le geste
      if (v.scrollTop < DEF.dernier - 1 && d > 4) DEF.colle = false;
      else if (d < SEUIL_COLLE && v.scrollTop >= DEF.dernier - 1) DEF.colle = true;
    } else if (d <= 2) DEF.colle = true;
    // Remontée qui ne vient ni de nous ni d'un contenu qui rétrécit (geste non vu, ex. défilement d'accessibilité) :
    // c'est l’utilisateur qui remonte. Un contenu qui grandit, lui, ne fait jamais baisser scrollTop.
    else if (!prog && DEF.colle && v.scrollTop < DEF.dernier - 1 && d > SEUIL_COLLE) DEF.colle = false;
    DEF.dernier = v.scrollTop;
    // Nouvelle position de lecture seulement quand c'est l’utilisateur qui défile (pas nos corrections ni le navigateur).
    DEF.ancre = DEF.colle ? null : geste || !DEF.ancre ? lireAncre(v) : DEF.ancre;
    boutonBas(v);
  }, { passive: true });
  // Tout changement de taille (contenu ou vue : image chargée, bloc déplié, clavier, rotation) est corrigé avant
  // l'affichage de l'image suivante.
  if ('ResizeObserver' in window) {
    DEF.ro = new ResizeObserver(() => { if (convActive(v)) { elargirTableaux(v); placer(v); boutonBas(v); } });
    DEF.ro.observe(v); DEF.conv = v.firstElementChild; DEF.ro.observe(DEF.conv);
  }
  v.addEventListener('load', () => { if (convActive(v)) placer(v); }, true); // images (filet si ResizeObserver absent)
}
function boutonBas(v) {
  let b = document.getElementById('vers-bas');
  const loin = convActive(v) && !DEF.colle && v.scrollHeight - v.scrollTop - v.clientHeight > 120;
  if (!loin) { b?.remove(); return; }
  if (!b) {
    b = document.createElement('button'); b.id = 'vers-bas'; b.className = 'btn';
    // Retour en bas tout de suite : saut direct à un écran du bas, puis glissé court (un long glissé sur tout le fil
    // laissait la vue à mi-chemin une seconde) ; sans animation si le système demande moins de mouvement.
    b.onclick = () => {
      DEF.colle = true; DEF.ancre = null;
      const bas = v.scrollHeight - v.clientHeight;
      if (bas - v.scrollTop > v.clientHeight) { v.scrollTop = bas - v.clientHeight / 2; DEF.prog = v.scrollTop; }
      v.scrollTo({ top: v.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); b.remove();
    };
    v.parentElement.append(b);
  }
  const live = S.thread && S.live[S.thread.id];
  const t = live ? '↓ Jacquard écrit…' : '↓ Nouveaux messages';
  if (b.textContent !== t) b.textContent = t;
}

// « Te montre x » n'est pas une étape : le fichier montré est affiché en place dans la réponse (web/montres-chat.js).
const MONTRE = t => /(^|__)afficher_fichier$/.test(t.name || '') && !t.error;
function stepsHtml(tools = [], running = false, msgId = null, cle = null) {
  tools = tools.filter(t => !MONTRE(t));
  if (!tools.length) return '';
  // Sous-agents internes de Claude (Agent/Task) : leurs outils rangés sous eux (web/sous-agents.js, fiche b1b01601b4e7).
  const ligne = (t, dernier) => {
    // Un refus du garde n'est pas une panne : affiché à part (orange, « refusé par le garde »).
    const refus = t.error && /Garde (?:Jacquard|Jacquard)|refusé par le garde|blocked by|denied/i.test(t.result || '');
    const st = refus ? 'refus' : t.error ? 'err' : ((running && dernier && t.result === undefined) || t.sousAgent?.etat === 'en_cours' && running) ? 'run' : 'done';
    if (t.sousAgent) t = { ...t, phrase: phraseSousAgent(t.sousAgent) };
    const detail = detailEtape(t);
    const annulable = msgId && !running && !t.error && /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(t.name);
    // Erreur : sa raison en clair sur la ligne même (01/12 soir : « 3 erreurs » sans dire lesquelles).
    const raison = st === 'err' ? String(t.result || '').replace(/^(Error|Erreur)\s*:\s*/i, '').replace(/<\/?[a-z_-]+>/gi, '').split('\n').map(l => l.trim()).find(Boolean)?.slice(0, 110) || 'erreur' : '';
    return `<details class="step ${st}" ${ouv('s' + t.id)}><summary><span class="bullet"></span>${esc(t.phrase || t.name)}${raison ? `<span class="step-err"> — ${esc(raison)}</span>` : ''}${refus ? '<span class="refus-tag">refusé par le garde</span>' : ''}${annulable ? `<button class="step-annuler" data-annuler="${msgId}" data-depuis="${esc(t.id)}" title="Revenir avant cette étape (elle et les suivantes sont défaites)">↶</button>` : ''}</summary>${detail ? `<pre>${esc(detail.slice(0, 3000))}</pre>` : ''}${t.enfants?.length ? `<div class="steps steps-sa">${t.enfants.map((e, k) => ligne(e, k === t.enfants.length - 1)).join('')}</div>` : ''}</details>`;
  };
  const groupes = grouperSousAgents(tools);
  // Étapes semblables à la suite (même outil, sans erreur ni sous-agent), 3 ou plus : UNE ligne repliable
  // (« Lit contexte.md · 8 fois », « Lit a.md, b.md et 6 autres »), le détail de chacune au clic (07/12).
  const paquets = [];
  for (const t of groupes) {
    const p = paquets.at(-1), seul = t.sousAgent || t.error || t.enfants?.length;
    if (p && !seul && !p.seul && p.l[0].name === t.name) p.l.push(t); else paquets.push({ l: [t], seul });
  }
  const resumePaquet = l => {
    const ph = l.map(t => t.phrase || t.name);
    if (ph.every(x => x === ph[0])) return `${ph[0]} · ${l.length} fois`;
    const v = ph[0].split(' ')[0];
    if (!ph.every(x => x.split(' ')[0] === v)) return `${ph[0]} et ${l.length - 1} autres`;
    const objets = [...new Set(ph.map(x => x.slice(v.length + 1)))];
    return `${v} ${objets.slice(0, 2).join(', ')}${objets.length > 2 ? ` et ${objets.length - 2} autre${objets.length > 3 ? 's' : ''}` : ''}${objets.length < l.length ? ` · ${l.length} fois` : ''}`;
  };
  const lignes = paquets.map((p, i) => {
    const dernier = i === paquets.length - 1;
    if (p.l.length < 3) return p.l.map((t, j) => ligne(t, dernier && j === p.l.length - 1)).join('');
    const st = running && dernier && p.l.at(-1).result === undefined ? 'run' : 'done';
    return `<details class="step step-paquet ${st}" ${ouv('p' + (p.l[0].id || '') + (msgId || cle || ''))}><summary><span class="bullet"></span>${esc(resumePaquet(p.l))}</summary><div class="steps steps-sa">${p.l.map((t, j) => ligne(t, dernier && j === p.l.length - 1)).join('')}</div></details>`;
  }).join('');
  if (tools.length === 1) return `<div class="steps">${lignes}</div>`;
  // Comme Claude Code : toutes les actions tiennent sur UNE ligne repliée (« 7 actions · dernière action »),
  // le détail au clic. En direct, la ligne montre l'action en cours.
  const n = k => tools.filter(t => k === 'refus' ? t.error && /Garde (?:Jacquard|Jacquard)|refusé par le garde|blocked by|denied/i.test(t.result || '') : t.error).length;
  const nRefus = n('refus'), nErr = n('err') - nRefus;
  const der = tools.at(-1);
  const enCours = running && der.result === undefined;
  const resume = `${tools.length} actions${enCours ? ` · ${esc(der.phrase || der.name)}` : ''}${nErr ? ` · <span class="sp-err">${nErr} erreur${nErr > 1 ? 's' : ''}</span>` : ''}${nRefus ? ` · <span class="sp-refus">${nRefus} refus du garde</span>` : ''}`;
  return `<details class="steps-pli ${enCours ? 'run' : nErr ? 'err' : 'done'}" ${ouv(cle || 'g' + (msgId || 'live'))}><summary><span class="bullet"></span><span class="sp-t">${resume}</span></summary><div class="steps">${lignes}</div></details>`;
}

// Blocs dépliés (consigne, raisonnement, étapes) : leur état est gardé, pour qu'ils ne se replient pas à chaque mot écrit par l'agent.
S.ouverts = new Set((() => { try { return JSON.parse(localStorage.getItem('ouverts') || '[]'); } catch { return []; } })());
const ouv = k => `data-k="${k}"${S.ouverts.has(k) ? ' open' : ''}`;
// Repères longs (résumé du contexte, passation) : repliés à chaque ouverture du fil ; un dépliage ne vaut que le temps de
// la page (survit aux re-rendus, pas au rechargement), pour qu'un bloc déplié une fois ne s'affiche plus jamais en entier.
S.ouvertsPage = new Set();
const ouvPage = k => `data-kp="${k}"${S.ouvertsPage.has(k) ? ' open' : ''}`;
document.addEventListener('toggle', e => { const k = e.target?.dataset?.kp; if (k) e.target.open ? S.ouvertsPage.add(k) : S.ouvertsPage.delete(k); }, true);
document.addEventListener('toggle', e => { const k = e.target?.dataset?.k; if (!k) return; e.target.open ? S.ouverts.add(k) : S.ouverts.delete(k); try { localStorage.setItem('ouverts', JSON.stringify([...S.ouverts].slice(-300))); } catch {} }, true);
// États d'un accord différé (server/accords.mjs).
const ETAT_ACCORD = { faite: 'fait', ecartee: 'plus besoin', ouverte: 'en attente', en_cours: 'exécution…', validee: 'validée, l’agent la refait', executee: 'exécutée', echec: 'échec', refusee: 'refusée', expiree: 'expirée' };
// Relance après un oui / non sur une carte « En attente de toi » (« [Demande Q12 VALIDÉE par l’utilisateur] … ») : consigne pour
// l'agent seul (04/12, l’utilisateur : « quand j'accepte, j'ai l'impression d'envoyer un message ») ; l'état reste sur la carte.
const CONSIGNE_AGENT = /^\s*(?:\[Demande Q\d+ (?:VALIDÉE|REFUSÉE|validée par l’utilisateur)[^\]]*\][\s\S]*|\((?:Compte rendu ci-dessus|Message automatique ci-dessus|Le projet « [^»]*» t'a écrit ci-dessus)[\s\S]*\)|La tâche #\d+ est terminée \(voir ci-dessus\)\. Suite prévue :[\s\S]*)\s*$/;
function msgHtml(m, rg = null, enFileIci = false) {
  const meta = metaDe(m);
  // Événements du fil (résumé, passation, retour arrière, budget) et messages archivés par un retour arrière.
  if (m.role === 'evenement') return evenementHtml(m, meta);
  if (m.masque && !S.voirMasques.has(m.masque)) return '';
  const menu = `<button class="m-menu" data-msg-menu="${m.id}" title="Revenir ici, résumer jusqu’ici ou à partir d’ici">${ic('dots')}</button>`;
  if (m.role === 'user') {
    if (m.author === 'proprio') {
      // Pièces jointes : vignettes cliquables au lieu de la ligne technique ajoutée pour l'agent.
      const pj = m.content.match(/\n*\[Pièces jointes, dans le dossier du projet : (.+?)\. Lis-les avec Read si besoin\.\]\s*$/);
      const texte = pj ? m.content.slice(0, pj.index) : m.content;
      const vign = pj ? `<div class="m-pj">${pj[1].split(', ').map(c => { const nom = c.split('/').pop().replace(/^\d{4}-\d\d-\d\d-\d\d-\d\d-\d\d-/, ''); return IMAGE.test(c) ? `<img class="m-pj-img" data-preview="${esc(c)}" src="/api/projects/${encodeURIComponent(S.pid)}/brut?chemin=${encodeURIComponent(c)}" alt="${esc(nom)}" loading="lazy">` : `<span class="fcard" data-preview="${esc(c)}"><span class="t">${esc((nom.split('.').pop() || '').toUpperCase().slice(0, 4))}</span><span class="n">${esc(nom)}</span></span>`; }).join('')}</div>` : '';
      // Écrit pendant une réponse : « en file » sous la réponse en cours, puis placé après elle avec une petite mention.
      const pendant = meta?.en_cours_de_tour;
      // (Livré à l'agent : il est dans le fil, plus modifiable ; avant, il est dans la liste « en attente » plus bas.)
      // Lu en cours de route (lu_en_route) : déjà à sa place, entre le début de la réponse et sa suite.
      const etat = enFileIci ? '<span class="m-etat" title="Écrit pendant la réponse : Jacquard l’a reçu au dernier point d’arrêt entre deux outils">lu par Jacquard ✓</span>'
        : meta?.lu_en_route ? '<span class="m-etat" title="Écrit pendant la réponse : Jacquard l’a lu ici, entre deux outils, et a continué en en tenant compte">lu pendant la réponse</span>'
        : meta?.avec_reprise ? '<span class="m-etat" title="Écrit pendant le tour coupé par le délai : parti avec la reprise automatique">parti avec la reprise</span>'
        : pendant && rg?.get(m) !== m.id ? '<span class="m-etat" title="Écrit pendant la réponse ci-dessus : Jacquard l’a lu en cours de route">lu pendant la réponse</span>' : '';
      const reac = reactionsHtml(m, meta);
      return `<div class="m-user-wrap${enFileIci ? ' m-file' : ''}${etat ? ' m-pendant' : ''}" data-mid="${m.id}">${m.masque ? '' : menu}${m.masque || enFileIci ? '' : boutonRestaurer(m)}${vign}${texte.trim() ? `<div class="m-user">${esc(texte)}</div>` : ''}${heureHtml(m.created_at, esc)}${reac}${etat}${marqueMode(m)}</div>`;
    }
    // Décision à options posée par l'agent : une carte avec les choix, la recommandation, et une réponse libre.
    if (meta?.choix) {
      const c = meta.choix;
      const msgDeja = c.reponse ? formaterDejaRepondu(c) : '';
      const idxChoisi = c.option_index || (c.reponse && /^Mon choix\s*:\s*(\d+)\./i.exec(c.reponse)?.[1] ? Number(/^Mon choix\s*:\s*(\d+)\./i.exec(c.reponse)[1]) : null);
      return `<div class="choix${c.reponse ? ' repondue' : ''}" data-choix-card="${m.id}"${msgDeja ? ` data-deja-rep="${esc(msgDeja)}"` : ''}><div class="choix-q">${esc(c.question)}</div>${c.pourquoi ? `<div class="choix-p">${esc(c.pourquoi)}</div>` : ''}
        <div class="choix-o">${c.options.map((o, i) => `<button class="choix-b${i + 1 === c.recommande ? ' reco' : ''}${idxChoisi === i + 1 ? ' choisi' : ''}" data-choix="${m.id}|${i + 1}" ${c.reponse ? 'disabled' : ''}><span class="num">${i + 1}</span><span class="choix-t"><span class="choix-l1"><b>${esc(o.titre)}</b>${i + 1 === c.recommande ? '<span class="choix-r">Recommandé</span>' : ''}</span>${o.detail ? `<span class="choix-d">${esc(o.detail)}</span>` : ''}</span></button>`).join('')}</div>
        ${!c.reponse && c.continue_sur ? `<div class="choix-suite">Jacquard continue sur l’option ${c.continue_sur} en attendant ; choisis-en une autre et il s’adapte.</div>` : !c.reponse && c.attend ? '<div class="choix-suite attend">Choix irrémédiable : le fil attend ta réponse.</div>' : ''}
        ${c.reponse ? `<div class="choix-rep">✓ ${esc(msgDeja)}</div>` : `<form class="choix-f" data-choixf="${m.id}"><input placeholder="Ou réponds autrement…" autocomplete="off"><button class="btn sm" aria-label="Envoyer">${ic('up')}</button></form>`}</div>`;
    }
    // Consigne de relance écrite pour l'agent seul (« (Compte rendu ci-dessus. Suite prévue : …) », « (Message automatique
    // ci-dessus : …) ») : rien pour l’utilisateur, elle n'est pas affichée (01/12 : « pas de lignes techniques »). Gardée en base.
    if (CONSIGNE_AGENT.test(m.content || '')) return '';
    // Avis écrit pour l'agent qui a un résumé pour l’utilisateur (13/12, « remise à plus tard ») : une ligne courte, le texte complet au survol.
    const resumeAgent = meta?.pour_agent?.resume || (String(m.content || '').match(/^\[(Q\d+ remise à plus tard)\][^,:]*?(, jusqu’au .+?)?\s+:\s+«/) || []).slice(1).join('');
    if (resumeAgent) return `<div class="m-ev ev-court" title="${esc(m.content)}"><span class="m-ev-l"></span>${ic('clock')}<span class="ev-t">${esc(resumeAgent)}</span><span class="m-ev-l"></span></div>`;
    // Messages internes (relances, retours de fils, consignes, messages entre projets) : une ligne repliée, comme les
    // sous-agents de Claude Code ; on déplie pour lire le détail.
    const from = nomRelais(m.author) ? `Relais ${esc(nomRelais(m.author))}` : m.author.startsWith('projet:') ? (m.author === `projet:${S.pid}` ? 'Consigne' : `Projet ${esc(projById(m.author.slice(7))?.name || m.author.slice(7))}`) : 'Jacquard';
    const texte = m.content.replace(/^📨 [^\n]*\n\n/, '');
    // Titre d'une ligne lisible (01/12 soir : « Consigne ## But » montrait le Markdown brut) : marques retirées, et un
    // simple intertitre (« ## But ») suivi de sa première ligne (« But : créer une animation… »).
    const net = l => l.replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/, '').replace(/\*\*|__|`/g, '').trim();
    const lignesT = texte.split('\n').filter(l => l.trim());
    const t0 = lignesT[0] || '', t1 = lignesT.slice(1).find(l => !/^\s*#{1,6}\s/.test(l)) || '';
    // Retour d'un fil (« ✓ Le fil « X » (projet P) a répondu — NON VÉRIFIÉ : … — [ouvrir le fil](…) : ») : la ligne dit
    // seulement « Le fil « X » a répondu » (01/12 nuit, « NON VÉRIFIÉ : planche PNG jamais regardée » vu par l’utilisateur : le
    // contrôle de preuve est pour Jacquard ; le détail reste en dépliant).
    const retourFil = l => l.replace(/^(\S*\s*(?:Le fil|Suite du fil) « [^»]*»)(?: \(projet [^)]*\))?([^—]*?)(?: — .*)?\s*:?\s*$/u, (x, a, b) => `${a}${b.replace(/\s*\((?:après|tests)[^)]*\)/g, '')}`.trim());
    const titre = /^\s*#{1,6}\s/.test(t0) && t1 ? `${net(t0)} : ${net(t1)}` : retourFil(net(t0));
    const ok = /^✓/.test(titre), ko = /^(⚠|⚠️)/.test(titre);
    return `<details class="m-int ${ok ? 'ok' : ko ? 'ko' : ''}" data-mid="${m.id}" ${ouv('i' + m.id)}><summary>${ic(m.author.startsWith('projet:') ? 'mail' : 'hub')}<span class="m-int-de">${from}</span><span class="m-int-t">${esc(titre.replace(/^[✓⚠️]+\s*/u, '').slice(0, 140))}</span><span class="time" title="${esc(dateComplete(m.created_at))}">${hhmm(m.created_at)}</span></summary><div class="m-body">${md(texte)}</div></details>`;
  }
  if (m.author === 'verificateur') {
    const v = meta?.verdict || {};
    const cls = v.regles_respectees === false ? 'alerte' : v.complet ? 'ok' : 'ko';
    // Replié par défaut sur une ligne : agent · modèle · verdict ; un clic déplie (et le choix est retenu).
    const verdict = v.regles_respectees === false ? (v.probleme || 'Alerte de vérification') : v.reserves ? 'Fini avec réserves' : v.complet ? 'complet ✓' : 'incomplet';
    return `<details class="m-verif m-pli ${cls}" data-mid="${m.id}" ${ouv('v' + m.id)}><summary>${ic('shield')}<span class="tag">Vérification</span><span class="m-pli-t">${esc(verdict)}</span><span class="muted">${m.model ? `<span class="tech">${esc(m.model)} · </span>` : ''}${hhmm(m.created_at)}</span></summary><div class="m-body">${md(m.content)}</div></details>`;
  }
  const urlsAttr = Array.isArray(meta?.urls_ouvertes) && meta.urls_ouvertes.length ? ` data-urls-ouvertes="${esc(JSON.stringify(meta.urls_ouvertes))}"` : '';
  // Fil de tâche : les comptes rendus intermédiaires des agents sont repliés ; seul le dernier reste ouvert.
  if (S.thread?.kind === 'tache' && m.role === 'assistant' && m.id !== S.messages.filter(x => x.role === 'assistant' && x.author !== 'verificateur').at(-1)?.id) {
    const premiere = (m.content.split('\n').find(l => l.trim()) || '').replace(/[#*`>]/g, '').slice(0, 120);
    return `<details class="m-pli" data-mid="${m.id}"${urlsAttr} ${ouv('a' + m.id)}><summary>${ic('chat')}<span class="tag">${esc(provName(m.author))}${m.model ? `<span class="tech"> · ${esc(m.model)}</span>` : ''}</span><span class="m-pli-t">${esc(premiere)}</span><span class="muted">${hhmm(m.created_at)}</span></summary><div class="m-body">${md(m.content)}</div></details>`;
  }
  const tools = meta?.tools || [];
  const u = meta?.usage;
  // Le cache relu coûte environ dix fois moins : affiché à part (« 201 k tokens dont 147 k en cache »).
  const compacte = meta?.compacte ? ` · <span class="tag" title="Le fil était devenu long : la suite repart d'un résumé (le détail reste lisible ici et dans l'archive)">contexte résumé (${meta.compacte} k)</span>` : '';
  // Allègement (30/11) : durée, tokens et contexte résumé sont des détails techniques (.tech) ; un arrêt reste visible.
  const techCout = compacte + usageLigne(u);
  const arret = meta?.arret ? ` · <span class="tag warn">${meta.arret === 'budget' ? 'arrêt : budget' : meta.arret === 'contexte' ? 'arrêt : contexte plein' : 'arrêt'}</span>` : '';
  return `<div class="m-bot" data-mid="${m.id}"${urlsAttr}><div class="m-who"><span class="tag ${isLocal(m.author) ? 'local' : ''}">${esc(provName(m.author))}${m.model ? `<span class="tech"> · ${esc(m.model)}</span>` : ''}</span>${badgeModele(u)}<span class="time m-heure-bot" title="${esc(dateComplete(m.created_at))}">${hhmm(m.created_at)}<span class="tech">${meta?.duree_ms ? ` · ${(meta.duree_ms / 1000).toFixed(1)} s` : ''}${techCout}</span>${arret}</span>${techCout || meta?.duree_ms || m.model ? boutonTech() : ''}${m.masque ? '' : menu}</div>
    ${m.thinking && !sansTexte(m.thinking) ? `<details class="think" ${ouv('r' + m.id)}><summary>Raisonnement</summary><pre>${esc(m.thinking)}</pre></details>` : ''}
    ${stepsHtml(tools, false, m.id)}${filsHtml(m.thread_id, m.id)}${delegCards(tools)}${corpsReponse(m)}${montresHtml(meta?.montres, m.project_id || S.thread?.project_id || S.pid)}${meta?.echec && m.id === S.messages.filter(x => x.role === 'assistant').at(-1)?.id && !S.busy.has(m.thread_id) ? `<div class="m-relancer"><button class="btn sm primary" data-ag-relancer="${esc(m.thread_id)}" title="Refaire la dernière demande de ce fil (banc réel, 30/11 : rien ne permettait de relancer un fil en échec depuis le fil lui-même)">Relancer</button></div>` : ''}${fileCards(tools, meta?.montres)}${modifsHtml(m, tools)}${m.masque ? '' : `<div class="m-pied">${avisHtml(m, meta)}${reactionsHtml(m, meta)}</div>`}<button class="apprendre" data-apprendre="${m.id}" title="Transformer la méthode de cette réponse en skill réutilisable (proposée, tu valides)">↳ en faire une skill</button>${tools.some(t => /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(t.name) && !t.error) ? `<button class="annuler" data-annuler="${m.id}" title="Remettre les fichiers comme avant cette réponse">↶ Annuler ces modifications</button>` : ''}</div>`;
}
// Réactions (01/12, « comme Claude ») : une pastille cliquable par emoji (« 👍 2 »), en surbrillance si l’utilisateur y est ;
// un clic s'y joint ou se retire ; ☺+ en ajoute une (choix court). Sans réaction : seul ☺+, au survol (ou par le menu ⋯).
const EMOJIS_REAC = ['👍', '👎', '❤️', '😄', '🎉', '🙏', '👀', '✅', '🔥', '🤔', '👌', '🚀', '💡', '⚠️'];
function reactionsHtml(m, meta) {
  const l = Array.isArray(meta?.reactions) ? meta.reactions : [];
  const groupes = new Map();
  for (const r of l) { if (!groupes.has(r.e)) groupes.set(r.e, []); groupes.get(r.e).push(r.par || 'jacquard'); }
  const qui = p => p === 'proprio' ? 'toi' : 'Jacquard';
  const pastilles = [...groupes].map(([e, par]) => {
    const moi = par.includes('proprio');
    const titre = e === '👀' && par.includes('jacquard') && !moi ? 'Jacquard y travaille' : `${par.map(qui).join(' et ')}${moi ? ' (clique pour retirer)' : ' (clique pour t’y joindre)'}`;
    const acc = accuseDe(e, par); // fiche 13 : « vu, je m’y mets » / « fait » écrits, plus un simple emoji
    if (acc) return `<button type="button" class="reac accuse accuse-${acc.classe}" data-reac="${m.id}" data-e="${esc(e)}" title="${esc(acc.mot === 'fait' ? 'Jacquard a fini' : 'Jacquard a vu ton message et s’y met')}" aria-pressed="false"><span class="reac-e">${esc(e)}</span><span class="reac-t">${esc(acc.mot)}</span></button>`;
    return `<button type="button" class="reac${moi ? ' moi' : ''}" data-reac="${m.id}" data-e="${esc(e)}" title="${esc(titre)}" aria-pressed="${moi}"><span class="reac-e">${esc(e)}</span><span class="reac-n">${par.length}</span></button>`;
  }).join('');
  return `<div class="m-reac${l.length ? '' : ' vide'}">${pastilles}<button type="button" class="reac-plus" data-reac-plus="${m.id}" title="Ajouter une réaction" aria-label="Ajouter une réaction"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c.9 1.2 2.1 1.8 3.5 1.8s2.6-.6 3.5-1.8"/><path d="M9 9.5h.01M15 9.5h.01"/></svg><span aria-hidden="true">+</span></button></div>`;
}
// Avis sous chaque réponse (02/12, « il faut pouvoir mettre ça aussi dans Jacquard, et il faudrait souvent demander à
// l'utilisateur s'il a aimé le travail », puis « une note sur 5 plutôt que pouce en haut ou en bas ») : 5 étoiles,
// toujours là et discrètes ; sous la dernière réponse d'un vrai travail (fichiers produits ou montrés, longue réponse),
// Jacquard demande « Note ce travail ». 3 étoiles ou moins ouvrent « Qu'est-ce qui n'allait pas ? ». Sans note, l'avis est
// déduit du message suivant (server/avis.mjs) ; une mauvaise note part à Jacquard Évolution.
const ETOILE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="m12 3.2 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8Z"/></svg>';
const MOTS_ETOILES = ['', 'Raté', 'Pas terrible', 'Moyen', 'Bien', 'Parfait'];
function avisHtml(m, meta) {
  const a = meta?.avis?.source === 'bouton' && meta.avis.etoiles ? meta.avis : null;
  const derniere = m.id === S.messages.filter(x => x.role === 'assistant' && x.author !== 'verificateur' && !x.masque).at(-1)?.id && !S.busy?.has?.(m.thread_id);
  const tools = Array.isArray(meta?.tools) ? meta.tools : [];
  const travail = tools.some(t => !t.error && /^(Write|Edit|MultiEdit|NotebookEdit)$|ecrire_fichier|modifier_fichier|convertir_document|generer_image|afficher_fichier|video_monter|diagramme|animation_rendre|livrer_chantier/.test(String(t.name || ''))) || meta?.montres?.length || String(m.content || '').length > 1200;
  const demande = derniere && !a && travail;
  const e = a?.etoiles || 0;
  const q = a ? `<span class="m-avis-q">${e <= 3 && (a.commentaire || a.transmis) ? 'Noté : Jacquard Évolution s’en occupe.' : `Merci, noté ${e}/5.`}</span>` : demande ? '<span class="m-avis-q">Note ce travail</span>' : '';
  const etoiles = [1, 2, 3, 4, 5].map(k => `<button type="button" class="et${k <= e ? ' on' : ''}" data-avis="${m.id}" data-etoiles="${k}" aria-pressed="${k === e}" title="${k}/5 · ${MOTS_ETOILES[k]}${k === e ? ' (clique pour retirer)' : ''}" aria-label="${k} étoile${k > 1 ? 's' : ''} sur 5">${ETOILE}</button>`).join('');
  const form = S.avisOuvert === m.id && a && e <= 3 ? `<form class="m-avis-f" data-avis-f="${m.id}" data-etoiles="${e}"><input placeholder="${e === 3 ? 'Qu’est-ce qui manquait ?' : 'Qu’est-ce qui n’allait pas ?'} (facultatif)" value="${esc(a.commentaire || '')}" autocomplete="off" aria-label="Qu’est-ce qui n’allait pas ?"><button class="btn sm">Envoyer</button></form>` : '';
  // Étoiles d'abord, texte après : rien ne bouge sous la souris quand la note change.
  return `<div class="m-avis${demande ? ' demande' : ''}"><span class="etoiles${e ? ' note' : ''}" role="group" aria-label="Note de cette réponse">${etoiles}</span>${q}${form}</div>`;
}
async function donnerAvis(id, etoiles, commentaire = '', envoyer = false) {
  const m = S.messages.find(x => x.id === id); let meta = {}; try { meta = typeof m?.meta === 'string' ? JSON.parse(m.meta || '{}') : (m?.meta || {}); } catch {}
  const deja = meta?.avis?.source === 'bouton' ? meta.avis.etoiles || 0 : 0;
  const e = commentaire || envoyer ? etoiles : (deja === etoiles ? 0 : etoiles);   // recliquer la même étoile retire la note
  try { await api(`/api/messages/${id}/avis`, { method: 'POST', body: { etoiles: e, commentaire, envoyer } }); } catch (err) { return toast(err.message, 'bad'); }
  S.avisOuvert = e && e <= 3 && !commentaire && !envoyer ? id : null;
  if (commentaire) toast('Merci, c’est transmis à Jacquard Évolution.');
  await loadThread(S.thread.id); renderConv($('#view'));
  if (S.avisOuvert) $(`[data-avis-f="${id}"] input`)?.focus();
}
async function reagirMessage(id, e) {
  try { await api(`/api/messages/${id}/reaction`, { method: 'POST', body: { emoji: e } }); } catch (err) { return toast(err.message, 'bad'); }
  await loadThread(S.thread.id); renderConv($('#view'));
}
function choisirReaction(ancre, id) {
  popover(ancre, `<div class="pop-label">Réagir</div><div class="reac-choix">${EMOJIS_REAC.map(e => `<button class="pop-item reac-c" data-v="${e}" title="${e}">${e}</button>`).join('')}</div>`, e => e && reagirMessage(id, e));
}

// Fils et tâches lancés par l'agent : une carte compacte et cliquable chacun, avec l'état en direct.
function delegCards(tools = []) {
  const cartes = [];
  for (const t of tools) {
    if (t.error || !/mcp__jacquard__(lancer_fil|creer_tache)$/.test(t.name)) continue;
    let r = {}; try { r = JSON.parse(t.result || '{}'); } catch { const x = String(t.result || ''); for (const k of ['fil', 'projet', 'titre', 'id']) { const m = x.match(new RegExp(`"${k}":\\s*"?([^",}]+)`)); if (m) r[k] = m[1]; } }
    if (t.name.endsWith('lancer_fil') && r.fil) {
      if ((S.orch?.noeuds || []).some(n => n.id === r.fil)) continue; // affiché en ligne « ╰ » sous le message
      const actif = S.busy.has(r.fil);
      cartes.push(`<button class="dcard" data-thread-go="${esc(r.projet || '')}:${esc(r.fil)}">${ic('chat')}<span class="d-t">${esc(r.titre || t.phrase || 'Fil lancé')}</span><span class="d-p muted">${esc(projById(r.projet)?.name || r.projet || '')}</span><span class="d-s ${actif ? 'run' : 'done'}">${actif ? '<span class="pulse"></span>travaille' : 'voir'}</span></button>`);
    } else if (t.name.endsWith('creer_tache') && r.id) {
      cartes.push(`<button class="dcard" data-tab-go="taches">${ic('task')}<span class="d-t">Tâche #${esc(String(r.id))}</span><span class="d-p muted">${esc(t.phrase || '')}</span><span class="d-s">suivre</span></button>`);
    }
  }
  return cartes.length ? `<div class="dcards">${cartes.join('')}</div>` : '';
}
function fileCards(tools = [], montres = []) {
  const seen = new Set((montres || []).map(x => typeof x === 'string' ? x : x?.chemin).filter(Boolean)); // déjà affichés en place
  const f = tools.filter(t => t.fichier && !t.error && !seen.has(t.fichier) && seen.add(t.fichier));
  if (!f.length) return '';
  return `<div class="fcards">${f.map(t => { const nom = t.fichier.split('/').pop(); const ext = (nom.split('.').pop() || '').toUpperCase().slice(0, 4); return `<span class="fcard ${AP.rel === t.fichier ? 'on' : ''}" data-preview="${esc(t.fichier)}" title="${esc(t.fichier)}"><span class="t">${esc(ext)}</span><span class="n">${esc(nom)}</span></span>`; }).join('')}</div>`;
}
// Clé des blocs dépliés du tour en cours : propre à CE tour (07/12 : la clé commune « glive » gardait ouverts les 36 appels
// d'outils de tous les tours suivants, une fois le bloc déplié une seule fois).
const cleLive = l => `${S.thread?.id || ''}-${l.debut || 0}`;
function liveHtml(l) {
  return `<div class="m-bot"><div class="m-who"><span class="tag ${isLocal(l.provider) ? 'local' : ''}">${esc(provName(l.provider))}${l.model ? `<span class="tech"> · ${esc(l.model)}</span>` : ''}</span><span class="muted">${l.text ? 'écrit…' : l.tools.length ? 'travaille…' : 'réfléchit…'}</span><span class="muted live-conso">${consoTexte(S.conso[S.thread?.id])}</span>${boutonTech()}</div>
    ${l.thinking && !sansTexte(l.thinking) ? `<details class="think" ${ouv('rl-' + cleLive(l))}><summary>Raisonnement</summary><pre>${esc(l.thinking)}</pre></details>` : ''}
    ${stepsHtml(l.tools, true, null, 'gl-' + cleLive(l))}${filsHtml(S.thread?.id, null)}<div class="m-body caret">${md(nettoyerReponse(l.text))}</div>${l.montres?.length ? '<div class="m-montres-slot"></div>' : ''}</div>`;
}
const eur = x => x == null ? '—' : x.toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { style: 'currency', currency: 'EUR', minimumFractionDigits: x < 1 ? 3 : 2, maximumFractionDigits: x < 1 ? 3 : 2 });
const fmtTok = n => n >= 1e6 ? (n / 1e6).toFixed(1) + ' M' : n >= 1e3 ? Math.round(n / 1e3) + ' k' : String(n);

// Vue Tâches, dans l'esprit de la liste des fils de l'app Claude : groupes repliables, une ligne par élément,
// statut animé, résumé d'une ligne, heure relative, réponse directe depuis la liste, livrables en haut.
function ilYa(iso) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso)) / 1000;
  return s < 60 ? 'à l’instant' : s < 3600 ? `${Math.round(s / 60)} min` : s < 86400 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} j`;
}
function renderTasks(v) {
  const pr = S.proj, tasks = pr.taches, fils = pr.fils.filter(t => t.kind !== 'coordinateur' && t.kind !== 'tache');
  const ligne = it => `<div class="tl ${it.groupe}" ${it.tid ? `data-tl="${esc(it.tid)}"` : ''}>
      <span class="tl-ic ${it.statut}">${it.statut === 'run' ? '<span class="spin"></span>' : it.statut === 'avis' ? '!' : it.statut === 'ok' ? '✓' : '·'}</span>
      <div class="tl-main"><div class="tl-t">${esc(it.titre)}</div><div class="tl-s muted">${esc(it.resume || '')}</div>
        ${it.groupe === 'avis' && it.tid ? `<form class="tl-rep" data-rep="${esc(it.tid)}"><input placeholder="Répondre directement…" autocomplete="off"><button class="btn sm primary">Envoyer</button></form>` : ''}</div>
      <span class="tl-r muted">${ilYa(it.quand)}</span>${it.nonlu ? '<span class="tl-dot"></span>' : ''}
      ${it.actions || ''}</div>`;
  const items = [
    ...tasks.filter(t => t.etat !== 'annule').map(t => {
      const verdict = lireVerdictTache(t.verdict);
      const reserves = t.etat === 'fait' && verdict?.reserves;
      const groupe = ['bloque', 'alerte'].includes(t.etat) ? 'avis' : ['a_faire', 'en_cours', 'verification'].includes(t.etat) ? 'cours' : 'repos';
      return { groupe, statut: groupe === 'avis' ? 'avis' : ['en_cours', 'verification'].includes(t.etat) ? 'run' : reserves ? 'reserves' : t.etat === 'fait' ? 'ok' : 'wait', titre: `#${t.id} ${t.titre}`, tid: t.thread_id,
        resume: groupe === 'avis' ? bilanVerdictTache(verdict) || 'Voir la vérification' : reserves ? `Fini avec réserves · ${bilanVerdictTache(verdict)}` : `${ETATS[t.etat] || t.etat}${t.essais ? ` · essai ${t.essais}/${t.max_essais}` : ''}`, quand: t.updated_at,
        actions: groupe === 'avis' ? `<button class="btn sm" data-task-run="${t.id}">Relancer</button>` : '' };
    }),
    ...fils.map(t => ({ groupe: S.busy.has(t.id) ? 'cours' : 'repos', statut: S.busy.has(t.id) ? 'run' : 'idle', titre: t.title, tid: t.id, resume: S.busy.has(t.id) ? 'travaille…' : 'fil', quand: t.updated_at || t.created_at, nonlu: !!t.non_lus })),
  ];
  const groupes = [['avis', 'Attend ton avis'], ['cours', 'En cours'], ['repos', 'Au repos']];
  const livrables = (pr.donnees || []).filter(estLivrable).sort((a, b) => (b.modifie || '').localeCompare(a.modifie || '')).slice(0, 8);
  v.innerHTML = `<div class="tl-page">
    ${livrables.length ? `<div class="tl-livr"><div class="tl-lt">Livrables</div><div class="tl-lr">${livrables.map(f => { const ext = (f.nom.split('.').pop() || '').toUpperCase().slice(0, 4); return `<button class="tl-f" data-preview="donnees/${esc(f.nom)}" title="${esc(f.nom)}"><span class="tl-fx">${esc(ext)}</span><span class="tl-fn">${esc(f.nom)}</span></button>`; }).join('')}</div></div>` : ''}
    <form class="newtask" id="newtask"><input id="nt-titre" placeholder="Nouvelle tâche : un agent la fait, un vérificateur contrôle, Jacquard relance si besoin…" autocomplete="off"><button class="btn primary" type="submit">Lancer</button></form>
    ${groupes.map(([g, nom]) => { const l = items.filter(i => i.groupe === g); if (!l.length) return ''; const ferme = (S.tlFerme || {})[g];
      return `<div class="tl-g"><button class="tl-gh" data-tlg="${g}">${ferme ? '▸' : '▾'} ${nom} · ${l.length}</button>${ferme ? '' : l.map(ligne).join('')}</div>`; }).join('') || '<p class="muted" style="padding:16px">Rien pour l’instant.</p>'}
  </div>`;
  $$('[data-tlg]', v).forEach(b => b.onclick = () => { S.tlFerme = { ...(S.tlFerme || {}), [b.dataset.tlg]: !(S.tlFerme || {})[b.dataset.tlg] }; renderTasks(v); });
  $$('.tl[data-tl]', v).forEach(r => r.onclick = e => { if (e.target.closest('form, button')) return; go({ pid: S.pid, tid: r.dataset.tl }); });
  $$('[data-rep]', v).forEach(f => f.onsubmit = async e => { e.preventDefault(); const t = f.querySelector('input').value.trim(); if (!t) return; try { await api(`/api/threads/${f.dataset.rep}/messages`, { method: 'POST', body: { text: t, sel: 'auto' } }); f.querySelector('input').value = ''; toast('Réponse envoyée'); } catch (err) { toast(err.message, 'bad'); } });
  $$('[data-preview]', v).forEach(b => b.onclick = () => openPreview(S.pid, b.dataset.preview));
  $('#newtask').onsubmit = async e => { e.preventDefault(); const titre = $('#nt-titre').value.trim(); if (!titre) return; await api('/api/tasks', { method: 'POST', body: { project_id: S.pid, titre, consigne: titre, lancer: true, sel: S.sel } }); $('#nt-titre').value = ''; };
}
function taskCard(t) {
  const v = typeof t.verdict === 'string' ? JSON.parse(t.verdict || 'null') : t.verdict;
  const acts = [];
  if (['bloque', 'alerte'].includes(t.etat)) acts.push(`<button class="btn sm primary" data-task-run="${t.id}">Relancer</button>`, `<button class="btn sm" data-task-set="${t.id}:annule">Abandonner</button>`);
  if (t.thread_id) acts.push(`<button class="btn sm" data-thread="${t.thread_id}">Voir</button>`);
  return `<div class="task"><div class="tt">#${t.id} ${esc(t.titre)}</div>
    <div class="ts"><span class="state ${t.etat}">${esc(ETATS[t.etat] || t.etat)}</span>${t.essais ? `<span>essai ${t.essais}/${t.max_essais}</span>` : ''}${t.role ? `<span>${esc(t.role)}</span>` : ''}${t.depend_de && t.etat === 'a_faire' ? `<span>attend #${t.depend_de}</span>` : ''}</div>
    ${v?.manque?.length && !['fait', 'annule'].includes(t.etat) ? `<div class="ts">Reste : ${esc(v.manque.slice(0, 2).join(' ; '))}</div>` : ''}
    ${v?.probleme ? `<div class="ts" style="color:var(--bad)">${esc(v.probleme)}</div>` : ''}
    ${acts.length ? `<div class="ta">${acts.join('')}</div>` : ''}</div>`;
}

// ---------- Fichiers du projet : explorateur + aperçu ----------
const FX = { pid: null, chemin: '', fichier: null };
const TEXTE = /\.(md|txt|csv|json|ya?ml|log|py|js|mjs|ts|html|css|c|cpp|h|sh|svg|xml|ini|toml)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
const OFFICE = /\.(docx?|pptx?|xlsx?|odt|odp|ods)$/i;
async function renderData(v) {
  if (FX.pid !== S.pid) { FX.pid = S.pid; FX.chemin = ''; FX.fichier = null; }
  v.innerHTML = `<div class="explorer"><div class="ex-left">
      <div class="drop" id="drop" style="padding:12px;margin-bottom:8px">Glisse des fichiers ici (ils vont dans <code>donnees/</code>) ou <button class="btn sm" id="pickfile">choisis-les</button><input type="file" id="fileinput" multiple hidden></div>
      <div id="fx-list"></div></div>
    <div class="ex-right" id="fx-view"><p class="muted">Tous les fichiers du projet : ceux que tu déposes et ceux que les agents créent. Clique pour voir l'aperçu.${S.proj.project.sensible ? ' Projet sensible : modèles locaux uniquement.' : ''}</p></div></div>`;
  const drop = $('#drop');
  const up = async list => { for (const f of list) { await fetch(`/api/projects/${S.pid}/donnees?nom=${encodeURIComponent(f.name)}`, { method: 'POST', body: f }); } toast(`${list.length} fichier(s) ajouté(s)`); refreshProject(); fxList(); };
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); up([...e.dataTransfer.files]); };
  $('#pickfile').onclick = () => $('#fileinput').click();
  $('#fileinput').onchange = e => up([...e.target.files]);
  await fxList();
  if (FX.fichier) fxShow(FX.fichier);
}
async function fxList() {
  const el = $('#fx-list'); if (!el) return;
  const r = await api(`/api/projects/${encodeURIComponent(S.pid)}/fichiers?chemin=${encodeURIComponent(FX.chemin)}`).catch(e => ({ erreur: e.message }));
  if (r.erreur) { el.innerHTML = `<p class="muted">${esc(r.erreur)}</p>`; return; }
  const segs = FX.chemin ? FX.chemin.split('/') : [];
  el.innerHTML = `<div class="ex-path"><button data-fxp="">${esc(S.proj.project.name)}</button>${segs.map((x, i) => `/<button data-fxp="${esc(segs.slice(0, i + 1).join('/'))}">${esc(x)}</button>`).join('')}</div>` +
    (r.items.map(it => { const rel = (FX.chemin ? FX.chemin + '/' : '') + it.nom; return `<button class="item ${FX.fichier === rel ? 'active' : ''}" data-fxi="${esc(it.nom)}" data-dir="${it.dossier ? 1 : 0}">${ic(it.dossier ? 'folder' : 'file')}<span class="lbl">${esc(it.nom)}</span><span class="meta">${it.dossier ? '' : fmtTaille(it.taille)}</span></button>`; }).join('') || '<p class="muted">Dossier vide.</p>');
  $$('[data-fxp]', el).forEach(b => b.onclick = () => { FX.chemin = b.dataset.fxp; fxList(); });
  $$('[data-fxi]', el).forEach(b => b.onclick = () => {
    const rel = (FX.chemin ? FX.chemin + '/' : '') + b.dataset.fxi;
    if (b.dataset.dir === '1') { FX.chemin = rel; return fxList(); }
    FX.fichier = rel; fxList(); fxShow(rel);
  });
}
const fmtTaille = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' Mo' : (n / 1024).toFixed(1) + ' Ko';
// Aperçu commun (fichiers de projet et explorateur de la base) : texte, Markdown rendu, CSV en tableau, images,
// PDF, HTML rendu (isolé), audio/vidéo, et Excel / PowerPoint / Word lus côté serveur.
// url = fichier brut ; htmlUrl = version HTML rendue (isolée) ; texte = contenu déjà chargé (facultatif).
function csvTable(t) {
  const sep = (t.split('\n')[0].match(/;/g) || []).length > (t.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  const lignes = t.split(/\r?\n/).filter(l => l.trim()).slice(0, 500).map(l => {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < l.length; i++) { const c = l[i]; if (c === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (c === sep && !q) { out.push(cur); cur = ''; } else cur += c; }
    out.push(cur); return out;
  });
  return tableHtml(lignes);
}
const tableHtml = lignes => `<div class="ap-table"><table>${lignes.map((l, i) => `<tr>${l.map(c => i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>`;
async function apercuFichier({ url, htmlUrl, nom, texte, ctx }) {
  const cadre = 'style="width:100%;height:78vh;border:1px solid var(--border);border-radius:var(--r);background:#fff"';
  // Bureautique (web/bureautique.js) : classeurs, documents, présentations, PDF ; une seule barre sobre, jamais le code brut d'office.
  if (!/\.md$/i.test(nom) || /\.diapos\.md$/i.test(nom)) { const bt = await apercuBureautique({ url, nom }).catch(() => null); if (bt != null) return bt; }
  if (/\.html?$/i.test(nom)) return `<iframe sandbox="allow-scripts" src="${htmlUrl || url}" ${cadre}></iframe>`;
  if (/\.(md|txt|csv|tsv|json|jsonl|ya?ml|log|py|js|mjs|ts|tsx|css|c|cpp|h|sh|xml|ini|toml|srt|vtt|mmd|d2|dot|puml|scad)$/i.test(nom)) {
    const t = texte ?? await fetch(url).then(r => r.ok ? r.text() : Promise.reject(new Error('lecture impossible'))).catch(e => `⚠ ${e.message}`);
    if (/\.md$/i.test(nom)) return `${barreMarkdown({ url, nom })}<div class="m-body">${ctx ? mdDans(ctx, t) : md(t)}</div>`;
    if (/\.(csv|tsv)$/i.test(nom)) return csvTable(/\.tsv$/i.test(nom) ? t.replace(/\t/g, ';') : t);
    return `<div class="m-body"><pre><code>${esc(t.slice(0, 400000))}</code></pre></div>`;
  }
  if (/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(nom)) return `<img src="${url}" alt="${esc(nom)}" style="max-width:100%;border:1px solid var(--border);border-radius:var(--r);background:var(--o-surface)">`;
  if (/\.pdf$/i.test(nom)) return `<iframe src="${url}" ${cadre}></iframe>`;
  if (/\.(mp3|wav|ogg|m4a)$/i.test(nom)) return `<audio controls src="${url}" style="width:100%"></audio>`;
  if (/\.(mp4|webm)$/i.test(nom)) return `<video controls src="${url}" style="max-width:100%"></video>`;
  if (estZip(nom)) return apercuZip({ url, nom });
  // Pas d'aperçu : on dit quoi faire au lieu de laisser une page vide (04/12).
  return `<div class="card"><div class="card-h">${ic('file')}<span class="lbl">Pas d'aperçu pour ce type de fichier</span></div><div class="card-s">Télécharge-le, ou ouvre-le sur le PC avec le menu « … » (ou clic droit).</div><div class="card-s"><a class="btn sm" href="${esc(url)}${url.includes('?') ? '&' : '?'}telecharger=1" download="${esc(String(nom).split('/').pop())}">${ic('download')}Télécharger</a></div></div>`;
}
async function previewHtml(pid, rel) {
  const url = `/api/projects/${encodeURIComponent(pid)}/brut?chemin=${encodeURIComponent(rel)}`;
  const nom = rel.split('/').pop();
  // Fichier supprimé ou déplacé : on le dit simplement.
  const head = await fetch(url, { method: 'HEAD' }).catch(() => null);
  if (!head || head.status === 404) return `<div class="card"><div class="card-h">${ic('file')}<span class="lbl">Ce fichier n'existe plus</span></div><div class="card-s">« ${esc(rel)} » a été supprimé, renommé ou déplacé depuis que cette réponse a été écrite.</div></div>`;
  return apercuFichier({ url, htmlUrl: url + '&rendu=1', nom, ctx: { pid, dossier: rel.split('/').slice(0, -1).join('/') } });
}
async function fxShow(rel) {
  const view = $('#fx-view'); if (!view) return;
  view.innerHTML = `<div class="ex-file-h"><h2>${esc(rel.split('/').pop())}</h2><span class="grow"></span><button class="btn sm" data-preview="${esc(rel)}">Ouvrir à côté</button></div>` + await previewHtml(S.pid, rel);
}
// Aperçu en vue partagée : fichier à gauche, conversation à droite (redimensionnable), comme les artefacts de Claude.
const AP = { pid: null, rel: null };
// Nouvelle version d'une page ou d'une image déjà montrée dans les messages : rechargée sur place (01/12/2026).
function rechargerSurPlace(chemin) {
  const v = Date.now();
  for (const f of document.querySelectorAll('.md-page')) if (f.dataset.page === chemin) { const i = f.querySelector('iframe'); if (i) i.src = i.src.replace(/&v=\d+$/, '') + '&v=' + v; }
  for (const i of document.querySelectorAll('img.md-img, video.md-video')) if (i.src.includes(encodeURIComponent(chemin))) i.src = i.src.replace(/&v=\d+$/, '') + '&v=' + v;
}
async function openPreview(pid, rel) {
  AP.pid = pid; AP.rel = rel;
  const url = `/api/projects/${encodeURIComponent(pid)}/brut?chemin=${encodeURIComponent(rel)}`;
  const nom = rel.split('/').pop();
  $('#ap-type').textContent = (nom.split('.').pop() || '').toUpperCase().slice(0, 4);
  $('#ap-nom').textContent = nom;
  $('#ap-chemin').textContent = `${projById(pid)?.name || pid} / ${rel}`;
  $('#ap-date').textContent = '';
  $('#ap-dl').href = url + '&telecharger=1';
  $('#ap-b').innerHTML = '<p class="muted">Chargement…</p>';
  $('#apercu').hidden = false;
  document.body.classList.add('ap-on');
  document.documentElement.style.setProperty('--conv-w', `${LS.get('convW', 560)}px`);
  icons($('#apercu'));
  fetch(url, { method: 'HEAD' }).then(r => { const d = r.headers.get('last-modified'); AP.mtime = d; if (d) $('#ap-date').textContent = ago(new Date(d).toISOString()); }).catch(() => {});
  $('#ap-b').innerHTML = await previewHtml(pid, rel);
  barreVersions($('#ap-b'), pid, rel, $('#ap-b iframe')); // « version n sur N » d'une page interactive (web/pages-pont.js)
  if (S.tab === 'conv' && !S.special) renderConv($('#view'));
}
// Mise à jour en direct : quand un agent écrit dans le document ouvert, l'aperçu se recharge (en gardant la position).
async function refreshPreview() {
  if (!AP.rel || $('#apercu').hidden) return;
  const url = `/api/projects/${encodeURIComponent(AP.pid)}/brut?chemin=${encodeURIComponent(AP.rel)}`;
  const r = await fetch(url, { method: 'HEAD' }).catch(() => null);
  const d = r?.headers.get('last-modified') || (r?.status === 404 ? 'absent' : null);
  if (!d || d === AP.mtime) return;
  AP.mtime = d;
  const b = $('#ap-b'), top = b.scrollTop;
  b.innerHTML = await previewHtml(AP.pid, AP.rel);
  b.scrollTop = top;
  if (d !== 'absent') { $('#ap-date').textContent = 'mis à jour à l\'instant'; b.classList.add('flash'); setTimeout(() => b.classList.remove('flash'), 900); }
}
let apTimer = null;
const refreshPreviewBientot = () => { clearTimeout(apTimer); apTimer = setTimeout(refreshPreview, 400); };
setInterval(refreshPreview, 4000);
function closePreview() { $('#apercu').hidden = true; document.body.classList.remove('ap-on', 'ap-max'); AP.rel = null; if (S.tab === 'conv' && !S.special) renderConv($('#view')); }
$('#ap-x').onclick = closePreview;
// « Ouvrir » après un export depuis l'aperçu bureautique : le nouveau fichier s'ouvre à la place.
document.addEventListener('bt-ouvrir', e => openPreview(e.detail.pid, e.detail.chemin));
$('#ap-max').onclick = () => document.body.classList.toggle('ap-max');
// Menu « … » de l'aperçu (04/12 : il s'ouvrait DERRIÈRE l'aperçu et se refermait aussitôt, donc « ne faisait rien »).
// Même menu que le clic droit (web/menu-contextuel.js) : explorateur Jacquard, Explorateur Windows, appli du PC, chemin du PC.
$('#ap-menu').onclick = e => {
  e.stopPropagation();
  if (!AP.rel) return;
  const pid = AP.pid, rel = AP.rel;
  const entrees = entreesOu({ chemin: rel, pid, telecharger: `/api/projects/${encodeURIComponent(pid)}/brut?chemin=${encodeURIComponent(rel)}&telecharger=1` })
    .map(x => x.t === 'Ouvrir dans l’explorateur Jacquard' ? { ...x, f: () => { closePreview(); return x.f(); } } : x);
  ouvrirMenuAvec(entrees, $('#ap-menu'));
};
function renderContext(v) {
  const p = S.proj.project;
  const niv = S.regles.niveaux;
  v.innerHTML = `<div class="pane cx-pane">
    <div id="cx-vue" class="cx-vue"></div>
    <details class="cx-reglages" id="cx-reglages"${LS.get('cx-reglages', false) ? ' open' : ''}><summary><h2>Réglages du projet, dossiers et CONTEXTE.md</h2></summary>
    <h2>Réglages du projet</h2>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <label class="field">Nom<input id="cx-name" value="${esc(p.name)}"></label>
      <label class="field">Niveau de sécurité par défaut<select id="cx-niv">${Object.entries(niv).map(([k, x]) => `<option value="${k}" ${p.niveau === k ? 'selected' : ''}>${esc(x.nom)}</option>`).join('')}</select></label>
    </div>
    <label class="field">But<input id="cx-but" value="${esc(p.but || '')}"></label>
    ${p.id !== ROOT_PID ? `<label class="field">Architecture (tu peux aussi le dire au Pilote)<select id="cx-arch">${Object.entries(S.regles.architectures || {}).map(([k, a]) => `<option value="${k}" ${p.architecture === k ? 'selected' : ''}>${esc(a.nom)} — ${esc(a.description)}</option>`).join('')}</select></label>` : ''}
    <label class="check"><input type="checkbox" id="cx-sens" ${p.sensible ? 'checked' : ''}> Projet sensible : les données ne quittent jamais le PC (modèles locaux uniquement)</label>
    <div class="field">Connecteurs de ton compte Claude utilisables par ce projet <span class="muted">(lecture ; brouillons en Édition ; jamais d'envoi)</span>
      <div style="display:flex;flex-wrap:wrap;gap:12px;margin-top:4px">${Object.entries(S.regles.connecteurs || {}).filter(([k]) => !(CX_GOOGLE.includes(k) && !p.sensible && cxPartout(p))).map(([k, c]) => { let on = []; try { on = JSON.parse(p.connecteurs || '[]'); } catch {} return `<label class="check" style="margin:0"><input type="checkbox" class="cx-conn" value="${k}" ${on.includes(k) ? 'checked' : ''} ${p.sensible ? 'disabled' : ''}> ${esc(c.nom)}</label>`; }).join('')}</div>
      ${!p.sensible && cxPartout(p) ? '<span class="muted">Connecteurs Google : disponibles partout (Réglages › Connecteurs pour les désactiver ici).</span>' : ''}
      ${p.sensible ? '<span class="muted">Désactivés : un projet sensible n\'utilise que des modèles locaux.</span>' : ''}</div>
    <button class="btn" id="cx-save1">Enregistrer les réglages</button>
    <h2 style="margin-top:26px">Dossiers <span class="muted" style="font-weight:400">— comme dans Claude Code : les agents n'ont accès qu'au dossier du projet et à ceux-ci</span></h2>
    <div id="cx-dossiers"></div>
    <div class="cx-dos-ajout"><input id="cx-dos-chemin" placeholder="Chemin du dossier, ex. /mnt/nas/Travail/Candidature"><label class="check" style="margin:0"><input type="checkbox" id="cx-dos-ecr"> écriture</label><label class="check" style="margin:0"><input type="checkbox" id="cx-dos-base"> dossier de travail</label><button class="btn sm" id="cx-dos-add">Ajouter</button></div>
    <p class="muted" style="margin-top:6px">Tu peux aussi le dire à Jacquard (« tu peux aller dans … ») : il te présente une carte Autoriser/Refuser.</p>
    <h2 style="margin-top:26px">Harnais <span class="muted" style="font-weight:400">— ce que les agents de ce projet ont le droit de faire (hérité des projets parents, jamais plus large)</span></h2>
    <div id="cx-harnais"><p class="muted">Chargement…</p></div>
    <h2 style="margin-top:26px">CONTEXTE.md <span class="muted" style="font-weight:400">— lu par chaque agent du projet ; la fiche entre les marqueurs « contexte-auto » se met à jour toute seule</span></h2>
    <div id="cx-auto" class="cx-auto"></div>
    <textarea class="editor" id="cx-text">${esc(S.proj.contexte)}</textarea>
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn primary" id="cx-save2">Enregistrer</button><span class="muted" style="align-self:center">Dossier : <code>${esc(S.proj.dossier)}</code></span></div></details></div>`;
  $('#cx-reglages').ontoggle = e => LS.set('cx-reglages', e.target.open);
  import('/contexte-vue.js').then(m => m.rendreContexteVue($('#cx-vue'), { api, esc, ic, ago, fmtTaille, S, ouvrir: (pid, rel) => openPreview(pid, rel), toast,
    reglages: cible => { const d = $('#cx-reglages'); d.open = true; const el = $(cible); el?.scrollIntoView({ block: 'center', behavior: 'smooth' }); setTimeout(() => el?.focus(), 300); } })).catch(e => { $('#cx-vue').textContent = e.message; });
  $('#cx-save1').onclick = async () => { await api(`/api/projects/${S.pid}`, { method: 'PATCH', body: { name: $('#cx-name').value, but: $('#cx-but').value, niveau: $('#cx-niv').value, sensible: $('#cx-sens').checked, connecteurs: [...$$('.cx-conn').filter(x => x.checked).map(x => x.value), ...cxProj(p).filter(k => !$$('.cx-conn').some(x => x.value === k))], ...($('#cx-arch') ? { architecture: $('#cx-arch').value } : {}) } }); toast('Réglages enregistrés'); refreshProjects(); refreshProject(); };
  chargerHarnais();
  // Dossiers donnés au projet : liste révocable, ajout à la main (vérifié par le serveur).
  let dos = []; try { dos = JSON.parse(p.dossiers || '[]'); } catch {}
  const dosRender = () => { $('#cx-dossiers').innerHTML = dos.length ? dos.map((d, i) => `<div class="cx-dos">${ic('folder')}<code>${esc(d.chemin)}</code><span class="tag">${d.base ? 'dossier de travail' : d.ecriture ? 'lecture et écriture' : 'lecture seule'}</span><span class="grow"></span><button class="btn sm" data-dos-del="${i}">Retirer</button></div>`).join('') : '<p class="muted">Aucun dossier en plus : les agents travaillent dans le dossier du projet.</p>'; $$('[data-dos-del]').forEach(x => x.onclick = () => dosSave(dos.filter((_, j) => j !== Number(x.dataset.dosDel)))); };
  const dosSave = async l => { try { const up = await api(`/api/projects/${S.pid}`, { method: 'PATCH', body: { dossiers: l } }); dos = JSON.parse(up.dossiers || '[]'); p.dossiers = up.dossiers; dosRender(); toast('Dossiers enregistrés'); } catch (e) { toast(e.message); } };
  dosRender();
  $('#cx-dos-add').onclick = () => { const chemin = $('#cx-dos-chemin').value.trim(); if (!chemin) return; const base = $('#cx-dos-base').checked; dosSave([...dos.map(d => base ? { ...d, base: false } : d), { chemin, ecriture: $('#cx-dos-ecr').checked || base, base }]); $('#cx-dos-chemin').value = ''; };
  chargerContexteAuto();
  $('#cx-save2').onclick = async () => { await api(`/api/projects/${S.pid}/contexte`, { method: 'PUT', body: { texte: $('#cx-text').value } }); toast('Contexte enregistré'); };
}

function renderJournal(v) {
  v.innerHTML = `<div class="pane"><h2>Journal du projet</h2><div class="journal">${esc(S.proj.journal || '(vide)')}</div>
    <h2 style="margin-top:24px">Activité des agents</h2><div class="feed">${S.activity.map(feedRow).join('') || '<span class="muted">Rien pour l\'instant.</span>'}</div></div>`;
}

// ---------- Panneau de droite ----------
function renderRight() {
  // Un seul compteur, le même partout (onglet, cloche, panneau, badge de l'appli) : le nombre de cartes, c'est-à-dire de
  // choses qui attendent vraiment un geste de toi (une carte groupée compte pour une).
  const n = compteAttente();
  { const an = $('#attente-n'); if (an) an.textContent = n || ''; }
  { const b = $('#attente-top'); if (b) { b.textContent = n > 99 ? '99+' : n; b.hidden = !n; b.parentElement.title = n ? `En attente de toi : ${n} chose${n > 1 ? 's' : ''} à décider` : 'En attente de toi : rien'; }
    // Tiroir de droite ouvert sur « En attente de toi » : il se referme de lui-même quand la dernière attente est traitée.
    if (S.attenteN > 0 && !n && S.rightTab === 'attente' && TIROIR_DROIT() && !TEL()) document.body.classList.remove('right-open');
    S.attenteN = n; majBadge(n); renderAttentePop(); }
  const body = $('#right-body');
  if (!S.proj) return;
  // Dans un fil, le panneau classe les fils du projet. Les cartes restent accessibles depuis la cloche.
  if (!S.panneauPret) { S.panneauPret = true; installerPanneau({ S, api, esc, ic, provName, go, toast, compteAttente, demandesHtml: () => demandesHtml(true), demandesBoite,
    tachesHtml: tachesFondHtml, tachesN: () => tachesAttente().length ? 1 : 0, tachesReprise: () => tachesFond().reprise, resumeAttente, texteReprise, contexteEtatsFils }); }
  // Brouillon de gros projet ouvert : il prend la place du flux (web/brouillon-projet.js), posé une seule fois par fil.
  if (brouillonOuvert() && rendreBrouillon(body)) return;
  rendrePanneau(body);
  { const l = S.thread && !S.special ? ligneBrouillon(S.thread.id) : ''; if (l) body.querySelector('.pd')?.insertAdjacentHTML('afterbegin', l); }
}
// Carte « Message proposé » : tout le message (de, à, cc, objet, texte, pièces jointes) et trois choix : Envoyer (le seul
// déclencheur d'un envoi réel), Modifier (édition en place), Décliner. Sans compte Gmail connecté : brouillon ou copie.
S.mail = null; S.envoiEdit = new Set();
var ENVOI_CACHE = new Set(['refuse', 'remplace', 'retire']); // statuts dont la carte disparaît du fil
document.addEventListener('input', ev => { if (ev.target.closest?.('.envoi') && ev.target.dataset?.f) ev.target.dataset.sale = 1; });
document.addEventListener('change', async ev => {
  const inp = ev.target.closest?.('[data-envoi-pj]'); if (!inp || !inp.files.length) return;
  const en = (S.envois || []).find(x => String(x.id) === inp.dataset.envoiPj); if (!en) return;
  let l = []; try { l = JSON.parse(en.pieces_jointes || '[]'); } catch {}
  try {
    for (const f of inp.files) { const r = await fetch(`/api/projects/${encodeURIComponent(en.project_id)}/pieces-jointes?nom=${encodeURIComponent(f.name)}`, { method: 'POST', body: f, headers: { 'content-type': 'application/octet-stream', 'x-jacquard-client': '1' } }); const j = await r.json(); if (!r.ok) throw new Error(j.error || 'fichier refusé'); l.push(j.chemin); }
    await api(`/api/envois/${en.id}`, { method: 'POST', body: { decision: 'modifier', pieces_jointes: l } }); toast('Pièce jointe ajoutée');
  } catch (err) { toast(err.message, 'bad'); }
  loadEnvois();
});
async function chargerMail() { S.mail = await api('/api/mail').catch(() => null); }
function envoiCarte(e) {
  const compte = e.compte || S.mail?.comptes?.[0]?.compte || '', cpt = S.mail?.comptes?.find(c => c.compte === compte);
  let pj = []; try { pj = JSON.parse(e.pieces_jointes || '[]'); } catch {}
  const fini = e.statut !== 'en_attente';
  let sugg = []; try { sugg = JSON.parse(e.suggestions || '[]'); } catch {}
  const etat = { envoye: '✓ Envoyé', brouillon: 'Brouillon créé dans Gmail', copie: 'Texte copié', refuse: 'Décliné', remplace: 'Remplacé par un message plus récent', retire: 'Retiré par Jacquard' }[e.statut] || '';
  const pjHtml = pj.map((x, i) => `<span class="envoi-pj"><button class="lien" data-preview-pj="${esc(e.project_id)}|${esc(x)}" title="Aperçu">${ic('file')}${esc(x.split('/').pop())}</button>${fini ? '' : `<button class="x" data-envoi="${e.id}:pj-retirer:${i}" title="Retirer">×</button>`}</span>`).join('');
  if (fini) return `<details class="envoi fini"><summary class="envoi-h">${ic('mail')}<span>${esc(etat || 'Action terminée')}</span><span class="grow"></span><span class="muted">${hhmm(e.decided_at || e.created_at)}</span></summary>
    <div class="envoi-g"><label>À</label><span>${esc(e.destinataires)}</span>${e.objet ? `<label>Objet</label><span>${esc(e.objet)}</span>` : ''}${pj.length ? `<label>PJ</label><span>${pjHtml}</span>` : ''}</div>
    <div class="envoi-t">${esc(e.texte)}</div>${e.resultat ? `<div class="envoi-r">${esc(e.resultat)}</div>` : ''}</details>`;
  // En attente : tout est modifiable directement dans la carte ; « Envoyer » enregistre puis envoie la version affichée.
  return `<div class="envoi" data-envoi-id="${e.id}"><div class="envoi-h">${ic('mail')}<span>Message proposé <span class="muted" title="Tu peux aussi écrire ou dicter « envoie E${e.id} »">E${e.id}</span>${e.modifie ? ' <span class="muted">· modifié</span>' : ''}</span><span class="grow"></span><span class="muted">${hhmm(e.created_at)}</span></div>
    <div class="envoi-g">
      ${e.canal === 'gmail' ? `<label>De</label><select data-f="compte">${[...new Set([...(S.mail?.comptes || []).map(y => y.compte), ...(compte ? [compte] : [])])].map(c => { const x = S.mail?.comptes?.find(y => y.compte === c); return `<option value="${esc(c)}" ${c === compte ? 'selected' : ''}>${esc(x?.nom || c)}${x?.adresse ? ' · ' + esc(x.adresse) : x?.connecte ? '' : ' — pas connecté'}</option>`; }).join('')}</select>` : '<label>Canal</label><span>texte à copier (LinkedIn, WhatsApp…)</span>'}
      <label>À</label><input data-f="destinataires" value="${esc(e.destinataires)}">
      <label>Cc</label><input data-f="cc" value="${esc(e.cc || '')}" placeholder="—">
      ${e.canal === 'gmail' ? `<label>Objet</label><input data-f="objet" value="${esc(e.objet || '')}">` : ''}
      <label>PJ</label><span class="envoi-pjs">${pjHtml}<label class="btn sm ghost">${ic('plus')} Joindre<input type="file" data-envoi-pj="${e.id}" multiple hidden></label></span>
    </div>
    <textarea data-f="texte" class="envoi-texte">${esc(e.texte)}</textarea>
    ${e.raison ? `<div class="envoi-r">Pourquoi : ${esc(e.raison)}</div>` : ''}
    ${sugg.length ? `<div class="envoi-r">${sugg.map(x => `Adresse jamais utilisée dans tes mails : ${esc(x.dicte)}.${x.proposees.length ? ` Vouliez-vous dire ${x.proposees.map(a => `<button class="lien-btn" data-envoi-adr="${e.id}|${esc(x.dicte)}|${esc(a)}">${esc(a)}</button>`).join(' ou ')} ?` : ' Aucune adresse proche trouvée : vérifie-la.'}`).join('<br>')}</div>` : ''}
    <div class="envoi-b">${e.canal === 'gmail' ? `<button class="btn sm primary" data-envoi="${e.id}:envoyer" ${cpt?.connecte ? '' : 'disabled'} title="${cpt?.connecte ? 'Envoi réel, tout de suite, depuis ce compte' : 'Envoi impossible : compte Gmail pas connecté (Réglages › Messagerie)'}">${ic('arrowup')} Envoyer</button><button class="btn sm" data-envoi="${e.id}:brouillon" title="Le message va dans tes brouillons Gmail, sans partir">Mettre en brouillon</button>` : `<button class="btn sm primary" data-envoi="${e.id}:copie">Copier le texte</button>`}<button class="btn sm" data-envoi="${e.id}:refuse">Décliner</button><span class="grow"></span><span class="envoi-r" style="margin:0">${e.canal === 'gmail' && !cpt?.connecte ? 'Envoyer : connecte d’abord le compte (Réglages › Messagerie).' : 'Rien ne part sans ton clic.'}</span></div></div>`;
}
function feedRow(a) {
  const d = a.detail ? (typeof a.detail === 'string' ? a.detail : JSON.stringify(a.detail)) : '';
  return `<div class="feed-row ${a.niveau === 'alerte' ? 'alerte' : ''}"><span class="t">${hhmm(a.at)}</span><div>${a.agent ? `<span class="who">${esc(a.agent)}</span> ` : ''}${d ? `<details><summary class="txt">${esc(a.texte)}</summary><pre>${esc(d.slice(0, 1500))}</pre></details>` : `<span class="txt">${esc(a.texte)}</span>`}</div></div>`;
}
async function loadActivity() {
  S.activity = await api(`/api/activity?project=${encodeURIComponent(S.pid)}&limit=150`).catch(() => []);
  if (S.rightTab === 'activite') renderRight();
}
// ---------- Demandes d'autorisation de Jacquard (comme Claude Code) ----------
async function loadPermissions() { S.permissions = await api('/api/permissions').catch(() => []); renderPermissions(); if (S.thread && !S.special) rendreFlux(); }
function renderPermissions() {
  let box = document.getElementById('perm');
  const liste = S.permissions || [];
  if (!liste.length) { box?.remove(); return; }
  if (!box) { box = document.createElement('div'); box.id = 'perm'; ($('#composer') ? $('#composer').before(box) : document.body.append(box)); }
  const d = liste[0];
  if (box.dataset.id === d.id) return; // déjà affichée : ne pas effacer ce que l’utilisateur tape
  box.dataset.id = d.id;
  const ou = projById(d.project_id)?.name || d.project_id;
  box.innerHTML = `<div class="perm-card${d.suppression ? ' danger' : ''}">
    <div class="perm-h">${d.suppression ? 'Jacquard veut SUPPRIMER' : 'Jacquard demande ton accord'}<span class="muted"> · ${esc(ou)}${liste.length > 1 ? ` · ${liste.length} demandes` : ''}</span></div>
    <div class="perm-action">${esc(d.phrase)}</div>
    ${d.cible ? `<pre class="perm-cible">${esc(d.cible)}</pre>` : ''}
    ${d.portee ? `<div class="perm-portee${d.renforce ? ' fort' : ''}"><b>Portée :</b> ${esc(d.portee.action)} ${d.portee.fichiers} fichier${d.portee.fichiers > 1 ? 's' : ''}${d.portee.octets ? ` (${fmtTaille(d.portee.octets)})` : ''}${d.portee.hors_projet ? ' · <b>hors du projet</b>' : ''} · ${d.portee.reversible ? 'réversible' : '<b>irréversible</b>'}<div class="muted">${d.portee.chemins.map(esc).join('<br>')}${d.portee.total_chemins > d.portee.chemins.length ? `<br>… et ${d.portee.total_chemins - d.portee.chemins.length} autres` : ''}</div></div>` : ''}
    <div class="perm-raison muted">Pourquoi je te demande : ${esc(d.raisons.join(' ; '))}</div>
    ${d.renforce ? `<label class="perm-renf">Action importante : tape <b>${esc(d.attendu)}</b> (le nombre de fichiers) pour autoriser <input class="perm-conf" inputmode="numeric" autocomplete="off"></label>` : ''}
    <div class="perm-err"></div>
    <div class="perm-b"><button class="btn" data-perm="non">Refuser <kbd>Échap</kbd></button>${d.toujours ? `<button class="btn" data-perm="toujours" title="Ne plus demander pour ce genre d'action">Toujours autoriser « ${esc(d.toujours.prefixe || d.toujours.dossier)} »</button>` : ''}<button class="btn primary" data-perm="oui">Autoriser <kbd>Entrée</kbd></button></div></div>`;
  const repondre = async decision => {
    try { await api(`/api/permissions/${d.id}`, { method: 'POST', body: { decision, confirmation: box.querySelector('.perm-conf')?.value || '' } }); S.permissions = (S.permissions || []).filter(x => x.id !== d.id); box.dataset.id = ''; renderPermissions(); }
    catch (e) { box.querySelector('.perm-err').textContent = e.message; }
  };
  box.querySelectorAll('[data-perm]').forEach(b => b.onclick = () => repondre(b.dataset.perm));
  box.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); repondre('oui'); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); repondre('non'); } };
  (box.querySelector('.perm-conf') || box.querySelector('[data-perm="oui"]')).focus();
}
async function loadEnvois() { loadDemandes(); if (!S.mail) await chargerMail(); S.envois = await api('/api/envois').catch(() => []); renderRight(); redrawEnvois(); }
function redrawEnvois() { renderRight(); if (S.tab === 'conv' && !S.special && S.thread) renderConv($('#view')); }
async function loadTasksAll() { S.tasksAll = await api('/api/tasks').catch(() => []); renderRight(); }

// ---------- Quotas ----------
document.addEventListener('click', e => { const q = e.target.closest?.('#quota-rond'); if (q) { e.stopPropagation(); if (!$('#popover').hidden && $('#popover .usage-pop')) closePop(); else usagePopover(q); } }, true);
async function loadQuotas() {
  try { S.quotas = (await api('/api/quotas')).quotas || []; } catch { S.quotas = []; }
  rendreRond();
  chargerSante();
}
// Santé des fournisseurs de modèles (lot 1) : disponible, lent, quota épuisé (jusqu'à quelle heure), injoignable (PC éteint).
async function chargerSante() {
  try { S.sante = (await api('/api/sante/fournisseurs')).fournisseurs || []; } catch { S.sante = S.sante || []; }
  rendreRond();
}
const SANTE_LIB = { disponible: 'disponible', lent: 'lent', quota: 'quota épuisé', limite: 'limite passagère', injoignable: 'ne répond pas', eteint: 'éteint (normal)', absent: 'non installé' };
// Modèles locaux (LM Studio, Ollama) éteints (30/11) : c'est normal (Qwen n'est lancé que quand l’utilisateur le veut) → gris,
// « éteint (normal) » et le geste pour l'allumer, jamais en rouge. Un local « optionnel » (Ollama, pas utilisé) est masqué
// tant qu'il ne répond pas. Une vraie erreur (HTTP 500…) reste en rouge.
const provDe = id => (S.providers || []).find(p => p.id === id);
const localEteint = p => !!p && !!p.local && !p.ok && !p.en_cours && !/HTTP \d/.test(String(p.detail || ''));
const fournisseurVisible = p => !(p?.optionnel && !p.ok);
// Fournisseur non installé ou non connecté (07/12 : « Mistral / Le Chat : disponible » alors que Réglages dit non
// installé) : la santé dit « disponible » faute d'échec observé ; c'est l'état du fournisseur (ok: false) qui fait foi.
const nonInstalle = f => { const p = provDe(f.id); return !!p && !p.local && p.ok === false && f.etat === 'disponible'; };
const santeEtat = f => nonInstalle(f) ? 'absent' : f.etat === 'injoignable' && f.local ? 'eteint' : f.etat;
function htmlFournisseurs(list, gererPauses = false) {
  return list.filter(p => gererPauses || p.pause || fournisseurVisible(p)).map(p => {
    const off = !p.pause && localEteint(p);
    const fin = p.pause?.jusqua ? new Date(p.pause.jusqua) : null;
    const valeur = fin ? new Date(+fin - fin.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
    const detail = p.pause ? (fin ? `Désactivé jusqu’au ${santeHeure(fin)}` : 'Désactivé temporairement') : off ? `éteint (normal)${p.allumer ? ` · pour l’allumer : ${p.allumer}` : ''}` : p.detail || '';
    return `<div class="reg-row${off ? ' four-eteint' : ''}" data-four="${esc(p.id)}"><span><span class="lbl"><span class="four-pt ${p.ok ? 'ok' : off || p.pause ? 'eteint' : 'bad'}"></span>${esc(p.nom)}</span><div class="sub">${esc(detail)}</div></span>${gererPauses ? `<span><label><input type="checkbox" data-four-actif ${p.pause ? '' : 'checked'}> Utiliser ${esc(p.nom)}</label> <label>Fin de pause (facultative) <input type="datetime-local" data-four-fin value="${valeur}"></label></span>` : p.local ? '<span class="muted">local</span>' : ''}</div>`;
  }).join('');
}
const santeHeure = (iso, jour = true) => { const d = new Date(iso); return d.toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { timeZone: 'Europe/Paris', ...(jour && d.toDateString() !== new Date().toDateString() ? { weekday: 'short' } : {}), hour: '2-digit', minute: '2-digit' }); };
function santeDetail(f) {
  if (nonInstalle(f)) return String(provDe(f.id)?.detail || 'voir Réglages › Modèles');
  if (f.etat === 'quota') return f.jusqua ? 'hors service jusqu’à ' + santeHeure(f.jusqua) : 'remise à zéro inconnue';
  if (f.etat === 'injoignable' && f.local) return provDe(f.id)?.allumer || 'allume-le sur le PC quand tu en as besoin';
  if (f.etat === 'injoignable') return 'nouvelle tentative ' + (f.jusqua ? santeHeure(f.jusqua, false) : 'bientôt');
  if (f.etat === 'limite') return 'trop de demandes, nouvel essai ' + (f.jusqua ? santeHeure(f.jusqua, false) : 'bientôt');
  return f.contexte ? 'contexte ' + Math.round(f.contexte / 1000) + ' k' : '';
}
function santeHtml(l) {
  return l.map(f => {
    const e = santeEtat(f), detail = santeDetail(f);
    return `<div class="up-prov up-sante"><div class="up-l"><span><i class="sante-pt sante-${esc(e)}"></i>${esc(f.nom)}</span><b>${esc(SANTE_LIB[e] || e)}</b></div>
      ${nonInstalle(f) ? `<details><summary>Installation</summary>${esc(detail)}</details>` : `<div class="up-s muted">${esc(detail)}</div>`}</div>`;
  }).join('');
}
// Limite de forfait la plus entamée (toutes les fenêtres mesurées de tous les abonnements).
function quotaPire() {
  let pire = null;
  for (const q of (S.quotas || []).filter(q => q.provider && q.plan !== 'local'))
    for (const w of q.fenetres || []) if (w.usedPct != null && (!pire || w.usedPct > pire.p)) pire = { p: w.usedPct, q, w };
  return pire;
}
// Fournisseur du modèle choisi dans le sélecteur (30/11, l’utilisateur sur Claude voyait le chiffre d'Antigravity) :
// En Auto, montrer le moteur du dernier tour. Avant le premier tour, se fier au rôle du fil.
function fournisseurRond() {
  const sel = S.sel || 'auto';
  let id = sel.split(':')[0];
  if (sel === 'auto') {
    const role = S.proj?.project?.sensible ? 'sensible' : S.mode === 'task' ? 'tache' : 'chat';
    const f = S.regles?.roles?.[role]?.[0];
    id = S.thread?.provider || (f ? String(typeof f === 'string' ? f : Object.keys(f)[0]).split(':')[0] : null);
  }
  if (!id) return null;
  if (id === 'local' || (S.providers || []).find(p => p.id === id)?.local) return 'local';
  return id;
}
// Limite la plus entamée d'UN fournisseur (null s'il n'a aucune fenêtre mesurée).
function quotaDe(prov) {
  let pire = null;
  for (const q of (S.quotas || []).filter(q => q.provider === prov && q.plan !== 'local'))
    for (const w of q.fenetres || []) if (w.usedPct != null && (!pire || w.usedPct > pire.p)) pire = { p: w.usedPct, q, w };
  return pire;
}
// Rond de quota (dans la barre de saisie) : l'anneau se remplit selon la limite la plus entamée du FOURNISSEUR DU MODÈLE
// CHOISI (« auto » : celui que l'auto prendrait en premier ; à défaut, la plus entamée de tous), orange dès 70 %, rouge
// dès 90 % ; modèle local : vide (pas de quota). Le point rouge « hors service » reste global.
// Un point au centre signale un contexte de fil proche du résumé automatique (≥ 90 % du seuil).
function rendreRond() {
  const b = $('#quota-rond'); if (!b) return;
  const four = fournisseurRond(), nomF = id => { const n = String(provName(id)).replace(/\s*\(.*\)$/, ''); return n === id ? ({ claude: 'Claude', antigravity: 'Google Antigravity', codex: 'ChatGPT (Codex)' })[id] || id : n; };
  const pire = four === 'local' ? null : four ? quotaDe(four) || (S.sel === 'auto' ? quotaPire() : null) : quotaPire();
  const p = pire ? Math.max(0, Math.min(100, pire.p)) : 0, C = 2 * Math.PI * 7;
  b.dataset.prov = four === 'local' ? 'local' : pire?.q.provider || four || '';
  b.querySelector('.qr-arc').style.strokeDasharray = `${(C * p / 100).toFixed(2)} ${C.toFixed(2)}`;
  b.classList.toggle('warn', p >= 70 && p < 90); b.classList.toggle('bad', p >= 90);
  const hs = (S.sante || []).filter(f => f.etat === 'quota' || (f.etat === 'injoignable' && !f.local)); // local éteint : normal
  b.classList.toggle('hs', hs.length > 0);
  const c = S.ctx || {}, tok = S.thread && !S.special ? (S.conso[S.thread.id]?.contexte ?? c.tokens) : null;
  const pc = tok && c.seuil ? Math.round(100 * tok / c.seuil) : 0;
  b.querySelector('.qr-ctx').hidden = pc < 90;
  b.title = `Contexte du fil et quotas\n${four === 'local' ? 'Modèle local : pas de quota' : pire ? `Forfait ${nomF(pire.q.provider)}${four && pire.q.provider !== four ? ' (le plus entamé)' : ''} : ${pire.w.nom} à ${Math.round(pire.p)} %` : four ? `Forfait ${nomF(four)} : pas encore de mesure` : 'Forfaits : pas encore de mesure'}${pc >= 90 ? `\nContexte de ce fil à ${pc} % : ${c.compaction_coupee ? 'résumé suspendu' : 'résumé automatique bientôt'}` : ''}${hs.length ? '\n' + hs.map(f => f.libelle).join('\n') : ''}\nClic : contexte du fil et limites par fournisseur`;
}

// Afficher les dernières mesures sans attendre le réseau. Garder la sélection pendant l’actualisation.
async function usagePopover(anchor) {
  const p = $('#popover'), tid = S.thread?.id;
  const groupe = id => (S.providers || []).some(f => f.id === id && f.local) ? 'local' : id;
  let actif = S.sel ? fournisseurRond() : null, contenu;
  const nom = id => ({ claude: 'Claude', codex: 'ChatGPT', antigravity: 'Google', mistral: 'Mistral', local: 'Local' })[id] || provName(id);
  const quand = iso => { if (!iso) return ''; const d = new Date(iso), h = (d - Date.now()) / 3600e3; return h < 0 ? '' : h < 24 ? `remise à zéro dans ${Math.max(1, Math.round(h))} h` : `remise à zéro ${d.toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`; };
  const barre = p => `<div class="q-bar"><span class="${p >= 90 ? 'bad' : p >= 70 ? 'warn' : ''}" style="width:${Math.min(100, p)}%"></span></div>`;
  function afficher() {
    const quotas = S.quotas || [], sante = S.sante || [];
    const ids = [...new Set([...quotas.map(q => q.plan === 'local' ? 'local' : groupe(q.provider)),
      ...sante.map(f => groupe(f.id)), ...(S.providers || []).map(f => groupe(f.id)), actif].filter(Boolean))];
    actif ||= ids[0];
    const c = S.ctx || {}, tok = S.conso[tid]?.contexte ?? c.tokens;
    const contexte = tid && !S.special ? `<button class="pop-item up-ligne" data-v="ctx" title="Détail du contexte et résumés">
      Contexte : ${tok == null ? '—' : fmtTok(tok)} sur ${c.seuil ? fmtTok(c.seuil) : '—'}
      <span class="sub">${c.en_cours ? 'Résumé en cours…' : c.compaction_coupee ? 'Résumé suspendu' : tok != null && c.seuil ? Math.round(100 * tok / c.seuil) + ' %' : ''}</span></button>` : '';
    const q = quotas.find(q => q.provider === actif);
    const limites = (q?.fenetres || []).map(w => {
      const pc = Math.round(w.usedPct ?? 0);
      return `<div class="up-win"><div class="up-l"><span>${esc(w.nom)}</span><span class="muted up-raz">${esc(quand(w.resetsAt))}${w.confiance === 'estime' ? ' · estimé' : ''}</span><b>${w.usedPct == null ? '—' : pc + ' %'}</b></div>${barre(pc)}</div>`;
    }).join('');
    const html = `<div class="usage-pop">${contexte}
      <div class="up-onglets" role="group" aria-label="Fournisseurs">${ids.map(id => `<button type="button" data-fournisseur="${esc(id)}" aria-pressed="${id === actif}">${esc(nom(id))}</button>`).join('')}</div>
      ${actif ? `<div class="up-prov"><div class="up-h"><b>${esc(nom(actif))}</b><span class="muted">${esc(q?.plan || '')}</span></div>
        ${limites || `<div class="up-s muted">${actif === 'local' ? 'Pas de quota' : 'Pas encore de mesure'}</div>`}</div>
        ${santeHtml(sante.filter(f => groupe(f.id) === actif))}` : '<div class="up-prov">Aucune mesure disponible</div>'}
      <div class="up-top">${tid && !S.special ? '<button class="pop-item up-tout" data-v="fil-usage">Usage du fil</button>' : ''}
      <button class="pop-item up-tout" data-v="usage">Voir tout →</button></div></div>`;
    popover(anchor, html, v => {
      if (v === 'usage') location.hash = '#/usage';
      else if (v === 'ctx') fenetreCtx();
      else if (v === 'fil-usage') projectSettings('usage', { fil: tid });
    });
    contenu = p.firstElementChild;
    for (const b of p.querySelectorAll?.('[data-fournisseur]') || []) {
      b.onclick = e => {
        e.stopPropagation(); // Le bouton remplacé ne sera plus dans #popover au clic global.
        actif = b.dataset.fournisseur;
        afficher();
        p.querySelector?.('[aria-pressed="true"]')?.focus();
      };
    }
    const r = anchor.getBoundingClientRect(), dessous = r.top < innerHeight / 2;
    if (dessous) { p.style.bottom = ''; p.style.top = (r.bottom + 6) + 'px'; }
    p.style.maxHeight = Math.max(0, (dessous ? innerHeight - r.bottom : r.top) - 14) + 'px';
    p.style.left = Math.max(8, Math.min(r.left, innerWidth - p.offsetWidth - 8)) + 'px';
  }
  afficher();
  const [q] = await Promise.all([api('/api/quotas').catch(() => null), tid && !S.special ? rafraichirCtx() : null]);
  if (p.hidden || p.firstElementChild !== contenu || tid !== S.thread?.id) return;
  const ouvert = p.querySelector?.('details[open]'), focus = p.querySelector?.('[data-fournisseur]:focus');
  if (q?.quotas) { S.quotas = q.quotas; rendreRond(); }
  afficher();
  if (ouvert && p.querySelector('details')) p.querySelector('details').open = true;
  if (focus) p.querySelector('[aria-pressed="true"]')?.focus();
}

// ---------- Rendu global ----------
function renderAll() { renderSide(); renderTop(); renderView(); renderRight(); renderComposer(); }

function effLevel() { return S.thread?.niveau || S.proj?.project.niveau || 'lecture'; }
function renderComposer() {
  try { majBoutonMainsLibres(); } catch {}
  const sel = S.sel;
  let label = 'Auto';
  // « Auto » d'un fournisseur (claude:auto…) : le fournisseur et le modèle retenu au dernier tour de ce fil.
  if (/:auto$/.test(sel)) { const id = sel.split(':')[0], t = S.thread; const memeF = t?.provider && (id === 'local' ? S.providers.find(p => p.id === t.provider)?.local : t.provider === id); label = `Auto ${NOM_ONGLET[id] || provName(id).replace(/ (.*)$/, '')}${memeF ? ' · ' + nomModele(t.provider, t.model) : ''}`; }
  else if (sel !== 'auto') { const [id, ...m] = sel.split(':'); label = id === 'claude' || S.providers.find(p => p.id === id)?.familles?.[m.join(':')] || S.providers.find(p => p.id === id)?.noms?.[m.join(':')] ? nomModele(id, m.join(':')) : `${provName(id).replace(/ \(.*\)$/, '')}${m.join(':') ? ' · ' + m.join(':') : ''}`; }
  if (S.effort) label += ` · ${(EFFORTS.find(e => e[0] === S.effort) || [])[1] || S.effort}`;
  // « Auto · … » seulement quand le choix est vraiment Auto (27/11 : avec l'effort sur Auto, l'étiquette affichait
  // « Auto · claude opus » alors que le fil partait sur le modèle mémorisé, Gemini).
  else if (sel === 'auto') { const chain = S.regles.roles?.[S.proj?.project.sensible ? 'sensible' : (S.mode === 'task' ? 'tache' : 'chat')] || []; const f = chain[0]; if (f) label = `Auto · ${typeof f === 'string' ? f.replace(':', ' ') : Object.keys(f)[0]}`; }
  $('#pick-model span').textContent = label;
  // Modèle sans les outils de Jacquard (ChatGPT / Codex, fournisseur « sans_outils ») : dit à côté du sélecteur (défaut #3).
  {
    const chaineA = S.regles.roles?.[S.proj?.project.sensible ? 'sensible' : (S.mode === 'task' ? 'tache' : 'chat')] || [];
    const o = outilsDuModele(sel, { providers: S.providers || [], chaineAuto: chaineA, niveau: effLevel() });
    let b = $('#model-outils');
    if (!b && $('#pick-model')) { b = document.createElement('span'); b.id = 'model-outils'; b.className = 'model-outils'; b.setAttribute('role', 'note'); $('#pick-model').after(b); }
    if (b) { b.hidden = !o; b.textContent = o ? `⚠ ${o.court}` : ''; b.title = o?.titre || ''; }
  }
  rendreRond(); // le rond suit le fournisseur du modèle choisi
  const niv = S.regles.niveaux?.[effLevel()];
  // Niveau d'accès lisible (défaut #3) : « Niveau : Lecture » et d'où il vient ; pour Jacquard, le mode et le niveau réel.
  if (estPatron()) { const m = modeFil(); $('#pick-level span').textContent = `${MODES[m][0].replace(/ \(par défaut\)$/, '')} · ${m === 'plan' ? 'Lecture' : 'Exécution'}`; $('#pick-level').classList.toggle('warn', false); $('#pick-level').title = `Niveau d’accès : ${m === 'plan' ? 'Lecture (mode Lecture seule)' : 'Exécution, ce qui sort des règles t’est demandé'}.\n${MODES[m][1]}`; }
  else { const L = libelleNiveau({ thread: S.thread, project: S.proj?.project, nomNiveau: niv?.nom }); const mf = modeFil(); $('#pick-level span').textContent = (mf === 'demander' || mf === 'turbo' ? MODES[mf][0] + ' · ' : '') + L.texte; $('#pick-level').classList.toggle('warn', effLevel() === 'execution'); $('#pick-level').title = L.titre; $('#pick-level').dataset.niveau = L.niveau; }
  const inc = !!S.thread?.incognito;
  $('#incognito').innerHTML = `${ic(inc ? 'eyeoff' : 'eye')}<span>${inc ? 'Incognito' : 'Contexte perso'}</span>`;
  $('#incognito').classList.toggle('on', inc);
  $$('#mode button').forEach(b => b.classList.toggle('on', b.dataset.mode === S.mode));
  $('#input').placeholder = S.mode === 'task'
    ? 'Décris le résultat attendu : un agent le fait, un vérificateur contrôle, Jacquard relance tant que ce n\'est pas fini…'
    : S.mode === 'question' ? 'Pose une question : l’agent lit et répond, sans rien modifier…'
    : S.mode === 'plan' ? 'Décris ce que tu veux : l’agent lit et te propose un plan à commenter, sans rien modifier…'
    : S.thread && S.busy.has(S.thread.id) ? (TEL() ? 'Orienter Jacquard pendant qu’il travaille…' : 'Orienter Jacquard (Entrée : lu au prochain outil) · Ctrl+Entrée : après la fin')
    : document.body.classList.contains('integre') ? 'Orienter ce sous-fil…'
    : (S.pid === ROOT_PID ? (TEL() ? 'Écris à Jacquard…' : 'Écris à Jacquard… (Ctrl+Espace pour dicter)') : S.thread?.kind === 'coordinateur' ? `Écris au Pilote de ${S.proj?.project.name || ''}…` : 'Écris dans ce fil…');
  const busy = S.thread && S.busy.has(S.thread.id);
  // Le sélecteur s'ouvre toujours : pendant que Jacquard répond, le choix vaut pour le prochain tour (le tour en cours garde son modèle).
  $('#pick-model').removeAttribute('disabled'); $('#pick-model').title = busy ? 'Jacquard répond : le modèle choisi servira au prochain tour' : 'Modèle (Ctrl+M)';
  majBoutonsEnvoi();
  suggAfficher();
}
// Pendant que Jacquard travaille, « Interrompre » prend la place d'« Envoyer » (même ligne, même gabarit) ; Envoyer (orienter
// l'agent) revient dès qu'il y a du texte, et le rond d'usage et « Question à côté » cèdent alors leur place (30/11 : Interrompre
// passait sous la barre de saisie quand les deux boutons étaient côte à côte).
function majBoutonsEnvoi() {
  const busy = !!(S.thread && S.busy.has(S.thread.id)), plein = !!$('#input')?.value.trim();
  $('#send').hidden = busy && !plein;
  $('#stop').hidden = !busy;
  const c = $('#composer'); if (c) { c.classList.toggle('occupe', busy); c.classList.toggle('occupe-plein', busy && plein); }
}
document.addEventListener('input', ev => { if (ev.target?.id === 'input') majBoutonsEnvoi(); });

// ---------- Suggestion de prochain message (29/11, comme ChatGPT) ----------
// Saisie vide et fil au repos : le serveur propose (petit modèle, mis en cache) un prochain message, affiché en grisé ; Tab
// l'insère, toute frappe l'efface, Échap la masque. Texte proposé seulement : rien n'est envoyé. Réglage : Réglages › Général.
const suggActive = () => LS.get('suggestions', true) !== false;
async function suggChercher() {
  const t = S.thread;
  if (!t || S.special || !suggActive() || t.incognito || S.busy.has(t.id)) { if (S.sugg) { S.sugg = null; suggAfficher(true); } return; }
  const tid = t.id, n = S.suggN = (S.suggN || 0) + 1;
  let r; try { r = await api(`/api/threads/${tid}/suggestion`); } catch { return; }
  if (n !== S.suggN || S.thread?.id !== tid || S.busy.has(tid) || $('#input').value) return;
  if (S.sugg?.tid === tid && S.sugg.masque && S.sugg.masque === r.suggestion) return; // masquée par Échap : elle ne revient pas
  S.sugg = r.suggestion ? { tid, texte: r.suggestion, vue: true } : null;
  suggAfficher(true);
}
function suggAfficher(restaurer = false) {
  const i = $('#input'), h = $('#sugg-hint'); if (!i || !h) return;
  const s = S.sugg, ok = !!(s && s.vue && S.thread?.id === s.tid && !i.value && !i.hidden && document.querySelector('#rec')?.hidden !== false && !S.busy.has(s.tid) && suggActive() && S.mode === 'msg');
  const avant = i.classList.contains('a-sugg');
  h.hidden = !ok; i.classList.toggle('a-sugg', ok);
  if (ok) { i.placeholder = s.texte; suggHauteur(i, s.texte); }
  else { if (restaurer) renderComposer(); if (avant && !i.value) grow(); }
}
// #100 : une suggestion plus longue qu'une ligne était coupée au milieu d'une phrase (la saisie vide ne fait qu'une
// ligne) : la saisie prend la hauteur du texte proposé (mesurée avec ce texte, puis vidée), comme s'il était tapé.
function suggHauteur(i, texte) {
  if (!i.offsetParent) return;
  const sel = document.activeElement === i;
  i.value = texte; i.style.height = 'auto';
  const h = Math.min(i.scrollHeight, 260);
  i.value = ''; i.style.height = h + 'px';
  if (sel) try { i.setSelectionRange(0, 0); } catch {}
}
function suggAccepter() {
  const s = S.sugg, i = $('#input'); if (!s?.vue || !i || i.value) return false;
  S.sugg = { ...s, vue: false, retenue: true }; i.value = s.texte; renderComposer(); grow(); noterBrouillon(); i.focus(); // gardée : revient si la saisie se vide
  try { i.setSelectionRange(i.value.length, i.value.length); } catch {}
  return true;
}
$('#sugg-hint').onmousedown = e => e.preventDefault();
$('#sugg-hint').onclick = () => suggAccepter();

// ---------- Popovers (modèle, niveau) ----------
function popover(anchor, html, onPick) {
  const p = $('#popover');
  p.style.maxHeight = ''; p.style.overflowY = ''; // remis à zéro (la fenêtre du rond de quota les borne)
  p.innerHTML = html;
  p.hidden = false;
  const r = anchor.getBoundingClientRect();
  p.style.left = Math.min(r.left, innerWidth - 350) + 'px';
  p.style.top = '';
  p.style.bottom = (innerHeight - r.top + 6) + 'px';
  const items = $$('.pop-item', p);
  let i = Math.max(0, items.findIndex(x => x.querySelector('.chk')));
  const hl = () => items.forEach((x, k) => x.classList.toggle('sel', k === i)); hl();
  items.forEach(x => x.onclick = () => { closePop(); onPick(x.dataset.v); });
  S.popKeys = e => {
    if (e.key === 'ArrowDown') { i = (i + 1) % items.length; hl(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { i = (i - 1 + items.length) % items.length; hl(); e.preventDefault(); }
    else if (e.key === 'Enter' && !e.target.closest?.('.usage-pop button, .usage-pop summary')) { e.preventDefault(); items[i]?.click(); }
    else if (e.key === 'Escape') { closePop(); }
  };
}
function closePop() { $('#popover').hidden = true; S.popKeys = null; }

// Sélecteur de modèle, dans l'esprit de celui de Claude : vrais noms, raccourcis 1 à 4, « Plus de modèles », effort.
const NOMS_CLAUDE = {
  opus: ['Opus 5.5', 'Le plus capable, pour le travail ambitieux'],
  fable: ['Fable 5.2', 'Rapide et capable, pour le quotidien exigeant'],
  sonnet: ['Sonnet 5.5', 'Le meilleur équilibre pour les tâches courantes'],
  haiku: ['Haiku 5.5', 'Le plus rapide, pour les réponses simples'],
};
const ANCIENS_CLAUDE = [['claude-opus-5', 'Opus 5'], ['claude-opus-4-8', 'Opus 4.8']];
function modelesClaude(cl) {
  const annonce = [...Object.keys(cl?.familles || {}), ...Object.keys(cl?.noms || {})];
  const ids = cl?.models?.length ? cl.models : Object.keys(NOMS_CLAUDE);
  return [...new Set([...ids, ...annonce])].filter(m => m && m !== 'auto');
}
let requeteFournisseurs = 0, actualisation = null;
async function majFournisseurs(forcer = false, essai = 0) {
  if (!forcer && actualisation) return;
  const numero = ++requeteFournisseurs;
  try {
    const prov = await (forcer ? api('/api/providers/rafraichir', { method: 'POST' }) : api('/api/providers'));
    if (numero !== requeteFournisseurs) return;
    S.providers = prov.fournisseurs || [];
    S.providersLe = Date.now();
    LS.set('providers', S.providers);
    try { renderComposer(); } catch {}
    // Une sonde lente rend en_cours. La suivre par GET sans la redémarrer.
    if (essai < 20 && S.providers.some(p => p.en_cours)) setTimeout(() => {
      if (numero === requeteFournisseurs) majFournisseurs(false, essai + 1);
    }, 3000);
    const pop = $('#popover');
    const bouton = pop.querySelector('[data-actualiser-modeles]');
    if (!pop.hidden && bouton) pickModel(bouton.dataset?.plus === '1', S.ongletModele, false);
  } catch {
    if (forcer) toast('Actualisation impossible. Les modèles précédents restent disponibles.', 'warn');
  }
}
const NOM_ONGLET = { claude: 'Claude', antigravity: 'Google', local: 'Local', codex: 'ChatGPT' };
const EFFORTS = [['low', 'Bas'], ['medium', 'Moyen'], ['high', 'Élevé'], ['xhigh', 'Très'], ['max', 'Max']];
function nomModele(provider, m) {
  const pv = S.providers.find(p => p.id === provider);
  if (pv?.familles?.[m]?.nom) return pv.familles[m].nom;
  if (pv?.noms?.[m]) return pv.noms[m];
  if (provider === 'claude') return NOMS_CLAUDE[m]?.[0] || ANCIENS_CLAUDE.find(a => a[0] === m)?.[1] || m;
  return m || 'modèle par défaut';
}
// Vrai refus du modèle : le serveur a répondu 400 avec sa raison (modèle invalide, local réservé…). Le reste (erreur
// réseau, 5xx du relais, réponse sans raison) n'est pas un refus : le choix reste et part avec le prochain message.
function refusModeleReel(e) { return !!(e && e.status === 400 && !e.sans_raison && String(e.message || '').trim()); }
// Le choix (modèle + effort) est gardé par le serveur pour ce fil : il suit l’utilisateur sur tous ses appareils.
function memoriserChoix(avant = null) {
  if (!S.thread) return;
  const tid = S.thread.id;
  api(`/api/threads/${tid}`, { method: 'PATCH', body: { choix_modele: S.sel, choix_effort: S.effort || null } }).then(t => { if (S.thread?.id === t.id) S.thread = t; }).catch(e => {
    if (!refusModeleReel(e)) { toast(`Choix du modèle pas encore enregistré (${e.message}) : il partira avec ton prochain message.`, 'warn'); return; }
    // Choix refusé par le serveur (ex. modèle local injoignable) : on revient au modèle d'avant et on le dit clairement,
    // au lieu d'afficher un choix qui ne tiendra pas (30/11, essai de Qwen).
    if (avant != null && S.thread?.id === tid) { S.sel = avant; LS.set('sel', avant); const m = LS.get('selByThread', {}); m[tid] = avant; LS.set('selByThread', m); renderComposer(); }
    toast(`Modèle non disponible : ${e.message}`, 'bad');
  });
}
function pickModel(plus = false, onglet = null, verifier = true) {
  // Pas de changement de modèle pendant que l'agent répond : il s'appliquerait au milieu d'un tour.
  const occupe = S.thread && S.busy.has(S.thread.id);
  const chk = v => S.sel === v ? '<span class="chk">✓</span>' : '';
  const [fSel] = S.sel.split(':');
  const prov = id => S.providers.find(p => p.id === id);
  // #81 : le modèle local (Qwen) est réservé aux fils ; jamais proposé pour la conversation principale ni un Pilote
  // (fil « coordinateur »), sauf projet sensible (modèles locaux seulement). Le serveur refuse de toute façon.
  const sansLocal = S.thread?.kind === 'coordinateur' && !S.proj?.project?.sensible;
  const onglets = [
    ['claude', 'Claude', !!prov('claude')],
    ['google', 'Google', !!prov('antigravity')],
    ['chatgpt', 'ChatGPT', !!prov('codex')],
    ['local', 'Local', S.providers.some(p => p.local) && !sansLocal],
    ['autres', 'Autres', S.providers.some(p => !p.local && !['claude', 'antigravity', 'codex'].includes(p.id))],
    ['auto', 'Auto', true],
  ].filter(o => o[2]);
  let actif = onglet || S.ongletModele || (S.sel === 'auto' ? 'auto' : fSel === 'antigravity' ? 'google' : fSel === 'codex' ? 'chatgpt' : fSel === 'local' || prov(fSel)?.local ? 'local' : fSel === 'claude' ? 'claude' : 'autres');
  if (!onglets.some(([id]) => id === actif)) actif = 'auto';
  S.ongletModele = actif;
  const ligne = (v, nom, sous, off = false, num = '') => `<button class="pop-item${off ? ' off' : ''}" data-v="${esc(v)}"><span class="num">${num}</span><span class="pm-n">${esc(nom)}</span><span class="pm-s">${esc(sous || '')}</span>${chk(v)}</button>`;
  let corps = '';
  if (actif === 'claude') {
    const cl = prov('claude');
    const ms = modelesClaude(cl);
    const anciens = Object.keys(cl.noms || {}).length || Object.keys(cl.familles || {}).length ? [] : ANCIENS_CLAUDE.filter(([id]) => !ms.includes(id));
    corps = ligne('claude:auto', 'Auto', 'selon la difficulté : Haiku, Sonnet ou Opus', !cl.ok) + ms.map((m, i) => ligne(`claude:${m}`, nomModele('claude', m), cl.familles?.[m]?.description || NOMS_CLAUDE[m]?.[1], !cl.ok, i + 1)).join('')
      + (!anciens.length ? '' : plus ? anciens.map(([id, nom]) => ligne(`claude:${id}`, nom, 'version précédente')).join('') : `<button class="pop-item" data-v="__plus"><span class="num"></span><span class="pm-s">Plus de modèles…</span></button>`);
  } else if (actif === 'google') {
    const g = prov('antigravity');
    const fams = Object.entries(g?.familles || {});
    corps = !g?.ok ? `<div class="pm-vide">${g?.en_cours ? 'Antigravity : vérification en cours…' : `Antigravity injoignable${g?.detail ? ` : ${esc(g.detail)}` : ''}`}</div>` : fams.length ? ligne('antigravity:auto', 'Auto', 'selon la difficulté : du plus léger au plus fort') + fams.slice(0, plus ? 99 : 6).map(([id, f]) => ligne(`antigravity:${id}`, f.nom, f.niveaux.filter(Boolean).length > 1 ? 'niveau selon l’effort' : '')).join('') + (!plus && fams.length > 6 ? `<button class="pop-item" data-v="__plus"><span class="num"></span><span class="pm-s">Plus de modèles…</span></button>` : '') : `<div class="pm-vide">Connecte Antigravity pour voir les modèles Gemini</div>`;
  } else if (actif === 'chatgpt') {
    const c = prov('codex');
    const ms = [...new Set((c.models?.length ? c.models : [c.modele_defaut]).filter(Boolean))];
    corps = !c.ok ? `<div class="pm-vide">${esc(c.detail || 'Codex injoignable')}</div>` : ['', ...ms].map((m, i) => ligne(`codex:${m}`, m ? nomModele('codex', m) : 'ChatGPT', m ? '' : 'modèle par défaut de ton abonnement · lecture seule', false, i + 1)).join('');
    if (c.catalogue_perime) corps += '<div class="pm-vide">Catalogue indisponible ou périmé</div>';
  } else if (actif === 'local' || actif === 'autres') {
    if (actif === 'local' && S.providers.some(p => p.local && p.ok)) corps += ligne('local:auto', 'Auto', 'le modèle local disponible');
    for (const p of S.providers.filter(p => (actif === 'local' ? p.local : (!p.local && !['claude', 'antigravity', 'codex'].includes(p.id))) && fournisseurVisible(p))) {
      const nom = String(p.nom || p.id).replace(/ \(.*\)$/, '');
      if (localEteint(p)) { corps += `<div class="pop-item off" title="${esc(p.allumer ? 'Pour l’allumer : ' + p.allumer : '')}"><span class="num"></span><span class="pm-n">${esc(nom)}</span><span class="pm-s pm-eteint">éteint (normal)${p.allumer ? ` · ${esc(p.allumer)}` : ''}</span></div>`; continue; }
      if (!p.ok) { corps += `<div class="pop-item off" title="${esc(p.detail || '')}"><span class="num"></span><span class="pm-n">${esc(nom)}</span><span class="pm-s pm-bad">${p.en_cours ? 'vérification…' : `injoignable${p.detail ? ` : ${esc(p.detail)}` : ''}`}</span></div>`; continue; }
      const models = [...new Set([...(p.models || []), p.modele_defaut].filter(Boolean))];
      for (const m of (models.length ? models.slice(0, 5) : [''])) corps += ligne(`${p.id}:${m}`, nom, m || 'par défaut');
    }
  } else corps = ligne('auto', 'Auto', 'selon les règles du projet, avec secours automatique') + (sansLocal && S.providers.some(p => p.local) ? '<div class="pm-vide">Modèle local (Qwen) : réservé aux fils, pour les tâches simples</div>' : '');
  const effort = `<div class="pm-eff"><span>Effort</span><div class="seg pm-seg">${[...EFFORTS, ['', 'Auto']].map(([k, n]) => `<button type="button" class="${(S.effort || '') === k ? 'on' : ''}" data-eff="${k}">${n}</button>`).join('')}</div></div>`;
  const cli = prov('codex');
  const lieu = cli?.machine === 'NAS' ? ' sur le NAS' : cli?.machine === 'PC' ? ' sur le PC' : '';
  const avis = cli?.cli_obsolete ? `CLI Codex ${esc(cli.version_cli)}${lieu} : mise à jour disponible (${esc(cli.derniere_version_cli)})` : '';
  const pied = `<div class="pm-eff"><span>${avis}</span><button type="button" data-actualiser-modeles data-plus="${plus ? 1 : 0}">Actualiser</button></div>`;
  popover($('#pick-model'), `<div class="model-pop"><div class="pm-tabs">${onglets.map(([k, n]) => `<button type="button" class="${k === actif ? 'on' : ''}" data-ong="${k}">${n}</button>`).join('')}</div><div class="pm-list">${corps}</div>${actif === 'claude' || actif === 'google' || actif === 'chatgpt' ? effort : ''}${pied}</div>`, v => {
    if (v === '__plus') return setTimeout(() => pickModel(true, actif), 0);
    if (S.thread && S.messages.some(x => x.role === 'assistant') && v !== S.sel) toast('Le nouveau modèle relira le contexte du fil (l’historique ancien est résumé pour limiter le coût).');
    if (occupe) toast('Jacquard finit sa réponse avec l’ancien modèle ; le nouveau servira au prochain tour.');
    const avant = S.sel; S.sel = v; S.choixLe = Date.now(); LS.set('sel', v); if (S.thread) { const m = LS.get('selByThread', {}); m[S.thread.id] = v; LS.set('selByThread', m); memoriserChoix(avant); } renderComposer(); $('#input').focus();
  });
  const pop = $('#popover');
  const actualiser = () => {
    if (!actualisation) actualisation = majFournisseurs(true).finally(() => { actualisation = null; });
  };
  pop.querySelector('[data-actualiser-modeles]').onclick = e => { e.stopPropagation(); actualiser(); };
  if (verifier && (!S.providersLe || Date.now() - S.providersLe > 60000)) actualiser();
  $$('[data-ong]', pop).forEach(b => b.onclick = e => { e.stopPropagation(); setTimeout(() => pickModel(false, b.dataset.ong), 0); });
  $$('[data-eff]', pop).forEach(b => b.onclick = e => { e.stopPropagation(); S.effort = b.dataset.eff || null; LS.set('effort', S.effort); memoriserChoix(); $$('[data-eff]', pop).forEach(x => x.classList.toggle('on', x === b)); renderComposer(); });
  // Téléphone : le bouton Mode n'a pas de place dans la barre ; on y accède par une ligne en bas de ce menu (web/mode-acces.js).
  if (estPatron() && !$('#pick-level').offsetWidth) installerModeAcces({ $, $$, api, esc, ic, toast, popover, closePop }), lienModeMobile(pop, () => setTimeout(pickLevel, 0), MODES[modeFil()][0].replace(/ \(par défaut\)$/, ''));
  const base = S.popKeys;
  S.popKeys = e => { if (actif === 'claude' && /^[1-9]$/.test(e.key)) { const b = $$('.pop-item[data-v^="claude:"]', pop)[Number(e.key) - 1]; if (b) { e.preventDefault(); b.click(); return; } } base?.(e); };
}
// Jacquard (patron) : un mode de permission, comme Claude Code (garde v2 du 30/11 : deux modes au lieu de quatre).
// Auto : le garde classe chaque action (server/garde.mjs) — libre (local et réversible, copie gardée), accord (vers
// l'extérieur, protections, suppression définitive, Administratif : carte dans « En attente de toi »), interdit.
// Les anciens modes (Demander, Classique, Auto-édition, Turbo) s'affichent et se comportent en Auto.
// 07/12 (L’utilisateur : « en bas, on doit pouvoir choisir ») : Demander et Turbo reviennent, Auto s'appelle Classique.
// Ils décident des cartes des commandes sur le PC (server/pc-sans-carte.mjs) ; « auto » reste la clé de Classique.
const MODES = {
  demander: ['Demander', 'Te demande avant chaque commande sur ton PC, et avant qu’un modèle local écrase un fichier. Les règles « Toujours pour ce projet » restent valables. Le reste suit Classique.', 'te demande avant chaque commande'],
  auto: ['Classique (par défaut)', 'Travaille seul tant que c’est local et réversible (une copie est gardée avant chaque modification ou suppression). Te demande seulement ce qui sort de la machine (mail, publication, push, réseau), ce qui touche aux protections et ce qui serait définitif. Interdits partout : secrets, argent, zones protégées.', 'seul tant que c’est réversible'],
  turbo: ['Turbo', 'Fait tout seul, même hors niveau Exécution, y compris les commandes sur ton PC. Une carte seulement pour supprimer, envoyer, publier ou pousser. Interdits partout : secrets, argent, zones protégées.', 'tout seul sauf supprimer, envoyer, publier'],
  plan: ['Lecture seule', 'Lit, cherche et te propose un plan. Ne modifie rien et ne lance rien.', 'lit et propose, ne modifie rien'],
};
const MODES_FIL = ['demander', 'auto', 'turbo']; // fils hors Jacquard : le niveau (Lecture, Édition, Exécution) garde son menu
const modeFil = () => MODES[S.thread?.permissions] ? S.thread.permissions : 'auto';
async function changerMode() {
  if (!S.thread) await ensureThread();
  const ordre = Object.keys(MODES), cur = modeFil();
  const v = ordre[(ordre.indexOf(cur) + 1) % ordre.length];
  try { S.thread = await api(`/api/threads/${S.thread.id}`, { method: 'PATCH', body: { permissions: v } }); toast(`Mode : ${MODES[v][0]}`); renderComposer(); } catch (err) { toast(err.message, 'bad'); }
}
const estPatron = () => S.pid === ROOT_PID && !S.thread?.incognito;
function pickLevel() {
  if (estPatron()) {
    // Menu compact (30/11) : Mode + Accès au PC + NAS + zones protégées, dans web/mode-acces.js.
    installerModeAcces({ $, $$, api, esc, ic, toast, popover, closePop });
    return ouvrirMenuMode({ ancre: $('#pick-level'), modes: MODES, cur: modeFil(), fil: S.thread?.id || null, projet: S.pid, ouvrirReglages: sec => openReglages(sec), choisirMode: async v => {
      if (!MODES[v]) return;
      if (!S.thread) await ensureThread();
      S.thread = await api(`/api/threads/${S.thread.id}`, { method: 'PATCH', body: { permissions: v } });
      toast(`Mode : ${MODES[v][0]}`); renderComposer();
    } });
  }
  const cur = effLevel(), curM = modeFil();
  const modes = MODES_FIL.map(k => `<button class="pop-item" data-v="mode:${k}" title="${esc(MODES[k][1])}">${ic('shield')}<span>${esc(MODES[k][0])}<div class="sub">${esc(MODES[k][2])}</div></span>${curM === k ? '<span class="chk">✓</span>' : ''}</button>`);
  const opts = Object.entries(S.regles.niveaux || {}).map(([k, n]) => `<button class="pop-item" data-v="${k}">${ic('shield')}<span>${esc(n.nom)}<div class="sub">${esc(n.description)}</div></span>${cur === k ? '<span class="chk">✓</span>' : ''}</button>`);
  popover($('#pick-level'), `<div class="pop-label">Mode de Jacquard dans ce fil</div>${modes.join('')}<div class="pop-label">Niveau de sécurité de ce fil</div>${opts.join('')}`, async v => {
    if (!S.thread) await ensureThread();
    if (v.startsWith('mode:')) { const m = v.slice(5); S.thread = await api(`/api/threads/${S.thread.id}`, { method: 'PATCH', body: { permissions: m } }); toast(`Mode : ${MODES[m][0]}`); return renderComposer(); }
    S.thread = await api(`/api/threads/${S.thread.id}`, { method: 'PATCH', body: { niveau: v } });
    toast(`Niveau : ${S.regles.niveaux[v].nom}`); renderComposer();
  });
}
async function toggleIncognito() {
  if (!S.thread) await ensureThread();
  const v = !S.thread.incognito, avant = S.thread, id = S.thread.id;
  // Mise à jour optimiste (30/11) : le bouton change tout de suite, la route confirme ensuite ; retour arrière si elle échoue.
  S.thread = { ...avant, incognito: v ? 1 : 0 };
  renderComposer();
  toast(v ? 'Incognito : aucun contexte personnel, pas d\'accès à l\'archive' : 'Contexte personnel réactivé');
  try {
    const rep = await api(`/api/threads/${id}`, { method: 'PATCH', body: { incognito: v } });
    if (S.thread?.id === id) S.thread = rep;
  } catch (e) {
    if (S.thread?.id === id) S.thread = avant;
    renderComposer(); toast(`Impossible de changer l'incognito : ${e.message}`);
  }
  renderComposer(); renderSide();
}

// ---------- Envoi ----------
async function ensureThread() {
  if (S.thread) return S.thread;
  const t = await api('/api/threads', { method: 'POST', body: { project_id: S.pid } });
  S.thread = t; S.messages = [];
  return t;
}
// ---------- Pièces jointes (comme Claude Code : glisser-déposer, Ctrl+V) ----------
S.pj = [];
const PJ_MAX = 30 * 1024 * 1024;
// Photo du téléphone (souvent 4 à 12 Mo) : réduite à 2048 px de côté en JPEG avant l'envoi, comme l'appli Claude.
async function reduireImage(f) {
  if (!/^image\/(jpeg|png|webp)$/.test(f.type) || !('createImageBitmap' in window)) return f;
  try {
    const img = await createImageBitmap(f, { imageOrientation: 'from-image' });
    if (Math.max(img.width, img.height) <= 2048 && f.size < 1.2e6) { img.close?.(); return f; }
    const k = Math.min(1, 2048 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); img.close?.();
    const b = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.85));
    return b && b.size < f.size ? new File([b], f.name.replace(/\.(png|webp|jpe?g)$/i, '') + '.jpg', { type: 'image/jpeg' }) : f;
  } catch { return f; }
}
async function ajouterPJ(files) {
  for (let f of files) {
    if (f.size > PJ_MAX) { toast(`${f.name} : trop gros (30 Mo max)`, 'bad'); continue; }
    const nom0 = f.name && f.name !== 'image.png' ? f.name : `collage-${Date.now()}.${(f.type.split('/')[1] || 'bin').replace('jpeg', 'jpg')}`;
    const p = { file: f, nom: nom0, url: f.type.startsWith('image/') ? URL.createObjectURL(f) : null, prog: 0, etat: 'prep' };
    S.pj.push(p); renderPJ();
    f = await reduireImage(f); if (f !== p.file) { p.file = f; p.nom = f.name; }
    televerserUne(p);
  }
}
// Envoi d'une pièce jointe avec progression ; « × » l'annule. Rangée dans donnees/pieces-jointes/<fil>/ du projet.
function televerserUne(p) {
  if (!S.pj.includes(p)) return;
  p.etat = 'envoi'; renderPJ();
  const x = new XMLHttpRequest(); p.xhr = x;
  p.fini = new Promise(ok => {
    x.open('POST', `/api/projects/${encodeURIComponent(S.pid)}/pieces-jointes?nom=${encodeURIComponent(p.nom)}${S.thread ? `&fil=${encodeURIComponent(S.thread.id)}` : ''}`);
    x.setRequestHeader('content-type', 'application/octet-stream'); x.setRequestHeader('x-jacquard-client', '1');
    x.upload.onprogress = e => { if (e.lengthComputable) { p.prog = e.loaded / e.total; majPJ(p); } };
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch {} if (x.status < 300) { p.etat = 'ok'; p.chemin = j.chemin; } else { p.etat = 'erreur'; p.erreur = j.error || `erreur ${x.status}`; toast(`${p.nom} : ${p.erreur}`, 'bad'); } renderPJ(); ok(); };
    x.onerror = () => { p.etat = 'erreur'; p.erreur = 'réseau'; renderPJ(); ok(); };
    x.onabort = () => ok();
    x.send(p.file);
  });
}
function majPJ(p) { const el = document.querySelector(`#pj [data-pj-prog="${S.pj.indexOf(p)}"]`); if (el) el.style.width = Math.round(p.prog * 100) + '%'; }
function renderPJ() {
  const z = $('#pj');
  z.hidden = !S.pj.length;
  z.innerHTML = S.pj.map((p, i) => `<span class="pj ${p.etat || ''}" title="${esc(p.erreur || p.nom)}">${p.etat === 'envoi' || p.etat === 'prep' ? `<span class="pj-prog"><span data-pj-prog="${i}" style="width:${Math.round((p.prog || 0) * 100)}%"></span></span>` : ''}${p.etat === 'erreur' ? `<button type="button" class="pj-re" data-pj-re="${i}">réessayer</button>` : ''}${p.url ? `<img src="${p.url}" alt="">` : `<span class="pj-ext">${esc((p.nom.split('.').pop() || '').toUpperCase().slice(0, 4))}</span>`}<span class="pj-n">${esc(p.nom)}</span><button type="button" data-pj-x="${i}" title="Retirer">×</button></span>`).join('');
  $$('[data-pj-x]', z).forEach(b => b.onclick = () => { const p = S.pj.splice(Number(b.dataset.pjX), 1)[0]; try { p?.xhr?.abort(); } catch {} renderPJ(); });
  $$('[data-pj-re]', z).forEach(b => b.onclick = () => televerserUne(S.pj[Number(b.dataset.pjRe)]));
}
async function televerserPJ() {
  if (!S.pj.length) return '';
  await Promise.all(S.pj.map(p => p.fini || Promise.resolve()));
  const ko = S.pj.filter(p => p.etat !== 'ok');
  if (ko.length) throw new Error(`pièce jointe non envoyée : ${ko.map(p => p.nom).join(', ')} (réessaie ou retire-la)`);
  const chemins = S.pj.map(p => p.chemin);
  S.pj = []; renderPJ();
  return `\n\n[Pièces jointes, dans le dossier du projet : ${chemins.join(', ')}. Lis-les avec Read si besoin.]`;
}
const zoneSaisie = () => $('#composer');
document.addEventListener('submit', e => { const f = e.target.closest?.('[data-avis-f]'); if (!f) return; e.preventDefault(); const v = f.querySelector('input').value.trim(); donnerAvis(Number(f.dataset.avisF), Number(f.dataset.etoiles), v, true); }, true);
function formaterDejaRepondu(c = {}) {
  const lib = String(c.option_choisie || c.reponse || '').replace(/^Mon choix\s*:\s*\d+\.\s*/i, '').replace(/^répondu\s*:\s*/i, '').trim();
  const h = c.repondu_le ? (() => { const d = new Date(c.repondu_le); return Number.isFinite(d.getTime()) ? d.toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(':', 'h') : ''; })() : '';
  if (lib && h) return `Tu as déjà répondu : ${lib}, ${h}`;
  if (lib) return `Tu as déjà répondu : ${lib}`;
  if (h) return `Tu as déjà répondu à ${h}`;
  return 'Tu as déjà répondu à cette question';
}
function griserCarteRepondue(el, message, optionChoisie = '') {
  const carte = el?.closest?.('.choix, .dq, .aq');
  if (!carte) return;
  carte.classList.add('repondue');
  if (message) carte.dataset.dejaRep = message;
  carte.querySelectorAll('button, input, textarea').forEach(x => { x.disabled = true; });
  if (optionChoisie) {
    for (const b of carte.querySelectorAll('.choix-b')) {
      if (b.querySelector('.choix-l1 b')?.textContent?.trim() === optionChoisie.trim()) b.classList.add('choisi');
    }
  }
  carte.querySelector('.choix-f')?.remove();
  carte.querySelector('.choix-suite')?.remove();
  if (message) {
    let rep = carte.querySelector('.choix-rep');
    if (!rep) { rep = document.createElement('div'); rep.className = 'choix-rep'; carte.appendChild(rep); }
    rep.textContent = `✓ ${message}`;
  }
}
document.addEventListener('submit', async e => {
  const f = e.target.closest?.('[data-choixf]'); if (!f) return; e.preventDefault();
  const v = f.querySelector('input').value.trim(); if (!v) return;
  const carte = f.closest('.choix');
  carte?.querySelectorAll('button, input').forEach(x => { x.disabled = true; });
  try {
    await api(`/api/messages/${f.dataset.choixf}/choix`, { method: 'POST', body: { precision: v } });
    toast('Réponse envoyée à Jacquard');
    if (S.thread) { await loadThread(S.thread.id); redrawConv(); }
    loadDemandes();
  } catch (err) {
    if (err.status === 409 || err.data?.deja_repondu) {
      toast(err.message, 'warn');
      griserCarteRepondue(f, err.message, err.data?.option_choisie || '');
      loadDemandes();
    } else {
      carte?.querySelectorAll('button, input').forEach(x => { x.disabled = false; });
      toast(err.message, 'bad');
    }
  }
}, true);
// Bouton trombone (indispensable sur téléphone : ni glisser-déposer ni collage de fichier) : photo, galerie ou fichier.
for (const id of ['#pj-input', '#pj-photo', '#pj-camera']) $(id).onchange = e => { ajouterPJ([...e.target.files]); e.target.value = ''; };
$('#joindre').onclick = () => {
  if (!TEL()) return $('#pj-input').click();
  feuille([{ ic: 'camera', t: 'Appareil photo', run: () => $('#pj-camera').click() }, { ic: 'image', t: 'Photos', run: () => $('#pj-photo').click() }, { ic: 'file', t: 'Fichiers', run: () => $('#pj-input').click() }]);
};
// Feuille en bas de l'écran (téléphone) : choix simples, fermée par le voile, le retour Android ou un glissé vers le bas.
function feuille(items, titre = '') {
  fermerFeuille();
  const el = document.createElement('div'); el.id = 'feuille'; el.setAttribute('role', 'dialog');
  el.innerHTML = `<div class="f-voile"></div><div class="f-panneau"><div class="f-poignee"></div>${titre ? `<div class="f-titre">${esc(titre)}</div>` : ''}${items.map((x, i) => `<button class="f-item" data-f-i="${i}">${x.ic ? ic(x.ic) : ''}<span>${esc(x.t)}${x.s ? `<small>${esc(x.s)}</small>` : ''}</span></button>`).join('')}</div>`;
  document.body.append(el); requestAnimationFrame(() => el.classList.add('on'));
  el.querySelector('.f-voile').onclick = () => fermerFeuille(true);
  el.querySelectorAll('[data-f-i]').forEach(b => b.onclick = () => { fermerFeuille(true); items[Number(b.dataset.fI)].run(); });
  const pan = el.querySelector('.f-panneau'); let y0 = null;
  pan.addEventListener('touchstart', e => { y0 = e.touches[0].clientY; }, { passive: true });
  pan.addEventListener('touchmove', e => { if (y0 != null) { const dy = Math.max(0, e.touches[0].clientY - y0); pan.style.transform = `translateY(${dy}px)`; } }, { passive: true });
  pan.addEventListener('touchend', e => { const dy = (e.changedTouches[0].clientY - (y0 ?? 0)); y0 = null; pan.style.transform = ''; if (dy > 80) fermerFeuille(true); });
  history.pushState({ feuille: 1 }, '');
}
function fermerFeuille(retour = false) { const el = document.getElementById('feuille'); if (!el) return; el.remove(); if (retour && history.state?.feuille) history.back(); }
addEventListener('popstate', () => fermerFeuille());
// Fichier de projet glissé ou collé depuis Jacquard (pastille, image jointe, lien) → pièce jointe, quel que soit son type.
// Même projet : jointe par son chemin, sans copie ; autre projet : récupérée (route de lecture seule) puis téléversée.
async function joindreFichierProjet(c) {
  if (c.pid === S.pid) {
    if (!S.pj.some(p => p.chemin === c.rel)) S.pj.push({ nom: c.nom, chemin: c.rel, etat: 'ok', url: IMAGE.test(c.nom) ? `/api/projects/${encodeURIComponent(c.pid)}/brut?chemin=${encodeURIComponent(c.rel)}` : null });
    return renderPJ();
  }
  try {
    const r = await fetch(urlTelechargement(c.pid, c.rel));
    if (!r.ok) throw new Error(`erreur ${r.status}`);
    ajouterPJ([new File([await r.blob()], c.nom, { type: typeDe(c.nom) })]);
  } catch (err) { toast(`${c.nom} : ${err.message}`, 'bad'); }
}
document.addEventListener('paste', e => {
  if (!e.target.closest?.('#composer')) return;
  const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); return ajouterPJ(fs); }
  const c = fichierInterne(e.clipboardData?.getData('text/plain')); if (c) { e.preventDefault(); joindreFichierProjet(c); }
});
// Une simple adresse (text/uri-list) n'est acceptée que sur la zone de saisie : ailleurs, accepter le dépôt d'un lien
// externe ferait naviguer l'onglet vers ce lien.
const depotFichier = e => { const t = e.dataTransfer?.types || []; return t.includes('Files') || t.includes(MIME_FICHIER) || (t.includes('text/uri-list') && !!e.target?.closest?.('#composer')); };
document.addEventListener('dragover', e => { if (depotFichier(e) && !$('#composer').hidden) { e.preventDefault(); zoneSaisie().classList.add('depot'); } });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) zoneSaisie().classList.remove('depot'); });
document.addEventListener('drop', e => {
  if ($('#composer').hidden) return;
  zoneSaisie().classList.remove('depot');
  if (e.dataTransfer?.files?.length) { e.preventDefault(); ajouterPJ([...e.dataTransfer.files]); }
  else {
    const c = fichierDuTransfert(e.dataTransfer);
    // Lien externe : texte dans le champ (comportement du navigateur) ; jamais de navigation depuis le reste de la zone.
    if (!c) { if (e.target?.closest?.('#composer') && !e.target.closest('textarea, input, [contenteditable]')) e.preventDefault(); return; }
    e.preventDefault(); joindreFichierProjet(c);
  }
  $('#input').focus();
});

// apres : envoyé pendant une réponse avec Ctrl+Entrée (« Après la fin ») ; sinon « Orienter ».
async function send(text, reprise = null, { apres = false } = {}) {
  S.forceBas = true;
  try { text = (text || '') + await televerserPJ(); } catch (err) { toast(err.message, 'bad'); return; } // on vient d'écrire : on suit la réponse
  text = text.trim();
  if (!text) return;
  // Commandes : /compact [consigne], /rewind [n°], /passation, /budget [+X] (traitées sans tour de modèle).
  if (S.mode !== 'task' && /^\/(compact|rewind|passation|budget|objectif|oubli(?:e|er)?)\b/i.test(text)) return commandeSlash(text);
  // /side [question] : une question à côté, en lecture seule, sans toucher au fil (web/tours.js).
  if (/^\/side\b/i.test(text)) { $('#input').value = ''; grow(); return ouvrirCote(text.replace(/^\/side\b\s*/i, '')); }
  // /handoff [objectif] : un fil propre, avec un brouillon de reprise à relire avant d'envoyer (comme Amp).
  if (/^\/handoff\b/i.test(text)) { $('#input').value = ''; grow(); return passerAFilPropre(text.replace(/^\/handoff\b\s*/i, '')); }
  const modeTour = ['question', 'plan'].includes(S.mode) ? S.mode : null;
  let envoi = null;
  try {
    if (S.mode === 'task') {
      const titre = text.split('\n')[0].slice(0, 80);
      S.waitTaskThread = true;
      await api('/api/tasks', { method: 'POST', body: { project_id: S.pid, titre, consigne: text, lancer: true, sel: S.sel } });
      toast('Tâche lancée : un vérificateur contrôlera le résultat');
      S.mode = 'msg'; renderComposer();
      return;
    }
    const t = await ensureThread();
    // Une réponse est en cours : le message part tout de suite (Jacquard le lit en cours de route, ou il attend la fin de
    // la réponse) mais il reste affiché EN FILE, sous la réponse en cours, jamais au-dessus.
    if (S.busy.has(t.id)) {
      if (modeTour) { { const i = $('#input'); i.value = i.value.trim() ? text + '\n' + i.value : text; } grow(); toast('Une réponse est en cours : attends sa fin pour une question ou un plan (ou repasse en Message pour orienter)', 'warn'); return; }
      if (reprise && S.messages.includes(reprise)) { envoi = reprise; Object.assign(envoi, { content: text, _etat: 'envoi', _t: Date.now(), _file: true, thread_id: t.id }); }
      else { envoi = { id: 'envoi-' + Date.now(), role: 'user', author: 'proprio', content: text, _etat: 'envoi', _t: Date.now(), _file: true, thread_id: t.id }; S.messages.push(envoi); }
      renderConv($('#view'));
      const r = await api(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text, sel: S.sel, effort: S.effort || null, envoi: apres ? 'apres' : 'orienter' } });
      if (r?.attente_id != null) {
        // Gardé « en attente » par Jacquard (lu au prochain outil, ou après la réponse) : la bulle devient celle de la
        // liste d'attente, au même endroit (même clé), modifiable et annulable par son id.
        CLES_ATT.set(t.id + '|' + r.attente_id, 'm' + envoi.id);
        const a = S.attente[t.id] ||= []; if (!a.some(x => x.id === r.attente_id)) a.push({ id: r.attente_id, texte: text, mode: r.mode, envoi: r.envoi || (apres ? 'apres' : 'orienter') });
        S.messages = S.messages.filter(x => x !== envoi);
        if (S.thread?.id === t.id) renderConv($('#view'));
      } else setTimeout(async () => { if (S.thread?.id === t.id && S.messages.includes(envoi)) { try { await loadThread(t.id); if (S.tab === 'conv' && !S.special) renderConv($('#view')); } catch {} } }, 2500);
      return;
    }
    S.live[t.id] = { provider: S.sel === 'auto' || S.sel === 'local:auto' ? '…' : S.sel.split(':')[0], model: '', text: '', thinking: '', tools: [], debut: Date.now() };
    S.busy.add(t.id);
    if (reprise && S.messages.includes(reprise)) { envoi = reprise; Object.assign(envoi, { content: text, _etat: 'envoi', _t: Date.now(), _file: false, thread_id: t.id }); }
    else { envoi = { id: 'envoi-' + Date.now(), role: 'user', author: 'proprio', content: text, _etat: 'envoi', _t: Date.now(), thread_id: t.id }; S.messages.push(envoi); }
    renderComposer(); renderConv($('#view'));
    await api(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text, sel: S.sel, effort: S.effort || null, ...(modeTour ? { mode_tour: modeTour } : {}) } });
    // Le direct (SSE) peut être coupé (veille, réseau) : si le vrai message n'est pas arrivé, on relit le fil.
    setTimeout(async () => { if (S.thread?.id === t.id && S.messages.includes(envoi)) { try { await loadThread(t.id); renderComposer(); if (S.tab === 'conv' && !S.special) renderConv($('#view')); } catch {} } }, 2500);
  } catch (e) {
    if (envoi) { envoi._etat = 'echec'; envoi._err = e.message; }
    // Échec d'un message écrit pendant une réponse : la réponse en cours, elle, continue.
    if (S.thread && !envoi?._file) { delete S.live[S.thread.id]; S.busy.delete(S.thread.id); }
    // Budget du fil atteint : rien n'est parti ; le texte revient dans la saisie et le bandeau propose de continuer.
    if (e.status === 402) { { const i = $('#input'); i.value = i.value.trim() ? text + '\n' + i.value : text; } grow(); S.budget = e.data?.budget || S.budget; if (S.thread) S.thread.etat = 'budget_atteint'; toast(e.message, 'warn'); renderAll(); rendreChipsCtx(); return; }
    toast(e.message, 'bad'); renderAll();
  }
}

// ---------- Événements en direct ----------
// Fiabilité : un EventSource qui reçoit une réponse HTTP d'erreur (502 du proxy Tailscale pendant un redémarrage) s'arrête
// pour de bon (readyState CLOSED) : le fil restait figé jusqu'au rechargement. On le recrée donc nous-mêmes, avec un délai
// croissant + gigue, en redonnant le dernier id reçu (?depuis=) : le serveur rejoue ce qui a été manqué, ou demande une
// resynchronisation. Chien de garde : sans battement depuis 40 s (téléphone en veille, connexion morte), on reconnecte.
// Petit indicateur « reconnexion… » à côté du point vert.
const SSE = { es: null, essai: 0, dernierId: '', coupe: false, minuteur: null, vu: 0 };
function indicateurDirect(etat) {
  const l = $('#live'); if (!l) return;
  l.classList.toggle('on', etat === 'on'); l.classList.toggle('reco', etat === 'reco');
  l.title = etat === 'on' ? 'Connexion en direct' : 'Reconnexion au serveur…';
  let b = $('#reconnexion');
  if (etat === 'reco' && !b) { b = document.createElement('span'); b.id = 'reconnexion'; b.className = 'reconnexion'; b.textContent = 'reconnexion…'; l.after(b); }
  if (b) b.hidden = etat !== 'reco';
}
function sseReconnecter(immediat = false) {
  if (SSE.minuteur) return;
  SSE.coupe = true; indicateurDirect('reco');
  try { SSE.es?.close(); } catch {}
  const d = immediat ? 0 : Math.min(30000, 1000 * 2 ** Math.min(SSE.essai++, 5)) * (0.5 + Math.random() / 2);
  SSE.minuteur = setTimeout(() => { SSE.minuteur = null; sseOuvrir(); }, d);
}
function sseOuvrir() {
  const es = SSE.es = new EventSource('/api/events' + (SSE.dernierId ? `?depuis=${encodeURIComponent(SSE.dernierId)}` : ''));
  SSE.vu = Date.now();
  es.onopen = () => { SSE.essai = 0; SSE.vu = Date.now(); indicateurDirect('on'); };
  es.onerror = () => {
    if (SSE.es !== es) return;
    // La révision de l'instantané sera revérifiée à la reconnexion.
    indicateurDirect('reco'); SSE.coupe = true;
    if (es.readyState === EventSource.CLOSED) sseReconnecter();
  };
  es.addEventListener('ping', () => { SSE.vu = Date.now(); });
  es.addEventListener('hello', e => {
    SSE.vu = Date.now();
    const h = JSON.parse(e.data);
    if (!SSE.dernierId) SSE.dernierId = h.id;
    // Rejoué par le serveur (h.rejoue = nombre) : rien d'autre à faire ; sinon (serveur redémarré, tampon dépassé) : resync.
    if (SSE.coupe) { SSE.coupe = false; if (h.rejoue == null) { SSE.dernierId = h.id; void invaliderCopiesLocales(); resynchroniser(); } else { loadPermissions(); loadDemandes(); } }
  });
  es.addEventListener('resync', () => { void invaliderCopiesLocales(); resynchroniser(); });
  es.onmessage = e => { SSE.vu = Date.now(); if (e.lastEventId) SSE.dernierId = e.lastEventId; surEvenement(JSON.parse(e.data)); };
}
setInterval(() => { if (SSE.es && !SSE.minuteur && Date.now() - SSE.vu > 40000) sseReconnecter(true); }, 5000);
// Retour au premier plan (téléphone) ou réseau revenu : on vérifie tout de suite.
document.addEventListener('visibilitychange', () => { if (!document.hidden && SSE.es && (SSE.es.readyState !== EventSource.OPEN || Date.now() - SSE.vu > 20000)) sseReconnecter(true); });
window.addEventListener('online', () => { if (SSE.es) sseReconnecter(true); });
// Un seul dessin par image. Les événements du flux ne redessinent que la réponse en cours ; un autre événement
// (message, état) demande un dessin complet, qui l'emporte s'ils tombent dans la même image.
let pending = false, complet = false;
const planifier = tout => { if (tout) complet = true; if (pending) return; pending = true; requestAnimationFrame(() => { pending = false; const c = complet; complet = false; if (S.tab === 'conv' && !S.special) (c ? renderConv($('#view')) : redrawLive()); }); };
const redrawConv = () => planifier(true), redrawFlux = () => planifier(false);
// ---------- Clic droit et barre modifiable (menu-contextuel.js, barre-modifiable.js) ----------
async function deplacerFil(tid, pid) {
  const t = S.proj?.fils?.find(x => x.id === tid), dest = pid === ROOT_PID ? 'Jacquard' : (projById(pid)?.name || pid);
  try { await api(`/api/threads/${tid}`, { method: 'PATCH', body: { project_id: pid } }); }
  catch (err) { return toast(`Déplacement refusé : ${err.message}`, 'bad'); }
  toast(`« ${t?.title || 'Fil'} » déplacé dans ${dest}`);
  await refreshProjects().catch(() => {});
  if (S.thread?.id === tid) go({ pid, tid }); else await refreshProject().catch(() => {});
}
async function deplacerProjet(id, parent) {
  const p = projById(id), dest = parent === ROOT_PID ? 'Jacquard' : (projById(parent)?.name || parent);
  if (!await confirmer(`Ranger le projet « ${p?.name || id} » dans « ${dest} » ? Ses fils, tâches et fichiers le suivent ; tu peux le redéplacer ensuite.`, { ok: 'Déplacer' })) return;
  try { await api(`/api/projects/${encodeURIComponent(id)}/deplacer`, { method: 'POST', body: { parent_id: parent } }); }
  catch (err) { return toast(`Déplacement refusé : ${err.message}`, 'bad'); }
  toast(`« ${p?.name || id} » rangé dans ${dest}`);
  await refreshProjects().catch(() => {}); await refreshProject().catch(() => {});
}
async function renommerFil(tid) {
  const t = S.proj?.fils?.find(x => x.id === tid) || (S.thread?.id === tid ? S.thread : null);
  const nom = await demander('Nouveau nom du fil', t?.title || '');
  if (nom == null || !nom.trim() || nom.trim() === t?.title) return;
  try { await api(`/api/threads/${tid}`, { method: 'PATCH', body: { title: nom.trim().slice(0, 200) } }); toast('Fil renommé'); } catch (err) { return toast(err.message, 'bad'); }
  if (S.thread?.id === tid) S.thread.title = nom.trim();
  await refreshProject().catch(() => {}); renderTop();
}
async function renommerProjet(pid) {
  const p = projById(pid);
  const nom = await demander('Nouveau nom du projet', p?.name || '');
  if (nom == null || !nom.trim() || nom.trim() === p?.name) return;
  try { await api(`/api/projects/${encodeURIComponent(pid)}`, { method: 'PATCH', body: { name: nom.trim().slice(0, 120) } }); toast('Projet renommé'); } catch (err) { return toast(err.message, 'bad'); }
  await refreshProjects().catch(() => {}); await refreshProject().catch(() => {}); renderTop();
}
function installerBarreInterface() {
  try { installerBarreAppli(); } catch (e) { console.warn('barre appli', e); }
  installerBarreModifiable({ S, api, toast, ic, ajouterModule: () => ajouterModuleJacquard().catch(e => toast(e.message, 'bad')), ROOT_PID, rendre: g => { if (g === 'onglets' || g === 'tout') renderTop(); if (g !== 'onglets') renderSide(); }, deplacerFil, deplacerProjet, fermerMenu, ouvrirMenu });
  installerZip({ apercuFichier, esc, fmtTaille, ago, icons, ic });
  installerActionsFichier({ api, toast });
  installerMenuContextuel({ S, api, esc, toast, go, ROOT_PID, bureau: () => !!window.jacquardDesktop, grow: () => grow(), projectSettings, renommerFil, renommerProjet, deplacerFil, deplacerProjet,
    nouveauFil: async pid => { const t = await api('/api/threads', { method: 'POST', body: { project_id: pid } }); go({ pid, tid: t.id }); } });
}
function connect() {
  // Bouton « Exécuter » des blocs de commande (web/commandes-pc.js) : installé une fois connecté.
  if (!S.enCoursPret) { S.enCoursPret = true; installerEnCours({ api, esc, ic, toast, confirmer, portee: () => ({ pid: S.special ? 'jacquard' : S.pid, tid: S.special ? null : S.thread?.id || null }), visible: () => true, rendre: () => rendreFlux(), ouvrirFil: (pid, tid) => go({ pid, tid }) }); }
  // Clic droit propre à Jacquard et barre de gauche modifiable (glisser-déposer, ordre gardé sur le serveur).
  if (!S.barreModif) { S.barreModif = true; installerBarreInterface(); }
  // « Récents » en haut de la barre de gauche (web/recents.js) : dernières conversations de tous les projets, par état.
  if (!S.recentsPret) { S.recentsPret = true; installerRecents({ api, esc, toast, ouvrirFil: (pid, tid) => go({ pid, tid }), courant: () => (S.special ? null : S.thread?.id || null), renderSide: () => renderSide() }); }
  // Pastilles de fichiers = vrais fichiers : glisser vers le bureau / WhatsApp / Discord, copier, partager (web/fichiers-glisser.js).
  if (!S.fichiersGlisser) { S.fichiersGlisser = true; installerFichiersGlisser({ S, toast }); }
  installerRetoursEvolution({ toast }); // « Envoyer à Évolution » et Réglages › Évolution (web/retours-evolution.js)
  if (!S.classement) { S.classement = true; installerClassement({ api, toast }); } // notes des skills et classements (web/classement.js)
  if (!S.terminalFil) { S.terminalFil = true; installerTerminalFil({ api, toast, bureau: () => !!window.jacquardDesktop, threadId: () => (S.tab === 'conv' && !S.special ? S.thread?.id : null), fermerAutres: () => { fermerSousFilPanneau(); if (brouillonOuvert()) fermerBrouillon(); } }); }
  if (!S.cmdPC) { S.cmdPC = true; installerCommandesPC({ api, esc, ic, toast, bureau: () => !!window.jacquardDesktop, threadId: () => (S.tab === 'conv' && !S.special ? S.thread?.id : null) }); }
  loadOrch(0);
  sseOuvrir();
}
// Lot 4 (web/tours.js) : restauration, diff commentable, plan commentable, questions à côté, sous-fils.
installerTours({ ouv: k => ouv(k), api, esc, md, ic, toast, confirmer, provName, ago, etatHtml: n => etatHtml(n), S: () => S, estPatron: () => estPatron(), go: o => go(o),
  brouillon: (tid, texte) => { const b = LS.get('brouillons', {}); b[tid] = texte; LS.set('brouillons', b); },
  envoyer: async (texte, mode = 'msg') => { S.mode = mode; renderComposer(); await send(texte); },
  mettreSaisie: (texte, ajouter = false) => { const i = $('#input'); i.value = ajouter && i.value.trim() ? `${i.value.replace(/\s+$/, '')}\n\n${texte}` : texte; grow(); i.focus(); try { i.setSelectionRange(i.value.length, i.value.length); } catch {} },
  recharger: async () => { if (!S.thread) return; await loadThread(S.thread.id); if (S.tab === 'conv' && !S.special) renderConv($('#view')); renderComposer(); },
  rerendre: () => { if (S.tab === 'conv' && !S.special && S.thread) renderConv($('#view')); },
  // « Continuer » un plan d'un fil réglé en mode Plan (Jacquard) : le fil repasse en Auto pour pouvoir agir.
  continuerPlan: async () => { if (S.thread?.permissions === 'plan') { try { S.thread = await api(`/api/threads/${S.thread.id}`, { method: 'PATCH', body: { permissions: 'auto' } }); toast('Mode : Auto'); } catch (err) { toast(err.message, 'bad'); } } } });
// Idées T3 Code (web/modifs-fil.js) : modifs du fil (diff, valider, PR), repère de bascule, remontée des demandes.
installerModifsFil({ api, esc, ic, toast, S: () => S, attenteCarte: d => attenteCarte(d) });
installerPlan({ esc, S: () => S, redessiner: () => redrawConv() }); // plan du fil (web/plan-fil.js)
installerSurvol({ api, esc }); // aperçu du plan au survol d'un fil (web/plan-survol.js)
// Brouillon de gros projet (01/12, web/brouillon-projet.js) : panneau dans la colonne de droite, carte dans le fil.
installerBrouillon({ S: () => S, api, toast, renderRight: () => renderRight(), redessinerConv: () => { if (S.tab === 'conv' && !S.special && S.thread) redrawConv(); },
  tiroir: () => TIROIR_DROIT(),
  ouvrirTiroir: () => { if (!document.body.classList.contains('right-open')) { document.body.classList.add('right-open'); history.pushState({ tiroir: 1 }, ''); } },
  fermerTiroir: () => { if (document.body.classList.contains('right-open')) { document.body.classList.remove('right-open'); if (history.state?.tiroir) history.back(); } },
  envoyer: async (texte, fichiers = []) => { if (fichiers.length) await ajouterPJ(fichiers); await send(texte); } });
installerSousFilPanneau({ go: o => go(o) }); // sous-fil ouvert à droite (web/sous-fil-panneau.js)
function surEvenement(ev) {
  {
    const here = S.thread && ev.thread_id === S.thread.id;
    // Vue Architecture ouverte : redessinée après tout changement d'état (fil, tâche, projet, demande, réponse).
    if (S.special === 'carte' && ['busy', 'task', 'thread', 'project', 'demande', 'message'].includes(ev.type)) carteBientot();
    // Onglet « En cours » : relu après tout ce qui démarre ou s'arrête.
    if (['busy', 'task', 'orchestration', 'pc_commande', 'en_cours', 'workflow'].includes(ev.type)) surEvEnCours();
    surEvRecents(ev); // « Récents » : relecture groupée (web/recents.js)
    if (ev.type === 'absence') appliquerAbsenceEvent(ev); // mode absent (web/absence.js)
    if (ev.type === 'boite-notif') chargerNotifs(); // notifications de messages (web/notifs-messages.js)
    switch (ev.type) {
      case 'busy':
        S.evenementsFils.set(ev.thread_id, { busy: ev.busy, version: ++S.versionFils });
        if (ev.busy) S.busy.add(ev.thread_id); else { S.busy.delete(ev.thread_id); delete S.live[ev.thread_id]; }
        if (here) { renderComposer(); redrawConv(); }
        renderSide();
        loadOrch();
        if (!ev.busy) { refreshProjects(); if (here) { loadThreadUsage(); setTimeout(suggChercher, 800); majModifs(1200); } }
        if (!ev.busy && here && ML.actif && S.bot && ev.thread_id === S.bot.thread?.id) setTimeout(relancerEcoute, 600); // mains libres : on réécoute après la réponse
        break;
      case 'stream_start': S.live[ev.thread_id] = { provider: ev.provider, model: ev.model, text: '', thinking: '', tools: [], debut: Date.now() }; if (here) { if (S.messages.some(m => m._depart && m.thread_id === ev.thread_id)) resynchroniserFil(ev.thread_id).then(() => { S.messages = S.messages.filter(m => !(m._depart && m.thread_id === ev.thread_id && Date.now() - m._t > 1500)); redrawConv(); }); redrawFlux(); } break;
      case 'delta': (S.live[ev.thread_id] ||= { text: '', thinking: '', tools: [] }).text += ev.text; if (here) redrawFlux(); break;
      case 'thinking': (S.live[ev.thread_id] ||= { text: '', thinking: '', tools: [] }).thinking += ev.text; if (here) redrawFlux(); break;
      case 'plan': survolPlanMaj(ev); if (here) { S.plan = ev.plan ? { ...ev.plan, thread_id: ev.thread_id } : null; redrawConv(); } break;
      case 'brouillon': surEvBrouillon(ev); break; // brouillon de gros projet (web/brouillon-projet.js)
      case 'tool': (S.live[ev.thread_id] ||= { text: '', thinking: '', tools: [] }).tools.push({ ...ev.tool }); if (here) redrawFlux(); break;
      case 'tool_result': { refreshPreviewBientot(); const l = S.live[ev.thread_id]; const t = l?.tools.find(x => x.id === ev.id); if (t) { t.result = ev.text || ''; t.error = ev.error; } if (here) redrawConv(); break; }
      case 'fallback': if (here) toast(`${provName(ev.from)} indisponible, passage au modèle suivant`, 'warn'); break;
      case 'reprise': if (here) toast(ev.cause === 'session_introuvable' ? 'Session introuvable : je reprends avec l\'historique du fil' : `Panne passagère (${ev.cause}) : nouvel essai ${ev.essai} dans ${Math.round(ev.delai / 1000)} s`, 'warn'); break;
      case 'message':
        refreshPreviewBientot();
        if (/choix/.test(JSON.stringify(ev.message?.meta || ''))) loadDemandes();
        if (here && !S.messages.some(m => m.id === ev.message.id)) confirmerEnvoi(ev.message);
        if (here && !S.messages.some(m => m.id === ev.message.id)) { S.messages.push(ev.message); if (ev.message.role === 'assistant') delete S.live[ev.thread_id]; redrawConv(); }
        if (!here && ev.message.role === 'assistant' && ev.message.author !== 'verificateur') {
          const t = S.proj?.fils.find(x => x.id === ev.thread_id);
          if (t) toast(`Réponse dans « ${t.kind === 'coordinateur' ? 'Pilote' : t.title} »`);
        }
        break;
      case 'message_retire':
        if (here) { S.messages = S.messages.filter(m => m.id !== ev.id); redrawConv(); }
        break;
      case 'thread-efface': void invaliderCopiesLocales(); if (ev.project_id === S.pid) refreshProject(); refreshProjects(); break;
      case 'thread': if (ev.thread.incognito || ev.thread.archive || ev.thread.prive) void invaliderCopiesLocales(); if (ev.thread.project_id === S.pid) refreshProject(); if (here) { const avant = S.thread?.choix_modele; S.thread = ev.thread; renderTop(); if (/:auto$/.test(S.sel)) renderComposer(); if (ev.thread.choix_modele && ev.thread.choix_modele !== avant && ev.thread.choix_modele !== S.sel && !choixLocalRecent(S.choixLe, Date.now())) { S.sel = ev.thread.choix_modele; S.effort = ev.thread.choix_effort || null; renderComposer(); toast(`Ce fil passe sur ${S.sel === 'auto' ? 'Auto' : nomModele(S.sel.split(':')[0], S.sel.split(':').slice(1).join(':')) + ' (' + provName(S.sel.split(':')[0]) + ')'}`); } } break;
      case 'image': if (ev.image?.statut === 'pret' && ev.image.thread_id && ev.image.thread_id !== S.thread?.id && S.special !== 'images') toast('Image prête : voir la bibliothèque (Images)'); window.dispatchEvent(new CustomEvent('jacquard-image', { detail: ev.image })); break;
      case 'project': void invaliderCopiesLocales(); refreshProjects(); if (ev.project.id === S.pid) refreshProject(); break;
      case 'task':
        if (ev.task.project_id === S.pid) refreshProject();
        loadTasksAll(); if (['bloque', 'alerte'].includes(ev.task.etat)) loadDemandes();
        if (S.waitTaskThread && ev.task.thread_id && ev.task.project_id === S.pid) { S.waitTaskThread = false; go({ pid: S.pid, tid: ev.task.thread_id }); }
        if (ev.task.etat === 'fait') {
          if (lireVerdictTache(ev.task.verdict)?.reserves) toast(`Tâche #${ev.task.id} finie avec réserves`, 'warn');
          else toast(`Tâche #${ev.task.id} terminée et vérifiée`);
        }
        if (ev.task.etat === 'bloque') toast(`Tâche #${ev.task.id} bloquée : ton avis est nécessaire`, 'warn');
        if (ev.task.etat === 'alerte') toast(`Tâche #${ev.task.id} arrêtée : ${bilanVerdictTache(ev.task.verdict) || 'voir la vérification'}`, 'bad');
        break;
      case 'activity':
        if (ev.project_id === S.pid) { S.activity.unshift(ev); S.activity.length = Math.min(S.activity.length, 300); if (S.rightTab === 'activite') renderRight(); if (S.tab === 'journal') renderView(); }
        if (ev.niveau === 'alerte' && ev.texte.includes('garde')) toast(`Garde : ${ev.agent} a été bloqué`, 'warn');
        break;
      case 'mail': refreshProjects(); if (ev.to_project === S.pid) refreshProject(); break;
      case 'regles': api('/api/regles').then(r => { S.regles = r; renderClassement(); renderComposer(); }).catch(() => {}); break;
      case 'permission': case 'permission_fin': loadPermissions(); loadDemandes(); if (ev.type === 'permission') toast('Jacquard te demande ton accord', 'warn'); break;
      case 'competence': loadDemandes(); break;
      case 'orchestration': loadOrch(ev.alerte ? 0 : 150); if (ev.alerte) toast(ev.alerte, 'warn'); break;
      case 'workflow': loadOrch(0); if (S.special === 'manager') renderWorkflows($('#mg-wf')); break;
      case 'demande': loadDemandes(); loadPermissions();
        // Accords différés : prévenir sans bloquer (le compteur de l'onglet et de la cloche suit loadDemandes).
        if (ev.nouvelle) toast(ev.attente ? `${(TYPE_DEMANDE[ev.attente] || [, 'Pour toi'])[1]} (Q${ev.id}) : ${ev.titre || ''} → En attente de toi` : `Accord demandé (Q${ev.id}) : ${ev.titre || ''} → En attente de toi`, 'warn');
        else if (ev.statut === 'faite' && ev.id) toast(`Q${ev.id} faite`);
        else if (ev.statut === 'executee' && ev.id) toast(`Q${ev.id} exécutée`, '', `q:${ev.id}`, 2);
        else if (ev.statut === 'echec' && ev.id) toast(`Q${ev.id} : échec à l’exécution`, 'bad', `q:${ev.id}`, 2);
        break;
      case 'pc_commande': surEvCommande(ev); break;
      case 'executeurs': loadDemandes(); break; // PC associé / en ligne / hors ligne, bac : les boutons « Exécuter » suivent
      // Réponse écrite depuis la page Messagerie : sa bulle « brouillon » est déjà dans la conversation, ni toast ni panneau « Fils » rouvert.
      case 'envoi': loadEnvois(); if (ev.envoi?.statut === 'en_attente' && !ev.envoi.modifie && !(S.special === 'messagerie' && /"conv"/.test(String(ev.envoi.reponse_a || '')))) { toast('Un agent te propose un message : il attend ton accord', 'warn'); S.rightTab = 'attente'; if (!TIROIR_DROIT()) document.body.classList.remove('no-right'); document.body.classList.add('right-force'); } break;
      case 'queue': {
        // File vidée parce que la réponse est finie : le serveur envoie maintenant ces messages ensemble (un seul message).
        // Ils restent affichés à la même place, en « envoi… », jusqu'à l'arrivée du vrai message (pas de trou entre deux).
        const avant = S.attente[ev.thread_id] || [];
        if (ev.depart?.length && avant.length) {
          const p = { id: 'file-' + Date.now(), role: 'user', author: 'proprio', content: ev.depart.join('\n\n'), _etat: 'envoi', _depart: true, _t: Date.now(), thread_id: ev.thread_id };
          CLES.set(p.id, CLES_ATT.get(ev.thread_id + '|' + avant[0].id) || 'att' + avant[0].id);
          if (here) S.messages.push(p);
        }
        S.attente[ev.thread_id] = (ev.attente || []).filter(x => x && typeof x === 'object'); if (here) redrawConv(); break;
      }
      case 'message_livre': {
        // Lu par l'agent au point d'arrêt : la bulle « en attente » devient le message du fil (même place, même clé).
        const k = CLES_ATT.get(ev.thread_id + '|' + ev.id) || 'att' + ev.id;
        if (ev.message_id != null) CLES.set(ev.message_id, k);
        S.attente[ev.thread_id] = (S.attente[ev.thread_id] || []).filter(x => x.id !== ev.id);
        if (here) redrawConv(); break;
      }
      case 'attente_rendue': if (here) rendreSaisie(ev.thread_id, ev.rendus); break;
      // Le tour qui devait emporter les messages en file n'a pas pu partir : la bulle « envoi… » disparaît (le message est
      // revenu dans la saisie, ou rangé dans le fil s'il venait de Jacquard).
      case 'depart_annule': if (here) { S.messages = S.messages.filter(m => !(m._depart && m.thread_id === ev.thread_id)); resynchroniserFil(ev.thread_id).then(() => redrawConv()); toast(ev.auto ? 'Un message automatique n’a pas pu partir : rangé dans le fil' : 'Le message en file n’a pas pu partir', 'warn'); } break;
      // Fichier montré par Jacquard (01/12) : intégré DANS la réponse en cours (web/montres-chat.js), plus d'ouverture
      // automatique de l'aperçu à côté. Déjà ouvert à côté : l'aperçu suit.
      case 'afficher': {
        oublierMontre(ev.project_id, ev.chemin); rechargerSurPlace(ev.chemin);
        if (AP.rel === ev.chemin && AP.pid === ev.project_id) refreshPreviewBientot();
        const l = ev.from_thread && S.live[ev.from_thread];
        if (l) { l.montres = [...(l.montres || []).filter(x => !(x.pid === ev.project_id && x.chemin === ev.chemin)), { pid: ev.project_id, chemin: ev.chemin }]; if (S.thread?.id === ev.from_thread) redrawConv(); }
        else if (!ev.from_thread && ev.project_id === S.pid) openPreview(ev.project_id, ev.chemin);
        break;
      }
      case 'navigate': if (S.thread?.id === ev.from_thread) { refreshProjects(); go({ pid: ev.project_id, tid: ev.thread_id || null }); if (ev.brouillon) setTimeout(() => { const i = $('#input'); if (i && !i.value) { i.value = ev.brouillon; i.dispatchEvent(new Event('input')); i.focus(); } }, 400); toast(`Jacquard t'emmène dans ${projById(ev.project_id)?.name || ev.project_id}`); } break;
      case 'donnees': if (ev.project_id === S.pid) refreshProject(); break;
      case 'quota': clearTimeout(S.qT); S.qT = setTimeout(loadQuotas, 1500); break;
      case 'version': surVersion(ev); break;
      case 'conso': case 'compaction': case 'arret_demande': case 'pause_filet': case 'routage': case 'message_maj': surEvCtx(ev, here); break;
      case 'error': if (here) { delete S.live[ev.thread_id]; S.busy.delete(ev.thread_id); toast(ev.error, 'bad'); renderComposer(); redrawConv(); } break;
    }
  };
}

// ---------- Dictée (whisper local) ----------
// Dictée en continu : le son est découpé en morceaux à chaque pause et transcrit PENDANT que tu parles.
// À l'arrêt, il ne reste que le dernier morceau à transcrire : le texte est presque prêt tout de suite. Tout reste local.
// Pendant que tu parles, le morceau en cours est aussi envoyé toutes les ~0,5 s : son texte « partiel » s'affiche en gris
// et est remplacé par le texte définitif quand le morceau est validé (pause ou 20 s).
const REC = { active: false, demarrage: false, annule: false, ctx: null, stream: null, proc: null, raf: 0, niveaux: [], niv: [], seg: [], segLen: 0, parle: false, silence: 0,
  textes: [], provisoires: [], file: Promise.resolve(), sendAfter: false, cancel: false, t0: 0, timer: null, enterT: null, mr: null,
  bruit: 0, partiel: '', partielEnVol: false, partielLen: 0, genSeg: 0, partielTimer: null, partielsMs: null, apercu: '', temps: '' };
const VU_N = 22, SR = 16000;
// Le son est converti en PCM 16 bits morceau par morceau, au moment où il arrive : fabriquer le WAV d'un partiel
// (toutes les 0,5 s, jusqu'à 20 s de son) ne recopie plus rien, il assemble juste les morceaux déjà prêts.
function wavDe(chunks, n) {
  const h = new DataView(new ArrayBuffer(44));
  const w = (o, str) => { for (let i = 0; i < str.length; i++) h.setUint8(o + i, str.charCodeAt(i)); };
  w(0, 'RIFF'); h.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
  h.setUint32(24, SR, true); h.setUint32(28, SR * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); w(36, 'data'); h.setUint32(40, n * 2, true);
  return new Blob([h, ...chunks], { type: 'audio/wav' });
}

// Sons de la dictée : deux petits « tic » originaux, synthétisés (aucun fichier). Départ : montant ; arrêt : descendant.
// Le contexte audio est préparé dès l'appui sur le micro ou un raccourci (avant le clic) pour que le son parte sans délai,
// puis mis en veille 3 s après le dernier son (il ne garde pas la carte son occupée, pendant un jeu par exemple).
const SONS = { ctx: null, veille: 0 };
function sonsPrets() {
  try {
    if (!SONS.ctx) SONS.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    if (SONS.ctx.state === 'suspended') SONS.ctx.resume().catch(() => {});
  } catch {}
  return SONS.ctx;
}
addEventListener('pointerdown', e => { if (e.target.closest?.('#mic, #composer')) sonsPrets(); }, { capture: true, passive: true });
addEventListener('keydown', e => { if (e.ctrlKey || e.metaKey || (REC.active && (e.key === 'Enter' || e.key === 'Escape'))) sonsPrets(); }, { capture: true, passive: true });
function sonDictee(depart) {
  const c = sonsPrets(); if (!c) return;
  const jouer = () => {
    const t = c.currentTime + 0.005, duree = depart ? 0.09 : 0.11;
    const g = c.createGain(); g.connect(c.destination);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.07, t + 0.008);          // attaque douce (pas de clic)
    g.gain.exponentialRampToValueAtTime(0.0001, t + duree);   // extinction
    // Départ : 620 → 930 Hz (quinte montante) ; arrêt : 880 → 520 Hz (descente, plus grave).
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(depart ? 620 : 880, t);
    o.frequency.exponentialRampToValueAtTime(depart ? 930 : 520, t + duree * 0.7);
    // Une pointe d'harmonique pour rester audible sur un petit haut-parleur, sans être aigu.
    const o2 = c.createOscillator(), g2 = c.createGain(); o2.type = 'triangle'; g2.gain.value = 0.25;
    o2.frequency.setValueAtTime(depart ? 1240 : 1760, t); o2.frequency.exponentialRampToValueAtTime(depart ? 1860 : 1040, t + duree * 0.7);
    o.connect(g); o2.connect(g2); g2.connect(g);
    o.start(t); o2.start(t); o.stop(t + duree + 0.02); o2.stop(t + duree + 0.02);
    clearTimeout(SONS.veille); SONS.veille = setTimeout(() => { if (!REC.active && !REC.demarrage) c.suspend().catch(() => {}); }, 3000);
  };
  c.state === 'running' ? jouer() : c.resume().then(jouer, () => {});
}

// Le tout premier texte affiché dans l'aperçu (police normale + italique du partiel) coûte une mise en page lente
// (choix des polices) : on la fait une fois, hors écran, quand la page est au repos, plutôt qu'en pleine dictée.
(window.requestIdleCallback || (f => setTimeout(f, 2000)))(() => {
  const d = Object.assign(document.createElement('div'), { className: 'rec-txt', ariaHidden: 'true' });
  d.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden;contain:strict;width:400px;height:20px';
  d.append('Dictée prête, éàù ', Object.assign(document.createElement('span'), { className: 'partiel', textContent: 'texte partiel, éàù' }));
  ($('#rec') || document.body).after(d); void d.offsetWidth; requestAnimationFrame(() => d.remove());
}, { timeout: 3000 });
// Aperçu : un nœud texte (fixe) + un span (partiel), modifiés seulement si leur contenu change (pas de reconstruction).
function apercuDictee() {
  const el = $('#rec-txt');
  const fixe = REC.textes.map((t, i) => t || REC.provisoires[i] || '').filter(Boolean).join(' ');
  const cle = fixe + '\u0000' + REC.partiel;
  if (cle === REC.apercu) return;
  REC.apercu = cle;
  if (el.childNodes.length !== 2 || el.firstChild.nodeType !== 3) { el.textContent = ''; el.append(document.createTextNode(''), Object.assign(document.createElement('span'), { className: 'partiel' })); }
  const txt = fixe ? fixe + ' ' : '';
  if (el.firstChild.data !== txt) el.firstChild.data = txt;
  if (el.lastChild.textContent !== REC.partiel) el.lastChild.textContent = REC.partiel;
}
// Appli de bureau : transcription sur le PC lui-même (plus rapide, rien ne transite par le NAS). Sinon : le serveur.
// Chaque morceau est borné (web/dictee-delais.js) ; REC.abort (Échap, ou 45 s dépassées à l'arrêt) coupe ce qui reste.
// Dictée locale impossible (réglages illisibles, whisper absent) : dit clairement, une fois par dictée, puis le serveur.
async function transcrireMorceau(wav, ctx, partiel = false) {
  const bureau = window.jacquardDesktop?.transcrire ? async (w, c, p) => window.jacquardDesktop.transcrire(await w.arrayBuffer(), c, p) : null;
  const serveur = async (w, c, p, signal) => (await api(`/api/transcribe?lang=fr${p ? '&partiel=1' : ''}&contexte=${encodeURIComponent(c)}`, { method: 'POST', body: w, headers: { 'content-type': 'audio/wav' }, signal })).text || '';
  const avis = m => { if (REC.avisLocal) return; REC.avisLocal = true; toast(`Dictée : ${m}. Transcription par le serveur, plus lente.`, 'bad'); };
  return transcrireBorne({ bureau, serveur, wav, ctx, partiel, signal: REC.abort?.signal, delais: DELAIS_DICTEE, avis });
}
// Texte partiel : le morceau en cours (depuis la dernière validation) est transcrit à intervalles réguliers.
// Une seule requête à la fois ; une réponse arrivée après la validation du morceau est ignorée.
function envoyerPartiel() {
  if (!REC.active || REC.partielEnVol || !REC.parle || REC.segLen < SR * 0.5 || REC.segLen < REC.partielLen + SR * 0.25) return;
  const gen = REC.genSeg, n = REC.segLen;
  const wav = wavDe(REC.seg, n);
  const ctx = REC.textes.filter(Boolean).join(' ').slice(-200);
  REC.partielEnVol = true; REC.partielLen = n;
  transcrireMorceau(wav, ctx, true)
    .then(t => { if (REC.active && gen === REC.genSeg) { REC.partiel = t; apercuDictee(); } })
    .catch(() => {})
    .finally(() => { REC.partielEnVol = false; });
}
function couperMorceau() {
  const chunks = REC.seg, n = REC.segLen, parle = REC.parle;
  REC.seg = []; REC.segLen = 0; REC.parle = false; REC.silence = 0;
  REC.genSeg++; REC.partielLen = 0;
  const provisoire = REC.partiel; REC.partiel = '';
  if (!parle || n < SR * 0.4) { apercuDictee(); return; } // que du silence : rien à transcrire
  const i = REC.textes.length; REC.textes.push(''); REC.provisoires[i] = provisoire; // le partiel reste affiché en attendant
  apercuDictee();
  const wav = wavDe(chunks, n), session = REC.session;
  REC.file = REC.file.then(async () => {
    if (session !== REC.session || REC.abort?.signal.aborted) return; // dictée abandonnée (Échap, délai) ou déjà suivante
    try {
      // Le texte déjà dicté sert de contexte à whisper (meilleure suite de phrase, bons noms propres).
      const ctx = REC.textes.slice(0, i).join(' ').slice(-200);
      const t = await transcrireMorceau(wav, ctx);
      if (session !== REC.session || REC.abort?.signal.aborted) return; // réponse arrivée trop tard : ignorée
      REC.textes[i] = t; REC.faits.add(i); apercuDictee();
      // Commande à l'oral dite seule pendant la dictée (« envoie », « annule ») : appliquée tout de suite (#128).
      const cv = commandeVocale(REC.textes[i]);
      if (REC.active && !cv.texte && (cv.action === 'envoyer' || cv.action === 'annuler')) { REC.textes[i] = ''; setTimeout(() => stopRec(cv.action === 'envoyer' ? { send: true } : { cancel: true }), 0); }
    }
    catch (e) {
      if (session !== REC.session || e.abandon) return;
      // Morceau perdu : son texte partiel (déjà affiché) est gardé ; un seul message par dictée.
      garderPartiels(REC.textes, REC.provisoires, REC.faits); REC.faits.add(i); apercuDictee();
      if (!REC.echec) { REC.echec = true; toast(`Dictée : ${e.delai ? 'le service de transcription ne répond pas' : e.message}, texte partiel gardé`, 'bad'); }
    }
  });
}
// Coupe le micro et arrête tout ce qui tourne (arrêt, annulation, ou échec du démarrage).
function libererMicro() {
  clearTimeout(REC.partielTimer); cancelAnimationFrame(REC.raf); clearInterval(REC.timer);
  if (REC.proc) { REC.proc.onaudioprocess = null; try { REC.proc.disconnect(); } catch {} }
  REC.stream?.getTracks().forEach(t => t.stop());
  try { REC.ctx?.close(); } catch {}
  REC.proc = null; REC.stream = null; REC.ctx = null;
}
async function startRec() {
  if (REC.active || REC.demarrage) return;
  // Retour immédiat : son et bouton tout de suite, sans attendre l'ouverture du micro.
  REC.demarrage = true; REC.annule = false;
  sonDictee(true);
  $('#mic').classList.add('rec');
  try {
    // Adresse non sécurisée (http:// autre que localhost) : le navigateur ne donne pas le micro ; message clair au lieu de
    // « Cannot read properties of undefined (reading 'getUserMedia') » (banc réel, 30/11).
    if (!navigator.mediaDevices?.getUserMedia) throw new Error(window.isSecureContext === false ? 'le navigateur ne donne le micro qu’en https : ouvre Jacquard par son adresse https (Tailscale) ou sur le PC' : 'ce navigateur ne donne pas accès au micro');
    REC.stream = await ouvrirMicro({ channelCount: 1, echoCancellation: true, noiseSuppression: true }); // micro choisi (web/micro.js)
    if (REC.annule) { libererMicro(); return; } // re-clic pendant l'ouverture du micro : on n'enregistre rien
    REC.ctx = new AudioContext({ sampleRate: SR });
    const src = REC.ctx.createMediaStreamSource(REC.stream);
    const an = REC.ctx.createAnalyser(); an.fftSize = 512; src.connect(an);
    REC.proc = REC.ctx.createScriptProcessor(4096, 1, 1);
    src.connect(REC.proc); REC.proc.connect(REC.ctx.destination);
    Object.assign(REC, { mainsLibres: !!REC.prochainML, aParleML: false, silenceML: 0, mlEnvoi: false });
    REC.prochainML = false;
    REC.abort?.abort(); // une transcription d'avant encore en vol : coupée
    Object.assign(REC, { session: (REC.session || 0) + 1, abort: new AbortController(), faits: new Set(), echec: false, avisLocal: false, transcription: false, abandonner: null });
    Object.assign(REC, { active: true, seg: [], segLen: 0, parle: false, silence: 0, textes: [], provisoires: [], file: Promise.resolve(), sendAfter: false, cancel: false, mr: true,
      bruit: 0, niv: [], partiel: '', partielEnVol: false, partielLen: 0, apercu: '', temps: '' });
    if (REC.partielsMs === null) api('/api/transcribe/status').then(s => { REC.partielsMs = Number(s?.partiels_ms ?? 500); }).catch(() => { REC.partielsMs = 500; });
    const tickPartiel = () => { if (!REC.active) return; envoyerPartiel(); REC.partielTimer = setTimeout(tickPartiel, REC.partielsMs || 500); };
    REC.partielTimer = setTimeout(() => { if (REC.partielsMs !== 0) tickPartiel(); }, 500);
    REC.proc.onaudioprocess = e => {
      if (!REC.active) return;
      const d = e.inputBuffer.getChannelData(0), pcm = new Int16Array(d.length);
      let sum = 0;
      for (let i = 0; i < d.length; i++) { const x = d[i]; sum += x * x; pcm[i] = x <= -1 ? -32768 : x >= 1 ? 32767 : x < 0 ? x * 0x8000 : x * 0x7fff; }
      const rms = Math.sqrt(sum / d.length);
      REC.seg.push(pcm); REC.segLen += d.length;
      // Bruit de fond (télé…) = niveau le plus bas des ~6 dernières secondes. La parole doit nettement le dépasser
      // pour compter, sinon une télé allumée empêcherait de détecter les pauses. Sans bruit : seuil fixe comme avant.
      REC.niv.push(rms); if (REC.niv.length > 24) REC.niv.shift();
      // Les 2 premières secondes, pas encore de bruit de fond mesuré : seuil fixe. Sinon, quand l’utilisateur parle dès le clic,
      // le « bruit » appris était sa propre voix, rien ne comptait comme parole et la dictée était perdue (banc réel, 30/11).
      let b = Infinity; for (const v of REC.niv) if (v < b) b = v; REC.bruit = REC.niv.length < 8 ? 0 : b;
      if (rms > Math.max(0.012, REC.bruit * 2)) { REC.parle = true; REC.silence = 0; REC.aParleML = true; REC.silenceML = 0; } else { REC.silence += d.length; REC.silenceML = (REC.silenceML || 0) + d.length; }
      // Mains libres (bot Jacquard) : envoi automatique après le silence réglé, une fois qu'on a parlé.
      if (REC.mainsLibres && doitEnvoyer({ silenceEch: REC.silenceML, sr: SR, silenceS: S.bot?.reglages?.silence_s, aParle: REC.aParleML, dejaEnvoye: REC.mlEnvoi })) { REC.mlEnvoi = true; setTimeout(() => stopRec({ mainsLibres: true }), 0); return; }
      // Morceaux d'au moins 4 s, coupés à une vraie pause (0,8 s), 20 s au plus : moins de mots coupés, plus de contexte pour whisper.
      if ((REC.parle && REC.silence > SR * 0.8 && REC.segLen > SR * 4) || REC.segLen > SR * 20) couperMorceau();
    };
    // Barres de niveau : recalculées toutes les 3 images (quand elles bougent), seulement les barres qui changent,
    // et par transform (pas de recalcul de mise en page).
    const buf = new Uint8Array(an.fftSize);
    $('#vu').innerHTML = '<span></span>'.repeat(VU_N);
    const bars = $$('#vu span'), haut = Array(VU_N).fill(-1), allume = Array(VU_N).fill(false);
    REC.niveaux = Array(VU_N).fill(0);
    let t = 0;
    const tick = () => {
      REC.raf = requestAnimationFrame(tick);
      if (++t % 3) return;
      an.getByteTimeDomainData(buf);
      let sm = 0; for (let i = 0; i < buf.length; i++) sm += (buf[i] - 128) ** 2;
      REC.niveaux.shift(); REC.niveaux.push(Math.min(1, Math.sqrt(sm / buf.length) / 40));
      for (let i = 0; i < VU_N; i++) {
        const n = REC.niveaux[i], q = Math.round(n * 19);
        if (q !== haut[i]) { haut[i] = q; bars[i].style.transform = `scaleY(${((3 + q) / 22).toFixed(3)})`; }
        if ((n > 0.12) !== allume[i]) { allume[i] = n > 0.12; bars[i].classList.toggle('on', allume[i]); }
      }
    };
    tick();
    REC.t0 = Date.now();
    $('#rec-txt').textContent = ''; $('#rec-time').textContent = '0:00';
    $('#rec').hidden = false; $('#input').hidden = true; suggAfficher();
    REC.timer = setInterval(() => {
      const sec = Math.round((Date.now() - REC.t0) / 1000), txt = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
      if (txt !== REC.temps) { REC.temps = txt; $('#rec-time').textContent = txt; }
    }, 250);
  } catch (e) { libererMicro(); $('#mic').classList.remove('rec'); toast('Micro indisponible : ' + e.message, 'bad'); }
  finally { REC.demarrage = false; }
}
async function stopRec({ send: s = false, cancel = false, mainsLibres = false } = {}) {
  if (REC.demarrage && !REC.active) { REC.annule = true; $('#mic').classList.remove('rec'); sonDictee(false); return; }
  // Échap pendant « transcription… » : on rend la main tout de suite avec le texte déjà là.
  if (!REC.active) { if (cancel && REC.transcription) REC.abandonner?.(); return; }
  // Arrêt immédiat : bouton, son et micro coupés tout de suite ; le dernier morceau part ensuite à la transcription.
  REC.active = false; REC.sendAfter = s; REC.cancel = cancel;
  $('#mic').classList.remove('rec');
  sonDictee(false);
  libererMicro();
  if (cancel) { REC.abort?.abort(); REC.mr = null; $('#rec').hidden = true; $('#input').hidden = false; suggAfficher(); return; }
  couperMorceau();
  $('#rec-time').textContent = 'transcription…';
  // 45 s au plus en tout (chaque morceau est déjà borné) ; Échap abandonne tout de suite. Ce qui manque garde son partiel.
  REC.transcription = true;
  const abandon = new Promise(ok => { REC.abandonner = ok; });
  const fin = await attendreFin(REC.file, DELAIS_DICTEE.arret, abandon);
  REC.transcription = false; REC.abandonner = null;
  if (fin !== 'fini') {
    REC.abort?.abort();
    const n = garderPartiels(REC.textes, REC.provisoires, REC.faits);
    if (fin === 'delai' && !REC.echec) toast(`Dictée : le service de transcription ne répond pas${n ? ', texte partiel gardé' : ''}`, 'bad');
    else if (fin === 'abandon') toast(n ? 'Transcription interrompue : texte partiel gardé' : 'Transcription interrompue');
    REC.echec = true;
  }
  REC.mr = null;
  $('#rec').hidden = true; $('#input').hidden = false; suggAfficher();
  // Commande dite à la fin de la dictée (#128) : « envoie », « efface tout », « annule », « nouveau fil », « arrête Jacquard »,
  // « ouvre les réglages ». Jamais au milieu d'une phrase (web/commandes-voix.js).
  const inp = $('#input');
  // Mains libres (bot) : envoi seul, sauf « stop » (coupe l'écoute) et phrase d'accord (reste dans la saisie).
  if (mainsLibres) {
    const dm = decisionMainsLibres(REC.textes.filter(Boolean).join(' ').trim());
    const ajouter = t => { if (t) { inp.value = (inp.value ? inp.value + ' ' : '') + t; grow(); } };
    // Transcription incomplète (délai, Échap) : jamais envoyée toute seule, elle reste dans la saisie.
    if (REC.echec && dm.action === 'envoyer') { arreterMainsLibres('Transcription incomplète : relis puis envoie toi-même'); ajouter(dm.texte); renderComposer(); return; }
    if (dm.action === 'couper') { arreterMainsLibres('Écoute coupée'); ajouter(dm.texte); }
    else if (dm.action === 'garder') { arreterMainsLibres('Une validation ne part pas toute seule : relis puis envoie toi-même'); ajouter(dm.texte); }
    else if (dm.action === 'envoyer') { const v = ((inp.value ? inp.value + ' ' : '') + dm.texte).trim(); inp.value = ''; grow(); send(v); setTimeout(() => { if (S.bot && !S.busy.has(S.bot.thread?.id)) relancerEcoute(); }, 3000); } // sans tour (« fais-moi le point ») : pas d'événement de fin, on réécoute quand même
    else if (ML.actif) setTimeout(relancerEcoute, 300);
    renderComposer(); return;
  }
  const cv = commandeVocale(REC.textes.filter(Boolean).join(' ').trim());
  const texte = cv.action ? cv.texte : REC.textes.filter(Boolean).join(' ').trim();
  if (cv.action === 'annuler') { toast('Dictée annulée'); renderComposer(); inp.focus(); return; }
  if (cv.action === 'effacer') { inp.value = ''; grow(); toast('Message effacé'); renderComposer(); inp.focus(); return; }
  if (texte) { inp.value = (inp.value ? inp.value + ' ' : '') + texte; grow(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  // Transcription incomplète : le texte reste dans la saisie, à relire, au lieu de partir tout seul.
  if ((REC.sendAfter || cv.action === 'envoyer') && inp.value.trim() && !REC.echec) { const v = inp.value; inp.value = ''; grow(); send(v); }
  renderComposer(); inp.focus();
  if (cv.action === 'arreter' && S.thread) { api(`/api/threads/${S.thread.id}/stop`, { method: 'POST' }).catch(() => {}); toast('Jacquard arrêté'); }
  else if (cv.action === 'nouveau_fil') newThread();
  else if (cv.action === 'reglages') openReglages();
}
function toggleRec() { if (ML.actif) return arreterMainsLibres('Mains libres coupé'), stopRec({ cancel: !REC.textes?.some(Boolean) }); REC.active || REC.demarrage ? stopRec() : startRec(); }

// ---------- Bot Jacquard (13/12, docs/bot.md) ----------
// Son fil est retrouvé (ou créé) par le serveur : GET /api/bot. Mains libres : écoute, envoi après silence, réécoute
// après la réponse ; « stop » coupe. Pas de lecture à voix haute pour l'instant (plus tard, Piper).
const ML = { actif: false };
async function chargerBot() { try { S.bot = await api('/api/bot'); } catch { S.bot = null; } return S.bot; }
async function ouvrirBot() { const b = S.bot || await chargerBot(); if (!b?.thread) return toast('Jacquard indisponible pour l’instant', 'bad'); go({ pid: b.project_id, tid: b.thread.id }); }
function majBoutonMainsLibres() {
  const bt = $('#mains-libres'); if (!bt) return;
  const ici = !!S.bot && S.thread?.id === S.bot.thread?.id;
  bt.hidden = !ici; bt.classList.toggle('on', ML.actif); bt.setAttribute('aria-pressed', String(ML.actif));
  if (!ici && ML.actif) arreterMainsLibres();
}
function arreterMainsLibres(message = null) { if (!ML.actif) return; ML.actif = false; majBoutonMainsLibres(); if (message) toast(message); }
function relancerEcoute() {
  if (!ML.actif || REC.active || REC.demarrage || !S.bot || S.thread?.id !== S.bot.thread?.id || S.busy.has(S.thread.id)) return;
  REC.prochainML = true; startRec();
}
function basculerMainsLibres() {
  if (ML.actif) { arreterMainsLibres('Mains libres coupé'); if (REC.active && REC.mainsLibres) stopRec({ cancel: true }); return; }
  ML.actif = true; majBoutonMainsLibres(); toast('Je t’écoute : parle, j’envoie après un court silence. Dis « stop » pour couper.');
  if (!REC.active && !REC.demarrage) relancerEcoute();
}

// ---------- Palette (Ctrl+K) ----------
function palette() {
  const acts = [
    { t: 'Nouveau fil', s: 'Ctrl+N', run: () => newThread() },
    { t: 'Nouveau projet', s: 'Ctrl+Maj+N', run: () => newProject() },
    { t: 'Usage et coûts', s: '', run: () => (location.hash = '#/usage') },
    { t: 'Fichiers (NAS et PC : parcourir, aperçu, ouvrir sur le PC)', s: '', run: () => (location.hash = '#/fichiers') },
    { t: 'Base (explorer la mémoire)', s: '', run: () => (location.hash = '#/base') },
    { t: 'Historique IA : conversations archivées avec les IA (Claude Code, ChatGPT, Gemini…)', s: '', run: () => (location.hash = '#/conversations') },
    { t: 'Messagerie : échanges avec des personnes (mails, WhatsApp, Discord, Telegram… une seule boîte, réponses à valider)', s: '', run: () => (location.hash = '#/messagerie') },
    { t: 'Gmail en direct (perso et pro)', s: '', run: () => (location.hash = '#/messagerie/gmail') },
    { t: 'Personnes (annuaire : mails, numéros, historique des échanges)', s: '', run: () => (location.hash = '#/personnes') },
    { t: 'Candidatures (suivi : entreprise, poste, état, relances)', s: '', run: () => (location.hash = '#/candidatures') },
    { t: 'Objectifs (objectifs longs, jalons, bilans)', s: '', run: () => (location.hash = '#/objectifs') },
    { t: 'Skills et rôles (méthodes, veille des nouveautés et MCP)', s: '', run: () => (location.hash = '#/skills') },
    ...(MOI?.id === 'proprio' ? [{ t: 'Veille des Pilotes', s: '', run: () => openReglages('veille-pilotes') }] : []),
    { t: 'Réglages', s: '', run: () => openReglages() },
    { t: 'Agents en cours (qui travaille pour toi, sur quel modèle, depuis quand)', s: 'Alt+M', run: () => (location.hash = '#/agents') },
    { t: 'Basculer incognito', s: 'Ctrl+I', run: toggleIncognito },
  ];
  const items = [
    ...S.projects.map(p => ({ t: p.name, s: p.id === ROOT_PID ? 'racine' : (projById(p.parent_id)?.name || ''), ico: p.id === ROOT_PID ? 'hub' : 'folder', run: () => go({ pid: p.id }) })),
    ...acts.map(a => ({ ...a, ico: 'edit' })),
    // Modules de la rangée du haut, y compris ceux dont l'icône est masquée (01/12) : toujours accessibles d'ici.
    ...iconesNav().map(x => ({ t: x.nom, s: x.masque ? 'module (dans « Plus »)' : 'module', ico: 'hub', run: () => (location.hash = '#/' + x.id) })),
  ];
  $('#modal').innerHTML = `<div class="dialog palette"><input id="pal-q" placeholder="Aller à un projet, une action, ou chercher dans l'archive…"><div class="list" id="pal-l"></div></div>`;
  $('#modal').hidden = false;
  const q = $('#pal-q'); let sel = 0, cur = [];
  const draw = async () => {
    const s = q.value.trim().toLowerCase();
    const locaux = items.filter(i => !s || (i.t + ' ' + i.s).toLowerCase().includes(s)).slice(0, 12);
    const res = s.length > 1 ? await api('/api/search?q=' + encodeURIComponent(s)).catch(() => []) : [];
    if (!q.isConnected || q.value.trim().toLowerCase() !== s) return;
    const fils = res.slice(0, 8).map(r => ({ t: r.correspondance === 'titre' ? r.title : r.extrait.replace(/[[\]]/g, ''),
      s: [r.correspondance === 'titre' ? projById(r.project_id)?.name : r.title, r.archive ? 'Archivé' : ''].filter(Boolean).join(' · '),
      ico: 'chat', run: () => go({ pid: r.project_id, tid: r.thread_id }) }));
    cur = [...fils.filter((_, i) => res[i].correspondance === 'titre'), ...locaux, ...fils.filter((_, i) => res[i].correspondance !== 'titre')];
    sel = Math.min(sel, Math.max(0, cur.length - 1));
    $('#pal-l').innerHTML = cur.map((i, k) => `<button class="pop-item ${k === sel ? 'sel' : ''}" data-k="${k}">${ic(i.ico)}<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(i.t)}</span><span class="sub" style="margin-left:auto">${esc(i.s)}</span></button>`).join('') || '<div class="muted" style="padding:8px">Rien.</div>';
    $$('#pal-l .pop-item').forEach(b => b.onclick = () => { closeModal(); cur[b.dataset.k].run(); });
  };
  let tmr; q.oninput = () => { clearTimeout(tmr); tmr = setTimeout(draw, 120); };
  q.onkeydown = e => {
    if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, cur.length - 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); const it = cur[sel]; closeModal(); it?.run(); }
  };
  draw(); q.focus();
}
// nav : on quitte la fenêtre pour aller ailleurs ; l'entrée d'historique de la feuille est alors remplacée, pas dépilée
// (un retour arrière asynchrone annulerait la navigation).
function closeModal({ nav = false } = {}) {
  const feuille = !!$('#modal .reg-global');
  $('#modal').hidden = true; $('#modal').innerHTML = '';
  if (feuille && history.state?.reglages) { if (nav) history.replaceState(null, ''); else history.back(); }
}

// « Ajouter un module… » (menu Plus, 01/12) : nouveau fil Jacquard avec la demande préremplie, modifiable avant envoi.
// Le texte passe par le brouillon du fil (repris par changerBrouillon à l'ouverture), puis la partie à compléter est
// sélectionnée pour être remplacée d'un geste.
const DEMANDE_MODULE_A_COMPLETER = '<à compléter, ex. suivi sport>';
const DEMANDE_MODULE = `Ajoute un module à Jacquard : ${DEMANDE_MODULE_A_COMPLETER}. Cherche le meilleur projet open source sur GitHub (actif, léger pour le NAS, gratuit, sans API payante), propose-le-moi, puis lance-le avec docker_nas (conteneur jacquard-lab-*, ports 18000-18999) et ajoute-le à config/modules-externes.yaml.`;
async function ajouterModuleJacquard() {
  const t = await api('/api/threads', { method: 'POST', body: { project_id: ROOT_PID } });
  const b = LS.get('brouillons', {}); b[t.id] = DEMANDE_MODULE; LS.set('brouillons', b);
  go({ pid: ROOT_PID, tid: t.id });
  setTimeout(() => {
    const i = $('#input'); if (!i) return;
    if (!i.value.trim()) { i.value = DEMANDE_MODULE; grow(); }
    const k = i.value.indexOf(DEMANDE_MODULE_A_COMPLETER);
    i.focus();
    if (k >= 0) i.setSelectionRange(k, k + DEMANDE_MODULE_A_COMPLETER.length);
  }, 400);
}
async function newThread() {
  // Appli de bureau (07/12, l’utilisateur) : un nouveau fil s'ouvre dans un NOUVEL onglet (bouton, menu, Ctrl+N), comme Chrome.
  window.jacquardOnglets?.ouvrir('', 'Nouveau fil', { devant: true });
  const t = await api('/api/threads', { method: 'POST', body: { project_id: S.pid } });
  go({ pid: S.pid, tid: t.id });
}
async function newProject() {
  if ($('#np') && !$('#modal').hidden) return;
  // L'URL est déjà à jour lorsque le chargement du projet est encore en cours.
  // Figer ce parent à l'ouverture évite de réutiliser le projet précédent.
  const parentId = route().pid || S.proj?.project?.id || ROOT_PID;
  let parent = S.proj?.project?.id === parentId ? S.proj.project : S.projects.find(p => p.id === parentId);
  // Le raccourci peut être utilisé avant la fin du chargement initial. Garder les
  // règles déjà en mémoire permet aussi d'ouvrir le formulaire sans réseau.
  const optionsPretes = () => Object.keys(S.regles?.architectures || {}).length > 0 && Object.keys(S.regles?.niveaux || {}).length > 0;
  if (!optionsPretes()) {
    try { S.regles = await api('/api/regles'); }
    catch (err) { toast('Impossible de charger les options du projet : ' + err.message, 'bad'); return; }
    if (!optionsPretes()) { toast('Les options du projet ne sont pas encore disponibles.', 'bad'); return; }
  }
  if (!parent) {
    try { parent = (await api(`/api/projects/${encodeURIComponent(parentId)}`)).project; }
    catch (err) { toast('Impossible de charger le projet parent : ' + err.message, 'bad'); return; }
    if (!parent) { toast('Le projet parent est indisponible.', 'bad'); return; }
  }
  // Deux raccourcis rapprochés ne doivent pas effacer un formulaire déjà saisi
  // pendant que le premier attendait ses options ou son projet parent.
  if ($('#np') && !$('#modal').hidden) return;
  $('#modal').innerHTML = `<form class="dialog" id="np"><div class="dialog-h">Nouveau projet${parent && parent.id !== ROOT_PID ? ` dans ${esc(parent.name)}` : ''}</div><div class="dialog-b">
    <label class="field">Nom<input id="np-name" required placeholder="ex. Stage robotique 2027"></label>
    <label class="field">But (le résultat visé)<input id="np-but" placeholder="ex. Décrocher un stage de 6 mois en robot learning dès mi-février"></label>
    <label class="field">Ce que Jacquard doit savoir<textarea id="np-desc" placeholder="Contexte, contraintes, liens…"></textarea></label>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px"><label class="field">Niveau de sécurité<select id="np-niv">${Object.entries(S.regles.niveaux).map(([k, x]) => `<option value="${k}">${esc(x.nom)}</option>`).join('')}</select></label>
    <label class="check" style="margin-top:22px"><input type="checkbox" id="np-sens"> Sensible (local uniquement)</label></div>
    <label class="field">Architecture<select id="np-arch">${Object.entries(S.regles.architectures || {}).map(([k, a]) => `<option value="${k}">${esc(a.nom)} — ${esc(a.description)}</option>`).join('')}</select></label>
    <label class="check"><input type="checkbox" id="np-red" checked> Le Pilote rédige le contexte et propose les premières tâches</label>
  </div><div class="dialog-f"><button type="button" class="btn" id="np-x">Annuler</button><button class="btn primary">Créer <kbd>Entrée</kbd></button></div></form>`;
  $('#modal').hidden = false;
  $('#np-name').focus();
  $('#np-x').onclick = closeModal;
  $('#np').onsubmit = async e => {
    e.preventDefault();
    const r = await api('/api/projects', { method: 'POST', body: { name: $('#np-name').value, but: $('#np-but').value, description: $('#np-desc').value, parent_id: parent?.id || ROOT_PID, niveau: $('#np-niv').value, sensible: $('#np-sens').checked, rediger: $('#np-red').checked, architecture: $('#np-arch').value } });
    closeModal();
    await refreshProjects();
    go({ pid: r.project.id });
  };
}

// ---------- Usage et réglages ----------
// Graphique « Consommation par jour » : les 30 derniers jours en entier (jours vides compris), une barre fine par jour,
// empilée tokens neufs (accent plein) + relus du cache (accent clair), axe des valeurs à graduations rondes, aujourd'hui
// en évidence, infobulle au survol ou au toucher. SVG dessiné à la largeur réelle et redessiné si elle change.
function graduations(max) {
  if (!(max > 0)) return [0];
  const brut = max / 3, p = 10 ** Math.floor(Math.log10(brut));
  const pas = [1, 2, 2.5, 5, 10].map(m => m * p).find(x => x >= brut);
  const l = []; for (let k = 0; k * pas < max - pas * 1e-9; k++) l.push(k * pas);
  l.push(l.length * pas);
  return l;
}
const axeTok = n => !n ? '0' : n >= 1e6 ? `${+(n / 1e6).toFixed(1)} M`.replace('.', ',') : n >= 1e3 ? `${+(n / 1e3).toFixed(1)} k`.replace('.', ',') : String(n);
function dessinerJours(el, parJour) {
  if (!el) return;
  const N = 30, J = 86400e3;
  const auj = new Date().toISOString().slice(0, 10);
  const parDate = Object.fromEntries(parJour.map(j => [j.jour, j]));
  const jours = Array.from({ length: N }, (_, i) => {
    const d = new Date(Date.parse(auj) - (N - 1 - i) * J).toISOString().slice(0, 10), j = parDate[d];
    const tot = j?.tokens || 0, cache = Math.min(tot, j?.cache || 0);
    return { d, j, cache, neufs: tot - cache, tot };
  });
  const dessiner = () => {
    const W = Math.max(260, Math.floor(el.clientWidth || 600)), tel = W < 520;
    const H = tel ? 150 : 180, G = tel ? 34 : 44, Hb = 22, Ht = 8, zoneW = W - G - 4, zoneH = H - Hb - Ht;
    const cren = zoneW / N, bw = Math.max(3, Math.min(tel ? 6 : 10, cren * 0.5));
    const ticks = graduations(Math.max(0, ...jours.map(x => x.tot)));
    const top = ticks[ticks.length - 1] || 1, y = v => Ht + zoneH - zoneH * v / top, y0 = Ht + zoneH;
    const lbl = d => { const [, m, j] = d.split('-'); return `${+j}/${+m}`; };
    let svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Consommation de tokens par jour sur 30 jours">`;
    for (const t of ticks.length > 1 ? ticks : [0]) svg += `<line class="g-ligne" x1="${G}" x2="${W - 2}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/><text class="g-val" x="${G - 6}" y="${(y(t) + 3.5).toFixed(1)}" text-anchor="end">${axeTok(t)}</text>`;
    jours.forEach((x, i) => {
      const cx = G + cren * (i + .5), xb = (cx - bw / 2).toFixed(1), aujourdhui = x.d === auj;
      if (aujourdhui) svg += `<rect class="g-auj" x="${(G + cren * i).toFixed(1)}" y="${Ht}" width="${cren.toFixed(1)}" height="${zoneH}" rx="3"/>`;
      if (x.tot > 0) {
        const hN = Math.max(x.neufs ? 1.5 : 0, zoneH * x.neufs / top), hC = zoneH * x.cache / top;
        if (hC > 0) svg += `<rect class="g-cache" x="${xb}" y="${(y0 - hN - hC).toFixed(1)}" width="${bw.toFixed(1)}" height="${hC.toFixed(1)}" rx="1.5"/>`;
        if (hN > 0) svg += `<rect class="g-neufs" x="${xb}" y="${(y0 - hN).toFixed(1)}" width="${bw.toFixed(1)}" height="${hN.toFixed(1)}" rx="1.5"/>`;
      }
      const recul = N - 1 - i, montrer = aujourdhui || (recul % 7 === 0 && recul >= (tel ? 7 : 5));
      if (montrer) svg += `<text class="g-jour${aujourdhui ? ' on' : ''}" x="${aujourdhui ? (W - 2) : cx.toFixed(1)}" y="${H - 6}" text-anchor="${aujourdhui ? 'end' : 'middle'}">${aujourdhui ? 'auj.' : lbl(x.d)}</text>`;
    });
    svg += `<line class="g-axe" x1="${G}" x2="${W - 2}" y1="${y0}" y2="${y0}"/></svg>`;
    el.innerHTML = `${svg}<div class="g-leg"><span><i class="g-neufs"></i>tokens neufs</span><span><i class="g-cache"></i>relus du cache</span><span class="g-aide">survole (ou touche) une barre pour le détail</span></div><div class="g-bulle" hidden></div>`;
    const bulle = $('.g-bulle', el), s = $('svg', el);
    const montrerBulle = ev => {
      const r = s.getBoundingClientRect(), i = Math.floor((ev.clientX - r.left - G) / cren);
      if (i < 0 || i >= N) { bulle.hidden = true; return; }
      const x = jours[i], date = new Date(x.d + 'T12:00:00Z').toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { weekday: 'long', day: 'numeric', month: 'long' });
      const part = x.j?.cost_usd ? partSem(x.j.cost_usd) : null;
      bulle.innerHTML = `<b>${esc(date)}${x.d === auj ? ' (aujourd’hui)' : ''}</b>${x.tot
        ? `<div><i class="g-neufs"></i>${fmtTok(x.neufs)} tokens neufs</div><div><i class="g-cache"></i>${fmtTok(x.cache)} relus du cache</div>${x.j?.sortie != null ? `<div class="muted">dont ${fmtTok(x.j.sortie)} en sortie</div>` : ''}${part != null ? `<div class="muted">≈ ${pct(part)} de la semaine (estimé)</div>` : ''}`
        : '<div class="muted">aucune consommation</div>'}`;
      bulle.hidden = false;
      const bx = G + cren * (i + .5), bwid = bulle.offsetWidth;
      // À côté de la barre survolée (jamais dessus) : à gauche dans la moitié droite, à droite sinon.
      const gauche = bx > W / 2 ? bx - bw / 2 - 8 - bwid : bx + bw / 2 + 8;
      bulle.style.left = `${Math.min(Math.max(0, gauche), W - bwid)}px`;
      bulle.style.top = `${Ht}px`;
    };
    s.onpointermove = montrerBulle; s.onpointerdown = montrerBulle;
    s.onpointerleave = ev => { if (ev.pointerType === 'mouse') bulle.hidden = true; };
  };
  dessiner();
  let largeur = el.clientWidth;
  const ro = new ResizeObserver(() => { if (!el.isConnected) return ro.disconnect(); if (Math.abs(el.clientWidth - largeur) > 4) { largeur = el.clientWidth; dessiner(); } });
  ro.observe(el);
}
async function renderUsage(v) {
  v.innerHTML = '<div class="pane"><h2>Usage</h2><p class="muted">Chargement…</p></div>';
  const u = await api('/api/usage').catch(e => ({ erreur: e.message }));
  if (u.erreur) { v.innerHTML = `<div class="pane"><p class="err">${esc(u.erreur)}</p></div>`; return; }
  try { S.quotas = (await api('/api/quotas')).quotas || []; } catch {}
  const T = u.taux_usd_eur || 0.86;
  const eur = x => x == null ? '' : x.toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { style: 'currency', currency: 'EUR', maximumFractionDigits: x < 10 ? 2 : 0 });
  const quand = iso => { if (!iso) return ''; const d = new Date(iso), h = (d - Date.now()) / 3600e3; return h < 0 ? 'réinitialisée' : h < 24 ? `repart dans ${Math.max(1, Math.round(h))} h` : `repart ${d.toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { weekday: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`; };
  const barre = p => `<div class="q-bar big"><span class="${p > 85 ? 'bad' : p > 60 ? 'warn' : ''}" style="width:${Math.min(100, Math.max(0, p))}%"></span></div>`;
  // 1. Les abonnements, comme la page d'usage de Claude : chaque jauge, son pourcentage, sa réinitialisation.
  const abos = (S.quotas || []).filter(q => q.provider && q.plan !== 'local' && (q.fenetres || []).length);
  const prix = Object.fromEntries((u.abonnements || []).map(a => [a.provider, a]));
  const blocAbos = abos.map(q => {
    const a = prix[q.provider] || {};
    const tarif = a.prix_mensuel_eur != null ? `${eur(a.prix_mensuel_eur)}/mois${a.part_eur != null ? ` · cette semaine ≈ ${eur(a.part_eur)}` : ''}` : `<button class="lnk" data-prix="${esc(q.provider)}">indiquer le prix mensuel</button>`;
    return `<div class="u-card"><div class="u-h"><b>${esc(provName(q.provider))}</b><span class="muted">${esc(q.plan || '')}</span><span class="u-prix">${tarif}</span></div>
      ${q.fenetres.map(w => { const p = Math.round(w.usedPct ?? 0); return `<div class="u-win"><div class="u-l"><span>${esc(w.nom)}</span><span>${p} % utilisé</span></div>${barre(p)}<div class="muted u-s">${esc(quand(w.resetsAt))}${w.confiance === 'estime' ? ' · estimation' : ''}</div></div>`; }).join('')}</div>`;
  }).join('');
  // 2. Consommation par jour (30 jours) : graphique SVG dessiné après l'insertion (il dépend de la largeur), voir dessinerJours.
  S.tauxEur = T; await chargerQuotasRapides();
  // 3. Répartition par modèle et par projet, en barres simples (lignes vides masquées).
  const rep = (rows, nom) => {
    const r = rows.filter(x => (x.input_tokens || 0) + (x.output_tokens || 0) > 0);
    const tot = r.reduce((a, x) => a + x.input_tokens + x.output_tokens, 0) || 1;
    return r.slice(0, 8).map(x => { const p = 100 * (x.input_tokens + x.output_tokens) / tot; return `<div class="u-rep"><span class="u-n">${nom(x)}</span><div class="q-bar"><span style="width:${p}%"></span></div><span class="u-v">${Math.round(p)} %</span></div>`; }).join('') || '<p class="muted">Rien encore.</p>';
  };
  const fils = (u.par_fil || []).slice(0, 8), totF = fils.reduce((a, f) => a + f.tokens, 0) || 1;
  const totTok = (u.par_jour || []).reduce((a, j) => a + (j.tokens || 0), 0) || 1, totCache = (u.par_jour || []).reduce((a, j) => a + (j.cache || 0), 0);
  const coutApi = (u.par_jour || []).reduce((a, j) => a + (j.cost_usd || 0), 0) * T;
  v.innerHTML = `<div class="pane usage"><h2>Usage</h2>
    <div class="u-grid">${blocAbos || '<p class="muted">Aucune jauge mesurée pour l’instant : elles apparaissent après les premiers échanges avec chaque abonnement.</p>'}</div>
    <div class="u-sec"><div class="u-t">Consommation par jour (30 jours)</div>
      <div class="u-st muted">${(u.par_jour || []).length ? `${fmtTok(totTok - totCache)} tokens neufs · ${fmtTok(totCache)} relus du cache (${Math.round(100 * totCache / totTok)} % du total, presque gratuits)` : 'Aucune consommation sur les 30 derniers jours.'}</div>
      <div class="u-jours" id="u-jours"></div></div>
    <div class="u-2"><div class="u-sec"><div class="u-t">Par modèle</div>${rep(u.par_modele || [], x => `${esc(provName(x.provider))}${x.model ? ' · ' + esc(x.model) : ''}`)}</div>
      <div class="u-sec"><div class="u-t">Par projet</div>${rep(u.par_projet || [], x => esc(x.project_id === ROOT_PID ? 'Jacquard' : (x.name || x.project_id)))}</div></div>
    <div class="u-sec"><div class="u-t">Fils qui consomment le plus</div>${fils.map(f => `<a class="u-fil" href="#/p/${encodeURIComponent(f.project_id)}/t/${f.thread_id}"><span class="u-n">${esc(f.title || 'Sans titre')}</span><span class="muted">${esc(projById(f.project_id)?.name || '')}</span><span class="u-v">${fmtTok(f.tokens - (f.cache || 0))} neufs · ${fmtTok(f.cache || 0)} cache</span></a>`).join('') || '<p class="muted">Rien encore.</p>'}</div>
    ${usageAgentsHtml(u)}${quotasRoutageHtml()}
    <p class="muted u-api">Tes abonnements couvrent tout : rien n’est facturé à l’usage. Pour comparaison, les mêmes appels avec une clé API coûteraient environ ${eur(coutApi)} sur 30 jours. Les tokens comptent le contexte relu depuis le cache à chaque étape, d’où des totaux élevés.</p>
  </div>`;
  dessinerJours($('#u-jours', v), u.par_jour || []);
  // Prix mensuel saisi sur place (pas de fenêtre « prompt » : l'appli de bureau ne l'affiche pas).
  $$('[data-prix]', v).forEach(b => b.onclick = () => {
    const f = document.createElement('form'); f.className = 'u-prixf';
    f.innerHTML = `<input type="number" min="0" step="0.01" placeholder="€ / mois" required><button class="btn primary">OK</button>`;
    b.replaceWith(f); f.querySelector('input').focus();
    f.onsubmit = async e => { e.preventDefault(); try { await api('/api/abonnements', { method: 'POST', body: { provider: b.dataset.prix, prix_mensuel_eur: Number(f.querySelector('input').value) } }); renderUsage(v); } catch (err) { toast(err.message, 'bad'); } };
  });
}
// ---------- Fenêtre « Réglages » (comme les réglages de Claude Code) : par-dessus la vue, jamais à sa place ----------
// Bureau : fenêtre centrée, menu à gauche. Téléphone : feuille plein écran (bouton ×, Échap, geste retour d'Android,
// ou glisser l'en-tête vers le bas pour fermer). Chaque section garde ses fonctions de rendu d'avant (#notifs, #versions…).
const REG_GLOBAL = [
  { id: 'general', nom: 'Général', ic: 'settings' },
  // Apparence (30/11) : galerie de thèmes, « Créer mon thème », détails techniques (web/themes.js).
  { id: 'apparence', nom: 'Apparence', ic: 'eye' },
  { id: 'modeles', nom: 'Modèles', ic: 'cpu', patron: true },
  { id: 'notifications', nom: 'Notifications', ic: 'bell' },
  { id: 'connecteurs', nom: 'Connecteurs', ic: 'plug', patron: true },
  { id: 'comptes', nom: 'Comptes', ic: 'lock' },
  // Messagerie (29/11, l’utilisateur la cherchait ici) : comptes Google perso/pro et alerte d'expiration, même rendu que dans
  // les réglages du projet (regMessagerie), où elle reste aussi.
  { id: 'messagerie', nom: 'Messagerie', ic: 'mail', patron: true },
  { id: 'rappels', nom: 'Réveils', ic: 'bell', patron: true },
  { id: 'routines', nom: 'Routines', ic: 'task', patron: true },
  { id: 'veille-pilotes', nom: 'Veille des Pilotes', ic: 'eye', patron: true },
  { id: 'versions', nom: 'Versions', ic: 'tree', patron: true },
  // PC (30/11, « je ne vois pas PC ») : association de l'appli du PC, même rendu que dans les réglages du projet (regPC).
  { id: 'pc', nom: 'Appareils', ic: 'cpu', patron: true },
  // Environnements (30/11) : réseau + accès au PC, plafond par projet (web/mode-acces.js, server/environnements.mjs).
  { id: 'environnements', nom: 'Environnements', ic: 'server', patron: true },
  // Fils en même temps (30/11) : nombre choisi par l’utilisateur, Jacquard descend seul si mémoire ou quota manquent.
  { id: 'fils', nom: 'Fils en même temps', ic: 'task', patron: true },
  { id: 'lecons', nom: 'Leçons apprises', ic: 'brain', patron: true },
  // Dictée (30/11) : le lexique personnel (noms, outils, jargon, formes mal entendues), dans Suivi/lexique-dictee.yaml.
  { id: 'dictee', nom: 'Dictée', ic: 'mic', patron: true },
  { id: 'raccourcis', nom: 'Raccourcis', ic: 'menu' },
];
// Précharge l'état des fournisseurs (Réglages › Général) : au survol du bouton Réglages et peu après l'ouverture de l'appli.
function prechargerReglages() {
  if (S.regGeneralT && Date.now() - S.regGeneralT < 30e3) return; S.regGeneralT = Date.now();
  Promise.all([api('/api/providers').catch(() => null), api('/api/transcribe/status').catch(() => null)]).then(([prov, ts]) => { if (prov) { S.regGeneral = { prov, ts: ts || {} }; try { LS.set('regGeneral', S.regGeneral); } catch {} } });
}
// Racine fixe : overflow hidden n'empêche pas un défilement par programme (scrollIntoView d'un élément, focus d'un champ
// hors de l'écran) ; s'il touche la page elle-même, elle revient aussitôt en haut.
addEventListener('scroll', () => { const r = document.scrollingElement; if (r && (r.scrollTop || r.scrollLeft)) r.scrollTo(0, 0); }, { passive: true });
document.addEventListener('pointerover', e => { if (e.target.closest?.('[data-act="settings"], [data-v="reglages"]')) prechargerReglages(); }, { passive: true });
setTimeout(() => { try { if (typeof MOI !== 'undefined' && MOI) prechargerReglages(); } catch {} }, 4000);
function openReglages(section = 'general') {
  const secs = REG_GLOBAL.filter(x => !x.patron || MOI?.id === 'proprio');
  if (!secs.some(x => x.id === section)) section = 'general';
  const dejaOuvert = !!$('#modal .reg-global');
  $('#modal').innerHTML = `<div class="dialog reglages reg-global" role="dialog" aria-modal="true" aria-label="Réglages"><div class="reg-h"><span class="reg-poignee" aria-hidden="true"></span>Réglages<span class="grow"></span><button class="icon-btn reg-x" id="reg-x" title="Fermer (Échap)" aria-label="Fermer">${ic('x')}</button></div>
    <div class="reg-c"><nav class="reg-menu">${secs.map(x => `<button data-sec="${x.id}" class="${x.id === section ? 'on' : ''}">${ic(x.ic)}<span>${x.nom}</span></button>`).join('')}</nav><div class="reg-b" id="reg-b"></div></div></div>`;
  $('#modal').hidden = false;
  // Téléphone : le geste retour ferme la feuille au lieu de quitter la page.
  if (TEL() && !dejaOuvert && !history.state?.reglages) history.pushState({ reglages: 1 }, '');
  $('#reg-x').onclick = closeModal;
  $$('#modal .reg-menu [data-sec]').forEach(b => b.onclick = () => {
    $$('#modal .reg-menu button').forEach(x => x.classList.toggle('on', x === b));
    b.scrollIntoView?.({ block: 'nearest', inline: 'center' });
    regGlobal(b.dataset.sec);
  });
  glisserPourFermer($('#modal .reg-h'), $('#modal .dialog'));
  regGlobal(section);
}
// Glisser l'en-tête de la feuille vers le bas (téléphone) : au-delà de 90 px, elle se ferme.
function glisserPourFermer(poignee, feuille) {
  let y0 = null, dy = 0;
  poignee.addEventListener('touchstart', e => { if (!TEL() || e.target.closest('button')) return; y0 = e.touches[0].clientY; dy = 0; feuille.style.transition = 'none'; }, { passive: true });
  poignee.addEventListener('touchmove', e => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); feuille.style.transform = `translateY(${dy}px)`; }, { passive: true });
  poignee.addEventListener('touchend', () => { if (y0 == null) return; y0 = null; feuille.style.transition = ''; if (dy > 90) closeModal(); else feuille.style.transform = ''; });
}
// Section : un titre, puis le conteneur que remplit la fonction de rendu existante.
async function regGlobal(sec) {
  const el = $('#reg-b'); if (!el) return;
  el.scrollTop = 0;
  const titre = REG_GLOBAL.find(x => x.id === sec)?.nom || '';
  const zone = (id, intro = '') => { el.innerHTML = `<h3>${esc(titre)}</h3>${intro}<div id="${id}" class="muted">Chargement…</div>`; };
  try {
    if (sec === 'apparence') { el.innerHTML = `<h3>Apparence</h3>${apparenceHtml()}`; brancherApparence(el); }
    else if (sec === 'general') {
      // Vitesse (26/11) : affichage immédiat avec le dernier état connu (gardé en mémoire et dans le navigateur), puis
      // rafraîchi en arrière-plan. Le serveur répond lui aussi tout de suite avec son cache (LM Studio injoignable = 0 attente).
      const dessiner = (prov, ts) => { if (!$('#modal .reg-menu [data-sec="general"].on')) return; el.innerHTML = `<h3>Général</h3>
        <h4 style="margin-top:0" data-no-i18n>Langue · Language</h4><div class="reg-row" data-no-i18n><span><span class="lbl">Interface · Interface</span><div class="sub">English / Français (cet appareil · this device)</div></span><select data-langue><option value="en">English</option><option value="fr">Français</option></select></div>
        <h4>Moteur principal</h4><div class="reg-row"><span><span class="lbl">Moteur utilisé en premier</span><div class="sub" data-moteur-note>Auto prend le premier installé : Claude Code, Codex, puis les modèles locaux. Antigravity seulement si vous le choisissez.</div></span><select data-moteur><option value="auto">Auto</option></select></div>
        <h4 style="margin-top:0">Fournisseurs</h4>
        ${htmlFournisseurs(prov.fournisseurs, prov.gerer_pauses)}
        <p class="muted">Ajouter, retirer ou changer d'abonnement : <code>config/fournisseurs.yaml</code>. Le serveur le relit à chaque demande.</p>
        <h4>Niveaux de sécurité</h4>
        ${Object.entries(S.regles.niveaux || {}).map(([, n]) => `<div class="reg-row"><span><span class="lbl">${esc(n.nom)}</span><div class="sub">${esc(n.description)}</div></span></div>`).join('')}
        <p class="muted">Règles et garde : <code>config/regles.yaml</code>.</p>
        <h4>Dictée</h4><p class="muted">${ts.ok ? esc(ts.detail || 'Whisper prêt (local).') : esc(ts.detail || 'indisponible')}</p>
        <h4>Saisie</h4><label class="reg-row" style="cursor:pointer"><span><span class="lbl">Suggestions dans la saisie</span><div class="sub">Quand la zone de saisie est vide, Jacquard propose en grisé le prochain message (un petit modèle, une seule passe courte) : Tab l’insère, Échap la masque. Rien n’est envoyé sans toi. Jamais en incognito ni dans un projet sensible. Gardé sur cet appareil.</div></span><input type="checkbox" data-sugg-toggle ${suggActive() ? 'checked' : ''}></label>`;
        const mp = $('[data-moteur]', el); if (mp) { const remplir = e => { mp.innerHTML = '<option value="auto"></option>' + e.moteurs.map(x => '<option></option>').join(''); const o = mp.options; o[0].textContent = e.effectif ? `Auto (${(e.moteurs.find(x => x.id === e.effectif) || {}).nom || e.effectif})` : 'Auto'; e.moteurs.forEach((x, i) => { o[i + 1].value = x.id; o[i + 1].textContent = x.installe ? x.nom : `${x.nom} — non installé`; }); mp.value = e.choix || 'auto'; const n = $('[data-moteur-note]', el); if (n && !e.effectif) n.textContent = 'Aucun moteur installé : installe Claude Code, Codex, Antigravity ou Mistral Vibe, ou lance un modèle local.'; }; fetch('/api/moteur-principal').then(r => r.json()).then(remplir).catch(() => {}); mp.onchange = () => fetch('/api/moteur-principal', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: mp.value }) }).then(r => r.json()).then(e => { if (e.error) { alert(e.error); return; } remplir(e); if (e.installe === false) alert('Ce moteur n’est pas installé sur cette machine : Jacquard utilisera le suivant tant qu’il ne l’est pas.'); }).catch(() => {}); }
        const lg = $('[data-langue]', el); if (lg) { lg.value = window.JACQUARD_LANGUE || 'en'; lg.onchange = () => window.choisirLangue?.(lg.value); }
        const sg = $('[data-sugg-toggle]', el); if (sg) sg.onchange = () => { LS.set('suggestions', sg.checked); if (sg.checked) suggChercher(); else { S.sugg = null; suggAfficher(true); } };
        for (const actif of el.querySelectorAll('[data-four-actif]')) {
          const ligne = actif.closest('[data-four]');
          const fin = ligne.querySelector('[data-four-fin]');
          const sauver = async () => {
            actif.disabled = fin.disabled = true;
            try {
              await api('/api/providers/pause', { method: 'PUT', body: { id: ligne.dataset.four, actif: actif.checked, jusqua: fin.value ? new Date(fin.value).toISOString() : null } });
              const nouveau = await api('/api/providers');
              S.regGeneral = { prov: nouveau, ts };
              S.providers = nouveau.fournisseurs;
              LS.set('regGeneral', S.regGeneral);
              LS.set('providers', S.providers);
              if (el.contains(ligne)) dessiner(nouveau, ts);
            } catch (e) { toast(e.message); if (el.contains(ligne)) dessiner(prov, ts); }
          };
          actif.onchange = sauver;
          fin.onchange = () => { if (!actif.checked) return sauver(); };
        }
        el.insertAdjacentHTML('beforeend', '<h4 id="reg-icones-t">Menu de gauche</h4><div id="reg-icones"></div>');
        reglageIcones($('#reg-icones', el), esc);
        };
      const cache = S.regGeneral || LS.get('regGeneral', null);
      dessiner(cache?.prov || { fournisseurs: (S.providers || []).map(p => ({ ...p, detail: p.detail || '…' })) }, cache?.ts || {});
      const [prov, ts] = await Promise.all([api('/api/providers').catch(() => cache?.prov || { fournisseurs: [] }), api('/api/transcribe/status').catch(() => cache?.ts || {})]);
      S.regGeneral = { prov, ts }; try { LS.set('regGeneral', S.regGeneral); } catch {}
      dessiner(prov, ts);
    } else if (sec === 'modeles') {
      const fl = (S.providers || []).filter(p => p.local);
      zone('classement', `${fl.length ? `<h4 style="margin-top:0">Modèles locaux</h4><div id="four-locaux">${htmlFournisseurs(fl)}</div>` : ''}<p class="muted" style="margin-top:6px">Pour chaque type de travail, Jacquard prend le premier modèle disponible ; les suivants servent de secours (quota, panne). Réordonne avec les flèches. Tu peux aussi le dire à Jacquard : « mets Gemini en premier pour la recherche ».</p>`);
      renderClassement();
      if (MOI?.id === 'proprio') {
        const zoneCompte = document.createElement('section');
        el.insertBefore(zoneCompte, el.querySelector('#classement'));
        const afficher = etat => {
          const options = etat.profils.map(p => `<option value="${esc(p.id)}" ${p.id === etat.actif ? 'selected' : ''} ${p.disponible ? '' : 'disabled'}>${esc(p.id === 'defaut' ? 'Compte par défaut' : p.id)}${p.disponible ? '' : ' (indisponible)'}</option>`).join('');
          zoneCompte.innerHTML = `<label class="reg-row"><span class="lbl">Compte Codex de Jacquard</span><select>${options}</select></label>
            <p class="muted">${etat.plan ? esc(etat.plan) + ' · ' : ''}${etat.fenetres.map(f => esc(f.nom) + ' ' + (f.usedPct == null ? '—' : f.usedPct + ' % utilisé') + (f.resetsAt ? ' · remise à zéro ' + esc(quand(f.resetsAt)) : '')).join('<br>') || 'Quota indisponible'}</p>`;
          const choix = zoneCompte.querySelector('select');
          choix.onchange = async () => {
            choix.disabled = true;
            try {
              const courant = await api('/api/profils-codex', { method: 'PUT', body: { id: choix.value } });
              afficher(courant);
              S.qr = null;
              S.quotas = [];
              toast('Compte Codex enregistré pour les prochains tours');
            } catch (e) { choix.value = etat.actif; choix.disabled = false; toast(e.message, 'bad'); }
          };
        };
        try { afficher(await api('/api/profils-codex')); }
        catch (e) { zoneCompte.textContent = e.message; }
      }
    } else if (sec === 'notifications') { zone('notifs'); await renderNotifs(); }
    else if (sec === 'connecteurs') { zone('connecteurs'); await renderConnecteurs(); }
    else if (sec === 'comptes') { zone('comptes'); await renderComptes(); }
    else if (sec === 'messagerie') { el.innerHTML = '<h3>Messagerie</h3><div class="muted">Chargement…</div>'; await regMessagerie(el); }
    else if (sec === 'rappels') { zone('rappels'); await renderRappels(); }
    else if (sec === 'routines') { zone('routines'); await renderRoutines(); }
    else if (sec === 'veille-pilotes') {
      el.innerHTML = '<section id="veille-pilotes"><p class="muted">Chargement…</p></section>';
      const v = el.querySelector('#veille-pilotes');
      const d = await api('/api/chien-de-garde');
      v.innerHTML = veillePilotesHtml(d.veille_pilotes) + `<p><button class="btn sm" data-actualiser-pilotes>Actualiser</button>
        ${projById('jacquard-next') ? '<a class="btn sm" href="#/p/jacquard-next">Ouvrir le projet Évolution</a>' : ''}</p>`;
      v.querySelector('[data-actualiser-pilotes]').onclick = () => regGlobal(sec);
      v.querySelectorAll('a[href^="#/"]').forEach(a => a.onclick = () => closeModal({ nav: true }));
    }
    else if (sec === 'versions') { zone('versions'); await renderVersions(); }
    else if (sec === 'pc') { el.innerHTML = '<h3>PC</h3><div class="muted">Chargement…</div>'; await regPC(el); }
    else if (sec === 'environnements') { el.innerHTML = '<h3>Environnements</h3><div class="muted">Chargement…</div>'; installerModeAcces({ $, $$, api, esc, ic, toast, popover, closePop }); await renderEnvironnements(el); }
    else if (sec === 'fils') await renderFilsSimultanes(el);
    else if (sec === 'lecons') { zone('lecons'); await renderLecons(); }
    else if (sec === 'dictee') { zone('dictee', `<h4 style="margin-top:0">Micro</h4>${microReglageHtml()}<h4>Lexique</h4>`); brancherMicroReglage(el); await renderDictee(); }
    else if (sec === 'raccourcis') el.innerHTML = `<h3>Raccourcis</h3><div class="shortcuts">${SHORTCUTS.map(([k, d]) => `<span>${k}</span><span>${d}</span>`).join('')}</div>`;
  } catch (e) { el.insertAdjacentHTML('beforeend', `<p class="err-zone">Cette section n'a pas pu se charger : ${esc(e.message || String(e))}</p>`); }
}
// ---------- Réglages › Fils en même temps (server/fils-reglables.mjs) ----------
async function renderFilsSimultanes(el) {
  const dessiner = E => {
    const opts = ['<option value="defaut"' + (E.defaut ? ' selected' : '') + '>Par défaut (' + E.depart + ')</option>']
      .concat(Array.from({ length: E.plafond }, (_, i) => i + 1).map(n => '<option value="' + n + '"' + (!E.defaut && E.choisi === n ? ' selected' : '') + '>' + n + '</option>'));
    el.innerHTML = '<h3>Fils en même temps</h3>' +
      '<p class="muted">Combien de fils peuvent travailler en même temps (au plus ' + E.plafond + '). Les suivants attendent leur tour. Jacquard descend tout seul sous ton choix si la mémoire du NAS ou le quota manquent, et remonte ensuite.</p>' +
      '<label>Ton choix <select id="fils-choix">' + opts.join('') + '</select></label>' +
      '<p>En ce moment : <b>' + E.effectif + '</b> fil' + (E.effectif > 1 ? 's' : '') + ' au plus' + (E.raison ? ' (Jacquard a baissé : ' + esc(E.raison) + ')' : '') + '.</p>' +
      '<p class="muted">Mémoire libre du NAS : ' + (E.mem_libre_mo != null ? E.mem_libre_mo + ' Mo' : '?') + ' · quota Claude : ' + (E.quota_pct != null ? Math.round(E.quota_pct) + ' %' : 'inconnu') + '</p>';
    el.querySelector('#fils-choix').onchange = async e => {
      try { dessiner(await api('/api/fils-simultanes', { method: 'POST', body: { choix: e.target.value === 'defaut' ? 'defaut' : Number(e.target.value) } })); toast('Enregistré'); }
      catch (err) { toast(err.message); }
    };
  };
  dessiner(await api('/api/fils-simultanes'));
}
// ---------- Réglages › Dictée : le lexique personnel (Suivi/lexique-dictee.yaml) ----------
// Un terme = comment il doit s'écrire ; « entendu » = les formes fausses de la dictée à remplacer ; « indice » = donné à
// whisper avant chaque dictée (place limitée). Niveaux N1/N2 seulement : rien de privé ici. Effet à la dictée suivante.
async function renderDictee(filtre = '') {
  const el = $('#dictee'); if (!el) return;
  const L = await api('/api/dictee/lexique');
  S.lexique = L;
  const liste = v => (v || []).join(', ');
  const f = filtre.trim().toLowerCase();
  const termes = L.termes.filter(t => !f || [t.terme, t.famille, ...t.entendu].some(x => String(x).toLowerCase().includes(f)));
  el.className = '';
  el.innerHTML = `<p class="muted" style="margin-top:-6px">${L.termes.length} termes, ${L.mots} mots courants connus. Ce que la dictée doit savoir écrire, et les formes fausses à corriger après coup. Les termes « indice » sont soufflés à whisper avant chaque dictée (${L.indice.length} / ${L.indice_max + 200} caractères avec la fin du texte). Fichier : <code>Suivi/lexique-dictee.yaml</code>, une copie est gardée avant chaque changement. Pas de N3.</p>
    <div class="lx-ajout card" style="padding:10px;margin:8px 0">
      <div class="lx-grille"><input id="lx-terme" placeholder="Terme bien écrit (ex. Novarobo)" maxlength="80"><input id="lx-entendu" placeholder="Formes entendues à corriger, séparées par des virgules (ex. Novarobe, Nova Robo)"></div>
      <div class="lx-ligne"><select id="lx-niveau" title="N1 pro, N2 perso"><option>N1</option><option>N2</option></select><label><input type="checkbox" id="lx-prompt"> indice</label><label title="Corrige aussi les majuscules (pour un nom qui n'est pas un mot courant)"><input type="checkbox" id="lx-casse"> majuscules</label><span class="grow"></span><button class="btn sm primary" id="lx-ok">${ic('plus')} Ajouter</button></div>
    </div>
    <div class="lx-ligne" style="margin:10px 0"><input id="lx-filtre" placeholder="Chercher un terme…" value="${esc(filtre)}" style="flex:1"><input id="lx-essai" placeholder="Essayer une phrase : « demande à cloud avec Opus »" style="flex:2"></div>
    <div id="lx-essai-r" class="muted" style="min-height:1.2em"></div>
    <div class="lx-liste">${termes.map(t => `<div class="reg-row lx-row" data-t="${esc(t.terme)}"><span style="min-width:0;flex:1"><span class="lbl">${esc(t.terme)}</span> <span class="muted">${esc(t.niveau)}${t.famille ? ' · ' + esc(t.famille) : ''}${t.prompt ? ' · indice' : ''}${t.casse ? ' · majuscules' : ''}</span>${t.entendu.length ? `<div class="sub">← ${esc(liste(t.entendu))}</div>` : ''}${t.ambigu.length ? `<div class="sub">si proche de ${esc(liste(t.indices))} : ${esc(liste(t.ambigu))}</div>` : ''}</span><span class="lx-act"><button class="icon-btn" data-lx="modifier" title="Modifier">${ic('edit')}</button><button class="icon-btn" data-lx="retirer" title="Retirer">${ic('x')}</button></span></div>`).join('') || '<p class="muted">Aucun terme.</p>'}</div>`;
  const envoyer = (b, op) => actionReglage(b, async () => { await api('/api/dictee/lexique', { method: 'POST', body: op }); toast('Lexique enregistré'); await renderDictee($('#lx-filtre')?.value || ''); });
  $('#lx-ok', el).onclick = e => envoyer(e.currentTarget, { action: 'ajouter', terme: $('#lx-terme').value, entendu: $('#lx-entendu').value, niveau: $('#lx-niveau').value, prompt: $('#lx-prompt').checked, casse: $('#lx-casse').checked });
  let tf; $('#lx-filtre', el).oninput = e => { clearTimeout(tf); const v = e.target.value; tf = setTimeout(async () => { await renderDictee(v); const i = $('#lx-filtre'); if (i) { i.focus(); i.setSelectionRange(v.length, v.length); } }, 250); };
  let te; $('#lx-essai', el).oninput = e => { clearTimeout(te); te = setTimeout(async () => { const r = await api('/api/dictee/essai', { method: 'POST', body: { texte: e.target.value } }).catch(() => null); const z = $('#lx-essai-r'); if (z) z.textContent = r?.texte ? '→ ' + r.texte : ''; }, 250); };
  $$('[data-lx]', el).forEach(b => b.onclick = () => {
    const row = b.closest('[data-t]'), t = L.termes.find(x => x.terme === row.dataset.t);
    if (b.dataset.lx === 'retirer') { if (confirm(`Retirer « ${t.terme} » du lexique ? (une copie du fichier est gardée)`)) envoyer(b, { action: 'retirer', terme: t.terme }); return; }
    row.innerHTML = `<div style="flex:1;display:grid;gap:6px"><div class="lx-grille"><input data-f="terme" value="${esc(t.terme)}"><input data-f="entendu" value="${esc(liste(t.entendu))}" placeholder="formes entendues"></div>
      <div class="lx-ligne"><select data-f="niveau"><option ${t.niveau === 'N1' ? 'selected' : ''}>N1</option><option ${t.niveau === 'N2' ? 'selected' : ''}>N2</option></select><input data-f="famille" value="${esc(t.famille)}" placeholder="famille" style="width:110px"><label><input type="checkbox" data-f="prompt" ${t.prompt ? 'checked' : ''}> indice</label><label><input type="checkbox" data-f="casse" ${t.casse ? 'checked' : ''}> majuscules</label><span class="grow"></span><button class="btn sm" data-annule>Annuler</button><button class="btn sm primary" data-garde>Enregistrer</button></div></div>`;
    const v = k => row.querySelector(`[data-f="${k}"]`);
    row.querySelector('[data-annule]').onclick = () => renderDictee($('#lx-filtre')?.value || '');
    row.querySelector('[data-garde]').onclick = e => envoyer(e.currentTarget, { action: 'modifier', ancien: t.terme, terme: v('terme').value, entendu: v('entendu').value, niveau: v('niveau').value, famille: v('famille').value, prompt: v('prompt').checked, casse: v('casse').checked, ambigu: t.ambigu, indices: t.indices });
  });
  icons(el);
}
// Bouton d'action des Réglages : désactivé pendant l'appel, erreur écrite juste à côté (pas seulement un toast qu'on rate).
async function actionReglage(btn, fn) {
  const zone = btn.closest('.card, .reg-row, form, .dialog-f, .card-row, .files > div') || btn.parentElement;
  const ancienne = zone.querySelector(':scope > .err-zone'); if (ancienne) ancienne.textContent = '';
  const avant = btn.innerHTML; btn.disabled = true;
  try { const r = await fn(); if (ancienne) ancienne.hidden = true; return r; }
  catch (e) {
    const p = ancienne || Object.assign(document.createElement('p'), { className: 'err-zone' });
    p.hidden = false; p.textContent = e.message || String(e); if (!p.isConnected) zone.append(p);
    toast(e.message || String(e), 'bad');
  } finally { if (btn.isConnected && !btn.dataset.occupe) { btn.disabled = false; btn.innerHTML = avant; } }
}
async function renderRoutines() {
  const el = $('#routines'); if (!el) return;
  const list = await api('/api/routines');
  el.className = '';
  el.innerHTML = `${list.map(r => `<div class="reg-row"><span><span class="lbl">${esc(r.nom)}</span><div class="sub">${esc(r.quand)}${r.actif === false ? ' · désactivée' : ''}${r.dernier ? ` · dernière : ${esc(r.dernier.jour)} (#${r.dernier.task_id})` : ''}</div></span><button class="btn sm" data-routine="${esc(r.id)}">Lancer maintenant</button></div>`).join('') || '<p class="muted">Aucune routine.</p>'}<p class="muted">Modifier : <code>config/routines.yaml</code>.</p><div id="recurrents"></div>`;
  renderRecurrents($('#recurrents', el), { api, esc, toast, actionReglage });
  $$('[data-routine]', el).forEach(b => b.onclick = () => actionReglage(b, async () => { const t = await api(`/api/routines/${b.dataset.routine}/lancer`, { method: 'POST' }); toast(t?.id ? `Routine lancée : tâche #${t.id}` : t ? "Routine exécutée" : "Routine passée : rien de nouveau à traiter"); renderRoutines(); }));
}
// Ce que touche chaque fichier sensible, en clair (affiché à la place du nom de fichier seul).
const FICHIERS_SECU = {
  'server/garde.mjs': 'le garde : ce que les agents ont le droit de faire',
  'config/regles.yaml': 'les règles : niveaux de sécurité, modèles, autorisations',
  'config/protege.yaml': 'la liste des fichiers protégés',
  'server/securite.mjs': 'la connexion, les comptes et le journal d’audit',
  'server/versions.mjs': 'la mise à jour de Jacquard elle-même',
};
const nomSecu = f => FICHIERS_SECU[f] || f.replace(/^.*\//, '');
// Résumé lisible de la version suivante : les améliorations (sans les fusions techniques) et le volume, en français.
function resumeVersion(s) {
  const vraies = (s.commits || []).filter(c => !/^Merge (remote-tracking )?branch|^Merge /i.test(c.s));
  const m = String(s.diff || '').match(/(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/);
  const volume = m ? `${m[1]} fichier(s) modifié(s), ${m[2] || 0} ligne(s) ajoutée(s), ${m[3] || 0} retirée(s)` : '';
  return { vraies, fusions: (s.commits || []).length - vraies.length, volume };
}
async function renderVersions() {
  const el = $('#versions'); if (!el) return;
  const [v, mj] = await Promise.all([api('/api/versions'), api('/api/mises-a-jour').catch(() => null)]);
  const s = v.suivante, es = mj?.en_service;
  // Version en service (29/11) : le commit réellement en service et sa date (le numéro de package.json ne bouge jamais).
  const enService = es?.court ? `<code>${esc(es.court)}</code> du ${esc(new Date(es.date).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { timeZone: 'Europe/Paris', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }))}` : esc(v.version);
  const r = resumeVersion(s);
  el.className = '';
  el.innerHTML = `<div class="card"><div class="card-h"><span class="lbl">Version en service : ${enService}</span><span class="muted">branche ${esc(v.branche_principale)}</span></div>${es?.sujet ? `<div class="card-s">${esc(es.sujet)}</div>` : ''}
    <div class="card-s">Versions majeures gardées : ${v.tags.length ? v.tags.map(t => `<code>${esc(t.tag)}</code>`).join(' ') : 'aucune pour l\'instant'}</div></div>
    <div class="card"><div class="card-h"><span class="lbl">Version suivante</span>${s.existe ? `<span class="muted">${r.vraies.length} amélioration(s)${s.non_commite ? `, ${s.non_commite} fichier(s) non enregistrés` : ''}</span>` : ''}</div>
    <div class="card-s">${s.existe ? 'Jacquard travaille dans une copie séparée, dans le projet « Jacquard — évolution ». La version en service ne change qu’avec ton accord.' : 'Pas encore de copie de travail. Jacquard pourra y améliorer son propre code sans toucher à la version en service.'}</div>
    ${r.vraies.length ? `<div class="m-body" style="margin-top:8px"><ul>${r.vraies.slice(0, 12).map(c => `<li>${esc(c.s)}</li>`).join('')}${r.vraies.length > 12 ? `<li class="muted">… et ${r.vraies.length - 12} autre(s)</li>` : ''}</ul></div>` : ''}
    ${r.volume ? `<div class="card-s">${esc(r.volume)}${s.fichiers_securite?.length ? ` · touche ${s.fichiers_securite.map(f => esc(nomSecu(f))).join(', ')}` : ''}</div>` : ''}
    <div class="card-row">${s.existe ? `<button class="btn sm" data-go="jacquard-next">Ouvrir le projet</button>${s.commits.length ? '<button class="btn sm primary" id="v-apply">Appliquer la mise à jour…</button>' : ''}` : '<button class="btn sm primary" id="v-prep">Préparer la version suivante</button>'}</div></div>`;
  $('#v-prep')?.addEventListener('click', e => actionReglage(e.currentTarget, async () => { await api('/api/versions/preparer', { method: 'POST' }); toast('Copie de travail créée : projet « Jacquard — évolution »'); refreshProjects(); renderVersions(); }));
  $('#v-apply')?.addEventListener('click', e => actionReglage(e.currentTarget, () => dialogueAppliquer(v, s, r)));
  const zm = document.createElement('div'); zm.id = 'maj'; el.append(zm);
  await renderMisesAJour();
}
// Fenêtre « Appliquer la mise à jour » : d'abord un résumé en français ; le code modifié reste disponible, replié.
// Le mécanisme lui-même (fusion, relecture obligatoire des fichiers sensibles, redémarrage) est celui du serveur, inchangé.
async function dialogueAppliquer(v, s, r) {
  const secu = s.fichiers_securite?.length ? await api('/api/versions/diff-securite') : null;
  $('#modal').innerHTML = `<form class="dialog va-dialog" id="va"><div class="dialog-h">Appliquer la mise à jour</div><div class="dialog-b">
    <p class="muted" style="margin-top:0">Ces améliorations de la version suivante vont entrer dans la version en service. Jacquard redémarre tout seul ; retour arrière possible (noté dans le journal).</p>
    <div class="va-resume"><b>Ce qui change</b><ul>${r.vraies.map(c => `<li>${esc(c.s)}</li>`).join('') || '<li class="muted">Seulement des fusions techniques.</li>'}</ul>
      ${r.volume ? `<div class="muted">${esc(r.volume)}</div>` : ''}</div>
    <label class="field">Note de version<input id="va-note" placeholder="ex. tableau d'usage, dictée plus rapide"></label>
    ${secu ? `<div class="card" style="border-color:var(--o-attn)"><div class="card-h"><span class="lbl">Cette mise à jour touche à la sécurité</span></div>
      <ul class="va-secu">${s.fichiers_securite.map(f => `<li>${esc(nomSecu(f))} <code>${esc(f)}</code></li>`).join('')}</ul>
      <details class="va-diff"><summary>Voir le détail du code modifié</summary><div class="ex-raw">${esc(secu.diff || '(diff vide)')}</div></details>
      <label class="check" style="margin-top:8px"><input type="checkbox" id="va-relu"> J'ai pris connaissance de ces changements de sécurité</label></div>` : ''}
    <label class="check"><input type="checkbox" id="va-maj"> Version majeure (gardée à part, numéro ${esc(v.version.replace(/^(\d+)\.(\d+).*/, (_, a, b) => `${a}.${+b + 1}`))})</label>
    <p class="err-zone" id="va-err" hidden></p>
    </div><div class="dialog-f"><button type="button" class="btn" id="va-x">Annuler</button><button class="btn primary" id="va-ok">Appliquer</button></div></form>`;
  $('#modal').hidden = false;
  $('#va-x').onclick = () => openReglages('versions');
  $('#va').onsubmit = async e => {
    e.preventDefault();
    const err = $('#va-err'), ok = $('#va-ok');
    // Case non cochée : on le dit en clair (la bulle native du navigateur n'apparaît pas toujours dans l'appli de bureau).
    if (secu && !$('#va-relu').checked) { err.hidden = false; err.textContent = 'Coche « J’ai pris connaissance de ces changements de sécurité » pour continuer.'; return; }
    err.hidden = true; ok.disabled = true; ok.textContent = 'Application en cours…';
    try {
      await api('/api/versions/appliquer', { method: 'POST', body: { confirmation: 'oui', majeure: $('#va-maj').checked, note: $('#va-note').value, ...(secu ? { relu: secu.empreinte } : {}) } });
      // Tâche lancée en arrière-plan (tests, essai, déploiement) : son avancement s'affiche dans Réglages › Versions.
      toast('Mise à jour lancée : tu peux suivre chaque étape ici'); openReglages('versions');
    } catch (x) {
      err.hidden = false;
      err.textContent = `La mise à jour n’a pas été appliquée : ${x.message || x}${x.status >= 500 ? ' (erreur du serveur ; la version en service n’a pas changé)' : ''}`;
      ok.disabled = false; ok.textContent = 'Réessayer';
    }
  };
}
// ---------- Mises à jour (banc A21) : tâche en cours, noyau, retour arrière, file d'intégration, journal ----------
const ETAPE_IC = { ok: '✓', 'en cours': '…', 'échec': '✗', 'en attente': '⏸' };
const DECISION = { redemarrage: 'un redémarrage', chaud: 'sans redémarrage', aucun: 'sans effet sur le service' };
const STATUT_H = { en_service: 'en service', redemarrage: 'redémarrage en cours', annule: 'annulée', inconnu: 'état inconnu', en_cours: 'en cours' };
const quand = d => d ? new Date(d).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { dateStyle: 'short', timeStyle: 'short' }) : '';
// Clic de mise à jour : son erreur reste affichée dans le bandeau (et le bouton grisé reste grisé si une autre tourne).
const avecErreurMaj = fn => async () => { try { S.majErreur = null; return await fn(); } catch (x) { S.majErreur = x.message || String(x); S.majErreurVu = false; clearTimeout(S.majErreurT); S.majErreurT = setTimeout(() => { S.majErreur = null; if ($('#maj')) renderMisesAJour(); }, 60000); setTimeout(() => { if ($('#maj')) renderMisesAJour(); }, 0); throw x; } };
async function renderMisesAJour() {
  const el = $('#maj'); if (!el) return;
  const [m, p, br, anRep] = await Promise.all([api('/api/mises-a-jour'), api('/api/mises-a-jour/promotion'), api('/api/mises-a-jour/branches').catch(() => []), api('/api/mises-a-jour/branches/anciennes').catch(() => [])]);
  const t = p.tache, f = m.file, pr = m.precedent;
  // Écran simple (26/11, demande de l’utilisateur) : une seule « mise à jour prête » = ce qui est livré dans next + les branches
  // déposées comme prêtes (noyau/…, pret/…). Les autres branches (sauvegardes, essais, archives) restent sous « Avancé ».
  const PRETE = /^(noyau|pret)\//, CACHEE = /^(archive|chantier|sauvegarde)|(^|\/)(a12-avant|integration)\b/;
  // Périmées (29/11) : déjà dans la version en service, ou plus vieilles qu'elle : jamais annoncées « prêtes », signalées à part.
  const pretes = br.filter(b => PRETE.test(b.nom) && !b.perimee), autres = br.filter(b => !PRETE.test(b.nom) && !CACHEE.test(b.nom) && !b.perimee);
  const perimees = br.filter(b => b.perimee && !CACHEE.test(b.nom));
  const noyau = (p.noyau || []).filter(d => ['attend_phrase', 'signee'].includes(d.statut));
  // Noyau appliqué qui touchait le Dockerfile / docker-compose.yml : l'image reste à reconstruire (maj.sh ne le fait pas).
  const aReconstruire = (p.noyau || []).filter(d => d.statut === 'appliquee' && d.reconstruire && !d.reconstruit_le);
  const tacheHtml = t ? `<div class="card maj-tache" data-statut="${esc(t.statut)}"><div class="card-h"><span class="lbl">${t.statut === 'en_cours' ? 'Mise à jour en cours' : t.statut === 'reussi' ? 'Dernière mise à jour : réussie' : t.statut === 'echoue' ? 'Dernière mise à jour : refusée' : 'Dernière mise à jour : ' + esc(t.statut)}</span><span class="muted">${quand(t.debut)}</span></div>
      <ul class="maj-etapes">${(t.etapes || []).map(e => `<li data-s="${esc(e.statut)}"><span>${ETAPE_IC[e.statut] || '·'}</span> ${esc(e.nom)}${e.detail ? ` <span class="muted">— ${esc(e.detail)}</span>` : ''}</li>`).join('')}</ul>
      ${t.erreur ? `<p class="err-zone">${esc(t.erreur)}<br>La version en service n’a pas changé.</p>` : ''}</div>` : '';
  const noyauHtml = noyau.map(d => `<div class="card maj-noyau" style="border-color:var(--o-attn)"><div class="card-h"><span class="lbl">Changement du noyau en attente (${esc(d.id)})</span><span class="muted">risque ${esc(d.risque || '')}</span></div>
      <div class="m-body" style="font-size:13px">${md(d.resume || '')}</div>
      ${d.diff ? `<details class="va-diff"><summary>Voir le code modifié</summary><div class="ex-raw">${esc(d.diff)}</div></details>` : ''}
      ${d.statut === 'signee' ? '<div class="card-s">Validé par ta phrase. L’hôte du NAS l’applique (maj.sh) ; sinon lance dans PowerShell sur le PC : <code>ssh -i ~/.ssh/nas -p 22 utilisateur@nas.local "sh /volume1/docker/apps/jacquard/code/deploy/nas/maj.sh noyau"</code></div>'
        : `<form class="card-row maj-phrase" data-id="${esc(d.id)}"><input type="password" autocomplete="current-password" placeholder="Ta phrase, écrite en entier" required><button class="btn sm primary">Valider avec ma phrase</button><button type="button" class="btn sm" data-refuser>Refuser</button></form>`}</div>`).join('');
  const reconsHtml = aReconstruire.map(d => `<div class="card maj-noyau" style="border-color:var(--o-attn)"><div class="card-h"><span class="lbl">Image à reconstruire (noyau ${esc(d.id)} appliqué)</span><span class="muted">${esc((d.reconstruire.fichiers || []).join(', '))}</span></div>
      <div class="card-s">Le fichier est en place, mais l’image du conteneur n’est pas reconstruite automatiquement. Lance sur le PC :</div>
      <div class="ex-raw" style="user-select:all">${esc(d.reconstruire.commande)}</div>
      <div class="card-row"><button class="btn sm" data-reconstruit="${esc(d.id)}">C’est fait</button></div></div>`).join('');
  const revHtml = `<div class="card"><div class="card-h"><span class="lbl">Version en service</span><span class="muted"><code>${esc(m.en_service.court)}</code> · ${quand(m.en_service.date)}</span></div>
      <div class="card-s">${esc(m.en_service.sujet)}</div>
      ${pr ? `<div class="card-row"><button class="btn sm" id="maj-revenir">Revenir à la version précédente…</button><span class="muted">${esc(pr.vers.slice(0, 8))} · ${esc(pr.sujet)}</span></div>` : '<div class="card-s">Aucun déploiement enregistré pour l’instant : le retour arrière apparaîtra après la prochaine mise à jour.</div>'}</div>`;
  const BR_S = { en_attente: 'en attente', en_cours: 'en cours…', integree: '✓ intégrée', ecartee: '✗ écartée', deja: 'déjà contenue' };
  const fileHtml = `<div class="card"><div class="card-h"><span class="lbl">File d’intégration</span><span class="muted">tests : ${esc((m.tests || []).join(', '))}</span></div>
      ${f && f.statut !== 'deploye' ? `<ul class="maj-file">${f.branches.map(b => `<li data-s="${esc(b.statut)}"><code>${esc(b.nom)}</code> ${esc(BR_S[b.statut] || b.statut)}${b.raison ? ` <span class="muted">— ${esc(b.raison)}</span>` : ''}</li>`).join('')}</ul>
        ${f.statut === 'echec' ? `<p class="err-zone">${esc(f.erreur || 'échec')}</p>` : f.statut === 'vide' ? '<div class="card-s">Aucune branche n’a pu être intégrée : rien à déployer.</div>' : ''}` : ''}
      ${m.pret ? `<details class="va-diff" open><summary>Ce qui va arriver (${esc(DECISION[m.pret.decision] || m.pret.decision)})</summary><div class="m-body" style="font-size:13px">${md(m.pret.apercu)}</div></details>` : ''}
      ${m.integration_en_cours ? '' : autres.length ? `<details class="maj-choix"><summary>Avancé : autres branches (${autres.length})</summary><div class="files">${autres.slice(0, 30).map(b => `<label class="check"><input type="checkbox" value="${esc(b.nom)}"> <code>${esc(b.nom)}</code> <span class="muted">${b.en_avance} commit(s) · ${esc(b.sujet || '')}</span></label>`).join('')}</div>
        <div class="card-row"><button class="btn sm" id="maj-integrer">Intégrer et tester</button><span class="muted">une branche en conflit ou rouge est écartée, les autres partent ensemble</span></div></details>` : ''}</div>`;
  // #33 : vieilles branches (sous « Avancé ») : archivage proposé (renommage en archive/…, jamais de suppression) ; les
  // branches fusionnées depuis plus de 7 jours sont repliées par défaut.
  const anc = (Array.isArray(anRep) ? anRep : []).filter(b => b.archivable);
  const ligneBr = b => `<li><code>${esc(b.nom)}</code> <span class="muted">— ${b.fusionnee ? `fusionnée${b.depuis_fusion_jours != null ? ` il y a ${b.depuis_fusion_jours} j` : ''}` : `${b.age_jours ?? '?'} j sans commit, non fusionnée`}${b.sujet ? ` · ${esc(b.sujet)}` : ''}</span> ${b.en_service ? '<span class="muted">(copie de travail en cours)</span>' : `<button type="button" class="btn sm" data-archiver="${esc(b.nom)}">Archiver</button>`}</li>`;
  const ancVisibles = anc.filter(b => !b.repliee), ancRepliees = anc.filter(b => b.repliee);
  const branchesHtml = anc.length ? `<div class="card maj-anciennes"><div class="card-h"><span class="lbl">Vieilles branches (${anc.length})</span><span class="muted">archiver = renommer en archive/…, rien n’est supprimé</span></div>
      ${ancVisibles.length ? `<ul class="maj-file">${ancVisibles.slice(0, 40).map(ligneBr).join('')}</ul>` : ''}
      ${ancRepliees.length ? `<details class="maj-fusionnees"><summary class="muted">Fusionnées depuis plus de 7 jours (${ancRepliees.length})</summary><ul class="maj-file">${ancRepliees.slice(0, 60).map(ligneBr).join('')}</ul></details>` : ''}</div>` : '';
  const histo = (m.historique || []).slice(0, 15);
  const journalHtml = `<div class="card"><div class="card-h"><span class="lbl">Journal des changements</span></div>
      ${histo.length ? histo.map(h => `<details class="maj-h"><summary><span>${h.type === 'retour' ? '↩︎ Retour arrière' : 'Mise à jour'} · ${quand(h.le)}</span> <span class="muted">${esc(DECISION[h.decision] || '')} · ${esc(STATUT_H[h.statut] || h.statut)}${h.commits != null ? ` · ${h.commits} changement(s)` : ''}${h.par ? ' · ' + esc(h.par) : ''}</span></summary><div class="m-body" style="font-size:13px">${md(String(h.notes || '').replace(/^## .*\n+/, ''))}</div></details>`).join('')
        : '<div class="card-s">Rien encore. Chaque mise à jour y laissera ses notes, regroupées par thème (aussi dans CHANGELOG.md).</div>'}
      ${(p.sante || []).slice(0, 3).map(x => `<div class="card-s">Contrôle de santé ${esc(x.id)} : ${esc(x.statut)}${x.raison ? ' — ' + esc(x.raison) : ''}</div>`).join('')}</div>`;
  const au = m.auto || {};
  const AU_R = { ok: '✓ redémarré', echec: '✗ échec, version d’avant remise', abandon: 'abandonné', annulee: 'annonce retirée' };
  const autoHtml = `<div class="card maj-auto"><div class="card-h"><span class="lbl">Redémarrages automatiques</span><span class="muted">${au.actif ? 'actifs' : 'coupés'}${au.dernier_passage ? ` · vérifié ${quand(au.dernier_passage)}` : ''}</span></div>
      <div class="card-s">${esc(au.message || '')}</div>
      ${au.annonce && au.annonce.etat === 'annonce' ? `<div class="card-s" style="color:var(--o-attn)">Redémarrage prévu à ${esc(new Date(au.annonce.a).toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { hour: '2-digit', minute: '2-digit' }))} : ${esc(au.annonce.resume || '')}</div>` : ''}
      ${(au.historique || []).filter(h => h.type === 'redemarrage').slice(0, 1).map(h => `<div class="card-s">Dernier : ${quand(h.le)} · ${esc(AU_R[h.resultat] || h.resultat)} · <code>${esc(String(h.de || '').slice(0, 8))}</code> → <code>${esc(String(h.vers || '').slice(0, 8))}</code>${h.duree_s ? ` en ${h.duree_s} s` : ''}${h.resume ? ` — ${esc(h.resume)}` : ''}</div>`).join('')}
      <div class="card-s muted">Hors noyau seulement, par lots, à un moment calme, annoncé 2 min avant. Le noyau garde ta phrase.</div></div>`;
  // Un seul bandeau d'état, lisible (demande de l’utilisateur, 27/11) ; tout le détail technique va dans « Avancé ».
  // Un ancien échec antérieur au dernier déploiement réussi (ou à une intégration prête) ne reste pas affiché en rouge (R2).
  const ETAPE_FR = { 'vérification': 'vérification de la nouvelle version', classement: 'tri de ce qui touche le noyau', tests: 'tests', 'essai de démarrage': 'essai de démarrage à part', 'déploiement': 'mise en service', noyau: 'partie noyau (ta phrase)' };
  const hm = d => d ? new Date(d).toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { hour: '2-digit', minute: '2-digit' }) : '';
  const nd = noyau.find(d => d.statut === 'attend_phrase');
  const dernierDepl = histo.find(h => h.statut === 'en_service')?.le || m.en_service?.date || '';
  const tacheEchecActuel = t?.statut === 'echoue' && !m.pret && (!dernierDepl || (t.fin || t.debut || '') >= dernierDepl);
  const fileEchecActuel = f?.statut === 'echec' && !m.pret && (!dernierDepl || (f.fin || f.debut || '') >= dernierDepl);
  let band;
  if (t?.statut === 'en_cours') {
    const n = Math.max(t.etapes.length, 4), i = Math.max(1, t.etapes.findIndex(e => e.statut === 'en cours') + 1 || t.etapes.length), e = t.etapes[i - 1];
    band = `<div class="maj-etat" data-e="cours"><b>En cours : étape ${i} sur ${n}</b> — ${esc(ETAPE_FR[e?.nom] || e?.nom || 'préparation')}…</div>`;
  } else if (m.integration_en_cours && f) {
    const k = f.branches.filter(b => b.statut !== 'en_attente').length, n = f.branches.length + 1;
    band = `<div class="maj-etat" data-e="cours"><b>En cours : étape ${Math.min(k + 1, n)} sur ${n}</b> — tests de la mise à jour…</div>`;
  } else if (nd) {
    band = `<div class="maj-etat" data-e="phrase"><b>Ta phrase est demandée</b> — la mise à jour touche le noyau (${esc(nd.fichiers.join(', '))}).
      <form class="card-row maj-phrase" data-id="${esc(nd.id)}"><input type="password" autocomplete="current-password" placeholder="Ta phrase, écrite en entier" required><button class="btn sm primary">Valider</button><button type="button" class="btn sm" data-refuser>Refuser</button></form></div>`;
  } else if (m.pret) {
    band = `<div class="maj-etat" data-e="pret"><b>Prête à déployer</b> — ${m.pret.integrees?.length || ''} branche(s) intégrée(s) et testée(s) ; la version en service ne change que quand tu déploies.</div>`;
  } else if (tacheEchecActuel || fileEchecActuel) {
    band = `<div class="maj-etat" data-e="echec"><b>Échec — rien n’a changé</b>, la version en service est restée la même. <span class="muted">${esc(tacheEchecActuel ? t.erreur || '' : f.erreur || '')}</span></div>`;
  } else if (t?.statut === 'reussi') {
    const r = t.resultat || {};
    const quoi = r.demande_noyau ? 'partie hors noyau en service ; le noyau attend ta phrase' : r.decision === 'redemarrage' ? 'nouvelle version en service (Jacquard a redémarré)' : r.decision === 'chaud' ? 'nouvelle version en service, sans redémarrer' : 'rien qui change le service (docs, tests)';
    band = `<div class="maj-etat" data-e="ok"><b>Terminé ✓</b> à ${hm(t.fin)} — ${esc(quoi)}.</div>`;
  } else band = `<div class="maj-etat" data-e="ok"><b>À jour</b> — version du ${esc(quand(m.en_service.date))}.</div>`;
  const pretHtml = m.pret ? `<div class="card-row maj-pret"><button class="btn sm primary" id="maj-deployer">Déployer (${esc(DECISION[m.pret.decision] || '')})</button>${m.pret.noyau?.length ? `<span class="muted">noyau séparé (ta phrase) : ${m.pret.noyau.map(esc).join(', ')}</span>` : ''}${m.pret.securite?.length ? `<span class="muted">touche ${m.pret.securite.map(esc).join(', ')}</span>` : ''}<span class="muted">détail dans « Avancé »</span></div>` : '';
  const simpleHtml = m.pret ? '' : `<div class="card-row maj-simple"><button class="btn sm primary" id="maj-simple">${pretes.length ? 'Mettre à jour' : 'Chercher une mise à jour'}</button><span class="muted">${pretes.length ? `prête : ${pretes.map(b => esc(b.sujet || b.nom)).join(' · ')}` : 'ce qui est livré dans next'} — tests, puis déploiement ; ta phrase seulement si le noyau change</span></div>`;
  const perimeesHtml = perimees.length ? `<details class="maj-perimees"><summary class="muted">Branches périmées (${perimees.length}) : déjà en service ou plus vieilles que la version en service, ignorées</summary><ul class="maj-file">${perimees.slice(0, 30).map(b => `<li><code>${esc(b.nom)}</code> <span class="muted">— ${b.contenue ? 'déjà contenue dans la version en service' : 'plus vieille que la version en service'}${b.date ? ' · ' + esc(quand(b.date)) : ''}</span></li>`).join('')}</ul></details>` : '';
  el.innerHTML = `<h3 class="maj-titre">Mises à jour</h3>${band}${reconsHtml}${pretHtml}${simpleHtml}${perimeesHtml}
    <details class="maj-avance"${S.majAvance ? ' open' : ''}><summary>Avancé</summary>${tacheHtml}${noyauHtml}${revHtml}${fileHtml}${branchesHtml}${autoHtml}${journalHtml}</details>`;
  $('.maj-avance', el)?.addEventListener('toggle', e => { S.majAvance = e.currentTarget.open; });
  for (const b of $$('[data-archiver]', el)) b.addEventListener('click', e => actionReglage(e.currentTarget, async () => { const r = await api('/api/mises-a-jour/branches/archiver', { method: 'POST', body: { nom: b.dataset.archiver } }); toast(`Branche archivée : ${r.vers}`); renderMisesAJour(); }));
  for (const b of $$('[data-reconstruit]', el)) b.addEventListener('click', e => actionReglage(e.currentTarget, async () => { await api(`/api/mises-a-jour/noyau/${encodeURIComponent(b.dataset.reconstruit)}/reconstruit`, { method: 'POST', body: {} }); renderMisesAJour(); }));
  // Un seul travail de mise à jour à la fois : les boutons sont grisés tant qu'un autre tourne (le serveur refuse aussi).
  const occ = m.occupee || (t?.statut === 'en_cours' ? 'Appliquer : tests en cours' : null);
  if (occ) for (const b of $$('#maj-simple, #maj-integrer, #maj-deployer, #maj-revenir', el)) { b.disabled = true; b.dataset.occupe = '1'; b.title = `Une mise à jour est déjà en cours (${occ}) : réessaie après`; if (b.id === 'maj-simple') b.textContent = 'Une mise à jour est déjà en cours, attends qu’elle finisse'; }
  // Réponse d'erreur d'un clic (409 « déjà en cours » ou autre) : en clair dans le bandeau d'état.
  // L'erreur d'un clic s'efface au rendu suivant (déjà vue) ou après 60 s.
  if (S.majErreur && S.majErreurVu) { S.majErreur = null; clearTimeout(S.majErreurT); }
  if (S.majErreur) S.majErreurVu = true;
  if (S.majErreur) $('.maj-etat', el)?.insertAdjacentHTML('beforebegin', `<div class="maj-etat" data-e="echec"><b>Le clic n’a pas abouti</b> — ${esc(S.majErreur)}</div>`);

  // R2 : « Revenir à la version précédente » trop facile à cliquer par erreur → confirmation explicite où l’utilisateur tape « revenir ».
  $('#maj-revenir')?.addEventListener('click', e => actionReglage(e.currentTarget, async () => {
    const saisi = await confirmer(`Revenir à la version précédente (${pr.vers.slice(0, 8)}, ${pr.sujet}) ? Le déploiement du ${quand(pr.le)} sera annulé ; il reste disponible pour être remis.\nTape « revenir » pour confirmer :`, { ok: 'Revenir à la version précédente', danger: true, saisie: '' });
    if (String(saisi || '').trim().toLowerCase() !== 'revenir') { if (saisi != null && saisi !== false) toast('Retour arrière annulé : il fallait taper « revenir »', 'warn'); return; }
    const base = pr.sauvegarde ? await confirmer('Remettre aussi la base de données d’avant ce déploiement ? Ce qui a été écrit depuis (messages, tâches) serait mis de côté. Dans le doute : non.', { ok: 'Oui, la base aussi', annuler: 'Non, le code seulement' }) : false;
    const r = await api('/api/mises-a-jour/revenir', { method: 'POST', body: { confirmation: 'oui', base } });
    annoncerRedemarrage(r, 'Retour à la version précédente');
  }));
  $('#maj-deployer')?.addEventListener('click', e => actionReglage(e.currentTarget, avecErreurMaj(async () => {
    let relu = null;
    if (m.pret.securite?.length) { if (!await confirmer(`Ce lot touche à la sécurité : ${m.pret.securite.join(', ')}. Tu as relu ces changements ?`, { ok: 'Oui, déployer' })) return; relu = m.pret.empreinte; }
    else if (!await confirmer(`Déployer ${m.pret.integrees.length} branche(s) en une fois (${DECISION[m.pret.decision]}) ?`, { ok: 'Déployer' })) return;
    const r = await api('/api/mises-a-jour/deployer', { method: 'POST', body: { confirmation: 'oui', relu } });
    suiteDeploiement(r, 'Déploiement');
  })));
  // Un seul geste : intégration depuis la version en service (next + branches prêtes), tests, puis déploiement automatique
  // dès que c'est prêt (le noyau, lui, attend la phrase dans sa carte).
  $('#maj-simple')?.addEventListener('click', e => actionReglage(e.currentTarget, avecErreurMaj(async () => {
    const r = await api('/api/mises-a-jour/integrer', { method: 'POST', body: { branches: ['next', ...pretes.map(b => b.nom)], base: m.en_service.branche || 'master' } });
    S.majAuto = r.id || true; toast('Mise à jour lancée : tests puis déploiement'); renderMisesAJour();
  })));
  if (S.majAuto && f && (f.statut === 'vide' || f.statut === 'echec')) { if (f.statut === 'vide') toast('Rien de nouveau à mettre à jour'); S.majAuto = null; }
  if (S.majAuto && m.pret && !S.majDeploie) {
    S.majDeploie = true;
    api('/api/mises-a-jour/deployer', { method: 'POST', body: { confirmation: 'oui', relu: m.pret.securite?.length ? m.pret.empreinte : null } })
      .then(r => { suiteDeploiement(r, 'Mise à jour'); if (m.pret.noyau?.length) toast('La partie noyau attendra ta phrase'); })
      .catch(er => toast(er.message, 'err')).finally(() => { S.majAuto = null; S.majDeploie = false; });
  }
  $('#maj-integrer')?.addEventListener('click', e => actionReglage(e.currentTarget, async () => {
    const branches = $$('.maj-choix input:checked', el).map(i => i.value);
    if (!branches.length) throw new Error('coche au moins une branche');
    await api('/api/mises-a-jour/integrer', { method: 'POST', body: { branches } });
    toast(`Intégration lancée : ${branches.length} branche(s), tests après chacune`); renderMisesAJour();
  }));
  $$('.maj-phrase', el).forEach(fm => {
    fm.onsubmit = ev => { ev.preventDefault(); actionReglage(fm.querySelector('.primary'), async () => {
      const r = await api(`/api/mises-a-jour/noyau/${fm.dataset.id}/valider`, { method: 'POST', body: { phrase: fm.querySelector('input').value } });
      fm.querySelector('input').value = '';
      if (r.par_hote) toast('Validé. L’hôte du NAS applique le noyau (maj.sh).'); else annoncerRedemarrage(r.deploiement || {}, 'Noyau appliqué');
      renderMisesAJour();
    }); };
    fm.querySelector('[data-refuser]').onclick = e => actionReglage(e.currentTarget, async () => { if (!await confirmer('Refuser ce changement du noyau ? Il ne sera pas appliqué.', { ok: 'Refuser', danger: true })) return; await api(`/api/mises-a-jour/noyau/${fm.dataset.id}/refuser`, { method: 'POST', body: {} }); renderMisesAJour(); });
  });
  // Pendant une tâche ou une intégration : on rafraîchit (les événements « version » le font aussi).
  clearTimeout(S.majT); if (t?.statut === 'en_cours' || m.integration_en_cours) S.majT = setTimeout(() => { if ($('#maj')) renderMisesAJour(); }, 3000);
}
// Réponse d'un déploiement : redémarrage annoncé (réponse directe) ou tâche lancée en arrière-plan (file d'intégration passée
// par la porte d'Appliquer, noyau/mettre-a-jour-noyau : 202 sans décision de redémarrage) dont les étapes s'affichent ici.
function suiteDeploiement(r, quoi) {
  if (r && ('redemarrage' in r || 'redemarrer' in r)) return annoncerRedemarrage(r, quoi);
  toast(`${quoi} lancé : suis chaque étape ici`); renderMisesAJour();
}
function annoncerRedemarrage(r, quoi) {
  if (r.redemarrage === 'automatique' || r.redemarrer) { toast(`${quoi} : Jacquard redémarre…`); attendreRetour(); }
  else if (r.redemarrage === 'a_faire') toast(`${quoi} : redémarre Jacquard pour terminer`, 'warn');
  else { toast(`${quoi} : appliqué sans redémarrer`); renderMisesAJour(); }
}
// Après un redémarrage : on attend que Jacquard réponde, puis on recharge la page (nouvelle version de l'interface).
async function attendreRetour() {
  const avant = (await api('/api/version-en-service').catch(() => ({}))).commit;
  for (let i = 0; i < 120; i++) {
    await new Promise(r => setTimeout(r, 1500));
    const s = await fetch('/api/sante').then(r => r.json()).catch(() => null);
    if (!s?.ok) continue;
    const c = (await api('/api/version-en-service').catch(() => ({}))).commit;
    if (c && c !== avant || i > 6) { location.reload(); return; }
  }
}
// Événements « version » : avancement d'une mise à jour, interface modifiée, redémarrage annoncé.
function surVersion(ev) {
  if (ev.partie === 'auto') {
    const a = ev.annonce || {};
    clearTimeout(S.majE); S.majE = setTimeout(() => { if ($('#maj')) renderMisesAJour(); }, 300);
    let b = $('#bandeau-auto');
    if (a.etat === 'annonce') {
      if (!b) { b = document.createElement('div'); b.id = 'bandeau-auto'; b.className = 'bandeau-auto'; document.body.append(b); }
      b.textContent = `Jacquard redémarre vers ${new Date(a.a).toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { hour: '2-digit', minute: '2-digit' })} pour : ${a.resume || 'mise à jour'}${a.force ? ' (une conversation tourne encore)' : ''}`;
      toast(b.textContent, 'warn');
    } else {
      if (b) b.hidden = true;
      if (a.etat === 'redemarrage') { toast('Jacquard redémarre (mise à jour automatique)…'); attendreRetour(); }
      else if (a.etat === 'annulee') toast(`Redémarrage automatique repoussé : ${a.raison || ''}`);
      else if (a.etat === 'echec') toast(`Redémarrage automatique en échec : ${a.raison || ''}`, 'bad');
    }
    if (b && a.etat === 'annonce') b.hidden = false;
    return;
  }
  if (['tache', 'file', 'noyau', 'sante'].includes(ev.partie)) { clearTimeout(S.majE); S.majE = setTimeout(() => { if ($('#maj')) renderMisesAJour(); }, 300); }
  if (ev.partie === 'sante' && ev.statut === 'echec') toast(`Contrôle de santé en échec (${ev.raison}) : retour automatique à la version précédente`, 'bad');
  if (ev.partie === 'serveur' && ev.statut === 'redemarrage') { toast('Mise à jour : Jacquard redémarre…'); attendreRetour(); }
  if (ev.partie === 'client' && !S.versionClient) {
    // Nouvelle interface sans redémarrage : rechargée tout de suite si rien n'est en cours de saisie, sinon proposée.
    S.versionClient = true;
    const libre = !$('#input')?.value && $('#modal')?.hidden !== false;
    if (libre) setTimeout(() => location.reload(), 1200);
    else toast('Nouvelle version de l’interface : elle se chargera au prochain rafraîchissement', 'warn');
  }
}
async function renderLecons() {
  const el = $('#lecons'); if (!el) return;
  const list = await api('/api/lecons');
  el.className = '';
  el.innerHTML = list.length ? list.slice(0, 30).map(l => `<div class="card"><div class="card-h"><span class="lbl">#${l.id} ${esc(l.sujet)}</span><span class="muted">${esc(projById(l.project_id)?.name || '')}</span></div>
    ${l.conseil ? `<div class="card-s">${esc(l.conseil)}</div>` : ''}
    <details class="step"><summary class="muted" style="font-size:12px">Détail</summary><div class="m-body" style="font-size:13px">${md([l.contexte && `**Quand** : ${l.contexte}`, l.probleme && `**Problème** : ${l.probleme}`, l.ce_qui_marche && `**Ce qui marche** : ${l.ce_qui_marche}`, l.a_eviter && `**À éviter** : ${l.a_eviter}`].filter(Boolean).join('\n\n'))}</div></details></div>`).join('')
    : '<p class="muted">Aucune pour l\'instant. Jacquard en tire une après chaque tâche relancée, bloquée ou arrêtée ; les agents les consultent à la demande (skill « lecons-apprises »).</p>';
}


// ---------- Base : explorateur intégré (lecture seule) ----------
const EX = { racine: LS.get('exRacine', 'projets'), chemin: '', fichier: null };
async function renderBase(v) {
  const roots = await api('/api/base/racines').catch(() => []);
  // Onglet mémorisé qui n'existe plus (ancien « Mémoire / Travail (NAS) ») : on revient à Projets Jacquard.
  if (!EX.racine.startsWith('__') && roots.length && !roots.some(r => r.id === EX.racine)) { EX.racine = roots[0].id; EX.chemin = ''; EX.fichier = null; }
  v.innerHTML = `<div class="explorer"><div class="ex-left">
      <div class="ex-roots">${roots.map(r => `<button data-root="${r.id}" class="${EX.racine === r.id ? 'on' : ''}" title="${esc(r.chemin)}">${esc(r.nom)}</button>`).join('')}<button data-root="__conv" class="${EX.racine === '__conv' ? 'on' : ''}">Historique IA</button><button data-root="__lecons" class="${EX.racine === '__lecons' ? 'on' : ''}">Leçons</button><button data-root="__tables" class="${EX.racine === '__tables' ? 'on' : ''}" title="Tables de la base jacquard.db, en lecture seule">Tables</button></div>
      <div id="ex-list"></div></div><div class="ex-right" id="ex-view"><p class="muted">Choisis un élément à gauche. Tout est en lecture seule ici : pour modifier, demande à Jacquard ou ouvre l'onglet Contexte du projet.</p></div></div>`;
  $$('[data-root]', v).forEach(b => b.onclick = () => { EX.racine = b.dataset.root; LS.set('exRacine', EX.racine); EX.chemin = ''; EX.fichier = null; renderBase(v); });
  exList();
}
async function exList() {
  const el = $('#ex-list'); if (!el) return;
  if (EX.racine === '__conv') {
    const projs = S.projects;
    const parts = [];
    for (const p of projs) {
      const d = await api(`/api/projects/${encodeURIComponent(p.id)}`).catch(() => null);
      if (!d?.fils.length) continue;
      parts.push(`<div class="side-label"><span>${esc(p.name)}</span></div>` + d.fils.map(t => `<button class="item" data-exthread="${t.id}">${ic(t.kind === 'tache' ? 'task' : 'chat')}<span class="lbl">${esc(t.kind === 'coordinateur' ? (p.id === ROOT_PID ? 'Jacquard' : 'Pilote') : t.title)}</span><span class="meta">${ago(t.updated_at)}</span></button>`).join(''));
    }
    el.innerHTML = parts.join('') || '<p class="muted">Aucune conversation.</p>';
    $$('[data-exthread]', el).forEach(b => b.onclick = async () => {
      const d = await api(`/api/threads/${b.dataset.exthread}`);
      $('#ex-view').innerHTML = `<div class="ex-file-h"><h2>${esc(d.thread.title)}</h2><button class="btn sm" data-goto-thread="${d.thread.project_id}:${d.thread.id}">Ouvrir le fil</button></div><div class="conv" style="padding:0;max-width:none">${d.messages.map(msgHtml).join('')}</div>`;
    });
    return;
  }
  // Tables de jacquard.db en lecture seule (#105, web/base-tables.js).
  if (EX.racine === '__tables') return import('/base-tables.js').then(m => m.renderTables(el, $('#ex-view'), { api, esc })).catch(e => { el.innerHTML = `<p class="muted">${esc(e.message)}</p>`; });
  if (EX.racine === '__lecons') {
    const list = await api('/api/lecons').catch(() => []);
    el.innerHTML = list.map(l => `<button class="item" data-lecon="${l.id}"><span class="lbl">#${l.id} ${esc(l.sujet)}</span></button>`).join('') || '<p class="muted">Aucune leçon pour l\'instant.</p>';
    $$('[data-lecon]', el).forEach(b => b.onclick = () => {
      const l = list.find(x => x.id === +b.dataset.lecon);
      $('#ex-view').innerHTML = `<div class="ex-file-h"><h2>#${l.id} ${esc(l.sujet)}</h2><span class="muted">${ago(l.created_at)}</span></div><div class="m-body">${md([l.conseil && `**Conseil** : ${l.conseil}`, l.contexte && `**Quand** : ${l.contexte}`, l.probleme && `**Problème** : ${l.probleme}`, l.ce_qui_marche && `**Ce qui marche** : ${l.ce_qui_marche}`, l.a_eviter && `**À éviter** : ${l.a_eviter}`].filter(Boolean).join('\n\n'))}</div>`;
    });
    return;
  }
  const r = await api(`/api/base/liste?racine=${EX.racine}&chemin=${encodeURIComponent(EX.chemin)}`).catch(e => ({ erreur: e.message }));
  if (r.erreur) { el.innerHTML = `<p class="muted">${esc(r.erreur)}</p>`; return; }
  const segs = EX.chemin ? EX.chemin.split('/') : [];
  el.innerHTML = `<div class="ex-path"><button data-exp="">racine</button>${segs.map((s, i) => `/<button data-exp="${esc(segs.slice(0, i + 1).join('/'))}">${esc(s)}</button>`).join('')}</div>` +
    (r.items.map(it => `<button class="item ${EX.fichier === (EX.chemin ? EX.chemin + '/' : '') + it.nom ? 'active' : ''}" data-exi="${esc(it.nom)}" data-dir="${it.dossier ? 1 : 0}">${ic(it.dossier ? 'folder' : 'file')}<span class="lbl">${esc(it.nom)}</span><span class="meta">${it.dossier ? '' : (it.taille / 1024).toFixed(1) + ' Ko'}</span></button>`).join('') || '<p class="muted">Dossier vide.</p>');
  $$('[data-exp]', el).forEach(b => b.onclick = () => { EX.chemin = b.dataset.exp; exList(); });
  $$('[data-exi]', el).forEach(b => b.onclick = async () => {
    const rel = (EX.chemin ? EX.chemin + '/' : '') + b.dataset.exi;
    if (b.dataset.dir === '1') { EX.chemin = rel; return exList(); }
    EX.fichier = rel; exList();
    const f = await api(`/api/base/fichier?racine=${EX.racine}&chemin=${encodeURIComponent(rel)}`).catch(e => ({ erreur: e.message }));
    const view = $('#ex-view');
    if (f.erreur) { view.innerHTML = `<p class="muted">${esc(f.erreur)}</p>`; return; }
    const brut = `/api/base/brut?racine=${EX.racine}&chemin=${encodeURIComponent(rel)}`;
    const body = /\.jsonl$/i.test(rel) && f.texte != null ? `<div class="conv" style="padding:0;max-width:none">${f.texte.split('\n').filter(Boolean).slice(-200).map(l => { try { return msgHtml(JSON.parse(l)); } catch { return ''; } }).join('')}</div>`
      : await apercuFichier({ url: brut, nom: rel, texte: f.texte ?? undefined });
    view.innerHTML = `<div class="ex-file-h"><h2>${esc(b.dataset.exi)}</h2><span class="muted">${fmtTaille(f.taille)} · modifié ${ago(f.modifie)}</span><span class="grow"></span><a class="btn sm" href="${brut}" target="_blank" rel="noopener">Ouvrir</a></div>${body}`;
  });
}


// ---------- Architecture : la hiérarchie entière, en direct ----------
// Jacquard en haut. Dessous, trois zones côte à côte : les fils directs de Jacquard à gauche, les projets au centre, les domaines
// spécialisés (bourse, images, veille…) à droite. Chaque projet est une carte (ce qu'il fait, compteurs par stade) avec ses
// fils et tâches empilés dessous ; les sous-projets en dessous.
// Stade de chaque fil calculé par le serveur (/api/carte) : en cours, t'attend, échoué, prévu, fait.
// « Essentiel » masque les fils finis depuis plus d'un jour et ceux inactifs depuis plus de 7 jours (rien n'est supprimé).
// On glisse un bloc pour le déplacer : une carte emporte tout ce qui est dessous, un fil bouge seul (positions gardées sur
// cet appareil, « Remettre en ordre » les efface). Double-clic (ou double-tap) : ouvre la conversation.
// Les flux circulent sur les liens sous forme de points colorés, dans le sens du flux : travail confié (bleu),
// message entre projets non lu (ambre), résultat rendu (vert). Se met à jour tout seul.
const STADES = {
  attend: { nom: 'T’attend', rang: 0 },
  echoue: { nom: 'Échoué', rang: 1 },
  travaille: { nom: 'En cours', rang: 2 },
  prevu: { nom: 'Prévu', rang: 3 },
  fait: { nom: 'Fait', rang: 4 },
};
const FLUX = { delegue: 'Travail confié', message: 'Message', resultat: 'Résultat rendu' };
const JOUR = 86400e3;
// Visible en vue « Essentiel » : tout ce qui travaille ou t'attend ; le reste s'il a bougé récemment.
const carteVisible = (it, tout) => tout || !!it.role || it.stade === 'travaille' || it.stade === 'attend'
  || (Date.now() - new Date(it.activite)) < (it.stade === 'fait' ? JOUR : 7 * JOUR);
function carteBientot() { clearTimeout(S.carteT); S.carteT = setTimeout(() => { if (S.special !== 'carte') return; if (S.carteGlisse) { S.carteApres = true; return; } renderCarte($('#view'), { maj: true }); }, 400); }
const carteDep = () => S.archiDep || (S.archiDep = LS.get('archiDep', {}));

// Aucun écran « Chargement » : l'ancien affichage reste en place jusqu'à ce que le nouveau soit prêt (pas de clignement).
// Un bouton (Essentiel/Tout, filtres) redessine tout de suite avec les dernières données connues, sans attendre le serveur.
async function renderCarte(v, { maj = false, local = false } = {}) {
  const cible = route().focus;
  const requete = S.carteSeq = (S.carteSeq || 0) + 1;
  const D = local && S.carteD ? S.carteD : await api('/api/carte').catch(e => ({ erreur: e.message }));
  if (requete !== S.carteSeq || S.special !== 'carte' || route().focus !== cible) return;
  if (!D.erreur) S.carteD = D;
  if (D.erreur) { v.innerHTML = `<div class="pane"><p class="muted">Architecture indisponible : ${esc(D.erreur)}</p></div>`; return; }
  clearInterval(S.carteI); S.carteI = setInterval(() => { if (S.special === 'carte' && !document.hidden) carteBientot(); else if (S.special !== 'carte') clearInterval(S.carteI); }, 60e3);
  if (cible) {
    const html = architectureFilHtml(D, cible, esc, STADES);
    if (v.innerHTML !== html) v.innerHTML = html;
    return;
  }
  const F = S.archiF || (S.archiF = { tout: false, actifs: false, projet: '', flux: true, ...LS.get('archiF2', {}) });
  if (F.flux === undefined) F.flux = F.liens ?? true;
  const sauverF = () => LS.set('archiF2', F);

  // --- Éléments (fils et tâches) par projet ---
  const items = new Map(D.projets.map(p => [p.id, []]));
  for (const t of D.fils) if (t.kind !== 'tache') items.get(t.project_id)?.push({ id: `t:${t.id}`, type: 'fil', titre: t.title, stade: t.stade, detail: t.detail, activite: t.activite, pid: t.project_id, tid: t.id, role: t.role_permanent || null, par: t.parent_thread_id || null });
  for (const k of D.taches) items.get(k.project_id)?.push({ id: `k:${k.id}`, type: 'tache', titre: `#${k.id} ${k.titre}`, stade: k.stade, detail: k.detail_stade || '', activite: k.updated_at || k.created_at, pid: k.project_id, tid: k.thread_id });
  const tri = (a, b) => STADES[a.stade].rang - STADES[b.stade].rang || new Date(b.activite) - new Date(a.activite);
  let masques = 0;
  const visibles = new Map();
  for (const [pid, l] of items) { const vis = arbreFils(l, l.filter(it => carteVisible(it, F.tout) && (!F.actifs || ['travaille', 'attend'].includes(it.stade))), tri); masques += l.length - vis.length; visibles.set(pid, vis); }
  const compte = pid => { const c = {}; for (const it of items.get(pid) || []) if (carteVisible(it, false) || it.stade === 'fait') c[it.stade] = (c[it.stade] || 0) + 1; return c; };
  // Statut d'un projet (fixe, affiché sur sa carte) : ce qui compte le plus parmi son pilote et ses éléments récents, avec la raison.
  // Un pilote qui a seulement reçu une notification sans y répondre n'est pas « échoué ».
  const piloteCompte = p => p.pilote && p.pilote.stade !== 'prevu' && !(p.pilote.stade === 'echoue' && /interrompu/.test(p.pilote.detail || '')) && carteVisible(p.pilote, false);
  // Un échec ne remplace plus l'état (03/12) : « En cours » tant que quelque chose tourne, « Fait » si tout est fini, échecs en compteur.
  const statutProjet = p => {
    const l = (items.get(p.id) || []).filter(it => carteVisible(it, false)); if (piloteCompte(p)) l.push({ ...p.pilote, titre: 'Pilote' });
    return statutProjetCarte({ demandes: p.demandes, elements: l });
  };
  const stadeProjet = p => statutProjet(p).stade;

  // --- Arbre des blocs : carte du projet + pile de ses éléments ---
  const racine = D.projets.find(p => !p.parent_id);
  if (!racine) { v.innerHTML = '<div class="pane"><p class="muted">Aucun projet.</p></div>'; return; }
  const MAXI = F.tout ? 40 : 12;   // (30/11 : 14 / 7 cachaient des fils sans dire pourquoi ; la ligne « +N » reste pour le surplus)
  const bloc = (p, groupe = false) => { const vis = visibles.get(p.id) || []; return { p, groupe, liste: vis.slice(0, MAXI), reste: Math.max(0, vis.length - MAXI), enfants: [] }; };
  const construire = p => { const b = bloc(p); for (const k of D.projets.filter(x => x.parent_id === p.id)) b.enfants.push(construire(k)); return b; };
  const directs = bloc(racine, true);
  let hautProjets = D.projets.filter(x => x.parent_id === racine.id).map(construire);
  // Un seul projet : le chemin jusqu'à lui et tout son sous-arbre.
  if (F.projet) { const garder = b => b.p.id === F.projet || b.enfants.some(e => garder(e) && (b.enfants = b.enfants.filter(garder), true)); hautProjets = hautProjets.filter(garder); }
  // « En cours ou t'attend » : on retire les branches où rien ne travaille ni n'attend.
  const vivant = b => { b.enfants = b.enfants.filter(vivant); return b.liste.length > 0 || b.enfants.length > 0 || ['travaille', 'attend'].includes(stadeProjet(b.p)); };
  if (F.actifs) hautProjets = hautProjets.filter(vivant);
  const derniere = b => Math.max(0, ...(items.get(b.p.id) || []).map(i => +new Date(i.activite)), b.p.pilote ? +new Date(b.p.pilote.activite) : 0);
  const rangP = b => ({ attend: 0, travaille: 1 })[stadeProjet(b.p)] ?? 2;
  // Ordre : ce qui t'attend ou travaille d'abord. Dès qu'un bloc a été déplacé à la main, l'ordre est figé (les nouveaux
  // projets viennent à la fin) pour que les blocs ne changent pas de place sous tes yeux quand un stade change.
  hautProjets.sort((a, b) => rangP(a) - rangP(b) || derniere(b) - derniere(a));
  const ordre = Object.keys(carteDep()).length ? LS.get('archiOrdre', null) : null;
  if (ordre) { const r = id => { const i = ordre.indexOf(id); return i < 0 ? 1e6 : i; }; hautProjets.sort((a, b) => r(a.p.id) - r(b.p.id)); }
  S.carteOrdreCourant = hautProjets.map(b => b.p.id);
  const zones = [
    { id: 'z:directs', nom: 'Fils directs de Jacquard', blocs: directs.liste.length && !F.projet ? [directs] : [], max: 1 },
    { id: 'z:projets', nom: 'Projets', blocs: hautProjets.filter(b => !b.p.domaine) },
    { id: 'z:domaines', nom: 'Domaines spécialisés', blocs: hautProjets.filter(b => b.p.domaine) },
  ].filter(z => z.blocs.length);

  // --- Mise en page automatique ---
  const CW = 268, GAP = 30, GY = 56, HJ = 66, HP = 104, HG = 40, HI = 46, GI = 8, RG = 56, LBL = 18;
  const hauteur = b => (b.groupe ? HG : HP) + (b.liste.length + (b.reste ? 1 : 0)) * (HI + GI) + (b.liste.length ? 10 : 0);
  const largeur = b => (b.l = Math.max(CW, b.enfants.reduce((s, e) => s + largeur(e), 0) + GAP * Math.max(0, b.enfants.length - 1)));
  const hTot = b => (b.h0 = hauteur(b) + (b.enfants.length ? GY + Math.max(...b.enfants.map(hTot)) : 0));
  for (const z of zones) z.blocs.forEach(b => { largeur(b); hTot(b); });
  const zoneEl = v.querySelector('.archi-zone');
  const zw = Math.max(300, (zoneEl?.clientWidth || v.clientWidth - 40) - 48), zh = Math.max(240, (zoneEl?.clientHeight || v.clientHeight - 190) - 48);
  const etroit = zw < 600;   // téléphone : une colonne, zones les unes sous les autres, on fait défiler
  const ranger = (z, n) => { const r = []; for (let i = 0; i < z.blocs.length; i += n) r.push(z.blocs.slice(i, i + n)); return { rangs: r, w: Math.max(CW, ...r.map(x => x.reduce((s, e) => s + e.l, 0) + GAP * (x.length - 1))), h: LBL + 26 + r.reduce((s, x) => s + Math.max(...x.map(e => e.h0)) + GY, -GY) }; };
  let best = null;
  const essayer = cols => {
    const R = zones.map((z, i) => ranger(z, cols[i]));
    const w = etroit ? Math.max(...R.map(r => r.w)) : R.reduce((s, r) => s + r.w, 0) + RG * (R.length - 1);
    const h = HJ + 34 + (etroit ? R.reduce((s, r) => s + r.h + GY, 0) : Math.max(0, ...R.map(r => r.h)));
    const k = Math.min(1, zw / (w + 24), etroit ? 1 : zh / h);
    if (!best || k > best.k + 0.01) best = { k, R, w };
  };
  if (etroit) essayer(zones.map(() => 1));
  else {
    const iP = zones.findIndex(z => z.nom === 'Projets'), iD = zones.findIndex(z => z.nom === 'Domaines spécialisés');
    const nP = iP < 0 ? 1 : zones[iP].blocs.length, nD = iD < 0 ? 1 : Math.min(3, zones[iD].blocs.length);
    for (let a = 1; a <= nP; a++) for (let b = 1; b <= nD; b++) essayer(zones.map((z, i) => i === iP ? a : i === iD ? b : 1));
  }
  const G = 32;
  const Wm = best.w + G * 2;
  const jx = G + best.w / 2;
  const noeuds = [], aretes = [];
  const parN = {};
  const ajouter = n => { noeuds.push(n); parN[n.id] = n; return n; };
  const jacquardN = ajouter({ id: 'jacquard', type: 'jacquard', x0: jx - CW / 2, y0: 0, w: CW, h: HJ, chaine: ['jacquard'], drag: 'jacquard' });
  const placer = (b, x, y, chaine, parent) => {
    const bx = x + (b.l - CW) / 2, hc = b.groupe ? HG : HP, id = b.groupe ? 'g:directs' : `p:${b.p.id}`, ch = [...chaine, id];
    const n = ajouter({ id, type: b.groupe ? 'groupe' : 'projet', b, x0: bx, y0: y, w: CW, h: hc, chaine: ch, drag: id });
    if (parent) aretes.push({ k: 'h', a: parent.id, b: id, auto: null });
    let yy = y + hc + 10;
    for (const it of b.liste) { const dec = Math.min(it.niv || 0, 3) * 12; ajouter({ id: it.id, type: 'item', it, x0: bx + 14 + dec, y0: yy, w: CW - 14 - dec, h: HI, chaine: [...ch, it.id], drag: it.id }); aretes.push({ k: 'pile', a: id, b: it.id }); yy += HI + GI; }
    if (b.reste) { const rid = `r:${b.p.id}`; ajouter({ id: rid, type: 'reste', n: b.reste, pid: b.p.id, x0: bx + 14, y0: yy, w: CW - 14, h: HI - 12, chaine: [...ch, rid], drag: rid }); aretes.push({ k: 'pile', a: id, b: rid }); }
    let cx = x; const yEnf = y + hauteur(b) + GY;
    for (const e of b.enfants) { placer(e, cx, yEnf, ch, n); cx += e.l + GAP; }
    return n;
  };
  const busJ = HJ + 22;
  let zx = G, zy = HJ + 34;
  best.R.forEach((r, iz) => {
    const z = zones[iz];
    // L'étiquette d'une zone est une poignée : la glisser emporte tous les blocs de la zone (Projets, Domaines…).
    ajouter({ id: z.id, type: 'zone', nom: z.nom, x0: zx, y0: zy, w: r.w, h: LBL, chaine: ['jacquard', z.id], drag: z.id });
    const gx = etroit ? G / 2 : zx - (iz ? RG / 2 : G / 2);   // couloir vertical à gauche de la zone, libre de tout bloc
    let y = zy + LBL + 26;
    for (const rang of r.rangs) {
      let cx = zx;
      for (const e of rang) {
        const n = placer(e, cx, y, ['jacquard', z.id], null);
        const ex = n.x0 + CW / 2, by = y - 13;
        aretes.push({ k: 'h', a: 'jacquard', b: n.id, auto: [[jx, HJ], [jx, busJ], [gx, busJ], [gx, by], [ex, by], [ex, y]] });
        cx += e.l + GAP;
      }
      y += Math.max(...rang.map(e => e.h0)) + GY;
    }
    if (etroit) zy += r.h + GY; else zx += r.w + RG;
  });

  // --- Positions : mise en page automatique + déplacements faits à la main (cumulés le long de la chaîne) ---
  const dep = carteDep();
  const decal = n => n.chaine.reduce((s, c) => { const d = dep[c]; return d ? [s[0] + d[0], s[1] + d[1]] : s; }, [0, 0]);
  const poser = n => { const d = decal(n); n.x = n.x0 + d[0]; n.y = n.y0 + d[1]; n.d = d; };
  noeuds.forEach(poser);

  // --- Liens : routés comme la mise en page tant que rien n'a bougé, sinon au plus court ---
  const tracerArete = e => {
    const a = parN[e.a], b = parN[e.b];
    if (e.k === 'pile') { const x = a.x + 7, ym = b.y + b.h / 2; return [[x, a.y + a.h], [x, ym], [b.x, ym]]; }
    const memeDecal = a.d[0] === b.d[0] && a.d[1] === b.d[1];
    if (e.auto && memeDecal) return e.auto.map(([x, y]) => [x + a.d[0], y + a.d[1]]);
    const x1 = a.x + a.w / 2, y1 = a.y + a.h, x2 = b.x + b.w / 2, y2 = b.y;
    if (y2 > y1 + 16) { const my = memeDecal && !e.auto ? y2 - GY / 2 : (y1 + y2) / 2; return [[x1, y1], [x1, my], [x2, my], [x2, y2]]; }
    return [[x1, y1], [x1, y1 + 14], [x2, y1 + 14], [x2, y2]];
  };
  const dPts = pts => pts.filter((p, i) => !i || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]).map((p, i) => `${i ? 'L' : 'M'}${Math.round(p[0] * 10) / 10},${Math.round(p[1] * 10) / 10}`).join(' ');
  const parentDe = {};
  for (const e of aretes) parentDe[e.b] = e;
  // Chemin d'un nœud à un autre en suivant l'arbre (monte jusqu'à l'ancêtre commun, puis redescend).
  const cheminArbre = (de, vers) => {
    const montee = id => { const l = [id]; while (parentDe[l.at(-1)]) l.push(parentDe[l.at(-1)].a); return l; };
    const A = montee(de), B = montee(vers), commun = A.find(x => B.includes(x));
    if (!commun) return null;
    const pts = [];
    for (const id of A.slice(0, A.indexOf(commun))) pts.push(...tracerArete(parentDe[id]).slice().reverse());
    for (const id of B.slice(0, B.indexOf(commun)).reverse()) pts.push(...tracerArete(parentDe[id]));
    return pts.length > 1 ? pts : null;
  };

  // --- Flux : ce qui circule en ce moment, et dans quel sens ---
  const noeudProjet = pid => pid === racine.id ? 'jacquard' : parN[`p:${pid}`] ? `p:${pid}` : null;
  const flux = [], vusF = new Set();
  const fluxer = (type, de, vers, titre) => { if (!de || !vers || de === vers) return; const k = `${type}|${de}|${vers}`; if (vusF.has(k)) return; vusF.add(k); flux.push({ type, de, vers, titre }); };
  const filsParId = Object.fromEntries(D.fils.map(f => [f.id, f]));
  const cibles = new Set();
  for (const l of D.liens.lances) {
    const f = filsParId[l.id]; if (!f) continue;
    const vers = parN[`t:${l.id}`] ? `t:${l.id}` : l.project_id === racine.id ? (parN['g:directs'] ? 'g:directs' : null) : noeudProjet(l.project_id);
    const de = noeudProjet(l.par);
    if (f.stade === 'travaille') { fluxer('delegue', de, vers, `Travail confié : ${f.title}`); cibles.add(noeudProjet(l.project_id)); }
    else if (f.stade === 'fait' && Date.now() - new Date(f.activite) < 30 * 60e3) fluxer('resultat', vers, de, `Résultat rendu : ${f.title}`);
  }
  // Un projet qui travaille sans qu'on sache qui l'a lancé : le travail vient de son parent (Jacquard pour un projet du haut).
  for (const n of noeuds) if (n.type === 'projet' && !cibles.has(n.id) && (stadeProjet(n.b.p) === 'travaille' || n.b.liste.some(i => i.stade === 'travaille'))) fluxer('delegue', parentDe[n.id]?.a, n.id, `${n.b.p.name} travaille`);
  for (const m of D.liens.mails) {
    // Un message ne « circule » que pendant les 10 minutes qui suivent son envoi (un vieux message non lu n'est pas un échange en cours).
    if (Date.now() - new Date(m.created_at) > 10 * 60e3) continue;
    fluxer('message', noeudProjet(m.from_project), noeudProjet(m.to_project), `Message : ${m.texte}`);
  }

  // --- Dessin ---
  const puce = (st, n) => n ? `<span class="ac-chip s-${st}" title="${esc(STADES[st].nom)}"><i></i>${n} ${esc(STADES[st].nom.toLowerCase())}</span>` : '';
  const quand = iso => iso ? ago(iso) : '';
  const occ = D.fils.filter(f => f.stade === 'travaille').length + D.projets.filter(p => p.pilote?.stade === 'travaille').length;
  const html = n => {
    const pos = `left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px`;
    if (n.type === 'zone') return `<div class="az" data-id="${n.id}" style="${pos}" title="Glisse pour déplacer toute la zone « ${esc(n.nom)} »"><span>${esc(n.nom)}</span></div>`;
    if (n.type === 'jacquard') { const c = compte(racine.id);
      return `<div class="an an-jacquard${occ ? ' s-travaille' : ''}" data-id="jacquard" data-ouvre="${esc(racine.id)}|" style="${pos}"><div class="an-l1"><span class="an-dot"></span><b>Jacquard</b><span class="an-tag">coordinateur suprême</span></div><div class="an-l2">${occ ? `${occ} agent${occ > 1 ? 's' : ''} au travail` : 'au repos'}${c.attend ? ` · ${c.attend} t’attend` : ''}</div></div>`; }
    if (n.type === 'groupe') return `<div class="an an-groupe" data-id="${n.id}" data-ouvre="${esc(racine.id)}|" style="${pos}"><span class="an-ic">${ic('chat')}</span><b>Fils directs de Jacquard</b></div>`;
    if (n.type === 'projet') { const p = n.b.p, st = stadeProjet(p), c = compte(p.id); const quoi = p.but || p.description || (S.regles?.architectures?.[p.architecture]?.nom ? `Projet ${S.regles.architectures[p.architecture].nom.toLowerCase()}` : 'Projet');
      return `<div class="an an-projet s-${st}${p.domaine ? ' an-domaine' : ''}" data-id="${n.id}" data-ouvre="${esc(p.id)}|${esc(p.pilote?.id || '')}" style="${pos}" title="${esc(p.name)} — ${esc(quoi)}">
        <div class="an-l1"><span class="an-dot"></span><b>${esc(p.name)}</b>${p.sensible ? '<span class="an-tag">sensible</span>' : ''}${STADES[st] ? `<span class="an-statut" title="${esc(statutProjet(p).raison)}">${esc(STADES[st].nom)}</span>` : ''}${statutProjet(p).echecs ? `<span class="an-echecs" title="tâches ou fils en échec">${esc(libelleEchecs(statutProjet(p).echecs))}</span>` : ''}</div>
        <div class="an-but">${esc(quoi)}</div>
        <div class="an-chips">${puce('travaille', c.travaille)}${puce('attend', (c.attend || 0) + (p.demandes || 0))}${puce('echoue', c.echoue)}${puce('prevu', c.prevu)}${puce('fait', c.fait)}${Object.keys(c).length || p.demandes ? '' : '<span class="an-vide">aucun fil</span>'}</div></div>`; }
    if (n.type === 'reste') return `<div class="an an-reste" data-id="${n.id}" data-ouvre="${esc(n.pid)}|" style="${pos}">+ ${n.n} autre${n.n > 1 ? 's' : ''} · ouvrir le projet</div>`;
    const it = n.it, sous = it.stade === 'attend' || it.stade === 'echoue' ? (it.detail || STADES[it.stade].nom) : `${STADES[it.stade].nom} · ${quand(it.activite)}`;
    // Rôle permanent (Auditeur) : bloc à part, badge, bouton « Lancer un audit » ; double-clic ailleurs : sa conversation.
    if (it.role) return `<div class="an an-item an-role s-${it.stade}" data-id="${n.id}" data-ouvre="${esc(it.pid)}|${esc(it.tid || '')}|fil" style="${pos}" title="${esc(it.role.nom)} — rôle permanent du projet. Double-clic : sa conversation.">
      <span class="an-dot"></span><div class="an-txt"><div class="an-t"><span class="an-k an-k-role">rôle permanent</span>${esc(it.role.nom)}</div><div class="an-s">${it.stade === 'travaille' ? 'audit en cours' : it.role.dernier_audit ? `dernier audit ${esc(quand(it.role.dernier_audit))}` : esc(it.detail || 'aucun audit encore')}</div></div>
      ${it.stade === 'travaille' ? '' : `<button class="an-audit" data-audit="${esc(it.role.id)}" title="Lancer un audit (fonctionnement, sécurité, utilité ou sujet libre)">Lancer un audit</button>`}</div>`;
    return `<div class="an an-item s-${it.stade}${it.type === 'tache' ? ' an-tache' : ''}" data-id="${n.id}" data-ouvre="${esc(it.pid)}|${esc(it.tid || '')}|${it.type}" style="${pos}" title="${esc(it.titre)} — ${esc(STADES[it.stade].nom)}${it.detail ? ' : ' + esc(it.detail) : ''} (${esc(quand(it.activite))})">
      <span class="an-dot"></span><div class="an-txt"><div class="an-t">${it.type === 'tache' ? '<span class="an-k">tâche</span>' : ''}${esc(it.titre)}</div><div class="an-s">${esc(sous)}</div></div></div>`;
  };
  const svgLiens = () => {
    const l = aretes.map(e => `<path class="ae ae-${e.k}" d="${dPts(tracerArete(e))}"/>`).join('');
    if (!F.flux) return l;
    const f = flux.map(x => {
      const pts = cheminArbre(x.de, x.vers); if (!pts) return '';
      const d = dPts(pts); let long = 0; for (let i = 1; i < pts.length; i++) long += Math.abs(pts[i][0] - pts[i - 1][0]) + Math.abs(pts[i][1] - pts[i - 1][1]);
      const dur = Math.max(1.6, Math.min(8, long / 140)).toFixed(2);
      // Trois points espacés qui avancent dans le sens du flux.
      return `<g class="fx fx-${x.type}"><title>${esc(x.titre)}</title>${[0, 1, 2].map(i => `<circle r="${i ? 3 : 4}"><animateMotion dur="${dur}s" begin="-${(dur * i / 3).toFixed(2)}s" repeatCount="indefinite" path="${d}"/></circle>`).join('')}</g>`;
    }).join('');
    return l + f;
  };
  const xMax = Math.max(Wm, ...noeuds.map(n => n.x + n.w)) + 40, yMax = Math.max(...noeuds.map(n => n.y + n.h)) + 40;
  const monde = () => `<svg class="archi-liens" width="${xMax}" height="${yMax}">${svgLiens()}</svg>${noeuds.map(html).join('')}`;
  const nbAtt = D.fils.filter(f => f.stade === 'attend').length + D.projets.reduce((s, p) => s + (p.demandes || 0), 0);
  const resume = `${occ} agent${occ > 1 ? 's' : ''} au travail · ${nbAtt} chose${nbAtt > 1 ? 's' : ''} t’attend${nbAtt > 1 ? 'ent' : ''}${masques ? ` · ${masques} élément${masques > 1 ? 's' : ''} masqué${masques > 1 ? 's' : ''}` : ''}`;
  const aDep = Object.keys(dep).length > 0;

  if (maj && v.querySelector('.archi-monde')) {
    $('.archi-monde', v).innerHTML = monde();
    $('.archi-resume', v).textContent = resume;
    const ro = $('[data-reordonner]', v); if (ro) ro.hidden = !aDep;
  } else {
    v.innerHTML = `<div class="archi"><div class="archi-h"><h2>Architecture globale</h2>
        ${S.thread ? `<a class="btn sm" href="#/carte/fil/${encodeURIComponent(S.thread.id)}">Architecture du fil ouvert</a>` : ''}
        <div class="archi-f">
          <div class="seg" role="group" aria-label="Fils affichés"><button data-af="essentiel" class="${F.tout ? '' : 'on'}" title="Masque les fils terminés depuis plus d’un jour et ceux inactifs depuis plus de 7 jours (ils restent sauvegardés)">Essentiel</button><button data-af="tout" class="${F.tout ? 'on' : ''}" title="Affiche aussi les vieux fils et les fils terminés">Tout</button></div>
          <label class="af"><input type="checkbox" data-af="actifs" ${F.actifs ? 'checked' : ''}> en cours ou t’attend</label>
          <label class="af"><input type="checkbox" data-af="flux" ${F.flux ? 'checked' : ''}> flux animés</label>
          <select data-af="projet"><option value="">Tous les projets</option>${D.projets.filter(p => p.parent_id).map(p => `<option value="${esc(p.id)}" ${F.projet === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        </div><span class="grow"></span><button class="btn sm" data-reordonner ${aDep ? '' : 'hidden'} title="Oublie les blocs déplacés à la main">Remettre en ordre</button><button class="btn sm" data-recentrer>Recentrer</button></div>
      <div class="archi-leg">
        <span class="lg-s s-travaille"><i></i>En cours</span><span class="lg-s s-attend"><i></i>T’attend</span><span class="lg-s s-echoue"><i></i>Échoué</span><span class="lg-s s-prevu"><i></i>Prévu</span><span class="lg-s s-fait"><i></i>Fait</span>
        <span class="lg-sep"></span><span class="lg-f fx-delegue"><i></i><i></i><i></i>${FLUX.delegue}</span><span class="lg-f fx-message"><i></i><i></i><i></i>${FLUX.message}</span><span class="lg-f fx-resultat"><i></i><i></i><i></i>${FLUX.resultat}</span>
        <span class="grow"></span><span class="archi-resume muted">${esc(resume)}</span></div>
      <div class="archi-zone"><div class="archi-monde">${monde()}</div></div>
      <div class="archi-aide muted">Glisser le fond pour se déplacer, la molette pour zoomer · glisser un bloc pour le déplacer (une carte emporte ce qui est dessous, le nom d’une zone comme « Projets » emporte toute la zone) · double-clic pour ouvrir</div></div>`;
  }
  S.archiTaille = { W: Wm, H: Math.max(...noeuds.map(n => n.y0 + n.h)) + 20 };
  // Les fonctions de dessin servent aussi pendant un glisser (sans refaire la requête).
  S.carteVue = { noeuds, parN, poser, svgLiens, xMax: () => Math.max(Wm, ...noeuds.map(n => n.x + n.w)) + 40, yMax: () => Math.max(...noeuds.map(n => n.y + n.h)) + 40 };
  brancherCarte(v, F, sauverF);
  if (!S.archiCam) carteAjuster(v); else carteCamera(v);
}
// « Lancer un audit » d'un rôle permanent (server/roles-permanents.mjs) : sujet au choix, rapport dans donnees/audits/.
async function lancerAuditRole(role) {
  const sujet = await demander('Sujet de l’audit : fonctionnement, securite, utilite, ou un sujet libre (ex. dictée)', 'fonctionnement');
  if (sujet === null) return;
  try { const r = await api(`/api/roles-permanents/${encodeURIComponent(role)}/audit`, { method: 'POST', body: { sujet: sujet.trim() || 'fonctionnement' } }); toast(`Audit lancé (tâche #${r.task_id}) : rapport dans ${r.rapport.split(/[\/]/).slice(-3).join('/')}`); carteBientot(); }
  catch (e) { toast(`Audit non lancé : ${e.message}`, 'bad'); }
}
function carteCamera(v) { const m = $('.archi-monde', v), c = S.archiCam; if (m && c) m.style.transform = `translate(${c.x}px,${c.y}px) scale(${c.z})`; }
// Tout faire tenir dans la zone (sans grossir au-delà de 100 %), centré en haut. Téléphone : on remplit la largeur.
function carteAjuster(v) {
  const z = $('.archi-zone', v); if (!z || !S.archiTaille) return;
  const { W, H } = S.archiTaille, zw = z.clientWidth || 800, zh = z.clientHeight || 600;
  const k = Math.max(0.35, Math.min(1, (zw - 24) / W, zw < 600 ? 1 : (zh - 48) / H));
  S.archiCam = { x: Math.round((zw - W * k) / 2), y: zw < 600 ? 12 : 20, z: k };
  carteCamera(v);
}
function brancherCarte(v, F, sauverF) {
  const zone = $('.archi-zone', v);
  let g = null; const pts = new Map();
  // Redessine pendant un glisser : on repose les nœuds touchés et on refait les liens.
  const redessiner = ids => {
    const V = S.carteVue, m = $('.archi-monde', v);
    for (const n of V.noeuds) if (!ids || n.chaine.some(c => ids.has(c))) { V.poser(n); const el = m.querySelector(`[data-id="${CSS.escape(n.id)}"]`); if (el) { el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; } }
    const svg = m.querySelector('.archi-liens'); svg.innerHTML = V.svgLiens(); svg.setAttribute('width', V.xMax()); svg.setAttribute('height', V.yMax());
  };
  zone.onmousedown = e => e.preventDefault();   // pas de sélection de texte : les blocs se déplacent, ils ne se sélectionnent pas
  zone.onpointerdown = e => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size > 1) { g = null; return; }
    const el = e.target.closest('[data-id]'), n = el && S.carteVue.parN[el.dataset.id];
    const dep = carteDep();
    g = { x: e.clientX, y: e.clientY, cx: S.archiCam.x, cy: S.archiCam.y, bouge: false, el, audit: e.target.closest('[data-audit]')?.dataset.audit || null, n: n?.drag ? n : null, base: n?.drag ? [...(dep[n.drag] || [0, 0])] : null };
  };
  zone.onpointermove = e => {
    if (pts.size === 2 && pts.has(e.pointerId)) { // pincer pour zoomer (téléphone)
      const [a, b] = [...pts.values()], d0 = Math.hypot(a.x - b.x, a.y - b.y); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); const [c, d] = [...pts.values()], d1 = Math.hypot(c.x - d.x, c.y - d.y);
      if (d0 > 0) zoomer((c.x + d.x) / 2, (c.y + d.y) / 2, d1 / d0); return;
    }
    if (!g) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.bouge && Math.abs(dx) + Math.abs(dy) > 4) { g.bouge = true; zone.setPointerCapture?.(e.pointerId); zone.classList.add('glisse'); if (g.n) { S.carteGlisse = true; g.el?.classList.add('tenu'); } }
    if (!g.bouge) return;
    if (g.n) { const dep = carteDep(); dep[g.n.drag] = [g.base[0] + dx / S.archiCam.z, g.base[1] + dy / S.archiCam.z]; redessiner(new Set([g.n.drag])); }
    else { S.archiCam.x = g.cx + dx; S.archiCam.y = g.cy + dy; carteCamera(v); }
  };
  const fin = e => {
    pts.delete(e.pointerId); zone.classList.remove('glisse');
    const x = g; g = null; if (!x) return;
    x.el?.classList.remove('tenu');
    if (x.bouge && x.n) {
      S.carteGlisse = false; LS.set('archiDep', carteDep());
      if (!LS.get('archiOrdre', null)) LS.set('archiOrdre', S.carteOrdreCourant || []);
      const ro = $('[data-reordonner]', v); if (ro) ro.hidden = false;
      if (S.carteApres) { S.carteApres = false; carteBientot(); }
      return;
    }
    // Bouton « Lancer un audit » d'un rôle permanent : un simple clic suffit.
    if (!x.bouge && x.audit) return lancerAuditRole(x.audit);
    if (x.bouge || !x.el?.dataset.ouvre) return;
    // Double-clic / double-tap sur un bloc : ouvre sa conversation. Un simple clic ne fait rien.
    const maintenant = Date.now(), dernier = S.carteTap;
    S.carteTap = { id: x.el.dataset.id, t: maintenant };
    if (!dernier || dernier.id !== x.el.dataset.id || maintenant - dernier.t > 400) return;
    S.carteTap = null;
    const [pid, tid, type] = x.el.dataset.ouvre.split('|');
    if (type === 'tache' && !tid) return go({ pid, tab: 'taches' });
    go({ pid, tid: tid || null });
  };
  zone.onpointerup = fin; zone.onpointercancel = e => { pts.delete(e.pointerId); g = null; S.carteGlisse = false; zone.classList.remove('glisse'); };
  zone.ondblclick = e => e.preventDefault();
  const zoomer = (cx, cy, f) => { const r = zone.getBoundingClientRect(), mx = cx - r.left, my = cy - r.top, c = S.archiCam; const z2 = Math.min(2, Math.max(0.3, c.z * f)); c.x = mx - (mx - c.x) * z2 / c.z; c.y = my - (my - c.y) * z2 / c.z; c.z = z2; carteCamera(v); };
  zone.onwheel = e => { e.preventDefault(); zoomer(e.clientX, e.clientY, e.deltaY < 0 ? 1.1 : 1 / 1.1); };
  $$('[data-af]', v).forEach(c => c[c.tagName === 'BUTTON' ? 'onclick' : 'onchange'] = () => {
    const k = c.dataset.af;
    if (k === 'essentiel' || k === 'tout') F.tout = k === 'tout';
    else if (k === 'actifs' || k === 'flux') F[k] = c.checked;
    else if (k === 'projet') F.projet = c.value;
    if (k !== 'flux') S.archiCam = null;
    sauverF(); renderCarte(v, { local: true });
  });
  $('[data-recentrer]', v).onclick = () => { S.archiCam = null; carteAjuster(v); };
  $('[data-reordonner]', v).onclick = () => { S.archiDep = {}; LS.set('archiDep', {}); LS.set('archiOrdre', null); S.archiCam = null; renderCarte(v, { local: true }); };
}

// ---------- Raccourcis clavier ----------
const K = s => s.split('+').map(x => `<kbd>${x}</kbd>`).join('+');
const SHORTCUTS = [
  [K('Ctrl+K'), 'Approuver la demande d\'accord en tête (2 fois ; jamais une suppression) · sinon palette'],
  [K('Ctrl+Maj+K'), 'Aller à un projet, une action, chercher dans l\'archive'],
  [K('Alt+J'), 'Sauter au prochain agent qui attend ta réponse'],
  [K('Alt+M'), 'Agents en cours : tous les agents qui travaillent pour toi'],
  [K('Ctrl+Espace'), 'Dicter ; puis Entrée pour envoyer directement'],
  [K('Ctrl+J'), 'Revenir à Jacquard, depuis n\'importe où'],
  [K('Alt+↑'), 'Monter d\'un niveau'],
  [K('Alt+↓'), 'Descendre dans le premier sous-projet'],
  [K('Alt+←') + ' ' + K('Alt+→'), 'Projet voisin'],
  [K('Ctrl+N'), 'Nouveau fil · ' + K('Ctrl+Maj+N') + ' nouveau projet'],
  [K('Ctrl+T'), 'Basculer Message / Tâche (vérifiée et relancée)'],
  [K('Maj+Tab'), 'Jacquard : changer de mode (Auto, Lecture seule)'],
  [K('Ctrl+M'), 'Choisir le modèle'],
  [K('Ctrl+1') + '…' + K('5'), 'Onglets du projet'],
  [K('Ctrl+.'), 'Panneau de droite · ' + K('Ctrl+B') + ' barre latérale'],
  [K('Ctrl+I'), 'Incognito'],
  [K('Ctrl+Entrée'), 'Pendant une réponse : envoyer « après la fin » (Entrée : orienter, lu au prochain outil)'],
  [K('Échap'), 'Arrêter la réponse (tes messages en attente reviennent dans la saisie) ou la dictée'],
  [K('Ctrl+Alt+D'), 'Dicter depuis n\'importe où (appli de bureau)'],
];
function moveProject(dir) {
  const pr = S.proj; if (!pr) return;
  if (dir === 'up') { const p = pr.chemin.at(-2); if (p) go({ pid: p.id }); return; }
  if (dir === 'down') { const k = pr.enfants[0]; if (k) go({ pid: k.id }); else toast('Pas de sous-projet ici'); return; }
  const sibs = pr.chemin.length > 1 ? S.projects.filter(p => p.parent_id === pr.project.parent_id) : [];
  if (sibs.length < 2) return;
  const i = sibs.findIndex(p => p.id === pr.project.id);
  go({ pid: sibs[(i + (dir === 'right' ? 1 : -1) + sibs.length) % sibs.length].id });
}
document.addEventListener('keydown', e => {
  if (S.popKeys && !$('#popover').hidden) return S.popKeys(e);
  // Maj+Tab : passer d'un mode de Jacquard à l'autre (Auto ↔ Lecture seule), comme dans Claude Code.
  if (e.key === 'Tab' && e.shiftKey && !e.ctrlKey && estPatron() && document.activeElement === $('#input')) { e.preventDefault(); changerMode(); return; }
  // Ctrl+J « revenir à Jacquard, depuis n'importe où » (retours du 27/11, point 15) : marche aussi quand une fenêtre est
  // ouverte (Contexte, Réglages…) ; avant, la fenêtre avalait le raccourci et on restait sur Contexte.
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j' && !$('#login')) {
    e.preventDefault();
    if (!$('#modal').hidden) closeModal({ nav: true });
    if (S.special || S.pid !== ROOT_PID || S.tab !== 'conv' || (S.thread && S.thread.id !== S.proj?.coordinateur?.id)) go({ pid: ROOT_PID });
    return;
  }
  if (!$('#modal').hidden) { if (e.key === 'Escape' && !$('#login')) closeModal(); return; }
  const ctrl = e.ctrlKey || e.metaKey;
  if (REC.mr) {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (REC.enterT) { clearTimeout(REC.enterT); REC.enterT = null; return stopRec({ send: true }); }
      REC.enterT = setTimeout(() => { REC.enterT = null; stopRec({ send: false }); }, 350);
      return;
    }
    // Échap referme d'abord une fenêtre ouverte depuis la barre (usage, niveau, micro…) ; la dictée continue.
    if (e.key === 'Escape' && !$('#popover').hidden) { e.preventDefault(); return closePop(); }
    if (e.key === 'Escape') { e.preventDefault(); return stopRec({ cancel: true }); }
  }
  if (ctrl && e.code === 'Space') { e.preventDefault(); return toggleRec(); }
  if (ctrl && e.key.toLowerCase() === 'k') { e.preventDefault(); return palette(); }
  if (ctrl && e.key.toLowerCase() === 'j') { e.preventDefault(); return go({ pid: ROOT_PID }); }
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); return newProject(); }
  if (ctrl && e.key.toLowerCase() === 'n') { e.preventDefault(); return newThread(); }
  if (ctrl && e.key.toLowerCase() === 't') { e.preventDefault(); S.mode = S.mode === 'task' ? 'msg' : 'task'; renderComposer(); return $('#input').focus(); }
  if (ctrl && e.key.toLowerCase() === 'm') { e.preventDefault(); return pickModel(); }
  if (ctrl && e.key.toLowerCase() === 'i') { e.preventDefault(); return toggleIncognito(); }
  if (ctrl && e.key === '.') { e.preventDefault(); basculerDroit(); return; }
  if (ctrl && e.key.toLowerCase() === 'b') { e.preventDefault(); document.body.classList.toggle(RAIL() ? 'side-open' : 'no-side'); return; }
  if (ctrl && /^[1-9]$/.test(e.key) && ongletsVisibles()[+e.key - 1]) { e.preventDefault(); return go({ pid: S.pid, tid: S.thread?.kind === 'coordinateur' ? null : S.thread?.id, tab: ongletsVisibles()[+e.key - 1].id }); }
  if (e.altKey && e.key.startsWith('Arrow')) { e.preventDefault(); return moveProject(e.key.slice(5).toLowerCase()); }
  if (e.key === 'Escape' && !$('#apercu').hidden) { closePreview(); return; }
  if (ctrl && e.shiftKey && e.key.toLowerCase() === 'f' && !$('#apercu').hidden) { e.preventDefault(); document.body.classList.toggle('ap-max'); return; }
  if (e.key === 'Escape' && S.attentePop) { e.preventDefault(); fermerAttente(); [...document.querySelectorAll('.attente-btn')].find(b => b.offsetParent)?.focus(); return; }
  if (e.key === 'Escape') {
    if (S.thread && S.busy.has(S.thread.id)) { e.preventDefault(); api(`/api/threads/${S.thread.id}/stop`, { method: 'POST' }); return; }
    if (document.body.classList.contains('side-open') || document.body.classList.contains('right-open')) document.body.classList.remove('side-open', 'right-open');
  }
  if (e.key === '/' && document.activeElement === document.body) { e.preventDefault(); $('#input').focus(); }
});

// ---------- Clics (délégation) ----------
document.addEventListener('click', async e => {
  if (!$('#popover').hidden && !e.target.closest('#popover') && !e.target.closest('.chip')) closePop();
  if (e.target === $('#modal') && !$('#login')) return closeModal();
  if (document.body.classList.contains('ap-on') && e.target === document.body) return closePreview();
  const rh = e.target.closest('[data-retour-hash]');
  if (rh) { e.preventDefault(); location.hash = rh.dataset.retourHash; return; }
  const lf = e.target.closest('#view [data-fichier], #ap [data-fichier]');
  // Fichier cité dans une réponse (02/12) : ouvert dans l'aperçu À CÔTÉ du chat, comme chez Claude ; l'explorateur
  // seulement s'il n'est pas lisible dans le projet (chemin hors projet, dossier).
  // Le dossier gris d'un fichier cité : « où est-il ? » (explorateur Jacquard ou Windows, appli du PC), 04/12.
  if (lf && e.target.closest('.fc-dos')) { e.preventDefault(); e.stopPropagation(); const rel = lf.dataset.fichier.replace(/^\.\//, ''); ouvrirMenuAvec(entreesOu({ chemin: rel, pid: S.pid, apercu: () => ouvrirFichierCite(rel) }), e.target.closest('.fc-dos')); return; }
  if (lf) { e.preventDefault(); ouvrirFichierCite(lf.dataset.fichier.replace(/^\.\//, '')); return; }
  const lx = e.target.closest('[data-chemin-x]');
  if (lx) { e.preventDefault(); ouvrirCheminFichiers(lx.dataset.cheminX); return; }
  const lt = e.target.closest('#view [data-tache]');
  if (lt) { e.preventDefault(); return go({ pid: S.pid, tab: 'taches' }); }
  const lm = e.target.closest('#view [data-mail]');
  if (lm) { e.preventDefault(); const i = $('#input'); i.value = `Prépare un brouillon de mail pour ${lm.dataset.mail} : `; grow(); i.focus(); return; }
  const chDeja = e.target.closest('.choix.repondue[data-deja-rep]');
  if (chDeja) { toast(chDeja.dataset.dejaRep, 'warn'); return; }
  const ch = e.target.closest('[data-choix]');
  if (ch) {
    const [id, i] = ch.dataset.choix.split('|');
    const carte = ch.closest('.choix, .dq, .aq');
    carte?.querySelectorAll('[data-choix], .choix-f input, .choix-f button').forEach(x => { x.disabled = true; });
    try {
      await api(`/api/messages/${id}/choix`, { method: 'POST', body: { option: Number(i) } });
      toast('Réponse envoyée à Jacquard');
      if (S.thread) { await loadThread(S.thread.id); redrawConv(); }
      loadDemandes();
    } catch (err) {
      if (err.status === 409 || err.data?.deja_repondu) {
        toast(err.message, 'warn');
        griserCarteRepondue(ch, err.message, err.data?.option_choisie || '');
        loadDemandes();
      } else {
        carte?.querySelectorAll('[data-choix], .choix-f input, .choix-f button').forEach(x => { x.disabled = false; });
        toast(err.message, 'bad');
      }
    }
    return;
  }
  const ap = e.target.closest('[data-apprendre]');
  if (ap) { ap.disabled = true; toast('Je rédige une skill à partir de cette réponse…'); try { const r = await api(`/api/messages/${ap.dataset.apprendre}/apprendre`, { method: 'POST' }); if (r.cree) { toast(`Skill « ${r.nom} » créé, il sert dès le prochain tour`); projectSettings('skills'); } else { S.propositionSkill = r.proposition; projectSettings('skills'); } } catch (err) { toast(err.message, 'bad'); ap.disabled = false; } return; }
  const an = e.target.closest('[data-annuler]');
  if (an) { e.preventDefault(); if (!await confirmer(an.dataset.depuis ? 'Revenir avant cette étape ? Elle et les étapes suivantes de cette réponse sont défaites (les fichiers créés sont mis de côté, rien n’est effacé).' : 'Remettre les fichiers comme avant cette réponse ? Les fichiers qu’elle a créés sont mis de côté (renommés), rien n’est effacé.')) return; try { const r = await api(`/api/messages/${an.dataset.annuler}/annuler`, { method: 'POST', body: an.dataset.depuis ? { depuis: an.dataset.depuis } : {} }); toast(`${r.faits.length} fichier(s) remis comme avant`); } catch (err) { toast(err.message, 'bad'); } return; }
  // « Relancer » sur une ligne en échec de la vue Agents en cours (audit du 30/11) : refait la dernière demande du fil.
  const rl = e.target.closest('[data-ag-relancer]');
  if (rl) { e.preventDefault(); e.stopPropagation(); rl.disabled = true; try { await api(`/api/threads/${rl.dataset.agRelancer}/relancer`, { method: 'POST', body: {} }); toast('Fil relancé'); loadOrch(0); } catch (err) { toast(err.message, 'bad'); rl.disabled = false; } return; }
  const dg = e.target.closest('#view [data-thread-go], #view [data-tab-go]');
  if (dg) { if (dg.dataset.threadGo) { const [pid, tid] = dg.dataset.threadGo.split(':'); return go({ pid: pid || S.pid, tid }); } return go({ pid: S.pid, tab: dg.dataset.tabGo }); }
  const pjv = e.target.closest('[data-preview-pj]');
  if (pjv) { const [pid, rel] = pjv.dataset.previewPj.split('|'); return openPreview(pid, rel); }
  const adr = e.target.closest('[data-envoi-adr]');
  if (adr) { const [id, dicte, vraie] = adr.dataset.envoiAdr.split('|'); const x = document.querySelector(`.envoi[data-envoi-id="${id}"] [data-f="destinataires"]`); if (x) { x.value = x.value.split(dicte).join(vraie); x.dataset.sale = 1; toast(`Destinataire corrigé : ${vraie}`); } return; }
  const ev_ = e.target.closest('[data-envoi]');
  if (ev_) {
    const [id, decision, arg] = ev_.dataset.envoi.split(':');
    const en = (S.envois || []).find(x => String(x.id) === id);
    const carte = ev_.closest('.envoi');
    // Ce qui est affiché dans la carte (L’utilisateur a pu le modifier) est enregistré avant d'agir.
    const lu = () => { const o = {}; $$('[data-f]', carte).forEach(x => o[x.dataset.f] = x.value); return o; };
    const enregistrer = async (extra = {}) => { const o = { ...lu(), ...extra }; const change = Object.keys(o).some(k => (k === 'pieces_jointes' ? JSON.stringify(o[k]) !== (en.pieces_jointes || '[]') : String(o[k] ?? '') !== String(en[k] ?? (k === 'compte' ? (S.mail?.comptes?.[0]?.compte || '') : '')))); let r = null; if (change) r = await api(`/api/envois/${id}`, { method: 'POST', body: { decision: 'modifier', ...o } }); $$('[data-f]', carte).forEach(x => delete x.dataset.sale); return r?.envoi || null; };
    if (decision === 'pj-retirer') { let l = []; try { l = JSON.parse(en.pieces_jointes || '[]'); } catch {} l.splice(Number(arg), 1); try { await enregistrer({ pieces_jointes: l }); } catch (err) { toast(err.message, 'bad'); } return loadEnvois(); }
    if (decision === 'brouillon' && !await confirmer('Mettre ce message dans tes brouillons Gmail ? Il ne sera PAS envoyé.', { ok: 'Mettre en brouillon' })) return;
    ev_.disabled = true;
    try {
      const apres = decision !== 'refuse' ? await enregistrer() : null;
      if (decision === 'envoyer' && !await relireMail(apres || en)) { ev_.disabled = false; return; }
      if (decision === 'copie') { try { await navigator.clipboard.writeText(lu().texte ?? en.texte); } catch {} }
      // Empreinte du contenu affiché (message + pièces jointes) : si quelque chose a changé depuis, le serveur n'envoie rien.
      const r = await api(`/api/envois/${id}`, { method: 'POST', body: { decision, ...(decision === 'envoyer' ? { relu: true } : {}), empreinte: (apres || en)?.empreinte || null } });
      toast(decision === 'envoyer' ? `Mail envoyé (${r.resultat})` : decision === 'brouillon' ? 'Brouillon créé dans ton Gmail (non envoyé)' : decision === 'copie' ? 'Texte copié' : 'Message décliné');
    } catch (err) { toast(err.message, 'bad'); ev_.disabled = false; }
    return loadEnvois();
  }
  const ffb = e.target.closest('[data-fils-filtre]');
  if (ffb) { e.preventDefault(); e.stopPropagation(); LS.set('fils-filtre', ffb.dataset.filsFiltre); renderSide(); return; }
  const fp = e.target.closest('[data-fil-plier]');
  if (fp) { e.preventDefault(); e.stopPropagation(); const l = new Set(LS.get('fils-replies', [])); const id = fp.dataset.filPlier; if (l.has(id)) l.delete(id); else l.add(id); LS.set('fils-replies', [...l].slice(-200)); renderSide(); return; }
  const ar = e.target.closest('[data-archiver]');
  if (ar) { e.stopPropagation(); if (!await confirmer('Archiver ce fil ? Il disparaît de la liste, mais rien n’est supprimé (il reste dans l’archive et la recherche).')) return; await api(`/api/threads/${ar.dataset.archiver}`, { method: 'PATCH', body: { archive: 1 } }); toast('Fil archivé'); if (S.thread?.id === ar.dataset.archiver) go({ pid: S.pid }); else refreshProject(); return; }
  const pv = e.target.closest('[data-preview]');
  if (pv) return openPreview(pv.dataset.previewPid || S.pid, pv.dataset.preview);
  // Message en attente (R15) : « modifier » le reprend dans la zone de saisie, « annuler » le retire, par son id.
  // Déjà lu par Jacquard entre-temps (409) : trop tard, on le dit.
  const attEnvoi = e.target.closest('[data-attente-envoyer]');
  if (attEnvoi && S.thread) {
    const tid = S.thread.id, id = Number(attEnvoi.dataset.attenteEnvoyer);
    attEnvoi.disabled = true;
    try {
      const r = await api(`/api/threads/${tid}/messages`, { method: 'POST', body: { attente_id: id } });
      if (r.mode === 'file') toast('Ce tour ne peut pas recevoir le message pour l’instant. Il reste en attente.', 'warn');
    } catch (err) {
      toast(err.message, 'warn');
    } finally {
      attEnvoi.disabled = false;
    }
    return;
  }
  const attMod = e.target.closest('[data-attente-mod]'), attDel = e.target.closest('[data-attente-del]');
  if (attMod || attDel) {
    e.preventDefault();
    if (S.thread) {
      const tid = S.thread.id, id = Number((attMod || attDel).dataset[attMod ? 'attenteMod' : 'attenteDel']);
      try {
        const r = await api(`/api/threads/${tid}/vider-attente`, { method: 'POST', body: { id } });
        S.attente[tid] = (S.attente[tid] || []).filter(x => x.id !== id); redrawConv();
        if (attMod) { const txt = r.texte || ''; const inp = $('#input'); inp.value = inp.value.trim() ? inp.value + '\n' + txt : txt; grow(); noterBrouillon(); inp.focus(); }
      } catch (err) { toast(err.status === 409 ? 'Trop tard : Jacquard a déjà lu ce message' : err.message, 'warn'); }
    }
    return;
  }
  const b = e.target.closest('[data-go],[data-thread],[data-tab],[data-act],[data-rt],[data-task-run],[data-task-set],[data-goto-thread],[data-mode],[data-nav]');
  if (!b) return;
  const d = b.dataset;
  if (!$('#modal').hidden && b.closest('#modal') && (d.go || d.thread || d.gotoThread || d.nav)) closeModal({ nav: true });
  if (d.nav) { location.hash = '#/' + (d.nav === 'manager' ? 'agents' : d.nav); return; }
  if (d.go) return go({ pid: d.go });
  if (d.thread) return go({ pid: S.pid, tid: d.thread });
  if (d.gotoThread) { const [p, t] = d.gotoThread.split(':'); return go({ pid: p, tid: t }); }
  if (d.tab) return go({ pid: S.pid, tid: S.thread?.kind === 'coordinateur' ? null : S.thread?.id, tab: d.tab });
  if (d.rt) { S.rightTab = d.rt; LS.set('rightTab', d.rt); if (d.rt === 'activite') loadActivity(); if (d.rt === 'attente') loadTasksAll(); return renderRight(); }
  if (d.mode) { S.mode = d.mode; renderComposer(); return $('#input').focus(); }
  if (d.taskRun) { await api(`/api/tasks/${d.taskRun}/lancer`, { method: 'POST', body: { sel: S.sel } }); return toast(`Tâche #${d.taskRun} relancée`); }
  if (d.taskSet) { const [id, etat] = d.taskSet.split(':'); await api(`/api/tasks/${id}`, { method: 'PATCH', body: { etat } }); return toast(etat === 'fait' ? `Tâche #${id} validée` : `Tâche #${id} annulée`); }
  switch (d.act) {
    case 'palette': return palette();
    case 'new-thread': return newThread();
    case 'ouvrir-bot': return ouvrirBot();
    case 'new-project': return newProject();
    case 'settings': return openReglages();
    case 'vider-attente': e.preventDefault(); if (S.thread) S.attenteAnnulee = S.thread.id; if (S.thread) api(`/api/threads/${S.thread.id}/vider-attente`, { method: 'POST' }); return;
    case 'reglages-projet': return projectSettings('general');
    case 'compte': return menuCompte(b);
    case 'toggle-right': basculerDroit(); return;
    case 'ouvrir-rail': // bouton ☰ du rail d'icônes (761-1199 px)
    case 'toggle-side': { const o = document.body.classList.toggle('side-open'); if (o && TEL()) history.pushState({ tiroir: 1 }, ''); return; }
  }
});
$('.kbd-hint').onclick = () => openReglages('raccourcis');
$('#pick-model').onclick = () => pickModel();
$('#pick-level').onclick = pickLevel;
$('#incognito').onclick = toggleIncognito;
$('#mic').onclick = toggleRec;
$('#mains-libres').onclick = basculerMainsLibres;
chargerBot().then(() => { try { renderSide(); majBoutonMainsLibres(); } catch {} });
installerMicro({ toast, popover, closePop, esc, ic }); // choix du micro : flèche ▾, clic droit, Réglages › Dictée
$('#stop').onclick = () => S.thread && api(`/api/threads/${S.thread.id}/stop`, { method: 'POST' });
// La zone de saisie change de hauteur (une ligne de plus ou de moins) : la vue du fil rétrécit ou grandit d'autant. On la
// recale TOUT DE SUITE (collée en bas, ou message lu à sa place), sans attendre l'observateur de taille : sinon une image
// pouvait s'afficher décalée de la hauteur d'une ligne (test-defilement, téléphone, jusqu'à 24 px).
const grow = () => {
  const t = $('#input'); if (!t.offsetParent) { t.style.height = ''; return; }
  const avant = t.style.height;
  t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 260) + 'px';
  if (t.style.height !== avant) { const v = $('#view'); if (convActive(v)) placer(v); }
};
$('#input').oninput = () => {
  grow();
  const vide = !$('#input').value;
  if (S.sugg?.vue && !vide) { S.sugg = { ...S.sugg, vue: false, retenue: true }; suggAfficher(true); }
  else if (vide && S.sugg?.retenue && !S.sugg.masque && S.sugg.tid === S.thread?.id) { S.sugg = { ...S.sugg, vue: true }; suggAfficher(true); }
};
brancherCommandes($('#input'), { grow });
$('#input').onkeydown = e => {
  if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && S.sugg?.vue && !$('#input').value && suggAccepter()) { e.preventDefault(); return; }
  if (e.key === 'Escape' && S.sugg?.vue && !$('#input').value) { e.preventDefault(); e.stopPropagation(); S.sugg = { ...S.sugg, vue: false, masque: S.sugg.texte }; suggAfficher(true); return; }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    // Pendant une réponse : Entrée = « Orienter », Ctrl+Entrée = « Après la fin » (comme Codex).
    S.envoiApres = !!(e.ctrlKey || e.metaKey);
    if (S.dicte) {
      const now = Date.now();
      if (now - (S.lastEnter || 0) < 600) { S.dicte = false; S.lastEnter = 0; $('#composer').requestSubmit(); }
      else { S.lastEnter = now; toast('Texte dicté : appuie encore sur Entrée pour envoyer'); }
      return;
    }
    $('#composer').requestSubmit();
  }
};
$('#composer').onsubmit = e => {
  e.preventDefault();
  // Seul « Envoyer » (ou Entrée) envoie : un autre bouton de la barre qui soumettrait le formulaire (bouton sans
  // type="button") n'envoie rien et ne coupe pas la dictée.
  if (e.submitter && e.submitter !== $('#send')) return;
  // Pendant la dictée, Envoyer arrête l'enregistrement et envoie dès que le texte est transcrit (comme Claude Code).
  if (REC.mr) { stopRec({ send: true }); return; }
  S.dicte = false;
  const v = $('#input').value, apres = !!S.envoiApres; S.envoiApres = false;
  S.sugg = null; $('#input').value = ''; grow(); noterBrouillon();
  send(v, null, { apres });
};
// Appli de bureau : raccourci global de dictée.
window.jacquardDesktop?.onDictee?.(() => { $('#input').focus(); startRec(); });
// Mise à jour de l'appli PC (03/12, electron/maj-appli.cjs) : un avis discret, une fois par version.
{ const avisMaj = e => { if (e?.statut !== 'prete' || !e.version_dispo || sessionStorage.getItem('maj-appli-avis') === e.version_dispo) return; sessionStorage.setItem('maj-appli-avis', e.version_dispo); toast(`Mise à jour de l'appli prête (${e.version_dispo}) : appliquée à la prochaine ouverture`); };
  window.jacquardDesktop?.onMajAppli?.(avisMaj); window.jacquardDesktop?.etatMajAppli?.().then(avisMaj).catch(() => {}); }


// ---------- Fenêtre « Réglages du projet » (comme les Project settings de Claude) ----------
const REG_SECTIONS = [
  { id: 'general', nom: 'Général', ic: 'settings' },
  { id: 'memoire', nom: 'Mémoire', ic: 'brain' },
  { id: 'connecteurs', nom: 'Connecteurs', ic: 'plug' },
  { id: 'messagerie', nom: 'Messagerie', ic: 'mail' },
  { id: 'autorisations', nom: 'Autorisations', ic: 'shield' },
  { id: 'journal-garde', nom: 'Journal du garde', ic: 'shield' },
  { id: 'pc', nom: 'Appareils', ic: 'cpu' },
  { id: 'skills', nom: 'Skills', ic: 'brain' },
  { id: 'bibliotheque', nom: 'Bibliothèque', ic: 'brain' },
  { id: 'evolution', nom: 'Évolution', ic: 'wrench' },
  { id: 'usage', nom: 'Usage', ic: 'chart' },
  { id: 'avance', nom: 'Avancé', ic: 'wrench' },
];
function modelOptions(cur) {
  const opts = ['<option value="">Auto (règles de Jacquard)</option>'];
  for (const p of S.providers) for (const m of [...new Set([...(p.models || []), p.modele_defaut].filter(Boolean))].concat((p.models || []).length || p.modele_defaut ? [] : [''])) {
    const v = `${p.id}:${m}`;
    opts.push(`<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(provName(p.id))}${m ? ' · ' + esc(m) : ''}${p.ok ? '' : ' (indisponible)'}</option>`);
  }
  return opts.join('');
}
async function projectSettings(section = 'general', opts = {}) {
  const pid = S.pid;
  const proj = (await api(`/api/projects/${encodeURIComponent(pid)}`)).project;
  $('#modal').innerHTML = `<div class="dialog reglages"><div class="reg-h">Réglages du projet · ${esc(proj.name)}<span class="grow"></span><button class="icon-btn" id="reg-x" title="Fermer (Échap)">${ic('x')}</button></div>
    <div class="reg-c"><nav class="reg-menu">${REG_SECTIONS.map(x => `<button data-sec="${x.id}" class="${x.id === section ? 'on' : ''}">${ic(x.ic)}<span>${x.nom}</span></button>`).join('')}</nav><div class="reg-b" id="reg-b"></div></div></div>`;
  $('#modal').hidden = false;
  $('#reg-x').onclick = closeModal;
  $$('.reg-menu [data-sec]').forEach(b => b.onclick = () => { $$('.reg-menu button').forEach(x => x.classList.toggle('on', x === b)); regSection(b.dataset.sec, proj, opts); });
  regSection(section, proj, opts);
}
async function saveProj(pid, body) {
  try { await api(`/api/projects/${encodeURIComponent(pid)}`, { method: 'PATCH', body }); toast('Enregistré'); refreshProject(); refreshProjects(); }
  catch (e) { toast(e.message, 'bad'); }
}
async function regSection(sec, proj, opts) {
  const el = $('#reg-b'); const pid = proj.id;
  if (sec === 'messagerie') return regMessagerie(el);
  if (sec === 'autorisations') return regAutorisations(el);
  if (sec === 'journal-garde') return regJournalGarde(el);
  if (sec === 'pc') return regPC(el);
  if (sec === 'skills') return regSkills(el, proj);
  if (sec === 'bibliotheque') return regBibliotheque(el, proj);
  if (sec === 'evolution') return regEvolution(el, proj);
  if (sec === 'general') {
    el.innerHTML = `<h3>Général</h3>
      <div class="reg-row"><span class="lbl">Nom</span><input type="text" id="rg-nom" value="${esc(proj.name)}"></div>
      ${proj.parent_id && proj.id !== 'jacquard-next' ? choixCouleurHtml(proj.id) : ''}
      <div class="field" style="margin-top:12px">Sur quoi porte ce projet ? (but)<textarea id="rg-but" style="min-height:90px">${esc(proj.but || '')}</textarea></div>
      <h4>Modèles</h4>
      <div class="reg-row"><span><span class="lbl">${proj.parent_id ? 'Pilote' : 'Jacquard'}</span><div class="sub">Le chef du projet, dans son fil principal</div></span><select id="rg-mp">${modelOptions(proj.modele_pilote || '')}</select></div>
      <div class="reg-row"><span><span class="lbl">Fils</span><div class="sub">Les autres conversations du projet</div></span><select id="rg-mf">${modelOptions(proj.modele_fils || '')}</select></div>
      <h4>Fonctionnement</h4>
      ${proj.parent_id ? `<div class="reg-row"><span class="lbl">Architecture</span><select id="rg-arch">${Object.entries(S.regles.architectures || {}).map(([k, a]) => `<option value="${k}" ${proj.architecture === k ? 'selected' : ''}>${esc(a.nom)}</option>`).join('')}</select></div>` : ''}
      <div class="reg-row"><span><span class="lbl">Niveau de sécurité par défaut</span><div class="sub">${esc(S.regles.niveaux?.[proj.niveau]?.description || '')}</div></span><select id="rg-niv">${Object.entries(S.regles.niveaux || {}).map(([k, x]) => `<option value="${k}" ${proj.niveau === k ? 'selected' : ''}>${esc(x.nom)}</option>`).join('')}</select></div>
      <div class="reg-row"><span><span class="lbl">Projet sensible</span><div class="sub">Modèles locaux uniquement : les données ne quittent jamais le PC</div></span><label class="switch"><input type="checkbox" id="rg-sens" ${proj.sensible ? 'checked' : ''}><span></span></label></div>
      <div style="margin-top:16px"><button class="btn primary" id="rg-save">Enregistrer</button></div>`;
    $('#rg-save').onclick = () => saveProj(pid, { name: $('#rg-nom').value, but: $('#rg-but').value, modele_pilote: $('#rg-mp').value || null, modele_fils: $('#rg-mf').value || null, niveau: $('#rg-niv').value, sensible: $('#rg-sens').checked, ...($('#rg-arch') ? { architecture: $('#rg-arch').value } : {}) });
  } else if (sec === 'memoire') {
    const d = await api(`/api/projects/${encodeURIComponent(pid)}`);
    el.innerHTML = `<h3>Mémoire du projet</h3><p class="muted" style="margin-top:-6px">CONTEXTE.md est lu par chaque agent du projet à chaque message : but, contexte, règles. Le journal garde tout ce qui s'est passé.</p>
      <textarea class="editor" id="rg-ctx" style="min-height:320px">${esc(d.contexte)}</textarea>
      <div style="margin:10px 0 18px"><button class="btn primary" id="rg-ctx-save">Enregistrer le contexte</button></div>
      <h4>Journal</h4><div class="journal" style="max-height:240px;overflow:auto">${esc(d.journal || '(vide)')}</div>`;
    $('#rg-ctx-save').onclick = async () => { await api(`/api/projects/${encodeURIComponent(pid)}/contexte`, { method: 'PUT', body: { texte: $('#rg-ctx').value } }); toast('Contexte enregistré'); };
  } else if (sec === 'connecteurs') {
    // Connecteurs actifs pour CE projet (interrupteurs). Un connecteur donné à « Tous les projets » (racine) est hérité.
    let on = []; try { on = JSON.parse(proj.connecteurs || '[]'); } catch {}
    const racine = S.projects.find(x => x.id === ROOT_PID), herites = pid === ROOT_PID || !racine ? [] : cxProj(racine);
    S.mail = await api('/api/mail').catch(() => S.mail || null);
    el.innerHTML = `<h3>Connecteurs</h3><p class="muted" style="margin-top:-6px">Ce que les agents de ce projet peuvent utiliser. Lecture toujours ; brouillons en Édition ; clics du navigateur en Exécution ; jamais d'envoi ni de suppression. Comptes et droits : Réglages › Connecteurs.</p>
      ${Object.entries(S.regles.connecteurs || {}).map(([k, c]) => { const e = cxEtat(k, c, S.mail), h = herites.includes(k);
        if (CX_GOOGLE.includes(k) && !proj.sensible && cxPartout(proj)) { const offP = cxOffHerite(proj).has(k) && !cxOff(proj).includes(k); return `<div class="reg-row"><span><span class="lbl">${esc(c.nom)}</span> <i class="cx-etat ${e.k}">${esc(e.t)}</i><div class="sub">${esc((CX_INFOS[k]?.d) || '')}<br><b>Disponible partout</b> (${esc(cxComptesDroit(k, S.mail))})${offP ? ' · désactivé par un projet parent' : ''}</div></span><label class="check" style="margin:0"><input type="checkbox" class="rg-conn-off" value="${k}" ${cxOff(proj).includes(k) ? 'checked' : ''} ${offP ? 'disabled' : ''}> Désactiver sur ce projet</label></div>`; }
        return `<div class="reg-row"><span><span class="lbl">${esc(c.nom)}</span> <i class="cx-etat ${e.k}">${esc(e.t)}</i><div class="sub">${esc((CX_INFOS[k]?.d) || `${c.lecture} outil(s) de lecture${c.brouillon ? ` · ${c.brouillon} de brouillon` : ''}`)}${h ? '<br><b>Actif pour tous les projets</b> (réglé sur Jacquard)' : ''}</div></span><label class="switch"><input type="checkbox" class="rg-conn" value="${k}" ${on.includes(k) || h ? 'checked' : ''} ${h ? 'data-herite="1"' : ''} ${proj.sensible || h ? 'disabled' : ''}><span></span></label></div>`; }).join('')}
      ${proj.sensible ? '<p class="muted">Projet sensible : connecteurs désactivés (modèles locaux uniquement).</p>' : ''}
      <div style="margin-top:16px"><button class="btn primary" id="rg-conn-save">Enregistrer</button></div>`;
    $('#rg-conn-save').onclick = () => saveProj(pid, { connecteurs: $$('.rg-conn').filter(x => x.checked && !x.dataset.herite).map(x => x.value), ...($$('.rg-conn-off').length ? { connecteurs_off: $$('.rg-conn-off').filter(x => x.checked).map(x => x.value) } : {}) });
  } else if (sec === 'usage') {
    const jours = opts.jours || 30;
    const u = await api(`/api/projects/${encodeURIComponent(pid)}/usage?jours=${jours}`).catch(e => ({ erreur: e.message }));
    if (u.erreur) { el.innerHTML = `<p class="muted">${esc(u.erreur)}</p>`; return; }
    const t = u.total;
    const manque = [...new Set([...(t.manque_prix || [])])];
    const tbl = (rows, cols) => `<div class="m-body"><table style="width:100%">${'<tr>' + cols.map(c => `<th style="text-align:left">${c[0]}</th>`).join('') + '</tr>'}${rows.map(r => `<tr ${opts.fil && r.cle === opts.fil ? 'style="background:var(--accent-faint)"' : ''}>${cols.map(c => `<td>${c[1](r)}</td>`).join('')}</tr>`).join('')}</table></div>`;
    const euroCell = r => r.abonnement_eur != null ? eur(r.abonnement_eur) : '—';
    el.innerHTML = `<div style="display:flex;align-items:center;gap:12px;margin-bottom:14px"><h3 style="margin:0">Usage</h3><span class="muted">${esc(proj.name)}${proj.parent_id ? '' : ' et tous ses projets'}</span><span class="grow"></span>
        <span class="seg-p">${[7, 30, 90].map(j => `<button data-j="${j}" class="${j === jours ? 'on' : ''}">${j} j</button>`).join('')}</span></div>
      <div class="kpis">
        <div class="kpi"><div class="l">Coût sur tes abonnements</div><div class="v">${t.abonnement_eur != null ? eur(t.abonnement_eur) : '—'}</div><div class="s">part du quota hebdo consommée × prix</div></div>
        <div class="kpi"><div class="l">Équivalent au tarif API</div><div class="v">${eur(t.api_eur || 0)}</div><div class="s">pour comparer (non payé)</div></div>
        <div class="kpi"><div class="l">Tokens</div><div class="v">${fmtTok(t.entree + t.sortie)}</div><div class="s">entrée ${fmtTok(t.entree)} · sortie ${fmtTok(t.sortie)}</div></div>
        <div class="kpi"><div class="l">Appels</div><div class="v">${t.appels}</div><div class="s">${(t.duree / 60000).toFixed(1)} min de calcul</div></div>
      </div>
      ${manque.length ? `<p class="muted">Coût en euros incomplet : indique le prix mensuel de ${manque.map(provName).join(', ')} ci-dessous.</p>` : ''}
      <h4>Par fil</h4>${tbl(u.par_fil, [['Fil', r => esc(r.titre)], ['Appels', r => r.appels], ['Entrée', r => fmtTok(r.entree)], ['Sortie', r => fmtTok(r.sortie)], ['Part sem. (estimée)', r => pct(partSem(r.cout ?? (r.api_eur != null ? r.api_eur / TAUX_EUR() : null)))], ['Éq. API (indicatif)', r => eur(r.api_eur || 0)]])}
      <h4>Par modèle</h4>${tbl(u.par_modele, [['Modèle', r => `${esc(provName(r.provider))} ${esc(r.model || '')}`], ['Appels', r => r.appels], ['Tokens', r => fmtTok(r.entree + r.sortie)], ['Part sem. (estimée)', r => pct(partSem(r.cout ?? (r.api_eur != null ? r.api_eur / TAUX_EUR() : null)))], ['Éq. API (indicatif)', r => eur(r.api_eur || 0)]])}
      <h4>Par type de travail</h4>${tbl(u.par_type, [['Type', r => ({ chat: 'Conversation', tache: 'Tâche', verification: 'Vérification', redaction: 'Rédaction de contexte' })[r.cle] || esc(r.cle)], ['Appels', r => r.appels], ['Tokens', r => fmtTok(r.entree + r.sortie)], ['Part sem. (estimée)', r => pct(partSem(r.cout ?? (r.api_eur != null ? r.api_eur / TAUX_EUR() : null)))]])}
      <h4>Tes abonnements</h4>
      ${Object.entries(u.abonnements || {}).map(([prov, a]) => `<div class="reg-row"><span><span class="lbl">${esc(provName(prov))}</span><div class="sub">semaine utilisée : ${a.semaine_pct != null ? Math.round(a.semaine_pct) + ' %' : 'pas encore mesurée'}${a.semaine_eur != null ? ' · ' + eur(a.semaine_eur) + ' cette semaine' : ''}</div></span>
        ${MOI?.id === 'proprio' ? `<span style="display:flex;gap:6px;align-items:center"><input type="number" min="0" step="0.01" class="rg-prix" data-prov="${esc(prov)}" value="${a.prix_mensuel_eur ?? ''}" placeholder="prix / mois" style="min-width:120px;width:120px"> €/mois</span>` : ''}</div>`).join('')}
      ${MOI?.id === 'proprio' ? '<div style="margin-top:12px"><button class="btn" id="rg-prix-save">Enregistrer les prix</button></div>' : ''}`;
    $$('[data-j]', el).forEach(b => b.onclick = () => regSection('usage', proj, { ...opts, jours: Number(b.dataset.j) }));
    $('#rg-prix-save')?.addEventListener('click', async () => {
      try { for (const i of $$('.rg-prix')) await api('/api/abonnements', { method: 'POST', body: { provider: i.dataset.prov, prix_mensuel_eur: i.value } }); toast('Prix enregistrés'); regSection('usage', proj, opts); }
      catch (e) { toast(e.message, 'bad'); }
    });
  } else if (sec === 'avance') {
    el.innerHTML = `<h3>Avancé</h3>
      <div class="reg-row"><span><span class="lbl">Dossier du projet</span><div class="sub"><code>${esc((await api(`/api/projects/${encodeURIComponent(pid)}`)).dossier)}</code></div></span></div>
      ${proj.parent_id ? `<h4>Archiver</h4><div class="reg-row"><span><span class="lbl">Archiver le projet</span><div class="sub">Il disparaît de la liste ; ses fichiers et conversations sont gardés.</div></span><button class="btn" id="rg-arch-btn">Archiver</button></div>` : '<p class="muted">Le projet racine ne peut pas être archivé.</p>'}`;
    $('#rg-arch-btn')?.addEventListener('click', async () => { if (!await confirmer(`Archiver « ${proj.name} » ?`)) return; await saveProj(pid, { archive: true }); closeModal(); go({ pid: proj.parent_id }); });
  }
}

// ---------- Connexion ----------
function loginScreen(auth) {
  return new Promise(resolve => {
    const create = !auth.comptes;
    $('#modal').innerHTML = `<form class="dialog" id="login"><div class="dialog-h">${create ? 'Créer ton compte administrateur' : 'Connexion à Jacquard'}</div><div class="dialog-b">
      <p class="muted" style="margin-top:0">${create ? 'Premier lancement : ce compte gère Jacquard et les autres comptes. La phrase de passe (10 caractères minimum) n\'est gardée que sous forme chiffrée sur ce PC.' : 'Tu restes connecté sur cet appareil tant que tu t\'en sers au moins une fois par mois.'}</p>
      ${!create && PK.dispo ? `<p><button type="button" class="btn primary" id="lg-cle" style="width:100%">${ic('lock')} Entrer avec ${esc(PK.nomMoyen())}</button></p><p class="muted" style="text-align:center;margin:4px 0 8px">ou avec ta phrase</p>` : ''}
      ${create ? '<label class="field">Ton nom<input id="lg-nom" placeholder="ex. Camille" required></label>' : ''}
      <label class="field">Identifiant<input id="lg-id" autocomplete="username" required placeholder="ex. camille" value="${create ? '' : esc(LS.get('dernierId', ''))}"></label>
      <label class="field">Phrase de passe<input type="password" id="lg-p" autocomplete="${create ? 'new-password' : 'current-password'}" required minlength="${create ? 10 : 1}"></label>
      ${create ? '<label class="field">Confirmer<input type="password" id="lg-p2" autocomplete="new-password" required></label>' : ''}
      <p class="muted" id="lg-err" style="color:var(--bad)"></p></div>
      <div class="dialog-f"><button class="btn primary">${create ? 'Créer et entrer' : 'Entrer'}</button></div></form>`;
    $('#modal').hidden = false;
    (create || !$('#lg-id').value ? $('#lg-id') : $('#lg-p')).focus();
    const parCle = async () => {
      $('#lg-err').textContent = '';
      try { await PK.connexion(); LS.set('passkeyIci', true); closeModal(); resolve({ via: 'passkey' }); }
      catch (err) { if (/inconnue/.test(err.message)) LS.set('passkeyIci', false); $('#lg-err').textContent = `${PK.erreur(err)} — tu peux aussi entrer avec ta phrase.`; }
    };
    if ($('#lg-cle')) { $('#lg-cle').onclick = parCle; if (LS.get('passkeyIci', false)) parCle(); }
    $('#login').onsubmit = async e => {
      e.preventDefault();
      if (create && $('#lg-p').value !== $('#lg-p2').value) { $('#lg-err').textContent = 'Les deux phrases ne correspondent pas.'; return; }
      try {
        await api('/api/login', { method: 'POST', body: { identifiant: $('#lg-id').value, phrase: $('#lg-p').value, nom: $('#lg-nom')?.value } });
        LS.set('dernierId', $('#lg-id').value.trim().toLowerCase());
        closeModal(); resolve({ via: 'phrase' });
      } catch (err) { $('#lg-err').textContent = err.message; }
    };
  });
}
// Juste après une connexion par la phrase : proposer Windows Hello / l'empreinte pour la suite (pas de phrase à
// retaper : le serveur laisse 5 minutes pour ajouter une clé). « Plus tard » : on ne redemande pas avant 30 jours.
async function proposerCle(auth) {
  // Navigateur piloté par un programme (tests d'interface, navigator.webdriver) : personne pour répondre, pas de proposition.
  if (!PK.dispo || navigator.webdriver || LS.get('passkeyIci', false) || !auth?.enrolement || Date.now() - LS.get('cleProposee', 0) < 30 * 86400e3) return;
  const oui = await confirmer(`Entrer et confirmer avec ${PK.nomMoyen()} la prochaine fois, au lieu de taper ta phrase ? (La phrase reste possible.)`, { ok: 'Activer' });
  LS.set('cleProposee', Date.now());
  if (!oui) return;
  try { await PK.ajouter(); toast(`${PK.nomMoyen()} activé sur cet appareil`); } catch (e) { toast(PK.erreur(e), 'bad'); }
}
async function sortir() { await api('/api/login/sortir', { method: 'POST' }); location.reload(); }

// ---------- Comptes (administrateur) ----------
// Connecteurs : ce que chaque projet peut utiliser (lecture, brouillons ; jamais d'envoi). Comme la page Connecteurs de Claude.
// Classement des modèles par type de travail : modifiable (ordre, ajout, retrait), enregistré dans les règles.
function choixModeles() {
  const out = [];
  for (const p of S.providers) {
    if (p.id === 'claude') for (const m of modelesClaude(p)) out.push([`claude:${m}`, nomModele('claude', m)]);
    else if (p.familles) for (const [id, f] of Object.entries(p.familles)) out.push([`${p.id}:${id}`, f.nom]);
    else for (const m of [...new Set([...(p.models || []), p.modele_defaut].filter(Boolean))].slice(0, 4)) out.push([`${p.id}:${m}`, `${p.nom.replace(/ \(.*\)$/, '')} · ${m}`]);
    if (!p.familles && p.id !== 'claude' && !(p.models || []).length && !p.modele_defaut) out.push([`${p.id}:`, p.nom.replace(/ \(.*\)$/, '')]);
  }
  return out;
}
function nomMaillon(c) { const [id, ...m] = c.split(':'); return nomModele(id, m.join(':')) !== m.join(':') || id === 'claude' ? nomModele(id, m.join(':')) : `${provName(id).replace(/ \(.*\)$/, '')}${m.join(':') ? ' · ' + m.join(':') : ''}`; }
function renderClassement() {
  const el = $('#classement'); if (!el) return;
  const types = S.regles.types_de_travail || {};
  const roles = Object.entries(S.regles.roles || {}).map(([r, ch]) => [r, ch.map(c => typeof c === 'string' ? c : Object.keys(c)[0] + ':')]);
  const choix = choixModeles();
  el.innerHTML = `<div class="cl">${roles.map(([r, ch]) => `<div class="cl-r" data-role="${esc(r)}"><div class="cl-t">${esc(types[r] || r)}<span class="muted"> · ${esc(r)}</span></div><div class="cl-ch">${ch.map((c, i) => `<span class="cl-m${i === 0 ? ' premier' : ''}"><span class="num">${i + 1}</span>${esc(nomMaillon(c))}<button data-cl="haut" data-i="${i}" title="Monter" ${i === 0 ? 'disabled' : ''}>↑</button><button data-cl="retirer" data-i="${i}" title="Retirer" ${ch.length === 1 ? 'disabled' : ''}>×</button></span>`).join('<span class="cl-fl">→</span>')}
      <select data-cl="ajouter"><option value="">+ ajouter</option>${choix.filter(([v]) => !ch.includes(v)).map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join('')}</select></div></div>`).join('')}</div>`;
  const sauver = async (role, chaine) => { try { await api('/api/classement', { method: 'POST', body: { role, chaine } }); S.regles = await api('/api/regles'); renderClassement(); toast('Classement enregistré'); } catch (e) { toast(e.message, 'bad'); } };
  $$('.cl-r', el).forEach(row => {
    const role = row.dataset.role, ch = roles.find(x => x[0] === role)[1].slice();
    $$('[data-cl="haut"]', row).forEach(b => b.onclick = () => { const i = Number(b.dataset.i); [ch[i - 1], ch[i]] = [ch[i], ch[i - 1]]; sauver(role, ch); });
    $$('[data-cl="retirer"]', row).forEach(b => b.onclick = () => { ch.splice(Number(b.dataset.i), 1); sauver(role, ch); });
    $('[data-cl="ajouter"]', row).onchange = e => { if (e.target.value) sauver(role, [...ch, e.target.value]); };
  });
}
async function renderRappels() {
  const el = $('#rappels'); if (!el) return;
  const l = await api('/api/rappels').catch(() => []);
  el.classList.toggle('muted', !l.length);
  el.innerHTML = l.length ? l.map(r => `<div class="rp"><span class="num">${new Date(r.quand).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span><span>${esc(r.texte)}${r.agir ? ' <span class="muted">(Jacquard agira)</span>' : ''}</span><button class="btn sm" data-rp="${r.id}">Annuler</button></div>`).join('') : 'Aucun. Dis à Jacquard « rappelle-moi demain à 8 h de… ».';
  $$('[data-rp]', el).forEach(b => b.onclick = () => actionReglage(b, async () => { await api(`/api/rappels/${b.dataset.rp}`, { method: 'DELETE' }); renderRappels(); }));
}
// Notifications sur ce téléphone (ou ce navigateur), même appli fermée : « a besoin de toi » (accord, message à valider,
// question) et « terminé » (travail long fini ou en échec). Contenu chiffré ; jamais de bouton « Autoriser » dans la notification.
async function abonnementIci() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !isSecureContext) return null;
  const reg = await navigator.serviceWorker.getRegistration('/'); return reg ? reg.pushManager.getSubscription() : null;
}
async function activerNotifications() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !isSecureContext) throw new Error('ce navigateur ne gère pas les notifications (il faut l’adresse https de Jacquard)');
  if (await Notification.requestPermission() !== 'granted') throw new Error('notifications refusées dans le navigateur : autorise-les dans les réglages du site');
  const reg = await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready;
  const { cle } = await api('/api/push');
  const brut = Uint8Array.from(atob(cle.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - cle.length % 4) % 4)), c => c.charCodeAt(0));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: brut });
  await api('/api/push', { method: 'POST', body: { abonnement: sub.toJSON() } });
  return sub;
}
async function renderNotifs() {
  const el = $('#notifs'); if (!el) return;
  const [info, sub] = await Promise.all([api('/api/push').catch(() => ({ appareils: [] })), abonnementIci().catch(() => null)]);
  const on = !!sub && (info.appareils || []).length > 0;
  el.className = '';
  el.innerHTML = `<p class="muted" style="margin-top:0">Sur ton téléphone, même appli fermée : <b>« a besoin de toi »</b> (accord, message à valider, question) et <b>« terminé »</b> (travail de plus de ${esc(info.fin_apres_s ?? 20)} s fini ou en échec). Le contenu est chiffré et nettoyé (aucun secret). Pour accepter, la notification ouvre la carte complète ; tu peux refuser directement. À activer sur chaque appareil.</p>
    <div class="reg-row"><span><span class="lbl">Sur cet appareil</span><div class="sub">${on ? 'activées' : 'désactivées'}${'Notification' in window && Notification.permission === 'denied' ? ' · bloquées par le navigateur' : ''}</div></span><label class="switch"><input type="checkbox" id="notif-on" ${on ? 'checked' : ''}><span></span></label></div>
    <div class="reg-row"><span><span class="lbl">Notification de test</span><div class="sub" id="notif-res">Envoie une notification à tous tes appareils abonnés (${(info.appareils || []).length}).</div></span><button class="btn sm" id="notif-test" ${(info.appareils || []).length ? '' : 'disabled'}>Envoyer un test</button></div>
    ${(info.appareils || []).map(a => `<div class="reg-row"><span><span class="lbl">${esc(a.appareil || 'appareil')}</span><div class="sub">${esc(a.hote)} · depuis ${ago(a.depuis)}</div></span></div>`).join('')}`;
  $('#notif-on').onchange = async ev => {
    ev.target.disabled = true;
    try {
      if (ev.target.checked) { await activerNotifications(); toast('Notifications activées sur cet appareil'); }
      else { const s = await abonnementIci(); if (s) { await api('/api/push', { method: 'DELETE', body: { endpoint: s.endpoint } }); await s.unsubscribe(); } toast('Notifications désactivées sur cet appareil'); }
    } catch (e) { toast(e.message, 'bad'); }
    renderNotifs();
  };
  $('#notif-test').onclick = async () => {
    try { const r = await api('/api/push/test', { method: 'POST', body: {} }); $('#notif-res').textContent = r.resultats.map(x => `${x.hote} : ${x.statut ? 'HTTP ' + x.statut : x.erreur}`).join(' · ') || 'aucun appareil'; }
    catch (e) { toast(e.message, 'bad'); }
  };
}
// Clic sur une notification alors que Jacquard est déjà ouvert : le service worker demande d'aller à l'adresse du fil.
navigator.serviceWorker?.addEventListener('message', e => {
  if (e.data?.type !== 'aller') return;
  try { const u = new URL(e.data.url); if (u.origin === location.origin) { if (u.pathname === location.pathname) location.hash = u.hash; else location.href = u.href; } } catch {}
});
// Connexion sans phrase (clés d'accès) et appareils connectés : pour chaque compte, sur cet appareil.
const quandCourt = t => t ? new Date(t).toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short' }) : '—';
async function renderConnexion() {
  const el = $('#connexion-appareils'); if (!el) return;
  const [cles, apps] = await Promise.all([api('/api/login/passkeys').catch(() => []), api('/api/login/appareils').catch(() => [])]);
  PK.nb = cles.filter(c => c.ici).length;
  el.innerHTML = `<h4 style="margin-top:0">Connexion sans phrase</h4>
    <p class="muted">Avec ${esc(PK.nomMoyen())}, tu entres et tu confirmes les actions sensibles (et les mises à jour) d'un toucher, sans retaper ta phrase. La phrase reste le secours. ${PK.dispo ? '' : '<b>Cet appareil ou ce navigateur ne le permet pas (il faut HTTPS et un navigateur récent).</b>'}</p>
    <div class="files">${cles.map(c => `<div><span class="grow">${esc(c.nom || 'clé')}${c.ici ? '' : ' <span class="muted">(autre adresse)</span>'}</span><span class="muted">ajoutée le ${quandCourt(c.cree)} · utilisée ${quandCourt(c.vu)}</span><button class="btn sm" data-pk-suppr="${esc(c.id)}">Retirer</button></div>`).join('') || '<div><span class="muted">Aucune clé d\'accès pour l\'instant.</span></div>'}</div>
    ${PK.dispo ? `<p><button class="btn primary" id="pk-ajouter">${ic('lock')} Activer ${esc(PK.nomMoyen())} sur cet appareil</button></p>` : ''}
    <h4>Appareils connectés</h4>
    <p class="muted">Chaque appareil reste connecté tant qu'il sert au moins une fois par mois (6 mois au plus, puis un toucher suffit).</p>
    <div class="files">${apps.map(a => `<div><span class="grow">${esc(a.nom)}${a.actuel ? ' <b>(cet appareil)</b>' : ''}</span><span class="muted">${a.via === 'passkey' ? 'clé d\'accès' : 'phrase'} · depuis le ${quandCourt(a.cree)} · vu le ${quandCourt(a.vu)}</span>${a.actuel ? '' : `<button class="btn sm" data-app-sortir="${esc(a.id)}">Déconnecter</button>`}</div>`).join('')}</div>`;
  $('#pk-ajouter', el)?.addEventListener('click', e => actionReglage(e.currentTarget, async () => {
    try { await PK.ajouter(); toast(`${PK.nomMoyen()} activé sur cet appareil`); } catch (err) { if (err.status !== 403) toast(PK.erreur(err), 'bad'); }
    renderConnexion();
  }));
  $$('[data-pk-suppr]', el).forEach(b => b.onclick = () => actionReglage(b, async () => { if (!await confirmer('Retirer cette clé d\'accès ? L\'appareil qui la porte devra repasser par la phrase.', { ok: 'Retirer', danger: true })) return; await api(`/api/login/passkeys/${b.dataset.pkSuppr}`, { method: 'DELETE' }); renderConnexion(); }));
  $$('[data-app-sortir]', el).forEach(b => b.onclick = () => actionReglage(b, async () => { await api(`/api/login/appareils/${b.dataset.appSortir}`, { method: 'DELETE' }); renderConnexion(); }));
}
async function renderComptes() {
  const el = $('#comptes'); if (!el) return;
  if (!$('#connexion-appareils')) el.insertAdjacentHTML('beforebegin', '<div id="connexion-appareils" class="muted">Chargement…</div>');
  renderConnexion();
  if (MOI?.role !== 'admin') { el.innerHTML = '<p class="muted">Gestion des comptes : réservée à l\'administrateur.</p>'; return; }
  const list = await api('/api/comptes').catch(() => []);
  el.className = '';
  el.innerHTML = `<h4>Comptes</h4><div class="files">${list.map(u => `<div><span style="width:160px">${esc(u.nom)}</span><span class="muted" style="width:120px">${esc(u.identifiant)}</span>
      <span class="muted grow">${u.role === 'admin' ? 'administrateur' : 'utilisateur'} · ${u.personne === 'autre' ? 'autre personne : modèles locaux seulement' : 'toi : tes abonnements'}${u.actif ? '' : ' · désactivé'}</span>
      ${u.id !== MOI.id ? `<button class="btn sm" data-cpt="${u.id}" data-actif="${u.actif ? 0 : 1}">${u.actif ? 'Désactiver' : 'Réactiver'}</button>` : '<span class="muted">toi</span>'}</div>`).join('')}</div>
    <form id="cpt-new" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px">
      <label class="field">Nom<input id="cn-nom" required placeholder="ex. L’utilisateur — Études"></label>
      <label class="field">Identifiant<input id="cn-id" required placeholder="ex. proprio-etudes"></label>
      <label class="field">Pour qui<select id="cn-pers"><option value="moi">Moi (mes abonnements)</option><option value="autre">Une autre personne (modèles locaux seulement)</option></select></label>
      <label class="field">Rôle<select id="cn-role"><option value="utilisateur">Utilisateur</option><option value="admin">Administrateur</option></select></label>
      <label class="field">Phrase de passe initiale<input id="cn-p" type="password" required minlength="10" autocomplete="new-password"></label>
      <label class="field">Plafond de tokens par mois (vide = sans plafond)<input id="cn-plaf" type="number" min="0" step="100000" placeholder="ex. 5000000"></label>
      <div style="grid-column:1/-1"><button class="btn primary">Créer le compte</button> <span class="muted">Chaque compte a son propre Jacquard, ses projets et sa mémoire, invisibles pour les autres.</span></div></form>
    <form id="cpt-phrase" style="display:flex;gap:8px;margin-top:14px;align-items:flex-end"><label class="field" style="margin:0">Ma phrase actuelle<input id="mp-a" type="password" autocomplete="current-password"></label><label class="field" style="margin:0">Nouvelle<input id="mp-n" type="password" minlength="10" autocomplete="new-password"></label><button class="btn">Changer ma phrase</button></form>`;
  $$('[data-cpt]', el).forEach(b => b.onclick = () => actionReglage(b, async () => { await api(`/api/comptes/${b.dataset.cpt}`, { method: 'PATCH', body: { actif: b.dataset.actif === '1' } }); renderComptes(); }));
  $('#cpt-new').onsubmit = async e => {
    e.preventDefault();
    try {
      await api('/api/comptes', { method: 'POST', body: { nom: $('#cn-nom').value, identifiant: $('#cn-id').value, personne: $('#cn-pers').value, role: $('#cn-role').value, phrase: $('#cn-p').value, plafond_tokens: $('#cn-plaf').value ? Number($('#cn-plaf').value) : null } });
      toast('Compte créé'); renderComptes();
    } catch (err) { toast(err.message, 'bad'); }
  };
  $('#cpt-phrase').onsubmit = async e => {
    e.preventDefault();
    try { await api('/api/comptes/ma-phrase', { method: 'POST', body: { ancienne: $('#mp-a').value, nouvelle: $('#mp-n').value } }); toast('Phrase de passe changée'); $('#mp-a').value = $('#mp-n').value = ''; }
    catch (err) { toast(err.message, 'bad'); }
  };
}

// ---------- Démarrage ----------
(async () => {
  // Colonne de droite : ouverte par défaut dès 1000 px ; le choix de l’utilisateur (jacquard.noRight) fait foi ensuite.
  // Sous 1000 px, pas de colonne (la saisie n'y tiendrait pas) : panneau plein écran à la demande.
  if (LS.get('noRight', false)) document.body.classList.add('no-right');
  // Installable sur téléphone (HTTPS via Tailscale) ; ignoré en simple http.
  if ('serviceWorker' in navigator && isSecureContext && !window.jacquardDesktop) navigator.serviceWorker.register('/sw.js').catch(() => {});
  icons();
  // Connexion : chaque compte a son identifiant et sa phrase de passe.
  let auth = await fetch('/api/login/etat').then(r => r.json()).catch(() => null);
  if (auth && !auth.connecte) retirerHorsLigne();
  if (auth && !auth.connecte) { await loginScreen(auth); auth = await fetch('/api/login/etat').then(r => r.json()); }
  CONNECTE = !!auth?.connecte; if (CONNECTE) setTimeout(() => chargerAbsence(), 300); // mode absent : seulement une fois connecté (t45 : aucun 401 avant la connexion)
  MOI = auth?.moi || null;
  if (CONNECTE && MOI?.id) {
    const compte = [MOI.id, MOI.role, MOI.racine];
    try { if (localStorage.getItem(CLE_COMPTE_LOCAL) !== JSON.stringify(compte)) retirerHorsLigne(); } catch {}
    const r = await fetch('/api/lectures-locales/etat', { cache: 'no-store', signal: AbortSignal.timeout(3500) }).catch(() => null);
    const etat = r?.ok && r.headers.get('X-Jacquard-Compte') === encodeURIComponent(JSON.stringify(compte)) ? await r.json().catch(() => null) : null;
    if (etat?.revision) {
      copiesLocales = await lecturesLocales(compte, etat.revision);
      if (copiesLocales?.actif()) autoriserHorsLigne(compte, etat.revision);
    } else retirerHorsLigne();
  }
  PK.nb = auth?.passkeys || 0;
  if (MOI) setTimeout(() => proposerCle(auth), 1500);
  if (MOI) setTimeout(() => proposerAssociationPC(), 2500); // appli du PC pas encore associée : un seul « Oui »
  if (MOI) {
    ROOT_PID = MOI.racine || ROOT_PID; S.pid = ROOT_PID;
    $('.jacquard-item').dataset.go = ROOT_PID;
    $('#moi').innerHTML = `<span class="lbl">${esc(MOI.nom)}</span><span class="meta">${MOI.role === 'admin' ? 'admin' : ''}</span>`;
    if (MOI.id !== 'proprio') $$('.side-nav [data-nav]').forEach(b => { if (b.dataset.nav !== 'usage') b.hidden = true; });
    if (MOI.id !== 'proprio') { $('.side-nav [data-nav="usage"]').hidden = true; const ni = $('.side-nav [data-nav="images"]'); if (ni) ni.hidden = true; const nc = $('.side-nav [data-nav="conversations"]'); if (nc) nc.hidden = true; }
  }
  try {
    // Vitesse A16 (c) : règles et projets en parallèle ; les fournisseurs (sondes parfois lentes : LM Studio, CLI) ne
    // bloquent plus l'ouverture : dernier état connu tout de suite (navigateur), état frais dès qu'il arrive.
    // Sonde encore en cours (juste après un redémarrage) : on redemande toutes les 3 s, sinon le modèle paraissait « injoignable »
    // jusqu'au rafraîchissement suivant (5 min) alors qu'il marchait (banc réel, 30/11).
    S.providers = LS.get('providers', []);
    majFournisseurs();
    const [regles] = await Promise.all([api('/api/regles'), refreshProjects()]);
    S.regles = regles;
    loadTasksAll(); loadQuotas(); loadEnvois(); loadPermissions();
    setInterval(loadQuotas, 120000);
    setInterval(() => majFournisseurs(), 300000);
    connect();
    addEventListener('hashchange', onRoute);
    await onRoute();
  } catch (e) { toast('Serveur Jacquard injoignable, nouvel essai…', 'warn'); setTimeout(() => location.reload(), 3000); }
})();

// ---------- Téléphone ----------
// Écran étroit ou tactile : voile derrière les tiroirs (toucher dehors les ferme), suggestions de l'accueil,
// hauteur réelle de l'écran (barre d'adresse mobile), et retour arrière Android qui ferme d'abord un tiroir ou une fenêtre.
function TEL() { return matchMedia('(max-width: 760px)').matches; }
// Largeurs intermédiaires (même points de rupture que style.css) : sous 1000 px le panneau de droite est un tiroir plein
// écran à la demande ; au-delà, une colonne qui pousse la conversation. Sous 1200 px la barre latérale est un rail.
function TIROIR_DROIT() { return matchMedia('(max-width: 999px)').matches; }
function RAIL() { return matchMedia('(max-width: 1199px)').matches; }
// Ouvrir / fermer le panneau de droite (bouton de la barre du haut, croix du panneau, Ctrl+.). Colonne : le choix est
// gardé sur l'appareil (jacquard.noRight). Téléphone : tiroir plein écran, que le retour Android referme.
function basculerDroit() {
  if (navigateurPartage?.replier()) return;
  if (TIROIR_DROIT()) { const o = document.body.classList.toggle('right-open'); if (o) history.pushState({ tiroir: 1 }, ''); else if (history.state?.tiroir) history.back(); return; }
  if (document.body.classList.contains('page-module')) { document.body.classList.toggle('right-force'); return; } // page de module : pour cette page seulement
  LS.set('noRight', document.body.classList.toggle('no-right'));
}
installerSeparations(LS);
(() => {
  const voile = document.createElement('div'); voile.id = 'voile'; document.body.appendChild(voile);
  voile.onclick = () => { document.body.classList.remove('side-open', 'right-open'); if (history.state?.tiroir) history.back(); };
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-sugg]'); if (!b) return;
    const i = $('#input'); if (!i) return; i.value = b.dataset.sugg.replace(/…$/, ' '); i.focus(); i.dispatchEvent(new Event('input'));
  });
  // Choisir un projet ou un fil dans le tiroir le referme.
  document.addEventListener('click', e => { if (RAIL() && !e.target.closest?.('[data-fil-plier]') && e.target.closest?.('#side .item, #side [data-go], #side [data-thread]')) setTimeout(() => document.body.classList.remove('side-open'), 0); });
  // En passant d'une largeur à l'autre, les tiroirs ouverts pour l'ancienne mise en page se referment.
  matchMedia('(max-width: 999px)').addEventListener('change', () => document.body.classList.remove('right-open'));
  matchMedia('(max-width: 1199px)').addEventListener('change', () => document.body.classList.remove('side-open'));
  const vh = () => document.documentElement.style.setProperty('--vh', `${(window.visualViewport?.height || innerHeight) / 100}px`);
  vh(); (window.visualViewport || window).addEventListener('resize', vh);
  addEventListener('popstate', () => { if ($('#modal .reg-global') && !history.state?.reglages) { $('#modal').hidden = true; $('#modal').innerHTML = ''; } });
  addEventListener('popstate', () => { if (document.body.classList.contains('side-open') || document.body.classList.contains('right-open')) document.body.classList.remove('side-open', 'right-open'); });
})();
// Installer Jacquard sur l'écran d'accueil (Android / Chrome) : le navigateur le propose, on montre un bouton à l'accueil.
let installer = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; document.body.classList.add('installable'); });
addEventListener('appinstalled', () => { installer = null; document.body.classList.remove('installable'); toast('Jacquard est sur ton écran d’accueil'); });
document.addEventListener('click', async e => { if (!e.target.closest?.('[data-installer]') || !installer) return; installer.prompt(); await installer.userChoice.catch(() => null); installer = null; document.body.classList.remove('installable'); });

// ---------- Réglages › Connecteurs : une carte par connecteur (comme Claude / Cursor) ----------
// Carte = icône, nom, description, état (connecté / non connecté / à reconnecter), bouton. En l'ouvrant : ses comptes,
// ses droits, et l'accès par projet. Sémantique d'accès INCHANGÉE : la liste « connecteurs » de chaque projet (colonne
// projects.connecteurs) ; un connecteur coché sur le projet racine (Jacquard) vaut pour tous les projets (héritage) = « Tous les projets ».
// Les comptes Google (identifiant libre + nom affiché) se gèrent dans la carte « Comptes Google ».
const CX_INFOS = {
  __google: { ic: 'mail', d: 'Tes comptes Google pour Jacquard : Gmail, Agenda, Drive, Docs, Sheets, Tâches, Contacts, YouTube. Marche avec tous les modèles. Drive, Docs, Sheets et Tâches : Jacquard écrit dans tes fichiers privés ; partage, corbeille, envoi et fichiers partagés attendent ton clic.' },
  gmail: { ic: 'mail', d: 'Gmail de ton compte Claude : recherche et lecture des mails, brouillons au niveau Édition.', google: true },
  mail: { ic: 'mail', d: 'Mails de tes comptes Google par Jacquard (tous les modèles) : lecture et brouillons ; l’envoi reste ton clic.', google: true },
  agenda: { ic: 'task', d: 'Agenda Google : lecture ; un événement n’est créé qu’après ton clic sur la carte.', google: true },
  drive: { ic: 'folder', d: 'Google Drive : chercher, lire, créer et modifier tes fichiers privés, Docs et Sheets ; partage, corbeille et fichiers partagés : ta carte.', google: true },
  taches: { ic: 'task', d: 'Google Tâches : lecture ; ajouter une tâche dans ta liste privée.', google: true },
  contacts: { ic: 'chat', d: 'Google Contacts : lecture.', google: true },
  youtube: { ic: 'hub', d: 'YouTube : recherche et lecture ; publier attend ton clic.', google: true },
  slack: { ic: 'chat', d: 'Slack : lire canaux et fils, brouillons de messages (jamais d’envoi direct).' },
  navigateur: { ic: 'hub', d: 'Navigateur séparé du tien (profil vierge) : lire des pages.' },
  navigateur_actions: { ic: 'hub', d: 'Navigateur : cliquer et taper à partir du niveau Exécution ; ce qui envoie te demande ton accord.' },
};
S.cx = S.cx || { q: '', ouvert: null };
const cxProj = p => { try { return JSON.parse(p.connecteurs || '[]'); } catch { return []; } };
// Google sans interrupteur par projet (08/12, server/google-partout.mjs) : un connecteur Google est disponible dans tous
// les projets dès que le compte a le droit ; un projet peut le désactiver (connecteurs_off). Projet sensible (lui ou un
// parent) : ancien réglage (liste du projet).
const CX_GOOGLE = ['gmail', 'mail', 'agenda', 'drive', 'taches', 'contacts', 'youtube'];
const cxOff = p => { try { return JSON.parse(p?.connecteurs_off || '[]'); } catch { return []; } };
const cxOffHerite = p => { const out = new Set(); let x = p, n = 0; while (x && n++ < 50) { cxOff(x).forEach(k => out.add(k)); x = x.parent_id ? S.projects.find(q => q.id === x.parent_id) : null; } return out; };
const cxPartout = p => { let x = p, n = 0; while (x && n++ < 50) { if (x.sensible) return false; x = x.parent_id ? S.projects.find(q => q.id === x.parent_id) : null; } return true; };
// Comptes Google qui ont le droit de ce connecteur (texte « compte X connecté »).
const CX_SERVICE = { drive: 'drive', taches: 'tasks', contacts: 'contacts', youtube: 'youtube' };
function cxComptesDroit(id, mail) {
  if (id === 'gmail') return 'via ton compte Claude';
  const conn = (mail?.comptes || []).filter(c => c.connecte && !c.expire);
  const ok = conn.filter(c => id === 'agenda' ? c.agenda : CX_SERVICE[id] ? c.services?.[CX_SERVICE[id]]?.lecture : true);
  const nom = c => c.nom || c.compte;
  if (ok.length) return `compte${ok.length > 1 ? 's' : ''} ${ok.map(nom).join(', ')} connecté${ok.length > 1 ? 's' : ''}`;
  return conn.length ? 'aucun compte n’a encore ce droit : reconnecte un compte Google en l’accordant' : 'aucun compte Google connecté';
}
const cxNorm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function cxEtat(id, c, mail) {
  const cpts = mail?.comptes || [], conn = cpts.filter(x => x.connecte);
  const google = id === '__google' || CX_INFOS[id]?.google;
  if (google) {
    if (!mail?.client || !conn.length) return { k: 'non', t: 'Non connecté' };
    const a = conn.find(x => x.expire || x.echeance?.alerte || x.a_reconnecter);
    if (a) return { k: 'reco', t: a.expire ? 'À reconnecter' : a.a_reconnecter && !a.echeance?.alerte ? 'À reconnecter (nouveaux droits)' : `À reconnecter avant le ${new Date(a.echeance.expire_le).toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short' })}` };
    return { k: 'ok', t: conn.length > 1 ? `Connecté · ${conn.length} comptes` : 'Connecté' };
  }
  return { k: 'info', t: c?.local ? 'Local' : 'Via ton compte Claude' };
}
function cxCartes(cat, mail) {
  const de = (id, c) => ({ id, nom: id === '__google' ? 'Comptes Google' : c.nom, ic: CX_INFOS[id]?.ic || 'plug', d: CX_INFOS[id]?.d || `${(c?.lecture || 0)} outil(s) de lecture${c?.brouillon ? ` · ${c.brouillon} de brouillon` : ''}.`, etat: cxEtat(id, c, mail) });
  return [de('__google'), ...Object.entries(cat).map(([id, c]) => de(id, c))];
}
function cxActifs(id, projets) {
  if (CX_GOOGLE.includes(id)) { const n = projets.filter(p => !p.sensible && cxOff(p).includes(id)).length; return n ? `disponible partout sauf ${n} projet${n > 1 ? 's' : ''}` : 'disponible partout'; }
  const racine = projets.find(p => p.id === ROOT_PID);
  if (racine && cxProj(racine).includes(id)) return 'tous les projets';
  const n = projets.filter(p => p.id !== ROOT_PID && cxProj(p).includes(id)).length;
  return n ? `${n} projet${n > 1 ? 's' : ''}` : 'aucun projet';
}
async function renderConnecteurs() {
  const el = $('#connecteurs'); if (!el) return;
  el.classList.remove('muted');
  S.mail = await api('/api/mail').catch(() => S.mail || null);
  const cat = S.regles.connecteurs || {}, projets = S.projects.filter(p => !p.archive);
  if (S.cx.ouvert && (S.cx.ouvert === '__google' || cat[S.cx.ouvert])) return cxDetail(el, S.cx.ouvert, cat, projets);
  S.cx.ouvert = null;
  const cartes = cxCartes(cat, S.mail);
  const grille = () => {
    const q = cxNorm(S.cx.q), l = cartes.filter(c => !q || cxNorm(`${c.nom} ${c.d}`).includes(q));
    return l.length ? l.map(c => `<button class="cx-card" data-cx="${esc(c.id)}"><span class="cx-ic">${ic(c.ic)}</span><span class="cx-t"><b>${esc(c.nom)}</b><span class="cx-d">${esc(c.d)}</span><span class="cx-s"><i class="cx-etat ${c.etat.k}">${esc(c.etat.t)}</i>${c.id === '__google' ? '' : ` <span class="muted">· ${esc(cxActifs(c.id, projets))}</span>`}</span></span><span class="btn sm${c.etat.k === 'non' || c.etat.k === 'reco' ? ' primary' : ''}">${c.etat.k === 'non' ? 'Connecter' : c.etat.k === 'reco' ? 'Reconnecter' : 'Gérer'}</span></button>`).join('') : '<p class="muted">Aucun connecteur ne correspond.</p>';
  };
  el.innerHTML = `<p class="muted" style="margin-top:0">Ce que Jacquard et ses agents peuvent utiliser. Ouvre une carte pour ses comptes, ses droits et les projets qui y ont accès. Les connecteurs Google sont disponibles dans tous les projets dès que ton compte a le droit ; tu peux les désactiver projet par projet.</p>
    <div class="cx-bar"><input type="search" id="cx-q" placeholder="Rechercher un connecteur" value="${esc(S.cx.q)}" autocomplete="off"><button class="btn primary" id="cx-ajout">${ic('plug')} Ajouter un compte</button></div>
    <div class="cx-grid" id="cx-grille">${grille()}</div>
    <div id="cx-externes" class="cx-bloc"></div>`;
  const brancher = () => $$('[data-cx]', el).forEach(b => b.onclick = () => { S.cx.ouvert = b.dataset.cx; renderConnecteurs(); });
  brancher();
  $('#cx-q').oninput = e => { S.cx.q = e.target.value; $('#cx-grille').innerHTML = grille(); brancher(); };
  $('#cx-ajout').onclick = () => { S.cx.ouvert = '__google'; S.cx.ajout = true; renderConnecteurs(); };
  // Comptes et clés (lot D, web/comptes-externes.js) : boîte IMAP, agenda CalDAV / .ics, clés des services déclarés.
  import('/comptes-externes.js').then(m => m.renderComptesExternes($('#cx-externes'), { api, esc, toast })).catch(() => {});
}
async function cxDetail(el, id, cat, projets) {
  const c = id === '__google' ? null : cat[id], info = CX_INFOS[id] || {};
  const et = cxEtat(id, c, S.mail);
  el.innerHTML = `<button class="btn sm" id="cx-retour">${ic('back')} Connecteurs</button>
    <div class="cx-tete"><span class="cx-ic">${ic(info.ic || 'plug')}</span><div><h3 style="margin:0">${esc(id === '__google' ? 'Comptes Google' : c.nom)}</h3><div class="muted">${esc(info.d || '')}</div><div style="margin-top:4px"><i class="cx-etat ${et.k}">${esc(et.t)}</i></div></div></div>
    ${id === '__google' || info.google ? `<div id="cx-comptes" class="cx-bloc"></div>` : ''}
    ${c ? `<div id="cx-acces" class="cx-bloc"></div>` : ''}
    ${c ? `<div class="cx-bloc muted">${c.lecture || 0} outil(s) de lecture${c.brouillon ? ` · ${c.brouillon} de brouillon` : ''}. Lecture toujours ; brouillons au niveau Édition ; jamais d’envoi, de suppression ni de partage sans ton accord.</div>` : ''}`;
  $('#cx-retour').onclick = () => { S.cx.ouvert = null; S.cx.ajout = false; renderConnecteurs(); };
  if ($('#cx-comptes')) blocComptesGoogle($('#cx-comptes'), () => renderConnecteurs());
  if (c) cxAcces($('#cx-acces'), id, c, projets);
}
// Accès par projet : « Tous les projets » = coché sur la racine (Jacquard), hérité par tous ; sinon projet par projet.
function cxAcces(zone, id, c, projets) {
  if (CX_GOOGLE.includes(id)) return cxAccesGoogle(zone, id, c, projets);
  const racine = projets.find(p => p.id === ROOT_PID), tous = !!racine && cxProj(racine).includes(id);
  const autres = projets.filter(p => p.id !== ROOT_PID);
  zone.innerHTML = `<h4>Accès par projet</h4>
    <div class="reg-row"><span><span class="lbl">Tous les projets</span><div class="sub">Actif pour Jacquard et pour chaque projet (y compris les futurs).</div></span><label class="switch"><input type="checkbox" id="cx-tous" ${tous ? 'checked' : ''}><span></span></label></div>
    <div class="cx-projets ${tous ? 'herite' : ''}">${autres.length ? autres.map(p => `<div class="reg-row"><span><span class="lbl">${esc(p.name)}</span>${p.sensible ? '<div class="sub">Projet sensible : aucun connecteur.</div>' : tous ? '<div class="sub">Hérité de « Tous les projets ».</div>' : ''}</span><label class="switch"><input type="checkbox" data-cxp="${esc(p.id)}" ${tous || cxProj(p).includes(id) ? 'checked' : ''} ${tous || p.sensible ? 'disabled' : ''}><span></span></label></div>`).join('') : '<p class="muted">Aucun autre projet pour l’instant.</p>'}</div>`;
  const enregistrer = async (p, coche, retour) => {
    const l = new Set(cxProj(p)); coche ? l.add(id) : l.delete(id);
    // 07/12 : l'état affiché vient de la réponse du serveur (ce qui est VRAIMENT enregistré), jamais de la demande.
    try { const up = await api(`/api/projects/${encodeURIComponent(p.id)}`, { method: 'PATCH', body: { connecteurs: [...l] } }); p.connecteurs = up?.connecteurs ?? p.connecteurs; const ok = cxProj(p).includes(id) === coche; toast(ok ? `${c.nom} ${coche ? 'activé' : 'retiré'} pour ${p.id === ROOT_PID ? 'tous les projets' : p.name}` : `${c.nom} : rien n’a été enregistré`, ok ? undefined : 'bad'); renderConnecteurs(); }
    catch (e) { toast(e.message, 'bad'); retour(); }
  };
  $('#cx-tous').onchange = e => racine && enregistrer(racine, e.target.checked, () => { e.target.checked = !e.target.checked; });
  $$('[data-cxp]', zone).forEach(b => b.onchange = () => enregistrer(projets.find(p => p.id === b.dataset.cxp), b.checked, () => { b.checked = !b.checked; }));
}
// Connecteur Google (08/12) : plus de case par projet. « Disponible partout (compte X connecté) » ; chaque projet peut le
// désactiver pour lui (et ses sous-projets). Projet sensible : aucun connecteur ; sous un projet sensible : ancienne case.
function cxAccesGoogle(zone, id, c, projets) {
  const autres = projets.filter(p => p.id !== ROOT_PID);
  const ligne = p => {
    if (p.sensible) return `<div class="reg-row"><span><span class="lbl">${esc(p.name)}</span><div class="sub">Projet sensible : aucun connecteur.</div></span></div>`;
    if (!cxPartout(p)) return `<div class="reg-row"><span><span class="lbl">${esc(p.name)}</span><div class="sub">Sous un projet sensible : activé seulement si tu le coches.</div></span><label class="switch"><input type="checkbox" data-cxp="${esc(p.id)}" ${cxProj(p).includes(id) ? 'checked' : ''}><span></span></label></div>`;
    const parent = cxOffHerite(p).has(id) && !cxOff(p).includes(id);
    return `<div class="reg-row"><span><span class="lbl">${esc(p.name)}</span><div class="sub">${parent ? 'Désactivé par un projet parent.' : cxOff(p).includes(id) ? 'Désactivé sur ce projet.' : 'Disponible.'}</div></span><label class="check" style="margin:0"><input type="checkbox" data-cxoff="${esc(p.id)}" ${cxOff(p).includes(id) ? 'checked' : ''} ${parent ? 'disabled' : ''}> Désactiver sur ce projet</label></div>`;
  };
  const racine = projets.find(p => p.id === ROOT_PID);
  zone.innerHTML = `<h4>Accès</h4>
    <div class="reg-row"><span><span class="lbl">Disponible partout (${esc(cxComptesDroit(id, S.mail))})</span><div class="sub">Pour Jacquard et chaque projet, y compris les futurs, dès que le compte Google a le droit. Rien à cocher. Partager, supprimer, envoyer ou écrire dans un fichier partagé attend toujours ton clic.</div></span></div>
    ${racine ? `<div class="reg-row"><span><span class="lbl">Jacquard (fil principal)</span></span><label class="check" style="margin:0"><input type="checkbox" data-cxoff="${esc(racine.id)}" ${cxOff(racine).includes(id) ? 'checked' : ''}> Désactiver partout</label></div>` : ''}
    <div class="cx-projets">${autres.length ? autres.map(ligne).join('') : '<p class="muted">Aucun autre projet pour l’instant.</p>'}</div>`;
  $$('[data-cxoff]', zone).forEach(b => b.onchange = async () => {
    const p = projets.find(x => x.id === b.dataset.cxoff); if (!p) return;
    const l = new Set(cxOff(p)); b.checked ? l.add(id) : l.delete(id);
    try { const up = await api(`/api/projects/${encodeURIComponent(p.id)}`, { method: 'PATCH', body: { connecteurs_off: [...l] } }); p.connecteurs_off = up?.connecteurs_off ?? p.connecteurs_off; const ok = cxOff(p).includes(id) === b.checked; toast(ok ? `${c.nom} ${b.checked ? 'désactivé' : 'réactivé'} pour ${p.id === ROOT_PID ? 'tous les projets' : p.name}` : `${c.nom} : rien n’a été enregistré`, ok ? undefined : 'bad'); renderConnecteurs(); }
    catch (e) { toast(e.message, 'bad'); b.checked = !b.checked; }
  });
  $$('[data-cxp]', zone).forEach(b => b.onchange = async () => {
    const p = projets.find(x => x.id === b.dataset.cxp); if (!p) return;
    const l = new Set(cxProj(p)); b.checked ? l.add(id) : l.delete(id);
    try { const up = await api(`/api/projects/${encodeURIComponent(p.id)}`, { method: 'PATCH', body: { connecteurs: [...l] } }); p.connecteurs = up?.connecteurs ?? p.connecteurs; renderConnecteurs(); }
    catch (e) { toast(e.message, 'bad'); b.checked = !b.checked; }
  });
}
// Comptes Google : liste, droits par service, ajout / renommage / retrait. rerender : redessine la page appelante.
async function blocComptesGoogle(zone, rerender) {
  S.mail = await api('/api/mail').catch(() => S.mail || null);
  const m = S.mail || { client: false, comptes: [], services: [] };
  // a_reconnecter (06/12) : Jacquard demande des autorisations que ce jeton n'a pas encore (Drive, Docs, Sheets…).
  const etatCpt = c => !c.connecte ? '<i class="cx-etat non">Pas connecté</i>' : c.expire ? '<i class="cx-etat reco">À reconnecter</i>' : c.a_reconnecter ? `<i class="cx-etat reco" title="${esc((c.manque || []).join(', '))}">À reconnecter : nouveaux droits</i>` : c.echeance?.alerte ? `<i class="cx-etat reco">Expire le ${esc(new Date(c.echeance.expire_le).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</i>` : '<i class="cx-etat ok">Connecté</i>';
  const droit = (c, s) => { const v = c.services?.[s.id] || {}; return `<div class="cx-droit"><span class="lbl">${esc(s.nom)}</span>
    <span class="cx-niv">${v.lecture ? '<i class="cx-etat ok">Lecture</i>' : `<button class="btn sm" data-svc="${esc(c.compte)}|${s.id}">Autoriser la lecture</button>`}
    ${v.ecriture ? '<i class="cx-etat ok">Écriture</i>' : `<button class="btn sm" data-svc="${esc(c.compte)}|${s.id}:ecriture" title="Drive, Docs, Sheets, Tâches : écriture dans tes fichiers privés ; partage, corbeille et fichiers partagés attendent ton clic">Autoriser l’écriture</button>`}</span></div>`; };
  zone.innerHTML = `<h4>Comptes</h4>
    <div class="reg-row"><span><span class="lbl">Client OAuth Google</span><div class="sub">${m.client ? `enregistré (${m.type_client === 'web' ? 'Application Web' : 'Application de bureau, ancienne méthode'})` : 'à créer une fois dans la console Google Cloud (docs/connecter-google-2026-11-29.md)'}<br>Adresse de retour à déclarer : <code>${esc(m.adresse_retour || '')}</code></div></span><label class="btn sm${m.client ? '' : ' primary'}">${m.client ? 'Remplacer le JSON' : 'Choisir le fichier JSON'}<input type="file" id="mail-client" accept=".json,application/json" hidden></label></div>
    ${m.comptes.length ? m.comptes.map(c => `<div class="cx-compte" data-cpt="${esc(c.compte)}">
      <div class="cx-compte-t"><span><b>${esc(c.nom || c.compte)}</b> <span class="muted">· ${esc(c.compte)}${c.adresse ? ` · ${esc(c.adresse)}` : ''}</span></span>${etatCpt(c)}</div>
      ${c.connecte && c.a_reconnecter && !c.expire ? `<div class="sub" style="margin:4px 0">Jacquard a de nouveaux outils (${esc((c.manque || []).join(', '))}) : clique « Reconnecter » et accepte chez Google. Le reste marche déjà.</div>` : ''}
      <div class="cx-compte-b">${c.connecte ? `<button class="btn sm${c.expire || c.echeance?.alerte || c.a_reconnecter ? ' primary' : ''}" data-reco="${esc(c.compte)}">Reconnecter</button>` : `<button class="btn sm primary" data-reco="${esc(c.compte)}" ${m.client ? '' : 'disabled title="Enregistre d’abord le client OAuth"'}>Connecter</button>`}<button class="btn sm" data-ren="${esc(c.compte)}">Renommer</button><button class="btn sm" data-ret="${esc(c.compte)}">Retirer</button></div>
      ${c.connecte ? `<div class="cx-droits"><div class="sub">Droits accordés à Jacquard (Gmail et Agenda toujours ; le reste à la demande, sans défaire ce qui est déjà donné) :</div>${(m.services || []).map(s => droit(c, s)).join('')}</div>` : ''}</div>`).join('') : '<p class="muted">Aucun compte pour l’instant.</p>'}
    <div class="cx-ajout" id="cx-ajout-f"><b>Ajouter un compte</b>
      <div class="choix-f"><select id="cx-fourn" aria-label="Fournisseur"><option value="google">Google</option></select><input id="cx-nom" placeholder="Nom affiché (ex. Perso, Travail)" maxlength="40" autocomplete="off"><button class="btn primary" id="cx-creer" ${m.client ? '' : 'disabled title="Enregistre d’abord le client OAuth"'}>Ajouter et connecter</button></div></div>
    <div id="mail-etape"></div>`;
  const maj = () => rerender ? rerender() : blocComptesGoogle(zone, rerender);
  async function connecter(compte, services = []) {
    try {
      const { url } = await api(`/api/mail/${encodeURIComponent(compte)}/connexion`, { method: 'POST', body: { services } });
      if (m.type_client === 'web') { location.href = url; return; }
      window.open(url, '_blank', 'noopener');
      $('#mail-etape').innerHTML = `<div class="card" style="margin-top:14px"><div class="card-h"><span class="lbl">Dernière étape</span></div>
        <div class="card-s">Google s'est ouvert dans un onglet : choisis le compte, accepte. Tu arrives sur une page « introuvable » dont l'adresse commence par <code>http://127.0.0.1</code> : copie toute cette adresse et colle-la ici.</div>
        <div class="choix-f"><input id="mail-code" placeholder="http://127.0.0.1:53682/?state=…&code=…"><button class="btn sm primary" id="mail-ok">Valider</button></div></div>`;
      $('#mail-ok').onclick = async () => { try { const r = await api('/api/mail/code', { method: 'POST', body: { adresse: $('#mail-code').value } }); toast(`Compte ${r.compte} connecté : ${r.adresse}`); maj(); } catch (err) { toast(err.message, 'bad'); } };
    } catch (err) { toast(err.message, 'bad'); }
  }
  $('#mail-client')?.addEventListener('change', async ev => { const f = ev.target.files[0]; if (!f) return; try { await api('/api/mail/client', { method: 'POST', body: { json: await f.text() } }); toast('Client OAuth enregistré'); } catch (err) { toast(err.message, 'bad'); } maj(); });
  $$('[data-reco]', zone).forEach(b => b.onclick = () => connecter(b.dataset.reco));
  $$('[data-svc]', zone).forEach(b => b.onclick = async () => {
    const [cpt, svc] = b.dataset.svc.split('|');
    if (svc.endsWith(':ecriture') && !await confirmer('Autoriser l’écriture ? Drive, Docs, Sheets, Tâches : Jacquard crée et modifie tes fichiers privés (Drive garde l’historique des versions). Partager, mettre à la corbeille, toucher un fichier partagé, publier : toujours ton clic sur une carte. Google s’ouvre pour ajouter ce droit ; les droits déjà donnés restent.')) return;
    connecter(cpt, [svc]);
  });
  $$('[data-ren]', zone).forEach(b => b.onclick = () => {
    const cpt = m.comptes.find(x => x.compte === b.dataset.ren), carte = b.closest('.cx-compte');
    carte.querySelector('.cx-compte-t').innerHTML = `<span class="choix-f" style="flex:1"><input id="cx-ren-nom" value="${esc(cpt.nom || '')}" maxlength="40"><button class="btn sm primary" id="cx-ren-ok">Enregistrer</button></span>`;
    $('#cx-ren-ok').onclick = async () => { try { await api(`/api/mail/comptes/${encodeURIComponent(cpt.compte)}`, { method: 'PATCH', body: { nom: $('#cx-ren-nom').value } }); } catch (err) { toast(err.message, 'bad'); } maj(); };
  });
  $$('[data-ret]', zone).forEach(b => b.onclick = async () => { if (!await confirmer(`Retirer le compte « ${b.dataset.ret} » ? Son accès Google est oublié par Jacquard (tu peux le rajouter plus tard).`)) return; await api(`/api/mail/comptes/${encodeURIComponent(b.dataset.ret)}`, { method: 'DELETE' }).catch(err => toast(err.message, 'bad')); maj(); });
  $('#cx-creer').onclick = async () => {
    const nom = $('#cx-nom').value.trim(); if (!nom) { toast('Donne un nom au compte', 'bad'); return; }
    try { const r = await api('/api/mail/comptes', { method: 'POST', body: { nom, fournisseur: $('#cx-fourn').value } }); await connecter(r.compte.id); } catch (err) { toast(err.message, 'bad'); }
  };
  if (S.cx?.ajout) { S.cx.ajout = false; $('#cx-nom')?.focus(); }
}
// Réglages › Messagerie (ancien accès, liens existants) : le même bloc de comptes.
async function regMessagerie(el) {
  el.innerHTML = `<h3>Comptes Google</h3><p class="muted" style="margin-top:0">Jacquard lit tes mails, ton agenda, Drive, Docs, Sheets, tâches, contacts et YouTube avec ses propres accès Google : ça marche avec tous les modèles. Il écrit dans tes fichiers Drive privés et tes tâches ; rien ne part, rien n'est partagé ni mis à la corbeille sans ton clic sur la carte. Tout est aussi dans Réglages › Connecteurs.</p><div id="cx-comptes"></div>`;
  blocComptesGoogle($('#cx-comptes'), null);
  const z = document.createElement('div'); z.id = 'reg-bx'; el.append(z); regMessagerieUnifiee(z);
}
// Messagerie unifiée (lot 2) : comptes mail IMAP, Instagram, bot Discord, et accès de l'IA PAR COMPTE.
// Les jetons et mots de passe se saisissent dans Messagerie › « + Ajouter un compte » ; ici : état, nom, retrait, niveau IA.
const NIVEAUX_IA_REG = { aucun: 'Aucun', demande: 'À la demande', auto: 'Suggestions automatiques' };
async function regMessagerieUnifiee(z) {
  let d, cx;
  try { [d, cx] = await Promise.all([api('/api/boite?limite=1'), api('/api/boite/connecteurs')]); }
  catch (e) { z.innerHTML = `<h3>Messagerie unifiée</h3><p class="muted">${esc(e.message)}</p>`; return; }
  const comptes = new Map();
  for (const g of d.comptes_gmail || []) comptes.set(`gmail:${g.id}`.toLowerCase(), `Mail ${g.nom || g.id}`);
  for (const m of d.comptes_mail || []) comptes.set(`mail:${m.id}`, m.nom);
  for (const c of d.totaux?.comptes || []) { const k = (['gmail', 'mail'].includes(c.reseau) ? `${c.reseau}:${c.compte}` : c.reseau).toLowerCase(); if (!comptes.has(k)) comptes.set(k, d.noms_comptes?.[c.reseau] || c.reseau_nom || c.reseau); }
  const niv = d.niveaux_ia || {}, ig = cx.instagram || {}, dc = cx.discord || {};
  z.innerHTML = `<h3>Messagerie unifiée</h3>
    <p class="muted" style="margin-top:0">Comptes lus par la messagerie (toutes les 10 min). Pour en ajouter un ou coller un jeton : <a href="#/messagerie">Messagerie</a> › « + Ajouter un compte ».</p>
    <div class="reg-row"><span><span class="lbl">Instagram</span><div class="sub">${ig.relie ? (ig.a_reconnecter ? 'à reconnecter' : `relié${ig.username ? ` (@${esc(ig.username)})` : ''}${ig.expire_le ? ` · jeton jusqu’au ${esc(new Date(ig.expire_le).toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR')))}` : ''}`) : 'pas relié'}</div></span>${ig.relie ? '<button class="btn sm" data-rbx="ig-retirer">Retirer</button>' : ''}</div>
    <div class="reg-row"><span><span class="lbl">Discord (bot)</span><div class="sub">${dc.relie ? esc(dc.passerelle?.erreur || dc.passerelle?.etat || 'relié') : 'pas relié'}</div></span>${dc.relie ? '<button class="btn sm" data-rbx="dc-retirer">Retirer</button>' : ''}</div>
    ${(cx.imap || []).map(c => `<div class="reg-row"><span><span class="lbl">${esc(c.nom)}</span><div class="sub">${esc(c.adresse)} · ${esc(c.imap?.hote || '')}${c.erreur ? ` · ${esc(c.erreur)}` : ''}</div></span><span><button class="btn sm" data-rbx="imap-renommer" data-id="${esc(c.id)}">Renommer</button> <button class="btn sm" data-rbx="imap-retirer" data-id="${esc(c.id)}">Retirer</button></span></div>`).join('')}
    <h4>Accès de l’IA par compte</h4>
    <p class="muted" style="margin-top:0">Aucun : pas de bouton IA. À la demande : par conversation, sur ton clic. Suggestions automatiques : un petit modèle sans outil propose des réponses à l’ouverture (privé N3 exclu). Tout est noté dans Messagerie › … › « Ce que Jacquard a lu ».</p>
    ${[...comptes].map(([k, nom]) => `<div class="reg-row"><span class="lbl">${esc(nom)}</span><select data-rbx-niv="${esc(k)}" aria-label="Accès de l’IA pour ${esc(nom)}">${Object.entries(NIVEAUX_IA_REG).map(([v, l]) => `<option value="${v}" ${(niv[k] || 'demande') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`).join('') || '<p class="muted">Aucun compte dans la messagerie pour l’instant.</p>'}
    <div id="rbx-notifs">${notifsReglagesHtml([...comptes])}</div>`;
  await chargerNotifs(); const zn = z.querySelector('#rbx-notifs'); if (zn) zn.innerHTML = notifsReglagesHtml([...comptes]);
  z.onchange = async e => {
    if (await gererChangementNotifs(e)) { const x = z.querySelector('#rbx-notifs'); if (x) x.innerHTML = notifsReglagesHtml([...comptes]); return; }
    const s2 = e.target.closest('[data-rbx-niv]'); if (!s2) return;
    try { await api('/api/boite/niveaux-ia', { method: 'POST', body: { compte: s2.dataset.rbxNiv, niveau: s2.value } }); toast(`IA : ${NIVEAUX_IA_REG[s2.value]}`); } catch (err) { toast(err.message, 'bad'); }
    regMessagerieUnifiee(z);
  };
  z.onclick = async e => {
    if (await gererClicNotifs(e)) { const x = z.querySelector('#rbx-notifs'); if (x) x.innerHTML = notifsReglagesHtml([...comptes]); return; }
    const b = e.target.closest('[data-rbx]'); if (!b) return;
    const act = b.dataset.rbx, id = b.dataset.id;
    try {
      if (act === 'ig-retirer' && await confirmer('Retirer Instagram ? Le jeton est effacé ; les messages déjà lus restent.')) await api('/api/boite/connecteurs/instagram', { method: 'DELETE' });
      if (act === 'dc-retirer' && await confirmer('Retirer le bot Discord ? Son jeton est effacé.')) await api('/api/boite/connecteurs/discord', { method: 'DELETE' });
      if (act === 'imap-renommer') { const nom = prompt('Nouveau nom du compte :', (cx.imap || []).find(x => x.id === id)?.nom || id); if (!nom?.trim()) return; await api(`/api/boite/connecteurs/imap/${encodeURIComponent(id)}`, { method: 'PATCH', body: { nom: nom.trim() } }); }
      if (act === 'imap-retirer' && await confirmer('Retirer ce compte mail ? Son mot de passe est effacé ; les mails déjà lus restent.')) await api(`/api/boite/connecteurs/imap/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch (err) { toast(err.message, 'bad'); }
    regMessagerieUnifiee(z);
  };
}

// Réglages › Autorisations : les règles « Toujours autoriser » mémorisées, révocables. Une suppression n'en a jamais.
async function regAutorisations(el) {
  const l = await api('/api/regles-autorisees').catch(() => []);
  el.innerHTML = `<h3>Autorisations mémorisées</h3>
    <p class="muted" style="margin-top:0">Ce que tu as accepté avec « Toujours autoriser ». Elles ne valent que pour une commande simple (sans redirection, tube ni enchaînement), jamais pour une suppression ni pour un élément protégé.</p>
    ${l.length ? l.map((r, i) => `<div class="reg-row"><span><span class="lbl">${r.prefixe ? `<code>${esc(r.prefixe)} …</code>` : `Écrire dans <code>${esc(r.dossier || '')}</code>`}</span><div class="sub">${esc(r.outil)}</div></span><button class="btn sm" data-regle-del="${i}">Retirer</button></div>`).join('') : '<p class="muted">Aucune pour l’instant.</p>'}`;
  $$('[data-regle-del]', el).forEach(b => b.onclick = async () => { await api(`/api/regles-autorisees/${b.dataset.regleDel}`, { method: 'DELETE' }).catch(err => toast(err.message, 'bad')); regAutorisations(el); });
}

// Réglages › Journal du garde : ce que le garde a refusé, ce qu'il t'a demandé et ce que tu as décidé (lecture seule).
const DECISIONS_GARDE = { 'refusé': 'bad', 'demandé': 'warn', 'accordé': 'ok', 'refusé par l’utilisateur': 'bad', 'expiré': 'warn', 'autorisé': 'ok', 'corbeille': 'warn' };
async function regJournalGarde(el, filtre = '') {
  let l = [];
  try { l = (await api('/api/garde/journal?limit=200')).entrees || []; } catch (e) { el.innerHTML = `<h3>Journal du garde</h3><p class="muted">${esc(e.message)}</p>`; return; }
  const vues = filtre ? l.filter(e => e.decision === filtre) : l;
  const date = iso => new Date(iso).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const choix = ['', ...Object.keys(DECISIONS_GARDE).filter(d => l.some(e => e.decision === d))];
  el.innerHTML = `<h3>Journal du garde</h3>
    <p class="muted" style="margin-top:0">Les 200 derniers événements : refus du garde, cartes d’accord et tes décisions, corbeille d’executer_code. Lecture seule.</p>
    <div class="jg-filtres">${choix.map(d => `<button class="btn sm${d === filtre ? ' primary' : ''}" data-jg="${esc(d)}">${d ? esc(d) : 'Tout'} <span class="muted">${d ? l.filter(e => e.decision === d).length : l.length}</span></button>`).join('')}</div>
    ${vues.length ? `<div class="jg-t"><table><tr><th>Date</th><th>Projet · fil</th><th>Outil</th><th>Commande ou cible</th><th>Décision</th><th>Règle</th></tr>${vues.map(e => `<tr>
      <td class="jg-d">${esc(date(e.at))}</td>
      <td>${esc(e.projet_nom || e.projet || '—')}${e.fil_titre || e.fil ? `<div class="sub muted">${esc(e.fil_titre || e.fil)}</div>` : ''}</td>
      <td><code>${esc(String(e.outil || '').replace(/^mcp__jacquard__/, ''))}</code></td>
      <td><code class="jg-c">${esc(e.cible || '')}</code></td>
      <td><span class="jg-dec ${DECISIONS_GARDE[e.decision] || ''}">${esc(e.decision)}</span></td>
      <td class="muted">${esc(e.regle || '')}</td></tr>`).join('')}</table></div>` : '<p class="muted">Rien pour l’instant.</p>'}`;
  $$('[data-jg]', el).forEach(b => b.onclick = () => regJournalGarde(el, b.dataset.jg));
}

// ---------- File « En attente de toi » (panneau de droite) ----------
// Tout ce qui attend l’utilisateur, numéroté Qn, bloquantes en tête, regroupé par projet ; les réponses se donnent ici ou dans le fil.
S.demandes = [];
let demandesT = null;
function loadDemandes() { clearTimeout(demandesT); demandesT = setTimeout(async () => { const [d, a] = await Promise.all([api('/api/demandes').catch(() => S.demandes), api('/api/attente').catch(() => null)]); S.demandes = d; if (a?.taches) S.attenteTaches = a.taches; renderRight(); if (!S.special && S.proj) renderSide(); renderAttentePop(); if (S.tab === 'conv' && !S.special && S.thread) renderConv($('#view')); }, 150); }
// Tâches bloquées ou arrêtées à montrer : celles du serveur (récentes, pas effacées), et encore bloquées d'après la liste
// des tâches en direct (une tâche relancée disparaît tout de suite).
// « T'attend » allégé (06/12, web/attente-tri.js) : une tâche arrêtée par un quota, ou dont le serveur a programmé la reprise,
// va dans « En cours » (reprise) ; seules les autres (échecs répétés hors quota) attendent l’utilisateur, en UNE ligne groupée.
function tachesFond() {
  const etat = new Map((S.tasksAll || []).map(t => [t.id, t.etat]));
  const l = (S.attenteTaches || []).map(t => ({ ...t, etat: etat.get(t.id) ?? t.etat }))
    .filter(t => !t.plus_tard && (['bloque', 'alerte'].includes(t.etat) || (t.reprise_le && t.etat === 'a_faire')));
  return trierTachesFond(l);
}
function tachesAttente() { return tachesFond().aToi; }
function raisonTache(t) {
  const verdict = (S.tasksAll || []).find(x => x.id === t.id)?.verdict ?? t.verdict;
  const texte = bilanVerdictTache(verdict) || t.motif;
  if (texte) return texte;
  if (typeof verdict === 'string' && !/^\s*[[{]/.test(verdict)) return verdict;
  return t.essais != null && t.max_essais != null ? `${t.essais}/${t.max_essais} essais sans réussir` : 'La vérification reste à terminer.';
}
function diagnosticTache(t) {
  const texte = raisonTache(t), court = titreCourt(texte, 120);
  const detail = court.endsWith('…') ? detailsHtml('diagnostic-' + t.id, 'Diagnostic complet', `<p>${esc(texte)}</p>`) : '';
  return `<div class="aq-pq"><span>Pourquoi</span>${esc(court)}</div>${detail}`;
}
// La ligne groupée du panneau : « N tâches de fond n'y arrivent pas » · Tout relancer ; au clic (ou « Voir ») : une ligne par
// tâche (Relancer, Voir le fil, Effacer).
S.dqOuverts = new Set();
function tachesFondHtml() {
  const l = tachesAttente(); if (!l.length) return '';
  const ids = l.map(t => t.id).join(','), ouvert = S.dqOuverts.has('taches');
  const recent = l.map(t => t.updated_at).sort().pop();
  const une = t => `<div class="dq-tl"><span class="dq-n">#${t.id}</span><span class="dq-1t" title="${esc(t.titre)}">${esc(titreCourt(t.titre, 60))}</span><span class="dq-age">${ago(t.updated_at)}</span>
      <div class="dq-tl-pq muted">${diagnosticTache(t)}</div>
      <div class="dq-b"><button class="btn sm" data-task-run="${t.id}">Relancer</button>${t.thread_id ? `<button class="btn sm ghost" data-goto-thread="${esc(t.project_id)}:${esc(t.thread_id)}">Voir le fil</button>` : ''}${gestesTacheHtml(t)}<button class="btn sm ghost" data-effacer-tache="${t.id}" title="Sortir de la liste (la tâche reste dans Tâches)">Effacer</button></div></div>`;
  return `<div class="dq dq-c dq-taches ouverte${ouvert ? ' ouvert' : ''}" data-dq-row="taches"><div class="dq-1" data-dq-pli="taches" role="button" tabindex="0" aria-expanded="${ouvert}">${ic('task')}<span class="dq-1t">${esc(texteTachesFond(l.length))}</span><span class="dq-age">${recent ? ago(recent) : ''}</span><button class="btn sm primary" data-taches-relancer="${ids}">Tout relancer</button><button class="btn sm ghost dq-voir" data-dq-pli="taches">${ouvert ? 'Masquer' : 'Voir'}</button></div>
    <div class="dq-plus">${l.map(une).join('')}</div></div>`;
}
// « Tout relancer » : une relance par tâche (même route que « Relancer »), l'une après l'autre.
document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-taches-relancer]'); if (!b || b.disabled) return;
  e.preventDefault(); e.stopPropagation(); b.disabled = true;
  let ok = 0, ko = 0;
  for (const id of b.dataset.tachesRelancer.split(',').filter(Boolean)) {
    try { await api(`/api/tasks/${id}/lancer`, { method: 'POST', body: { sel: S.sel } }); ok++; } catch { ko++; }
  }
  toast(`${ok} tâche${ok > 1 ? 's' : ''} relancée${ok > 1 ? 's' : ''}${ko ? ` · ${ko} en erreur` : ''}`, ko ? 'bad' : undefined);
  loadTasksAll(); loadDemandes();
});
// Une ligne d'attente (panneau) : un clic sur la ligne (hors bouton) déplie le détail et les autres boutons ; « Répondre » /
// « Choisir » déplient et placent le curseur. L'état déplié est gardé d'un rendu à l'autre (S.dqOuverts).
function basculerDq(cle, ouvrir) {
  const ouvert = ouvrir ?? !S.dqOuverts.has(cle);
  if (ouvert) S.dqOuverts.add(cle); else S.dqOuverts.delete(cle);
  document.querySelectorAll(`#right [data-dq-row="${CSS.escape(cle)}"]`).forEach(r => {
    r.classList.toggle('ouvert', ouvert); r.querySelector('.dq-1')?.setAttribute('aria-expanded', String(ouvert));
    const v = r.querySelector('.dq-1 .dq-voir'); if (v) v.textContent = ouvert ? 'Masquer' : 'Voir';
  });
  return ouvert;
}
document.addEventListener('click', e => {
  const o = e.target.closest?.('#right [data-dq-ouvrir]');
  if (o) { e.preventDefault(); basculerDq(o.dataset.dqOuvrir, true); const r = o.closest('[data-dq-row]'); (r?.querySelector('.dq-plus textarea, .dq-plus [data-choix], .dq-plus button'))?.focus({ preventScroll: true }); return; }
  const p = e.target.closest?.('#right [data-dq-pli]');
  if (!p) return;
  if (e.target.closest('button, a, textarea, input, select') && !e.target.closest('.dq-voir')) return;
  e.preventDefault(); basculerDq(p.dataset.dqPli);
});
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('#right .dq-1[data-dq-pli]')) { e.preventDefault(); basculerDq(e.target.dataset.dqPli); } });
document.addEventListener('click', e => { const b = e.target.closest?.('[data-go-attente]'); if (!b) return; ouvrirAttente(b.dataset.goAttente); });
const TYPE_DEMANDE = { geste: ['task', 'À faire'], question: ['chat', 'Question'], relecture: ['file', 'À relire'], accord: ['shield', 'Accord'], budget: ['chart', 'Budget (ancien)'], pause: ['shield', 'Fil en pause'], permission: ['shield', 'Accord'], suppression: ['x', 'Suppression'], envoi: ['mail', 'Message'], choix: ['chat', 'Question'], competence: ['brain', 'Skill proposée'], workflow: ['task', 'Workflow à valider'] };
// Élément déposé par un agent (demander_a_utilisateur) : texte, commande et où elle tourne, lien, coche automatique.
const OU_ATTENTE = { pc: 'sur ton PC', nas: 'sur le NAS (Jacquard)', bac: 'dans le bac à sable du projet', manuel: 'à taper toi-même' };
function attenteCorps(d, compact) {
  const lien = d.lien ? (/^https?:\/\//.test(d.lien) ? `<a href="${esc(d.lien)}" target="_blank" rel="noopener noreferrer">${esc(d.lien)}</a>` : /^#?\/?#\//.test(d.lien) || d.lien.startsWith('#/') ? `<a href="${esc(d.lien.replace(/^\/?/, ''))}">${esc(d.lien)}</a>` : `<code>${esc(d.lien)}</code>`) : '';
  return `${d.texte && !compact ? `<div class="aq-texte">${esc(d.texte)}</div>` : ''}
    ${d.commande ? `<div class="aq-cmd"><span class="muted">${esc(libelleCommande(d))}</span><pre class="perm-cible">${esc(d.commande)}</pre><button class="btn sm ghost" data-copier="${esc(d.commande)}">Copier</button>${dernierEssaiHtml(d)}${d.statut === 'ouverte' && d.indispo ? `<div class="aq-note">${esc(d.indispo.replace(/^./, c => c.toUpperCase()))} : copie la commande.</div>` : d.statut === 'ouverte' && d.installe ? '<div class="aq-note">Elle installe l’appli Jacquard du PC : Jacquard ne peut pas la lancer lui-même, copie-la.</div>' : ''}</div>` : ''}
    ${lien ? `<div class="aq-l"><span>Lien</span>${lien}</div>` : ''}
    ${d.verification && d.statut === 'ouverte' ? `<div class="aq-note">Se coche tout seul quand ${esc(d.verification)}.</div>` : ''}`;
}
// Commande d'un élément : « à taper toi-même » si l'exécuteur ciblé n'est pas joignable maintenant (aucun PC associé…) ou
// si la commande installe l'exécuteur lui-même ; le serveur dit ce qui est exécutable (executable), en direct (SSE).
const peutExecuter = d => !!d.commande && ['pc', 'nas', 'bac'].includes(d.ou) && d.executable !== false && !d.indispo;
// Dernière exécution (07/12 soir, Q257) : état, raison et sortie complète, repliée ; sans elle, un échec ne se lisait pas.
function dernierEssaiHtml(d) {
  const x = d.derniere_execution; if (!x || x.etat === 'fait') return '';
  const quand = x.le ? hhmm(x.le) : '';
  const titre = x.etat === 'accord' ? 'Le garde a demandé ton accord' : x.etat === 'laisse' ? 'Laissée pour toi' : 'Dernier essai en échec';
  return `<details class="aq-essai"><summary>${esc(titre)}${quand ? ` · ${esc(quand)}` : ''}${x.par ? ` · ${esc(x.par)}` : ''}</summary>${x.info ? `<div class="aq-note">${esc(x.info)}</div>` : ''}${x.sortie ? `<pre class="perm-cible">${esc(x.sortie)}</pre>` : ''}</details>`;
}
function libelleCommande(d) {
  if (peutExecuter(d)) return `Commande ${OU_ATTENTE[d.ou] || ''}`;
  const lieu = (d.ou_prevu || d.ou) === 'pc' || d.installe ? ' sur ton PC' : (d.ou_prevu || d.ou) === 'nas' ? ' sur le NAS' : '';
  return `Commande à taper toi-même${lieu}`;
}
const ATT_EN_VOL = new Set(); // éléments dont une action est en cours d'envoi : un seul appel (et un seul toast) à la fois
// Phrase exigée (07/12, panneau fluide) : « Copier » ouvre le fil avec la phrase exacte dans la saisie ; tu l'envoies (Entrée).
const boutonPhrase = (d, taille) => d.phrase && d.thread_id ? `<button class="btn ${taille} primary" data-att-copier-phrase="${d.id}" title="Ouvre le fil avec cette phrase dans la saisie : il ne reste qu’à appuyer sur Entrée">Copier « ${esc(d.phrase)} »</button>` : '';
function attenteBoutons(d, taille, surPlace = false, opts = {}) {
  if (d.statut !== 'ouverte') return '';
  return attenteBoutonsBase(d, taille, surPlace) + gestesHtml(d, taille, opts);
}
function attenteBoutonsBase(d, taille, surPlace = false) {
  if (boutonPhrase(d, taille)) return `${boutonPhrase(d, taille)}<button class="btn ${taille}" data-att="${d.id}:plus_besoin" title="Plus besoin : l’agent est prévenu">Plus besoin</button>`;
  const vol = ATT_EN_VOL.has(String(d.id));
  const ex = peutExecuter(d) ? `<button class="btn ${taille} primary" data-att="${d.id}:executer"${d.execution === 'en_cours' || vol ? ' disabled' : ''} title="La commande passe par le garde ; s'il demande ton accord, elle part dans la file d'accords">${d.execution === 'en_cours' || vol ? 'Exécution…' : `Exécuter ${d.ou === 'pc' ? 'sur le PC' : d.ou === 'nas' ? 'sur le NAS' : 'dans le bac'}`}</button>` : '';
  const rep = d.type === 'question' ? `<textarea class="aq-rep" rows="${surPlace ? 1 : 2}" placeholder="Ta réponse (elle part dans le fil, qui reprend)" aria-label="Ta réponse à Q${d.id}"></textarea><button class="btn ${taille} primary" data-att="${d.id}:repondre">Répondre</button>` : '';
  // Accord ou question : un clic suffit (Valider / Refuser), même route que « Répondre » ; « Fait » reste pour les gestes.
  const plusieurs = d.type === 'question' && pointsQuestion(d.texte).length >= 2;
  if (d.type === 'accord' || d.type === 'question') return `${rep}<button class="btn ${taille} primary" data-att="${d.id}:valider" title="${plusieurs ? 'Oui à tous les points' : 'Oui'} : l’agent est prévenu et continue">${plusieurs ? 'Valider tout' : 'Valider'}</button><button class="btn ${taille}" data-att="${d.id}:refuser" title="${plusieurs ? 'Non à tous les points' : 'Non'} : l’agent est prévenu et ne le fait pas">${plusieurs ? 'Tout refuser' : 'Refuser'}</button>`;
  return `${rep}${ex}<button class="btn ${taille}${!ex && !rep ? ' primary' : ''}" data-att="${d.id}:fait" title="C’est fait : l’agent est prévenu">Fait</button>`;
}
// Compteur de tout ce qui attend : onglet, cloche, titre de l'onglet du navigateur, icône de l'appli (téléphone, bureau).
function majBadge(n) {
  const base = document.title.replace(/^\(\d+\+?\)\s*/, ''), txt = n > 99 ? '99+' : String(n);
  const t = n ? `(${txt}) ${base}` : base; if (document.title !== t) document.title = t;
  try { if (n) navigator.setAppBadge?.(n)?.catch?.(() => {}); else navigator.clearAppBadge?.()?.catch?.(() => {}); } catch {}
  try { window.jacquardDesktop?.badge?.(n); } catch {}
}
document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-att-traiter]'); if (!b || b.disabled) return;
  b.disabled = true;
  try { const r = await api('/api/attente/traiter', { method: 'POST', body: {} }); toast(r.faits.length ? `Jacquard a fait ${r.faits.map(x => 'Q' + x.id).join(', ')}` : 'Rien que Jacquard puisse faire seul : le reste t’attend'); }
  catch (err) { toast(err.message, 'bad'); }
  finally { b.disabled = false; loadDemandes(); }
});
// « Copier « phrase » » : ouvre le fil de la carte, la phrase exacte dans la saisie (comme « En parler à Jacquard »). L’utilisateur
// l'envoie lui-même ; le serveur ferme la carte à la réception (attente.phraseRecue).
document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-att-copier-phrase]'); if (!b) return;
  const d = (S.demandes || []).find(x => String(x.id) === b.dataset.attCopierPhrase); if (!d?.phrase || !d.thread_id) return;
  if (S.attentePop) fermerAttente();
  go({ pid: d.project_id, tid: d.thread_id });
  setTimeout(() => { const i = $('#input'); if (!i) return; i.value = d.phrase; grow(); i.focus(); i.setSelectionRange(i.value.length, i.value.length); toast('Phrase dans la saisie : appuie sur Entrée pour l’envoyer'); }, 300);
});
document.addEventListener('click', e => { const b = e.target.closest?.('[data-copier]'); if (!b) return; navigator.clipboard?.writeText(b.dataset.copier).then(() => toast('Commande copiée'), () => toast('Copie impossible', 'bad')); });
document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-att]'); if (!b) return;
  const [id, action] = b.dataset.att.split(':');
  const boite = b.closest('.aq, .dq'), texte = boite?.querySelector('.aq-rep')?.value || '';
  if (action === 'repondre' && !texte.trim()) return toast('Écris ta réponse d’abord', 'warn');
  if (ATT_EN_VOL.has(id)) return; // double clic, ou même élément cliqué dans le panneau et dans la vue : un seul appel
  ATT_EN_VOL.add(id);
  document.querySelectorAll(`[data-att^="${id}:"]`).forEach(x => x.disabled = true);
  boite?.querySelectorAll('button').forEach(x => x.disabled = true);
  const libelleAvant = b.textContent;
  if (action === 'executer') b.textContent = 'Exécution…';
  try {
    const r = await api(`/api/attente/${id}`, { method: 'POST', body: { action, texte } });
    toast(action === 'valider' ? 'Validé : l’agent est prévenu' : action === 'refuser' ? 'Refusé : l’agent est prévenu' : action === 'fait' ? `Q${id} cochée` : action === 'plus_besoin' ? `Q${id} écartée` : action === 'repondre' ? 'Réponse envoyée : le fil reprend'
      : r.etat === 'fait' ? `Q${id} faite : commande réussie` : r.etat === 'accord' ? `Le garde demande ton accord : Q${r.demande}` : `Échec : ${r.info || 'commande en échec'}`, r.etat === 'echec' ? 'bad' : r.etat === 'accord' ? 'warn' : undefined);
  } catch (err) {
    if (err.status === 409 || err.data?.deja_repondu) { toast(err.message, 'warn'); griserCarteRepondue(b, err.message, err.data?.option_choisie || ''); }
    else toast(err.message, 'bad');
  }
  finally {
    ATT_EN_VOL.delete(id);
    // La carte du fil n'est pas toujours redessinée par loadDemandes : on rend le bouton tel quel (07/12 soir, Q257 restée
    // sur « Exécution… » alors que le serveur avait fini). Un élément fermé est grisé par le rafraîchissement.
    if (b.isConnected && action === 'executer') b.textContent = libelleAvant;
    document.querySelectorAll(`[data-att^="${id}:"]`).forEach(x => x.disabled = false);
    boite?.querySelectorAll('button').forEach(x => x.disabled = false);
  }
  loadDemandes();
});
// Case « Demandes » du panneau (30/11/2026) : les demandes ouvertes triées (web/demandes-boite.js), regroupées par fil. Les
// importantes d'abord (Valider / Refuser / Répondre en un clic sur les cartes existantes, ou ouvrir le fil) ; les mineures
// restent chez leur fil parent (N+1), repliées et non comptées.
function demandesBoite() {
  const B = boiteDemandes((S.demandes || []).filter(d => !enPlusTard(d)), { titreDe: id => (S.orch?.noeuds || []).find(n => n.id === id)?.titre || null });
  const groupe = g => {
    const ou = g.thread_id ? `<button class="lien-btn pd-dgrp-fil" data-goto-thread="${esc(g.project_id)}:${esc(g.thread_id)}">Ouvrir le fil</button>` : '';
    const nom = g.fil || projById(g.project_id)?.name || 'Sans fil';
    const sous = g.raisons.length ? esc(g.raisons.join(' · ')) : g.n1 ? `chez « ${esc(g.n1.titre || 'le fil parent')} »` : '';
    const dbl = g.masques?.length ? ` · ${g.masques.length} doublon${g.masques.length > 1 ? 's' : ''} masqué${g.masques.length > 1 ? 's' : ''}` : '';
    // En-tête discrète (06/12) : le nom du fil et le nombre ; les raisons au survol.
    return `<div class="pd-dgrp"><div class="pd-dgrp-h" title="${sous ? sous.replace(/"/g, '&quot;') : ''}"><span class="pd-dgrp-n">${esc(nom)}</span>${g.demandes.length > 1 ? `<span class="muted"> · ${g.demandes.length}</span>` : ''}<span class="muted">${dbl}</span><span class="grow"></span>${ou}</div>${demandesHtml(true, new Set(g.demandes.map(d => d.id)), true)}</div>`;
  };
  return { ...B, html: B.importantes.map(groupe).join(''), nPlusTard: plusTardListe().length,
    htmlAttendre: (B.attendre.length ? `<details class="pd-plus pd-attendre" data-pd-sec="dem-attendre"><summary>Peut attendre (${B.nAttendre})</summary><div class="muted pd-attendre-n">Rien d’urgent, ouvert depuis plus de 24 h : non compté.</div>${B.attendre.map(groupe).join('')}</details>` : '') + plusTardHtml(),
    htmlMineures: B.mineures.length ? `<details class="pd-plus" data-pd-sec="dem-min"><summary>${B.nMineures} mineure${B.nMineures > 1 ? 's' : ''} chez le fil parent (non comptée${B.nMineures > 1 ? 's' : ''})</summary>${B.mineures.map(groupe).join('')}</details>` : '' };
}
// Une demande sur UNE ligne dans « T'attend » (06/12) : icône, Qn, titre court, âge, UN bouton principal (Valider, Autoriser,
// Fait, Répondre…). Le reste (résumé, commande, Refuser, Effacer, Voir le fil) au clic sur la ligne. Mêmes boutons, mêmes
// routes que la carte complète : rien ne change pour l'accord en un clic ni pour la saisie de « Répondre ».
function principalDemande(d) {
  if (d.statut !== 'ouverte') return '';
  if (d.differee) return d.renforce ? `<button class="btn sm primary" data-go-attente="${d.id}">Confirmer…</button>` : `<button class="btn sm${d.type === 'suppression' ? ' danger' : ' primary'}" data-dq-rep="${d.id}:oui">Valider</button>`;
  if (d.type === 'permission' || d.type === 'suppression') return (S.permissions || []).find(p => p.id === d.detail?.id)?.renforce ? `<button class="btn sm primary" data-dq-ouvrir="${d.id}">Voir</button>` : `<button class="btn sm${d.type === 'suppression' ? ' danger' : ' primary'}" data-dq-perm="${esc(d.detail?.id)}:oui">Autoriser</button>`;
  if (d.attente) {
    if (boutonPhrase(d, 'sm')) return boutonPhrase(d, 'sm');
    if (d.type === 'question') return `<button class="btn sm primary" data-dq-ouvrir="${d.id}">Répondre</button>`;
    if (d.type === 'accord') return `<button class="btn sm primary" data-att="${d.id}:valider"${ATT_EN_VOL.has(String(d.id)) ? ' disabled' : ''}>Valider</button>`;
    return `<button class="btn sm primary" data-att="${d.id}:fait"${ATT_EN_VOL.has(String(d.id)) ? ' disabled' : ''} title="C’est fait : l’agent est prévenu">Fait</button>`;
  }
  if (d.type === 'pause' && d.thread_id) return `<button class="btn sm primary" data-reprendre="${esc(d.thread_id)}">Reprendre</button>`;
  if (d.type === 'workflow') return `<button class="btn sm primary" data-dq-wf="${esc(d.detail?.project_id)}|${esc(d.detail?.nom)}">Relire</button>`;
  if (d.type === 'competence') return `<button class="btn sm primary" data-skill-prop="${esc(d.detail?.proposition)}">Décider</button>`;
  if (d.type === 'envoi' && d.thread_id) return `<button class="btn sm primary" data-goto-thread="${esc(d.project_id)}:${esc(d.thread_id)}">Ouvrir</button>`;
  if (d.type === 'choix') return `<button class="btn sm primary" data-dq-ouvrir="${d.id}">Choisir</button>`;
  return `<button class="btn sm" data-dq-ouvrir="${d.id}">Voir</button>`;
}
function ligneCompacte(d, icn, lib, act, voir, corps) {
  const cle = String(d.id), ouvert = S.dqOuverts.has(cle);
  const titre = d.resume?.phrase || d.titre || lib;
  return `<div class="dq dq-c ${esc(d.priorite || '')} ${esc(d.statut)}${ouvert ? ' ouvert' : ''}" data-dq-row="${cle}" data-type="${esc(d.type)}" data-pid="${esc(d.project_id || '')}">`
    + `<div class="dq-1" data-dq-pli="${cle}" role="button" tabindex="0" aria-expanded="${ouvert}" title="${esc(lib)} : ${esc(titre)}">${ic(icn)}<span class="dq-n">Q${d.id}</span><span class="dq-1t">${esc(titreCourt(titre))}</span><span class="dq-age">${d.statut === 'ouverte' ? ago(d.cree_le) : ''}</span>${principalDemande(d)}</div>`
    + `<div class="dq-plus"><div class="dq-lib muted">${esc(lib)}</div>${corps}${act || voir ? `<div class="dq-b">${act}${voir}</div>` : ''}</div></div>`;
}
function demandesHtml(panneau = false, sel = null, compact = false) {
  const ouv = (S.demandes || []).filter(d => d.statut === 'ouverte' && !enPlusTard(d) && (!sel || sel.has(d.id))), hist = (S.demandes || []).filter(d => d.statut !== 'ouverte').slice(0, 10);
  const ligne = d => {
    const [icn, lib] = TYPE_DEMANDE[d.type] || ['dots', d.type];
    const ou = `${esc(projById(d.project_id)?.name || d.project_id || '')}`;
    let act = '';
    if (d.statut === 'ouverte') {
      if (d.differee) act = d.renforce ? `<button class="btn sm primary" data-go-attente="${d.id}">Confirmer…</button><button class="btn sm" data-dq-rep="${d.id}:non">Refuser</button>` : `<button class="btn sm${d.type === 'suppression' ? ' danger' : ' primary'}" data-dq-rep="${d.id}:oui">Valider</button><button class="btn sm" data-dq-rep="${d.id}:non">Refuser</button>`;
      else if (d.type === 'permission' || d.type === 'suppression') act = (S.permissions || []).find(p => p.id === d.detail?.id)?.renforce ? `<span class="muted">Action importante : confirme sur la carte du fil.</span><button class="btn sm" data-dq-perm="${esc(d.detail?.id)}:non">Refuser</button>` : `<button class="btn sm${d.type === 'suppression' ? ' danger' : ' primary'}" data-dq-perm="${esc(d.detail?.id)}:oui">Autoriser</button><button class="btn sm" data-dq-perm="${esc(d.detail?.id)}:non">Refuser</button>`;
      else if (d.attente) act = attenteBoutons(d, 'sm');
      else if (d.type === 'pause' && d.thread_id) act = boutonReprendre(d.thread_id);
      else if (d.type === 'workflow') act = `<button class="btn sm primary" data-dq-wf="${esc(d.detail?.project_id)}|${esc(d.detail?.nom)}">Relire et valider</button>`;
      else if (d.type === 'competence') act = `<button class="btn sm primary" data-skill-prop="${esc(d.detail?.proposition)}">Voir et décider</button>`;
      else if (d.type === 'choix') act = (d.options || []).map((o, i) => `<button class="btn sm${String(i + 1) === d.recommandation ? ' primary' : ''}" data-choix="${d.detail?.message}|${i + 1}" title="${esc(o.detail || '')}">${i + 1}. ${esc(o.titre)}</button>`).join('');
    }
    const voir = d.thread_id ? `<button class="btn sm ghost" data-goto-thread="${esc(d.project_id)}:${esc(d.thread_id)}">${d.type === 'envoi' && d.statut === 'ouverte' ? 'Ouvrir le message' : 'Voir le fil'}</button>` : '';
    if (d.statut === 'ouverte') act += `${d.attente ? '' : gestesHtml(d, 'sm')}<button class="btn sm ghost" data-effacer="${d.id}" title="Sortir de la liste sans rien faire (un accord effacé est refusé)">Effacer</button>`;
    const corps = `${(() => { let ap = {}; try { ap = JSON.parse(d.detail?.apercu || '{}') || {}; } catch {}   // l'API rend « apercu » (JSON) à la place de « input »
        const pc = /^Sur ton PC, dans (.+?) : ([\s\S]+)$/.exec(d.detail?.cible || d.titre || '');
        const cmd = d.resume && (ap.commande || ap.command || d.detail?.input?.commande || d.detail?.input?.command || pc?.[2]); const dos = ap.dossier || d.detail?.input?.dossier || pc?.[1];
        return cmd ? `<div class="dq-titre dq-code" title="${esc(d.titre)}">${esc(cmd)}</div>${dos ? `<div class="dq-ou" title="${esc(dos)}">dans ${esc(String(dos).split(/[\\/]/).filter(Boolean).slice(-2).join('\\'))}</div>` : ''}`
          : `<div class="dq-titre${d.resume ? ' dq-code' : ''}" title="${esc(d.detail?.cible || d.titre)}">${esc(d.titre)}</div>`; })()}${d.resume && d.statut === 'ouverte' ? resumeCourtHtml(d) : ''}${d.attente && d.statut === 'ouverte' ? attenteCorps(d, true) : ''}<div class="dq-ou">${ou}</div>`;
    if (compact) return ligneCompacte(d, icn, lib, act, voir, corps);
    return `<div class="dq ${d.priorite} ${d.statut}" data-type="${esc(d.type)}" data-pid="${esc(d.project_id || '')}"><div class="dq-h"><span class="dq-n">Q${d.id}</span>${ic(icn)}<span class="dq-t">${esc(lib)}</span><span class="grow"></span><span class="muted">${d.statut === 'ouverte' ? ago(d.cree_le) : esc(d.reponse || { repondue: 'répondue', expiree: 'expirée', annulee: 'annulée' }[d.statut] || ETAT_ACCORD[d.statut] || '')}</span></div>${corps}${act || voir ? `<div class="dq-b">${act}${voir}</div>` : ''}</div>`;
  };
  const n = compteAttente();
  if (panneau) return ouv.map(ligne).join('');
  return (n ? `<div class="dq-tete"><span class="muted">${n} chose${n > 1 ? 's' : ''} à décider</span><button class="btn sm ghost" data-effacer-tout>Tout effacer</button></div>` : '')
    + (ouv.length ? ouv.map(ligne).join('') : (tachesAttente().length ? '' : '<p class="muted" style="margin:4px 2px 10px">Rien n’attend ta réponse.</p>'))
    + (hist.length ? `<details class="dq-hist"><summary>Déjà traitées (${hist.length})</summary>${hist.map(ligne).join('')}</details>` : '');
}
// ---------- « En attente de toi » : petit panneau par-dessus le fil ----------
// Ancré sous la cloche (haut à droite) ; feuille en bas sur téléphone. Il ne remplace jamais la vue : le fil reste
// visible derrière, « Ouvrir le fil » l'ouvre sans fermer le panneau (sauf sur téléphone, où la feuille le cacherait).
// Fermeture : clic dehors, Échap, croix ou cloche. L'ancienne adresse #/attente/Qn ouvre ce panneau sur la vue courante.
configurerAbsence({ api, esc, toast, surRetour: () => { loadDemandes(); ouvrirAttente(); } });
function majAbsenceHaut() { const z = $('#abs-haut'); if (z) z.innerHTML = boutonAbsenceHtml(); }
surAbsence(majAbsenceHaut);
document.addEventListener('click', e => { gererClicAbsence(e); });
document.addEventListener('submit', e => { gererSubmitAbsence(e); }, true);
majAbsenceHaut();
setInterval(() => { if (CONNECTE && !document.hidden) chargerAbsence(); }, 60e3);
// Notifications de messages (06/12, web/notifs-messages.js). « T'attend » ne montre que ce qui attend un geste ; les
// nouveautés vont dans la section repliée « Quoi de neuf », en bas du panneau de la cloche (07/12 : ni onglet ni
// changement du panneau de droite « Fils », dont la structure et la largeur restent celles d'avant). Un point bleu sur
// la cloche signale des nouveautés non vues (il ne bat pas en silencieux) ; l'interrupteur « Notifications / Silencieux »
// est dans cette section, sur la page Messagerie et dans Réglages.
configurerNotifs({ api, esc, toast, confirmer: t => confirmer(t), aller: h => { fermerAttente(); if (TEL() || TIROIR_DROIT()) document.body.classList.remove('right-open'); location.hash = h; } });
function quoiDeNeufSection() {
  const N = etatNotifs(), ouvert = ATT_DEPLIES.has('neuf');
  return `<details class="aq-det ap-neuf" data-det="neuf"${ouvert ? ' open' : ''}><summary>Quoi de neuf${N.non_vues ? `<b class="ap-neuf-n" title="${N.non_vues} nouveauté${N.non_vues > 1 ? 's' : ''} non vue${N.non_vues > 1 ? 's' : ''}">${N.non_vues > 99 ? '99+' : N.non_vues}</b>` : ''}</summary><div id="pd-neuf-z">${quoiDeNeufHtml()}</div></details>`;
}
function majNotifsHaut() {
  const N = etatNotifs();
  $$('.attente-btn').forEach(c => { c.classList.toggle('a-neuf', N.non_vues > 0); c.classList.toggle('bat', N.non_vues > 0 && !N.silence.actif); });
  if (S.attentePop) { attentePopHtml = ''; renderAttentePop(); }
}
// Section dépliée : les nouveautés sont marquées vues au bout de 2,5 s (comme l'ancien onglet).
document.addEventListener('toggle', e => {
  const d = e.target; if (!(d instanceof Element) || !d.matches('#attente-pop details[data-det="neuf"]') || !d.open) return;
  chargerNotifs().then(() => setTimeout(() => { if (S.attentePop && d.isConnected && d.open) marquerToutVu(); }, 2500));
}, true);
surNotifs(majNotifsHaut);
document.addEventListener('click', e => {
  if (e.target.closest?.('#pd-neuf-z')) { gererClicNotifs(e); return; }
  const N = etatNotifs(); // menu des durées ouvert ailleurs (page Messagerie, Réglages) : un clic dehors le ferme
  if (N.menuSilence && !e.target.closest?.('.nm-sil-zone')) { N.menuSilence = false; majNotifsHaut(); }
});
// Pas de lecture au chargement de la page (07/12) : la première lecture ouvre la boîte côté serveur, ce qui bloquait le
// serveur plus d'une seconde juste au démarrage (t22). Lecture à l'ouverture de la cloche, sur l'événement « boite-notif »,
// sur la page Messagerie (web/boite.js), puis toutes les 2 min.
setInterval(() => { if (!document.hidden) chargerNotifs(); }, 120e3);
S.attentePop = false;
const ATT_DEPLIES = new Set(); // commandes / détails dépliés (gardés d'un rafraîchissement à l'autre)
let attentePopHtml = '';
function placerAttente() {
  const el = $('#attente-pop'); if (!el || el.hidden) return;
  if (TEL()) { el.style.top = el.style.right = el.style.maxHeight = ''; return; }
  const cloche = [...document.querySelectorAll('.attente-btn')].find(b => b.offsetParent);
  const r = cloche?.getBoundingClientRect();
  const top = r ? Math.round(r.bottom + 6) : 52, droite = r ? Math.max(8, Math.round(innerWidth - r.right - 6)) : 12;
  el.style.top = top + 'px'; el.style.right = droite + 'px'; el.style.maxHeight = `${Math.max(240, innerHeight - top - 12)}px`;
}
function ouvrirAttente(focus = null) {
  const el = $('#attente-pop'); if (!el) return;
  S.focusDemande = focus; S.focusVu = null; S.attentePop = true;
  const deja = !el.hidden;
  if (!deja) el.innerHTML = ''; // réouverture : en haut de la liste (ou sur la demande visée), pas où on l'avait laissée
  el.hidden = false; $('#attente-voile')?.removeAttribute('hidden');
  $$('.attente-btn').forEach(b => b.setAttribute('aria-expanded', 'true'));
  attentePopHtml = ''; placerAttente(); renderAttentePop();
  if (!deja) { loadDemandes(); loadTasksAll(); chargerNotifs(); requestAnimationFrame(() => (el.querySelector('.aq.focus [data-dq-rep], .aq.focus [data-att]') || el.querySelector('.ap-fermer'))?.focus({ preventScroll: true })); }
}
function fermerAttente() {
  const el = $('#attente-pop'); if (!el || el.hidden) return;
  S.attentePop = false; S.focusDemande = null;
  el.hidden = true; $('#attente-voile')?.setAttribute('hidden', '');
  $$('.attente-btn').forEach(b => b.setAttribute('aria-expanded', 'false'));
}
addEventListener('resize', () => placerAttente());
document.addEventListener('click', e => {
  if (e.target.closest?.('[data-attente-ouvrir]')) { e.preventDefault(); return S.attentePop ? fermerAttente() : ouvrirAttente(); }
  if (e.target.closest?.('[data-attente-fermer]')) { e.preventDefault(); return fermerAttente(); }
  const lien = e.target.closest?.('a[href^="#/attente"]');
  if (lien) { e.preventDefault(); return ouvrirAttente(lien.getAttribute('href').split('/')[2] || null); }
  const pli = e.target.closest?.('[data-pli]');
  if (pli) { const k = pli.dataset.pli; ATT_DEPLIES.has(k) ? ATT_DEPLIES.delete(k) : ATT_DEPLIES.add(k); pli.classList.toggle('deplie', ATT_DEPLIES.has(k)); attentePopHtml = ''; return; }
  // Clic en dehors du panneau (le chemin du clic est figé à l'envoi : un bouton redessiné entre-temps compte encore comme dedans).
  if (!S.attentePop) return;
  if (e.target.closest?.('[data-go-attente]')) return; // le bouton qui vient d'ouvrir le panneau (écouteur plus haut) ne doit pas le refermer aussitôt
  const chemin = e.composedPath ? e.composedPath() : [];
  const dedans = chemin.some(n => n instanceof Element && (n.id === 'attente-pop' || n.id === 'modal' || n.id === 'boite' || n.id === 'toasts' || n.id === 'popover' || n.classList.contains('attente-btn')));
  if (!dedans) fermerAttente();
});
// « Ouvrir le fil » depuis le panneau : sur téléphone la feuille se replie (elle cacherait le fil), ailleurs elle reste.
document.addEventListener('click', e => { if (TEL() && S.attentePop && e.target.closest?.('#attente-pop [data-goto-thread]')) setTimeout(fermerAttente, 0); });
const heureCourte = iso => { if (!iso) return ''; const d = new Date(iso), auj = new Date().toDateString() === d.toDateString(); return d.toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { timeZone: 'Europe/Paris', ...(auj ? {} : { day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit' }); };
// Bloc replié sur deux lignes (commande, cible, texte) ; un clic le déplie.
const pliHtml = (cle, texte, cls = 'perm-cible') => `<pre class="${cls} aq-pli${ATT_DEPLIES.has(cle) ? ' deplie' : ''}" data-pli="${esc(cle)}" title="Cliquer pour déplier ou replier">${esc(texte)}</pre>`;
const detailsHtml = (cle, titre, contenu) => contenu ? `<details class="aq-det" data-det="${esc(cle)}"${ATT_DEPLIES.has(cle) ? ' open' : ''}><summary>${esc(titre)}</summary>${contenu}</details>` : '';
function attenteCarte(d) {
  const [icn, lib] = TYPE_DEMANDE[d.type] || ['dots', d.type];
  const ouverte = d.statut === 'ouverte';
  // Une publication extérieure conserve sa présentation complète ; la liste ordinaire se résume aussi sur PC.
  const compact = !d.pr;
  let corps = '', act = '', plus = '';
  if (d.differee || d.type === 'permission' || d.type === 'suppression') {
    const cible = d.detail?.cible && d.detail.cible !== d.titre ? pliHtml(`c${d.id}`, d.detail.cible) : '';
    const portee = d.portee ? `<div class="aq-portee${d.renforce ? ' fort' : ''}">${esc(d.portee.action)} ${d.portee.fichiers} fichier${d.portee.fichiers > 1 ? 's' : ''}${d.portee.hors_projet ? ' · <b>hors projet</b>' : ''} · ${d.portee.reversible ? 'réversible' : '<b>irréversible</b>'}</div>` : '';
    const outil = d.detail?.outil ? `<div class="aq-l"><span>Action</span><code>${esc({ projet: 'ranger un projet', dossier: 'donner un dossier', connecteurs: 'connecteurs', classement: 'classement des modèles', executer_code: 'bac à sable', executer_sur_pc: 'commande sur le PC' }[d.detail.outil] || String(d.detail.outil).replace(/^natif:/, ''))}</code></div>` : '';
    const raisons = (d.detail?.raisons || []).length ? `<div class="aq-l"><span>Pourquoi</span>${esc(d.detail.raisons.join(' ; '))}</div>` : '';
    const apercu = d.detail?.apercu && d.detail.apercu.length > 2 ? `<pre class="perm-cible">${esc(d.detail.apercu)}</pre>` : '';
    const note = ouverte ? (d.differee ? `<div class="aq-note">L’agent a continué sans attendre ; si tu valides, Jacquard exécute cette action exacte (le garde revérifie).${d.detail?.expire_le ? ` Expire ${heureCourte(d.detail.expire_le)}.` : ''}</div>` : !d.vivante ? '<div class="aq-note">L’agent n’attend plus : « Autoriser » relance le fil, qui refera l’action.</div>' : '') : '';
    // Carte « Ouvrir la PR » (web/modifs-fil.js, server/modifs-fil.mjs) : ce qui partira, mot pour mot.
    const prBloc = d.pr ? `<div class="aq-pr"><div class="aq-alerte aq-ext">Vers l’extérieur : publication sur ${esc(d.pr.hote)} (${esc(d.pr.depot)})</div><div class="aq-pr-t">PR « <b>${esc(d.pr.titre)}</b> »</div><div class="muted aq-pr-o">${esc(d.pr.branche)} → ${esc(d.pr.base)} · commit ${esc(String(d.pr.commit).slice(0, 12))}</div>${d.pr.corps ? `<pre class="perm-cible aq-pr-corps">${esc(d.pr.corps)}</pre>` : ''}<div class="aq-note">Rien n’est parti. Ton clic sur « Valider » pousse ce commit exact et ouvre la PR ; si la branche a bougé depuis, rien ne part.</div></div>` : '';
    const commande = d.detail?.cible ? `<div class="aq-cmd"><div class="aq-cmd-l"><span class="muted">Commande exacte</span></div>${compact ? `<pre class="perm-cible">${esc(d.detail.cible)}</pre>` : pliHtml(`c${d.id}`, d.detail.cible)}</div>` : '';
    corps = d.resume ? `${resumeHtml(d, compact)}${prBloc}${portee}${compact ? '' : commande}` : `${cible}${portee}`;
    // La portée, les avertissements et l'incertitude restent devant la décision. Les répétitions techniques se déplient.
    const explications = `${compact && d.resume ? resumeDetailsHtml(d) + commande : ''}${d.resume ? '' : raisons}${outil}${apercu}${note}`;
    plus = detailsHtml(`d${d.id}`, compact ? 'Détails de l’action' : 'Détails', explications);
    if (ouverte) {
      const conf = d.renforce ? `<label class="aq-renf">Tape <b>${esc(d.attendu)}</b> pour valider <input class="aq-conf" inputmode="numeric" autocomplete="off" aria-label="Nombre de fichiers à confirmer"></label>` : '';
      const oui = d.differee ? (d.type === 'suppression' ? 'Valider la suppression' : 'Valider') : d.type === 'suppression' ? 'Autoriser la suppression' : d.vivante ? 'Autoriser' : 'Autoriser et relancer';
      corps += conf;
      act = `<button class="btn sm${d.type === 'suppression' ? ' danger' : ' primary'}" data-dq-rep="${d.id}:oui">${oui}</button><button class="btn sm" data-dq-rep="${d.id}:non">Refuser</button>${d.toujours ? `<button class="btn sm aq-permanent" data-dq-rep="${d.id}:toujours" title="Valider, et ne plus demander pour « ${esc(d.toujours.prefixe || d.toujours.dossier)} »">Toujours pour ce projet…</button>` : ''}`;
      if (compact && d.resume) {
        const permanent = d.toujours ? `<div class="aq-permanent-info"><b>Autorisation permanente pour ce projet</b><div>${esc(d.toujours.prefixe || d.toujours.dossier)}</div><button class="btn sm" data-dq-rep="${d.id}:toujours">Autoriser à l’avenir…</button></div>` : '';
        act = `<button class="btn sm${d.type === 'suppression' ? ' danger' : ' primary'}" data-dq-rep="${d.id}:oui">${oui}</button><button class="btn sm" data-dq-rep="${d.id}:non">Refuser</button>`
          + detailsHtml(`a${d.id}`, 'Détails / autres', `<div class="aq-complement">${explications}${permanent}<div class="aq-autres">${gestesHtml(d, 'sm')}</div></div>`).replace('class="aq-det"', 'class="aq-det aq-plus"').replace('<summary>', '<summary class="btn sm ghost" aria-label="Détails et autres actions, dont autorisation permanente si disponible">');
        plus = '';
      }
    }
  } else if (d.attente) {
    const texteRepliable = compact && d.texte && !d.commande && !d.phrase && !['accord', 'question'].includes(d.type);
    corps = `${d.texte && !texteRepliable ? (compact && (d.phrase || ['accord', 'question'].includes(d.type)) ? `<div class="aq-texte aq-consigne">${esc(d.texte)}</div>` : pliHtml(`t${d.id}`, d.texte, 'aq-texte')) : ''}${d.commande ? `<div class="aq-cmd"><div class="aq-cmd-l"><span class="muted">${esc(libelleCommande(d))}</span><button class="aq-copier" data-copier="${esc(d.commande)}" title="Copier la commande">Copier</button></div>${pliHtml(`k${d.id}`, d.commande)}${dernierEssaiHtml(d)}</div>` : ''}`;
    const l = d.lien ? String(d.lien) : '';
    let libelleLien = l;
    if (compact && /^https?:\/\//.test(l)) { try { const u = new URL(l); libelleLien = u.hostname === 'mail.google.com' ? 'Ouvrir le message Gmail ↗' : `Ouvrir ${u.hostname} ↗`; } catch {} }
    const lien = !l ? '' : /^https?:\/\//.test(l) ? `<a title="${esc(l)}" href="${esc(l)}" target="_blank" rel="noopener noreferrer">${esc(libelleLien)}</a>` : l.replace(/^\/?/, '').startsWith('#/') ? `<a href="${esc(l.replace(/^\/?/, ''))}">${esc(l)}</a>` : `<code>${esc(l)}</code>`;
    const note = ouverte && d.commande && d.indispo ? `${esc(d.indispo.replace(/^./, c => c.toUpperCase()))} : copie la commande.` : ouverte && d.installe ? 'Elle installe l’appli Jacquard du PC : copie-la.' : '';
    // Une consigne de prudence demeure lisible avant le lien ; seul le contexte ordinaire se replie.
    const vigilance = texteRepliable ? d.texte.split(/(?<=[.!?])\s+|\n+/).filter(x => /vérifi|attention|risqu|irrévers|permanent|supprim|mot de passe|secret|autorisa|noyau|protég|ne (?:pas|jamais)/i.test(x)).join(' ') : '';
    corps += `${vigilance ? `<div class="aq-note aq-vigilance">${esc(vigilance)}</div>` : ''}${texteRepliable ? `<div class="aq-info">${lien ? `<div class="aq-l">${lien}</div>` : ''}${detailsHtml(`t${d.id}`, 'Texte complet', `<div class="aq-texte">${esc(d.texte)}</div>`)}</div>` : lien ? `<div class="aq-l"><span>Lien</span>${lien}</div>` : ''}${note ? `<div class="aq-note">${note}</div>` : ''}${d.verification && ouverte ? `<div class="aq-auto">Se coche seul quand ${esc(d.verification)}.</div>` : ''}`;
    act = attenteBoutons(d, 'sm', true);
  } else if (d.type === 'envoi') {
    // Tout le message proposé reste devant son bouton Envoyer, y compris sur téléphone.
    plus = d.envoi ? (compact ? envoiCarte(d.envoi) : detailsHtml(`d${d.id}`, 'Voir le message', envoiCarte(d.envoi))) : '';
  } else if (d.type === 'choix') {
    if (ouverte) act = (d.options || []).map((o, i) => `<button class="btn sm${String(i + 1) === d.recommandation ? ' primary' : ''}" data-choix="${d.detail?.message}|${i + 1}" title="${esc(o.detail || '')}">${i + 1}. ${esc(o.titre)}</button>`).join('');
  } else if (d.type === 'competence') {
    if (ouverte) act = `<button class="btn sm primary" data-skill-prop="${esc(d.detail?.proposition)}">Voir et décider</button>`;
  } else if (d.type === 'workflow') {
    if (ouverte) act = `<button class="btn sm primary" data-dq-wf="${esc(d.detail?.project_id)}|${esc(d.detail?.nom)}">Relire et valider</button>`;
  } else if (d.type === 'pause') {
    if (ouverte && d.thread_id) act = `<button class="btn sm primary" data-reprendre="${esc(d.thread_id)}">Reprendre</button>`;
  }
  if (ouverte && !d.attente && !(compact && d.resume && (d.differee || d.type === 'permission' || d.type === 'suppression'))) act += gestesHtml(d, 'sm');
  const fil = d.thread_id && d.type === 'envoi' && ouverte ? `<button class="btn sm ghost" data-goto-thread="${esc(d.project_id)}:${esc(d.thread_id)}">Ouvrir le message</button>` : '';
  const fin = !ouverte ? `<div class="aq-fin ${esc(d.statut)}">${esc(d.reponse || { repondue: 'répondue', expiree: 'expirée', annulee: 'annulée' }[d.statut] || ETAT_ACCORD[d.statut] || d.statut)}${d.repondu_le ? ` · ${heureCourte(d.repondu_le)}` : ''}${d.par_appareil ? ` · ${esc(d.par_appareil)}` : ''}</div>` : '';
  const pq = ouverte && !d.resume && !(compact && d.type === 'pause') ? pourquoiAttente(d) : '';
  return `<article class="aq c ${esc(d.priorite || '')} ${esc(d.statut)}${String(d.id) === String(S.focusDemande) ? ' focus' : ''}" id="q-${d.id}" data-q="${d.id}" data-type="${esc(d.type)}">
    <header class="aq-h"><span class="dq-n">Q${d.id}</span>${ic(icn)}<b>${esc(lib)}</b>${origineAttente(d.project_id, d.thread_id, d.fil, d.cree_le)}${ouverte ? boutonEffacer(d.id) : ''}</header>
    ${d.resume ? '' : `<div class="aq-phrase" title="${esc(d.titre)}">${esc(d.titre)}</div>`}${pq ? `<div class="aq-pq"><span>Pourquoi</span>${esc(pq)}</div>` : ''}${corps}${plus}${act || fil ? `<div class="aq-b">${act}${fil}</div>` : ''}${fin}</article>`;
}
// Une ligne : de quel projet et de quel fil (cliquable : ouvre le fil derrière le panneau), et depuis quand.
function origineAttente(pid, tid, nomFil, depuis) {
  const projet = esc(projById(pid)?.name || pid || 'Jacquard'), f = nomFil ? esc(nomFil) : '';
  const ou = tid ? `<button class="aq-ou aq-lienfil" data-goto-thread="${esc(pid)}:${esc(tid)}" title="Ouvrir le fil « ${f || 'sans titre'} »">${projet}${f ? ` › ${f}` : ''}</button>` : `<span class="aq-ou">${projet}</span>`;
  return `${ou}<span class="aq-heure" title="${esc(heureCourte(depuis))}">${depuis ? esc(ago(depuis)) : ''}</span>`;
}
const boutonEffacer = (ids, titre = 'Effacer : sortir de la liste sans rien faire (un accord effacé est refusé)') => `<button class="aq-x" data-effacer="${esc(ids)}" title="${esc(titre)}" aria-label="Effacer">${ic('x')}</button>`;
// Pourquoi on te le demande, en une ligne (le titre dit déjà quoi).
function pourquoiAttente(d) {
  if (d.differee || d.type === 'permission' || d.type === 'suppression') return (d.detail?.raisons || []).join(' ; ') || '';
  if (d.attente) return '';
  return { competence: 'un agent propose une nouvelle skill : à garder ou non', workflow: 'un agent propose un workflow : à relire avant qu’il serve', envoi: 'un agent propose d’envoyer ce message en ton nom', choix: 'l’agent attend ton choix pour continuer', pause: 'le fil a été mis en pause par sécurité' }[d.type] || '';
}
// Résumé d'un accord (server/resume-accord.mjs) : phrase tirée des faits, faits un par un, raison du garde, intention de
// l'agent marquée « selon l'agent », avertissement si elle ne correspond pas. Rien de tout ça n'est écrit par l'agent,
// sauf la ligne « selon l'agent ».
const CAT_FAIT = { suppression: 'suppr', ecriture: 'ecrit', installation: 'ecrit', reseau: 'reseau', code: 'code', inconnu: 'code', lecture: 'lit', navigation: 'lit' };
// Résumé en français clair SOUS la commande, sur les cartes du panneau (01/12 soir, l’utilisateur sur la carte Q102 : « ça doit
// résumer ce que ça va faire en dessous de la ligne de code », comme Claude Code). Même résumé vérifiable que la grande
// carte (server/resume-accord.mjs : tiré de l'action réelle, jamais de ce qu'en dit l'agent), en plus court.
function resumeCourtHtml(d) {
  const r = d.resume; if (!r?.phrase) return '';
  const faits = (r.faits || []).filter(f => f.texte && !r.phrase.includes(f.texte));
  return `<div class="dq-clair${r.lecture_seule ? ' lecture' : ''}">${esc(r.phrase)}</div>`
    + (r.avertissements || []).map(a => `<div class="dq-alerte" role="alert">${ic('alert')} ${esc(a)}</div>`).join('')
    + (faits.length ? `<ul class="dq-faits">${faits.slice(0, 4).map(f => `<li class="${CAT_FAIT[f.categorie] || ''}">${esc(f.texte)}</li>`).join('')}${faits.length > 4 ? `<li class="muted">… et ${faits.length - 4} autre${faits.length > 5 ? 's' : ''}</li>` : ''}</ul>` : '')
    + (r.selon_agent ? `<div class="dq-selon">Selon l’agent : « ${esc(r.selon_agent)} »</div>` : '');
}
function resumeDetailsHtml(d) {
  const r = d.resume;
  return `<ul class="aq-faits">${r.faits.map(f => `<li class="${CAT_FAIT[f.categorie] || ''}">${esc(f.texte)}</li>`).join('')}</ul>
    ${r.selon_agent ? `<div class="aq-selon"><span>Selon l’agent :</span> « ${esc(r.selon_agent)} »</div>` : ''}
    ${r.raisons?.length ? `<div class="aq-auto">Demandé par le garde : ${esc(r.raisons.join(' ; '))}</div>` : ''}`;
}
function resumeHtml(d, compact = false) {
  const r = d.resume; if (!r) return '';
  return `<div class="aq-resume${r.lecture_seule ? ' lecture' : ''}">${r.lecture_seule ? '<span class="aq-tag">lecture seule</span>' : ''}${esc(r.phrase)}</div>
    ${r.avertissements.map(a => `<div class="aq-alerte" role="alert">${ic('alert')} ${esc(a)}</div>`).join('')}
    ${compact ? '' : resumeDetailsHtml(d)}
    ${r.incertain ? `<div class="aq-auto">${esc(r.incertain)}</div>` : ''}
    ${compact && /code ou réglages.*en service|noyau|protégé/i.test((r.raisons || []).join(' ')) ? '<div class="aq-alerte">Zone protégée · détails à vérifier</div>' : ''}`;
}
// Regroupement : toutes les demandes ouvertes groupables d'un même fil forment une seule carte (29/11 : six demandes du
// même fil lisaient le même journal). Jamais groupées : suppression, portée importante (saisie du nombre), description
// qui ne correspond pas à la commande (serveur : groupable).
function cartesAttente(ouv) {
  const cartes = [], parFil = new Map();
  for (const d of ouv) {
    if (!d.groupable || !d.thread_id) { cartes.push(d); continue; }
    const g = parFil.get(d.thread_id);
    if (g) { g.groupe.push(d); continue; }
    const ng = { groupe: [d] }; parFil.set(d.thread_id, ng); cartes.push(ng);
  }
  return cartes.map(c => c.groupe ? (c.groupe.length > 1 ? { groupe: c.groupe.sort((a, b) => a.id - b.id) } : c.groupe[0]) : c);
}
// LE compteur (cloche, onglet, panneau, badge) : cartes + tâches bloquées récentes. Rien d'autre.
// 06/12 (« T'attend » allégé) : ce qui « peut attendre » (rien de pressant, ouvert depuis plus de 24 h) n'est pas compté ; les
// tâches de fond en échec comptent pour UNE (ligne groupée) ; celles qui attendent un quota ne comptent pas (« En cours »).
const attendable = d => peutAttendre(d, { raisons: raisonsImportante(d) });
// « À plus tard » (fiche 9db84380d7ad) : un élément remis à plus tard reste ouvert en base mais sort de la liste principale
// et du compteur ; il vit dans la section « À plus tard » (son propre compteur) jusqu'à son heure ou sa reprise.
const enPlusTard = d => d.statut === 'ouverte' && !!d.plus_tard;
const compteAttente = () => cartesAttente((S.demandes || []).filter(d => d.statut === 'ouverte' && !enPlusTard(d) && !attendable(d))).length + (tachesAttente().length ? 1 : 0);
const plusTardTaches = () => { const etat = new Map((S.tasksAll || []).map(t => [t.id, t.etat])); return (S.attenteTaches || []).filter(t => t.plus_tard && ['bloque', 'alerte'].includes(etat.get(t.id) ?? t.etat)); };
const plusTardListe = () => [...(S.demandes || []).filter(enPlusTard), ...plusTardTaches().map(t => ({ ...t, tache: true }))]
  .sort((a, b) => (a.plus_tard.jusqua || '9') < (b.plus_tard.jusqua || '9') ? -1 : 1);
// Section « À plus tard (n) » : une ligne par élément (Qn, titre, jusqu'à quand), Reprendre ou Effacer.
function plusTardHtml() {
  const l = plusTardListe(); if (!l.length) return '';
  const quand = d => d.plus_tard.jusqua ? `revient ${heureCourte(d.plus_tard.jusqua)}` : 'sans date';
  return `<details class="aq-det pt-liste" data-det="plus-tard" data-pd-sec="plus-tard"${ATT_DEPLIES.has('plus-tard') ? ' open' : ''}><summary>À plus tard <b class="pt-n" title="${l.length} élément${l.length > 1 ? 's' : ''} remis à plus tard">${l.length}</b></summary>`
    + l.map(d => d.tache ? `<div class="pt-l" data-tache="${d.id}"><span class="dq-n">#${d.id}</span><span class="pt-t" title="${esc(d.titre)}">${esc(titreCourt(d.titre, 70))}</span><span class="muted pt-q">${esc(quand(d))}</span><span class="pt-b"><button class="btn sm" data-pt-reprendre="t${d.id}" title="La remettre dans la liste principale maintenant">Reprendre</button><button class="btn sm ghost" data-effacer-tache="${d.id}" title="Sortir de la liste (la tâche reste dans Tâches)">Effacer</button></span></div>`
      : `<div class="pt-l" data-q="${d.id}"><span class="dq-n">Q${d.id}</span><span class="pt-t" title="${esc(d.titre)}">${esc(titreCourt(d.resume?.phrase || d.titre, 70))}</span><span class="muted pt-q">${esc(quand(d))}</span><span class="pt-b"><button class="btn sm" data-pt-reprendre="${d.id}" title="Le remettre dans la liste principale maintenant">Reprendre</button><button class="btn sm ghost" data-effacer="${d.id}" title="Sortir de la liste sans rien faire (un accord effacé est refusé)">Effacer</button></span></div>`).join('')
    + '</details>';
}
// Gestes communs à TOUT élément ouvert (panneau, carte du fil, téléphone) : Plus tard (délai au choix) et Répondre en texte.
// Une question a déjà son champ de réponse : pas de second champ. Le texte ferme un geste, une question ou une relecture ;
// pour un accord, une phrase exigée (noyau) ou une action vers l'extérieur, il est seulement transmis à l'agent.
const SOIR_H = 20;
// Menu « Plus tard » : cle = « 12 » (demande Q12) ou « t7 » (tâche #7).
function menuPlusTard(cle, taille = 'sm') {
  const heureParis = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }));
  const soir = heureParis < SOIR_H ? `<button class="btn sm ghost" data-pt="${cle}:soir">Ce soir ${SOIR_H} h</button>` : '';
  return `<details class="aq-plt"><summary class="btn ${taille} ghost" title="Pas maintenant : l’élément va dans « À plus tard » ; l’agent est prévenu et continue autre chose">Plus tard</summary><div class="aq-plt-m"><button class="btn sm ghost" data-pt="${cle}:1h">Dans 1 h</button>${soir}<button class="btn sm ghost" data-pt="${cle}:demain">Demain 9 h</button><span class="aq-plt-date"><input type="datetime-local" class="aq-plt-d" aria-label="Date et heure du retour (heure de Paris)"><button class="btn sm ghost" data-pt="${cle}:date">OK</button></span><button class="btn sm ghost" data-pt="${cle}:sans">Sans date</button></div></details>`;
}
// Tâche bloquée : Plus tard, et Répondre en texte quand elle a un fil (la réponse y est postée, le fil reprend).
function gestesTacheHtml(t) {
  if (!['bloque', 'alerte'].includes(t.etat)) return '';
  // Sur chaque tâche : sans fil propre, la réponse part au Pilote de son projet (server/attente.mjs, filDestinataire).
  const ou = t.thread_id ? 'dans le fil de la tâche' : 'au Pilote du projet';
  const txt = `<details class="aq-txt"><summary class="btn sm ghost" title="Ton texte part ${ou}, qui reprend avec">Répondre en texte</summary><textarea class="aq-rep-t" rows="2" placeholder="Ta réponse (elle part ${ou})" aria-label="Ta réponse en texte à la tâche #${t.id}"></textarea><button class="btn sm primary" data-pt-texte="t${t.id}">Envoyer</button></details>`;
  return menuPlusTard(`t${t.id}`) + txt;
}
function gestesHtml(d, taille = 'sm', { effacer = false } = {}) {
  if (d.statut !== 'ouverte') return '';
  const pt = enPlusTard(d) ? `<button class="btn ${taille} ghost" data-pt-reprendre="${d.id}" title="Le remettre dans la liste principale">Reprendre</button>`
    : menuPlusTard(d.id, taille);
  const circuit = !d.attente || d.type === 'accord' || !!d.phrase;
  // Sur chaque élément (une question d'attente a déjà son propre champ de réponse) ; sans fil d'origine, le texte part au
  // Pilote du projet.
  const ou = d.thread_id ? 'au fil qui a posé la demande' : 'au Pilote du projet (pas de fil d’origine)';
  const txt = (d.attente && d.type === 'question') ? '' : `<details class="aq-txt"><summary class="btn ${taille} ghost" title="${circuit ? `Ton texte part ${ou} ; il ne vaut pas accord : la carte reste ouverte` : `Ton texte part ${ou} et compte comme ta réponse (la carte se ferme)`}" aria-label="Répondre en texte">${TEL() ? 'Répondre' : 'Répondre en texte'}</summary><textarea class="aq-rep-t" rows="2" placeholder="${circuit ? 'Ton message à l’agent (ne vaut pas accord)' : 'Ta réponse (elle part à l’agent, qui reprend)'}" aria-label="Ta réponse en texte à Q${d.id}"></textarea><button class="btn sm primary" data-pt-texte="${d.id}">Envoyer</button></details>`;
  return `${pt}${txt}${effacer ? `<button class="btn ${taille} ghost" data-effacer="${d.id}" title="Sortir de la liste sans rien faire (un accord effacé est refusé)">Effacer</button>` : ''}`;
}
document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-pt], [data-pt-reprendre], [data-pt-texte]'); if (!b || b.disabled) return;
  e.preventDefault();
  let id, chemin, body = {};
  const champ = b.closest('.aq-txt')?.querySelector('.aq-rep-t');
  if (b.dataset.pt) {
    const [i, choix] = b.dataset.pt.split(':'); id = i; chemin = 'plus-tard'; body = { choix };
    if (choix === 'date') { const v = b.closest('.aq-plt')?.querySelector('.aq-plt-d')?.value; if (!v) return toast('Choisis d’abord la date et l’heure', 'warn'); body.date = v; }
  } else if (b.dataset.ptReprendre) { id = b.dataset.ptReprendre; chemin = 'reprendre'; }
  else { id = b.dataset.ptTexte; chemin = 'texte'; body = { texte: champ?.value || '' }; if (!body.texte.trim()) return toast('Écris ton texte d’abord', 'warn'); }
  const tache = String(id).startsWith('t'), num = tache ? String(id).slice(1) : String(id), nom = tache ? `Tâche #${num}` : `Q${num}`;
  b.disabled = true;
  try {
    const r = await api(tache ? `/api/attente/taches/${num}/${chemin}` : `/api/demandes/${num}/${chemin}`, { method: 'POST', body });
    // Effet visible tout de suite, sans attendre le rechargement : la ligne passe dans « À plus tard » (ou en sort), le champ
    // de réponse se vide et se replie. Aucune notification : la liste « À plus tard » et son compteur suffisent.
    const liste = tache ? S.attenteTaches : S.demandes, x = (liste || []).find(e => String(e.id) === num);
    if (x && chemin === 'plus-tard') x.plus_tard = { jusqua: r.plus_tard?.jusqua ?? null, le: new Date().toISOString() };
    if (x && chemin === 'reprendre') x.plus_tard = null;
    if (x && chemin === 'texte' && r.ferme) x.statut = 'faite';
    if (champ) { champ.value = ''; champ.closest('details')?.removeAttribute('open'); }
    b.closest('.aq-plt')?.removeAttribute('open');
    toast(chemin === 'plus-tard' ? `${nom} à plus tard${r.plus_tard?.libelle ? ` (${r.plus_tard.libelle})` : ''}${tache ? '' : ' : l’agent est prévenu'}` : chemin === 'reprendre' ? `${nom} de retour dans la liste`
      : r.ferme ? 'Réponse envoyée : le fil reprend' : tache ? 'Réponse postée dans le fil de la tâche' : 'Texte transmis à l’agent : la demande reste ouverte (ce n’est pas un accord)', r.plus_tard?.decale ? 'warn' : undefined);
    renderRight(); renderAttentePop();
  } catch (err) { if (err.status === 409 || err.data?.deja_repondu) toast(err.message, 'warn'); else toast(err.message, 'bad'); }
  finally { b.disabled = false; }
  loadDemandes();
});
// Échap ferme LE menu actif : celui qui contient le focus, sinon le dernier ouvert (souris) s'il l'est encore ; jamais un
// autre menu resté ouvert ailleurs dans la page (ni « le dernier du DOM »).
let MENU_AQ_ACTIF = null;
document.addEventListener('toggle', e => { const d = e.target; if (d?.matches?.('details.aq-plt, details.aq-txt') && d.open) MENU_AQ_ACTIF = d; }, true);
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const focus = document.activeElement?.closest?.('details.aq-plt[open], details.aq-txt[open]');
  const ouvert = focus || (MENU_AQ_ACTIF?.isConnected && MENU_AQ_ACTIF.open ? MENU_AQ_ACTIF : null); if (!ouvert) return;
  e.stopPropagation(); ouvert.removeAttribute('open'); if (MENU_AQ_ACTIF === ouvert) MENU_AQ_ACTIF = null; ouvert.querySelector('summary')?.focus();
}, true);
function libelleCourt(d) {
  const f = (d.resume?.faits || []).find(x => x.categorie !== 'navigation') || d.resume?.faits?.[0];
  return f ? f.texte.replace(/\s*\(lecture\)$/, '').slice(0, 60) : String(d.titre).slice(0, 60);
}
function groupeCarte(g) {
  const ds = g.groupe, d0 = ds[0], ids = ds.map(d => d.id).join(',');
  const libs = [...new Set(ds.map(libelleCourt))];
  const lecture = ds.every(d => d.resume?.lecture_seule);
  const vol = ATT_EN_VOL.has('g' + ids);
  return `<article class="aq c groupe ouverte" data-g="${ids}" data-type="permission">
    <header class="aq-h"><span class="dq-n">${ds.length} demandes</span>${ic('shield')}<b>Accords</b>${origineAttente(d0.project_id, d0.thread_id, d0.fil, d0.cree_le)}${boutonEffacer(ids, `Effacer ces ${ds.length} demandes (refusées, rien n’est exécuté)`)}</header>
    <div class="aq-resume${lecture ? ' lecture' : ''}">${lecture ? '<span class="aq-tag">lecture seule</span>' : ''}${esc(libs.slice(0, 3).join(' ; '))}${libs.length > 3 ? '…' : ''}</div>
    <ul class="aq-grp">${ds.map(d => `<li id="q-${d.id}" data-q="${d.id}"><div class="aq-grp-h"><span class="dq-n">Q${d.id}</span><span class="aq-grp-p">${esc(d.resume?.phrase || d.titre)}</span><span class="aq-grp-b"><button class="btn sm ghost" data-dq-rep="${d.id}:oui" title="Valider seulement Q${d.id}">Valider</button><button class="btn sm ghost" data-dq-rep="${d.id}:non" title="Refuser seulement Q${d.id}">Refuser</button></span></div>
      ${d.resume?.selon_agent ? `<div class="aq-selon"><span>Selon l’agent :</span> « ${esc(d.resume.selon_agent)} »</div>` : ''}${d.resume?.incertain ? `<div class="aq-auto">${esc(d.resume.incertain)}</div>` : ''}
      ${d.detail?.cible ? pliHtml(`c${d.id}`, d.detail.cible) : ''}</li>`).join('')}</ul>
    <div class="aq-b"><button class="btn sm primary" data-grp-rep="${ids}:oui"${vol ? ' disabled' : ''}>Tout valider (${ds.length})</button><button class="btn sm" data-grp-rep="${ids}:non"${vol ? ' disabled' : ''}>Tout refuser</button></div></article>`;
}
// Tout valider / Tout refuser : une réponse par demande, l'une après l'autre (chacune repasse par le garde côté serveur,
// une seule fois : une demande déjà traitée répond 409 et n'est pas rejouée).
document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-grp-rep]'); if (!b) return;
  const [ids, decision] = b.dataset.grpRep.split(':'), cle = 'g' + ids;
  if (ATT_EN_VOL.has(cle)) return; ATT_EN_VOL.add(cle);
  b.closest('.aq')?.querySelectorAll('button').forEach(x => x.disabled = true);
  let ok = 0, deja = 0, err = 0;
  for (const id of ids.split(',')) {
    try { await api(`/api/demandes/${id}`, { method: 'POST', body: { decision } }); ok++; }
    catch (x) { if (/déjà traitée/.test(x.message)) deja++; else err++; }
  }
  ATT_EN_VOL.delete(cle);
  toast(`${ok} demande${ok > 1 ? 's' : ''} ${decision === 'oui' ? 'validée' : 'refusée'}${ok > 1 ? 's' : ''}${deja ? ` · ${deja} déjà traitée${deja > 1 ? 's' : ''}` : ''}${err ? ` · ${err} en erreur` : ''}`, err ? 'bad' : undefined);
  loadPermissions(); loadDemandes();
});
function attenteHtml() {
  const ouv = (S.demandes || []).filter(d => d.statut === 'ouverte' && !enPlusTard(d)), hist = (S.demandes || []).filter(d => d.statut !== 'ouverte').slice(0, 15);
  const taches = tachesAttente();
  const cartes = cartesAttente(ouv), n = compteAttente();
  const auto = ouv.some(d => d.attente && d.commande && ['nas', 'bac'].includes(d.ou)) ? '<button class="btn sm ghost" data-att-traiter title="Jacquard lance lui-même les commandes que le garde permet (sur le NAS ou dans le bac) et coche ce qui a marché ; le reste t’attend. Il le fait aussi tout seul toutes les 10 minutes.">Laisser Jacquard faire</button>' : '';
  return `<header class="ap-h"><b>En attente de toi</b>${n ? `<span class="ap-n" title="${n} chose${n > 1 ? 's' : ''} à décider">${n}</span>` : ''}<span class="grow"></span>${auto}${n ? '<button class="btn sm ghost" data-effacer-tout title="Tout sortir de la liste sans rien faire : rien n’est exécuté ni accepté">Tout effacer</button>' : ''}<button class="icon-btn ap-fermer" data-attente-fermer title="Fermer (Échap)" aria-label="Fermer">${ic('x')}</button></header>
    <div class="ap-corps">${cartes.map(c => c.groupe ? groupeCarte(c) : attenteCarte(c)).join('')}
    ${taches.map(t => `<article class="aq c ouverte"><header class="aq-h">${ic('task')}<b>Tâche #${t.id} ${t.etat === 'bloque' ? 'bloquée' : 'arrêtée'}</b>${origineAttente(t.project_id, t.thread_id, null, t.updated_at)}<button class="aq-x" data-effacer-tache="${t.id}" title="Sortir de la liste (la tâche reste dans Tâches)" aria-label="Effacer">${ic('x')}</button></header><div class="aq-phrase">${esc(t.titre)}</div>${diagnosticTache(t)}<div class="aq-b"><button class="btn sm" data-task-run="${t.id}">Relancer</button>${gestesTacheHtml(t)}</div></article>`).join('')}
    ${!n ? '<p class="muted ap-vide">Rien n’attend ta réponse.</p>' : ''}
    ${plusTardHtml()}
    ${hist.length ? detailsHtml('hist', `Déjà traitées (${hist.length})`, hist.map(attenteCarte).join('')).replace('class="aq-det"', 'class="dq-hist"') : ''}
    ${quoiDeNeufSection()}</div>`;
}
// Effacer : une carte (ou un groupe), une tâche, ou tout. Rien n'est exécuté ni accepté (un accord effacé est refusé, un
// message proposé ne part pas) ; tout reste dans l'historique « Déjà traitées ».
document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-effacer], [data-effacer-tache], [data-effacer-tout]'); if (!b || b.disabled) return;
  e.preventDefault();
  let body;
  if (b.hasAttribute('data-effacer-tout')) {
    const n = compteAttente();
    if (!await confirmer(`Effacer les ${n} chose${n > 1 ? 's' : ''} en attente ?\nRien n’est exécuté ni accepté : les accords sont refusés, les messages proposés ne partent pas. Tout reste visible dans « Déjà traitées ».`, { ok: 'Tout effacer', danger: true })) return;
    body = { tout: true };
  } else if (b.dataset.effacerTache) body = { taches: [b.dataset.effacerTache] };
  else body = { ids: b.dataset.effacer.split(',') };
  b.disabled = true;
  try {
    const r = await api('/api/attente/effacer', { method: 'POST', body });
    const n = (r.effacees || 0) + (r.taches || 0);
    toast(n ? `${n} élément${n > 1 ? 's' : ''} effacé${n > 1 ? 's' : ''}` : 'Déjà traité');
  } catch (err) { toast(err.message, 'bad'); b.disabled = false; }
  loadPermissions(); loadDemandes();
});
// Redessin sans rien perdre : ce qui est tapé (réponse, nombre à confirmer), le champ actif, la position de défilement.
function renderAttentePop() {
  const el = $('#attente-pop'); if (!el || el.hidden) return;
  const html = attenteHtml(); if (html === attentePopHtml) return; attentePopHtml = html;
  const cle = x => (x.closest('.aq')?.dataset.q || '') + '|' + x.className;
  const saisies = {}; el.querySelectorAll('.aq-rep, .aq-conf').forEach(x => { if (x.value) saisies[cle(x)] = x.value; });
  const a = document.activeElement, actif = el.contains(a) && a.matches('.aq-rep, .aq-conf') ? { k: cle(a), s: a.selectionStart } : null;
  const haut = el.querySelector('.ap-corps')?.scrollTop || 0;
  el.innerHTML = html;
  el.querySelectorAll('.aq-rep, .aq-conf').forEach(x => { const k = cle(x); if (saisies[k]) x.value = saisies[k]; if (actif?.k === k) { x.focus({ preventScroll: true }); try { x.setSelectionRange(actif.s, actif.s); } catch {} } });
  el.querySelectorAll('details[data-det]').forEach(x => x.addEventListener('toggle', () => { if (x.open) ATT_DEPLIES.add(x.dataset.det); else ATT_DEPLIES.delete(x.dataset.det); attentePopHtml = ''; }));
  const corps = el.querySelector('.ap-corps'); if (!corps) return;
  corps.scrollTop = haut;
  // Ouvert sur une demande précise (notification, lien Qn du fil) : on l'amène en vue une fois.
  if (S.focusDemande && S.focusVu !== S.focusDemande) { const f = document.getElementById('q-' + S.focusDemande); if (f) { S.focusVu = S.focusDemande; requestAnimationFrame(() => { corps.scrollTop = Math.max(0, f.offsetTop - 8); }); } }
}
document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-dq-rep]'); if (!b) return;
  const [id, decision] = b.dataset.dqRep.split(':');
  if (decision === 'toujours') {
    const d = (S.demandes || []).find(x => String(x.id) === id);
    const portee = d?.toujours?.prefixe || d?.toujours?.dossier;
    if (!portee) return toast('Ouvre la carte complète pour vérifier la portée de cette autorisation.', 'warn');
    if (!await confirmer(`Autoriser cette action et ne plus demander pour « ${portee} » dans ce projet ?\n\n${d.detail?.cible || d.titre}\n\nCette autorisation s’appliquera aussi aux prochaines actions de cette portée.`, { ok: 'Autoriser pour ce projet', danger: true })) return;
  }
  b.closest('.aq')?.querySelectorAll('button').forEach(x => x.disabled = true);
  const conf = b.closest('.aq')?.querySelector('.aq-conf')?.value || '';
  try { const r = await api(`/api/demandes/${id}`, { method: 'POST', body: { decision, confirmation: conf } }); toast(decision === 'non' ? 'Refusé : l’agent est prévenu' : r.statut === 'en_cours' ? 'Validé : Jacquard exécute l’action et prévient le fil' : r.statut === 'validee' ? 'Validé : l’agent refait l’action' : (r.relance ? 'Autorisé : le fil reprend' : 'Autorisé'), '', `q:${id}`, 1); }
  catch (err) {
    if (err.status === 409 || err.data?.deja_repondu) { toast(err.message, 'warn'); griserCarteRepondue(b, err.message, err.data?.option_choisie || ''); loadDemandes(); return; }
    toast(err.message, 'bad'); b.closest('.aq')?.querySelectorAll('button').forEach(x => x.disabled = false); return;
  }
  S.focusDemande = null; loadPermissions(); loadDemandes();
});
document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-dq-perm]'); if (!b) return;
  const [id, decision] = b.dataset.dqPerm.split(':');
  b.disabled = true;
  try { await api(`/api/permissions/${id}`, { method: 'POST', body: { decision } }); toast(decision === 'oui' ? 'Autorisé' : 'Refusé'); }
  catch (err) { toast(err.message, 'bad'); }
  loadPermissions(); loadDemandes();
});

// Contexte › Harnais : éditeur du harnais.yaml du projet, gabarits, et résumé du harnais effectif (avec héritage).
async function chargerHarnais() {
  const el = $('#cx-harnais'); if (!el) return;
  const h = await api(`/api/projects/${S.pid}/harnais`).catch(e => ({ erreur: e.message }));
  if (h.erreur) { el.innerHTML = `<p class="muted">${esc(h.erreur)}</p>`; return; }
  const e = h.effectif || {};
  const resume = [`niveau max : <b>${esc(e.niveau_max)}</b>`, `réseau : <b>${esc(e.reseau)}</b>`, e.outils_retires?.length ? `outils retirés : ${e.outils_retires.map(esc).join(', ')}` : '', e.connecteurs ? `connecteurs permis : ${e.connecteurs.map(esc).join(', ') || 'aucun'}` : '', Object.keys(e.budget || {}).length ? `budget : ${Object.entries(e.budget).map(([k, v]) => `${esc(k)} ${v}`).join(', ')}` : '', e.protege_en_plus?.length ? `${e.protege_en_plus.length} protection(s) en plus` : '', e.sources?.length ? `<span class="muted">défini par : ${e.sources.map(esc).join(' › ')}</span>` : '<span class="muted">aucun harnais : les règles générales s’appliquent</span>'].filter(Boolean).join(' · ');
  el.innerHTML = `<div class="card-s" style="margin-bottom:8px">${resume}</div>${(e.erreurs || []).map(x => `<p class="err">${esc(x)}</p>`).join('')}
    <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px"><select id="hx-gab"><option value="">Partir d’un gabarit…</option>${Object.keys(h.gabarits || {}).map(g => `<option value="${esc(g)}">${esc(g)}</option>`).join('')}</select><span class="muted">niveau_max, reseau (aucun · lecture · libre), outils_retires, connecteurs, protege_en_plus, budget (usd_par_tour, etapes_par_tour, usd_par_fil, tokens_par_fil, usd_par_tache, tokens_par_tache), modeles (coordinateur, travail)</span></div>
    <textarea class="editor" id="hx-texte" style="min-height:140px" placeholder="(vide : pas de harnais propre à ce projet)">${esc(h.texte || '')}</textarea>
    <div style="display:flex;gap:8px;margin-top:8px"><button class="btn" id="hx-save">Enregistrer le harnais</button></div>`;
  $('#hx-gab').onchange = async ev => { const g = h.gabarits?.[ev.target.value]; if (g && (!$('#hx-texte').value.trim() || await confirmer('Remplacer le texte actuel par ce gabarit ?'))) $('#hx-texte').value = g; };
  $('#hx-save').onclick = async () => { try { await api(`/api/projects/${S.pid}/harnais`, { method: 'PUT', body: { texte: $('#hx-texte').value } }); toast('Harnais enregistré : il vaut dès le prochain tour des agents'); chargerHarnais(); } catch (err) { toast(err.message, 'bad'); } };
}

// Réglages › Appareils : l'exécuteur PC (Jacquard du NAS fait lancer des commandes autorisées sur le PC). Dans les réglages du projet
// ET dans les Réglages généraux. Association (30/11) : automatique depuis l'appli du PC, un seul « Oui », sans phrase.
async function regPC(el) {
  const [pc, instance, sessions] = await Promise.all([
    api('/api/pc').catch(() => null), api('/api/instance').catch(() => null),
    api('/api/login/appareils').catch(() => null)
  ]);
  if (!el.isConnected) return;
  const e = pc || {};
  const dns = location.hostname;
  const hote = dns.endsWith('.ts.net') ? dns.split('.')[0] : instance?.hote || dns;
  const bureau = window.jacquardDesktop?.associerPC ? await window.jacquardDesktop.etatPC().catch(() => null) : null;
  const contact = e.vu ? `dernier contact ${ago(e.vu)}` : 'pas encore vu depuis le dernier démarrage de Jacquard';
  el.innerHTML = `<div class="reg-row appareil-ligne"><h3>Appareils</h3><button class="btn sm" id="appareils-actualiser">Actualiser</button></div>
    <div class="reg-row"><span><span class="lbl">${esc(hote)}</span><div class="sub">Serveur Jacquard · ${instance ? 'joignable' : 'état indisponible'}</div></span></div>
    <div class="reg-row appareil-ligne" id="pc-etat"><span><span class="lbl">${esc(e.nom || 'PC de commande')}</span><div class="sub">${!pc ? 'État indisponible' : e.associe ? (e.en_ligne ? `PC associé et en ligne · ${contact}` : `PC associé, hors ligne · ${contact} : ouvre l’appli Jacquard sur le PC`) : 'aucun PC associé'}</div></span>${e.associe ? '<button class="btn sm" id="pc-off">Dissocier</button>' : ''}</div>
    ${bureau ? `<div class="reg-row"><span><span class="lbl">Ce PC</span><div class="sub">${bureau.associe ? (bureau.actif ? 'exécuteur actif' : 'associé ; ' + esc(bureau.erreur || 'en attente')) : 'pas encore associé'}</div></span>${!e.associe ? '<button class="btn sm primary" id="pc-on">Associer ce PC</button>' : ''}</div>
      ${e.associe && !bureau.associe ? '<p class="muted">Un autre PC (ou une ancienne installation) est associé : dissocie-le, puis associe celui-ci.</p>' : ''}`
    : `<p class="muted">${e.associe ? '' : 'Ouvre l’appli Jacquard sur ton PC : elle te proposera de l’associer (un seul « Oui »).'}</p>`}`;
  const liste = Array.isArray(sessions) ? sessions.map(session => {
    const nom = esc(session.alias || session.nom || 'Appareil');
    const presence = session.en_ligne ? 'en ligne' : session.vu ? 'dernier contact enregistré ' + ago(session.vu) : 'activité inconnue';
    const id = esc(session.id);
    return `<div class="reg-row appareil-ligne"><span><span class="lbl">${nom}${session.actuel ? ' · cet appareil' : ''}</span>
      <span class="sub">${session.alias ? esc(session.nom) + ' · ' : ''}Accès au compte · ${presence}</span></span>
      <span class="appareil-actions"><button class="btn sm" data-session-nommer="${id}" aria-label="Renommer ${nom}" title="Renommer">${ic('edit')}</button>
      ${session.actuel ? '' : `<button class="btn sm" data-session-retirer="${id}">Déconnecter</button>`}</span></div>`;
  }).join('') || '<p class="muted">Aucune session.</p>' : '<p class="muted">Sessions indisponibles.</p>';
  el.insertAdjacentHTML('beforeend', `<h4>Sessions de ton compte</h4>${liste}<button class="btn sm" id="appareils-cles">Gérer les clés d’accès</button>
    <h4>Accès aux dossiers du PC</h4>
<div class="reg-row"><span><span class="lbl">Dossiers permis</span><div class="sub" id="pc-acces">…</div></span><button class="btn sm" id="pc-menu-mode">Régler dans le menu Mode</button></div>`);
  $('#appareils-cles', el).onclick = () => openReglages('comptes');
  $('#appareils-actualiser', el).onclick = () => regPC(el);
  $$('[data-session-nommer]', el).forEach(b => b.onclick = () => actionReglage(b, async () => {
    const appareil = sessions.find(a => a.id === b.dataset.sessionNommer);
    const alias = await demander('Nom de cet appareil', appareil.alias || appareil.nom);
    if (alias === null) return;
    await api('/api/login/appareils/' + encodeURIComponent(appareil.id), { method: 'PATCH', body: { alias } });
    await regPC(el);
  }));
  $$('[data-session-retirer]', el).forEach(b => b.onclick = () => actionReglage(b, async () => {
    const appareil = sessions.find(a => a.id === b.dataset.sessionRetirer);
    if (!appareil || !await confirmer('Déconnecter cette session de ' + (appareil.alias || appareil.nom) + ' ?')) return;
    await api('/api/login/appareils/' + encodeURIComponent(appareil.id), { method: 'DELETE' });
    await regPC(el);
  }));
  resumeAcces().then(t => { const x = $('#pc-acces', el); if (x) x.textContent = t; }).catch(() => {});
  $('#pc-menu-mode', el)?.addEventListener('click', ev => { ev.stopPropagation(); closeModal(); setTimeout(() => { if (!estPatron()) { toast('Le menu Mode est dans la barre de saisie du fil principal de Jacquard'); return; } pickLevel(); }, 80); });
  $('#pc-on', el)?.addEventListener('click', ev => actionReglage(ev.currentTarget, async () => { const r = await associerCePC({ demande: true }); if (r === 'associe') toast('PC associé'); else if (r === 'autre-pc') toast('Un PC est déjà associé : dissocie-le d’abord', 'warn'); setTimeout(() => el.isConnected && regPC(el), 3000); }));
  $('#pc-off', el)?.addEventListener('click', async () => { if (!await confirmer('Dissocier le PC ? Jacquard ne pourra plus y lancer de commande.')) return; await api('/api/pc', { method: 'DELETE', headers: e.association ? { 'If-Match': '"' + e.association + '"' } : {} }).catch(err => toast(err.message, 'bad')); regPC(el); });
  regChrome(el);
}
// Chrome du PC (07/12, server/navigateur-pc.mjs) : l'extension « Jacquard » laisse les agents (tous les moteurs) lire et
// agir dans le Chrome de l’utilisateur, seulement dans le groupe d'onglets « Jacquard ». Reliée par un code affiché ici.
async function regChrome(el) {
  const c = await api('/api/chrome').catch(() => null);
  if (!c || !el.isConnected) return;
  const box = document.createElement('div'); box.id = 'chrome-pc';
  const etat = !c.relie ? 'pas relié' : !c.en_ligne ? `relié, hors ligne${c.vu ? ` (vu ${ago(c.vu)})` : ''} : Chrome fermé ou PC éteint` : c.actif ? `relié et allumé${c.version ? ` · extension ${esc(c.version)}` : ''}` : 'relié, coupé dans l’extension (les agents n’y touchent pas)';
  box.innerHTML = `<h3 style="margin-top:18px">Chrome du PC</h3>
    <p class="muted" style="margin-top:0">Avec l’extension Jacquard, les agents (Claude, Gemini, Codex, local) lisent et agissent dans ton Chrome, avec tes connexions, mais seulement dans le groupe d’onglets « Jacquard ». Jamais de compte Google, de paiement ni de mot de passe ; un bouton qui envoie ou publie te demande une carte.</p>
    <div class="reg-row"><span><span class="lbl">État</span><div class="sub">${etat}</div></span>${c.relie ? '<button class="btn sm" id="chrome-off">Délier</button>' : ''}</div>
    <div class="reg-row"><span><span class="lbl">Relier</span><div class="sub" id="chrome-code">Installe l’extension (dossier extension-chrome, ou Projets\\jacquard\\installeurs sur le NAS), puis colle ce code dans sa fenêtre.</div></span><button class="btn sm${c.relie ? '' : ' primary'}" id="chrome-on">${c.relie ? 'Nouveau code' : 'Afficher un code'}</button></div>`;
  el.querySelector('#chrome-pc')?.remove(); el.appendChild(box);
  $('#chrome-on', box).addEventListener('click', ev => actionReglage(ev.currentTarget, async () => { const r = await api('/api/chrome/code', { method: 'POST', body: {} }); $('#chrome-code', box).innerHTML = `Code : <b style="font-size:1.2em;letter-spacing:.08em">${esc(r.code)}</b> · valable ${r.expire_min} min, une seule fois`; }));
  $('#chrome-off', box)?.addEventListener('click', async () => { if (!await confirmer('Délier Chrome ? Les agents ne pourront plus utiliser ton navigateur.')) return; await api('/api/chrome', { method: 'DELETE' }).catch(err => toast(err.message, 'bad')); regChrome(el); });
}
// Association de CE PC depuis l'appli de bureau. Appli récente (associerAuto) : elle demande elle-même « Oui » sur le PC
// (fenêtre de Windows), fabrique le jeton et n'envoie que son empreinte. Appli installée plus ancienne : la demande est
// faite ici, dans la fenêtre de l'appli, puis le jeton (donné une fois) lui est remis. Jamais de phrase à retaper.
// Renvoie 'associe' | 'plus-tard' | 'non' | 'deja' | 'autre-pc' | 'impossible'.
async function associerCePC({ demande = false } = {}) {
  const D = window.jacquardDesktop;
  if (!D?.associerPC) return 'impossible';
  if (D.associerAuto) { const r = await D.associerAuto({ demande }); if (r?.etat === 'erreur') throw new Error(r.detail || 'association impossible'); return r?.etat || 'impossible'; }
  const choix = await boitePC();
  if (choix !== 'oui') { if (choix === 'non') LS.set('pcAutoRefus', true); return choix; }
  const r = await api('/api/pc/associer-appli', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-appli': 'bureau' }, body: {} });
  if (!r.jeton) throw new Error('réponse inattendue du serveur');
  await D.associerPC(r.jeton);
  LS.set('pcAutoRefus', false);
  return 'associe';
}
// La question, posée une fois dans la fenêtre de l'appli du PC : Oui / Plus tard / Non (ne plus demander).
function boitePC() {
  return new Promise(fin => {
    const d = document.createElement('div'); d.id = 'boite'; d.className = 'boite-pc';
    d.innerHTML = `<form class="dialog" role="alertdialog" aria-modal="true"><div class="dialog-b"><p class="boite-t"><b>Autoriser Jacquard à lancer des commandes sur ce PC ?</b></p><p class="muted">Chaque commande te sera demandée : tu vois la commande exacte et tu cliques pour l’autoriser. Par défaut seulement dans <code>Documents\\Projets</code> (réglable dans le menu Mode, barre de saisie), sans fenêtre. Tu pourras dissocier ce PC dans Réglages › Appareils.</p></div>
      <div class="dialog-f"><button type="button" class="btn" data-pc="non">Non, ne plus demander</button><button type="button" class="btn" data-pc="plus-tard">Plus tard</button><button class="btn primary" data-pc="oui">Oui</button></div></form>`;
    const fermer = v => { d.remove(); fin(v); };
    d.querySelector('form').onsubmit = e => { e.preventDefault(); fermer('oui'); };
    d.querySelectorAll('[data-pc]').forEach(b => { if (b.type === 'button') b.onclick = () => fermer(b.dataset.pc); });
    d.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fermer('plus-tard'); } });
    document.body.append(d); d.querySelector('[data-pc="oui"]').focus();
  });
}
// Au démarrage de l'appli du PC, compte principal connecté : si ni ce PC ni aucun autre n'est associé, on le propose une
// fois (« Plus tard » : à la prochaine ouverture ; « Non » : plus jamais, Réglages › Appareils reste possible). L'appli récente
// le fait d'elle-même (associerAuto) : rien à faire ici.
async function proposerAssociationPC() {
  const D = window.jacquardDesktop;
  if (!D?.associerPC || D.associerAuto || MOI?.id !== 'proprio' || S.pcPropose || LS.get('pcAutoRefus', false)) return;
  S.pcPropose = true;
  try {
    const ici = await D.etatPC().catch(() => null);
    if (!ici || ici.associe) return;
    const e = await api('/api/pc');
    if (e.associe) return;
    const r = await associerCePC();
    if (r === 'associe') toast('PC associé : Jacquard peut te proposer des commandes à lancer ici');
  } catch (err) { toast('Association du PC : ' + err.message, 'bad'); }
}

// ---------- Skills (Réglages › Skills) : comme les skills de Claude Code, chargées à la demande selon leur description ----------
async function regSkills(el, proj) {
  const l = await api(`/api/competences${proj?.id ? '?projet=' + encodeURIComponent(proj.id) : ''}`).catch(() => []);
  const groupes = {}; for (const k of l) (groupes[k.titre_portee] ||= []).push(k);
  const portees = [['jacquard', 'Tout Jacquard'], ...(proj?.parent_id ? [[`projet:${proj.id}`, `Ce projet (${proj.name})`]] : [])];
  el.innerHTML = `<h3>Skills</h3>
    <p class="muted" style="margin-top:0">Des méthodes que les agents chargent quand leur description correspond à ce qu'ils font (seules les descriptions sont lues d'avance : ça ne coûte presque rien). La conversation principale n'en a pas, elle délègue. Jacquard en crée aussi tout seul quand il repère un savoir-faire qui revient (marquées « auto », contrôlées, annulables ci-dessous).</p>
    <button class="btn sm primary" id="sk-new">${ic('plus')} Nouvelle skill</button>
    ${Object.entries(groupes).map(([t, ks]) => `<h4>${esc(t)}</h4>${ks.map(k => `<div class="reg-row"><span><span class="lbl"><code>${esc(k.nom)}</code>${k.auto ? ' <span class="muted">· auto</span>' : ''}</span><div class="sub">${esc(k.description)}</div></span><span style="display:flex;gap:6px"><button class="btn sm" data-sk-voir="${esc(k.portee)}|${esc(k.nom)}">${k.modifiable ? 'Modifier' : 'Lire'}</button>${k.modifiable ? `<button class="btn sm" data-sk-del="${esc(k.portee)}|${esc(k.nom)}">Retirer</button>` : ''}</span></div>`).join('')}`).join('')}
    <div id="sk-edit"></div><div id="sk-auto"></div>`;
  regAmeliorations($('#sk-auto'), () => regSkills(el, proj));
  const editeur = (k = {}, lecture = false, prop = null) => {
    $('#sk-edit').innerHTML = `<div class="card" style="margin-top:16px"><div class="card-h"><span class="lbl">${prop ? 'Skill proposée par un agent' : k.nom ? (lecture ? 'Skill intégrée (lecture seule)' : 'Modifier la skill') : 'Nouvelle skill'}</span></div>
      <label class="field">Nom (minuscules et tirets)<input id="sk-nom" value="${esc(k.nom || '')}" ${k.nom && !prop ? 'disabled' : ''}></label>
      <label class="field">Portée<select id="sk-portee" ${lecture ? 'disabled' : ''}>${portees.map(([v, n]) => `<option value="${esc(v)}" ${(k.portee || 'jacquard') === v ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
      <label class="field">Quand l'utiliser (description : c'est elle qui déclenche son chargement)<textarea id="sk-desc" style="min-height:60px" ${lecture ? 'readonly' : ''}>${esc(k.description || '')}</textarea></label>
      <label class="field">Méthode (Markdown)<textarea class="editor" id="sk-corps" style="min-height:220px" ${lecture ? 'readonly' : ''}>${esc(k.corps || '')}</textarea></label>
      <div style="display:flex;gap:8px;margin-top:8px">${lecture ? '' : `<button class="btn primary" id="sk-ok">${prop ? 'Accepter' : 'Enregistrer'}</button>`}${prop ? '<button class="btn" id="sk-non">Refuser</button>' : ''}<button class="btn" id="sk-x">Fermer</button></div></div>`;
    $('#sk-x').onclick = () => { $('#sk-edit').innerHTML = ''; };
    $('#sk-ok')?.addEventListener('click', async () => {
      const corps = { description: $('#sk-desc').value, corps: $('#sk-corps').value };
      try {
        if (prop) await api(`/api/competences/propositions/${prop}`, { method: 'POST', body: { decision: 'accepter', portee: $('#sk-portee').value, ...corps } });
        else await api(`/api/competences/${encodeURIComponent($('#sk-portee').value)}/${encodeURIComponent($('#sk-nom').value.trim())}`, { method: 'PUT', body: corps });
        toast('Skill enregistrée : elle sert dès le prochain tour des agents'); regSkills(el, proj); loadDemandes();
      } catch (err) { toast(err.message, 'bad'); }
    });
    $('#sk-non')?.addEventListener('click', async () => { await api(`/api/competences/propositions/${prop}`, { method: 'POST', body: { decision: 'refuser' } }).catch(err => toast(err.message, 'bad')); toast('Proposition refusée'); regSkills(el, proj); loadDemandes(); });
  };
  $('#sk-new').onclick = () => editeur();
  $$('[data-sk-voir]', el).forEach(b => b.onclick = async () => { const [portee, nom] = b.dataset.skVoir.split('|'); try { const k = await api(`/api/competences/${encodeURIComponent(portee)}/${nom}`); editeur(k, !k.modifiable); } catch (err) { toast(err.message, 'bad'); } });
  $$('[data-sk-del]', el).forEach(b => b.onclick = async () => { const [portee, nom] = b.dataset.skDel.split('|'); if (!await confirmer(`Retirer la skill « ${nom} » ? Elle est mise de côté, pas effacée.`)) return; await api(`/api/competences/${encodeURIComponent(portee)}/${nom}`, { method: 'DELETE' }).catch(err => toast(err.message, 'bad')); regSkills(el, proj); });
  if (S.propositionSkill) { const id = S.propositionSkill; S.propositionSkill = null; try { const pr = await api(`/api/competences/propositions/${id}`); editeur(pr, false, id); } catch (err) { toast(err.message, 'bad'); } }
}
// Améliorations automatiques (auto-amélioration, 29/11) : skills créés par Jacquard, fiches « Jacquard Évolution », refus des
// contrôles. Consultable ici, hors « En attente de toi » ; annulable ; l’utilisateur peut en ajouter.
async function regAmeliorations(el, recharger) {
  if (!el) return;
  const { entrees = [], signaux = {} } = await api('/api/ameliorations?limit=40').catch(() => ({}));
  const etiq = { skill: 'Skill', evolution: 'Jacquard Évolution', refus: 'Refusé' };
  el.innerHTML = `<h4>Améliorations automatiques</h4>
    <p class="muted" style="margin-top:0">Ce que Jacquard a repéré et fait seul. ${signaux.candidat ? `${signaux.candidat} signal(aux) attendent le passage quotidien.` : ''}</p>
    ${entrees.length ? entrees.map(x => `<div class="reg-row"><span><span class="lbl">${esc(etiq[x.type] || x.type)}${x.statut === 'annule' ? ' · annulé' : ''}</span><div class="sub">${esc(x.titre)} · ${esc(String(x.cree_le).slice(0, 16).replace('T', ' '))} · ${esc(x.origine || '')}</div></span>${x.statut === 'fait' && (x.type === 'skill' || x.action === 'cree') ? `<button class="btn sm" data-am-annuler="${x.id}">${x.type === 'skill' ? 'Annuler' : 'Écarter'}</button>` : ''}</div>`).join('') : '<p class="muted">Rien pour l’instant.</p>'}
    <div style="display:flex;gap:6px;margin-top:8px"><input id="am-titre" placeholder="Quelque chose cloche ? Une phrase : Jacquard le note dans Jacquard Évolution" style="flex:1"><button class="btn sm" id="am-ok">Ajouter</button></div>`;
  $$('[data-am-annuler]', el).forEach(b => b.onclick = async () => { try { await api(`/api/ameliorations/${b.dataset.amAnnuler}/annuler`, { method: 'POST' }); toast('Annulé'); recharger(); } catch (err) { toast(err.message, 'bad'); } });
  $('#am-ok').onclick = async () => { const t = $('#am-titre').value.trim(); if (!t) return; try { await api('/api/ameliorations', { method: 'POST', body: { type: 'evolution', titre: t } }); toast('Noté dans Jacquard Évolution'); recharger(); } catch (err) { toast(err.message, 'bad'); } };
}
// ---------- Bibliothèque (lot 7) : rôles préconçus (lancer_fil role) et skills de toutes origines, avec recherche ----------
async function regBibliotheque(el, proj, etat = {}) {
  const qs = new URLSearchParams(); if (etat.q) qs.set('q', etat.q); if (etat.role) qs.set('role', etat.role); if (proj?.id) qs.set('projet', proj.id);
  const d = await api(`/api/bibliotheque?${qs}`).catch(err => ({ roles: [], skills: [], erreur: err.message }));
  const tous = etat.tousRoles || (etat.q || etat.role ? null : d.roles);
  const pastille = t => `<span class="muted" style="font-size:12px;border:1px solid currentColor;border-radius:8px;padding:0 6px;margin-left:4px;opacity:.8">${esc(t)}</span>`;
  const pourNom = { principal: 'principal', pilote: 'pilote', fil: 'fil lancé' };
  const ficheRole = r => `<div class="reg-row" style="align-items:flex-start"><span><span class="lbl"><code>${esc(r.id)}</code> · ${esc(r.nom)}${r.permanent ? pastille('rôle permanent') : ''}${(r.pour || []).map(p => pastille(pourNom[p] || p)).join('')}${r.surcharge ? pastille('surchargé dans ce projet') : r.source === 'projet' ? pastille('rôle du projet') : r.source === 'parent' ? pastille('rôle d’un projet parent') : ''}</span>
    <div class="sub">${esc(r.description)}</div>
    ${r.herite?.length ? `<div class="sub"><b>Hérite de :</b> ${r.herite.map(h => `<code>${esc(h)}</code>`).join(' › ')} (droits : intersection, jamais plus)</div>` : ''}
    <div class="sub"><b>Quand :</b> ${esc(r.quand)}${r.pas_quand ? ` — <b>pas pour :</b> ${esc(r.pas_quand)}` : ''}</div>
    <div class="sub"><b>Droits :</b> profil ${esc(r.profil)}, niveau ${esc(r.niveau_max)}, réseau ${esc(r.reseau)}${r.outils_retires?.length ? `, sans ${esc(r.outils_retires.join(', '))}` : ''} · outils de Jacquard : ${esc(String(r.outils_jacquard))}${r.outils_jacquard_retires ? ` sauf ${esc(r.outils_jacquard_retires.join(', '))}` : ''}</div>
    <div class="sub"><b>Modèle :</b> ${esc((r.modele.conseille || []).join(' › ') || 'Auto')} (type ${esc(r.modele.type)}${r.modele.plancher ? `, plancher ${esc(r.modele.plancher)}` : ''}${r.modele.autre_que_parent ? ', autre modèle que le parent' : ''}) · effort ${esc(r.effort)}</div>
    ${r.skills?.length ? `<div class="sub"><b>Skills :</b> ${r.skills.map(k => `<a href="#" data-bib-skill="${esc(k)}">${esc(k)}</a>`).join(', ')}</div>` : ''}
    <details class="sub"><summary>Brief, compte rendu, fin</summary><div><b>But :</b> ${esc(r.brief.but)}</div><div><b>Contexte :</b> ${esc(r.brief.contexte)}</div><div><b>Fini quand :</b> ${esc(r.brief.fini_quand)}</div><div style="white-space:pre-wrap"><b>Compte rendu :</b> ${esc(r.compte_rendu)}</div><div><b>Critère de fin :</b> ${esc(r.fin)}</div></details></span>
    <button class="btn sm" data-bib-role="${esc(r.id)}">Ses skills</button></div>`;
  const ligneSkill = k => `<div class="reg-row"><span><span class="lbl"><code>${esc(k.nom)}</code>${pastille(k.origine_nom)}${(k.roles || []).length ? ` <span class="muted">· ${esc(k.roles.join(', '))}</span>` : ''}${noteSkillHtml(k)}</span><div class="sub">${esc(k.description)}</div></span><button class="btn sm" data-bib-lire="${esc(k.portee)}|${esc(k.nom)}">Lire</button></div>`;
  el.innerHTML = `<h3>Bibliothèque</h3>
    <p class="muted" style="margin-top:0">Rôles préconçus que Jacquard et ses pilotes donnent aux fils qu'ils lancent (outils restreints — jamais plus que d'habitude —, modèle conseillé, consigne, compte rendu), et toutes les skills : intégrées, les tiennes, celles que Jacquard écrit seul, celles du projet. ${d.total ? `${d.total.roles} rôles, ${d.total.skills} skills.` : ''}</p>
    <div style="display:flex;gap:6px;flex-wrap:wrap"><input id="bib-q" placeholder="Chercher (ex. revue de code, mail, réunion, tests)" value="${esc(etat.q || '')}" style="flex:1;min-width:200px">
      <select id="bib-role"><option value="">Tous les rôles</option>${(tous || []).map(r => `<option value="${esc(r.id)}" ${etat.role === r.id ? 'selected' : ''}>${esc(r.nom)}</option>`).join('')}</select></div>
    ${d.affectations ? `<h4>Qui joue quel rôle</h4>
      <div class="reg-row"><span><span class="lbl">Conversation principale de Jacquard</span><div class="sub">Orchestrateur principal, tout en haut${d.affectations.principal.choisi ? '' : ' (rôle par défaut)'}.</div></span><select data-bib-aff="principal">${d.affectations.choix.principal.map(id => `<option value="${esc(id)}" ${d.affectations.principal.role === id ? 'selected' : ''}>${esc(id)}</option>`).join('')}</select></div>
      ${d.affectations.pilote ? `<div class="reg-row"><span><span class="lbl">Pilote de ce projet</span><div class="sub">${d.affectations.pilote.herite_de ? `Hérité du projet parent (${esc(d.affectations.pilote.herite_de)}). ` : ''}Sans choix : le pilote habituel.</div></span><select data-bib-aff="pilote"><option value="">Pilote habituel</option>${d.affectations.choix.pilote.map(id => `<option value="${esc(id)}" ${d.affectations.pilote.role === id ? 'selected' : ''}>${esc(id)}</option>`).join('')}</select></div>` : ''}
      <p class="muted" style="margin-top:4px">Un rôle ne fait que restreindre les outils habituels et préciser la consigne. Pour adapter un rôle à ce projet sans toucher l'original : fichier <code>donnees/roles-bibliotheque/&lt;id&gt;.yaml</code> du projet (même id = surcharge ; <code>base:</code>, <code>ajoute:</code>, <code>retire:</code> pour composer).</p>` : ''}
    ${d.erreur ? `<p class="bad">${esc(d.erreur)}</p>` : ''}${(d.erreurs || []).length ? `<p class="bad">Rôles ignorés (fichier invalide) : ${esc(d.erreurs.map(e => `${e.id} (${e.erreurs[0]})`).join(' ; '))}</p>` : ''}
    <h4>Rôles (${d.roles.length})</h4>${d.roles.map(ficheRole).join('') || '<p class="muted">Aucun rôle ne correspond.</p>'}
    <h4>Skills (${d.skills.length})</h4><p class="muted" style="margin:0 0 6px">Triées ${etat.tri === 'pertinence' && etat.q ? 'par pertinence' : 'par note'} · <a href="#" id="bib-tri">${etat.tri === 'pertinence' ? 'trier par note' : 'trier par pertinence'}</a></p>${(etat.tri === 'pertinence' && etat.q ? d.skills : trierParNote(d.skills)).map(ligneSkill).join('') || '<p class="muted">Aucune skill ne correspond.</p>'}
    <div id="bib-lecture"></div><div id="bib-classements"></div>`;
  const relancer = o => regBibliotheque(el, proj, { ...etat, tousRoles: tous, ...o });
  installerClassement({ api, toast, rafraichir: () => relancer({}) }); remplirClassements($('#bib-classements'));
  $('#bib-tri').onclick = e => { e.preventDefault(); relancer({ tri: etat.tri === 'pertinence' ? 'note' : 'pertinence' }); };
  let minuterie; $('#bib-q').oninput = e => { clearTimeout(minuterie); const v = e.target.value; minuterie = setTimeout(() => relancer({ q: v, role: '' }).then(() => { const i = $('#bib-q'); i.focus(); i.setSelectionRange(v.length, v.length); }), 250); };
  $('#bib-role').onchange = e => relancer({ role: e.target.value, q: '' });
  $$('[data-bib-aff]', el).forEach(s => s.onchange = async () => {
    try { await api('/api/roles/affectations', { method: 'PUT', body: { creneau: s.dataset.bibAff, projet: s.dataset.bibAff === 'pilote' ? proj?.id : null, role: s.value || null } }); toast('Rôle changé : effet au prochain tour'); relancer({}); }
    catch (err) { toast(err.message, 'bad'); relancer({}); } });
  $$('[data-bib-role]', el).forEach(b => b.onclick = () => relancer({ role: b.dataset.bibRole, q: '' }));
  $$('[data-bib-skill]', el).forEach(a => a.onclick = e => { e.preventDefault(); relancer({ q: a.dataset.bibSkill, role: '' }); });
  $$('[data-bib-lire]', el).forEach(b => b.onclick = async () => { const [portee, nom] = b.dataset.bibLire.split('|');
    try { const k = await api(`/api/competences/${encodeURIComponent(portee)}/${encodeURIComponent(nom)}`); $('#bib-lecture').innerHTML = `<div class="card" style="margin-top:16px"><div class="card-h"><span class="lbl">${esc(nom)}</span><span class="grow"></span><button class="btn sm" id="bib-x">Fermer</button></div><div class="sub">${esc(k.description || '')}</div><pre style="white-space:pre-wrap">${esc(k.corps || '')}</pre></div>`; $('#bib-x').onclick = () => { $('#bib-lecture').innerHTML = ''; }; $('#bib-lecture').scrollIntoView({ block: 'nearest' }); }
    catch (err) { toast(err.message, 'bad'); } });
}
// Depuis la file d'attente : ouvrir la proposition de skill dans Réglages › Skills.
document.addEventListener('click', e => { const b = e.target.closest?.('[data-skill-prop]'); if (!b) return; S.propositionSkill = b.dataset.skillProp; projectSettings('skills'); });

// Filet de sécurité : un fil affiché « en train de répondre » est revérifié auprès du serveur toutes les 15 s ; s'il ne
// répond plus (erreur réseau, 502, redémarrage), l'interface se remet d'elle-même, sans recharger la page.
async function resynchroniser() {
  // Après une coupure (redémarrage du serveur, téléphone en veille) : les accords et la file ont pu changer.
  loadPermissions(); loadDemandes();
  if (!S.thread) return;
  try { await loadThread(S.thread.id); renderComposer(); if (S.tab === 'conv' && !S.special) renderConv($('#view')); } catch {}
}
setInterval(async () => {
  if (!S.thread || !S.busy.has(S.thread.id) || document.hidden) return;
  try { const d = await api(`/api/threads/${S.thread.id}`); if (!d.occupe) resynchroniser(); } catch {}
}, 15000);

// ---------- Contexte et coût (A7 / A11) ----------
// Sous chaque réponse : tokens neufs, relus du cache, écrits en cache, sortie, et coût en équivalent API (indicatif :
// rien n'est facturé, tout passe par les abonnements). En-tête du fil : jauge du contexte et budget. Dans le fil :
// compactions, passations et retours arrière visibles ; menu d'un message : revenir ici, résumer avant / après.
S.voirMasques = new Set();
S.conso = {};
// 26/11 : l’utilisateur n'a que des abonnements. L'affichage principal est la PART DE QUOTA (réelle quand le fournisseur la donne,
// sinon « estimée » à partir de l'équivalent API). L'équivalent API n'apparaît qu'en infobulle ou sur la page Usage, en euros
// (une seule devise), libellé « indicatif, rien n'est facturé ». Plus aucun plafond de budget : seulement de l'information.
S.qr = null;
async function chargerQuotasRapides(force = false) {
  if (!force && S.qr && Date.now() - S.qr.t < 60e3) return S.qr;
  try { const d = await api('/api/quotas/rapide'); S.qr = { ...d, t: Date.now() }; } catch {}
  return S.qr;
}
const TAUX_EUR = () => S.tauxEur || 0.86;
const famQuota = m => /gpt|codex|o\d/i.test(m || '') ? 'codex' : 'claude';
const semUsd = (fam = 'claude') => S.qr?.etalons?.[fam]?.semaine_usd || (fam === 'codex' ? 150 : 1500);
const partSem = (usdX, fam = 'claude') => usdX == null ? null : 100 * usdX / semUsd(fam);
const pct = p => p == null ? '—' : p > 0 && p < 0.01 ? '< 0,01 %' : `${(p < 1 ? Math.round(p * 100) / 100 : p < 10 ? Math.round(p * 10) / 10 : Math.round(p)).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'))} %`;
const eurApi = x => x == null ? '—' : (x * TAUX_EUR()).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { style: 'currency', currency: 'EUR', minimumFractionDigits: x * TAUX_EUR() < 1 ? 3 : 2, maximumFractionDigits: x * TAUX_EUR() < 1 ? 3 : 2 });
const usd = eurApi; // compatibilité : tout montant affiché est en euros (équivalent API indicatif)
const quandRaz = iso => { if (!iso) return ''; const d = new Date(iso); if (d < Date.now()) return ''; const h = (d - Date.now()) / 3600e3; return h < 20 ? `à ${d.toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { hour: '2-digit', minute: '2-digit' })}` : d.toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { weekday: 'short', hour: '2-digit', minute: '2-digit' }); };
// Modèle EXACT du tour (02/12, server/modele-trace.mjs) : lu chez le moteur (transcription agy, flux Claude, réponse du
// local, journal Codex). Badge discret sur chaque réponse ; l'infobulle donne la source de la preuve.
function nomModeleExact(id) {
  const s = String(id || '').trim(), cap = x => x.charAt(0).toUpperCase() + x.slice(1);
  let m = s.match(/^gemini-([\d.]+)-([a-z]+)(?:-(low|medium|high|xhigh))?$/i);
  if (m) return `Gemini ${m[1]} ${cap(m[2])}${m[3] ? ` · ${m[3]}` : ''}`;
  m = s.match(/^claude-(opus|sonnet|haiku|fable)-(\d+)-(\d+)(?:-(low|medium|high|xhigh))?/i);
  if (m) return `Claude ${cap(m[1])} ${m[2]}.${m[3]}${m[4] ? ` · ${m[4]}` : ''}`;
  return s;
}
function badgeModele(u) {
  if (!u?.modele) return '';
  const ok = u.modele_verifie, ecart = Array.isArray(u.modele_ecart) && u.modele_ecart.length;
  const titre = ecart ? `Attention : demandé ${u.modele_demande}, le moteur a répondu avec ${u.modele_ecart.join(', ')} (lu dans ${u.modele_source})`
    : ok ? `Modèle réel : ${u.modele}\nLu dans : ${u.modele_source}${u.modeles_vus ? `\nVus dans ce tour : ${u.modeles_vus.join(', ')}` : ''}${u.modele_demande && u.modele_demande !== u.modele ? `\nDemandé : ${u.modele_demande}` : ''}`
    : `Modèle demandé : ${u.modele}\nNon vérifié : le moteur ne l'a pas confirmé${u.modele_source ? ` (${u.modele_source})` : ''}`;
  return `<span class="modele-reel ${ecart ? 'ecart' : ok ? 'ok' : 'nv'}" title="${esc(titre)}">${esc(nomModeleExact(u.modele))}${ecart ? ' ⚠' : ok ? ' ✓' : ' · non vérifié'}</span>`;
}
function usageLigne(u) {
  if (!u) return '';
  const neufs = u.neufs ?? Math.max(0, (u.input_tokens || 0) - (u.cache_tokens || 0) - (u.cache_ecrit || 0));
  const detail = `Tokens neufs : ${neufs}\nRelus du cache : ${u.cache_tokens || 0} (environ 10 fois moins chers)\nÉcrits en cache : ${u.cache_ecrit || 0}\nSortie : ${u.output_tokens || 0}` +
    `${u.contexte ? `\nContexte au dernier appel : ${u.contexte}` : ''}${u.appels ? `\nAppels d'API : ${u.appels}${u.sous_agents ? ` (dont ${u.sous_agents} de sous-agents)` : ''}` : ''}` +
    `${u.cout_usd != null ? `\nPart estimée du quota de la semaine ${famQuota(u.modele) === 'codex' ? 'Codex' : 'Claude'} : ${pct(partSem(u.cout_usd, famQuota(u.modele)))}\nÉquivalent API (indicatif, rien n'est facturé) : ${eurApi(u.cout_usd)}` : ''}`;
  const p = u.cout_usd != null ? partSem(u.cout_usd, famQuota(u.modele)) : null;
  return ` · <span class="u-tour" title="${esc(detail)}">${fmtTok(neufs)} neufs · ${fmtTok(u.cache_tokens || 0)} lus · ${fmtTok(u.cache_ecrit || 0)} écrits · ${fmtTok(u.output_tokens || 0)} sortie${p != null ? ` · ≈ ${pct(p)} sem.` : ''}${u.appels > 1 ? ` · ${u.appels} appels` : ''}</span>`;
}
// Lignes d'événement d'une même demande d'accord (Qn), dans l'ordre du fil ; index refait quand S.messages change.
let accIdx = { msgs: null, n: -1, map: new Map() };
function accordLignes(id) {
  if (accIdx.msgs !== S.messages || accIdx.n !== S.messages.length) {
    const map = new Map();
    for (const x of S.messages) if (x.role === 'evenement') { const mx = metaDe(x), a = mx?.accord || mx?.attente; if (a?.id != null) { if (!map.has(a.id)) map.set(a.id, []); map.get(a.id).push(x); } }
    accIdx = { msgs: S.messages, n: S.messages.length, map };
  }
  return accIdx.map.get(id) || [];
}
// Question à plusieurs points (07/12, l’utilisateur : « plus simple ») : chaque point numéroté « 1. … » reçoit Oui / Non ;
// les choix s'écrivent dans la réponse (« 1 oui, 2 non… »), qui reste modifiable à la main. Valider = oui à tout,
// Refuser = non à tout. Purs : testés par test/ui/t49-cartes-question.
function pointsQuestion(texte) {
  const l = [];
  for (const ligne of String(texte || '').split(/\n/)) { const m = /^\s*(\d{1,2})[.)]\s+(.+)$/.exec(ligne); if (m) l.push({ n: +m[1], texte: m[2].trim() }); else if (l.length && ligne.trim() && !/^\s*(détail|detail)\b/i.test(ligne)) l.at(-1).texte += ' ' + ligne.trim(); }
  return l.length >= 2 && l.every((p, i) => p.n === i + 1) ? l : [];
}
const texteSansPoints = texte => { const L = String(texte || '').split(/\n/), i = L.findIndex(x => /^\s*\d{1,2}[.)]\s+/.test(x)); return [...L.slice(0, i < 0 ? L.length : i), ...L.slice(i < 0 ? L.length : i).filter(x => /^\s*(détail|detail)\b/i.test(x))].join('\n').trim(); };
function pointsHtml(q) {
  const pts = pointsQuestion(q.texte); if (!pts.length) return '';
  return `<ol class="aq-points" data-aq-points="${q.id}">${pts.map(p => `<li class="aq-pt" data-n="${p.n}"><span class="aq-pt-n">${p.n}</span><span class="aq-pt-t">${esc(p.texte)}</span><span class="aq-on" role="group" aria-label="Point ${p.n}"><button type="button" data-aq-choix="oui" aria-pressed="false">Oui</button><button type="button" data-aq-choix="non" aria-pressed="false">Non</button></span></li>`).join('')}</ol>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-aq-choix]'); if (!b) return;
  const pt = b.closest('.aq-pt'), ol = b.closest('.aq-points'), carte = b.closest('.aq, .dq'); if (!pt || !ol) return;
  const deja = b.getAttribute('aria-pressed') === 'true';
  pt.querySelectorAll('[data-aq-choix]').forEach(x => x.setAttribute('aria-pressed', 'false'));
  if (!deja) b.setAttribute('aria-pressed', 'true');
  pt.dataset.choix = deja ? '' : b.dataset.aqChoix;
  const rep = carte?.querySelector('.aq-rep'); if (!rep) return;
  rep.value = [...ol.querySelectorAll('.aq-pt')].filter(x => x.dataset.choix).map(x => `${x.dataset.n} ${x.dataset.choix}`).join(', ');
});
// Événements du fil (role « evenement ») : une ligne de séparation, dépliable.
function evenementHtml(m, meta) {
  meta = meta || {};
  const heure = `<span class="time">${hhmm(m.created_at)}</span>`;
  if (meta.skill_retour) return retourSkillHtml(m, meta, { heure });
  if (meta.bascule_modele) return basculeHtml(m, meta, heure); // « ↔ passé à Sonnet » (web/modifs-fil.js) // 👍 / 👎 après l'usage d'un skill (web/classement.js)
  if (meta.compaction) {
    const c = meta.compaction, pass = !!meta.passation || c.declencheur === 'passation';
    const tok = c.tokens_avant ? `<span class="muted tech">${fmtTok(c.tokens_avant)} → ≈ ${fmtTok(c.tokens_apres || 0)} tokens</span>` : '';
    return `<details class="m-ev ${pass ? 'pass' : 'ctx'}" ${ouvPage('e' + m.id)}><summary><span class="m-ev-l"></span>${ic(pass ? 'arrowright' : 'brain')}<b>${esc(m.content)}</b>${tok}${heure}<span class="m-ev-l"></span></summary>
      <div class="m-ev-b"><div class="muted">${pass ? `Fiche de passation${meta.passation?.ecrite_par ? ` (écrite par ${esc(meta.passation.ecrite_par === 'agent' ? 'l’agent' : 'le modèle de résumé')})` : ''} : la nouvelle session repart de cette fiche seule.` : `Ce résumé remplace, pour le modèle, les messages #${c.de} à #${c.a} (ils restent ici et dans l’archive).`}${c.modele ? ` · ${esc(c.modele)}` : ''}</div><div class="m-body">${md(c.resume || '')}</div></div></details>`;
  }
  if (meta.retour) {
    const r = meta.retour, actif = S.messages.some(x => x.masque === r.id), vu = S.voirMasques.has(r.id);
    return `<div class="m-ev ret"><span class="m-ev-l"></span>${ic('arrowup')}<b>${esc(m.content)}</b>${heure}${actif ? `<button class="btn sm ghost" data-masques="${r.id}">${vu ? 'Masquer' : 'Afficher'} les messages archivés</button><button class="btn sm" data-rewind-annuler="${r.id}">Annuler ce retour</button>` : '<span class="muted">annulé</span>'}<span class="m-ev-l"></span></div>`;
  }
  // Accord différé : une ligne compacte qui mène à la demande dans « En attente de toi » (l'agent n'attend pas).
  // Élément « En attente de toi » déposé par l'agent (geste, question, relecture) : même ligne compacte et cliquable.
  const vraiAccord = !!meta.accord;
  if (meta.attente && !meta.accord) meta.accord = { ...meta.attente, icone: 'task' };
  if (meta.accord) {
    // Une demande = une carte (13/12) : la carte ouverte n'est dessinée qu'à la première ligne de cette demande.
    if (!vraiAccord && meta.accord.id != null) { const memes = accordLignes(meta.accord.id); if (memes.length && memes[0].id !== m.id) return ''; }
    // Une demande = UNE carte dans le fil (04/12, l’utilisateur : « quand j'accepte, j'ai l'impression d'envoyer un message ») :
    // les lignes suivantes de la même demande (« Accord donné », « Fait », « Échec ») ne s'affichent plus ; la première
    // change d'état sur place (en attente → exécution… → exécutée / échec / refusée). Tout reste en base et au journal.
    let stLignes = null;
    if (vraiAccord && meta.accord.id != null) {
      const memes = accordLignes(meta.accord.id);
      if (memes.length && memes[0].id !== m.id) return '';
      stLignes = memes.length ? metaDe(memes.at(-1))?.accord?.statut : null;
    }
    const a = meta.accord, q = (S.demandes || []).find(d => d.id === a.id);
    const st = q && (a.statut === 'ouverte' || vraiAccord) ? q.statut : (stLignes || a.statut);
    // Demande d'accord du garde encore ouverte : Autoriser / Refuser sur la carte même (un clic, aucun message envoyé).
    if (vraiAccord && q && q.statut === 'ouverte' && q.differee && !q.renforce && (q.type === 'permission' || q.type === 'suppression')) {
      return `<div class="m-ev acc-carte acc-perm" data-qid="${q.id}"><div class="acc-carte-q">${ic('shield')}<b>${q.type === 'suppression' ? 'Supprimer ?' : 'Est-ce que tu acceptes ?'}</b><a class="acc-q" href="#/attente/${q.id}" title="Ouvrir le détail dans « En attente de toi »">Q${q.id}</a>${heure}</div><div class="acc-carte-t">${esc(q.resume?.phrase || q.titre)}</div><div class="acc-carte-b"><button class="btn sm${q.type === 'suppression' ? ' danger' : ' primary'}" data-dq-rep="${q.id}:oui">Autoriser</button>${q.toujours ? `<button class="btn sm" data-dq-rep="${q.id}:toujours" title="Autoriser maintenant et ne plus redemander ce genre de commande dans ce projet">Toujours pour ce projet</button>` : ''}<button class="btn sm" data-dq-rep="${q.id}:non">Refuser</button></div></div>`;
    }
    if (vraiAccord && st && st !== 'ouverte') {
      const titre = String(q?.resume?.phrase || q?.titre || m.content).replace(/^Accord demandé : /, '').replace(/\s*→ En attente de toi \(Q\d+\)\s*$/, '');
      return `<a class="m-ev acc ${esc(st)}" href="#/attente/${a.id}" title="${esc(`Q${a.id} : ${titre}`)}"><span class="m-ev-l"></span>${ic(meta.accord.icone || 'shield')}<b>${esc(evenementCourt(titre))}</b><span class="acc-st">${esc(ETAT_ACCORD[st] || st)}</span>${heure}<span class="m-ev-l"></span></a>`;
    }
    // Accord ou question encore ouvert : vraie carte Valider / Refuser dans le fil (comme la carte d'un message à envoyer).
    if (q && q.statut === 'ouverte' && q.plus_tard) {
      return `<a class="m-ev acc plus-tard" href="#/attente/${q.id}" title="${esc(`Q${q.id} : ${q.titre}`)}"><span class="m-ev-l"></span>${ic('clock')}<b>${esc(evenementCourt(q.titre))}</b><span class="acc-st">${q.plus_tard.jusqua ? `revient ${esc(heureCourte(q.plus_tard.jusqua))}` : 'à plus tard'}</span>${heure}<span class="m-ev-l"></span></a>`;
    }
    if (q && q.statut === 'ouverte' && q.attente && (q.type === 'accord' || q.type === 'question')) {
      return `<div class="m-ev acc-carte aq ouverte" data-qid="${q.id}"><div class="acc-carte-q">${ic(q.type === 'question' ? 'chat' : 'shield')}<b>${q.type === 'question' ? 'Question' : 'Est-ce que tu acceptes ?'}</b></div><div class="acc-carte-t">${esc(q.titre)}</div>${q.texte ? `<div class="aq-texte">${esc(pointsQuestion(q.texte).length >= 2 ? texteSansPoints(q.texte) : q.texte)}</div>` : ''}${q.type === 'question' ? pointsHtml(q) : ''}${q.commande ? `<pre class="perm-cible">${esc(q.commande)}</pre>` : ''}${q.plus_tard ? `<div class="aq-note">Remise à plus tard${q.plus_tard.jusqua ? ` : revient ${esc(heureCourte(q.plus_tard.jusqua))}` : ' (sans date)'}.</div>` : ''}<div class="acc-carte-b">${attenteBoutons(q, 'sm')}</div></div>`;
    }
    return `<a class="m-ev acc ${esc(st)}" href="#/attente/${a.id}" title="Ouvrir la demande Q${a.id} dans « En attente de toi »"><span class="m-ev-l"></span>${ic(meta.accord.icone || 'shield')}<b title="${esc(m.content)}">${esc(evenementCourt(m.content))}</b>${a.statut === 'ouverte' ? `<span class="acc-st">${esc(ETAT_ACCORD[st] || st)}</span>` : ''}${heure}<span class="m-ev-l"></span></a>`;
  }
  if (meta.budget) {
    // Ancien « budget atteint » (avant le 26/11) : il n'y a plus de plafond, la ligne reste pour l'historique.
    return `<div class="m-ev bud"><span class="m-ev-l"></span>${ic('chart')}<span class="muted">${esc(m.content)} (ancien plafond, supprimé le 26/11)</span>${heure}<span class="m-ev-l"></span></div>`;
  }
  if (meta.pause_filet) {
    const dernier = S.messages.filter(x => x.role === 'evenement' && /"pause_filet":\{/.test(typeof x.meta === 'string' ? x.meta : JSON.stringify(x.meta || {}))).at(-1)?.id === m.id;
    const ouvert = dernier && S.thread?.etat === 'pause_filet';
    return `<div class="m-ev bud${ouvert ? ' on' : ''}"><span class="m-ev-l"></span>${ic('shield')}<b>${esc(m.content)}</b>${heure}${ouvert ? boutonReprendre(m.thread_id) : ''}<span class="m-ev-l"></span></div>`;
  }
  const court = evenementCourt(m.content);
  return `<div class="m-ev ev-court" data-ev-plier title="${esc(m.content)}"><span class="m-ev-l"></span><span class="ev-t" data-court="${esc(court)}" data-plein="${esc(m.content)}">${esc(court)}</span>${heure}<span class="m-ev-l"></span></div>`;
}
const boutonsBudget = tid => `<span class="bud-b"><button class="btn sm primary" data-budget="${tid}:continuer:1">Continuer +1 €</button><button class="btn sm" data-budget="${tid}:continuer:5">+5 €</button><button class="btn sm" data-budget="${tid}:autre">Autre…</button><button class="btn sm ghost" data-budget="${tid}:arreter">Arrêter</button></span>`;
const boutonReprendre = tid => `<span class="bud-b"><button class="btn sm primary" data-reprendre="${tid}">Reprendre</button></span>`;
// Bandeau sous la conversation quand le filet de sécurité a mis le fil en pause (vrai emballement seulement).
function bandeauBudget() {
  if (S.thread?.etat !== 'pause_filet') return '';
  return `<div class="bud-band">${ic('shield')}<div><b>Fil en pause</b> — le filet de sécurité a arrêté un emballement (boucle ou consommation anormale) après avoir prévenu l’agent. Son travail et sa fiche de passation sont gardés.</div>${boutonReprendre(S.thread.id)}</div>`;
}
// En-tête du fil : les anciennes pastilles (contexte, part du quota, quota) sont remplacées par le rond de quota.
function rendreChipsCtx() { rendreRond(); }
async function rafraichirCtx() {
  if (!S.thread) return;
  const tid = S.thread.id;
  try { const d = await api(`/api/threads/${tid}/contexte`); if (tid !== S.thread?.id) return;
    S.ctx = { tokens: d.tokens, seuil: d.seuil, passation: d.passation, en_cours: d.en_cours, compaction_coupee: d.compaction_coupee };
    S.budget = d.budget; rendreChipsCtx(); return d;
  } catch { return null; }
}
// Détail du contexte et du budget (fenêtre) : jauge, compacter (avec consigne), passation, budget, historique.
async function fenetreCtx() {
  const d = await rafraichirCtx(); if (!d) return;
  const b = d.budget || {}, p = d.tokens && d.seuil ? Math.min(100, Math.round(100 * d.tokens / d.seuil)) : 0;
  const lignes = (d.compactions || []).map(c => `<details class="cx-h"><summary><b>${({ auto: 'Résumé automatique', manuel: '/compact', avant: 'Résumé jusqu’à un message', apres: 'Résumé à partir d’un message', passation: 'Passation de relais', cli: 'Résumé de Claude Code' })[c.declencheur] || c.declencheur}</b> · messages #${c.de_message}–#${c.a_message}${c.tokens_avant ? ` · ${fmtTok(c.tokens_avant)} avant` : ''} · ${new Date(c.cree_le).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { dateStyle: 'short', timeStyle: 'short' })}${c.actif ? '' : ' · <span class="muted">désactivé (retour arrière)</span>'}</summary><div class="m-body">${md(c.resume || '')}</div></details>`).join('') || '<p class="muted">Aucun résumé pour l’instant.</p>';
  await chargerQuotasRapides();
  $('#modal').innerHTML = `<div class="dialog cx-dialog"><div class="dialog-h">Contexte et consommation du fil</div><div class="dialog-b">
    <div class="cx-sec"><div class="cx-t">Contexte</div><div class="u-l"><span>${d.tokens ? fmtTok(d.tokens) : '—'} tokens au dernier appel</span><span>${p} % du seuil (${fmtTok(d.seuil)})</span></div><div class="q-bar big"><span class="${p > 90 ? 'bad' : p > 70 ? 'warn' : ''}" style="width:${p}%"></span></div>
      <p class="muted">Au-delà de ${fmtTok(d.seuil)} tokens, le fil est résumé automatiquement (la suite repart du résumé). En plein travail, au-delà de ${fmtTok(d.passation)}, l’agent termine son étape et écrit une fiche de passation. Rien n’est supprimé.</p>
      <div class="cx-row"><input id="cx-consigne" placeholder="Consigne pour le résumé (facultatif), ex. garde les chiffres du devis"><button class="btn" id="cx-compact">Compacter maintenant</button><button class="btn ghost" id="cx-pass">Passation maintenant</button></div></div>
    <div class="cx-sec"><div class="cx-t">Consommation ${b.limite?.periode === 'jour' ? '(24 h glissantes)' : 'du fil'} <span class="muted">· information : pas de plafond, l’agent gère lui-même</span></div>
      <div class="u-l"><span>≈ <b>${pct(partSem(b.depense?.usd || 0))}</b> du quota de la semaine Claude (estimé) · ${fmtTok(b.depense?.tokens || 0)} tokens comptés${b.depense?.enfants ? ` · ${b.depense.enfants} fil(s) ou tâche(s) lancés compris` : ''}</span><span>${b.limite?.usd != null ? `allocation ≈ ${pct(partSem(b.limite.usd))}` : ''}${b.limite?.tokens != null ? ` · ${fmtTok(b.limite.tokens)} tokens` : ''}${b.limite?.usd == null && b.limite?.tokens == null ? 'sans allocation' : ''}</span></div>
      ${b.limite?.usd != null || b.limite?.tokens != null ? `<div class="q-bar big"><span class="${(b.ratio || 0) > 1 ? 'warn' : ''}" style="width:${Math.min(100, Math.round(100 * (b.ratio || 0)))}%"></span></div>` : ''}
      <p class="muted">L’allocation est une cible que l’agent voit dans son contexte (avec les quotas de tes abonnements) : en approchant, il résume, confie le reste à un modèle moins cher ou rend la main avec une fiche. Rien ne l’arrête, sauf le filet de sécurité en cas de vraie boucle ou de consommation anormale. Part estimée : ${S.qr?.etalons?.claude?.source === 'appris' ? 'étalon appris de tes mesures' : 'étalon par défaut du plan'} (100 % ≈ ${eurApi(semUsd())} d’équivalent API, indicatif, rien n’est facturé : ici ${eurApi(b.depense?.usd || 0)}).</p>
      <div class="cx-row"><label>Allocation (% de la semaine) <input id="cx-pct" type="number" min="0" step="0.05" value="${b.limite?.usd != null && b.limite?.source !== 'regles' ? Math.round(partSem(b.limite.usd) * 100) / 100 : ''}" placeholder="${b.limite?.usd != null ? Math.round(partSem(b.limite.usd) * 100) / 100 : ''}"></label><button class="btn" id="cx-bud">Enregistrer</button></div></div>
    <div class="cx-sec"><div class="cx-t">Résumés et passations</div>${lignes}</div>
    <p class="muted">Commandes : <code>/compact [consigne]</code> · <code>/rewind [n°]</code> · <code>/passation</code> · <code>/side [question]</code> (à côté, sans toucher au fil) · <code>/handoff [objectif]</code> (fil propre). Sur un message : menu ⋯ pour revenir à ce point ou résumer avant / après.</p>
  </div><div class="dialog-f"><button class="btn" data-act="close-modal">Fermer</button></div></div>`;
  $('#modal').hidden = false;
  // Fermeture (fond ou bouton) seulement pour cette fenêtre : le gestionnaire s'efface ensuite.
  $('#modal').onclick = e => { if (!$('.cx-dialog')) { $('#modal').onclick = null; return; } if (e.target.id === 'modal' || e.target.closest('[data-act="close-modal"]')) { $('#modal').onclick = null; closeModal(); } };
  const tid = S.thread.id;
  $('#cx-compact').onclick = async () => { const bt = $('#cx-compact'); bt.disabled = true; bt.textContent = 'Résumé en cours…'; try { await api(`/api/threads/${tid}/compacter`, { method: 'POST', body: { consigne: $('#cx-consigne').value } }); toast('Contexte résumé : la suite repart du résumé'); closeModal(); await loadThread(tid); renderConv($('#view')); rafraichirCtx(); } catch (err) { toast(err.message, 'bad'); bt.disabled = false; bt.textContent = 'Compacter maintenant'; } };
  $('#cx-pass').onclick = async () => { const bt = $('#cx-pass'); bt.disabled = true; try { await api(`/api/threads/${tid}/passation`, { method: 'POST', body: {} }); toast('Fiche de passation écrite : une nouvelle session repartira d’elle'); closeModal(); await loadThread(tid); renderConv($('#view')); rafraichirCtx(); } catch (err) { toast(err.message, 'bad'); bt.disabled = false; } };
  $('#cx-bud').onclick = async () => { const v = $('#cx-pct').value; try { await api(`/api/threads/${tid}/budget`, { method: 'POST', body: { action: 'regler', usd: v === '' ? '' : +(Number(v) / 100 * semUsd()).toFixed(4), tokens: '' } }); toast('Allocation enregistrée (une cible pour l’agent, pas une limite)'); fenetreCtx(); } catch (err) { toast(err.message, 'bad'); } };
}
// Commandes tapées dans la saisie (comme dans Claude Code).
async function commandeSlash(text) {
  const t = await ensureThread();
  try {
    const r = await api(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text } });
    if (r.commande === 'oublie') return dialogueOubli(r);
    toast({ compact: 'Contexte résumé : la suite repart du résumé', rewind: `Retour arrière : ${r.masques || 0} message(s) archivé(s)`, passation: 'Fiche de passation écrite', objectif: 'Objectif suivi : plan en préparation (voir Objectifs)', budget: r.budget ? `Budget : ${eurApi(r.budget.depense?.usd || 0)}${r.budget.limite?.usd != null ? ' / ' + eurApi(r.budget.limite.usd) : ''}` : 'Budget mis à jour' }[r.commande] || 'Fait');
  } catch (err) { toast(err.message, 'bad'); }
  await loadThread(t.id); renderConv($('#view')); rafraichirCtx();
}
// « /oublie X » (lot E, server/memoire-oubli.mjs) : la liste des lignes trouvées, toutes cochées ; rien n'est retiré avant
// « Oublier ». Rien de ce dialogue n'entre dans le fil (seulement « N ligne(s) retirée(s) » après confirmation).
function dialogueOubli(r) {
  const d = document.createElement('div');
  d.id = 'confiance';
  if (!r.total) { // retour visible et durable (un toast bref passait inaperçu : « disparaît sans retour »)
    d.innerHTML = `<div class="dialog oubli"><div class="dialog-h">Rien à oublier</div><div class="dialog-b"><p>Aucune ligne de mémoire ne parle de « ${esc(r.texte)} ». Essaie avec quelques mots exacts du souvenir.</p></div><div class="dialog-f"><button type="button" class="btn primary" data-non>OK</button></div></div>`;
    document.body.append(d);
    d.querySelector('[data-non]').onclick = () => d.remove();
    d.addEventListener('click', e => { if (e.target === d) d.remove(); });
    return;
  }
  d.innerHTML = `<form class="dialog oubli"><div class="dialog-h">Oublier « ${esc(r.texte)} »</div><div class="dialog-b">
    <p class="muted">${r.total} ligne(s) dans ${r.fichiers} fichier(s). Décoche ce qu’il faut garder. Les lignes cochées seront retirées pour de bon, et le journal ne notera que leur nombre.</p>
    <div class="oubli-l">${r.lignes.map(l => `<label><input type="checkbox" value="${esc(l.id)}" checked> <span><b>${esc(l.fichier)}</b>${l.prive ? ' · privé' : ''} · ligne ${l.n}<br>${esc(l.ligne)}</span></label>`).join('')}</div>
    <div class="err muted"></div></div>
    <div class="dialog-f"><button type="button" class="btn" data-non>Annuler</button><button class="btn primary">Oublier</button></div></form>`;
  document.body.append(d);
  const fin = () => d.remove();
  d.querySelector('[data-non]').onclick = fin;
  d.addEventListener('click', e => { if (e.target === d) fin(); });
  d.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const ids = [...d.querySelectorAll('input[type=checkbox]:checked')].map(x => x.value);
    if (!ids.length) return fin();
    try {
      const x = await api('/api/memoire/oublier', { method: 'POST', body: { texte: r.texte, confirmer: true, ids, fil: r.fil } });
      fin(); toast(`Oublié : ${x.retirees} ligne(s) retirée(s)`);
      if (S.thread?.id === r.fil) { await loadThread(r.fil); renderConv($('#view')); }
    } catch (err) { d.querySelector('.err').textContent = err.message; }
  };
}
async function actionBudget(tid, action, montant) {
  try {
    if (action === 'autre') { const v = await demander('Augmenter le budget de combien d’euros (équivalent API) ?', '2'); if (!v) return; montant = Number(String(v).replace(',', '.')); if (!(montant > 0)) return; action = 'continuer'; }
    await api(`/api/threads/${tid}/budget`, { method: 'POST', body: action === 'continuer' ? { action, eur: Number(montant) } : { action } });
    toast(action === 'continuer' ? `Budget relevé de ${montant} € : le travail reprend` : 'Travail arrêté');
  } catch (err) { toast(err.message, 'bad'); }
  if (S.thread?.id === tid) { await loadThread(tid); renderConv($('#view')); rafraichirCtx(); }
  loadDemandes();
}
document.addEventListener('click', async e => {
  const t = e.target;
  const pop = t.closest?.('[data-ctx-pop]'); if (pop) { e.preventDefault(); return fenetreCtx(); }
  const rp = t.closest?.('[data-reprendre]'); if (rp) { e.preventDefault(); rp.disabled = true; try { await api(`/api/threads/${rp.dataset.reprendre}/reprendre`, { method: 'POST', body: {} }); toast('Fil repris'); } catch (err) { toast(err.message, 'bad'); } if (S.thread?.id === rp.dataset.reprendre) { await loadThread(S.thread.id); renderConv($('#view')); } loadDemandes(); return; }
  const np = t.closest?.('[data-nav-plus]');
  if (np) { e.preventDefault(); e.stopPropagation(); return document.querySelector('.nav-plus-pop') ? fermerPlus() : ouvrirPlus(np); }
  const nu = t.closest?.('[data-nav-usage]'); if (nu) { e.preventDefault(); location.hash = '#/usage'; return; }
  const bu = t.closest?.('[data-budget]'); if (bu) { e.preventDefault(); const [tid, action, x] = bu.dataset.budget.split(':'); bu.disabled = true; return actionBudget(tid, action, x); }
  const ms = t.closest?.('[data-masques]'); if (ms) { const id = Number(ms.dataset.masques); S.voirMasques.has(id) ? S.voirMasques.delete(id) : S.voirMasques.add(id); return renderConv($('#view')); }
  const ra = t.closest?.('[data-rewind-annuler]'); if (ra) { ra.disabled = true; try { const r = await api(`/api/threads/${S.thread.id}/rewind/${ra.dataset.rewindAnnuler}/annuler`, { method: 'POST', body: {} }); toast(`${r.retablis} message(s) rétabli(s)`); } catch (err) { toast(err.message, 'bad'); } await loadThread(S.thread.id); return renderConv($('#view')); }
  const rcl = t.closest?.('[data-reac]'); if (rcl) { e.preventDefault(); return reagirMessage(Number(rcl.dataset.reac), rcl.dataset.e); }
  const avb = t.closest?.('[data-avis]'); if (avb) { e.preventDefault(); e.stopPropagation(); return donnerAvis(Number(avb.dataset.avis), Number(avb.dataset.etoiles)); }
  const rplus = t.closest?.('[data-reac-plus]'); if (rplus) { e.preventDefault(); e.stopPropagation(); return choisirReaction(rplus, Number(rplus.dataset.reacPlus)); }
  const cp = t.closest?.('[data-crumbs-plus]');
  if (cp) { e.preventDefault(); e.stopPropagation(); const l = S.crumbsMilieu || []; return popover(cp, `<div class="pop-label">Niveaux au-dessus</div>${l.map((x, i) => `<button class="pop-item" data-v="${i}">${esc(x.nom)}</button>`).join('')}`, v => { const x = l[Number(v)]; if (!x?.attr) return; const b = document.createElement('button'); b.setAttribute(...x.attr.replace(/"$/, '').split('="')); b.hidden = true; document.body.append(b); b.click(); b.remove(); }); }
  if (t.closest?.('[data-ep-tout]')) { e.preventDefault(); S.epinglesTout = !S.epinglesTout; return renderSide(); }
  if (t.closest?.('[data-pr-tout]')) { e.preventDefault(); S.projetsTout = !S.projetsTout; return renderSide(); }
  const evp = t.closest?.('[data-ev-plier]');
  if (evp && !t.closest('a, button')) { const s = evp.querySelector('.ev-t'); const o = evp.classList.toggle('ouvert'); if (s) s.textContent = o ? s.dataset.plein : s.dataset.court; return; }
  const mm = t.closest?.('[data-msg-menu]');
  if (mm) {
    e.preventDefault(); e.stopPropagation();
    const id = Number(mm.dataset.msgMenu), m = S.messages.find(x => x.id === id);
    const fichiers = S.messages.some(x => x.id > id && !x.masque && x.role === 'assistant' && /"(Edit|Write|MultiEdit|NotebookEdit)"/.test(typeof x.meta === 'string' ? x.meta : JSON.stringify(x.meta || {})));
    popover(mm, `<div class="pop-label">Message #${id}${m?.role === 'assistant' ? ' (réponse)' : ''}</div>
      <button class="pop-item" data-v="reagir">Réagir…<span class="sub">ajouter un emoji sous ce message</span></button>
      <button class="pop-item" data-v="copier">Copier le message</button>
      <button class="pop-item" data-v="citer">Citer dans ma réponse</button>
      <button class="pop-item" data-v="evolution">Envoyer à Évolution…<span class="sub">quelque chose cloche : la boîte d’Évolution le corrigera</span></button>
      <button class="pop-item" data-v="rewind">↶ Revenir ici<span class="sub">la suite est archivée, pas supprimée ; annulable</span></button>
      ${fichiers ? '<button class="pop-item" data-v="rewind-f">↶ Revenir ici et remettre les fichiers<span class="sub">les fichiers modifiés après ce message reviennent comme avant</span></button>' : ''}
      <button class="pop-item" data-v="avant">Résumer jusqu’ici<span class="sub">tout ce qui précède (ce message compris) devient un résumé</span></button>
      <button class="pop-item" data-v="apres">Résumer à partir d’ici<span class="sub">ce message et la suite deviennent un résumé</span></button>`, async v => {
      if (v === 'reagir') return setTimeout(() => choisirReaction(mm, id), 0);
      if (v === 'copier') return actionsMessage.copier(m?.content || '', 'Message copié');
      if (v === 'citer') return actionsMessage.citerDansSaisie(m?.content || '');
      if (v === 'evolution') return envoyerAEvolution({ message_id: id });
      if (S.busy.has(S.thread.id)) return toast('Une réponse est en cours : attends sa fin (ou arrête-la)', 'warn');
      try {
        if (v.startsWith('rewind')) { if (!await confirmer(`Revenir juste après le message #${id} ? Les messages suivants sont archivés (masqués) : rien n’est supprimé, et tu peux annuler.${v === 'rewind-f' ? '\nLes fichiers modifiés depuis reviennent aussi comme avant.' : ''}`)) return; const r = await api(`/api/messages/${id}/rewind`, { method: 'POST', body: { fichiers: v === 'rewind-f' } }); toast(`Retour arrière : ${r.masques} message(s) archivé(s)${r.fichiers?.length ? `, ${r.fichiers.length} fichier(s) remis` : ''}`); }
        else { toast('Résumé en cours…'); await api(`/api/messages/${id}/resumer`, { method: 'POST', body: { sens: v } }); toast(v === 'avant' ? 'Tout ce qui précède est résumé' : 'La suite est résumée'); }
      } catch (err) { toast(err.message, 'bad'); }
      await loadThread(S.thread.id); renderConv($('#view')); rafraichirCtx();
    });
    // Message en haut de l'écran : le menu s'ouvre en dessous plutôt que hors de la fenêtre.
    const pp = $('#popover'), rr = pp.getBoundingClientRect();
    if (rr.top < 8) { const ra = mm.getBoundingClientRect(); pp.style.bottom = ''; pp.style.top = (ra.bottom + 6) + 'px'; }
  }
});
// Événements en direct propres au contexte et au coût.
function surEvCtx(ev, here) {
  switch (ev.type) {
    case 'conso': S.conso[ev.thread_id] = ev; if (here) { rendreChipsCtx(); const el = $('.m-bot .live-conso'); if (el) el.textContent = consoTexte(ev); } break;
    case 'compaction':
      // La mesure en direct précède le résumé. La prochaine mesure provient du contexte recalculé par le serveur.
      if (ev.etat === 'fini' && S.conso[ev.thread_id]) delete S.conso[ev.thread_id].contexte;
      if (here) {
        if (ev.etat === 'en_cours') {
          S.ctx = { ...(S.ctx || {}), en_cours: true };
          rendreChipsCtx();
          toast('Contexte long : résumé en cours…');
        } else rafraichirCtx();
      }
      break;
    case 'arret_demande': if (here) toast(ev.raison === 'contexte' ? 'Contexte plein : l’agent termine son étape et écrit sa fiche de passation' : 'Filet de sécurité : l’agent a continué malgré l’avertissement, il termine son étape et le fil sera mis en pause', 'warn'); break;
    case 'pause_filet': loadDemandes(); if (here) { rafraichirCtx(); loadThread(ev.thread_id).then(() => renderConv($('#view'))); } else toast('Un fil a été mis en pause par le filet de sécurité (emballement)', 'warn'); break;
    case 'quota': S.qr = null; break;
    case 'routage': toast(ev.texte ? ev.texte : `Routeur : ${provName(ev.provider)} presque épuisé (${esc(ev.fenetre)} ${Math.round(ev.pct)} %), modèle suivant d’abord`, 'warn'); break;
    case 'message_maj': if (here) loadThread(ev.thread_id).then(() => renderConv($('#view'))); break;
  }
}
const consoTexte = c => c ? `contexte ${fmtTok(c.contexte || 0)} · ${c.appels} appel(s) · ${fmtTok((c.totaux?.neufs || 0) + (c.totaux?.cache_ecrit || 0) + (c.totaux?.sortie || 0))} tokens comptés${c.usd != null ? ` · ≈ ${pct(partSem(c.usd))} sem.` : ''}` : '';
// Page Usage : totaux par agent (quatre catégories) et quotas avec l'état du routeur.
function usageAgentsHtml(u) {
  const ligne = a => `<tr class="${a.inclus ? 'muted' : ''}"><td>${esc(a.agent)}</td><td>${a.tours}</td><td>${fmtTok(a.neufs)}</td><td>${fmtTok(a.cache_lu)}</td><td>${fmtTok(a.cache_ecrit)}</td><td>${fmtTok(a.sortie)}</td><td title="équivalent API indicatif : ${eurApi(a.cout_usd)}">${pct(partSem(a.cout_usd))}</td></tr>`;
  const fil = a => `<tr><td><a href="#/p/${encodeURIComponent(a.project_id)}/t/${a.thread_id}">${esc(a.title || 'Sans titre')}</a><div class="muted">${esc(a.type)} · ${esc(projById(a.project_id)?.name || a.project_id)}</div></td><td>${a.tours}</td><td>${fmtTok(a.neufs)}</td><td>${fmtTok(a.cache_lu)}</td><td>${fmtTok(a.cache_ecrit)}</td><td>${fmtTok(a.sortie)}</td><td title="équivalent API indicatif : ${eurApi(a.cout_usd)}">${pct(partSem(a.cout_usd))}</td><td>${a.budget?.limite?.usd != null ? `${Math.round(100 * a.budget.ratio)} % de ≈ ${pct(partSem(a.budget.limite.usd))}${a.budget.limite.periode === 'jour' ? ' /24 h' : ''}` : '—'}</td></tr>`;
  const c = u.categories || {};
  return `<div class="u-sec"><div class="u-t">Tokens par catégorie <span class="muted">· 30 jours · parts de quota estimées ; équivalent API en euros, indicatif, rien n’est facturé</span></div>
    <div class="u-cats"><div><b>${fmtTok(c.neufs || 0)}</b><span>neufs</span></div><div><b>${fmtTok(c.cache_lu || 0)}</b><span>relus du cache</span></div><div><b>${fmtTok(c.cache_ecrit || 0)}</b><span>écrits en cache</span></div><div><b>${fmtTok(c.sortie || 0)}</b><span>sortie</span></div><div><b>≈ ${pct(partSem(c.cout_usd || 0))}</b><span>d’une semaine (estimé)</span></div><div><b>${eurApi(c.cout_usd || 0)}</b><span>équiv. API, indicatif</span></div></div></div>
    <div class="u-sec"><div class="u-t">Par agent</div><table class="u-tab"><thead><tr><th>Agent</th><th>Tours</th><th>Neufs</th><th>Lus</th><th>Écrits</th><th>Sortie</th><th>≈ part sem.</th></tr></thead><tbody>${(u.par_type_agent || []).map(ligne).join('') || '<tr><td colspan="7" class="muted">Rien encore.</td></tr>'}</tbody></table></div>
    <div class="u-sec"><div class="u-t">Fils et agents qui consomment le plus <span class="muted">· avec leur allocation (une cible, pas une limite)</span></div><table class="u-tab"><thead><tr><th>Fil</th><th>Tours</th><th>Neufs</th><th>Lus</th><th>Écrits</th><th>Sortie</th><th>≈ part sem.</th><th>Allocation</th></tr></thead><tbody>${(u.par_agent || []).slice(0, 15).map(fil).join('')}</tbody></table></div>`;
}
// Réserves de quota par niveau de tâche (03/12) : en dessous de la part restante choisie, la tâche part sur un autre moteur.
const NIV_QUOTA = [['difficile', 'Très complexe'], ['courant', 'Moyenne'], ['simple', 'Simple']];
function seuilsQuotaHtml() {
  const s = S.seuilsQuota?.seuils;
  if (!s) return '<div class="u-sec muted">Réserves de quota : chargement…</div>';
  return `<div class="u-sec"><div class="u-t">Réserves par niveau de tâche <span class="muted">· une tâche utilise un abonnement tant qu’il lui reste plus que sa réserve ; en dessous, elle passe sur un autre moteur (${(s.ordre_secours || []).map(t => t === 'agy-cli' ? 'Gemini' : t === 'codex-cli' ? 'Codex' : esc(t)).join(', ')}, modèle plus léger, local) et Jacquard le dit. Un modèle choisi à la main n’est jamais changé.</span></div>
    <div class="u-q">${NIV_QUOTA.map(([n, lib]) => `<label>${lib} : garder <input type="number" min="0" max="100" step="5" style="width:4.5em" data-seuil-niv="${n}" value="${s[n]}"> % restant</label>`).join(' ')}
      <button class="btn" data-seuils-quota="enregistrer">Enregistrer</button> <button class="btn ghost" data-seuils-quota="remettre">Valeurs par défaut (10 / 40 / 60)</button></div></div>`;
}
async function chargerSeuilsQuota() {
  try { S.seuilsQuota = await api('/api/quota-seuils'); } catch { S.seuilsQuota = null; }
  const el = document.querySelector('#seuils-quota'); if (el) el.innerHTML = seuilsQuotaHtml();
}
document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-seuils-quota]'); if (!b) return;
  const corps = b.dataset.seuilsQuota === 'remettre' ? { remettre: true } : Object.fromEntries([...document.querySelectorAll('[data-seuil-niv]')].map(i => [i.dataset.seuilNiv, Number(i.value)]));
  try {
    const r = await api('/api/quota-seuils', { method: 'PUT', body: corps });
    if (r.error) throw new Error(r.error);
    toast('Réserves de quota enregistrées'); S.qr = null; await chargerSeuilsQuota(); loadQuotas();
  } catch (err) { toast(`Réserves non enregistrées : ${err.message}`, 'warn'); }
});
function quotasRoutageHtml() {
  const qs = (S.quotas || []).filter(q => q.provider && q.plan !== 'local');
  if (!S.seuilsQuota) chargerSeuilsQuota();
  const etatNiv = q => q.routage?.niveaux ? NIV_QUOTA.map(([n, lib]) => { const x = q.routage.niveaux[n]; return x ? `<span class="tag ${x.ok ? '' : 'warn'}" title="réserve ${x.reserve} % restant">${lib} : ${x.ok ? 'oui' : 'autre moteur'}</span>` : ''; }).join('') : '';
  if (!qs.length) return `<div id="seuils-quota">${seuilsQuotaHtml()}</div>`;
  return `<div id="seuils-quota">${seuilsQuotaHtml()}</div><div class="u-sec"><div class="u-t">Quotas et routeur <span class="muted">· part restante de la pire fenêtre ; au-delà de ${qs[0]?.routage?.seuil ?? 90} % utilisés, l’abonnement passe aussi en dernier dans toutes les chaînes automatiques</span></div>
    ${qs.map(q => `<div class="u-q"><b>${esc(provName(q.provider))}</b>${q.routage?.restant != null ? `<span class="tag">${q.routage.restant} % restant</span>` : ''}${q.routage?.evite ? `<span class="tag warn">évité (${esc(q.routage.fenetre)} ${Math.round(q.routage.pct)} %)</span>` : ''}${etatNiv(q)}<span class="muted">${(q.fenetres || []).length ? q.fenetres.map(w => `${esc(w.nom)} ${w.usedPct != null ? Math.round(w.usedPct) + ' %' : '?'}${w.resetsAt ? ` (${new Date(w.resetsAt).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { weekday: 'short', hour: '2-digit', minute: '2-digit' })})` : ''}`).join(' · ') : esc(q.erreur || 'pas de mesure')}</span>
      <span class="muted">Compté par Jacquard : 5 h ${q.compteur_local?.cinq_heures?.appels ?? 0} tours, ${fmtTok(q.compteur_local?.cinq_heures?.tokens || 0)} tokens · 7 j ${q.compteur_local?.semaine?.appels ?? 0} tours, ${fmtTok(q.compteur_local?.semaine?.tokens || 0)} tokens</span></div>`).join('')}</div>`;
}
// ---------- Orchestration visible (banc A1/A2) : lignes de fils sous le message, vue Manager, raccourcis ----------
// Sous chaque message de Jacquard qui a lancé des fils : une ligne « ╰ » par fil (machine/moteur, titre, état vivant),
// cliquable ; le compteur « 3/4 agents · profondeur 2/3 · budget 40 % » ; mise à jour en direct (événement orchestration).
S.orch = { noeuds: [], compteurs: {}, global: {}, limites: {} };
let orchT = null, orchRequete = 0;
function loadOrch(delai = 200) {
  clearTimeout(orchT);
  orchT = setTimeout(async () => {
    const requete = ++orchRequete, version = S.versionFils;
    const o = await api('/api/orchestration').catch(() => null);
    if (!o || requete !== orchRequete) return;
    S.orch = o;
    S.versionOrch = version;
    for (const [id, ev] of S.evenementsFils) if (ev.version <= version) S.evenementsFils.delete(id);
    S.orchRecu = Date.now();
    if (!S.special && S.proj) renderSide(); // état des fils de la barre (en cours, t'attend, échec)
    const n = $('#nav-manager-n');
    if (n) n.textContent = (o.global?.agents || o.global?.file) ? `${o.global.agents}/${o.global.agents_max}${o.global.file ? ` +${o.global.file}` : ''}` : '';
    if (S.special === 'manager') renderManager($('#view'), true);
    else if (S.tab === 'conv' && !S.special && S.thread) renderConv($('#view'));
    rendreFlux();
  }, delai);
}
const ETAT_FIL = { file: 'en file', en_cours: 'travaille', attend: 'attend ton accord', a_relire: 'à relire', fini: 'fini', echec: 'échec', arrete: 'arrêté' };
const dureeTxt = ms => ms == null ? '—' : ms < 60e3 ? `${Math.round(ms / 1000)} s` : ms < 3600e3 ? `${Math.floor(ms / 60e3)} min ${String(Math.round((ms % 60e3) / 1000)).padStart(2, '0')}` : `${Math.floor(ms / 3600e3)} h ${Math.round((ms % 3600e3) / 60e3)} min`;
// Durée en direct : celle de l'instantané, plus le temps écoulé depuis sa réception si l'agent travaille encore.
const dureeNoeud = n => n.duree_ms == null ? null : n.duree_ms + (n.en_cours_depuis && S.orchRecu ? Date.now() - S.orchRecu : 0);
function etatHtml(n) {
  const e = n.etat;
  const lib = e === 'file' && n.position ? `en file (${n.position})` : ETAT_FIL[e] || e;
  return `<span class="fl-etat e-${e}" title="${esc(n.etat_lib || lib)}">${e === 'en_cours' ? '<span class="fl-dots"><i></i><i></i><i></i></span>' : '<span class="fl-pastille"></span>'}<span class="fl-etat-l">${esc(lib)}</span></span>`;
}
function machineHtml(n) {
  const moteur = n.kind === 'sous-agent' ? `Sous-agent ${n.sous_agent || ''}` : `${n.provider ? provName(n.provider) : 'moteur à choisir'}${n.model ? ' · ' + n.model : ''}`;
  return `<span class="fl-machine ${n.etat === 'en_cours' ? 'vivant' : ''}" title="${esc(moteur)}${n.machine ? ' · sur ' + esc(n.machine) : ''}">${ic(n.kind === 'sous-agent' ? 'brain' : 'cpu')}<i class="fl-pt"></i></span>`;
}
const parentDelegation = n => 'delegation_parent_id' in n ? n.delegation_parent_id : n.parent_thread_id;
const enfantsDe = (id, msgId) => (S.orch.noeuds || []).filter(n => {
  if (msgId === undefined) return n.parent_thread_id === id;
  return parentDelegation(n) === id && (msgId === null ? !n.parent_message_id : n.parent_message_id === msgId);
});
function lignesFil(n, niv) {
  const ouvrir = n.kind === 'sous-agent' ? '' : `data-thread-go="${esc(n.project_id)}:${esc(n.id)}"`;
  const tag = ouvrir ? 'button' : 'div';
  const sous = n.kind === 'sous-agent' ? [] : enfantsDe(n.id);
  return `<${tag} class="fl-ligne e-${n.etat}" ${ouvrir} style="--niv:${niv}" title="${esc(n.titre)} · ${esc(n.projet)}${n.derniere ? ' · ' + esc(n.derniere.texte) : ''}">`
    + `<span class="fl-coude">╰</span>${machineHtml(n)}<span class="fl-titre">${esc(n.titre)}</span><span class="fl-projet">${esc(n.projet || '')}</span>${etatHtml(n)}</${tag}>`
    + sous.map(k => lignesFil(k, niv + 1)).join('');
}
const racineDe = id => { let n = (S.orch.noeuds || []).find(x => x.id === id), k = 0; while (n?.parent_thread_id && k++ < 50) { const p = S.orch.noeuds.find(x => x.id === n.parent_thread_id); if (!p) break; n = p; } return n?.id || id; };
function compteurTxt(c) {
  if (!c) return '';
  return `<span title="Fils au travail en même temps / maximum">${c.agents}/${c.agents_max} agents</span>${c.file ? ` · <span title="En file d'attente">${c.file} en file</span>` : ''} · <span title="Profondeur de délégation atteinte / maximum">profondeur ${c.profondeur}/${c.profondeur_max}</span> · <span class="${c.budget_pct >= 100 ? 'fl-trop' : c.budget_pct >= 75 ? 'fl-presque' : ''}" title="Consommation de la demande : ≈ ${pct(partSem(c.cout))} de la semaine (estimé) ; repère, pas une limite">≈ ${pct(partSem(c.cout))} sem.</span>`;
}
// msgId : id du message ; null = le message en cours d'écriture (fils lancés pendant ce tour).
function filsHtml(threadId, msgId) {
  if (!threadId) return '';
  const l = enfantsDe(threadId, msgId);
  // Sous-fils RELANCÉS par ce message (ecrire_a_un_fil, ou lien vers eux dans le texte) : dans la même carte, sans doublon.
  const m = msgId != null ? S.messages.find(x => x.id === msgId) : null;
  if (m) {
    const vus = new Set(l.map(n => n.id)), ids = new Set();
    let meta = {}; try { meta = typeof m.meta === 'string' ? JSON.parse(m.meta || '{}') : m.meta || {}; } catch {}
    for (const t of meta.tools || []) if (/ecrire_a_un_fil$/.test(t.name || '')) { try { const r = JSON.parse(t.result || '{}'); if (r.fil) ids.add(r.fil); } catch {} }
    for (const x of String(m.content || '').matchAll(/#\/p\/[^/\s)]+\/t\/([0-9a-f-]{8,36})/gi)) ids.add(x[1]);
    for (const id of ids) { const n = (S.orch.noeuds || []).find(k => k.id === id && parentDelegation(k) === threadId); if (n && !vus.has(id)) { vus.add(id); l.push(n); } }
  }
  if (!l.length) return '';
  const c = S.orch.compteurs?.[racineDe(threadId)];
  return `<div class="fl-bloc">${l.map(n => lignesFil(n, 0)).join('')}${c ? `<div class="fl-compteur">${compteurTxt(c)}</div>` : ''}</div>`;
}

// ---------- Vue Manager (comme le Manager d'Antigravity) : tous les agents et fils, parent → enfants ----------
S.mgFiltre = LS.get('mgFiltre', 'actifs');
function renderManager(v, maj = false) {
  const o = S.orch || {}, L = o.limites || {}, g = o.global || {};
  const tous = o.noeuds || [];
  const actif = n => ['en_cours', 'file', 'attend'].includes(n.etat);
  const sousArbre = n => [n, ...tous.filter(k => k.parent_thread_id === n.id).flatMap(sousArbre)];
  let racines = tous.filter(n => !n.parent_thread_id);
  // « En ce moment » = ce qui tourne, est en file ou attend l’utilisateur (06/12 : les fils finis, à relire ou en échec vont dans « Dernières 24 h »).
  if (S.mgFiltre === 'actifs') racines = racines.filter(r => sousArbre(r).some(actif));
  racines.sort((a, b) => (b.maj_le || '').localeCompare(a.maj_le || ''));
  const ligne = (n, niv) => {
    const ouvrir = n.kind === 'sous-agent' ? '' : `data-thread-go="${esc(n.project_id)}:${esc(n.id)}"`;
    const nom = n.kind === 'coordinateur' ? (n.project_id === ROOT_PID ? 'Conversation principale' : `Pilote · ${n.projet}`) : n.titre;
    return `<tr class="mg-l e-${n.etat}" ${ouvrir} tabindex="0">
      <td class="mg-agent" style="--niv:${niv}">${niv ? '<span class="fl-coude">╰</span>' : ''}${machineHtml(n)}<span class="mg-nom"><b>${esc(nom)}</b><span class="muted">${esc(n.projet || '')}</span></span></td>
      <td>${etatHtml(n)}</td>
      <td class="mg-moteur">${esc(n.kind === 'sous-agent' ? `sous-agent ${n.sous_agent || ''}` : (n.provider ? provName(n.provider) : '—'))}${n.model ? `<span class="muted"> · ${esc(n.model)}</span>` : ''}${n.machine ? `<span class="mg-mach">${esc(n.machine)}</span>` : ''}</td>
      <td class="num">${n.profondeur ?? 0}/${L.profondeur_max ?? '?'}</td>
      <td class="num" data-duree="${esc(n.id)}">${dureeTxt(dureeNoeud(n))}</td>
      <td class="num">${n.jetons == null ? '—' : fmtTok(n.jetons)}</td>
      <td class="num" title="${n.budget_fil ? `plafond par tour de fil : ${eurApi(n.budget_fil)}` : ''}">${n.cout == null ? '—' : eurApi(n.cout)}</td>
      <td class="mg-der">${n.derniere ? `${esc(n.derniere.texte)} <span class="muted">${ago(n.derniere.at)}</span>` : '<span class="muted">—</span>'}</td></tr>`
      + tous.filter(k => k.parent_thread_id === n.id).map(k => ligne(k, niv + 1)).join('');
  };
  const corps = racines.map(r => {
    const c = o.compteurs?.[r.id];
    return `<tbody class="mg-groupe">${ligne(r, 0)}${c && c.fils ? `<tr class="mg-c"><td colspan="8">${compteurTxt(c)}</td></tr>` : ''}</tbody>`;
  }).join('');
  const haut = maj ? v.scrollTop : 0;
  const wfAvant = maj ? $('#mg-wf')?.innerHTML : null;
  const techOuvert = maj ? !!$('#mg-tech')?.open : false;
  // Liste lisible (29/11, retour de l’utilisateur : « Manager » incompréhensible) : titre, état en mots simples, modèle, dernière
  // activité, lien. Le reste (profondeur, budget, jetons, workflows, limites) est replié dans « Détails techniques ».
  const ETAT_SIMPLE = { file: 'attend son tour', en_cours: 'travaille', attend: 'attend ton accord', a_relire: 'à relire', fini: 'terminé', echec: 'a échoué', arrete: 'arrêté' };
  // #96 : coût en euros (équivalent API) de la session en cours de l'agent et de tout son fil.
  const eurC = x => x.toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { style: 'currency', currency: 'EUR', minimumFractionDigits: x > 0 && x < 0.1 ? 3 : 2, maximumFractionDigits: x > 0 && x < 0.1 ? 3 : 2 });
  const coutAgentTxt = n => n.cout_session_eur == null && n.cout_fil_eur == null ? '' : `<span class="ag-cout" title="Coût en équivalent API (tes abonnements ne sont pas facturés à l’usage) : session en cours de l’agent, puis tout son fil">${n.cout_session_eur != null ? `${eurC(n.cout_session_eur)} cette session` : ''}${n.cout_session_eur != null && n.cout_fil_eur != null && n.cout_fil_eur !== n.cout_session_eur ? ' · ' : ''}${n.cout_fil_eur != null && n.cout_fil_eur !== n.cout_session_eur ? `${eurC(n.cout_fil_eur)} en tout` : ''}</span>`;
  const carte = (n, niv) => {
    const nom = n.kind === 'coordinateur' ? (n.project_id === ROOT_PID ? 'Conversation principale' : `Pilote · ${n.projet}`) : n.titre;
    const ouvrir = n.kind === 'sous-agent' ? '' : `data-thread-go="${esc(n.project_id)}:${esc(n.id)}"`;
    const modele = n.kind === 'sous-agent' ? `assistant interne${n.sous_agent ? `<span class="tech"> · ${esc(n.sous_agent)}</span>` : ''}` : n.provider ? `${esc(String(provName(n.provider)).replace(/\s*\(.*\)$/, ''))}${n.model ? `<span class="tech"> · ${esc(n.model)}</span>` : ''}` : 'modèle à choisir';
    const d = dureeNoeud(n), depuis = d != null && ['en_cours', 'file', 'attend'].includes(n.etat) ? ` depuis <span data-duree="${esc(n.id)}">${dureeTxt(d)}</span>` : '';
    return `<div class="ag-l e-${n.etat}" style="--niv:${niv}" ${ouvrir} ${ouvrir ? 'role="button" tabindex="0"' : ''}>
      <div class="ag-t">${niv ? '<span class="fl-coude">╰</span>' : ''}<b>${esc(nom)}</b>${n.projet && n.kind !== 'coordinateur' ? `<span class="muted"> · ${esc(n.projet)}</span>` : ''}</div>
      <div class="ag-e">${etatHtml({ ...n, etat_lib: ETAT_SIMPLE[n.etat] })}<span class="ag-dep">${depuis}</span></div>
      <div class="ag-m muted">${modele}${n.model || n.sous_agent ? boutonTech() : ''}${coutAgentTxt(n)}</div>
      <div class="ag-d">${n.derniere ? `${esc(n.derniere.texte)} <span class="muted">· ${ago(n.derniere.at)}</span>` : '<span class="muted">pas encore d’activité</span>'}</div>
      ${ouvrir ? `<span class="ag-o">${n.etat === 'echec' && n.kind !== 'sous-agent' ? `<button class="btn sm" data-ag-relancer="${esc(n.id)}" title="Refaire la dernière demande de ce fil">Relancer</button> ` : ''}Ouvrir →</span>` : '<span></span>'}</div>`
      + tous.filter(k => k.parent_thread_id === n.id).map(k => carte(k, niv + 1)).join('');
  };
  const liste = racines.map(r => `<div class="ag-groupe">${carte(r, 0)}</div>`).join('');
  v.innerHTML = `<div class="pane manager">
    <div class="mg-h"><h1>Agents en cours</h1><span class="grow"></span>${tous.some(actif) ? '<button class="btn sm danger" data-tout-arreter title="Arrêter tous les agents, leurs sous-fils, les tâches en file et les commandes PC (#70)">Tout arrêter</button>' : ''}
      <div class="seg"><button class="${S.mgFiltre === 'actifs' ? 'on' : ''}" data-mg-f="actifs">En ce moment</button><button class="${S.mgFiltre === 'tous' ? 'on' : ''}" data-mg-f="tous">Dernières 24 h</button></div></div>
    <p class="ag-intro">Ici, tous les agents qui travaillent pour toi en ce moment : ce qu'ils font, sur quel modèle, depuis quand et ce qu'ils coûtent.${o.cout_sessions_eur != null ? ` <span class="ag-cout-tot" title="Somme des sessions en cours, en équivalent API">Sessions en cours : <b>${eurC(o.cout_sessions_eur)}</b></span>` : ''}</p>
    ${liste ? `<div class="ag-liste">${liste}</div>` : `<p class="muted" style="margin:18px 2px">${S.mgFiltre === 'actifs' ? 'Aucun agent ne travaille pour toi en ce moment.' : 'Aucun agent ces dernières 24 h.'}</p>`}
    <details class="mg-tech" id="mg-tech"${techOuvert ? ' open' : ''}><summary>Détails techniques</summary>
      <p class="mg-lim">${g.agents ?? 0}/${g.agents_max ?? L.simultanes_max ?? '?'} fils au travail${g.file ? ` · ${g.file} en file` : ''} · profondeur max ${L.profondeur_max ?? '?'} · budget ${L.budget_demande_usd != null ? eurApi(L.budget_demande_usd) : '?'} par demande, ${L.budget_fil_usd != null ? eurApi(L.budget_fil_usd) : '?'} par fil</p>
      <p class="muted mg-aide">Chaque ligne est un agent : fil lancé par un autre (╰), ou sous-agent interne. Clic = ouvrir le fil. <kbd>Alt</kbd>+<kbd>J</kbd> : prochain agent qui t'attend · <kbd>Ctrl</kbd>+<kbd>K</kbd> : approuver la demande en tête.</p>
      ${corps ? `<div class="mg-scroll"><table class="mg-t"><thead><tr><th>Agent</th><th>État</th><th>Moteur</th><th class="num">Prof.</th><th class="num">Durée</th><th class="num">Jetons</th><th class="num">Coût</th><th>Dernière action</th></tr></thead>${corps}</table></div>` : ''}
      <h2 style="margin-top:20px">Workflows <span class="muted" style="font-weight:400;font-size:13px">· ${esc(S.proj?.project?.name || '')}</span></h2>
      <div id="mg-wf">${wfAvant || '<p class="muted">Chargement…</p>'}</div></details></div>`;
  v.scrollTop = haut;
  $$('[data-mg-f]', v).forEach(b => b.onclick = () => { S.mgFiltre = b.dataset.mgF; LS.set('mgFiltre', S.mgFiltre); renderManager(v); });
  $$('tr.mg-l[data-thread-go], .ag-l[data-thread-go]', v).forEach(tr => tr.onkeydown = e => { if (e.key === 'Enter') tr.click(); });
  renderWorkflows($('#mg-wf'));
}
// Durées en direct dans le Manager (sans recharger l'instantané).
setInterval(() => {
  if (S.special !== 'manager' || document.hidden) return;
  for (const n of S.orch.noeuds || []) if (n.en_cours_depuis) document.querySelectorAll(`[data-duree="${CSS.escape(n.id)}"]`).forEach(td => { td.textContent = dureeTxt(dureeNoeud(n)); });
}, 1000);

// ---------- Workflows rejouables : liste, validation (une fois), lancement, historique ----------
const ETAT_WF = { attente: 'attend', file: 'en file', en_cours: 'en cours', fini: 'fini', echec: 'échec', saute: 'sauté', interrompu: 'interrompu' };
async function renderWorkflows(el) {
  if (!el) return;
  const pid = S.proj?.project?.id || ROOT_PID;
  const d = await api(`/api/workflows?project=${encodeURIComponent(pid)}`).catch(e => ({ erreur: e.message }));
  if (d.erreur) { el.innerHTML = `<p class="muted">${esc(d.erreur)}</p>`; return; }
  const wf = d.workflows || [];
  el.innerHTML = (wf.length ? wf.map(w => `<div class="wf ${w.valide ? 'ok' : ''}">
      <div class="wf-h"><b>${esc(w.nom)}</b><span class="muted">${esc(w.fichier)}</span><span class="grow"></span>
        ${w.erreur ? `<span class="wf-err">${esc(w.erreur)}</span>` : w.valide ? `<span class="wf-v" title="Validé le ${esc(w.valide_le)}">✓ validé</span><button class="btn sm primary" data-wf-lancer="${esc(w.nom)}">Lancer</button>`
          : `<span class="wf-nv">${w.modifie_depuis_validation ? 'modifié depuis ta validation' : 'pas encore validé'}</span><button class="btn sm" data-wf-voir="${esc(w.nom)}">Relire et valider</button>`}</div>
      ${w.description ? `<div class="muted">${esc(w.description)}</div>` : ''}
      <ol class="wf-e">${w.etapes.map(e => `<li>${esc(e.titre)}${e.apres.length ? ` <span class="muted">après ${esc(e.apres.join(', '))}</span>` : ''}${e.projet ? ` <span class="muted">· ${esc(e.projet)}</span>` : ''}</li>`).join('')}</ol></div>`).join('')
    : '<p class="muted">Aucun workflow dans ce projet. Crée un fichier <code>.agents/workflows/&lt;nom&gt;.yaml</code> dans son dossier (étapes : titre, consigne, type, apres), valide-le ici une fois, puis dis « lance le workflow &lt;nom&gt; ».</p>')
    + (d.historique?.length ? `<h3 style="margin:16px 0 6px">Historique des exécutions</h3><div class="wf-hist">${d.historique.map(r => `<details class="wf-run e-${r.statut}"><summary><span class="dq-n">#${r.id}</span><b>${esc(r.nom)}</b><span class="wf-st">${esc(ETAT_WF[r.statut] || r.statut)}</span><span class="muted">${esc(r.lance_par || '')} · ${ago(r.debut)}${r.fin ? ` · ${dureeTxt(new Date(r.fin) - new Date(r.debut))}` : ''}</span></summary>
        <ol class="wf-e">${r.etapes.map(e => `<li class="e-${e.etat}">${e.fil ? `<a href="#" data-thread-go="${esc(e.projet || r.project_id)}:${esc(e.fil)}">${esc(e.titre)}</a>` : esc(e.titre)} <span class="wf-st">${esc(ETAT_WF[e.etat] || e.etat)}</span></li>`).join('')}</ol></details>`).join('')}</div>` : '');
  $$('[data-wf-lancer]', el).forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { const r = await api('/api/workflows/lancer', { method: 'POST', body: { project: pid, nom: b.dataset.wfLancer } }); toast(`Workflow lancé (exécution #${r.execution})`); loadOrch(0); renderWorkflows(el); }
    catch (e) { toast(e.message, 'bad'); b.disabled = false; }
  });
  $$('[data-wf-voir]', el).forEach(b => b.onclick = () => voirWorkflow(pid, b.dataset.wfVoir, () => renderWorkflows(el)));
}
async function voirWorkflow(pid, nom, apres = () => {}) {
  const d = await api(`/api/workflows?project=${encodeURIComponent(pid)}`).catch(e => { toast(e.message, 'bad'); return null; });
  const w = d?.workflows?.find(x => x.nom === nom);
  if (!w) return toast('Workflow introuvable', 'bad');
  $('#modal').innerHTML = `<div class="dialog" style="max-width:720px"><div class="dialog-h">Workflow « ${esc(w.nom)} »</div><div class="dialog-b">
    <p class="muted">Relis-le : une fois validé, « lance le workflow ${esc(w.nom)} » rejouera exactement ces étapes (chacune devient un fil, dans les limites de délégation et sous le garde). Si le fichier change, il faudra le revalider.</p>
    ${w.erreur ? `<p class="wf-err">${esc(w.erreur)}</p>` : ''}<pre class="wf-texte">${esc(w.texte)}</pre></div>
    <div class="dialog-f"><button class="btn" data-non>Fermer</button>${w.erreur ? '' : '<button class="btn primary" data-oui>Valider ce workflow</button>'}</div></div>`;
  $('#modal').hidden = false;
  $('#modal [data-non]').onclick = closeModal;
  $('#modal [data-oui]')?.addEventListener('click', async () => {
    try { await api('/api/workflows/valider', { method: 'POST', body: { project: pid, nom: w.nom, empreinte: w.empreinte } }); closeModal(); toast('Workflow validé'); loadDemandes(); apres(); }
    catch (e) { toast(e.message, 'bad'); }
  });
}
document.addEventListener('click', e => { const b = e.target.closest?.('[data-dq-wf]'); if (!b) return; const [pid, nom] = b.dataset.dqWf.split('|'); voirWorkflow(pid, nom); });

// ---------- Raccourcis branchés sur la file « En attente de toi » ----------
// Alt+J : sauter au prochain agent qui attend l’utilisateur (fil de la demande suivante, en boucle).
// Ctrl+K : la demande d'accord en tête est mise en avant (même carte d'accord) ; Ctrl+K encore = Autoriser.
//          Jamais pour une suppression (elle se confirme sur sa carte), ni pour un message, une question ou un workflow :
//          Ctrl+K y emmène. Sans demande en attente, Ctrl+K garde la palette (toujours sur Ctrl+Maj+K).
S.altJ = 0;
const demandesOuvertes = () => (S.demandes || []).filter(d => d.statut === 'ouverte');
function sauterAgentEnAttente() {
  const l = demandesOuvertes().filter(d => d.thread_id);
  if (!l.length) { const p = (S.permissions || [])[0]; if (p?.thread_id) return go({ pid: p.project_id, tid: p.thread_id }); return toast('Aucun agent ne t’attend'); }
  const d = l[S.altJ % l.length]; S.altJ++;
  go({ pid: d.project_id, tid: d.thread_id });
  document.body.classList.remove('no-right');
  toast(`Q${d.id} · ${d.titre.slice(0, 80)}${l.length > 1 ? ` (${(S.altJ - 1) % l.length + 1}/${l.length}, Alt+J pour la suivante)` : ''}`);
}
let armeK = null;
function approuverEnTete() {
  const p = (S.permissions || [])[0];
  if (!p) {
    const d = demandesOuvertes()[0];
    if (!d) return false;
    // Accord différé : Ctrl+K deux fois = Valider (jamais une suppression ni une action importante : elles s'ouvrent).
    if (d.differee) {
      if (d.type === 'suppression' || d.renforce) { ouvrirAttente(d.id); toast(`Q${d.id} se valide sur sa carte`, 'warn'); return true; }
      if (armeK === `q${d.id}`) { armeK = null; api(`/api/demandes/${d.id}`, { method: 'POST', body: { decision: 'oui' } }).then(() => { toast(`Q${d.id} validée : Jacquard l’exécute`); loadDemandes(); }).catch(err => toast(err.message, 'bad')); return true; }
      armeK = `q${d.id}`; setTimeout(() => { if (armeK === `q${d.id}`) armeK = null; }, 5000);
      toast(`Ctrl+K encore pour valider Q${d.id} : ${String(d.titre).slice(0, 90)}`); return true;
    }
    if (d.type === 'workflow' && d.detail) { voirWorkflow(d.detail.project_id, d.detail.nom); return true; }
    if (d.thread_id) { go({ pid: d.project_id, tid: d.thread_id }); toast(`Q${d.id} : réponds sur sa carte`); return true; }
    return false;
  }
  renderPermissions();
  const box = document.getElementById('perm');
  box?.classList.add('perm-k'); box?.scrollIntoView({ block: 'nearest' });
  // Suppression, ou carte qui demande de taper quelque chose (confirmation renforcée) : jamais par Ctrl+K.
  if (p.suppression || box?.querySelector('input, textarea')) { toast('Cette demande se confirme sur sa carte : Ctrl+K ne l’approuve pas', 'warn'); armeK = null; (box?.querySelector('input, textarea') || box?.querySelector('[data-perm="non"]'))?.focus(); return true; }
  if (armeK === p.id) { armeK = null; box?.querySelector('[data-perm="oui"]')?.click(); return true; }
  armeK = p.id; setTimeout(() => { if (armeK === p.id) { armeK = null; document.getElementById('perm')?.classList.remove('perm-k'); } }, 5000);
  toast(`Ctrl+K encore pour autoriser : ${String(p.phrase).slice(0, 90)}`);
  box?.querySelector('[data-perm="oui"]')?.focus();
  return true;
}
document.addEventListener('keydown', e => {
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.altKey && !ctrl && e.code === 'KeyJ') { e.preventDefault(); e.stopImmediatePropagation(); return sauterAgentEnAttente(); }
  if (e.altKey && !ctrl && e.code === 'KeyM') { e.preventDefault(); e.stopImmediatePropagation(); location.hash = '#/agents'; return; }
  if (ctrl && e.shiftKey && e.code === 'KeyK') { e.preventDefault(); e.stopImmediatePropagation(); return palette(); }
  if (ctrl && !e.shiftKey && e.code === 'KeyK' && $('#modal').hidden && approuverEnTete()) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
setInterval(() => { if (!document.hidden && (S.orch.noeuds || []).some(n => ['en_cours', 'file', 'attend'].includes(n.etat))) loadOrch(0); }, 20000);
// Contexte projet vivant : date, sources, mise à jour immédiate, proposition à accepter (si le bloc a été modifié à la main).
async function chargerContexteAuto() {
  const el = $('#cx-auto'); if (!el) return;
  const i = await api(`/api/projects/${S.pid}/contexte-auto`).catch(() => null);
  if (!i) { el.innerHTML = ''; return; }
  const src = i.sources?.fils?.length ? ` · sources : ${i.sources.fils.map(f => `<a href="#/p/${encodeURIComponent(S.pid)}/t/${f.id}">${esc(f.titre || f.id)}</a>`).join(', ')}` : '';
  el.innerHTML = `<div class="cx-auto-l">${ic('brain')}<span>${i.maj_le ? `Fiche du projet mise à jour le ${new Date(i.maj_le).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { dateStyle: 'short', timeStyle: 'short' })}${i.modele ? ` (${esc(i.modele)})` : ''}${src}` : 'Fiche du projet pas encore générée : elle se crée après la première activité significative.'}${i.prevue ? ' · mise à jour prévue' : ''}${i.en_cours ? ' · mise à jour en cours…' : ''}</span><button class="btn sm" id="cx-auto-maj">Mettre à jour maintenant</button></div>
    ${i.proposition ? `<details class="cx-auto-p" open><summary>Mise à jour proposée (tu as modifié la fiche à la main : elle n’est pas écrasée)</summary><div class="m-body">${md(i.proposition)}</div><button class="btn sm primary" id="cx-auto-ok">Remplacer ma version par celle-ci</button></details>` : ''}`;
  $('#cx-auto-maj').onclick = async () => { const b = $('#cx-auto-maj'); b.disabled = true; b.textContent = 'Mise à jour…'; try { const r = await api(`/api/projects/${S.pid}/contexte-auto/maj`, { method: 'POST', body: {} }); toast(r.resultat === 'propose' ? 'Proposition prête : ta version manuelle n’a pas été touchée' : 'Fiche du projet mise à jour'); S.proj = await api(`/api/projects/${encodeURIComponent(S.pid)}`); renderView(); } catch (err) { toast(err.message, 'bad'); b.disabled = false; } };
  $('#cx-auto-ok')?.addEventListener('click', async () => { try { await api(`/api/projects/${S.pid}/contexte-auto/accepter`, { method: 'POST', body: {} }); toast('Fiche remplacée'); S.proj = await api(`/api/projects/${encodeURIComponent(S.pid)}`); renderView(); } catch (err) { toast(err.message, 'bad'); } });
}


// ---------- Partage Android vers Jacquard ----------
// Le service worker a gardé le partage (texte, lien, fichiers) ; l’utilisateur choisit un nouveau fil ou un fil existant,
// puis tout arrive dans la zone de saisie (rien n'est envoyé sans son geste).
async function recevoirPartage() {
  let c, meta = null; try { c = await caches.open('jacquard-partage'); meta = await (await c.match('/partage/meta'))?.json(); } catch {}
  if (!meta) { location.replace('#/'); return; }
  const fichiers = [];
  for (let i = 0; i < meta.n; i++) { const r = await c.match(`/partage/f/${i}`); if (r) fichiers.push(new File([await r.blob()], decodeURIComponent(r.headers.get('x-nom') || `fichier-${i}`), { type: r.headers.get('content-type') || '' })); }
  const texte = [meta.titre && meta.titre !== meta.texte ? meta.titre : '', meta.texte, meta.lien && !String(meta.texte).includes(meta.lien) ? meta.lien : ''].filter(Boolean).join('\n');
  const vider = () => { try { caches.delete('jacquard-partage'); } catch {} };
  const ouvrir = async (pid, tid) => {
    location.replace(`#/p/${encodeURIComponent(pid)}/t/${tid}`);
    for (let i = 0; i < 50 && S.thread?.id !== tid; i++) await new Promise(r => setTimeout(r, 100));
    const inp = $('#input'); if (texte) { inp.value = (inp.value ? inp.value + '\n' : '') + texte; inp.dispatchEvent(new Event('input')); }
    if (fichiers.length) await ajouterPJ(fichiers);
    inp.focus(); vider(); toast(`Partage prêt à envoyer${fichiers.length ? ` (${fichiers.length} fichier${fichiers.length > 1 ? 's' : ''})` : ''}`);
  };
  const recents = await api(`/api/projects/${encodeURIComponent(ROOT_PID)}`).then(p => (p.fils || []).filter(t => t.kind !== 'coordinateur' && !t.archive).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))).slice(0, 5)).catch(() => []);
  const dernier = await api('/api/moi/dernier').catch(() => ({}));
  const items = [{ ic: 'plus', t: 'Nouveau fil', s: 'avec Jacquard', run: async () => { const t = await api('/api/threads', { method: 'POST', body: { project_id: ROOT_PID } }); ouvrir(ROOT_PID, t.id); } }];
  if (dernier.thread_id) items.push({ ic: 'arrowright', t: dernier.titre || 'Dernier fil', s: 'là où tu en étais', run: () => ouvrir(dernier.project_id, dernier.thread_id) });
  for (const t of recents) if (t.id !== dernier.thread_id) items.push({ ic: 'chat', t: t.title || 'Fil', s: ago(t.updated_at), run: () => ouvrir(ROOT_PID, t.id) });
  items.push({ ic: 'x', t: 'Annuler', run: () => { vider(); location.replace('#/'); } });
  const apercu = [texte.slice(0, 80), fichiers.length ? `${fichiers.length} fichier${fichiers.length > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
  feuille(items, `Envoyer à Jacquard${apercu ? ' : ' + apercu : ''}`);
}

// ---------- Gestes du téléphone ----------
// Glisser depuis le bord gauche ouvre la liste des fils, glisser vers la gauche la referme (comme l'appli Claude).
(() => {
  let x0 = null, y0 = 0, mode = null;
  addEventListener('touchstart', e => {
    if (!TEL() || e.touches.length !== 1 || document.getElementById('feuille')) { x0 = null; return; }
    const t = e.touches[0], ouvert = document.body.classList.contains('side-open');
    if ((!ouvert && t.clientX < 32) || (ouvert && t.clientX < Math.min(innerWidth * .86, 330))) { x0 = xD = t.clientX; y0 = yD = t.clientY; mode = ouvert ? 'fermer' : 'ouvrir'; } else x0 = null;
  }, { passive: true });
  let xD = 0, yD = 0;
  addEventListener('touchmove', e => { if (x0 != null) { xD = e.touches[0].clientX; yD = e.touches[0].clientY; } }, { passive: true });
  const fin = () => {
    if (x0 == null) return; const dx = xD - x0, dy = Math.abs(yD - y0); x0 = null;
    if (dy > Math.abs(dx) * .7) return;
    if (mode === 'ouvrir' && dx > 50) { document.body.classList.add('side-open'); history.pushState({ tiroir: 1 }, ''); }
    else if (mode === 'fermer' && dx < -60) { document.body.classList.remove('side-open'); if (history.state?.tiroir) history.back(); }
  };
  // Le navigateur peut annuler le toucher (il prend le geste) : on décide alors sur la dernière position connue.
  addEventListener('touchend', fin, { passive: true }); addEventListener('touchcancel', fin, { passive: true });
  // Clavier : la page se redimensionne (interactive-widget) ; collé en bas, on y reste ; remonté, le message lu ne bouge pas.
  (window.visualViewport || window).addEventListener('resize', () => { const el = $('#view'); if (convActive(el)) placer(el); });
})();
// Navigateur partagé (30/11, lot 1) : bouton + écran en direct (web/navigateur-direct.js), compte principal seulement.
// Pas avant la connexion : /api/controle répondrait 401 (03/12). On attend que la connexion soit faite.
let navigateurPartage;
const lancerNavigateurPartage = () => { if (!CONNECTE) return setTimeout(lancerNavigateurPartage, 1000); try { navigateurPartage = installerNavigateur({ api, toast, filCourant: () => S.thread?.id || null, titreFil: id => (S.thread?.id === id ? S.thread?.title : '') || '' }); } catch (e) { console.error('navigateur partagé', e); } };
setTimeout(lancerNavigateurPartage, 1500);
