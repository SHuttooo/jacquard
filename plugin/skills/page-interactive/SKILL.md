---
name: page-interactive
description: Faire une page interactive au niveau des artefacts de Claude et du canvas de ChatGPT : tableau de bord, simulateur, calculateur, mini-appli, quiz, frise, comparateur, explication animée. Un seul fichier .page.html autonome (aucune ressource extérieure), lisible en clair et en sombre, sur ordinateur et téléphone, vérifié par captures avant d'être montré. À lire avant toute page, appli, visualisation interactive ou tableau de bord.
roles: designer, analyste-donnees, redacteur, codeur
mots: page, html, interactif, artefact, artifact, canvas, tableau de bord, dashboard, simulateur, calculateur, mini-appli, quiz, frise, visualisation, widget
---

# Page interactive

Écrite le 01/12/2026. Méthode reprise des règles des artefacts de Claude (une page autonome, des couleurs en variables pour les deux thèmes, lisible sur téléphone, complète au repos, contrôlée par un rendu avant d'être livrée), adaptée à l'aperçu de Jacquard.

## Quand en faire une
Quand l’utilisateur va **utiliser** ou **regarder** quelque chose plutôt que le lire : régler un paramètre et voir le résultat, explorer des données, s'entraîner (quiz, fiches), suivre une frise. Un texte à garder ou à envoyer reste un document (skill `document-word`) ; des chiffres à recalculer dans Excel, un classeur (skill `classeur-excel`).

## Les règles de l'aperçu de Jacquard
La page s'ouvre dans un cadre isolé **sans réseau** : aucun CDN, aucune police Google, aucune image par URL, aucun `fetch`. Donc :
- **un seul fichier** `nom.page.html` : `<style>` et `<script>` dedans ; images en `data:` (petites) ou dessinées en SVG / canvas ;
- pas de bibliothèque extérieure : JavaScript simple, graphiques en **SVG** dessinés à la main (une échelle, des marques, des étiquettes) ;
- polices système : `font-family: system-ui, "Segoe UI", Roboto, sans-serif` ; chiffres alignés : `font-variant-numeric: tabular-nums` ;
- `localStorage` peut échouer : toujours dans un `try/catch`, et la page marche sans ;
- pas de `alert()`, `confirm()`, `prompt()` : fais les confirmations dans la page.

## Une vraie mini-appli : le pont `window.jacquard`
Dans Jacquard, chaque page reçoit un petit pont (rien à charger) :
- **Thème de Jacquard** : les variables `--j-fond`, `--j-surface`, `--j-surface-2`, `--j-texte`, `--j-discret`, `--j-accent`, `--j-trait`, `--j-bon`, `--j-alerte`, `--j-erreur` sont posées sur `:root` (et suivent les changements de thème). Écris `background: var(--j-fond, #f6f7f9)` : la valeur après la virgule sert hors de Jacquard (impression, téléchargement). `document.documentElement.dataset.jacquardTheme` vaut `sombre` ou `clair`.
- **État qui dure** : `await jacquard.etat.lire()` et `await jacquard.etat.ecrire(objet)` (JSON, 512 Ko au plus) ; il est rangé à côté de la page (`nom.page.etat.json`) et **tu peux le lire** avec tes outils de fichiers : c'est ainsi que tu vois ce que l’utilisateur a changé dans la page (plan déplacé, cases cochées, notes).
- **Rappeler Jacquard** : `await jacquard.envoyer('Relis le plan et propose la suite')` dépose un message dans le fil (L’utilisateur accepte la première fois). Tu le reçois comme un message de l’utilisateur, tu travailles, tu réécris la page, et `afficher_fichier` la recharge sur place. Bouton typique : « Faire relire par Jacquard » (enregistre l'état, puis envoie).
- **Case de retour** : une zone de texte + « Envoyer le retour » qui appelle `jacquard.envoyer(texte)`.
- Teste toujours `if (window.jacquard)` : hors de Jacquard (fichier téléchargé), la page doit rester lisible sans ces boutons.
- Versions : chaque `afficher_fichier` d'une page modifiée garde la version précédente ; l'aperçu propose « version n sur N ».

## Construire
1. **Le but en une phrase** et ce que l’utilisateur doit pouvoir faire. Données réelles (celles du projet), jamais de faux chiffres présentés comme les siens ; un exemple est marqué comme exemple.
2. **Couleurs du thème de Jacquard**, avec une valeur de secours :
   ```css
   :root { --fond: var(--j-fond, #f6f7f9); --surface: var(--j-surface, #fff); --texte: var(--j-texte, #1d2129); --discret: var(--j-discret, #5b6472); --accent: var(--j-accent, #1f4e79); --trait: var(--j-trait, #dfe3ea); }
   body { background: var(--fond); color: var(--texte); margin: 0; }
   ```
   Aucune couleur écrite en dur dans un composant ; le `body` a toujours un fond.
3. **Mise en page souple** : `display: grid` / `flex` avec `gap`, marges latérales `max(16px, 4vw)`, une seule colonne sous 600 px, `min-width: 0` sur les éléments qui contiennent du texte, tableaux larges dans un bloc `overflow-x: auto`. Rien de plus large que l'écran.
4. **Complète au repos** : tout ce qui doit se lire est visible dès le chargement (pas d'`opacity: 0` qui attend une animation) ; un outil s'ouvre dans un état utile (valeurs d'exemple ou vraies données), pas vide.
5. **Commandes claires** : boutons et curseurs avec un libellé, état visible au clavier (`:focus-visible`), `prefers-reduced-motion` respecté.
6. **Sobre** : une hiérarchie de titres, une couleur d'accent, pas d'émojis en guise de titres, pas d'ombre et d'arrondi sur tout.

## Vérifier, puis montrer
`convertir_document({ source: 'nom.page.html', vers: 'png' })` rend une **planche** (ordinateur 1280 px et téléphone 390 px, thèmes clair et sombre) et des `controles_rendu` :
- erreur JavaScript, ressource extérieure bloquée, débordement en largeur, page vide au repos : **rouge**, à corriger ;
- fond transparent : orange, à corriger aussi.

Ouvre la planche (Read) et regarde : texte lisible dans les deux thèmes, rien qui se chevauche sur téléphone, graphiques à l'échelle et étiquetés. Corrige, reconvertis, jusqu'à 0 rouge. Ensuite seulement : `afficher_fichier` sur **la page** (L’utilisateur peut cliquer, régler, jouer) et une phrase sur ce qu'elle permet. Pour l'imprimer : `vers: 'pdf'`.

## Pièges connus
- Une page n'enregistre rien chez Jacquard : ce qui doit durer (suivi, liste) va dans un fichier ou un classeur, pas seulement dans `localStorage`.
- Pas de lien `mailto:` ni de formulaire qui « envoie » : rien ne part de la page.
- Gros jeu de données (> 200 Ko) : résume-le avant, ou fais un classeur.
