// Commandes à l'oral (1/12, #128) : reconnues seulement en fin de dictée, jamais au milieu d'une phrase.
import { commandeVocale } from '../web/commandes-voix.js';
let ok = 0, ko = 0;
const c = (dit, action, reste) => { const r = commandeVocale(dit); const b = r.action === action && (reste === undefined || r.texte === reste); b ? ok++ : ko++; console.log(b ? '  ok  ' : '  ÉCHEC', JSON.stringify(dit), '→', JSON.stringify(r)); };
c('Prépare le mail pour Lei. Envoie.', 'envoyer', 'Prépare le mail pour Lei.');
c('Envoie', 'envoyer', '');
c('C\'est bon, envoie !', 'envoyer');
c('Regarde les logs de Jacquard, envoie', 'envoyer', 'Regarde les logs de Jacquard');
c('je veux que tu envoies le mail à Lei', null);
c('Envoie le mail à Lei demain matin', null);
c('Ça marche pas. Efface tout.', 'effacer', 'Ça marche pas.');
c('Annule.', 'annuler', '');
c('Nouveau fil', 'nouveau_fil', '');
c('Arrête Jacquard.', 'arreter', '');
c('Ouvre les réglages', 'reglages', '');
c('Il faut que Jacquard arrête de poser des questions.', null);
c('', null, '');
console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
