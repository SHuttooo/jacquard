# Panneau « En cours » (26/11/2026)

Repris du panneau de session de Claude Code bureau (tâches de fond, serveurs avec port et bouton Stop).

**Où** : panneau de droite, onglet **Activité**. En haut, « En cours » (tout ce qui tourne, tous projets visibles) ;
dessous, l'activité du projet comme avant. Le nombre de choses en cours s'affiche sur l'onglet (orange s'il y a un orphelin).

**Ce qui est listé**, chaque ligne avec sa durée et un bouton Stop :
- **Agents** au travail ou en file (Stop = le même arrêt que le bouton du fil) ; ceux qui attendent un accord renvoient à « En attente de toi » ;
- **Tâches** en cours ou en vérification ;
- **Processus et serveurs** lancés par les agents sur la machine de Jacquard : port en écoute, commande, fil d'origine.
  Le fil est connu par la variable `JACQUARD_FIL` que chaque session d'agent transmet à ce qu'elle lance.
  **Orphelin** = le fil ne travaille plus mais le processus tourne (serveur de test oublié).
  Un serveur qui n'a pas été lancé par un agent est montré grisé, sans Stop ;
- **Commandes sur le PC** (agents et bouton Exécuter) : Stop = l'appli du PC coupe la commande ;
- **Exécuteurs** (bac à sable, local) ;
- replié en bas : **Finis 24 h** (tours d'agents et commandes PC), échecs en rouge, avec la raison en infobulle.

**Sécurité** : seuls les processus lancés par un agent d'un projet que le compte voit peuvent être arrêtés ; jamais
Jacquard, son init, ni la session d'un agent (serveur MCP, garde). Arrêt = SIGTERM à tout l'arbre, puis SIGKILL 3 s après.
Chaque arrêt est écrit dans le journal d'audit chaîné (`action: arret-processus|arret-pc|arret-travail`, commande, ports, fil).

**Code** : `server/en-cours.mjs` (GET `/api/en-cours`, POST `/api/en-cours/{processus|pc|travail}/<id>/arreter`),
`web/en-cours.js`. Tests : `scripts/test-en-cours.mjs` (dans `npm test`, Linux), `test/ui/t11-en-cours.mjs` (navigateur).

**Plus tard** : sessions cloud (une ligne de plus ici), détail du contexte par poste dans la fenêtre de la jauge,
sorties du fil (fichiers écrits), processus lancés sur le PC hors commandes (scan des ports de l'appli PC).
