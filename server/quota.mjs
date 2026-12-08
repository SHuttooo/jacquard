// Quotas restants des abonnements, par fenêtre. Aucune clé API, aucun jeton lu dans des fichiers.
// Sources :
//  - Codex      : `codex app-server` (JSON-RPC stdio, account/rateLimits/read) ; repli : dernier rollout-*.jsonl
//  - Claude     : fichier data/quota/claude.json (écrit par server/statusline-capture.mjs),
//                 événements rate_limit_event (notePlanEvent), sinon estimation depuis la table runs
//  - Antigravity: `agy -p /usage --output-format json` (lecture seule, cache 5 min) ; repli : data/quota/antigravity.json (statusline)
//  - Locaux     : aucun quota
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOSSIER_QUOTA = path.join(RACINE, 'data', 'quota');

const NOMS = {
  five_hour: '5 heures',
  seven_day: 'Semaine, tous modèles',
  seven_day_fable: 'Semaine, Fable',
  seven_day_opus: 'Semaine, Opus',
  seven_day_sonnet: 'Semaine, Sonnet',
  seven_day_overage_included: 'Semaine, usage en plus inclus',
  primary: '5 heures',
  secondary: 'Semaine',
};
// Fenêtres connues par plan quand le YAML n'en déclare pas.
const FENETRES_PAR_PLAN = {
  claude: { ultra: ['five_hour', 'seven_day', 'seven_day_fable'], max: ['five_hour', 'seven_day', 'seven_day_opus'], pro: ['five_hour', 'seven_day'] },
};
const DUREE_FENETRE_MS = { five_hour: 5 * 3600e3, seven_day: 7 * 24 * 3600e3, seven_day_fable: 7 * 24 * 3600e3 };

const nomFenetre = (id) => NOMS[id] || id.replace(/_/g, ' ');
const iso = (epochS) => (epochS != null && isFinite(epochS) ? new Date(epochS * 1000).toISOString() : null);
const borne = (x) => (x == null || !isFinite(x) ? null : Math.max(0, Math.min(100, Math.round(x * 10) / 10)));
const lireJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// Une fenêtre dont la remise à zéro est passée a été réinitialisée depuis la mesure.
function appliquerReset(f) {
  if (f.resetsAt && Date.parse(f.resetsAt) < Date.now()) return { ...f, usedPct: 0, resetsAt: null, confiance: 'estime' };
  return f;
}

// ---------- Codex ----------
function trouverCodex() {
  const base = path.join(process.env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin');
  try {
    const cands = fs.readdirSync(base)
      .map((d) => path.join(base, d, 'codex.exe'))
      .filter((f) => fs.existsSync(f))
      .map((f) => ({ f, t: fs.statSync(f).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    return cands[0]?.f || null;
  } catch { return null; }
}

function appServerRateLimits(exe, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    let buf = '', fini = false;
    const fin = (err, val) => { if (fini) return; fini = true; clearTimeout(tm); try { p.kill(); } catch {} err ? reject(err) : resolve(val); };
    const tm = setTimeout(() => fin(new Error('délai dépassé (codex app-server)')), timeoutMs);
    const envoyer = (o) => p.stdin.write(JSON.stringify(o) + '\n');
    p.on('error', (e) => fin(e));
    p.on('exit', () => fin(new Error('codex app-server arrêté')));
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const ligne = buf.slice(0, i); buf = buf.slice(i + 1);
        let m; try { m = JSON.parse(ligne); } catch { continue; }
        if (m.id === 1) { envoyer({ method: 'initialized' }); envoyer({ id: 2, method: 'account/rateLimits/read' }); }
        else if (m.id === 2) { m.error ? fin(new Error(m.error.message || 'erreur rateLimits')) : fin(null, m.result); }
      }
    });
    envoyer({ id: 1, method: 'initialize', params: { clientInfo: { name: 'jacquard', title: 'Jacquard', version: '0.1' } } });
  });
}

function fenetresDepuisCodex(rl, source, observedAt, confiance) {
  const out = [];
  for (const id of ['primary', 'secondary']) {
    const w = rl?.[id];
    if (!w) continue;
    const used = w.usedPercent ?? w.used_percent;
    const mins = w.windowDurationMins ?? w.window_minutes;
    let resets = w.resetsAt != null ? iso(w.resetsAt) : null;
    if (!resets && w.resets_in_seconds != null) resets = new Date(Date.parse(observedAt) + w.resets_in_seconds * 1000).toISOString();
    const nom = mins ? (mins >= 10080 ? 'Semaine' : mins >= 1440 ? `${Math.round(mins / 1440)} jours` : `${Math.round(mins / 60)} heures`) : nomFenetre(id);
    out.push({ id, nom, usedPct: borne(used), resetsAt: resets, source, observedAt, confiance });
  }
  return out;
}

// Repli : dernier fichier rollout (le plus récent) contenant un token_count avec rate_limits.
function codexDepuisRollouts() {
  const racine = path.join(os.homedir(), '.codex', 'sessions');
  const fichiers = [];
  const parcourir = (d, prof) => {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && prof < 4) parcourir(p, prof + 1);
      else if (e.isFile() && /^rollout-.*\.jsonl$/.test(e.name)) { try { fichiers.push({ p, t: fs.statSync(p).mtimeMs }); } catch {} }
    }
  };
  parcourir(racine, 0);
  fichiers.sort((a, b) => b.t - a.t);
  for (const { p } of fichiers.slice(0, 8)) {
    let lignes; try { lignes = fs.readFileSync(p, 'utf8').split('\n'); } catch { continue; }
    for (let i = lignes.length - 1; i >= 0; i--) {
      if (!lignes[i].includes('rate_limits')) continue;
      let j; try { j = JSON.parse(lignes[i]); } catch { continue; }
      const rl = j?.payload?.rate_limits;
      if (j?.type === 'event_msg' && j?.payload?.type === 'token_count' && rl && (rl.primary || rl.secondary)) {
        const observedAt = j.timestamp || new Date().toISOString();
        return { fenetres: fenetresDepuisCodex(rl, 'rollout', observedAt, 'mesure'), plan: rl.plan_type || null };
      }
    }
  }
  return null;
}

let cacheCodex = { t: 0, val: null };
async function quotaCodex(abo) {
  // Mesure vue pendant un tour de Codex depuis moins de 10 min : elle suffit (pas besoin de lancer l'app-server).
  if (evenementCodex && Date.now() - Date.parse(evenementCodex.observedAt) < 600e3 && evenementCodex.fenetres.length) return { plan: evenementCodex.plan || abo.plan, fenetres: evenementCodex.fenetres.map(appliquerReset) };
  if (cacheCodex.val && Date.now() - cacheCodex.t < 60_000) return cacheCodex.val;
  let res, erreur;
  const exe = trouverCodex();
  if (exe) {
    try {
      const r = await appServerRateLimits(exe);
      const rl = r?.rateLimits;
      const now = new Date().toISOString();
      res = { plan: rl?.planType || abo.plan, fenetres: fenetresDepuisCodex(rl, 'codex app-server', now, 'mesure') };
    } catch (e) { erreur = e.message; }
  } else erreur = 'binaire codex introuvable';
  if (!res) {
    const r = codexDepuisRollouts();
    if (r) res = { plan: r.plan || abo.plan, fenetres: r.fenetres.map(appliquerReset), erreur: `app-server indisponible (${erreur}), repli sur le dernier rollout` };
    else res = { plan: abo.plan, fenetres: [], erreur: erreur || 'aucune donnée de quota Codex' };
  }
  cacheCodex = { t: Date.now(), val: res };
  return res;
}

// ---------- Claude ----------
const evenementsClaude = {}; // fenetreId -> { usedPct, resetsAt, observedAt, status }
let dernierEvtClaude = null;

// ev = rate_limit_event du flux stream-json de Claude (ou son rate_limit_info) :
// { status, rateLimitType, resetsAt, isUsingOverage, unifiedWindows: { seven_day: { utilization (0..1), resetsAt, status } } }
// Codex : rate_limits vus dans les événements de « codex exec » (plus récents que la dernière lecture de l'app-server).
let evenementCodex = null;
export function notePlanEvent(provider, ev) {
  if (provider === 'codex' && ev?.rate_limits) {
    const observedAt = new Date().toISOString();
    evenementCodex = { fenetres: fenetresDepuisCodex(ev.rate_limits, 'codex exec', observedAt, 'mesure'), plan: ev.rate_limits.plan_type || null, observedAt };
    return;
  }
  if (provider !== 'claude' || !ev) return;
  const info = ev.rate_limit_info || ev;
  const observedAt = new Date().toISOString();
  const t = info.rateLimitType || info.type;
  dernierEvtClaude = { status: info.status, type: t, isUsingOverage: !!info.isUsingOverage, observedAt };
  const uw = info.unifiedWindows || {};
  for (const [id, w] of Object.entries(uw)) {
    if (w?.utilization != null) evenementsClaude[id] = { usedPct: borne(w.utilization * 100), resetsAt: iso(w.resetsAt), observedAt, status: w.status };
  }
  if (t && info.utilization != null && !uw[t]) evenementsClaude[t] = { usedPct: borne(info.utilization * 100), resetsAt: iso(info.resetsAt), observedAt, status: info.status };
  // Refusé : la fenêtre est pleine, même sans pourcentage.
  if (t && info.status === 'rejected') evenementsClaude[t] = { usedPct: 100, resetsAt: iso(info.resetsAt), observedAt, status: 'rejected' };
}

async function quotaClaude(abo, db) {
  // Fenêtres du forfait, plus toutes celles que Claude a annoncées (ex. une jauge par modèle).
  const ids = [...new Set([...(abo.fenetres?.length ? abo.fenetres : (FENETRES_PAR_PLAN.claude[abo.plan] || ['five_hour', 'seven_day'])), ...Object.keys(evenementsClaude)])];
  const cap = lireJson(path.join(DOSSIER_QUOTA, 'claude.json'));
  const rl = cap?.rate_limits || {};
  const fen = [];
  for (const id of ids) {
    const s = rl[id];
    const e = evenementsClaude[id];
    const tCap = s ? Date.parse(cap.observedAt) : 0;
    const tEvt = e ? Date.parse(e.observedAt) : 0;
    let f = null;
    if (s && s.used_percentage != null && tCap >= tEvt) {
      f = { id, nom: nomFenetre(id), usedPct: borne(s.used_percentage), resetsAt: iso(s.resets_at), source: 'statusline', observedAt: cap.observedAt, confiance: 'mesure' };
    } else if (e) {
      f = { id, nom: nomFenetre(id), usedPct: e.usedPct, resetsAt: e.resetsAt, source: 'rate_limit_event', observedAt: e.observedAt, confiance: 'mesure' };
    }
    if (f) { fen.push(appliquerReset(f)); continue; }
    // Repli : estimation depuis les runs locaux comparés à un budget configurable (tokens).
    const budget = abo.budgets?.[id];
    const duree = DUREE_FENETRE_MS[id];
    if (budget && duree && db?.usageSince) {
      try {
        const u = db.usageSince('claude', new Date(Date.now() - duree).toISOString());
        const tok = (u.input_tokens || 0) + (u.output_tokens || 0);
        fen.push({ id, nom: nomFenetre(id), usedPct: borne((tok / budget) * 100), resetsAt: null, source: 'runs Jacquard (estimation)', observedAt: new Date().toISOString(), confiance: 'estime' });
      } catch { /* ignore */ }
    }
    // Sinon : fenêtre absente, ignorée proprement.
  }
  const res = { plan: abo.plan, fenetres: fen };
  if (!fen.length) res.erreur = 'aucune mesure Claude (statusline non installé, aucun événement reçu) et aucun budget configuré';
  if (dernierEvtClaude) res.dernierEvenement = dernierEvtClaude;
  return res;
}

// ---------- Antigravity ----------
// Source principale : « agy -p /usage --output-format json », commande officielle en lecture seule
// (changelog agy : « without starting an agent turn, spending quota, or leaving a conversation behind »).
// Réponse : command.data.groups[] = { name, buckets[] = { id, name, window: '5h'|'weekly', remaining_fraction, reset_time } }.
// Google donne un pourcentage restant par groupe de modèles, pas un nombre de tokens.
// Repli : fichier data/quota/antigravity.json (statusline, seulement en session interactive : agy -p ne lance pas la statusline).
const CACHE_AGY_MS = 5 * 60e3;       // mesure réussie : 5 min
const CACHE_AGY_ERREUR_MS = 60e3;    // échec : on réessaie après 1 min
let cacheAgy = { t: 0, val: null, enCours: null };
export function _viderCacheAgy() { cacheAgy = { t: 0, val: null, enCours: null }; }

function trouverAgy(commande) {
  const nom = commande || 'agy';
  if (path.isAbsolute(nom)) return fs.existsSync(nom) ? nom : null;
  const ext = process.platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  for (const d of (process.env.PATH || '').split(path.delimiter)) {
    for (const e of ext) { const f = path.join(d, nom + e); try { if (d && fs.statSync(f).isFile()) return f; } catch {} }
  }
  const def = path.join(process.env.LOCALAPPDATA || '', 'agy', 'bin', 'agy.exe');
  return process.env.LOCALAPPDATA && fs.existsSync(def) ? def : null;
}

function executerAgyUsage(exe, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    execFile(exe, ['-p', '/usage', '--output-format', 'json'], { encoding: 'utf8', timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      if (err) {
        // Code 2 : connexion par clé API (GEMINI_API_KEY), sans quota de compte à lire.
        const msg = err.code === 2 ? 'connecté par clé API : pas de quota d’abonnement à lire'
          : err.killed ? 'délai dépassé (agy -p /usage)'
          : (String(stderr || '').trim().split('\n').pop() || err.message).slice(0, 200);
        return reject(new Error(msg));
      }
      resolve(stdout);
    });
  });
}

const NOM_FENETRE_AGY = { '5h': '5 heures', weekly: 'Semaine' };
const nomGroupeAgy = (g) => (/^gemini/i.test(g) ? 'Gemini' : /claude|gpt/i.test(g) ? 'Claude et GPT via Antigravity' : g);

// Transforme la sortie JSON de « agy -p /usage » en fenêtres au format commun (usedPct = 100 − restant).
export function fenetresDepuisAgyUsage(sortie, observedAt = new Date().toISOString()) {
  const j = typeof sortie === 'string' ? (() => { try { return JSON.parse(sortie.trim()); } catch { return null; } })() : sortie;
  if (!j) throw new Error('réponse de agy illisible');
  if (j.status && j.status !== 'SUCCESS') throw new Error(`agy : ${j.status}${j.error ? ' — ' + String(j.error).slice(0, 150) : ''}`);
  const groupes = j.command?.data?.groups;
  if (!Array.isArray(groupes)) throw new Error('agy n’a pas renvoyé de quota (format inattendu)');
  const fen = [];
  for (const g of groupes) {
    for (const b of g?.buckets || []) {
      if (!b || b.disabled) continue;
      let restant = null;
      if (b.remaining_fraction != null) restant = b.remaining_fraction * 100;
      else if (b.remaining_amount != null && b.total_amount) restant = (b.remaining_amount / b.total_amount) * 100;
      if (restant == null || !isFinite(restant)) continue;
      const fenetre = NOM_FENETRE_AGY[b.window] || b.name || b.window || 'fenêtre';
      fen.push({
        id: b.id || `${g.name}-${b.window}`,
        nom: `${fenetre}, ${nomGroupeAgy(g.name || '')}`,
        groupe: g.name || null,
        usedPct: borne(100 - restant),
        restantPct: borne(restant),
        resetsAt: b.reset_time || null,
        source: 'agy -p /usage',
        observedAt,
        confiance: 'mesure',
      });
    }
  }
  if (!fen.length) throw new Error('agy n’a renvoyé aucune jauge de quota');
  return fen;
}

async function quotaAntigravity(abo, f = {}, { executer = executerAgyUsage, trouver = trouverAgy } = {}) {
  const frais = cacheAgy.val && Date.now() - cacheAgy.t < (cacheAgy.val.erreur && !cacheAgy.val.fenetres.length ? CACHE_AGY_ERREUR_MS : CACHE_AGY_MS);
  if (frais) return cacheAgy.val;
  if (cacheAgy.enCours) return cacheAgy.enCours; // un seul appel à agy à la fois
  cacheAgy.enCours = (async () => {
    const filtre = (fen) => (abo.fenetres?.length ? fen.filter((w) => abo.fenetres.includes(w.id)) : fen);
    let erreur;
    const exe = trouver(f.commande);
    if (exe) {
      try {
        const out = await executer(exe);
        return { plan: abo.plan, fenetres: filtre(fenetresDepuisAgyUsage(out)) };
      } catch (e) { erreur = e.message; }
    } else erreur = 'Antigravity (agy) non installé';
    const r = quotaAntigravityStatusline(abo);
    if (r.fenetres.length) return { ...r, erreur: `agy -p /usage indisponible (${erreur}), repli sur la dernière statusline` };
    return { plan: abo.plan, fenetres: [], erreur };
  })();
  try {
    const val = await cacheAgy.enCours;
    cacheAgy = { t: Date.now(), val, enCours: null };
    return val;
  } finally { cacheAgy.enCours = null; }
}

function quotaAntigravityStatusline(abo) {
  const cap = lireJson(path.join(DOSSIER_QUOTA, 'antigravity.json'));
  if (!cap?.quota) return { plan: abo.plan, fenetres: [] };
  const fen = [];
  for (const [id, b] of Object.entries(cap.quota)) {
    if (!b || b.disabled) continue;
    if (abo.fenetres?.length && !abo.fenetres.includes(id)) continue;
    let used = null;
    if (b.remaining_fraction != null) used = (1 - b.remaining_fraction) * 100;
    else if (b.remaining_amount != null && b.total_amount) used = (1 - b.remaining_amount / b.total_amount) * 100;
    const resets = b.reset_time || (b.reset_in_seconds != null ? new Date(Date.parse(cap.observedAt) + b.reset_in_seconds * 1000).toISOString() : null);
    fen.push(appliquerReset({ id, nom: id.replace(/[-_]/g, ' '), usedPct: borne(used), resetsAt: resets, source: 'statusline', observedAt: cap.observedAt, confiance: 'mesure' }));
  }
  return { plan: abo.plan, fenetres: fen };
}

// ---------- Point d'entrée ----------
export async function lireQuotas({ db, fournisseurs, abonnements } = {}, opts = {}) {
  const liste = Array.isArray(fournisseurs) ? fournisseurs : (fournisseurs?.fournisseurs || []);
  let abos = abonnements || (!Array.isArray(fournisseurs) && fournisseurs?.abonnements) || null;
  if (!abos) {
    try {
      const Y = (await import('yaml')).default;
      abos = Y.parse(fs.readFileSync(path.join(RACINE, 'config', 'fournisseurs.yaml'), 'utf8'))?.abonnements;
    } catch { /* pas d'abonnements déclarés */ }
  }
  abos = abos || {};
  return Promise.all(liste.map(async (f) => {
    const id = f.id;
    try {
      if (f.local || f.type === 'openai-local') return { provider: id, plan: 'local', fenetres: [] };
      const abo = abos[id] || {};
      let r;
      if (f.type === 'codex-cli') r = await quotaCodex(abo);
      else if (f.type === 'claude-cli') r = await quotaClaude(abo, db);
      else if (f.type === 'agy-cli') r = await quotaAntigravity(abo, f, opts.agy);
      else r = { plan: abo.plan || null, fenetres: [] };
      return { provider: id, ...r };
    } catch (e) {
      return { provider: id, plan: abos[id]?.plan || null, fenetres: [], erreur: e.message };
    }
  }));
}
