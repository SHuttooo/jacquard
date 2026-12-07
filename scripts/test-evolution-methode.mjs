// Test ciblé : méthode d'Évolution (03/12/2026, analyse des fils du jour). Sans réseau ni modèle.
//   1. contrôle de fin : tests ciblés par défaut quand l'agent n'en a lancé aucun (fin-fiable controleTests parDefaut) ;
//   2. runner : dossier git du tour recalculé après le tour (chantier créé pendant le 1er tour), tests ciblés seulement
//      dans le chantier, dossier du carnet d'un fil de chantier en écriture ;
//   3. Antigravity : attente propre à un appel (fils de fond), bornée, sans lever les autres limites ;
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { controleTests } from '../server/fin-fiable.mjs';
import { createProtectionAgy } from '../server/agy-protection.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, ko = 0;
const t = (nom, v, info = '') => { if (v) { ok++; console.log('  ok  ', nom); } else { ko++; console.log('  ÉCHEC', nom, info); } };
const lire = f => readFileSync(join(ROOT, f), 'utf8');

console.log('1. Contrôle de fin : tests ciblés par défaut');
{
  const lances = [];
  const executer = async ({ commande }) => { lances.push(commande); return { commande, code: 0, vert: true, sortie: 'ok' }; };
  const R = { code: { commande_tests: null } };
  const a = await controleTests({ outils: [], dir: '/x', reglages: R, executer, detecter: false, parDefaut: 'node --no-warnings scripts/tests-cibles.mjs' });
  t('aucun test lancé par l’agent → la commande par défaut est relancée', !a.aucun && lances[0] === 'node --no-warnings scripts/tests-cibles.mjs', JSON.stringify(a));
  lances.length = 0;
  const b = await controleTests({ outils: [], dir: '/x', reglages: R, executer, detecter: false });
  t('sans commande par défaut : « aucun » comme avant', b.aucun === true && lances.length === 0);
  lances.length = 0;
  await controleTests({ outils: [{ name: 'Bash', input: { command: 'node scripts/test-x.mjs' } }], dir: '/x', reglages: R, executer, detecter: false, parDefaut: 'node scripts/tests-cibles.mjs' });
  t('l’agent a lancé ses tests : ce sont eux qui sont relancés, pas la commande par défaut', lances.length === 1 && lances[0] === 'node scripts/test-x.mjs', JSON.stringify(lances));
}

console.log('2. Runner : dossier du tour, tests ciblés, carnet');
{
  const r = lire('server/runner.mjs');
  t('dossier git du tour recalculé après le tour (chantier créé pendant le tour)', /const d = dossierGitFil\(thread\); if \(d && d !== dirGitTour\) \{ dirGitTour = d; gitAvant = null; \}/.test(r));
  const iRecalc = r.indexOf('if (d && d !== dirGitTour)'), iProg = r.indexOf('progresMesurable({ avant: gitAvant'), iFin = r.indexOf('const fin = await controlerFin(');
  t('… avant la mesure du progrès et le contrôle de fin', iRecalc > 0 && iRecalc < iProg && iRecalc < iFin);
  t('tests ciblés par défaut : seulement dans un chantier de jacquard-next, jamais dans la copie next', /testsCiblesParDefaut = \(thread, dir\) => \(thread\.project_id === PROJET_CHANTIERS && dir && dir !== contexte\.dossierTravail\(thread\.project_id\)/.test(r));
  t('controleTests reçoit parDefaut', /detecter: thread\.project_id !== PROJET_CHANTIERS, parDefaut: testsCiblesParDefaut\(thread, dirGit\)/.test(r));
  t('fil de chantier : dossier de son carnet dans les dossiers d’écriture', /\.\.\.\(dirCarnetChantier \? \[dirCarnetChantier\] : \[\]\)/.test(r) && /cheminCarnet\(\{ db, projectDir: contexte\.projectDir \}, thread\)/.test(r));
  t('fils/ des copies de travail ignoré par git', /^\/fils\/$/m.test(lire('.gitignore')));
  t('fils de fond d’Évolution : attente Antigravity de 15 min', /attenteAgy_s: project_id === PROJET_CHANTIERS && thread\.kind !== 'coordinateur' \? 900 : null/.test(r));
  t('agy-cli transmet l’attente propre à l’appel', /attente_max_s: agent\.attenteAgy_s \?\? null/.test(lire('server/providers/agy-cli.mjs')));
}

console.log('3. Antigravity : attente propre à un appel');
{
  const reg = { paralleles: 1, par_minute: 60, attente_max_s: 0 };
  const P = createProtectionAgy();
  const lib1 = await P.acquerir({ reglages: reg });
  let refus = null;
  try { await P.acquerir({ reglages: reg }); } catch (e) { refus = e.message; }
  t('attente du réglage (0 s) : refus clair tout de suite', /au plus 1 en même temps/.test(refus || ''), refus);
  setTimeout(() => lib1(), 200);
  let lib2 = null, err = null;
  try { lib2 = await P.acquerir({ reglages: reg, attente_max_s: 5 }); } catch (e) { err = e.message; }
  t('attente propre à l’appel (5 s) → il obtient son créneau quand l’autre se libère', typeof lib2 === 'function', err);
  let refus2 = null;
  try { await P.acquerir({ reglages: { ...reg, attente_max_s: 0 }, attente_max_s: -5 }); } catch (e) { refus2 = e.message; }
  t('une attente propre négative ne casse rien (refus clair)', /au plus 1 en même temps/.test(refus2 || ''), refus2);
  lib2?.();
  const Q = createProtectionAgy();
  let refus3 = null;
  try { const l = await Q.acquerir({ reglages: { ...reg, par_heure: 1 }, attente_max_s: 900 }); l(); await Q.acquerir({ reglages: { ...reg, par_heure: 1 }, attente_max_s: 900 }); } catch (e) { refus3 = e.message; }
  t('le rythme horaire reste un refus immédiat, même avec une longue attente', /rythme maximal atteint/.test(refus3 || ''), refus3);
}

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
