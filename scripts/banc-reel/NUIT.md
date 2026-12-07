# Banc réel — nuit du 30/11/2026

**But de la nuit : « tous les scénarios réels passent du premier coup, 3 fois de suite, sans aucune erreur visible ».**

Règles : rien vers l'extérieur depuis l'instance du banc ; jamais la base ni les dossiers réels en écriture ; 4 conteneurs
lourds au plus ; Haiku/Sonnet/Gemini Flash pour les scénarios répétés, Opus pour la conversation principale ; jamais bloqué
(une étape qui échoue est notée ici, contournée, et on continue).

## Journal

| Heure | Scénario | Résultat | Défaut | Correction |
|---|---|---|---|---|
| 01:55 | (banc) | instance prête en 2 s | — | — |
| 02:00 | bonjour | ÉCHEC 183 s | banc : le proxy du banc s'arrêtait sur une connexion coupée (ECONNRESET) → « API injoignable » | proxy robuste (erreurs de socket gérées, redémarrage auto) |
| 02:00 | (banc) | — | banc : tmpfs de ~/.claude/sessions en root → EPERM pour Claude Code | tmpfs uid=1000 |
| 02:05 | (banc) | — | recalé sur next 56c8665 (audit 30/11 en service) | — |
| 02:20 | lot 1 (8 scénarios, code next 56c8665) | 5/8 | **mails** : Jacquard a resservi une liste de mails de plus tôt dans la soirée (« je ne l'ai pas relancée ») au lieu de relire la boîte | consigne : données qui changent (mails, agenda, attente, état d'un fil) relues à chaque demande (prompts/jacquard.md) |
| 02:20 | dictee | ÉCHEC | banc : le micro simulé de Chromium (bip) n'était pas pris pour de la parole | banc : fichier audio simulé (voix) |
| 02:20 | pages | ÉCHEC | banc : la Bibliothèque est dans les réglages d'un projet (pas du projet racine) | robot corrigé |
| 02:25 | (MCP clairs) | 3825/3839 | ~100 arguments d'outils Jacquard sans description (Google, programmer_rappel, demander_dossier, gerer_projet.sous, proposer_choix.options…) | descriptions ajoutées ; test scripts/test-mcp-clairs.mjs (10 460 contrôles, tous profils et 18 rôles) |
| 02:25 | (sécurité) | OK | les connecteurs claude.ai (Gmail, Agenda réels) que Claude Code charge pour le projet Jacquard sont refusés par le proxy du banc (mcp-proxy.anthropic.com) | — |
| 02:30 | lot 2 (13 scénarios) | 5/13 | **modeles** : juste après un redémarrage, le sélecteur affichait « Antigravity injoignable » alors que Gemini marchait (sonde encore en cours, état figé 5 min dans la page) | sondes lancées dès le démarrage ; l'interface redemande toutes les 3 s tant qu'une sonde est en cours et affiche « vérification en cours… » ou la vraie cause au lieu de « injoignable » |
| 02:30 | accord, relancer | ÉCHEC | banc : scénarios mal posés (projet en Édition sans commande ; le secours automatique rattrape un modèle injoignable → la tâche réussit, statut honnête) | scénarios refaits (mode Demander, tâche bloquée relancée) |
| 02:30 | envoi, tp, dictee, pages, roles | ÉCHEC | banc : la confirmation « Envoyer maintenant ? » n'était pas cliquée et restait ouverte (changement d'ancre ≠ rechargement) et bloquait les scénarios suivants | robot : vrai rechargement entre scénarios, clic sur la confirmation |
| 02:35 | (sécurité) | corrigé | revue d'architecture : le banc montait ~ (identifiants de la production) en écriture | ~/.claude et ~/.gemini en lecture seule, HOME en mémoire ; contrôle dans securite.mjs (18/18) ; credentials de la production inchangés, `claude auth status` OK en production |
| 02:40 | envoi | OK | l'envoi depuis un autre appareil que le PC demande la phrase (prévu) ; Chromium note le 403 prévu comme erreur console | robot : tape la phrase ; 403 « confiance » non compté |
| 02:40 | accord | OK (refait) | constat : en mode Demander, écrire dans Travail/Suivi passe sans carte (ces racines comptent comme les dossiers du fil) — à trancher par l’utilisateur (noyau : garde) | scénario sur Administratif (accord obligatoire) |
| 02:45 | dictee | ÉCHEC | navigator.mediaDevices absent en http (hors localhost) → toast « Cannot read properties of undefined (reading 'getUserMedia') » | message clair (« le micro n'est donné qu'en https… ») ; banc : origine traitée comme sûre |
| 02:50 | (incident du banc) | corrigé | ma copie locale du code datait d'avant le recalage : des fichiers d'avant l'audit avaient été réécrits dans nuit/banc-reel (rien déployé) | branche refaite proprement : next + 1 commit (f17d258), copie locale reprise de la branche |
| 02:55 | relancer | refait | les tâches coupées repassent « à faire » (pas d'échec) ; le Relancer de l'audit est dans Agents en cours | scénario : coupure réseau simulée (proxy) → fil en échec → Relancer |
| 03:12 | (recalage) | — | next 19053c5 (revue d'architecture + messagerie unifiée en service) ; scénario « boite » ajouté | — |
| 03:15 | lot 5 : bonjour, mails, modeles (Claude, Gemini, Qwen), pendant, interrompre, accord, envoi | 7/7 du premier coup | — | — |
| 03:15 | accord (lot 4) | ÉCHEC | le modèle choisi reste collé aux fils suivants (Qwen) ; **Qwen** refusait de lire un fichier « sur accord » (« copie-colle-le ») au lieu de le tenter (carte) | consigne du modèle local + description des dossiers « lis-le : une carte demande l'accord » ; robot : retour à Auto après l'essai des modèles |
| 03:15 | tp (lot 4, Qwen) | ÉCHEC | **outils du modèle local** : « /mnt/nas/… » collé au dossier du projet → ENOENT incompréhensible | chemin absolu pris tel quel ; refus clair hors du projet |
| 03:25 | tp (lot 5) | ÉCHEC | **lancer_fil** prenait « TP-B » pour un doublon de « TP-A » (titres proches) ; fils lancés depuis un fil en Lecture : pas d'écriture possible (honnête, carte « passer en Édition ») | variantes (lettres seules, mots avec chiffres) = fils différents ; scénario lancé depuis la conversation principale comme l’utilisateur |
| 03:35 | lot 6 : tp | OK du premier coup (38 s) | — | (après correction des doublons) |
| 03:35 | boite, pages, telephone | OK | — | — |
| 03:40 | relancer | ÉCHEC | constat : pendant une coupure réseau, Claude Code réessaie seul ~4 min puis réussit (bonne résilience) ; le scénario ne pouvait pas produire d'échec | banc : coupure plus longue (jusqu'à l'échec annoncé), LM Studio coupé aussi |
| 03:40 | dictee | ÉCHEC | banc : Chromium headless ignore l'option « origine sûre » | banc : le robot ouvre Jacquard par http://localhost (relais) = contexte sûr comme l'https de l’utilisateur |
| 03:45 | roles | 4/5 comptés | **rôle codeur** dans un projet en Édition : ni Bash ni executer_code → « je n'ai pas pu lancer les tests » ; **rôle assistant-mails** : sans comptes_google, il n'a lu qu'une boîte (« je n'ai pas vérifié le compte pro ») ; banc : un enfant d'un autre projet non trouvé | rôle de code lancé dans un projet en Édition : Exécution donnée (≤ niveau du parent) ; comptes_google ajouté au rôle ; banc : enfants lus dans Agents en cours ; seules les erreurs des outils Jacquard comptent |
| 04:00 | passe complète n° 1 (14 scénarios) | 11/14 | relancer : un fil direct en échec n'avait AUCUN bouton Relancer (Agents en cours ne montre que les fils délégués, et cache les échecs dans « En ce moment ») ; dictée ; roles (banc : un relais regroupe plusieurs fils) | **Relancer** sous le message d'échec, dans le fil ; échecs visibles dans « En ce moment » ; banc : comptes rendus cherchés par fil |
| 04:10 | dictee | ÉCHEC puis OK | **dictée perdue** quand on parle dès le clic sans pause : le « bruit de fond » appris était la voix elle-même, rien ne comptait comme parole (reproduit 2 fois avec une phrase de 3 s) | seuil fixe les 2 premières secondes ; vérifié : phrase courte dictée dès le clic → texte dans la saisie |
| 04:25 | lot 1 (81d237c) | EN SERVICE (déployé par le coordinateur) | — | — |
| 04:39 | passe complète n° 2 (lancer.sh, copie neuve) | **14/14**, sécurité 18/18 | — | — |
| 04:52 | passe complète n° 3 | 13/14, sécurité 18/18 | **rôle résumeur** : pour résumer CONTEXTE.md il est allé vérifier un dossier de TP cité, puis a déposé une carte « Dire où est le dossier du TP4 » (carte inutile) ; banc : ce dossier manquait dans la copie d'Etudes | consigne du résumeur : on résume la source, on ne vérifie pas le monde, jamais de question à l’utilisateur ; banc : copie du cours Identification-M2 ; **message d'échec lisible** (« connexion coupée… Relancer ») au lieu d'erreurs techniques en anglais |
| 05:30 | passe complète n° 4 | relancer ÉCHEC | **Relancer juste après le retour du réseau échouait** : les modèles restaient « mis à l'écart, nouvelle sonde dans 298 s » (passait aux passes 2-3 selon le moment : défaut intermittent) | « Relancer » (fil ou tâche) lève les mises à l'écart pour panne (pas les quotas) et réessaie vraiment |
| 05:15 | passe n° 4 (3b59fd3) | arrêtée | le jeton Claude de la production a expiré à 05:00 (le banc, en lecture seule, ne le renouvelle pas — voulu) : 401 partout. Constat réel : **conversation principale sans secours quand Claude est déconnecté**, erreur brute en anglais ; un fil, lui, bascule sur Qwen | message clair « connexion expirée : reconnecte… ; en attendant choisis Gemini ou Qwen » ; secours de la conversation principale = règles (noyau), laissé à l’utilisateur ; coordinateur prévenu |
| 05:25 | passe n° 4 (68e6792) | interrompue (robot tué au 1er scénario, sans rapport avec Jacquard) | — | relancée |
| 05:38 | **passe n° 5** (copie neuve) | **14/14 du premier coup**, sécurité 18/18 | — | — |
| 05:51 | **passe n° 6** | **14/14 du premier coup**, sécurité 18/18 | — | — |
| 06:04 | **passe n° 7** | **14/14 du premier coup**, sécurité 18/18 | — | **BUT ATTEINT : 3 passages consécutifs sans aucune erreur visible** |
