// Fiche ca96eb (1/12) : ne jamais demander à l’utilisateur une commande que le NAS peut faire.
import { refusNasDabord } from '../server/attente.mjs';
let ok = 0, ko = 0; const v = (c, m) => { c ? ok++ : ko++; console.log(c ? '  ok  ' : '  ÉCHEC', m); };
v(!!refusNasDabord('for i in 1 2; do cp "/mnt/nas/Travail/a$i.png" .; done', 'pc'), 'chemins /mnt sur le PC : refusé (commande Linux vers Windows)');
v(!refusNasDabord('Get-ChildItem C:\\Users\\Camille\\Downloads', 'pc'), 'vraie commande PowerShell pour le PC : acceptée');
v(!refusNasDabord('ls /mnt/nas/Travail', 'nas'), 'commande pour le NAS : bouton Exécuter de l’utilisateur permis (accord du garde)');
v(!refusNasDabord(null, 'nas'), 'sans commande : rien à dire');
console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
