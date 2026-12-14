// Pilote Évolution, 08/12 (fix/pilote-filtre-codeur-0812) :
//  1. mode essai (fiche 9f4ef1d4410f) : une fiche n'est plus écartée pour un MOT (« garde », « PC », « Windows »…) mais pour
//     un CHEMIN du noyau ; chien-de-garde.mjs et les « garde-fous » passent, garde.mjs / regles.yaml restent écartés ;
//  2. codeur (lot 29, P-047, fiche 4395978fc337) : une tâche lancée en claude:opus et reprise après un redémarrage (ou un
//     accord) garde Opus au lieu de repartir en « auto » (routage économe → Sonnet).
//   node scripts/test-pilote-filtre-codeur.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ficheEssai } from '../server/pilote-evolution.mjs';
import { selTache, moteurExplicite } from '../server/sel-tache.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, ko = 0;
const vrai = (c, nom) => { if (c) { ok++; console.log('  ok  ', nom); } else { ko++; console.log('  ÉCHEC', nom); } };
const F = x => ({ gravite: 'genant', titre: 'x', ...x });

console.log('1. Filtre du mode essai : chemin du noyau, plus de mots');
vrai(ficheEssai(F({ titre: 'Le veilleur ne réveille pas le Pilote', cause: 'server/chien-de-garde.mjs' })), 'chien-de-garde.mjs : passe');
vrai(ficheEssai(F({ constat: 'ajouter un garde-fou sur la relance automatique' })), '« garde-fou » : passe');
vrai(ficheEssai(F({ constat: 'le chien de garde bloque la reprise du Pilote' })), '« le chien de garde bloque » : passe');
// Fiche réelle 4318b02a821d (P-053), écartée avant pour le mot « PC » (texte relu dans la base le 08/12) :
vrai(ficheEssai(F({ titre: 'Commande longue sur le PC : après 10 min l\'agent perd la commande', constat: 'La sortie d’une commande longue sur le PC est perdue après 10 minutes ; à tester sur un faux PC.',
  proposition: 'Corriger dans pc-en-attente.mjs, routes-agents.mjs, outils ; ne pas toucher garde.mjs ni regles.yaml). EXIGENCES : (E1) à 10 min, la sortie reste lisible' })), 'P-053 (PC, « ne pas toucher garde.mjs ni regles.yaml ») : passe');
vrai(!ficheEssai(F({ proposition: 'Corriger la règle dans config/regles.yaml ; ne pas toucher le reste.' })), 'mention négative ailleurs : la cause regles.yaml reste écartée');
vrai(ficheEssai(F({ proposition: 'sans modifier protege.yaml, ajouter un test' })) && ficheEssai(F({ constat: 'correctif hors noyau (pas garde.mjs)' })), '« sans modifier », « hors noyau (…) » : passent');
vrai(ficheEssai(F({ titre: 'Le gardien du PC attend un rappel', constat: 'appli de bureau Windows, PowerShell' })), 'PC / Windows / appli de bureau hors noyau : passe');
vrai(ficheEssai(F({ cause: 'server/pc-sans-carte.mjs' })), 'pc-sans-carte.mjs (hors noyau) : passe');
for (const [c, nom] of [['server/garde.mjs', 'garde.mjs'], ['corriger garde.mjs ligne 1700', 'garde.mjs dans le texte'], ['config/regles.yaml', 'regles.yaml'], ['config/protege.yaml', 'protege.yaml'],
  ['server/droits.mjs', 'droits.mjs'], ['server/bac-isole.mjs', 'bac-isole.mjs'], ['server/accord-transmis.mjs', 'accord-*.mjs'], ['scripts/maj/maj.sh', 'scripts/maj'], ['deploy/nas/docker-compose.yml', 'deploy/nas'],
  ['Refus du garde sur git stash', 'refus du garde'], ['Le garde refuse git log', 'le garde refuse']])
  vrai(!ficheEssai(F({ cause: c })), `noyau écarté : ${nom}`);
vrai(ficheEssai(F({ cause: 'server/garde-fou-relance.mjs' })) && ficheEssai(F({ cause: 'server/versions-ui.mjs' })), 'noms voisins hors noyau (garde-fou-relance.mjs, versions-ui.mjs) : passent');

console.log('2. Moteur du codeur gardé à la reprise');
vrai(selTache('claude:opus') === 'claude:opus', 'choix explicite : gardé');
vrai(selTache('auto', { memorise: 'claude:opus' }) === 'claude:opus', 'reprise après accord (même serveur) : Opus mémorisé');
vrai(selTache('auto', { moteurLot: 'claude:opus' }) === 'claude:opus', 'reprise après redémarrage : moteur du lot Évolution (claude:opus)');
vrai(selTache(undefined, { moteurLot: 'claude:opus' }) === 'claude:opus', 'sel absent : moteur du lot');
vrai(selTache('auto') === 'auto', 'tâche ordinaire sans choix : auto (routage habituel)');
vrai(selTache('auto', { moteurLot: 'composition:' }) === 'auto' && selTache('auto', { moteurLot: 'claude:auto' }) === 'auto' && selTache('auto', { moteurLot: 'antigravity:' }) === 'auto', 'moteur du lot vide ou auto : auto');
vrai(selTache('claude:sonnet', { moteurLot: 'claude:opus' }) === 'claude:sonnet', 'un choix explicite au lancement gagne sur le lot');
vrai(moteurExplicite('claude:opus') && !moteurExplicite('x; rm') && !moteurExplicite(''), 'moteur explicite : forme fournisseur:modèle seulement');
const runner = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
vrai(/async function runTask\(task_id, \{ sel = 'auto' \} = \{\}\) \{\s*\n\s*sel = selDeTache\(task_id, sel\);/.test(runner), 'runner : runTask passe par selDeTache (reprises comprises)');
vrai(/FROM evolution_lots WHERE task_id = \?/.test(runner), 'runner : relit evolution_lots.moteur après un redémarrage');

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
