// Refus voulus qui ne doivent plus faire de fiche Évolution (06/12, fiches 0bb72882bc6d, 3ed4e7d14895, 06bdaa5f145d) :
// lecture ou recherche dans /app, /app/data (code et données de Jacquard en service), connecteur non activé pour le projet,
// fichier hors des dossiers du projet pour l'atelier (avec un message qui dit quoi faire). Sans réseau ni modèle.
//   node --no-warnings scripts/test-refus-voulus-0612.mjs
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classerRefus, classerErreurOutil } from '../server/feedback-erreurs.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, c, i = '') => { if (c) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, String(i).slice(0, 300)); } };

// 1. Glob / lecture dans /app/data → refus normal (cas réel de la fiche, 4 fois)
const glob = classerRefus({ outil: 'Glob', raison: 'motif de recherche « /app/data/**/scripts/test-feedback-nuit-01-12.mjs » : le dossier « /app/data » est hors des dossiers autorisés pour cet agent', commande: '/app/data/**/scripts/test-feedback-nuit-01-12.mjs' });
check('Glob /app/data/** → normal (hors_dossier), pas de fiche', glob.classe === 'normal' && glob.categorie === 'hors_dossier', JSON.stringify(glob));
const lire = classerRefus({ outil: 'Read', raison: 'le fichier « /app/server/runner.mjs » est hors des dossiers autorisés pour cet agent', commande: '/app/server/runner.mjs' });
check('Read /app/server/… → normal', lire.classe === 'normal', JSON.stringify(lire));
// Ce qui reste un défaut : lecture anodine ailleurs, faux positif d'un chemin inventé
const ailleurs = classerRefus({ outil: 'Glob', raison: 'motif de recherche « /mnt/nas/Cours/**/*.pdf » : le dossier « /mnt/nas/Cours » est hors des dossiers autorisés pour cet agent', commande: '/mnt/nas/Cours/**/*.pdf' });
check('Glob /mnt/nas/Cours → reste « lecture anodine refusée » (défaut)', ailleurs.classe === 'defaut' && ailleurs.categorie === 'lecture_hors_dossier', JSON.stringify(ailleurs));
const faux = classerRefus({ outil: 'Bash', raison: 'écrit hors de tes dossiers (« /api/v1/x »)', commande: 'echo /api/v1/x' });
check('chemin inventé (/api/v1/x) → reste faux positif', faux.categorie === 'faux_positif', JSON.stringify(faux));
const appli = classerRefus({ outil: 'Read', raison: 'le fichier « /application/x » est hors des dossiers autorisés', commande: 'x' });
check('/application (pas /app) → pas pris pour /app', appli.categorie === 'faux_positif', JSON.stringify(appli));

// 2. Erreurs d'outil voulues → pas de fiche
check('Drive non activé pour ce projet → pas une panne', classerErreurOutil('utiliser_outil', 'Drive (fichiers, Docs, Sheets, Slides) non activé pour ce projet (Réglages › Connecteurs)') === null);
check('atelier : hors des dossiers du projet → pas une panne', classerErreurOutil('utiliser_outil', 'hors des dossiers du projet : /mnt/nas/Projets/siteweb/public/x.mp4') === null);
check('vraie panne d\'outil → toujours une fiche', classerErreurOutil('utiliser_outil', 'TypeError: Cannot read properties of undefined')?.categorie === 'outil_jacquard');

// 3. Message de l'atelier actionnable
const at = readFileSync(join(ROOT, 'server', 'atelier-medias.mjs'), 'utf8');
check('atelier : le refus dit quoi faire (demander_dossier, copier dans le projet)', /hors des dossiers du projet : \$\{brut\}\. L'atelier ne lit que les dossiers du projet : demande ce dossier à l’utilisateur \(demander_dossier\)/.test(at));

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
