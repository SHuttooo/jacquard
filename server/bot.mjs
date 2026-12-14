// Bot « Jacquard » (13/12/2026, demande de l’utilisateur : « comme Dot ou Muse, mais qui a accès à tout, et on parle à l'oral »).
// docs/bot.md.
//
// Une conversation continue PAR PERSONNE (table bots : proprio → fil), tout en haut du menu gauche, au-dessus de la
// conversation principale (qui reste celle du développement). Ton d'assistant perso, sans jargon (prompts/bot.md).
//
// Le fil du bot est un fil ORDINAIRE du projet racine de la personne : mêmes outils qu'un fil (mails, agenda, mémoire,
// lire_fil, lister_fils, ecrire_a_un_fil…), même garde, même règle N3. Rien de nouveau pour le garde ni pour le noyau.
//
// Ce module ajoute, en CODE (sans modèle sauf la reformulation bornée) :
//  1. TRADUCTEUR : quand un fil ou la conversation principale finit un tour, se bloque, échoue ou attend la personne, une
//     phrase en langage courant arrive dans le fil du bot (statut + titre + dernière phrase du résultat). Regroupé : une
//     ligne par fil dans un même message tant que rien d'autre n'a été dit, et pas plus d'un message par fil toutes les
//     « regroupement_min » minutes (sauf s'il se bloque). Un petit modèle peut reformuler une phrase trop technique
//     (plafond d'appels par heure, délai court) ; sans modèle, la phrase du code part telle quelle.
//  2. CONTEXTE : à chaque tour du bot, un instantané de l'état des fils et de la conversation principale (pour répondre à
//     « où en est X ? »), et l'aperçu de la messagerie unifiée SELON LES RÉGLAGES D'ACCÈS IA (server/bot-messagerie.mjs).
//  3. DÉLÉGATION : la consigne dit au bot de passer le travail de dev à la conversation principale avec l'outil existant
//     ecrire_a_un_fil (message de la personne recopié tel quel) ; la fin du tour de la principale revient par le traducteur.
//  4. « Fais-moi le point » : intercepté sur la route des messages (pas de tour de modèle) → passage du veilleur posté ici.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { statutFinTour } from './statut-tour.mjs';
import { phraseResultat } from './cycle-fil.mjs';

export const FICHIER_CONSIGNE = join(dirname(fileURLToPath(import.meta.url)), '..', 'prompts', 'bot.md');
export const TITRE_BOT = 'Jacquard';

export const REGLAGES_DEFAUT = {
  regroupement_min: 10,     // pas plus d'un message par fil toutes les X minutes (un blocage passe toujours)
  reformuler: true,         // petit modèle pour une phrase trop technique (borné)
  reformulations_heure: 20, // plafond d'appels de reformulation par heure
  silence_s: 1.5,           // mains libres : envoi après ce silence
  voix_haute: false,        // lecture à voix haute (Piper) : étape future, coupée (docs/bot.md)
};

/** Réglages propres (bornés). Pur. */
export function reglagesBot(r = {}) {
  const n = (v, d, min, max) => { const x = Number(v); return v != null && v !== '' && Number.isFinite(x) ? Math.max(min, Math.min(max, x)) : d; };
  return {
    regroupement_min: n(r.regroupement_min, REGLAGES_DEFAUT.regroupement_min, 0, 240),
    reformuler: r.reformuler !== false,
    reformulations_heure: n(r.reformulations_heure, REGLAGES_DEFAUT.reformulations_heure, 0, 200),
    silence_s: n(r.silence_s, REGLAGES_DEFAUT.silence_s, 0.6, 6),
    voix_haute: false, // pas encore : voir docs/bot.md (« Plus tard »)
  };
}

// ---------------------------------------------------------------- Phrases simples (pur)
const nomCourt = t => String(t || 'sans titre').replace(/\s+/g, ' ').trim().slice(0, 70);
const premiereMaj = s => s ? s[0].toUpperCase() + s.slice(1) : s;
/** Une phrase en langage courant pour un fil qui change d'état. Pur. */
export function phraseSimple({ titre, etat, phrase = '', principale = false, demande = null }) {
  const qui = principale ? 'La conversation principale' : `« ${nomCourt(titre)} »`;
  const ph = String(phrase || '').replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const suite = ph ? ` : ${ph}.` : '.';
  switch (etat) {
    case 'bloque': return `${qui} attend ta réponse${demande ? ` (Q${demande.id} : ${String(demande.titre || '').slice(0, 100)})` : ph ? ` : ${ph}` : ''}.`;
    case 'echec': return `${qui} n'a pas abouti${suite}`;
    case 'interrompu': return `${qui} s'est arrêté avant la fin${suite}`;
    case 'pas_fini': return `${qui} a avancé mais n'a pas fini${suite}`;
    case 'attend': return `${qui} attend un moment précis pour continuer${suite}`;
    case 'de_cote': return `${qui} est mis de côté${suite}`;
    default: return `${qui} a fini${suite}`;
  }
}
// Signes d'une phrase de développeur (chemin, fichier, commande, empreinte de commit, jargon) : à reformuler. Pur.
const RE_TECHNIQUE = /`|\b[\w-]+\.(mjs|js|ts|json|yaml|yml|md|py|sh|css|html)\b|[\\/][\w.-]+[\\/]|\b[0-9a-f]{7,40}\b|\b(npm|node|git|commit|merge|rebase|stack|trace|regex|endpoint|api|mcp|sqlite|worktree|diff|refactor|bug|test(s)? (vert|rouge)s?|stdout|stderr|exit code|null|undefined)\b/i;
export const estTechnique = s => RE_TECHNIQUE.test(String(s || ''));
/** Reformulation reçue d'un modèle : une phrase, 220 caractères au plus, sans lien ni balisage ; null si inutilisable. Pur. */
export function reformulationPropre(t) {
  let s = String(t || '').replace(/```[\s\S]*?```/g, ' ').replace(/https?:\/\/\S+/g, '').replace(/[*_#>`|]/g, '').replace(/\s+/g, ' ').trim();
  s = s.replace(/^(voici|reformulation)\s*:\s*/i, '').replace(/^["«]\s*|\s*["»]$/g, '');
  if (s.length < 8) return null;
  if (s.length > 220) s = s.slice(0, 219).replace(/\s+\S*$/, '') + '…';
  return premiereMaj(s);
}
export const SYSTEME_REFORMULER = "Tu reformules pour l’utilisateur, en UNE phrase simple en français courant (220 caractères au plus), sans jargon technique, sans nom de fichier ni commande, l'état d'un travail fait par ses agents. Garde le sens exact, n'invente rien, ne donne aucun conseil. Réponds seulement par la phrase.";

/** « Fais-moi le point » et variantes (demande de bilan à la demande). Pur. */
export function demandeDePoint(texte) {
  const s = String(texte || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 80) return false;
  return /^(jacquard )?(fais|fait|faites) (moi|nous) (le|un) (point|bilan)( (stp|s'il te plait|du jour|de la journee))?$/.test(s)
    || /^(jacquard )?(le )?(point|bilan) (stp|s'il te plait|du jour|de la journee)$/.test(s)
    || /^(jacquard )?(on fait|tu peux faire|tu me fais) (le|un) (point|bilan)( (stp|s'il te plait|du jour))?$/.test(s);
}

/**
 * Regroupement (pur) : lignes déjà dans le message de regroupement (objet fil → ligne) + nouvelle ligne → nouvel objet
 * (la ligne du même fil est remplacée et passe en dernier).
 */
export function regrouper(lignes = {}, id, ligne) { const l = { ...lignes }; delete l[id]; l[id] = ligne; return l; }

/**
 * Faut-il signaler ce changement ? Pur. dernier : { etat, le } du dernier signal pour ce fil (ou undefined).
 * Un blocage ou un échec passe toujours s'il change d'état ; sinon pas plus d'un message toutes les « min » minutes.
 */
export function aSignaler({ etat, dernier, maintenant = Date.now(), min = 10 }) {
  if (!etat) return false;
  if (!dernier) return true;
  if (['bloque', 'echec'].includes(etat) && dernier.etat !== etat) return true;
  if (dernier.etat === etat && maintenant - dernier.le < min * 60e3) return false;
  return maintenant - dernier.le >= min * 60e3 || dernier.etat !== etat;
}

// ---------------------------------------------------------------- Module
/**
 * deps : db ({ raw, getThread, createThread, updateThread, addMessage, ancestors, coordinatorThread, getProject }),
 *   runner ({ running, emit, bus? }), cycleFil ({ etatFin }) ; reglages() → objet jacquard.yaml/local.yaml › bot ;
 *   regles() → règles (roles.simple) ; appeler({ systeme, prompt }) → { text } | null (petit modèle, sans outil) ;
 *   lienFil(pid, tid) ; messagerie(proprio) → texte de l'aperçu (server/bot-messagerie.mjs) ; journal(texte) ;
 *   consigne() → texte de prompts/bot.md ; maintenant() → ms ; attenteMs (délai après la fin d'un tour).
 */
export function createBot({ db, runner, cycleFil = null, reglages = () => ({}), regles = () => ({}), appeler = null, lienFil = (p, t) => `#/p/${encodeURIComponent(p)}/t/${t}`,
  messagerie = null, journal = () => {}, consigne = () => { try { return readFileSync(FICHIER_CONSIGNE, 'utf8'); } catch { return ''; } }, maintenant = () => Date.now(), attenteMs = 2000 } = {}) {
  const R = db.raw;
  R.exec(`CREATE TABLE IF NOT EXISTS bots (proprio TEXT PRIMARY KEY, thread_id TEXT NOT NULL, project_id TEXT NOT NULL, reglages TEXT, cree_le TEXT NOT NULL)`);
  const iso = () => new Date(maintenant()).toISOString();
  const metaDe = m => { try { return typeof m?.meta === 'string' ? JSON.parse(m.meta || '{}') || {} : m?.meta || {}; } catch { return {}; } };
  const derniersSignaux = new Map(); // fil → { etat, le }
  const reformulations = [];         // horodatages des appels (plafond par heure)

  const ligneBot = proprio => R.prepare(`SELECT * FROM bots WHERE proprio = ?`).get(String(proprio));
  const estBot = id => !!id && !!R.prepare(`SELECT 1 FROM bots WHERE thread_id = ?`).get(String(id));
  const proprioDe = id => R.prepare(`SELECT proprio FROM bots WHERE thread_id = ?`).get(String(id))?.proprio || null;
  const tousLesBots = () => R.prepare(`SELECT * FROM bots`).all();
  const modeleParDefaut = () => { try { const l = regles()?.roles?.simple; return Array.isArray(l) && l[0] ? String(l[0]) : 'auto'; } catch { return 'auto'; } };

  /** Le fil du bot de cette personne (créé au premier appel, recréé s'il a disparu ou a été archivé). */
  function filDe(proprio, racine) {
    const l = ligneBot(proprio);
    const t = l && db.getThread(l.thread_id);
    if (t && !t.archive) return t;
    const nt = db.createThread({ project_id: racine || l?.project_id || 'jacquard', title: TITRE_BOT, kind: 'fil' });
    let th = nt;
    try { th = db.updateThread(nt.id, { titre_manuel: 1, choix_modele: modeleParDefaut() }); } catch {}
    R.prepare(`INSERT INTO bots(proprio, thread_id, project_id, reglages, cree_le) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(proprio) DO UPDATE SET thread_id = excluded.thread_id, project_id = excluded.project_id`).run(String(proprio), th.id, th.project_id, l?.reglages || null, iso());
    const m = db.addMessage({ thread_id: th.id, role: 'evenement', author: 'jacquard', content: "Bonjour, c'est Jacquard. Parle-moi simplement, à l'écrit ou au micro : je te dis où en sont tes travaux, je lis tes mails et ton agenda, et je passe le travail technique à la conversation principale. Rien ne part sans ton clic.", meta: { bot: 'accueil' } });
    try { runner.emit?.({ type: 'thread', thread: db.getThread(th.id) }); runner.emit?.({ type: 'message', thread_id: th.id, project_id: th.project_id, message: m }); } catch {}
    return db.getThread(th.id);
  }

  const reglagesDe = proprio => { let r = {}; try { r = JSON.parse(ligneBot(proprio)?.reglages || '{}') || {}; } catch {} return reglagesBot({ ...(reglages() || {}), ...r }); };
  /** Réglages de la personne (seulement les clés connues ; voix_haute reste coupée tant que la lecture n'existe pas). */
  function regler(proprio, patch = {}) {
    const l = ligneBot(proprio); if (!l) throw new Error('bot introuvable : ouvre-le une première fois');
    let r = {}; try { r = JSON.parse(l.reglages || '{}') || {}; } catch {}
    for (const k of ['regroupement_min', 'reformuler', 'reformulations_heure', 'silence_s']) if (k in patch) r[k] = patch[k];
    const propre = reglagesBot(r);
    const garde = Object.fromEntries(Object.keys(r).filter(k => k in propre).map(k => [k, propre[k]]));
    R.prepare(`UPDATE bots SET reglages = ? WHERE proprio = ?`).run(JSON.stringify(garde), String(proprio));
    return reglagesDe(proprio);
  }

  // ---------------------------------------------------------------- État des fils (code, sans modèle)
  const racineDe = pid => { try { return db.ancestors(pid)[0]?.id || pid; } catch { return pid; } };
  /**
   * Fils de la personne (son projet racine et ses sous-projets), hors bot, hors incognito, hors projets sensibles et lignée
   * privée : { id, titre, etat, phrase, maj, lien, principale }. etat : travaille | bloque | echec | interrompu | pas_fini | fini.
   */
  function etatDesFils({ racine = 'jacquard', depuis = null, limite = 40 } = {}) {
    let l = [];
    try {
      l = R.prepare(`SELECT t.* FROM threads t JOIN projects p ON p.id = t.project_id WHERE COALESCE(t.archive, 0) = 0 AND COALESCE(t.incognito, 0) = 0
        AND COALESCE(p.sensible, 0) = 0 AND t.kind IN ('fil', 'coordinateur') ${depuis ? 'AND t.updated_at >= ?' : ''} ORDER BY t.updated_at DESC LIMIT 400`).all(...(depuis ? [depuis] : []));
    } catch { return []; }
    const out = [];
    for (const t of l) {
      if (estBot(t.id) || racineDe(t.project_id) !== racine) continue;
      try { if (db.filDeLigneePrivee?.(t)) continue; if (db.ancestors(t.project_id).some(a => a.sensible)) continue; } catch {}
      const principale = t.kind === 'coordinateur' && t.project_id === racine;
      if (t.kind === 'coordinateur' && !principale) continue; // les Pilotes parlent à leur projet ; leurs fils sont listés
      const e = decrire(t);
      if (e) out.push(e);
      if (out.length >= limite) break;
    }
    return out;
  }
  function decrire(t) { const e = decrire0(t); if (!e) return e; let nomP = null; try { nomP = db.getProject?.(t.project_id)?.name || null; } catch {} return { ...e, projet: t.project_id, projet_nom: nomP }; }
  function decrire0(t) {
    const principale = t.kind === 'coordinateur' && !db.getProject?.(t.project_id)?.parent_id;
    if (runner.running?.has?.(t.id)) return { id: t.id, titre: t.title, etat: 'travaille', phrase: '', maj: t.updated_at, lien: lienFil(t.project_id, t.id), principale };
    if (t.kind === 'fil' && cycleFil?.etatFin) {
      let e = null; try { e = cycleFil.etatFin(t.id); } catch {}
      if (!e) return null;
      return { id: t.id, titre: t.title, etat: e.etat === 'termine' ? 'fini' : e.etat, phrase: e.phrase || '', demande: e.demande || null, suite: !!e.suite, maj: t.updated_at, lien: lienFil(t.project_id, t.id), principale };
    }
    const der = R.prepare(`SELECT content, meta FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`).get(t.id);
    if (!der) return null;
    const st = statutFinTour(der);
    let demande = null; try { demande = R.prepare(`SELECT id, titre FROM demandes WHERE thread_id = ? AND statut = 'ouverte' ORDER BY id LIMIT 1`).get(t.id) || null; } catch {}
    const etat = demande ? 'bloque' : st.statut === 'termine' ? 'fini' : st.statut;
    return { id: t.id, titre: t.title, etat, phrase: phraseResultat(der.content, { sauter: Number(metaDe(der).parole?.avancement) || 0 }) || st.ligne, demande, maj: t.updated_at, lien: lienFil(t.project_id, t.id), principale };
  }

  /** Instantané pour la consigne du bot : la principale, puis les fils (au travail, bloqués, en échec, finis récemment). */
  function instantane({ racine = 'jacquard', max = 15 } = {}) {
    const l = etatDesFils({ racine, limite: 60 });
    const rang = { travaille: 0, bloque: 1, echec: 2, interrompu: 3, pas_fini: 4, attend: 5, de_cote: 6, fini: 7 };
    const pr = l.find(x => x.principale);
    const fils = l.filter(x => !x.principale).sort((a, b) => (rang[a.etat] ?? 9) - (rang[b.etat] ?? 9) || String(b.maj).localeCompare(String(a.maj))).slice(0, max);
    const ligne = x => `- ${x.principale ? 'Conversation principale' : `« ${nomCourt(x.titre)} »`} (fil ${x.id}) : ${x.etat === 'travaille' ? 'au travail' : phraseSimple({ titre: x.titre, etat: x.etat, phrase: x.phrase, demande: x.demande, principale: x.principale }).replace(/^(La conversation principale|« [^»]* ») /, '')} [dernière activité ${String(x.maj || '').slice(0, 16).replace('T', ' ')}]`;
    return [pr ? ligne(pr) : '- Conversation principale : rien pour l’instant', ...fils.map(ligne)].join('\n');
  }

  /** Consigne ajoutée à chaque tour du bot (extraSystem) : prompts/bot.md + id de la principale + état des fils + messagerie. */
  function consigneTour(thread) {
    const proprio = proprioDe(thread.id) || 'proprio';
    const racine = racineDe(thread.project_id);
    let pr = null; try { pr = db.coordinatorThread(racine); } catch {}
    const parts = [consigne().trim(),
      `## Conversation principale (développement)\nFil ${pr?.id || 'introuvable'}. Pour lui passer un travail : ecrire_a_un_fil avec fil = "${pr?.id || ''}", message_proprio = true (le message de l’utilisateur est recopié tel quel), attend_reponse = true.`,
      `## Où en sont les travaux (état calculé par Jacquard, ${new Date(maintenant()).toISOString().slice(0, 16).replace('T', ' ')} UTC)\n${instantane({ racine })}`];
    if (messagerie) { try { const m = messagerie(proprio); if (m) parts.push(m); } catch (e) { journal(`Bot : aperçu de la messagerie indisponible (${e.message})`); } }
    return parts.filter(Boolean).join('\n\n');
  }

  // ---------------------------------------------------------------- Traducteur (fin de tour → une phrase dans le bot)
  function poster(proprio, contenu, meta = {}) {
    const l = ligneBot(proprio); if (!l) return null;
    const t = db.getThread(l.thread_id); if (!t || t.archive) return null;
    // Vraie réponse de conversation (bulle de l'assistant, markdown) : une ligne « user » de Jacquard s'affiche en ligne système repliée.
    const m = db.addMessage({ thread_id: t.id, role: 'assistant', author: 'jacquard', content: contenu, meta: { automatique: true, action: false, ...meta } });
    runner.emit?.({ type: 'message', thread_id: t.id, project_id: t.project_id, message: m });
    return m;
  }
  /** Ligne dans le message de regroupement du bot (remplacée pour un même fil), sinon nouveau message. */
  function ecrireLigne(proprio, fil, ligne) {
    const l = ligneBot(proprio); if (!l) return null;
    const t = db.getThread(l.thread_id); if (!t || t.archive) return null;
    const der = R.prepare(`SELECT * FROM messages WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(t.id);
    const md = metaDe(der);
    const min = reglagesDe(proprio).regroupement_min;
    if (der && md.bot_resumes && maintenant() - Date.parse(der.created_at || 0) < Math.max(min, 1) * 60e3 * 6) {
      const lignes = regrouper(md.bot_resumes, fil, ligne);
      R.prepare(`UPDATE messages SET content = ?, meta = ? WHERE id = ?`).run(Object.values(lignes).join('\n'), JSON.stringify({ ...md, bot_resumes: lignes }), der.id);
      runner.emit?.({ type: 'message_maj', thread_id: t.id, project_id: t.project_id, id: der.id });
      return { message: der.id, regroupe: true };
    }
    const m = poster(proprio, ligne, { bot_resumes: { [fil]: ligne } });
    return m ? { message: m.id, regroupe: false } : null;
  }

  async function reformulerSiBesoin(proprio, phrase) {
    const r = reglagesDe(proprio);
    if (!appeler || !r.reformuler || !estTechnique(phrase)) return phrase;
    const now = maintenant();
    while (reformulations.length && now - reformulations[0] > 3600e3) reformulations.shift();
    if (reformulations.length >= r.reformulations_heure) return phrase;
    reformulations.push(now);
    try { const rep = await appeler({ systeme: SYSTEME_REFORMULER, prompt: phrase.slice(0, 600) }); return reformulationPropre(rep?.text) || phrase; } catch { return phrase; }
  }

  /** Fin d'un tour d'un fil ou de la principale : la phrase simple pour le bot du propriétaire (si elle est à dire). */
  async function signalerFin(id) {
    const t = db.getThread(id);
    if (!t || estBot(id) || t.incognito || t.archive || runner.running?.has?.(id)) return null;
    if (t.kind === 'tache') return null;
    const racine = racineDe(t.project_id);
    const bots = tousLesBots().filter(b => racineDe(b.project_id) === racine); // le bot de chaque personne vit dans SA racine
    if (!bots.length) return null;
    try { if (db.filDeLigneePrivee?.(t) || db.ancestors(t.project_id).some(a => a.sensible)) return null; } catch {}
    if (t.kind === 'coordinateur' && db.getProject?.(t.project_id)?.parent_id) return null; // Pilotes : leurs fils suffisent
    const e = decrire(t);
    if (!e || e.etat === 'travaille') return null;
    if (e.suite) return null;
    const out = [];
    for (const b of bots) {
      const cle = `${b.proprio}:${id}`;
      const r = reglagesDe(b.proprio);
      if (!aSignaler({ etat: e.etat, dernier: derniersSignaux.get(cle), maintenant: maintenant(), min: r.regroupement_min })) continue;
      derniersSignaux.set(cle, { etat: e.etat, le: maintenant() });
      const phrase = await reformulerSiBesoin(b.proprio, e.phrase || '');
      const ligne = `${phraseSimple({ titre: e.titre, etat: e.etat, phrase, demande: e.demande, principale: e.principale })} — [ouvrir](${String(e.lien).replace(/^\//, '')})`;
      ecrireLigne(b.proprio, id, ligne);
      out.push(ligne);
    }
    return out;
  }

  /** Blocage en plein tour (accord demandé) : même phrase que signalerFin, le fil peut encore « travailler ». */
  async function signalerBlocage(id) {
    const t = db.getThread(id); if (!t || estBot(id) || t.incognito || t.archive) return null;
    let d = null; try { d = R.prepare(`SELECT id, titre FROM demandes WHERE thread_id = ? AND statut = 'ouverte' ORDER BY id DESC LIMIT 1`).get(id) || null; } catch {}
    if (!d) return null;
    try { if (db.filDeLigneePrivee?.(t) || db.ancestors(t.project_id).some(a => a.sensible)) return null; } catch {}
    const racine = racineDe(t.project_id);
    const principale = t.kind === 'coordinateur' && !db.getProject?.(t.project_id)?.parent_id;
    const out = [];
    for (const b of tousLesBots().filter(b => racineDe(b.project_id) === racine)) {
      const cle = `${b.proprio}:${id}`;
      if (!aSignaler({ etat: 'bloque', dernier: derniersSignaux.get(cle), maintenant: maintenant(), min: reglagesDe(b.proprio).regroupement_min })) continue;
      derniersSignaux.set(cle, { etat: 'bloque', le: maintenant() });
      const ligne = `${phraseSimple({ titre: t.title, etat: 'bloque', demande: d, principale })} — [ouvrir](${String(lienFil(t.project_id, t.id)).replace(/^\//, '')})`;
      ecrireLigne(b.proprio, id, ligne); out.push(ligne);
    }
    return out;
  }

  /** Événements du runner : fin de tour (busy=false) → signalerFin après un court délai (suites automatiques d'abord). */
  function surEvenement(ev) {
    if (ev?.type === 'busy' && ev.busy === false && ev.thread_id && !estBot(ev.thread_id)) {
      const m = setTimeout(() => { signalerFin(ev.thread_id).catch(e => journal(`Bot : résumé non écrit (${e.message})`)); }, attenteMs);
      m.unref?.();
    }
    // Accord demandé en plein tour (carte « permission ») : le fil se bloque sans finir son tour.
    const bloque = ev?.type === 'permission' ? ev.permission?.thread_id : ev?.type === 'demande' && ev.nouvelle ? ev.thread_id : null;
    if (bloque && !estBot(bloque)) {
      const m = setTimeout(() => { signalerBlocage(bloque).catch(() => {}); }, attenteMs + 200);
      m.unref?.();
    }
  }

  return { filDe, estBot, proprioDe, reglagesDe, regler, etatDesFils, instantane, consigneTour, poster, ecrireLigne, signalerFin, signalerBlocage, surEvenement, demandeDePoint };
}
