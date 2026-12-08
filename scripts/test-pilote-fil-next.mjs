// Accord écrit de l’utilisateur (07/12, 21:19) : « J'autorise les Pilotes de mes projets à lancer des fils dans jacquard-next
// (et seulement là), avec au plus leur propre niveau. » Sondes adverses sur server/pilote-fil-next.mjs et son câblage
// dans lancer_fil (server/routes-agents.mjs).
import { readFileSync } from 'node:fs';
import { filPiloteVersNext } from '../server/pilote-fil-next.mjs';
let ok = 0, ko = 0;
const vrai = (v, nom) => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}`); } };
const P = { projetDemande: 'jacquard-next', cibleId: 'jacquard-next', estPilote: true };

// Permis : Pilote, jacquard-next exact, niveau ≤ le sien.
vrai(filPiloteVersNext({ ...P, niveauPilote: 'execution' })?.niveau === 'execution', 'Pilote en Exécution, sans niveau demandé → son niveau');
vrai(filPiloteVersNext({ ...P, niveauPilote: 'execution', niveauVoulu: 'edition' })?.niveau === 'edition', 'niveau plus bas demandé → accordé');
vrai(filPiloteVersNext({ ...P, niveauPilote: 'edition', niveauVoulu: 'édition' })?.niveau === 'edition', 'accent accepté (édition)');
vrai(filPiloteVersNext({ ...P, niveauPilote: 'edition', lectureSeule: true })?.niveau === 'lecture', 'lecture_seule → Lecture');
vrai(filPiloteVersNext({ ...P, niveauPilote: 'lecture' })?.niveau === 'lecture', 'Pilote en Lecture → fil en Lecture');

// Niveau au-dessus du Pilote : refusé (jamais celui, plus large, de jacquard-next).
vrai(!!filPiloteVersNext({ ...P, niveauPilote: 'edition', niveauVoulu: 'execution' })?.erreur, 'Édition demande Exécution → refusé');
vrai(!!filPiloteVersNext({ ...P, niveauPilote: 'lecture', niveauVoulu: 'edition' })?.erreur, 'Lecture demande Édition → refusé');
vrai(!!filPiloteVersNext({ ...P, niveauPilote: 'edition', niveauVoulu: 'EXECUTION' })?.erreur, 'casse ne contourne pas le plafond');
vrai(!!filPiloteVersNext({ ...P, niveauPilote: 'edition', niveauVoulu: 'admin' })?.erreur, 'niveau inconnu → refusé');
vrai(!!filPiloteVersNext({ ...P, niveauPilote: null })?.erreur, 'niveau du Pilote inconnu → refusé');
vrai(!!filPiloteVersNext({ ...P, niveauPilote: 'patron' })?.erreur, 'niveau du Pilote hors liste → refusé');

// Seul un Pilote.
vrai(!!filPiloteVersNext({ ...P, estPilote: false, niveauPilote: 'execution' })?.erreur, 'fil ordinaire → refusé');

// Seulement jacquard-next, écrit exactement.
for (const d of ['JACQUARD-NEXT', ' jacquard-next', 'jacquard-next ', 'jacquard-next/../astrolab', './jacquard-next', 'jacquard_next', 'Jacquard — évolution', null, undefined, ['jacquard-next']])
  vrai(!!filPiloteVersNext({ ...P, projetDemande: d, niveauPilote: 'execution' })?.erreur, `projet demandé « ${String(d)} » → refusé`);
for (const c of ['astrolab', 'jacquard', 'jacquard-next-2', 'JACQUARD-NEXT', '', null])
  vrai(filPiloteVersNext({ ...P, cibleId: c, niveauPilote: 'execution' }) === null, `cible « ${String(c)} » → règle ordinaire (pas d'ouverture)`);

// Câblage dans lancer_fil.
const ra = readFileSync(new URL('../server/routes-agents.mjs', import.meta.url), 'utf8');
const i = ra.indexOf('cible.id === PROJET_NEXT'), bloc = ra.slice(i, i + 2200);
vrai(i > 0 && /import \{ filPiloteVersNext, PROJET_NEXT \} from '\.\/pilote-fil-next\.mjs'/.test(ra), 'lancer_fil importe et utilise la règle');
vrai(/!sousArbre && db\.getProject\(from\)\?\.parent_id && cible\.id === PROJET_NEXT/.test(ra), 'ouverture limitée aux sous-projets hors sous-arbre visant jacquard-next');
vrai(/parent\.kind === 'coordinateur' && parent\.project_id === from && !rolesPermanents\.roleDuFil\(th\) && parent\.permissions !== 'plan'/.test(bloc), 'Pilote = coordinateur de son projet, pas rôle permanent, pas en plan');
vrai(/\[monNiveau, createHarnais\(\{ db, contexte \}\)\.effectif\(from\)\.niveau_max, plaf\]/.test(bloc), 'niveau du Pilote = le plus bas de son fil, de son harnais et de son rôle');
vrai(/projetDemande: b\.projet/.test(bloc) && /niveau: vn\.niveau/.test(bloc), 'nom brut transmis, niveau posé explicitement sur le fil');
vrai(/else if \(!sousArbre && db\.getProject\(from\)\?\.parent_id\) return json\(res, 403/.test(ra), 'toute autre sortie du sous-arbre reste refusée');
const iSens = ra.indexOf("depuis un projet sensible, pas de fil dans un projet non sensible");
vrai(iSens > i, 'la règle « projet sensible » s’applique encore après');

console.log(`\ntest-pilote-fil-next : ${ok} ok, ${ko} échec(s)`); process.exit(ko ? 1 : 0);
