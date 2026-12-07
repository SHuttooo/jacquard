---
name: design-direction-artistique
description: Concevoir un site, une page ou une interface avec une vraie direction artistique, distincte et propre au sujet, au lieu d'un rendu générique d'IA. À utiliser avant de coder toute page web, landing, portfolio, tableau de bord ou refonte visuelle.
roles: designer, codeur, redacteur
mots: design, interface, site, landing, direction artistique, ui, ux, portfolio, maquette, hud, frontend, identité visuelle
---

# Direction artistique d'une interface

Sources : skill « frontend-design » d'Anthropic (dépôt anthropics/skills, Apache-2.0), skills « impeccable » de Paul Bakaus (Apache-2.0) et « hallmark » de Nutlope (MIT). Texte réécrit et condensé pour Jacquard.

## Principe
Se comporter comme le directeur artistique d'un studio dont le client a déjà refusé tous les gabarits. Chaque grand choix (palette, typographie, composition) doit venir du SUJET, pas d'une habitude. Si le brief impose un style, le brief gagne toujours.

## Avant la première ligne de code
1. **Sujet** : qui est le client, qui regarde, quelle est l'action principale ? Si le brief ne le dit pas, le proposer en une phrase. Le vocabulaire du métier (matières, gestes, chiffres réels) nourrit les choix visuels : un jouet pour enfants et un tableau de bord d'analystes ne se ressemblent pas.
2. **Trois directions très éloignées**, deux lignes chacune (idée, construction, look). Construire celle qu'un directeur artistique défendrait, jamais la plus sûre.
3. **Jeu de choix compact** : 4 à 6 couleurs nommées avec leur hex, rôles typographiques, un schéma de composition (croquis ASCII), 2 ou 3 principes.
4. **Relire le plan contre le brief** : tout ce qui ressemble à ce que ferait n'importe quelle IA sur ce sujet est à refaire, en disant pourquoi.
5. Seulement ensuite : coder.

## Les modes de surface
- **Convaincre** (landing, campagne) : engagement fort, une idée visuelle, vraies images ou démos.
- **Opérer** (application, tableau de bord) : lisibilité, cohérence, densité adaptée ; la personnalité vit dans les détails précis.
- **Lire** (docs, articles) : structure pour comprendre, mesure de ligne confortable.
- **Expérience** (portfolio, galerie) : l'oeuvre mène, l'interface s'efface.

## Les réflexes à refuser (sauf si le brief les demande)
- Fond crème + serif contrasté + accent terre cuite ; ou noir presque pur + un seul vert acide.
- Cartes identiques arrondies avec ombre grise uniforme, dégradés décoratifs, texte en dégradé.
- Une étiquette en capitales au-dessus de chaque titre ; numérotation 01/02/03 sans vraie séquence ; flèche ajoutée à tous les liens ; chaînes « A · B · C ».
- Bloc « grand chiffre + petit libellé + accent » comme héros par défaut.
- Mettre un seul mot du titre en italique ou en couleur.
- Emojis ou glyphes à la place d'icônes : utiliser une vraie bibliothèque SVG, un seul trait.
- Violet vers bleu, tout centré, mêmes coins arrondis partout, police Inter par défaut.

## Ce qui rend bien
- **Un héros qui montre la chose la plus caractéristique du sujet** (une démo, un objet, une phrase forte), pas un gabarit.
- **Une structure visible** : peu de tailles de texte mais très écartées, un rythme d'espacement, des bords alignés. Propre ne veut pas dire vide : une section réduite à un titre et un paragraphe est inachevée.
- **Une idée qui court sur toute la page** (dans le type, la couleur, la structure ou le mouvement), pas seulement le haut.
- **Un seul moment de mouvement orchestré** plutôt que des effets partout.
- Vraies données, vrais textes du sujet ; jamais de faux texte ni de chiffres inventés présentés comme réels.

## Socle de qualité (toujours)
Adaptatif du téléphone au grand écran, focus clavier visible, respect de `prefers-reduced-motion`, contraste suffisant (voir `design-controle-qualite` et `accessibilite-interface`). Suite : `typographie-web`, `palettes-et-themes`, `animation-ui-sobre`.

## Outils de l'atelier
Vérifier le rendu par une capture à plusieurs largeurs (téléphone, tablette, bureau) avec un navigateur sans écran si disponible sur le PC (`executer_sur_pc`), et regarder l'image avant d'annoncer « fait ».
