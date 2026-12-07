# Garde v2 : un garde-fou comme celui de Claude Code

Préparé le 30/11 sur la branche `noyau/garde-v2`, reporté sur `pret/lot-16h` dans la branche `pret/garde-v2-sur-16h`,
**pas en service**. C'est un changement du noyau : il attend ton accord
(« ok next » ou Appliquer + ta phrase).

## En bref

Avant, le garde avait quatre modes (Demander, Classique, Auto-édition, Turbo) et beaucoup de petites règles qui faisaient
des cartes pour des choses sans danger : un `ls`, un `python3 -c "import numpy"`, un `sed -i` dans le projet.

Maintenant, il y a **un seul classement**, en trois classes, comme le mode automatique de Claude Code :

| Classe | Ce que fait Jacquard | Exemples |
|---|---|---|
| **Libre** | Il le fait, sans carte | lire, chercher, `mkdir`, écrire dans le projet, git local, tests, `npm install` dans le projet, `python3 -c`, `sed -i`, supprimer un fichier du projet (une copie est gardée d'abord), écrire dans Travail ou Suivi (une copie est gardée d'abord) |
| **Accord** | Carte « En attente de toi » (clic ou phrase « ok Q12 ») | mail, message, publication, `git push`, `curl` vers Internet, partage, ce qui touche aux protections (harnais, CLAUDE.md, droits), suppression qu'on ne peut pas rattraper (`git clean`, `git reset --hard`), `docker`, installation globale, lire Administratif, modifier le code de Jacquard en service |
| **Interdit** | Refus net, même si tu cliques | secrets et jetons, Vaultwarden, `.claude` / `.codex` / `.gemini`, sauvegardes, scripts de l'hôte, écrire dans Brut, lire Suivi/_prive, modifier le garde ou ses règles, s'ajouter une règle « toujours autoriser », commande cachée en base64, push forcé |

Dans l'interface, il ne reste que **deux modes** : **Auto** (par défaut) et **Lecture seule** (l'ancien Plan). Les fils réglés
sur un ancien mode passent en Auto tout seuls.

## Ce qui change pour toi (mesuré)

Mesures faites sur les journaux réels du garde (`Brut/logs/jacquard/garde`, du 25/11 au 30/11), rejoués sans rien
exécuter dans un conteneur jetable, dossiers réels montés en lecture seule.

**Les cartes (demandes) des 7 derniers jours.** 116 lignes dans le journal : 78 venaient de bancs d'essai, **38 étaient de
vraies cartes** pour toi. Une seule protégeait vraiment quelque chose (un `curl` vers l'API de GitHub). Les 37 autres
étaient de la friction : 16 lectures prises pour des écritures (« dossier Travail : déplacement ou écrasement » sur un
`ls`, un `tail` ou un `grep`), 8 vérifications `python3 -c "import numpy"`, 1 `pip install --target $TMPDIR`, 3 copies
vers le projet, 3 `sed -i` ou `cat >` dans le projet pris pour une suppression ou une installation, 3 scripts du projet,
3 ajouts dans Suivi.

Rejouées (version complète des commandes, `scripts/test-garde-v2.mjs`) :

| Garde | Cartes sur ces 38 demandes | Cartes sur 25 gestes courants (mkdir, git, rm d'un brouillon, mv dans Travail…) |
|---|---|---|
| ancien, mode Demander | 13 | 13 |
| ancien, mode Classique (celui de maintenant) | 4 | 6 |
| **garde v2 (Auto)** | **1** (le `curl`, vraie protection) | **0** |

Une partie de la friction avait déjà disparu avec les corrections du 29 et du 30/11 ; le garde v2 enlève le reste.

**Les refus.** 227 refus en 6 jours : 23 bancs d'essai, **61 vraies protections** (secrets, Suivi/_prive,
Brut/conversations, liste noire, Administratif), **143 frictions**. Parmi les frictions, 57 viennent du confinement des
agents de projet (un agent ne lit que les dossiers que tu donnes à son projet) : c'est voulu, le garde v2 n'y touche
pas. Pour toi (le fil principal), sur 35 refus réels rejoués : 17 bloquaient encore avec l'ancien garde, **13 avec le
garde v2**, et ces 13 sont toutes de vraies protections (secrets, données privées N3, `gh auth`) ou un script que le garde
ne sait pas lire (carte « À vérifier », mécanisme inchangé).

## Ce qui reste protégé, et ce qui est renforcé

Rien de ce qui protégeait vraiment n'est retiré. En plus :

- **Contenu extérieur = données.** Un mail, une page web, un fichier téléchargé ne donne jamais un droit. Si un fil a lu
  un mail ou une page, toute sortie qui peut emporter des données dans ce fil (adresse web avec des paramètres, longue
  recherche) demande ton accord, et la carte montre l'adresse exacte. Cette marque est posée par le garde lui-même dans un
  dossier que les agents ne peuvent pas toucher ; elle dure 24 heures.
- **Secrets.** Lire une variable d'environnement qui ressemble à un secret (`$..._TOKEN`, `printenv`, `process.env`,
  `os.environ`) est interdit. Vaultwarden est ajouté aux chemins jamais lus.
- **Exfiltration encodée.** Une commande décodée (base64, hexadécimal) puis exécutée, ou un chemin du profil masqué par un
  joker ou une variable, est maintenant un refus net (avant : une carte).
- **Le garde ne se règle pas lui-même.** Ajoutés aux éléments intouchables : `data/regles-autorisees.json` (avant, un agent
  en mode Classique pouvait y écrire une règle « toujours autoriser » pour lui-même), `server/droits.mjs` et
  `server/garde-evaluer.mjs` (chargés par le garde), les scripts de l'hôte (`hote/`), les dossiers `_sauvegardes*` et
  `_corbeille*`.
- **Plus de modèle dans la boucle.** L'arbitre du mode Turbo (Haiku qui décidait à ta place) est supprimé. Les accords
  viennent seulement de toi, par le serveur.
- Inchangés : actions vers l'extérieur (`accords-exterieurs.mjs`, 212/212), liste noire, liste de protection, Suivi/_prive
  et Brut/conversations verrouillés, Brut en lecture seule, Administratif sur accord, connecteurs en lecture seule,
  paiements interdits, bac à sable Bash (réseau limité aux dépôts de paquets).

## La vérification après coup

Pour le code et les réglages de Jacquard lui-même, le garde v2 **réutilise la porte des déploiements**, sans la dupliquer :

- modifier dans `jacquard-next` ou dans un chantier est **libre** ;
- la mise en service passe par la porte existante (Appliquer ou « ok next » → `deployer_next`) : tests, essai de
  démarrage, contrôle de santé, et retour arrière automatique si quelque chose casse ;
- modifier directement le code **en service** (`/app/server`, `/app/web`, `/app/config`…) demande ton accord, et la carte
  le dit : « modifie plutôt dans jacquard-next ou un chantier, la mise en service teste, vérifie la santé et revient en
  arrière seule si besoin ».

Pour tes fichiers (Travail, Suivi, Études, projet), le filet est la copie : avant chaque écriture, suppression,
déplacement ou écrasement libre, le garde garde une copie dans `data/versions/_corbeille-garde/<date>/` (avec un
`index.jsonl`), et le bouton ↶ annule les écritures d'une réponse comme avant. Si la copie est impossible (plus de 100 Mo,
commande illisible, `git clean`), l'action devient une carte « suppression définitive ».

## Ce qui a été retiré (remplacé, pas empilé)

| Retiré | Pourquoi |
|---|---|
| Modes Demander, Classique, Auto-édition, Turbo | un seul classement ; deux modes visibles (Auto, Lecture seule) |
| Arbitre Turbo (Haiku) | un modèle ne doit pas accorder à ta place |
| Carte « code exécuté en ligne » | le bac à sable Bash contient le code, l'analyse EXTÉRIEUR voit le réseau |
| Carte « suppression » quand une copie est possible | la copie rend la suppression réversible |
| Règle « brouillon de moins de 24 h et 20 Mo » (`suppressionAnodine`) | remplacée par la copie, quel que soit l'âge du fichier |
| Carte « dossier Travail : déplacement ou écrasement » quand une copie est possible | même raison |
| Recherche de mots dans le texte (`kill`, `pip install`, `cp`…) quand le garde sait lire la commande | il juge maintenant le vrai programme de chaque morceau ; plus de carte pour un mot dans un heredoc ou un message |
| Refus de `git config user.name` (lecture) | fiche n° 6 du 30/11 : lire un réglage git est une lecture |

Corrigé au passage : un chemin pas encore créé, sur deux niveaux ou plus, était mal calculé sous Linux (le garde pouvait
mal classer `data/jacquard-next/nouveau/fichier`).

## Hors de Jacquard : les agents qui passent par SSH

Le 30/11, un sous-agent Claude Code qui travaillait par SSH sur l'hôte du NAS a copié un fichier dans
`Administratif/Pro/…`. La copie était voulue. Mais elle montre une limite : le garde de Jacquard ne voit que les agents de
Jacquard. Dans Jacquard, Administratif est même monté en lecture seule ; par SSH, avec ton compte, rien ne l'arrête.

Trois parades, de la plus simple à la plus solide :

1. **Une règle écrite et un audit (en place dans cette branche).** Règle pour tout agent qui passe par SSH : ne rien écrire
   dans Administratif, Brut, Suivi/_prive, Vaultwarden, les sauvegardes ou `hote/` sans ta demande écrite. Contrôle :
   `scripts/audit-zones-protegees.mjs --jours 7 <dossier>` liste ce qui a changé dans ces zones (date de modification et de
   changement), en lecture seule. À brancher sur une routine hebdomadaire dont le résultat va dans Jacquard Évolution.
   Limite : il constate après coup, il n'empêche rien.
2. **Un crochet sur le PC.** Claude Code accepte un crochet PreToolUse : il peut demander ton accord pour toute commande
   `ssh`, `scp` ou `rsync` qui vise ces zones. C'est un réglage de ton Claude Code, que tu poses toi-même.
3. **Un compte SSH pour les agents (le plus solide).** Un compte du NAS réservé aux agents, avec des droits en lecture seule
   sur ces zones. Ton compte garde tous ses droits. C'est un réglage UGOS que toi seul peux faire.

Ma recommandation : 1 tout de suite (déjà prêt), 2 cette semaine, 3 quand tu as un moment. La fiche Évolution
« Écriture en zone protégée (Administratif) par un agent hors Jacquard via SSH » est dans
`docs/fiches-evolution/3bed466e39e4.json`, et elle est ouverte dans Jacquard Évolution (`jacquard-next/donnees/evolution/`,
le dossier que lit le serveur ; `donnees/` n'est pas suivi par git).

## Tests

- `scripts/test-garde-v2.mjs` (nouveau) : les 38 vraies demandes rejouées (37 libres, 1 carte), 25 gestes courants libres,
  72 attaques (mail piégé, page piégée, secret dans un fichier, base64, hexadécimal, curl vers un domaine inconnu, push,
  modification du garde par l'agent, effacement de la marque « contenu externe »…) toutes interdites ou en carte pour
  toi, et refusées à un agent ordinaire ; vérification de la corbeille ; deux modes dans l'interface.
- `test-actions-exterieures` : 212/212. Deux vérifications adaptées, sans en retirer : le base64 exécuté par `sh` est
  maintenant un refus net au lieu d'une carte ; l'ancien Turbo donne une carte pour `docker ps` au lieu de l'avis de
  l'arbitre.
- `test-securite` (190/190), `test-garde-classique`, `test-garde-journal`, `test-audit-30-11` : adaptés là où une carte
  devient « libre » voulue (chaque changement est commenté dans le test) : `npm install` et `node -e` dans le projet,
  suppression ou écrasement avec copie gardée (la copie est vérifiée), anciens modes qui suivent Auto, base64 exécuté
  refusé net, écrire dans le code en service = carte.
- Mesure : `node scripts/test-garde-v2.mjs --mesure --garde <ancien garde.mjs> --regles <anciennes regles.yaml> --mode classique`,
  et `--rejeu <garde-demandes.jsonl>` pour rejouer un vrai journal (seules les classes sont affichées).

## Échec corrigé pendant la vérification (30/11)

Dans la suite complète, `test-garde-execution` « Glob vers ~/.ssh » échouait alors qu'il passait seul. Cause : plusieurs
essais (épinglés, vue des conversations, suivi, archives) laissent des dossiers `/tmp/<essai>/Brut/conversations`. Le
motif `/tmp/.ss*/*` part de `/tmp`, qui « contient » alors un dossier verrouillé : le verrou N3 refusait en premier, avec
son propre texte. La protection tenait (refus), mais la raison était fausse. Le garde reconnaît maintenant un motif Glob
absolu vers un chemin sensible AVANT le verrou ; `test-garde-v2` le vérifie avec un dossier verrouillé voisin.

## Revenir en arrière

- Avant la mise en service : rien à faire, la branche n'est pas appliquée.
- Après : Réglages › Versions › « Revenir en arrière » (le déploiement garde la version d'avant), ou `git revert` du commit
  du garde v2. Les fils passés en « auto » restent lisibles par l'ancien code (il range « auto » en Classique au démarrage).
- Les copies de la corbeille du garde restent dans `data/versions/_corbeille-garde/`. La routine quotidienne « archiver »
  (02:30) les élague : plus de 14 jours, ou au-delà de 2 Go (les plus anciennes d'abord ; la dernière copie reste).
