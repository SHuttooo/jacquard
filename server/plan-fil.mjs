// Plan du fil (30/11) : la liste d'étapes d'un agent (à faire / en cours / fait), épinglée en haut de la conversation et
// mise à jour en direct, comme la liste de tâches de Claude Code.
//
// Deux entrées, une seule liste par fil :
//   - Claude : ses outils natifs sont captés au passage (server/runner.mjs → depuisOutil / depuisResultat) : TodoWrite, et
//     TaskCreate / TaskUpdate depuis Claude Code 2.1 (TodoWrite y est désactivé par défaut, CLAUDE_CODE_ENABLE_TASKS) ;
//   - les autres modèles (et Claude, si le garde l'accepte) : l'outil plan_du_fil (server/mcp.mjs, route /api/agent/plan_du_fil).
// Chaque mise à jour REMPLACE la liste entière (comme TodoWrite) ; elle est gardée en base (survit au redémarrage) et
// poussée au client par l'événement « plan » du flux direct (SSE). Rien ici n'écrit ailleurs que dans sa propre table.

export const ETATS = ['a_faire', 'en_cours', 'fait', 'non_fait', 'attend'];
const MAX_ETAPES = 40, MAX_TEXTE = 200;

const ALIAS = { pending: 'a_faire', todo: 'a_faire', 'a faire': 'a_faire', 'à faire': 'a_faire', a_faire: 'a_faire',
  in_progress: 'en_cours', 'en cours': 'en_cours', en_cours: 'en_cours', doing: 'en_cours',
  completed: 'fait', done: 'fait', fait: 'fait', termine: 'fait', terminé: 'fait', non_fait: 'non_fait', attend: 'attend' };
const nette = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXTE);

/** Normalise une liste d'étapes (formats TodoWrite ou plan_du_fil) → [{ texte, etat, actif? }] ; jamais d'erreur levée. */
export function normaliser(liste) {
  const out = [];
  for (const x of Array.isArray(liste) ? liste : []) {
    const o = typeof x === 'string' ? { texte: x } : (x && typeof x === 'object' ? x : null);
    const texte = nette(o?.texte ?? o?.content ?? o?.titre ?? o?.etape ?? o?.subject ?? o?.title);
    if (!texte) continue;
    const etat = ALIAS[String(o.etat ?? o.status ?? '').toLowerCase().trim()] || 'a_faire';
    const actif = nette(o.activeForm ?? o.actif);
    const ref = o.ref != null ? String(o.ref).slice(0, 80) : '';
    // Ce que l'étape attend (fiche 4395978fc337 : poste | images | proprio | rien), lu par la veille des Pilotes. « rien »
    // est gardé : il l'emporte sur un « (attend: …) » resté dans le texte de l'étape.
    const attend = o.attend != null && String(o.attend).trim() ? String(o.attend).trim().toLowerCase().slice(0, 30) : '';
    out.push({ texte, etat, ...(actif && etat === 'en_cours' ? { actif } : {}), ...(ref ? { ref } : {}), ...(attend ? { attend } : {}) });
    if (out.length >= MAX_ETAPES) break;
  }
  return out;
}

/** Comptes d'un plan : { total, faits, en_cours, a_faire }. */
export const comptes = items => ({ total: items.length, faits: items.filter(i => i.etat === 'fait').length, en_cours: items.filter(i => i.etat === 'en_cours').length, a_faire: items.filter(i => i.etat === 'a_faire').length });

/** Plan → Markdown du fichier PLAN.md rangé à côté du CARNET.md du fil (mémoire en arbre, server/carnet.mjs). Pur. */
export function planMarkdown(plan, titre = '', quand = new Date().toISOString()) {
  const items = plan?.items || [];
  const c = comptes(items);
  return `# Plan du fil${titre ? ` : ${String(titre).replace(/\s+/g, ' ').trim()}` : ''}\n\n`
    + `_${c.faits}/${c.total} étapes faites. Copie tenue par Jacquard à chaque mise à jour (${quand.slice(0, 16).replace('T', ' ')} UTC) : ne pas éditer à la main, passer par plan_du_fil ou TodoWrite._\n\n`
    + items.map(i => `- [${i.etat === 'fait' ? 'x' : ' '}] ${i.texte}${i.etat === 'en_cours' ? ' ← en cours' : i.etat === 'non_fait' ? ' ← non faite' : ''}`).join('\n') + '\n';
}

export function createPlanFil({ db, emit = () => {}, fichier = null }) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS plans_fil (thread_id TEXT PRIMARY KEY, items TEXT NOT NULL, source TEXT, maj_le TEXT NOT NULL)`);
  const lireSql = db.raw.prepare(`SELECT items, source, maj_le FROM plans_fil WHERE thread_id = ?`);
  const ecrireSql = db.raw.prepare(`INSERT INTO plans_fil (thread_id, items, source, maj_le) VALUES (?, ?, ?, ?) ON CONFLICT(thread_id) DO UPDATE SET items = excluded.items, source = excluded.source, maj_le = excluded.maj_le`);
  const effacerSql = db.raw.prepare(`DELETE FROM plans_fil WHERE thread_id = ?`);

  /** Plan d'un fil : { items, source, maj_le, ...comptes } ou null s'il n'y en a pas. */
  function lire(threadId) {
    const r = threadId ? lireSql.get(threadId) : null;
    if (!r) return null;
    let items = []; try { items = normaliser(JSON.parse(r.items)); } catch {}
    return items.length ? { items, source: r.source, maj_le: r.maj_le, ...comptes(items) } : null;
  }

  /** Remplace la liste du fil (liste vide = plan retiré) et prévient le client. Rend le plan (ou null). */
  function remplacer(threadId, liste, source = 'agent') {
    const t = threadId ? db.getThread(threadId) : null;
    if (!t) return null;
    const items = normaliser(liste);
    if (items.length) ecrireSql.run(threadId, JSON.stringify(items), source, new Date().toISOString()); else effacerSql.run(threadId);
    const plan = lire(threadId);
    // Copie lisible dans l'arbre de mémoire (PLAN.md à côté du CARNET.md) ; un plan retiré laisse la dernière copie en place.
    if (plan && fichier) { try { fichier(t, plan); } catch (e) { console.error('PLAN.md', e.message); } }
    emit({ type: 'plan', thread_id: threadId, project_id: t.project_id, plan });
    return plan;
  }

  /** Événement d'outil du runner : capte TodoWrite (liste entière) et, depuis Claude Code 2.1 (où TodoWrite est désactivé
   *  par défaut), TaskCreate / TaskUpdate (une tâche à la fois, repérée par son numéro). Rend true si le plan a changé.
   *  idOutil : identifiant de l'appel (tool_use), pour relier TaskCreate au numéro que la CLI lui donne (depuisResultat). */
  function depuisOutil(threadId, nom, input, idOutil = null) {
    // update_steps (plan natif de Gemini / Antigravity, 02/12) : relié au plan du fil tant que l'agent n'a pas posé son
    // plan avec plan_du_fil (qui gagne toujours : la consigne d'agy lui demande de n'utiliser que lui). Un seul plan visible.
    if (nom === 'update_steps' || nom === 'mcp__update_steps') {
      if (!Array.isArray(input?.steps) || !input.steps.length) return false;
      if (lire(threadId)?.source === 'plan_du_fil') return false;
      remplacer(threadId, input.steps, 'update_steps');
      return true;
    }
    if (nom === 'TodoWrite') {
      if (!Array.isArray(input?.todos)) return false;
      // Liste vide envoyée en fin de travail : le plan fini reste visible (survol, PLAN.md), comme le récapitulatif de Claude.
      if (!input.todos.length && lire(threadId)) return false;
      remplacer(threadId, input.todos, 'todowrite');
      return true;
    }
    if (nom === 'TaskCreate') {
      const texte = nette(input?.subject ?? input?.description);
      if (!texte) return false;
      const items = lire(threadId)?.items || [];
      // Numéro provisoire : celui de l'appel tant que la CLI n'a pas répondu, sinon le suivant (la CLI numérote 1, 2, 3…).
      const suivant = 1 + Math.max(0, ...items.map(i => Number(i.ref)).filter(Number.isFinite));
      remplacer(threadId, [...items, { texte, etat: 'a_faire', ref: idOutil ? '?' + idOutil : String(suivant) }], 'taches_cc');
      return true;
    }
    if (nom === 'TaskUpdate') {
      const ref = input?.taskId != null ? String(input.taskId) : '';
      const p = lire(threadId);
      if (!ref || !p) return false;
      const i = p.items.findIndex(x => x.ref === ref);
      if (i < 0) return false;
      const st = String(input.status || '').toLowerCase();
      if (st === 'deleted') { remplacer(threadId, p.items.filter((_, k) => k !== i), 'taches_cc'); return true; }
      const etat = ALIAS[st] || p.items[i].etat;
      const it = { ...p.items[i], etat, texte: nette(input.subject) || p.items[i].texte, actif: nette(input.activeForm) || p.items[i].actif };
      remplacer(threadId, p.items.map((x, k) => k === i ? it : x), 'taches_cc');
      return true;
    }
    return false;
  }

  /** Résultat d'outil : « Task #3 created successfully » donne son vrai numéro à la tâche créée par cet appel. Le numéro 1
   *  annonce une nouvelle liste (nouvelle session de la CLI) : les étapes d'avant sont retirées, comme dans Claude Code. */
  function depuisResultat(threadId, idOutil, texte) {
    if (!idOutil) return false;
    const p = lire(threadId);
    const i = p ? p.items.findIndex(x => x.ref === '?' + idOutil) : -1;
    if (i < 0) return false;
    const m = /Task #(\S+?) created/i.exec(String(texte || ''));
    if (!m) { remplacer(threadId, p.items.filter((_, k) => k !== i), 'taches_cc'); return true; }   // création refusée
    const items = p.items.map((x, k) => k === i ? { ...x, ref: m[1] } : x);
    remplacer(threadId, m[1] === '1' ? items.slice(i) : items, 'taches_cc');
    return true;
  }

  /** Actions de l'outil plan_du_fil : « voir » (défaut), « definir » (remplace tout), « etape » (change l'état d'une étape). */
  function agir(threadId, b = {}) {
    const action = String(b.action || (Array.isArray(b.etapes) ? 'definir' : b.numero != null ? 'etape' : 'voir'));
    if (action === 'definir') return { ok: true, plan: remplacer(threadId, b.etapes, 'plan_du_fil') };
    if (action === 'etape') {
      const p = lire(threadId); if (!p) return { ok: false, erreur: 'pas de plan pour ce fil : commence par action « definir »' };
      const n = Number(b.numero), i = n - 1;
      if (!Number.isInteger(n) || !p.items[i]) return { ok: false, erreur: `étape ${b.numero} inconnue (1 à ${p.items.length})` };
      const etat = ALIAS[String(b.etat || '').toLowerCase().trim()];
      if (!etat) return { ok: false, erreur: 'etat attendu : a_faire, en_cours, fait ou non_fait' };
      const items = p.items.map((x, k) => k === i ? { ...x, etat } : x);
      return { ok: true, plan: remplacer(threadId, items, 'plan_du_fil') };
    }
    if (action === 'voir') return { ok: true, plan: lire(threadId) };
    return { ok: false, erreur: 'action : voir, definir ou etape' };
  }

  /** Passe les étapes « en_cours » d'un fil à l'arrêt (« a_faire », sans texte actif). Rend le plan modifié, ou null s'il n'y avait rien en cours. */
  function arreter(threadId, source = 'arret') {
    const p = lire(threadId);
    if (!p || !p.en_cours) return null;
    const items = p.items.map(x => x.etat === 'en_cours' ? { ...x, etat: 'a_faire', actif: '' } : x);
    return remplacer(threadId, items, source);
  }

  /** Clôt le plan du tour sans perdre les étapes cochées ni la provenance du plan.
   *  Fiche 7 (07/12) : aucune étape faite et rien n'attend l’utilisateur (tour « rien à modifier ») → le plan est retiré ;
   *  sinon l'étape en cours devient « attend » (une demande à l’utilisateur est ouverte) ou « non_fait », jamais « en_cours ». */
  function cloreTour(threadId, { attend = false, pilote = false } = {}) {
    const p = lire(threadId);
    if (!p) return null;
    // Pilote (fiche 4395978fc337) : son plan est sa feuille de route sur plusieurs tours ; il n'est ni retiré ni passé en
    // « non faites » à la fin d'un tour (la veille des Pilotes y lit l'étape suivante). Seule l'étape en cours redevient à faire.
    // Une demande ouverte (souvent ancienne) ne dit pas que CETTE étape attend l'utilisateur : le Pilote le déclare lui-même
    // (champ « attend: proprio »), sinon l'étape serait sautée par la veille.
    if (pilote) return p.en_cours ? remplacer(threadId, p.items.map(x => x.etat === 'en_cours' ? { ...x, etat: 'a_faire', actif: '' } : x), p.source) : null;
    // Plan validé par l’utilisateur depuis le brouillon et pas encore commencé : c'est sa feuille de route, on le garde tel quel.
    if (!p.faits && !attend && p.source === 'brouillon') return p.en_cours ? remplacer(threadId, p.items.map(x => x.etat === 'en_cours' ? { ...x, etat: 'a_faire', actif: '' } : x), p.source) : null;
    if (!p.faits && !attend) return remplacer(threadId, [], p.source);
    if (!p.en_cours && !p.a_faire) return null;
    const items = p.items.map(x => x.etat === 'en_cours' ? { ...x, etat: attend ? 'attend' : 'non_fait', actif: '' }
      : x.etat === 'a_faire' ? { ...x, etat: 'non_fait', actif: '' } : x);
    return remplacer(threadId, items, p.source);
  }

  return { lire, remplacer, arreter, cloreTour, depuisOutil, depuisResultat, agir };
}
