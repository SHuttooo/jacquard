// Lot B du 30/11 (problèmes remontés par l’utilisateur), sans serveur ni modèle :
//  #2  remontée automatique visible : un bug ou une friction signalés par un agent (signaler_bug_harnais,
//      signaler_a_evolution, erreur 500 d'un outil) laissent UNE ligne « Signalé à Évolution : … » dans le fil d'origine,
//      sans réveil ni demande ; une seule fois par sujet et par fil ;
//  #52 a « En attente de toi » : une demande mal formée (constat, question sans question, accord sans décision,
//      relecture sans document, geste sans action) est refusée à la création avec une erreur claire ;
//  #52 b fil en lecture seule : la conclusion est gardée par le serveur dans donnees/conclusions/ du projet.
// Usage : node --no-warnings scripts/test-remontee-attente.mjs
import { mkdtempSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createRemontees, ligneRemontee } from '../server/remontees.mjs';
import { createRetoursEvolution } from '../server/retours-evolution.mjs';
import { validerDemande, estAction } from '../server/attente.mjs';
import { estConclusion, garderConclusion, CONSIGNE_LECTURE } from '../server/conclusions.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, i = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, String(i).slice(0, 400)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-lotb-'));
try {
  // ---------------------------------------------------------------- #2 Remontée visible dans le fil
  // Même mécanisme que autoAm.prevenir : message « evenement » (jamais envoyé au modèle), une fois par clé et par fil.
  const lignes = [], vus = new Set(), mails = [];
  const prevenir = (th, texte, cle) => { if (vus.has(`${cle}|${th}`)) return null; vus.add(`${cle}|${th}`); lignes.push({ th, texte, cle }); return { id: lignes.length }; };
  const db = { getProject: id => (id === 'jacquard-next' || id === 'projet-a' ? { id } : null), getThread: id => (id ? { id, project_id: 'projet-a' } : null), sendMail: m => mails.push(m), raw: new DatabaseSync(':memory:') };
  const rem = createRemontees({ db, dossier: () => join(tmp, 'remontees'), prevenir });
  let r = rem.remonter({ source: 'agent', outil: 'lire_fil', erreur: 'TypeError: x is undefined', from: 'projet-a', th: 'fil-1' });
  vrai(r.ok && lignes.length === 1 && lignes[0].th === 'fil-1' && /^Signalé à Évolution : bug de l’outil « lire_fil » — TypeError/.test(lignes[0].texte), 'signaler_bug_harnais : une ligne « Signalé à Évolution : … » dans le fil d\'origine', JSON.stringify(lignes));
  vrai(mails.length === 1 && !lignes[0].texte.includes('\n'), 'fiche + boîte de jacquard-next inchangées ; la ligne tient sur une ligne');
  r = rem.remonter({ source: 'agent', outil: 'lire_fil', erreur: 'TypeError: x is undefined', from: 'projet-a', th: 'fil-1' });
  vrai(r.deja && lignes.length === 1, 'même bug redit dans le même fil : pas de deuxième ligne');
  rem.remonter({ source: 'agent', outil: 'lire_fil', erreur: 'TypeError: x is undefined', from: 'projet-a', th: 'fil-2' });
  vrai(lignes.length === 2 && lignes[1].th === 'fil-2' && /déjà connu, 3e fois/.test(lignes[1].texte), 'autre fil : sa propre ligne (déjà connu, compteur)');
  rem.remonter({ source: 'serveur', outil: 'etat_chantiers', erreur: 'HTTP 500 : boum', from: 'projet-a', th: 'fil-3' });
  vrai(lignes.length === 3 && /erreur de l’outil « etat_chantiers »/.test(lignes[2].texte), 'erreur 500 d\'un outil : ligne aussi');
  rem.remonter({ source: 'agent', outil: 'x', erreur: 'sans fil', from: 'projet-a' });
  vrai(lignes.length === 3, 'sans fil d\'origine : aucune ligne');
  vrai(/Signalé à Évolution/.test(ligneRemontee({ outil: 'a', erreur: 'b' })), 'ligneRemontee exportée');
  const rem2 = createRemontees({ db, dossier: () => join(tmp, 'remontees2') });
  vrai(rem2.remonter({ source: 'agent', outil: 'y', erreur: 'z', th: 'fil-9' }).ok, 'sans prevenir (anciens appelants) : fonctionne comme avant');

  // signaler_a_evolution → retours.signaler (source agent) : ligne « Signalé à Évolution : <titre> ».
  const appels = [];
  const autoAm = { evolution: spec => { appels.push(spec); return { ok: true, fiche: 'abcdef012345', deja: appels.length > 1, occurrences: appels.length }; }, prevenir };
  const retours = createRetoursEvolution({ db, autoAm, dossierEvolution: () => null });
  retours.brancher?.();
  const n0 = lignes.length;
  let s = retours.signaler({ source: 'agent', titre: 'livrer_chantier bloqué par une copie next sale', gravite: 'genant', project_id: 'projet-a', thread_id: 'fil-4' });
  vrai(s.ok && lignes.length === n0 + 1 && lignes.at(-1).th === 'fil-4' && /^Signalé à Évolution : livrer_chantier bloqué/.test(lignes.at(-1).texte) && lignes.at(-1).cle === 'evolution:abcdef012345', 'signaler_a_evolution : une ligne dans le fil, clé de la fiche', JSON.stringify(lignes.at(-1)));
  vrai(appels[0].prevenirFil === false, 'pas de seconde ligne « Là ça cloche » d\'autoAm (prevenirFil reste faux)');
  retours.signaler({ source: 'agent', titre: 'livrer_chantier bloqué par une copie next sale', thread_id: 'fil-4' });
  vrai(lignes.length === n0 + 1, 'même fiche, même fil : une seule ligne');
  retours.signaler({ source: 'bouton', titre: 'Envoyé depuis un message par l’utilisateur', thread_id: 'fil-5' });
  vrai(lignes.length === n0 + 1, 'bouton de l’utilisateur : pas de ligne (il le sait déjà)');

  // ---------------------------------------------------------------- #52 a Demandes mal formées
  const refus = [
    ['constat déposé en geste', { type: 'geste', titre: 'Tâche #11 : le fil est toujours en Lecture, l\'écriture reste coupée' }],
    ['conclusion déposée en relecture', { type: 'relecture', titre: 'Conclusion de l\'audit des stratégies de trading', detail: 'Aucun post ne prouve la rentabilité.' }],
    ['constat d\'audit en relecture sans document', { type: 'relecture', titre: 'Audit : trou de 10 h dans les routines cette nuit (serveur arrêté)', detail: 'Le journal serveur n\'a aucune ligne entre 23:05 et 09:25.' }],
    ['question sans question', { type: 'question', titre: 'Facture de novembre', detail: 'Il manque les dates.' }],
    ['accord sans décision', { type: 'accord', titre: 'Audit : un sous-fil plante car demander_permission est absent', detail: 'Constat : code 1.' }],
    ['bilan', { type: 'geste', titre: 'Bilan du chantier dictée' }],
    ['un seul mot', { type: 'question', titre: 'Dates?' }],
  ];
  for (const [n, spec] of refus) { const e = validerDemande(spec); vrai(!!e && e.length > 40, `refusée : ${n}`, e); }
  vrai(/terminée par « \? »/.test(validerDemande(refus[3][1])) && /ta réponse/.test(validerDemande(refus[1][1])), 'erreur claire : ce qui manque et où mettre une conclusion');
  const acceptes = [
    ['geste avec verbe', { type: 'geste', titre: 'Installer l\'appli de bureau Jacquard et tester le micro' }],
    ['geste réfléchi', { type: 'geste', titre: 'Se connecter à Gemini' }],
    ['geste avec préfixe', { type: 'geste', titre: 'Tâche #11 : passer le projet en Écriture' }],
    ['geste avec commande', { type: 'geste', titre: 'Rangement du dossier micro-entreprise (1 commande)', commande: 'ls', ou: 'nas' }],
    ['question avec ?', { type: 'question', titre: 'Quelle date pour la séance 2 ?' }],
    ['question avec format attendu', { type: 'question', titre: 'Dates des 6 séances de novembre (facture 2026-001)', detail: 'Exemple : « 21/11, 22/11 ».' }],
    ['accord avec décision', { type: 'accord', titre: 'Passer le projet Cours en niveau Écriture pour la tâche #13' }],
    ['accord en question', { type: 'accord', titre: 'Audit : mettre en service next maintenant ?' }],
    ['relecture avec lien', { type: 'relecture', titre: 'Profil dans Suivi', lien: '/mnt/nas/Suivi/profil.md' }],
    ['relecture avec verbe', { type: 'relecture', titre: 'Relire Suivi/profil.md' }],
    ['« Créer » (pas un constat)', { type: 'geste', titre: 'Créer le fichier témoin' }],
  ];
  for (const [n, spec] of acceptes) vrai(validerDemande(spec) === null, `acceptée : ${n}`, validerDemande(spec));
  vrai(estAction('Exporter tes conversations') && !estAction('Dossier à ranger') && !estAction('Le fil est bloqué'), 'estAction : verbe d\'action vs nom ou phrase de constat');
  const src = readFileSync(new URL('../server/attente.mjs', import.meta.url), 'utf8');
  vrai(/if \(!spec\.interne\) \{ const e = validerDemande\(/.test(src) && /mal_formee: true/.test(src), 'deposer refuse la demande mal formée (erreur renvoyée à l\'agent, rien déposé)');

  // ---------------------------------------------------------------- #52 b Conclusion d'un fil en lecture seule
  const dir = join(tmp, 'projet');
  const thread = { id: '07e78e4c-5599-4d65-a9e9-71d238f61652', project_id: 'bot-trading', title: 'Audit : stratégies trading vues sur X', created_at: '2026-11-30T13:45:38.505Z', incognito: 0 };
  const conclusion = 'J\'ai lu les quatre textes, et ma conclusion est nette : aucun de ces posts ne prouve que c\'est rentable. ' + 'Détail. '.repeat(80) + '\n\n> ✓ Vérifié par Jacquard (preuves : git)';
  vrai(estConclusion(conclusion) && !estConclusion('D\'accord, le sujet est fermé : on ne fait pas l\'étude.'), 'estConclusion : réponse de fond oui, accusé de réception non');
  let g = garderConclusion({ dir, thread, texte: conclusion, projet: 'Bot trading' });
  vrai(g?.nouveau && g.chemin === 'donnees/conclusions/2026-11-30-07e78e4c.md' && existsSync(join(dir, g.chemin)), 'conclusion gardée par le serveur dans donnees/conclusions/', JSON.stringify(g));
  const contenu = readFileSync(join(dir, g.chemin), 'utf8');
  vrai(/ma conclusion est nette/.test(contenu) && /Audit : stratégies trading/.test(contenu) && !/Vérifié par Jacquard/.test(contenu), 'fichier : titre du fil, conclusion, sans le badge');
  g = garderConclusion({ dir, thread, texte: 'D\'accord, le sujet est fermé : on ne fait pas l\'étude et on ne tente rien.' });
  vrai(g === null && /ma conclusion est nette/.test(readFileSync(join(dir, 'donnees/conclusions/2026-11-30-07e78e4c.md'), 'utf8')), 'réponse courte de fin : la conclusion n\'est pas écrasée');
  g = garderConclusion({ dir, thread, texte: 'En résumé, nouvelle conclusion : ' + 'x '.repeat(150) });
  vrai(g && !g.nouveau && readdirSync(join(dir, 'donnees', 'conclusions')).length === 1, 'nouvelle conclusion du même fil : même fichier remplacé (pas de nouvelle ligne dans le fil)');
  vrai(garderConclusion({ dir, thread: { ...thread, incognito: 1 }, texte: conclusion }) === null, 'fil incognito : rien gardé');
  vrai(/n'est pas perdue/.test(CONSIGNE_LECTURE), 'consigne aux agents en lecture seule');
  const runnerSrc = readFileSync(new URL('../server/runner.mjs', import.meta.url), 'utf8'), ctxSrc = readFileSync(new URL('../server/contexte.mjs', import.meta.url), 'utf8');
  vrai(/niveauDe\(thread\) === 'lecture'\) \{\s*try \{ const g = garderConclusion\(/.test(runnerSrc) && /CONSIGNE_LECTURE/.test(ctxSrc), 'branché : fin de tour d\'un fil en lecture seule (runner) et consigne dans le bloc de session (contexte)');
} finally { try { rmSync(tmp, { recursive: true, force: true }); } catch {} }

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
