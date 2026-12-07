// Fiche fdb4a7 (1/12) : demande avec gabarit non rempli refusée ; vraie demande acceptée.
import { validerDemande } from '../server/attente.mjs';
let ok = 0, ko = 0; const v = (c, m) => { c ? ok++ : ko++; console.log(c ? '  ok  ' : '  ÉCHEC', m); };
v(/gabarit/.test(validerDemande({ type: 'geste', titre: 'Lancer le script du TP', commande: 'cat tp<n>/tp<n>.py' }) || ''), 'tp<n> dans la commande : refusé');
v(/gabarit/.test(validerDemande({ type: 'geste', titre: 'Ouvrir <chemin> dans VS Code' }) || ''), '<chemin> dans le titre : refusé');
v(/gabarit/.test(validerDemande({ type: 'geste', titre: 'Installer le paquet', commande: 'pip install {{nom}}' }) || ''), '{{nom}} : refusé');
v(/gabarit/.test(validerDemande({ type: 'geste', titre: 'Mettre la clé', commande: 'setx CLE XXXX' }) || ''), 'XXXX : refusé');
v(!/gabarit/.test(validerDemande({ type: 'geste', titre: 'Lancer le script du TP 4', commande: 'python tp4/tp4.py' }) || ''), 'vraie commande : pas de refus de gabarit');
v(!/gabarit/.test(validerDemande({ type: 'geste', titre: 'Comparer a < b et b > c dans le rapport' }) || ''), 'comparaison < > ordinaire : pas un gabarit');
v(!/gabarit/.test(validerDemande({ type: 'geste', titre: 'Lister les services du PC', commande: 'Get-Service | ForEach-Object { echo }' }) || ''), 'bloc PowerShell { … } : pas un gabarit');
console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
