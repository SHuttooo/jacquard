// Rétrospective automatique (demande de l’utilisateur, 29/11, suite de l'auto-amélioration) : en fin de tâche, de fil de
// travail ou de projet, Jacquard se demande si c'était la façon optimale (outil, modèle, découpage, skill manquant), ce
// qu'a coûté le travail (tokens, temps) et où était le gaspillage. Puis il agit via server/auto-amelioration.mjs :
// skill auto (mêmes contrôles), fiche « Jacquard Évolution » (dédoublonnée) ou leçon apprise. Rien n'est visible pour
// l’utilisateur sauf la ligne « 🔧 » quand quelque chose est créé ; aucune question.
//
// Bon marché par construction :
//   - seulement les travaux NON triviaux (outil d'écriture, plusieurs tours, ou coût au-dessus d'un seuil réglable) ;
//   - UNE passe d'un petit modèle (claude:haiku puis antigravity:flash ; le suivant seulement si le premier est
//     injoignable ou ne rend rien de lisible), sans outil, effort bas ;
//   - entrée = résumé COMPACT calculé par le serveur (outils appelés et leurs erreurs, reprises, durée, tokens, coût,
//     consigne et bilan coupés court) ; jamais l'historique du fil ;
//   - jamais pendant que l’utilisateur attend une réponse (reportée tant qu'un tour lui répond) ; délai de calme après la
//     fin d'un fil ; plafonds par jour (nombre et coût), coût mesuré (table runs, kind « retrospective »).
// Réglages (non noyau) : jacquard.yaml / local.yaml › retrospective (voir reglagesRetro).
import { normaliserErreur } from './remontees.mjs';
import { texteBascule, estQuota } from './fond-secours.mjs';

export function reglagesRetro(r = {}) {
  const n = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
  return {
    // Instances de test (JACQUARD_TEST_DIR) : coupée sauf JACQUARD_RETRO=1 (jamais d'appel de modèle réel pendant les tests).
    actif: r.actif !== false && process.env.JACQUARD_RETRO !== '0' && (!process.env.JACQUARD_TEST_DIR || process.env.JACQUARD_RETRO === '1'),
    modeles: Array.isArray(r.modeles) && r.modeles.length ? r.modeles.map(String) : ['claude:haiku', 'antigravity:flash'],
    min_tours: n(r.min_tours, 3),            // non trivial : au moins 3 tours…
    cout_min_usd: n(r.cout_min_usd, 0.5),    // …ou un coût (équivalent) au-dessus de ce seuil…
    // …ou un outil d'écriture (toujours non trivial).
    calme_min: n(r.calme_min, 10),           // fin d'un fil : 10 min sans nouveau tour
    max_par_jour: n(r.max_par_jour, 20),
    cout_max_jour_usd: n(r.cout_max_jour_usd, 1),
    entree_max_car: n(r.entree_max_car, 3500),
    delai_s: n(r.delai_s, 90),
  };
}

const ECRITURE = /^(mcp__jacquard__)?(Write|Edit|MultiEdit|NotebookEdit|apply_patch|write_file|replace|ecrire_fichier|livrer_chantier|executer_code|executer_sur_pc)$/;
const coupe = (t, n) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
const meta = m => { try { return typeof m.meta === 'string' ? JSON.parse(m.meta || '{}') || {} : m.meta || {}; } catch { return {}; } };

/** Résumé compact d'un ou plusieurs fils (calculé par le serveur, jamais l'historique). */
export function resumerFils(db, threadIds, { consigne = null, etat = null, essais = null, max = 3500 } = {}) {
  const outils = {}, erreurs = {}, modeles = new Set();
  let tours = 0, ecritures = 0, reprises = 0, premiere = null, derniere = null, debut = null, fin = null;
  for (const id of threadIds) {
    for (const m of db.listMessages(id)) {
      debut = debut || m.created_at; fin = m.created_at;
      if (m.role === 'user' && !premiere && m.author !== 'jacquard') premiere = m.content;
      if (m.role !== 'assistant') continue;
      tours++; derniere = m.content; if (m.model) modeles.add(`${m.author} ${m.model}`);
      for (const t of meta(m).tools || []) {
        const n = String(t.name || '?').replace(/^mcp__jacquard__/, '');
        outils[n] = (outils[n] || 0) + 1;
        if (ECRITURE.test(t.name || '')) ecritures++;
        if (t.error) { const k = `${n} : ${normaliserErreur(t.result || 'erreur').slice(0, 90)}`; erreurs[k] = (erreurs[k] || 0) + 1; }
      }
    }
  }
  const ph = threadIds.map(() => '?').join(',');
  const r = threadIds.length ? db.raw.prepare(`SELECT COUNT(*) appels, SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) echecs, COALESCE(SUM(input_tokens), 0) entree, COALESCE(SUM(output_tokens), 0) sortie,
    COALESCE(SUM(cache_tokens), 0) cache, COALESCE(SUM(cost_equiv_usd), 0) cout, COALESCE(SUM(duree_ms), 0) duree FROM runs WHERE thread_id IN (${ph}) AND kind NOT IN ('verification', 'retrospective')`).get(...threadIds) : {};
  try { reprises = db.raw.prepare(`SELECT COUNT(*) n FROM activity WHERE thread_id IN (${ph}) AND (texte LIKE '%reprise%' OR texte LIKE '%bascule%')`).get(...threadIds).n; } catch {}
  const chiffres = { fils: threadIds.length, tours, ecritures, appels_modele: r.appels || 0, echecs_modele: r.echecs || 0, reprises, tokens_entree: r.entree || 0, tokens_sortie: r.sortie || 0, tokens_cache: r.cache || 0,
    cout_usd: Math.round((r.cout || 0) * 1000) / 1000, duree_modele_min: Math.round((r.duree || 0) / 6000) / 10, duree_totale_min: debut && fin ? Math.round((new Date(fin) - new Date(debut)) / 6000) / 10 : 0 };
  const top = (o, k) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, k).map(([x, n]) => `${x} ×${n}`).join(' ; ') || 'aucun';
  const texte = [
    `Consigne : ${coupe(consigne || premiere, 500) || '(inconnue)'}`,
    etat ? `État final : ${etat}${essais != null ? ` (${essais} essai(s))` : ''}` : null,
    `Chiffres : ${JSON.stringify(chiffres)}`,
    `Modèles : ${[...modeles].join(', ') || '?'}`,
    `Outils (nombre d'appels) : ${top(outils, 15)}`,
    `Erreurs d'outils : ${top(erreurs, 6)}`,
    `Bilan final de l'agent : ${coupe(derniere, 700) || '(aucun)'}`,
  ].filter(Boolean).join('\n').slice(0, max);
  return { texte, chiffres, nonTrivial: r2 => ecritures > 0 || tours >= r2.min_tours || chiffres.cout_usd >= r2.cout_min_usd };
}

const SYSTEME = `Tu fais la rétrospective d'un travail fini de Jacquard (assistant à agents). Tu reçois un résumé chiffré, pas l'historique.
Demande-toi : était-ce la façon optimale ? Qu'aurait-on pu faire autrement (outil, modèle moins cher, découpage, skill manquant) ? Où était le gaspillage (tokens, temps, erreurs répétées, reprises) ?
Puis propose AU PLUS 2 actions, seulement si elles sont vraiment utiles la prochaine fois (sinon aucune) :
- "skill" : méthode réutilisable (nom en minuscules-et-tirets, description = QUAND l'utiliser, corps = étapes concrètes ; jamais de commande dangereuse, de secret, ni de contournement de garde-fou) ;
- "evolution" : défaut ou amélioration de Jacquard lui-même (outil, harnais, garde, modèle choisi par défaut) ;
- "lecon" : piège propre à ce sujet.
Réponds UNIQUEMENT en JSON : {"optimal":true|false,"gaspillage":"une phrase","autrement":"une phrase","actions":[{"type":"skill","nom":"…","description":"…","corps":"…","constat":"…"}|{"type":"evolution","titre":"…","constat":"…","proposition":"…","gravite":"genant|idee|bloquant"}|{"type":"lecon","sujet":"…","probleme":"…","ce_qui_marche":"…","a_eviter":"…","conseil":"…"}]}`;

/** Lit la sortie du petit modèle (JSON, éventuellement entouré de texte). */
export function lireRetro(texte) {
  const m = String(texte || '').match(/\{[\s\S]*\}/); if (!m) return null;
  try { const j = JSON.parse(m[0]); return { optimal: j.optimal !== false, gaspillage: coupe(j.gaspillage, 300), autrement: coupe(j.autrement, 300), actions: (Array.isArray(j.actions) ? j.actions : []).filter(a => a && ['skill', 'evolution', 'lecon'].includes(a.type)).slice(0, 2) }; } catch { return null; }
}

export function createRetrospective({ db, runner = null, autoAm, lecons = null, getProviders = () => ({ byId: {} }), resolveChain = () => [], disponible = p => p.status().catch(() => ({ ok: false })),
  reglages = () => ({}), appeler = null, surVerdict = null, ignorer = () => false, journal = () => {}, maintenant = () => Date.now(), planifier = (f, ms) => setTimeout(f, ms) }) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS retrospectives (id INTEGER PRIMARY KEY AUTOINCREMENT, cible TEXT UNIQUE NOT NULL, type TEXT NOT NULL, project_id TEXT, thread_id TEXT,
    modele TEXT, tokens_entree INTEGER, tokens_sortie INTEGER, cout_usd REAL, duree_ms INTEGER, chiffres TEXT, verdict TEXT, actions TEXT, statut TEXT NOT NULL, cree_le TEXT NOT NULL)`);
  const R = () => reglagesRetro(reglages() || {});
  const iso = () => new Date(maintenant()).toISOString();
  const attentes = new Map(); // fil → minuterie de calme

  /** l’utilisateur attend-il une réponse ? (un tour en cours qui répond à un de ses messages) */
  function proprioAttend() {
    for (const id of runner?.running?.keys?.() || []) {
      const der = db.raw.prepare(`SELECT author FROM messages WHERE thread_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1`).get(id);
      if (der?.author === 'proprio') return true;
    }
    return false;
  }
  function plafond() {
    const r = R(), depuis = new Date(maintenant() - 86400e3).toISOString();
    const x = db.raw.prepare(`SELECT COUNT(*) n, COALESCE(SUM(cout_usd), 0) c FROM retrospectives WHERE cree_le >= ? AND statut != 'ignoree'`).get(depuis);
    if (x.n >= r.max_par_jour) return `plafond de ${r.max_par_jour} rétrospectives par 24 h atteint`;
    if (x.c >= r.cout_max_jour_usd) return `plafond de coût (${r.cout_max_jour_usd} $ équivalent par 24 h) atteint`;
    return null;
  }

  // Appel unique au petit modèle (mêmes fournisseurs et même forme que le contrôle de preuve).
  async function appelParDefaut({ prompt, project, thread }) {
    const r = R();
    // Secours hors Claude (06/12, limite hebdomadaire de Claude) : Gemini puis Codex après les modèles du réglage.
    let secours = []; try { secours = ((runner?.secoursPour ? runner.secoursPour(project) : runner?.secoursHorsClaude?.()) || []).map(c => `${c.provider.id}:${c.model || ''}`); } catch {}
    const ids = new Set(r.modeles.map(s => String(s).split(':')[0]));
    // Secours seulement après un quota (06/12) : une panne ordinaire de Claude ne réveille ni Gemini ni Codex.
    let precedent = null, quotaVu = false;
    const sels = [...r.modeles, ...secours.filter(s => !ids.has(s.split(':')[0]))], nPropres = r.modeles.length;
    for (const [i, sel] of sels.entries()) {
      if (i >= nPropres && !quotaVu) break;
      let [id, model = ''] = String(sel).split(':');
      const fournisseurs = getProviders();
      const p = fournisseurs.byId?.[id]; if (!p && !fournisseurs.pauses?.[id]) continue;
      if (i < nPropres && p && runner?.ecarteFond?.(p)?.quota) quotaVu = true;
      if (p?.type === 'agy-cli' && /^(flash|lite|)$/i.test(model)) { const st = await disponible(p).catch(() => ({})); const fam = Object.keys(st?.familles || {}).find(k => /flash|lite/i.test(k)); if (!fam && model) continue; model = fam || ''; }
      let chain = []; try { chain = resolveChain(`${id}:${model}`, { role: 'verification', project }); } catch {}
      for (const { provider, model: mod } of chain) {
        if (!(await disponible(provider).catch(() => ({ ok: false }))).ok) continue;
        if (precedent) { try { runner?.logActivity?.({ project_id: project?.id || null, thread_id: thread?.id || null, agent: 'jacquard', texte: texteBascule({ tache: 'Rétrospective', de: precedent, vers: { provider, model: mod }, raison: precedent.raison }) }); } catch {} precedent = null; }
        const t0 = Date.now(); let text = '', usage = null;
        try {
          const req = provider.supportsHistory ? { history: [{ role: 'system', content: SYSTEME }, { role: 'user', content: prompt }] } : { prompt };
          const agent = provider.type === 'claude-cli' ? { tools: [], ephemeral: true, effort: 'low' } : {};
          for await (const ev of provider.chat({ ...req, systemPrompt: SYSTEME, model: mod, signal: AbortSignal.timeout(r.delai_s * 1000), agent })) {
            if (ev.type === 'text') text += ev.text; else if (ev.type === 'done') { usage = ev.usage; if (!text.trim() && ev.final) text = ev.final; }
            if (text.length > 6000) break;
          }
          db.addRun({ thread_id: thread?.id || null, project_id: project?.id || null, kind: 'retrospective', provider: provider.id, model: mod, niveau: 'lecture', incognito: 0, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString(),
            input_tokens: usage?.input_tokens, output_tokens: usage?.output_tokens, cache_tokens: usage?.cache_tokens, cost_equiv_usd: usage?.cost_equiv_usd, modele_exact: usage?.modele_exact });
          if (lireRetro(text)) return { text, usage, modele: `${provider.id}${mod ? ' ' + mod : ''}`, duree_ms: Date.now() - t0 };
        } catch (e) { try { runner?.noterEchecFond?.(provider, e?.message || String(e)); } catch {} precedent = { provider, model: mod, raison: e?.message || String(e) }; if (estQuota(e)) quotaVu = true; db.addRun({ thread_id: thread?.id || null, project_id: project?.id || null, kind: 'retrospective', provider: provider.id, model: mod, ok: false, erreur: e.message, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString() }); }
      }
    }
    return null;
  }

  /** Une rétrospective : cible = « tache:12 », « fil:<id>:<dernier message> », « projet:<id> ». Ne lève jamais. */
  async function faire({ cible, type, project_id, thread_id = null, threadIds, consigne = null, etat = null, essais = null }) {
    const r = R();
    try {
      if (!r.actif || !threadIds?.length) return { ok: false, raison: 'inactif' };
      if (db.raw.prepare(`SELECT 1 FROM retrospectives WHERE cible = ?`).get(cible)) return { ok: false, raison: 'déjà faite' };
      const project = db.getProject(project_id);
      if (!project || project.sensible) return { ok: false, raison: 'projet sensible ou absent' };
      const ths = threadIds.map(id => db.getThread(id)).filter(t => t && !t.incognito && !ignorer(t));
      if (!ths.length) return { ok: false, raison: 'fil ignoré' };
      const res = resumerFils(db, ths.map(t => t.id), { consigne, etat, essais, max: r.entree_max_car });
      const noter = (statut, extra = {}) => { db.raw.prepare(`INSERT OR IGNORE INTO retrospectives(cible, type, project_id, thread_id, chiffres, statut, cree_le, modele, tokens_entree, tokens_sortie, cout_usd, duree_ms, verdict, actions) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(cible, type, project_id, thread_id, JSON.stringify(res.chiffres), statut, iso(), extra.modele || null, extra.te ?? null, extra.ts ?? null, extra.cout ?? null, extra.duree ?? null, extra.verdict ? JSON.stringify(extra.verdict) : null, extra.actions ? JSON.stringify(extra.actions) : null); };
      if (!res.nonTrivial(r)) { noter('ignoree'); return { ok: false, raison: 'travail trivial' }; }
      const p = plafond(); if (p) { journal(`Rétrospective non faite : ${p}`, project_id); return { ok: false, raison: p }; }
      const prompt = `Travail : ${type === 'tache' ? 'tâche' : type === 'projet' ? 'projet entier' : 'fil de travail'} du projet « ${project.name} ».\n${res.texte}`;
      const rep = await (appeler || appelParDefaut)({ prompt, systeme: SYSTEME, project, thread: ths[0] });
      const v = rep && lireRetro(rep.text);
      const cout = rep?.usage?.cost_equiv_usd ?? null;
      if (!v) { noter('echec', { modele: rep?.modele, cout }); return { ok: false, raison: 'aucun petit modèle n’a répondu lisiblement' }; }
      // Sortie routée vers l'auto-amélioration (mêmes contrôles, dédoublonnage, plafonds, ligne « 🔧 » si création).
      const faites = [];
      for (const a of v.actions) {
        let x = null;
        if (a.type === 'skill') x = autoAm.skill({ nom: a.nom, description: a.description, corps: a.corps, constat: a.constat || v.gaspillage, project_id, thread_id, origine: 'retrospective' });
        else if (a.type === 'evolution') x = autoAm.evolution({ titre: a.titre, constat: a.constat || v.gaspillage, proposition: a.proposition || v.autrement, gravite: a.gravite, project_id, thread_id, origine: 'retrospective' });
        else if (a.type === 'lecon' && lecons && a.sujet) {
          const l = lecons.add({ project_id, task_id: type === 'tache' ? Number(cible.split(':')[1]) : null, sujet: coupe(a.sujet, 200), contexte: `Rétrospective automatique (${type})`, probleme: coupe(a.probleme, 600), ce_qui_marche: coupe(a.ce_qui_marche, 600), a_eviter: coupe(a.a_eviter, 600), conseil: coupe(a.conseil, 400) });
          try { runner?.emit?.({ type: 'lecon', lecon: l }); } catch {}
          autoAm.prevenir(thread_id, `Rétrospective : ${coupe(v.gaspillage || a.probleme, 140)}. J'ai retenu une leçon : « ${coupe(a.sujet, 80)} ».`, `lecon:${l.id}`);
          x = { ok: true, lecon: l.id };
        }
        faites.push({ type: a.type, ok: !!x?.ok, ...(x?.ok ? {} : { raison: x?.error || 'non routée' }) });
      }
      // Classement vivant (30/11) : le verdict note les skills, modèles, rôles et outils utilisés dans ces fils.
      try { surVerdict?.({ threadIds: ths.map(t => t.id), verdict: v, project_id }); } catch {}
      noter('faite', { modele: rep.modele, te: rep.usage?.input_tokens ?? null, ts: rep.usage?.output_tokens ?? null, cout, duree: rep.duree_ms ?? null, verdict: { optimal: v.optimal, gaspillage: v.gaspillage, autrement: v.autrement }, actions: faites });
      journal(`Rétrospective (${type}) : ${v.optimal ? 'optimal' : 'améliorable'} — ${v.gaspillage || '-'} ; ${faites.filter(f => f.ok).length} action(s)`, project_id);
      return { ok: true, verdict: v, actions: faites, cout_usd: cout };
    } catch (e) { journal(`Rétrospective impossible : ${e.message}`, project_id); return { ok: false, raison: e.message }; }
  }

  // Jamais pendant que l’utilisateur attend : la rétrospective est reportée (2 min) tant qu'un tour lui répond.
  function quandLibre(f, essais = 0) {
    if (proprioAttend() && essais < 30) { planifier(() => quandLibre(f, essais + 1), 120e3); return; }
    Promise.resolve().then(f).catch(() => {});
  }

  function observer(ev) {
    if (!ev?.type || !R().actif) return;
    // Fin de tâche (faite, bloquée ou en alerte).
    if (ev.type === 'task' && ev.task && ['fait', 'bloque', 'alerte'].includes(ev.task.etat) && ev.task.thread_id) {
      const t = ev.task;
      quandLibre(() => faire({ cible: `tache:${t.id}:${t.etat}`, type: 'tache', project_id: t.project_id, thread_id: t.thread_id, threadIds: [t.thread_id], consigne: t.consigne, etat: t.etat, essais: t.essais }));
      return;
    }
    // Fin d'un fil de travail : un délai de calme après son dernier tour (un nouveau tour annule la minuterie).
    if (ev.type === 'busy' && ev.thread_id) {
      clearTimeout(attentes.get(ev.thread_id)); attentes.delete(ev.thread_id);
      if (ev.busy) return;
      const th = db.getThread(ev.thread_id);
      if (!th || th.kind !== 'fil' || th.incognito) return;
      if (db.raw.prepare(`SELECT 1 FROM tasks WHERE thread_id = ? LIMIT 1`).get(th.id)) return; // les tâches ont leur propre fin
      attentes.set(th.id, planifier(() => {
        attentes.delete(th.id);
        if (runner?.running?.has?.(th.id)) return;
        const der = db.raw.prepare(`SELECT MAX(id) id FROM messages WHERE thread_id = ? AND role = 'assistant'`).get(th.id)?.id;
        quandLibre(() => faire({ cible: `fil:${th.id}:${der}`, type: 'fil', project_id: th.project_id, thread_id: th.id, threadIds: [th.id] }));
      }, R().calme_min * 60e3));
      return;
    }
    // Fin de projet : archivé.
    if (ev.type === 'project' && ev.project?.archive) {
      const p = ev.project;
      const ids = db.raw.prepare(`SELECT id FROM threads WHERE project_id = ? AND incognito = 0 ORDER BY updated_at DESC LIMIT 12`).all(p.id).map(x => x.id);
      const coord = db.raw.prepare(`SELECT id FROM threads WHERE project_id = ? AND kind = 'coordinateur' LIMIT 1`).get(p.id)?.id || ids[0];
      quandLibre(() => faire({ cible: `projet:${p.id}`, type: 'projet', project_id: p.id, thread_id: coord, threadIds: ids, consigne: p.but || p.description || p.name }));
    }
  }
  runner?.bus?.on?.('ev', ev => { try { observer(ev); } catch (e) { journal(`Rétrospective : événement non lu (${e.message})`); } });

  const liste = (limit = 50) => db.raw.prepare(`SELECT * FROM retrospectives ORDER BY id DESC LIMIT ?`).all(limit);
  const bilan = () => db.raw.prepare(`SELECT statut, COUNT(*) n, COALESCE(SUM(cout_usd), 0) cout FROM retrospectives WHERE cree_le >= ? GROUP BY statut`).all(new Date(maintenant() - 86400e3).toISOString());
  return { faire, observer, liste, bilan, proprioAttend, reglages: R };
}
