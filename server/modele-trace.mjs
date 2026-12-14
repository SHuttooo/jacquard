// Modèle EXACT de chaque tour (02/12, demande de l’utilisateur) : lu dans la sortie ou le journal réels du moteur, jamais
// déclaré par le modèle lui-même. Chaque fournisseur rend dans son usage :
//   modele_demande : ce qui a été passé au moteur (--model, champ model de la requête…)
//   modele_exact   : le modèle qui a réellement répondu (dernier appel du tour), null si le moteur ne l'expose pas
//   modeles_vus    : tous les modèles vus dans le tour, dans l'ordre
//   preuve_modele  : { source, verifie, fichier?, etapes? } — d'où vient modele_exact
// Sources relevées sur le NAS le 02/12 (essais réels, voir docs/trace-modele.md) :
//   agy    : ~/.gemini/antigravity-cli/brain/<conversation>/.system_generated/logs/transcript_full.jsonl, champ « model »
//            de chaque étape PLANNER_RESPONSE (step_index = celui des événements step_update du flux). Le flux stream-json
//            ne donne AUCUN modèle (init.model n'est que l'écho de --model, absent sans --model).
//   claude : flux stream-json, stream_event message_start → message.model (réponse de l'API), et modelUsage du result.
//   local  : champ « model » des morceaux de la réponse OpenAI-compatible (LM Studio).
//   codex  : journal ~/.codex/sessions/AAAA/MM/JJ/rollout-…-<thread>.jsonl, turn_context.payload.model.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const TYPES_AGY = new Set(['PLANNER_RESPONSE']);

/** Fichiers de transcription d'une conversation agy, du plus complet au plus court. */
export function fichiersTranscriptAgy(conversationId, home = homedir()) {
  if (!conversationId || !/^[\w-]+$/.test(conversationId)) return [];
  const out = [];
  for (const app of ['antigravity-cli', 'antigravity']) {
    const d = join(home, '.gemini', app, 'brain', conversationId, '.system_generated', 'logs');
    for (const f of ['transcript_full.jsonl', 'transcript.jsonl']) out.push(join(d, f));
  }
  return out;
}

/**
 * Modèle(s) réel(s) d'un appel agy, lus dans la transcription de SA conversation, étapes de CE tour seulement.
 * etapes : step_index vus dans le flux de cet appel (Set ou tableau) ; depuis : horodatage de début (repli si aucune étape).
 * Rend { modele, modeles_vus, preuve } ou null si rien de lisible.
 */
export function lireModeleAgy({ conversationId, etapes = [], depuis = null, home = homedir(), lire = readFileSync } = {}) {
  const voulues = new Set([...etapes].map(Number).filter(Number.isFinite));
  const t0 = depuis ? new Date(depuis).getTime() - 5000 : null;
  for (const f of fichiersTranscriptAgy(conversationId, home)) {
    let txt; try { if (!existsSync(f)) continue; txt = lire(f, 'utf8'); } catch { continue; }
    const vus = [], idx = [];
    for (const l of String(txt).split('\n')) {
      if (!l.includes('"model"')) continue;
      let o; try { o = JSON.parse(l); } catch { continue; }
      if (!o?.model || !TYPES_AGY.has(o.type)) continue;
      const dans = voulues.size ? voulues.has(Number(o.step_index)) : (t0 == null || new Date(o.created_at).getTime() >= t0);
      if (!dans) continue;
      vus.push(String(o.model)); idx.push(o.step_index);
    }
    if (vus.length) return { modele: vus.at(-1), modeles_vus: [...new Set(vus)], preuve: { source: 'transcript agy', verifie: true, fichier: f, etapes: idx } };
  }
  return null;
}

/** Journal d'une session Codex (rollout) : dernier turn_context.payload.model. Cherche dans les 3 derniers jours. */
export function lireModeleCodex({ threadId, home = homedir(), codexHome = join(home, '.codex'), maintenant = new Date() } = {}) {
  if (!threadId || !/^[\w-]+$/.test(threadId)) return null;
  const base = join(codexHome, 'sessions');
  for (let j = 0; j < 3; j++) {
    const d = new Date(maintenant.getTime() - j * 86400e3);
    const dir = join(base, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
    let noms = []; try { noms = readdirSync(dir).filter(n => n.includes(threadId) && n.endsWith('.jsonl')); } catch { continue; }
    for (const n of noms.sort((a, b) => { try { return statSync(join(dir, b)).mtimeMs - statSync(join(dir, a)).mtimeMs; } catch { return 0; } })) {
      const f = join(dir, n);
      const vus = [];
      try {
        for (const l of readFileSync(f, 'utf8').split('\n')) {
          if (!l.includes('"model"')) continue;
          let o; try { o = JSON.parse(l); } catch { continue; }
          const m = o?.type === 'turn_context' ? o.payload?.model : null;
          if (m) vus.push(String(m));
        }
      } catch { continue; }
      if (vus.length) return { modele: vus.at(-1), modeles_vus: [...new Set(vus)], preuve: { source: 'journal codex (turn_context)', verifie: true, fichier: f } };
    }
  }
  return null;
}

const norm = x => String(x || '').trim().toLowerCase().replace(/\[[^\]]*\]$/, '');
/** Le modèle réel correspond-il à la demande ? Alias Claude (opus → claude-opus-5-5) et famille agy (gemini-4-neon → gemini-4-neon-high) acceptés. */
export function memeModele(demande, exact) {
  const a = norm(demande), e = norm(exact);
  if (!a || !e || /^(auto|d[ée]faut|default)$/.test(a)) return true;
  if (a === e) return true;
  if (e.startsWith(a + '-')) return true;
  if (/^(opus|sonnet|haiku|fable)$/.test(a)) return new RegExp(`(^|-)${a}(-|$)`).test(e);
  return false;
}

/** Nom lisible : gemini-4-neon-high → « Gemini 4 Neon · high » ; claude-opus-5-5 → « Claude Opus 5.5 ». */
export function nomModeleExact(id) {
  const s = String(id || '').trim();
  const cap = x => x.charAt(0).toUpperCase() + x.slice(1);
  let m = s.match(/^gemini-([\d.]+)-([a-z]+)(?:-(low|medium|high|xhigh))?$/i);
  if (m) return `Gemini ${m[1]} ${cap(m[2])}${m[3] ? ` · ${m[3]}` : ''}`;
  m = s.match(/^claude-(opus|sonnet|haiku|fable)-(\d+)-(\d+)(?:-(low|medium|high|xhigh))?/i);
  if (m) return `Claude ${cap(m[1])} ${m[2]}.${m[3]}${m[4] ? ` · ${m[4]}` : ''}`;
  return s;
}

/**
 * Verdict du tour à partir de l'usage du fournisseur : { modele_demande, modele_exact, modeles_vus, verifie, source, ecart, preuve }.
 * Sans preuve lue chez le moteur, modele_exact reste ce qui a été demandé, marqué « non vérifié ».
 */
export function traceModele({ demande = null, usage = null } = {}) {
  const p = usage?.preuve_modele || null;
  const dem = usage?.modele_demande || demande || null;
  const verifie = !!(p?.verifie && usage?.modele_exact);
  const exact = verifie ? usage.modele_exact : (usage?.modele_exact || dem || null);
  const vus = usage?.modeles_vus?.length ? usage.modeles_vus : exact ? [exact] : [];
  // Écart : le moteur a répondu avec un autre modèle que celui demandé (sur au moins une étape du tour).
  const autres = verifie && dem ? vus.filter(v => !memeModele(dem, v)) : [];
  return { modele_demande: dem, modele_exact: exact, modeles_vus: vus, verifie, source: verifie ? p.source : 'demandé, non vérifiable', ecart: autres.length ? autres : null, preuve: p ? { ...p } : null };
}

/** Ligne de journal du tour : « Modèle réel : Gemini 4 Neon · high (gemini-4-neon-high), lu dans transcript agy ». */
export function ligneModele(tr, nomFournisseur = '') {
  if (!tr?.modele_exact) return null;
  const qui = nomFournisseur ? `${nomFournisseur} — ` : '';
  if (tr.ecart) return `${qui}Modèle différent de la demande : demandé ${tr.modele_demande}, a répondu ${tr.modeles_vus.join(', ')} (lu dans ${tr.source})`;
  if (!tr.verifie) return `${qui}Modèle non vérifié : ${nomModeleExact(tr.modele_exact)} (${tr.modele_exact}) demandé, le moteur ne l'a pas confirmé`;
  const plusieurs = tr.modeles_vus.length > 1 ? ` ; vus dans le tour : ${tr.modeles_vus.join(', ')}` : '';
  return `${qui}Modèle réel : ${nomModeleExact(tr.modele_exact)} (${tr.modele_exact}), lu dans ${tr.source}${plusieurs}`; // l'interface n'affiche que le nom (orchestration.mjs, lisible)
}
