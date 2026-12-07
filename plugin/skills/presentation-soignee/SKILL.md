---
name: presentation-soignee
description: Faire une présentation PowerPoint (.pptx) soignée, au niveau de Claude : histoire, une idée par diapo, thème, mises en page dessinées (chiffres clés, figures en grand, comparaison, étapes), texte de l'oral dans les notes, puis contrôle de TOUTES les diapos sur une planche et corrections jusqu'à ce qu'elle soit propre. À lire avant toute présentation, oral, soutenance ou diaporama.
roles: designer, redacteur
mots: presentation, diapos, diaporama, slides, powerpoint, pptx, oral, soutenance, expose, deck, keynote, pitch
---

# Présentation soignée

Écrite le 01/12/2026 après un oral d'anglais raté. Méthode de la skill « pptx » d'Anthropic (une idée et un visuel par diapo, palette assumée, rendu en images puis vérification de chaque diapo), adaptée au moteur de Jacquard.

## L'outil

Tu écris **`nom.diapos.yaml`** dans le projet, puis `convertir_document({ source: 'nom.diapos.yaml', vers: 'pptx' })`. Jacquard place tout (positions, tailles de texte qui tiennent, thème) et rend :
- `controles` : ce qu'il a vu en disposant (texte qui déborde, trop de mots, image introuvable ou floue, contraste, monotonie) ;
- `verification.planche` : **toutes les diapos rendues par LibreOffice sur une seule image**, et `images_des_pages` (une image par diapo).

Rien à installer : le moteur (pptxgenjs) est DANS Jacquard, pas dans le bac à sable ; n'écris pas de script python-pptx ou SVG → PNG → PDF pour une présentation. Ne dis jamais « je ne peux pas faire de PowerPoint » : c'est cette voie. Ne propose pas un PDF à la place d'un pptx demandé. Un `.diapos.md` marche aussi (mises en page devinées), mais pour un vrai livrable écris le YAML.

## 1. Avant d'écrire (5 minutes qui changent tout)
1. **Public, durée, consigne** : relis la consigne (points obligatoires, durée, langue). Compte : ~1 diapo par minute, 8 à 14 pour 10 minutes.
2. **L'histoire en 3 phrases** : le problème, ce que tu as fait, ce qui en sort. Chaque diapo fait avancer cette histoire.
3. **Le titre de chaque diapo est une phrase qui dit la conclusion** (« Le contrôleur allait bien : les données étaient vieilles »), pas un sujet (« Résultats »).
4. **Le cœur technique** : la méthode principale du sujet (ex. la méthode d'approche et de docking d'un stage) a SA diapo, avec un schéma. Liste les points obligatoires de la consigne et coche-les ; demande-toi ce qu'un jury technique viendrait chercher.
5. **Les vrais médias d'abord** : photos et vidéos de la personne (son site, ex. `/mnt/nas/Projets/siteweb/public/<projet>` ; son rapport ; ses dépôts) avant tout schéma redessiné ou toute image générée. Accès refusé : demande-le tout de suite (demander_dossier), pas à la fin. Image tirée d'une vidéo : video_monter (vignette).
6. **Les vraies figures** : prends les images du sujet (rapport, photos, captures, graphiques déjà faits). Copie-les dans le projet avec tes outils de fichiers (jamais une commande Linux sur le PC Windows). Ne redessine un schéma (outil `diagramme`, en PNG ≥ 1600 px de large) que s'il n'existe pas.

## 2. Écrire le YAML

```yaml
theme: proprio          # ou marine, ardoise, foret, bordeaux, sobre, nuit, ou { base: marine, accent: '1F3A5F', accent2: 'E07A3F' }
duree_minutes: 10        # contrôle rouge si les notes dépassent (~130 mots par minute)
pied: "Prénom Nom · Sujet"
diapos:
  - { mise_en_page: titre, titre: "…", sous_titre: "…", auteur: "…", image: img/photo.jpg }
  - mise_en_page: chiffres
    titre: Crossing a room is easy. **Docking** is not.
    chiffres: [{ valeur: "±20 cm", legende: "…" }, { valeur: "±1 cm", legende: "…" }]
    notes: Texte de l'oral, tel qu'il sera dit.
```

Mises en page : `titre`, `section`, `points`, `image_texte`, `image`, `chiffres`, `comparaison`, `tableau`, `citation`, `etapes`, `questions`, `fin`, `libre`, et la vidéo (`video:` + `apercu:`). **Exemple complet et champs de chaque mise en page : `lire_skill presentation-yaml`** (à lire avant d'écrire le premier YAML). Partout : `notes`, `message`, `rubrique` ; `**gras**` = mot en couleur d'accent.

## 3. Règles de design
- **Une idée par diapo, un visuel par diapo** (figure, chiffre, schéma, tableau, étapes). Une diapo de texte seul est l'exception.
- **Peu de mots à l'écran** : 40 au plus, 3 à 5 points de 12 mots au plus. Le reste va dans `notes` : c'est le texte de l'oral.
- **Varier les mises en page** : jamais 3 fois la même d'affilée. Alterner chiffres, image, comparaison, étapes.
- **Les chiffres qui comptent en grand** (`chiffres`, `comparaison` avec `valeur`) plutôt que noyés dans une phrase.
- **Les figures en grand** : `image` pour un graphique qu'on doit lire ; `image_texte` quand deux ou trois idées l'accompagnent. Recadre avant (image_traiter) une figure qui a trop de marges.
- **Un thème, deux couleurs** : l'accent pour titres et chiffres, l'accent2 pour quelques touches. Titre, sections et fin sur fond sombre, contenu sur fond clair. Pas d'arc-en-ciel, pas d'émoticônes, pas de dégradés.
- **Sobre et « qui ressemble » à la personne** : son ton dans les titres, pas de formules de communication, pas de « In conclusion » / « Thank you for your attention » en grand.
- Oral en langue étrangère : notes en phrases courtes et simples, mots faciles à prononcer, chiffres écrits comme ils se disent.

## 4. Contrôler, corriger, recommencer (obligatoire)
1. Convertis, puis lis `controles` : chaque **rouge** se corrige (raccourcir, couper la diapo en deux, image plus grande). Les **orange** se corrigent sauf raison dite.
2. **Ouvre la planche** (Read sur `verification.planche`) et regarde CHAQUE diapo : texte coupé ou collé au bord, chevauchement, image minuscule ou floue, diapo vide ou surchargée, déséquilibre (tout en haut, vide en bas), même mise en page répétée, faute de frappe. Ouvre l'image d'une diapo douteuse pour zoomer.
3. Corrige le YAML, reconvertis (le nouveau fichier a un autre nom : supprime ou renomme l'ancien à la fin, garde un seul livrable), regarde à nouveau. Recommence jusqu'à : 0 rouge, planche propre.
4. **Relecture par un autre agent** (lancer_fil rôle « relecteur », ou un autre modèle) dès que c'est un oral noté, une langue étrangère ou que l’utilisateur l'a demandé : anglais naturel, ton « IA », faits contre la source, consigne cochée. Et **délègue** les parties indépendantes quand on te le demande (médias, schémas, relecture).
5. **Durée** : `oral.minutes` dans la réponse doit tenir dans la consigne ; coupe d'abord ce qui n'est pas le cœur du sujet.
6. Livre : chemin du `.pptx`, nombre de diapos, durée estimée de l'oral (mots des notes / 130 par minute), et **montre la planche** à l’utilisateur (afficher_fichier). Dis honnêtement ce qui reste imparfait.

## Après la livraison
- Google Slides : propose `proposer_google` action `drive_importer` sur le `.pptx` (carte que l’utilisateur valide).
- Vidéos : dans la diapo qui en parle (`video:` + `apercu:`, voir presentation-yaml), et dans les notes le moment où la lancer.
- Un seul livrable final dans le dossier : range les essais dans un sous-dossier `essais/`.

## Pièges connus
- Commande Linux envoyée sur le PC Windows : copie les fichiers avec les outils de fichiers ou côté NAS, jamais `for … cp` sur le PC.
- Une image SVG : convertis-la d'abord en PNG (image_traiter ou diagramme en png).
- Ne dis pas « fait » sur la foi du seul `ok: true` : la planche est la preuve.
