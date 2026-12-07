---
name: trouver-un-nom
description: Trouver un nom de produit, de projet, de marque, d'outil ou de dépôt par métaphores, puis le vérifier (concurrents, domaines, GitHub, npm) avant de le proposer. À utiliser dès que l’utilisateur demande un nom ou n'aime pas ceux proposés.
roles: redacteur, pilote-projet, chercheur
mots: nom, nommer, naming, marque, baptiser, renommer, appellation, slogan
---

# Trouver un nom

Méthode réécrite pour Jacquard à partir de la skill publique « naming » (glacierphonk/naming, licence MIT). Seule la méthode
a été reprise : aucun script, aucun lien, aucune commande de la source. Les vérifications passent par les outils de Jacquard.

Leçon du 06/12/2026 : trois listes refusées d'affilée (racines latines, thème du foyer, mots inventés creux) parce qu'on
générait des noms avant d'avoir un brief et des métaphores. On ne montre plus jamais une liste brute.

## 1. Le brief (avant tout nom)

Écris en 6 lignes, en demandant seulement ce qui manque :
1. Ce que fait la chose, en une phrase simple (la fonction, pas la liste des fonctions).
2. Pour qui.
3. Ce que le nom doit faire ressentir (technique, chaleureux, sérieux, joueur…).
4. Seul, ou dans une famille de noms existante.
5. Ce qui est exclu. Relis la mémoire : les goûts déjà exprimés comptent (styles refusés, mots aimés).
6. Où le nom doit être libre : domaine (.com, .dev…), GitHub, npm, stores, réseaux.

## 2. Les métaphores (pas encore de noms)

Pose ces 6 questions sur la fonction simplifiée :
1. Qui fait ce travail dans le monde physique ?
2. Qu'est-ce qui le fait dans la nature ?
3. Quel outil ou quelle machine fait un travail analogue ?
4. Quel métier ou quel rôle ?
5. Quelle en est la version spectaculaire ?
6. Quelle en est la version discrète ?

Range les réponses en territoires (3 à 6 concepts chacun) et garde les 2 ou 3 plus riches. Les meilleurs noms croisent
souvent deux territoires : la fonction vient de l'un, l'image de l'autre.

## 3. Générer, en interne

Produis 30 à 50 candidats dans ces territoires : mots réels, mots composés, mots tronqués ou mêlés, mots d'autres langues,
essais à l'oreille. Cette liste ne se montre pas.

## 4. Filtrer

Un candidat passe seulement s'il réussit tous ces tests :
- **Image** : on peut le dessiner. Une description (« DataSync ») n'est pas une métaphore.
- **Mot réel d'abord** : un mot connu se retient environ deux fois mieux qu'un mot inventé. Un mot inventé doit être
  ancré dans un morceau de mot connu, sinon il est creux.
- **Composé** : chaque moitié doit apporter une image précise. Cache une moitié pour vérifier.
- **Longueur** : 1 à 2 syllabes, 4 à 7 lettres de préférence, 3 syllabes au plus.
- **Test du téléphone** : dit une fois, on peut le répéter, l'écrire et s'en souvenir le lendemain. Vérifie-le en
  français ET en anglais si les deux publics comptent. Pas d'orthographe fantaisie (voyelles supprimées).
- **Histoire en 15 secondes** : on sait dire pourquoi ce nom.
- **Ni filler ni mode** : pas de Smart, Auto, Cloud, AI, Neuro, Co-…/-pilot, Magic, ni prénom humain sans raison.
- **Réaction** : la réponse visée est « bien trouvé », pas « et alors ? » ni « je ne comprends pas ».

Il doit en rester une dizaine. Sinon, retourne à l'étape 2 avec d'autres territoires, sans baisser la barre.

## 5. Vérifier la disponibilité (obligatoire, dans cet ordre)

1. **Concurrent direct d'abord** (recherche web et GitHub : « nom » + catégorie, « nom » + agent / logiciel / app).
   Un projet du même domaine porte déjà le nom : le candidat est éliminé, même s'il est petit.
2. **Domaines** : pour un mot du dictionnaire, ne perds pas de temps sur le .com exact, regarde les variantes
   (get…, use…, …hq) et les extensions .dev, .sh, .ai. Une réponse RDAP 404 veut dire libre.
3. **Registres** demandés au brief : npm, GitHub (compte ou organisation), PyPI, stores.
4. **Marques** : TMview ou l'INPI pour les finalistes, en classes 9 et 42 (logiciel). Si le site bloque la vérification
   automatique, dis-le et demande à l’utilisateur de vérifier à la main.

Moins de 3 survivants : retourne à l'étape 3.

## 6. Présenter

Entre 3 et 5 noms, pas plus. Pour chacun : le nom, son histoire en une ligne, pourquoi il marche, ce qui est libre et ce
qui demande un contournement, le risque principal, une idée de slogan. Recommande-en un. Conseille de laisser reposer
24 heures avant de choisir.

Si tout est refusé : reviens au brief (étape 1) et demande quel nom existant l’utilisateur aime et pourquoi. C'est le
meilleur indice de son goût. Note-le en mémoire.
