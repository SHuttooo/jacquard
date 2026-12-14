// Fiabilité de Jacquard (banc, axe « fiabilité ») :
//  - classement des échecs d'un tour par cause, et décision de réessayer (backoff exponentiel + gigue) ;
//  - journal des tours (table `tours`) : un tour resté « en cours » sans processus vivant est repéré, marqué
//    interrompu et repris (ou signalé dans le fil) — le message de l’utilisateur n'est jamais perdu en silence ;
//  - flux d'événements numérotés (SSE) : tampon circulaire pour rejouer après une coupure (Last-Event-ID) ;
//  - taux d'échec par cause sur une fenêtre, et état de santé.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

// ---------- Causes ----------
// Ordre important : la première règle qui correspond gagne.
export const erreurMontageProc = message => /bwrap: (?:Can't|Failed to) mount proc\b/i.test(String(message || ''));

const REGLES = [
  ['arret', /⏹|interrompu|AbortError|aborted/i],
  // INVALID_ARGUMENT (code 400) d'Antigravity : la conversation reprise est corrompue (03/12, fiche 2f572e1ff147, reprise
  // après redémarrage) ; un nouvel essai n'a de sens qu'en l'oubliant (runner : seulement si une session était reprise).
  ['session_introuvable', /No conversation found|session.*(not found|introuvable)|error_during_execution|INVALID_ARGUMENT \(code 400\)/i],
  // « You've hit your weekly limit » (Claude, 05-06/12) n'était reconnu par aucune règle : ni quota, ni bascule.
  ['quota', /rate.?limit|usage limit|limit reached|hit your (?:[a-z-]+ )?limit|(?:weekly|daily|monthly|session) limit|quota|\b429\b|too many requests|overloaded|\b529\b/i],
  ['auth', /\b401\b|unauthori[sz]ed|invalid api key|please run \/login|oauth token|not logged in|authentication|expired.*token|token.*expired/i],
  ['reseau', /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|socket hang up|fetch failed|network|\b50[0234]\b|internal server error|bad gateway|service unavailable|gateway timeout|stream (ended|closed)|premature close/i],
  ['delai', /délai maximum|timed? ?out|timeout/i],
  ['budget', /plafond|max_budget|budget/i],
  ['cli_crash', /code (null|137|139|143)|s'est arrêté sur le signal SIG[A-Z0-9]+|SIGKILL|SIGTERM|SIGSEGV|killed/i],
  ['bug', /is not defined|is not a function|Cannot read propert|undefined is not|TypeError|ReferenceError|SyntaxError/i],
  ['cli_args', /a quitté avec le code 1\b|unknown option|invalid (value|argument)|error: option/i],
];
export function classerErreur(message = '') {
  const m = String(message || '');
  if (erreurMontageProc(m)) return 'isolement';
  for (const [cause, re] of REGLES) if (re.test(m)) return cause;
  return 'autre';
}

// Causes passagères : un nouvel essai a de bonnes chances de marcher.
const TRANSITOIRES = new Set(['reseau', 'quota', 'cli_crash', 'session_introuvable']);
export const estTransitoire = cause => TRANSITOIRES.has(cause);

// Outils sans effet de bord : un tour qui n'a fait que lire peut être rejoué sans risque.
const LECTURE = /^(?:(?:Read|Glob|Grep|LS|WebSearch|WebFetch|TodoWrite|ToolSearch|mcp__jacquard__fiche_projet)$|mcp__jacquard__(?:lire_|lister_|chercher_)|mcp__claude_ai_\w+__(?:list|get|search|read)_)/;
// Chargement différé (lot 2) : utiliser_outil est jugé d'après l'outil réellement appelé.
const nomReel = t => (t?.name === 'mcp__jacquard__utiliser_outil' || t?.name === 'utiliser_outil') ? `mcp__jacquard__${String(t.input?.nom || '').replace(/^mcp__jacquard__/, '')}` : (t?.name || t);
export const sansEffet = tools => (tools || []).every(t => LECTURE.test(nomReel(t)));

/** Indice de reprise donné par le fournisseur : « retry after 30 », « resets at 14:05 », reset en secondes epoch. */
export function indiceReprise(message = '', data = null) {
  const m = String(message || '');
  let r = m.match(/retry[- ]after[^\d]{0,5}(\d+)/i);
  if (r) return Number(r[1]) * 1000;
  const reset = data?.rate_limit_info?.resetsAt ?? data?.resetsAt ?? data?.reset_at;
  if (reset) { const t = Number(reset) > 1e12 ? Number(reset) : Number(reset) > 1e9 ? Number(reset) * 1000 : Date.parse(reset); if (t) return Math.max(0, t - Date.now()); }
  r = m.match(/resets? (?:at )?(\d{1,2})[:h](\d{2})/i);
  if (r) { const d = new Date(); d.setHours(Number(r[1]), Number(r[2]), 0, 0); if (d < new Date()) d.setDate(d.getDate() + 1); return d - Date.now(); }
  return null;
}

// ---------- Quota épuisé ou limite passagère (amélioration auto du 30/11) ----------
// Un 429 « trop de requêtes » (rafale, serveur surchargé) passe en quelques secondes ou minutes ; un quota de forfait
// épuisé (fenêtre de 5 h, semaine, jour) ne revient qu'à sa remise à zéro. Les confondre faisait soit réessayer en boucle un
// forfait épuisé, soit écarter un fournisseur pour une simple rafale.
export const RE_LIMITE = /quota|rate.?limit|usage limit|limit reached|hit your limit|limite (d'usage|atteinte)|too many requests|\b429\b|épuis|overloaded|\b529\b|RESOURCE_EXHAUSTED|hit your (?:[a-z-]+ )?limit|(?:weekly|daily|monthly|session) limit|insufficient_quota/i;
const RE_TERMINAL = /usage limit|(?<!rate[ _-]?)limit reached|hit your (?:[a-z-]+ )?limit|weekly|hebdo|per day|daily|par jour|semaine|quota (exceeded|épuisé)|exceeded your (current )?quota|insufficient_quota|out of (credits|quota)|credit balance|épuis|session limit|(5|five)[- ]hour limit|limite d.usage/i;
const LONGUE_MS = 15 * 60e3; // une reprise annoncée à plus de 15 min = un quota, pas une rafale

/** Date « murale » d'un instant dans un fuseau : { y, mo (0-11), d, h, mi }. */
function partiesMurales(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { y: Number(p.year), mo: Number(p.month) - 1, d: Number(p.day), h: Number(p.hour) % 24, mi: Number(p.minute) };
}
/** Instant (ms) d'une heure murale dans un fuseau (sans fuseau : heure locale du serveur, comme avant). */
function heureMurale(y, mo, d, h, mi, tz) {
  if (!tz) return new Date(y, mo, d, h, mi, 0, 0).getTime();
  let t = Date.UTC(y, mo, d, h, mi);
  try { for (let i = 0; i < 2; i++) { const p = partiesMurales(t, tz); t -= Date.UTC(p.y, p.mo, p.d, p.h, p.mi) - Date.UTC(y, mo, d, h, mi); } } catch { return new Date(y, mo, d, h, mi).getTime(); }
  return t;
}

/** Heure de reprise annoncée dans le message (ms epoch) ou null : retry-after, « resets 3pm », « resets at 14:05 »,
 *  « try again in 2 days 3 hours », « usage limit reached|1764432000 » (Claude). */
export function finLimite(message = '', maintenant = Date.now()) {
  const m = String(message || '');
  let r = m.match(/\|(\d{10})\b/);
  if (r) return Number(r[1]) * 1000;
  r = m.match(/retry[- ]after[^\d]{0,5}(\d+)/i);
  if (r) return maintenant + Number(r[1]) * 1000;
  // Fuseau annoncé (« resets 1pm (Europe/Paris) », Claude) : l'heure est celle de ce fuseau, pas celle du serveur (06/12).
  const tz = (m.match(/\(([A-Za-z]+\/[A-Za-z_]+)\)/) || [])[1] || null;
  const h24 = (h, ap) => { let x = Number(h); if (ap) { x %= 12; if (/pm/i.test(ap)) x += 12; } return x; };
  // « resets Dec 7, 9am (Europe/Paris) » : limite hebdomadaire, date comprise (06/12, audit tokens).
  r = m.match(/resets?\s+(?:on\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (r && (r[4] || r[5])) {
    const mois = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(r[1].toLowerCase()) / 3;
    const an = new Date(maintenant).getUTCFullYear();
    let t = heureMurale(an, mois, Number(r[2]), h24(r[3], r[5]), Number(r[4] || 0), tz);
    if (t < maintenant - 86400e3) t = heureMurale(an + 1, mois, Number(r[2]), h24(r[3], r[5]), Number(r[4] || 0), tz);
    return t;
  }
  r = m.match(/resets?\s+(?:at\s+)?(\d{1,2})(?:[:h](\d{2}))?\s*(am|pm)?\b/i);
  if (r && (r[2] || r[3])) {
    const h = h24(r[1], r[3]);
    if (tz) {
      const j = partiesMurales(maintenant, tz);
      let t = heureMurale(j.y, j.mo, j.d, h, Number(r[2] || 0), tz);
      if (t <= maintenant) t = heureMurale(j.y, j.mo, j.d + 1, h, Number(r[2] || 0), tz);
      return t;
    }
    const d = new Date(maintenant); d.setHours(h, Number(r[2] || 0), 0, 0); if (d.getTime() <= maintenant) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  r = m.match(/(?:try again|réessa\w*|resets?|dans|in)\s+((?:\d+\s*(?:days?|jours?|j|hours?|heures?|h|minutes?|mins?|min|m|seconds?|secs?|s)\b[\s,et and]*)+)/i);
  if (r) {
    const U = { d: 86400e3, j: 86400e3, h: 3600e3, m: 60e3, s: 1e3 };
    let ms = 0;
    for (const [, n, u] of r[1].matchAll(/(\d+)\s*([a-zé]+)/gi)) { const k = /^(day|jour|j)/i.test(u) ? 'd' : /^(h)/i.test(u) ? 'h' : /^m/i.test(u) ? 'm' : 's'; ms += Number(n) * U[k]; }
    if (ms > 0) return maintenant + ms;
  }
  return null;
}

/**
 * null si l'erreur n'est pas une limite ; sinon { type: 'quota' (forfait épuisé, jusqu'à la remise à zéro) | 'limite'
 * (passagère), jusqua: ms|null }. quota = fenêtre connue de la santé ({ pct, resetsAt }) si on l'a.
 */
export function natureLimite(message = '', { quota = null, maintenant = Date.now() } = {}) {
  const m = String(message || '');
  const plein = Number(quota?.pct) >= 100;
  if (!RE_LIMITE.test(m) && !plein) return null;
  const fin = finLimite(m, maintenant);
  const resetConnu = quota?.resetsAt && Date.parse(quota.resetsAt) > maintenant ? Date.parse(quota.resetsAt) : null;
  if (RE_TERMINAL.test(m) || plein || (fin && fin - maintenant > LONGUE_MS)) return { type: 'quota', jusqua: fin && fin > maintenant ? fin : resetConnu };
  return { type: 'limite', jusqua: fin && fin > maintenant ? fin : null };
}

/** Délai avant l'essai n (1, 2, 3…) : exponentiel, gigue « pleine », borné ; un indice du fournisseur passe avant. */
export function delaiEssai(n, { base = 1500, max = 30000, indice = null, alea = Math.random } = {}) {
  if (indice != null && indice >= 0) return Math.min(indice + 250, 10 * 60e3);
  const plafond = Math.min(max, base * 2 ** (n - 1));
  return Math.round(plafond / 2 + alea() * plafond / 2);
}

/**
 * Décide si un échec mérite un nouvel essai.
 * @returns {{ reessayer: boolean, cause: string, delai: number, raison: string }}
 */
export function decider({ erreur, essai, max = 3, sortie = '', tools = [], indice = null, delaiMaxAttente = 120e3 }) {
  const cause = classerErreur(erreur);
  const non = raison => ({ reessayer: false, cause, delai: 0, raison });
  if (!estTransitoire(cause)) return non('cause non passagère');
  // Forfait épuisé (et pas de reprise proche annoncée) : attendre ne sert à rien, on passe au modèle suivant.
  if (cause === 'quota' && natureLimite(erreur)?.type === 'quota' && !(indice != null && indice >= 0 && indice <= delaiMaxAttente)) return non('quota épuisé : on passe au modèle suivant');
  if (essai >= max) return non(`${max} essais atteints`);
  if (!sansEffet(tools)) return non('le tour a déjà agi (outil avec effet) : pas de nouvel essai automatique');
  if (String(sortie || '').trim()) return non('une réponse a déjà été diffusée');
  const delai = delaiEssai(essai, { indice });
  if (delai > delaiMaxAttente) return non(`reprise annoncée dans ${Math.round(delai / 60e3)} min : on passe au modèle suivant`);
  return { reessayer: true, cause, delai, raison: 'passagère' };
}

/** Attente interrompable (bouton Arrêter). */
export const attendre = (ms, signal) => new Promise(ok => {
  if (signal?.aborted) return ok(false);
  const t = setTimeout(() => ok(true), ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); ok(false); }, { once: true });
});

// ---------- Journal des tours ----------
export const CAUSE_ARRET_CONTROLE = 'arret_controle';
export const MAX_REPRISES_GRATUITES = 5;
function identiteProcessusLinux(pid) {
  // Champ 22 de /proc/PID/stat, mesuré en ticks depuis le démarrage du noyau.
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  const debut = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
  const demarrage = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  return demarrage + '/' + debut;
}
export function createFiabilite({ db, instance = randomUUID().slice(0, 8), tailleTampon = 1000,
  identifierProcessus = process.platform === 'linux' ? identiteProcessusLinux : null,
}) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS tours (
    id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, project_id TEXT, message_id INTEGER, kind TEXT,
    etat TEXT NOT NULL DEFAULT 'en_cours',      -- en_cours | fini | echec | arrete | coupe | repris | abandonne
    cause TEXT, erreur TEXT, essais INTEGER NOT NULL DEFAULT 1, reprises INTEGER NOT NULL DEFAULT 0,
    provider TEXT, model TEXT, session_id TEXT, instance TEXT, started_at TEXT NOT NULL, ended_at TEXT)`);
  db.raw.exec(`CREATE INDEX IF NOT EXISTS tours_etat ON tours(etat, started_at)`);
  // Effort du tour (02/12, audit « imprimante ») : la reprise après redémarrage garde le modèle ET l'effort du tour coupé
  // (le tour 633 était reparti en carbon-high au lieu de medium, faute d'effort connu).
  try { if (!db.raw.prepare(`PRAGMA table_info(tours)`).all().some(c => c.name === 'effort')) db.raw.exec(`ALTER TABLE tours ADD COLUMN effort TEXT`); } catch {}
  // Reprise exacte (lot G, 06/12) : lien vers le tour coupé que ce tour reprend (chaîne des reprises, server/etapes-tour.mjs).
  try { if (!db.raw.prepare(`PRAGMA table_info(tours)`).all().some(c => c.name === 'reprise_de')) db.raw.exec(`ALTER TABLE tours ADD COLUMN reprise_de INTEGER`); } catch {}
  const now = () => new Date().toISOString();
  // Arrêt CONTRÔLÉ (07/12, fix/reprise-apres-maj) : un tour coupé par une mise en service ou un redémarrage voulu (SIGTERM :
  // maj.sh, mise-en-service-nas.sh, docker restart) porte la cause « arret_controle ». Sa reprise ne consomme pas une des
  // reprises automatiques du fil (au plus MAX_REPRISES_GRATUITES d'affilée dans une chaîne : un tour qui provoquerait
  // lui-même chaque redémarrage ne repart pas sans fin).
  // 10/12 : le PID du CLI est aussi son groupe sur Unix (processus lancé détaché).
  if (!db.raw.prepare('PRAGMA table_info(tours)').all().some(c => c.name === 'pid')) {
    db.raw.exec('ALTER TABLE tours ADD COLUMN pid INTEGER');
  }
  if (!db.raw.prepare('PRAGMA table_info(tours)').all().some(c => c.name === 'pid_origine')) {
    db.raw.exec('ALTER TABLE tours ADD COLUMN pid_origine TEXT');
  }
  const originePid = pid => {
    try { return identifierProcessus?.(pid) ?? null; }
    catch (e) {
      if (!['ENOENT', 'ESRCH', 'EACCES', 'EPERM'].includes(e.code)) throw e;
      return null;
    }
  };
  const processusVivant = ({ pid, pid_origine }) => {
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    try { process.kill(pid, 0); }
    catch (e) { if (e.code === 'ESRCH') return false; }
    // Une identité illisible ne permet pas de lancer un doublon.
    const courante = pid_origine && originePid(pid);
    return !courante || courante === pid_origine;
  };
  const gratuitesChaine = id => { let n = 0, t = db.raw.prepare(`SELECT cause, reprise_de FROM tours WHERE id = ?`).get(id); const vus = new Set();
    while (t && t.cause === CAUSE_ARRET_CONTROLE && !vus.has(id)) { vus.add(id); n++; id = t.reprise_de; t = id ? db.raw.prepare(`SELECT cause, reprise_de FROM tours WHERE id = ?`).get(id) : null; } return n; };
  const tours = {
    gratuitesChaine,
    debut: ({ thread_id, project_id, message_id, kind, reprise_de = null }) => {
      const p = reprise_de ? db.raw.prepare(`SELECT reprises, cause FROM tours WHERE id = ?`).get(reprise_de) : null;
      const gratuite = p?.cause === CAUSE_ARRET_CONTROLE && gratuitesChaine(reprise_de) <= MAX_REPRISES_GRATUITES;
      const reprises = p ? (p.reprises || 0) + (gratuite ? 0 : 1) : 0;
      return Number(db.raw.prepare(`INSERT INTO tours(thread_id, project_id, message_id, kind, instance, reprises, reprise_de, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(thread_id, project_id ?? null, message_id ?? null, kind ?? null, instance, reprises, reprise_de ?? null, now()).lastInsertRowid);
    },
    /** Tours coupés que ce tour reprend, du plus ancien au plus récent (sans lui-même ; 10 au plus). */
    ancetres: id => { const out = []; let t = db.raw.prepare(`SELECT reprise_de FROM tours WHERE id = ?`).get(id); while (t?.reprise_de && out.length < 10 && !out.includes(t.reprise_de)) { out.unshift(t.reprise_de); t = db.raw.prepare(`SELECT reprise_de FROM tours WHERE id = ?`).get(t.reprise_de); } return out; },
    /** Tour en cours d'un fil (le plus récent), ou null. */
    enCoursDe: thread_id => db.raw.prepare(`SELECT id FROM tours WHERE thread_id = ? AND etat = 'en_cours' ORDER BY id DESC LIMIT 1`).get(thread_id)?.id ?? null,
    essai: (id, { provider, model, essais, effort = null }) => db.raw.prepare(`UPDATE tours SET provider = ?, model = ?, essais = ?, effort = ?, pid = NULL, pid_origine = NULL WHERE id = ?`).run(provider ?? null, model ?? null, essais, effort ?? null, id),
    detaches: running => db.raw.prepare("SELECT * FROM tours WHERE etat IN ('en_cours','coupe') AND instance IS NOT ? AND pid IS NOT NULL").all(instance)
      .filter(t => !running.has(t.thread_id) && processusVivant(t)),
    sortieInverifiable: threadId => db.raw.prepare("SELECT * FROM tours WHERE thread_id = ? AND cause = 'processus_non_rattache'").all(threadId).some(processusVivant),
    demanderArret: threadId => db.raw.prepare("UPDATE tours SET cause = 'arret_demande' WHERE thread_id = ? AND etat IN ('en_cours', 'coupe')").run(threadId),
    processus: (id, pid) => db.raw.prepare('UPDATE tours SET pid = ?, pid_origine = ? WHERE id = ?').run(pid ?? null, pid ? originePid(pid) : null, id),
    session: (id, session_id) => db.raw.prepare(`UPDATE tours SET session_id = ? WHERE id = ?`).run(session_id, id),
    fin: (id, { etat = 'fini', erreur = null, cause = null } = {}) =>
      db.raw.prepare(`UPDATE tours SET etat = ?, erreur = ?, cause = COALESCE(?, cause), ended_at = ? WHERE id = ? AND etat IN ('en_cours', 'coupe')`)
        .run(etat, erreur ? String(erreur).slice(0, 2000) : null, cause ?? (erreur ? classerErreur(erreur) : null), now(), id),
    marquer: (id, etat, cause) => db.raw.prepare(`UPDATE tours SET etat = ?, cause = COALESCE(?, cause), ended_at = COALESCE(ended_at, ?) WHERE id = ?`).run(etat, cause ?? null, now(), id),
    get: id => db.raw.prepare(`SELECT * FROM tours WHERE id = ?`).get(id),
    /** Arrêt contrôlé (SIGTERM) : les tours encore en cours sont notés « arret_controle », toujours en cours (repris au démarrage). */
    arretControle: ids => { let n = 0; for (const id of ids) n += db.raw.prepare(`UPDATE tours SET cause = ? WHERE id = ? AND etat = 'en_cours' AND cause IS NOT 'arret_demande'`).run(CAUSE_ARRET_CONTROLE, id).changes; return n; },
    /** Tours « en cours » qui ne tournent plus : instance précédente (redémarrage) ou fil absent de `running`. */
    orphelins: (running) => db.raw.prepare(`SELECT * FROM tours WHERE etat = 'en_cours' OR (etat = 'coupe' AND kind IS NOT 'tache') ORDER BY id`).all()
      .filter(t => !running.has(t.thread_id) && !processusVivant(t)),
  };

  // ---------- Événements numérotés (SSE) ----------
  let seq = 0;
  const tampon = [];
  const numeroter = ev => { const e = { ...ev, _id: ++seq }; tampon.push(e); if (tampon.length > tailleTampon) tampon.shift(); return e; };
  /** Événements depuis l'id donné ; null si le tampon ne remonte plus jusque-là (ou autre instance) : resynchroniser. */
  const depuis = (dernier) => {
    if (dernier == null || dernier === '') return [];
    const [inst, n] = String(dernier).includes(':') ? String(dernier).split(':') : [instance, dernier];
    const id = Number(n);
    if (inst !== instance || !Number.isFinite(id) || id > seq) return null;
    if (id === seq) return [];
    if (!tampon.length || tampon[0]._id > id + 1) return null;
    return tampon.filter(e => e._id > id);
  };
  const idSse = e => `${instance}:${e._id}`;

  // ---------- Mesures ----------
  /** Taux d'échec des tours d'un fournisseur (journal runs + tours interrompus) sur `heures`, par cause. */
  function tauxEchec({ heures = 48, provider = 'claude', kind = null } = {}) {
    const since = new Date(Date.now() - heures * 3600e3).toISOString();
    const runs = db.raw.prepare(`SELECT ok, erreur, kind FROM runs WHERE started_at >= ? AND provider LIKE ? ${kind ? 'AND kind = ?' : ''}`).all(since, provider ? provider + '%' : '%', ...(kind ? [kind] : []));
    const parCause = {};
    let echecs = 0;
    for (const r of runs) if (!r.ok) { echecs++; const c = classerErreur(r.erreur); parCause[c] = (parCause[c] || 0) + 1; }
    // Tours coupés (redémarrage, processus perdu) : ils n'ont jamais écrit de ligne dans runs.
    const coupes = db.raw.prepare(`SELECT COUNT(*) n FROM tours WHERE started_at >= ? AND etat IN ('interrompu', 'coupe', 'repris', 'abandonne') ${provider ? "AND (provider IS NULL OR provider LIKE ?)" : ''}`).get(since, ...(provider ? [provider + '%'] : [])).n;
    if (coupes) parCause.interrompu_redemarrage = (parCause.interrompu_redemarrage || 0) + coupes;
    const total = runs.length + coupes;
    // Tours « perdus » pour l’utilisateur : finis sans réponse utile (échec final ou abandon).
    const perdus = db.raw.prepare(`SELECT COUNT(*) n FROM tours WHERE started_at >= ? AND etat IN ('echec', 'abandonne')`).get(since).n;
    return { heures, provider, total, echecs: echecs + coupes, taux: total ? +((echecs + coupes) / total * 100).toFixed(1) : 0, par_cause: parCause, tours_perdus: perdus };
  }

  return { instance, tours, numeroter, depuis, idSse, tauxEchec, get seq() { return seq; } };
}
