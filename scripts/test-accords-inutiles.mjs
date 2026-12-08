// Fil « Corriger rapports TP3 et TP4 » du 04/12 (hors noyau) :
//  1. Carte validée exécutée dans le MÊME dossier que celui où l'agent l'a lancée (Q148 : jugée depuis donnees/tp-m2,
//     exécutée depuis la racine du projet → « can't open file »).
//  2. Lien de fichier cité par son seul nom (« TP3_M2_NOM.zip ») : retrouvé dans le dossier cité par le fil ; le dossier
//     s'affiche séparé du nom.
//  3. Consignes communes : lancer un script depuis son dossier ; lire soi-même la consigne d'un rendu ; supprimer ses
//     propres brouillons (corbeille du garde) au lieu de dire « je n'ai pas le droit ».
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, utimesSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { trouverFichier, dossiersCites } from '../server/trouver-fichier.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, ko = 0;
const check = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${d}` : ''); } };
const base = realpathSync(mkdtempSync(join(tmpdir(), 'jacquard-accords-inutiles-')));
const PR = join(base, 'projets', 'jacquard'), TP = join(PR, 'donnees', 'tp-m2'), REN = join(TP, 'rendu'), TMP = join(base, 'tmp');
for (const d of [REN, join(PR, 'donnees', 'autre'), TMP, join(base, 'dehors')]) mkdirSync(d, { recursive: true });

try {
  console.log('1 — trouver un fichier cité par son seul nom');
  writeFileSync(join(REN, 'TP3_M2_NOM.zip'), 'zip');
  writeFileSync(join(REN, 'TP4_M2_NOM.zip'), 'zip');
  const msg1253 = "Les deux zips sont créés, un par TP, dans `donnees/tp-m2/rendu/` :\n- `TP3_M2_NOM.zip` (305 Ko)\n- `TP4_M2_NOM.zip` (2,3 Mo)";
  check(trouverFichier(PR, 'TP3_M2_NOM.zip', [msg1253])?.chemin === 'donnees/tp-m2/rendu/TP3_M2_NOM.zip', 'message réel du 04/12 (12:51) : le zip est trouvé dans le dossier cité');
  check(trouverFichier(PR, 'donnees/tp-m2/rendu/TP4_M2_NOM.zip', [])?.par === 'tel quel', 'chemin complet : tel quel');
  check(trouverFichier(PR, 'TP4_M2_NOM.zip', [])?.chemin === 'donnees/tp-m2/rendu/TP4_M2_NOM.zip', 'sans indice : nom unique dans le projet');
  check(trouverFichier(PR, 'TP3_M2_NOM.zip', [`cd ${TP} && python3 faire_zips.py && ls -la rendu`])?.chemin === 'donnees/tp-m2/rendu/TP3_M2_NOM.zip', 'commande citée (cd /chemin/absolu) : retrouvé');
  writeFileSync(join(PR, 'donnees', 'autre', 'notes.md'), 'a'); writeFileSync(join(TP, 'notes.md'), 'b');
  utimesSync(join(PR, 'donnees', 'autre', 'notes.md'), new Date(), new Date()); utimesSync(join(TP, 'notes.md'), new Date(Date.now() - 864e5), new Date(Date.now() - 864e5));
  check(trouverFichier(PR, 'notes.md', ['voir `donnees/tp-m2/`'])?.chemin === 'donnees/tp-m2/notes.md', 'deux fichiers du même nom : celui du dossier cité');
  check(trouverFichier(PR, 'notes.md', [])?.chemin === 'donnees/autre/notes.md', 'deux fichiers du même nom, sans indice : le plus récent');
  writeFileSync(join(base, 'dehors', 'secret.txt'), 'x');
  check(trouverFichier(PR, 'secret.txt', [`regarde ${join(base, 'dehors')}/`]) === null, 'dossier cité HORS du projet : ignoré (rien hors projet)');
  check(trouverFichier(PR, '../dehors/secret.txt', []) === null, '« .. » refusé');
  check(trouverFichier(PR, 'absent.zip', [msg1253]) === null, 'fichier absent : null (la carte « n\'existe plus » reste juste)');
  check(dossiersCites([msg1253], PR).includes('donnees/tp-m2/rendu'), 'dossiers cités : donnees/tp-m2/rendu');

  console.log('2 — affichage et ouverture du lien (web/app.js), route du serveur');
  const app = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8'), idx = readFileSync(join(ROOT, 'server', 'index.mjs'), 'utf8');
  check(/<span class="fc-sep">&nbsp;· <\/span><span class="fc-dos"[^>]*>\$\{dos\}\/<\/span>/.test(app), 'dossier séparé du nom (« nom · dossier/ »), plus collé à la copie');
  check(/\/trouver\?chemin=/.test(app) && /openPreview\(pid, tr\.chemin\)/.test(app), 'lien cassé : le client demande au serveur de retrouver le fichier');
  check(/\\\/trouver\$\/\)\)\)/.test(idx) && /trouverFichier\(contexte\.projectDir\(m\[1\]\)/.test(idx), 'route /api/projects/<id>/trouver branchée');

  console.log('3 — carte validée exécutée dans le dossier de lancement de l\'agent');
  const { createAccords, dossierLancement } = await import(join(ROOT, 'server', 'accords.mjs'));
  check(dossierLancement(TP, { cwd: PR }) === TP && dossierLancement(join(TP, 'absent'), { cwd: PR }) === PR && dossierLancement('relatif', { cwd: PR }) === PR, 'dossier gardé seulement s\'il existe et est absolu, sinon le dossier du fil');
  writeFileSync(join(TP, 'faire_zip.py'), 'import zipfile, os\nos.makedirs("rendu", exist_ok=True)\nwith zipfile.ZipFile("rendu/essai.zip", "w") as z:\n    z.write("notes.md")\nprint("zip ok")\n');
  const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8')); const RULES = join(base, 'regles.yaml'); writeFileSync(RULES, YAML.stringify(regles));
  const ENV = { JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: 'auto', JACQUARD_SHELL: 'large', JACQUARD_DIRS: PR, JACQUARD_PROJET_DIR: PR, JACQUARD_TMP_DIR: TMP, JACQUARD_RULES: RULES, JACQUARD_LOG: '', JACQUARD_ASKLOG: '', JACQUARD_ALLOW: '', JACQUARD_SNAP: '', JACQUARD_VERSIONS: join(base, 'versions') };
  const vide = { prepare: () => ({ all: () => [], get: () => null, run: () => ({ changes: 0, lastInsertRowid: 1 }) }) };
  const A = createAccords({ db: { raw: vide, getThread: id => ({ id, project_id: 'jacquard' }) }, runner: { configGarde: () => ({ cwd: PR, env: { ...process.env, ...ENV } }), emit: () => {}, logActivity: () => {} }, root: ROOT });
  const py = spawnSync('python3', ['--version'], { encoding: 'utf8' });
  if (py.status !== 0) console.log('  (python3 absent ici : exécution réelle sautée)');
  else {
    const avec = await A.natif({ command: 'python3 faire_zip.py && ls rendu' }, { id: 148, outil: 'Bash', thread_id: 't1', detail: { cwd: TP } });
    check(avec.ok && /zip ok/.test(avec.sortie || '') && existsSync(join(REN, 'essai.zip')), 'Q148 rejouée avec le dossier noté par le garde : exécutée au bon endroit', JSON.stringify(avec).slice(0, 300));
    const sans = await A.natif({ command: 'python3 faire_zip.py && ls rendu' }, { id: 148, outil: 'Bash', thread_id: 't1', detail: {} });
    check(!sans.ok, 'sans dossier noté (ancienne carte) : comme avant, depuis la racine du projet → échec', JSON.stringify(sans).slice(0, 300));
  }
  const ra = readFileSync(join(ROOT, 'server', 'routes-agents.mjs'), 'utf8');
  check(/refusDAvance\(th, b\.tool_name, input, raisons\?\.cwd \|\| null\)/.test(ra) && /cwd: raisons\?\.cwd \|\| null/.test(ra), 'le dossier noté par le garde suit la carte (avant dépôt et à l\'exécution)');

  console.log('4 — consignes communes (prompts/jacquard.md)');
  // Lot 2 tokens (06/12) : les procédures détaillées sont dans prompts/jacquard-procedures.md (lire_skill « consignes-jacquard ») (lue à la demande).
  const socle = readFileSync(join(ROOT, 'prompts', 'jacquard.md'), 'utf8') + '\n' + readFileSync(join(ROOT, 'prompts', 'jacquard-procedures.md'), 'utf8');
  check(/Running a script you wrote: from the folder where you wrote it, `cd "<script folder>" && python3 script\.py …`, or by its absolute path/.test(socle), 'lancer un script depuis son dossier (cd "…" && …) ou chemin absolu');
  check(/Work to hand in .*read the instructions yourself.*chercher_mails.*learning platform.*Never end with "I have not read the subject/.test(socle), 'rendu : lire soi-même la consigne (cours, mails, Moodle), jamais « je n\'ai pas relu le sujet »');
  check(/Your own drafts and outputs .*delete them yourself.*bin.*Never in Suivi, Brut, _prive/.test(socle) && !/keep a reversible trace; delete nothing\./.test(socle), 'suppression de ses propres brouillons permise (corbeille), plus « ne supprime rien » sans nuance');

  console.log('5 — badge « Non vérifié » court et lisible (affichage seulement)');
  const { ligneBadge, resumeManque } = await import(join(ROOT, 'server', 'preuve.mjs'));
  const m2773 = "les zips ne sont pas présents dans les preuves du dossier (seule leur existence est vue, modifiés 11:58 avant ce tour) ; pas de preuve que le contenu de l'ancien zip TP3 et TP4 est à jour ; pas de vérification en image du TP4 ; sorties « ok/identiques » pas rattachées aux zips ; hors périmètre : `st";
  const b = ligneBadge({ verifie: false, manque: m2773, modele: 'claude haiku' }, { relance: true });
  check(!/`st|hors périmètre : `/.test(b) && (b.match(/`/g) || []).length % 2 === 0, 'message réel du 04/12 : plus de fragment coupé (« hors périmètre : `st »)', b);
  check(b.length < 330 && /\(\+3 autres points\)\. Le fil est relancé une fois pour apporter la preuve\./.test(b) && !/ — le fil/.test(b), 'une phrase courte, points restants comptés, relance dite en une phrase', b);
  check(resumeManque('tests rouges.') === 'tests rouges' && resumeManque('') === 'la preuve de ce qui est annoncé manque', 'manque court : inchangé');
  check(/ mot…$/.test(resumeManque('x'.repeat(30) + ' ' + 'mot '.repeat(80))) && !/ mo…$| m…$/.test(resumeManque('x'.repeat(30) + ' ' + 'mo '.repeat(3) + 'motlong '.repeat(40))), 'texte sans « ; » trop long : coupé à un mot entier, avec « … »');

  console.log('6 — accord en un clic : la carte change d\'état sur place, aucun message affiché');
  const appJs = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
  // Avis à l'agent après un clic (« [Demande Qn VALIDÉE par l’utilisateur] … ») : masqués par CONSIGNE_AGENT (commit 9176a88 du
  // fil Bourse, repris ici) ; gardés en base, l'agent les reçoit.
  const cRe = appJs.match(/const CONSIGNE_AGENT = (\/.+\/);/);
  const AVIS = cRe ? eval(cRe[1]) : null;
  check(!!AVIS && AVIS.test("[Demande Q148 validée par l’utilisateur, mais l'exécution a ÉCHOUÉ] « x ».\nRaison : y") && AVIS.test('[Demande Q149 validée par l’utilisateur et EXÉCUTÉE par Jacquard] « x ».\nRésultat : ok') && AVIS.test('[Demande Q3 VALIDÉE par l’utilisateur] « x ». Refais') && AVIS.test('[Demande Q4 REFUSÉE par l’utilisateur, depuis Windows] « x »') && !AVIS.test('Demande Q148 : peux-tu valider ?'), 'avis à l\'agent après un clic (validée, exécutée, échec, refusée) jamais affichés comme un message');
  check(/const memes = accordLignes\(meta\.accord\.id\);\s*if \(memes\.length && memes\[0\]\.id !== m\.id\) return '';/.test(appJs), 'une demande = une seule carte : « Accord donné », « Fait », « Échec » ne s\'ajoutent plus');
  check(/data-dq-rep="\$\{q\.id\}:oui">Autoriser<\/button>(\$\{q\.toujours \? `<button[^`]*data-dq-rep="\$\{q\.id\}:toujours"[^`]*` : ''\})?<button class="btn sm" data-dq-rep="\$\{q\.id\}:non">Refuser/.test(appJs) && /q\.differee && !q\.renforce && \(q\.type === 'permission' \|\| q\.type === 'suppression'\)/.test(appJs), 'carte ouverte : Autoriser / Refuser dans le fil (même route que « En attente de toi »)');
  const accJs = readFileSync(join(ROOT, 'server', 'accords.mjs'), 'utf8');
  check(/if \(oui && det\.renforce && String\(confirmation/.test(accJs) && !/data-dq-rep="\$\{q\.id\}:oui"[^`]*renforce/.test(appJs), 'action importante (confirmation renforcée) : jamais validée d\'un clic dans le fil');
} finally { try { rmSync(base, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
