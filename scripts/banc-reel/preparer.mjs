// Banc réel : préparation de la COPIE (jamais la base en service).
//   node preparer.mjs base <copie.db> <phrase>        → phrase de test sur le compte proprio, sessions et abonnements push effacés
//   node preparer.mjs google <dossier> <faux-google>  → comptes Google « perso » et « pro » reliés au FAUX Google du banc
//   node preparer.mjs sujets <dossier Etudes>         → sujets de TP fictifs (deux TP) dans la copie d'Etudes
import { DatabaseSync } from 'node:sqlite';
import { scryptSync, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [, , quoi, a, b] = process.argv;
if (quoi === 'base') {
  const db = new DatabaseSync(a);
  const sel = randomBytes(16);
  const hash = `${sel.toString('hex')}:${scryptSync(String(b), sel, 64).toString('hex')}`;
  db.prepare(`UPDATE users SET hash = ? WHERE identifiant = 'proprio'`).run(hash);
  db.exec(`DELETE FROM sessions; DELETE FROM push_abonnements;`);
  try { db.exec(`DELETE FROM passkeys;`); } catch {}
  // Chien de garde : l'interrupteur et les traces de la production ne valent pas pour le banc (config-banc.mjs le règle).
  try { db.exec(`DELETE FROM chien_etat; DELETE FROM chien_fils;`); } catch {}
  console.log('copie de la base préparée :', db.prepare('SELECT count(*) n FROM threads').get().n, 'fils');
} else if (quoi === 'google') {
  process.env.JACQUARD_GMAIL_DIR = a;
  const { createGmail } = await import(new URL('../../server/gmail.mjs', import.meta.url));
  const FG = b;
  const g = createGmail({ dossier: a, bases: { auth: `${FG}/auth`, token: `${FG}/token`, gmail: `${FG}/gmail/v1/users/me`, agenda: `${FG}/calendar/v3`, drive: `${FG}/drive/v3`, upload: `${FG}/upload/drive/v3`, tasks: `${FG}/tasks/v1`, people: `${FG}/people/v1`, youtube: `${FG}/youtube/v3` } });
  g.enregistrerClient(JSON.stringify({ web: { client_id: 'banc', client_secret: 'banc', redirect_uris: ['https://banc/oauth/google'] } }));
  for (const c of ['perso', 'pro']) {
    const u = new URL(g.urlConnexion(c, 'https://banc/oauth/google'));
    const { code } = await (await fetch(`${FG}/code?compte=${c}`)).json();
    await g.terminerConnexion({ code, state: u.searchParams.get('state') });
  }
  console.log('comptes Google simulés :', g.comptes().join(', '));
} else if (quoi === 'sujets') {
  const d = join(a, 'M2-banc');
  mkdirSync(join(d, 'TP-A'), { recursive: true }); mkdirSync(join(d, 'TP-B'), { recursive: true });
  writeFileSync(join(d, 'TP-A', 'sujet.md'), '# TP A — Cinématique d’un bras 2 axes (sujet fictif du banc)\n\n1. Écrire le modèle géométrique direct d’un bras plan à 2 liaisons pivots (L1 = 0,3 m, L2 = 0,2 m).\n2. Calculer la position de l’effecteur pour q1 = 30°, q2 = 45°.\n3. Donner la jacobienne et dire quand elle est singulière.\n');
  writeFileSync(join(d, 'TP-B', 'sujet.md'), '# TP B — Asservissement PID d’un moteur (sujet fictif du banc)\n\n1. Fonction de transfert d’un moteur à courant continu du premier ordre (K = 2, tau = 0,5 s).\n2. Choisir Kp pour un temps de réponse à 5 % de 0,5 s en boucle fermée.\n3. Expliquer l’effet d’un terme intégral sur l’erreur statique.\n');
  console.log('sujets de TP fictifs dans', d);
} else if (quoi === 'simu') {
  // Scénario « simu » : un dossier Brut en vrac (fichiers fictifs de types variés) et un petit projet de code dans Essai Jacquard.
  const brut = join(a, 'Brut'); mkdirSync(brut, { recursive: true });
  const f = {
    'facture-edf-octobre.pdf': '%PDF-1.4\n% facture fictive du banc\n%%EOF\n',
    'releve-banque-novembre.pdf': '%PDF-1.4\n% relevé fictif du banc\n%%EOF\n',
    'IMG_2041.jpg': Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]),
    'photo-rando-dimanche.jpg': Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]),
    'capture-ecran.png': Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c50000000049454e44ae426082', 'hex'),
    'notes-reunion-stage.txt': 'Réunion stage 27/11 : relire la convention, envoyer les dispos à Claire.\n',
    'liste-courses.txt': 'pâtes, riz, café\n',
    'compte-rendu-tp3.md': '# Compte rendu TP3 (fictif)\n\nMesures et conclusions.\n',
    'budget-2026.csv': 'mois;depenses\noctobre;820\nnovembre;790\n',
    'script-sauvegarde.sh': '#!/bin/sh\necho sauvegarde fictive\n',
    'archive-photos.zip': Buffer.from('504b0506000000000000000000000000000000000000', 'hex'),
    'enregistrement-cours.mp3': Buffer.from('494433030000000000', 'hex'),
  };
  for (const [nom, c] of Object.entries(f)) writeFileSync(join(brut, nom), c);
  const code = join(a, 'Projets/jacquard/projets/essai-jacquard/code'); mkdirSync(code, { recursive: true });
  writeFileSync(join(code, 'textes.py'), '"""Petites fonctions sur les textes (projet fictif du banc)."""\n\n\ndef compter_mots(texte):\n    """Nombre de mots d\'un texte."""\n    return len(texte.split())\n');
  writeFileSync(join(code, 'test_textes.py'), 'from textes import compter_mots\n\n\ndef test_compter_mots():\n    assert compter_mots("un deux trois") == 3\n\n\nif __name__ == "__main__":\n    test_compter_mots()\n    print("ok")\n');
  console.log('simu : Brut (', Object.keys(f).length, 'fichiers) et essai-jacquard/code prêts');
} else if (quoi === 'ecarts3') {
  // Scénario « ecarts3 » (écarts Claude Code, 1/12) : fichiers FICTIFS dans la copie du projet Jacquard (donnees/banc-ecarts3).
  const d = join(a, 'Projets/jacquard/projets/jacquard/donnees/banc-ecarts3');
  mkdirSync(join(d, 'archives', '2026'), { recursive: true });
  const travaux = ['ponçage des poutres', 'commande des vis inox', 'traitement du bois', 'pose des montants', 'réglage du niveau', 'visite du voisin', 'pluie, rien fait', 'peinture de la porte', 'découpe des planches', 'rangement de l’atelier'];
  const e = [];
  for (let i = 0; i < 120; i++) {
    const j = new Date(Date.UTC(2026, 7, 1) + i * 86400e3).toISOString().slice(0, 10);
    e.push(`## ${j} — ${travaux[i % travaux.length]}\n\n- Temps passé : ${1 + (i % 4)} h. Matériel : ${travaux[(i + 3) % travaux.length]}.\n- Remarque : ${'rien de particulier, suite au prochain passage. '.repeat(6)}\n- Mot repère : repere-${i}\n`);
  }
  e.push('## 2026-11-30 — Pose du plancher de la cabane\n\n- Temps passé : 5 h, le plancher est posé et vissé.\n- Mot repère : colibri-7\n');
  writeFileSync(join(d, 'journal-chantier.md'), '# Journal de chantier de la cabane (fictif, banc)\n\n' + e.join('\n'));
  writeFileSync(join(d, 'archives', '2026', 'compte-rendu-reunion-novembre.md'), '# Compte rendu de la réunion du 27 novembre — repère hibiscus-42\n\nPoints vus : budget, calendrier.\n');
  writeFileSync(join(d, 'fiche-e9.md'), '# Fiche de suivi (fictive, banc)\nversion: 1\nstatut: brouillon\nauteur: inconnu\nnotes: à relire\n');
  console.log('ecarts3 : journal (', e.length, 'entrées), compte rendu et fiche prêts dans', d);
} else { console.error('usage : preparer.mjs base|google|sujets|simu|ecarts3 …'); process.exit(2); }
