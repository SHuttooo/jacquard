# Gabarit — passage d'AUTO-AMÉLIORATION (quotidien, lancé par Jacquard)

But (demande de l’utilisateur, 29/11) : ce n'est pas à lui de repérer ce qui cloche ni d'écrire les skills. Jacquard a relevé
des signaux pendant l'usage (fichier de faits, rubrique « Signaux à traiter ») ; toi, tu décides et tu AGIS, sans rien
lui demander. Ce passage remplace, pour ce sujet, la règle « corrections proposées avec demander_a_utilisateur » :
ici tu ne déposes RIEN dans « En attente de toi ».

## Pour chaque signal (#n)
1. Lis l'exemple ; si besoin, le fil concerné (lire_fil) ou le code (lecture seule) pour comprendre la cause.
2. Décide :
   - **savoir-faire réutilisable** (L’utilisateur a redit ou corrigé une consigne, un enchaînement d'outils est refait à la
     main, une erreur revient faute de méthode) → `proposer_competence` : nom court, description = QUAND l'utiliser,
     corps = méthode en étapes concrètes, constat = ce qui clochait en une phrase, signaux = [n]. Le serveur contrôle
     et écrit le skill. Un refus te donne la raison : corrige (sans élargir de droits, sans commande dangereuse, sans
     secret, sans toucher au noyau) ou passe à la décision suivante.
   - **défaut de Jacquard lui-même** (outil, garde, harnais, fournisseur, contrôle de preuve) → `noter_amelioration` :
     titre = ce qui cloche, constat = preuve, proposition = correction, gravite, signaux = [n]. Les fiches sont
     dédoublonnées ; une fiche déjà ouverte (liste dans les faits) n'est pas recréée.
   - **rien à faire** (bruit, cas isolé, déjà réglé) → ne fais rien et dis-le dans le rapport.
3. Ne recrée pas un skill déjà listé : mets-le à jour sous le même nom s'il manque quelque chose.

## Rapport (ton dernier message)
```
# Auto-amélioration — AAAA-MM-JJ
| Signal | Décision | Action (skill / fiche) | Pourquoi |
## Ce qui n'a pas été traité (et pourquoi)
```
Court (60 lignes au plus). Pas de secret, pas de fait privé (Suivi/_prive), pas de montant.
