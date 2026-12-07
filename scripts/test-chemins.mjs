#!/usr/bin/env node
// Traduction de chemins Windows ↔ Ubuntu ↔ NAS (server/chemins.mjs) sur des cas réels : espaces, accents,
// séparateurs mélangés, casse Windows, préfixes trompeurs. Et la fiche d'environnement d'un projet.
import { mkdtempSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { traduireChemin, enLogique, enPhysique, profilMachine } from '../server/chemins.mjs';
import { lireEnvironnement, resumeEnvironnement } from '../server/environnement.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const W = String.raw`\\nas\donnees`;
const cas = [
  ['espace (Windows → Ubuntu)', String.raw`${W}\Projets\robot balancier\src\main.cpp`, 'pc-windows', 'pc-ubuntu', '/mnt/nas/Projets/robot balancier/src/main.cpp'],
  ['accents (Windows → Ubuntu)', String.raw`${W}\Etudes\Révision géométrie\cours n°2.md`, 'pc-windows', 'pc-ubuntu', '/mnt/nas/Etudes/Révision géométrie/cours n°2.md'],
  ['séparateurs mélangés', String.raw`\\nas/donnees/Suivi\journal/2026-11.md`, 'pc-windows', 'pc-ubuntu', '/mnt/nas/Suivi/journal/2026-11.md'],
  ['casse Windows ignorée', String.raw`\\DRIVE-UTILISATEUR\Personal_Folder\Suivi\profil.md`, 'pc-windows', 'pc-ubuntu', '/mnt/nas/Suivi/profil.md'],
  ['Ubuntu → Windows (espace + accent)', '/mnt/nas/Cours/Robotique avancée/TP 3/énoncé.pdf', 'pc-ubuntu', 'pc-windows', String.raw`\\nas\donnees\Cours\Robotique avancée\TP 3\énoncé.pdf`],
  ['NAS (conteneur) → Ubuntu', '/mnt/nas/Projets/jacquard/projets/bourse/notes.md', 'nas', 'pc-ubuntu', '/mnt/nas/Projets/jacquard/projets/bourse/notes.md'],
  ['NAS (conteneur) → Windows', '/mnt/nas/Projets/jacquard/projets/bourse/notes.md', 'nas', 'pc-windows', String.raw`\\nas\donnees\Projets\jacquard\projets\bourse\notes.md`],
  ['racine seule', String.raw`${W}\Travail`, 'pc-windows', 'pc-ubuntu', '/mnt/nas/Travail'],
  ['préfixe trompeur (Suivi2 ≠ Suivi)', '/mnt/nas/Suivi2/x.md', 'pc-ubuntu', 'pc-windows', null],
  ['hors des racines', 'C:\Windows\System32\drivers\etc\hosts', 'pc-windows', 'pc-ubuntu', null],
  ['Linux sensible à la casse', '/mnt/nas/suivi/x.md', 'pc-ubuntu', 'pc-windows', null],
];
for (const [n, c, de, vers, att] of cas) { const r = traduireChemin(ROOT, c, de, vers); check(`Chemin : ${n}`, r === att, `${c} → ${r} (attendu ${att})`); }
check('Logique : Projets/jacquard gagne sur Projets (plus long préfixe)', enLogique(ROOT, String.raw`${W}\Projets\jacquard\projets\x.md`, 'pc-windows') === '{racine:Projets/jacquard}/projets/x.md');
check('Aller-retour Windows → logique → Windows identique', enPhysique(ROOT, enLogique(ROOT, String.raw`${W}\Suivi\décisions\été 2026.md`, 'pc-windows'), 'pc-windows') === String.raw`${W}\Suivi\décisions\été 2026.md`);
const u = profilMachine(ROOT, 'pc-ubuntu'), w = profilMachine(ROOT, 'pc-windows');
check('Profils : même machine physique, deux OS, shells bash / cmd', u.machine_physique === w.machine_physique && u.os === 'ubuntu' && w.os === 'windows' && u.shell === 'bash' && w.shell === 'cmd');
check('Profils : ros2 sous Ubuntu seulement', u.outils.includes('ros2') && !w.outils.includes('ros2'));

// Fiche d'environnement
const T = mkdtempSync(join(tmpdir(), 'jacquard-env-'));
copyFileSync(join(ROOT, 'docs', 'exemples', 'environnement-robotique.yaml'), join(T, 'environnement.yaml'));
const e = lireEnvironnement(T);
check('Environnement : exemple robotique lu, Ubuntu exigé, ros2 + gpu', e.os_exige === 'ubuntu' && e.capacites.join() === 'ros2,gpu' && !e.erreurs.length, JSON.stringify(e.erreurs));
const sw = resumeEnvironnement(e, 'windows'), su = resumeEnvironnement(e, 'ubuntu');
check('Environnement : sous Windows, l\u2019agent est prévenu que le projet doit tourner sous Ubuntu', /ubuntu EXIGÉ/.test(sw) && /autre système/.test(sw));
check('Environnement : sous Ubuntu, la commande de compilation colcon est donnée', /colcon build/.test(su) && !/autre système/.test(su));
writeFileSync(join(T, 'environnement.yaml'), 'os: macos\nmachin: 1\n');
check('Environnement : os inconnu et champ inconnu signalés', lireEnvironnement(T).erreurs.length === 2);
check('Environnement : pas de fichier → rien', lireEnvironnement(join(T, 'absent')) === null);
rmSync(T, { recursive: true, force: true });
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
