// Point 4 du matin du 01/12 (« ok noyau tout », docs/propositions-noyau-cc-lot-i.md) : Sonnet devant Opus dans les chaînes
// automatiques code et redaction (Opus en secours, plancher code ≥ Sonnet respecté) ; la conversation principale se
// résume dès 120 000 tokens (avant : 200 000).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const R = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
// « codex: » (modèle par défaut) est lu par YAML comme { codex: null } : on le remet sous la forme écrite.
const nom = m => typeof m === 'string' ? m : `${Object.keys(m || {})[0]}:`;
const code = (R.roles?.code || []).map(nom), red = (R.roles?.redaction || []).map(nom);
check('roles.code : Sonnet d\'abord, Opus en secours, puis Codex', JSON.stringify(code) === JSON.stringify(['claude:sonnet', 'claude:opus', 'codex:']), JSON.stringify(code));
check('roles.redaction : Sonnet, Opus, puis Gemini', JSON.stringify(red) === JSON.stringify(['claude:sonnet', 'claude:opus', 'antigravity:gemini-4-carbon']), JSON.stringify(red));
check('plancher code ≥ Sonnet : aucun Haiku dans la chaîne code', !code.some(m => /haiku/i.test(m)));
check('moteur.compaction_tokens_coordinateur = 120000', R.moteur?.compaction_tokens_coordinateur === 120000, String(R.moteur?.compaction_tokens_coordinateur));
check('… sous le seuil des autres fils (compaction_tokens)', R.moteur?.compaction_tokens_coordinateur <= R.moteur?.compaction_tokens, String(R.moteur?.compaction_tokens));
console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
