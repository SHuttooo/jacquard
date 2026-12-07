---
name: typographie-web
description: Choisir et régler la typographie d'une page ou d'une application (familles, associations de polices, échelle, mesure, interlignage, chargement). À utiliser pour tout travail de design web, de présentation ou d'affiche où la police porte la personnalité.
roles: designer, codeur, redacteur
mots: typographie, police, fonts, google fonts, échelle, interlignage, titres, texte, serif, sans, variable
---

# Typographie web

Sources : « frontend-design » (Anthropic, Apache-2.0), « impeccable » (Paul Bakaus, Apache-2.0), « hallmark » (Nutlope, MIT), table d'associations de « ui-ux-pro-max » (nextlevelbuilder, MIT). Réécrit et condensé.

## Règles
- **Une famille, ou deux nettement distinctes.** Chaque famille a un rôle que seule elle peut tenir ; sinon, une seule. Une police d'exception au plus, pour un seul rôle (logo, gros chiffre, code).
- Choisir la police sur le VRAI titre composé dans plusieurs candidates, pas sur sa réputation. Les polices par défaut de tout le monde se voient : Inter, Roboto, Open Sans, Lato, Poppins, Montserrat, Arial en voix d'affichage trahissent l'absence de choix.
- Polices libres seulement (Google Fonts, Fontshare), variables de préférence, hébergées si possible. Ne charger que les graisses utilisées ; prévoir une police de secours aux métriques proches pour éviter le saut de mise en page.
- Le titre est un élément de design actif (taille, graisse, chasse, espacement), pas un simple habillage. Affichage jusqu'à environ 6 rem, interlettrage pas en dessous de -0,04 em.
- **Mesure** de 45 à 75 caractères ; les serif supportent un peu plus long et demandent un peu plus d'interlignage que les sans. Corps ≥ 16 px. Texte clair sur fond sombre : un peu plus d'interlignage et d'espacement des lettres, parfois un cran de graisse selon la police.
- Hiérarchie : titre, corps, étiquette, métadonnée, donnée doivent se distinguer d'un coup d'oeil ; ne pas demander à la seule taille de tout porter (jouer taille + graisse + espace + ton).
- Chiffres tabulaires pour les colonnes de nombres ; mono réservée au code, aux mesures, aux données.
- `text-wrap: balance` sur les titres, `pretty` sur le corps. Rythme des paragraphes par espace OU retrait de première ligne, pas les deux.
- Respecter le zoom et les réglages de taille de texte de l'utilisateur.

## Associations éprouvées (titre + corps, usage)
- Élégant classique : Playfair Display + sans sobre ; luxe, mode, éditorial.
- Tech : Space Grotesk + DM Sans ; startups, outils, IA.
- Éditorial littéraire : Cormorant Garamond + Libre Baskerville ; édition, blog.
- Percutant : Bebas Neue + Source Sans 3 ; agences, événements, sport.
- Calme : Lora + Raleway ; bien-être, nature.
- Développeur : JetBrains Mono + IBM Plex Sans ; documentation, outils.
- Géométrique moderne : Outfit + Work Sans ; portfolios, marques modernes.
- Ludique : Fredoka + Nunito ; enfants, éducation, jeux.
- Rétro : Abril Fatface + Merriweather ; affiches, brasseries.
À prendre comme point de départ et à tester sur le vrai texte (certaines sont si courantes qu'elles se voient : argumenter le choix).
Affichages libres moins vus : Gloock, Libre Bodoni, Rethink Sans, Albert Sans, Lexend, Antonio, Pixelify Sans, Shantell Sans (Google) ; Satoshi, Clash Display, Erode, General Sans (Fontshare, gratuites).

## Chargement propre
```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600&display=swap" rel="stylesheet">
```
Pour un document ou une affiche exportée sans réseau, utiliser une police installée localement et la citer dans les consignes.
