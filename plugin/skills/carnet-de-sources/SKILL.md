---
name: carnet-de-sources
description: Travailler comme NotebookLM sur les documents de l’utilisateur : carnet de sources (dossier sources/ d'un projet), réponses tirées uniquement des sources avec citations [n] et page, puis guide d'étude, note de synthèse, FAQ, chronologie, fiches de révision, quiz et carte mentale tirés des sources. À lire quand l’utilisateur donne des documents à étudier, demande « d'après mes cours / ce PDF / ces sources », des révisions, un quiz, des fiches ou une carte mentale.
roles: documentaliste, redacteur, chercheur, analyste-donnees, designer, jacquard-principal
mots: notebooklm, carnet, sources, cours, reviser, revision, fiches, flashcards, quiz, qcm, carte mentale, mind map, guide d'etude, synthese, faq, chronologie, citations
categorie: etude
---

# Carnet de sources

Écrite le 01/12/2026 (audit NotebookLM). Le principe de NotebookLM : **rien que les sources, et chaque affirmation renvoie à son passage**.

## 1. Le carnet
- Un carnet = le dossier **`sources/`** d'un projet (un projet par sujet : « Cours d'asservissement », « Dossier logement »…). Crée le projet s'il n'existe pas (`creer_projet`) et dis à l’utilisateur de glisser ses fichiers dans `sources/` (onglet Fichiers), ou range-les toi-même s'ils sont déjà dans le projet.
- Types lus : PDF (page par page ; un scan doit d'abord passer à l'OCR avec `pdf_operation`), Word, PowerPoint (diapo par diapo), Excel, OpenDocument, Markdown, texte, pages web enregistrées (`telecharger` puis déplace dans `sources/`), sous-titres .srt / .vtt (une vidéo YouTube : `lire_youtube`, puis enregistre la transcription dans `sources/`).
- Rien n'est modifié dans les fichiers : Jacquard tient un index à part, mis à jour tout seul à chaque recherche.

## 2. Répondre d'après les sources
`chercher_archive({ question: '…', dans: 'sources' })` rend des **passages numérotés** (source, page, extrait) et la liste des sources du carnet. Ensuite :
1. Plusieurs recherches si besoin (mots différents, synonymes, termes techniques) : le plein texte trouve les mots, pas le sens.
2. Réponds **uniquement** d'après les passages ; chaque phrase qui s'appuie sur un passage porte son numéro `[2]`.
3. Termine par la liste des numéros cités : `[2] `sources/cours-ch3.pdf`, p. 12` (le chemin entre accents graves est cliquable dans Jacquard).
4. Ce que les sources ne disent pas : dis-le (« tes sources ne parlent pas de… »), puis, seulement si l’utilisateur le veut, complète en le séparant clairement (« hors sources : … »).

## 3. Produire à partir des sources
Toujours depuis des passages relus avec `chercher_archive` (pas de mémoire), et toujours cité.
- **Guide d'étude, note de synthèse, FAQ, chronologie, glossaire** : Markdown avec en-tête YAML (gabarit `sobre`, ou `rapport` si long), citations `[n]` et liste des sources à la fin ; `convertir_document` vers pdf ou docx (skill `document-word`).
- **Fiches, quiz, carte mentale** : tu écris seulement les **données** en JSON, Jacquard les habille de son gabarit (page interactive, deux thèmes, téléphone) et les vérifie :
  - `revision/ch3.fiches.json` : `{ "titre": "…", "fiches": [ { "recto": "notion ou question", "verso": "réponse courte", "source": "sources/cours.pdf, p. 12" } ] }` — 15 à 40 fiches, une notion par fiche ;
  - `revision/ch3.quiz.json` : `{ "titre": "…", "questions": [ { "q": "…", "choix": ["…", "…", "…"], "bonne": 1, "explication": "pourquoi, et pourquoi pas les autres", "source": "…" } ] }` — `bonne` est l'index du bon choix (0 = le premier), distracteurs plausibles ;
  - `revision/ch3.carte.json` : `{ "titre": "…", "enfants": [ { "titre": "…", "note": "…", "source": "…", "enfants": [ … ] } ] }` — 3 niveaux, 5 à 8 branches principales.
  - Puis `convertir_document({ source: 'revision/ch3.quiz.json', vers: 'page.html' })` : la page est écrite à côté (`ch3.quiz.page.html`) avec sa planche de contrôle ; corrige jusqu'à 0 contrôle rouge.
- Montre la page **dans ton message** : `![Quiz du chapitre 3](revision/ch3.quiz.page.html)` (L’utilisateur joue directement dans le chat).

## Pièges connus
- Un PDF sans texte (scan) apparaît dans `illisibles` : OCR d'abord.
- Une source très longue : précise `sources: ['cours-ch3.pdf']` pour chercher dedans seulement.
- Ne mélange pas deux carnets : un projet par sujet.

## 4. Résumé audio et vidéo
- **Résumé audio (podcast à deux voix)** : écris `revision/ch3.podcast.md` : en-tête YAML facultatif (`titre`, `voix_a: upmc:1` Pierre, `voix_b: upmc:0` Jessica, `vitesse: 1`), puis une réplique par ligne `A: …` / `B: …`, et `## Titre` pour un chapitre. Formats : « court » (3 à 5 min, ~600 mots), « approfondi » (10 à 15 min), « débat » (A et B défendent deux lectures), « critique » (B pointe les limites). Une voix pose les questions d'un étudiant, l'autre explique avec des exemples tirés des sources ; pas de lecture de liste, pas de citations [n] à l'oral (dis « d'après ton cours du chapitre 3 »). Puis `convertir_document` vers `mp3` et montre-le : `![Résumé audio du chapitre 3](revision/ch3.podcast.mp3)`.
- **Lecture à voix haute** d'un document Markdown : `convertir_document` vers `mp3`.
- **Résumé vidéo** : une présentation (skill `presentation-soignee`) dont chaque diapo a des `notes` = le texte dit ; `convertir_document` vers `mp4` (diapos en images, notes lues, sous-titres intégrés). 6 à 12 diapos, notes de 2 à 4 phrases.
- Tout se fait sur le NAS (Piper, FFmpeg) : quelques minutes de calcul pour 10 minutes d'audio, dis-le à l’utilisateur avant un format long.
