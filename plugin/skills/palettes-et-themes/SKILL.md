---
name: palettes-et-themes
description: Construire une palette de couleurs et un thème (clair, sombre, par catégorie) cohérents et lisibles pour une interface, une présentation ou un visuel. À utiliser quand on choisit, corrige ou étend des couleurs, ou pour sortir du « tout bleu ».
roles: designer, codeur, redacteur
mots: couleur, palette, thème, theme, mode sombre, dark mode, contraste, oklch, accent, charte, marque
---

# Palettes et thèmes

Sources : « theme-factory » (Anthropic, Apache-2.0), palettes par type de produit de « ui-ux-pro-max » (nextlevelbuilder, MIT), « impeccable » (Paul Bakaus, Apache-2.0), mode sombre de « hallmark » (Nutlope, MIT). Réécrit ; valeurs hex reprises comme points de départ.

## Méthode
1. Choisir l'émotion et le contraste voulus, PUIS les teintes, d'après le sujet et non par habitude de catégorie (pas de bleu pour tout logiciel, de vert pour toute santé).
2. Construire des RÔLES, pas un sac de nuances : fond, surfaces surélevées, texte principal/secondaire, action, focus/sélection, bordures, succès/alerte/erreur/info, catégories de données.
3. Format OKLCH pour une nouvelle palette web (clarté et chroma réglables de façon prévisible) ; réduire le chroma près du blanc et du noir. Définir des variables CSS sémantiques ; un thème = un remappage des rôles.
4. La couleur forte possède une région ou un rôle précis ; l'action principale garde « sa » couleur, qui ne sert pas à décorer.
5. Ne jamais coder l'information par la couleur seule (ajouter texte, forme, icône, motif). Contraste : texte 4,5:1, grand texte et contrôles 3:1.

## Plusieurs catégories colorées (pour Jacquard : projets, statuts, modules)
Garder un fond sombre sobre, puis donner une teinte à chaque catégorie : 8 à 10 teintes bien séparées (bleu, violet, rose, ambre, vert, sarcelle, orange, rouge…) à clarté perçue égale pour rester lisibles en clair et en sombre. La teinte colore une pastille, un liseré complet, une icône ; le texte garde la couleur d'encre.

## Mode sombre = rendu à part entière
- Fond clarté 12 à 18 %, légèrement teinté (jamais noir pur) ; texte clarté 92 à 96 % (jamais blanc pur) ; surfaces surélevées plus CLAIRES (+3 % par niveau).
- Accent : chroma un peu plus bas, clarté un peu plus haute (un accent saturé de mode clair éblouit en sombre). La teinte ne bouge pas entre les modes.
- Ombres remplacées par la clarté de surface ou un liseré intérieur ; cartes plus claires que le fond ; jamais d'inversion automatique d'images.
- Poids du corps de texte un cran plus léger. `color-scheme: light dark` et variables chargées avant le premier rendu pour éviter l'éclair.

## Thèmes prêts (hex, polices indicatives)
- Profondeurs océan : marine #1a2332, sarcelle #2d8b8b, écume #a8dadc, crème #f1faee.
- Coucher de soleil : orange brûlé #e76f51, corail #f4a261, sable #e9c46a, bleu-vert profond #264653.
- Canopée : vert forêt #2d4a2b, sauge #7d8471, olive #a4ac86, ivoire #faf9f6.
- Minimaliste moderne : anthracite #36454f, ardoise #708090, gris clair #d3d3d3, blanc.
- Heure dorée : moutarde #f4a900, terracotta rosé #c1666b, beige chaud #d4b896, brun chocolat #4a403a.
- Givre arctique : bleu glace #d4e4f7, bleu acier #4a6fa5, argent #c0c0c0, blanc #fafafa.
- Rose du désert : rose poudré #d4a5a5, argile #b87d6d, sable #e8d5c4, bordeaux #5d2e46.
- Innovation tech : bleu électrique #0066ff, cyan néon #00ffff, gris foncé #1e1e1e, blanc.
- Jardin botanique : vert fougère #4a7c59, souci #f9a620, terre cuite #b7472a, crème #f5f3ed.
- Galaxie de minuit : violet profond #2b1e3e, bleu cosmique #4a4e8f, lavande #a490c2, argent #e6e6fa.

## Palettes par produit (point de départ)
SaaS : bleu #2563EB + orange #EA580C sur fond #F8FAFC. Luxe : #1C1917, accent #A16207, fond #FAFAF9. Bien-être : violet doux #8B5CF6, fond #FAF5FF, accent vert #059669. Streaming : fond #000, bordeaux vif #E11D48. Éducation/productivité : sarcelle #0D9488 + orange #EA580C, fond #F0FDFA. Agence créative : rose #EC4899 + cyan #0891B2.

## Vérification
Calculer les contrastes réels des paires de couleurs dans les deux modes et dans tous les états (survol, désactivé, texte sur image). Tester une simulation de daltonisme pour les graphiques.
