// Test sans navigateur du plan du fil (server/plan-fil.mjs, web/plan-fil.js) : création, mise à jour (étape par étape),
// capture de TodoWrite et de TaskCreate / TaskUpdate (Claude Code 2.1), événement poussé au client, persistance, outil plan_du_fil (route + déclaration) et rendu HTML.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createPlanFil, normaliser, planMarkdown } from '../server/plan-fil.mjs';
import { blocCarnet, cheminPlan } from '../server/carnet.mjs';
import { existsSync } from 'node:fs';
import { decrire } from '../server/activite.mjs';
import { planHtml, installerPlan, planDuFilOuvert } from '../web/plan-fil.js';

let ok = 0, ko = 0;
const check = (nom, cond, detail = '') => { if (cond) { ok++; console.log(`OK   ${nom}`); } else { ko++; console.log(`ÉCHEC ${nom} ${String(detail).slice(0, 400)}`); } };

const dir = mkdtempSync(join(tmpdir(), 'plan-fil-'));
const chemin = join(dir, 'u.db');
let db = openDb(chemin);
const t = db.createThread({ project_id: 'jacquard', title: 'Essai plan' });
const evs = [];
let plan = createPlanFil({ db, emit: e => evs.push(e) });

// Normalisation : formats TodoWrite (content / status / activeForm) et plan_du_fil (texte / etat)
const n = normaliser([{ content: 'Lire le code', status: 'completed' }, { content: 'Écrire', status: 'in_progress', activeForm: 'Écrit le module' }, 'Tester', { texte: 'Livrer', etat: 'a_faire' }, { content: '  ' }, null]);
check('normaliser : statuts TodoWrite traduits, vides ignorés', n.length === 4 && n[0].etat === 'fait' && n[1].etat === 'en_cours' && n[1].actif === 'Écrit le module' && n[2].etat === 'a_faire', JSON.stringify(n));
check('normaliser : une entrée qui n’est pas une liste donne []', normaliser(null).length === 0 && normaliser('x').length === 0);
check('normaliser : 40 étapes au plus, texte coupé à 200', normaliser(Array.from({ length: 60 }, (_, i) => 'e' + i)).length === 40 && normaliser(['x'.repeat(500)])[0].texte.length === 200);

// Création par l'outil
check('pas de plan au départ', plan.lire(t.id) === null);
let r = plan.agir(t.id, { action: 'definir', etapes: [{ texte: 'Lire' }, { texte: 'Coder' }, { texte: 'Tester' }] });
check('definir : plan créé, 0/3', r.ok && r.plan.total === 3 && r.plan.faits === 0 && r.plan.source === 'plan_du_fil', JSON.stringify(r));
check('événement « plan » poussé avec le fil, le projet et la liste', evs.length === 1 && evs[0].type === 'plan' && evs[0].thread_id === t.id && evs[0].project_id === 'jacquard' && evs[0].plan.items.length === 3, JSON.stringify(evs[0]));

// Mise à jour étape par étape
r = plan.agir(t.id, { action: 'etape', numero: 1, etat: 'fait' });
r = plan.agir(t.id, { action: 'etape', numero: 2, etat: 'en_cours' });
check('etape : 1 fait, 2 en cours', r.ok && r.plan.faits === 1 && r.plan.en_cours === 1 && r.plan.items[1].etat === 'en_cours' && r.plan.items[0].texte === 'Lire', JSON.stringify(r.plan));
check('un événement par mise à jour', evs.length === 3 && evs.at(-1).plan.faits === 1);
check('etape : numéro inconnu et état invalide refusés', !plan.agir(t.id, { action: 'etape', numero: 9, etat: 'fait' }).ok && !plan.agir(t.id, { action: 'etape', numero: 1, etat: 'zzz' }).ok);
check('voir : relit la liste', plan.agir(t.id, { action: 'voir' }).plan.total === 3 && plan.agir(t.id, {}).plan.total === 3);
check('etape sans plan : erreur claire', !plan.agir(db.createThread({ project_id: 'jacquard', title: 'Autre' }).id, { action: 'etape', numero: 1, etat: 'fait' }).ok);

// Capture de TodoWrite (Claude) : remplace la liste entière
check('TodoWrite capté', plan.depuisOutil(t.id, 'TodoWrite', { todos: [{ content: 'A', status: 'completed' }, { content: 'B', status: 'in_progress', activeForm: 'Fait B' }, { content: 'C', status: 'pending' }] }) === true);
const p2 = plan.lire(t.id);
check('TodoWrite : remplace la liste, source todowrite, « en cours » = B', p2.total === 3 && p2.items[0].texte === 'A' && p2.source === 'todowrite' && p2.items[1].actif === 'Fait B', JSON.stringify(p2));
check('les autres outils ne touchent pas au plan', plan.depuisOutil(t.id, 'Bash', { todos: [{ content: 'X' }] }) === false && plan.depuisOutil(t.id, 'TodoWrite', {}) === false && plan.lire(t.id).total === 3);

// Persistance : une nouvelle base ouverte sur le même fichier retrouve le plan
db.raw.close?.();
db = openDb(chemin);
plan = createPlanFil({ db, emit: e => evs.push(e) });
check('le plan survit à un redémarrage', plan.lire(t.id)?.total === 3 && plan.lire(t.id).items[1].etat === 'en_cours');

// Fil inconnu : rien n'est écrit ; liste vide : plan retiré
check('fil inconnu : refusé sans erreur', plan.remplacer('inconnu', ['a']) === null);
plan.remplacer(t.id, []);
check('liste vide : plan retiré', plan.lire(t.id) === null && evs.at(-1).plan === null);

// Claude Code 2.1 (TodoWrite désactivé, CLAUDE_CODE_ENABLE_TASKS) : TaskCreate / TaskUpdate remplissent le plan, une tâche à la fois
const t2 = db.createThread({ project_id: 'jacquard', title: 'Essai tâches CC' });
check('TaskCreate capté (numéro provisoire = appel)', plan.depuisOutil(t2.id, 'TaskCreate', { subject: 'Lire le code', description: '…', activeForm: 'Lit le code' }, 'tu1') === true && plan.lire(t2.id)?.items[0].ref === '?tu1');
plan.depuisOutil(t2.id, 'TaskCreate', { subject: 'Corriger' }, 'tu2');
plan.depuisOutil(t2.id, 'TaskCreate', { subject: 'Tester' }, 'tu3');
check('résultat « Task #N created » : vrai numéro', plan.depuisResultat(t2.id, 'tu1', 'Task #1 created successfully: Lire le code') && plan.depuisResultat(t2.id, 'tu2', 'Task #2 created successfully: Corriger') && plan.depuisResultat(t2.id, 'tu3', 'Task #3 created successfully: Tester') && plan.lire(t2.id).items.map(i => i.ref).join() === '1,2,3', JSON.stringify(plan.lire(t2.id)));
let p3 = plan.lire(t2.id);
check('TaskCreate : 3 étapes à faire, source taches_cc, événement plan poussé', p3.total === 3 && p3.a_faire === 3 && p3.source === 'taches_cc' && evs.at(-1).type === 'plan' && evs.at(-1).thread_id === t2.id, JSON.stringify(p3));
plan.depuisOutil(t2.id, 'TaskUpdate', { taskId: '1', status: 'completed' }, 'tu4');
plan.depuisOutil(t2.id, 'TaskUpdate', { taskId: '2', status: 'in_progress', activeForm: 'Corrige le défilement' }, 'tu5');
p3 = plan.lire(t2.id);
check('TaskUpdate : fait / en cours (avec sa forme active)', p3.faits === 1 && p3.items[1].etat === 'en_cours' && p3.items[1].actif === 'Corrige le défilement', JSON.stringify(p3));
check('TaskUpdate status deleted : étape retirée', plan.depuisOutil(t2.id, 'TaskUpdate', { taskId: '3', status: 'deleted' }) && plan.lire(t2.id).total === 2);
check('TaskUpdate d’un numéro inconnu ou TaskList : plan inchangé', plan.depuisOutil(t2.id, 'TaskUpdate', { taskId: '99', status: 'completed' }) === false && plan.depuisOutil(t2.id, 'TaskList', {}) === false && plan.lire(t2.id).total === 2);
plan.depuisOutil(t2.id, 'TaskCreate', { subject: 'Nouvelle liste' }, 'tu6');
plan.depuisResultat(t2.id, 'tu6', 'Task #1 created successfully: Nouvelle liste');
check('nouvelle session de la CLI (Task #1) : nouvelle liste', plan.lire(t2.id).total === 1 && plan.lire(t2.id).items[0].texte === 'Nouvelle liste', JSON.stringify(plan.lire(t2.id)));
plan.depuisOutil(t2.id, 'TaskCreate', { subject: 'Refusée' }, 'tu7');
check('création refusée (pas de « created ») : étape retirée', plan.depuisResultat(t2.id, 'tu7', 'Error: permission denied') && plan.lire(t2.id).total === 1);
check('le runner relie TaskCreate à son résultat', readFileSync(new URL('../server/runner.mjs', import.meta.url), 'utf8').includes("if (t?.name === 'TaskCreate') { try { planFil.depuisResultat(thread.id, ev.id, ev.text)"));

// L'outil est déclaré (serveur MCP), routé, décrit et gardé pour tous les rôles
const src = f => readFileSync(new URL(`../server/${f}`, import.meta.url), 'utf8');
check('outil plan_du_fil déclaré dans le serveur MCP avec ses actions', /name: 'plan_du_fil'/.test(src('mcp.mjs')) && /enum: \['voir', 'definir', 'etape'(, 'titre')?\]/.test(src('mcp.mjs')));
check('route /api/agent/plan_du_fil branchée sur le plan du fil', /case 'plan_du_fil':[\s\S]{0,500}runner\.planFil\.agir\(th, b\)/.test(src('routes-agents.mjs')));
check('le runner capte TodoWrite et laisse l’outil aux fils directs', /planFil\.depuisOutil\(thread\.id, ev\.name, ev\.input, ev\.id\)/.test(src('runner.mjs')) && !/\['TodoWrite', 'TaskCreate'/.test(src('runner.mjs')));
check('le plan est rendu avec le fil (GET) et annoncé aux agents', /plan: runner\.planFil\.lire\(t\.id\)/.test(src('index.mjs')) && /# Plan du fil/.test(src('contexte.mjs')));
check('activité : phrase simple', decrire('mcp__jacquard__plan_du_fil', {}) === 'Met à jour son plan');

// Rendu (web/plan-fil.js)
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
globalThis.document = { addEventListener() {} };
const rendu = planHtml({ items: [{ texte: 'Lire', etat: 'fait' }, { texte: 'Coder <vite>', etat: 'en_cours', actif: 'Code <vite>' }, { texte: 'Tester', etat: 'a_faire' }] }, { esc, tid: 'T1' });
check('rendu (comme Claude) : fait / en cours / à faire, sans en-tête « Plan 1/3 »', /pf-fait/.test(rendu) && /pf-en_cours" aria-current="step"/.test(rendu) && /pf-a_faire/.test(rendu) && !/pf-h|1\/3</.test(rendu), rendu);
check('rendu : étape en cours = sa forme active ; texte échappé', /Code &lt;vite&gt;/.test(rendu) && !/<vite>/.test(rendu));
const dix = { items: Array.from({ length: 11 }, (_, i) => ({ texte: 'É' + i, etat: i < 4 ? 'fait' : i === 4 ? 'en_cours' : 'a_faire' })) };
const r10 = planHtml(dix, { esc, tid: 'T3' });
check('rendu : 5 lignes autour de l’étape en cours (la dernière faite, puis la suite) + « Afficher 6 de plus »', (r10.match(/pf-i /g) || []).length === 5 && />É3</.test(r10) && />É4</.test(r10) && !/>É2</.test(r10) && /Afficher 6 de plus/.test(r10), r10);
check('rendu déplié : tout + « Réduire »', (planHtml(dix, { esc, tid: 'T3', toutVoir: true }).match(/pf-i /g) || []).length === 11 && /Réduire/.test(planHtml(dix, { esc, tid: 'T3', toutVoir: true })));
check('rendu : tout fait → une ligne « Plan terminé », dépliable', /Plan terminé : 1 étape/.test(planHtml({ items: [{ texte: 'a', etat: 'fait' }] }, { esc, tid: 'T1' })) && /Voir les étapes/.test(planHtml({ items: [{ texte: 'a', etat: 'fait' }] }, { esc, tid: 'T1' })));
check('rendu : pas de plan = rien', planHtml(null) === '' && planHtml({ items: [] }) === '');
// Fil au travail (fiche 7 : au repos, un plan sans étape faite n'est plus affiché).
const S = { thread: { id: 'T1' }, busy: new Set(['T1', 'T2']), plan: { thread_id: 'T1', items: [{ texte: 'a', etat: 'a_faire' }] } };
installerPlan({ esc, S: () => S, redessiner() {} });
check('carte du fil ouvert : seulement pour son fil', /plan-fil/.test(planDuFilOuvert()) && (S.thread.id = 'T2', planDuFilOuvert() === null));
const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
check('app.js : événement « plan » ; carte en bas du fil, juste avant la réponse en cours', /case 'plan':[^\n]*S\.plan/.test(app) && /cle: 'plan'[\s\S]{0,120}cle: 'live'/.test(app) && /S\.plan = d\.plan/.test(app));
check('app.js : plan en haut de son tour (juste sous le message de l’utilisateur qui l’a lancé), sous-fils juste dessous', /ancrePlan = pfHtml \?[^\n]*m\.role === 'user'[^\n]*majPlan/.test(app) && /m\.id === ancrePlan\) \{ items\.push\(\{ cle: 'plan'/.test(app) && /stepsHtml\(tools, false, m\.id\)\}\$\{filsHtml\(m\.thread_id, m\.id\)\}/.test(app));
{ const { planTermine } = await import('../web/plan-fil.js');
  check('planTermine : vrai seulement quand toutes les étapes sont faites', planTermine({ items: [{ etat: 'fait' }, { etat: 'fait' }] }) && !planTermine({ items: [{ etat: 'fait' }, { etat: 'en_cours' }] }) && !planTermine(null)); }
{ // Lignes système courtes (01/12) : on lit la fonction dans app.js (module de navigateur) et on la teste à part.
  const src = app.slice(app.indexOf('export function evenementCourt'), app.indexOf('function renderConv'));
  const evenementCourt = new Function(src.replace('export function', 'return function').replace(/\n}\n?$/, '\n}'))();
  check('ligne « Demande fermée seule … (Q94) — … » → « Demande Q94 fermée : le fil a continué sans elle »', evenementCourt('Demande fermée seule : Lance une commande : cp -n "/mnt/nas/x" (Q94) — le fil a continué sans elle (tour suivant terminé)') === 'Demande Q94 fermée : le fil a continué sans elle');
  check('ligne « Rétrospective … J’ai retenu une leçon : « X » » → « 🔧 Leçon retenue : « X » »', evenementCourt('🔧 Rétrospective : Quatre reprises… J\'ai retenu une leçon : « Rangement de documents sur le NAS dans Administratif ».') === '🔧 Leçon retenue : « Rangement de documents sur le NAS dans Administratif »');
  check('ligne longue quelconque : coupée à 90 caractères', evenementCourt('x '.repeat(80)).length <= 90); }
{ const css = readFileSync(new URL('../web/tours.css', import.meta.url), 'utf8');
  check('CSS : plus de bandeau collé en haut (sticky)', !/\.plan-fil \{[^}]*sticky/.test(css)); }


// ---------- Survol et mémoire en arbre (01/12) ----------
{ // Liste vide de TodoWrite en fin de travail : le plan fini reste (survol, PLAN.md)
  const t3 = db.createThread({ project_id: 'jacquard', title: 'Plan vidé' });
  plan.depuisOutil(t3.id, 'TodoWrite', { todos: [{ content: 'A', status: 'completed' }] });
  plan.depuisOutil(t3.id, 'TodoWrite', { todos: [] });
  check('TodoWrite vide en fin de travail : le plan fini reste', plan.lire(t3.id)?.total === 1);
  check('plan_du_fil definir [] : retire toujours le plan', plan.agir(t3.id, { action: 'definir', etapes: [] }).ok && plan.lire(t3.id) === null); }
{ // PLAN.md à côté du CARNET.md
  const racine = join(dir, 'projets'); const ctxM = { db, projectDir: pid => join(racine, pid) };
  const p1 = db.createThread({ project_id: 'jacquard', title: 'Parent' });
  const s1 = db.createThread({ project_id: 'jacquard', title: 'Enfant' }); db.raw.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(p1.id, s1.id);
  const ecrits = [];
  const pf = createPlanFil({ db, fichier: (t, pl) => ecrits.push(t.id) });
  pf.agir(s1.id, { action: 'definir', etapes: ['Lire', 'Coder', 'Tester'] });
  check('fichier : appelé à chaque mise à jour du plan', ecrits.length === 1 && ecrits[0] === s1.id);
  const md = planMarkdown(pf.lire(s1.id), 'Enfant', '2026-12-01T16:00:00Z');
  check('PLAN.md : titre, compte, cases à cocher', /^# Plan du fil : Enfant/.test(md) && /0\/3 étapes faites/.test(md) && /- \[ \] Lire/.test(md), md);
  const sEnf = db.getThread(s1.id);
  check('PLAN.md rangé à côté du CARNET.md du sous-fil, sous le dossier du parent', cheminPlan(ctxM, sEnf) === join(racine, 'jacquard', 'fils', p1.id.slice(0, 8), s1.id.slice(0, 8), 'PLAN.md'));
  // Bloc carnet relié aux plans
  const planDe = id => pf.lire(id);
  const bp = blocCarnet({ ...ctxM, planDe }, db.getThread(p1.id));
  check('carnet du parent sans plan : consigne de le définir', /<plan_du_fil>\(aucun\)/.test(bp), bp);
  check('carnet du parent : plans de ses sous-fils (« Enfant : 0/3 · ensuite : Lire »)', /<plans_des_sous_fils>\n- Enfant : 0\/3 · ensuite : Lire/.test(bp), bp);
  pf.agir(p1.id, { action: 'definir', etapes: [{ texte: 'Déléguer', etat: 'en_cours' }] });
  const be = blocCarnet({ ...ctxM, planDe }, sEnf);
  check('carnet du sous-fil : plan du parent en une ligne, pas de consigne (il a un plan)', /<plan_du_fil_parent>0\/1 · en cours : Déléguer<\/plan_du_fil_parent>/.test(be) && !/<plan_du_fil>\(aucun\)/.test(be), be);
  check('sans planDe : bloc inchangé (rétrocompatible)', !/plan_du/.test(blocCarnet(ctxM, sEnf)));
  const coord = db.createThread({ project_id: 'jacquard', title: 'Principal', kind: 'coordinateur' });
  check('conversation principale : pas de consigne de plan', !/<plan_du_fil>/.test(blocCarnet({ ...ctxM, planDe }, db.getThread(coord.id))));
  check('runner : PLAN.md écrit par planFil et plans donnés au carnet', /fichier: \(t, plan\) => ecrirePlan/.test(src('runner.mjs')) && /planDe: id => planFil\.lire\(id\)/.test(src('runner.mjs')));
  check('route légère GET /api/threads/<id>/plan', /\\\/plan\$\/\)\) && req\.method === 'GET'/.test(src('index.mjs')));
  check('consigne : tout fil de travail a un plan dès son premier tour', /Tout fil de travail a un plan dès son premier tour/.test(src('contexte.mjs')));
}
{ // Carte de survol (web/plan-survol.js)
  const { idDuFil, carteHtml } = await import('../web/plan-survol.js');
  check('survol : id lu sur data-thread et data-thread-go « projet:fil »', idDuFil({ dataset: { thread: 'abcd-1234' } }) === 'abcd-1234' && idDuFil({ dataset: { threadGo: 'jacquard:abcd-5678' } }) === 'abcd-5678' && idDuFil({ dataset: {} }) === '');
  const ch = carteHtml({ id: 'X1', titre: 'Oral <anglais>', plan: { items: [{ texte: 'a', etat: 'fait' }, { texte: 'b', etat: 'a_faire' }] } }, esc);
  check('survol : titre échappé, « 1/2 », toutes les étapes', /Oral &lt;anglais&gt;/.test(ch) && /ps-n">1\/2</.test(ch) && (ch.match(/pf-i /g) || []).length === 2, ch);
  check('survol : pas de plan = pas de carte', carteHtml({ id: 'X', plan: null }) === '');
  check('app.js : survol installé et suivi en direct', /installerSurvol\(\{ api, esc \}\)/.test(app) && /case 'plan': survolPlanMaj\(ev\)/.test(app));
}
db.raw.close();
rmSync(dir, { recursive: true, force: true });
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
