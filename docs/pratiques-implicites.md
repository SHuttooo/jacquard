# Ce que Claude Code fait sans le dire, et que Jacquard doit faire aussi

Rédigé le 1/12/2026 à la demande de l’utilisateur : « ce que tu viens de faire et ce que tu es en train de faire, Jacquard doit
pouvoir faire pareil ; fais remonter tout ce qui est implicite ». Tiré des gestes réels de la soirée du 30/11 (rangement
du PC, outils PC, navigateur partagé, accords, livraisons). Les règles courtes sont dans prompts/jacquard.md ; les
capacités qui manquent encore à Jacquard sont des fiches de la boîte Retours → Évolution.

## 1. Avant d'agir

- **Regarder avant de toucher.** Lister ce qui existe (dossiers, tâches planifiées, liens git, fichiers ouverts) avant de
  déplacer ou modifier. Ex. : avant le rangement, repérer la tâche « Jacquard - synchro des conversations » qui pointait
  vers un dossier à déplacer, et les worktrees git liés au dépôt.
- **Montrer le plan d'abord** quand l'action touche les affaires de l’utilisateur (ses dossiers, son PC) : quoi, d'où, vers
  où, ce qui ne bouge pas. Puis attendre son accord écrit dans le fil.
- **Chercher ce qui bloque** : un programme qui tient des fichiers ouverts (appli Jacquard du PC), un fil qui travaille sur
  les mêmes fichiers, un état gelé (« ne pousse plus rien dans next »).
- **Vérifier que le problème existe encore** avant de recoder : une fiche peut déjà être réglée par un autre fil
  (b09e59, 2e1a9d, f9c551 l'étaient). Relire l'état réel (tests, git log) plutôt que la fiche.
- **Chercher la vraie cause** : « les outils PC ne marchent pas » venait d'une vieille copie du code lue par l'appli
  du PC, pas des outils eux-mêmes.

## 2. Pendant

- **Travailler à part, livrer ensuite** : une branche par sujet (worktree séparé), jamais de modification directe dans
  next partagé (une livraison d'un autre fil met de côté les modifs non commitées).
- **Annoncer chaque sujet aux autres fils** avant de le prendre (fichiers touchés), et prévenir avant de fusionner.
- **Tester pour de vrai**, pas seulement en simulé : vrai Chromium pour le navigateur, vrai garde, essai de démarrage,
  suites de sécurité (extérieur, sécurité, garde) à chaque lot.
- **Un test qui rougit à tort se corrige** (attente devenue fausse après un changement voulu), en le disant.
- **Rien de lourd ni de fenêtre surprise sur le PC** (L’utilisateur joue) ; pas plus de connexions SSH que nécessaire (une
  connexion qui fait plusieurs choses).
- **Garder une trace réversible** : journal des déplacements (avant ; après ; résultat), copie avant écrasement, jamais
  de suppression.

## 3. Après

- **Réparer ce que le geste a cassé** : liens git (`git worktree repair`), tâches planifiées, chemins dans la config,
  réglage de l'appli (jacquard-root.txt).
- **Mettre au propre la boîte des retours** : fiche réglée → « fait », avec la raison et la preuve.
- **Penser à l'autre appareil** : ce qui n'existe que sur le PC fixe (rapports, notes, mémoire) est copié sur le NAS
  pour être lu depuis le portable ou le cloud.
- **Dire ce qui reste et à qui** : ce qui attend l’utilisateur (quitter l'appli, installer), ce qui attend un autre fil.

## 4. Accords

- Une action qui touche les affaires de l’utilisateur, le garde ou l'extérieur attend **son accord écrit dans le fil**, pas
  un accord relayé par un autre agent.
- **Une seule phrase d'accord** pour un lot cohérent (« ok accords anodins »), pas une par point.
- Ce qu'il a demandé explicitement se fait **sans redemander** ; ce qui n'est pas explicite ne se fait pas.

## 5. Ce qui manque encore à Jacquard pour faire pareil (fiches Évolution)

- Déplacer / ranger des dossiers sur le PC avec journal et retour arrière (outil pc_deplacer, sur accord).
- Lire et corriger une tâche planifiée Windows qui pointe vers un dossier déplacé.
- Détecter les fichiers ouverts par un programme avant un déplacement (et dire lequel quitter).
- Copier vers le NAS ce qui n'existe que sur le PC (outil pc_recuperer_fichier existe pour un fichier ; manque un dossier).
