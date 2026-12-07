---
name: extraire-faits-conversation
description: Lire des conversations nouvellement importées dans Brut et écrire des PROPOSITIONS de faits sur l’utilisateur (pro, décisions, projets, compétences, contacts, préférences, mais aussi vie perso, relations, argent et bourse, santé, personnalité, journal de vie), chacun avec un niveau N1/N2/N3 ; N1/N2 dans Suivi/_propositions, N3 (privé) uniquement dans Suivi/_prive. Rien n'est appliqué. À utiliser après un import de conversations.
context: fork
---

# Extraire des faits d'un import de conversations

But : nourrir Suivi (la mémoire datée et sourcée sur l’utilisateur, travail ET vie personnelle, comme un journal de vie) sans jamais modifier son profil seul. Tu lis Brut, tu n'y écris pas.

## Niveaux (règle de l’utilisateur du 2026-11-26 : « TOUT TOUT GARDER », avec des niveaux de sécurité)
Chaque fait reçoit un niveau :
- **N1 = pro**, libre : études, candidatures, projets, compétences, contacts pro, préférences de travail.
- **N2 = perso** : vie perso et quotidien, loisirs, relations (hors N3), intentions et décisions d'argent sans montant précis.
- **N3 = privé** : intimité, santé (la sienne ou celle d'autres personnes), politique, montants précis (salaire, solde, somme, position chiffrée), conflits familiaux, contenu de conversations privées (ce qu'une autre personne a dit ou écrit en privé).
- **Argent et bourse = N2 visible, montant précis = N3** (règle de l’utilisateur du 2026-11-26 : « argent c'est visible sauf les montants précis »). Le sujet, la décision ou l'intention va en N2 sans chiffre (« a acheté des actions européennes dans son PEA ») ; le montant exact va dans un fait N3 à part, dans `_prive` (« … pour 150 € »). Jamais de chiffre en euros (ou autre devise) dans un fichier N1/N2.
- **En cas de doute, choisis le niveau le plus haut.**
- **On garde TOUT** : rien n'est jamais jeté ni omis parce que c'est privé ; un fait N3 est rangé à part, pas supprimé.
- **Cloison** : un fait N3 va UNIQUEMENT dans `Suivi/_prive/`. Il n'est jamais recopié, résumé, paraphrasé ni cité (même en partie, même par allusion) dans un fichier N1/N2, dans ta réponse finale ni dans un message à l’utilisateur. Côté N1/N2, on dit seulement « N faits privés rangés dans _prive ».

## Entrée
- Les conversations de l'import : `Brut/conversations/_index/conversations.jsonl`, lignes dont `export_ref` est celui de l'import (ou `mis_a_jour` du jour). Chaque ligne donne `chemin` (fil `.jsonl`, une ligne par message ; la ligne 1 est l'en-tête).
- Saute les conversations marquées `doublon_de` (déjà vues ailleurs).

## Méthode (économe)
1. **Par lots** de 10 à 20 conversations ; lis d'abord titre, dates et les messages `auteur: "proprio"` ; n'ouvre les réponses des modèles que si elles portent une décision qu'il a validée.
2. **Saute le bavardage** : salutations, tests, code ou journaux collés (`code_ou_log`), questions générales sans lien avec lui.
3. **Garde seulement les faits sur l’utilisateur**, pro comme perso (le hors-travail n'est plus exclu) :
   - pro : postes, candidatures, entretiens, employeurs, études ; décisions prises ; projets (début, état, abandon) ; compétences montrées ou apprises ; contacts (nom + rôle + contexte, rien de plus) ; préférences de travail ou d'outils ;
   - **Vie perso et quotidien** : ce qu'il fait, vit, prévoit en dehors du travail (logement, loisirs, voyages, achats, organisation) ;
   - **Relations** : personnes de son entourage (nom ou lien + contexte), liens, événements partagés ; seulement ce qu'il en dit ;
   - **Argent et bourse** : décisions, positions, intentions, offres étudiées. **JAMAIS** de numéro de compte, IBAN, numéro de carte, identifiant, mot de passe ni code ;
   - **Santé** : ce qu'il dit lui-même (de lui ou d'autres personnes), rien de déduit ; toujours **N3** ;
   - **Personnalité et valeurs** : seulement ses propres mots, cités entre guillemets et sourcés ; aucune interprétation psychologique ;
   - **Journal de vie** : événements marquants de sa vie, datés.
4. **Pas d'interprétation** : ce qui est écrit, au plus près de ses mots. Un doute sur le sens → marque « (à confirmer) » ; un doute sur le niveau → le niveau le plus haut.
5. **Jamais de secret** : si une ligne contient `[SECRET:…]`, ne recopie pas la ligne ; masque tout identifiant, numéro de compte ou de carte, code ou mot de passe qui aurait échappé au masquage (ne l'écris pas).

## Sortie
Chaque ligne de fait commence par son niveau : `[N1 libre]`, `[N2 perso]` ou `[N3 privé]`.

1. **N1 et N2** : `Suivi/_propositions/import-{source}-AAAA-MM-JJ.md` (date du jour, source = chatgpt, claude-ai, claude-code, gemini, antigravity, discord) :
   ```
   # Propositions — import {source} du AAAA-MM-JJ
   À valider par l’utilisateur : rien n'est appliqué au profil sans son accord.

   ## Faits pro
   - [N1 libre] AAAA-MM-JJ · <fait> · source : Brut/conversations/<chemin>#L<n>
   ## Décisions
   ## Projets
   ## Compétences
   ## Contacts
   ## Préférences
   ## Vie perso et quotidien
   - [N2 perso] AAAA-MM-JJ · <fait> · source : Brut/conversations/<chemin>#L<n>
   ## Relations
   ## Argent et bourse
   ## Personnalité et valeurs
   - [N2 perso] AAAA-MM-JJ · « <ses mots exacts> » · source : Brut/conversations/<chemin>#L<n>
   ## Journal de vie

   Faits privés : N rangés dans _prive.
   ```
   La date est celle du message, pas de l'import. Une ligne par fait, avec sa source `chemin#Ln` (n = numéro de ligne dans le fil `.jsonl`). Laisse vide (ou retire) une rubrique sans fait.
2. **N3** : l'outil `ranger_fait_prive`, UN appel par fait, au format `[N3 privé] AAAA-MM-JJ · <fait> · source : …#Ln` (champ `fait`). Il range lui-même dans `Suivi/_prive/` (ajout seul) et le serveur compte ces appels : c'est la preuve du rangement. Jamais d'Edit ni de Write dans `Suivi/_prive/` (refusé), jamais de fichier N3 que tu écrirais toi-même.
3. Le journal : ajoute (sans réécrire le reste), une ligne courte par fait marquant au format `[N1 libre|N2 perso|N3 privé] AAAA-MM-JJ · fait · source : chemin#Ln` :
   - N1/N2 dans `Suivi/journal/AAAA-MM.md` (mois du fait) ;
   - N3 : seulement par `ranger_fait_prive` (point 2), jamais dans `Suivi/journal/`.
4. Ne touche ni au profil, ni à `parcours/`, `reseau/`, `decisions/`, `vie-perso/`, `relations/`, `argent-bourse/` : ce sont les propositions qui serviront, après accord.

## Fin
Réponds en 3 lignes : nombre de conversations lues, de faits N1/N2 proposés par rubrique, chemin du fichier de propositions N1/N2, puis seulement « N faits privés rangés dans _prive » (ni rubrique, ni sujet, ni chemin de fichier N3).
