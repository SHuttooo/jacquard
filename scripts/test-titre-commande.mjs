// Titres lisibles des commandes PC (server/titre-commande.mjs) — 01/12/2026, retour de l’utilisateur : la liste des fils
// montrait « $ErrorActionPreference='Stop'; $d='\\dri… » comme titre. Usage : node --no-warnings scripts/test-titre-commande.mjs
import { titreCommande, resumerCommande, titrePropre } from '../server/titre-commande.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const CODE = /[$;|{}\\=]|&&|\b[A-Z][a-z]+-[A-Z][A-Za-z]+\b/;

const facture = `$ErrorActionPreference='Stop'; $d='\\\\nas\\donnees\\Administratif\\Pro\\Micro-entreprise Prénom Nom'; $p='\\\\nas\\donnees\\Projets\\jacquard\\projets\\administratif'; Copy-Item -LiteralPath "$p\\factures\\Facture Prénom Nom - École Démo - novembre 2026.pdf" -Destination "$d\\04-Factures\\2026\\" -Force; Copy-Item -LiteralPath "$p\\rangement\\LISEZMOI-micro-entreprise.md" -Destination "$d\\LISEZMOI.md" -Force; Select-String -LiteralPath "$d\\04-Factures\\2026\\x.pdf" -Pattern 'camillepro'`;
const t1 = titreCommande(facture);
check('Commande de la facture : un verbe en français, aucun code', /^Copier /.test(t1) && !CODE.test(t1) && /Facture/.test(t1) && /1 autre/.test(t1), t1);
const bash = 'for i in 8 10 14; do cp "/mnt/nas/Travail/Stage/images/image$i.png" donnees/oral/img/ || echo "fail"; done';
const t2 = titreCommande(bash);
check('Boucle bash de copie : « Copier … »', /^Copier/.test(t2) && !CODE.test(t2), t2);
const t3 = titreCommande(`ssh -i ~/.ssh/nas -p 2222 utilisateur@192.168.1.10 "docker ps --format '{{.Names}}'"`);
check('ssh vers le NAS : la commande distante, sans code', /conteneurs/.test(t3) && /NAS/.test(t3) && !CODE.test(t3), t3);
check('Titre donné par l’agent : gardé tel quel', titreCommande(facture, { titre: 'Ranger la facture de novembre dans Pro' }) === 'Ranger la facture de novembre dans Pro');
check('Titre de l’agent qui contient du code : ignoré', titreCommande('Get-ChildItem C:\\Users', { titre: "Get-ChildItem C:\\Users | Select Name" }) === 'Lister Users', titreCommande('Get-ChildItem C:\\Users', { titre: "Get-ChildItem C:\\Users | Select Name" }));
check('Inconnu : « Commande sur le PC », jamais le code', titreCommande('$x = 3; $y = $x * 2') === 'Commande sur le PC' && titreCommande('') === 'Commande sur le PC');
check('npm install / tests', resumerCommande('npm install') === 'Installer les dépendances' && resumerCommande('npm test') === 'Lancer les tests');
check('Création de dossier', resumerCommande('New-Item -ItemType Directory -Path "C:\\Users\\M\\Jacquard\\pc\\rendus" -Force') === 'Créer le dossier rendus', resumerCommande('New-Item -ItemType Directory -Path "C:\\Users\\M\\Jacquard\\pc\\rendus" -Force'));
check('Blender', resumerCommande('& "C:\\Program Files\\Blender Foundation\\blender.exe" -b scene.blend -a') === 'Lancer Blender', resumerCommande('& "C:\\Program Files\\Blender Foundation\\blender.exe" -b scene.blend -a'));
check('Téléchargement du PC (travail de l’appli)', resumerCommande('telechargement:rapport.pdf') === 'Récupérer rapport.pdf des Téléchargements');
check('Outil du PC : ouvrir une appli', /^Ouvrir/.test(resumerCommande('pcoutil:{"outil":"pc_ouvrir","params":{"chemin":"C:\\\\x\\\\plan.pdf"}}')), resumerCommande('pcoutil:{"outil":"pc_ouvrir","params":{"chemin":"C:\\\\x\\\\plan.pdf"}}'));
check('Suppression nommée', resumerCommande('Remove-Item -LiteralPath "C:\\tmp\\vieux.zip"') === 'Supprimer vieux');
check('titrePropre refuse le code, accepte une phrase', !titrePropre('$a=1') && !titrePropre('a && b') && titrePropre('Copier les images du rapport') === 'Copier les images du rapport');
const lot = [facture, bash, 'Get-Process | Sort CPU', 'robocopy C:\\a D:\\b /MIR', 'python C:\\p\\script.py --x', 'curl.exe -L -o out.zip https://exemple.fr/f.zip', 'git -C C:\\p pull', 'echo $env:PATH'];
check('Aucun titre ne contient de code', lot.every(c => !CODE.test(titreCommande(c))), lot.map(c => titreCommande(c)).join(' | '));
console.log(lot.map(c => '  · ' + titreCommande(c)).join('\n'));
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
