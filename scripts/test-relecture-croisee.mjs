// Relecture croisée, deuxième avis, codage concurrent (03/12/2026, server/relecture-croisee.mjs + server/pilote-evolution.mjs).
// Base, dépôt git et dossiers jetables (os.tmpdir()), AUCUN modèle : faux fournisseurs (réponses écrites, délais simulés).
//   1. choix des relecteurs selon le codeur (Claude → Codex + Gemini, Codex → Claude + Gemini, Gemini → Claude + Codex),
//      petit lot → Codex seul effort bas, quota dépassé → mode réduit ; diff plafonné et découpé ; fusion dédoublonnée.
//   2. relecteurs lancés EN MÊME TEMPS (horodatages qui se chevauchent), modèle exact noté.
//   3. Pilote : deux OK → vert ; un KO → seconde passe puis vert ; KO deux fois → échec « à voir » ; un OK + un
//      indisponible → vert tracé ; deux indisponibles → pas vert ; contributions dans le classement.
//   4. deuxième avis : seuil gros chantier, parallèle, synthèse, quota.
//   5. codage concurrent : coupé par défaut ; meilleur chantier ; composition fichier par fichier dans un 3e chantier,
//      retestée (tests un par un) puis relue ; contributions de code par moteur.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { openDb } from '../server/db.mjs';
import { createChantiers, ENV_GIT_AGENT } from '../server/chantiers.mjs';
import { createClassement } from '../server/classement.mjs';
import { createPiloteEvolution, SUITE_GARDE } from '../server/pilote-evolution.mjs';
import { selectionDe, familleDe, choisirRelecteurs, classerLot, decouperDiff, fusionnerRemarques, retenuesParMoteur, decisionRelecture, relireLot, consigneSecondePasse,
  choisirMeilleurChantier, planComposition, estGrosChantier, createDeuxiemeAvis, enregistrerContributions, lireRemarques, lireVerdictRelecteur, reglagesRelecture, REGLAGES_CONCURRENT, createAppelMoteur, filtrerMoteursAvis } from '../server/relecture-croisee.mjs';
import { outilsDeuxiemeAvis } from '../server/mcp-deuxieme-avis.mjs';
import { RETIRES_LOCAL } from '../server/outils-jacquard-local.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 700)}` : ''); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ROOT = join(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-relecture-croisee-'));
const TYPES = { claude: 'claude-cli', codex: 'codex-cli', antigravity: 'agy-cli', lmstudio: 'openai-local' };
const chevauchent = (a, b) => Date.parse(a.debut) < Date.parse(b.fin) && Date.parse(b.debut) < Date.parse(a.fin);
const attendre = async (f, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const x = f(); if (x) return x; await sleep(25); } return f(); };

try {
  // ================================================================== 1. Fonctions pures
  console.log('1. Choix des relecteurs, taille, diff, fusion, décision');
  vrai(selectionDe('codex') === 'codex:gpt-6.2-sol' && selectionDe('gemini') === 'antigravity:' && selectionDe('claude:opus') === 'claude:opus', 'alias : codex → gpt-6.2-sol, gemini → antigravity');
  vrai(familleDe('lmstudio:qwen', TYPES) === 'local' && familleDe('antigravity:', TYPES) === 'antigravity' && familleDe('codex:x', TYPES) === 'codex', 'familles des fournisseurs');
  const R0 = reglagesRelecture({});
  const c1 = choisirRelecteurs({ codeur: 'claude:opus', taille: 'important', reglages: R0, types: TYPES });
  const c2 = choisirRelecteurs({ codeur: 'codex:gpt-5.5', taille: 'important', reglages: R0, types: TYPES });
  const c3 = choisirRelecteurs({ codeur: 'antigravity:gemini-4-neon', taille: 'important', reglages: R0, types: TYPES });
  vrai(c1.relecteurs.join() === 'codex:gpt-6.2-sol,antigravity:' && c1.mode === 'complet', 'codeur Claude → Codex (gpt-6.2-sol) + Gemini', c1.relecteurs);
  vrai(c2.relecteurs.join() === 'claude:,antigravity:', 'codeur Codex → Claude + Gemini', c2.relecteurs);
  vrai(c3.relecteurs.join() === 'claude:,codex:gpt-6.2-sol', 'codeur Gemini → Claude + Codex', c3.relecteurs);
  const cl = choisirRelecteurs({ codeur: 'lmstudio:qwen', taille: 'important', reglages: R0, types: TYPES });
  vrai(cl.relecteurs.length === 2 && cl.relecteurs.every(s => familleDe(s, TYPES) !== 'local'), 'codeur Qwen local → deux relecteurs d’autres moteurs', cl.relecteurs);
  const cx = choisirRelecteurs({ codeur: 'claude:', taille: 'important', reglages: reglagesRelecture({ relecteurs: { claude: ['claude:sonnet', 'codex:'] } }), types: TYPES });
  vrai(cx.relecteurs.every(s => familleDe(s, TYPES) !== 'claude'), 'jamais un relecteur du même moteur que le codeur, même si le réglage le liste', cx.relecteurs);
  const cp = choisirRelecteurs({ codeur: 'claude:', taille: 'petit', reglages: R0, types: TYPES });
  vrai(cp.relecteurs.join() === 'codex:gpt-6.2-sol' && cp.effort === 'low' && cp.mode === 'petit', 'petit lot : UN seul relecteur, Codex, effort bas', JSON.stringify(cp));
  const cpx = choisirRelecteurs({ codeur: 'codex:', taille: 'petit', reglages: R0, types: TYPES });
  vrai(cpx.relecteurs.length === 1 && familleDe(cpx.relecteurs[0], TYPES) !== 'codex', 'petit lot codé par Codex : le relecteur unique est d’un autre moteur', cpx.relecteurs);
  const cq = choisirRelecteurs({ codeur: 'claude:', taille: 'important', quotaDepasse: true, reglages: R0, types: TYPES });
  vrai(cq.mode === 'reduit' && cq.relecteurs.length === 1 && /quota/.test(cq.raisons.join()), 'part de quota dépassée : mode réduit (un relecteur), raison tracée', JSON.stringify(cq));
  vrai(classerLot({ fichiers: ['server/outil.mjs'], lignes: 40 }).taille === 'petit', 'classerLot : 40 lignes hors zone sensible = petit');
  vrai(classerLot({ fichiers: ['server/outil.mjs'], lignes: 150 }).taille === 'important', 'classerLot : 150 lignes = important');
  for (const f of ['server/garde-v2.mjs', 'server/accords-exterieurs.mjs', 'scripts/test-securite.mjs', 'server/mise-en-service-auto.mjs', 'deploy/nas/maj.sh', 'config/protege.yaml'])
    vrai(classerLot({ fichiers: [f], lignes: 3 }).taille === 'important', `classerLot : ${f} (3 lignes) = important (zone sensible)`);
  vrai(classerLot({ fichiers: ['server/x.mjs'], lignes: 3, noyau: ['server/x.mjs'] }).taille === 'important', 'classerLot : noyau touché = important');
  const gros = Array.from({ length: 4000 }, (_, i) => i % 1000 === 0 ? `diff --git a/f${i}.mjs b/f${i}.mjs` : `+ligne ${i}`).join('\n');
  const d = decouperDiff(gros, { max: 1500, morceaux_max: 2 });
  vrai(d.morceaux.every(m => m.split('\n').length <= 1500) && d.morceaux.length === 2 && d.tronque && d.total_morceaux >= 3, 'diff plafonné à 1 500 lignes par morceau, découpé, tronqué au-delà de morceaux_max (noté)', JSON.stringify({ n: d.morceaux.length, t: d.total_morceaux, l: d.morceaux.map(m => m.split('\n').length) }));
  vrai(decouperDiff('diff --git a/x b/x\n+a\n').morceaux.length === 1, 'petit diff : un seul morceau');
  vrai(lireRemarques('REMARQUES :\n- [server/a.mjs] variable non initialisée\n- aucune\nVERDICT : OK').join() === '[server/a.mjs] variable non initialisée' && lireVerdictRelecteur('x\nVERDICT : À REVOIR — test absent').verdict === 'a_revoir', 'lecture des remarques et du verdict');
  // Audit du 03/12 : verdict en gras / Markdown reconnu.
  for (const t of ['**VERDICT** : OK', '**VERDICT : OK**', 'VERDICT: **OK**', '__VERDICT__ : ok'])
    vrai(lireVerdictRelecteur(`REMARQUES :\n- aucune\n${t}`).ok === true, `verdict en Markdown reconnu : « ${t} »`);
  vrai(lireVerdictRelecteur('**VERDICT** : **À REVOIR** — test absent').verdict === 'a_revoir', 'verdict « à revoir » en gras reconnu');
  const fus = fusionnerRemarques([
    { moteur: 'codex:gpt-6.2-sol', remarques: ['[server/a.mjs] la fonction lire ne gère pas le fichier absent', '[server/b.mjs] test manquant pour le cas vide'] },
    { moteur: 'antigravity:', remarques: ['[server/a.mjs] lire : fichier absent non géré (exception)', '[web/c.js] libellé en anglais'] }]);
  vrai(fus.length === 3, 'fusion : 4 remarques → 3 (la remarque commune dédoublonnée)', JSON.stringify(fus.map(x => x.texte)));
  vrai(fus[0].commune && fus[0].moteurs.length === 2 && !fus[0].a_verifier, 'fusion : remarque faite par les deux = commune');
  vrai(fus.filter(x => !x.commune).length === 2 && fus.filter(x => !x.commune).every(x => x.a_verifier), 'fusion : remarques isolées GARDÉES, marquées « à vérifier »');
  const ret = retenuesParMoteur(fus);
  vrai(ret['codex:gpt-6.2-sol'].length === 2 && ret['antigravity:'].length === 2, 'remarques retenues par moteur (commune comptée pour chacun)', JSON.stringify(ret));
  const cs = consigneSecondePasse({ fusion: fus, decision: { raison: 'codex : test manquant' }, passe: 2, lot: 7 });
  vrai(/faite par codex:gpt-6\.2-sol et antigravity:/.test(cs) && /isolée.*VÉRIFIE-LA dans le code/.test(cs) && /seule seconde passe/.test(cs) && /NE LIVRE PAS/.test(cs), 'consigne de seconde passe : communes et isolées (à vérifier dans le code)', cs);
  vrai(decisionRelecture([{ moteur: 'a', statut: 'ok' }, { moteur: 'b', statut: 'ok' }]).etat === 'vert', 'décision : deux OK → vert');
  vrai(decisionRelecture([{ moteur: 'a', statut: 'ok' }, { moteur: 'b', statut: 'a_revoir', raison: 'x' }]).etat === 'a_revoir', 'décision : un KO → à revoir');
  const dt = decisionRelecture([{ moteur: 'a', statut: 'ok' }, { moteur: 'b', statut: 'indisponible', raison: 'quota' }]);
  vrai(dt.etat === 'vert' && /indisponible.*b \(quota\)/.test(dt.trace) && dt.indisponibles[0].moteur === 'b', 'décision : un OK + un indisponible → vert, tracé (moteur, raison)', JSON.stringify(dt));
  vrai(decisionRelecture([{ moteur: 'a', statut: 'indisponible' }, { moteur: 'b', statut: 'indisponible' }]).etat === 'indisponible', 'décision : deux indisponibles → pas vert');
  vrai(choisirMeilleurChantier([{ lot: 1, tests_ok: true, lignes: 80, relecture_ok: true }, { lot: 2, tests_ok: true, lignes: 30, relecture_ok: true }, { lot: 3, tests_ok: false, lignes: 5, relecture_ok: true }]).garde === 2, 'meilleur chantier : tests verts, puis plus petit diff');
  vrai(choisirMeilleurChantier([{ lot: 1, tests_ok: true, lignes: 30, relecture_ok: false }, { lot: 2, tests_ok: true, lignes: 80, relecture_ok: true }]).garde === 2, 'meilleur chantier : relecture OK exigée');
  const pc = planComposition([{ lot: 1, moteur: 'claude:', fichiers: { 'a.mjs': 10, 'b.mjs': 40 }, remarques: [{ texte: 'x', fichier: 'b.mjs' }] }, { lot: 2, moteur: 'codex:', fichiers: { 'b.mjs': 50, 'c.mjs': 5 }, remarques: [] }]);
  vrai(pc.unique === null && pc.parties.map(p => `${p.fichier}:${p.lot}`).join() === 'a.mjs:1,b.mjs:2,c.mjs:2', 'composition fichier par fichier : chaque fichier pris du chantier le moins critiqué / plus petit', JSON.stringify(pc));
  vrai(planComposition([{ lot: 1, moteur: 'a', fichiers: { 'a.mjs': 5, 'b.mjs': 5 } }, { lot: 2, moteur: 'b', fichiers: { 'a.mjs': 9 } }]).unique === 1, 'composition : tout vient du même chantier → unique (pas de 3e chantier)');
  vrai(REGLAGES_CONCURRENT.actif === false && /codage_concurrent:\s*\n\s*actif: false/.test(readFileSync(join(ROOT, 'config', 'jacquard.yaml'), 'utf8')), 'codage concurrent COUPÉ par défaut (code et jacquard.yaml)');
  vrai(/relecture_croisee:\s*\n\s*actif: true/.test(readFileSync(join(ROOT, 'config', 'jacquard.yaml'), 'utf8')), 'jacquard.yaml › evolution.relecture_croisee actif, réglable');

  // ================================================================== 2. Relecteurs en parallèle, modèle exact
  console.log('2. Relecteurs en même temps (faux fournisseurs lents)');
  const appels = [];
  const fauxAppeler = (reponses, { delai = 200 } = {}) => async o => {
    const debut = new Date().toISOString(); appels.push({ ...o, debut });
    await sleep(delai);
    const f = familleDe(o.selection, TYPES); const r = typeof reponses[f] === 'function' ? reponses[f](o) : reponses[f];
    const fin = new Date().toISOString();
    if (!r || r.indisponible) return { ok: false, indisponible: true, raison: r?.raison || `${f} indisponible`, debut, fin };
    return { ok: true, texte: r.texte, modele_exact: `${o.selection.split(':')[0]}:${r.modele || o.selection.split(':')[1] || 'defaut'}`, preuve_modele: r.modele ? 'moteur' : 'demande', debut, fin };
  };
  const OKT = 'REMARQUES :\n- aucune\nVERDICT : OK';
  const r2 = await relireLot({ relecteurs: ['codex:gpt-6.2-sol', 'antigravity:'], diff: 'diff --git a/x b/x\n+a\n', fiche: { id: 'f', titre: 't' }, appeler: fauxAppeler({ codex: { texte: OKT, modele: 'gpt-6.2-sol' }, antigravity: { texte: OKT, modele: 'gemini-4-argon-high' } }) });
  vrai(r2.resultats.length === 2 && chevauchent(r2.resultats[0], r2.resultats[1]), 'les deux relecteurs tournent EN MÊME TEMPS (horodatages qui se chevauchent)', JSON.stringify(r2.resultats.map(x => [x.debut, x.fin])));
  vrai(r2.resultats.map(x => x.modele_exact).join() === 'codex:gpt-6.2-sol,antigravity:gemini-4-argon-high' && r2.resultats.every(x => x.preuve_modele === 'moteur'), 'modèle exact de chaque relecteur noté (preuve : moteur)');
  vrai(r2.decision.etat === 'vert', 'deux OK → vert');
  const pr = appels.at(-1).prompt;
  vrai(/# Fiche f/.test(pr) && /```diff/.test(pr) && pr.length < 2000 && !/node_modules|package\.json/.test(pr), 'relecteur : fiche + diff + consigne courte seulement');
  const r2b = await relireLot({ relecteurs: ['codex:gpt-6.2-sol'], secours: ['antigravity:'], diff: 'diff --git a/x b/x\n+a\n', appeler: fauxAppeler({ codex: { indisponible: true, raison: 'Codex non connecté' }, antigravity: { texte: OKT } }) });
  vrai(r2b.decision.etat === 'vert' && r2b.resultats.length === 2 && r2b.resultats[0].statut === 'indisponible' && r2b.decision.trace, 'relecteur unique indisponible : le suivant prend le relais, vert tracé', JSON.stringify(r2b.decision));

  // Audit du 03/12 (H1) : diff vide → jamais « ok » sans appel.
  const nAvant = appels.length;
  const rv = await relireLot({ relecteurs: ['codex:gpt-6.2-sol', 'antigravity:'], diff: '', appeler: fauxAppeler({ codex: { texte: OKT }, antigravity: { texte: OKT } }) });
  vrai(rv.decision.etat !== 'vert' && appels.length === nAvant && rv.resultats.every(x => x.statut === 'indisponible'), 'diff vide : aucun relecteur appelé, décision PAS verte', JSON.stringify(rv.decision));
  // Audit du 03/12 (H2) : « à revoir » sur le morceau 1 puis panne au morceau 2 → l'objection reste.
  const deux = ['diff --git a/x b/x', '+a', 'diff --git a/y b/y', '+b'].join('\n');
  let nCodex = 0;
  const rh = await relireLot({ relecteurs: ['codex:gpt-6.2-sol', 'antigravity:'], diff: deux, reglages: reglagesRelecture({ max_lignes_diff: 2 }), appeler: fauxAppeler({
    codex: () => (++nCodex === 1 ? { texte: 'REMARQUES :\n- [x] bug\nVERDICT : À REVOIR — bug dans x' } : { indisponible: true, raison: 'Codex : délai dépassé' }), antigravity: { texte: OKT } }, { delai: 5 }) });
  const rc1 = rh.resultats.find(x => x.moteur.startsWith('codex'));
  vrai(rc1?.statut === 'a_revoir' && /bug dans x/.test(rc1.raison) && rh.decision.etat === 'a_revoir' && rh.fusion.some(f => /bug/.test(f.texte)), '« à revoir » puis panne du même relecteur : l’objection et ses remarques restent (pas « indisponible »)', JSON.stringify({ rc1, d: rh.decision }));

  // createAppelMoteur avec de faux fournisseurs : lecture seule, dossier vide, modèle exact du « done ».
  const vus = [];
  const faux = (type, exact) => ({ id: type.split('-')[0], type, nom: type, status: async () => ({ ok: true }), async *chat(o) { vus.push({ type, ...o }); yield { type: 'text', text: OKT }; yield { type: 'done', usage: { input_tokens: 10, output_tokens: 5, ...(exact ? { modele_exact: exact } : {}) } }; } });
  const provs = { byId: { claude: faux('claude-cli', 'claude-sonnet-5'), codex: faux('codex-cli', null), antigravity: faux('agy-cli', null) } };
  provs.byId.claude.id = 'claude'; provs.byId.codex.id = 'codex'; provs.byId.antigravity.id = 'antigravity';
  const runs = [];
  const AM = createAppelMoteur({ db: { addRun: r => runs.push(r) }, getProviders: () => provs });
  const a1 = await AM({ selection: 'claude:sonnet', systeme: 's', prompt: 'p', run: { thread_id: 'T', project_id: 'jacquard-next', kind: 'relecture_croisee' } });
  const a2 = await AM({ selection: 'codex:gpt-6.2-sol', systeme: 's', prompt: 'p', run: { kind: 'relecture_croisee' } });
  vrai(a1.modele_exact === 'claude:claude-sonnet-5' && a1.preuve_modele === 'moteur' && a2.modele_exact === 'codex:gpt-6.2-sol' && a2.preuve_modele === 'demande', 'appel moteur : modèle exact du moteur, sinon celui demandé (preuve notée)');
  vrai(vus[0].agent.tools?.length === 0 && vus[1].agent.sandbox === 'read-only' && vus.every(v => v.cwd && !existsSync(v.cwd)), 'lecture seule : Claude sans outil, Codex en bac read-only, dossier de travail vide (supprimé après)', JSON.stringify(vus.map(v => v.agent)));
  vrai(runs.length === 2 && runs[0].kind === 'relecture_croisee' && runs[0].project_id === 'jacquard-next' && runs[0].niveau === 'lecture', 'chaque appel noté dans runs (compté dans la part de quota d’Évolution)');
  const a3 = await AM({ selection: 'lmstudio:qwen', systeme: 's', prompt: 'p' });
  vrai(!a3.ok && a3.indisponible, 'fournisseur absent → indisponible (pas d’exception)');
  vrai(/'relecture_croisee', 'deuxieme_avis'/.test(readFileSync(join(ROOT, 'server', 'evolution-quota.mjs'), 'utf8')), 'evolution-quota : relectures croisées et deuxièmes avis comptés dans la part d’Évolution');

  // ================================================================== 3. Pilote
  console.log('3. Pilote : relecture croisée de chaque lot');
  const root = join(dir, 'depot');
  const env = { ...process.env, ...ENV_GIT_AGENT };
  const g = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  for (const s of ['server', 'scripts', 'config']) mkdirSync(join(root, s), { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'data/\nnode_modules\n');
  for (const f of ['a', 'b', 'c', 'd', 'e']) writeFileSync(join(root, 'server', `${f}.mjs`), `export const ${f} = 1;\n`);
  writeFileSync(join(root, 'config', 'protege.yaml'), "noyau:\n  - '^server/garde\\.mjs$'\n");
  for (const t of ['a', ...SUITE_GARDE.map(x => x.replace(/^scripts\/test-|\.mjs$/g, ''))]) writeFileSync(join(root, 'scripts', `test-${t}.mjs`), '// test\n');
  g(['init', '-q', '-b', 'master']); g(['add', '-A']); g(['commit', '-qm', 'base']);
  g(['branch', 'next']); g(['worktree', 'add', '-q', join(root, 'data', 'jacquard-next'), 'next']);
  const chantiers = createChantiers({ root });
  const db = openDb(join(dir, 'j.db'));
  db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
  const classement = createClassement({ db });
  const evoDir = join(dir, 'evolution'); mkdirSync(evoDir, { recursive: true });
  const fiches = [];
  const nouvelleFiche = (titre, gravite = 'genant') => { const f = { id: Math.random().toString(16).slice(2, 14).padEnd(12, '0'), titre, gravite, statut: 'nouveau', constat: titre }; fiches.push(f); writeFileSync(join(evoDir, `${f.id}.json`), JSON.stringify(f)); return f; };
  const autoAm = { fiches: () => fiches, suivreFiche: (id, o) => { const f = fiches.find(x => x.id === id); if (f) f.statut = o.statut; return { ok: true }; } };
  const runner = { emit: () => {}, runTask: () => {}, chantiers, logActivity: () => {} };
  let reponses = {}; const appelsP = [];
  let enCoursTests = 0, maxTests = 0;
  let REG = { essai: { actif: false }, relecture_croisee: { petit_lot_lignes: 1 }, quota: { part_max: 0.15, plancher_jetons: 2000000 }, preuve_avant_correctif: false }; // preuve testée à part (test-lot-base-preuve)
  const P = createPiloteEvolution({ db, runner, autoAm, root, chantiers, dossierEvolution: () => evoDir, reglages: () => REG, classement, typesFournisseurs: () => TYPES,
    executer: async () => { enCoursTests++; maxTests = Math.max(maxTests, enCoursTests); await sleep(15); enCoursTests--; return { code: 0, sortie: 'ok' }; },
    // Le dépôt jetable vient d’être créé. Simuler un next calme pour isoler la relecture.
    maintenant: () => Date.now() + 11 * 60_000,
    essaiDemarrage: async () => ({ ok: true, sante: true }),
    appelerMoteur: async o => { appelsP.push(o); return fauxAppeler(reponses, { delai: 120 })(o); } });
  const ficheJ = id => JSON.parse(readFileSync(join(evoDir, `${id}.json`), 'utf8'));
  const coder = (L, fichier, contenu, provider = 'claude', model = 'opus', exact = 'claude-opus-5-5') => {
    const d1 = chantiers.dirDe(L.thread_id); writeFileSync(join(d1, fichier), contenu); g(['add', '-A'], d1); g(['commit', '-qm', `correction ${fichier}`], d1);
    const t = db.getTask(P.lot(L.lot).task_id);
    db.addRun({ project_id: 'jacquard-next', thread_id: L.thread_id, task_id: t.id, kind: 'tache', provider, model, modele_exact: exact, input_tokens: 10, output_tokens: 10 });
    return db.updateTask(t.id, { etat: 'fait' });
  };
  const finir = async (L, etats = ['livre', 'echec', 'travail']) => attendre(() => { const x = P.lot(L.lot); return etats.includes(x.etat) && !(x.etat === 'travail' && JSON.parse(x.audit || '{}').statut !== 'seconde_passe') ? x : null; });

  // 3a. Deux OK → vert → livré ; modèles exacts ; contributions.
  const KO_A = 'REMARQUES :\n- [server/a.mjs] la valeur 2 casse le cas vide\n- [server/a.mjs] test manquant pour le cas vide\nVERDICT : À REVOIR — cas vide non géré';
  reponses = { codex: { texte: 'REMARQUES :\n- [server/a.mjs] nommer la constante\nVERDICT : OK', modele: 'gpt-6.2-sol' }, antigravity: { texte: 'REMARQUES :\n- [server/a.mjs] nommer mieux la constante\nVERDICT : OK', modele: 'gemini-4-argon-high' }, claude: { texte: OKT } };
  const fA = nouvelleFiche('La valeur de a.mjs est fausse');
  const LA = P.lancerLot(fA);
  coder(LA, 'server/a.mjs', 'export const a = 2;\n');
  await P.surTache(db.getTask(P.lot(LA.lot).task_id));
  const xA = await attendre(() => P.lot(LA.lot).etat === 'livre' ? P.lot(LA.lot) : null);
  const auA = JSON.parse(xA?.audit || '{}');
  vrai(xA?.etat === 'livre' && auA.mode === 'croisee' && auA.decision === 'vert', 'deux relectures OK → lot vert, livré dans next', JSON.stringify({ e: P.lot(LA.lot).etat, auA }));
  vrai(auA.relecteurs?.map(x => x.modele_exact).join() === 'codex:gpt-6.2-sol,antigravity:gemini-4-argon-high', 'codeur Claude : relu par Codex (gpt-6.2-sol) ET Gemini, modèles exacts notés dans le lot', JSON.stringify(auA.relecteurs));
  vrai(auA.codeur?.famille === 'claude' && auA.codeur?.modele_exact === 'claude:claude-opus-5-5', 'codeur réel lu dans runs (fournisseur et modèle exact)', JSON.stringify(auA.codeur));
  vrai(auA.modele_reel === 'codex:gpt-6.2-sol' && auA.verdict === 'ok', 'compatibilité mise en service seule : modele_reel = Codex, verdict ok');
  const pa = appels.filter(o => o.run?.thread_id === LA.thread_id);
  vrai(pa.length === 2 && Math.abs(Date.parse(pa[0].debut) - Date.parse(pa[1].debut)) < 100, 'Pilote : les deux relectures lancées ensemble', JSON.stringify(pa.map(o => o.debut)));
  vrai(pa.every(o => o.run.kind === 'relecture_croisee' && o.run.project_id === 'jacquard-next'), 'appels notés dans le fil du lot (part de quota d’Évolution)');
  vrai(auA.fusion?.length === 1 && auA.fusion[0].commune, 'remarques des deux moteurs fusionnées (dédoublonnées)', JSON.stringify(auA.fusion));
  const cA = JSON.parse(xA.contributions || '{}');
  vrai(cA.relecture?.length === 2 && cA.relecture.every(x => x.modele_exact && x.remarques_retenues.length === 1), 'rapport du lot : remarques retenues par moteur, avec le modèle exact', JSON.stringify(cA));
  const usages = db.raw.prepare(`SELECT candidat, tache, pos FROM classement_usages WHERE categorie = 'modele' AND tache = 'evolution:relecture'`).all();
  vrai(usages.length === 2 && usages.some(u => u.candidat === 'codex:gpt-6.2-sol' && u.pos > 0.3), 'classement vivant nourri : usage + signal par relecteur (catégorie modele, tâche evolution:relecture)', JSON.stringify(usages));

  // 3b. Un KO → seconde passe → deux OK → vert.
  reponses = { codex: { texte: KO_A, modele: 'gpt-6.2-sol' }, antigravity: { texte: 'REMARQUES :\n- [server/b.mjs] message d’erreur en anglais\nVERDICT : OK', modele: 'gemini-4-argon-high' } };
  const fB = nouvelleFiche('b.mjs renvoie une mauvaise valeur');
  const LB = P.lancerLot(fB);
  const tB1 = coder(LB, 'server/b.mjs', 'export const b = 2;\n');
  await P.surTache(db.getTask(tB1.id));
  const xB = await attendre(() => { const x = P.lot(LB.lot); return x.etat === 'travail' && x.task_id !== tB1.id ? x : null; });
  const tB2 = xB && db.getTask(xB.task_id);
  vrai(!!tB2 && /Seconde passe/.test(tB2.consigne) && /cas vide/.test(tB2.consigne) && /isolée/.test(tB2.consigne) && /message d’erreur en anglais/.test(tB2.consigne), 'un KO → seconde passe du codeur : remarques fusionnées (KO et isolées de l’autre moteur), isolées à vérifier', tB2?.consigne);
  vrai(JSON.parse(xB?.audit || '{}').passe === 2, 'passe 2 notée dans le lot');
  reponses = { codex: { texte: OKT, modele: 'gpt-6.2-sol' }, antigravity: { texte: OKT, modele: 'gemini-4-argon-high' } };
  coder({ ...LB, lot: LB.lot }, 'server/b.mjs', 'export const b = 3;\n');
  await P.surTache(db.getTask(tB2.id));
  const xB2 = await attendre(() => P.lot(LB.lot).etat === 'livre' ? P.lot(LB.lot) : null);
  vrai(xB2?.etat === 'livre' && JSON.parse(xB2.audit).historique.length === 2, 'seconde passe relue OK → vert, livré ; historique des deux passes', P.lot(LB.lot).etat);

  // 3c. KO aux deux passes → échec « à voir avec l’utilisateur ».
  reponses = { codex: { texte: KO_A, modele: 'gpt-6.2-sol' }, antigravity: { texte: OKT } };
  const fC = nouvelleFiche('c.mjs : valeur fausse');
  const LC = P.lancerLot(fC);
  const tC1 = coder(LC, 'server/c.mjs', 'export const c = 2;\n');
  await P.surTache(db.getTask(tC1.id));
  const xC = await attendre(() => { const x = P.lot(LC.lot); return x.etat === 'travail' && x.task_id !== tC1.id ? x : null; });
  coder(LC, 'server/c.mjs', 'export const c = 3;\n');
  await P.surTache(db.getTask(xC.task_id));
  const xC2 = await attendre(() => P.lot(LC.lot).etat === 'echec' ? P.lot(LC.lot) : null);
  vrai(xC2?.etat === 'echec' && /à revoir après 2 passe/.test(xC2.erreur) && ficheJ(fC.id).pilote?.a_voir === true, 'KO après la seconde passe → échec, fiche « à voir avec l’utilisateur »', JSON.stringify({ e: P.lot(LC.lot).etat, err: P.lot(LC.lot).erreur, f: ficheJ(fC.id).pilote }));

  // 3d. Un OK + un indisponible → vert tracé.
  reponses = { codex: { texte: OKT, modele: 'gpt-6.2-sol' }, antigravity: { indisponible: true, raison: 'Antigravity : quota épuisé' } };
  const fD = nouvelleFiche('d.mjs : valeur fausse');
  const LD = P.lancerLot(fD);
  await P.surTache(coder(LD, 'server/d.mjs', 'export const d = 2;\n'));
  const xD = await attendre(() => P.lot(LD.lot).etat === 'livre' ? P.lot(LD.lot) : null);
  const auD = JSON.parse(xD?.audit || P.lot(LD.lot).audit || '{}');
  vrai(xD?.etat === 'livre' && auD.indisponibles?.[0]?.moteur === 'antigravity:' && /quota épuisé/.test(auD.indisponibles[0].raison) && /indisponible/.test(auD.trace || ''), 'un OK + un indisponible → vert, tracé dans le lot (moteur, raison)', JSON.stringify(auD));

  // 3e. Deux indisponibles → pas vert, nouvel essai plus tard.
  reponses = { codex: { indisponible: true, raison: 'Codex non connecté' }, antigravity: { indisponible: true, raison: 'agy absent' } };
  const fE = nouvelleFiche('e.mjs : valeur fausse');
  const LE = P.lancerLot(fE);
  await P.surTache(coder(LE, 'server/e.mjs', 'export const e = 2;\n'));
  const xE = await attendre(() => { const x = P.lot(LE.lot); const a = JSON.parse(x.audit || '{}'); return a.indispo_depuis ? x : null; });
  const auE = JSON.parse(xE?.audit || '{}');
  vrai(xE?.etat === 'relecture' && auE.statut === 'a_lancer' && auE.reessai_apres, 'deux indisponibles → PAS vert : reste en relecture, nouvel essai plus tard', JSON.stringify({ e: P.lot(LE.lot).etat, auE }));
  vrai((await P.relectureCroisee(LE.lot)) === null, 'pas de nouvel appel avant l’heure du nouvel essai');

  // 3f. Codeur Codex → relu par Claude + Gemini ; petit lot → Codex seul impossible → relecteur unique d’un autre moteur.
  reponses = { claude: { texte: OKT, modele: 'claude-sonnet-5' }, antigravity: { texte: OKT, modele: 'gemini-4-argon-high' }, codex: { texte: OKT } };
  const fF = nouvelleFiche('a.mjs bis');
  const LF = P.lancerLot(fF);
  await P.surTache(coder(LF, 'server/a.mjs', 'export const a = 5;\n', 'codex', 'gpt-5.5', 'gpt-5.5'));
  const xF = await attendre(() => P.lot(LF.lot).etat === 'livre' ? P.lot(LF.lot) : null);
  vrai(JSON.parse(xF?.audit || '{}').relecteurs?.map(x => x.moteur).join() === 'claude:,antigravity:', 'codeur Codex → relu par Claude + Gemini', P.lot(LF.lot).audit);

  // 3g. Petit lot (réglage par défaut : < 100 lignes) → un seul relecteur, Codex, effort bas.
  REG = { ...REG, relecture_croisee: {} };
  reponses = { codex: { texte: OKT, modele: 'gpt-6.2-sol' }, antigravity: { texte: OKT } };
  const fG = nouvelleFiche('b.mjs bis');
  const LG = P.lancerLot(fG);
  await P.surTache(coder(LG, 'server/b.mjs', 'export const b = 9;\n'));
  const xG = await attendre(() => P.lot(LG.lot).etat === 'livre' ? P.lot(LG.lot) : null);
  const auG = JSON.parse(xG?.audit || '{}');
  vrai(auG.choix?.mode === 'petit' && auG.relecteurs?.length === 1 && auG.relecteurs[0].moteur === 'codex:gpt-6.2-sol' && auG.choix.effort === 'low' && appelsP.at(-1).effort === 'low', 'petit lot : un seul relecteur (Codex, effort bas)', JSON.stringify(auG.choix));

  // 3h. Quota d'Évolution dépassé → mode réduit, tracé.
  REG = { ...REG, relecture_croisee: { petit_lot_lignes: 1 }, quota: { part_max: 0.01, plancher_jetons: 0, fenetre_jours: 7 } };
  const fH = nouvelleFiche('c.mjs bis');
  const LH = P.lancerLot(fH);
  await P.surTache(coder(LH, 'server/c.mjs', 'export const c = 9;\n'));
  const xH = await attendre(() => P.lot(LH.lot).etat === 'livre' ? P.lot(LH.lot) : null);
  const auH = JSON.parse(xH?.audit || P.lot(LH.lot).audit || '{}');
  vrai(auH.choix?.mode === 'reduit' && auH.relecteurs?.length === 1 && /quota/.test(auH.choix.raisons.join()), 'part de quota d’Évolution dépassée → relecture en mode réduit, tracée', JSON.stringify(auH.choix));
  REG = { ...REG, quota: { part_max: 0.15, plancher_jetons: 2000000 } };
  vrai(maxTests === 1, `tests des lots un par un (au plus ${maxTests} à la fois)`);

  // 3i. Audit du 03/12 (H1) : chantier dont le diff net est vide (changement puis retour) → échec clair, jamais vert.
  REG = { ...REG, relecture_croisee: { petit_lot_lignes: 1 } };
  reponses = { codex: { texte: OKT, modele: 'gpt-6.2-sol' }, antigravity: { texte: OKT, modele: 'gemini-4-argon-high' } };
  const fV = nouvelleFiche('diff net vide');
  const LV = P.lancerLot(fV);
  const dV = chantiers.dirDe(LV.thread_id), origD = readFileSync(join(dV, 'server', 'd.mjs'), 'utf8');
  writeFileSync(join(dV, 'server', 'd.mjs'), 'export const d = 42;\n'); g(['add', '-A'], dV); g(['commit', '-qm', 'aller'], dV);
  await P.surTache(coder(LV, 'server/d.mjs', origD));
  const xV = await attendre(() => ['echec', 'livre', 'vide'].includes(P.lot(LV.lot).etat) ? P.lot(LV.lot) : null);
  vrai(xV?.etat === 'echec' && /diff illisible ou vide/.test(xV.erreur) && JSON.parse(xV.audit || '{}').decision !== 'vert', 'diff vide à la relecture : lot en échec « diff illisible ou vide », pas vert', JSON.stringify({ e: P.lot(LV.lot).etat, err: P.lot(LV.lot).erreur }));

  // 3j. Audit du 03/12 (H3) : redémarrage pendant une relecture (statut « en_cours » resté en base) → relancée au tick après le délai.
  const fR = nouvelleFiche('reprise de relecture');
  const LR = P.lancerLot(fR);
  coder(LR, 'server/e.mjs', 'export const e = 77;\n');
  const vieux = new Date(Date.now() - 3600e3).toISOString();
  db.raw.prepare(`UPDATE evolution_lots SET etat = 'relecture', fichiers = ?, audit = ? WHERE id = ?`).run('["server/e.mjs"]', JSON.stringify({ mode: 'croisee', statut: 'en_cours', passe: 1, historique: [], le: new Date().toISOString() }), LR.lot);
  vrai((await P.relectureCroisee(LR.lot)) === null, 'relecture « en cours » récente : pas relancée (délai)');
  db.raw.prepare(`UPDATE evolution_lots SET audit = ? WHERE id = ?`).run(JSON.stringify({ mode: 'croisee', statut: 'en_cours', passe: 1, historique: [], le: vieux }), LR.lot);
  P.tick();
  const xR = await attendre(() => P.lot(LR.lot).etat === 'livre' ? P.lot(LR.lot) : null);
  vrai(xR?.etat === 'livre', 'relecture restée « en cours » après un redémarrage : relancée au tick, lot livré', JSON.stringify({ e: P.lot(LR.lot).etat, a: P.lot(LR.lot).audit }));

  // 3k. Audit du 03/12 (H3) : lot resté « verification » (redémarrage pendant les tests) → vérification reprise au tick.
  const fW = nouvelleFiche('reprise de vérification');
  const LW = P.lancerLot(fW);
  coder(LW, 'server/c.mjs', 'export const c = 55;\n');
  db.raw.prepare(`UPDATE evolution_lots SET etat = 'verification', maj_le = ? WHERE id = ?`).run(vieux, LW.lot);
  P.tick();
  const xW = await attendre(() => P.lot(LW.lot).etat === 'livre' ? P.lot(LW.lot) : null);
  vrai(xW?.etat === 'livre', 'lot resté « verification » après un redémarrage : vérification reprise au tick, livré', JSON.stringify({ e: P.lot(LW.lot).etat, err: P.lot(LW.lot).erreur }));

  // 3l. Audit du 03/12 : verdict illisible → au plus relances_illisible (2) nouveaux essais, puis échec clair.
  reponses = { codex: { texte: 'REMARQUES :\n- je ne conclus pas' }, antigravity: { texte: 'pas de verdict ici' } };
  const fI = nouvelleFiche('verdict illisible');
  const LI = P.lancerLot(fI);
  await P.surTache(coder(LI, 'server/b.mjs', 'export const b = 77;\n'));
  await attendre(() => JSON.parse(P.lot(LI.lot).audit || '{}').illisibles === 1);
  for (let k = 0; k < 2; k++) { const a = JSON.parse(P.lot(LI.lot).audit); db.raw.prepare(`UPDATE evolution_lots SET audit = ? WHERE id = ?`).run(JSON.stringify({ ...a, reessai_apres: null }), LI.lot); await P.relectureCroisee(LI.lot); }
  const xI = P.lot(LI.lot);
  vrai(xI.etat === 'echec' && /verdict illisible après 3 essai/.test(xI.erreur), 'verdict illisible : 2 relances au plus, puis échec clair', JSON.stringify({ e: xI.etat, err: xI.erreur, a: xI.audit?.slice(0, 300) }));
  vrai(typeof P.quotaMesure === 'function' && typeof P.quotaMesure().depasse === 'boolean', 'Pilote : quotaMesure() mesure la part de quota à l’appel');

  // ================================================================== 4. Deuxième avis
  console.log('4. Deuxième avis');
  appels.length = 0;
  let qd = false;
  const DA = createDeuxiemeAvis({ appeler: fauxAppeler({ codex: { texte: 'POINTS :\n- [server/x.mjs] migrer la table avant de changer le code\n- prévoir un retour arrière\nAVIS : RÉSERVÉ — migration', modele: 'gpt-6.2-sol' }, antigravity: { texte: 'POINTS :\n- migrer la table avant le code (server/x.mjs)\n- ajouter un test de charge\nAVIS : FAVORABLE', modele: 'gemini-4-argon-high' } }, { delai: 150 }), quota: () => ({ depasse: qd }), classement });
  const petit = await DA({ sujet: 'renommer une variable', texte: 'plan', ampleur: { lignes_estimees: 20, fichiers: 1 } });
  vrai(!petit.ok && /réservé aux gros chantiers/.test(petit.refus), 'petit chantier : deuxième avis refusé avec la raison', JSON.stringify(petit));
  const g1 = await DA({ sujet: 'refonte des fils', texte: 'plan en 6 étapes', ampleur: { lignes_estimees: 800 }, thread_id: 'TH', project_id: 'jacquard-next' });
  vrai(g1.ok && g1.avis.length === 2 && chevauchent(g1.avis[0], g1.avis[1]), 'gros chantier : Codex et Gemini en parallèle', JSON.stringify(g1.avis?.map(a => [a.debut, a.fin])));
  vrai(g1.avis.map(a => a.modele_exact).join() === 'codex:gpt-6.2-sol,antigravity:gemini-4-argon-high' && g1.avis[0].avis === 'reserve' && g1.avis[1].avis === 'favorable', 'avis de chaque moteur avec son modèle exact');
  vrai(g1.synthese.length === 3 && g1.synthese[0].commun && g1.synthese.filter(x => x.a_verifier).length === 2, 'synthèse : points fusionnés, dédoublonnés, isolés gardés « à vérifier »', JSON.stringify(g1.synthese));
  vrai(appels.every(o => o.run?.kind === 'deuxieme_avis'), 'appels du deuxième avis notés (part de quota d’Évolution)');
  vrai(db.raw.prepare(`SELECT COUNT(*) n FROM classement_usages WHERE tache = 'evolution:deuxieme_avis'`).get().n === 2, 'contributions du deuxième avis dans le classement');
  vrai((await DA({ sujet: 'changer le garde', texte: 'plan', ampleur: {} })).ok, 'zone sensible (garde) : accepté même sans ampleur');
  qd = true;
  const g2 = await DA({ sujet: 'refonte', texte: 'plan', ampleur: { fichiers: 9 } });
  vrai(g2.ok && g2.mode === 'reduit' && g2.avis.length === 1 && /quota/.test(g2.raisons.join()), 'quota d’Évolution dépassé : un seul moteur, tracé', JSON.stringify(g2));
  // Audit du 03/12 : moteurs filtrés (noms connus, un par famille, jamais le demandeur) ; quota relu à chaque appel.
  const fm = filtrerMoteursAvis(['codex', 'codex:m2', 'openai', 'gemini', 'claude', 'qwen', 'local', 'CODEX'], { demandeur: 'claude' });
  vrai(fm.sels.join() === 'codex:gpt-6.2-sol,antigravity:,lmstudio:' && fm.ecartes.some(x => /codex:m2/.test(x)) && fm.ecartes.some(x => /openai/.test(x)) && fm.ecartes.some(x => /claude.*demandeur/.test(x)), 'filtre des moteurs : codex, gemini, qwen ; ids libres et moteur du demandeur écartés', JSON.stringify(fm));
  vrai(filtrerMoteursAvis(['codex', 'claude'], { demandeur: 'codex' }).sels.join() === 'claude:', 'demandeur Codex : Codex écarté, Claude accepté');
  qd = false; appels.length = 0;
  const g3 = await DA({ sujet: 'refonte', texte: 'plan', ampleur: { fichiers: 9 }, moteurs: ['codex:m1', 'codex:m2', 'antigravity:x'] });
  vrai(!g3.ok && /écartés/.test(g3.refus || '') && appels.length === 0, 'moteurs libres (codex:m1, codex:m2…) refusés, aucun appel', JSON.stringify(g3));
  let mesures = 0;
  const DQ = createDeuxiemeAvis({ appeler: fauxAppeler({ codex: { texte: 'POINTS :\n- aucun\nAVIS : FAVORABLE' }, antigravity: { texte: 'POINTS :\n- aucun\nAVIS : FAVORABLE' } }, { delai: 5 }), quota: () => ({ depasse: ++mesures >= 2 }) });
  const q1 = await DQ({ sujet: 'refonte', texte: 'plan', ampleur: { fichiers: 9 } }), q2 = await DQ({ sujet: 'refonte', texte: 'plan', ampleur: { fichiers: 9 } });
  vrai(q1.mode === 'complet' && q2.mode === 'reduit' && mesures === 2, 'quota relu à chaque appel (pas figé)');
  const ix = readFileSync(join(ROOT, 'server', 'index.mjs'), 'utf8');
  vrai(/createDeuxiemeAvis\(\{[\s\S]{0,400}quota: \(\) => \{ try \{ return \{ depasse: !!pilote\.quotaMesure\(\)\.depasse \}/.test(ix), 'index.mjs : quota du deuxième avis mesuré à l’appel (pilote.quotaMesure)');
  { const rr = readFileSync(join(ROOT, 'server', 'routes-agents.mjs'), 'utf8'); vrai(/demandeur/.test(rr.slice(rr.indexOf('async function routeDeuxiemeAvis'))), 'route deuxieme_avis : moteur du demandeur transmis'); }
  vrai(estGrosChantier({ ampleur: { lignes_estimees: 300 } }).ok && !estGrosChantier({ ampleur: { lignes_estimees: 299, fichiers: 4 } }).ok, 'seuils : 300 lignes / 5 fichiers');
  const SANS = "const OUTILS_JACQUARD = new Set(('lire_fil noter_amelioration').split(' '));", AVEC = "const OUTILS_JACQUARD = new Set(('lire_fil deuxieme_avis').split(' '));";
  vrai(outilsDeuxiemeAvis(() => {}, () => {}, { source: SANS }).length === 0 && outilsDeuxiemeAvis(() => {}, () => {}, { source: AVEC }).length === 1, 'outil deuxieme_avis proposé seulement si le garde le connaît');
  vrai(RETIRES_LOCAL.includes('deuxieme_avis'), 'deuxieme_avis retiré aux modèles locaux');
  vrai(/`deuxieme_avis`/.test(readFileSync(join(ROOT, 'docs', 'capacites.md'), 'utf8')), 'docs/capacites.md cite deuxieme_avis');
  const ra = readFileSync(join(ROOT, 'server', 'routes-agents.mjs'), 'utf8');
  vrai(/if \(action === 'deuxieme_avis'\) return routeDeuxiemeAvis/.test(ra) && /from !== 'jacquard-next'/.test(ra), 'route /api/agent/deuxieme_avis : réservée au projet jacquard-next');

  // ================================================================== 5. Codage concurrent
  console.log('5. Codage concurrent');
  REG = { ...REG, relecture_croisee: { petit_lot_lignes: 1 }, codage_concurrent: { actif: true, moteurs: ['claude', 'codex'], gravites: ['bloquant'] } };
  const nextK = join(root, 'data', 'jacquard-next');
  const contexteK = '\n// contexte 1\n// contexte 2\n// contexte 3\n// contexte 4\n';
  writeFileSync(join(nextK, 'server', 'a.mjs'), 'export const a = 5;\n' + contexteK);
  g(['add', 'server/a.mjs'], nextK);
  g(['commit', '-qm', 'préparer la base des concurrents'], nextK);
  const fK = nouvelleFiche('Deux fichiers à corriger ensemble', 'bloquant');
  const K = P.lancerLot(fK);
  vrai(K.concurrents?.length === 2 && K.concurrents[0].groupe === K.concurrents[1].groupe && db.getThread(K.concurrents[1].thread_id).provider === 'codex', 'fiche bloquante : deux chantiers concurrents (Claude, Codex), même groupe', JSON.stringify(K));
  const [K1, K2] = K.concurrents;
  // Relectures : Codex reproche e.mjs au chantier Claude ; Claude ne reproche rien au chantier Codex.
  reponses = { codex: { texte: 'REMARQUES :\n- [server/e.mjs] valeur 7 arbitraire\nVERDICT : OK', modele: 'gpt-6.2-sol' }, antigravity: { texte: OKT, modele: 'gemini-4-argon-high' }, claude: { texte: OKT, modele: 'claude-sonnet-5' } };
  const dK1 = chantiers.dirDe(K1.thread_id); writeFileSync(join(dK1, 'server', 'a.mjs'), 'export const a = 7;\n' + contexteK); writeFileSync(join(dK1, 'server', 'e.mjs'), 'export const e = 7;\n'); g(['add', '-A'], dK1); g(['commit', '-qm', 'claude'], dK1);
  db.addRun({ project_id: 'jacquard-next', thread_id: K1.thread_id, task_id: K1.task_id, kind: 'tache', provider: 'claude', model: 'opus', modele_exact: 'claude-opus-5-5' }); db.updateTask(K1.task_id, { etat: 'fait' });
  const dK2 = chantiers.dirDe(K2.thread_id); writeFileSync(join(dK2, 'server', 'e.mjs'), 'export const e = 8;\n'); g(['add', '-A'], dK2); g(['commit', '-qm', 'codex'], dK2);
  db.addRun({ project_id: 'jacquard-next', thread_id: K2.thread_id, task_id: K2.task_id, kind: 'tache', provider: 'codex', model: 'gpt-5.5', modele_exact: 'gpt-5.5' }); db.updateTask(K2.task_id, { etat: 'fait' });
  await P.surTache(db.getTask(K1.task_id));
  await attendre(() => P.lot(K1.lot).etat === 'vert' ? 1 : null);
  vrai(P.lot(K1.lot).etat === 'vert', 'premier chantier vert : il attend l’autre (pas livré seul)', P.lot(K1.lot).etat);
  writeFileSync(join(nextK, 'server', 'a.mjs'), 'export const a = 5;\n' + contexteK + 'export const integration = true;\n');
  g(['add', 'server/a.mjs'], nextK);
  g(['commit', '-qm', 'modification indépendante dans next'], nextK);
  await P.surTache(db.getTask(K2.task_id));
  const comp = await attendre(() => db.raw.prepare(`SELECT * FROM evolution_lots WHERE groupe = ? AND compose_de IS NOT NULL`).get(K1.groupe), 10000);
  vrai(!!comp, 'deux versions vertes avec des parties différentes → composition dans un 3e chantier');
  const L3 = comp && await attendre(() => P.lot(comp.id).etat === 'livre' ? P.lot(comp.id) : null, 10000);
  vrai(L3?.etat === 'livre', 'composition retestée (un test à la fois) puis relue → livrée', comp && P.lot(comp.id).etat + ' ' + P.lot(comp.id).erreur);
  const nextA = g(['show', 'next:server/a.mjs']), nextE = g(['show', 'next:server/e.mjs']);
  vrai(nextA.includes('a = 7') && nextE.includes('e = 8'), 'meilleures parties : a.mjs du chantier Claude, e.mjs du chantier Codex (moins critiqué)', `${nextA} | ${nextE}`);
  vrai(['abandonne'].includes(P.lot(K1.lot).etat) && P.lot(K2.lot).etat === 'abandonne' && /composition/.test(P.lot(K1.lot).erreur), 'chantiers sources abandonnés et notés (parties reprises dans la composition)');
  vrai(nextA.includes('export const integration = true;'), 'la composition conserve la modification de next intégrée après le départ des sources', nextA);
  const cK = JSON.parse(L3?.contributions || '{}');
  const parM = Object.fromEntries((cK.code || []).map(x => [x.moteur, x]));
  vrai(parM['claude:']?.parties_gardees.join() === 'server/a.mjs' && parM['codex:']?.parties_gardees.join() === 'server/e.mjs' && parM['codex:'].modele_exact === 'codex:gpt-5.5', 'rapport du lot : parties de code gardées par moteur, avec le modèle exact', JSON.stringify(cK));
  vrai(maxTests === 1, `codage concurrent : tests toujours un par un (au plus ${maxTests})`);
  const uc = db.raw.prepare(`SELECT candidat, pos FROM classement_usages WHERE tache = 'evolution:code'`).all();
  vrai(uc.length === 2 && uc.every(u => u.pos > 0.3), 'contributions de code dans le classement', JSON.stringify(uc));
  // Audit du 03/12 : chaque chantier concurrent compte dans « simultanes » ; une seule place → un seul chantier.
  const KP = P.lancerLot(nouvelleFiche('Une seule place libre', 'bloquant'), { places: 1 });
  vrai(!KP.concurrents && !KP.groupe, 'codage concurrent : une seule place libre → un seul chantier (pas 2-3 hors plafond)', JSON.stringify(KP));
  const insLot = (fiche, groupe, etat, extra = {}) => Number(db.raw.prepare(`INSERT INTO evolution_lots(fiche, titre, thread_id, etat, branche, groupe, tests, audit, compose_de, cree_le, maj_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(fiche, 'lot concurrent', extra.thread_id || `fil-${Math.random().toString(16).slice(2)}`, etat, extra.branche || 'chantier/inexistant', groupe, JSON.stringify({ resultats: [{ test: 'scripts/test-a.mjs', ok: true }] }), JSON.stringify(extra.audit || { saute: true }), extra.compose_de ? JSON.stringify(extra.compose_de) : null, new Date().toISOString(), new Date().toISOString()).lastInsertRowid);
  // Aucun gardable (relecture non faite) : plus de lots verts orphelins, fiche rouverte.
  REG = { ...REG, codage_concurrent: { ...REG.codage_concurrent, composition: false } };
  const fN = nouvelleFiche('Aucune version gardable', 'bloquant'); fN.statut = 'en_cours';
  const nA = insLot(fN.id, 'gN', 'vert'), nB = insLot(fN.id, 'gN', 'vert');
  await P.livrer(P.lot(nA));
  vrai(P.lot(nA).etat === 'echec' && P.lot(nB).etat === 'abandonne' && fN.statut === 'nouveau', 'codage concurrent sans version gardable : états finaux (échec, abandonné), fiche rouverte', JSON.stringify({ a: P.lot(nA).etat, b: P.lot(nB).etat, f: fN.statut }));
  // Composition en échec sans repli : les sources en réserve sont abandonnées, fiche rouverte.
  REG = { ...REG, codage_concurrent: { ...REG.codage_concurrent, composition: true } };
  const fM = nouvelleFiche('Composition sans repli', 'bloquant'); fM.statut = 'en_cours';
  const mX = insLot(fM.id, 'gM', 'en_reserve'), mY = insLot(fM.id, 'gM', 'en_reserve');
  const mZ = insLot(fM.id, 'gM', 'verification', { compose_de: [mX, mY], thread_id: 'fil-sans-chantier' });
  db.raw.prepare(`INSERT INTO evolution_etat(k, v) VALUES (?, ?)`).run('groupe:gM', JSON.stringify({ compose: mZ, repli: null }));
  await P.verifier(P.lot(mZ));
  vrai(P.lot(mZ).etat === 'vide' && P.lot(mX).etat === 'abandonne' && P.lot(mY).etat === 'abandonne' && fM.statut === 'nouveau', 'composition en échec sans repli : sources « en_reserve » abandonnées (plus d’orphelins), fiche rouverte', JSON.stringify({ z: P.lot(mZ).etat, x: P.lot(mX).etat, y: P.lot(mY).etat, f: fM.statut }));
  const ec = enregistrerContributions(classement, { tache: 'relecture', contributions: [{ moteur: 'x:', modele_exact: 'x:y', statut: 'indisponible' }] });
  vrai(ec.length === 0, 'moteur indisponible : pas de contribution comptée');
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
