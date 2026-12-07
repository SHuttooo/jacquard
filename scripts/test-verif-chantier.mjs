// Vérificateur d'une tâche de jacquard-next (1/12) : il lit le chantier de CETTE tâche (lecture seule), pas les autres.
// Avant : « Non vérifié : le code et les commits du chantier sont hors des dossiers que je peux lire », tâche bloquée et
// carte « il faut ton avis » au matin (passages de nuit « erreurs et refus évitables » #29 et #34).
// Lancer : node --no-warnings scripts/test-verif-chantier.mjs
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import YAML from 'yaml';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
const dir = mkdtempSync(join(tmpdir(), 'jacquard-verif-ch-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i.slice(0, 600) : JSON.stringify(i).slice(0, 600)); } };

process.env.JACQUARD_TEST_DIR = join(dir, 'unit'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });
const { openDb } = await imp('db.mjs');
const { createContexte } = await imp('contexte.mjs');
const { createRunner } = await imp('runner.mjs');
const { createArchive } = await imp('archive.mjs');
const { idCourt } = await imp('chantiers.mjs');
const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'j.db'));
if (!db.getProject('jacquard')) db.createProject({ id: 'jacquard', name: 'Jacquard', parent_id: null });
db.raw.prepare(`UPDATE projects SET kind = 'racine', owner_id = 'proprio' WHERE id = 'jacquard'`).run();
if (!db.getProject('jacquard-next')) db.createProject({ id: 'jacquard-next', name: 'Jacquard — version suivante', parent_id: 'jacquard' });
db.raw.prepare(`UPDATE projects SET kind = 'code' WHERE id = 'jacquard-next'`).run();
const contexte = createContexte({ root: ROOT, projetsDir: join(dir, 'projets'), db, getRegles: () => regles });
const prov = { claude: { id: 'claude', nom: 'Claude', type: 'claude-cli', modele_defaut: 'sonnet', status: async () => ({ ok: true }) } };
const runner = createRunner({ db, archive: createArchive({ localDir: join(process.env.JACQUARD_TEST_DIR, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ list: Object.values(prov), byId: prov, abonnements: {} }), root: ROOT, token: 'x', port: 1 });
mkdirSync(contexte.projectDir('jacquard-next'), { recursive: true });

// Deux tâches de jacquard-next, chacune avec son chantier.
const thA = db.createThread({ project_id: 'jacquard-next', title: 'Nuit : erreurs et refus évitables' });
const thB = db.createThread({ project_id: 'jacquard-next', title: 'Autre fil' });
const chA = join(ROOT, 'data', 'chantiers', idCourt(thA.id)), chB = join(ROOT, 'data', 'chantiers', idCourt(thB.id));
mkdirSync(chA, { recursive: true }); mkdirSync(chB, { recursive: true });
const nextDir = join(ROOT, 'data', 'jacquard-next'); mkdirSync(join(nextDir, 'donnees', 'evolution'), { recursive: true });
const lus = a => String(a.env?.JACQUARD_READ_DIRS || '').split(';').filter(Boolean);
const ecrits = a => String(a.env?.JACQUARD_DIRS || '').split(';').filter(Boolean);

const verif = runner.apercuAgent({ id: 'verif', incognito: 1, project_id: 'jacquard-next', fil_verifie: thA.id });
check('vérificateur : lit le chantier de la tâche vérifiée', lus(verif).includes(chA), lus(verif));
check('vérificateur : le chantier est dans ses dossiers additionnels (--add-dir)', (verif.addDirs || []).includes(chA), verif.addDirs);
check('vérificateur : pas le chantier d’une autre tâche', !lus(verif).includes(chB) && !(verif.addDirs || []).includes(chB), lus(verif));
check('vérificateur : lit aussi la copie next (fiches de la tâche)', lus(verif).includes(nextDir), lus(verif));
check('vérificateur : pas tous les chantiers d’un coup', !lus(verif).includes(join(ROOT, 'data', 'chantiers')), lus(verif));
check('vérificateur : jamais en écriture dans le chantier', !ecrits(verif).some(d => d === chA || d.startsWith(chA)), ecrits(verif));
check('vérificateur : pas de chantier à lui (pas d’écriture git)', !verif.env?.JACQUARD_CHANTIER, verif.env?.JACQUARD_CHANTIER);

// Le garde (inchangé) suit ces dossiers : lecture du chantier vérifié permise, celle d'un autre chantier refusée.
const { spawnSync } = await import('node:child_process');
const { writeFileSync } = await import('node:fs');
writeFileSync(join(chA, 'livre.mjs'), 'export const x = 1;'); writeFileSync(join(chB, 'autre.mjs'), 'export const y = 2;');
const garde = (ag, tool_name, tool_input) => /"deny"/.test(spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name, tool_input, cwd: contexte.dossierTravail('jacquard-next') }), env: { ...process.env, ...ag.env, JACQUARD_LOG: '' }, encoding: 'utf8' }).stdout) ? 'refus' : 'ok';
check('garde : Read du chantier vérifié permis', garde(verif, 'Read', { file_path: join(chA, 'livre.mjs') }) === 'ok');
check('garde : Grep dans le chantier vérifié permis', garde(verif, 'Grep', { pattern: 'x', path: chA }) === 'ok');
writeFileSync(join(nextDir, 'donnees', 'evolution', 'f.json'), '{}');
check('garde : Read d’une fiche de la copie next permis', garde(verif, 'Read', { file_path: join(nextDir, 'donnees', 'evolution', 'f.json') }) === 'ok');
check('garde : écriture dans la copie next refusée', garde(verif, 'Write', { file_path: join(nextDir, 'donnees', 'evolution', 'f.json'), content: 'x' }) === 'refus');
check('garde : Read d’un autre chantier refusé', garde(verif, 'Read', { file_path: join(chB, 'autre.mjs') }) === 'refus');
check('garde : écriture dans le chantier vérifié refusée', garde(verif, 'Write', { file_path: join(chA, 'livre.mjs'), content: 'x' }) === 'refus');

const sans = runner.apercuAgent({ id: 'verif', incognito: 1, project_id: 'jacquard-next' });
check('vérificateur sans tâche liée : comme avant (aucun chantier ni copie next lisible)', !lus(sans).some(d => d.includes(join('data', 'chantiers')) || d === nextDir), lus(sans));
const autreProjet = runner.apercuAgent({ id: 'verif', incognito: 1, project_id: 'jacquard', fil_verifie: thA.id });
check('vérificateur hors jacquard-next : aucun chantier lisible', !lus(autreProjet).includes(chA) && !(autreProjet.addDirs || []).includes(chA), lus(autreProjet));
const absent = runner.apercuAgent({ id: 'verif', incognito: 1, project_id: 'jacquard-next', fil_verifie: 'fil-sans-chantier-0000' });
check('tâche sans chantier : rien d’ajouté', !lus(absent).some(d => d.includes('fil-sans')), lus(absent));
const pasVerif = runner.apercuAgent({ ...db.getThread(thB.id), fil_verifie: thA.id });
check('un fil ordinaire ne gagne rien avec fil_verifie', !lus(pasVerif).includes(chA) || lus(pasVerif).includes(join(ROOT, 'data', 'chantiers')), lus(pasVerif));

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
