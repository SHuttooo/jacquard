// Mistral via le CLI officiel Mistral Vibe (vibe --prompt-file … --output streaming), lié à l'abonnement Le Chat Pro.
// Connexion : par l’utilisateur seulement, dans le conteneur : « vibe --setup » (connexion navigateur, ou clé « plan » créée dans
// Le Chat › Code › Vibe CLI, rangée par vibe dans ~/.vibe/.env ou le trousseau). JAMAIS une clé de la console pay-as-you-go :
// MISTRAL_API_KEY est retirée de l'environnement hérité (proc.mjs, CLES_API_PAYANTES) ; vibe lit alors SA clé de plan.
// Sécurité : programmatique sans --auto-approve ni --yolo ni --trust, politique « ask » : tout ce qui demande un accord
// (écriture, commande) est REFUSÉ par vibe lui-même ; il lit et répond. Pas d'outils de Jacquard (comme Codex).
// Désactivé de fait tant que non connecté : status() rend ok:false « non connecté » (Réglages), chat() refuse.
// Modèle : toujours explicite (--model <alias>) ; modèle réel lu dans export.json / journal de session (--output-dir).
// Docs lues le 02/12 : github.com/mistralai/mistral-vibe docs/programmatic-mode.md, docs.mistral.ai/vibe/code/cli/*.
import { which, runLines, tryJson, modeleReel, envSansCles } from './proc.mjs';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, mkdtempSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir, homedir } from 'node:os';

const cacheEtat = new Map();
const execAsync = (b, args, timeout) => new Promise(res => execFile(b, args, { encoding: 'utf8', timeout, windowsHide: true, env: envSansCles() }, (err, out, errOut) => res({ err, out: `${out || ''}${errOut || ''}` })));
export const INSTALL_VIBE = 'uv tool install --python 3.12 mistral-vibe   (vibe exige Python ≥ 3.12 ; ~80 Mo ; retrait : uv tool uninstall mistral-vibe)';
export const MODELE_VIBE_DEFAUT = 'mistral-medium-3.5'; // alias intégré de vibe (docs.mistral.ai, configuration)

export function findVibe(cmd) { return which(cmd || 'vibe'); }

/** Connexion de vibe : clé de plan dans ~/.vibe/.env, ou connexion navigateur déclarée par l’utilisateur (cfg.connecte: true). */
export function etatConnexionVibe({ home = homedir(), cfg = {}, vibeHome = process.env.VIBE_HOME } = {}) {
  const base = vibeHome || join(home, '.vibe');
  if (cfg.connecte === true) return { ok: true, comment: 'connexion déclarée (local.yaml : connecte: true)' };
  try { const env = readFileSync(join(base, '.env'), 'utf8'); if (/^\s*MISTRAL_API_KEY\s*=\s*\S+/m.test(env)) return { ok: true, comment: `clé de plan dans ${join(base, '.env')}` }; } catch {}
  return { ok: false, comment: "non connecté : dans le conteneur, « vibe --setup » (connexion Le Chat, ou clé « plan » de Le Chat › Code › Vibe CLI ; jamais une clé de la console), puis « connecte: true » dans local.yaml si la connexion est par navigateur" };
}

// Clés qui portent un modèle dans un export/journal vibe. Ce qui est sous la config effective n'est qu'une DEMANDE.
const CLES_MODELE = new Set(['model', 'model_name', 'modele']);
/**
 * Modèle(s) réel(s) d'une session vibe : valeurs « model » des étapes / messages (export.json, journal de session),
 * hors de la config effective. Le format exact n'est pas documenté (02/12) : lecture prudente, toute clé « model » d'un
 * objet d'étape ou de message compte ; la config effective (active_model) seule donne « demandé, non vérifié ».
 */
export function modeleDepuisVibe(exportJson, lignesJournal = []) {
  const vus = [];
  const parcourir = (o, dansConfig) => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { for (const x of o) parcourir(x, dansConfig); return; }
    for (const [k, v] of Object.entries(o)) {
      if (CLES_MODELE.has(k) && typeof v === 'string' && v && !dansConfig) vus.push(v);
      else if (typeof v === 'object') parcourir(v, dansConfig || /^(config|effective_config|configuration|models|providers)$/i.test(k));
    }
  };
  if (exportJson) parcourir(exportJson, false);
  for (const l of lignesJournal) { const o = tryJson(l); if (o) parcourir(o, false); }
  const cfg = exportJson?.config || exportJson?.effective_config || exportJson?.configuration || null;
  const actif = cfg?.active_model || null;
  if (vus.length) return { modele: vus.at(-1), modeles_vus: [...new Set(vus)], preuve: { source: 'export vibe (étapes / messages)', verifie: true } };
  if (actif) return { modele: actif, modeles_vus: [actif], preuve: { source: 'config effective vibe (active_model), non confirmée par une réponse', verifie: false } };
  return null;
}

function lireSortieVibe(dir) {
  let exp = null, journal = [];
  try { exp = JSON.parse(readFileSync(join(dir, 'export.json'), 'utf8')); } catch {}
  const s = join(dir, 'session');
  try {
    for (const n of readdirSync(s)) {
      const f = join(s, n);
      try { if (statSync(f).isFile() && /\.(jsonl?|ndjson)$/i.test(n)) journal.push(...readFileSync(f, 'utf8').split('\n').filter(Boolean)); } catch {}
    }
  } catch {}
  return { exp, journal };
}

export function createMistralVibe(cfg) {
  return {
    ...cfg,
    supportsHistory: false,
    async status({ rafraichir = false } = {}) {
      const k = cfg.commande || 'vibe', c = cacheEtat.get(k);
      if (!rafraichir && c && Date.now() - c.at < 60000) return c.val;
      const generation = { ...c };
      cacheEtat.set(k, generation);
      const val = await this._status();
      if (cacheEtat.get(k) === generation) cacheEtat.set(k, { at: Date.now(), val });
      return val;
    },
    async _status() {
      const b = findVibe(cfg.commande);
      const models = cfg.modeles?.length ? cfg.modeles : [cfg.modele_defaut || MODELE_VIBE_DEFAUT];
      if (!b) return { ok: false, detail: `non installé : CLI « vibe » absent (${INSTALL_VIBE})`, models };
      const r = await execAsync(b, ['--version'], 15000);
      if (r.err) return { ok: false, detail: `vibe illisible : ${String(r.out || r.err.message).slice(0, 160)}`, models };
      const cx = etatConnexionVibe({ cfg });
      return { ok: cx.ok, detail: cx.ok ? `vibe ${r.out.trim()} · ${cx.comment}` : cx.comment, models, non_connecte: !cx.ok };
    },

    /** Arguments d'un appel (exporté pour les tests). */
    preparer({ fichierPrompt, dossierSortie, cwd, modele, sessionId, maxTours }) {
      const args = ['--prompt-file', fichierPrompt, '--output', 'streaming', '--output-dir', dossierSortie, '--approval-policy', 'ask', '--model', modele];
      if (cwd) args.push('--workdir', cwd);
      if (sessionId) args.push('--resume', sessionId);
      if (maxTours) args.push('--max-turns', String(maxTours));
      return args;
    },

    async *chat({ prompt, systemPrompt, model, sessionId, cwd, signal, agent = {} }) {
      const b = findVibe(cfg.commande);
      if (!b) throw new Error(`Mistral Vibe non installé (${INSTALL_VIBE})`);
      const cx = etatConnexionVibe({ cfg });
      if (!cx.ok) throw new Error(`Mistral Vibe ${cx.comment}`);
      // Modèle toujours explicite : choix du fil, sinon modele_defaut de la config, sinon l'alias Medium intégré à vibe.
      const demande = modeleReel(model, cfg.modele_defaut) || MODELE_VIBE_DEFAUT;
      const dir = mkdtempSync(join(tmpdir(), 'jacquard-vibe-'));
      const fichierPrompt = join(dir, 'prompt.md'), dossierSortie = join(dir, 'sortie');
      writeFileSync(fichierPrompt, sessionId ? prompt : `<instructions>\n${systemPrompt}\n</instructions>\n\n${prompt}`, { encoding: 'utf8', mode: 0o600 });
      const args = this.preparer({ fichierPrompt, dossierSortie, cwd, modele: demande, sessionId, maxTours: agent.maxTurns || cfg.max_tours || 20 });
      let texte = '', erreur = null;
      try {
        try {
          for await (const line of runLines(b, args, { cwd, signal, sansClesApi: true, env: { VIBE_SESSION: null } })) {
            const o = tryJson(line);
            if (!o) continue;
            const m = o.message || o;
            if (m.role === 'assistant') {
              const c = typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map(x => x.text || '').join('') : '';
              if (c) { texte += c; yield { type: 'text', text: c }; }
              for (const tc of m.tool_calls || []) yield { type: 'tool', id: tc.id, name: tc.function?.name || tc.name || 'outil', input: tryJson(tc.function?.arguments || '') || {} };
            } else if (m.role === 'tool') yield { type: 'tool_result', id: m.tool_call_id, error: false, text: String(m.content || '').slice(0, 2000) };
          }
        } catch (e) { erreur = e; } // code 3 = arrêt sur limite (tours, prix) : réponse partielle gardée
        const { exp, journal } = lireSortieVibe(dossierSortie);
        if (erreur && !texte && !exp) throw erreur;
        if (!texte && exp) { const fin = (exp.messages || []).filter(x => x.role === 'assistant').at(-1); const c = typeof fin?.content === 'string' ? fin.content : ''; if (c) { texte = c; yield { type: 'text', text: c }; } }
        if (exp?.session_id) yield { type: 'session', id: exp.session_id };
        const lu = modeleDepuisVibe(exp, journal);
        const u = exp?.usage || exp?.token_usage || {};
        yield { type: 'done', ...(erreur ? { arret: 'limite' } : {}), usage: {
          input_tokens: u.prompt_tokens ?? u.input_tokens ?? 0, output_tokens: u.completion_tokens ?? u.output_tokens ?? 0, entree_cumulee: true, dernier_appel_entree: null,
          modele_demande: demande, modele_exact: lu?.modele || demande, modeles_vus: lu?.modeles_vus || null,
          preuve_modele: lu?.preuve || { source: 'demandé (--model), aucun modèle dans export.json', verifie: false },
        } };
      } finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
    },
  };
}
