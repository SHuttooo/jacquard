// Pilote Évolution : lots vides « déjà corrigé » (04/12, bilan de la nuit 3). Le 04/12, la fiche c0d62a61064c a été
// lancée deux fois dans la journée : chaque chantier a trouvé le correctif déjà présent, l'a écartée sans commit, et le
// Pilote l'a rouverte en « nouveau » puis relancée — les deux places de la journée (mode essai) parties là-dessus.
//   (a) 0 commit + fiche écartée par le chantier → fiche « a_verifier » (preuve écrite), jamais relancée ;
//   (b) ce lot ne compte pas dans le plafond du mode essai, au plus VIDES_GRATUITS (2) par nuit ou journée (pas de boucle) ;
//   un lot sans commit dont la fiche N'EST PAS écartée garde l'ancien comportement (échec « vide », compté, fiche rouverte).
// Dépôt git, base et dossiers jetables, aucun modèle, aucun réseau.
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createCompetences } from '../server/competences.mjs';
import { createAutoAmelioration } from '../server/auto-amelioration.mjs';
import { createRetoursEvolution } from '../server/retours-evolution.mjs';
import { createPiloteEvolution, heureParis, lancesComptes, RAISON_DEJA, VIDES_GRATUITS, SUITE_GARDE } from '../server/pilote-evolution.mjs';
import { createChantiers, ENV_GIT_AGENT } from '../server/chantiers.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-lots-vides-'));
const root = join(dir, 'depot');
const env = { ...process.env, ...ENV_GIT_AGENT };
const g = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
// Heure de Paris h du 05/12/2026 (horodatage).
const parisA = h => { const d = Date.parse('2026-12-05T00:00:00Z'); for (let i = 0; i < 48; i++) { const t = d + i * 3600e3; if (heureParis(t) === h) return t; } return d; };

try {
  // ------------------------------------------------------------------ Pur
  check('lancesComptes : les vides « déjà corrigé » ne comptent pas, au plus 2', lancesComptes({ n: 3, vides: 1 }) === 2 && lancesComptes({ n: 4, vides: 4 }) === 2 && lancesComptes({ n: 0, vides: 0 }) === 0 && lancesComptes({ n: 2, vides: null }) === 2 && VIDES_GRATUITS === 2);

  // ------------------------------------------------------------------ Mise en place
  for (const d of ['server', 'scripts', 'config']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'data/\nnode_modules\n');
  writeFileSync(join(root, 'server', 'outil.mjs'), 'export const v = 1;\n');
  writeFileSync(join(root, 'config', 'protege.yaml'), "noyau:\n  - '^server/garde\\.mjs$'\n");
  for (const t of SUITE_GARDE) writeFileSync(join(root, t), '// garde\n');
  g(['init', '-q', '-b', 'master']); g(['add', '-A']); g(['commit', '-qm', 'base']);
  g(['branch', 'next']); g(['worktree', 'add', '-q', join(root, 'data', 'jacquard-next'), 'next']);
  const chantiers = createChantiers({ root });
  const db = openDb(join(dir, 'u.db'));
  db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
  const proj = db.createProject({ name: 'Projet essai', niveau: 'edition' });
  const bus = new EventEmitter();
  const runner = { bus, emit: ev => bus.emit('ev', ev), runTask: () => {}, chantiers };
  const evoDir = join(dir, 'next-donnees', 'evolution');
  let maintenant = parisA(10), maxE = 5;
  const autoAm = createAutoAmelioration({ db, competences: createCompetences({ root, dataDir: join(dir, 'data'), db }), runner, dossierEvolution: () => evoDir, maintenant: () => maintenant });
  const retours = createRetoursEvolution({ db, autoAm, runner, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc') }).brancher();
  const P = createPiloteEvolution({ db, runner, autoAm, retours, root, chantiers, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc'), maintenant: () => maintenant,
    reglages: () => ({ essai: { actif: true, par_nuit: 1, par_jour: 2, simultanes: 1 }, max_echecs: maxE, relecture: false, banc_interface: false }),
    executer: () => ({ code: 0, sortie: 'ok' }), essaiDemarrage: async () => ({ ok: true }) });

  const titres = ['Le total arrondit mal les centimes', 'La date du rappel est décalée d’un jour', 'Le résumé du fil coupe le dernier mot',
    'L’export CSV perd les accents', 'Le compteur de tâches reste à zéro', 'Le titre du projet ne se met pas à jour'];
  const fiches = titres.map(t => retours.signaler({ source: 'agent', titre: t, gravite: 'genant', project_id: proj.id })?.fiche).filter(Boolean);
  check('Six fiches « gênant » créées pour le mode essai', fiches.length === 6, JSON.stringify(fiches));
  const fiche = id => autoAm.fiches().find(f => f.id === id) || {};
  // Chantier qui ne commite rien ; ecarte = il écarte la fiche (comme noter_amelioration statut « ecarte »).
  const finirSansCommit = async (lance, ecarte, fil = lance.thread_id) => {
    if (ecarte) autoAm.suivreFiche(lance.fiche, { statut: 'ecarte', raison: 'déjà corrigé dans next : runner.mjs:1484 recalcule le dossier', thread_id: fil, par: 'agent' });
    db.updateTask(lance.task_id, { etat: 'fait' }); await P.surTache(db.getTask(lance.task_id));
    return P.lot(lance.lot);
  };

  // (a) Lot 1 : 0 commit, fiche écartée par le chantier.
  const p1 = P.passage({ origine: 'test' }); const l1 = p1.lances?.[0];
  check('Journée : premier chantier lancé', !!l1, JSON.stringify(p1));
  const L1 = await finirSansCommit(l1, true), F1 = fiche(l1.fiche);
  check('(a) lot vide « déjà corrigé » : état vide, raison RAISON_DEJA + ce que dit le chantier', L1.etat === 'vide' && L1.erreur.startsWith(RAISON_DEJA) && /runner\.mjs:1484/.test(L1.erreur), `${L1.etat} — ${L1.erreur}`);
  check('(a) fiche « a_verifier » (pas rouverte en « nouveau »), preuve chantier_sans_commit écrite', F1.statut === 'a_verifier' && F1.preuve_fermeture?.regle === 'chantier_sans_commit' && !!F1.preuve_fermeture?.le && F1.preuve_fermeture?.lot === l1.lot, JSON.stringify({ statut: F1.statut, preuve: F1.preuve_fermeture }));
  check('(a) fiche pas mise « à voir avec l’utilisateur », annotée deja_corrige', !F1.pilote?.a_voir && F1.pilote?.deja_corrige === true, JSON.stringify(F1.pilote));
  check('(a) historique : ecarte → a_verifier par le pilote', (F1.suivi || []).some(s => s.de === 'ecarte' && s.a === 'a_verifier' && s.par === 'pilote'), JSON.stringify(F1.suivi));

  // (b) Le lot vide ne compte pas : deux autres lots vides « déjà corrigé » dans la journée, puis un vrai.
  maintenant += 3600e3; const p2 = P.passage({ origine: 'test' }); const l2 = p2.lances?.[0];
  check('(b) le lot vide ne compte pas : un chantier est encore lancé', !!l2 && l2.fiche !== l1.fiche, JSON.stringify(p2));
  check('(a) la fiche écartée n’est jamais relancée', l2?.fiche !== l1.fiche);
  await finirSansCommit(l2, true);
  maintenant += 3600e3; const p3 = P.passage({ origine: 'test' }); const l3 = p3.lances?.[0];
  check('(b) deuxième lot vide : encore une place', !!l3, JSON.stringify(p3));
  await finirSansCommit(l3, true);
  maintenant += 3600e3; const p4 = P.passage({ origine: 'test' }); const l4 = p4.lances?.[0];
  check('(b) au plus 2 vides gratuits : le 3e compte, il reste une place (plafond 2)', !!l4, JSON.stringify(p4));
  await finirSansCommit(l4, true);
  maintenant += 3600e3; const p5 = P.passage({ origine: 'test' });
  check('(b) pas de boucle : plafond atteint après 4 lots vides (2 gratuits), message explicite', p5.rien && /plafond de 2 chantier\(s\) cette journée atteint \(2 lot\(s\) vide\(s\) « déjà corrigé » non comptés, au plus 2\)/.test(p5.info || ''), JSON.stringify(p5));
  check('Quatre fiches « a_verifier », aucune rouverte', [l1, l2, l3, l4].every(l => fiche(l.fiche).statut === 'a_verifier'));

  // Sans « ecarte » : ancien comportement (échec vide, compté, fiche rouverte en « nouveau »).
  maintenant = parisA(2) + 86400e3; // nuit suivante
  const n1 = P.passage({ origine: 'test' }); const ln = n1.lances?.[0];
  check('Nuit : un chantier lancé', !!ln, JSON.stringify(n1));
  const LN = await finirSansCommit(ln, false);
  check('Sans « ecarte » : échec « vide » classique, fiche rouverte en « nouveau »', LN.etat === 'vide' && LN.erreur === 'aucun commit dans le chantier' && fiche(ln.fiche).statut === 'nouveau', `${LN.etat} — ${LN.erreur} — ${fiche(ln.fiche).statut}`);
  maintenant += 3600e3; const n2 = P.passage({ origine: 'test' });
  check('… et ce lot-là compte : plafond de la nuit (1) atteint', n2.rien && /plafond de 1 chantier\(s\) cette nuit atteint$/.test(n2.info || ''), JSON.stringify(n2));

  // Écartée par UN AUTRE fil (relecture Codex, point 3) : ancien chemin, le lot compte.
  maintenant = parisA(10) + 86400e3; // journée suivante
  const j1 = P.passage({ origine: 'test' }); const lj = j1.lances?.[0];
  check('Journée 2 : un chantier lancé', !!lj, JSON.stringify(j1));
  const LJ = await finirSansCommit(lj, true, 'autre-fil-0000');
  check('Écartée par un autre fil : échec « vide » classique, fiche rouverte', LJ.etat === 'vide' && LJ.erreur === 'aucun commit dans le chantier' && fiche(lj.fiche).statut === 'nouveau', `${LJ.etat} — ${LJ.erreur} — ${fiche(lj.fiche).statut}`);

  // Les lots « déjà corrigé » ne comptent pas comme échecs (max_echecs, point 2) : la fiche du lot 1, rouverte, reste choisie.
  for (const x of autoAm.fiches()) if (x.statut === 'nouveau') autoAm.suivreFiche(x.id, { statut: 'ecarte', raison: 'hors de ce test (mise en place)', par: 'agent' });
  autoAm.suivreFiche(l1.fiche, { statut: 'nouveau', raison: 'nouvelle occurrence', par: 'agent' });
  maxE = 1; maintenant += 3600e3;
  const j2 = P.passage({ origine: 'test' });
  check('Lot « déjà corrigé » hors échecs : la fiche rouverte est relancée malgré max_echecs 1', j2.lances?.[0]?.fiche === l1.fiche, JSON.stringify(j2));
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
