// Reprise après une longue pause (06/12) : fil « Pilote · Jacquard — version suivante » repris après plusieurs jours à ~145 k de
// contexte (192 k affichés en 21 appels). Le cache de prompt a expiré : reprendre la session réécrit puis relit tout son
// historique. Au-delà de reprise_pause_h (1 h) sans appel et de reprise_pause_k (60 k), le tour part d'une session neuve.
// Aucun modèle, aucun réseau.   node --no-warnings scripts/test-reprise-pause-0612.mjs
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { decisionReprise, inactiviteSession, PAUSE_DEFAUT } from '../server/reprise-bornee.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };

const cibles = { seuil: 160000, budgetVueTokens: 40000 };
const sess = { session_id: 's', last_message_id: 1 };
const h = x => x * 3600e3;

check('défauts : 1 h, 60 k', PAUSE_DEFAUT.reprise_pause_h === 1 && PAUSE_DEFAUT.reprise_pause_k === 60);
const d = decisionReprise({ sess, contexteTokens: 145000, cibles, inactifMs: h(72) });
check('145 k sous le seuil, 3 jours sans appel → session neuve', d.neuve && d.pause && /72 h sans appel/.test(d.raison), JSON.stringify(d));
check('145 k, 20 min sans appel → reprise (cache encore chaud)', !decisionReprise({ sess, contexteTokens: 145000, cibles, inactifMs: 20 * 60e3 }).neuve);
check('petit contexte (30 k) après une pause → reprise (rien à gagner)', !decisionReprise({ sess, contexteTokens: 30000, cibles, inactifMs: h(5) }).neuve);
check('contexte sous la vue bornée → reprise', !decisionReprise({ sess, contexteTokens: 65000, cibles: { seuil: 160000, budgetVueTokens: 80000 }, inactifMs: h(5) }).neuve);
check('reprise_pause_h: 0 coupe le critère', !decisionReprise({ sess, contexteTokens: 145000, cibles, inactifMs: h(72), reglages: { reprise_pause_h: 0 } }).neuve);
check('reprise_bornee: false coupe tout', !decisionReprise({ sess, contexteTokens: 145000, cibles, inactifMs: h(72), reglages: { reprise_bornee: false } }).neuve);
check('inactivité inconnue → ancien comportement (seuil seul)', !decisionReprise({ sess, contexteTokens: 145000, cibles }).neuve && decisionReprise({ sess, contexteTokens: 170000, cibles }).neuve);

const raw = new DatabaseSync(':memory:');
raw.exec('CREATE TABLE runs (id INTEGER PRIMARY KEY, thread_id TEXT, session_id TEXT, started_at TEXT, duree_ms INTEGER)');
const t0 = Date.parse('2026-12-03T19:00:00Z');
raw.prepare('INSERT INTO runs(thread_id, session_id, started_at, duree_ms) VALUES (?, ?, ?, ?)').run('f', 's', new Date(t0).toISOString(), 60000);
raw.prepare('INSERT INTO runs(thread_id, session_id, started_at, duree_ms) VALUES (?, ?, ?, ?)').run('f', 'autre', new Date(t0 + h(48)).toISOString(), 1000);
const ina = inactiviteSession(raw, { threadId: 'f', sessionId: 's', maintenant: t0 + h(3) });
check('inactiviteSession : depuis la fin du dernier appel de CETTE session', ina === h(3) - 60000, ina);
check('inactiviteSession : session inconnue → null', inactiviteSession(raw, { threadId: 'f', sessionId: 'x' }) === null);

const run = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
check('runner : inactivité passée à decisionReprise', /inactifMs: inactiviteSession\(db\.raw, \{ threadId: thread\.id, sessionId: sess\.session_id \}\)/.test(run));

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
