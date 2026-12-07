---
name: resume-reunion
description: Faire le compte rendu d'une réunion, d'un cours ou d'un appel à partir de notes, d'une transcription ou d'un enregistrement transcrit - décisions, actions (qui, quoi, quand), questions ouvertes. À utiliser après une réunion, un rendez-vous ou un cours à garder en mémoire.
roles: resumeur, assistant-mails, documentaliste
mots: reunion, compte rendu, notes, transcription, cours, actions, decisions, proces-verbal
---

# Compte rendu de réunion

1. **En-tête** : objet, date, participants (ceux qui sont nommés dans la source), durée si connue.
2. **L'essentiel** en 3 à 5 points : ce qu'il faut retenir si on ne lit rien d'autre.
3. **Décisions** : une ligne chacune, formulée comme une décision (« On garde le capteur IR »), avec qui l'a prise si c'est dit.
4. **Actions** : tableau `Qui | Quoi | Pour quand`. Une action sans responsable ou sans date est marquée « à préciser ».
5. **Questions ouvertes** et points de désaccord, sans trancher à la place des participants.
6. **Fidélité** : rien qui ne soit dans la source ; citations exactes pour les phrases importantes ; incertitude de transcription signalée « [inaudible] » ou « [à vérifier] ».
7. **Suite** : si des actions concernent l’utilisateur avec une date, propose de programmer un rappel (`programmer_rappel`) ; si un mail de suivi est utile, prépare-le (skill redaction-mail).
8. Range le compte rendu dans `donnees/reunions/AAAA-MM-JJ-<sujet>.md` du projet quand tu peux écrire ; sinon, rends-le dans ton message.
