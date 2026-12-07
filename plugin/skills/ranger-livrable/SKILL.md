---
name: ranger-livrable
description: Ranger un livrable fini (guide, rapport, fiche, document produit pour l’utilisateur) au bon endroit de ses dossiers du NAS, en une passe et sans carte inutile. À utiliser quand un travail produit un fichier à garder, avant de dire où il est.
roles: documentaliste, pilote-projet, redacteur
mots: ranger, livrable, suivi, parcours, journal, lisezmoi, dossier, archive
---

# Ranger un livrable

Fiche Évolution `3d023521ca79` (30/11) : un agent rangeait un guide en 3 écritures et 2 cartes d'accord, en devinant le
dossier. Cette méthode le fait en une passe.

1. **Vérifier tes droits** : `fiche_projet` avec `acces: true` donne les dossiers de l’utilisateur et leur droit (lecture,
   écriture, noms seulement). Tu ne ranges que dans un dossier en écriture.
2. **Choisir le dossier** avec cette table (source : `Suivi/LISEZMOI.md`, qui fait foi ; relis-le s'il a pu changer) :

   | Livrable | Dossier |
   |---|---|
   | Cours suivis, guides de méthode d'études, style de rapports | `Suivi/parcours/formation/` (le contenu de cours lui-même : `Cours/` ou `Etudes/`) |
   | Fiche d'un projet de l’utilisateur (ce qu'il a fait, résultats, liens) | `Suivi/parcours/projets/` |
   | Niveau, compétence apprise | `Suivi/parcours/competences/` |
   | Stage, attestation, bilan | `Suivi/parcours/experiences/` |
   | Décision importante et ses raisons | `Suivi/decisions/` |
   | Contact professionnel | `Suivi/reseau/` |
   | CV | `Travail/CV/` ; candidature : `Travail/Candidature/` |
   | Document de Jacquard lui-même | `Projets/jacquard/` |
   | Brut (conversations, journaux) | jamais : on n'y écrit pas |

   Doute entre deux dossiers : le plus précis ; s'il n'existe pas, son parent, et dis-le.
3. **Écrire avec les outils de fichiers** (`Write` / `ecrire_fichier`, `Edit` / `modifier_fichier`), pas avec des
   commandes `mkdir` / `cp` : les dossiers se créent avec le fichier, et les commandes shell déclenchent une carte.
4. **LISEZMOI** : si le dossier n'en a pas, crée un `LISEZMOI.md` de 3 à 5 lignes (ce qu'on y met, date de création).
   S'il en a un, ajoute une ligne pour ton livrable seulement si la liste des fichiers y est tenue.
5. **Journal** : une ligne dans `Suivi/journal/AAAA-MM.md` (ajout seul, jamais d'écrasement), au format
   `AAAA-MM-JJ · <fait en une phrase> · source : <chemin du fil ou du fichier>`. Niveau N1 pour le pro ; un livrable privé
   suit les niveaux de `Suivi/LISEZMOI.md` (N3 dans `Suivi/_prive`).
6. **Jamais** : supprimer, déplacer ou écraser un fichier existant (Edit garde une copie), écrire un secret (numéro de
   compte, IBAN, carte, identifiant, mot de passe, code).
7. **Compte rendu** : le chemin complet du livrable, du LISEZMOI et de la ligne de journal.
