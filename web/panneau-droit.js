// Panneau de droite sur le modèle de la vue « Threads » des projets Claude Code (30/11/2026, repris le 01/12 : « la barre
// de droite n'est pas encore faite »). Il est CONTEXTUEL au fil ouvert : dans le Pilote d'un projet, on ne voit que les fils
// lancés directement depuis lui (N-1), jamais leurs sous-fils (N-2) ; en ouvrant un fil N-1, on voit ses propres N-1, etc.
// Un seul flux, en trois groupes qui n'apparaissent que s'ils ont quelque chose à montrer :
//   « T'attend »   ce qui attend VRAIMENT l’utilisateur (accord, question, relecture, choix), avec les cartes d'action en un clic
//                  (Valider / Refuser / Répondre) : seulement les demandes ouvertes qui lui reviennent, aucun faux positif ;
//   « En cours »   ce qui travaille vraiment maintenant : fil au travail ou tâche réellement prise.
//   « À suivre »   file, pause, reprise prévue, blocage ou relecture. Processus et commandes de fond :
//                  repliés sous le fil qui les a lancés, jamais des lignes de fil ;
//   « Inactifs »   le reste : en vue seulement ce qui mérite un regard (à relire, échec de moins d'1 h avec Relancer, arrêt
//                  récent) ; les fils résolus, finis, ou en échec depuis plus d'1 h sont repliés dans « Terminés ».
// Statuts en français simple (web/statut-fil.js) : jamais de nom de modèle ; le détail technique au survol ou sur « i ».
// En bas : les sous-projets en lignes compactes et un menu « ⋯ » (Agents en cours, Architecture, Journal, Déjà traitées,
// Nouveau sous-projet, Fils archivés).
// Côté données : l'instantané d'orchestration (S.orch, 24 h) complété d'un instantané plus long (7 jours, relu au plus toutes
// les 2 min) ; l'instantané « en cours » de web/en-cours.js (agents, tâches, processus, PC).
import { enCours, chargerEnCours } from '/en-cours.js';
import { statutSimple, rangement } from '/statut-fil.js';
import { etatFil, etatTache, raisonEtat, vueEtat, passeFiltre, ETATS } from '/fils-roles.js';

let X = null;             // { S, esc, ic, provName, demandesHtml, tachesHtml, compteAttente, go }
let long = { cle: null, at: 0, noeuds: [], charge: null };
let portee = null, perime = undefined; // endroit affiché ; instantané « en cours » d'un autre endroit, à ignorer
export const RECENT_MAX = 6, LIVRABLES_MAX = 8, INACTIFS_MAX = 25;
const LIB = { file: 'en file', en_cours: 'travaille', attend: 'attend ton accord', a_relire: 'à relire', fini: 'fini', echec: 'échec', arrete: 'arrêté', a_faire: 'à faire', verification: 'vérification', pret: 'part vers le PC', analyse: 'vérification du garde', analyse_en_cours: 'vérification du garde', 'echec-range': 'échoué' };

// Statut d'une commande PC finie, en mots simples (01/12 : « Commande terminée sur le PC » ne disait pas si ça avait marché).
export function resumePC(f) {
  if (f.ok) return 'Fait sur le PC';
  if (f.statut === 'refuse') return 'Refusé par le PC';
  if (f.statut === 'expire') return 'Pas de réponse du PC';
  if (f.statut === 'annule') return 'Annulé';
  return 'Échoué sur le PC';
}

export function installerPanneau(ctx) {
  X = ctx;
  // Replis des sections retenus ; longueur de la liste des inactifs.
  document.addEventListener('toggle', e => { const d = e.target; if (d?.dataset?.pdPli && d.closest?.('#right')) retenirPli(d.dataset.pdPli, !d.open); }, true);
  document.addEventListener('change', e => { const s = e.target.closest?.('#right [data-pd-borne]'); if (!s) return; try { localStorage.setItem(LS_BORNE, s.value); } catch {} rendreFlux(); });
  document.addEventListener('click', surClic);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') fermerInfos(); });
  // Les temps courts avancent tout seuls.
  setInterval(() => { if (!document.hidden) document.querySelectorAll('#right [data-pd-t]').forEach(d => { d.textContent = court(d.dataset.pdT); }); }, 30000);
}

// ---------- Temps court : « maint. », « 12 min », « 15 h », « 3 j », puis la date ----------
export function court(iso) {
  const t = Date.parse(iso); if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'maint.';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} j`;
  return new Date(t).toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: '2-digit', month: '2-digit' });
}
const quand = n => n.derniere?.at || n.maj_le || n.cree_le || null;
// Rangement d'un fil inactif (en vue ou dans « Terminés ») : web/statut-fil.js › rangement.

// Titre « sans ponctuation » pour reconnaître une tâche et son fil (« Évolution : Accès… » = « Évolution · Accès… »).
export const normTitre = s => String(s || '').toLowerCase().replace(/^#\d+\s*/, '').replace(/\s*[·:—-]\s*/g, ' ').replace(/\s+/g, ' ').trim();

// ---------- Données ----------
function sousFils() {
  const S = X.S; const t = S.thread; if (!t || S.special) return [];
  const vus = new Map();
  for (const n of long.cle === t.id ? long.noeuds : []) vus.set(n.id, n);
  for (const n of S.orch?.noeuds || []) vus.set(n.id, n);      // l'instantané en direct l'emporte
  const tous = [...vus.values()];
  const sous = id => tous.filter(n => n.parent_thread_id === id).flatMap(n => [n, ...(n.kind === 'sous-agent' ? [] : sous(n.id))]);
  // Pilote / Conversation principale : ses N-1 sont aussi les fils du projet lancés sans parent (voir estDirect).
  const racines = t.kind === 'coordinateur' ? tous.filter(n => !n.parent_thread_id && n.id !== t.id && n.kind !== 'coordinateur' && n.project_id === t.project_id && (!n.hors_pilote || !S.proj?.project?.parent_id)) : [];
  return [...sous(t.id), ...racines.flatMap(n => [n, ...sous(n.id)])];
}
// N-1 du fil ouvert (01/12 soir, l’utilisateur : « au niveau Jacquard il y a censé avoir plein de fils en N-1, même si rien n'est
// lancé ») : ses enfants directs ; pour un Pilote (Conversation principale de Jacquard ou d'un projet), aussi les fils du projet
// lancés sans parent, comme dans la barre de gauche (« Fils directs de Jacquard » / « Fils du projet »).
export function estDirect(n, T) {
  if (!T || n.id === T.id) return false;
  if (n.parent === T.id) return true;
  return T.kind === 'coordinateur' && !n.parent && n.kind !== 'coordinateur' && (!n.pid || n.pid === T.project_id);
}
// Instantané long (7 jours) pour retrouver les anciens sous-fils du fil ouvert ; relu au plus toutes les 2 min.
function chargerLong() {
  const S = X.S, id = S.thread?.id;
  if (!id || S.special || long.charge || (long.cle === id && Date.now() - long.at < 120e3)) return;
  long.charge = X.api(`/api/orchestration?heures=168&parent=${encodeURIComponent(id)}`).then(o => {   // + tous les fils N-1, même anciens
    if (X.S.thread?.id !== id) return;
    long = { cle: id, at: Date.now(), noeuds: o?.noeuds || [], charge: null };
    rendreFlux();
  }).catch(() => {}).finally(() => { long.charge = null; });
}
const moteurDe = n => n.kind === 'sous-agent' ? `Sous-agent ${n.sous_agent || ''}` : n.provider || n.model ? `${n.provider ? X.provName(n.provider) : ''}${n.provider && n.model ? ' · ' : ''}${n.model || ''}` : '';

// Un nœud commun à tout ce qui est un fil d'agent (instantané d'orchestration + instantané « en cours »).
function noeuds(E) {
  const m = new Map();
  const ctx = X.contexteEtatsFils?.() || { orch: new Map() };
  for (const n of sousFils()) {
    if (!ctx.orch.has(n.id)) ctx.orch.set(n.id, n);
    const etat = etatFil(n, ctx);
    m.set(n.id, { id: n.id, parent: n.parent_thread_id || null, etat, titre: n.titre, quand: quand(n), brut: n, pid: n.project_id, sous: n.kind === 'sous-agent',
      resume: n.derniere?.texte || '', moteur: moteurDe(n), projet: n.projet, position: n.position, resolu_le: etat === 'fini' ? n.resolu_le || null : null, fin: n.fin || null, reste: n.reste || null, kind: n.kind, pourquoi: raisonEtat(etat, n, ctx.taches?.get(n.id)), livrables: n.livrables || [] });
  }
  const S = X.S;
  for (const a of E?.agents || []) {
    if (a.hors_pilote && S.thread?.kind === 'coordinateur' && a.project_id === S.thread.project_id && S.proj?.project?.parent_id) continue;
    const o = m.get(a.id);
    if (o) {
      if (a.tache) o.tache = a.tache;
      // Une exécution plus récente que l'orchestration peut rouvrir le fil. Une fin live interdit ce rattrapage.
      const demarrage = Date.parse(a.depuis || '');
      const finConnue = Math.max(Date.parse(o.brut?.maj_le || '') || 0, Date.parse(o.resolu_le || '') || 0);
      if (ctx.evenements?.get(a.id)?.busy !== false && passeFiltre(a.etat, 'actifs')
          && (o.etat === 'inactif' || demarrage > finConnue)) o.etat = a.etat;
      continue;
    }
    if (ctx.orch.has(a.id) || ctx.evenements?.get(a.id)?.busy === false) continue;
    m.set(a.id, { id: a.id, parent: a.parent || null, etat: a.etat, titre: a.titre || 'Fil', quand: a.depuis || null, pid: a.project_id,
      sous: !!a.sous_agent, moteur: a.moteur || '', projet: a.projet, tache: a.tache || null });
  }
  return m;
}

// ---------- Une ligne ----------
// o : { k, etat, titre, resume, quand, ouvrir (attributs du bouton), det (lignes de détail), stop, classe, etiquette }
function ligne(o) {
  const { esc } = X;
  const det = (o.det || []).filter(Boolean);
  const t = o.quand ? `<span class="pd-d" data-pd-t="${esc(o.quand)}">${esc(court(o.quand))}</span>` : '<span class="pd-d"></span>';
  // resume : une ligne sous le titre (Inactifs, Attend ton attention) ; sinon une seule ligne.
  const corps = `<span class="pd-pt etat-pastille" data-etat-vis="${esc(o.etat || '')}" aria-hidden="true"></span><span class="pd-tt"><span class="pd-t">${esc(o.titre || 'Sans titre')}</span>${o.resume ? `<span class="pd-r">${esc(String(o.resume).replace(/\s+/g, ' ').slice(0, 140))}</span>` : ''}</span>${o.etiquette ? `<span class="pd-e">${esc(o.etiquette)}</span>` : ''}${t}`;
  const lib = ETATS[o.etat]?.nom || LIB[o.etat] || '';
  const accessible = esc([o.titre, lib, o.resume && o.resume !== lib ? o.resume : ''].filter(Boolean).join(' · '));
  return `<div class="pd-l e-${esc(o.etat || '')} ${o.classe || ''}" data-pd-k="${esc(o.k)}">`
    + (o.ouvrir ? `<button class="pd-o" ${o.ouvrir} aria-label="${accessible}">${corps}</button>` : `<div class="pd-o">${corps}</div>`)
    + (o.boutons || '')
    + (o.stop ? `<button class="ec-stop" data-ec-stop="${esc(o.stop)}" title="Arrêter" aria-label="Arrêter"><i></i></button>` : '')
    + (o.apres || '')
    + (det.length ? `<button class="pd-i" data-pd-info aria-label="Détails" aria-expanded="false" title="Détails">i</button><div class="pd-det" role="tooltip">${det.map(d => `<div>${d}</div>`).join('')}</div>` : '')
    + '</div>';
}
// Une ligne de fil : titre, statut simple dessous (jamais de modèle), le brut (modèle, preuve, erreur) dans le détail.
function ligneNoeud(n, { k = 'f:', sousActif = false, relancer = false, echecAncien = false } = {}) {
  const { esc } = X;
  const ouvrir = n.sous ? 'data-pd-info aria-expanded="false"' : !n.pid ? '' : `data-thread-go="${esc(n.pid)}:${esc(n.id)}"`;
  const derniere = n.brut?.derniere?.texte || n.resume || '';
  const st = statutSimple({ etat: n.etat, resume: derniere, sousActif, position: n.position, fin: n.fin, reste: n.reste });
  // Livrables du fil, juste sous sa ligne (comme les artefacts d'un fil dans Claude Code) ; « T'attend » : pourquoi.
  // Même règle que la rangée du haut (fiche 66e3ee079907) : jamais un script, une commande ni un fichier technique.
  const livs = (n.livrables || []).filter(c => estLivrable({ nom: String(c || '') }));
  const livr = livs.length ? `<div class="pd-fl-liv">${livs.map(c => { const nom = c.split('/').pop(); const ext = (nom.split('.').pop() || '').toUpperCase().slice(0, 4); return `<button class="pd-fl-f" data-preview="${esc(c)}" title="${esc(c)}"><span class="tl-fx">${esc(ext)}</span><span class="pd-fl-n">${esc(nom)}</span></button>`; }).join('')}</div>` : '';
  const resume = passeFiltre(n.etat, 'a-suivre') ? [vueEtat(n.etat).nom, n.pourquoi].filter(Boolean).join(' · ') : st.texte;
  return ligne({ apres: livr, k: k + n.id, etat: echecAncien ? 'echec-range' : n.etat, titre: n.titre, resume, quand: n.quand, ouvrir,
    etiquette: n.tache ? `#${n.tache.id}` : '',
    boutons: relancer && !n.sous ? `<button class="btn sm pd-relancer" data-ag-relancer="${esc(n.id)}" title="Refaire la dernière demande de ce fil">Relancer</button>` : '',
    stop: !n.sous && ['en_cours', 'file'].includes(n.etat) && n.pid ? `fil:${n.id}` : '',
    det: [`<b>${esc(st.texte)}</b>${n.projet ? ` · ${esc(n.projet)}` : ''}`, n.tache ? `Tâche #${n.tache.id} : ${esc(n.tache.titre)}${n.tache.essais ? ` · essai ${n.tache.essais}/${n.tache.max_essais}` : ''}` : '', n.moteur ? esc(n.moteur) : '', derniere && derniere !== st.texte ? esc(derniere) : '', n.resolu_le ? 'Résolu (il se rouvre si tu écris dedans)' : ''] });
}

// ---------- Sections ----------
// Chaque section se replie et se déplie (01/12 soir, l’utilisateur : « il faut pouvoir fermer ou ouvrir par exemple inactif, en
// cours etc. ça fait de la place ») ; le choix est retenu sur l'appareil (jacquard.pd-plis). Les boutons de la section (Tout
// effacer, longueur de la liste) restent hors du titre cliquable.
const LS_PLIS = 'jacquard.pd-plis';
const plis = () => { try { return JSON.parse(localStorage.getItem(LS_PLIS)) || {}; } catch { return {}; } };
export const estReplie = cle => plis()[cle] === true;
function retenirPli(cle, replie) { const o = plis(); if (replie) o[cle] = true; else delete o[cle]; try { localStorage.setItem(LS_PLIS, JSON.stringify(o)); } catch {} }
function section(cle, titre, n, corps, plus = '') {
  return `<details class="pd-sec pd-sec-${cle}" data-pd-sec="${cle}" data-pd-pli="${cle}"${estReplie(cle) ? '' : ' open'}><summary class="pd-h"><span>${titre}</span>${n ? `<span class="pd-n">${n}</span>` : ''}</summary>${plus ? `<div class="pd-h-plus">${plus}</div>` : ''}${corps}</details>`;
}

// Jusqu'où va la liste des inactifs (01/12 soir, « ou choisir jusqu'où ça va ») : un nombre de lignes ou une ancienneté ;
// le reste est replié dessous (« N de plus »), rien n'est caché pour de bon. Retenu sur l'appareil.
const LS_BORNE = 'jacquard.pd-inactifs';
export const BORNES = [['10', '10 derniers'], ['25', '25 derniers'], ['50', '50 derniers'], ['24h', 'Dernières 24 h'], ['7j', '7 derniers jours'], ['tout', 'Tous']];
export const borneInactifs = () => { try { const v = localStorage.getItem(LS_BORNE); return BORNES.some(b => b[0] === v) ? v : '25'; } catch { return '25'; } };
/** Sépare les inactifs (déjà triés, plus récent en haut) selon la borne : { vus, replies }. Pur, testé. */
export function bornerInactifs(l, borne, maintenant = Date.now()) {
  if (borne === 'tout') return { vus: l, replies: [] };
  if (borne === '24h' || borne === '7j') { const lim = maintenant - (borne === '24h' ? 86400e3 : 7 * 86400e3); const i = l.findIndex(x => Date.parse(x.at || 0) < lim); return i < 0 ? { vus: l, replies: [] } : { vus: l.slice(0, i), replies: l.slice(i) }; }
  const n = Number(borne) || INACTIFS_MAX;
  return { vus: l.slice(0, n), replies: l.slice(n) };
}

// Livrable = document produit POUR l’utilisateur (règle du 30/11) : texte et bureautique, tableaux, images, vidéos, sons, page
// HTML de rendu. Liste blanche par extension : jamais un script (.py, .sh, .js, .mjs, .ps1…), une commande, un fichier
// technique (.json, .log, .yaml…) ni un temporaire (tmp_*, *.tmp, ~$…, fichier caché). Le reste reste visible dans l'onglet
// Données, rien n'est caché ailleurs.
export const EXT_LIVRABLES = new Set(['md', 'markdown', 'txt', 'pdf', 'doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx', 'ods', 'csv', 'ppt', 'pptx', 'odp',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'heic', 'bmp', 'tif', 'tiff', 'mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v', 'mp3', 'wav', 'ogg', 'oga', 'm4a', 'flac', 'aac', 'opus', 'html', 'htm', 'epub']);
export function estLivrable(x) {
  if (!x || x.dossier) return false;
  const nom = String(x.nom || '').split('/').pop();
  const m = /\.([a-z0-9]+)$/i.exec(nom);
  if (!m || !EXT_LIVRABLES.has(m[1].toLowerCase())) return false;
  if (/^(tmp|temp)[_.-]|^~\$|^\.|[_.-](tmp|temp|bak|old)\.[a-z0-9]+$/i.test(nom)) return false;
  // Fichiers techniques de Jacquard (01/12) : mémoire de fil, journal, contexte. Ce ne sont pas des documents pour l’utilisateur.
  return !TECHNIQUES.test(nom);
}
const TECHNIQUES = /^(memoire-fil-.*|journal-.*|journal\.md|memoire\.md|contexte\.md)$/i;

const LS_LIV = 'jacquard.livrables-retires';
const livRetires = () => { try { return JSON.parse(localStorage.getItem(LS_LIV)) || {}; } catch { return {}; } };
const livEcrire = o => { try { localStorage.setItem(LS_LIV, JSON.stringify(o)); } catch {} };
let livTout = false;
export const LIVRABLES_RECENTS = 4, LIVRABLES_JOURS = 7;
/** Livrables à montrer : { vus, autres, retires } (fonction pure, testée sans navigateur). */
export function choisirLivrables(donnees, retires = [], { tout = false, maintenant = Date.now() } = {}) {
  const r = new Set(retires);
  const l = (donnees || []).filter(estLivrable).filter(x => !r.has(x.nom)).sort((a, b) => (b.modifie || '').localeCompare(a.modifie || ''));
  const recents = l.filter(x => maintenant - Date.parse(x.modifie || 0) < LIVRABLES_JOURS * 86400e3).slice(0, LIVRABLES_RECENTS);
  const vus = tout ? l.slice(0, 40) : recents;
  return { vus, autres: l.length - vus.length, retires: (donnees || []).filter(x => r.has(x.nom)).length };
}
function livrablesHtml() {
  const S = X.S, { esc } = X;
  if (S.special) return '';
  const pid = S.pid, ret = livRetires()[pid] || [];
  const { vus, autres, retires } = choisirLivrables(S.proj?.donnees || [], ret, { tout: livTout });
  if (!vus.length && !autres && !retires) return '';
  const tuile = x => { const ext = (String(x.nom).split('.').pop() || '').toUpperCase().slice(0, 4); return `<span class="pd-livt"><button class="tl-f" data-preview="donnees/${esc(x.nom)}" title="${esc(x.nom)}"><span class="tl-fx">${esc(ext)}</span><span class="tl-fn">${esc(x.nom)}</span></button><button class="pd-liv-x" data-liv-retirer="${esc(x.nom)}" title="Retirer du panneau (le fichier reste dans Fichiers)" aria-label="Retirer ${esc(x.nom)} du panneau">×</button></span>`; };
  const pied = [autres ? `<button class="lien-btn" data-liv-tout>${livTout ? 'Seulement les récents' : `Voir tout (${autres} de plus)`}</button>` : livTout ? '<button class="lien-btn" data-liv-tout>Seulement les récents</button>' : '', retires ? `<button class="lien-btn" data-liv-remettre>Remettre les retirés (${retires})</button>` : ''].filter(Boolean).join(' · ');
  // En haut du panneau, comme « Artifacts » chez Claude (01/12 soir) : une rangée repliable ; chaque livrable reste AUSSI sous
  // le fil qui l'a fait.
  return `<details class="tl-livr pd-liv" data-pd-sec="livrables" data-pd-pli="livrables"${estReplie('livrables') ? '' : ' open'}><summary class="tl-lt">Livrables</summary>${vus.length ? `<div class="tl-lr">${vus.map(tuile).join('')}</div>` : '<div class="muted pd-liv-vide">Pas de livrable récent.</div>'}${pied ? `<div class="pd-liv-pied">${pied}</div>` : ''}</details>`;
}
function majLivrables() { const lz = document.getElementById('pd-liv-z'); if (lz) lz.innerHTML = livrablesHtml(); }

// Dans un fil, la liste du projet fait foi, même pour les fils absents de l'orchestration récente.
function filsProjetHtml() {
  const { S, esc } = X, ctx = X.contexteEtatsFils();
  const groupes = { encours: [], attention: [], inactifs: [] };
  const attente = new Set(ctx.attente);
  for (const p of S.permissions || []) if (p.thread_id) attente.add(p.thread_id);
  for (const e of S.envois || []) if (e.statut === 'en_attente' && e.thread_id) attente.add(e.thread_id);
  for (const t of S.proj?.fils || []) {
    if (t.archive || t.kind === 'sous-agent' || (t.project_id && t.project_id !== S.pid)) continue;
    // Une demande ouverte reste à traiter même si le fil a repris ou a été marqué fini.
    const etat = attente.has(t.id) || ctx.orch?.get(t.id)?.etat === 'attend' ? 'attend' : etatFil(t, ctx);
    const groupe = etat === 'attend' ? 'attention' : passeFiltre(etat, 'actifs') || etat === 'file' ? 'encours' : 'inactifs';
    groupes[groupe].push(ligne({ k: 'f:' + t.id, titre: t.title, etat, quand: t.updated_at,
      ouvrir: `data-thread-go="${esc(S.pid)}:${esc(t.id)}"${t.id === S.thread.id ? ' aria-current="page"' : ''}` }));
  }
  const bloc = (cle, nom) => section(cle, nom, groupes[cle].length, groupes[cle].join('') || '<div class="pd-vide">Aucun fil</div>');
  return bloc('encours', 'En cours') + bloc('attention', 'T’attend') + bloc('inactifs', 'Inactifs');
}

function fluxHtml() {
  const S = X.S, E = enCours() !== perime ? enCours() : null, { esc } = X;
  const maintenant = Date.now();
  const m = noeuds(E);
  const T =S.thread && !S.special ? S.thread : null, base = T?.id || null;
  const enfants = new Map();                                  // parent → fils directs
  for (const n of m.values()) if (n.parent && n.parent !== n.id && m.has(n.parent)) { if (!enfants.has(n.parent)) enfants.set(n.parent, []); enfants.get(n.parent).push(n); }
  // Contextuel (règle N-1) : seulement les fils lancés directement depuis le fil ouvert. Sans fil ouvert : les fils sans parent du projet.
  const directs = [...m.values()].filter(n => n.id !== base && (!n.sous || (base && n.parent === base)) && (base ? estDirect(n, T) : (!n.parent || !m.has(n.parent)) && (!n.pid || n.pid === S.pid)));
  const actifSoi = n => passeFiltre(n.etat, 'actifs');
  const descActif = (n, vus = new Set()) => (enfants.get(n.id) || []).some(k => { if (vus.has(k.id)) return false; vus.add(k.id); return actifSoi(k) || descActif(k, vus); });
  // Fiche 66e3ee079907 (L’utilisateur, 30/11 puis 03/12) : le panneau ne montre que des fils et de vrais livrables. Processus,
  // serveurs, commandes PC et travaux d'exécuteur n'y sont plus, ni en ligne ni en repli « N en arrière-plan » : ils
  // restent dans « Agents en cours » (menu ⋯), avec leur bouton Stop et l'alerte « orphelin ».
  const dernier = (a, b) => String(b.quand || '').localeCompare(String(a.quand || ''));

  const attention = [], enc = [], suivi = [], inactifs = [], termines = [];
  for (const n of directs.sort(dernier)) {
    if (actifSoi(n)) enc.push(ligneNoeud(n));
    else if (n.etat === 'attend') attention.push(ligneNoeud(n));                // montré seulement sans la case des demandes
    else if (passeFiltre(n.etat, 'a-suivre')) suivi.push(ligneNoeud(n));
    else if (descActif(n)) suivi.push(ligneNoeud(n, { sousActif: true }));
    else {
      const r = rangement({ etat: n.etat, quand: n.quand, resolu_le: n.resolu_le }, maintenant);
      const h = ligneNoeud(n, { relancer: r === 'visible' && ['echec', 'arrete'].includes(n.etat), echecAncien: r !== 'visible' && n.etat === 'echec' });
      (r === 'visible' ? inactifs : termines).push({ at: n.quand, prio: ['echec', 'a_relire'].includes(n.etat), html: h });
    }
  }

  // Tâches : une ligne seulement si elle travaille vraiment (instantané du serveur : en cours ou en vérification) et qu'aucun
  // fil ne la porte déjà. Une tâche « à faire » n'est pas « en cours » (01/12 : la tâche #30 qui ne partira jamais).
  const filsTitres = new Set([...m.values()].map(n => normTitre(n.titre)));
  const fusionnees = new Set([...m.values()].map(n => n.tache?.id).filter(Boolean));
  const ici = t => !T || t.parent_thread_id === base || t.thread_id === base || (!t.parent_thread_id && T.kind === 'coordinateur' && (!t.project_id || t.project_id === S.pid));
  for (const t of E?.taches || []) {
    if (!['en_cours', 'verification'].includes(t.etat) || fusionnees.has(t.id) || (t.thread_id && m.has(t.thread_id) && t.thread_id !== base) || filsTitres.has(normTitre(t.titre)) || !ici(t)) continue;
    fusionnees.add(t.id);
    enc.push(ligne({ k: 't:' + t.id, etat: t.etat, titre: `#${t.id} ${t.titre}`, resume: t.etat === 'verification' ? 'Vérification' : 'Travaille', quand: t.updated_at,
      ouvrir: t.thread_id ? `data-ec-ouvrir="${esc(t.project_id)}:${esc(t.thread_id)}"` : 'data-tab="taches"', stop: t.thread_id ? `fil:${t.thread_id}` : '',
      det: [`<b>Tâche · ${esc(LIB[t.etat] || t.etat)}</b>${t.projet ? ` · ${esc(t.projet)}` : ''}`, t.essais ? `essai ${t.essais}/${t.max_essais}` : ''] }));
  }

  // Tâches de fond en reprise (06/12, « T'attend » allégé) : arrêtées par un quota ou relancées par le serveur à une heure
  // donnée. Elles ne sont pas pour l’utilisateur : une ligne ici, « reprend à 21h30 » / « attend la fin du quota ».
  for (const t of X.tachesReprise ? X.tachesReprise() : []) {
    if (fusionnees.has(t.id) || (t.thread_id && m.has(t.thread_id) && t.thread_id !== base) || !ici(t)) continue;
    fusionnees.add(t.id);
    const rep = X.texteReprise ? X.texteReprise(t) : 'reprise prévue';
    suivi.push(ligne({ k: 'r:' + t.id, etat: etatTache(t) || 'file', titre: `#${t.id} ${t.titre}`, resume: rep, quand: t.updated_at,
      ouvrir: t.thread_id ? `data-ec-ouvrir="${esc(t.project_id)}:${esc(t.thread_id)}"` : 'data-tab="taches"',
      // Reprise programmée : le serveur la relance seul. Bloquée par un quota sans reprise connue : on le dit, avec Relancer.
      boutons: t.etat === 'bloque' ? `<button class="btn sm pd-relancer" data-task-run="${esc(t.id)}" title="Relancer la tâche">Relancer</button>` : '',
      det: [`<b>Tâche de fond · ${esc(rep)}</b>`, t.reprise_le && t.etat !== 'bloque' ? 'Jacquard la relance seul à cette heure.' : '', t.raison || t.verdict ? esc(String(t.raison || t.verdict).slice(0, 200)) : ''] }));
  }

  // Commandes PC finies (01/12, Q104-Q106) : une commande ou un accord PC n'est pas un fil. Elles ne sont plus des lignes
  // d'« Inactifs » ni de « Terminés » (chaque refus du garde y ajoutait une ligne rouge « … — Refusé par le PC » qui
  // s'accumulait) : leur sortie est sous le bloc de commande, dans le fil, et dans « Agents en cours ». Les tours des fils ne
  // sont pas listés non plus : un tour n'est pas un fil (le fil, lui, a sa ligne). Rien n'est effacé en base.
  // Inactifs comme « Idle » chez Claude (01/12 soir) : TOUS les fils N-1 au repos, le plus récent en haut, sans rien cacher
  // derrière « Terminés » ; un fil fini ou résolu garde son style discret, un échec récent son bouton Relancer.
  // Au-delà de INACTIFS_MAX lignes, la suite est repliée (« N de plus »).
  const parDate = (a, b) => String(b.at || '').localeCompare(String(a.at || ''));
  const tousInactifs = [...inactifs, ...termines].sort(parDate);
  const borne = borneInactifs();
  const { vus, replies } = bornerInactifs(tousInactifs, borne, maintenant);
  const inactifsHtml = (vus.length ? '' : `<div class="pd-vide">Aucun dans ${borne === '24h' ? 'les dernières 24 h' : 'les 7 derniers jours'}.</div>`) + vus.map(r => r.html).join('')
    + (replies.length ? `<details class="pd-plus" data-pd-sec="inactifs-plus"><summary>${replies.length} ${/^\d+$/.test(borne) ? 'de plus' : 'plus ancien' + (replies.length > 1 ? 's' : '')}</summary>${replies.map(r => r.html).join('')}</details>` : '');
  const choixBorne = `<select class="pd-borne" data-pd-borne aria-label="Jusqu’où va la liste des inactifs" title="Jusqu’où va la liste">${BORNES.map(([v, t]) => `<option value="${v}"${v === borne ? ' selected' : ''}>${t}</option>`).join('')}</select>`;

  const nbEnc = enc.length;
  return {
    vide: !attention.length && !nbEnc && !suivi.length && !inactifs.length && !termines.length,
    attention: attention.join(''), nAttention: attention.length, nTermines: termines.length,
    html: `<div class="en-cours pd-flux">${nbEnc ? section('encours', 'En cours', nbEnc, enc.join('')) : ''}`
      + (suivi.length ? section('asuivre', 'À suivre', suivi.length, suivi.join('')) : '')
      + (tousInactifs.length ? section('inactifs', 'Inactifs', tousInactifs.length, inactifsHtml, choixBorne) : '')
      + '</div>',
  };
}

export { fluxHtml as _fluxHtml, livrablesHtml as _livrablesHtml };   // pour le test scripts/test-panneau-flux.mjs (sans navigateur)

function basHtml() {
  const S = X.S, { esc, ic } = X;
  if (S.special || !S.proj) return '';
  const kids = S.proj.enfants || [], sibs = S.proj.freres || [];
  const proj = (k, cle) => {
    const c = [];
    if (k.taches?.actives) c.push(`<span class="pd-c enc" title="${k.taches.actives} tâche(s) en cours">${k.taches.actives}</span>`);
    if (k.taches?.attente) c.push(`<span class="pd-c attn" title="${k.taches.attente} à valider">${k.taches.attente}</span>`);
    if (k.non_lus) c.push(`<span class="pd-c" title="${k.non_lus} message(s) reçu(s)">${k.non_lus}</span>`);
    return `<button class="pd-proj" data-go="${esc(k.id)}" data-pd-k="${cle}:${esc(k.id)}" title="${esc(k.name + (k.but ? ' — ' + k.but : ''))}">${ic('folder')}<span class="pd-t">${esc(k.name)}</span>${k.occupe ? '<span class="pulse" title="Un agent travaille"></span>' : ''}${c.join('')}</button>`;
  };
  const menu = `<details class="pd-menu"><summary class="pd-menu-b" title="Plus" aria-label="Plus d’options">⋯</summary><div class="pd-menu-l" role="menu">
      <button role="menuitem" data-nav="manager">Agents en cours</button><button role="menuitem" data-nav="carte">Architecture</button>
      <button role="menuitem" data-tab="journal">Journal du projet</button><button role="menuitem" data-attente-ouvrir>Déjà traitées</button>
      <button role="menuitem" data-act="new-project">Nouveau sous-projet</button><button role="menuitem" data-pd-archives>Fils archivés</button></div></details>`;
  void kids; void sibs; void proj;   // (01/12, l’utilisateur : « les sous-projets à droite, on s'en fout ») — ils restent dans la barre de gauche
  return `<div class="pd-bas"><div class="pd-pied"><span class="grow"></span>${menu}</div></div>`;
}

// ---------- Rendu ----------
// Le panneau entier (appelé par renderRight) : les cartes d'action viennent de app.js, inchangées ; le reste est rendu ici.
export function rendrePanneau(body) {
  if (!X || !body) return;
  const ouverts = etatOuvert(body);
  // Endroit changé (projet, fil) : l'instantané « en cours » de l'ancien endroit ne vaut plus ; on le relit.
  const k = `${X.S.special ? 'jacquard' : X.S.pid}|${X.S.special ? '' : X.S.thread?.id || ''}`;
  if (k !== portee) { if (portee !== null) perime = enCours(); portee = k; chargerEnCours().catch(() => {}); } // (avant connexion : en-cours.js le charge à son installation)
  body.innerHTML = `<div class="pd"><div id="pd-liv-z"></div><div id="pd-atoi-z"></div><div id="pd-flux-z"></div><div id="pd-arch-z"></div>${basHtml()}</div>`;
  if (archOuvert) archivesHtml();
  rendreFlux(ouverts, true);
  if (!X.S.thread || X.S.special) chargerLong();
}
// « Attend ton attention » (cartes + fils qui attendent) : rendue seulement par rendrePanneau (ce qu'on tape dans
// « Répondre » ne bouge pas aux rafraîchissements d'« En cours »), sauf si un fil se met à attendre ou n'attend plus.
// Le reste (En cours, Inactifs, Résolus) : rafraîchissements « en cours », orchestration.
export function rendreFlux(ouverts, tout = false) {
  const body = document.getElementById('right-body'), z = document.getElementById('pd-flux-z');
  if (!X || !body || !z) return;
  if (X.S.thread && !X.S.special) {
    // Les questions et les rappels restent dans le fil et dans « En attente de toi ».
    z.innerHTML = filsProjetHtml() + `<button class="lien-btn pd-voir-arch" data-pd-archives>${archOuvert ? 'Masquer les fils archivés' : 'Voir aussi les fils archivés'}</button>`;
    return;
  }
  ouverts = ouverts || etatOuvert(body);
  const f = fluxHtml();
  const za = document.getElementById('pd-atoi-z');
  // Case « Demandes » (30/11) : les demandes des fils triées et regroupées par fil (web/demandes-boite.js) ; les mineures
  // restent chez leur fil parent. Sans X.demandesBoite (anciens appels), l'ancienne liste à plat.
  // « T'attend » (01/12) : UNE case, ce qui attend vraiment l’utilisateur, avec les cartes d'action (Valider / Refuser / Répondre,
  // choix) en un clic : les demandes importantes regroupées par fil (web/demandes-boite.js) et les tâches bloquées. Les
  // demandes mineures (tranchées par le fil parent) n'y sont pas comptées : repliées juste dessous, pour que rien ne se perde.
  // Sans X.demandesBoite (anciens appels) : l'ancienne liste à plat et les fils qui attendent.
  const B = X.demandesBoite ? X.demandesBoite() : null;
  const taches = X.tachesHtml();
  const cartes = (B ? B.html : X.demandesHtml()) + taches;
  const fils = B ? '' : f.attention;
  // 06/12 (« T'attend » allégé) : les tâches de fond en échec tiennent en UNE ligne (comptée une fois) ; ce qui peut attendre
  // est replié dessous, non compté ; une ligne de résumé en tête.
  const nTaches = X.tachesN ? X.tachesN() : (taches.split('class="card"').length - 1);
  const n = B ? B.nImportantes + nTaches : X.compteAttente() + f.nAttention;
  const nAtt = B?.nAttendre || 0;
  const sigFils = String(f.nAttention) + '|' + f.attention.length + '|' + (B ? B.nImportantes + '/' + B.nMineures + '/' + nAtt + '/' + (B.nPlusTard || 0) : '') + '|' + nTaches + '|' + (f.vide ? 0 : 1);
  if (za && (tout || za.dataset.sigFils !== sigFils)) {
    const saisie = [...za.querySelectorAll('textarea')].map(t => t.value);
    za.dataset.sigFils = sigFils;
    const effacer = X.compteAttente() ? '<button class="btn sm ghost" data-effacer-tout title="Tout sortir de la liste sans rien faire : rien n’est exécuté ni accepté">Tout effacer</button>' : '';
    // Toujours en haut quand le panneau a quelque chose à montrer : « Rien ne t’attend. » se lit d'un coup d'œil.
    const resume = X.resumeAttente ? `<div class="pd-att-resume${n ? '' : ' rien'}">${X.esc(X.resumeAttente(n, nAtt))}</div>` : '';
    const attendre = B?.htmlAttendre || '';
    za.innerHTML = ((cartes.trim() || fils) ? section('attention', 'T’attend', n, resume + cartes + fils + attendre, effacer)
        : (f.vide && !attendre) ? '' : section('attention', 'T’attend', 0, (resume || '<div class="pd-vide pd-rien">Rien ne t’attend.</div>') + attendre))
      + (B?.htmlMineures ? `<div class="pd-mineures">${B.htmlMineures}</div>` : '');
    za.querySelectorAll('textarea').forEach((t, i) => { if (saisie[i]) t.value = saisie[i]; });
  }
  const lz = document.getElementById('pd-liv-z'); if (lz && tout) lz.innerHTML = livrablesHtml();   // en haut + sous le fil qui les a faits
  const vide = f.vide && !za?.innerHTML.trim();
  z.innerHTML = f.html + (vide ? '<div class="pd-vide">Rien en cours, rien ne t’attend.</div>' : '')
    + (X.S.special ? '' : `<button class="lien-btn pd-voir-arch" data-pd-archives>${archOuvert ? 'Masquer les fils archivés' : 'Voir aussi les fils archivés'}</button>`);
  // Replis et détails ouverts gardés d'un rendu à l'autre.
  for (const s of ouverts.sections) { const d = body.querySelector(`details[data-pd-sec="${CSS.escape(s)}"]`); if (d && !(d.dataset.pdPli && estReplie(d.dataset.pdPli))) d.setAttribute('open', ''); }
  if (ouverts.plus) body.querySelector('.pd-plus:not([data-pd-sec])')?.setAttribute('open', '');
  for (const a of ouverts.arbres) body.querySelector(`details[data-pd-arb="${CSS.escape(a)}"]`)?.setAttribute('open', '');
  for (const k of ouverts.infos) { const l = body.querySelector(`.pd-l[data-pd-k="${CSS.escape(k)}"]`); if (l) basculer(l, true); }
}
function etatOuvert(body) {
  return { arbres: [...body.querySelectorAll('details[data-pd-arb][open]')].map(d => d.dataset.pdArb), sections:[...body.querySelectorAll('details[data-pd-sec][open]')].map(d => d.dataset.pdSec), plus: !!body.querySelector('.pd-plus:not([data-pd-sec])[open]'), infos: [...body.querySelectorAll('.pd-l.ouvert')].map(l => l.dataset.pdK) };
}

// ---------- Clics ----------
function basculer(l, ouvrir) { l.classList.toggle('ouvert', ouvrir); for (const bouton of l.querySelectorAll('[data-pd-info]')) bouton.setAttribute('aria-expanded', String(ouvrir)); }
function fermerInfos(sauf) { document.querySelectorAll('#right .pd-l.ouvert').forEach(l => { if (l !== sauf) basculer(l, false); }); }
function surClic(e) {
  const lr = e.target.closest?.('[data-liv-retirer]');
  if (lr) { e.preventDefault(); e.stopPropagation(); const o = livRetires(), pid = X.S.pid; o[pid] = [...new Set([...(o[pid] || []), lr.dataset.livRetirer])]; livEcrire(o); majLivrables(); return; }
  if (e.target.closest?.('[data-liv-tout]')) { e.preventDefault(); livTout = !livTout; majLivrables(); return; }
  if (e.target.closest?.('[data-liv-remettre]')) { e.preventDefault(); const o = livRetires(); delete o[X.S.pid]; livEcrire(o); majLivrables(); return; }
  const t = e.target;
  const i = t.closest?.('#right [data-pd-info]');
  if (i) { e.preventDefault(); const l = i.closest('.pd-l'); fermerInfos(l); return basculer(l, !l.classList.contains('ouvert')); }
  if (!t.closest?.('#right .pd-det')) fermerInfos();
  // Menu « ⋯ » : se referme après un choix ou un clic ailleurs.
  const m = document.querySelector('#right .pd-menu[open]');
  if (m && (!t.closest('.pd-menu') || t.closest('.pd-menu-l button'))) setTimeout(() => m.removeAttribute('open'));
  // Sous-fil : ouvre le fil (le gestionnaire général ne couvre que la vue centrale).
  const g = t.closest?.('#right [data-thread-go]');
  if (g) { e.preventDefault(); const [pid, tid] = g.dataset.threadGo.split(':'); return X.go({ pid: pid || X.S.pid, tid }); }
  if (t.closest?.('#right [data-pd-archives]')) { e.preventDefault(); archOuvert = !archOuvert; const b = document.querySelector('#right .pd-voir-arch'); if (b) b.textContent = archOuvert ? 'Masquer les fils archivés' : 'Voir aussi les fils archivés'; return archivesHtml(); }
  const da = t.closest?.('#right [data-pd-desarch]');
  if (da) { e.preventDefault(); da.disabled = true; X.api(`/api/fils/${encodeURIComponent(da.dataset.pdDesarch)}/desarchiver`, { method: 'POST' }).then(() => { X.toast?.('Fil désarchivé'); archivesHtml(); }).catch(err => { da.disabled = false; X.toast?.(err.message, 'bad'); }); }
}

// ---------- Fils archivés automatiquement (#92) : liste réversible, ouverte depuis le menu ⋯ ----------
// Le serveur archive seul les fils sans activité depuis 48 h et sans rien d'ouvert (server/archivage-auto.mjs). Ici : les voir,
// les ouvrir, les désarchiver. Rien n'est supprimé.
let archOuvert = false;
async function archivesHtml() {
  const z = document.getElementById('pd-arch-z'); if (!z) return;
  if (!archOuvert) { z.innerHTML = ''; return; }
  const { esc } = X; const pid = X.S.special ? '' : X.S.pid || '';
  let r; try { r = await X.api(`/api/fils-archives${pid ? '?projet=' + encodeURIComponent(pid) : ''}`); } catch (err) { z.innerHTML = `<div class="pd-vide">${esc(err.message)}</div>`; return; }
  const l = r.fils || [];
  z.innerHTML = `<details class="pd-sec pd-sec-archives" data-pd-sec="archives" open><summary class="pd-h"><span>Fils archivés</span><span class="pd-n">${r.total || 0}</span></summary>` +
    (l.length ? l.map(t => ligne({ k: 'a:' + t.id, etat: 'fini', titre: t.title || 'Fil', resume: t.archive_auto ? 'Archivé automatiquement' : 'Archivé manuellement', quand: t.archive_auto || t.updated_at, ouvrir: `data-thread-go="${esc(t.project_id)}:${esc(t.id)}"` }).replace(/<\/div>$/,`<button class="btn sm ghost" data-pd-desarch="${esc(t.id)}" title="Le remettre dans la liste">Désarchiver</button></div>`)).join('')
      : `<div class="pd-vide">Aucun fil archivé${pid ? ' dans ce projet' : ''}.</div>`) + '</details>';
}
