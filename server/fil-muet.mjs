// Fil muet (audit du 29/11, B8) : un fil « en cours » dont le fournisseur ne sort plus rien (ni texte, ni outil, ni
// appel) depuis plusieurs minutes, sans outil en cours ni accord en attente, restait « travaille » jusqu'au délai
// maximum du tour (20 min) sans que personne le sache. Vérifié à chaque passage de la boucle de reprise (60 s) :
//   1er constat : alerte dans l'activité + ligne dans le fil parent (ou le Pilote du projet), sans réveiller de modèle ;
//   2e constat  : le tour est arrêté (raison « muet »), puis repris UNE fois dès que le fil est libre ;
//   après une reprise : si rien n'est sorti en `apres_reprise_min` (10 min), alerte (pas de nouvel arrêt automatique).
// Un outil en cours (sous-agent, commande longue) n'est pas du silence, sauf au-delà de `outil_max_min` (30 min).
// Modèle : qwen-code packages/core/src/agents/runtime/workflow-stall.ts (détection d'un agent bloqué, relance bornée).

export function createSurveillanceMuet({ db, runner, reglages = () => ({}), maintenant = () => Date.now(), reprendre = null, prevenir = null }) {
  const cfg = () => ({ muet_min: 5, apres_reprise_min: 10, outil_max_min: 30, ...(reglages() || {}) });
  const etats = new Map(); // fil → { constats, arrete, repris_le, alerte_reprise }
  const R = db.raw;

  const accordOuvert = id => { try { return !!R.prepare(`SELECT 1 FROM demandes WHERE thread_id = ? AND statut = 'ouverte' LIMIT 1`).get(id); } catch { return false; } };
  // Outil lancé dans ce tour et sans résultat : le fil attend légitimement (dans la limite outil_max_min).
  const outilEnCours = id => (runner.outilsEnCours?.get(id) || []).some(o => o.result === undefined && o.error === undefined);
  const minutes = ms => Math.round(ms / 60e3);

  // Ligne dans le fil parent (délégation) ou, à défaut, dans le fil du Pilote du projet : événement, aucun modèle réveillé.
  function prevenirParent(t, texte) {
    if (prevenir) return prevenir(t, texte);
    try {
      const cible = t.parent_thread_id ? db.getThread(t.parent_thread_id) : (t.kind !== 'coordinateur' ? db.coordinatorThread(t.project_id) : null);
      if (!cible || cible.id === t.id) return;
      const m = db.addMessage({ thread_id: cible.id, role: 'evenement', author: 'jacquard', content: texte, meta: { fil_muet: t.id } });
      runner.emit({ type: 'message', thread_id: cible.id, project_id: cible.project_id, message: m });
    } catch (e) { console.error('fil muet (prévenir)', e.message); }
  }

  function relancer(t) {
    const texte = `(Ton tour précédent ne donnait plus aucun signe de vie depuis plus de ${cfg().muet_min} min et Jacquard l'a arrêté. Reprends là où tu en étais — la demande est plus haut ; ne refais pas ce qui est déjà fait. Si une étape bloque, dis-le au lieu d'attendre.)`;
    if (reprendre) return reprendre(t, texte);
    const tache = t.kind === 'tache' ? R.prepare(`SELECT id FROM tasks WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(t.id) : null;
    if (tache && runner.runTask) { try { R.prepare(`UPDATE tasks SET etat = 'a_faire' WHERE id = ? AND etat IN ('en_cours', 'a_faire')`).run(tache.id); } catch {} return runner.runTask(tache.id); }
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
        try { relancer(t); } catch (er) { console.error('fil muet (reprise)', er.message); }
        faits.push({ fil: id, action: 'reprise' });
      } else if (e.repris_le && !e.alerte_reprise && now - e.repris_le >= C.apres_reprise_min * 60e3) {
        const vie = runner.signesDeVie?.get(id) || 0;
        const repondu = R.prepare(`SELECT 1 FROM messages WHERE thread_id = ? AND role = 'assistant' AND created_at >= ? LIMIT 1`).get(id, new Date(e.repris_le).toISOString());
        if (!repondu && vie <= e.repris_le + 1000) {
          e.alerte_reprise = true;
          const t = db.getThread(id);
          runner.logActivity({ project_id: t?.project_id, thread_id: id, agent: 'jacquard', texte: `Fil muet : toujours aucune réponse ${C.apres_reprise_min} min après la reprise — à regarder (aucun nouvel arrêt automatique)`, niveau: 'alerte' });
          if (t) prevenirParent(t, `⚠ Le fil « ${t.title} » ne répond toujours pas ${C.apres_reprise_min} min après sa reprise automatique : à regarder.`);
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
    return faits;
  }

  return { verifier, etats };
}
