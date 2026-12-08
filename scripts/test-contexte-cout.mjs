// Tests A7 (contexte) et A11 (coût) — sans aucun appel payant ni d'abonnement : modules testés directement, puis une
// copie isolée de Jacquard (dossier temporaire, autre port, faux modèle local) pour les parcours complets.
// Usage : node --no-warnings scripts/test-contexte-cout.mjs
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, readFileSync, rmSync, symlinkSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import http from 'node:http';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-ctxcout-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'unit'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });

// ======================= 1. Modules (sans serveur) =======================
const { creerCompteur, depuisModelUsage, deltaParModele, repartirCout, sommer, tokensComptes } = await imp('comptage.mjs');
const { openDb } = await imp('db.mjs');
const { notePlanEvent, lireQuotas } = await imp('quota.mjs');
const { createBudgets } = await imp('budgets.mjs');
const { createFilContexte, ficheDepuisTexte, MARQUEUR_FICHE, fenetreModele, ciblesCompaction, fenetreDepuisUsage } = await imp('fil-contexte.mjs');
// Fenêtre (29/11) : la vraie valeur vient du fournisseur (contextWindow de modelUsage) ; la table n'est qu'un secours prudent.
const muHaiku = { 'claude-haiku-5-5': { inputTokens: 2, contextWindow: 1000000, maxOutputTokens: 128000 } };
check('Fenêtre lue dans modelUsage (Haiku : contextWindow = 1 M, pas 200 k codé en dur)', fenetreDepuisUsage({ model_usage_session: muHaiku, modele_exact: 'claude-haiku-5-5' }) === 1000000 && fenetreDepuisUsage({ model_usage_session: JSON.stringify(muHaiku) }) === 1000000 && fenetreDepuisUsage({ input_tokens: 5 }) === null);
check('Fenêtre de secours : 1 M Gemini, 200 k Claude (prudent tant que non mesuré), 128 k local', fenetreModele('agy-cli', 'gemini-4-argon') === 1000000 && fenetreModele('claude-cli', 'haiku') === 200000 && fenetreModele('openai-local', 'qwen') === 128000);
{
  const R0 = { compaction_tokens: 80000, passation_tokens: 160000 };
  const c1m = ciblesCompaction({ provider: 'claude-cli', model: 'haiku', regles: R0, fenetre: 1000000 });
  const c200 = ciblesCompaction({ provider: 'claude-cli', model: 'sonnet', regles: R0, fenetre: 200000 });
  const cAgy = ciblesCompaction({ provider: 'agy-cli', model: 'gemini-4-argon', regles: R0 });
  const cLoc = ciblesCompaction({ provider: 'openai-local', model: 'faux', regles: R0 });
  const cPct = ciblesCompaction({ provider: 'claude-cli', regles: { compaction_pct: 85 }, fenetre: 1000000 });
  check('Seuil = 70 % de la fenêtre réelle : 700 k sur 1 M (pas 80 k), passation à 90 %', c1m.seuil === 700000 && c1m.passation === 900000 && c1m.source === 'fournisseur', JSON.stringify(c1m));
  check('Seuil = 70 % sur 200 k : 140 k', c200.seuil === 140000 && c200.passation === 180000, JSON.stringify(c200));
  check('Gemini (fenêtre 1 M) : 700 k', cAgy.seuil === 700000, JSON.stringify(cAgy));
  check('compaction_pct réglable (85 → 850 k)', cPct.seuil === 850000, JSON.stringify(cPct));
  check('Cible après compaction ≈ 80 k sur 1 M (résumé + mémoire + tours récents, en tokens)', c1m.cibleApresTokens === 80000 && c1m.budgetResumeTokens + c1m.budgetMemoireTokens + c1m.budgetRecentsTokens === 80000, JSON.stringify(c1m));
  check('Modèle local (fenêtre inconnue) : compaction_tokens reste un plafond (80 k)', !cLoc.grand && cLoc.seuil === 80000, JSON.stringify(cLoc));
  check('Socle lourd : le seuil laisse toujours de la conversation au-dessus du socle', ciblesCompaction({ provider: 'openai-local', regles: R0, socle: 75000 }).seuil >= 95000);
}
const { createContexte } = await imp('contexte.mjs');
const { createArchive } = await imp('archive.mjs');
const { createRunner } = await imp('runner.mjs');
const YAML = (await import(pathToFileURL(join(ROOT, '..', '..', 'node_modules', 'yaml', 'dist', 'index.js')).href).catch(() => import('yaml'))).default;

// --- Comptage d'un vrai flux Claude Code (enregistré le 25/11 : 2 résultats, 1 sous-agent) ---
const flux = readFileSync(join(ROOT, 'scripts', 'fixtures', 'claude-flux-sous-agent.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
const cpt = creerCompteur();
const finis = []; for (const ev of flux) { const a = cpt.ingerer(ev); if (a) finis.push({ ...a }); }
const princ = cpt.appels.filter(a => a.agent === 'principal'), sous = cpt.appels.filter(a => a.agent === 'sous-agent');
check('appels_api : une ligne par appel d\'API (3 principaux + 1 sous-agent)', princ.length === 3 && sous.length === 1, JSON.stringify(cpt.appels.map(a => [a.agent, a.sortie])));
check('Sortie FINALE lue sur message_delta (118, 228, 18), pas le premier delta (16, 5, 5)', princ.map(a => a.sortie).join() === '118,228,18', princ.map(a => a.sortie).join());
check('Sous-agent rattaché à son appel parent (parent_tool_use_id)', !!sous[0]?.parent_tool_use_id);
check('Cache lu et cache écrit séparés des tokens neufs', princ[1].neufs === 2 && princ[1].cache_lu === 7918 && princ[1].cache_ecrit === 481, JSON.stringify(princ[1]));
check('Taille du contexte = entrée du dernier appel (4 + 8 399 + 722)', cpt.contexte() === 9125, cpt.contexte());
check('Appel principal signalé en direct à la fin de chaque appel', finis.length === 3);
const res = flux.filter(e => e.type === 'result');
const d1 = deltaParModele(null, depuisModelUsage(res[0].modelUsage)), d2 = deltaParModele(depuisModelUsage(res[0].modelUsage), depuisModelUsage(res[1].modelUsage));
const t2 = sommer(d2);
check('Delta de session (cumul modelUsage) : 2e tour = 4 neufs, 8 399 lus, 722 écrits, 18 en sortie', t2.neufs === 4 && t2.cache_lu === 8399 && t2.cache_ecrit === 722 && t2.sortie === 18, JSON.stringify(t2));
check('Delta du coût : 2e tour = 0,000238 $ (et non le cumul 0,0021 $)', Math.abs(t2.cout_usd - (0.002095215 - 0.001857425)) < 1e-6, t2.cout_usd);
check('Le 1er tour compte le sous-agent (modelUsage) : 4 519 écrits de plus que le flux principal', sommer(d1).cache_ecrit === 9531, sommer(d1).cache_ecrit);
const rep = repartirCout(cpt.appels.slice(0, 3).map(a => ({ ...a })), d1);
check('Coût réparti par appel : la somme égale le coût exact du tour', Math.abs(rep.reduce((s, a) => s + a.cout_usd, 0) - d1['claude-haiku-5-5'].cout_usd) < 1e-5, rep.map(a => a.cout_usd));
check('Tokens comptés pour un budget = neufs + cache écrit + sortie (cache relu exclu)', tokensComptes({ neufs: 10, cache_lu: 1e6, cache_ecrit: 5, sortie: 3 }) === 18);

// --- Base : runs (delta, une ligne par appel, lien parent) ---
const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'u.db'));
const th = db.createThread({ project_id: 'jacquard', title: 't' });
const run1 = db.addRun({ thread_id: th.id, project_id: 'jacquard', kind: 'chat', provider: 'claude', session_id: 'S1', cost_equiv_usd: res[0].total_cost_usd, model_usage_session: res[0].modelUsage, appels: cpt.appels.slice(0, 3), input_tokens: 1, output_tokens: 1 });
const run2 = db.addRun({ thread_id: th.id, project_id: 'jacquard', kind: 'chat', provider: 'claude', session_id: 'S1', cost_equiv_usd: res[1].total_cost_usd, model_usage_session: res[1].modelUsage, appels: cpt.appels.slice(3), parent_thread_id: 'PARENT' });
const r2 = db.raw.prepare('SELECT * FROM runs WHERE id = ?').get(run2);
check('runs.cost_equiv_usd = coût du TOUR (delta), pas le cumul de session', Math.abs(r2.cost_equiv_usd - 0.00023779) < 1e-6 && r2.cout_session === res[1].total_cost_usd, JSON.stringify(r2));
check('runs : quatre catégories exactes du tour', r2.neufs === 4 && r2.cache_tokens === 8399 && r2.cache_ecrit === 722 && r2.output_tokens === 18, JSON.stringify(r2));
const lignes = db.raw.prepare('SELECT * FROM appels_api WHERE run_id IN (?, ?) ORDER BY id').all(run1, run2);
check('appels_api : une ligne par appel avec fil, agent et coût', lignes.length === 4 && lignes.every(l => l.thread_id === th.id && l.agent && l.cout_usd != null) && lignes.some(l => l.agent === 'sous-agent'), JSON.stringify(lignes.map(l => [l.agent, l.cout_usd])));
check('appels_api : lien vers le fil parent', lignes.filter(l => l.run_id === run2).every(l => l.parent_thread_id === 'PARENT'));
const somme = db.raw.prepare('SELECT SUM(cost_equiv_usd) s FROM runs WHERE session_id = ?').get('S1').s;
check('Somme des tours = coût réel de la session (plus de 318 $ pour 48 $)', Math.abs(somme - res[1].total_cost_usd) < 1e-6, somme);

// --- Fenêtre mémorisée, mémoire du fil, vue et estimation (29/11) ---
{
  const projDir = join(process.env.JACQUARD_TEST_DIR, 'projmem');
  const fc = createFilContexte({ db, getRegles: () => ({ moteur: { compaction_tokens: 80000 } }), resolveChain: () => [], contexte: { projectDir: () => projDir }, emit: () => {}, logActivity: () => {} });
  db.addRun({ thread_id: th.id, project_id: 'jacquard', kind: 'chat', provider: 'claude', model: 'haiku', modele_exact: 'claude-haiku-5-5', session_id: 'S-HAIKU', model_usage_session: muHaiku, input_tokens: 1, output_tokens: 1 });
  check('Fenêtre relue en base pour un modèle déjà vu (Haiku : 1 M) → seuil 700 k', fc.fenetre('claude', 'haiku') === 1000000 && fc.ciblesFil({ provider: 'claude', model: 'haiku' }).seuil === 700000, JSON.stringify(fc.ciblesFil({ provider: 'claude', model: 'haiku' })));
  check('Modèle jamais mesuré : fenêtre de secours (Claude 200 k → 140 k)', fc.ciblesFil({ provider: 'claude', model: 'inconnu' }).seuil === 140000);
  fc.noterFenetre({ id: 'claude', type: 'claude-cli' }, 'inconnu', { model_usage_session: { 'claude-x': { contextWindow: 1000000 } }, modele_exact: 'claude-x' });
  check('Fenêtre notée à la fin d\'un tour puis utilisée', fc.ciblesFil({ provider: 'claude', model: 'inconnu' }).seuil === 700000);

  const tm = db.createThread({ project_id: 'jacquard', title: 'mem' });
  const ajout = (role, author, content) => db.addMessage({ thread_id: tm.id, role, author, content });
  ajout('user', 'proprio', 'Premier message ' + 'x'.repeat(6000) + ' FIN-M1');
  ajout('assistant', 'claude', '- R16 : en cours\n- P4 : bloqué par le garde\nOn a décidé de garder le seuil à 70 %.\n- point banal fait');
  ajout('user', 'proprio', 'Deuxième demande de l’utilisateur');
  ajout('assistant', 'claude', '- R16 : fait (commit abc123)');
  const msgsM = db.listMessages(tm.id);
  const mem = fc.sauvegarderMemoireFil(tm, msgsM, [], { budgetTokens: 20000 });
  const ri = mem.reinjection;
  check('Mémoire : fichier sur disque à chemin absolu', mem.fichier && isAbsolute(mem.fichier) && existsSync(mem.fichier) && ri.includes(mem.fichier), mem.fichier);
  check('Mémoire : messages de l’utilisateur réinjectés EN ENTIER', ri.includes('FIN-M1') && ri.includes('Deuxième demande de l’utilisateur'));
  check('Mémoire : points dédoublonnés par identifiant, dernier statut gardé et daté', (ri.match(/R16 :/g) || []).length === 1 && /R16 : fait \(commit abc123\).*au \d\d\/\d\d/.test(ri) && /P4 : bloqué/.test(ri), ri);
  check('Mémoire : « décidé » reconnu (drapeau u), puce banale ignorée', /décidé de garder le seuil/.test(ri) && !/point banal/.test(ri), ri);
  const memCourt = fc.sauvegarderMemoireFil(tm, msgsM, [], { budgetTokens: 300 });
  check('Mémoire : au-delà du budget, on retire les plus anciennes entrées d\'abord', !memCourt.reinjection.includes('FIN-M1') && memCourt.reinjection.includes('Deuxième demande de l’utilisateur') && /retirée/.test(memCourt.reinjection), memCourt.reinjection);
  const memInc = fc.sauvegarderMemoireFil({ ...tm, id: tm.id + '-inc', incognito: 1 }, msgsM, []);
  check('Mémoire : rien écrit sur disque pour un fil incognito', memInc.fichier === null && !existsSync(join(projDir, 'donnees', `memoire-fil-${tm.id}-inc.md`)));
  const long = { type: 'message', m: { id: 1, role: 'user', author: 'proprio', content: 'a'.repeat(30000) + 'FIN-LONG' } };
  check('Vue d\'une session neuve : message récent gardé en entier (plus de coupe à 20 000 caractères)', fc.texteVue([long], { budgetTokens: 60000 }).includes('FIN-LONG'));
  const est = fc.estimerContexte(tm.id, { systemPrompt: 'y'.repeat(3500), sortie: 'z'.repeat(350) });
  check('Contexte estimé (fournisseur à cumul) : consignes + fil + sortie, ordre de grandeur du texte', est > 2500 && est < 10000, est);
}

// --- Quotas ---
// Le flux enregistré date du 25/11 : sa réinitialisation (28/11) est passée, et une fenêtre échue retombe à 0 %
// (appliquerReset). On la repousse d'une semaine pour tester la lecture, pas l'échéance.
const rl = structuredClone(flux.find(e => e.type === 'rate_limit_event'));
{ const futur = Math.floor(Date.now() / 1000) + 7 * 86400; rl.rate_limit_info.resetsAt = futur; for (const w of Object.values(rl.rate_limit_info.unifiedWindows || {})) w.resetsAt = futur; }
notePlanEvent('claude', rl);
let q = await lireQuotas({ db, fournisseurs: [{ id: 'claude', type: 'claude-cli' }], abonnements: { claude: { plan: 'ultra', fenetres: ['five_hour', 'seven_day'] } } });
const w = q[0].fenetres.find(f => f.id === 'seven_day');
check('Quota Claude lu dans le flux (rate_limit_event) : semaine 33 %, réinitialisation connue', w?.usedPct === 33 && !!w.resetsAt, JSON.stringify(q[0]));
notePlanEvent('codex', { rate_limits: { primary: { used_percent: 42, window_minutes: 300, resets_in_seconds: 3600 }, secondary: { used_percent: 91.5, window_minutes: 10080, resets_in_seconds: 86400 } } });
q = await lireQuotas({ db, fournisseurs: [{ id: 'codex', type: 'codex-cli' }], abonnements: { codex: { plan: 'plus' } } });
check('Quota Codex lu dans les événements de codex exec : 5 h 42 %, semaine 91,5 %', q[0].fenetres.length === 2 && q[0].fenetres[0].usedPct === 42 && q[0].fenetres[1].usedPct === 91.5 && q[0].fenetres[1].nom === 'Semaine', JSON.stringify(q[0]));

// --- Routeur : abonnement presque épuisé évité ---
{
  const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
  regles.roles.chat = ['claude:opus', 'claude:sonnet', 'lmstudio:local'];
  const prov = { claude: { id: 'claude', nom: 'Claude', type: 'claude-cli', modele_defaut: 'opus', status: async () => ({ ok: true }) }, lmstudio: { id: 'lmstudio', nom: 'LM Studio', type: 'openai-local', local: true, status: async () => ({ ok: true }) } };
  const contexte = createContexte({ root: ROOT, projetsDir: join(process.env.JACQUARD_TEST_DIR, 'projets'), db, getRegles: () => regles });
  const runner = createRunner({ db, archive: createArchive({ localDir: join(process.env.JACQUARD_TEST_DIR, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ list: Object.values(prov), byId: prov }), root: ROOT, token: 'x', port: 1 });
  const ordre = () => runner.resolveChain('auto', { role: 'chat', project: db.getProject('jacquard') }).map(c => `${c.provider.id}:${c.model}`).join(' ');
  check('Routeur : sans quota connu, ordre du classement', ordre() === 'claude:opus claude:sonnet lmstudio:local', ordre());
  const futur = new Date(Date.now() + 3600e3).toISOString();
  runner.majQuotas([{ provider: 'claude', fenetres: [{ id: 'five_hour', nom: '5 heures', usedPct: 93, resetsAt: futur }] }]);
  check('Routeur : Claude à 93 % (5 h) passe après le modèle local', ordre() === 'lmstudio:local claude:opus claude:sonnet', ordre());
  runner.majQuotas([{ provider: 'claude', fenetres: [{ id: 'seven_day', usedPct: 100, resetsAt: futur }] }]);
  check('Routeur : Claude épuisé (100 %) retiré de la chaîne', ordre() === 'lmstudio:local', ordre());
  runner.majQuotas([{ provider: 'claude', fenetres: [{ id: 'seven_day_opus', nom: 'Semaine, Opus', usedPct: 96, resetsAt: futur }] }]);
  check('Routeur : jauge propre à Opus → seul Opus est repoussé', ordre() === 'claude:sonnet lmstudio:local claude:opus', ordre());
  runner.majQuotas([{ provider: 'claude', fenetres: [{ id: 'five_hour', usedPct: 99, resetsAt: new Date(Date.now() - 60e3).toISOString() }] }]);
  check('Routeur : fenêtre déjà remise à zéro ignorée', ordre() === 'claude:opus claude:sonnet lmstudio:local', ordre());
  check('Routeur : un choix explicite de l’utilisateur n\'est jamais modifié', runner.resolveChain('claude:opus', { role: 'chat', project: db.getProject('jacquard') }).length === 1);
  // Quota RÉELLEMENT épuisé (limite atteinte renvoyée par le CLI) : arrêt propre avec explication, ou bascule en Auto.
  runner.majQuotas([{ provider: 'claude', fenetres: [{ id: 'seven_day', nom: 'Semaine, tous modèles', usedPct: 100, resetsAt: futur }] }]);
  let refusQ = null; try { runner.resolveChain('claude:opus', { role: 'chat', project: db.getProject('jacquard') }); } catch (e) { refusQ = e.message; }
  check('Quota épuisé + choix explicite : refus clair, rien n’est envoyé (remise à zéro indiquée)', /Quota Claude épuisé/.test(refusQ || '') && /Auto bascule/.test(refusQ || ''), refusQ);
  check('Quota épuisé + Auto : bascule sur un autre abonnement ou modèle', ordre() === 'lmstudio:local', ordre());
  runner.majQuotas([]);
}

// --- Budgets : enfant borné par le parent, dépense remontée ---
{
  const regles = { moteur: { budgets: { fil: { tokens: 1000 }, sous_fil: { tokens: 5000 }, tache: { tokens: 800 } } } };
  const B = createBudgets({ db, getRegles: () => regles });
  const A = db.createThread({ project_id: 'jacquard', title: 'A' });
  db.raw.prepare('UPDATE threads SET budget_tokens = 300 WHERE id = ?').run(A.id);
  db.addRun({ thread_id: A.id, project_id: 'jacquard', kind: 'chat', provider: 'x', input_tokens: 150, output_tokens: 50 });
  const lim = B.limiteEnfant(A.id, { type: 'sous_fil', tokens: 5000 });
  check('Sous-agent : sa limite ne dépasse jamais ce qu\'il reste au parent (5 000 demandés → 100)', lim.tokens === 100, JSON.stringify(lim));
  const C = db.createThread({ project_id: 'jacquard', title: 'C' });
  db.raw.prepare('UPDATE threads SET parent_thread_id = ?, budget_tokens = ? WHERE id = ?').run(A.id, 5000, C.id);
  db.addRun({ thread_id: C.id, project_id: 'jacquard', kind: 'chat', provider: 'x', input_tokens: 60, output_tokens: 20 });
  const eC = B.etatFil(C.id), eA = B.etatFil(A.id);
  check('Sous-agent : même avec une limite propre plus grande, il reste borné par le parent (reste 20)', eC.restant.tokens === 20 && eC.borne_par === A.id, JSON.stringify(eC.restant));
  check('Parent : sa dépense compte celle de ses enfants (200 + 80)', eA.depense.tokens === 280, JSON.stringify(eA.depense));
  db.addRun({ thread_id: C.id, project_id: 'jacquard', kind: 'chat', provider: 'x', input_tokens: 30, output_tokens: 0 });
  check('Dépassement de l\'enfant : allocation dépassée chez le parent et l\'enfant (info ; « epuise » = filet 10×, 07/12)', B.etatFil(C.id).allocation_depassee && B.etatFil(A.id).allocation_depassee && !B.etatFil(A.id).epuise);
  const tk = db.createTask({ project_id: 'jacquard', titre: 't', consigne: 'c' });
  db.raw.prepare('UPDATE tasks SET parent_thread_id = ? WHERE id = ?').run(A.id, tk.id);
  check('Tâche créée par un fil à l\'allocation dépassée : dépassée aussi (info)', B.etatTache(tk.id).allocation_depassee);
  B.relever(A.id, { tokens: 1000 });
  check('« Continuer avec +X » relève la limite (300 → 1 300) et libère parent et enfant', !B.etatFil(A.id).epuise && !B.etatFil(C.id).epuise && B.etatFil(A.id).limite.tokens === 1300, JSON.stringify(B.etatFil(A.id).limite));
}
// --- Non-régression 26/11 : anciens coûts cumulés (avant la migration, sans « neufs ») ignorés par les budgets ---
{
  const B = createBudgets({ db, getRegles: () => ({ moteur: { budgets: { coordinateur: { usd: 10, periode: 'jour' }, fil: { usd: 5 } } } }) });
  const P = db.createThread({ project_id: 'jacquard', title: 'Jacquard', kind: 'coordinateur' });
  db.raw.prepare(`INSERT INTO runs(thread_id, project_id, kind, provider, model, input_tokens, output_tokens, cost_equiv_usd, started_at, ok) VALUES (?, 'jacquard', 'chat', 'claude', 'opus', 900000, 5000, 318.5, ?, 1)`).run(P.id, new Date(Date.now() - 3600e3).toISOString());
  const e1 = B.etatFil(P.id);
  check('Budget : un ancien tour au coût cumulé faux (318 $, sans « neufs ») ne bloque pas le fil', !e1.epuise && e1.depense.usd === 0, JSON.stringify(e1.depense));
  db.addRun({ thread_id: P.id, project_id: 'jacquard', kind: 'chat', provider: 'claude', input_tokens: 1000, output_tokens: 50, cost_equiv_usd: 0.02 });
  const e2 = B.etatFil(P.id);
  check('Budget : les nouveaux tours (fiables) restent comptés', e2.depense.usd === 0.02 && e2.depense.tours === 1, JSON.stringify(e2.depense));
}
// --- Fiche de passation ---
check('Fiche de passation extraite de la fin de la réponse de l\'agent', ficheDepuisTexte(`blabla\n\n${MARQUEUR_FICHE}\n### Objectif\nFinir les 40 fichiers\n### État\n12 faits`)?.startsWith(MARQUEUR_FICHE));
check('Pas de fiche → null (Jacquard la rédige alors à partir du fil)', ficheDepuisTexte('rien') === null);
db.raw.close?.();

// ======================= 2. Copie isolée de Jacquard + faux modèle =======================
const PORT = 7841, MOCK = 7842, JETON = 'jeton-de-test-' + Date.now();
const recus = [];
const derniereConv = av => recus.slice(av).filter(r => !/Tu condenses|Tu tiens à jour le CONTEXTE|FICHE DE PASSATION/.test(String(r.messages?.[0]?.content))).at(-1);
const mock = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'faux-modele' }] })); }
  const j = JSON.parse(body || '{}'); recus.push(j);
  const sys = String(j.messages?.[0]?.content || '');
  const users = (j.messages || []).filter(m => m.role === 'user');
  const dernier = String(users.at(-1)?.content || '');
  const apresOutil = (j.messages || []).at(-1)?.role === 'tool';
  let texte = 'pong', prompt = 100;
  if (/Tu tiens à jour le CONTEXTE/.test(sys)) { texte = '### État actuel\nFICHE-PROJET-OK, guide en cours\n### Décisions\n- chapitre 3 en tableau\n### Points ouverts / prochaines étapes\n- section 4.2\n### Environnement (système, machine, chemins, commandes utiles)\n- Windows, npm test'; prompt = 2000; }
  else if (/Tu condenses une conversation|FICHE DE PASSATION/.test(sys)) { texte = /FICHE DE PASSATION/.test(sys) ? '## Fiche de passation\n### Objectif\nTester\n### État\nFICHE-OK code ZETA-7781' : '## Demandes de l’utilisateur\n- RESUME-OK code ZETA-7781'; prompt = 3000; }
  else {
    if (/LONG/.test(dernier)) texte = 'Réponse détaillée. '.repeat(60);
    const g = /GROS:(\d+)/.exec(dernier); if (g) prompt = Number(g[1]);
    const d = /DEUX:(\d+)/.exec(dernier);
    if (d) { prompt = Number(d[1]); if (!apresOutil && j.tools) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'lister_fichiers', arguments: '{}' } }] } }], usage: { prompt_tokens: prompt, completion_tokens: 3 } })); } }
  }
  if (j.stream) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: texte } }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: prompt, completion_tokens: 2 } })}\n\ndata: [DONE]\n\n`); return res.end(); }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: texte } }], usage: { prompt_tokens: prompt, completion_tokens: 2 } }));
});
await new Promise(r => mock.listen(MOCK, '127.0.0.1', r));

// Copie du code (le dossier de travail n'est jamais touché), réglages de test : faux modèle seulement.
const app = join(tmp, 'app'), data = join(tmp, 'data');
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(ROOT, d), join(app, d), { recursive: true });
cpSync(join(ROOT, 'package.json'), join(app, 'package.json'));
const nm = [join(ROOT, 'node_modules'), join(ROOT, '..', '..', 'node_modules'), join(ROOT, '..', '..', '..', 'node_modules')].find(existsSync);
symlinkSync(nm, join(app, 'node_modules'), 'junction');
// prompt: complet : le faux modèle passe par LM Studio, qui reçoit depuis le 30/11 un prompt COURT (runner.promptCourt :
// sans bloc <consommation>, mémoire réduite) ; ce test vérifie le prompt complet des modèles d'abonnement.
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: { dossier_central: null, archive_nas: null, profil: [] }, fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele', prompt: 'complet' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
{
  const R = YAML.parse(readFileSync(join(app, 'config', 'regles.yaml'), 'utf8'));
  for (const k of Object.keys(R.roles)) R.roles[k] = ['lmstudio:faux-modele'];
  R.contexte_projet = { actif: true, attente_s: 1, intervalle_min: 0 };
  // Le scénario vérifie le MÉCANISME de compaction avec un seuil de 80 k (70 k dessous, 90 k dessus) ; la valeur en
  // service (moteur.compaction_tokens de regles.yaml, 140 k depuis b5e191b) peut changer sans casser ce test.
  R.moteur = { ...(R.moteur || {}), compaction_tokens: 80000 };
  writeFileSync(join(app, 'config', 'regles.yaml'), YAML.stringify(R));
}
const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON }; delete env.ANTHROPIC_API_KEY; delete env.OPENAI_API_KEY;
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, stdio: ['ignore', 'pipe', 'pipe'], cwd: app });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
const B = `http://127.0.0.1:${PORT}`;
let cookie = '';
const f = async (p, { method = 'GET', body, jeton = false } = {}) => {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}), ...(jeton ? { 'x-jacquard-token': JETON } : {}) }, body: body && JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return Object.assign(await r.json().catch(() => ({})), { _status: r.status });
};
const fil = id => f(`/api/threads/${id}`);
const attendre = async (tid, n) => { let d; for (let i = 0; i < 120; i++) { d = await fil(tid); if (!d.occupe && (d.messages || []).filter(m => m.role === 'assistant').length >= n) return d; await sleep(250); } return d; };
const envoyer = async (tid, text, n) => { const r = await f(`/api/threads/${tid}/messages`, { method: 'POST', body: { text } }); if (n) await attendre(tid, n); return r; };
const Dbase = async () => { const { DatabaseSync } = await import('node:sqlite'); return new DatabaseSync(join(data, 'jacquard.db'), { readOnly: true }); };
const requete = (sql, ...a) => Dbase().then(d => { const r = d.prepare(sql).all(...a); d.close(); return r; });

try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Test contexte', rediger: false, niveau: 'edition' } })).project;
  // Titre donné : sinon le fil prend pour titre le début du 1er message (« Le code secret est ZETA-7781. GROS:70000 »),
  // que la fiche du projet cite dans ses sources (CONTEXTE.md, bloc de session) → faux positif ci-dessous quand la fiche
  // est mise à jour avant le tour 4 (cause du test rouge depuis 82338d6, établie le 27/11).
  const t = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await f(`/api/threads/${t.id}`, { method: 'PATCH', body: { title: 'Fil de test compaction' } });

  // --- Compaction au bon seuil (entrée du DERNIER appel, 80 k par défaut) ---
  await envoyer(t.id, 'Le code secret est ZETA-7781. GROS:70000', 1);
  check('Compaction : rien sous le seuil (70 k < 80 k)', (await requete('SELECT * FROM compactions WHERE thread_id = ?', t.id)).length === 0);
  await envoyer(t.id, 'DEUX:50000', 2);
  const c1 = await requete('SELECT contexte_tokens FROM threads WHERE id = ?', t.id);
  check('Compaction : deux appels de 50 k dans un tour (somme 100 k) ne déclenchent rien — ancien bug corrigé', (await requete('SELECT * FROM compactions WHERE thread_id = ?', t.id)).length === 0, JSON.stringify(c1));
  check('Jauge : taille du contexte = entrée du dernier appel (50 k)', c1[0]?.contexte_tokens === 50000, JSON.stringify(c1));
  await envoyer(t.id, 'GROS:90000', 3);
  let comps = []; for (let i = 0; i < 40 && !comps.length; i++) { await sleep(250); comps = await requete('SELECT * FROM compactions WHERE thread_id = ?', t.id); }
  check('Compaction automatique au-dessus du seuil (90 k)', comps.length === 1 && comps[0].declencheur === 'auto' && comps[0].tokens_avant === 90000, JSON.stringify(comps));
  check('Résumé glissant stocké en base (pas d\'oubli)', /RESUME-OK/.test(comps[0]?.resume || ''));
  const d3 = await fil(t.id);
  const ev = d3.messages.find(m => m.role === 'evenement');
  check('Compaction visible dans le fil (« Contexte résumé ici », résumé consultable)', ev && /Contexte résumé ici/.test(ev.content) && /RESUME-OK/.test(JSON.parse(ev.meta).compaction.resume), ev?.content);
  check('Jauge estimée après compaction (bien plus petite que 90 k)', d3.contexte.tokens < 40000 && d3.contexte.seuil === 80000, JSON.stringify(d3.contexte));
  const avant = recus.length;
  await envoyer(t.id, 'Quel est le code ?', 4);
  // La requête du tour 4 elle-même (son dernier message COMMENCE par la question) : une requête de fond (fiche du
  // projet, qui recopie les derniers messages, dont GROS:70000) pouvait arriver avant et être prise à sa place.
  const req = recus.slice(avant).find(r => r.messages?.at(-1)?.role === 'user' && /^Quel est le code \?/.test(String(r.messages.at(-1).content || ''))) || recus.slice(avant).find(r => !/Tu condenses|Tu tiens à jour le CONTEXTE/.test(String(r.messages?.[0]?.content)));
  const tout = JSON.stringify(req?.messages || []);
  check('Après compaction : la nouvelle requête part du résumé (le résumé est dans le contexte)', /RESUME-OK code ZETA-7781/.test(tout), tout.slice(0, 300));
  // 29/11 : les messages de l’utilisateur de la plage résumée sont réinjectés EN ENTIER dans la mémoire du fil (voulu : ne rien
  // perdre de ses demandes) ; ce qui ne doit plus partir, ce sont les messages bruts eux-mêmes (entrées de l'historique).
  const brut = r => (req?.messages || []).some(x => r.test(String(x.content || '')) && x.role !== 'system');
  check('Après compaction : les anciens messages résumés ne sont plus envoyés comme messages', !brut(/^Le code secret est ZETA-7781/) && !brut(/^DEUX:50000/), tout.slice(0, 400));
  check('Après compaction : la mémoire du fil réinjectée garde les demandes de l’utilisateur en entier', /Messages de l’utilisateur/.test(tout) && /Le code secret est ZETA-7781/.test(tout) && /DEUX:50000/.test(tout));
  check('Après compaction : le dernier tour (GROS:90000) est gardé mot pour mot comme message', brut(/^GROS:90000/));
  check('Les messages restent en base et lisibles (rien n\'est supprimé)', (await requete(`SELECT COUNT(*) n FROM messages WHERE thread_id = ? AND content LIKE '%ZETA-7781%'`, t.id))[0].n >= 1);

  // --- /compact [consigne] ---
  const rc = await envoyer(t.id, '/compact garde surtout le code');
  const cm = await requete(`SELECT * FROM compactions WHERE thread_id = ? AND declencheur = 'manuel'`, t.id);
  check('/compact : compaction manuelle avec consigne', rc.ok && cm.length === 1 && cm[0].consigne === 'garde surtout le code', JSON.stringify(rc));
  const reqResume = recus.filter(r => /Tu condenses/.test(String(r.messages?.[0]?.content))).at(-1);
  check('/compact : la consigne est donnée au modèle de résumé', /garde surtout le code/.test(JSON.stringify(reqResume?.messages || [])));
  // R16b/c/d : mémoire écrite sur disque AVANT compaction et réinjectée après ; sur un fil de plus de 6 messages, les
  // derniers tours sont gardés mot pour mot hors de la plage résumée.
  // Depuis le 01/12 (mémoire en arbre, c23da273) : MEMOIRE-RESUME.md dans le dossier du fil (à côté de son CARNET.md,
  // dossier nommé par les 8 premiers caractères de l'id), et plus donnees/memoire-fil-<id>.md mêlé aux fichiers du projet.
  const projD = join(data, 'projets', pr.id);
  const memF = (() => { try { return readdirSync(projD, { recursive: true }).map(x => join(projD, String(x))).find(f => f.endsWith('MEMOIRE-RESUME.md') && f.includes(t.id.slice(0, 8))) || ''; } catch { return ''; } })();
  check('R16c : mémoire du fil sauvegardée sur disque (MEMOIRE-RESUME.md dans le dossier du fil) avant compaction', memF && existsSync(memF) && /Demandes de l’utilisateur/.test(readFileSync(memF, 'utf8')) && /ZETA-7781/.test(readFileSync(memF, 'utf8')), memF || '(introuvable)');
  check('R16c : plus de donnees/memoire-fil-<id>.md mêlé aux fichiers du projet', !existsSync(join(projD, 'donnees', `memoire-fil-${t.id}.md`)));
  check('R16c/d : mémoire sur disque réinjectée après compaction et consigne « ne jette AUCUNE demande »', /MEMOIRE-RESUME\.md/.test(comps[0]?.resume || '') && /ne jette AUCUNE demande/.test(String(reqResume?.messages?.[0]?.content || '')));
  {
    const tLong = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
    for (let i = 1; i <= 5; i++) await envoyer(tLong.id, ` R1${i}. Demande numéro ${i} : garder DECISION-${i}`, i);
    await envoyer(tLong.id, '/compact');
    const cLong = await requete(`SELECT * FROM compactions WHERE thread_id = ? ORDER BY id DESC LIMIT 1`, tLong.id);
    const avL = recus.length;
    await envoyer(tLong.id, 'Suite du travail', 6);
    const rqL = JSON.stringify(derniereConv(avL)?.messages || []);
    check('R16b : sur un fil > 6 messages, les derniers tours restent mot pour mot après la compaction', /DECISION-5/.test(rqL) && cLong[0]?.a_message < (await fil(tLong.id)).messages.filter(m => m.role === 'assistant').at(-2).id, JSON.stringify({ a: cLong[0]?.a_message }));
  }

  // --- Rewind : revenir à un message, la suite est archivée (pas supprimée), annulable ---
  const t2 = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await envoyer(t2.id, 'MESSAGE-A', 1); await envoyer(t2.id, 'MESSAGE-B', 2); await envoyer(t2.id, 'MESSAGE-C', 3);
  let m2 = (await fil(t2.id)).messages;
  const repA = m2.filter(m => m.role === 'assistant')[0];
  const rw = await f(`/api/messages/${repA.id}/rewind`, { method: 'POST', body: {} });
  m2 = (await fil(t2.id)).messages;
  check('Rewind : la suite est masquée (4 messages), pas supprimée', rw.ok && rw.masques === 4 && m2.filter(m => m.masque).length === 4, JSON.stringify(rw));
  check('Rewind : visible dans le fil (« Retour au message »)', m2.some(m => m.role === 'evenement' && /Retour au message/.test(m.content)));
  const av = recus.length;
  await envoyer(t2.id, 'MESSAGE-D', 2);
  const rq = JSON.stringify(derniereConv(av)?.messages || []);
  check('Rewind : la requête suivante ne contient plus la suite masquée', /MESSAGE-A/.test(rq) && !/MESSAGE-B/.test(rq) && !/MESSAGE-C/.test(rq), rq.slice(0, 400));
  const an = await f(`/api/threads/${t2.id}/rewind/${rw.retour}/annuler`, { method: 'POST', body: {} });
  m2 = (await fil(t2.id)).messages;
  check('Rewind annulé : messages rétablis', an.ok && an.retablis === 4 && m2.filter(m => m.masque).length === 0, JSON.stringify(an));
  const rw2 = await envoyer(t2.id, '/rewind');
  check('/rewind sans numéro : défait le dernier échange', rw2.ok && rw2.masques >= 2, JSON.stringify(rw2));

  // --- Résumer jusqu'ici / à partir d'ici ---
  const t3 = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  for (const [i, x] of ['UN', 'DEUX-X', 'TROIS', 'QUATRE'].entries()) await envoyer(t3.id, x, i + 1);
  const m3 = (await fil(t3.id)).messages.filter(m => m.role !== 'evenement');
  const pivot = m3[3]; // 2e réponse
  const ra = await f(`/api/messages/${pivot.id}/resumer`, { method: 'POST', body: { sens: 'avant' } });
  const rb = await f(`/api/messages/${m3[6].id}/resumer`, { method: 'POST', body: { sens: 'apres' } });
  const cs = await requete(`SELECT declencheur, de_message, a_message FROM compactions WHERE thread_id = ? ORDER BY id`, t3.id);
  check('Résumer jusqu\'ici : plage du début au message choisi', ra.ok && cs[0]?.declencheur === 'avant' && cs[0].de_message === m3[0].id && cs[0].a_message === pivot.id, JSON.stringify(cs));
  check('Résumer à partir d\'ici : plage du message choisi à la fin', rb.ok && cs[1]?.declencheur === 'apres' && cs[1].de_message === m3[6].id && cs[1].a_message === m3.at(-1).id, JSON.stringify(cs));
  const av3 = recus.length;
  await envoyer(t3.id, 'CINQ', 5);
  const rq3 = JSON.stringify(derniereConv(av3)?.messages || []);
  check('Après « résumer » : messages couverts remplacés par les résumés, les autres gardés', !/"UN"/.test(rq3) && /TROIS/.test(rq3) && (rq3.match(/RESUME-OK/g) || []).length >= 2, rq3.slice(0, 500));

  // --- Passation de relais (fiche visible, nouvelle session repart de la fiche) ---
  const rp = await envoyer(t3.id, '/passation');
  const pa = await requete(`SELECT * FROM passations WHERE thread_id = ?`, t3.id);
  const m3b = (await fil(t3.id)).messages;
  check('Passation : fiche enregistrée et visible dans le fil', rp.ok && pa.length === 1 && /FICHE-OK/.test(pa[0].fiche) && m3b.some(m => m.role === 'evenement' && /Passation de relais/.test(m.content)), JSON.stringify(rp));
  const av4 = recus.length;
  await envoyer(t3.id, 'SIX', 6);
  const rq4 = JSON.stringify(derniereConv(av4)?.messages || []);
  // Passation alignée sur la compaction (29/11) : fiche + mémoire du fil (messages de l’utilisateur en entier) + derniers tours
  // mot pour mot ; les messages couverts ne repartent plus comme messages bruts.
  const msgs4 = derniereConv(av4)?.messages || [];
  const brut4 = r => msgs4.some(x => x.role !== 'system' && r.test(String(x.content || '')));
  check('Passation : la nouvelle session repart de la fiche, sans les messages couverts', /FICHE-OK/.test(rq4) && !brut4(/^TROIS$/) && !brut4(/^QUATRE$/), rq4.slice(0, 400));
  check('Passation : mémoire du fil réinjectée et dernier tour gardé mot pour mot', /Messages de l’utilisateur/.test(rq4) && brut4(/^CINQ$/), rq4.slice(0, 600));

  // --- Pas de plafond de budget (26/11) : une allocation est une cible que l'agent voit, jamais un arrêt ---
  const t4 = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await f(`/api/threads/${t4.id}/budget`, { method: 'POST', body: { action: 'regler', tokens: 350 } });
  for (let i = 1; i <= 4; i++) await envoyer(t4.id, `tour ${i}`, i);
  const eb = await f(`/api/threads/${t4.id}/budget`);
  check('Consommation comptée (4 tours × 102 tokens = 408, au-delà de l’allocation de 350)', eb.depense.tokens === 408, JSON.stringify(eb));
  const av5 = recus.length;
  const libre = await envoyer(t4.id, 'tour 5', 5);
  const d4 = await fil(t4.id);
  const dem = (await f('/api/demandes')).filter(x => x.type === 'budget' && x.statut === 'ouverte');
  check('Aucun arrêt par budget : le message part (202), un tour a lieu, pas de « budget atteint » ni de demande', libre._status === 202 && d4.messages.filter(m => m.role === 'assistant').length === 5 && !d4.thread.etat && !d4.messages.some(m => /Budget atteint/.test(m.content)) && !dem.some(x => x.thread_id === t4.id), JSON.stringify({ s: libre._status, etat: d4.thread.etat, dem: dem.length }));
  const rq5 = String((derniereConv(av5)?.messages || []).at(-1)?.content || '');
  check('Contexte de l’agent : bloc <consommation> en FIN de message (quotas, part du fil, allocation et part utilisée)', /<consommation>[\s\S]*Ton allocation[\s\S]*350 tokens[\s\S]*utilisé 1\d\d %[\s\S]*<\/consommation>\s*$/.test(rq5) && rq5.indexOf('tour 5') < rq5.indexOf('<consommation>'), rq5.slice(-600));
  const sys5 = String((derniereConv(av5)?.messages || [])[0]?.content || '');
  check('Consignes stables (prompt système) : l’agent gère lui-même sa consommation, sans plafond', /pas un budget|not a budget|c'est toi qui gères|you manage it/.test(sys5) && !/Quotas d'abonnement utilisés/.test(sys5), sys5.slice(0, 300));

  // --- Allocation donnée par le coordinateur à un fil lancé : cible visible, non bornée, consommation remontée ---
  const t5 = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await f(`/api/threads/${t5.id}/budget`, { method: 'POST', body: { action: 'regler', tokens: 300 } });
  const lf = await f('/api/agent/lancer_fil', { method: 'POST', jeton: true, body: { _project: pr.id, _thread: t5.id, projet: pr.id, titre: 'sous-fil', consigne: 'pong ?', type: 'chat', allocation_tokens: 5000 } });
  check('lancer_fil : allocation choisie par le coordinateur (5 000 tokens), pas rabotée', lf.allocation === '5000 tokens' && (await requete('SELECT budget_tokens FROM threads WHERE id = ?', lf.fil))[0].budget_tokens === 5000, JSON.stringify(lf));
  await attendre(lf.fil, 1); await sleep(800);
  const e5 = await f(`/api/threads/${t5.id}/budget`);
  check('Parent : la consommation du sous-fil est comptée dans la sienne', e5.depense.tokens >= 102 && e5.depense.enfants >= 1, JSON.stringify(e5.depense));
  const al = await f('/api/agent/allocations', { method: 'POST', jeton: true, body: { _project: pr.id, _thread: t5.id } });
  check('allocations : le coordinateur voit allocation et consommation de chaque agent lancé', al.agents?.some(x => x.fil === lf.fil && x.allocation === '5000 tokens' && x.consomme.tokens >= 102), JSON.stringify(al).slice(0, 400));
  const aj = await f('/api/agent/ajuster_allocation', { method: 'POST', jeton: true, body: { _project: pr.id, _thread: t5.id, fil: lf.fil, allocation_tokens: 8000 } });
  check('ajuster_allocation : le coordinateur réajuste l’allocation d’un agent', aj.ok && (await requete('SELECT budget_tokens FROM threads WHERE id = ?', lf.fil))[0].budget_tokens === 8000, JSON.stringify(aj));
  await f(`/api/threads/${t5.id}/budget`, { method: 'POST', body: { action: 'regler', tokens: 50 } });
  const lf2 = await f('/api/agent/lancer_fil', { method: 'POST', jeton: true, body: { _project: pr.id, _thread: t5.id, projet: pr.id, consigne: 'encore', type: 'chat' } });
  check('Parent au-delà de son allocation : il peut encore lancer un fil (aucun 402)', lf2._status === 200 && lf2.fil, JSON.stringify(lf2).slice(0, 200));
  await attendre(lf2.fil, 1);

  // --- Messages automatiques : le coordinateur n'est réveillé que si une suite est attendue ---
  const coord = (await f(`/api/projects/${pr.id}`)).coordinateur;
  const runsCoord = async () => (await requete(`SELECT COUNT(*) n FROM runs WHERE thread_id = ?`, coord.id))[0].n;
  const n0 = await runsCoord();
  const sansSuite = await f('/api/agent/lancer_fil', { method: 'POST', jeton: true, body: { _project: pr.id, _thread: coord.id, projet: pr.id, but: 'répondre pong', contexte: 'aucun', fini_quand: 'pong écrit', consigne: 'pong ?', type: 'chat' } });
  await attendre(sansSuite.fil, 1); await sleep(1200);
  const dc = await fil(coord.id);
  check('Retour d\'un fil sans « suite » : rangé dans le fil du coordinateur, aucun tour de modèle', (await runsCoord()) === n0 && dc.messages.some(m => /a répondu/.test(m.content)), `runs ${n0} → ${await runsCoord()}`);
  const avecSuite = await f('/api/agent/lancer_fil', { method: 'POST', jeton: true, body: { _project: pr.id, _thread: coord.id, projet: pr.id, but: 'répondre pong', contexte: 'aucun', fini_quand: 'pong écrit', consigne: 'pong ?', type: 'chat', suite: 'résume pour l’utilisateur' } });
  await attendre(avecSuite.fil, 1); await attendre(coord.id, 1); await sleep(1500);
  check('Retour d\'un fil avec « suite » : le coordinateur est réveillé une fois', (await runsCoord()) === n0 + 1, `runs ${n0} → ${await runsCoord()}`);
  const ep = await f('/api/agent/ecrire', { method: 'POST', jeton: true, body: { _project: 'jacquard', _thread: null, projet: pr.id, texte: 'pour info' } });
  await sleep(800);
  check('Message d\'un projet sans attente de réponse : aucun tour du Pilote', ep.id && (await runsCoord()) === n0 + 1);

  // --- Chargement à la demande ---
  writeFileSync(join(data, 'projets', pr.id, 'memoire.md'), '# Mémoire\n' + 'x'.repeat(5000) + '\nFIN-MEMOIRE-SECRETE');
  const lm = await f('/api/agent/lire_memoire', { method: 'POST', jeton: true, body: { _project: pr.id, _thread: t.id } });
  check('lire_memoire : texte complet sur demande', /FIN-MEMOIRE-SECRETE/.test(lm.memoire || ''));
  const t6 = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  const av6 = recus.length;
  await envoyer(t6.id, 'pong', 1);
  const rq6 = derniereConv(av6);
  const sys6 = String(rq6?.messages?.[0]?.content || '');
  check('Prompt : seulement le début de la mémoire (index) + renvoi à lire_memoire', /mémoire abrégée/.test(sys6) && !/FIN-MEMOIRE-SECRETE/.test(sys6), sys6.slice(-400));
  const fp = await f('/api/agent/fiche_projet', { method: 'POST', jeton: true, body: { _project: pr.id, _thread: t.id, projet: pr.id } });
  check('fiche_projet plafonnée (~1 000 tokens)', JSON.stringify(fp).length <= 3700, JSON.stringify(fp).length);
  // Accès réels du fil (fiche Évolution ad5314a96557, 30/11) : par fiche_projet acces=true, outil déjà relu par le garde.
  const fa = await f('/api/agent/fiche_projet', { method: 'POST', jeton: true, body: { _project: pr.id, _thread: t.id, projet: pr.id, acces: true } });
  check('fiche_projet acces=true : niveau du fil, dossiers, réseau, GitHub et envois dits clairement', !!fa.niveau?.id && Array.isArray(fa.dossiers_du_projet) && /SANS réseau/.test(fa.reseau) && /aucun accès/.test(fa.github) && /accord de l’utilisateur/.test(fa.envois) && typeof fa.pc?.en_ligne === 'boolean', JSON.stringify(fa).slice(0, 400));
  const ls = await f('/api/agent/lire_skill', { method: 'POST', jeton: true, body: { _project: pr.id, _thread: t.id } });
  check('lire_skill : liste (nom + description) sans le texte', Array.isArray(ls) && ls.length > 0 && ls.every(k => k.nom && !k.texte), JSON.stringify(ls).slice(0, 200));

  // --- lire_fil par pages (un long fil ne remplit pas le contexte d'un coup) ---
  const lp1 = await f('/api/agent/lire_fil', { method: 'POST', jeton: true, body: { _project: pr.id, _thread: t.id, fil: t2.id, par_page: 5 } });
  const lp2 = await f('/api/agent/lire_fil', { method: 'POST', jeton: true, body: { _project: pr.id, _thread: t.id, fil: t2.id, par_page: 5, page: 2 } });
  check('lire_fil par pages : page 1 = les plus récents, page 2 = les précédents, total et nombre de pages', lp1.messages?.length === 5 && lp1.pages >= 2 && lp2.page === 2 && lp2.messages.at(-1).n < lp1.messages[0].n, JSON.stringify({ p1: lp1.pages, t: lp1.total }));

  // --- Contexte projet vivant (bloc automatique de CONTEXTE.md) ---
  const pc = (await f('/api/projects', { method: 'POST', body: { name: 'Projet vivant', rediger: false, niveau: 'edition' } })).project;
  const fc = join(data, 'projets', pc.id, 'CONTEXTE.md');
  writeFileSync(fc, '# Projet vivant\n\n## But\nÉcrire le guide.\n\nNOTE-MANUELLE-HORS-BLOC\n');
  const tc = await f('/api/threads', { method: 'POST', body: { project_id: pc.id } });
  await envoyer(tc.id, 'ANCIEN-FAIT-1 : on travaille sous Windows', 1);
  await f(`/api/threads/${tc.id}`, { method: 'PATCH', body: { title: 'Fil vivant' } });
  const m1 = await f(`/api/projects/${pc.id}/contexte-auto/maj`, { method: 'POST', body: {} });
  let cf = readFileSync(fc, 'utf8');
  check('Contexte projet : fiche générée dans CONTEXTE.md, entre les marqueurs, rubriques et date + sources', m1.resultat === 'ecrit' && /contexte-auto:debut/.test(cf) && /### État actuel/.test(cf) && /### Environnement/.test(cf) && /Mis à jour automatiquement le/.test(cf) && /sources/.test(cf), cf.slice(-500));
  check('Contexte projet : le texte de l’utilisateur hors du bloc est intact', /NOTE-MANUELLE-HORS-BLOC/.test(cf) && /## But\nÉcrire le guide/.test(cf));
  await envoyer(tc.id, 'NOUVEAU-FAIT-42 : commande utile npm test', 2);
  const avCp = recus.length;
  await f(`/api/projects/${pc.id}/contexte-auto/maj`, { method: 'POST', body: {} });
  const rqCp = JSON.stringify(recus.slice(avCp).find(r => /Tu tiens à jour le CONTEXTE/.test(String(r.messages?.[0]?.content)))?.messages || []);
  check('Contexte projet : mise à jour INCRÉMENTALE (seulement les nouveaux messages + la fiche précédente)', /NOUVEAU-FAIT-42/.test(rqCp) && !/ANCIEN-FAIT-1/.test(rqCp) && /FICHE-PROJET-OK/.test(rqCp), rqCp.slice(0, 400));
  const i1 = await f(`/api/projects/${pc.id}/contexte-auto`);
  await envoyer(tc.id, 'Donne une réponse LONG', 3);
  let i2 = i1; for (let i = 0; i < 40 && i2.maj_le === i1.maj_le; i++) { await sleep(250); i2 = await f(`/api/projects/${pc.id}/contexte-auto`); }
  check('Contexte projet : mis à jour tout seul après une activité significative (fin de tour)', i2.maj_le && i2.maj_le !== i1.maj_le && i2.sources?.raison === 'fin de tour', JSON.stringify(i2));
  // Modification manuelle du bloc : prioritaire, pas écrasée.
  cf = readFileSync(fc, 'utf8').replace('FICHE-PROJET-OK', 'VERSION-DE-UTILISATEUR');
  await f(`/api/projects/${pc.id}/contexte`, { method: 'PUT', body: { texte: cf } });
  await envoyer(tc.id, 'encore un fait', 4);
  const m4 = await f(`/api/projects/${pc.id}/contexte-auto/maj`, { method: 'POST', body: {} });
  cf = readFileSync(fc, 'utf8');
  check('Contexte projet : bloc modifié à la main → pas écrasé, nouvelle version gardée en proposition', m4.resultat === 'propose' && /VERSION-DE-UTILISATEUR/.test(cf) && m4.info?.proposition, JSON.stringify(m4).slice(0, 200));
  await f(`/api/projects/${pc.id}/contexte-auto/accepter`, { method: 'POST', body: {} });
  cf = readFileSync(fc, 'utf8');
  check('Contexte projet : l’utilisateur accepte la proposition → elle remplace sa version', !/VERSION-DE-UTILISATEUR/.test(cf) && /FICHE-PROJET-OK/.test(cf) && /NOTE-MANUELLE-HORS-BLOC/.test(cf));
  const lc = await f('/api/agent/lire_contexte_projet', { method: 'POST', jeton: true, body: { _project: pc.id, _thread: tc.id } });
  check('Agents : lire_contexte_projet (plafonné, avec date et sources)', /FICHE-PROJET-OK/.test(lc.contexte || '') && lc.contexte.length <= 4100 && lc.maj_le, JSON.stringify(lc).slice(0, 200));
  const avP = recus.length;
  await envoyer(tc.id, '/passation');
  const rqP = JSON.stringify(recus.slice(avP).find(r => /FICHE DE PASSATION/.test(String(r.messages?.[0]?.content)))?.messages || []);
  check('Fiche de passation construite sur le contexte projet', /Contexte du projet/.test(rqP) && /FICHE-PROJET-OK/.test(rqP));

  // --- Affichage : usage par agent, jauge, quotas ---
  const u = await f('/api/usage');
  check('Usage : quatre catégories et totaux par type d\'agent', u.categories && 'cache_ecrit' in u.categories && Array.isArray(u.par_type_agent) && u.par_type_agent.length > 0 && Array.isArray(u.par_agent), JSON.stringify(u.par_type_agent).slice(0, 300));
  check('Usage : les résumés de contexte comptés à part', u.par_type_agent.some(x => x.agent === 'Résumés de contexte'));
  const cx = await f(`/api/threads/${t.id}/contexte`);
  check('Contexte d\'un fil : jauge, seuil, compactions avec résumés, budget', cx.seuil === 80000 && cx.compactions.length >= 2 && cx.budget?.limite, JSON.stringify(cx).slice(0, 200));
  const tu = await f(`/api/threads/${t.id}/usage`);
  check('Usage d\'un fil : neufs, cache lu, cache écrit, sortie', ['neufs', 'cache_lu', 'cache_ecrit', 'sortie'].every(k => k in tu.total), JSON.stringify(tu.total));
  const qq = await f('/api/quotas');
  check('Quotas : seuil du routeur et compteur local par fenêtre', qq.seuil_evite_pct === 90 && qq.quotas.every(x => !x.provider || x.compteur_local), JSON.stringify(qq).slice(0, 300));
  const msgs = (await fil(t.id)).messages.filter(m => m.role === 'assistant');
  const mu = JSON.parse(msgs.at(-1).meta || '{}').usage;
  check('Sous chaque réponse : tokens par catégorie (neufs, sortie…) et taille du contexte', mu && mu.neufs != null && mu.output_tokens != null && 'contexte' in mu, JSON.stringify(mu));
} catch (e) { ko++; console.log('ERREUR', e.stack); console.log(log.slice(-2000)); }
finally {
  srv.kill(); mock.close(); await sleep(800);
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
