// Point d'accroche stable vers le garde (pour la file d'accords non bloquante et tout code serveur qui veut savoir ce que
// le garde déciderait). Le garde reste un programme séparé (crochet PreToolUse de Claude Code) : on l'appelle exactement
// comme Claude Code le fait (JSON sur l'entrée, décision sur la sortie), avec l'environnement du fil.
//
//   const d = evaluer({ tool_name: 'Bash', tool_input: { command: 'rm -r old' }, cwd, env });
//   d.type      : 'permis' | 'refus' | 'accord'   (accord = il faut l'accord de l’utilisateur)
//   d.motif     : texte du garde (refus ou demande), '' si permis
//   d.raisons   : liste des raisons d'une demande d'accord
//   d.suppression : true si la demande est une suppression (jamais de « toujours autoriser »)
//   d.cible     : commande, fichier ou adresse visés (pour la carte et le journal)
//   d.entree    : entrée éventuellement réécrite par le garde (ex. Grep sans les .env) ; à utiliser pour rejouer
//   d.rejeu     : { tool_name, tool_input, cwd, env } pour REPASSER par le garde au moment de rejouer l'action
import { envAgent } from './providers/proc.mjs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const GARDE = join(resolve(fileURLToPath(import.meta.url), '..'), 'garde.mjs');

export function evaluer({ tool_name, tool_input = {}, cwd = process.cwd(), env = {}, session_id = null, tool_use_id = null, timeout = 60000 }) {
  const r = spawnSync(process.execPath, [GARDE], { input: JSON.stringify({ tool_name, tool_input, cwd, session_id, tool_use_id }), encoding: 'utf8', timeout, env: envAgent(env) });
  let o = {}; try { o = JSON.parse(r.stdout || '{}').hookSpecificOutput || {}; } catch {}
  const cible = String(tool_input.command ?? tool_input.commande ?? tool_input.file_path ?? tool_input.notebook_path ?? tool_input.path ?? tool_input.url ?? '').slice(0, 300);
  const rejeu = { tool_name, tool_input, cwd, env };
  // Garde en erreur ou muet alors qu'il aurait dû répondre : refus par prudence (même règle que le garde lui-même).
  if (r.status !== 0 || r.error) return { type: 'refus', motif: `garde indisponible (${r.error?.message || 'code ' + r.status}) : refus par prudence`, raisons: [], suppression: false, cible, entree: tool_input, rejeu };
  const motif = String(o.permissionDecisionReason || '');
  if (o.permissionDecision === 'deny') return { type: 'refus', motif, raisons: [], suppression: false, cible, entree: tool_input, rejeu };
  if (o.permissionDecision === 'ask') {
    const suppression = /\(SUPPRESSION\)\s*$/.test(motif);
    const raisons = motif.replace(/^À confirmer par l’utilisateur : /, '').replace(/\s*\(SUPPRESSION\)\s*$/, '').split(' ; ').filter(Boolean);
    return { type: 'accord', motif, raisons, suppression, cible, entree: tool_input, rejeu };
  }
  return { type: 'permis', motif: '', raisons: [], suppression: false, cible, entree: o.updatedInput || tool_input, rejeu };
}
