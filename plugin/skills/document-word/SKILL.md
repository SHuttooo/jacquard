---
name: document-word
description: Faire un document Word (.docx) ou un PDF de texte soigné, au niveau de Claude : rapport, compte rendu, note, dossier, mémoire, CV en texte, lettre. Markdown avec en-tête YAML (gabarit sobre, rapport ou lettre), conversion par convertir_document, puis contrôle de TOUTES les pages sur la planche et corrections jusqu'à ce qu'elle soit propre. À lire avant tout livrable Word, docx, rapport ou PDF de texte.
roles: redacteur, documentaliste, designer, analyste-donnees
mots: word, docx, document, rapport, compte rendu, note, memoire, dossier, lettre, courrier, pdf, odt, mise en page, sommaire
---

# Document Word ou PDF soigné

Écrite le 01/12/2026. Méthode reprise de la skill « docx » d'Anthropic (structure d'abord, styles cohérents plutôt que mise en forme à la main, rendu de chaque page en image et relecture avant de livrer), adaptée aux gabarits de Jacquard.

## L'outil

Tu écris **`nom.md`** (Markdown avec un en-tête YAML) dans le projet, puis `convertir_document({ source: 'nom.md', vers: 'docx' })` (ou `pdf`, `odt`). Jacquard applique le gabarit et rend `verification.planche` : **toutes les pages rendues sur une seule image**, plus une image par page (`images_des_pages`) et des `controles_rendu`.

C'est la voie normale pour un vrai .docx : ne dis jamais que Word est impossible ou « pas installé », n'écris jamais de XML Office à la main, et ne livre pas un autre format que celui demandé sans l'accord de l’utilisateur.

## 1. L'en-tête YAML

```yaml
---
titre: Rapport de stage ROB4
sous_titre: Contrôle de trajectoire d'un bras six axes
auteur: Prénom Nom
date: 1er décembre 2026
gabarit: rapport        # sobre (défaut) · rapport · lettre
couleur: "#1F4E79"      # accent (titres, tableaux, liens) ; garde la même dans tout un projet
page_de_garde: true     # défaut : oui pour « rapport »
sommaire: true          # défaut : oui pour « rapport »
numeros: true           # sections 1, 1.1, 1.1.1 ; défaut : oui pour « rapport »
---
```

- **sobre** : note, compte rendu, fiche, document de 1 à 5 pages. Titre en haut, pas de page de garde.
- **rapport** : rapport de stage, mémoire, dossier long. Page de garde, sommaire, sections numérotées, texte justifié, en-tête avec le titre, pied « n / N ».
- **lettre** : courrier. Remplace titre/auteur par `expediteur`, `destinataire` (plusieurs lignes avec `|`), `lieu`, `date`, `objet`, `reference`, `signature`. La mise en page lettre (blocs adresse, objet, signature) est faite en **PDF** ; en Word, seul le corps est repris.

## 2. Écrire le corps

1. **Plan d'abord** : les titres `#` (parties), `##`, `###` racontent le document à eux seuls. Pas plus de 3 niveaux. Ne numérote pas les titres à la main (`numeros: true` le fait).
2. **Paragraphes courts**, une idée chacun. Listes pour les énumérations, pas pour tout.
3. **Tableaux** en Markdown, avec une légende juste en dessous : `: Résultats des essais` (ligne qui commence par deux-points). Aligne les nombres à droite (`|---:|`). Au-delà de 6 colonnes, découpe ou passe en annexe.
4. **Figures** : `![Légende complète de la figure](img/figure.png)` sur sa propre ligne. Image dans le projet, ≥ 1200 px de large ; un graphique se fait avec un script (matplotlib) ou l'outil `diagramme`, jamais une image générée. Une figure sans légende n'est pas finie.
5. **Notes de bas de page** : `texte[^1]` puis `[^1]: la note`. **Citations** : `> texte`. **Code** : bloc ``` avec le langage.
6. **Saut de page** volontaire : `<!-- saut de page -->` seul sur sa ligne (pour une annexe, par exemple).
7. **Français soigné** : accents et majuscules accentuées (É), apostrophes typographiques bienvenues, dates en toutes lettres, unités avec espace (12 mm, 30 %).

## 3. Contrôler, corriger, livrer

Ouvre la planche (Read) et regarde **chaque page**, puis zoome sur une page douteuse avec son image :
- titre seul en bas de page, page presque vide, page blanche ;
- tableau qui déborde ou coupé, colonne trop étroite (mots coupés), image trop petite, floue ou qui déborde ;
- figure ou tableau sans légende, numérotation des sections incohérente ;
- sommaire : dans le PDF, il a les numéros de page ; dans Word, il est mis à jour à l'ouverture (Word demande de mettre à jour les champs : c'est normal, dis-le à l’utilisateur) ;
- tout `controles_rendu` rouge, et `note_gabarit` (gabarit non appliqué : corrige l'en-tête YAML).

Corrige le **Markdown** (jamais le .docx), reconvertis, regarde à nouveau. Seulement quand la planche est propre, c'est fait : livre le fichier (dossier où l’utilisateur range ce sujet) et montre-lui la planche.

## Pièges connus
- Un PDF pour imprimer ou envoyer : `vers: 'pdf'` (Typst, meilleure typographie que Word converti). Un fichier que l’utilisateur va modifier : `docx`.
- Ne colle pas un énorme tableau de données dans un document : mets-le dans un classeur (skill `classeur-excel`) et résume-le.
- Modifier un .docx existant de l’utilisateur : relis-le (`convertir_document` vers `md`), travaille sur le Markdown, reconvertis en **nouveau** fichier ; dis-lui que la mise en forme vient du gabarit, pas de son fichier d'origine.
