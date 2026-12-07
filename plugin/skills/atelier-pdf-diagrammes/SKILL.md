---
name: atelier-pdf-diagrammes
description: Éditer des PDF existants (fusionner, découper, extraire des pages, compresser, OCR d'un scan, filigrane) et dessiner des schémas ou diagrammes (architecture, organigramme, Gantt, séquence) avec les outils pdf_operation et diagramme de l'atelier du NAS. À lire avant un travail sur un PDF ou un schéma.
roles: redacteur, documentaliste, architecte, analyste-donnees, designer
mots: pdf, fusionner, decouper, ocr, scan, compresser, schema, diagramme, mermaid, d2, architecture, gantt
---

# PDF et diagrammes (atelier du NAS)

## Quel outil
- Créer un PDF à partir d'un texte, d'un Markdown, d'un docx : `convertir_document`.
- Modifier un PDF qui existe : `pdf_operation` (action = fusionner, decouper, extraire_pages, supprimer_pages, compresser, pivoter, filigrane, numeroter, ocr, en_images, depuis_images, infos).
- Un schéma : `diagramme` (texte Mermaid, D2, Graphviz, PlantUML…), jamais un dessin à la main ni une image générée.
Ces outils ne sont pas listés : `chercher_outil({ noms: ['diagramme'] })` puis `utiliser_outil({ nom: 'diagramme', arguments: {…} })`.

## PDF
1. Chemins relatifs au dossier du projet, dans l'ordre voulu (fusion : ordre des fichiers).
2. Pages numérotées à partir de 1 : « 3 », « 2-5 », « 1,4,7-9 ».
3. Scan illisible → `ocr` d'abord, puis lis le PDF produit.
4. Le résultat ne remplace jamais l'original (suffixe -fusion, -ocr, -2…).

## Diagrammes
1. Choisis le langage : Mermaid pour flux, séquence, Gantt, états, mindmap ; D2 pour une architecture lisible ; Graphviz pour un graphe dense ; PlantUML pour l'UML et le C4.
2. Écris court : identifiants simples, libellés entre crochets ou guillemets, sens `LR` pour une architecture.
3. L'outil rend `nom.svg` (à insérer dans un document), `nom.png` (aperçu) et la source (à garder pour modifier plus tard).
4. Erreur de syntaxe : lis le message de Kroki, corrige la ligne, relance. Après deux échecs, simplifie (moins de styles).
5. Regarde le PNG dans l'aperçu : lisible, rien ne se chevauche, libellés en français.

Exemple Mermaid :

    flowchart LR
      PC[PC Windows] -->|SSH| NAS[(NAS UGREEN)]
      NAS --> J[Jacquard] --> A[Atelier]
