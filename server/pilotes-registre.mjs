// Registre « qui pilote quoi » (fiche 10, 07/12/2026) — jamais deux pilotes actifs sur le même projet ou livrable.
// Persiste en base SQLite (table pilotes_actifs) :
//   - un seul fil pilote actif à la fois par clé (« projet:<id> » ou « livrable:<id>:<cle> ») ;
//   - au passage de main A → B, A est retiré du registre et remplacé par B (A ne peut plus lancer de travail dessus) ;
//   - un nouveau lancement concurrent par un fil autre que le pilote actif (ou un de ses descendants) est refusé avec
//     un message clair qui nomme le pilote actif ;
//   - un pilote fini, arrêté, archivé, en échec ou mort (inactif au-delà du TTL sans tour, sous-fil, réveil ni accord)
//     libère automatiquement sa place.

import { statutFinTour } from './statut-tour.mjs';

export const TTL_PILOTE_INACTIF_MS = 2 * 3600e3; // 2 h sans activité ni sous-fil/réveil/accord = pilote considéré mort

const FAMILLES_LIVRABLE = [
  { cle: 'presentation', libelle: 'présentation / exposé', re: /\b(exposes?|presentations?|diapos?(?:ramas?)?|slides?|pptx|powerpoint|soutenances?|deck)\b/i },
  { cle: 'rapport', libelle: 'rapport / document', re: /\b(rapports?|memoires?|comptes?\s+rendus?|articles?)\b/i },
  { cle: 'site', libelle: 'site web', re: /\b(sites?\s+web|landing\s+pages?|pages?\s+web)\b/i },
  { cle: 'video', libelle: 'vidéo', re: /\b(videos?|montages?\s+video)\b/i },
  { cle: 'dossier', libelle: 'dossier', re: /\b(dossiers?\s+(?:de\s+)?candidature|dossiers?\s+complets?)\b/i },
];

const RE_SUPPORT = /^\s*(relire|relecture|verifier|v[eé]rifier|contr[oô]ler|auditer|chercher|rechercher|lister|examiner|corriger\s+une\s+faute|tester|test\s+de)\b/i;
const RE_PILOTE_TITRE = /\b(mener|piloter|pilotage|nouveau\s+pilote|reprendre\s+le\s+pilotage|prendre\s+la\s+main|passer\s+la\s+main|faire\s+(?:la|le|l')\s*(?:presentation|exposes?|diapos?(?:ramas?)?|slides?|rapport|soutenance|site|dossier|video)|construire\s+(?:la|le|l')\s*(?:presentation|exposes?|diapos?(?:ramas?)?|rapport)|rediger\s+(?:la|le|l')\s*(?:presentation|rapport|memoire|article))\b/i;
const RE_VERSIONS = /\b(v\d+(?:\.\d+)*|version\s*\d+|rev\s*\d+|final(?:e|es)?|complet(?:e|es)?|brouillon|draft|maj)\b/gi;
const RE_FICHIER_LIVRABLE = /\b(donnees\/[^\s)\]`'"<>|]+\.(?:pptx?|pdf|docx?|xlsx?|odt|odp|html?|mp4|webm))\b/i;
const RE_REPERE_SPECIFIQUE = /\b(tp\s*\d+|td\s*\d+|partie\s*\d+|chapitre\s*\d+|fiche\s*\d+|lot\s*\d+|section\s*\d+|exercice\s*\d+)\b/i;

const sansAccents = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Normalise un nom de livrable (sans accents ni numéros de version v3/v4/final/complet). */
export function normLivrable(x) {
  let s = sansAccents(x);
  // Versions/qualificatifs collés avant l'extension : expose_v3.pptx, expose-v4-finale.pptx → expose.pptx
  s = s.replace(/((?:[_-](?:v\d+(?:\.\d+)*|version\d*|rev\d*|final(?:e)?|complet(?:e)?|draft|brouillon))+)(?=\.[a-z0-9]{2,5}\b)/gi, '');
  s = s.replace(RE_VERSIONS, ' ');
  s = s.replace(/[^a-z0-9./_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s;
}

/** Reconnaît la famille canonique d'un texte de livrable (« exposé v3 » et « présentation v4 complète » → presentation). */
export function familleLivrable(texte) {
  const s = sansAccents(texte);
  if (!s) return null;
  for (const f of FAMILLES_LIVRABLE) if (f.re.test(s)) return f;
  return null;
}

export function estTravailDeSupport(titre) {
  return RE_SUPPORT.test(sansAccents(titre));
}

export function estRolePiloteDef(roleDef) {
  if (!roleDef) return false;
  return !!(roleDef.pour?.includes('pilote') || ['pilote', 'pilote_code'].includes(roleDef.droits?.profil) || /pilote/i.test(String(roleDef.id || '')));
}

export function estLancementPilote({ roleDef = null, titre = '', but = '', passerLaMain = false, pilote = false } = {}) {
  if (pilote === true || passerLaMain === true || estRolePiloteDef(roleDef)) return true;
  const s = sansAccents(`${titre || ''} ${but || ''}`);
  if (!s || estTravailDeSupport(titre)) return false;
  return RE_PILOTE_TITRE.test(s);
}

/**
 * Calcule les clés de registre concernées par un lancement dans `projectId`.
 * Renvoie [{ cle, portee, project_id, livrable }].
 */
export function clesLivrable({ projectId, livrable = null, titre = '', but = '', consigne = '', pilote = false, passerLaMain = false, roleDef = null, lectureSeule = false } = {}) {
  const pid = String(projectId || '').trim();
  if (!pid) return [];
  const res = [];
  const vu = new Set();
  const add = (cle, portee, lib) => {
    if (!cle || vu.has(cle)) return;
    vu.add(cle);
    res.push({ cle, portee, project_id: pid, livrable: lib || null });
  };

  // 1. Livrable explicite passé par l'agent (paramètre `livrable`)
  if (livrable != null && String(livrable).trim()) {
    const brut = String(livrable).trim();
    const norm = normLivrable(brut);
    const fam = familleLivrable(brut);
    const aRepere = RE_REPERE_SPECIFIQUE.test(sansAccents(brut));
    // Un synonyme générique sans repère de partie/TP (ex. « exposé v3 », « présentation v4 ») rejoint la famille commune.
    if (fam && !aRepere && !RE_FICHIER_LIVRABLE.test(brut)) add(`livrable:${pid}:${fam.cle}`, 'livrable', fam.libelle);
    else if (norm) add(`livrable:${pid}:${norm.slice(0, 120)}`, 'livrable', brut.slice(0, 120));
  }

  // 2. Détection automatique sur le titre (et le but si pilotage/fabrication) quand ce n'est pas un travail de support ou lecture seule
  if (!lectureSeule && !estTravailDeSupport(titre)) {
    const zone = `${titre || ''} ${but || ''}`;
    const fam = familleLivrable(titre) || (estLancementPilote({ roleDef, titre, but, passerLaMain, pilote }) ? familleLivrable(zone) : null);
    const aRepere = RE_REPERE_SPECIFIQUE.test(sansAccents(titre || ''));
    if (fam && !aRepere) add(`livrable:${pid}:${fam.cle}`, 'livrable', fam.libelle);
    const mFic = String(zone || consigne || '').match(RE_FICHIER_LIVRABLE);
    if (mFic && !fam) {
      const nf = normLivrable(mFic[1]);
      if (nf) add(`livrable:${pid}:fichier:${nf.slice(0, 120)}`, 'livrable', mFic[1].slice(0, 120));
    }
  }

  // 3. Portée projet : seulement pour un vrai pilote du projet (rôle pilote, pilote: true, ou passer_la_main sans livrable exclusif)
  const estPiloteProjet = pilote === true || estRolePiloteDef(roleDef) || (passerLaMain === true && !res.length);
  if (estPiloteProjet && !lectureSeule) add(`projet:${pid}`, 'projet', null);

  return res;
}

export function createRegistrePilotes({ db, runner, enFile = () => [], reserves = new Set(), descendants = () => [], maintenant = () => Date.now(), ttlInactifMs = TTL_PILOTE_INACTIF_MS } = {}) {
  const R = db.raw;
  R.exec(`CREATE TABLE IF NOT EXISTS pilotes_actifs (
    cle TEXT PRIMARY KEY,
    portee TEXT NOT NULL,
    project_id TEXT NOT NULL,
    livrable TEXT,
    thread_id TEXT NOT NULL,
    ancien_thread_id TEXT,
    titre TEXT,
    pris_le TEXT NOT NULL,
    maj_le TEXT NOT NULL
  )`);

  const iso = () => new Date(maintenant()).toISOString();
  const thread = id => { try { return id ? db.getThread(id) : null; } catch { return null; } };
  const enFileIds = () => new Set((enFile() || []).map(r => r.thread_id));
  const aDemandeOuverte = id => { try { return !!R.prepare(`SELECT 1 FROM demandes WHERE thread_id = ? AND statut = 'ouverte' LIMIT 1`).get(id); } catch { return false; } };
  const aRappelOuvert = id => { try { return !!R.prepare(`SELECT 1 FROM rappels WHERE thread_id = ? AND fait = 0 LIMIT 1`).get(id); } catch { return false; } };
  const aPlanEnCours = id => {
    try {
      const pl = runner?.planFil?.lire?.(id);
      return !!(pl && pl.total > 0 && pl.faits < pl.total);
    } catch { return false; }
  };

  /** Vrai si `filId` est `piloteId` ou un de ses descendants (travaille pour le pilote actif). */
  function estDescendantOuMeme(filId, piloteId) {
    if (!filId || !piloteId) return false;
    if (filId === piloteId) return true;
    try { return (descendants(piloteId) || []).some(d => d.id === filId); } catch { return false; }
  }

  /**
   * Vrai si le fil pilote est encore ACTIF (en cours, en file, attend un sous-fil actif, un accord ou un réveil,
   * ou a un plan inachevé récent). Sinon il est fini, arrêté, archivé ou mort → libère sa place.
   */
  function estPiloteActif(threadId, entree = null) {
    const t = thread(threadId);
    if (!t || t.archive || t.etat_orch === 'arrete') return false;
    const file = enFileIds();
    if (runner?.running?.has(t.id) || reserves?.has?.(t.id) || file.has(t.id)) return true;

    // Un sous-fil actif (en cours, en file, réservé, ou en attente d'accord) maintient le pilote actif.
    const desc = descendants(t.id) || [];
    if (desc.some(d => !d.archive && d.etat_orch !== 'arrete' && (runner?.running?.has(d.id) || reserves?.has?.(d.id) || file.has(d.id) || aDemandeOuverte(d.id)))) return true;

    // Accord ou réveil ouvert sur le pilote lui-même.
    if (aDemandeOuverte(t.id) || aRappelOuvert(t.id)) return true;

    // Vérifier la dernière réponse assistant : erreur, arrêt, ou fin déclarée = fini/mort.
    const last = R.prepare(`SELECT content, meta, created_at FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`).get(t.id);
    if (last) {
      let meta = {}; try { meta = JSON.parse(last.meta || '{}') || {}; } catch {}
      if (meta.echec || /^⚠️ (Erreur|Aucun modèle)/.test(last.content) || /⚠️ Erreur \(/.test(last.content)) return false;
      if (/⏹ (Interrompu|Arrêté)/.test(last.content)) return false;
      const st = statutFinTour(last)?.statut;
      if (st === 'interrompu' || st === 'echec') return false;
      const ditTermine = /^\s*statut\s*:\s*termin[eé]\b/im.test(last.content || '');
      const ditPasFini = st === 'pas_fini' || /^\s*statut\s*:\s*pas\s*fini\b/im.test(last.content || '');
      if (ditTermine && !aPlanEnCours(t.id)) return false;
      // Plan inachevé ou « PAS FINI » récent (sous ttlInactifMs) → encore actif ; au-delà → mort.
      const refMs = Math.max(Date.parse(last.created_at) || 0, Date.parse(t.updated_at) || 0, Date.parse(entree?.maj_le) || 0);
      const age = maintenant() - refMs;
      if (age >= ttlInactifMs) return false;
      if (ditPasFini || aPlanEnCours(t.id)) return true;
      // Réponse assistant ordinaire sans suite, sans sous-fil, sans réveil, sans accord ni plan inachevé → fini !
      return false;
    }

    // Aucun message assistant encore, et pas en cours/en file :
    // actif seulement si un plan inachevé existe ou si un travail vient juste d'être pris (< ttlInactifMs) et non clos.
    if (aPlanEnCours(t.id)) {
      const refMs = Math.max(Date.parse(t.updated_at) || 0, Date.parse(entree?.maj_le) || 0);
      return (maintenant() - refMs) < ttlInactifMs;
    }
    return false;
  }

  /** Purge toutes les entrées dont le pilote est fini, arrêté, archivé ou mort. Renvoie la liste libérée. */
  function purgerInactifs() {
    const rows = R.prepare(`SELECT * FROM pilotes_actifs`).all();
    const liberes = [];
    for (const r of rows) {
      if (!estPiloteActif(r.thread_id, r)) {
        R.prepare(`DELETE FROM pilotes_actifs WHERE cle = ?`).run(r.cle);
        liberes.push(r);
      }
    }
    return liberes;
  }

  /** Libère explicitement toutes les places détenues par un fil (arrêt, fin, archivage). */
  function liberer(threadId, raison = 'fini') {
    if (!threadId) return 0;
    const rows = R.prepare(`SELECT * FROM pilotes_actifs WHERE thread_id = ?`).all(threadId);
    if (!rows.length) return 0;
    const n = R.prepare(`DELETE FROM pilotes_actifs WHERE thread_id = ?`).run(threadId).changes;
    for (const r of rows) {
      runner?.logActivity?.({ project_id: r.project_id, thread_id: threadId, agent: 'jacquard', texte: `Registre pilotes : place libérée sur ${r.livrable ? `« ${r.livrable} »` : `le projet ${r.project_id}`} (${raison})` });
    }
    return n;
  }

  /** Vérifie un fil qui vient de terminer un tour et le libère aussitôt s'il n'est plus actif. */
  function nettoyerFil(threadId) {
    if (!threadId) return 0;
    const rows = R.prepare(`SELECT * FROM pilotes_actifs WHERE thread_id = ?`).all(threadId);
    let n = 0;
    for (const r of rows) {
      if (!estPiloteActif(threadId, r)) {
        R.prepare(`DELETE FROM pilotes_actifs WHERE cle = ?`).run(r.cle);
        n++;
      }
    }
    return n;
  }

  /** Enregistre `threadId` comme pilote sur `cles` (sans écraser un autre pilote déjà actif, sauf `forcer`). */
  function enregistrer(threadId, cles = [], { ancienThreadId = null, titre = null, forcer = false } = {}) {
    if (!threadId || !cles.length) return [];
    const t = thread(threadId);
    const nom = String(titre || t?.title || threadId).slice(0, 120);
    const nowIso = iso();
    const ajoutes = [];
    for (const c of cles) {
      const exist = R.prepare(`SELECT * FROM pilotes_actifs WHERE cle = ?`).get(c.cle);
      if (exist && exist.thread_id !== threadId && !forcer && estPiloteActif(exist.thread_id, exist)) continue;
      R.prepare(`INSERT OR REPLACE INTO pilotes_actifs (cle, portee, project_id, livrable, thread_id, ancien_thread_id, titre, pris_le, maj_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(c.cle, c.portee, c.project_id, c.livrable || null, threadId, ancienThreadId || (exist && exist.thread_id !== threadId ? exist.thread_id : exist?.ancien_thread_id || null), nom, exist?.thread_id === threadId ? exist.pris_le : nowIso, nowIso);
      ajoutes.push({ ...c, thread_id: threadId, titre: nom });
    }
    return ajoutes;
  }

  /**
   * Passage de main A → B : retire A du registre sur le projet/livrable visé et transfère la titularité à B
   * (avec `ancien_thread_id = A`). Si A n'avait pas encore d'entrée, crée l'entrée pour B afin que A ne puisse
   * plus lancer de travail concurrent sur ce livrable/projet.
   */
  function passerLaMain(ancienId, nouveauId, { projectId = null, livrable = null, titre = null, texte = '', tous = false } = {}) {
    if (!ancienId || !nouveauId || ancienId === nouveauId) return { transferes: [] };
    purgerInactifs();
    const nouv = thread(nouveauId);
    const pid = projectId || nouv?.project_id || thread(ancienId)?.project_id;
    const nomNouv = String(titre || nouv?.title || nouveauId).slice(0, 120);
    const nowIso = iso();
    const transferes = [];
    const clesFaites = new Set();

    // 1. Transférer les entrées existantes de ancienId (sur ce projet/livrable, ou toutes si `tous`)
    const existantes = R.prepare(`SELECT * FROM pilotes_actifs WHERE thread_id = ?`).all(ancienId);
    const clesCibles = clesLivrable({ projectId: pid, livrable, titre: nomNouv, but: texte, passerLaMain: true });
    const setCibles = new Set(clesCibles.map(c => c.cle));
    for (const e of existantes) {
      const correspond = tous || !pid || e.project_id === pid || setCibles.has(e.cle);
      if (!correspond) continue;
      R.prepare(`UPDATE pilotes_actifs SET thread_id = ?, ancien_thread_id = ?, titre = ?, maj_le = ? WHERE cle = ?`)
        .run(nouveauId, ancienId, nomNouv, nowIso, e.cle);
      clesFaites.add(e.cle);
      transferes.push({ cle: e.cle, portee: e.portee, project_id: e.project_id, livrable: e.livrable, ancien: ancienId, nouveau: nouveauId });
    }

    // 2. Garantir qu'au moins les clés du passage de main (livrable ou projet cible) appartiennent au nouveau pilote
    for (const c of clesCibles) {
      if (clesFaites.has(c.cle)) continue;
      R.prepare(`INSERT OR REPLACE INTO pilotes_actifs (cle, portee, project_id, livrable, thread_id, ancien_thread_id, titre, pris_le, maj_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(c.cle, c.portee, c.project_id, c.livrable || null, nouveauId, ancienId, nomNouv, nowIso, nowIso);
      clesFaites.add(c.cle);
      transferes.push({ cle: c.cle, portee: c.portee, project_id: c.project_id, livrable: c.livrable, ancien: ancienId, nouveau: nouveauId });
    }

    if (transferes.length) {
      runner?.logActivity?.({ project_id: pid, thread_id: nouveauId, agent: 'jacquard', texte: `Registre pilotes : passage de main ${ancienId.slice(0, 8)} → ${nouveauId.slice(0, 8)} (${transferes.map(x => x.livrable || x.project_id).join(', ')})` });
    }
    return { transferes };
  }

  /**
   * Vérifie si `appelantId` a le droit de lancer un nouveau fil dans `projectId` sur ce livrable/titre.
   * Renvoie `{ ok: true, cles }` ou `{ ok: false, raison, message, pilote }`.
   */
  function verifierLancement({ appelantId = null, projectId, livrable = null, titre = '', but = '', consigne = '', roleDef = null, passerLaMain = false, pilote = false, lectureSeule = false } = {}) {
    purgerInactifs();
    const pid = String(projectId || '').trim();
    const cles = clesLivrable({ projectId: pid, livrable, titre, but, consigne, pilote, passerLaMain, roleDef, lectureSeule });
    const nomProj = db.getProject?.(pid)?.name || pid;

    // Clés à contrôler : les clés de ce lancement + la clé projet:<pid> (s'il existe un pilote actif du projet).
    const aVerifier = [...cles.map(c => c.cle)];
    if (pid && !aVerifier.includes(`projet:${pid}`)) aVerifier.push(`projet:${pid}`);

    // Si l'appelant a cédé la main sur un livrable de ce projet, contrôler aussi les livrables qu'il a cédés dans ce projet.
    const entreesProjet = pid ? R.prepare(`SELECT * FROM pilotes_actifs WHERE project_id = ?`).all(pid) : [];
    const parCle = new Map(entreesProjet.map(e => [e.cle, e]));

    for (const cle of aVerifier) {
      const e = parCle.get(cle);
      if (!e) continue;
      if (!estPiloteActif(e.thread_id, e)) { R.prepare(`DELETE FROM pilotes_actifs WHERE cle = ?`).run(e.cle); continue; }
      // Le pilote actif lui-même ou un de ses descendants peut lancer librement.
      if (estDescendantOuMeme(appelantId, e.thread_id)) continue;
      // Une lecture pure sans livrable spécifique n'entre pas en conflit avec un pilote de portée projet.
      if (lectureSeule && e.portee === 'projet' && !cles.some(c => c.cle === e.cle)) continue;

      const quoi = e.livrable ? `le livrable « ${e.livrable} »` : `le projet « ${nomProj} »`;
      const estAncien = !!appelantId && e.ancien_thread_id === appelantId;
      const message = estAncien
        ? `Refusé : tu as passé la main sur ${quoi} au pilote actif « ${e.titre || e.thread_id} » (${e.thread_id}). Ne lance plus de travail dessus : écris-lui avec ecrire_a_un_fil (fil: "${e.thread_id}") ou attends qu’il termine.`
        : `Refusé : « ${e.titre || e.thread_id} » (${e.thread_id}) pilote déjà ${quoi} dans « ${nomProj} ». Un seul pilote actif à la fois : écris-lui avec ecrire_a_un_fil (fil: "${e.thread_id}") ou arrête-le avec arreter_fil avant d’en lancer un autre.`;
      return {
        ok: false,
        raison: estAncien ? 'passage_de_main_cede' : 'pilote_deja_actif',
        message,
        pilote: { id: e.thread_id, titre: e.titre, projet: e.project_id, livrable: e.livrable, portee: e.portee, cle: e.cle, ancien: e.ancien_thread_id || null },
      };
    }

    // Cas particulier : l'ancien pilote tente de lancer un travail de support ou un sous-fil générique dans le projet
    // sur un livrable qu'il vient explicitement de céder à un autre pilote actif.
    if (appelantId && !lectureSeule) {
      const cede = entreesProjet.find(e => e.ancien_thread_id === appelantId && !estDescendantOuMeme(appelantId, e.thread_id) && estPiloteActif(e.thread_id, e));
      if (cede) {
        const quoi = cede.livrable ? `le livrable « ${cede.livrable} »` : `le projet « ${nomProj} »`;
        return {
          ok: false,
          raison: 'passage_de_main_cede',
          message: `Refusé : tu as passé la main sur ${quoi} au pilote actif « ${cede.titre || cede.thread_id} » (${cede.thread_id}). Ne lance plus de travail dessus : écris-lui avec ecrire_a_un_fil (fil: "${cede.thread_id}").`,
          pilote: { id: cede.thread_id, titre: cede.titre, projet: cede.project_id, livrable: cede.livrable, portee: cede.portee, cle: cede.cle, ancien: cede.ancien_thread_id },
        };
      }
    }

    return { ok: true, cles };
  }

  /**
   * Enregistre le fil nouvellement lancé s'il prend un livrable/pilotage libre (sans remplacer un pilote parent déjà titulaire).
   */
  function enregistrerApresLancement({ threadId, appelantId = null, projectId, livrable = null, titre = '', but = '', consigne = '', roleDef = null, passerLaMain: estPassage = false, pilote = false, lectureSeule = false } = {}) {
    if (!threadId) return [];
    if (estPassage && appelantId && appelantId !== threadId) {
      return passerLaMain(appelantId, threadId, { projectId, livrable, titre, texte: `${titre} ${but} ${consigne}` }).transferes;
    }
    const cles = clesLivrable({ projectId, livrable, titre, but, consigne, pilote, passerLaMain: estPassage, roleDef, lectureSeule });
    if (!cles.length) return [];
    // Si l'appelant est déjà le pilote actif (ou descendant du pilote actif) d'une clé, le sous-fil travaille pour lui :
    // il ne lui vole pas la titularité de la clé.
    const aPrendre = cles.filter(c => {
      const e = R.prepare(`SELECT * FROM pilotes_actifs WHERE cle = ?`).get(c.cle);
      if (e && estPiloteActif(e.thread_id, e) && estDescendantOuMeme(appelantId, e.thread_id)) return false;
      return true;
    });
    return enregistrer(threadId, aPrendre, { titre });
  }

  /** Liste les pilotes actuellement actifs (après purge des finis/arrêtés/morts). */
  function lister(visible = () => true, { projet = null } = {}) {
    purgerInactifs();
    return R.prepare(`SELECT * FROM pilotes_actifs ORDER BY maj_le DESC`).all()
      .filter(r => visible(r.project_id) && (!projet || r.project_id === projet))
      .map(r => ({
        cle: r.cle, portee: r.portee, projet: r.project_id, livrable: r.livrable,
        fil: r.thread_id, titre: r.titre, ancien: r.ancien_thread_id || null,
        pris_le: r.pris_le, maj_le: r.maj_le,
      }));
  }

  return {
    verifierLancement, enregistrer, enregistrerApresLancement, passerLaMain,
    liberer, nettoyerFil, purgerInactifs, estPiloteActif, lister,
  };
}
