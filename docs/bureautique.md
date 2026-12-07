# Bureautique de Jacquard (lot A « documents », 30/11/2026)

Demande de l’utilisateur : « Tout ce qui est fichier, Microsoft ou Google, les deux doivent être équivalents, pouvoir être faits
et pouvoir être visualisés. » Et : les agents n'écrivent pas de formats propriétaires lourds ; ils écrivent un **format de
travail** ouvert, compact et lisible, et un **convertisseur unique** sort le reste à la demande.

## Formats de travail (ce que les agents écrivent, avec leurs outils d'écriture habituels)

| Contenu | Format de travail | Sorties |
|---|---|---|
| Texte, lettre, rapport | Markdown + en-tête YAML (`titre:`…) — `nom.md` | docx, odt, pdf |
| PDF soigné (CV, lettre) | Typst — `nom.typ` | pdf |
| Classeur | `nom.classeur.yaml` (ou `.classeur.json`), données possibles dans des CSV | xlsx, ods, csv, pdf |
| Présentation | `nom.diapos.yaml` (thème + mises en page dessinées ; `nom.diapos.md` accepté) | pptx, pdf |

Jamais de XML Office, d'« Excel XML 2003 » ni de HTML écrit à la main (règle dans `prompts/jacquard.md`).

### Classeur (`.classeur.yaml`)

```yaml
feuilles:
  - nom: Factures
    donnees: factures.csv          # facultatif : lignes prises dans un CSV (chemin relatif, dossier du projet)
    entete: true                   # 1re ligne en gras, fond, volets figés
    colonnes: [{largeur: 10}, {format: date}, {}, {}, {format: monnaie}, {format: monnaie}]
    formules: { F: "=D{n}*E{n}" }  # facultatif : une formule par colonne, {n} = numéro de ligne
  - nom: Tableau de bord
    figer: A2
    lignes:
      - [Indicateur, Valeur]
      - [Total facturé, {v: "=SUM(Factures!F2:F500)", format: monnaie, gras: true}]
```

Cellule : nombre, texte, booléen, `"=FORMULE"` (noms anglais ou français, `;` accepté), date ISO `2026-11-30`, ou objet
`{v, format, gras, italique, souligne, taille, couleur, fond, aligne, retour, bordure}`. Formats nommés : `monnaie`, `date`,
`mois`, `pourcent`, `pourcentage`, `decimal`, `entier`, `milliers`… ou un code Excel. Aussi : `fusions: [A1:C1]`,
`filtre: true`, `masquee: true`.

### Diapos (`.diapos.md`)

```markdown
# Cours de robotique
## Séance 1

---

# Objectifs
- Comprendre un capteur
  - à ultrasons
![schéma](schema.png)
Notes : apporter les robots
```

### Présentations mises en page (`.diapos.yaml`, 01/12/2026)

Pourquoi : l'oral d'anglais de l’utilisateur est sorti en thème PowerPoint vide (Pandoc + `reference.pptx` par défaut : fond blanc,
titre noir centré, petites images au milieu) et seule la 1re diapo était regardée. Désormais :

- **Moteur** `server/bureautique-diapos.mjs` : un thème (marine, ardoise, foret, bordeaux, sobre, nuit, ou couleurs
  données), puis chaque diapo choisit une mise en page dessinée : `titre`, `section`, `points`, `chiffres`, `image`,
  `image_texte`, `comparaison`, `tableau`, `citation`, `etapes`, `questions`, `fin`, `libre`. Titre/sections/fin sur fond
  sombre, contenu sur fond clair, pied « auteur · n / N », `**gras**` en couleur d'accent, `notes` = texte de l'oral.
  Jacquard calcule les positions et la plus grande taille de texte qui tient (polices Calibri/Cambria/Arial/Times, présentes
  partout). Écrit par pptxgenjs (`ecrirePptx` : formes, tableaux, notes).
- **Contrôles** rendus à l'agent (`controles`) : texte qui déborde même à la taille minimale, trop de points ou de mots,
  image introuvable ou agrandie au-delà de sa définition, mise en page inconnue, contraste < 4,5, 4 diapos « points »
  d'affilée, aucune figure dans tout le deck, diapo sans notes.
- **Rendu de toutes les pages** `server/rendu-pages.mjs` (générique : pptx, odp, docx, odt, xlsx, ods, pdf) : LibreOffice →
  PDF → une image par page (poppler) + planche contact (Chromium sans script ni réseau). convertir_document écrit
  `.apercus/<fichier>-planche.png` et `-dNN.png` et demande de corriger jusqu'à 0 contrôle rouge et une planche propre.
- **Méthode** : skill `presentation-soignee` (histoire, une idée et un visuel par diapo, vraies figures, notes, boucle
  rendu → corrections), donnée au rôle designer.

## Le convertisseur unique

Outil des agents **`convertir_document`** (`source`, `vers`, `cible?`, `verifier?`) ; même chose pour l’utilisateur dans
l'aperçu (« Exporter en… ») et en ligne de commande (`node scripts/bureautique.mjs convertir <source> <format>`).
Il choisit l'outil selon le couple de formats :

| De → vers | Outil |
|---|---|
| Markdown → docx, odt | Pandoc + modèle de référence (`deploy/atelier/modeles`) |
| Markdown → pdf | Pandoc → Typst |
| Typst → pdf | Typst |
| diapos.yaml / diapos.md → pptx ; → pdf | Jacquard (moteur mis en page, `server/bureautique-diapos.mjs`) ; puis LibreOffice |
| classeur.yaml / Excel XML / csv / xlsx → xlsx | Jacquard (vraies formules + valeurs calculées, `fullCalcOnLoad`) |
| classeur → ods, pdf | xlsx de Jacquard → LibreOffice |
| docx → odt, pdf ; pptx → pdf ; doc / xls / ppt / odt / ods / odp → formats récents | LibreOffice sans écran |
| Sens retour : docx → md | Pandoc ; pdf → md : MarkItDown ; xlsx / xml / csv → classeur.json ; pptx → diapos.md : Jacquard |

Sans l'atelier (PC, conteneur arrêté), Jacquard retombe sur ses convertisseurs Node : xlsx et ods (sans dépendance),
docx (bibliothèque `docx`), pptx (`pptxgenjs`), PDF par le Chromium de l'image (sans script ni réseau).

Règles : la source et la sortie sont dans le dossier du projet ; la sortie va **à côté** de la source (ou à `cible`),
**jamais par-dessus** un fichier existant (« nom (2).xlsx ») ; l'écriture repasse par le garde du fil comme un `Write`.

**Vérification avant « fait »** : la réponse de l'outil contient une image de la 1re page rendue
(`.apercus/<fichier>-p1.png`, LibreOffice → PDF → poppler) que l'agent doit regarder, le nombre de pages, et pour un
classeur un **recalcul indépendant par LibreOffice** comparé aux valeurs de Jacquard (`recalcul_libreoffice.ok`).

## Gabarits et graphiques (01/12/2026, niveau des skills d'Anthropic)

- **Documents** (`server/gabarits-documents.mjs`, `modeles/documents/jacquard-documents.typ`) : l'en-tête YAML du Markdown
  choisit `gabarit: sobre | rapport | lettre`, `titre`, `sous_titre`, `auteur`, `date`, `couleur`, `page_de_garde`,
  `sommaire`, `numeros` (lettre : `expediteur`, `destinataire`, `lieu`, `objet`, `reference`, `signature`).
  - PDF : Pandoc traduit le corps en Typst, Jacquard l'habille du gabarit (métadonnées passées en chaînes Typst échappées),
    Typst compose. Un `.typ` écrit par un agent part avec le gabarit et les images qu'il cite (dossiers autorisés seulement).
  - Word : Pandoc écrit le .docx, Jacquard remplace ses styles (polices, couleur, tableaux, légendes, citations, code), ajoute
    en-tête (titre) et pied (« n / N »), marges A4, page de garde, sections numérotées et sommaire (champ TOC mis à jour par
    Word à l'ouverture), puces lisibles. Si le gabarit échoue, la conversion par défaut est rendue avec `note_gabarit`.
- **Classeurs** (`server/bureautique-graphiques.mjs`) : `graphiques:` par feuille (colonnes, barres, lignes, aires, secteurs,
  nuage), vrais graphiques Excel liés aux cellules avec valeurs en cache ; `bandes: true` (lignes alternées) ; impression
  ajustée à la largeur. `verifier` liste les erreurs de formules (`erreurs_formules`, contrôles rouges).
- **Contrôle** : `convertir_document` rend toutes les pages (`server/rendu-pages.mjs`) pour docx, odt, xlsx, ods, pdf et
  présentations : planche + une image par page + contrôles.
- Tests : `scripts/test-livrables.mjs` (partie E avec l'atelier réel quand il répond).

## L'atelier (conteneur séparé)

`deploy/atelier/` (copié dans `/volume1/docker/apps/atelier`, son propre `docker-compose.yml`) : image `pandoc/minimal:
3.14.0.0-debian` (officielle, Debian 12) + Typst 0.15.1 (image officielle `ghcr.io/typst/typst:0.15.1`) + LibreOffice 7.4
sans interface (Writer, Calc, Impress, paquets Debian) + polices compatibles Office (Carlito, Caladea, Liberation) +
poppler + MarkItDown 0.1.9 (pip, épinglé). Image 1,15 Go ; ~20 Mo de mémoire au repos, 300 à 600 Mo pendant une
conversion LibreOffice (plafond 2 Go).

- Réseau : seulement `nas_bac` (réseau interne de Jacquard, **sans Internet**), aucun port publié. URL :
  `http://atelier-documents:7800` (`JACQUARD_ATELIER_URL` pour changer).
- **Aucun dossier monté** : octets en entrée, octets en sortie. Chaque travail dans un dossier temporaire (tmpfs) effacé
  à la fin ; système en lecture seule, `cap_drop: ALL`, `no-new-privileges`, utilisateur 1000, 256 processus au plus,
  2 travaux en même temps. Le bac à sable des agents est sur le même réseau : il ne peut que faire convertir des octets.
- API : `GET /sante` ; `POST /convertir?de=&vers=[&principal=]` (un zip apporte un Markdown et ses images) ;
  `POST /relire?de=` (Markdown) ; `POST /apercu?de=&page=` (PNG d'une page).
- Mettre à jour : changer les versions dans `deploy/atelier/Dockerfile`, recopier, `docker compose build && docker compose up -d`.
- Docling (relecture des PDF complexes) n'est pas installé : il tire PyTorch et ses modèles (plusieurs Go) ; MarkItDown
  couvre la relecture courante. À ajouter dans une image à part si besoin.

## Google (proposition + clic, comme avant)

`proposer_google` gagne deux actions : **`drive_importer`** (un fichier du projet — classeur, document, présentation —
devient un Google Sheet / Doc / Slides : Jacquard le convertit en xlsx / docx / pptx et Drive le convertit à l'envoi ;
le fichier est figé par son empreinte au moment de la carte) et **`drive_exporter`** (un fichier Drive exporté en
docx / xlsx / pptx / pdf / odt / ods / odp / csv dans le dossier du projet ; rien n'est modifié dans Drive). Les deux
passent par une carte que l’utilisateur valide.

## Aperçu dans Jacquard

`web/bureautique.js` + `web/bureautique-rendu.js` (rendu partagé avec l'export PDF) : classeurs (xlsx, xls, ods, Excel
XML, csv, classeur.yaml/json) en tableau à onglets (lettres de colonnes, numéros de lignes, volets figés, formats,
formules en survol et bascule « Formules ») ; documents (docx, doc, odt) en page ; présentations (pptx, odp, diapos.md) en
diapos 16:9 avec notes ; PDF en pages dessinées par **pdf.js servi par Jacquard** (`/vendor/pdfjs/`, aucun CDN), défilement
vertical, sans vignettes. **Une seule barre** sobre : position (page / diapo n sur N), zoom, « Exporter en… », « Voir le
code » (formats texte seulement), télécharger. Le code brut n'est jamais montré d'office.

Sûreté : le serveur rend des données ; tout texte est échappé ; couleurs seulement en hexadécimal ; images seulement en
data: URI d'images matricielles (PNG, JPEG, GIF, WebP, BMP — pas de SVG) ; aucun lien cliquable ; aucune ressource
externe (une image `https://` d'un Markdown n'est jamais chargée) ; un CSV n'importe jamais de formule. Les PDF sont
dessinés sur des canvas (pas de JavaScript du PDF, `isEvalSupported: false`).

## Bibliothèques ajoutées (versions épinglées)

| Paquet | Version | Licence | Pourquoi |
|---|---|---|---|
| `docx` (npm) | 9.15.4 | MIT | écrire un .docx sans l'atelier (repli) |
| `pptxgenjs` (npm) | 4.0.1 | MIT | écrire un .pptx sans l'atelier (repli) |
| `pdfjs-dist` (npm) | 6.5.438 | Apache-2.0 | aperçu des PDF dans Jacquard, servi localement |
| Pandoc (image officielle) | 3.14.0.0 | GPL-2.0 | Markdown ↔ docx/odt/pptx, Markdown → Typst |
| Typst (image officielle) | 0.15.1 | Apache-2.0 | PDF soignés |
| LibreOffice (Debian 12) | 7.4.7 | MPL-2.0 | ODF ↔ Office, anciens formats, PDF fidèle, recalcul |
| MarkItDown (pip) | 0.1.9 | MIT | relire PDF / pptx / xlsx en Markdown |

xlsx, ods, odt, Excel XML et CSV sont écrits et lus **sans dépendance** (`server/bureautique-*.mjs`), formules calculées
par `server/bureautique-formules.mjs` (sous-ensemble courant d'Excel, noms français acceptés ; fonction inconnue → #NAME?
dans la cellule seulement, Excel recalcule tout à l'ouverture).

## Tests

`scripts/test-bureautique.mjs` (formules, classeur.yaml + CSV, Excel XML, aller-retour, docx/odt/pptx/ods relus, rendu
sûr, outil `convertir_document` sur un serveur d'essai avec refus hors du projet, partie atelier si joignable) et
`test/ui/t28-bureautique.mjs` (aperçu dans Chromium, captures dans `test/resultats/bureautique/`).
