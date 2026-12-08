// « En attente de toi » : tout ce qui attend un geste de l’utilisateur, pas seulement les accords.
// Un agent dépose un geste manuel (installer, se connecter, lancer une commande), une question ou un document à relire
// avec l'outil demander_a_utilisateur. L'élément vit dans la table demandes (même file, même numéro Qn que les accords),
// survit au redémarrage et se coche :
//   - à la main (« Fait ») ou s'écarte (« Plus besoin ») ;
//   - tout seul quand sa commande, lancée par le bouton « Exécuter », réussit (le garde et la file d'accords s'appliquent
//     comme pour un agent : ce module ne lance rien lui-même, il passe par lancer() fourni par le serveur) ;
//   - tout seul quand sa condition de vérification devient vraie (vérification légère, une fois par minute) ;
//   - quand l'agent d'origine déclare la chose faite (outil fait_pour_utilisateur, depuis le même fil seulement).
// États : ouverte → faite | ecartee ; Exécuter : ouverte → (en cours d'exécution, toujours ouverte) → faite si succès.
import { existsSync, readFileSync, renameSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { empreinte } from './accords.mjs';
import { actionExigeAccordEcrit } from './absence.mjs';
import { messageDejaRepondu, libelleOptionChoisie } from './decision.mjs';
import { estQuotaTache, titreQuotidien, remplacantQuotidien, bilanVerdictTache } from '../web/attente-tri.js';
import { raisonSansObjet } from './attente-remplacee.mjs';

export const TYPES_ATTENTE = ['geste', 'question', 'relecture', 'accord'];
export const OU_EXECUTION = ['pc', 'nas', 'bac', 'manuel']; // manuel : affichée, à taper soi-même (pas de bouton Exécuter)
const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Vérifie et nettoie la condition de vérification donnée par un agent. Rend { verification } ou { error }. */
export function verifierCondition(v) {
  if (v == null || v === '') return { verification: null };
  if (typeof v !== 'object' || Array.isArray(v)) return { error: 'verification : un objet { fichier } | { url } | { appli_bureau: true } | { abonnement_push: true }' };
  const cles = Object.keys(v).filter(k => v[k] != null && v[k] !== false && v[k] !== '');
  if (cles.length !== 1) return { error: 'verification : une seule condition (fichier, url, appli_bureau ou abonnement_push)' };
  const k = cles[0];
  if (k === 'fichier') { const f = String(v.fichier); if (!/^(\/|[A-Za-z]:[\\/])/.test(f) || f.length > 500) return { error: 'verification.fichier : chemin absolu attendu (vu depuis le serveur Jacquard)' }; return { verification: { fichier: f } }; }
  if (k === 'url') { let u; try { u = new URL(String(v.url)); } catch { return { error: 'verification.url : adresse invalide' }; } if (!/^https?:$/.test(u.protocol)) return { error: 'verification.url : http ou https seulement' }; return { verification: { url: u.href } }; }
  if (k === 'appli_bureau' || k === 'abonnement_push') return { verification: { [k]: true } };
  // État réel git (26/11) : un commit présent dans next, en service, ou dans un chantier → l'élément se coche tout seul.
  if (k === 'commit') {
    const o = typeof v.commit === 'string' ? { hash: v.commit } : v.commit || {};
    const hash = String(o.hash || '').toLowerCase(), branche = String(o.branche || 'service');
    if (!/^[0-9a-f]{7,40}$/.test(hash)) return { error: 'verification.commit : { hash: "<7 à 40 caractères hexadécimaux>", branche: "next" | "service" | "chantier/…" }' };
    if (!/^(next|service|chantier\/[\w-]{1,40})$/.test(branche)) return { error: 'verification.commit.branche : next, service ou chantier/<fil>' };
    return { verification: { commit: { hash, branche } } };
  }
  return { error: `verification : condition inconnue « ${k} »` };
}
export const decrireCondition = v => !v ? null : v.commit ? `le commit ${v.commit.hash.slice(0, 8)} est dans ${v.commit.branche === 'service' ? 'la version en service' : v.commit.branche}` : v.fichier ? `le fichier ${v.fichier} existe` : v.url ? `${v.url} répond` : v.appli_bureau ? 'l’appli de bureau Jacquard est ouverte et associée' : v.abonnement_push ? 'un appareil reçoit les notifications' : null;

// Demande bien formée (#52, l’utilisateur, 30/11) : « En attente de toi » ne reçoit que ce que l’utilisateur peut FAIRE ou TRANCHER.
// Refusés à la création, avec une erreur claire pour l'agent : un constat ou une conclusion déposé comme élément (« Audit :
// trou de 10 h dans les routines », « Tâche #11 : le fil est toujours en Lecture »), une question sans question, un accord
// sans décision, une relecture sans document. Le serveur ne devine rien : l'agent reformule ou écrit dans sa réponse.
const RE_CONSTAT = /^(conclusions?|bilan|rapport|r[ée]sum[ée]|synth[èe]se|constats?|compte[- ]rendu|cr|infos?|informations?|pour info|fyi|note|remarques?|observations?|[ée]tat des lieux|audit (termin[ée]|fini|fait))(?![\p{L}\p{N}])/iu;
const NON_VERBES = new Set('notre votre autre entre contre titre lettre livre ordre nombre chiffre centre cadre filtre registre membre ministre maitre maître fenetre fenêtre dossier fichier premier dernier papier clavier quartier metier métier calendrier avenir plaisir loisir desir désir souvenir soir noir miroir couloir espoir trottoir tiroir rasoir comptoir devoir'.split(' '));
const IMPERATIFS = /^(fais|fait|va|ouvre|mets|lance|colle|copie|installe|exporte|active|relis|lis|d[ée]pose|donne|choisis|v[ée]rifie|teste|branche|connecte|reconnecte|red[ée]marre|valide|confirme|r[ée]ponds|indique|pr[ée]cise|dis|regarde|envoie|ajoute|retire|supprime|d[ée]cide|tranche|accepte|refuse|signe|paie|tape|clique|appuie|branche|range|d[ée]place|associe|abonne|cr[ée]e|configure|renseigne|scanne|imprime|appelle|[ée]cris|r[ée]cup[èe]re|t[ée]l[ée]charge|mets|autorise|passe|relance|reprends|garde|note|rel[iè]s)$/i;
/** Premier mot utile d'un titre, sans préfixe « Sujet : » ni article. */
const premierMot = t => { const s0 = String(t || '').replace(/^[^:]{1,40}:\s+/, '').trim(), s = s0.replace(/^(se|te|me|ne pas|ne plus)\s+/i, ''); return { reste: s, mot: (s.match(/^[\p{L}'’-]+/u)?.[0] || '').toLowerCase().replace(/^(l|d|j|m|t|s|qu)['’]/, '') }; };
export function estAction(titre) {
  const { mot } = premierMot(titre);
  if (!mot || NON_VERBES.has(mot)) return false;
  return IMPERATIFS.test(mot) || /(er|ir|re|oir|dre)$/.test(mot);
}
/**
 * Contrôle d'une demande déposée par un agent (demander_a_utilisateur). → null si elle est bien formée, sinon le message
 * d'erreur à renvoyer à l'agent (ce qui manque et comment reformuler).
 */
/** Rend un message d'erreur si la commande ne devrait pas être confiée à l’utilisateur (fiche ca96eb), sinon null. */
export function refusNasDabord(commande, ou) {
  if (!commande) return null;
  const c = String(commande);
  // Sur le NAS, le bouton Exécuter de l’utilisateur reste permis (commande qui attend son accord) ; la consigne « NAS d'abord »
  // (prompts/jacquard.md) dit à l'agent de lancer lui-même ce qu'il peut. Ici : seulement l'erreur certaine, Linux vers le PC.
  if (ou === 'pc' && /(^|[\s"'=])\/(mnt|app|volume1|home\/node)\//.test(c))
    return 'commande pour le PC avec des chemins Linux du NAS (/mnt, /app, /volume1) : elle ne marchera pas sous Windows. Si c’est pour le NAS, lance-la toi-même.';
  return null;
}
/** Phrase que l’utilisateur doit écrire (« écris « ok next » », « tape la phrase « … » ») citée dans un titre ou un détail, sinon null. */
export function phraseCitee(texte = '') {
  const m = String(texte).match(/(?<![\p{L}\p{N}_])(?:[ée]cri[st]|[ée]crire|tape[rsz]?|r[ée]ponds?|r[ée]pondre|envoie|envoyer|dis)(?![\p{L}\p{N}_])[^«"“\n]{0,40}[«"“]\s*([^»"”\n]{2,120}?)\s*[»"”]/iu);
  return m ? m[1].trim() : null;
}
/** « ok next » : un lot vert passe par l'intégration groupée, jamais par une demande à l’utilisateur (07/12). */
export const RE_OK_NEXT = /^\s*ok\s+next\b/i;

export function validerDemande({ type = 'geste', titre = '', detail = '', commande = null, lien = null, verification = null, phrase = null } = {}) {
  const t = String(titre || '').replace(/\s+/g, ' ').trim(), d = String(detail || '');
  // Panneau fluide (07/12) : une demande se règle d'un geste. « ok next » n'est jamais demandé à l’utilisateur ; une phrase à
  // écrire va dans le champ « phrase » (bouton « Copier » : l’utilisateur l'envoie lui-même), pas dans le texte.
  const ph = phrase ? String(phrase).trim() : phraseCitee(`${t}\n${d}`);
  if (ph && RE_OK_NEXT.test(ph)) return "« ok next » ne se demande pas à l’utilisateur : un lot vert passe par l'intégration groupée. Note-le au fil qui tient next (ecrire_a_un_fil) ou ne fais rien.";
  if (!phrase && ph && ['geste', 'accord'].includes(type)) return `phrase à écrire (« ${ph.slice(0, 60)} ») : mets-la dans le champ phrase (texte exact) ; la carte aura un bouton « Copier » qui la met dans la saisie du fil ; c'est l’utilisateur qui l'envoie.`;
  const { reste } = premierMot(t);
  const question = /\?/.test(t) || /\?/.test(d);
  // Gabarit non rempli (fiche fdb4a7, 1/12) : « tp<n> », « <chemin> », « <ton-fichier> », « XXX », « {nom} » dans la commande ou
  // le titre. L'agent doit d'abord trouver la vraie valeur ; jamais à l’utilisateur de deviner.
  const gab = `${t} ${commande || ''}`.match(/<[a-zà-ÿ_-]{1,30}>|\{\{\s*[a-z_]+\s*\}\}|\bX{3,}\b|\b(?:A_REMPLIR|TODO|REMPLACER)\b/);
  if (gab) return `gabarit non rempli (« ${gab[0]} ») : trouve d'abord la vraie valeur (Read, lire_fil…) et dépose la demande complète, prête à lancer ; l’utilisateur n'a rien à deviner.`;
  const AIDE = "« En attente de toi » ne reçoit que ce que l’utilisateur peut faire ou trancher. Une conclusion, un constat ou un compte rendu va dans ta réponse (ou dans un fichier du projet), pas ici.";
  if (t.split(' ').length < 2) return `titre trop court : une phrase lisible qui dit ce que l’utilisateur doit faire ou décider. ${AIDE}`;
  if (RE_CONSTAT.test(reste) || RE_CONSTAT.test(t)) return `titre de constat (« ${t.slice(0, 80)} ») : ce n'est pas une demande. ${AIDE} Si tu as besoin de lui, reformule : une action (« Relancer… », « Installer… ») ou une question terminée par « ? ».`;
  if (type === 'question') {
    if (!question && !/\b(r[ée]ponds|indique|donne|pr[ée]cise|choisis|dis[- ]moi|confirme|exemple|format attendu|options?\s*:|oui ou non|oui\s*\/\s*non)\b/i.test(`${t} ${d}`))
      return `question sans question claire : écris la question exacte, terminée par « ? » (titre ou détail), et, si c'est un choix, les réponses possibles (« A ou B », « oui / non », options numérotées). ${AIDE}`;
    return null;
  }
  if (type === 'accord') {
    if (!question && !estAction(t) && !/\b(accord|valide[rz]?|autorise[rz]?|accepte[rz]?|choisi[rs]?|d[ée]cide[rz]?|ok pour|feu vert)\b/i.test(`${t} ${d}`))
      return `accord sans décision : dis ce que l’utilisateur doit accepter ou choisir (« Passer le projet X en Écriture ? », « Valider … »), avec les options s'il y en a. ${AIDE}`;
    return null;
  }
  if (type === 'relecture') {
    if (!lien && !estAction(t) && !/(https?:\/\/|[\/\\][\w .-]+\.\w{1,5}\b|\.(md|pdf|docx?|odt|txt|ya?ml)\b)/i.test(`${t} ${d}`))
      return `relecture sans document : donne le document à relire (lien, ou chemin du fichier) et ce qu'il doit y regarder. ${AIDE}`;
    return null;
  }
  // geste
  if (!commande && !lien && !verification && !estAction(t) && !question)
    return `geste sans action : le titre doit dire ce que l’utilisateur doit faire (verbe d'action : « Installer… », « Relancer… », « Exporter… »), ou donner une commande, un lien ou une condition de vérification. ${AIDE}`;
  return null;
}

// Commande qui installe ou associe l'exécuteur PC lui-même (l'appli de bureau Jacquard) : elle ne peut pas passer par ce
// même exécuteur (sans PC associé, rien ne la lancerait). Toujours « à taper toi-même ».
const INSTALLE_EXECUTEUR = /(?:jacquard|jacquard)[ _-]?setup[^\\/]*\.exe|jacquard-dictee-code[\\/]+dist|\b(?:jacquard|jacquard)[^\\/\s'"]*\.(exe|msi|appx|msix)\b/i;
export const installeExecuteur = det => !!det?.commande && (det.ou === 'pc' || det.ou === 'manuel') && (!!det.verification?.appli_bureau || INSTALLE_EXECUTEUR.test(String(det.commande)));
/** Mode réel d'exécution d'un élément : où sa commande peut tourner maintenant, ou « manuel » (à taper soi-même). */
export const ouEffectif = det => !det?.commande ? null : installeExecuteur(det) ? 'manuel' : det.ou;

/**
 * disponibilite(ou) → { ok, raison } : l'exécuteur ciblé est-il joignable maintenant ? (PC associé et en ligne, bac…)
 * Sans réponse : disponible (le chemin normal décide).
 */
export function createAttente({ db, runner, notifier = () => {}, titreFil = () => 'Jacquard', lienFil = () => '/', lancer = null, sonde = {}, reglages = () => ({}), dataDir = null, disponibilite = () => ({ ok: true }), auto = () => true, absence = null }) {
  const R = db.raw;
  const maintenant = () => new Date().toISOString();
  const relancer = () => process.env.JACQUARD_ACCORDS_RELANCER !== '0' && reglages()?.relancer !== false;
  const lire = id => { const d = R.prepare(`SELECT * FROM demandes WHERE id = ?`).get(Number(id)); if (d) d.detailJ = d.detail ? JSON.parse(d.detail) : {}; return d; };
  const estAttente = d => !!d && !!(d.detailJ || (d.detail ? JSON.parse(d.detail) : {}))?.attente;
  const enCours = new Set(); // éléments dont la commande tourne (un seul « Exécuter » à la fois par élément)

  function ligne(th, texte, attente) {
    const t = th && db.getThread(th); if (!t) return null;
    const m = db.addMessage({ thread_id: t.id, role: 'evenement', author: 'jacquard', content: texte, meta: { attente } });
    runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: m });
    return m;
  }
  // Information pour l'agent d'origine : glissée dans son tour s'il travaille ; sinon notée dans le fil (relance seulement
  // pour une réponse à une question, qu'il attend pour continuer).
  function prevenir(d, texte, { relance = false } = {}) {
    const t = d.thread_id && db.getThread(d.thread_id); if (!t) return;
    if (runner.running.has(t.id)) { runner.enqueue(t, texte, 'auto', 'jacquard'); return; } // auteur : Jacquard, pas l’utilisateur (essai TP4)
    if (relance && relancer()) { runner.runTurn({ thread: t, sel: 'auto', author: 'jacquard', text: texte }).catch(e => runner.emit({ type: 'error', thread_id: t.id, error: e.message })); return; }
    const m = db.addMessage({ thread_id: t.id, role: 'user', author: 'jacquard', content: texte });
    runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: m });
  }
  const fermer = (d, statut, reponse, appareil = null) => {
    const r = R.prepare(`UPDATE demandes SET statut = ?, reponse = ?, repondu_le = ?, par_appareil = COALESCE(?, par_appareil) WHERE id = ? AND statut = 'ouverte'`).run(statut, String(reponse).slice(0, 2000), maintenant(), appareil, d.id);
    if (r.changes) runner.emit({ type: 'demande', cle: d.cle, statut, id: d.id, thread_id: d.thread_id, project_id: d.project_id });
    return r.changes > 0;
  };

  /**
   * Dépose un élément. spec : { proprio, from, th, type, titre, detail, commande, ou, dossier, lien, verification, cle }
   * Le fil et le projet d'origine viennent du serveur (from, th), jamais de l'agent. Rend { id, numero, deja, texte } ou { error }.
   */
  function deposer(spec) {
    const { proprio = 'proprio', from = null, th = null } = spec;
    const type = String(spec.type || 'geste');
    if (!TYPES_ATTENTE.includes(type)) return { error: `type : ${TYPES_ATTENTE.join(', ')}` };
    const titre = String(spec.titre || '').replace(/\s+/g, ' ').trim();
    if (titre.length < 4) return { error: 'titre : une phrase courte et lisible (ce que l’utilisateur doit faire)' };
    // Fiche 11 : mode absent — aucune carte question n'est envoyée ni notifiée ; seuls les accords écrits sont mis de côté pour son retour.
    const estAbsent = !spec.interne && !!absence?.estAbsent?.(proprio);
    if (estAbsent && type === 'question' && !actionExigeAccordEcrit({ type: 'question', titre, detail: spec.detail })) {
      return { sans_carte: true, absent: true, numero: null, texte: `L’utilisateur est absent : aucune carte question n'est envoyée ni notifiée. Tranche l'option la plus logique et réversible et dis-le simplement dans le fil ; seules les actions qui exigent son accord écrit (envoi, suppression, argent, noyau, mise en service) sont mises de côté pour son retour.` };
    }
    // Demande mal formée (#52) : jamais déposée ; l'agent reçoit l'erreur et reformule. Les dépôts du serveur (interne: true)
    // ont des titres construits par le code : non contrôlés ici.
    const phrase = spec.phrase ? String(spec.phrase).replace(/\s+/g, ' ').trim().slice(0, 200) : null;
    if (phrase && !th) return { error: "phrase : il faut un fil (la phrase est envoyée dans le fil qui la demande)" };
    if (!spec.interne) { const e = validerDemande({ type, titre, detail: spec.detail, commande: spec.commande, lien: spec.lien, verification: spec.verification, phrase }); if (e) return { error: e, mal_formee: true }; }
    const commande = spec.commande ? String(spec.commande).trim().slice(0, 4000) : null;
    const ou = commande ? String(spec.ou || '') : null;
    if (commande && !OU_EXECUTION.includes(ou)) return { error: `ou : où la commande s'exécute (${OU_EXECUTION.join(', ')})` };
    // NAS d'abord (fiche ca96eb, 1/12) : ce que le conteneur de Jacquard peut faire, l'agent le fait lui-même (Bash dans son fil).
    if (!spec.interne) { const e = refusNasDabord(commande, ou); if (e) return { error: e, mal_formee: true }; }
    const v = verifierCondition(spec.verification); if (v.error) return { error: v.error };
    let lien = null;
    if (spec.lien) { const s = String(spec.lien).trim(); if (/^(https?:\/\/|\/#\/|#\/)/.test(s) || /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(s)) lien = s.slice(0, 500); else return { error: 'lien : adresse web (https://…), page de Jacquard (#/…) ou chemin de fichier' }; }
    // Dédoublonnage : même type, même titre (à la casse et aux accents près), même commande → l'élément déjà ouvert,
    // quel que soit le fil qui le redemande.
    const emp = empreinte('attente', { type, titre: norm(titre), commande: norm(commande), ou });
    const deja = R.prepare(`SELECT id, titre FROM demandes WHERE statut = 'ouverte' AND (owner = ? OR owner IS NULL) AND detail LIKE ? ORDER BY id LIMIT 1`).get(proprio, `%"empreinte":"${emp}"%`);
    if (deja) return { id: deja.id, numero: `Q${deja.id}`, deja: true, texte: `Déjà dans « En attente de toi » (Q${deja.id}) : « ${deja.titre} ». Pas de doublon : n'en parle pas plus dans ta réponse.` };
    const detail = { attente: 1, detail: spec.detail ? String(spec.detail).slice(0, 4000) : null, commande, ou, dossier: commande && spec.dossier ? String(spec.dossier).slice(0, 400) : null, lien, verification: v.verification, empreinte: emp, ...(phrase ? { phrase } : {}) };
    const cle = spec.cle || `attente:${randomBytes(6).toString('hex')}`;
    const priorite = type === 'question' || type === 'accord' ? 'haute' : 'normale';
    const ins = R.prepare(`INSERT OR IGNORE INTO demandes(cle, type, owner, project_id, thread_id, priorite, titre, detail, cree_le, vivante) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
      .run(cle, type, proprio, from, th, priorite, titre.slice(0, 300), JSON.stringify(detail), maintenant());
    if (!ins.changes) { const d = R.prepare(`SELECT id, titre FROM demandes WHERE cle = ?`).get(cle); return { id: d.id, numero: `Q${d.id}`, deja: true, texte: `Déjà déposé (Q${d.id}).` }; }
    const id = Number(ins.lastInsertRowid);
    const quoi = { geste: 'À faire', question: 'Question', relecture: 'À relire', accord: 'Accord' }[type];
    ligne(th, `${quoi} pour l’utilisateur : ${titre.slice(0, 200)} → En attente de toi (Q${id})`, { id, statut: 'ouverte' });
    runner.emit({ type: 'demande', cle, statut: 'ouverte', id, thread_id: th, project_id: from, titre: titre.slice(0, 300), nouvelle: true, attente: type });
    runner.logActivity({ project_id: from, thread_id: th, agent: 'jacquard', texte: `${quoi} pour l’utilisateur (Q${id}) : ${titre}`, niveau: 'info' });
    const misDeCote = estAbsent && actionExigeAccordEcrit({ type, titre, detail: spec.detail });
    if (misDeCote) {
      try { absence.mettreDeCote(proprio, { demande_id: id, cle, type, titre, thread_id: th, project_id: from }); } catch {}
    }
    // silencieux (dépôts groupés du serveur, ou mode absent) : pas de notification par élément.
    if (!spec.silencieux && !estAbsent) try { notifier(proprio, { type: 'attente', titre: `Pour toi · ${titreFil(th)}`, corps: `${quoi} Q${id} : ${titre}`, url: `/#/attente/${id}`, tag: `q-${id}`, thread_id: th, demande: id, refusable: false }); } catch {}
    const v2 = decrireCondition(v.verification);
    if (misDeCote) {
      return { id, numero: `Q${id}`, deja: false, mis_de_cote: true, texte: `L’utilisateur est absent : Q${id} (« ${titre} ») est mise de côté sans notification et lui sera présentée à son retour.` };
    }
    return { id, numero: `Q${id}`, deja: false, texte: `Déposé dans « En attente de toi » (Q${id}) : « ${titre} ».${v2 ? ` Il se cochera tout seul quand ${v2}.` : ''} Ne le répète pas en détail dans ta réponse : une ligne suffit (« Q${id} t'attend »). Si tu constates plus tard que c'est fait, appelle fait_pour_utilisateur avec Q${id}.` };
  }

  const dejaTraite = d => ({ code: 409, error: messageDejaRepondu({ option_choisie: d?.reponse, repondu_le: d?.repondu_le }), deja_repondu: true, statut: d?.statut, reponse: d?.reponse || null, option_choisie: libelleOptionChoisie({ reponse: d?.reponse }), repondu_le: d?.repondu_le || null });
  // Sortie d'une commande exécutée depuis « En attente de toi » (07/12 soir, Q255 : l'agent n'avait reçu que « terminé,
  // code 0 », sans la liste des branches, et s'était arrêté). Coupée proprement au milieu si elle est longue.
  const extraitSortie = (x, max = 6000) => {
    if (x == null) return '';
    const t = (typeof x === 'string' ? x : JSON.stringify(x)).replace(/\r\n/g, '\n').trim();
    if (!t) return '';
    return t.length <= max ? t : `${t.slice(0, Math.round(max * 0.4))}\n… (${t.length - max} caractères coupés) …\n${t.slice(-Math.round(max * 0.6))}`;
  };
  // Dernière exécution gardée dans l'élément (07/12 soir, Q257 : seul l'extrait « erreurs: [ » restait) : état, raison
  // complète et sortie (coupée au milieu au-delà de 12 000 caractères), montrées sur la carte et relues par l'agent.
  function noterExecution(id, r, par) {
    try {
      const d = lire(id); if (!d) return;
      const nd = { ...d.detailJ, derniere_execution: { le: maintenant(), par: par || null, etat: r?.etat || 'echec', info: String(r?.info || '').slice(0, 2000), sortie: extraitSortie(r?.sortie, 12000) || null } };
      R.prepare(`UPDATE demandes SET detail = ? WHERE id = ?`).run(JSON.stringify(nd), d.id);
    } catch (e) { console.error('attente, dernière exécution', e.message); }
  }
  function cocher(id, { par = 'main', info = '', appareil = null, sortie = null } = {}) {
    const d = lire(id);
    if (!d || !estAttente(d)) return { code: 404, error: 'élément introuvable' };
    if (d.statut !== 'ouverte') return dejaTraite(d);
    const quoi = { jacquard: `fait par Jacquard (commande permise par le garde${info ? ` : ${info}` : ''})`, main: 'fait (coché par l’utilisateur)', auto: `fait (vérifié : ${info || decrireCondition(d.detailJ.verification) || 'condition remplie'})`, agent: `fait (signalé par l’agent${info ? ` : ${info}` : ''})`, execution: `fait (commande exécutée${info ? ` : ${info}` : ''})` }[par] || 'fait';
    if (!fermer(d, 'faite', quoi, appareil)) return dejaTraite(lire(id));
    ligne(d.thread_id, `Fait : ${d.titre} (Q${d.id})`, { id: d.id, statut: 'faite' });
    const so = extraitSortie(sortie);
    if (par !== 'agent') prevenir(d, `[Q${d.id} faite] « ${d.titre} » : ${quoi}.${so ? `\nSortie de la commande :\n${so}` : ''}\nSi la suite de ton travail en dépendait, tu peux continuer.`, { relance: !!so });
    runner.logActivity({ project_id: d.project_id, thread_id: d.thread_id, agent: 'jacquard', texte: `Q${d.id} ${quoi} : ${d.titre}` });
    return { code: 200, ok: true, statut: 'faite' };
  }
  function ecarter(id, { appareil = null, raison = null } = {}) {
    const d = lire(id);
    if (!d || !estAttente(d)) return { code: 404, error: 'élément introuvable' };
    if (!fermer(d, 'ecartee', raison ? `plus besoin (${raison})` : 'plus besoin (écarté par l’utilisateur)', appareil)) return dejaTraite(lire(id));
    if (raison) { ligne(d.thread_id, `Plus besoin : ${d.titre} (Q${d.id}) — ${raison}`, { id: d.id, statut: 'ecartee' }); runner.logActivity({ project_id: d.project_id, thread_id: d.thread_id, agent: 'jacquard', texte: `Q${d.id} fermée automatiquement : ${raison}` }); return { code: 200, ok: true, statut: 'ecartee' }; }
    ligne(d.thread_id, `Plus besoin : ${d.titre} (Q${d.id})`, { id: d.id, statut: 'ecartee' });
    prevenir(d, `[Q${d.id} écartée par l’utilisateur] « ${d.titre} » : il n'en a plus besoin. Ne la redemande pas.`);
    return { code: 200, ok: true, statut: 'ecartee' };
  }
  /** Réponse de l’utilisateur à une question : elle part dans le fil d'origine, qui reprend. */
  function repondre(id, texte, { appareil = null } = {}) {
    const d = lire(id);
    if (!d || !estAttente(d)) return { code: 404, error: 'élément introuvable' };
    const t = String(texte || '').trim(); if (!t) return { code: 400, error: 'réponse vide' };
    if (!fermer(d, 'faite', `répondu : ${t}`, appareil)) return dejaTraite(lire(id));
    ligne(d.thread_id, `Réponse de l’utilisateur à Q${d.id} : ${t.slice(0, 200)}`, { id: d.id, statut: 'faite' });
    prevenir(d, `[Réponse de l’utilisateur à Q${d.id} « ${d.titre} »]\n${t}`, { relance: true });
    return { code: 200, ok: true, statut: 'faite' };
  }
  /**
   * Phrase exigée (07/12) : la carte la copie dans la saisie du fil ; c'est l’utilisateur qui l'envoie (Entrée). Quand SON message
   * dans ce fil est exactement la phrase (casse et espaces près), l'élément se ferme : le message lui-même prévient l'agent.
   */
  const normePhrase = t => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase();
  function phraseRecue(th, texte, { appareil = null } = {}) {
    if (!th || !texte) return [];
    const n = normePhrase(texte), faits = [];
    for (const d of R.prepare(`SELECT id, detail FROM demandes WHERE statut = 'ouverte' AND thread_id = ? AND detail LIKE '%"phrase":%'`).all(th)) {
      let det = {}; try { det = JSON.parse(d.detail || '{}'); } catch { continue; }
      if (det.attente && det.phrase && normePhrase(det.phrase) === n && phraseEnvoyee(d.id, { appareil }).code === 200) faits.push(d.id);
    }
    return faits;
  }
  function phraseEnvoyee(id, { appareil = null } = {}) {
    const d = lire(id);
    if (!d || !estAttente(d)) return { code: 404, error: 'élément introuvable' };
    if (!d.detailJ.phrase) return { code: 400, error: 'pas de phrase pour cet élément' };
    if (!fermer(d, 'faite', `phrase envoyée par l’utilisateur : « ${d.detailJ.phrase} »`, appareil)) return { code: 409, error: 'déjà traité' };
    ligne(d.thread_id, `Fait : ${d.titre} (Q${d.id}) — phrase envoyée`, { id: d.id, statut: 'faite' });
    return { code: 200, ok: true, statut: 'faite' };
  }
  /** Carte Valider / Refuser (accord ou question) : même chemin que repondre(), avec une réponse nette pour l'agent. */
  function trancher(id, accord, { appareil = null } = {}) {
    const d = lire(id);
    if (!d || !estAttente(d)) return { code: 404, error: 'élément introuvable' };
    return repondre(id, accord ? 'Oui : l’utilisateur valide (accord donné).' : 'Non : l’utilisateur refuse. Ne le fais pas et ne le redemande pas tel quel.', { appareil });
  }
  /**
   * Un agent ferme un élément : « fait » (constaté) ou « plus_besoin » (plus d'actualité). Règle du 26/11 (demande de
   * L’utilisateur) : un fil du même compte peut fermer n'importe quel élément, y compris déposé par un autre fil, à condition
   * de donner la raison (ce qu'il a vérifié). Le fil d'origine peut toujours cocher « fait » sans raison.
   * Trace dans l'historique de la liste (réponse : qui a fermé, pourquoi ; date) ; le fil d'origine est prévenu.
   */
  function fermerParAgent(id, { th = null, proprio = 'proprio', etat = 'fait', raison = '', qui = '' } = {}) {
    const d = lire(String(id ?? '').replace(/^Q/i, ''));
    if (!d || !estAttente(d) || (d.owner && d.owner !== proprio)) return { code: 404, error: 'élément introuvable (numéro Qn d’un élément de « En attente de toi »)' };
    if (d.statut !== 'ouverte') return { code: 409, error: 'déjà traité', statut: d.statut };
    if (!['fait', 'plus_besoin'].includes(etat)) return { code: 400, error: "etat : 'fait' ou 'plus_besoin'" };
    const pourquoi = String(raison || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    const duFil = !!th && d.thread_id === th;
    if ((!duFil || etat === 'plus_besoin') && pourquoi.length < 8) return { code: 400, error: 'raison : dis en une phrase ce que tu as vérifié (obligatoire pour fermer un élément déposé par un autre fil, ou pour « plus besoin »)' };
    const par = duFil ? 'l’agent qui l’a déposé' : `Jacquard${qui ? ` (fil « ${String(qui).slice(0, 80)} »)` : ''}`;
    if (etat === 'fait') {
      if (duFil) return cocher(d.id, { par: 'agent', info: pourquoi });
      const quoi = `fait (fermé par ${par} : ${pourquoi})`;
      if (!fermer(d, 'faite', quoi)) return { code: 409, error: 'déjà traité' };
      ligne(d.thread_id, `Fait : ${d.titre} (Q${d.id}), fermé par ${par}`, { id: d.id, statut: 'faite' });
      prevenir(d, `[Q${d.id} fermée par un autre fil] « ${d.titre} » : ${quoi}. Si la suite de ton travail en dépendait, tu peux continuer.`);
      runner.logActivity({ project_id: d.project_id, thread_id: th, agent: 'jacquard', texte: `Q${d.id} ${quoi} : ${d.titre}` });
      return { code: 200, ok: true, statut: 'faite' };
    }
    const quoi = `plus besoin (fermé par ${par} : ${pourquoi})`;
    if (!fermer(d, 'ecartee', quoi)) return { code: 409, error: 'déjà traité' };
    ligne(d.thread_id, `Plus besoin : ${d.titre} (Q${d.id}), fermé par ${par}`, { id: d.id, statut: 'ecartee' });
    if (!duFil) prevenir(d, `[Q${d.id} fermée par un autre fil : plus besoin] « ${d.titre} » : ${pourquoi}. Ne la redemande pas sans raison nouvelle.`);
    runner.logActivity({ project_id: d.project_id, thread_id: th, agent: 'jacquard', texte: `Q${d.id} ${quoi} : ${d.titre}` });
    return { code: 200, ok: true, statut: 'ecartee' };
  }
  /**
   * #103 : l'agent corrige SA carte encore ouverte, devenue fausse (titre, détail, commande) : remplacée sur place, même
   * numéro, trace dans son fil. Jamais la carte d'un autre fil (celle-là se ferme avec une raison, ou on écrit à son fil).
   */
  function corrigerParAgent(id, { th = null, proprio = 'proprio', titre, detail, commande, ou, raison = '' } = {}) {
    const d = lire(String(id ?? '').replace(/^Q/i, ''));
    if (!d || !estAttente(d) || (d.owner && d.owner !== proprio)) return { code: 404, error: 'élément introuvable (numéro Qn d’un élément de « En attente de toi »)' };
    if (!th || d.thread_id !== th) return { code: 403, error: `Q${d.id} n’a pas été déposé par ton fil : tu ne peux corriger que tes propres cartes. Ferme-la avec une raison (etat plus_besoin) ou écris à son fil.` };
    if (d.statut !== 'ouverte') return { code: 409, error: 'déjà traité', statut: d.statut };
    if (enCours.has(d.id)) return { code: 409, error: 'sa commande tourne en ce moment : attends la fin' };
    const pourquoi = String(raison || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (pourquoi.length < 8) return { code: 400, error: 'raison : dis en une phrase ce qui était faux' };
    const det = { ...d.detailJ };
    const nt = titre != null && String(titre).trim() ? String(titre).replace(/\s+/g, ' ').trim() : d.titre;
    if (detail != null) det.detail = String(detail).slice(0, 4000) || null;
    if (commande !== undefined) { det.commande = commande ? String(commande).trim().slice(0, 4000) : null; if (!det.commande) { det.ou = null; det.dossier = null; } }
    if (ou !== undefined && det.commande) { if (!OU_EXECUTION.includes(String(ou))) return { code: 400, error: `ou : ${OU_EXECUTION.join(', ')}` }; det.ou = String(ou); }
    if (det.commande && !OU_EXECUTION.includes(String(det.ou))) return { code: 400, error: `ou : où la commande s'exécute (${OU_EXECUTION.join(', ')})` };
    const e = validerDemande({ type: d.type, titre: nt, detail: det.detail, commande: det.commande, lien: det.lien, verification: det.verification });
    if (e) return { code: 400, error: e };
    det.empreinte = empreinte('attente', { type: d.type, titre: norm(nt), commande: norm(det.commande), ou: det.commande ? det.ou : null });
    det.corrections = [...(Array.isArray(det.corrections) ? det.corrections : []), { le: maintenant(), raison: pourquoi, avant: d.titre.slice(0, 200) }].slice(-5);
    const r = R.prepare(`UPDATE demandes SET titre = ?, detail = ? WHERE id = ? AND statut = 'ouverte'`).run(nt.slice(0, 300), JSON.stringify(det), d.id);
    if (!r.changes) return { code: 409, error: 'déjà traité' };
    ligne(d.thread_id, `Corrigé par l’agent : Q${d.id} « ${nt.slice(0, 160)} » (${pourquoi})`, { id: d.id, statut: 'ouverte' });
    runner.emit({ type: 'demande', cle: d.cle, statut: 'ouverte', id: d.id, thread_id: d.thread_id, project_id: d.project_id, titre: nt.slice(0, 300), corrigee: true, attente: d.type });
    runner.logActivity({ project_id: d.project_id, thread_id: th, agent: 'jacquard', texte: `Q${d.id} corrigée par l’agent : ${pourquoi}` });
    return { code: 200, ok: true, statut: 'ouverte', corrigee: true, numero: `Q${d.id}` };
  }
  /** Compatibilité : l'agent déclare la chose faite. */
  const faitParAgent = (id, th, info = '', proprio = 'proprio') => fermerParAgent(id, { th, proprio, etat: 'fait', raison: info });

  /**
   * Bouton « Exécuter » : la commande passe par le chemin normal (lancer, fourni par le serveur : garde, file d'accords si
   * besoin). Rend tout de suite ; l'élément se coche tout seul si la commande réussit.
   * lancer(d, appareil) → { etat: 'fait' | 'echec' | 'accord', info, demande? }
   */
  function executer(id, { appareil = null } = {}) {
    const d = lire(id);
    if (!d || !estAttente(d)) return { code: 404, error: 'élément introuvable' };
    if (d.statut !== 'ouverte') return { code: 409, error: 'déjà traité', statut: d.statut };
    if (!d.detailJ.commande) return { code: 400, error: 'pas de commande à exécuter' };
    if (ouEffectif(d.detailJ) === 'manuel') return { code: 400, error: installeExecuteur(d.detailJ) ? 'cette commande installe l’appli Jacquard du PC : copie-la et lance-la toi-même' : 'commande à taper toi-même (pas d’exécution par Jacquard)' };
    if (!lancer) return { code: 501, error: 'exécution indisponible' };
    if (enCours.has(d.id)) return { code: 409, error: 'déjà en cours d’exécution' };
    // Exécuteur absent (aucun PC associé, PC éteint…) : erreur propre, rien n'est créé ni noté dans le fil.
    const dispo = disponibilite(d.detailJ.ou) || { ok: true };
    if (!dispo.ok) return { code: 409, error: `${dispo.raison || 'exécuteur indisponible'} : copie la commande et lance-la toi-même`, indisponible: true };
    const lie = R.prepare(`SELECT id FROM demandes WHERE statut IN ('ouverte', 'en_cours', 'validee') AND detail LIKE ?`).get(`%"attente_id":${d.id}%`);
    if (lie) return { code: 409, error: `déjà dans la file d’accords (Q${lie.id})`, demande: lie.id };
    enCours.add(d.id);
    runner.emit({ type: 'demande', cle: d.cle, statut: 'ouverte', id: d.id, project_id: d.project_id, thread_id: d.thread_id, execution: 'en_cours' });
    return new Promise(fin => {
      Promise.resolve().then(() => lancer(d, appareil)).catch(e => ({ etat: 'echec', info: e.message })).then(r => {
        enCours.delete(d.id);
        noterExecution(d.id, r, appareil || 'L’utilisateur');
        const info = String(r?.info || '').slice(0, 300);
        if (r?.etat === 'fait') cocher(d.id, { par: 'execution', info, appareil, sortie: r?.sortie });
        else if (r?.etat === 'accord') ligne(d.thread_id, `Exécution de Q${d.id} : le garde demande ton accord → Q${r.demande}`, { id: d.id, statut: 'ouverte' });
        else { ligne(d.thread_id, `Échec de l’exécution de Q${d.id} : ${info}`, { id: d.id, statut: 'ouverte' }); { const so = extraitSortie(r?.sortie); if (so) prevenir(d, `[Q${d.id} : l'exécution a échoué] « ${d.titre} » : ${info}\nSortie de la commande :\n${so}`); } runner.emit({ type: 'demande', cle: d.cle, statut: 'ouverte', id: d.id, project_id: d.project_id, thread_id: d.thread_id, execution: 'echec', info }); }
        fin({ code: 200, ok: r?.etat !== 'echec', etat: r?.etat || 'echec', info, demande: r?.demande || null, sortie: r?.sortie });
      });
    });
  }
  /** Une commande partie dans la file d'accords (garde) a fini : si elle a réussi, l'élément se coche. */
  function apresAccord(attenteId, ok, info) {
    if (!attenteId) return;
    if (ok) cocher(attenteId, { par: 'execution', info });
    else { const d = lire(attenteId); if (d) ligne(d.thread_id, `Échec de l’exécution de Q${d.id} : ${info}`, { id: d.id, statut: d.statut }); }
  }
  const executionEnCours = id => enCours.has(Number(id));
  /** Pour l'affichage : { ou (effectif), executable, indispo (raison) } d'un élément (détail déjà lu). */
  function modeExecution(det) {
    const ou = ouEffectif(det);
    if (!ou) return { ou: null, executable: false, indispo: null };
    if (ou === 'manuel') return { ou, executable: false, indispo: null, installe: installeExecuteur(det) };
    const dispo = disponibilite(ou) || { ok: true };
    return { ou, executable: !!dispo.ok && !!lancer, indispo: dispo.ok ? null : (dispo.raison || 'exécuteur indisponible') };
  }

  // ---------- Jacquard traite lui-même ce qu'il peut (passage régulier sur la liste) ----------
  // Seuls les gestes avec une commande sur le NAS ou dans le bac, que le garde permet TELS QUELS (mode « demander », le
  // plus strict) : lancés par le même chemin que le bouton Exécuter, puis cochés « fait par Jacquard ». Tout le reste est
  // laissé à l’utilisateur sans rien déposer : question, relecture, téléphone, commande à taper soi-même ou sur le PC, accord
  // demandé par le garde, suppression, refus. Un élément laissé n'est pas retenté tant que sa commande ne change pas.
  let enAuto = false;
  async function traiterAuto({ force = false } = {}) {
    const bilan = { faits: [], laisses: [] };
    if ((!force && !auto()) || enAuto || !lancer) return bilan;
    enAuto = true;
    try {
      const l = R.prepare(`SELECT * FROM demandes WHERE statut = 'ouverte' AND type = 'geste' AND detail LIKE '%"attente":1%' ORDER BY id LIMIT 50`).all();
      for (const d of l) {
        d.detailJ = JSON.parse(d.detail || '{}');
        const det = d.detailJ, ou = ouEffectif(det);
        if (!det.commande || !['nas', 'bac'].includes(ou) || enCours.has(d.id)) continue;
        if (det.auto_essai?.empreinte === det.empreinte) continue; // déjà examiné, rien n'a changé
        const lie = R.prepare(`SELECT id FROM demandes WHERE statut IN ('ouverte', 'en_cours', 'validee') AND detail LIKE ?`).get(`%"attente_id":${d.id}%`);
        if (lie) continue;
        const dispo = disponibilite(ou) || { ok: true }; if (!dispo.ok) continue;
        enCours.add(d.id);
        let r;
        try { r = await lancer(d, 'Jacquard (automatique)', { auto: true }); } catch (e) { r = { etat: 'echec', info: e.message }; }
        finally { enCours.delete(d.id); }
        const info = String(r?.info || '').slice(0, 300);
        if (r?.etat === 'fait' && cocher(d.id, { par: 'jacquard', info, appareil: 'Jacquard (automatique)' }).ok) { bilan.faits.push({ id: d.id, titre: d.titre }); continue; }
        // Laissé (ou échec) : noté une fois dans l'élément, pour ne pas retenter la même commande à chaque passage.
        const nd = { ...det, auto_essai: { le: maintenant(), etat: r?.etat === 'fait' ? 'laisse' : (r?.etat || 'echec'), info, empreinte: det.empreinte },
          ...(r?.etat === 'echec' ? { derniere_execution: { le: maintenant(), par: 'Jacquard (automatique)', etat: 'echec', info: String(r?.info || '').slice(0, 2000), sortie: extraitSortie(r?.sortie, 12000) || null } } : {}) };
        delete nd.detailJ;
        R.prepare(`UPDATE demandes SET detail = ? WHERE id = ? AND statut = 'ouverte'`).run(JSON.stringify(nd), d.id);
        bilan.laisses.push({ id: d.id, titre: d.titre, raison: info || r?.etat });
      }
    } catch (e) { console.error('attente, traitement automatique', e.message); }
    finally { enAuto = false; }
    if (bilan.faits.length) runner.logActivity({ project_id: 'jacquard', agent: 'jacquard', texte: `« En attente de toi » : ${bilan.faits.length} élément(s) fait(s) par Jacquard (${bilan.faits.map(x => 'Q' + x.id).join(', ')})` });
    return bilan;
  }
  const minuterieAuto = setInterval(() => { traiterAuto(); }, Number(process.env.JACQUARD_ATTENTE_AUTO_MS) || 10 * 60e3); minuterieAuto.unref?.();

  // ---------- Coche automatique : vérification légère des conditions ----------
  async function condition(v, owner) {
    if (v.fichier) return existsSync(v.fichier);
    if (v.appli_bureau) return !!sonde.appliBureau?.();
    if (v.abonnement_push) return (sonde.abonnementsPush?.(owner) || 0) > 0;
    if (v.commit) return !!sonde.commitDans?.(v.commit.hash, v.commit.branche);
    if (v.url) { try { const r = await fetch(v.url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(4000) }); return r.status > 0 && r.status < 400; } catch { return false; } }
    return false;
  }
  let enVerif = false;
  async function verifier() {
    if (enVerif) return 0; enVerif = true;
    let n = 0;
    try {
      const l = R.prepare(`SELECT * FROM demandes WHERE statut = 'ouverte' AND detail LIKE '%"attente":1%' AND detail LIKE '%"verification":{%' ORDER BY id LIMIT 50`).all();
      for (const d of l) {
        const v = JSON.parse(d.detail || '{}').verification; if (!v) continue;
        if (await condition(v, d.owner)) { if (cocher(d.id, { par: 'auto' }).ok) n++; }
      }
    } catch (e) { console.error('attente', e.message); }
    finally { enVerif = false; }
    return n;
  }
  const minuterie = setInterval(() => { verifier(); }, Number(process.env.JACQUARD_ATTENTE_VERIF_MS) || 60000); minuterie.unref?.();
  setTimeout(() => verifier(), 3000).unref?.();

  // ---------- Import ponctuel (pré-remplissage) ----------
  // data/attente-a-importer.json (liste d'éléments, chacun avec une clé stable) : importé au démarrage, sans doublon
  // (clé + empreinte), puis renommé en .importe.json. Rien n'est importé s'il n'y a pas de fichier.
  function importer() {
    if (!dataDir) return 0;
    const f = `${dataDir}/attente-a-importer.json`; if (!existsSync(f)) return 0;
    let n = 0;
    try {
      const l = JSON.parse(readFileSync(f, 'utf8'));
      for (const x of Array.isArray(l) ? l : []) {
        if (!x?.cle || R.prepare(`SELECT 1 FROM demandes WHERE cle = ?`).get(`import:${x.cle}`)) continue;
        const r = deposer({ ...x, interne: true, cle: `import:${x.cle}`, proprio: x.proprio || 'proprio', from: x.projet || 'jacquard', th: null });
        if (r.error) console.error('attente, import', x.cle, r.error); else if (!r.deja) n++;
      }
      renameSync(f, `${dataDir}/attente-importe-${maintenant().slice(0, 10)}.json`);
    } catch (e) { console.error('attente, import', e.message); }
    return n;
  }
  importer();
  // Anciennes commandes de code laissées à « Exécuter » dans la copie next (patch, commit, fusion) : depuis le 26/11 les fils
  // commitent dans leur chantier et livrent eux-mêmes ; ces éléments n'ont plus lieu d'être (le patch reste dans donnees/).
  try {
    for (const d of R.prepare(`SELECT id, detail FROM demandes WHERE statut = 'ouverte' AND detail LIKE '%"attente":1%'`).all()) {
      let det = {}; try { det = JSON.parse(d.detail || '{}'); } catch {}
      if (det.commande && /\bgit\s+(apply|am|commit|merge)\b/i.test(det.commande) && /[\\/]jacquard-next\b/.test(String(det.dossier || '') + ' ' + det.commande))
        ecarter(d.id, { raison: 'les fils commitent et livrent eux-mêmes depuis le 26/11 (chantiers) ; ce travail est passé par une autre voie, le patch reste dans donnees/ si besoin' });
    }
  } catch (e) { console.error('attente (anciennes commandes de code)', e.message); }

  // Livraison d'un chantier (server/chantiers.mjs) : les commandes de code que CE fil avait laissées à « Exécuter » (patch,
  // commit, fusion dans jacquard-next) n'ont plus lieu d'être : elles se ferment toutes seules, avec la raison.
  const CMD_CODE = /\bgit\s+(apply|am|commit|merge|cherry-pick)\b|\.patch\b/i;
  function fermerCodeLivre(th, raison) {
    if (!th) return 0;
    let n = 0;
    for (const d of R.prepare(`SELECT id, detail FROM demandes WHERE statut = 'ouverte' AND thread_id = ? AND detail LIKE '%"attente":1%'`).all(th)) {
      let det = {}; try { det = JSON.parse(d.detail || '{}'); } catch {}
      if (det.commande && CMD_CODE.test(det.commande) && /jacquard-next|chantier/i.test(`${det.commande} ${det.dossier || ''}`) && ecarter(d.id, { raison }).ok) n++;
    }
    return n;
  }
  /**
   * Lecture seule pour les agents (outil voir_attente) : ce qui attend l’utilisateur, accords du garde compris, avec statut.
   * Ne change rien et ne permet aucune réponse. opts : { proprio, th (fil appelant), fil ('ce_fil' | id | mot du titre),
   * projet (id | mot du nom), type, statut ('ouvertes' | 'traitees' | 'toutes'), limite, nomProjet(id) }.
   */
  function lister({ proprio = 'proprio', th = null, fil = null, projet = null, type = null, statut = 'ouvertes', limite = 30, nomProjet = id => id } = {}) {
    const st = ['ouvertes', 'traitees', 'toutes'].includes(statut) ? statut : 'ouvertes';
    const lim = Math.max(1, Math.min(100, Number(limite) || 30));
    const where = st === 'ouvertes' ? `statut = 'ouverte'` : st === 'traitees' ? `statut != 'ouverte'` : '1';
    const brut = R.prepare(`SELECT * FROM demandes WHERE ${where} AND (owner = ? OR owner IS NULL) ORDER BY (statut = 'ouverte') DESC, id DESC LIMIT 400`).all(proprio);
    const bas = x => String(x ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const filCible = fil == null || fil === '' ? null : fil === 'ce_fil' || fil === 'ce fil' ? (th || '-') : String(fil);
    const ACCORDS = ['permission', 'suppression'];
    const out = [];
    for (const d of brut) {
      const det = d.detail ? (() => { try { return JSON.parse(d.detail); } catch { return {}; } })() : {};
      const famille = det.attente ? 'attente' : (det.differee || ACCORDS.includes(d.type)) ? 'accord_garde' : d.type;
      if (type) {
        const t = bas(type);
        const ok = t === bas(d.type) || (t === 'accord_garde' && famille === 'accord_garde') || (t === 'attente' && famille === 'attente');
        if (!ok) continue;
      }
      const titreF = d.thread_id ? titreFil(d.thread_id) : '';
      if (filCible && d.thread_id !== filCible && !(fil !== 'ce_fil' && fil !== 'ce fil' && titreF && bas(titreF).includes(bas(filCible)))) continue;
      const nomP = d.project_id ? String(nomProjet(d.project_id) || d.project_id) : '';
      if (projet && d.project_id !== projet && !bas(nomP).includes(bas(projet))) continue;
      out.push({
        numero: `Q${d.id}`, type: d.type, famille, statut: d.statut, priorite: d.priorite, titre: d.titre,
        projet: nomP || null, projet_id: d.project_id || null, fil: titreF || null, fil_id: d.thread_id || null, ton_fil: !!th && d.thread_id === th,
        cree_le: d.cree_le, repondu_le: d.repondu_le || null, reponse: d.statut !== 'ouverte' ? (d.reponse ? String(d.reponse).slice(0, 300) : null) : undefined,
        detail: det.attente && det.detail ? String(det.detail).slice(0, 400) : undefined,
        commande: det.attente && det.commande ? String(det.commande).slice(0, 400) : det.differee && det.cible ? String(det.cible).slice(0, 400) : undefined,
        ou: det.attente ? (det.ou || null) : undefined,
        execution: det.attente && enCours.has(d.id) ? 'en_cours' : undefined,
        coche_seul_quand: det.attente ? (decrireCondition(det.verification) || undefined) : undefined,
      });
      if (out.length >= lim) break;
    }
    const ouvertes = out.filter(x => x.statut === 'ouverte').length;
    return { total: out.length, ouvertes, elements: out,
      note: 'Lecture seule : tu ne peux ni valider, ni refuser, ni répondre à la place de l’utilisateur. Pour un élément de ton propre travail devenu inutile ou fait, utilise fait_pour_utilisateur (jamais sur un accord du garde).' };
  }

  // ---------- Ménage automatique (29/11 : « En attente de toi… c'est un enfer ») ----------
  // Comme Claude Code, Codex ou opencode, une demande d'autorisation vit avec la conversation qui l'a posée : quand ce fil
  // n'en a plus besoin, elle se ferme toute seule, avec la raison dans l'historique (jamais supprimée, jamais acceptée).
  //   - fil introuvable ou archivé ;
  //   - tâche du fil finie, annulée, bloquée ou arrêtée ;
  //   - le fil a fait un tour complet APRÈS la demande (l'agent a continué sans elle : elle n'attend plus rien) ;
  //   - plus vieille que peremption_h (24 h par défaut) alors que le fil ne travaille pas.
  // Concerne les accords (garde, différés, type « accord » déposé par un agent). Les gestes, questions et relectures
  // restent (L’utilisateur les efface à la main s'il le veut).
  const ACCORD = (d, det) => !!det.differee || ['permission', 'suppression'].includes(d.type) || (!!det.attente && d.type === 'accord');
  const peremptionH = () => Number(reglages()?.peremption_h) > 0 ? Number(reglages().peremption_h) : 24;
  function raisonPerime(d, det) {
    if (!ACCORD(d, det)) return null;
    if (!det.differee && !det.attente && d.vivante) return null; // ancienne carte encore attendue par l'agent
    const vieux = Date.now() - Date.parse(d.cree_le) > peremptionH() * 3600e3;
    if (!d.thread_id) return vieux ? `plus de ${peremptionH()} h sans réponse, sans fil actif` : null;
    const t = db.getThread(d.thread_id);
    if (!t) return 'le fil n’existe plus';
    if (t.archive) return 'le fil est archivé';
    if (runner.running?.has?.(t.id)) return null; // le fil travaille : elle peut encore servir
    let tk = null; try { tk = R.prepare(`SELECT id, etat FROM tasks WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(t.id); } catch {}
    if (tk && ['fait', 'annule', 'bloque', 'alerte'].includes(tk.etat)) return `la tâche #${tk.id} est ${{ fait: 'finie', annule: 'annulée', bloque: 'bloquée', alerte: 'arrêtée' }[tk.etat]}`;
    let suite = null; try { suite = R.prepare(`SELECT id FROM tours WHERE thread_id = ? AND started_at > ? AND ended_at IS NOT NULL AND etat != 'en_cours' LIMIT 1`).get(t.id, d.cree_le); } catch {}
    if (suite) return 'le fil a continué sans elle (tour suivant terminé)';
    if (vieux) return `plus de ${peremptionH()} h sans réponse, le fil ne travaille plus`;
    return null;
  }
  function perimer() {
    let n = 0;
    for (const d of R.prepare(`SELECT * FROM demandes WHERE statut = 'ouverte' ORDER BY id LIMIT 500`).all()) {
      let det = {}; try { det = JSON.parse(d.detail || '{}'); } catch {}
      // Point 24 (07/12) : carte sans objet (fil remplacé, tâche reprise ailleurs) → fermée seule, une ligne dans le fil ;
      // jamais une carte de phrase (noyau…) ni d'accord pour une action (server/attente-remplacee.mjs).
      let raison = raisonPerime(d, det);
      if (!raison) { try { raison = raisonSansObjet(R, id => db.getThread(id), d, det)?.raison || null; } catch (e) { console.error('attente (sans objet)', e.message); } }
      if (!raison) continue;
      const r = R.prepare(`UPDATE demandes SET statut = 'expiree', reponse = ?, repondu_le = ? WHERE id = ? AND statut = 'ouverte'`).run(`fermée seule : ${raison} (rien n’a été exécuté)`, maintenant(), d.id);
      if (!r.changes) continue;
      n++;
      runner.emit({ type: 'demande', cle: d.cle, statut: 'expiree', id: d.id, thread_id: d.thread_id, project_id: d.project_id });
      ligne(d.thread_id, `Demande fermée seule : ${d.titre} (Q${d.id}) — ${raison}`, { id: d.id, statut: 'expiree' });
    }
    return n;
  }
  const minuteriePeremption = setInterval(() => { try { perimer(); } catch (e) { console.error('attente (péremption)', e.message); } }, Number(process.env.JACQUARD_ATTENTE_PEREMPTION_MS) || 60000); minuteriePeremption.unref?.();
  setTimeout(() => { try { perimer(); } catch (e) { console.error('attente (péremption)', e.message); } }, 2000).unref?.();

  /**
   * « Effacer » (L’utilisateur, une carte ou tout) : n'importe quelle demande ouverte passe en « ecartee », réponse « effacé par
   * L’utilisateur ». Rien n'est exécuté ni accepté : pour un accord, c'est un refus. Jamais de suppression en base.
   * L'agent n'est pas relancé : une ligne dans son fil, et une note s'il travaille encore.
   */
  function effacer(id, { appareil = null } = {}) {
    const d = lire(id); if (!d) return { code: 404, error: 'élément introuvable' };
    if (d.statut !== 'ouverte') return { code: 409, error: 'déjà traité', statut: d.statut };
    const r = R.prepare(`UPDATE demandes SET statut = 'ecartee', reponse = 'effacé par l’utilisateur', repondu_le = ?, par_appareil = COALESCE(?, par_appareil) WHERE id = ? AND statut = 'ouverte'`).run(maintenant(), appareil, d.id);
    if (!r.changes) return { code: 409, error: 'déjà traité' };
    runner.emit({ type: 'demande', cle: d.cle, statut: 'ecartee', id: d.id, thread_id: d.thread_id, project_id: d.project_id });
    ligne(d.thread_id, `Effacé par l’utilisateur : ${d.titre} (Q${d.id})`, { id: d.id, statut: 'ecartee' });
    const t = d.thread_id && db.getThread(d.thread_id);
    if (t && runner.running?.has?.(t.id)) runner.enqueue(t, `[Q${d.id} effacée par l’utilisateur] « ${d.titre} » : il n’en veut pas (rien n’a été fait). Ne la redemande pas ; continue sans.`, 'auto', 'jacquard');
    return { code: 200, ok: true, statut: 'ecartee' };
  }

  // Tâches bloquées ou arrêtées montrées dans « En attente de toi » : seulement les récentes (48 h) et pas effacées. Une
  // tâche effacée réapparaît si elle change (nouvel état, nouvel essai). Elles restent toutes visibles dans Tâches.
  R.exec(`CREATE TABLE IF NOT EXISTS attente_taches_effacees (task_id INTEGER PRIMARY KEY, updated_at TEXT, efface_le TEXT)`);
  const tachesH = () => Number(reglages()?.taches_h) > 0 ? Number(reglages().taches_h) : 48;
  // « T'attend » allégé (06/12, web/attente-tri.js) : chaque tâche dit si c'est un quota qui l'arrête (elle va dans « En
  // cours », pas dans T'attend) ; les tâches « à faire » dont le serveur a programmé la reprise (quota, server/runner.mjs :
  // « reprise vers HH:MM ») sont rendues aussi, avec reprise_le, pour s'afficher « reprend à … » dans « En cours ».
  function tachesEnAttente(visible = () => true) {
    try { rangerQuotidiennes(); } catch (e) { console.error('attente (tâches quotidiennes)', e.message); }
    const depuis = new Date(Date.now() - tachesH() * 3600e3).toISOString();
    const echecs = R.prepare(`SELECT t.id, t.project_id, t.thread_id, t.titre, t.etat, t.essais, t.max_essais, t.verdict, t.updated_at FROM tasks t
      LEFT JOIN attente_taches_effacees e ON e.task_id = t.id AND e.updated_at = t.updated_at
      WHERE t.etat IN ('bloque', 'alerte') AND t.updated_at >= ? AND e.task_id IS NULL ORDER BY t.updated_at DESC LIMIT 50`).all(depuis)
      .filter(t => visible(t.project_id)).map(t => ({
        ...t,
        ...(t.etat === 'alerte' ? { motif: bilanVerdictTache(t.verdict) } : {}),
        verdict: t.verdict ? String(t.verdict).slice(0, 300) : null,
      }))
      .map(t => ({ ...t, quota: estQuotaTache(t) }));
    return [...echecs, ...reprisesProgrammees(visible)];
  }
  // Reprise programmée par le serveur : dernière ligne d'activité « … reprise vers HH:MM » de la tâche, écrite au moment où
  // elle est repassée « à faire » (ou detail.reprise_le si un module l'y met). Heure de Paris → instant ISO.
  function reprisesProgrammees(visible = () => true) {
    let l = [];
    try {
      l = R.prepare(`SELECT t.id, t.project_id, t.thread_id, t.titre, t.etat, t.essais, t.max_essais, t.updated_at,
          (SELECT a.texte || char(31) || COALESCE(a.detail, '') || char(31) || a.at FROM activity a WHERE a.task_id = t.id AND a.texte LIKE '%reprise vers%' ORDER BY a.id DESC LIMIT 1) AS rep
        FROM tasks t WHERE t.etat = 'a_faire' AND t.updated_at >= ? ORDER BY t.updated_at DESC LIMIT 50`).all(new Date(Date.now() - 24 * 3600e3).toISOString());
    } catch { return []; }
    const out = [];
    for (const t of l) {
      if (!t.rep || !visible(t.project_id)) continue;
      const [texte, detail, at] = String(t.rep).split('\x1f');
      if (Date.parse(at) < Date.parse(t.updated_at) - 60e3) continue;   // l'annonce date d'avant le dernier changement : périmée
      let reprise = null; try { reprise = JSON.parse(detail || '{}')?.reprise_le || null; } catch {}
      if (!reprise) reprise = heureParisApres(/reprise vers (\d{1,2})[:h](\d{2})/.exec(texte), at);
      const { rep, ...rest } = t; void rep;
      out.push({ ...rest, quota: /quota/i.test(texte), reprise_le: reprise, raison: String(texte).slice(0, 200) });
    }
    return out;
  }
  /** « 21:30 » annoncé à l'instant `at` → prochain 21:30 (heure de Paris) après `at`, en ISO. */
  function heureParisApres(m, at) {
    if (!m) return null;
    const base = Date.parse(at); if (!Number.isFinite(base)) return null;
    const cible = Number(m[1]) * 60 + Number(m[2]);
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(base)).split(':').map(Number);
    let ecart = cible - (p[0] * 60 + p[1]); if (ecart < 0) ecart += 24 * 60;
    return new Date(Math.floor(base / 60e3) * 60e3 + ecart * 60e3).toISOString();
  }
  // Tâches quotidiennes datées (« Suivi de l’utilisateur — 2026-12-05 », faits du jour, audits du jour) : une ancienne en échec
  // est rangée dès qu'une instance plus récente du même titre a réussi (état annule, verdict « remplacée par #n »). Elle
  // reste dans Tâches ; rien n'est supprimé.
  function rangerQuotidiennes() {
    const depuis = new Date(Date.now() - 14 * 86400e3).toISOString();
    const echecs = R.prepare(`SELECT id, project_id, titre, etat FROM tasks WHERE etat IN ('bloque', 'alerte') AND updated_at >= ? ORDER BY id LIMIT 200`).all(depuis)
      .filter(t => titreQuotidien(t.titre));
    let n = 0;
    for (const t of echecs) {
      const base = titreQuotidien(t.titre).base;
      const cand = R.prepare(`SELECT id, project_id, titre, etat FROM tasks WHERE id > ? AND project_id = ? AND etat IN ('fait', 'verifie') AND titre LIKE ? ESCAPE '!' ORDER BY id DESC LIMIT 50`)
        .all(t.id, t.project_id, base.replace(/[!%_]/g, c => '!' + c) + '%');
      const r = remplacantQuotidien(t, cand); if (!r) continue;
      const u = R.prepare(`UPDATE tasks SET etat = 'annule', verdict = ?, updated_at = ? WHERE id = ? AND etat IN ('bloque', 'alerte')`).run(`remplacée par #${r.id}`, maintenant(), t.id);
      if (!u.changes) continue;
      n++;
      try { runner.emit({ type: 'task', task: db.getTask(t.id) }); } catch {}
      try { runner.logActivity?.({ project_id: t.project_id, task_id: t.id, agent: 'jacquard', texte: `Tâche #${t.id} rangée : remplacée par #${r.id} (même tâche quotidienne, réussie)` }); } catch {}
    }
    return n;
  }
  function effacerTache(id) {
    const t = R.prepare(`SELECT id, updated_at FROM tasks WHERE id = ?`).get(Number(id)); if (!t) return false;
    R.prepare(`INSERT INTO attente_taches_effacees(task_id, updated_at, efface_le) VALUES (?, ?, ?) ON CONFLICT(task_id) DO UPDATE SET updated_at = excluded.updated_at, efface_le = excluded.efface_le`).run(t.id, t.updated_at, maintenant());
    return true;
  }

  return { perimer, raisonPerime, effacer, tachesEnAttente, rangerQuotidiennes, reprisesProgrammees, effacerTache, lister, fermerCodeLivre, deposer, cocher, ecarter, repondre, trancher, phraseEnvoyee, phraseRecue, faitParAgent, fermerParAgent, corrigerParAgent, executer, apresAccord, executionEnCours, modeExecution, traiterAuto, verifier, importer, lire, estAttente };
}
