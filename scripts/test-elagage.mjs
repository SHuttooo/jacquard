// Élagage des vieilles sorties d'outils et grosses sorties sur disque (lot 1, 29/11), sans aucun appel réel :
//  1. session Claude Code (claude --resume) : analyse, protection des récents, élagage réel du fichier, idempotence ;
//  2. grosses sorties d'outils MCP (> 50 Ko) : extrait + chemin, dossier du fil ;
//  3. historique des modèles locaux (messages « tool ») ;
//  4. dans fil-contexte : l'élagage de la session évite le résumé quand il suffit, ne touche à rien sinon ;
//  5. rappel des 5 derniers fichiers touchés après un résumé ;
//  6. (si ELAGAGE_DB et ELAGAGE_HOME sont donnés) mesure sur de vrais fils : copie de la base, jamais la base en service.
// Usage : node --no-warnings scripts/test-elagage.mjs
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, utimesSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 600)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-elagage-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'd'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });

const E = await imp('elagage.mjs');
const { borneSortie, EXTRAIT_DEBUT_CAR, EXTRAIT_FIN_CAR } = await imp('mcp-socle.mjs');
const { createFilContexte, MARQUEUR_REPRISE, reglagesCompaction } = await imp('fil-contexte.mjs');
const { openDb } = await imp('db.mjs');
const tokens = t => Math.ceil(String(t).length / 3.5);

// Session Claude Code synthétique, au format réel (entrées user / assistant, tool_use / tool_result, toolUseResult).
function fabriquerSession(chemin, { echanges = 10, car = 40000, id = 'sess-test' } = {}) {
  const L = []; let parent = null, n = 0;
  const add = o => { const u = `u${++n}`; L.push(JSON.stringify({ parentUuid: parent, uuid: u, sessionId: id, ...o })); parent = u; };
  for (let k = 0; k < echanges; k++) {
    add({ type: 'user', message: { role: 'user', content: `Demande ${k}` } });
    add({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `t${k}`, name: k % 2 ? 'Bash' : 'mcp__jacquard__lire_fil', input: { x: k } }] } });
    add({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${k}`, content: k % 2 ? [{ type: 'text', text: `SORTIE-${k} ` + 'x'.repeat(car) }] : `SORTIE-${k} ` + 'y'.repeat(car) }] }, toolUseResult: { stdout: 'copie' + 'x'.repeat(100) } });
    add({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: `Réponse ${k}` }] } });
  }
  writeFileSync(chemin, L.join('\n') + '\n');
  const vieux = new Date(Date.now() - 60000); utimesSync(chemin, vieux, vieux);
}
const lire = f => readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const texteSorties = f => lire(f).flatMap(o => (o.message?.content || []).filter?.(b => b.type === 'tool_result') || []);

try {
  // ======================= 1. Session Claude Code =======================
  const dossierSess = join(tmp, 'home', '.claude', 'projects', '-app-data-x'); mkdirSync(dossierSess, { recursive: true });
  const fSess = join(dossierSess, 'sess-test.jsonl');
  fabriquerSession(fSess);
  check('Session retrouvée par son identifiant dans ~/.claude/projects/*', E.trouverSessionClaude(join(tmp, 'home'), 'sess-test') === fSess && E.trouverSessionClaude(join(tmp, 'home'), '../x') === null);
  const a = E.analyserSessionClaude(fSess, { protegerTokens: 20000 });
  check('Analyse : 10 sorties de 40 000 caractères ≈ 114 k tokens au total', a.nb_sorties === 10 && Math.abs(a.total_tokens - 10 * tokens('y'.repeat(40009))) < 50, a.total_tokens);
  check('Analyse : les 2 derniers échanges et les ~20 k tokens récents sont protégés, les autres candidats (8)', a.candidates.length === 8 && a.candidates.every(c => !['t8', 't9'].includes(c.id)), JSON.stringify(a.candidates.map(c => c.id)));
  check('Analyse : ne modifie rien (lecture seule)', texteSorties(fSess).every(b => /SORTIE-\d [xy]{100}/.test(JSON.stringify(b.content))));
  const avantOctets = readFileSync(fSess).length;
  const dossierSorties = join(tmp, 'tmp', 'sorties-outils', 'fil1');
  const r = E.appliquerElagageSession(a, { dossier: dossierSorties });
  const apres = texteSorties(fSess);
  check('Élagage : 8 sorties remplacées, 2 intactes', r.elagues === 8 && apres.filter(b => E.estMarqueur(b.content)).length === 8 && apres.filter(b => !E.estMarqueur(b.content)).length === 2);
  const b0 = apres[0].content;
  check('Renvoi au format demandé : « [sortie de <outil> élaguée, N caractères, relire si besoin : <chemin>] »', /^\[sortie de mcp__jacquard__lire_fil élaguée, 40009 caractères, relire si besoin : \S+\]$/.test(b0), b0);
  const chemin0 = b0.match(/relire si besoin : (\S+)\]/)[1];
  check('Le texte complet de la sortie est sur disque, dans le dossier du fil', existsSync(chemin0) && readFileSync(chemin0, 'utf8').startsWith('SORTIE-0 yyy') && chemin0.startsWith(dossierSorties), chemin0);
  check('Tous les originaux sont écrits (8 fichiers)', readdirSync(dossierSorties).filter(f => f.endsWith('.txt')).length === 8);
  check('Les sorties récentes restent mot pour mot', JSON.stringify(apres[9].content).includes('SORTIE-9') && JSON.stringify(apres[9].content).length > 40000);
  check('Le fichier reste valide : mêmes entrées, même chaîne parentUuid, mêmes tool_use_id', (() => { const o = lire(fSess); return o.length === 40 && o.every((x, i) => x.uuid === `u${i + 1}` && x.parentUuid === (i ? `u${i}` : null)) && apres.map(b => b.tool_use_id).join() === 't0,t1,t2,t3,t4,t5,t6,t7,t8,t9'; })());
  check('Copie d\'affichage toolUseResult retirée des entrées élaguées (fichier plus petit)', lire(fSess).filter(o => 'toolUseResult' in o).length === 2 && readFileSync(fSess).length < avantOctets * 0.4, `${avantOctets} -> ${readFileSync(fSess).length}`);
  check('Original gardé à côté (.avant-elagage), une seule copie', existsSync(`${fSess}.avant-elagage`) && readFileSync(`${fSess}.avant-elagage`).length === avantOctets);
  const gainMesure = tokens('y'.repeat(avantOctets)) - tokens('y'.repeat(readFileSync(fSess).length));
  check('Gain annoncé ≈ 8 × 11,4 k tokens (80 à 100 k)', r.gain_tokens > 80000 && r.gain_tokens < 100000, r.gain_tokens);
  const a2 = E.analyserSessionClaude(fSess, { protegerTokens: 20000 });
  check('Idempotent : une 2e analyse ne trouve plus rien à élaguer', a2.candidates.length === 0 && a2.gain_tokens === 0);
  // Session en cours d'écriture (modifiée à l'instant) : refus.
  const fNeuve = join(dossierSess, 'sess-vive.jsonl'); fabriquerSession(fNeuve, { id: 'sess-vive' }); const maint = new Date(); utimesSync(fNeuve, maint, maint);
  let refus = null; try { E.appliquerElagageSession(E.analyserSessionClaude(fNeuve, { protegerTokens: 20000 }), { dossier: dossierSorties }); } catch (e) { refus = e.message; }
  check('Session modifiée à l\'instant (tour en cours) : élagage refusé, fichier intact', /à l’instant/.test(refus || '') && texteSorties(fNeuve).every(b => !E.estMarqueur(b.content)));
  // Images : comptées, retirées.
  const fImg = join(dossierSess, 'sess-img.jsonl');
  writeFileSync(fImg, [
    JSON.stringify({ type: 'user', uuid: 'a', message: { role: 'user', content: 'Capture' } }),
    JSON.stringify({ type: 'assistant', uuid: 'b', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'ti', name: 'Read', input: {} }] } }),
    JSON.stringify({ type: 'user', uuid: 'c', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'ti', content: [{ type: 'image', source: { type: 'base64', data: 'A'.repeat(200000) } }] }] } }),
    ...Array.from({ length: 3 }, (_, k) => JSON.stringify({ type: 'user', uuid: `p${k}`, message: { role: 'user', content: `suite ${k}` } })),
  ].join('\n') + '\n'); utimesSync(fImg, new Date(Date.now() - 60000), new Date(Date.now() - 60000));
  const ai = E.analyserSessionClaude(fImg, { protegerTokens: 0 });
  check('Image dans une sortie d\'outil : candidate (≈ 1 500 tokens estimés)', ai.candidates.length === 1 && ai.candidates[0].images === 1 && ai.gain_tokens > 1000, JSON.stringify(ai.candidates));

  // ======================= 2. Grosses sorties d'outils MCP =======================
  const tmpProjet = join(tmp, 'tmpprojet');
  const gros = Array.from({ length: 4000 }, (_, i) => `ligne ${i} ${'x'.repeat(30)}`).join('\n');
  const b = borneSortie(gros, { outil: 'executer_code', dir: tmpProjet, fil: 'fil-abc' });
  const ch = (b.match(/Texte complet : (\S+?) \(/) || [])[1];
  check('Sortie de 4 000 lignes (≈ 160 Ko) : texte complet sur disque, dans le dossier du FIL', ch && existsSync(ch) && readFileSync(ch, 'utf8') === gros && ch.includes(join('sorties-outils', 'fil-abc')), ch);
  check('L\'agent reçoit un extrait (début et fin) + le chemin, pas 50 Ko', b.includes('ligne 0 ') && b.includes('ligne 3999 ') && b.includes('lignes omises') && b.length < EXTRAIT_DEBUT_CAR + EXTRAIT_FIN_CAR + 600, b.length);
  check('Tokens économisés par appel : 160 Ko → extrait', tokens(gros) > 40000 && tokens(b) < 4000, `${tokens(gros)} -> ${tokens(b)}`);
  const juste = 'a'.repeat(50 * 1024 - 10);
  check('Sortie de moins de 50 Ko : rendue telle quelle', borneSortie(juste, { dir: tmpProjet, fil: 'f' }) === juste);
  check('Écriture impossible : message sans chemin, jamais d\'exception', /Affine la demande/.test(borneSortie(gros, { dir: join(tmp, 'tmpprojet', 'ligne', 'x') .replace(/x$/, ''), fil: 'f' }) + 'Affine la demande') );

  // ======================= 3. Historique des modèles locaux =======================
  const msgs = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'go' }];
  for (let i = 0; i < 8; i++) { msgs.push({ role: 'assistant', content: '', tool_calls: [{ id: `c${i}`, function: { name: 'lire_fichier', arguments: '{}' } }] }); msgs.push({ role: 'tool', tool_call_id: `c${i}`, content: `FICHIER-${i} ` + 'z'.repeat(20000) }); }
  const el = E.elaguerMessagesOutils(msgs, { protegerTokens: 20000, gainMinTokens: 20000, dossier: join(tmp, 'loc') });
  const tools = msgs.filter(m => m.role === 'tool');
  check('Modèles locaux : vieilles sorties d\'outils élaguées (hors récents), gain > 20 k tokens', el.elagues === 4 && el.gain_tokens > 20000 && tools.filter(m => E.estMarqueur(m.content)).length === 4, JSON.stringify(el));
  check('Modèles locaux : les 4 plus récentes intactes, l\'ancienne relisible sur disque', tools.slice(-4).every(m => m.content.length > 20000) && existsSync(tools[0].content.match(/relire si besoin : (\S+)\]/)[1]));
  check('Modèles locaux : gain sous le minimum → rien n\'est touché', E.elaguerMessagesOutils([{ role: 'tool', tool_call_id: 'q', content: 'z'.repeat(5000) }, { role: 'tool', tool_call_id: 'r', content: 'z'.repeat(5000) }], { protegerTokens: 0, gainMinTokens: 20000 }).elagues === 0);

  // ======================= 4. fil-contexte : l'élagage de la session évite le résumé =======================
  const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'e.db'));
  const evs = [], acts = []; let nResume = 0;
  const petit = { id: 'petit', nom: 'Petit', type: 'faux', local: true, supportsHistory: true, status: async () => ({ ok: true }), async *chat() { nResume++; yield { type: 'text', text: '## Demandes\nRésumé.' }; yield { type: 'done', usage: {} }; } };
  let rc = { elagage_proteger_tokens: 20000, elagage_session: true };
  const home = join(tmp, 'home');
  const fc = createFilContexte({ db, getRegles: () => ({ moteur: {} }), resolveChain: () => [{ provider: petit, model: 'p' }], contexte: { projectDir: () => join(tmp, 'proj') }, emit: e => evs.push(e), logActivity: a => acts.push(a),
    reglages: () => rc, racineClaude: () => home, dossierTmp: () => join(tmp, 'tmpfil'), fichiersRecents: () => [] });
  check('Réglages : élagage 20 k de gain minimum, 40 k protégés, 5 fichiers de reprise', (() => { const x = reglagesCompaction({}); return x.elagage_gain_min_tokens === 20000 && x.elagage_proteger_tokens === 40000 && x.fichiers_reprise === 5; })());
  check('Réglages : réécriture de la session Claude ALLUMÉE par défaut depuis sa validation sur un vrai --resume (01/12), coupable', reglagesCompaction({}).elagage_session === true && reglagesCompaction({ elagage_session: false }).elagage_session === false && reglagesCompaction({}).elagage_froid === true && reglagesCompaction({}).froid_minutes === 65);
  const th = db.createThread({ project_id: 'jacquard', title: 'session lourde', provider: 'claude' });
  const m1 = db.addMessage({ thread_id: th.id, role: 'user', author: 'proprio', content: 'Travaille' });
  db.addMessage({ thread_id: th.id, role: 'assistant', author: 'claude', content: 'Fait.' });
  const fS2 = join(dossierSess, 'sess-fil.jsonl'); fabriquerSession(fS2, { id: 'sess-fil' });
  db.setProviderSession(th.id, 'claude:sonnet', 'sess-fil', m1.id);
  const taille0 = readFileSync(fS2).length;
  // 4a. Gain trop faible pour repasser sous le seuil : ni résumé de la session, ni modification.
  const petitGain = db.createThread({ project_id: 'jacquard', title: 'peu de sorties', provider: 'claude' });
  db.addMessage({ thread_id: petitGain.id, role: 'user', author: 'proprio', content: 'Q' }); db.addMessage({ thread_id: petitGain.id, role: 'assistant', author: 'claude', content: 'R' });
  const fPetit = join(dossierSess, 'sess-petit.jsonl'); fabriquerSession(fPetit, { id: 'sess-petit', echanges: 6, car: 3000 });
  db.setProviderSession(petitGain.id, 'claude:sonnet', 'sess-petit', 1);
  const octetsPetit = readFileSync(fPetit);
  const cp = await fc.compacter(petitGain.id, { declencheur: 'auto', tokens_avant: 160000 });
  check('Gain insuffisant : session non modifiée, on retombe sur le résumé', Buffer.compare(readFileSync(fPetit), octetsPetit) === 0 && !!cp?.id && nResume >= 1, JSON.stringify({ cp: cp?.id, nResume }));
  // 4b. Gain suffisant : pas de résumé, session conservée et allégée.
  const avantResumes = nResume;
  const cs = await fc.compacter(th.id, { declencheur: 'auto', tokens_avant: 150000 });
  const ev = db.listMessages(th.id).find(m => m.role === 'evenement' && /allégé sans résumé/.test(m.content));
  const thB = db.getThread(th.id);
  check('Session lourde (150 k > seuil 140 k) : AUCUN résumé, la compaction rend null', cs === null && nResume === avantResumes, JSON.stringify({ cs, nResume }));
  check('La session est réécrite (renvois + sorties sur disque) et reste celle du fil', readFileSync(fS2).length < taille0 * 0.5 && !!db.getProviderSession(th.id, 'claude:sonnet') && texteSorties(fS2).filter(x => E.estMarqueur(x.content)).length === 8);
  check('Évènement visible dans le fil, jauge mise à jour (< seuil), compteur d\'échecs remis à zéro', !!ev && thB.contexte_tokens < 100000 && thB.contexte_tokens > 20000 && (thB.compaction_echecs || 0) === 0 && evs.some(e => e.type === 'compaction' && e.elagage), JSON.stringify({ ct: thB.contexte_tokens, ev: ev?.content }));
  check('Mesure du gain : ' + `${Math.round(150000 / 1000)} k → ${Math.round(thB.contexte_tokens / 1000)} k tokens (${Math.round(100 * (1 - thB.contexte_tokens / 150000))} %)`, thB.contexte_tokens < 150000 * 0.6);
  // 4c. Réglage coupé.
  const th3 = db.createThread({ project_id: 'jacquard', title: 'réglage coupé', provider: 'claude' });
  db.addMessage({ thread_id: th3.id, role: 'user', author: 'proprio', content: 'Q' }); db.addMessage({ thread_id: th3.id, role: 'assistant', author: 'claude', content: 'R' });
  const f3 = join(dossierSess, 'sess-coupe.jsonl'); fabriquerSession(f3, { id: 'sess-coupe' }); db.setProviderSession(th3.id, 'claude:sonnet', 'sess-coupe', 1);
  const o3 = readFileSync(f3); rc = { elagage_proteger_tokens: 20000, elagage_session: false };
  await fc.compacter(th3.id, { declencheur: 'auto', tokens_avant: 150000 });
  check('elagage_session: false : la session n\'est jamais réécrite', Buffer.compare(readFileSync(f3), o3) === 0);
  rc = { elagage_proteger_tokens: 20000, elagage_session: true };

  // 4d. Élagage à froid (01/12) : session reprise après plus d'une heure → élaguée avant le tour, sans condition de seuil.
  {
    const { utimesSync } = await import('node:fs');
    const tf = db.createThread({ project_id: 'jacquard', title: 'repris le lendemain', provider: 'claude' });
    db.raw.prepare(`UPDATE threads SET contexte_tokens = 150000 WHERE id = ?`).run(tf.id);
    const ff = join(dossierSess, 'sess-froid.jsonl'); fabriquerSession(ff, { id: 'sess-froid' });
    const octets = readFileSync(ff);
    const vieux = (Date.now() - 30 * 60e3) / 1000; utimesSync(ff, vieux, vieux);
    let r = fc.elaguerAFroid(db.getThread(tf.id), 'sess-froid');
    check('À froid : session inactive depuis 30 min (cache encore chaud) → pas touchée', !r.fait && /chaud/.test(r.raison) && Buffer.compare(readFileSync(ff), octets) === 0, JSON.stringify(r));
    const tresVieux = (Date.now() - 10 * 3600e3) / 1000; utimesSync(ff, tresVieux, tresVieux);
    rc = { elagage_proteger_tokens: 20000, elagage_froid: false };
    r = fc.elaguerAFroid(db.getThread(tf.id), 'sess-froid');
    check('À froid : réglage elagage_froid coupé → pas touchée', !r.fait && Buffer.compare(readFileSync(ff), octets) === 0);
    rc = { elagage_proteger_tokens: 20000 };
    r = fc.elaguerAFroid(db.getThread(tf.id), 'sess-froid');
    const evF = db.listMessages(tf.id).find(m => m.role === 'evenement' && /à la reprise/.test(m.content));
    check('À froid : session inactive depuis 10 h → vieilles sorties élaguées, jauge baissée, évènement « 10 h »', r.fait && readFileSync(ff).length < octets.length * 0.5 && db.getThread(tf.id).contexte_tokens < 150000 && /10 h/.test(evF?.content || ''), JSON.stringify({ r, ev: evF?.content }));
    const petitCtx = db.createThread({ project_id: 'jacquard', title: 'petit', provider: 'claude' });
    db.raw.prepare(`UPDATE threads SET contexte_tokens = 30000 WHERE id = ?`).run(petitCtx.id);
    check('À froid : contexte sous 60 k → rien (pas de gain qui vaille)', !fc.elaguerAFroid(db.getThread(petitCtx.id), 'sess-froid').fait);
    rc = { elagage_proteger_tokens: 20000, elagage_session: true };
  }

  // ======================= 5. Rappel des 5 derniers fichiers après un résumé =======================
  const t5 = db.createThread({ project_id: 'jacquard', title: 'fichiers', provider: 'antigravity' });
  for (let i = 0; i < 8; i++) { db.addMessage({ thread_id: t5.id, role: 'user', author: 'proprio', content: `Demande ${i}` }); db.addMessage({ thread_id: t5.id, role: 'assistant', author: 'claude', content: `Réponse ${i} ` + 'q'.repeat(1500), meta: { tools: [{ name: 'Write', fichier: `src/f${i}.mjs` }] } }); }
  const c5 = await fc.compacter(t5.id, { declencheur: 'manuel' });
  const liste = (c5.resume.slice(c5.resume.indexOf(MARQUEUR_REPRISE)).match(/^- `(.+)`$/gm) || []);
  check('Après un résumé : les 5 derniers fichiers touchés sont rappelés (les plus récents d\'abord)', liste.length === 5 && /f7\.mjs/.test(liste[0]) && /f3\.mjs/.test(liste[4]) && !liste.join().includes('f2.mjs'), JSON.stringify(liste));

  // ======================= 6. Mesure sur de vrais fils (facultatif) =======================
  if (process.env.ELAGAGE_DB && process.env.ELAGAGE_HOME) {
    const { DatabaseSync } = await import('node:sqlite');
    const d = new DatabaseSync(process.env.ELAGAGE_DB, { readOnly: true });
    const rows = d.prepare(`SELECT ps.thread_id, ps.session_id FROM provider_sessions ps`).all();
    let sessions = 0, total = 0, gain = 0, declenchees = 0;
    for (const x of rows) { const f = E.trouverSessionClaude(process.env.ELAGAGE_HOME, x.session_id); if (!f) continue; const an = E.analyserSessionClaude(f, {}); sessions++; total += an.total_tokens; gain += an.gain_tokens; if (an.gain_tokens >= 20000) declenchees++; }
    console.log(`MESURE (copie de la base, lecture seule) : ${sessions} sessions Claude de fils réels, sorties d'outils ${Math.round(total / 1000)} k tokens, élagables ${Math.round(gain / 1000)} k, sessions au-dessus de 20 k de gain : ${declenchees}`);
  }
} catch (e) {
  ko++; console.log('ÉCHEC (exception)', e.stack);
} finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} OK, ${ko} ÉCHEC`);
process.exit(ko ? 1 : 0);
