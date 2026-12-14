// Archivage automatique des fils finis depuis longtemps (#92, 30/11/2026, demande de l’utilisateur : « comme Claude Code »).
//
// Un fil sans aucune activité depuis `heures` (48 h par défaut) et sans RIEN d'ouvert est archivé tout seul : il quitte le
// panneau droit, la liste du projet et l'arbre des fils. Rien n'est supprimé (base, archive, recherche intactes) et c'est
// réversible : « Fils archivés » dans le menu ⋯ du panneau droit → Désarchiver. Un fil désarchivé à la main n'est plus
// archivé tant qu'il ne reprend pas d'activité ; un nouveau message dans un fil archivé automatiquement le fait revenir.
//
// « Rien d'ouvert » : pas de tour en cours ni en file, pas de message en attente, pas de demande ouverte, pas de tâche
// active ou en attente d'accord, pas de pause (budget, filet), pas de commande PC en cours, aucun descendant actif ou
// récent. Jamais archivés : la conversation principale et les Pilotes (coordinateurs), le fil d'un rôle permanent.

export function createArchivageAuto({ db, runner, heures = Number(process.env.JACQUARD_ARCHIVAGE_AUTO_H) || 48, intervalleMs = 3600e3, actif = process.env.JACQUARD_ARCHIVAGE_AUTO !== '0' } = {}) {
  const R = db.raw;
  const cols = R.prepare(`PRAGMA table_info(threads)`).all().map(c => c.name);
  if (!cols.includes('archive_auto')) R.exec(`ALTER TABLE threads ADD COLUMN archive_auto TEXT`);        // date de l'archivage automatique
  if (!cols.includes('archive_auto_non')) R.exec(`ALTER TABLE threads ADD COLUMN archive_auto_non TEXT`); // désarchivé à la main le…
  const iso = (t = Date.now()) => new Date(t).toISOString();
  const un = (sql, ...a) => { try { return R.prepare(sql).get(...a); } catch { return null; } };
  const derniereActivite = id => un(`SELECT MAX(created_at) le FROM messages WHERE thread_id = ?`, id)?.le || null;

  function ouvert(t, limite) {
    if (runner.running?.has?.(t.id)) return 'travaille';
    if (un(`SELECT 1 FROM orch_file WHERE thread_id = ?`, t.id)) return 'en file';
    if (un(`SELECT 1 FROM messages_attente WHERE thread_id = ? AND etat = 'attente'`, t.id)) return 'message en attente';
    if (un(`SELECT 1 FROM demandes WHERE thread_id = ? AND statut = 'ouverte'`, t.id)) return 'demande ouverte';
    if (un(`SELECT 1 FROM tasks WHERE thread_id = ? AND etat IN ('a_faire', 'en_cours', 'verification', 'attend_accord')`, t.id)) return 'tâche active';
    if (['pause', 'pause_filet', 'budget_atteint'].includes(t.etat)) return 'en pause';
    if (un(`SELECT 1 FROM pc_travaux WHERE thread_id = ? AND statut IN ('pret', 'en_cours', 'analyse', 'analyse_en_cours')`, t.id)) return 'commande PC';
    if (un(`SELECT 1 FROM roles_permanents WHERE thread_id = ?`, t.id)) return 'rôle permanent';
    try { if (un(`SELECT 1 FROM bots WHERE thread_id = ?`, t.id)) return 'bot Jacquard'; } catch {} // server/bot.mjs : sa conversation ne s'archive pas
    // Descendant encore vivant ou récent : le parent reste (l'arbre s'archive par le bas).
    const desc = (() => { try { return R.prepare(`WITH RECURSIVE d(id) AS (SELECT id FROM threads WHERE parent_thread_id = ? UNION SELECT t.id FROM threads t JOIN d ON t.parent_thread_id = d.id) SELECT t.id, t.archive, t.updated_at FROM threads t JOIN d ON t.id = d.id`).all(t.id); } catch { return []; } })();
    for (const d of desc) {
      if (d.archive) continue;
      if (runner.running?.has?.(d.id) || un(`SELECT 1 FROM orch_file WHERE thread_id = ?`, d.id)) return 'sous-fil actif';
      if ((derniereActivite(d.id) || d.updated_at || '') >= limite) return 'sous-fil récent';
    }
    return null;
  }

  /** Les fils à archiver maintenant (avec leur dernière activité). */
  function candidats(maintenant = Date.now()) {
    const limite = iso(maintenant - heures * 3600e3);
    const l = R.prepare(`SELECT t.*, (SELECT MAX(created_at) FROM messages m WHERE m.thread_id = t.id) dernier FROM threads t
      WHERE t.archive = 0 AND COALESCE(t.kind, '') != 'coordinateur' AND COALESCE(t.updated_at, t.created_at) < ?`).all(limite);
    return l.filter(t => {
      const act = t.dernier || t.updated_at || t.created_at;
      if (act >= limite) return false;
      if (t.archive_auto_non && t.archive_auto_non >= act) return false; // désarchivé à la main depuis sa dernière activité
      return !ouvert(t, limite);
    });
  }
  /** Un passage : archive les candidats ; rend leurs id. */
  function passer(maintenant = Date.now()) {
    if (!actif) return [];
    const faits = [];
    for (const t of candidats(maintenant)) {
      const r = R.prepare(`UPDATE threads SET archive = 1, archive_auto = ? WHERE id = ? AND archive = 0`).run(iso(), t.id);
      if (!r.changes) continue;
      faits.push(t.id);
      try { runner.emit?.({ type: 'thread', thread: db.getThread(t.id) }); } catch {}
    }
    if (faits.length) try { runner.logActivity?.({ agent: 'jacquard', texte: `Archivage automatique : ${faits.length} fil(s) sans activité depuis plus de ${heures} h et sans rien d'ouvert (réversible : panneau droit › ⋯ › Fils archivés)` }); } catch {}
    return faits;
  }
  /** Désarchiver (geste de l’utilisateur) : le fil revient et n'est plus archivé tant qu'il ne reprend pas d'activité. */
  function desarchiver(id, { geste = true } = {}) {
    const t = db.getThread(id); if (!t) return { ok: false, error: 'fil introuvable' };
    R.prepare(`UPDATE threads SET archive = 0, archive_auto = NULL${geste ? ', archive_auto_non = ?' : ''} WHERE id = ?`).run(...(geste ? [iso(), id] : [id]));
    try { runner.emit?.({ type: 'thread', thread: db.getThread(id) }); } catch {}
    return { ok: true, fil: id, titre: t.title };
  }
  /** Fils archivés, du plus récent au plus ancien, dans les projets visibles. */
  function lister(visible = () => true, { projet = null, limite = 100 } = {}) {
    const l = R.prepare(`SELECT id, project_id, title, kind, parent_thread_id, archive_auto, updated_at FROM threads
      WHERE archive = 1 AND (? IS NULL OR project_id = ?) ORDER BY COALESCE(archive_auto, updated_at) DESC, id`).all(projet, projet)
      .filter(t => visible(t.project_id));
    return { heures, total: l.length, fils: l.slice(0, Math.min(Math.max(Number(limite) || 100, 1), 500)) };
  }

  // Un nouveau message dans un fil archivé automatiquement : il revient (comme une session Claude Code qu'on rouvre).
  runner.bus?.on?.('ev', ev => {
    if (ev.type !== 'message' || !ev.thread_id) return;
    try { const t = un(`SELECT archive, archive_auto FROM threads WHERE id = ?`, ev.thread_id); if (t?.archive && t.archive_auto) desarchiver(ev.thread_id, { geste: false }); } catch {}
  });
  if (actif && intervalleMs > 0) {
    const m = setInterval(() => { try { passer(); } catch (e) { console.error('archivage auto', e.message); } }, intervalleMs); m.unref?.();
    const d = setTimeout(() => { try { passer(); } catch (e) { console.error('archivage auto', e.message); } }, 90e3); d.unref?.();
  }
  return { candidats, passer, desarchiver, lister, heures };
}
