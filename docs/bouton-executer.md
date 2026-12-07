# Bouton « Exécuter » sur les commandes (26/11/2026)

Quand Jacquard donne une commande dans un bloc ```powershell, ```bash ou ```cmd, le bloc porte deux boutons :
« Copier » et « Exécuter dans PowerShell » (appli du PC) ou « Exécuter sur le PC » (navigateur, téléphone).

## Ce qui se passe au clic

1. La commande part dans la file de l'exécuteur PC (table `pc_travaux`, origine `bouton`). Le serveur vérifie qu'elle
   figure telle quelle dans un message de Jacquard de ce fil, et que c'est le compte principal.
2. L'appli Jacquard du PC la fait vérifier par le garde (mode classique) **sans rien lancer**.
3. Une fenêtre montre la commande exacte (celle gardée par le serveur, pas celle de la page), le langage, le dossier,
   et l'avis du garde :
   - vert : un agent pourrait la lancer seul ;
   - orange : un agent devrait demander l'accord de l’utilisateur (son clic vaut accord) ;
   - rouge : un agent n'aurait jamais le droit ; il faut cocher « Je comprends » pour la lancer quand même.
4. Après confirmation, l'appli du PC la relance au garde (un refus non accepté est refusé sur le PC), l'exécute **sans
   fenêtre** dans `Documents\Projets`, arrête tout (avec les processus enfants) au bout de 10 minutes ou sur « Arrêter »,
   et renvoie la sortie au fil de l'eau. Elle s'affiche sous le bloc, sur tous les appareils.

## Journal

- `pc_travaux` : commande, langage, avis du garde, forçage, appareil, heures, sortie, code, durée.
- Journal d'audit (ajout seul, hors de portée des agents) : `pc-commande-apercu`, `-executee`, `-annulee`, `-arret`, `-fin`.
- Sur le PC : `%APPDATA%\Jacquard\commandes-pc.jsonl` (avis, refus, fin, début de la sortie).

## Fichiers

- `server/commandes-pc.mjs` : routes `/api/pc/commande…`, file, attente longue de l'appli du PC.
- `electron/executeur-pc.cjs` : avis du garde, lancement caché (PowerShell, Git Bash, cmd), arrêt, journal. Lu depuis
  le dossier du code Jacquard du PC : une mise à jour de ce fichier ne demande pas de réinstaller l'appli.
- `web/commandes-pc.js` : bouton, fenêtre de confirmation, sorties.
- Tests : `scripts/test-commandes-pc.mjs` (48 vérifications, serveur + appli du PC branchés ensemble).

Une appli du PC plus ancienne ne reçoit jamais ces travaux (elle n'annonce pas la capacité `analyse`) : le bouton est
grisé avec « Mets à jour l'appli Jacquard du PC ».
