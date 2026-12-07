#!/usr/bin/env node
// Tests de server/cc-writes.mjs : le .claude technique de Claude Code (un .cc-writes vide, rien d'autre) est écarté sans
// rien supprimer ; tout autre contenu de .claude reste en place (le runner le refuse comme avant).
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { ccWritesSeul, ecarterCcWrites, claudeTechnique } from '../server/cc-writes.mjs';

let n = 0;
const vrai = (c, m) => { assert.ok(c, m); n++; console.log('✓', m); };
const projet = () => mkdtempSync(join(tmpdir(), 'jacquard-ccw-'));

{ const p = projet(); vrai(ecarterCcWrites(p) === null, 'pas de .claude : rien à faire'); }
{
  const p = projet(); mkdirSync(join(p, '.claude', '.cc-writes'), { recursive: true });
  vrai(ccWritesSeul(join(p, '.claude')), '.claude avec seulement .cc-writes vide : reconnu');
  const r = ecarterCcWrites(p, new Date('2026-11-26T19:10:00Z'));
  vrai(r && !existsSync(join(p, '.claude')) && existsSync(join(r.ecarte, '.cc-writes')) && existsSync(join(p, '.jacquard-ecartes', 'LISEZMOI.txt')), 'écarté (déplacé, pas supprimé) dans .jacquard-ecartes/');
  mkdirSync(join(p, '.claude', '.cc-writes'), { recursive: true });
  const r2 = ecarterCcWrites(p, new Date('2026-11-26T19:10:00Z'));
  vrai(r2 && r2.ecarte !== r.ecarte && readdirSync(join(p, '.jacquard-ecartes')).length === 3, 'deuxième fois, même seconde : nom distinct, rien écrasé');
}
for (const [nom, prep] of [
  ['settings.json à côté', p => { mkdirSync(join(p, '.claude', '.cc-writes'), { recursive: true }); writeFileSync(join(p, '.claude', 'settings.json'), '{}'); }],
  ['fichier dans .cc-writes', p => { mkdirSync(join(p, '.claude', '.cc-writes'), { recursive: true }); writeFileSync(join(p, '.claude', '.cc-writes', 'x'), 'y'); }],
  ['.cc-writes est un fichier', p => { mkdirSync(join(p, '.claude')); writeFileSync(join(p, '.claude', '.cc-writes'), ''); }],
  ['commands/', p => { mkdirSync(join(p, '.claude', 'commands'), { recursive: true }); }],
]) {
  const p = projet(); prep(p);
  vrai(ecarterCcWrites(p) === null && existsSync(join(p, '.claude')), `${nom} : laissé en place (refusé par le runner)`);
}
// Points de montage vides du bac à sable Bash (30/11 : .claude/agents de 0 octet dans le projet Jacquard).
{
  const p = projet(); const c = join(p, '.claude'); mkdirSync(join(c, 'commands'), { recursive: true });
  writeFileSync(join(c, 'agents'), ''); writeFileSync(join(c, 'settings.json'), '');
  vrai(claudeTechnique(c), 'stubs vides du bac à sable (agents 0 octet, settings.json 0 octet, commands/ vide) : tolérés');
  writeFileSync(join(c, 'settings.json'), '{}');
  vrai(!claudeTechnique(c), 'settings.json NON vide : refusé');
  writeFileSync(join(c, 'settings.json'), ''); writeFileSync(join(c, 'commands', 'x.md'), 'y');
  vrai(!claudeTechnique(c), 'commands/ avec un fichier : refusé');
  const p2 = projet(); mkdirSync(join(p2, '.claude')); writeFileSync(join(p2, '.claude', 'autre.txt'), '');
  vrai(!claudeTechnique(join(p2, '.claude')), 'nom inconnu, même vide : refusé');
  const p3 = projet(); mkdirSync(join(p3, '.claude', '.cc-writes'), { recursive: true }); writeFileSync(join(p3, '.claude', '.cc-writes', 'x'), 'y');
  vrai(claudeTechnique(join(p3, '.claude')), '.cc-writes en cours d\'utilisation : toléré (comportement d\'avant)');
  // Feedback nuit (fiche fde5e3abda17) : le bac à sable interdit aussi .claude/.cc-writes ; absent, il y monte un
  // FICHIER de 0 octet. Ce stub seul (ou avec d'autres stubs vides) ne doit pas faire échouer le tour.
  const p4 = projet(); const c4 = join(p4, '.claude'); mkdirSync(c4);
  writeFileSync(join(c4, '.cc-writes'), ''); writeFileSync(join(c4, 'agents'), '');
  vrai(claudeTechnique(c4), '.cc-writes fichier de 0 octet (stub du bac) + agents vide : tolérés');
  writeFileSync(join(c4, '.cc-writes'), 'x');
  vrai(!claudeTechnique(c4), '.cc-writes fichier NON vide : refusé');
}
{ const p = projet(); mkdirSync(join(p, '.claude')); const r = ecarterCcWrites(p); vrai(r && !existsSync(join(p, '.claude')) && existsSync(r.ecarte), '.claude vide (27/11) : écarté, pas supprimé'); }
console.log(`\n${n} vérifications réussies`);
