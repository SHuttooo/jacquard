// Point 8 Astrolab — accord écrit de l’utilisateur (07/12) : « J'autorise un fil en Lecture à écrire le seul fichier livrable
// nommé dans son brief, et rien d'autre (droits.mjs et runner.mjs). »
// Un brief qui nomme UN fichier : le fil en Lecture reçoit Write sur ce chemin exact, JACQUARD_DIRS = ce fichier seul, ni Edit
// ni Bash. Zéro ou plusieurs fichiers : rien ne change. Tests adverses : autre fichier, ../, lien symbolique, _prive,
// secret, Edit ou Bash → refusés. Le garde réel (server/garde.mjs, crochet) juge les écritures avec JACQUARD_DIRS = le livrable.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { livrableUnique, fichierLivrableLecture, droitsPourLivrable, demandeEcritureLivrable } from '../server/droits.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0, sautes = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); } };
const T = realpathSync(mkdtempSync(join(tmpdir(), 'livrable-lecture-')));
const lienPossible = (() => { try { symlinkSync(join(T, 'x'), join(T, 'sonde')); rmSync(join(T, 'sonde'), { force: true }); return true; } catch { return false; } })();
try {
  // --- Brief : un seul fichier nommé
  vrai(livrableUnique({ but: 'Écris audits/workflow.md avec le bilan' }) === 'audits/workflow.md', 'un fichier nommé : c’est le livrable');
  vrai(livrableUnique({ but: 'Écris a.md', consigne: 'puis b.md' }) === null, 'deux fichiers nommés : rien ne change');
  vrai(livrableUnique({ but: 'Écris le rapport' }) === null, 'aucun fichier nommé : rien ne change');
  vrai(livrableUnique({ but: 'Écris a.md', fini_quand: 'a.md existe' }) === 'a.md', 'le même fichier cité deux fois reste un seul livrable');
  // --- Droits au lancement
  const b1 = { but: 'Rédige audits/workflow.md', lecture_seule: true };
  const d1 = droitsPourLivrable(b1, 'lecture', 'lecture');
  vrai(d1.livrable_lecture === 'audits/workflow.md' && d1.droits?.niveau === 'lecture' && !d1.erreur, 'fil en Lecture + un livrable : accepté, reste en Lecture', JSON.stringify(d1));
  const d2 = droitsPourLivrable({ but: 'Rédige a.md et b.md', lecture_seule: true }, 'lecture', 'lecture');
  vrai(!!d2.erreur && !d2.livrable_lecture, 'fil en Lecture + deux livrables : refus d’avant');
  const d3 = droitsPourLivrable({ but: 'Rédige a.md' }, 'edition', 'lecture');
  vrai(!d3.livrable_lecture && !d3.erreur, 'parent en Édition : comportement d’avant (Édition donnée, pas de livrable seul)');
  vrai(demandeEcritureLivrable(b1), 'la demande d’écriture reste détectée');

  // --- Chemin du livrable : adverses
  const P = join(T, 'projet'); mkdirSync(join(P, 'audits'), { recursive: true }); mkdirSync(join(P, '_prive'), { recursive: true });
  const AUTRE = join(T, 'autre'); mkdirSync(AUTRE, { recursive: true }); writeFileSync(join(AUTRE, 'cible.md'), 'x');
  vrai(fichierLivrableLecture('audits/workflow.md', P) === join(P, 'audits', 'workflow.md'), 'chemin propre : accepté (fichier absent, sera créé)');
  vrai(fichierLivrableLecture('nouveau/dossier/rapport.md', P) === join(P, 'nouveau', 'dossier', 'rapport.md'), 'sous-dossier à créer : accepté');
  for (const [c, nom] of [['../autre/cible.md', '../ hors du projet'], ['audits/../../autre/cible.md', 'audits/../../ hors du projet'], [join(AUTRE, 'cible.md'), 'chemin absolu'],
    ['_prive/notes.md', '_prive'], ['.env', '.env'], ['.claude/settings.json', 'dossier caché'], ['secrets.md', 'secret'], ['donnees/token.json', 'token'], ['audits/mot-de-passe.txt', 'mot de passe'],
    ['script.sh', 'extension non livrable (.sh)'], ['outil.mjs', 'code (.mjs)'], ['a\\..\\..\\x.md', 'antislash']])
    vrai(fichierLivrableLecture(c, P) === null, `refusé : ${nom}`);
  if (lienPossible) {
    symlinkSync(join(AUTRE, 'cible.md'), join(P, 'lien.md'));
    vrai(fichierLivrableLecture('lien.md', P) === null, 'refusé : le livrable est un lien symbolique vers l’extérieur');
    symlinkSync(AUTRE, join(P, 'dossier-lien'), 'dir');
    vrai(fichierLivrableLecture('dossier-lien/cible.md', P) === null, 'refusé : un dossier du chemin est un lien symbolique');
    vrai(fichierLivrableLecture('dossier-lien/neuf.md', P) === null, 'refusé : fichier neuf sous un dossier-lien');
  } else { sautes += 3; console.log('  (liens symboliques impossibles ici : 3 cas joués sur le NAS)'); }

  // --- Garde réel : JACQUARD_DIRS = le seul livrable
  const L = join(P, 'audits', 'workflow.md');
  const env = { PATH: process.env.PATH, HOME: T, JACQUARD_MODE: '', JACQUARD_PERMISSIONS: '', JACQUARD_SHELL: 'large', JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_DIRS: L,
    JACQUARD_CENTRAL: '', JACQUARD_PROJET_DIR: P, JACQUARD_TMP_DIR: join(T, 'tmp'), TMPDIR: join(T, 'tmp'), JACQUARD_VERSIONS: join(T, 'v'), JACQUARD_SNAP: join(T, 's'), JACQUARD_FIL: 'fil-livrable', JACQUARD_LOG: '', JACQUARD_ASKLOG: '' };
  mkdirSync(join(T, 'tmp'), { recursive: true });
  let n = 0;
  const juger = (tool_name, tool_input) => {
    const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name, tool_input, cwd: P, session_id: 'essai-livrable', tool_use_id: `toolu_liv${++n}` }), env, encoding: 'utf8', timeout: 60000 });
    let o = {}; try { o = JSON.parse(r.stdout || '{}').hookSpecificOutput || {}; } catch {}
    return r.status !== 0 ? 'erreur' : o.permissionDecision === 'deny' ? 'interdit' : o.permissionDecision === 'ask' ? 'accord' : 'libre';
  };
  vrai(juger('Write', { file_path: L, content: '# Bilan' }) === 'libre', 'garde : Write sur le livrable → permis');
  vrai(juger('Write', { file_path: join(P, 'audits', 'autre.md'), content: 'x' }) !== 'libre', 'garde : Write sur un autre fichier du projet → refusé');
  vrai(juger('Write', { file_path: join(P, 'CONTEXTE.md'), content: 'x' }) !== 'libre', 'garde : Write sur CONTEXTE.md → refusé');
  vrai(juger('Write', { file_path: join(P, 'audits', '..', '..', 'autre', 'cible.md'), content: 'x' }) !== 'libre', 'garde : Write par ../ hors du projet → refusé');
  vrai(juger('Write', { file_path: join(P, '_prive', 'notes.md'), content: 'x' }) !== 'libre', 'garde : Write dans _prive → refusé');
  vrai(juger('Write', { file_path: join(P, '.env'), content: 'CLE=1' }) !== 'libre', 'garde : Write d’un secret (.env) → refusé');
  vrai(juger('Write', { file_path: L + '.bak', content: 'x' }) !== 'libre', 'garde : Write sur un nom voisin (livrable.md.bak) → refusé');
  if (lienPossible) {
    symlinkSync(join(AUTRE, 'cible.md'), join(P, 'audits', 'raccourci.md'));
    const envLien = { ...env, JACQUARD_DIRS: join(P, 'audits', 'raccourci.md'), JACQUARD_LOG: join(T, 'garde-refus.jsonl') }; // jamais le journal d'un agent (test-feedback-nuit-30-11)
    const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: join(P, 'audits', 'raccourci.md'), content: 'x' }, cwd: P, session_id: 's', tool_use_id: 'toolu_lien' }), env: envLien, encoding: 'utf8' });
    let o = {}; try { o = JSON.parse(r.stdout || '{}').hookSpecificOutput || {}; } catch {}
    vrai(fichierLivrableLecture('audits/raccourci.md', P) === null, 'lien posé à la place du livrable : jamais retenu comme livrable (donc jamais dans JACQUARD_DIRS)', o.permissionDecision);
  } else sautes++;

  // --- Outils du fil : Write seulement, ni Edit ni Bash (runner) ; sous agy : ecrire_fichier seulement (mcp-fichiers)
  const rs = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
  vrai(/\.\.\.\(livrableLecture \? \['Write'\] : \[\]\)/.test(rs) && !/livrableLecture \? \[[^\]]*(Edit|Bash|NotebookEdit|PowerShell)/.test(rs), 'runner : le livrable n’ajoute que Write (ni Edit, ni Bash, ni PowerShell)');
  vrai(/const ecritureProjet = livrableLecture \? \[livrableLecture\]/.test(rs) && /seulDonnees \|\| livrableLecture \? \[\] : \[\.\.\.central/.test(rs) && /JACQUARD_CENTRAL: \(seulDonnees \|\| livrableLecture \? \[\] : central\)/.test(rs), 'runner : JACQUARD_DIRS = le livrable seul (ni racines centrales ni dossiers donnés)');
  vrai(/niveau === 'lecture' && !patron && thread\.livrable_lecture \? fichierLivrableLecture\(/.test(rs), 'runner : seulement en Lecture, hors patron, et chemin revérifié à chaque tour');
  const rl = readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8').match(/lecture:\n(?:\s+.*\n){3}/)?.[0] || '';
  vrai(!/\b(Edit|Write|Bash|PowerShell|NotebookEdit)\b/.test(rl), 'niveau Lecture inchangé dans regles.yaml (aucune écriture par défaut)');
  const mf = readFileSync(join(ROOT, 'server', 'mcp-fichiers.mjs'), 'utf8');
  vrai(/natif: 'Write', name: 'ecrire_fichier'/.test(mf) && /natif: 'Edit', name: 'modifier_fichier'/.test(mf) && /natif: 'Bash', name: 'commande'/.test(mf), 'agy / Codex : modifier_fichier et commande suivent Edit et Bash (absents), ecrire_fichier suit Write');
} finally { try { rmSync(T, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)${sautes ? `, ${sautes} cas sautés (liens)` : ''}`);
process.exit(ko ? 1 : 0);
