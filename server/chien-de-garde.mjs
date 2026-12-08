// Chien de garde (01/12, demande de l’utilisateur : « si j'avais pas regardé, ça n'avancerait pas. Jacquard ne devra pas avoir ce
// problème. ») : le travail n'avance plus seulement parce que l’utilisateur regarde.
//
// Un passage régulier (toutes les 5 min par défaut, réglable : jacquard.yaml / local.yaml › chien_de_garde) regarde chaque fil
// (conversation principale, Pilotes, fils, sous-fils, tâches) et, sans appeler de modèle :
//   - un fil INACTIF qui a encore du travail prévu — messages en file non partis, message de l’utilisateur resté sans réponse,
//     plan du fil avec des étapes non cochées, suite automatique annoncée mais jamais partie, tâche « à faire » déjà lancée
//     (ou dont l'étape précédente est faite) que plus rien ne fera partir, compte rendu d'un sous-fil fini jamais repris par
//     son parent, réveil arrivé à échéance — ET qui n'attend pas l’utilisateur (aucune demande ouverte, pas de question en fin de
//     réponse, pas de tâche bloquée) ET qui n'a pas été arrêté (« Tout arrêter », arrêt d'arbre, Échap, arreter_fil) →
//     relancé sur son élément suivant par un tour automatique court (« Continue : étape suivante « X » ») ;
//   - borné : au plus `relances_max` relances d'affilée SANS PROGRÈS par fil (progrès = le travail restant a changé :
//     étape cochée, file vidée, réponse donnée…), puis le fil est noté « bloqué » au lieu de boucler ;
//   - un fil bloqué (relances sans progrès, échecs répétés, plafond ou pause du filet, réveil en retard) va dans une liste
//     groupée rendue dans le point du matin ; dans « T'attend » seulement si l’utilisateur peut le débloquer (relances sans
//     progrès : une carte « Reprendre », du même type que la pause du filet).
// Rien ne repart dans un fil arrêté : la garde d'arrêt du moteur (orchestration.gardeArret) refuse de toute façon un tour
// automatique d'un fil arrêté ; le chien garde en plus sa propre trace des arrêts (table chien_fils), qui survit au
// redémarrage, et ne relance qu'après un nouveau message de l’utilisateur dans le fil.
// La boucle du Pilote Évolution est un réglage à part : quand elle est coupée, ses fils ne sont pas relancés (exclure).

export const REGLAGES_CHIEN = {
  actif: true,
  intervalle_s: 300,       // un passage toutes les 5 min
  inactif_min: 3,          // un fil n'est « inactif » qu'après 3 min sans aucun message ni tour
  relances_max: 3,         // relances d'affilée sans progrès, puis « bloqué »
  echecs_max: 3,           // derniers tours tous en échec : « bloqué » (échecs répétés), pas de relance
  fenetre_h: 24,           // seuls les fils actifs ces dernières 24 h sont regardés
  max_par_passage: 3,      // au plus 3 relances par passage (charge sobre)
  enfants_fenetre_h: 6,    // comptes rendus de sous-fils regardés sur 6 h
  reveil_retard_min: 3,    // réveil dû depuis plus de 3 min et pas parti
  sous_fil_muet_min: 15,   // sous-fil sans aucune réponse depuis 15 min → signalé et relancé (fiche 9)
  depuis: null,            // date ISO : rien d'avant n'est regardé (banc réel : seulement ce que le banc a créé)
  // Fils autonomes (Pilote Évolution, 07/12 : Q215 l'a laissé en pause de 5 h à 11 h en attendant un clic) : après relances_max
  // relances sans progrès (ou le même blocage redit), PAS de carte « Reprendre » : relance longue (attente croissante, la
  // dernière valeur se répète) sur un AUTRE moteur, à tour de rôle, avec la raison notée dans le journal.
  autonome_attentes_min: [30, 60, 120],
  autonome_moteurs: ['antigravity:', 'claude:opus', 'claude:sonnet'],
};

import { memeBlocage, causeDe } from './meme-blocage.mjs';
import { remplacantDe } from './remplacement-fil.mjs';
import { REPRISE_FILET_MIN } from './filet.mjs';

const ISO = ms => new Date(ms).toISOString();
const metaDe = m => { try { return typeof m?.meta === 'string' ? JSON.parse(m.meta || '{}') || {} : m?.meta || {}; } catch { return {}; } };
const finitParQuestion = c => { const l = String(c || '').trim().split('\n').map(x => x.trim()).filter(Boolean); return /\?\s*\**\s*$/.test(l.at(-1) || ''); };
const court = (s, n = 120) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const RE_NON_VERIFIE = /Non\s+vérifié\s+par\s+(?:Jacquard|Jacquard)/i;
const RE_STATUT_BILAN = /statut\**\s*(?:final)?\s*\**\s*[:：]\s*\**\s*(termin[ée]e?|fini|pas\s+fini|pas\s+termin[ée]e?|incomplet|bloqu[ée]e?|en\s+cours)/gi;
const RE_MSG_STOP = /^(?:(?:jacquard|gervais|ok|bon|hé|eh|hey)[\s,.:!-]+)?(?:stop(?:pe|pez)?|arr[eê]te(?:z)?(?:[\s-]+(?:toi|vous|ça|ca|tout|le\s+fil|ce\s+fil|de\s+relancer|les\s+relances))?|tout\s+arr[eê]ter|laisse\s+tomber|annule(?:z)?(?:\s+tout)?)(?:[\s,]+(?:stp|svp|merci|s['’]il\s+te\s+pla[iî]t|maintenant|tout\s+de\s+suite))?[\s.!?,…]*$/i;

/** Message court de l’utilisateur demandant l'arrêt du fil (« stop », « arrête », « arrête-toi », etc.). Fonction pure. */
export function estMessageStop(s) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > 0 && t.length <= 80 && RE_MSG_STOP.test(t);
}

/** Le fil est-il déjà terminé (resolu_le, meta.fin.statut = termine, ou bilan « Statut : TERMINÉ / FINI » sans refus de preuve) ? Fonction pure. */
export function filTermine(t, der) {
  if (t?.resolu_le) return true;
  if (!der || der.role !== 'assistant') return false;
  const md = metaDe(der);
  const c = String(der.content || '');
  if (md.echec || md.interrompu || md.suite_auto || md.fin?.suite) return false;
  if (md.fin?.statut === 'pas_fini' || md.preuve?.ok === false || md.preuve?.refuse || RE_NON_VERIFIE.test(c)) return false;
  if (md.fin?.statut === 'termine' || md.fin?.bilan === 'termine') return true;
  let dernier = null;
  for (const m of c.matchAll(RE_STATUT_BILAN)) dernier = m[1];
  return !!(dernier && !/pas|incomplet|bloqu|en\s+cours/i.test(dernier));
}

/** Progrès réel entre deux signatures : pour un plan, seul un nombre d'étapes « faits » strictement supérieur compte. */
function aProgresse(prev, cur) {
  if (!prev || !cur || prev === cur) return false;
  const mp = /^plan:(\d+)/.exec(prev), mc = /^plan:(\d+)/.exec(cur);
  if (mp && mc) return Number(mc[1]) > Number(mp[1]);
  return true;
}

/** Étape suivante d'un plan : { texte, numero, total, faits } ou null (plan fini ou absent). Fonction pure. */
export function etapeSuivante(items) {
  const l = Array.isArray(items) ? items : [];
  const actif = l.findIndex(x => x.etat === 'en_cours');
  const i = actif >= 0 ? actif : l.findIndex(x => x.etat === 'a_faire');
  if (i < 0) return null;
  return { texte: l[i].texte, numero: i + 1, total: l.length, faits: l.filter(x => x.etat === 'fait').length };
}

/** Consigne du tour de relance (courte : le fil a déjà toute la demande plus haut). */
export function consigneRelance(w) {
  const fin = 'Ne refais pas ce qui est déjà fait. Si cette étape est bloquée ou attend l’utilisateur, dis-le en une ligne au lieu de recommencer.';
  if (w.raison === 'plan') return `Continue : étape suivante « ${court(w.etape.texte, 160)} » (${w.etape.numero}/${w.etape.total} de ton plan). (Relance automatique de Jacquard : ton plan a encore des étapes non faites et rien ne t'attend. Fais cette étape, coche-la dans ton plan, puis continue ou rends compte. ${fin})`;
  if (w.raison === 'message') return `Continue : réponds au dernier message de l’utilisateur, juste au-dessus. (Relance automatique de Jacquard : il est resté sans réponse. ${fin})`;
  if (w.raison === 'sous_fil_muet') return `Continue : tu n'as rien rendu depuis ${w.minutes || 15} min sur la demande ci-dessus. (Relance automatique de Jacquard : rends un compte rendu court ou dis clairement ce qui bloque. ${fin})`;
  if (w.raison === 'suite') return `Continue : la suite que tu avais annoncée n'est pas partie. (Relance automatique de Jacquard : reprends là où tu en étais, la demande est plus haut. ${fin})`;
  return `Continue. (Relance automatique de Jacquard. ${fin})`;
}

/**
 * Relance longue d'un fil autonome (Pilote) bloqué sans progrès : palier n (1, 2, …) → { attente_min, sel }.
 * L'attente croît puis se répète ; le moteur tourne dans la liste. Fonction pure.
 */
export function palierAutonome(n, C = REGLAGES_CHIEN) {
  const att = Array.isArray(C.autonome_attentes_min) && C.autonome_attentes_min.length ? C.autonome_attentes_min : REGLAGES_CHIEN.autonome_attentes_min;
  const mot = Array.isArray(C.autonome_moteurs) && C.autonome_moteurs.length ? C.autonome_moteurs : REGLAGES_CHIEN.autonome_moteurs;
  const i = Math.max(1, n | 0) - 1;
  return { attente_min: Number(att[Math.min(i, att.length - 1)]) || 30, sel: String(mot[i % mot.length] || 'auto') };
}

/** Consigne d'une relance longue (palier) : même étape, autre moteur, et jamais d'arrêt sur une question si une option est faisable. */
export function consigneRelanceLongue(w, { palier, sel, raison }) {
  return `${consigneRelance(w)}\n\n(Relance longue n° ${palier} de Jacquard, sur un autre moteur (${sel}) : ${raison}. Reprends en regardant l'étape autrement. Si une partie attend vraiment l’utilisateur, fais tout ce qui est faisable sans lui, puis pose UNE seule carte pour le reste et passe à l'étape suivante.)`;
}

export function createChienDeGarde({ db, runner, orchestration = null, planFil = null, reglages = () => ({}), maintenant = () => Date.now(),
  exclure = () => false, autonome = () => false, ouvrirDemande = null, reveillerParent = null, verifierReveils = null, actifInstance = () => true,
  lienFil = (p, t) => `#/p/${encodeURIComponent(p)}/t/${t}` }) {
  const R = db.raw;
  R.exec(`CREATE TABLE IF NOT EXISTS chien_fils (cle TEXT PRIMARY KEY, thread_id TEXT, task_id INTEGER, signature TEXT, relances INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, derniere_relance TEXT, bloque_raison TEXT, bloque_detail TEXT, bloque_le TEXT, arrete_le TEXT, maj_le TEXT, arrete_msg INTEGER, bloque_msg INTEGER)`);
  R.exec(`CREATE TABLE IF NOT EXISTS chien_relances (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT, task_id INTEGER, raison TEXT, texte TEXT, at TEXT NOT NULL)`);
  R.exec(`CREATE TABLE IF NOT EXISTS chien_etat (cle TEXT PRIMARY KEY, valeur TEXT)`);
  const tous = (sql, ...a) => { try { return R.prepare(sql).all(...a); } catch { return []; } };
  const un = (sql, ...a) => { try { return R.prepare(sql).get(...a) || null; } catch { return null; } };
  const lireEtat = c => { try { return JSON.parse(un(`SELECT valeur FROM chien_etat WHERE cle = ?`, c)?.valeur || 'null'); } catch { return null; } };
  const ecrireEtat = (c, v) => R.prepare(`INSERT INTO chien_etat(cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur`).run(c, JSON.stringify(v));
  const cfg = () => {
    let r = {}; try { r = reglages() || {}; } catch {}
    const c = { ...REGLAGES_CHIEN, ...r };
    const o = lireEtat('interrupteur'); if (o && typeof o.actif === 'boolean') c.actif = o.actif;
    // « depuis » borne la fenêtre (fenetre_h et enfants_fenetre_h sont raccourcies jusqu'à cette date).
    const d = c.depuis ? Date.parse(c.depuis) : NaN;
    if (Number.isFinite(d)) { const h = Math.max(0, (maintenant() - d) / 3600e3); c.fenetre_h = Math.min(c.fenetre_h, h); c.enfants_fenetre_h = Math.min(c.enfants_fenetre_h, h); }
    return c;
  };
  const ligne = cle => un(`SELECT * FROM chien_fils WHERE cle = ?`, cle);
  const maj = (cle, champs) => {
    const l = ligne(cle) || { cle };
    const x = { ...l, ...champs, maj_le: ISO(maintenant()) };
    R.prepare(`INSERT INTO chien_fils(cle, thread_id, task_id, signature, relances, total, derniere_relance, bloque_raison, bloque_detail, bloque_le, arrete_le, maj_le, arrete_msg, bloque_msg)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(cle) DO UPDATE SET thread_id = excluded.thread_id, task_id = excluded.task_id, signature = excluded.signature,
      relances = excluded.relances, total = excluded.total, derniere_relance = excluded.derniere_relance, bloque_raison = excluded.bloque_raison,
      bloque_detail = excluded.bloque_detail, bloque_le = excluded.bloque_le, arrete_le = excluded.arrete_le, maj_le = excluded.maj_le,
      arrete_msg = excluded.arrete_msg, bloque_msg = excluded.bloque_msg`)
      .run(cle, x.thread_id ?? null, x.task_id ?? null, x.signature ?? null, x.relances || 0, x.total || 0, x.derniere_relance ?? null, x.bloque_raison ?? null, x.bloque_detail ?? null, x.bloque_le ?? null, x.arrete_le ?? null, x.maj_le, x.arrete_msg ?? null, x.bloque_msg ?? null);
    return x;
  };
  const journal = (texte, t = null, niveau = 'info') => { try { runner.logActivity?.({ project_id: t?.project_id || null, thread_id: t?.id || null, agent: 'chien de garde', texte, niveau }); } catch {} };

  // ---------------------------------------------------------------- Ce que le fil fait ou attend
  const enFile = id => !!un(`SELECT 1 x FROM orch_file WHERE thread_id = ?`, id);
  const travaille = id => runner.running?.has?.(id) || enFile(id) || (() => { try { return ['en_cours', 'file'].includes(orchestration?.etat?.(id)); } catch { return false; } })();
  // Comparaisons par numéro de message (pas par heure : insensible aux horloges).
  const dernierUtilisateur = id => un(`SELECT id, content, created_at FROM messages WHERE thread_id = ? AND author = 'proprio' ORDER BY id DESC LIMIT 1`, id);
  const dernierMsg = id => un(`SELECT MAX(id) n FROM messages WHERE thread_id = ?`, id)?.n || 0;
  /** Le fil a-t-il été arrêté (et l’utilisateur n'y a pas écrit depuis) ? Rend la raison, ou null. */
  function arrete(t, der) {
    const m = dernierUtilisateur(t.id);
    if (m && estMessageStop(m.content)) return 'arrêté (« stop » de l’utilisateur)';
    try { if (orchestration?.estBloque?.(t.id)) return 'arrêté (« Tout arrêter » ou arrêt de son arbre)'; } catch {}
    const l = ligne(`fil:${t.id}`);
    if (l?.arrete_le && !(m && m.id > (l.arrete_msg || 0))) return 'arrêté (« Tout arrêter » ou arrêt de son arbre)';
    if (t.etat_orch === 'arrete') {
      const msg = un(`SELECT id FROM messages WHERE thread_id = ? AND meta LIKE '%"orchestration":{"arret"%' ORDER BY id DESC LIMIT 1`, t.id);
      if (!m || !msg || m.id < msg.id) return 'arrêté (arreter_fil ou arrêt de son arbre)';
    }
    // Échap (bouton Arrêter) : le dernier tour a été coupé par un arrêt, et l’utilisateur n'a rien écrit depuis.
    if (der && metaDe(der).interrompu === 'arret' && !(m && m.id > der.id)) return 'interrompu par un arrêt (Échap)';
    return null;
  }
  // Une carte de décision NON bloquante (le fil a continué sur l'option recommandée) n'attend pas l’utilisateur (comme cycle-fil).
  // Fil autonome (Pilote) : la carte « Reprendre » du chien lui-même ne le retient pas (relance longue à la place).
  function demandesBloquantes(id, auto = false) {
    return tous(`SELECT id, cle, type, titre, detail FROM demandes WHERE thread_id = ? AND statut = 'ouverte'`, id).filter(d => {
      if (auto && String(d.cle || '').startsWith(`pause:${id}:chien`)) return false;
      if (d.type !== 'choix') return true;
      try { const mid = JSON.parse(d.detail || '{}').message; const mm = mid && un(`SELECT meta FROM messages WHERE id = ?`, mid); return !!metaDe(mm).choix?.attend; } catch { return true; }
    });
  }
  /**
   * Pourquoi ne PAS relancer ce fil maintenant : { raison, bloque?: { raison, detail, proprio } } ou null (il peut l'être).
   * bloque = à noter dans la liste des bloqués (point du matin, et « T'attend » si proprio = true).
   */
  function frein(t, C, now) {
    if (!t || t.archive) return { raison: 'archivé' };
    try { if (exclure({ thread: t })) return { raison: 'exclu (boucle coupée)' }; } catch {}
    if (travaille(t.id)) return { raison: 'travaille' };
    const der = un(`SELECT id, content, meta, created_at FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`, t.id);
    const a = arrete(t, der); if (a) return { raison: a };
    // Fil remplacé par un fil plus récent qui a reçu la même demande (03/12, server/remplacement-fil.mjs) : jamais relancé.
    { let rp = null; try { rp = remplacantDe(db.raw, t); } catch {} if (rp) return { raison: `remplacé par ${rp.id.slice(0, 8)} (même demande)` }; }
    let auto = false; try { auto = !!autonome({ thread: t }); } catch {}
    if (demandesBloquantes(t.id, auto).length) return { raison: 'attend l’utilisateur (demande ouverte)' };
    if (un(`SELECT 1 x FROM tasks WHERE thread_id = ? AND etat IN ('bloque', 'attend_accord') LIMIT 1`, t.id)) return { raison: 'attend l’utilisateur (tâche bloquée)' };
    if (t.de_cote_jusqua && Date.parse(t.de_cote_jusqua) > now) return { raison: 'mis de côté' };
    if (un(`SELECT 1 x FROM rappels WHERE thread_id = ? AND fait = 0 AND quand > ? LIMIT 1`, t.id, ISO(now))) return { raison: 'attend un réveil' };
    const enfants = tous(`SELECT id FROM threads WHERE parent_thread_id = ?`, t.id);
    if (enfants.some(x => travaille(x.id))) return { raison: 'attend ses sous-fils' };
    // 08/12 (L’utilisateur : plus de filet en argent, le moins de sollicitations possible) : « budget atteint » n'existe plus
    // (levé tout de suite) ; une pause du filet de boucle est levée après REPRISE_FILET_MIN minutes, sans l’utilisateur.
    if (t.etat === 'budget_atteint' || t.etat === 'pause_filet') {
      const ev = un(`SELECT created_at, meta FROM messages WHERE thread_id = ? AND meta LIKE '%"pause_filet"%' ORDER BY id DESC LIMIT 1`, t.id);
      const depuis = ev ? now - (Date.parse(ev.created_at) || now) : 0; // sans notice de pause : rien de sûr, on n'y touche pas
      // Pas de reprise seule pour « relancé sans avancer » (le relancer recréerait la boucle : le fil n'a plus rien à faire),
      // ni pour une pause de plus de 6 h (d'avant ce réglage : elle reste à l’utilisateur).
      const raison = metaDe(ev).pause_filet?.raison;
      if (t.etat === 'budget_atteint' || (depuis >= REPRISE_FILET_MIN * 60e3 && depuis < 6 * 3600e3 && raison !== 'relances')) {
        try { db.raw.prepare(`UPDATE threads SET etat = NULL WHERE id = ? AND etat = ?`).run(t.id, t.etat); runner.logActivity?.({ project_id: t.project_id, thread_id: t.id, agent: 'jacquard', texte: `Pause levée automatiquement (${t.etat === 'budget_atteint' ? 'plus de filet en argent' : `${REPRISE_FILET_MIN} min passées`}) : le fil reprend` }); t = { ...t, etat: null }; } catch {}
      }
    }
    if (['budget_atteint', 'pause_filet', 'pause'].includes(t.etat)) return { raison: 'en pause', bloque: { raison: 'plafond', detail: t.etat === 'budget_atteint' ? 'budget atteint' : 'mis en pause par le filet', proprio: false } };
    // Échecs répétés : les derniers tours ont tous échoué (hors arrêt propre).
    const runs = tous(`SELECT ok, arret FROM runs WHERE thread_id = ? ORDER BY id DESC LIMIT ?`, t.id, C.echecs_max);
    if (runs.length >= C.echecs_max && runs.every(r => !r.ok && !r.arret)) return { raison: 'échecs répétés', bloque: { raison: 'echecs', detail: `${C.echecs_max} derniers tours en échec`, proprio: false } };
    const dernier = un(`SELECT MAX(created_at) le FROM messages WHERE thread_id = ?`, t.id)?.le;
    const vie = runner.signesDeVie?.get?.(t.id) || 0;
    const actif = Math.max(Date.parse(dernier || 0) || 0, vie);
    if (now - actif < C.inactif_min * 60e3) return { raison: 'actif récemment' };
    // Réponse qui finit par une question (et rien de l’utilisateur depuis) : le fil attend l’utilisateur, même sans carte.
    const derUser = un(`SELECT created_at FROM messages WHERE thread_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1`, t.id);
    if (der && finitParQuestion(der.content) && !(derUser && derUser.created_at > der.created_at)) return { raison: 'attend l’utilisateur (question posée)' };
    return null;
  }

  /** Travail restant d'un fil : { raison, signature, etape?, texte } ou null. */
  function travailDe(t, now, C) {
    const mMat = dernierUtilisateur(t.id);
    if (mMat && estMessageStop(mMat.content)) return null;
    const att = tous(`SELECT id FROM messages_attente WHERE thread_id = ? AND etat = 'attente'`, t.id);
    const plan = (() => { try { return planFil?.lire?.(t.id) || null; } catch { return null; } })();
    // Plan récent seulement (un vieux plan abandonné n'est pas du travail en cours).
    const suivante = plan && now - Date.parse(plan.maj_le || 0) < C.fenetre_h * 3600e3 ? etapeSuivante(plan.items) : null;
    // Signature = le travail restant : elle change quand il y a progrès (étape cochée, nouveau message de l’utilisateur…).
    if (att.length) return { raison: 'file', signature: `file:${att.map(x => x.id).join(',')}`, texte: `${att.length} message(s) en file non parti(s)` };
    const der = un(`SELECT id, role, author, content, meta, created_at FROM messages WHERE thread_id = ? AND role IN ('user', 'assistant') ORDER BY id DESC LIMIT 1`, t.id);
    if (der && der.role === 'user' && der.author === 'proprio' && now - Date.parse(der.created_at) < C.fenetre_h * 3600e3) return { raison: 'message', signature: `message:${der.id}`, texte: 'message de l’utilisateur sans réponse' };
    if (t.parent_thread_id && der && ((der.role === 'user' && der.author !== 'proprio' && !/^⏹/.test(String(der.content || ''))) || (der.role === 'assistant' && String(der.content || '').trim() === '(réponse vide)'))) {
      const attMs = now - Date.parse(der.created_at);
      if (attMs >= (C.sous_fil_muet_min || 15) * 60e3 && attMs < C.fenetre_h * 3600e3) {
        const mins = Math.round(attMs / 60e3);
        return { raison: 'sous_fil_muet', signature: `muet:${der.id}`, minutes: mins, texte: `sous-fil sans réponse depuis ${mins} min` };
      }
    }
    if (suivante && t.kind !== 'tache' && !filTermine(t, der)) return { raison: 'plan', signature: `plan:${plan.faits}`, etape: suivante, texte: `étape suivante « ${court(suivante.texte, 80)} » (${suivante.numero}/${suivante.total})` };
    if (der && der.role === 'assistant') { const md = metaDe(der); if ((md.suite_auto || md.fin?.suite) && now - Date.parse(der.created_at) < C.fenetre_h * 3600e3) return { raison: 'suite', signature: 'suite', texte: 'suite automatique annoncée, jamais partie' }; }
    return null;
  }

  // ---------------------------------------------------------------- Bornes et bloqués
  function bloquer(cle, t, b, extra = {}) {
    const l = ligne(cle);
    if (l?.bloque_raison === b.raison) return false;
    maj(cle, { thread_id: t?.id ?? null, ...extra, bloque_raison: b.raison, bloque_detail: b.detail, bloque_le: ISO(maintenant()), bloque_msg: t ? dernierMsg(t.id) : null });
    if (t?.id && ['sans_progres', 'meme_blocage'].includes(b.raison)) {
      try { planFil?.arreter?.(t.id, 'arret'); } catch {}
    }
    journal(`Fil bloqué : ${b.detail}${b.proprio ? ' — carte « Reprendre » dans « T’attend »' : ' — noté pour le point du matin'}`, t, 'alerte');
    // Sous-fil bloqué (02/12) : le blocage remonte UNE fois au coordinateur, en « Bloqué », avec la cause et le geste.
    if (b.proprio && t?.parent_thread_id && orchestration?.signalerBloque) {
      try { orchestration.signalerBloque(t, { cause: b.cause || b.detail, geste: b.geste || 'lever la cause, puis « Reprendre » (carte dans « T’attend ») ou écrire dans le fil' }); } catch (e) { console.error('chien de garde (signal au parent)', e.message); }
    }
    if (b.proprio && t && ouvrirDemande) {
      try {
        const ouverte = un(`SELECT 1 x FROM demandes WHERE cle LIKE ? AND statut = 'ouverte' LIMIT 1`, `pause:${t.id}:chien%`);
        if (!ouverte) {
          const n = un(`SELECT COUNT(*) n FROM demandes WHERE cle LIKE ?`, `pause:${t.id}:chien%`)?.n || 0;
          const cleDem = n ? `pause:${t.id}:chien:${n + 1}` : `pause:${t.id}:chien`;
          ouvrirDemande(cleDem, { type: 'pause', project_id: t.project_id, thread_id: t.id, priorite: 'normale', titre: `Fil « ${court(t.title, 70)} » bloqué : ${b.detail}. Jacquard ne le relance plus tout seul.`, detail: { thread_id: t.id, raison: 'chien_de_garde', blocage: b.raison } });
        }
      } catch (e) { console.error('chien de garde (carte)', e.message); }
    }
    return true;
  }
  const debloquer = cle => { const l = ligne(cle); if (l && (l.bloque_raison || l.relances)) maj(cle, { relances: 0, bloque_raison: null, bloque_detail: null, bloque_le: null, signature: null }); };
  // Bloqué levé : l’utilisateur a écrit dans le fil depuis (hors « stop »), ou a répondu à la carte courante (« Reprendre »), ou le travail a progressé.
  function bloqueLeve(l, t, w = null) {
    if (!l?.bloque_raison) return true;
    const m = t ? dernierUtilisateur(t.id) : null;
    if (m && m.id > (l.bloque_msg || 0) && !estMessageStop(m.content)) return true;
    if (w && aProgresse(l.signature, w.signature)) return true;
    const d = t ? un(`SELECT statut, repondu_le FROM demandes WHERE cle LIKE ? ORDER BY id DESC LIMIT 1`, `pause:${t.id}:chien%`) : null;
    // Carte « Reprendre » traitée (après CE blocage). « Effacer » (statut ecartee) n'est PAS « Reprendre » : le fil reste arrêté (02/12, fil DCA
    // relancé 4 min après que l’utilisateur a effacé la carte, alors qu'attente.effacer promet « l'agent n'est pas relancé »).
    if (d && d.statut !== 'ouverte' && d.statut !== 'ecartee' && (!d.repondu_le || !l.bloque_le || d.repondu_le >= l.bloque_le)) return true;
    return false;
  }

  // ---------------------------------------------------------------- Relances
  const relancesFaites = [];
  function noterRelance(t, tache, raison, texte) {
    R.prepare(`INSERT INTO chien_relances(thread_id, task_id, raison, texte, at) VALUES (?, ?, ?, ?, ?)`).run(t?.id ?? null, tache ?? null, raison, String(texte || '').slice(0, 500), ISO(maintenant()));
  }
  function relancerFil(t, w, longue = null) {
    if (w.raison === 'file') {
      if (runner.relancerFile) return runner.relancerFile(t);
      return false;
    }
    const texte = longue ? consigneRelanceLongue(w, longue) : consigneRelance(w);
    const sel = longue?.sel || 'auto';
    // Fil délégué : par la file de l'orchestration (plafond de fils simultanés, compte rendu au parent à la fin).
    if (t.parent_thread_id && orchestration?.relancer) return longue ? orchestration.relancer(t, texte, { sel }) : orchestration.relancer(t, texte);
    runner.runTurn({ thread: t, sel, author: 'jacquard', text: texte }).catch(e => { try { runner.emit?.({ type: 'error', thread_id: t.id, project_id: t.project_id, error: e.message }); } catch {} });
    return true;
  }
  const plafondSimultanes = () => { try { return orchestration?.limites?.().simultanes_max || 8; } catch { return 8; } };

  // Comptes rendus de sous-fils finis que le parent n'a jamais reçus (ni relais, ni ligne qui cite le fil).
  function enfantsNonRepris(now, C) {
    const depuis = ISO(now - C.enfants_fenetre_h * 3600e3), avant = ISO(now - C.inactif_min * 60e3);
    const wf = new Set(tous(`SELECT etapes FROM workflow_runs WHERE debut >= ?`, ISO(now - 3 * 86400e3)).flatMap(r => { try { return JSON.parse(r.etapes || '[]').map(e => e.fil).filter(Boolean); } catch { return []; } }));
    const out = [];
    for (const c of tous(`SELECT t.* FROM threads t WHERE t.parent_thread_id IS NOT NULL AND t.archive = 0 AND t.updated_at >= ?`, depuis)) {
      if (wf.has(c.id) || travaille(c.id)) continue;
      const der = un(`SELECT id, content, meta, created_at FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`, c.id);
      if (!der || der.created_at < depuis || der.created_at > avant) continue;
      const md = metaDe(der); if (md.suite_auto || md.fin?.suite || md.preuve?.en_cours) continue;
      // 01/12 (oral d'anglais) : l’utilisateur est allé lui-même dans le sous-fil et y a écrit ; la réponse lui était destinée
      // et il l'a lue sur place. La recopier au parent (« compte rendu repris : il n'était jamais arrivé ») encombrait la
      // conversation principale d'un compte rendu déjà vu. Seule une réponse à un agent (parent, Jacquard) est relayée.
      const question = un(`SELECT role, author FROM messages WHERE thread_id = ? AND id < ? AND role = 'user' ORDER BY id DESC LIMIT 1`, c.id, der.id);
      if (question?.author === 'proprio') continue;
      if (arrete(c, der)) continue;
      try { if (orchestration?._retours?.get?.(c.parent_thread_id)?.some?.(x => x.tid === c.id)) continue; } catch {}
      const p = db.getThread(c.parent_thread_id); if (!p || p.archive) continue;
      const cite = un(`SELECT 1 x FROM messages WHERE thread_id = ? AND created_at >= ? AND content LIKE ? LIMIT 1`, p.id, der.created_at, `%${c.id}%`);
      if (cite) continue;
      out.push({ enfant: c, parent: p, message: der });
    }
    return out;
  }

  let dernierPassage = lireEtat('dernier_passage') || null, enCoursPassage = false;
  /**
   * Un passage. Rend { relances: [...], bloques: [...], ignores: n } (pour les tests, le journal et l'interface).
   * forcer : passe même si le chien est coupé (bouton « Passer maintenant »).
   */
  function passage({ forcer = false } = {}) {
    const C = cfg();
    if ((!C.actif && !forcer) || enCoursPassage) return { relances: [], bloques: [], ignores: 0, coupe: !C.actif };
    enCoursPassage = true;
    const now = maintenant(), faits = [], bloques = [];
    let ignores = 0, budget = Math.max(0, Number(C.max_par_passage) || 0);
    try {
      const depuis = ISO(now - C.fenetre_h * 3600e3);
      // 0. Réveils arrivés à échéance et pas partis : le vérificateur des réveils est relancé une fois ; ce qui reste est noté.
      const retard = ISO(now - C.reveil_retard_min * 60e3);
      if (un(`SELECT 1 x FROM rappels WHERE fait = 0 AND quand <= ? LIMIT 1`, retard) && verifierReveils) { try { verifierReveils(); } catch (e) { console.error('chien de garde (réveils)', e.message); } }
      for (const r of tous(`SELECT id, thread_id, texte FROM rappels WHERE fait = 0 AND quand <= ? AND quand >= ?`, retard, depuis)) {
        const t = db.getThread(r.thread_id);
        if (bloquer(`reveil:${r.id}`, t, { raison: 'reveil', detail: `réveil #${r.id} dû et pas parti (« ${court(r.texte, 60)} »)`, proprio: false })) bloques.push({ fil: r.thread_id, raison: 'reveil' });
      }
      // 1. Fils : travail restant, freins, bornes.
      const ids = new Set([
        ...tous(`SELECT thread_id id FROM plans_fil WHERE maj_le >= ?`, depuis).map(r => r.id),
        ...tous(`SELECT DISTINCT thread_id id FROM messages_attente WHERE etat = 'attente'`).map(r => r.id),
        ...tous(`SELECT t.id FROM threads t JOIN messages m ON m.id = (SELECT MAX(id) FROM messages WHERE thread_id = t.id AND role IN ('user', 'assistant'))
          WHERE t.archive = 0 AND m.created_at >= ? AND ((m.role = 'user' AND m.author = 'proprio') OR (t.parent_thread_id IS NOT NULL AND COALESCE(t.etat_orch, '') != 'arrete' AND ((m.role = 'user' AND m.author != 'proprio') OR (m.role = 'assistant' AND TRIM(m.content) = '(réponse vide)'))) OR (m.role = 'assistant' AND (m.meta LIKE '%"suite_auto"%' OR m.meta LIKE '%"suite":true%')))`, depuis).map(r => r.id),
        ...tous(`SELECT thread_id id FROM chien_fils WHERE bloque_raison IS NOT NULL AND thread_id IS NOT NULL`).map(r => r.id),
      ]);
      const candidats = [];
      for (const id of ids) {
        const t = db.getThread(id); if (!t) continue;
        const cle = `fil:${id}`;
        let l = ligne(cle);
        const mMat = dernierUtilisateur(id);
        if (mMat && estMessageStop(mMat.content)) {
          if (!travaille(id)) {
            try { planFil?.arreter?.(id, 'arret'); } catch {}
            if (!l?.arrete_le || (l.arrete_msg || 0) < mMat.id) noterArret([id]);
          }
          ignores++;
          continue;
        }
        const w = travailDe(t, now, C);
        if (!w) { if (l && (l.relances || l.bloque_raison)) debloquer(cle); continue; }
        const f = frein(t, C, now);
        // Blocage passager (pause, échecs) : levé dès que sa cause a disparu. Relances sans progrès : levé par l’utilisateur ou un progrès.
        if (l?.bloque_raison && (['sans_progres', 'meme_blocage'].includes(l.bloque_raison) ? bloqueLeve(l, t, w) : f?.bloque?.raison !== l.bloque_raison)) { debloquer(cle); l = ligne(cle); }
        if (f) {
          ignores++;
          if (f.bloque && bloquer(cle, t, f.bloque)) bloques.push({ fil: id, raison: f.bloque.raison });
          continue;
        }
        // Fil autonome (Pilote) : jamais en pause sur un clic. Un ancien blocage « sans progrès / même blocage » (d'avant ce
        // réglage) est levé ; le compteur est gardé, la relance longue prend le relais.
        let auto = false; try { auto = !!autonome({ thread: t }); } catch {}
        if (auto && ['sans_progres', 'meme_blocage'].includes(l?.bloque_raison)) {
          maj(cle, { bloque_raison: null, bloque_detail: null, bloque_le: null }); l = ligne(cle);
          // Sa carte « Reprendre » encore ouverte n'a plus d'objet : fermée par Jacquard (raison notée), pour ne pas attendre un clic.
          for (const d of tous(`SELECT id, cle FROM demandes WHERE cle LIKE ? AND statut = 'ouverte'`, `pause:${id}:chien%`)) {
            try { R.prepare(`UPDATE demandes SET statut = 'repondue', reponse = ?, repondu_le = ? WHERE id = ? AND statut = 'ouverte'`).run('levée par Jacquard : fil du Pilote, relance longue sur un autre moteur au lieu d’attendre un clic', ISO(now), d.id); runner.emit?.({ type: 'demande', cle: d.cle, statut: 'repondue', id: d.id, thread_id: id }); } catch {}
          }
          journal(`Ancien blocage « ${l?.bloque_raison || 'sans progrès'} » levé : fil du Pilote, plus de pause sur un clic (relance longue à la place)`, t);
        }
        if (l?.bloque_raison) { ignores++; continue; }
        // Progrès réel depuis la dernière relance ? → le compteur repart de zéro.
        const relances = l && aProgresse(l.signature, w.signature) ? 0 : (l?.relances || 0);
        // Même blocage redit (02/12) : après une relance, les deux dernières réponses disent la même chose (même étape,
        // même cause) → bloqué tout de suite, sans attendre relances_max ; une seule remontée au coordinateur.
        let meme = null;
        if (relances >= 1) {
          const d2 = tous(`SELECT content FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 2`, id);
          if (d2.length === 2 && memeBlocage(d2[0].content, d2[1].content)) {
            const cause = causeDe(d2[0].content);
            const b = { raison: 'meme_blocage', detail: `même blocage redit après relance (${w.texte}) : ${causeDe(d2[0].content, 160)}`, proprio: true, cause };
            if (!auto) {
              if (bloquer(cle, t, b, { relances })) bloques.push({ fil: id, raison: b.raison });
              continue;
            }
            meme = b;
          }
        }
        if (auto && (meme || relances >= C.relances_max)) {
          // Relance longue : palier n = relances au-delà de la borne (+1) ; attente depuis la dernière relance, autre moteur.
          const palier = Math.max(1, relances - C.relances_max + 1);
          const p = palierAutonome(palier, C);
          const depuisDer = l?.derniere_relance ? now - Date.parse(l.derniere_relance) : Infinity;
          if (depuisDer < p.attente_min * 60e3) { ignores++; continue; }
          const raison = meme ? meme.detail : `${relances} relances sans progrès (${w.texte})`;
          candidats.push({ t, w, relances: Math.max(relances, C.relances_max), longue: { palier, sel: p.sel, attente_min: p.attente_min, raison }, quand: un(`SELECT MAX(created_at) le FROM messages WHERE thread_id = ?`, id)?.le || '' });
          continue;
        }
        if (relances >= C.relances_max) {
          const b = { raison: 'sans_progres', detail: `${relances} relances automatiques sans progrès (${w.texte})`, proprio: true };
          if (bloquer(cle, t, b, { relances })) bloques.push({ fil: id, raison: b.raison });
          continue;
        }
        candidats.push({ t, w, relances, quand: un(`SELECT MAX(created_at) le FROM messages WHERE thread_id = ?`, id)?.le || '' });
      }
      // Les plus récents d'abord ; au plus max_par_passage ; jamais au-delà des fils simultanés permis.
      candidats.sort((a, b) => String(b.quand).localeCompare(String(a.quand)));
      for (const { t, w, relances, longue } of candidats) {
        if (budget <= 0) { ignores++; continue; }
        if (!t.parent_thread_id && (runner.running?.size || 0) >= plafondSimultanes()) { ignores++; continue; }
        let ok = false;
        try { ok = relancerFil(t, w, longue); } catch (e) { console.error('chien de garde (relance)', e.message); }
        if (!ok) { ignores++; continue; }
        budget--;
        const l = ligne(`fil:${t.id}`);
        maj(`fil:${t.id}`, { thread_id: t.id, signature: w.signature, relances: relances + 1, total: (l?.total || 0) + 1, derniere_relance: ISO(now) });
        if (longue) {
          noterRelance(t, null, 'palier', `palier ${longue.palier} · moteur ${longue.sel} · ${longue.raison}`);
          journal(`Relance longue n° ${longue.palier} (après ${longue.attente_min} min, moteur changé → ${longue.sel}) — raison : ${longue.raison}. Pas de carte : un fil du Pilote ne s'arrête pas sur un clic.`, t, 'alerte');
          faits.push({ fil: t.id, raison: 'palier', texte: w.texte, relance: relances + 1, palier: longue.palier, sel: longue.sel });
          continue;
        }
        noterRelance(t, null, w.raison, w.texte);
        if (w.raison === 'sous_fil_muet' && t.parent_thread_id) {
          try {
            const p = db.getThread(t.parent_thread_id);
            if (p && !p.archive) {
              const evM = db.addMessage({ thread_id: p.id, role: 'evenement', author: 'jacquard', content: `⚠ Le sous-fil « ${court(t.title, 80)} » (${t.id}) n'a rien rendu depuis ${w.minutes || 15} min : relancé automatiquement par Jacquard.`, meta: { fil_muet: t.id } });
              runner.emit?.({ type: 'message', thread_id: p.id, project_id: p.project_id, message: evM });
            }
          } catch {}
        }
        journal(`Relance automatique (${relances + 1}/${C.relances_max} sans progrès) : ${w.texte}`, t);
        faits.push({ fil: t.id, raison: w.raison, texte: w.texte, relance: relances + 1 });
      }
      // 2. Sous-fils finis dont le compte rendu n'est jamais arrivé au parent.
      for (const { enfant: c, parent: p, message: m } of enfantsNonRepris(now, C)) {
        if (budget <= 0 || !reveillerParent) break;
        const cle = `relais:${c.id}`;
        if (ligne(cle)?.derniere_relance) continue; // une seule fois par compte rendu
        if (arrete(p, un(`SELECT id, meta, created_at FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`, p.id))) continue;
        const texte = `✓ Le fil « ${court(c.title, 80)} » a répondu (compte rendu repris par Jacquard : il n'était jamais arrivé) — [ouvrir le fil](${lienFil(c.project_id, c.id)}) :\n\n${court(m.content, 1500)}\n\n(fil ${c.id} : relis-le avec lire_fil si besoin)`;
        let ok = false; try { ok = reveillerParent(p.id, texte) !== false; } catch (e) { console.error('chien de garde (relais)', e.message); }
        if (!ok) continue;
        budget--;
        maj(cle, { thread_id: p.id, derniere_relance: ISO(now), total: 1 });
        noterRelance(p, null, 'relais', `compte rendu de « ${court(c.title, 60)} »`);
        journal(`Compte rendu du sous-fil « ${court(c.title, 60)} » jamais repris : rendu au fil parent`, p);
        faits.push({ fil: p.id, raison: 'relais', enfant: c.id });
      }
      // 3. Tâches « à faire » déjà lancées (ou dont l'étape précédente est faite) que plus rien ne fera partir.
      const T = (() => { try { return runner.tachesActives?.() || null; } catch { return null; } })();
      if (T && runner.runTask) {
        const prises = new Set([...(T.actives || []), ...(T.file || [])]);
        for (const k of tous(`SELECT * FROM tasks WHERE etat = 'a_faire' AND updated_at >= ? ORDER BY id`, depuis)) {
          if (prises.has(k.id)) continue;
          const dep = k.depend_de ? un(`SELECT etat FROM tasks WHERE id = ?`, k.depend_de) : null;
          if (!(k.essais > 0 || (dep && ['fait', 'verifie'].includes(dep.etat)))) continue; // jamais lancée : c'est à l’utilisateur de la lancer
          if (k.depend_de && !(dep && ['fait', 'verifie'].includes(dep.etat))) continue;
          const t = k.thread_id ? db.getThread(k.thread_id) : null;
          try { if (exclure({ thread: t, tache: k })) continue; } catch {}
          if (now - Date.parse(k.updated_at || 0) < C.inactif_min * 60e3) continue;
          if (t) { const f = frein(t, C, now); if (f && !['actif récemment'].includes(f.raison)) { ignores++; continue; } }
          const cle = `tache:${k.id}`, l = ligne(cle);
          const sig = `e${k.essais}|${k.etat}`;
          const relances = l && l.signature && l.signature !== sig ? 0 : (l?.relances || 0);
          if (l?.bloque_raison) { ignores++; continue; }
          if (relances >= C.relances_max) { if (bloquer(cle, t, { raison: 'sans_progres', detail: `tâche #${k.id} « ${court(k.titre, 60)} » relancée ${relances} fois sans progrès`, proprio: false }, { task_id: k.id })) bloques.push({ tache: k.id, raison: 'sans_progres' }); continue; }
          if (budget <= 0) { ignores++; continue; }
          try { runner.runTask(k.id); } catch (e) { console.error('chien de garde (tâche)', e.message); continue; }
          budget--;
          maj(cle, { thread_id: k.thread_id, task_id: k.id, signature: sig, relances: relances + 1, total: (l?.total || 0) + 1, derniere_relance: ISO(now) });
          noterRelance(t, k.id, 'tache', `tâche #${k.id} « ${court(k.titre, 60)} »`);
          journal(`Tâche #${k.id} « ${court(k.titre, 60)} » restée « à faire » : relancée`, t || { project_id: k.project_id });
          faits.push({ tache: k.id, raison: 'tache' });
        }
      }
    } finally {
      enCoursPassage = false;
      dernierPassage = ISO(now); try { ecrireEtat('dernier_passage', dernierPassage); } catch {}
    }
    relancesFaites.push(...faits.map(f => ({ ...f, at: ISO(now) }))); relancesFaites.splice(0, Math.max(0, relancesFaites.length - 50));
    if (faits.length || bloques.length) { try { runner.emit?.({ type: 'chien_de_garde', relances: faits.length, bloques: bloques.length }); } catch {} }
    return { relances: faits, bloques, ignores };
  }

  /** Arrêt d'arbre / « Tout arrêter » : ces fils ne seront plus relancés tant que l’utilisateur n'y a pas écrit (survit au redémarrage). */
  function noterArret(ids = []) {
    const le = ISO(maintenant());
    for (const id of new Set(ids)) {
      if (!id) continue;
      try { planFil?.arreter?.(id, 'arret'); } catch {}
      maj(`fil:${id}`, { thread_id: id, arrete_le: le, arrete_msg: dernierMsg(id), relances: 0, signature: null });
    }
  }
  /** Fils inactifs qui ont encore du travail prévu (ce que le chien relancerait) : pour que « Tout arrêter » les arrête aussi. */
  function filsAvecTravail() {
    const C = cfg(), now = maintenant(), depuis = ISO(now - C.fenetre_h * 3600e3);
    const ids = new Set([...tous(`SELECT thread_id id FROM plans_fil WHERE maj_le >= ?`, depuis).map(r => r.id), ...tous(`SELECT DISTINCT thread_id id FROM messages_attente WHERE etat = 'attente'`).map(r => r.id)]);
    return [...ids].filter(id => { const t = db.getThread(id); return t && !t.archive && !travaille(id) && travailDe(t, now, C); });
  }
  /** Bloqués (pour le point du matin et l'interface). */
  function bloquesListe() {
    return tous(`SELECT * FROM chien_fils WHERE bloque_raison IS NOT NULL ORDER BY bloque_le DESC LIMIT 100`).map(l => {
      const t = l.thread_id ? db.getThread(l.thread_id) : null;
      return { cle: l.cle, fil: l.thread_id, tache: l.task_id, titre: t?.title || (l.task_id ? `tâche #${l.task_id}` : '?'), project_id: t?.project_id || null, raison: l.bloque_raison, detail: l.bloque_detail, depuis: l.bloque_le };
    });
  }
  const RAISONS = { meme_blocage: 'même blocage redit (carte « Reprendre » dans « T’attend »)', sans_progres: 'relancés sans progrès (carte « Reprendre » dans « T’attend »)', echecs: 'échecs répétés', plafond: 'en pause (filet ou budget)', reveil: 'réveil pas parti' };
  /** Lignes du point du matin (rien s'il n'y a rien). */
  function lignesMatin() {
    const hier = ISO(maintenant() - 86400e3);
    const r = un(`SELECT COUNT(*) n, COUNT(DISTINCT COALESCE(thread_id, 't' || task_id)) f FROM chien_relances WHERE at >= ?`, hier) || { n: 0, f: 0 };
    const b = bloquesListe();
    if (!r.n && !b.length) return [];
    const l = [`🐕 Chien de garde : ${r.n} relance(s) automatique(s) depuis hier (${r.f} fil(s) ou tâche(s))${b.length ? ` ; ${b.length} bloqué(s)` : ''}.`];
    const groupes = new Map();
    for (const x of b) { if (!groupes.has(x.raison)) groupes.set(x.raison, []); groupes.get(x.raison).push(x); }
    for (const [k, xs] of groupes) l.push(`  Bloqués — ${RAISONS[k] || k} : ${xs.slice(0, 6).map(x => `« ${court(x.titre, 50)} »${x.detail ? ` (${court(x.detail, 80)})` : ''}`).join(' ; ')}${xs.length > 6 ? ` ; et ${xs.length - 6} de plus` : ''}`);
    return l;
  }
  function etat() {
    const C = cfg();
    return { actif: C.actif, reglages: C, dernier_passage: dernierPassage, prochain_passage: dernierPassage ? ISO(Date.parse(dernierPassage) + C.intervalle_s * 1000) : null,
      relances_24h: un(`SELECT COUNT(*) n FROM chien_relances WHERE at >= ?`, ISO(maintenant() - 86400e3))?.n || 0,
      dernieres_relances: tous(`SELECT thread_id, task_id, raison, texte, at FROM chien_relances ORDER BY id DESC LIMIT 20`), bloques: bloquesListe() };
  }
  /** Interrupteur (Réglages, ou banc) : gardé en base, l'emporte sur jacquard.yaml / local.yaml. */
  function regler({ actif } = {}) {
    if (typeof actif !== 'boolean') throw new Error('actif : true ou false');
    ecrireEtat('interrupteur', { actif, le: ISO(maintenant()) });
    journal(`Chien de garde ${actif ? 'activé' : 'coupé'}`);
    return etat();
  }

  let minuteur = null;
  /** Vérifie toutes les `tic_ms` si un passage est dû (l'intervalle se règle à chaud). */
  function demarrer(tic_ms = 15000) {
    arreter();
    minuteur = setInterval(() => {
      try {
        const C = cfg();
        if (!C.actif || !actifInstance()) return;
        if (dernierPassage && maintenant() - Date.parse(dernierPassage) < C.intervalle_s * 1000) return;
        passage();
      } catch (e) { console.error('chien de garde', e.message); }
    }, tic_ms);
    minuteur.unref?.();
    // Premier passage après un intervalle complet (pas de rafale au démarrage).
    if (!dernierPassage) { dernierPassage = ISO(maintenant()); try { ecrireEtat('dernier_passage', dernierPassage); } catch {} }
  }
  function arreter() { if (minuteur) clearInterval(minuteur); minuteur = null; }

  return { passage, etat, regler, lignesMatin, bloquesListe, noterArret, filsAvecTravail, frein, travailDe, demarrer, arreter, cfg };
}
