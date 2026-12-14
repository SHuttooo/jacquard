// Quotas restants des abonnements, par fenêtre. Aucune clé API, aucun jeton lu dans des fichiers.
// Sources :
//  - Codex      : `codex app-server` (JSON-RPC stdio, account/rateLimits/read) ; repli : dernier rollout-*.jsonl
//  - Claude     : fichier data/quota/claude.json (écrit par server/statusline-capture.mjs),
//                 événements rate_limit_event (notePlanEvent), sinon estimation depuis la table runs
//  - Antigravity: `agy -p /usage --output-format json` (lecture seule, cache 5 min) ; repli : data/quota/antigravity.json (statusline)
//  - Locaux     : aucun quota
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findCodex, homeCodex, profilQuotaCodex } from './providers/codex-cli.mjs';
import { envSansCles } from './providers/proc.mjs';
import { createInterface } from 'node:readline';
import { REFUS_A_REVERIFIER_MS, quotaEpuisePerime } from './quota-fraicheur.mjs';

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
  if (f.resetsAt && Date.parse(f.resetsAt) <= Date.now()) return { ...f, usedPct: 0, resetsAt: null, confiance: 'estime' };
  // Une ancienne mesure à 100 % ne doit pas interdire le prochain essai.
  if (quotaEpuisePerime(f)) {
    return { ...f, usedPct: null, ...(f.restantPct != null ? { restantPct: null } : {}), confiance: 'a_reverifier' };
  }
  return f;
}

// ---------- Codex ----------
function appServerRateLimits(exe, home, lancer = spawn) {
  return new Promise((resolve, reject) => {
    const enfant = lancer(exe, ['app-server'], {
      env: envSansCles({ CODEX_HOME: home }), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
    });
    const lignes = createInterface({ input: enfant.stdout });
    let fini = false;
    let plan = null;
    const delai = setTimeout(() => finir(new Error('délai dépassé (codex app-server)')), 15000);
    function finir(erreur, mesure) {
      if (fini) return;
      fini = true;
      clearTimeout(delai);
      lignes.close();
      enfant.kill();
      if (erreur) reject(erreur);
      else resolve(mesure);
    }
    const envoyer = message => enfant.stdin.write(JSON.stringify(message) + '\n');
    enfant.on('error', e => finir(e));
    enfant.stdin.on('error', e => finir(e));
    enfant.on('close', () => finir(new Error('codex app-server arrêté')));
    lignes.on('line', ligne => {
      let m;
      try { m = JSON.parse(ligne); } catch { return; }
      if (fini || ![1, 2, 3].includes(m?.id)) return;
      if (m.id === 1) {
        if (m.error) return finir(new Error('initialisation Codex refusée'));
        envoyer({ method: 'initialized' });
        envoyer({ id: 2, method: 'account/read', params: { refreshToken: false } });
      } else if (m.id === 2) {
        if (m.error) return finir(new Error('lecture du compte Codex indisponible'));
        const compte = m.result?.account;
        if (!compte || compte.type === 'apiKey') {
          return finir(null, { plan: null, fenetres: [], erreur: 'aucun abonnement ChatGPT connecté' });
        }
        plan = compte.planType || null;
        envoyer({ id: 3, method: 'account/rateLimits/read', params: {} });
      } else {
        const rl = m.result?.rateLimits;
        const fenetres = fenetresDepuisCodex(rl, 'codex app-server', new Date().toISOString(), 'mesure');
        finir(null, { plan: plan || rl?.planType || null, fenetres,
          ...(m.error ? { erreur: 'lecture des limites Codex indisponible' } : {}) });
      }
    });
    envoyer({ id: 1, method: 'initialize', params: { clientInfo: { name: 'jacquard', version: '1' }, capabilities: {} } });
  });
}

function fenetresDepuisCodex(rl, source, observedAt, confiance) {
  const out = [];
  for (const id of ['primary', 'secondary']) {
    const w = rl?.[id];
    if (!w) continue;
    const used = w.usedPercent ?? w.used_percent;
    const mins = w.windowDurationMins ?? w.window_minutes;
    let resets = iso(w.resetsAt ?? w.resets_at);
    if (!resets && w.resets_in_seconds != null) resets = new Date(Date.parse(observedAt) + w.resets_in_seconds * 1000).toISOString();
    const nom = mins ? (mins >= 10080 ? 'Semaine' : mins >= 1440 ? `${Math.round(mins / 1440)} jours` : `${Math.round(mins / 60)} heures`) : nomFenetre(id);
    out.push({ id, nom, usedPct: borne(used), resetsAt: resets, source, observedAt, confiance });
  }
  return out;
}

// Repli : dernier fichier rollout (le plus récent) contenant un token_count avec rate_limits.
function codexDepuisRollouts(home) {
  const racine = path.join(home, 'sessions');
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
        const observedAt = j.timestamp;
        if (!Number.isFinite(Date.parse(observedAt))) continue;
        return { fenetres: fenetresDepuisCodex(rl, 'rollout', observedAt, 'mesure'), plan: rl.plan_type || null };
      }
    }
  }
  return null;
}

const cacheCodex = new Map();
async function quotaCodex(f, { trouver = findCodex, lancer = spawn } = {}) {
  if (f.profilDisponible === false) return { fenetres: [], plan: null, erreur: 'Profil Codex indisponible.' };
  const home = f[profilQuotaCodex] || homeCodex();
  const cle = JSON.stringify([home, f.id, f.commande || 'auto']);
  const evenement = evenementsCodex.get(home);
  const evenementFrais = evenement?.fenetres.length && Date.now() - Date.parse(evenement.observedAt) < 60000;
  // Les anciennes sessions exec peuvent livrer les jauges sans identité de compte.
  // Restituer leur mesure telle quelle sans démarrer une seconde session du CLI.
  if (evenementFrais && (evenement.plan || evenement.source === 'codex exec')) {
    return { plan: evenement.plan || null, fenetres: evenement.fenetres.map(appliquerReset) };
  }
  let cache = cacheCodex.get(cle);
  if (!cache || Date.now() - cache.t >= 60000) {
    const lire = async () => {
      try {
        const exe = await trouver(f.commande || 'auto');
        if (!exe) throw new Error('binaire codex introuvable');
        return await appServerRateLimits(exe, home, lancer);
      } catch (e) {
        const repli = evenement || codexDepuisRollouts(home);
        return { plan: repli?.plan || null, fenetres: repli?.fenetres || [], erreur: e.message };
      }
    };
    cache = { t: Date.now(), promesse: lire() };
    cacheCodex.set(cle, cache);
  }
  const mesure = await cache.promesse;
  const fenetres = evenementFrais && mesure.plan ? evenement.fenetres : mesure.fenetres;
  return { ...mesure, fenetres: fenetres.map(appliquerReset) };
}

// ---------- Claude ----------
const evenementsClaude = {}; // fenetreId -> { usedPct, resetsAt, observedAt, status }
// Refus (status « rejected ») à revérifier après ce délai (08/12) : sinon un refus passager bloquait Claude jusqu'à la remise à zéro.
export { REFUS_A_REVERIFIER_MS };
export const refusPerime = (e, maintenant = Date.now()) =>
  e?.status === 'rejected' && quotaEpuisePerime({ usedPct: 100, observedAt: e.observedAt }, maintenant);
/** Refus gardés par fenêtre (lecture, tests). */
export const refusClaude = () => Object.fromEntries(Object.entries(evenementsClaude).filter(([, e]) => e?.status === 'rejected').map(([k, e]) => [k, { ...e }]));
/** Efface les refus gardés (outil de dépannage et tests). */
export function oublierRefusClaude() { for (const k of Object.keys(evenementsClaude)) if (evenementsClaude[k]?.status === 'rejected') delete evenementsClaude[k]; }
let dernierEvtClaude = null;

// ev = rate_limit_event du flux stream-json de Claude (ou son rate_limit_info) :
// { status, rateLimitType, resetsAt, isUsingOverage, unifiedWindows: { seven_day: { utilization (0..1), resetsAt, status } } }
// Codex : rate_limits vus dans les événements de « codex exec » (plus récents que la dernière lecture de l'app-server).
const evenementsCodex = new Map();
export function notePlanEvent(provider, ev) {
  if (!ev) return;
  const observedAt = ev.at ?? ev.observedAt ?? new Date().toISOString();
  if (!Number.isFinite(Date.parse(observedAt)) || Date.parse(observedAt) > Date.now()) return;
  if (provider === 'codex') {
    const rl = ev.rateLimits || ev.rate_limits;
    if (!rl || (rl.limitId && rl.limitId !== 'codex')) return;
    const home = ev[profilQuotaCodex] || homeCodex();
    const precedent = evenementsCodex.get(home);
    if (precedent && Date.parse(precedent.observedAt) > Date.parse(observedAt)) return;
    const source = ev.rateLimits ? 'codex app-server' : 'codex exec';
    const fenetres = fenetresDepuisCodex(rl, source, observedAt, 'mesure');
    for (const f of precedent?.fenetres || []) {
      if (!(f.id in rl)) fenetres.push(f);
    }
    evenementsCodex.set(home, { fenetres, source, plan: rl.planType || rl.plan_type || precedent?.plan || null, observedAt });
    return;
  }
  if (provider !== 'claude') return;
  const info = ev.rate_limit_info || ev;
  const t = info.rateLimitType || info.type;
  if (dernierEvtClaude && Date.parse(dernierEvtClaude.observedAt) > Date.parse(observedAt)) return;
  dernierEvtClaude = { status: info.status, type: t, isUsingOverage: !!info.isUsingOverage, observedAt };
  const uw = info.unifiedWindows || {};
  for (const [id, w] of Object.entries(uw)) {
    if (w?.utilization != null) evenementsClaude[id] = { usedPct: borne(w.utilization * 100), resetsAt: iso(w.resetsAt), observedAt, status: w.status };
  }
  if (t && info.utilization != null && !uw[t]) evenementsClaude[t] = { usedPct: borne(info.utilization * 100), resetsAt: iso(info.resetsAt), observedAt, status: info.status };
  // Refusé : la fenêtre est pleine, même sans pourcentage.
  if (t && info.status === 'rejected') evenementsClaude[t] = { usedPct: 100, resetsAt: iso(info.resetsAt), observedAt, status: 'rejected' };
  // Accepté à nouveau (08/12 soir : un refus de 20:09 bloquait tout jusqu'à 00:40 alors que Claude répondait de nouveau) :
  // un appel réussi efface le refus gardé pour sa fenêtre.
  if (t && ['allowed', 'allowed_warning'].includes(info.status) && info.utilization == null && uw[t]?.utilization == null) {
    // Conserver l'heure du succès : une statusline plus ancienne ne doit pas ressusciter le refus.
    const precedente = evenementsClaude[t];
    if (!precedente || precedente.usedPct === 100) {
      evenementsClaude[t] = { usedPct: null, resetsAt: null, observedAt, status: info.status };
    }
  }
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
    if (s && s.used_percentage != null && (!e || tCap > tEvt)) {
      f = { id, nom: nomFenetre(id), usedPct: borne(s.used_percentage), resetsAt: iso(s.resets_at), source: 'statusline', observedAt: cap.observedAt, confiance: 'mesure' };
    } else if (e && refusPerime(e)) {
      // Refus vieux de plus de REFUS_A_REVERIFIER_MS : plus tenu pour sûr (une limite peut être levée avant l'heure annoncée,
      // et un abonnement retiré ne fait plus d'appel qui l'effacerait). Le prochain appel réel le confirme ou l'efface.
      f = { id, nom: nomFenetre(id), usedPct: null, resetsAt: e.resetsAt, source: 'rate_limit_event', observedAt: e.observedAt, confiance: 'a_reverifier' };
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
      if (f.type === 'codex-cli') r = await quotaCodex(f, opts.codex);
      else if (f.type === 'claude-cli') r = await quotaClaude(abo, db);
      else if (f.type === 'agy-cli') r = await quotaAntigravity(abo, f, opts.agy);
      else r = { plan: abo.plan || null, fenetres: [] };
      return { provider: id, ...r };
    } catch (e) {
      return { provider: id, plan: f.type === 'codex-cli' ? null : abos[id]?.plan || null, fenetres: [], erreur: e.message };
    }
  }));
}
