// Trace du modèle EXACT de chaque tour (02/12) : lu dans la sortie / le journal réels du moteur, jamais déclaré par le modèle.
// Fixtures RÉELLES relevées sur le NAS le 02/12 (test/fixtures/trace-modele/) : flux stream-json et transcriptions d'agy
// (avec et sans --model), flux stream-json de claude -p. Faux binaires seulement : aucun appel de modèle réel ici.
// Codex et Mistral Vibe : formats non relevables (Codex non connecté, Vibe non installé) → fixtures construites, marquées.
import { mkdtempSync, writeFileSync, chmodSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const FX = join(ROOT, 'test', 'fixtures', 'trace-modele');
const T = mkdtempSync(join(tmpdir(), 'jacquard-test-trace-'));
process.env.JACQUARD_TEST_DIR = process.env.JACQUARD_TEST_DIR || T;
const HOME = join(T, 'home'); mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME; process.env.USERPROFILE = HOME; // os.homedir() de tous les modules lus pendant le test
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };
const lire = f => readFileSync(join(FX, f), 'utf8');

const { lireModeleAgy, lireModeleCodex, traceModele, memeModele, nomModeleExact, ligneModele } = await import('../server/modele-trace.mjs');
const { createAgyCli, modeleExpliciteAgy, AGY_SECOURS } = await import('../server/providers/agy-cli.mjs');
const { creerCompteur } = await import('../server/comptage.mjs');
const { completionEnFlux } = await import('../server/local-reglages.mjs');
const { createOpenAILocal } = await import('../server/providers/openai-local.mjs');
const { createCodexCli } = await import('../server/providers/codex-cli.mjs');
const { createMistralVibe, modeleDepuisVibe, etatConnexionVibe } = await import('../server/providers/mistral-vibe.mjs');
const { CLES_API_PAYANTES, tryJson } = await import('../server/providers/proc.mjs');

const CONV_SANS = 'ab1ad97b-841c-43d6-87a3-97e484baa072', CONV_AVEC = 'c719f3f2-da90-44f4-9f05-1c8cad28c5e9';
const poserTranscript = (conv, fichier, nom = 'transcript_full.jsonl', home = HOME) => {
  const d = join(home, '.gemini', 'antigravity-cli', 'brain', conv, '.system_generated', 'logs');
  mkdirSync(d, { recursive: true }); writeFileSync(join(d, nom), lire(fichier));
};

// ---------- 1. Où agy expose le modèle (fixtures réelles) ----------
{
  const flux = lire('agy-sans-model.stream.jsonl').split('\n').filter(Boolean).map(l => JSON.parse(l));
  check('agy réel : le flux stream-json ne porte AUCUN modèle sans --model', !flux.some(o => JSON.stringify(o).includes('"model"')));
  const avec = lire('agy-avec-model.stream.jsonl').split('\n').filter(Boolean).map(l => JSON.parse(l));
  check('agy réel : avec --model, seul init.model (écho de la demande) en parle', avec.filter(o => JSON.stringify(o).includes('"model"')).every(o => o.event === 'init') && avec[0].init.model === 'gemini-4-neon-low');
  poserTranscript(CONV_SANS, 'agy-sans-model.transcript_full.jsonl');
  poserTranscript(CONV_AVEC, 'agy-avec-model.transcript_full.jsonl');
  const etapes = new Set(flux.filter(o => o.event === 'step_update' && o.step_update.step_type !== 'user_input').map(o => o.step_update.step_index));
  const t = lireModeleAgy({ conversationId: CONV_SANS, etapes });
  check('Transcription agy (sans --model) : défaut réel gemini-4-neon-high, étapes 1 et 3', t?.modele === 'gemini-4-neon-high' && t.preuve.verifie && t.preuve.source === 'transcript agy' && JSON.stringify(t.preuve.etapes) === '[1,3]', JSON.stringify(t));
  const t2 = lireModeleAgy({ conversationId: CONV_AVEC, etapes: [1] });
  check('Transcription agy (--model gemini-4-neon-low) : gemini-4-neon-low', t2?.modele === 'gemini-4-neon-low', JSON.stringify(t2));
  check('Étapes d\'un AUTRE tour : rien (jamais le modèle d\'un tour précédent)', lireModeleAgy({ conversationId: CONV_SANS, etapes: [42] }) === null);
  check('Repli par date si aucune étape vue', lireModeleAgy({ conversationId: CONV_SANS, depuis: '2026-12-01T23:37:50Z' })?.modele === 'gemini-4-neon-high');
  check('Conversation inconnue ou id piégé : null', lireModeleAgy({ conversationId: '../../etc' }) === null && lireModeleAgy({ conversationId: 'zzz' }) === null);
  // transcript.jsonl (court) porte aussi le modèle : repli si transcript_full manque.
  const H2 = join(T, 'home2'); poserTranscript(CONV_SANS, 'agy-sans-model.transcript.jsonl', 'transcript.jsonl', H2);
  check('Repli transcript.jsonl', lireModeleAgy({ conversationId: CONV_SANS, etapes, home: H2 })?.modele === 'gemini-4-neon-high');
}

// ---------- 2. agy de bout en bout (faux binaire qui rejoue le flux réel et écrit la transcription réelle) ----------
{
  const journal = join(T, 'agy-args.jsonl');
  const faux = join(T, 'agy-faux.cjs');
  writeFileSync(faux, `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
if (a[0] === '--version') { console.log('1.5.20'); process.exit(0); }
if (a[0] === 'models') { console.log('gemini-4-neon-high\\tGemini 4 Neon (High)\\ngemini-4-neon-low\\tGemini 4 Neon (Low)\\ngemini-4-neon-xhigh\\tGemini 4 Neon (XHigh)\\ngemini-4-hydrogen-low\\tGemini 4 Hydrogen (Low)'); process.exit(0); }
fs.appendFileSync(${JSON.stringify(journal)}, JSON.stringify(a) + '\\n');
const m = a.includes('--model') ? a[a.indexOf('--model') + 1] : null;
const fx = ${JSON.stringify(FX)}, home = process.env.HOME;
// Le moteur répond avec un autre modèle si FAUX_ECART est posé (pour tester l'alerte).
const [conv, flux, tr] = m === 'gemini-4-neon-low' || process.env.FAUX_ECART ? ['${CONV_AVEC}', 'agy-avec-model.stream.jsonl', 'agy-avec-model.transcript_full.jsonl'] : ['${CONV_SANS}', 'agy-sans-model.stream.jsonl', 'agy-sans-model.transcript_full.jsonl'];
const d = path.join(home, '.gemini', 'antigravity-cli', 'brain', conv, '.system_generated', 'logs');
fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'transcript_full.jsonl'), fs.readFileSync(path.join(fx, tr)));
process.stdin.resume(); process.stdin.on('end', () => {});
let txt = fs.readFileSync(path.join(fx, flux), 'utf8');
if (!txt.includes('"event":"result"')) txt += JSON.stringify({ event: 'result', result: { conversation_id: conv, status: 'SUCCESS', response: 'OK', usage: { input_tokens: 10, output_tokens: 2 } } }) + '\\n';
process.stdout.write(txt);
`);
  chmodSync(faux, 0o755);
  const tourAgy = async (model, env = {}) => {
    Object.assign(process.env, env);
    const p = createAgyCli({ id: 'antigravity', commande: faux });
    let usage = null;
    for await (const ev of p.chat({ prompt: 'Réponds juste: OK', systemPrompt: 'x', model, cwd: T, agent: {} })) if (ev.type === 'done') usage = ev.usage;
    for (const k of Object.keys(env)) delete process.env[k];
    return usage;
  };
  const u1 = await tourAgy('');
  const args1 = JSON.parse(readFileSync(journal, 'utf8').trim().split('\n').at(-1));
  check('« auto » / vide : agy lancé AVEC --model explicite (première famille + effort high)', args1[args1.indexOf('--model') + 1] === 'gemini-4-neon-high', args1.join(' '));
  check('Usage agy : modèle exact lu dans la transcription, vérifié', u1?.modele_exact === 'gemini-4-neon-high' && u1.preuve_modele?.verifie && u1.preuve_modele.source === 'transcript agy' && u1.modele_demande === 'gemini-4-neon-high', JSON.stringify(u1));
  check('Choix implicite noté (pourquoi ce modèle)', /famille/.test(u1?.modele_implicite || ''), u1?.modele_implicite);
  const tr1 = traceModele({ demande: '', usage: u1 });
  check('Trace : vérifié, pas d\'écart', tr1.verifie && !tr1.ecart && tr1.source === 'transcript agy');
  const u2 = await tourAgy('gemini-4-neon', { FAUX_ECART: '' });
  check('Famille gemini-4-neon + effort → gemini-4-neon-high demandé', u2?.modele_demande === 'gemini-4-neon-high');
  const u3 = await tourAgy('gemini-4-neon-high', { FAUX_ECART: '1' });
  const tr3 = traceModele({ usage: u3 });
  check('Écart : demandé neon-high, le moteur a répondu neon-low → alerte', tr3.ecart?.[0] === 'gemini-4-neon-low' && /Modèle différent/.test(ligneModele(tr3)), JSON.stringify(tr3));
  check('Sans « agy models » ni historique : défaut relevé le 02/12, jamais vide', modeleExpliciteAgy({}, { dernierVu: null }).modele === AGY_SECOURS && modeleExpliciteAgy({}, { dernierVu: 'gemini-4-carbon-low' }).modele === 'gemini-4-carbon-low');
}

// ---------- 3. Claude : message.model du flux réel ----------
{
  const c = creerCompteur();
  const evs = lire('claude-haiku.stream.jsonl').split('\n').filter(Boolean).map(l => JSON.parse(l));
  for (const ev of evs) c.ingerer(ev);
  const res = evs.find(e => e.type === 'result');
  check('Flux claude réel : message_start.message.model = claude-haiku-5-5', c.principaux().at(-1)?.modele === 'claude-haiku-5-5');
  check('Flux claude réel : modelUsage du result = claude-haiku-5-5', Object.keys(res.modelUsage)[0] === 'claude-haiku-5-5');
  const src = readFileSync(join(ROOT, 'server', 'providers', 'claude-cli.mjs'), 'utf8');
  check('claude-cli rend la preuve « flux claude message.model » et la demande (--model)', src.includes("source: 'flux claude message.model'") && src.includes("modele_demande: args[args.indexOf('--model') + 1]"));
  const tr = traceModele({ usage: { modele_demande: 'haiku', modele_exact: 'claude-haiku-5-5', preuve_modele: { source: 'flux claude message.model', verifie: true } } });
  check('Alias haiku → claude-haiku-5-5 : pas d\'écart', tr.verifie && !tr.ecart);
  const tr2 = traceModele({ usage: { modele_demande: 'opus', modele_exact: 'claude-sonnet-5-5', modeles_vus: ['claude-sonnet-5-5'], preuve_modele: { source: 'flux claude message.model', verifie: true } } });
  check('Opus demandé, Sonnet a répondu : écart', tr2.ecart?.[0] === 'claude-sonnet-5-5');
}

// ---------- 4. Modèle local (LM Studio, OpenAI-compatible) : champ model de la réponse ----------
{
  let avecModele = true;
  const srv = http.createServer((req, res) => {
    if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'qwen3-demande' }] })); }
    let b = ''; req.on('data', d => b += d); req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const m = avecModele ? { model: 'qwen/qwen3-30b-a3b-reel' } : {};
      res.write(`data: ${JSON.stringify({ ...m, choices: [{ delta: { content: 'Bon' } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ ...m, choices: [{ delta: { content: 'jour' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2 } })}\n\ndata: [DONE]\n\n`);
      res.end();
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/v1`;
  const j = await completionEnFlux(`${url}/chat/completions`, { model: 'qwen3-demande', messages: [] });
  check('Local (boucle d\'outils) : completionEnFlux rend le model de la réponse', j.model === 'qwen/qwen3-30b-a3b-reel', JSON.stringify(j));
  const p = createOpenAILocal({ id: 'lmstudio', url, modele_defaut: 'qwen3-demande', local: true });
  const tour = async () => { let u = null; for await (const ev of p.chat({ history: [{ role: 'user', content: 'x' }], model: 'qwen3-demande', agent: {} })) if (ev.type === 'done') u = ev.usage; return u; };
  let u = null; try { u = await tour(); } catch (e) { u = { erreur: e.message }; }
  check('Local (simple) : modele_exact = model des morceaux réels, vérifié', u?.modele_exact === 'qwen/qwen3-30b-a3b-reel' && u.preuve_modele?.verifie && u.modele_demande, JSON.stringify(u));
  avecModele = false;
  try { u = await tour(); } catch (e) { u = { erreur: e.message }; }
  check('Local sans champ model : id demandé, marqué NON vérifié', u?.preuve_modele?.verifie === false && !!u.modele_exact, JSON.stringify(u));
  srv.close();
}

// ---------- 5. Codex : -m explicite, modèle réel dans le journal de session (rollout) ----------
{
  const H = join(T, 'home-codex'); mkdirSync(join(H, '.codex'), { recursive: true });
  writeFileSync(join(H, '.codex', 'config.toml'), 'model = "gpt-5.5"\nmodel_reasoning_effort = "high"\n');
  const journal = join(T, 'codex-args.jsonl'), envVu = join(T, 'codex-env.json');
  const faux = join(T, 'codex-faux.cjs');
  // Format du rollout construit d'après le code source public de Codex (turn_context.payload.model) : Codex non connecté sur le NAS.
  writeFileSync(faux, `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
if (a[0] === 'login') { console.error('Logged in using ChatGPT'); process.exit(0); }
fs.appendFileSync(${JSON.stringify(journal)}, JSON.stringify(a) + '\\n');
fs.writeFileSync(${JSON.stringify(envVu)}, JSON.stringify({ openai: process.env.OPENAI_API_KEY || null, codex: process.env.CODEX_API_KEY || null }));
const id = '0199aaaa-bbbb-cccc-dddd-eeeeeeeeeeee', d = new Date();
const dir = path.join(process.env.HOME, '.codex', 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'rollout-2026-12-02T00-00-00-' + id + '.jsonl'), [{ type: 'session_meta', payload: { id } }, { type: 'turn_context', payload: { model: 'gpt-5.5-codex-reel', cwd: '/tmp' } }].map(JSON.stringify).join('\\n') + '\\n');
process.stdin.resume(); process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'thread.started', thread_id: id }));
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'OK' } }));
  console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 3 } }));
});
`);
  chmodSync(faux, 0o755);
  process.env.HOME = H; process.env.OPENAI_API_KEY = 'sk\u002dtest-ne-doit-pas-passer'; process.env.CODEX_API_KEY = 'sk\u002dtest-2';
  const p = createCodexCli({ id: 'codex', commande: faux });
  let u = null; for await (const ev of p.chat({ prompt: 'x', systemPrompt: 'y', model: '', cwd: T, agent: {} })) if (ev.type === 'done') u = ev.usage;
  delete process.env.OPENAI_API_KEY; delete process.env.CODEX_API_KEY; process.env.HOME = HOME;
  const args = JSON.parse(readFileSync(journal, 'utf8').trim().split('\n').at(-1));
  check('Codex : -m explicite lu dans ~/.codex/config.toml', args[args.indexOf('-m') + 1] === 'gpt-5.5', args.join(' '));
  check('Codex : OPENAI_API_KEY et CODEX_API_KEY retirées', JSON.stringify(JSON.parse(readFileSync(envVu, 'utf8'))) === '{"openai":null,"codex":null}');
  check('Codex : modèle réel lu dans le rollout, vérifié', u?.modele_exact === 'gpt-5.5-codex-reel' && u.preuve_modele?.verifie && /journal codex/.test(u.preuve_modele.source), JSON.stringify(u));
  check('Codex : rollout absent → null', lireModeleCodex({ threadId: 'inconnu', home: H }) === null);
  // Outils de Jacquard par MCP (comme agy) : jacquard + jacquard-fichiers ; le jeton ne passe JAMAIS sur la ligne de commande.
  const { argsMcpCodex } = await import('../server/providers/codex-cli.mjs');
  const m = argsMcpCodex({ mcpConfig: { mcpServers: { jacquard: { command: '/usr/bin/node', args: ['/app/server/mcp.mjs'], env: { JACQUARD_URL: 'http://127.0.0.1:7777', JACQUARD_TOKEN: 'jeton-secret-de-test' } } } }, tools: ['Read', 'Write'], env: { JACQUARD_DIRS: '/p' } });
  const ligne = m.args.join(' ');
  check('Codex MCP : serveurs jacquard et jacquard-fichiers déclarés par -c', /mcp_servers\.jacquard\.command="\/usr\/bin\/node"/.test(ligne) && /mcp_servers\.jacquard-fichiers\.args=\["\/app\/server\/mcp-fichiers\.mjs"\]/.test(ligne), ligne);
  check('Codex MCP : jeton absent de la ligne de commande, transmis par env_vars', !ligne.includes('jeton-secret-de-test') && /env_vars=\[[^\]]*"JACQUARD_TOKEN"/.test(ligne) && m.env.JACQUARD_TOKEN === 'jeton-secret-de-test' && m.env.JACQUARD_CLIENT === 'codex' && m.env.JACQUARD_OUTILS === 'Read,Write', ligne);
  check('Codex sans outils de Jacquard : aucun argument en plus', argsMcpCodex({}).args.length === 0);
  // Modèles du compte (models_cache.json relevé le 02/12) : jamais sans -m, modèle refusé remplacé ou basculé.
  const { modelesCompteCodex } = await import('../server/providers/codex-cli.mjs');
  const H2 = join(T, 'home-codex2'); mkdirSync(join(H2, '.codex'), { recursive: true });
  writeFileSync(join(H2, '.codex', 'config.toml'), ''); // Le faux CLI simule exec, qui choisit le modèle avant l'appel.
  writeFileSync(join(H2, '.codex', 'models_cache.json'), JSON.stringify({ fetched_at: new Date().toISOString(), models: [{ slug: 'gpt-6.2-astra', priority: 2, visibility: 'list' }, { slug: 'gpt-6.2-sol', display_name: 'GPT-6.2-Sol', priority: 1, visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }] }, { slug: 'gpt-reserve', priority: 4, visibility: 'hide' }] }));
  check('Codex : modèles du compte lus (visibles, par priorité)', JSON.stringify(modelesCompteCodex(join(H2, '.codex', 'models_cache.json')).map(m => m.slug)) === '["gpt-6.2-sol","gpt-6.2-astra"]');
  const fauxR = join(T, 'codex-refus.cjs'), jR = join(T, 'codex-refus.jsonl');
  writeFileSync(fauxR, `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2); fs.appendFileSync(${JSON.stringify(jR)}, JSON.stringify(a) + '\\n');
const m = a[a.indexOf('-m') + 1];
process.stdin.resume(); process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'thread.started', thread_id: 'th-' + m }));
  if (m === 'gpt-6.2-astra') { console.log(JSON.stringify({ type: 'turn.failed', error: { message: "The 'gpt-6.2-astra' model is not supported when using Codex with a ChatGPT account." } })); process.exit(1); }
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'OK' } }));
  console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }));
});
`); chmodSync(fauxR, 0o755);
  process.env.HOME = H2;
  const pR = createCodexCli({ id: 'codex', commande: fauxR, modele_defaut: 'gpt-6.2-sol' });
  const tourR = async model => { const evs = []; for await (const ev of pR.chat({ prompt: 'x', systemPrompt: 'y', model, cwd: T, agent: {} })) evs.push(ev); return evs; };
  let evs = await tourR('');
  let aR = JSON.parse(readFileSync(jR, 'utf8').trim().split('\n').at(-1));
  check('Codex sans choix : -m gpt-6.2-sol (modele_defaut), jamais sans -m', aR[aR.indexOf('-m') + 1] === 'gpt-6.2-sol', aR.join(' '));
  evs = await tourR('gpt-5.5');
  aR = JSON.parse(readFileSync(jR, 'utf8').trim().split('\n').at(-1));
  check('Codex : gpt-5.5 (absent du compte) remplacé AVANT l’appel, avec une ligne', aR[aR.indexOf('-m') + 1] === 'gpt-6.2-sol' && evs.some(e => e.type === 'thinking' && /non proposé/.test(e.text)), aR.join(' '));
  evs = await tourR('gpt-6.2-astra');
  const lignesR = readFileSync(jR, 'utf8').trim().split('\n').slice(-2).map(l => JSON.parse(l));
  const doneR = evs.find(e => e.type === 'done');
  check('Codex : modèle refusé par le compte → bascule UNE fois sur le défaut, réponse rendue', lignesR[0][lignesR[0].indexOf('-m') + 1] === 'gpt-6.2-astra' && lignesR[1][lignesR[1].indexOf('-m') + 1] === 'gpt-6.2-sol' && evs.some(e => e.type === 'text' && /OK/.test(e.text)) && doneR?.usage?.modele_demande === 'gpt-6.2-sol' && evs.some(e => e.type === 'thinking' && /bascule/.test(e.text)), JSON.stringify(lignesR));
  process.env.HOME = HOME;
}

// ---------- 6. Mistral Vibe ----------
{
  check('MISTRAL_API_KEY jamais transmise aux CLI (clé console)', CLES_API_PAYANTES.includes('MISTRAL_API_KEY'));
  const pAbsent = createMistralVibe({ id: 'mistral', commande: join(T, 'vibe-absent') });
  const st = await pAbsent._status();
  check('Vibe absent : « non installé » + commande d\'installation', !st.ok && /non installé/.test(st.detail) && /uv tool install/.test(st.detail), st.detail);
  const H = join(T, 'home-vibe');
  check('Vibe sans clé de plan : non connecté', !etatConnexionVibe({ home: H }).ok);
  mkdirSync(join(H, '.vibe'), { recursive: true }); writeFileSync(join(H, '.vibe', '.env'), 'MISTRAL_API_KEY=cle-plan-de-test\n');
  check('Vibe avec clé de plan dans ~/.vibe/.env : connecté', etatConnexionVibe({ home: H }).ok);
  const args = pAbsent.preparer({ fichierPrompt: 'p.md', dossierSortie: 'o', cwd: '/w', modele: 'mistral-medium-3.5' });
  check('Vibe : --model explicite, politique ask, jamais --yolo/--auto-approve/--trust', args[args.indexOf('--model') + 1] === 'mistral-medium-3.5' && args[args.indexOf('--approval-policy') + 1] === 'ask' && !args.some(a => /yolo|auto-approve|trust/.test(a)), args.join(' '));
  // Format d'export construit (vibe non installé : champs non documentés au 02/12) — lecture prudente.
  const reel = modeleDepuisVibe({ session_id: 's1', config: { active_model: 'mistral-medium-3.5' }, messages: [{ role: 'assistant', content: 'ok', model: 'mistral-medium-2512' }] });
  check('Export vibe : modèle d\'un message = vérifié (config ignorée)', reel?.modele === 'mistral-medium-2512' && reel.preuve.verifie, JSON.stringify(reel));
  const cfgSeule = modeleDepuisVibe({ config: { active_model: 'mistral-medium-3.5', models: [{ name: 'mistral-large-4-0' }] } });
  check('Export vibe : config seule = demandé, NON vérifié', cfgSeule?.modele === 'mistral-medium-3.5' && cfgSeule.preuve.verifie === false, JSON.stringify(cfgSeule));
  // Bout en bout avec un faux vibe (streaming + export.json).
  const faux = join(T, 'vibe-faux.cjs'), envVu = join(T, 'vibe-env.json');
  writeFileSync(faux, `#!/usr/bin/env node
const fs = require('fs'), path = require('path'); const a = process.argv.slice(2);
if (a[0] === '--version') { console.log('3.2.0'); process.exit(0); }
fs.writeFileSync(${JSON.stringify(envVu)}, JSON.stringify({ args: a, cle: process.env.MISTRAL_API_KEY || null }));
const out = a[a.indexOf('--output-dir') + 1]; fs.mkdirSync(out, { recursive: true });
console.log(JSON.stringify({ role: 'assistant', content: 'Bonjour de Mistral' }));
fs.writeFileSync(path.join(out, 'export.json'), JSON.stringify({ session_id: 'sess-1', config: { active_model: 'mistral-medium-3.5' }, steps: [{ model: 'mistral-medium-2512' }], usage: { prompt_tokens: 7, completion_tokens: 3 } }));
`);
  chmodSync(faux, 0o755);
  process.env.HOME = H; process.env.MISTRAL_API_KEY = 'cle-console-interdite';
  const p = createMistralVibe({ id: 'mistral', commande: faux });
  let u = null, txt = '', sess = null;
  for await (const ev of p.chat({ prompt: 'x', systemPrompt: 'y', model: '', cwd: T, agent: {} })) { if (ev.type === 'done') u = ev.usage; if (ev.type === 'text') txt += ev.text; if (ev.type === 'session') sess = ev.id; }
  delete process.env.MISTRAL_API_KEY; process.env.HOME = HOME;
  const vu = JSON.parse(readFileSync(envVu, 'utf8'));
  check('Vibe : clé console retirée de l\'environnement', vu.cle === null);
  check('Vibe : texte, session et modèle réel tracés', txt === 'Bonjour de Mistral' && sess === 'sess-1' && u?.modele_exact === 'mistral-medium-2512' && u.preuve_modele.verifie && u.modele_demande === 'mistral-medium-3.5', JSON.stringify(u));
}

// ---------- 7. Noms, correspondances, base ----------
{
  check('Noms lisibles', nomModeleExact('gemini-4-neon-high') === 'Gemini 4 Neon · high' && nomModeleExact('claude-opus-5-5') === 'Claude Opus 5.5' && nomModeleExact('qwen3') === 'qwen3');
  check('memeModele : famille agy, alias, différent', memeModele('gemini-4-neon', 'gemini-4-neon-high') && memeModele('opus', 'claude-opus-5-5') && !memeModele('gemini-4-neon-high', 'gemini-4-neon-low') && memeModele('', 'x'));
  const trNv = traceModele({ demande: 'gemini-4-neon-high', usage: { preuve_modele: { source: 'demandé', verifie: false } } });
  check('Sans preuve : modèle demandé, NON vérifié, jamais d\'écart', !trNv.verifie && trNv.modele_exact === 'gemini-4-neon-high' && !trNv.ecart && /non vérifié/i.test(ligneModele(trNv)));
  const { openDb } = await import('../server/db.mjs');
  const db = openDb(join(T, 'trace.db'));
  const id = db.addRun({ kind: 'chat', provider: 'antigravity', model: 'gemini-4-neon', modele_exact: 'gemini-4-neon-high', modele_demande: 'gemini-4-neon-high', modele_preuve: { source: 'transcript agy', verifie: true, etapes: [1, 3] } });
  const r = db.raw.prepare('SELECT modele_exact, modele_demande, modele_preuve FROM runs WHERE id = ?').get(id);
  check('Base : runs.modele_demande et runs.modele_preuve (JSON) enregistrés', r.modele_exact === 'gemini-4-neon-high' && r.modele_demande === 'gemini-4-neon-high' && JSON.parse(r.modele_preuve).source === 'transcript agy', JSON.stringify(r));
  const app = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
  check('Interface : badge du modèle exact sur chaque réponse', app.includes('${badgeModele(u)}') && app.includes('function badgeModele('));
  const orch = readFileSync(join(ROOT, 'server', 'orchestration.mjs'), 'utf8');
  check('Compte rendu au coordinateur : « modèle : … (vérifié, lu dans …) »', orch.includes('etiquetteModele(x.modele)') && orch.includes('metaDe(r?.message).usage'));
}

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
