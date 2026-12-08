// Fil muet (audit du 29/11, B8) : un fil « en cours » dont le fournisseur ne sort plus rien (ni texte, ni outil, ni
// appel) depuis plusieurs minutes, sans outil en cours ni accord en attente, restait « travaille » jusqu'au délai
// maximum du tour (20 min) sans que personne le sache. Vérifié à chaque passage de la boucle de reprise (60 s) :
//   1er constat : alerte dans l'activité + ligne dans le fil parent (ou le Pilote du projet), sans réveiller de modèle ;
//   2e constat  : le tour est arrêté (raison « muet »), puis repris UNE fois dès que le fil est libre ;
//   après une reprise : si rien n'est sorti en `apres_reprise_min` (10 min), alerte (pas de nouvel arrêt automatique).
// Un outil en cours (sous-agent, commande longue) n'est pas du silence, sauf au-delà de `outil_max_min` (30 min).
// Modèle : qwen-code packages/core/src/agents/runtime/workflow-stall.ts (détection d'un agent bloqué, relance bornée).

import { remplacantDe } from './remplacement-fil.mjs';

export function createSurveillanceMuet({ db, runner, orchestration = null, reglages = () => ({}), maintenant = () => Date.now(), reprendre = null, prevenir = null, reveillerParent = null }) {
  const cfg = () => ({ muet_min: 5, apres_reprise_min: 10, outil_max_min: 20, sans_reponse_min: 15, fenetre_h: 24, ...(reglages() || {}) });
  const etats = new Map(); // fil → { constats, arrete, repris_le, alerte_reprise, sans_reponse }
  const R = db.raw;

  const accordOuvert = id => { try { return !!R.prepare(`SELECT 1 FROM demandes WHERE thread_id = ? AND statut = 'ouverte' LIMIT 1`).get(id); } catch { return false; } };
  const enFile = id => { try { return !!R.prepare(`SELECT 1 FROM orch_file WHERE thread_id = ? LIMIT 1`).get(id); } catch { return false; } };
  // Outil lancé dans ce tour et sans résultat : le fil attend légitimement (dans la limite outil_max_min).
  const outilEnCours = id => (runner.outilsEnCours?.get(id) || []).some(o => o.result === undefined && o.error === undefined);
  const minutes = ms => Math.max(0, Math.round(ms / 60e3));
  const cibleParent = t => {
    try {
      const c = t.parent_thread_id ? db.getThread(t.parent_thread_id) : (t.kind !== 'coordinateur' ? db.coordinatorThread(t.project_id) : null);
      return c && c.id !== t.id ? c : null;
    } catch { return null; }
  };

  // Ligne dans le fil parent (délégation) ou, à défaut, dans le fil du Pilote du projet : événement, aucun modèle réveillé.
  function prevenirParent(t, texte) {
    if (prevenir) return prevenir(t, texte);
    try {
      const cible = cibleParent(t);
      if (!cible) return;
      const m = db.addMessage({ thread_id: cible.id, role: 'evenement', author: 'jacquard', content: texte, meta: { fil_muet: t.id } });
      runner.emit({ type: 'message', thread_id: cible.id, project_id: cible.project_id, message: m });
    } catch (e) { console.error('fil muet (prévenir)', e.message); }
  }

  function relancer(t, raison = 'muet') {
    const texte = raison === 'sans_reponse'
      ? `(Tu n'as rien rendu depuis plus de ${cfg().sans_reponse_min} min sur la demande ci-dessus. Reprends là où tu en étais — ne refais pas ce qui est déjà fait — et rends un compte rendu court, ou dis clairement ce qui bloque.)`
      : `(Ton tour précédent ne donnait plus aucun signe de vie depuis plus de ${cfg().muet_min} min et Jacquard l'a arrêté. Reprends là où tu en étais — la demande est plus haut ; ne refais pas ce qui est déjà fait. Si une étape bloque, dis-le au lieu d'attendre.)`;
    if (reprendre) return reprendre(t, texte);
    const tache = t.kind === 'tache' ? R.prepare(`SELECT id FROM tasks WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(t.id) : null;
    if (tache && runner.runTask) { try { R.prepare(`UPDATE tasks SET etat = 'a_faire' WHERE id = ? AND etat IN ('en_cours', 'a_faire')`).run(tache.id); } catch {} return runner.runTask(tache.id); }
    if (t.parent_thread_id && orchestration?.relancer) return orchestration.relancer(t, texte);
    return runner.runTurn({ thread: t, sel: 'auto', author: 'jacquard', text: texte }).catch(e => runner.emit({ type: 'error', thread_id: t.id, project_id: t.project_id, error: e.message }));
  }

  /** Un passage (appelé chaque minute). Rend la liste des actions faites (pour les tests et le journal). */
  function verifier() {
    const C = cfg(), now = maintenant(), faits = [];
    // Fils arrêtés pour silence : reprise unique dès qu'ils sont libres.
    for (const [id, e] of etats) {
      if (e.arrete && !e.repris_le && !runner.running.has(id)) {
        const t = db.getThread(id); if (!t || t.etat_orch === 'arrete') { etats.delete(id); continue; }
        e.repris_le = now; e.vie_avant = runner.signesDeVie?.get(id) || 0;
        runner.logActivity({ project_id: t.project_id, thread_id: id, agent: 'jacquard', texte: `Fil muet : reprise automatique (une seule) après l'arrêt`, niveau: 'alerte' });
        prevenirParent(t, `↻ Le fil « ${t.title} » était muet : Jacquard le relance automatiquement (une fois).`);
        try { relancer(t, 'muet'); } catch (er) { console.error('fil muet (reprise)', er.message); }
        faits.push({ fil: id, action: 'reprise' });
      } else if (e.repris_le && !e.alerte_reprise && now - e.repris_le >= C.apres_reprise_min * 60e3) {
        const vie = runner.signesDeVie?.get(id) || 0;
        const repondu = R.prepare(`SELECT 1 FROM messages WHERE thread_id = ? AND role = 'assistant' AND TRIM(content) != '(réponse vide)' AND created_at >= ? LIMIT 1`).get(id, new Date(e.repris_le).toISOString());
        if (!repondu && vie <= e.repris_le + 1000) {
          e.alerte_reprise = true;
          const t = db.getThread(id);
          const msgAlerte = t ? `⚠ Le fil « ${t.title} » (${t.id}) ne répond toujours pas ${C.apres_reprise_min} min après sa reprise automatique : à regarder.` : null;
          runner.logActivity({ project_id: t?.project_id, thread_id: id, agent: 'jacquard', texte: `Fil muet : toujours aucune réponse ${C.apres_reprise_min} min après la reprise — à regarder (aucun nouvel arrêt automatique)`, niveau: 'alerte' });
          if (t && msgAlerte) {
            prevenirParent(t, msgAlerte);
            const cible = cibleParent(t);
            if (cible && reveillerParent) { try { reveillerParent(cible.id, msgAlerte); } catch (er) { console.error('fil muet (réveil parent)', er.message); } }
          }
          faits.push({ fil: id, action: 'alerte_reprise' });
        } else etats.delete(id);
      }
    }
    for (const id of runner.running.keys()) {
      const t = db.getThread(id); if (!t) continue;
      const derniere = runner.signesDeVie?.get(id) || now;
      const silence = now - derniere;
      const e = etats.get(id);
      if (e?.derniere !== undefined && e.derniere !== derniere) { if (!e.repris_le) etats.delete(id); else e.derniere = derniere; }
      const enAttente = outilEnCours(id) ? silence < C.outil_max_min * 60e3 : false;
      if (silence < C.muet_min * 60e3 || enAttente || accordOuvert(id)) continue;
      const s = etats.get(id) || { constats: 0 };
      if (s.arrete || s.repris_le && s.constats >= 2) continue; // déjà traité : une seule reprise
      s.constats++; s.derniere = derniere; etats.set(id, s);
      if (s.constats === 1) {
        runner.logActivity({ project_id: t.project_id, thread_id: id, agent: 'jacquard', texte: `Fil muet : aucune sortie depuis ${minutes(silence)} min (ni outil en cours, ni accord en attente)`, niveau: 'alerte' });
        prevenirParent(t, `⚠ Le fil « ${t.title} » ne donne plus signe de vie depuis ${minutes(silence)} min. Jacquard l'arrêtera et le reprendra une fois s'il reste muet.`);
        faits.push({ fil: id, action: 'alerte' });
      } else if (!s.repris_le) {
        s.arrete = true;
        runner.logActivity({ project_id: t.project_id, thread_id: id, agent: 'jacquard', texte: `Fil muet : toujours rien après ${minutes(silence)} min, tour arrêté (muet) ; il sera repris une fois`, niveau: 'alerte' });
        runner.stop(id, 'muet');
        faits.push({ fil: id, action: 'arret' });
      }
    }
    // Sous-fils délégués hors running qui n'ont rien rendu après un délai raisonnable (fiche 9, 07/12) :
    // signalés au parent actuel et relancés une fois au lieu d'être attendus en silence.
    try {
      const depuis = new Date(now - C.fenetre_h * 3600e3).toISOString();
      const candidats = R.prepare(`SELECT * FROM threads WHERE parent_thread_id IS NOT NULL AND archive = 0 AND COALESCE(etat_orch, '') != 'arrete' AND updated_at >= ?`).all(depuis);
      for (const t of candidats) {
        if (etats.has(t.id) || runner.running.has(t.id) || enFile(t.id) || accordOuvert(t.id)) continue;
        if (orchestration?.estBloque?.(t.id)) continue;
        try { if (remplacantDe(R, t)) continue; } catch {}
        const der = R.prepare(`SELECT role, author, content, created_at FROM messages WHERE thread_id = ? AND role IN ('user', 'assistant') ORDER BY id DESC LIMIT 1`).get(t.id);
        if (!der) continue;
        const vide = der.role === 'assistant' && String(der.content || '').trim() === '(réponse vide)';
        const sansRep = der.role === 'user' && der.author !== 'proprio' && !/^⏹/.test(String(der.content || ''));
        if (!vide && !sansRep) continue;
        const attenteMs = now - (Date.parse(der.created_at) || now);
        if (attenteMs < C.sans_reponse_min * 60e3) continue;
        etats.set(t.id, { constats: 2, arrete: true, repris_le: now, vie_avant: runner.signesDeVie?.get(t.id) || 0, sans_reponse: true });
        runner.logActivity({ project_id: t.project_id, thread_id: t.id, agent: 'jacquard', texte: `Sous-fil muet : aucune réponse depuis ${minutes(attenteMs)} min — signalé au parent et relancé`, niveau: 'alerte' });
        prevenirParent(t, `⚠ Le sous-fil « ${t.title} » (${t.id}) n'a rien rendu depuis ${minutes(attenteMs)} min : Jacquard le relance automatiquement.`);
        try { relancer(t, 'sans_reponse'); } catch (er) { console.error('fil muet (relance sans réponse)', er.message); }
        faits.push({ fil: t.id, action: 'relance_muet' });
      }
    } catch (er) { console.error('fil muet (sans réponse)', er.message); }
    return faits;
  }

  return { verifier, etats };
}
