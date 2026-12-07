// Mesure des 3 axes (audit des conversations, 27/11) : CONTEXTE, FIABILITÉ, VITESSE, en lecture seule sur la base.
// Utilisé par scripts/mesure-3-axes.mjs (rapport texte ou JSON) et par GET /api/mesure-3-axes (même JSON).
// Toutes les requêtes tolèrent une base plus ancienne (colonnes ou tables absentes → valeurs nulles, jamais d'erreur).

const q = (db, sql, ...a) => { try { return db.prepare(sql).all(...a); } catch { return []; } };
const q1 = (db, sql, ...a) => { try { return db.prepare(sql).get(...a); } catch { return undefined; } };
const aCol = (db, table, col) => q(db, `PRAGMA table_info(${table})`).some(c => c.name === col);

export function stats(valeurs) {
  const v = valeurs.filter(x => x != null && Number.isFinite(Number(x))).map(Number).sort((a, b) => a - b);
  if (!v.length) return { n: 0, mediane: null, p90: null, max: null };
  const pc = p => v[Math.min(v.length - 1, Math.floor(p * (v.length - 1) + 0.5))];
  return { n: v.length, mediane: pc(0.5), p90: pc(0.9), max: v.at(-1) };
}

// Résultat d'un outil en erreur : refus du garde, carte d'accord déposée, refus de permission du CLI, ou vraie erreur.
export function classerResultat(texte = '') {
  const t = String(texte);
  if (/Garde Jacquard/.test(t)) return 'garde';
  if (/En attente de toi|DÉJÀ en attente|Demande Q\d+ déposée/.test(t)) return 'accord';
  if (/Permission to use .* (has been )?denied|permission.*denied|don't ask mode|auto mode classifier/i.test(t)) return 'permission';
  return 'erreur';
}

// Commande en lecture pure (aucune écriture) : ls, cat, git log, find, python3 -c "import …"…
const LECTURE = /^\s*(ls|cat|head|tail|less|find|grep|rg|stat|wc|du|df|file|tree|pwd|which|echo|test|git\s+(log|status|show|diff|branch|rev-parse|ls-files|remote|config\s+--get)|python3?\s+-c\s+["']?\s*import\s+[\w., ]+(;\s*print\([^)]*\))?\s*["']?\s*$)/;
export function estLecture(outil, input = {}) {
  if (/^(Read|Glob|Grep|natif:Read|natif:Glob|natif:Grep|WebSearch)$/.test(String(outil || ''))) return true;
  const cmd = String(input?.command ?? input?.commande ?? '');
  if (!cmd) return false;
  // Redirection vers un fichier (hors 2>/dev/null, 2>&1) = écriture.
  const sans = cmd.replace(/\d?>\s*\/dev\/null|2>&1/g, '');
  // « python3 -c "import numpy; print('ok')" » : test de présence d'un module, lecture pure.
  if (/^\s*python3?\s+-c\s+(["'])\s*import\s+[\w., ]+\s*(;\s*print\([^;]*\)\s*;?\s*)?\1\s*$/.test(sans)) return true;
  if (/(^|[^<])>{1,2}\s*[^&\s]/.test(sans) || /\b(rm|mv|cp|mkdir|touch|chmod|chown|tee|sed\s+-i|install|pip|npm|git\s+(commit|push|reset|checkout|merge|rebase|clean|add))\b/.test(sans)) return false;
  return sans.split(/\s*(?:&&|\|\||;|\|)\s*/).filter(Boolean).every(p => LECTURE.test(p) || /^\s*(sort|uniq|cut|awk\s+'[^']*'|head|tail|wc)\b/.test(p));
}

const pct = (a, b) => (b ? +(100 * a / b).toFixed(1) : null);

/**
 * @param db  base SQLite (node:sqlite, lecture seule suffit)
 * @param o   { depuis: ISO (défaut : 48 h), fil: id de fil (optionnel) }
 */
export function mesurer(db, { depuis = null, fil = null } = {}) {
  const since = depuis || new Date(Date.now() - 48 * 3600e3).toISOString();
  const fRun = fil ? ' AND (r.thread_id = ? OR r.parent_thread_id = ?)' : '';
  const aF = fil ? [fil, fil] : [];

  // ---------- CONTEXTE ----------
  // Socle = entrée du 1er appel principal de chaque run (consignes + outils + bloc de session + historique éventuel).
  const premiers = q(db, `SELECT r.id, r.kind, r.model, r.session_id, a.neufs, a.cache_lu, a.cache_ecrit FROM runs r
      JOIN appels_api a ON a.id = (SELECT MIN(x.id) FROM appels_api x WHERE x.run_id = r.id AND COALESCE(x.agent, 'principal') = 'principal')
      WHERE r.started_at >= ? AND r.provider LIKE 'claude%' AND r.kind IN ('chat', 'tache', 'redaction')${fRun}`, since, ...aF);
  const socle = stats(premiers.map(p => (p.neufs || 0) + (p.cache_lu || 0) + (p.cache_ecrit || 0)));
  const socleParKind = {};
  for (const k of [...new Set(premiers.map(p => p.kind))]) socleParKind[k] = stats(premiers.filter(p => p.kind === k).map(p => (p.neufs || 0) + (p.cache_lu || 0) + (p.cache_ecrit || 0)));
  // Session neuve = première apparition de ce session_id dans toute la base ; sinon reprise (--resume).
  let neuves = 0, reprises = 0;
  const vues = new Set();
  const avant = q(db, `SELECT DISTINCT session_id FROM runs WHERE session_id IS NOT NULL AND started_at < ?`, since);
  for (const x of avant) vues.add(x.session_id);
  for (const r of q(db, `SELECT r.session_id FROM runs r WHERE r.started_at >= ? AND r.session_id IS NOT NULL AND r.provider LIKE 'claude%' AND r.kind IN ('chat', 'tache', 'redaction')${fRun} ORDER BY r.id`, since, ...aF)) {
    if (vues.has(r.session_id)) reprises++; else { neuves++; vues.add(r.session_id); }
  }
  const comp = q(db, `SELECT tokens_avant, declencheur FROM compactions WHERE cree_le >= ?${fil ? ' AND thread_id = ?' : ''}`, since, ...(fil ? [fil] : []));
  const nbTours = q1(db, `SELECT COUNT(*) n FROM tours WHERE started_at >= ?${fil ? ' AND thread_id = ?' : ''}`, since, ...(fil ? [fil] : []))?.n || 0;
  const cache = q1(db, `SELECT COALESCE(SUM(r.cache_tokens), 0) lu, COALESCE(SUM(r.cache_ecrit), 0) ecrit, COALESCE(SUM(r.input_tokens), 0) entree FROM runs r WHERE r.started_at >= ? AND r.provider LIKE 'claude%'${fRun}`, since, ...aF) || {};
  const contexte = {
    socle_1er_appel: socle, socle_par_type: socleParKind,
    compactions: { nb: comp.length, auto: comp.filter(c => c.declencheur === 'auto').length, par_tour: nbTours ? +(comp.length / nbTours).toFixed(2) : null, tokens_avant: stats(comp.map(c => c.tokens_avant)) },
    sessions: { neuves, reprises, part_neuves_pct: pct(neuves, neuves + reprises) },
    cache: { relu_tokens: cache.lu || 0, ecrit_tokens: cache.ecrit || 0, entree_tokens: cache.entree || 0, part_relue_pct: pct(cache.lu || 0, cache.entree || 0) },
  };

  // ---------- FIABILITÉ ----------
  const msgs = q(db, `SELECT m.meta FROM messages m WHERE m.role = 'assistant' AND m.created_at >= ? AND m.meta LIKE '%"tools"%'${fil ? ' AND m.thread_id = ?' : ''}`, since, ...(fil ? [fil] : []));
  const parOutil = {};
  for (const m of msgs) {
    let meta = null; try { meta = JSON.parse(m.meta); } catch { continue; }
    for (const t of meta?.tools || []) {
      const o = (parOutil[t.name] ||= { appels: 0, garde: 0, accord: 0, permission: 0, erreur: 0 });
      o.appels++;
      if (t.error) o[classerResultat(t.result)]++;
    }
  }
  const outils = Object.entries(parOutil).map(([nom, o]) => ({ outil: nom, ...o, refus: o.garde + o.accord + o.permission, taux_vraies_erreurs_pct: pct(o.erreur, o.appels), taux_refus_pct: pct(o.garde + o.accord + o.permission, o.appels) }))
    .sort((a, b) => (b.erreur + b.refus) - (a.erreur + a.refus) || b.appels - a.appels);
  const total = outils.reduce((t, o) => ({ appels: t.appels + o.appels, garde: t.garde + o.garde, accord: t.accord + o.accord, permission: t.permission + o.permission, erreur: t.erreur + o.erreur }), { appels: 0, garde: 0, accord: 0, permission: 0, erreur: 0 });
  const etatsTours = Object.fromEntries(q(db, `SELECT etat, COUNT(*) n FROM tours WHERE started_at >= ?${fil ? ' AND thread_id = ?' : ''} GROUP BY etat`, since, ...(fil ? [fil] : [])).map(x => [x.etat, x.n]));
  const runsEchec = q1(db, `SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN r.ok = 0 THEN 1 ELSE 0 END), 0) echecs FROM runs r WHERE r.started_at >= ?${fRun}`, since, ...aF) || {};
  const accords = q(db, `SELECT id, type, statut, titre, detail, thread_id FROM demandes WHERE type IN ('permission', 'suppression') AND cree_le >= ?${fil ? ' AND thread_id = ?' : ''}`, since, ...(fil ? [fil] : []));
  const accLect = accords.filter(a => { let d = {}; try { d = JSON.parse(a.detail || '{}'); } catch {} return estLecture(d.outil?.replace(/^natif:/, ''), d.input); });
  const fiabilite = {
    outils: { total: { ...total, refus: total.garde + total.accord + total.permission, taux_vraies_erreurs_pct: pct(total.erreur, total.appels), taux_refus_pct: pct(total.garde + total.accord + total.permission, total.appels) }, par_outil: outils.slice(0, 15) },
    tours: { total: Object.values(etatsTours).reduce((a, b) => a + b, 0), par_etat: etatsTours, taux_echec_pct: pct((etatsTours.echec || 0) + (etatsTours.abandonne || 0), Object.values(etatsTours).reduce((a, b) => a + b, 0)) },
    runs: { total: runsEchec.n || 0, echecs: runsEchec.echecs || 0 },
    accords: { demandes: accords.length, ouverts: accords.filter(a => a.statut === 'ouverte').length, pour_lectures: accLect.length, pour_lectures_ouverts: accLect.filter(a => a.statut === 'ouverte').length, exemples_lectures: accLect.slice(0, 5).map(a => `Q${a.id} ${String(a.titre).slice(0, 90)}`) },
  };

  // ---------- VITESSE ----------
  const ttftCol = aCol(db, 'runs', 'ttft_ms');
  const ttft = ttftCol ? q(db, `SELECT r.kind, r.ttft_ms FROM runs r WHERE r.started_at >= ? AND r.ttft_ms IS NOT NULL${fRun}`, since, ...aF) : [];
  const ttftParKind = {};
  for (const k of [...new Set(ttft.map(x => x.kind))]) ttftParKind[k] = stats(ttft.filter(x => x.kind === k).map(x => x.ttft_ms));
  const tours = q(db, `SELECT kind, started_at, ended_at FROM tours WHERE started_at >= ? AND ended_at IS NOT NULL AND etat IN ('fini', 'echec')${fil ? ' AND thread_id = ?' : ''}`, since, ...(fil ? [fil] : []));
  const dureeParKind = {};
  for (const k of [...new Set(tours.map(t => t.kind || '?'))]) dureeParKind[k] = stats(tours.filter(t => (t.kind || '?') === k).map(t => (Date.parse(t.ended_at) - Date.parse(t.started_at)) / 1000));
  // Délégation : création du fil lancé → première réponse dans ce fil.
  const deleg = q(db, `SELECT t.id, t.created_at, (SELECT MIN(m.created_at) FROM messages m WHERE m.thread_id = t.id AND m.role = 'assistant') premiere
      FROM threads t WHERE t.parent_thread_id IS NOT NULL AND t.created_at >= ?${fil ? ' AND t.parent_thread_id = ?' : ''}`, since, ...(fil ? [fil] : []));
  const vitesse = {
    ttft_s: ttftCol ? { tous: stats(ttft.map(x => x.ttft_ms / 1000)), par_type: Object.fromEntries(Object.entries(ttftParKind).map(([k, s]) => [k, { ...s, mediane: s.mediane != null ? s.mediane / 1000 : null, p90: s.p90 != null ? s.p90 / 1000 : null, max: s.max != null ? s.max / 1000 : null }])), note: ttft.length ? null : 'pas encore de mesure (enregistrée à partir de cette version)' } : { note: 'colonne ttft_ms absente (base antérieure)' },
    duree_tour_s: { tous: stats(tours.map(t => (Date.parse(t.ended_at) - Date.parse(t.started_at)) / 1000)), par_type: dureeParKind },
    delegation_s: { ...stats(deleg.filter(d => d.premiere).map(d => (Date.parse(d.premiere) - Date.parse(d.created_at)) / 1000)), sans_reponse: deleg.filter(d => !d.premiere).length },
  };
  return { genere_le: new Date().toISOString(), depuis: since, fil, contexte, fiabilite, vitesse };
}

const k = n => (n == null ? '—' : n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} M` : n >= 1000 ? `${(n / 1000).toFixed(1).replace('.', ',')} k` : String(Math.round(n)));
const s1 = n => (n == null ? '—' : String(+(+n).toFixed(1)).replace('.', ','));
const st = (x, f = k, u = '') => (x?.n ? `médiane ${f(x.mediane)}${u}, p90 ${f(x.p90)}${u} (n = ${x.n})` : 'aucune donnée');

/** Rapport lisible en français. */
export function texte(m) {
  const L = [];
  const C = m.contexte, F = m.fiabilite, V = m.vitesse;
  L.push(`Mesure des 3 axes depuis ${m.depuis}${m.fil ? ` · fil ${m.fil}` : ''}`);
  L.push('', 'CONTEXTE');
  L.push(`- Socle (entrée du 1er appel d'un run, tokens) : ${st(C.socle_1er_appel)}`);
  for (const [t, x] of Object.entries(C.socle_par_type)) L.push(`    · ${t} : ${st(x)}`);
  L.push(`- Résumés automatiques : ${C.compactions.nb} (${s1(C.compactions.par_tour)} par tour) ; tokens avant résumé : ${st(C.compactions.tokens_avant)}`);
  L.push(`- Sessions : ${C.sessions.neuves} neuves, ${C.sessions.reprises} reprises (${s1(C.sessions.part_neuves_pct)} % de neuves)`);
  L.push(`- Cache : ${s1(C.cache.part_relue_pct)} % de l'entrée relue du cache (${k(C.cache.relu_tokens)} relus, ${k(C.cache.ecrit_tokens)} écrits sur ${k(C.cache.entree_tokens)})`);
  L.push('', 'FIABILITÉ');
  const T = F.outils.total;
  L.push(`- Outils : ${T.appels} appels ; vraies erreurs ${T.erreur} (${s1(T.taux_vraies_erreurs_pct)} %) ; refus ${T.refus} (${s1(T.taux_refus_pct)} % : garde ${T.garde}, cartes d'accord ${T.accord}, permission ${T.permission})`);
  for (const o of F.outils.par_outil.slice(0, 10)) L.push(`    · ${o.outil.padEnd(34)} ${String(o.appels).padStart(4)} appels · erreurs ${o.erreur} (${s1(o.taux_vraies_erreurs_pct)} %) · refus ${o.refus}`);
  L.push(`- Tours : ${F.tours.total} (${Object.entries(F.tours.par_etat).map(([e, n]) => `${e} ${n}`).join(', ') || '—'}) ; échec ${s1(F.tours.taux_echec_pct)} % ; runs en échec ${F.runs.echecs}/${F.runs.total}`);
  L.push(`- Accords demandés : ${F.accords.demandes} (ouverts ${F.accords.ouverts}) ; pour de simples lectures : ${F.accords.pour_lectures} (encore ouverts ${F.accords.pour_lectures_ouverts})`);
  for (const e of F.accords.exemples_lectures) L.push(`    · ${e}`);
  L.push('', 'VITESSE');
  if (V.ttft_s.tous) L.push(`- Délai avant le premier signe de vie : ${st(V.ttft_s.tous, s1, ' s')}${V.ttft_s.note ? ` (${V.ttft_s.note})` : ''}`); else L.push(`- Délai avant le premier signe de vie : ${V.ttft_s.note}`);
  for (const [t, x] of Object.entries(V.ttft_s.par_type || {})) L.push(`    · ${t} : ${st(x, s1, ' s')}`);
  L.push(`- Durée d'un tour : ${st(V.duree_tour_s.tous, s1, ' s')}`);
  for (const [t, x] of Object.entries(V.duree_tour_s.par_type)) L.push(`    · ${t} : ${st(x, s1, ' s')}`);
  L.push(`- Délégation (lancer_fil → 1re réponse) : ${st(V.delegation_s, s1, ' s')}${V.delegation_s.sans_reponse ? ` ; ${V.delegation_s.sans_reponse} fil(s) sans réponse` : ''}`);
  return L.join('\n');
}
