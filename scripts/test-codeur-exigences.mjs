// Méthode du codeur d'Évolution (08/12). Nuit du 07 au 08/12 : 5 lots sur 6 refusés étaient vraiment incomplets, et le
// Pilote demandait Opus pour les fiches difficiles mais le tour partait en « auto » (routage économe → Sonnet).
//   1. le codeur liste les exigences de la fiche avant de coder et les coche dans son bilan ;
//   2. une exigence NON FAIT (sans raison noyau / accord) renvoie le lot au codeur AVANT la relecture croisée ;
//   3. le moteur choisi par le Pilote est celui du tour (runTask reçoit sel), y compris en seconde passe ;
//   4. les relecteurs voient les exigences cochées.
// Dépôt git, base et dossiers jetables, faux moteurs, aucun réseau.
//   node scripts/test-codeur-exigences.mjs
import { copyFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { openDb } from '../server/db.mjs';
import { createChantiers, ENV_GIT_AGENT } from '../server/chantiers.mjs';
import { createPiloteEvolution, SUITE_GARDE, REGLAGES_PILOTE } from '../server/pilote-evolution.mjs';
import { lireExigences, exigencesManquantes, CONSIGNE_EXIGENCES } from '../server/exigences-lot.mjs';
import { promptRelecture, consigneSecondePasse } from '../server/relecture-croisee.mjs';

let ok = 0, ko = 0;
const vrai = (c, nom, info = '') => { if (c) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom} ${String(info).slice(0, 400)}`); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const attendre = async (f, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const x = f(); if (x) return x; await sleep(25); } return f(); };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-codeur-exig-'));

try {
  console.log('1. Exigences (pur)');
  const bilan = '**E1 : FAIT** — commit abc, test-x\n- E2 : NON FAIT — pas eu le temps\nE3 : ÉCARTÉE — déjà dans next (f339a1ff)\nE4 : NON FAIT — touche le noyau (server/garde.mjs)';
  const ex = lireExigences(bilan);
  vrai(ex.map(e => `${e.id}:${e.etat}`).join() === 'E1:fait,E2:non_fait,E3:ecartee,E4:non_fait', 'lit FAIT / NON FAIT / ÉCARTÉE (gras, puces)', JSON.stringify(ex));
  vrai(exigencesManquantes(ex).map(e => e.id).join() === 'E2', 'NON FAIT sans raison acceptable → manquante ; « noyau » accepté');
  vrai(!lireExigences('Bilan : tout est corrigé.').length, 'bilan sans liste → aucune exigence lue (pas de faux renvoi)');
  vrai(/TOUTES ses exigences/.test(CONSIGNE_EXIGENCES) && /constat ET de la piste/.test(CONSIGNE_EXIGENCES), 'consigne : toutes les exigences, constat ET piste');
  vrai(/Exigences cochées par le codeur/.test(promptRelecture({ fiche: { id: 'f', titre: 't', exigences: 'E1 : FAIT — x' }, morceau: '+a' })), 'relecteurs : exigences cochées dans l’invite');
  vrai(!/Exigences cochées/.test(promptRelecture({ fiche: { id: 'f', titre: 't' }, morceau: '+a' })), 'relecteurs : rien quand le codeur n’a pas coché');
  vrai(/UNE PAR UNE/.test(consigneSecondePasse({ fusion: [{ texte: 'x', moteurs: ['codex'], commune: false }] })), 'seconde passe : remarques traitées une par une, chacune avec son test');
  vrai(REGLAGES_PILOTE.codeur.defaut === 'claude:opus', 'codeur par défaut : Opus');

  console.log('2. Pilote');
  const root = join(dir, 'depot');
  const env = { ...process.env, ...ENV_GIT_AGENT };
  const g = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  for (const s of ['server', 'scripts', 'config']) mkdirSync(join(root, s), { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'data/\nnode_modules\n');
  for (const f of ['a', 'b']) writeFileSync(join(root, 'server', `${f}.mjs`), `export const ${f} = 1;\n`);
  writeFileSync(join(root, 'config', 'protege.yaml'), "noyau:\n  - '^server/garde\\.mjs$'\n");
  for (const t of ['a', ...SUITE_GARDE.map(x => x.replace(/^scripts\/test-|\.mjs$/g, ''))]) writeFileSync(join(root, 'scripts', `test-${t}.mjs`), '// test\n');
  copyFileSync(new URL('./tester-avant-correctif.mjs', import.meta.url), join(root, 'scripts', 'tester-avant-correctif.mjs'));
  g(['init', '-q', '-b', 'master']); g(['add', '-A']); g(['commit', '-qm', 'base']);
  g(['branch', 'next']); g(['worktree', 'add', '-q', join(root, 'data', 'jacquard-next'), 'next']);
  const chantiers = createChantiers({ root });
  const db = openDb(join(dir, 'j.db'));
  db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
  const evoDir = join(dir, 'evolution'); mkdirSync(evoDir, { recursive: true });
  const fiches = [];
  const nouvelleFiche = titre => { const f = { id: Math.random().toString(16).slice(2, 14).padEnd(12, '0'), titre, gravite: 'genant', statut: 'nouveau', constat: titre, proposition: 'faire A et B' }; fiches.push(f); writeFileSync(join(evoDir, `${f.id}.json`), JSON.stringify(f)); return f; };
  const autoAm = { fiches: () => fiches, suivreFiche: (id, o) => { const f = fiches.find(x => x.id === id); if (f) f.statut = o.statut; return { ok: true }; } };
  const runTasks = [];
  const runner = { planFil: { lire: () => ({ items: [{ texte: 'E1 Corriger la valeur' }] }) }, emit: () => {}, runTask: (id, o) => { runTasks.push({ id, sel: o?.sel || null }); }, chantiers, logActivity: () => {} };
  const appels = [];
  const OKT = 'REMARQUES :\n- aucune\nVERDICT : OK';
  let REG = { essai: { actif: false }, relecture_croisee: { petit_lot_lignes: 1 }, preuve_avant_correctif: false, tri: { actif: false } };
  const P = createPiloteEvolution({ db, runner, autoAm, root, chantiers, dossierEvolution: () => evoDir, reglages: () => REG, typesFournisseurs: () => ({ claude: 'claude-cli', codex: 'codex-cli', antigravity: 'agy-cli' }),
    executer: async (cmd, args, o) => {
      if (!REG.preuve_avant_correctif) return { code: 0, sortie: 'ok' };
      const r = spawnSync(cmd, args, { cwd: o.cwd, encoding: 'utf8' });
      return { code: r.status, sortie: r.stdout + r.stderr };
    }, essaiDemarrage: async () => ({ ok: true, sante: true }),
    appelerMoteur: async o => { appels.push(o); await sleep(10); return { ok: true, texte: OKT, modele_exact: `${o.selection.split(':')[0]}:m` }; } });
  const coder = (L, contenu, bilanTexte) => {
    const d1 = chantiers.dirDe(L.thread_id); writeFileSync(join(d1, 'server', 'a.mjs'), contenu); g(['add', '-A'], d1); g(['commit', '-qm', 'correction'], d1);
    const t = db.getTask(P.lot(L.lot).task_id);
    db.addRun({ project_id: 'jacquard-next', thread_id: L.thread_id, task_id: t.id, kind: 'tache', provider: 'claude', model: 'opus', modele_exact: 'claude-opus-5-5', input_tokens: 10, output_tokens: 10 });
    if (bilanTexte) db.addMessage({ thread_id: L.thread_id, role: 'assistant', author: 'claude', content: bilanTexte });
    return db.updateTask(t.id, { etat: 'fait' });
  };

  // a) premier tour : runTask reçoit le moteur choisi (Opus), la consigne demande les exigences.
  const fA = nouvelleFiche('La valeur de a.mjs est fausse');
  const LA = P.lancerLot(fA);
  vrai(runTasks.at(-1)?.sel === 'claude:opus', 'premier tour : runTask reçoit le moteur du Pilote (claude:opus), plus « auto »', JSON.stringify(runTasks));
  const consA = db.getTask(P.lot(LA.lot).task_id).consigne;
  vrai(/0\. EXIGENCES/.test(consA) && /E1 : FAIT/.test(consA), 'consigne du lot : exigences avant de coder, bilan coché', consA.slice(0, 300));

  // b) bilan avec une exigence NON FAIT → seconde passe AVANT la relecture (aucun relecteur appelé).
  coder(LA, 'export const a = 2;\n', 'Bilan\nE1 : FAIT — commit x, test-a\nE2 : NON FAIT — pas trouvé où');
  await P.surTache(db.getTask(P.lot(LA.lot).task_id));
  const xA = await attendre(() => { const l = P.lot(LA.lot); return l.etat === 'travail' && JSON.parse(l.audit || '{}').statut === 'seconde_passe' ? l : null; });
  vrai(!!xA && !appels.some(o => o.run?.thread_id === LA.thread_id), 'exigence NON FAIT → seconde passe, sans appeler les relecteurs', JSON.stringify({ etat: P.lot(LA.lot).etat, audit: P.lot(LA.lot).audit, appels: appels.length }));
  const t2 = db.getTask(P.lot(LA.lot).task_id);
  vrai(/E2 NON FAIT/.test(t2.consigne) && /UNE PAR UNE/.test(t2.consigne), 'consigne de seconde passe : l’exigence manquante, une par une', t2.consigne.slice(0, 400));
  vrai(runTasks.at(-1)?.sel === 'claude:opus' && runTasks.at(-1)?.id === t2.id, 'seconde passe : même moteur que le premier tour', JSON.stringify(runTasks.at(-1)));
  vrai(JSON.parse(P.lot(LA.lot).audit).exigences?.manquantes?.join() === 'E2', 'audit du lot : exigences comptées (manquantes notées)');

  // c) seconde passe : tout FAIT → relecture croisée, exigences montrées aux relecteurs → vert.
  coder(LA, 'export const a = 3;\n', 'Bilan\nE1 : FAIT — commit x\nE2 : FAIT — commit y, test-a');
  await P.surTache(db.getTask(P.lot(LA.lot).task_id));
  const vA = await attendre(() => ['livre', 'vert'].includes(P.lot(LA.lot).etat) ? P.lot(LA.lot) : null);
  const pa = appels.filter(o => o.run?.thread_id === LA.thread_id);
  vrai(!!vA && pa.length >= 1, 'toutes les exigences faites → relecture croisée lancée → lot vert', JSON.stringify({ etat: P.lot(LA.lot).etat, n: pa.length }));
  vrai(pa.every(o => /Exigences cochées par le codeur/.test(o.prompt) && /E2 : FAIT/.test(o.prompt)), 'relecteurs : exigences cochées dans l’invite');

  // d) NON FAIT pour une raison noyau → pas de renvoi, relecture directe.
  const fB = nouvelleFiche('La valeur de b.mjs est fausse');
  const LB = P.lancerLot(fB);
  const avantB = appels.length;
  coder(LB, 'export const a = 4;\n', 'E1 : FAIT — commit z\nE2 : NON FAIT — touche le noyau (server/garde.mjs), proposé à part');
  await P.surTache(db.getTask(P.lot(LB.lot).task_id));
  await attendre(() => appels.length > avantB);
  vrai(appels.length > avantB && JSON.parse(P.lot(LB.lot).audit || '{}').statut !== 'seconde_passe', 'NON FAIT pour raison noyau → relecture directe, pas de renvoi');

  // Parcours réel avec preuves activées : le même diff est refusé pour E6 fictive, puis accepté avec sa matrice.
  REG = { ...REG, preuve_avant_correctif: true };
  for (const valide of [false, true]) {
    const debut = Date.now();
    const L = P.lancerLot(nouvelleFiche('Corriger la valeur témoin'));
    const test = 'scripts/test-valeur.mjs';
    writeFileSync(join(chantiers.dirDe(L.thread_id), test), "import assert from 'node:assert/strict'; import {a} from '../server/a.mjs'; assert.equal(a, 42);\n");
    const refs = 'server/a.mjs:1 ' + test;
    const bilan = ['E1 : FAIT — ' + refs, ...Array.from({ length: 6 }, (_, i) => 'A' + (i + 1) + ' : affectation constante sans entrée ni effets externes')];
    if (!valide) bilan.push('E6 : FAIT — sans modification');
    await P.surTache(coder(L, 'export const a = 42;\n', bilan.join('\n')));
    const lot = P.lot(L.lot);
    if (!valide) vrai(lot.etat === 'echec' && /E6/.test(lot.erreur) && !appels.some(o => o.run?.thread_id === L.thread_id), 'E6 sans ligne refusée avant tout appel', lot.erreur);
    else {
      const ms = Date.now() - debut;
      vrai(JSON.parse(lot.tests || '{}').preuve?.ok && ms < 300000, 'Lot valide avec matrice et mutation réelle en ' + ms + ' ms', lot.erreur);
    }
  }

  // e) réglage : codeur Sonnet par défaut si l’utilisateur le veut.
  REG = { ...REG, codeur: { defaut: 'claude:sonnet', difficile: 'claude:opus' } };
  const fC = nouvelleFiche('La valeur de c.mjs est fausse');
  P.lancerLot(fC);
  vrai(runTasks.at(-1)?.sel === 'claude:sonnet', 'evolution.codeur.defaut: claude:sonnet → tour en Sonnet (réglage respecté)', JSON.stringify(runTasks.at(-1)));
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
