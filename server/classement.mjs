// Classement vivant (demande de l’utilisateur, 30/11) : « certains sont meilleurs que d'autres, les anciens de moins en moins
// bien classés, un système de compétition ; pour chaque utilisation, savoir si je suis content ». UN module commun pour
// tout ce qui est interchangeable : skills (premier consommateur, server/skills-vivants.mjs), modèles par type de tâche,
// rôles, outils, serveurs MCP / connecteurs. Clé : (catégorie, tâche, candidat).
//
//   - Usages : chaque utilisation d'un candidat est une ligne (classement_usages) qui reçoit des signaux :
//       👍 / 👎 de l’utilisateur (poids fort), critiques ou retouches dans ses messages suivants (« non », « refais »,
//       « c'est pas ça »…), relance (il redit la même chose), remerciement, erreurs d'outil, refus du garde, reprises
//       d'un fournisseur, verdict de la rétrospective (lot 6). Un usage sans plainte compte un peu en positif.
//   - Note bayésienne : (a priori × poids + positifs) / (poids + positifs + négatifs) — un seul vote ne domine pas ;
//     chaque signal pèse moins avec l'âge (demi-vie 90 jours) : la note revient doucement vers l'a priori.
//   - Usure : un candidat peu utilisé perd jusqu'à 0,1 point de classement (6 mois sans usage) — les anciens descendent.
//   - Compétition : les candidats d'un même groupe (même tâche) sont classés ; le premier est servi en premier, mais
//     ~10 % du temps un concurrent moins essayé passe devant (exploration).
//   - Sortie : un candidat durablement mauvais (note < 0,35 sur assez de signaux) sort de la sélection par défaut ; il
//     n'est jamais supprimé, reste visible dans la Bibliothèque et l’utilisateur peut le remettre (ou l'exclure) d'un clic.
// Tout est local (base de Jacquard) ; rien n'est envoyé dehors.
import { CORRECTION, mots, jaccard } from './auto-amelioration.mjs';

export const REGLAGES = {
  prior: 0.6, poids_prior: 3, demi_vie_j: 90,
  vote: 2,              // 👍 / 👎 explicite
  silence: 0.3,         // utilisé sans plainte
  critique: 0.6, critique_max: 1.5, merci: 0.8, suites: 3, fenetre_h: 12,
  erreur: 0.5, refus_garde: 0.5, reprise: 0.5, retro_ko: 0.6, retro_ok: 0.3,
  exploration: 0.1, sortie_note: 0.35, sortie_min: 4, usure_max: 0.1, usure_j: 180,
};
// Critique de l’utilisateur (en plus des corrections de l'auto-amélioration) : retouches, rejet, « refais ».
export const CRITIQUE = new RegExp(`${CORRECTION.source}|^\\s*(refais|recommence|refait|c'?est pas [çc]a|ce n'?est pas [çc]a|pas (bon|terrible|top|clair)|faux|nul|bof|non merci|je n'?aime pas|j'?aime pas|trop (long|court|compliqu[ée])|tu t'?es tromp[ée]|erreur|corrige|reprends|plut[ôo]t)\\b|\\b(pas du tout ce que|n'importe quoi|c'est faux|je n'?aime pas|tu as oubli[ée])\\b`, 'i');
export const MERCI = /^\s*(merci|parfait|super|nickel|top|g[ée]nial|excellent|bravo|impeccable|c'?est (bon|parfait|nickel|top)|tr[èe]s bien|exactement|good|great)\b/i;

// MCP / connecteurs : la capacité couverte (les serveurs d'une même capacité sont concurrents). Pur.
const CAPACITES = [[/gmail|outlook|mail|imap/i, 'mail'], [/calendar|agenda|calendrier/i, 'agenda'], [/drive|dropbox|onedrive|fichiers|files|filesystem/i, 'fichiers'],
  [/chrome|browser|navigateur|playwright|puppeteer/i, 'navigateur'], [/slack|discord|teams|telegram|whatsapp/i, 'messagerie'], [/github|gitlab|forgejo|git\b/i, 'code'],
  [/search|recherche|brave|tavily|exa\b|perplexity/i, 'recherche-web'], [/notion|docs|obsidian|confluence/i, 'documents'], [/image|higgsfield|dall|flux|midjourney/i, 'images']];
export const capaciteMcp = serveur => (CAPACITES.find(([re]) => re.test(String(serveur))) || [null, String(serveur)])[1];

/** Note bayésienne. Pure. */
export const noteBayes = (pos, neg, { prior = REGLAGES.prior, poids = REGLAGES.poids_prior } = {}) => (prior * poids + pos) / (poids + pos + neg);

/** Statistiques d'un candidat à partir de ses usages (lignes) → { note, score, usages, pos, neg, dernier, tendance, sorti }. Pure. */
export function statsDe(lignes, { maintenant = Date.now(), R = REGLAGES, prior = R.prior, force = null } = {}) {
  let P = 0, N = 0, P30 = 0, N30 = 0, dernier = null, n = 0;
  for (const l of lignes) {
    const t = Date.parse(l.at), age = Math.max(0, (maintenant - t) / 864e5), w = Math.pow(0.5, age / R.demi_vie_j);
    const p = (l.pos || 0) + (l.vote > 0 ? R.vote : 0), q = (l.neg || 0) + (l.vote < 0 ? R.vote : 0);
    P += w * p; N += w * q;
    if (age <= 30) { P30 += p; N30 += q; }
    if (l.source !== 'bibliotheque') { n++; if (!dernier || t > dernier) dernier = t; }
    else if (!dernier) dernier = null;
  }
  const note = noteBayes(P, N, { prior, poids: R.poids_prior });
  const jours = dernier ? (maintenant - dernier) / 864e5 : R.usure_j / 2;
  const score = note - R.usure_max * Math.min(1, jours / R.usure_j);
  // Tendance : les 30 derniers jours comparés à l'ensemble.
  const n30 = P30 + N30 ? noteBayes(P30, N30, { prior: note, poids: R.poids_prior }) : note;
  const tendance = n30 - note > 0.03 ? 'hausse' : note - n30 > 0.03 ? 'baisse' : 'stable';
  const mauvais = P + N >= R.sortie_min && note < R.sortie_note;
  const sorti = force === 'exclu' ? true : force === 'inclus' ? false : mauvais;
  return { note: Math.round(note * 1000) / 1000, score: Math.round(score * 1000) / 1000, usages: n, signaux: Math.round((P + N) * 10) / 10, pos: Math.round(P * 10) / 10, neg: Math.round(N * 10) / 10,
    dernier: dernier ? new Date(dernier).toISOString() : null, tendance, sorti, ...(force ? { force } : {}), ...(mauvais && force === 'inclus' ? { remis: true } : {}) };
}

/**
 * Classe des candidats par groupe (même tâche) : premier = meilleur score, exploration ~10 % (un concurrent moins essayé
 * passe devant), sortis à part. candidats : [{ id, groupe, stats }]. Pur (rng injectable). → { ordre, sortis }
 */
export function classerGroupes(candidats, { rng = Math.random, exploration = REGLAGES.exploration } = {}) {
  const groupes = new Map();
  for (const c of candidats) { const g = c.groupe || c.id; if (!groupes.has(g)) groupes.set(g, []); groupes.get(g).push(c); }
  const ordre = [], sortis = [];
  for (const [g, l] of groupes) {
    const tous = [...l].sort((a, b) => b.stats.score - a.stats.score || b.stats.usages - a.stats.usages || String(a.id).localeCompare(String(b.id)));
    tous.forEach((c, i) => { c.rang = i + 1; c.sur = tous.length; c.groupe = g; });
    const actifs = tous.filter(c => !c.stats.sorti);
    sortis.push(...tous.filter(c => c.stats.sorti));
    if (actifs.length >= 2 && rng() < exploration) {
      const moinsEssaye = actifs.slice(1).sort((a, b) => a.stats.usages - b.stats.usages)[0];
      actifs.splice(actifs.indexOf(moinsEssaye), 1); actifs.unshift({ ...moinsEssaye, exploration: true });
    }
    actifs.forEach((c, i) => ordre.push({ ...c, place: i }));
  }
  ordre.sort((a, b) => a.place - b.place || b.stats.score - a.stats.score);
  return { ordre, sortis };
}

export function createClassement({ db, runner = null, reglages = () => ({}), maintenant = () => Date.now(), rng = Math.random, journal = () => {} }) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS classement_usages (id INTEGER PRIMARY KEY AUTOINCREMENT, categorie TEXT NOT NULL, tache TEXT NOT NULL DEFAULT '*',
    candidat TEXT NOT NULL, thread_id TEXT, project_id TEXT, source TEXT, at TEXT NOT NULL, pos REAL NOT NULL DEFAULT 0, neg REAL NOT NULL DEFAULT 0,
    vote INTEGER, suites INTEGER NOT NULL DEFAULT 0, signaux TEXT)`);
  db.raw.exec(`CREATE INDEX IF NOT EXISTS classement_usages_cc ON classement_usages(categorie, candidat)`);
  db.raw.exec(`CREATE INDEX IF NOT EXISTS classement_usages_fil ON classement_usages(thread_id, id)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS classement_candidats (categorie TEXT NOT NULL, candidat TEXT NOT NULL, prior REAL, force TEXT, essai INTEGER NOT NULL DEFAULT 0,
    info TEXT, maj_le TEXT, PRIMARY KEY (categorie, candidat))`);
  const R = () => ({ ...REGLAGES, ...(reglages() || {}) });
  const iso = (t = maintenant()) => new Date(t).toISOString();
  const emit = ev => { try { runner?.emit?.(ev); } catch {} };
  const ajouterSignal = (id, { pos = 0, neg = 0, raison }) => {
    const l = db.raw.prepare(`SELECT signaux, neg FROM classement_usages WHERE id = ?`).get(id); if (!l) return;
    let s = []; try { s = JSON.parse(l.signaux || '[]'); } catch {}
    s.push({ r: String(raison || '').slice(0, 80), p: pos || undefined, n: neg || undefined, at: iso() }); if (s.length > 12) s = s.slice(-12);
    db.raw.prepare(`UPDATE classement_usages SET pos = pos + ?, neg = neg + ?, signaux = ? WHERE id = ?`).run(pos, neg, JSON.stringify(s), id);
  };

  /** Un usage. Même candidat dans le même fil depuis moins de 10 min (même tour) : la ligne existante. → id */
  function usage({ categorie, tache = '*', candidat, thread_id = null, project_id = null, source = null }) {
    if (!categorie || !candidat) return null;
    candidat = String(candidat).slice(0, 120); tache = String(tache || '*').slice(0, 60);
    if (thread_id) {
      const deja = db.raw.prepare(`SELECT id FROM classement_usages WHERE categorie = ? AND candidat = ? AND thread_id = ? AND at >= ? AND suites = 0 ORDER BY id DESC LIMIT 1`)
        .get(categorie, candidat, thread_id, iso(maintenant() - 600e3));
      if (deja) return deja.id;
    }
    const x = db.raw.prepare(`INSERT INTO classement_usages(categorie, tache, candidat, thread_id, project_id, source, at, pos) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(categorie, tache, candidat, thread_id, project_id, source, iso(), R().silence);
    return Number(x.lastInsertRowid);
  }
  const lireUsage = id => db.raw.prepare(`SELECT * FROM classement_usages WHERE id = ?`).get(Number(id)) || null;
  /** 👍 (+1) / 👎 (-1) / 0 (retirer) sur un usage. */
  function voter(id, v) {
    const u = lireUsage(id); if (!u) throw new Error('usage introuvable');
    v = Math.sign(Number(v) || 0);
    db.raw.prepare(`UPDATE classement_usages SET vote = ? WHERE id = ?`).run(v || null, u.id);
    emit({ type: 'classement', categorie: u.categorie, candidat: u.candidat });
    return { ...lireUsage(u.id), stats: stats(u.categorie, u.candidat) };
  }
  /** Note donnée depuis la Bibliothèque (hors d'un fil) : un usage « bibliotheque » avec le vote. */
  function voterCandidat(categorie, candidat, v, tache = '*') {
    const id = db.raw.prepare(`INSERT INTO classement_usages(categorie, tache, candidat, source, at) VALUES (?, ?, ?, 'bibliotheque', ?)`).run(categorie, tache, String(candidat), iso()).lastInsertRowid;
    return voter(Number(id), v);
  }
  function signal(id, s) { ajouterSignal(id, s); }
  /** Signal sur les usages encore « ouverts » d'un fil (tour récent, moins de R.suites messages de l’utilisateur depuis). */
  function signalFil(thread_id, s, { categories = null, ouverts = true, depuis_h = null } = {}) {
    const r = R();
    const lignes = db.raw.prepare(`SELECT id, categorie, neg FROM classement_usages WHERE thread_id = ? AND at >= ? ${ouverts ? 'AND suites < ?' : 'AND ? >= 0'} ORDER BY id DESC LIMIT 60`)
      .all(thread_id, iso(maintenant() - (depuis_h ?? r.fenetre_h) * 3600e3), ouverts ? r.suites : 0)
      .filter(l => !categories || categories.includes(l.categorie));
    for (const l of lignes) {
      const neg = s.neg ? Math.max(0, Math.min(s.neg, r.critique_max - l.neg)) : 0;
      if (s.neg && !neg && !s.pos) continue;
      ajouterSignal(l.id, { ...s, neg });
    }
    return lignes.length;
  }

  const candidatInfo = (categorie, candidat) => db.raw.prepare(`SELECT * FROM classement_candidats WHERE categorie = ? AND candidat = ?`).get(categorie, String(candidat)) || null;
  /** Fiche d'un candidat : a priori (ex. 0,5 pour un import à l'essai), forçage (inclus / exclu), infos libres. */
  function declarer(categorie, candidat, { prior, essai, info, force } = {}) {
    const a = candidatInfo(categorie, candidat) || {};
    db.raw.prepare(`INSERT OR REPLACE INTO classement_candidats(categorie, candidat, prior, force, essai, info, maj_le) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(categorie, String(candidat), prior ?? a.prior ?? null, force === undefined ? a.force ?? null : force, essai === undefined ? a.essai || 0 : essai ? 1 : 0,
        info === undefined ? a.info ?? null : JSON.stringify(info), iso());
    return candidatInfo(categorie, candidat);
  }
  /** Remettre dans la sélection (« inclus »), exclure (« exclu ») ou laisser la note décider (null). */
  const forcer = (categorie, candidat, force) => { if (![null, 'inclus', 'exclu'].includes(force)) throw new Error('force : inclus, exclu ou null'); return declarer(categorie, candidat, { force }); };

  function stats(categorie, candidat, { tache = null } = {}) {
    const lignes = db.raw.prepare(`SELECT at, pos, neg, vote, source FROM classement_usages WHERE categorie = ? AND candidat = ? ${tache ? 'AND tache = ?' : 'AND ? IS NULL'}`).all(categorie, String(candidat), tache);
    const c = candidatInfo(categorie, candidat);
    const s = statsDe(lignes, { maintenant: maintenant(), R: R(), prior: c?.prior ?? R().prior, force: c?.force || null });
    return { ...s, ...(c?.essai ? { essai: true } : {}) };
  }
  /** Tous les candidats connus d'une catégorie (usages ou fiche), avec leurs stats. */
  function tous(categorie) {
    const ids = new Set([...db.raw.prepare(`SELECT DISTINCT candidat FROM classement_usages WHERE categorie = ?`).all(categorie).map(x => x.candidat),
      ...db.raw.prepare(`SELECT candidat FROM classement_candidats WHERE categorie = ?`).all(categorie).map(x => x.candidat)]);
    const taches = c => db.raw.prepare(`SELECT tache, COUNT(*) n FROM classement_usages WHERE categorie = ? AND candidat = ? GROUP BY tache ORDER BY n DESC`).all(categorie, c);
    return [...ids].map(id => ({ id, stats: stats(categorie, id), taches: taches(id) }));
  }
  /** Classe des candidats ({ id, groupe }) d'une catégorie. → { ordre, sortis } (voir classerGroupes). */
  function classer(categorie, candidats, { tache = null } = {}) {
    const l = candidats.map(c => (typeof c === 'string' ? { id: c } : c)).map(c => ({ ...c, stats: stats(categorie, c.id, { tache }) }));
    return classerGroupes(l, { rng, exploration: R().exploration });
  }
  /** Classement d'une catégorie par tâche (groupe = tâche la plus fréquente du candidat). */
  function tableau(categorie, { groupe = null } = {}) {
    const l = tous(categorie).map(c => ({ ...c, groupe: groupe ? groupe(c.id) : c.taches[0]?.tache || '*' }));
    const { ordre, sortis } = classerGroupes(l, { rng: () => 1 });
    return [...ordre, ...sortis].sort((a, b) => String(a.groupe).localeCompare(String(b.groupe)) || a.rang - b.rang)
      .map(c => ({ id: c.id, groupe: c.groupe, rang: c.rang, sur: c.sur, ...c.stats }));
  }

  // ------------------------------------------------------------------ Signaux lus sur le bus du moteur
  // Usages « ouverts » d'un fil : ceux du dernier tour. L’utilisateur répond → critique / merci / relance, puis suites += 1.
  const derniersMessages = new Map(); // fil → mots du dernier message de l’utilisateur (relance)
  function surMessageUtilisateur(thread_id, texte) {
    const r = R(), mt = mots(texte), avant = derniersMessages.get(thread_id);
    derniersMessages.set(thread_id, mt); if (derniersMessages.size > 500) derniersMessages.delete(derniersMessages.keys().next().value);
    if (CRITIQUE.test(texte)) signalFil(thread_id, { neg: r.critique, raison: `critique : ${String(texte).replace(/\s+/g, ' ').slice(0, 50)}` });
    else if (avant && mt.size >= 3 && jaccard(avant, mt) >= 0.6) signalFil(thread_id, { neg: r.critique, raison: 'relance (même demande redite)' });
    else if (MERCI.test(texte)) signalFil(thread_id, { pos: r.merci, raison: 'merci' });
    db.raw.prepare(`UPDATE classement_usages SET suites = suites + 1 WHERE thread_id = ? AND suites < ? AND at >= ?`).run(thread_id, r.suites, iso(maintenant() - r.fenetre_h * 3600e3));
  }
  const outilsTour = new Map(); // fil|id outil → { nom, usage }
  const MCP = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/;
  let crochets = { roleDuFil: () => null, roleCreneau: () => null, estRole: () => false, capaciteMcp, outil: null };
  function observer(ev) {
    if (!ev?.type) return;
    const th = ev.thread_id ? db.getThread(ev.thread_id) : null;
    if (!th || th.incognito) return;
    if (ev.type === 'message' && ev.message) {
      const m = ev.message;
      if (m.role === 'user' && m.author === 'proprio') return surMessageUtilisateur(th.id, String(m.content || ''));
      if (m.role === 'assistant' && m.model && m.author && m.author !== 'jacquard') {
        let role = null; try { role = crochets.roleDuFil(th) || null; } catch {}
        const tache = role || th.kind || 'fil';
        usage({ categorie: 'modele', tache, candidat: `${m.author}:${m.model}`, thread_id: th.id, project_id: th.project_id, source: 'tour' });
        // Rôle du créneau (principal, pilote) ou permanent (auditeur) : un usage du rôle aussi (08/12), sans changer la tâche des modèles.
        let roleU = role; if (!roleU) { try { roleU = crochets.roleCreneau(th) || null; } catch {} }
        if (roleU) usage({ categorie: 'role', tache: th.kind || 'fil', candidat: roleU, thread_id: th.id, project_id: th.project_id, source: 'tour' });
      }
      return;
    }
    if (ev.type === 'tool' && ev.tool?.name) {
      const nom = String(ev.tool.name), mm = MCP.exec(nom);
      let id = null;
      if (mm && mm[1] !== 'jacquard') id = usage({ categorie: 'mcp', tache: crochets.capaciteMcp(mm[1]), candidat: mm[1], thread_id: th.id, project_id: th.project_id, source: 'outil' });
      else if (!/^(Read|Glob|Grep|TodoWrite|Task\w*)$/.test(nom)) id = usage({ categorie: 'outil', tache: '*', candidat: nom.replace(/^mcp__jacquard__/, ''), thread_id: th.id, project_id: th.project_id, source: 'outil' });
      // Sous-agent lancé sous le nom d'un rôle (Agent / Task, subagent_type) : un usage de ce rôle.
      if (/^(Agent|Task)$/.test(nom) && ev.tool.input?.subagent_type) { const sa = String(ev.tool.input.subagent_type); try { if (crochets.estRole(sa)) usage({ categorie: 'role', tache: 'sous-agent', candidat: sa, thread_id: th.id, project_id: th.project_id, source: 'sous-agent' }); } catch {} }
      try { crochets.outil?.(ev.tool, th); } catch {}
      if (id) { outilsTour.set(`${th.id}|${ev.tool.id}`, id); if (outilsTour.size > 3000) outilsTour.delete(outilsTour.keys().next().value); }
      return;
    }
    if (ev.type === 'tool_result' && ev.error) {
      const r = R(), id = outilsTour.get(`${th.id}|${ev.id}`), txt = String(ev.text || '');
      if (/interrompu|aborted/i.test(txt)) return;
      const garde = /Garde Jacquard|refus[ée] par le garde/i.test(txt);
      if (id) signal(id, { neg: garde ? r.refus_garde : r.erreur, raison: garde ? 'refus du garde' : `erreur : ${txt.replace(/\s+/g, ' ').slice(0, 50)}` });
      if (garde) signalFil(th.id, { neg: r.refus_garde / 2, raison: 'action refusée par le garde' }, { categories: ['modele', 'skill', 'role'] });
      return;
    }
    if ((ev.type === 'reprise' || ev.type === 'fallback') && (ev.provider || ev.from)) {
      const cand = `${ev.provider || ev.from}${ev.model ? ':' + ev.model : ''}`;
      const id = usage({ categorie: 'modele', tache: th.kind || 'fil', candidat: cand, thread_id: th.id, project_id: th.project_id, source: 'reprise' });
      if (id) signal(id, { neg: R().reprise, raison: `reprise : ${String(ev.cause || ev.error || '').slice(0, 50)}` });
    }
  }
  runner?.bus?.on?.('ev', ev => { try { observer(ev); } catch (e) { journal(`Classement : événement non lu (${e.message})`); } });

  /** Rétrospective (lot 6) : verdict sur des fils → signal sur leurs usages des dernières 48 h. */
  function retrospective({ threadIds = [], verdict }) {
    const r = R();
    for (const t of threadIds) signalFil(t, verdict?.optimal === false ? { neg: r.retro_ko, raison: `rétrospective : ${String(verdict.gaspillage || 'améliorable').slice(0, 50)}` } : { pos: r.retro_ok, raison: 'rétrospective : optimal' }, { ouverts: false, depuis_h: 48 });
  }
  /** Ménage : usages de plus d'un an (leur poids est < 7 %). */
  const elaguer = () => db.raw.prepare(`DELETE FROM classement_usages WHERE at < ?`).run(iso(maintenant() - 365 * 864e5)).changes;
  const brancher = c => { crochets = { ...crochets, ...c }; };

  return { usage, lireUsage, voter, voterCandidat, signal, signalFil, stats, tous, classer, tableau, declarer, forcer, candidatInfo, observer, retrospective, elaguer, brancher, reglages: R };
}
