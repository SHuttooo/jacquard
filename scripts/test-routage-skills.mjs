// Routage par spécialité (02/12) : skills « moteur: / secours: / explorer: » → modèle EXPLICITE, couple (skill, moteur)
// classé (👍/👎, retouches), exploration, moteurs non connectés sautés, projet sensible → local, coordinateur jamais routé.
// Sans appel de modèle (faux fournisseurs, base temporaire). Usage : node --no-warnings scripts/test-routage-skills.mjs
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 700)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-routage-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'd'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });

const { openDb } = await imp('db.mjs');
const { createCompetences } = await imp('competences.mjs');
const { createClassement } = await imp('classement.mjs');
const { createRoutageSkills, detecterSpecialite, candidatsDe, selDuMoteur, CATEGORIE } = await imp('routage-skills.mjs');

const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'r.db'));
const competences = createCompetences({ root: ROOT, dataDir: process.env.JACQUARD_TEST_DIR, db });
const skills = competences.lister(null).filter(s => s.moteur);
const attendues = { 'presentation-stylee': 'antigravity:gemini-4-neon', 'visuel-web-animation': 'antigravity:gemini-4-neon', images: 'antigravity:gemini-4-neon', 'longs-documents': 'antigravity:gemini-4-neon', 'code-jacquard-et-decisions': 'claude:opus', 'relecture-code': 'codex', 'tri-resume-simple': 'claude:haiku', 'donnees-sensibles': 'local' };
check('8 skills de spécialité, moteur lu dans l’en-tête', Object.entries(attendues).every(([n, m]) => skills.find(s => s.nom === n)?.moteur === m), JSON.stringify(skills.map(s => [s.nom, s.moteur, s.secours, s.explorer])));
check('Secours et exploration lus (présentation : codex, mistral)', JSON.stringify(skills.find(s => s.nom === 'presentation-stylee')?.secours) === '["codex"]' && JSON.stringify(skills.find(s => s.nom === 'presentation-stylee')?.explorer) === '["mistral"]');

check('Détection : présentation', detecterSpecialite('Fais-moi une présentation pptx pour ma soutenance de jeudi', skills)?.skill === 'presentation-stylee');
check('Détection : relecture de code', detecterSpecialite('Peux-tu faire une revue de code de ce diff ?', skills)?.skill === 'relecture-code');
check('Détection : rien de spécial → null', detecterSpecialite('Quelle heure est-il à Tokyo ?', skills) === null);
check('Détection : jamais « données sensibles » par les mots seuls', detecterSpecialite('c’est confidentiel et privé', skills)?.skill !== 'donnees-sensibles');

// Faux fournisseurs : état réglable.
const etat = { antigravity: true, claude: true, codex: false, mistral: false, lmstudio: true };
const P = [
  { id: 'claude', type: 'claude-cli', modele_defaut: 'opus' }, { id: 'antigravity', type: 'agy-cli', modele_defaut: '' },
  { id: 'mistral', type: 'mistral-vibe', modele_defaut: 'mistral-medium-3.5' }, { id: 'lmstudio', type: 'openai-local', local: true, modele_defaut: 'qwen/qwen3.8-27b' },
].map(p => ({ ...p, status: async () => ({ ok: !!etat[p.id] }) }));
const getProviders = () => ({ list: P, byId: Object.fromEntries(P.map(p => [p.id, p])) }); // codex absent : actif: false
check('Moteur → sel explicite (local → lmstudio:qwen…, mistral → mistral:…, codex absent → rien)', selDuMoteur('local', P) === 'lmstudio:qwen/qwen3.8-27b' && selDuMoteur('mistral', P) === 'mistral:mistral-medium-3.5' && selDuMoteur('codex', P) === null);
const sk = n => skills.find(s => s.nom === n);
check('Candidats de la présentation : neon puis mistral (codex désactivé ici)', JSON.stringify(candidatsDe(sk('presentation-stylee'), P).map(c => c.sel)) === '["antigravity:gemini-4-neon","mistral:mistral-medium-3.5"]');

let alea = 1;
const classement = createClassement({ db, rng: () => alea });
const journal = [];
const routage = createRoutageSkills({ competences, classement, getProviders, logActivity: a => journal.push(a) });
const proj = { id: null, sensible: false };
let c = await routage.choisir({ texte: 'Une présentation stylée pour mon oral', project: proj });
check('Présentation → Gemini Neon, moteur préféré, EXPLICITE avec son niveau (petite demande → low)', c?.sel_famille === 'antigravity:gemini-4-neon' && c.sel === 'antigravity:gemini-4-neon-low' && c.effort === 'low' && c.place === 'moteur' && !/auto/.test(c.sel), JSON.stringify(c));
check('Mistral non connecté : écarté sans erreur', c.ecartes.some(e => e.sel.startsWith('mistral:')));
// Effort selon la taille du travail : brief moyen (château d'eau, score 3) → medium ; gros travail (score ≥ 5) → high.
const briefMoyen = "## But Page animée autonome donnees/animation-chateau-eau-gemini/chateau.page.html : un château d'eau dont l'eau descend et fait tourner un moulin en dessous. " + 'Vérifie le rendu. '.repeat(40);
c = await routage.choisir({ texte: briefMoyen + ' animation', project: proj });
check('Brief moyen (animation) → Neon medium, pas high', c?.sel === 'antigravity:gemini-4-neon-medium' && c.effort === 'medium', JSON.stringify(c));
const gros = "Conçois une appli complète de présentation interactive : compare deux architectures, analyse les compromis, démontre le choix, vérifie et teste chaque diapo." + ['', '- point 1', '- point 2', '- point 3', ''].join(String.fromCharCode(10)) + 'Détails. '.repeat(300);
c = await routage.choisir({ texte: gros, project: proj });
check('Gros travail (score ≥ 5) → Neon high', c?.sel === 'antigravity:gemini-4-neon-high' && c.effort === 'high', JSON.stringify(c));
c = await routage.choisir({ texte: gros + ' trier classer liste', project: proj, skill: 'tri-resume-simple' });
check('Tri simple : effort plafonné à low par la skill, même pour un long texte', c?.effort === 'low' && /plafonné/.test(c.effort_raison), JSON.stringify(c));
etat.antigravity = false;
c = await routage.choisir({ texte: 'Résume ce long document PDF de 80 pages', project: proj });
check('Gemini indisponible → secours Claude pour les longs documents', c?.skill === 'longs-documents' && c.sel === 'claude:sonnet' && c.place === 'secours', JSON.stringify(c));
c = await routage.choisir({ texte: 'Une présentation pour ma soutenance', project: proj });
check('Aucun moteur disponible (Neon éteint, Codex et Mistral non connectés) → chaîne habituelle, sans erreur', c === null && journal.some(j => /aucun de ses moteurs/.test(j.texte)));
etat.antigravity = true;
check('Coordinateur : jamais routé', await routage.choisir({ texte: 'présentation pptx', project: proj, kind: 'coordinateur' }) === null);
check('Routine (tâche) : jamais routée', await routage.choisir({ texte: 'présentation pptx', project: proj, task_id: 12 }) === null);
check('Plancher du code (chantier Jacquard) : une présentation n’y est pas routée', await routage.choisir({ texte: 'présentation pptx', project: proj, chantier: true }) === null);
c = await routage.choisir({ texte: 'n’importe quoi', project: { id: null, sensible: true } });
check('Projet sensible → données sensibles, modèle local seulement', c?.skill === 'donnees-sensibles' && c.sel === 'lmstudio:qwen/qwen3.8-27b', JSON.stringify(c));
etat.lmstudio = false;
check('Projet sensible sans local disponible → pas de routage (la chaîne « sensible » décide)', await routage.choisir({ texte: 'x', project: { id: null, sensible: true } }) === null);
etat.lmstudio = true;

// Classement : 👎 répétés sur (longs-documents, neon) → le secours Claude passe devant ; 👍 font remonter.
const th = db.createThread({ project_id: db.createProject({ name: 'Essai routage' }).id, title: 'f' });
for (let i = 0; i < 6; i++) { const id = classement.usage({ categorie: CATEGORIE, tache: 'longs-documents', candidat: 'longs-documents|antigravity:gemini-4-neon', source: 'tour' }); classement.voter(id, -1); }
c = await routage.choisir({ texte: 'Résume ce long document PDF', project: proj });
check('👎 répétés sur Neon pour les longs documents → Claude passe devant', c?.sel === 'claude:sonnet', JSON.stringify(c));
const u = routage.noter({ thread: th, specialite: c, provider: { id: 'claude' }, model: 'sonnet' });
check('Usage noté sur le couple (skill, moteur réel)', classement.lireUsage(u)?.candidat === 'longs-documents|claude:sonnet');
const v = routage.reaction({ specialite: { usage_id: u } }, '👍', true);
check('👍 de l’utilisateur sur la réponse → vote +1 sur le couple', v?.vote === 1, JSON.stringify(v));
check('Autre emoji : pas de vote', routage.reaction({ specialite: { usage_id: u } }, '🎉', true) === null);
// Exploration : tirage sous le seuil → le concurrent le moins essayé passe devant (ex. Mistral, une fois connecté).
etat.mistral = true; alea = 0;
c = await routage.choisir({ texte: 'Une présentation pour mon oral', project: proj });
check('Exploration (~10 %) : Mistral essayé de temps en temps', c?.sel === 'mistral:mistral-medium-3.5' && c.exploration === true && c.place === 'explorer', JSON.stringify(c));
alea = 1;

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
