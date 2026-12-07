// Vue Architecture : l'état de toute la hiérarchie en une seule requête, avec le STADE de chaque fil et de chaque tâche.
// Le stade est calculé ici (le navigateur ne voit ni les erreurs d'exécution ni le dernier message) :
//   travaille  un agent répond en ce moment (ou tâche en cours / en vérification)
//   attend     attend l’utilisateur : accord, question ou message proposé ouverts, tâche bloquée, fil en pause
//   echoue     la dernière exécution a échoué (hors arrêt propre), tâche arrêtée par une règle
//   prevu      tâche pas encore commencée
//   fait       l'agent a répondu / la tâche est vérifiée ; rien n'attend
// Rien n'est supprimé ni masqué ici : le navigateur choisit quoi afficher (vieux fils masqués par défaut).

import { ROLES } from './roles-permanents.mjs';
// Domaines spécialisés (bourse, images, veille…) : des projets aussi, rangés à part dans la vue. Modifiable par projet :
// kind = 'domaine' pour le ranger avec les domaines, kind = 'projet' pour le garder avec les projets.
export const estDomaine = p => p.kind === 'domaine' || (p.kind !== 'projet' && p.kind !== 'code' && p.parent_id && /bourse|image|biblioth|veille|musique|blender|3d|domaine/i.test(`${p.id} ${p.name}`));

const STADE_TACHE = { a_faire: 'prevu', en_cours: 'travaille', verification: 'travaille', verifie: 'fait', fait: 'fait', bloque: 'attend', alerte: 'echoue' };
const TACHE_ATTEND_MS = 48 * 3600e3; // comme « En attente de toi » (server/attente.mjs, taches_h = 48 par défaut)

// tachesActives (runner.tachesActives) : tâches réellement exécutées par le moteur (statut fiable, 01/12) ; sans lui, l'état
// en base fait foi comme avant.
export function createCarte({ db, running, tachesActives = null }) {
  const q = (sql, ...a) => db.raw.prepare(sql).all(...a);

  function etat(ownerId) {
    const projets = db.listProjects(ownerId);
    const ids = new Set(projets.map(p => p.id));
    if (!ids.size) return { projets: [], fils: [], taches: [], liens: { lances: [], mails: [] }, maintenant: new Date().toISOString() };
    const ph = [...ids].map(() => '?').join(',');

    // Ce qui attend l’utilisateur, par fil (et par projet quand la demande n'a pas de fil).
    const attenteFil = new Map(), attenteProjet = new Map();
    for (const d of q(`SELECT type, titre, project_id, thread_id FROM demandes WHERE statut = 'ouverte'`)) {
      if (d.thread_id) { if (!attenteFil.has(d.thread_id)) attenteFil.set(d.thread_id, d.titre); }
      else if (d.project_id) attenteProjet.set(d.project_id, (attenteProjet.get(d.project_id) || 0) + 1);
    }
    // Dernière exécution et dernier message de chaque fil (une requête chacune).
    const dernierRun = new Map(q(`SELECT r.thread_id, r.ok, r.erreur, r.arret FROM runs r JOIN (SELECT thread_id, MAX(id) id FROM runs WHERE project_id IN (${ph}) GROUP BY thread_id) x ON x.id = r.id`, ...ids).map(r => [r.thread_id, r]));
    const dernierMsg = new Map(q(`SELECT m.thread_id, m.role, m.author, m.created_at FROM messages m JOIN (SELECT m2.thread_id, MAX(m2.id) id FROM messages m2 JOIN threads t ON t.id = m2.thread_id WHERE t.project_id IN (${ph}) GROUP BY m2.thread_id) x ON x.id = m.id`, ...ids).map(r => [r.thread_id, r]));

    // « T'attend » à tort (#68, 30/11) : toute tâche « bloquée » comptait comme attendant l’utilisateur, pour toujours — même
    // effacée de « En attente de toi », vieille de plusieurs jours, reprise en main par l’utilisateur (il a écrit dans son fil
    // depuis, ex. « arrête l'audit »), arrêtée avec son arbre, ou quand le vérificateur avait seulement planté (« n'a pas pu
    // conclure » : rien à décider pour l’utilisateur, c'est un échec du contrôle). Désormais, une tâche bloquée n'attend l’utilisateur
    // que si « En attente de toi » la montre (récente, pas effacée) et que rien ne l'a tranchée depuis ; sinon elle est
    // « échouée » (ou « faite » si l’utilisateur a repris la main), avec la raison.
    let effacees = new Map();
    try { effacees = new Map(q(`SELECT task_id, updated_at FROM attente_taches_effacees`).map(r => [r.task_id, r.updated_at])); } catch {}
    const proprioApres = new Map(q(`SELECT m.thread_id, MAX(m.created_at) le FROM messages m JOIN tasks k ON k.thread_id = m.thread_id WHERE k.etat = 'bloque' AND m.author = 'proprio' GROUP BY m.thread_id`).map(r => [r.thread_id, r.le]));
    let arretes = new Set();
    try { arretes = new Set(q(`SELECT id FROM threads WHERE etat_orch = 'arrete' AND project_id IN (${ph})`, ...ids).map(r => r.id)); } catch {}
    let prises = null; try { const T = tachesActives?.(); if (T) prises = new Set([...(T.actives || []), ...(T.file || [])]); } catch {}
    let enFile = new Set(); try { enFile = new Set(q(`SELECT thread_id FROM orch_file`).map(r => r.thread_id)); } catch {}
    // Dernière exécution réussie de chaque routine (tâches « routine:… » faites ou vérifiées).
    let remplacees = new Map();
    try { remplacees = new Map(q(`SELECT origine, MAX(id) id FROM tasks WHERE origine LIKE 'routine:%' AND etat IN ('fait', 'verifie') GROUP BY origine`).map(r => [r.origine, r])); } catch {}
    const stadeTache = t => {
      // « En cours » en base mais ni exécutée par le moteur ni son fil au travail : elle ne travaille pas (reste d'un arrêt).
      if (['en_cours', 'verification'].includes(t.etat) && prises && !prises.has(t.id) && !(t.thread_id && running.has(t.thread_id))) return ['prevu', 'en attente de reprise'];
      if (t.etat === 'attend_accord') return attenteFil.has(t.thread_id) ? ['attend', 'accord demandé'] : ['prevu', 'reprend après l’accord'];
      if (t.etat !== 'bloque') return [STADE_TACHE[t.etat] || 'prevu', ''];
      if (t.thread_id && proprioApres.get(t.thread_id) > t.updated_at) return ['fait', 'tâche bloquée, reprise en main par toi'];
      if (t.thread_id && arretes.has(t.thread_id)) return ['echoue', 'tâche bloquée, fil arrêté'];
      // Routine du jour remplacée (01/12, Architecture pleine de blocs « Échoué » de routines de la veille) : une tâche de
      // routine bloquée dont une exécution PLUS RÉCENTE de la même routine a réussi n'est plus un échec à traiter.
      if (/^routine:/.test(String(t.origine || ''))) { const n = remplacees.get(t.origine); if (n && n.id > t.id) return ['fait', `remplacée par la tâche #${n.id} (même routine, réussie)`]; }
      let v = {}; try { v = JSON.parse(t.verdict || '{}') || {}; } catch {}
      const manque = Array.isArray(v.manque) ? v.manque : [];
      if (manque.length && manque.every(m => /n'a pas pu conclure|n’a pas pu conclure/.test(String(m)))) return ['echoue', 'le vérificateur n’a pas pu conclure (à relancer)'];
      if (Date.now() - Date.parse(t.updated_at || 0) > TACHE_ATTEND_MS || effacees.get(t.id) === t.updated_at) return ['echoue', 'tâche bloquée (plus dans « En attente de toi »)'];
      return ['attend', 'tâche bloquée : ton avis'];
    };
    const taches = q(`SELECT id, project_id, thread_id, titre, etat, verdict, origine, updated_at, created_at FROM tasks WHERE project_id IN (${ph}) AND etat != 'annule'`, ...ids)
      .map(({ verdict, ...t }) => { const [stade, detail] = stadeTache({ ...t, verdict }); return { ...t, stade, detail_stade: detail }; });
    const tacheDuFil = new Map(taches.filter(t => t.thread_id).map(t => [t.thread_id, t]));

    const stadeFil = t => {
      if (running.has(t.id)) return ['travaille', 'répond en ce moment'];
      if (enFile.has(t.id)) return ['prevu', 'en file d’attente'];
      if (attenteFil.has(t.id)) return ['attend', attenteFil.get(t.id)];
      const tk = tacheDuFil.get(t.id);
      if (tk && tk.stade !== 'fait') return [tk.stade, tk.detail_stade ? `tâche #${tk.id} : ${tk.detail_stade}` : `tâche #${tk.id}`];
      if (t.etat) return ['attend', t.etat === 'budget_atteint' ? 'budget atteint' : t.etat];
      const r = dernierRun.get(t.id);
      if (r && !r.ok && !r.arret) return ['echoue', (r.erreur || 'erreur').replace(/\s+/g, ' ').slice(0, 120)];
      const m = dernierMsg.get(t.id);
      if (!m) return ['prevu', 'pas encore commencé'];
      // Seul un message de l’utilisateur resté sans réponse compte comme interrompu (une notification d'un autre projet, non).
      if (m.role === 'user' && m.author === 'proprio') return ['echoue', 'interrompu sans réponse'];
      return ['fait', 'a répondu'];
    };

    // Rôles permanents (server/roles-permanents.mjs) : leur fil est marqué, le navigateur le dessine à part (badge, bouton).
    let rolesFil = new Map();
    try { rolesFil = new Map(q(`SELECT rp.thread_id, rp.role, (SELECT MAX(a.ecrit_le) FROM audits a WHERE a.role = rp.role) dernier FROM roles_permanents rp`).map(r => [r.thread_id, r])); } catch {}
    const fils = q(`SELECT id, project_id, title, kind, parent_thread_id, created_at, updated_at FROM threads WHERE project_id IN (${ph}) AND archive = 0`, ...ids)
      .map(t => {
        let [stade, detail] = stadeFil(t);
        const rp = rolesFil.get(t.id);
        if (rp && stade === 'prevu') detail = 'aucun audit encore';
        return { ...t, stade, detail, activite: dernierMsg.get(t.id)?.created_at || t.updated_at || t.created_at,
          ...(rp ? { role_permanent: { id: rp.role, nom: ROLES.find(r => r.id === rp.role)?.titre || rp.role, dernier_audit: rp.dernier || null } } : {}) };
      });

    const coord = new Map(fils.filter(f => f.kind === 'coordinateur').map(f => [f.project_id, f]));
    const out = projets.map(p => {
      const c = coord.get(p.id);
      return { id: p.id, name: p.name, parent_id: p.parent_id, but: p.but || '', description: p.description || '', architecture: p.architecture, sensible: !!p.sensible, kind: p.kind, domaine: estDomaine(p),
        pilote: c ? { id: c.id, stade: c.stade, detail: c.detail, activite: c.activite } : null, demandes: attenteProjet.get(p.id) || 0 };
    });

    // Liens « a lancé » (un projet a ouvert un fil dans un autre) et messages entre projets.
    const lances = q(`SELECT t.id, t.project_id, m.author FROM threads t JOIN messages m ON m.id = (SELECT MIN(id) FROM messages WHERE thread_id = t.id) WHERE m.author LIKE 'projet:%' AND t.archive = 0 AND t.project_id IN (${ph}) ORDER BY m.id DESC LIMIT 80`, ...ids)
      .map(x => ({ id: x.id, project_id: x.project_id, par: x.author.slice(7) })).filter(x => ids.has(x.par));
    const mails = q(`SELECT from_project, to_project, substr(texte, 1, 140) texte, lu, created_at FROM mailbox ORDER BY id DESC LIMIT 80`)
      .filter(m => ids.has(m.from_project) && ids.has(m.to_project) && m.from_project !== m.to_project);

    // Arbre des fils (30/11/2026) : profondeur de chaque fil (0 = fil de l’utilisateur, 1 = lancé par un fil…), pour que la vue les
    // range sous leur parent. Un parent d'un autre projet ou archivé compte comme absent.
    const parDe = new Map(fils.map(f => [f.id, f.parent_thread_id || null]));
    const profondeur = id => { let n = 0, p = parDe.get(id); const vus = new Set([id]); while (p && parDe.has(p) && !vus.has(p) && n < 20) { vus.add(p); n++; p = parDe.get(p); } return n; };
    for (const f of fils) f.profondeur = profondeur(f.id);
    return { projets: out, fils: fils.filter(f => f.kind !== 'coordinateur'), taches, liens: { lances, mails }, maintenant: new Date().toISOString() };
  }
  return { etat };
}
