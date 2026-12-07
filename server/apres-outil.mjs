#!/usr/bin/env node
// Crochet PostToolUse / PostToolUseFailure de Claude Code (écart E2, 1/12) : après une commande Bash en erreur, ajoute
// au contexte de l'agent la cause probable et la prochaine étape (server/indices-erreurs.mjs) ; après un outil de fichiers
// sur un chemin introuvable, les chemins existants les plus proches (server/chemins-proches.mjs). Ne bloque jamais, ne
// change rien au résultat de l'outil, n'autorise rien ; au moindre problème : sortie vide, code 0.
import { indiceErreur, ctxDepuisEnv, texteErreurCrochet } from './indices-erreurs.mjs';
import { noteCheminProche, racinesDepuisEnv, interditsDepuisEnv, ERREUR_CHEMIN } from './chemins-proches.mjs';
import { lignesMalRangees, NOTE_MAL_RANGE } from './memoire-routage.mjs';

// Garde-fou mémoire (02/12) : texte AJOUTÉ par un Edit/MultiEdit/Write (lignes absentes de l'ancien texte).
const ajoutDe = (outil, ti = {}) => {
  const nouv = (n, v) => { const avant = new Set(String(v || '').split('\n').map(l => l.trim())); return String(n || '').split('\n').filter(l => !avant.has(l.trim())).join('\n'); };
  if (outil === 'Write') return String(ti.content || '');
  if (outil === 'Edit') return nouv(ti.new_string, ti.old_string);
  if (outil === 'MultiEdit') return (ti.edits || []).map(e => nouv(e.new_string, e.old_string)).join('\n');
  return '';
};

// Outils de fichiers (suite de E2, 1/12) : sur « chemin introuvable », les chemins existants les plus proches.
const OUTILS_CHEMIN = { Read: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', Write: 'file_path', NotebookEdit: 'notebook_path', Glob: 'path', Grep: 'path' };

let b = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { if (b.length < 2e6) b += d; });
process.stdin.on('end', () => {
  try {
    const e = JSON.parse(b || '{}');
    let note = '';
    if (e.hook_event_name === 'PostToolUse' && ['Edit', 'MultiEdit', 'Write'].includes(e.tool_name)) {
      const l = lignesMalRangees(e.tool_input?.file_path, ajoutDe(e.tool_name, e.tool_input));
      if (l.length) note = NOTE_MAL_RANGE(l);
    } else if (OUTILS_CHEMIN[e.tool_name]) {
      const chemin = e.tool_input?.[OUTILS_CHEMIN[e.tool_name]];
      const err = texteErreurCrochet(e);
      if (chemin && e.hook_event_name !== 'PostToolUse' && ERREUR_CHEMIN.test(err)) note = noteCheminProche(chemin, { racines: racinesDepuisEnv(), interdits: interditsDepuisEnv(), cwd: e.cwd || process.cwd() });
    } else if (e.tool_name === 'Bash') note = indiceErreur(texteErreurCrochet(e), { ...ctxDepuisEnv(), commande: e.tool_input?.command });
    if (note) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: e.hook_event_name || 'PostToolUse', additionalContext: note } }));
  } catch {}
  process.exit(0);
});
setTimeout(() => process.exit(0), 4000).unref();
