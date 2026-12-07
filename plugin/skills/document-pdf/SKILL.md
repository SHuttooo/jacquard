---
name: document-pdf
description: Faire un PDF soigné au niveau de Claude (rapport, lettre, fiche, CV, affiche texte, document à imprimer ou envoyer) avec les gabarits Typst de Jacquard, et choisir le bon outil pour un PDF existant (fusion, découpe, OCR, formulaire). Contrôle de toutes les pages sur la planche avant de livrer. À lire avant tout livrable PDF.
roles: redacteur, documentaliste, designer
mots: pdf, imprimer, typst, lettre, cv, fiche, rapport, mise en page, document a envoyer
---

# PDF soigné

Écrite le 01/12/2026. Méthode reprise de la skill « pdf » d'Anthropic (le bon outil selon le cas, rendu de chaque page et relecture), adaptée à l'atelier du NAS.

## Quel chemin
| Besoin | Chemin |
|---|---|
| Rapport, note, lettre, compte rendu | `nom.md` avec en-tête YAML (skill `document-word` : gabarits sobre, rapport, lettre), puis `convertir_document` vers `pdf` |
| Mise en page libre (CV, fiche, affiche, tableau imprimable, deux colonnes) | `nom.typ` écrit en Typst, qui peut importer le gabarit, puis `convertir_document` vers `pdf` |
| Un .docx / .xlsx / .pptx existant → PDF | `convertir_document` vers `pdf` |
| Fusionner, découper, extraire, OCR d'un scan, filigrane, compresser | `pdf_operation` (skill `atelier-pdf-diagrammes`) |
| Lire un PDF | `convertir_document` vers `md` |

## Typst à la main (mise en page libre)

```typst
#import "jacquard-documents.typ": document, lettre
#show: document.with(titre: "Fiche de révision", gabarit: "sobre", couleur: rgb("#2E8B57"))

#grid(columns: (1fr, 1fr), gutter: 12pt,
  [== Définitions
   - *Couple* : force × bras de levier],
  [== Formules
   $ tau = r times F $],
)
```

Le gabarit `jacquard-documents.typ` est fourni par Jacquard à la conversion (ne le recopie pas dans le projet). Sans lui, commence par `#set page(paper: "a4", margin: 2cm)` et `#set text(font: "Carlito", size: 11pt, lang: "fr")`. Polices disponibles : Carlito (= Calibri), Caladea (= Cambria), Liberation Sans/Serif/Mono, DejaVu, Noto. Images : chemin relatif depuis le .typ, dans le projet.

## LaTeX
- **Formules dans un document** : dans le Markdown, `$E = mc^2$` en ligne et `$$\int_0^1 f(x)\,dx$$` en bloc ; elles passent dans le PDF (Typst) et dans le Word (équations Word).
- **Document LaTeX complet** (rapport scientifique, TP, article, quand l’utilisateur le demande ou quand le sujet l'impose) : `nom.tex` avec ses images à côté, puis `convertir_document` vers `pdf` (latexmk dans l'atelier). Paquets disponibles : ceux de TeX Live « base, recommandés, français, sciences, TikZ » (amsmath, graphicx, hyperref, geometry, booktabs, siunitx, babel french, tikz, pgfplots…). Pas de `\write18` ni de minted (pas de commande système) : `listings` pour le code. Une erreur de compilation revient avec sa ligne (`fichier.tex:42: …`) : corrige et recompile.
- `.tex` vers `docx` ou `md` : traduction par Pandoc (la mise en page LaTeX ne suit pas, le contenu oui).

## Contrôler, corriger, livrer
Ouvre `verification.planche` (Read) et regarde chaque page : marges, rien qui sort de la page, pas de page presque vide ni de titre seul en bas, images nettes, accents corrects, numéros de page. Corrige la source (.md ou .typ), reconvertis, regarde à nouveau ; seulement alors c'est fait. Livre le PDF et montre la planche.

## Pièges connus
- Remplir un formulaire PDF officiel (champs) : pas encore d'outil dédié. Dis-le, et propose de remplir le texte dans un document à part ou de préparer les réponses champ par champ.
- Un PDF à signer : Jacquard ne signe jamais à la place de l’utilisateur.
- Ne remplace jamais un Word demandé par un PDF (ou l'inverse) sans son accord.
