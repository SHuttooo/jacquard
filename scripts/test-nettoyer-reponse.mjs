// Affichage des réponses (01/12) : lignes techniques retirées du rendu (web/nettoyer-reponse.js), texte utile intact.
import { nettoyerReponse as N } from '../web/nettoyer-reponse.js';
import { decrire } from '../server/activite.mjs';

let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, JSON.stringify(info).slice(0, 300)); } };

const brut = [
  'Je regarde la discussion.',
  "Utilise l'outil mcp__jacquard__executer_sur_pc",
  "J’utilise l’outil `mcp__jacquard__pc_lire` pour lire le fichier.",
  '`mcp__jacquard__voir_attente`',
  '```powershell',
  '```',
  '',
  '```',
  '   ',
  '```',
  'Voici trois idées : un parfum, un livre, une bougie.',
  '```powershell',
  'Get-ChildItem C:\\x',
  '```',
  '',
  '**Bilan** : lecture faite.',
  'Statut : PAS FINI',
].join('\n');
const n = N(brut);
check('« Utilise l’outil mcp__… » retiré (avec ou sans accent grave, apostrophe droite ou courbe)', !/mcp__/.test(n), n);
check('blocs de code vides retirés', !/```powershell\n```/.test(n) && (n.match(/```/g) || []).length === 2, n);
check('bloc de code non vide gardé tel quel', n.includes('```powershell\nGet-ChildItem C:\\x\n```'), n);
check('« Statut : PAS FINI » retiré', !/Statut/i.test(n), n);
check('texte utile gardé (phrases, bilan)', n.includes('Je regarde la discussion.') && n.includes('Voici trois idées') && n.includes('**Bilan** : lecture faite.'), n);
check('« **Statut : TERMINÉ — en attente de ton choix** » retiré', N('Fait.\n**Statut : TERMINÉ — en attente de ton choix**') === 'Fait.');
check('« Statut : terminé » en minuscules aussi', N('Fait.\nStatut : terminé') === 'Fait.');
check('une phrase qui parle d’un statut n’est pas retirée', N('Le statut du colis : livré.') === 'Le statut du colis : livré.');
check('une phrase qui cite un outil sans être une ligne technique reste', N('Le garde a refusé : il faut passer par pc_lire.') === 'Le garde a refusé : il faut passer par pc_lire.');
check('un mcp__ DANS un bloc de code n’est pas touché', N('```\nmcp__jacquard__x\n```') === '```\nmcp__jacquard__x\n```');
check('texte vide ou absent', N('') === '' && N(null) === '' && N(undefined) === '');

// Journal d'activité : jamais le nom technique « mcp__… » d'un outil.
check('activité : executer_sur_pc en mots simples', decrire('mcp__jacquard__executer_sur_pc', { titre: 'Chercher des idées cadeau' }) === 'Lance une commande sur ton PC : Chercher des idées cadeau');
check('activité : pc_lire en mots simples', /^Lit y\.zip sur ton PC/.test(decrire('mcp__jacquard__pc_lire', { chemin: 'C:\\x\\y.zip' })));
check('activité : outil inconnu sans préfixe mcp__', !/mcp__/.test(decrire('mcp__claude_ai_Gmail__search_threads', {})) && /search threads/.test(decrire('mcp__claude_ai_Gmail__search_threads', {})));

// Phrases d'étape en anglais (07/12, Q252/Q253).
check('étape anglaise retirée si la réponse est en français', N("There's compiler.sh ·Tools/. I'll read it with pc_lire (no command).\n\nLa compilation attend ta validation dans Q252.") === 'La compilation attend ta validation dans Q252.');
check('réponse entièrement anglaise gardée', N('Here is the answer. It is fine and I will keep it.') === 'Here is the answer. It is fine and I will keep it.');
check('code et listes jamais retirés', /the error is in the file/.test(N("Le build passe.\n\n```\nthe error is in the file and it was\n```")) && /run the tests/.test(N('Le build passe et la suite est prête.\n\n- run the tests and fix it')));

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
