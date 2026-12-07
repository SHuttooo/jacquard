// Claude « chaud » (premier mot, 1/12) : le processus du tour suivant lancé d'avance est repris seulement s'il a
// exactement les mêmes réglages et si la session n'a pas bougé ; sinon il est arrêté et le tour part à froid.
// Faux « claude » : un script Node qui note son pid et ses arguments, attend un message, répond en flux, puis s'arrête.
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, appendFileSync, existsSync, chmodSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const dir = mkdtempSync(join(tmpdir(), 'chaud-'));
const journal = join(dir, 'lancements.log');
const faux = join(dir, 'claude');
const corps = [
  '#!/usr/bin/env node',
  "const fs = require('fs');",
  `fs.appendFileSync(${JSON.stringify(journal)}, JSON.stringify({ pid: process.pid, t: Date.now(), args: process.argv.slice(2) }) + '\\n');`,
  "let buf = '';",
  "process.stdin.on('data', d => { buf += d; if (!buf.includes('\\n')) return;",
  "  const m = JSON.parse(buf.split('\\n')[0]).message.content;",
  "  const out = o => process.stdout.write(JSON.stringify(o) + '\\n');",
  "  out({ type: 'system', subtype: 'init', session_id: 'sess-1', tools: [] });",
  "  out({ type: 'stream_event', event: { type: 'message_start' } });",
  "  out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'pid=' + process.pid + ' recu=' + m } } });",
  "  out({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 'sess-1', usage: {} });",
  '  setTimeout(() => process.exit(0), 20);',
  '});',
  "process.stdin.on('end', () => process.exit(0));",
].join('\n');
writeFileSync(faux, corps + '\n');
chmodSync(faux, 0o755);
process.env.CLAUDE_CONFIG_DIR = join(dir, 'config');
const cwd = join(dir, 'projet'); mkdirSync(cwd, { recursive: true });
const sessDir = join(dir, 'config', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-')); mkdirSync(sessDir, { recursive: true });
const sessF = join(sessDir, 'sess-1.jsonl'); writeFileSync(sessF, '{"x":1}\n');

const { createClaudeCli } = await import('../server/providers/claude-cli.mjs');
const chaud = await import('../server/providers/chaud.mjs');
const P = createClaudeCli({ id: 'claude', type: 'claude-cli', commande: faux });
let ok = 0, ko = 0;
const verifier = (c, nom, detail = '') => { if (c) { ok++; console.log('  OK   ', nom); } else { ko++; console.log('  ÉCHEC', nom, detail); } };
const lancements = () => existsSync(journal) ? readFileSync(journal, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(l => !l.args.includes('--help')) : [];
const attendre = ms => new Promise(r => setTimeout(r, ms));
const vivant = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const req = (o = {}) => ({ prompt: 'bonjour', systemPrompt: 'Tu es Jacquard.', model: 'opus', sessionId: 'sess-1', cwd,
  agent: { tools: ['WebSearch'], mcpConfig: { mcpServers: { jacquard: { command: 'node', args: ['x.mjs'], env: { JACQUARD_TOKEN: 't' } } } }, env: { JACQUARD_MODE: 'patron' }, effort: 'low', maxTurns: 4 }, ...o });
async function tourDe(r) { let txt = ''; for await (const ev of P.chat(r)) if (ev.type === 'text') txt += ev.text; return txt; }
// Seulement les fichiers apparus pendant ce test (un conteneur peut en avoir d'autres, d'autres processus).
const dejaLa = new Set(readdirSync(tmpdir()).filter(n => /^jacquard-(sys|mcp)-/.test(n)));
const fichiersTemp = () => readdirSync(tmpdir()).filter(n => /^jacquard-(sys|mcp)-/.test(n) && !dejaLa.has(n));

// 1. Prêt d'avance puis repris : un seul lancement, et c'est le processus prêt qui répond.
verifier(P.prechauffer(req()) === true, 'prechauffer lance un processus');
await attendre(300);
const l1 = lancements(); verifier(l1.length === 1, 'un lancement à l’avance', l1.length);
const etat = chaud.etatChaud(); verifier(etat && etat.pid === l1[0].pid, 'processus prêt enregistré');
verifier(l1[0].args.includes('--resume') && l1[0].args.includes('sess-1'), 'le prêt reprend la session');
const t1 = await tourDe(req());
verifier(lancements().length === 1, 'le tour ne relance pas Claude', lancements().length);
verifier(t1.includes(`pid=${l1[0].pid}`) && t1.includes('recu=bonjour'), 'le processus prêt reçoit le message', t1);
verifier(!chaud.etatChaud(), 'plus de processus prêt après usage');
await attendre(100);
verifier(fichiersTemp().length === 0, 'fichiers temporaires (consigne, MCP) effacés après le tour', fichiersTemp().join(','));

// 2. Réglages différents (autre consigne) : le prêt est arrêté, le tour part à froid avec ses propres réglages.
P.prechauffer(req()); await attendre(300);
const pidPret2 = chaud.etatChaud()?.pid;
const t2 = await tourDe(req({ systemPrompt: 'Autre consigne.' }));
await attendre(200);
verifier(lancements().length === 3, 'réglages différents : nouveau lancement', lancements().length);
verifier(t2.includes('recu=bonjour') && !t2.includes(`pid=${pidPret2}`), 'réglages différents : le prêt ne répond pas');
verifier(!vivant(pidPret2), 'réglages différents : le prêt est arrêté');

// 3. Session modifiée entre-temps (autre écriture) : écarté.
P.prechauffer(req()); await attendre(300);
const pidPret3 = chaud.etatChaud()?.pid;
await attendre(30); appendFileSync(sessF, '{"y":2}\n');
const t3 = await tourDe(req());
await attendre(200);
verifier(t3.includes('recu=bonjour') && !t3.includes(`pid=${pidPret3}`) && !vivant(pidPret3), 'session modifiée : prêt écarté et arrêté');

// 4. Processus prêt mort entre-temps : tour à froid, sans erreur.
P.prechauffer(req()); await attendre(300);
const pidPret4 = chaud.etatChaud()?.pid; process.kill(pidPret4, 'SIGKILL'); await attendre(200);
const t4 = await tourDe(req());
verifier(t4.includes('recu=bonjour') && !t4.includes(`pid=${pidPret4}`), 'prêt mort : le tour répond quand même (à froid)');

// 5. Un seul prêt à la fois : le second remplace et arrête le premier.
P.prechauffer(req()); await attendre(300); const pa = chaud.etatChaud()?.pid;
P.prechauffer(req({ systemPrompt: 'B' })); await attendre(300); const pb = chaud.etatChaud()?.pid;
verifier(pa && pb && pa !== pb && !vivant(pa) && vivant(pb), 'un seul processus prêt à la fois');
chaud.vider(); await attendre(200);
verifier(!vivant(pb) && !chaud.etatChaud(), 'vider arrête le processus prêt');
await attendre(100);
verifier(fichiersTemp().length === 0, 'aucun fichier temporaire laissé par les prêts arrêtés', fichiersTemp().join(','));

// 6. Jamais pour un appel éphémère, ni sans session, ni si coupé.
verifier(P.prechauffer(req({ agent: { ephemeral: true } })) === false, 'pas de prêt pour un appel éphémère');
verifier(P.prechauffer(req({ sessionId: null })) === false, 'pas de prêt sans session à reprendre');
process.env.JACQUARD_CLAUDE_CHAUD = '0';
verifier(P.prechauffer(req()) === false, 'JACQUARD_CLAUDE_CHAUD=0 coupe tout');
const avant = lancements().length; await tourDe(req());
verifier(lancements().length === avant + 1, 'coupé : le tour se lance à froid comme avant');
delete process.env.JACQUARD_CLAUDE_CHAUD;

// 7. Expiration : arrêté au bout de la durée prévue.
const { lancer, tuerArbre } = await import('../server/providers/proc.mjs');
const c = lancer(faux, ['--x'], { cwd }); chaud.deposer({ cle: 'k', child: c, fichiers: [], cwd, sessionId: null, tuerArbre, duree: 200 });
await attendre(500);
verifier(!chaud.etatChaud() && !vivant(c.pid), 'expiré : processus arrêté');

// 8. Clé : l'empreinte suit le CONTENU des fichiers temporaires, pas leur nom.
const fa = join(dir, 'a.txt'), fb = join(dir, 'b.txt'); writeFileSync(fa, 'même'); writeFileSync(fb, 'même');
verifier(chaud.cleLancement({ bin: 'x', args: ['--f', fa], cwd, fichiers: [fa] }) === chaud.cleLancement({ bin: 'x', args: ['--f', fb], cwd, fichiers: [fb] }), 'clé indépendante du nom des fichiers temporaires');
writeFileSync(fb, 'autre');
verifier(chaud.cleLancement({ bin: 'x', args: ['--f', fa], cwd, fichiers: [fa] }) !== chaud.cleLancement({ bin: 'x', args: ['--f', fb], cwd, fichiers: [fb] }), 'clé différente si le contenu change');
verifier(chaud.cleLancement({ bin: 'x', args: [], cwd, env: { A: '1' } }) !== chaud.cleLancement({ bin: 'x', args: [], cwd, env: { A: '2' } }), 'clé différente si l’environnement change');

// 9. Ménage des fichiers temporaires abandonnés : vieux = effacés, récents = gardés, autres noms = jamais touchés.
const { menageTemp } = await import('../server/providers/claude-cli.mjs');
const { utimesSync } = await import('node:fs');
const dm = join(dir, 'tmp-menage'); mkdirSync(dm);
const vieux = join(dm, 'jacquard-mcp-0123456789abcdef.json'), recent = join(dm, 'jacquard-sys-fedcba9876543210.txt'), autre = join(dm, 'jacquard-autre-0123456789abcdef.json');
for (const f of [vieux, recent, autre]) writeFileSync(f, 'x');
const il_y_a = (Date.now() - 7 * 3600e3) / 1000; utimesSync(vieux, il_y_a, il_y_a); utimesSync(autre, il_y_a, il_y_a);
verifier(menageTemp({ dossier: dm }) === 1 && !existsSync(vieux) && existsSync(recent) && existsSync(autre), 'ménage : seul le vieux fichier jacquard-mcp/sys est effacé');

// 10. Sortie du processus en plein tour : ses fichiers temporaires sont effacés (process.on('exit')).
const { spawnSync } = await import('node:child_process');
const enfantTour = `const { createClaudeCli } = await import(${JSON.stringify(new URL('../server/providers/claude-cli.mjs', import.meta.url).href)});
const P = createClaudeCli({ id: 'claude', type: 'claude-cli', commande: ${JSON.stringify(faux)} });
const it = P.chat({ prompt: 'x', systemPrompt: 'consigne', model: 'opus', sessionId: null, cwd: ${JSON.stringify(cwd)}, agent: { mcpConfig: { mcpServers: {} } } });
await it.next(); process.exit(0);`;
const avantSortie = new Set(fichiersTemp());
spawnSync(process.execPath, ['--input-type=module', '-e', enfantTour], { encoding: 'utf8', timeout: 20000 });
verifier(fichiersTemp().filter(n => !avantSortie.has(n)).length === 0, 'processus arrêté en plein tour : aucun fichier temporaire laissé', fichiersTemp().join(','));

console.log(`\n${ok}/${ok + ko} vérifications`);
process.exit(ko ? 1 : 0);
