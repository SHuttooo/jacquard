---
name: presentation-yaml
description: Référence du format « nom.diapos.yaml » des présentations Jacquard (convertir_document → pptx) : exemple complet, champs de chaque mise en page, thèmes, vidéo. Compagnon de la skill presentation-soignee, à lire avant d'écrire le premier YAML.
roles: designer, redacteur
mots: diapos.yaml, mise_en_page, presentation, pptx, theme, video, chiffres, comparaison, etapes, tableau
---

# Format « nom.diapos.yaml » (référence)

La méthode (histoire, design, contrôle sur la planche) est dans la skill `presentation-soignee`. Ici : le format seul.

## Exemple complet

```yaml
theme: proprio        # proprio (blanc cassé, marine, touche de rouge : le style que l’utilisateur préfère), marine, ardoise, foret, bordeaux, sobre, nuit — ou { base: marine, accent: '1F3A5F', accent2: 'E07A3F' }
duree_minutes: 10      # durée de l'oral : contrôle rouge si les notes dépassent (~130 mots par minute)
pied: "Prénom Nom · Sujet"    # bas de chaque diapo de contenu, avec « n / N »
diapos:
  - mise_en_page: titre
    titre: Teaching a robot to park on its charger
    sous_titre: Internship at Botshare, Berlin · April–July 2026
    auteur: Prénom Nom
    date: December 2026
    image: img/robot.jpg          # facultatif : photo à droite
  - mise_en_page: chiffres
    rubrique: "01 · The problem"  # petite étiquette au-dessus du titre (facultatif)
    titre: Crossing a room is easy. **Docking** is not.
    chiffres:
      - { valeur: "±20 cm", legende: "good enough to cross a room" }
      - { valeur: "±1 cm", legende: "needed to dock, every time" }
    notes: |
      Texte de l'oral, phrases courtes, tel qu'il sera dit.
  - mise_en_page: section
    numero: 2
    titre: Simulation first
  - mise_en_page: image_texte
    titre: Three tags instead of one
    image: img/tags.png
    cote: droite                  # ou gauche
    points:
      - One tag gives a good **position**, a poor angle
      - The outer pair gives the **direction**
  - mise_en_page: image
    titre: "The real cause: an overloaded CPU"
    image: img/latency.png
    legende: Age of the detections, before and after
    message: "Fresh data first, **then** tune the controller."
  - mise_en_page: comparaison
    titre: One process instead of three
    gauche: { titre: Before, valeur: "250–700 ms", points: ["3 processes, 2 copies per frame"] }
    droite: { titre: After, valeur: "~1 frame", points: ["CPU down to ~45 %"] }
  - mise_en_page: etapes
    titre: Ten weeks, two halves
    etapes:
      - { titre: Understand, texte: "Read the code", periode: "Weeks 1–2" }
      - { titre: Simulate, texte: "Gazebo, 3 tags", periode: "Weeks 3–5" }
      - { titre: Repair, texte: "Encoder, navigation", periode: "Weeks 6–8", accent: true }
  - mise_en_page: tableau
    titre: Results against objectives
    colonnes: [Objective, Status]
    lignes:
      - ["Docking in simulation", "Done: 1–2 cm, 1°"]
      - ["Docking on the real robot", "Works, **not measured**"]
  - mise_en_page: citation
    texte: Before touching a gain, check the data is fresh.
    auteur: What I take away
  - mise_en_page: questions       # ou « fin »
    titre: Quiz
    points: ["Why does one tag give a poor angle?", "…"]
```

Toutes les mises en page : `titre`, `section` (numero), `points` (points, texte, image facultative), `image_texte` (image + points ou texte, `cote`), `image` (une figure en grand, `legende`), `chiffres` (1 à 4 `{ valeur, legende }`, `texte` dessous), `comparaison` (`gauche` / `droite` : titre, valeur, image, points, texte), `tableau` (`colonnes`, `lignes`, `largeurs` relatives ; « Done / Fait » en vert, « Not / To do / Ouvert » en orange), `citation`, `etapes` (2 à 6 `{ titre, texte, periode, accent }`), `questions`, `fin`, `libre` (`elements` : `{ type: texte|image|forme, x, y, w, h }` en pouces sur 13,33 × 7,5 — à éviter sauf besoin réel). Partout : `notes`, `message` (phrase à retenir en bas), `rubrique`. `**gras**` = mot mis en couleur d'accent.


## Vidéo dans une diapo

Sur une diapo `image` ou `image_texte` : `video: media/accostage.mp4` à la place de `image:`, avec
`apercu: media/accostage-vignette.png` (image tirée de la vidéo : video_monter, action vignette). MP4 (H.264) de préférence,
léger (video_monter pour couper ou compresser). Dans les notes : à quel moment la lancer, et sa durée.
