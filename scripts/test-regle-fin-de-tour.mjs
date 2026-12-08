// Règle de fin de tour commune (07/12/2026, server/regle-fin-de-tour.mjs) : jamais de tour qui se termine sur une question
// « A ou B ? » quand une option est faisable ; l'agent fait l'option recommandée jusqu'au bout, puis UNE seule carte.
// Vérifie que la règle est bien dans ce que reçoivent TOUS les moteurs (prompt complet : Claude, Gemini, Codex ; prompt
// court : modèles locaux) et dans les consignes des chantiers Évolution (premier passage et seconde passe).
//   node --no-warnings scripts/test-regle-fin-de-tour.mjs        (aucun modèle appelé)
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { openDb } from '../server/db.mjs';
import { createContexte } from '../server/contexte.mjs';
import { REGLE_FIN_DE_TOUR, REGLE_FIN_DE_TOUR_COURTE } from '../server/regle-fin-de-tour.mjs';
import { consigneSecondePasse } from '../server/relecture-croisee.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-fin-de-tour-'));
const lire = f => readFileSync(join(ROOT, f), 'utf8');

try {
  // 1. Le texte de la règle dit bien les trois choses demandées.
  check('Règle : vise la question « A ou B ? » quand une option est faisable', /« A ou B \? »|"A or B\?"/.test(REGLE_FIN_DE_TOUR) && /faisable sans l’utilisateur|doable without the user/.test(REGLE_FIN_DE_TOUR));
  check('Règle : faire l’option recommandée jusqu’au bout', /l'option que tu recommandes jusqu'au bout|option you recommend all the way/.test(REGLE_FIN_DE_TOUR));
  check('Règle : puis UNE seule carte pour le reste', /UNE seule carte|ONE card/.test(REGLE_FIN_DE_TOUR) && /proposer_choix/.test(REGLE_FIN_DE_TOUR));

  // 2. Socle commun (fichiers) : recopiée telle quelle, une seule fois.
  check('prompts/jacquard.md : la règle y est, telle quelle, une seule fois', lire('prompts/jacquard.md').split(REGLE_FIN_DE_TOUR).length === 2);
  check('prompts/jacquard-local.md : la version courte y est, une seule fois (même sens : A ou B, option recommandée jusqu’au bout, UNE seule carte)', lire('prompts/jacquard-local.md').split(REGLE_FIN_DE_TOUR_COURTE).length === 2 && /« A ou B \? »|"A or B\?"/.test(REGLE_FIN_DE_TOUR_COURTE) && /recommandée jusqu'au bout|recommended option all the way/.test(REGLE_FIN_DE_TOUR_COURTE) && /UNE seule carte|ONE card/.test(REGLE_FIN_DE_TOUR_COURTE));

  // 3. Ce que reçoit réellement le moteur : prompt complet (Claude, Gemini, Codex) et court (modèles locaux), principal et fil.
  {
    const regles = YAML.parse(lire('config/regles.yaml'));
    const db = openDb(join(dir, 'ctx.db'));
    const sous = db.createProject({ name: 'Essai fin de tour', parent_id: 'jacquard', niveau: 'edition' });
    const contexte = createContexte({ root: ROOT, projetsDir: join(dir, 'projets'), db, getRegles: () => regles, profilFiles: [], racines: [] });
    for (const P of [{ project_id: 'jacquard', niveau: 'execution', threadKind: 'coordinateur' }, { project_id: sous.id, niveau: 'edition', threadKind: 'fil' }]) {
      check(`Prompt complet (${P.threadKind}) : contient la règle`, contexte.systemPrompt({ ...P, incognito: false }).includes(REGLE_FIN_DE_TOUR));
      check(`Prompt court, modèles locaux (${P.threadKind}) : contient la règle`, contexte.systemPrompt({ ...P, incognito: false, court: true }).includes(REGLE_FIN_DE_TOUR_COURTE));
    }
    try { db.raw.close?.(); } catch {}
  }

  // 4. Consignes d'Évolution : chantier d'une fiche (consigneLot) et seconde passe après relecture croisée.
  {
    const src = lire('server/pilote-evolution.mjs');
    const i = src.indexOf('function consigneLot('), j = src.indexOf('\n  }\n', i);
    const corps = i >= 0 && j > i ? src.slice(i, j) : '';
    check('Évolution, chantier d’une fiche : la consigne cite la règle', /\$\{REGLE_FIN_DE_TOUR\}/.test(corps) && /import \{ REGLE_FIN_DE_TOUR \} from '\.\/regle-fin-de-tour\.mjs'/.test(src));
    const sp = consigneSecondePasse({ fusion: [{ commune: true, moteurs: ['gemini', 'codex'], texte: 'Corriger X.' }], decision: { raison: 'à revoir' }, lot: 12, fiche: 'f075e1861b35' });
    check('Évolution, seconde passe : la consigne se termine par la règle', sp.trimEnd().endsWith(REGLE_FIN_DE_TOUR));
  }
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
try { rmSync(dir, { recursive: true, force: true }); } catch {}
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
