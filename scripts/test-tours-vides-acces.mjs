// Points 19 et 20 d'Astrolab (07/12).
// 19) Tour vide (Gemini, 3 tours sans texte depuis 21h50) : une relance avec consigne courte sur le même moteur ; encore vide
//     → ligne grise « réponse vide de <moteur> », fiche, moteur suivant. Jamais de bulle vide.
// 20) « NON VÉRIFIÉ » sans relance seulement quand la preuve dépend d'un accès absent prouvé par le serveur ; le verdict de
//     preuve.mjs n'est pas touché (décision du 03/12 : pas d'assouplissement), les vrais manques gardent la relance.
import { readFileSync } from 'node:fs';
import { estTourVide, avecConsigneVide, decisionTourVide, ligneTourVide, CONSIGNE_TOUR_VIDE } from '../server/tour-vide.mjs';
import { accesManquant, ligneNonVerifiable } from '../server/acces-manquant.mjs';

let ok = 0, ko = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); } };
const src = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const R = src('../server/runner.mjs');

// ---- 19
vrai(estTourVide({ out: '', tools: [] }), '19) aucun texte, aucun outil : tour vide');
vrai(estTourVide({ out: ' \n ', tools: [{ name: 'lire_fichier', error: true }] }), '19) seulement des outils en erreur : tour vide');
vrai(!estTourVide({ out: 'Fait.', tools: [] }), '19) du texte : pas vide');
vrai(!estTourVide({ out: '', tools: [{ name: 'ecrire_fichier', error: false }] }), '19) un outil réussi : pas vide (travail fait)');
vrai(!estTourVide({ out: '', tools: [], arrete: true }), '19) tour arrêté (L’utilisateur, filet, délai) : jamais traité comme vide');
const nv = avecConsigneVide([{ author: 'proprio', content: 'avance sur le lot 74' }]);
vrai(nv.at(-1).content.endsWith(CONSIGNE_TOUR_VIDE) && /3 à 5 lignes/.test(CONSIGNE_TOUR_VIDE), '19) relance : consigne courte « 3 à 5 lignes » ajoutée au message');
vrai(decisionTourVide({ dejaRelance: false }) === 'relancer' && decisionTourVide({ dejaRelance: true }) === 'suivant', '19) une seule relance, puis moteur suivant');
vrai(ligneTourVide('Antigravity · gemini-4-carbon') === 'réponse vide de Antigravity · gemini-4-carbon', '19) ligne grise « réponse vide de <moteur> »');
vrai(/estTourVide\(\{ out, tools, arrete: ac\.signal\.aborted \|\| !!arretDemande \|\| !!arretCli \}\)/.test(R) && /ev\.reponse_vide = true; ev\.deja_relance = !!relanceVide; throw ev;/.test(R), '19) runner : tour vide détecté en fin de flux, erreur « réponse vide »');
vrai(/chain\.splice\(rang \+ 1, 0, \{ provider, model, relanceVide: true \}\); continue;/.test(R) && /relanceVide \? avecConsigneVide\(nouveaux\) : nouveaux/.test(R), '19) runner : relance sur le même moteur avec la consigne');
vrai(/filCtx\.evenement\(thread, e\.message, \{ reponse_vide:/.test(R) && /crochets\.ficheTourVide\?\.\(/.test(R), '19) runner : ligne grise (événement) et fiche après la 2e réponse vide');
vrai(R.indexOf('e?.reponse_vide && !ac.signal.aborted') < R.indexOf("else if ((!out.trim() || e?.outil_absent) && rang < chain.length - 1)"), '19) runner : puis la branche « moteur suivant » existante');
vrai(!/out\.trim\(\) \|\| '\(réponse vide\)'/.test(R), '19) plus de bulle « (réponse vide) » nue');
vrai(/runner\.crochets\.ficheTourVide = /.test(src('../server/index.mjs')), '19) fiche branchée (auto-amélioration)');

// ---- 20
const pcOff = accesManquant({ manque: 'aucune capture en jeu ni sortie de l’éditeur Unreal sur le PC', outils: [], pcEnLigne: false });
vrai(pcOff?.id === 'pc' && /PC éteint/.test(pcOff.preuve), '20) capture du PC manquante + PC éteint (état du serveur) : non vérifiable ici', JSON.stringify(pcOff));
vrai(accesManquant({ manque: 'aucune capture en jeu sur le PC', outils: [], pcEnLigne: true }) === null, '20) PC allumé et rien ne prouve l’absence : relance gardée (le fil pouvait la produire)');
const pcErr = accesManquant({ manque: 'capture d’écran absente', outils: [{ name: 'executer_sur_pc', error: true, result: 'le PC est éteint ou l’appli Jacquard y est fermée' }], pcEnLigne: null });
vrai(pcErr?.id === 'pc', '20) erreur d’outil « PC éteint » pendant le tour : non vérifiable ici');
vrai(accesManquant({ manque: 'le fichier rapport.md annoncé est absent du dépôt', outils: [], pcEnLigne: false }) === null, '20) vrai manque (fichier) même PC éteint : relance gardée');
vrai(accesManquant({ manque: 'aucune sortie de test : node --test jamais lancé', outils: [{ name: 'commande', error: true, result: 'ECONNREFUSED' }] }) === null, '20) test jamais lancé : relance gardée, même avec une erreur réseau ailleurs');
const cpt = accesManquant({ manque: 'pas de preuve que le compte Google est relié', outils: [{ name: 'chercher_drive', error: true, result: 'compte Google non connecté : reconnecte-le dans Réglages' }] });
vrai(cpt?.id === 'compte', '20) compte non connecté prouvé par l’outil : non vérifiable ici');
vrai(accesManquant({ manque: 'pas de preuve que le compte Google est relié', outils: [] }) === null, '20) compte : sans erreur qui le prouve, relance gardée');
vrai(accesManquant({ manque: 'aucune réponse du service Immich', outils: [{ name: 'services_nas', error: true, result: 'connect ECONNREFUSED 127.0.0.1:2283' }] })?.id === 'service', '20) service injoignable prouvé : non vérifiable ici');
vrai(accesManquant({ manque: 'notification jamais vue sur le téléphone', outils: [{ name: 'notifier', error: true, result: 'téléphone non abonné aux notifications' }] })?.id === 'appareil', '20) appareil absent prouvé : non vérifiable ici');
vrai(accesManquant({ manque: '', pcEnLigne: false }) === null, '20) sans manque : rien');
const b = ligneNonVerifiable({ manque: 'capture en jeu', modele: 'claude-haiku' }, pcOff, { verifie: '3 sortie(s) relue(s)' });
vrai(/Non vérifiable ici/.test(b) && /Vérifié : 3 sortie/.test(b) && /fini avec réserve/.test(b) && !/✓/.test(b), '20) badge : non vérifiable ici, ce qui a été vérifié, fini avec réserve (jamais ✓)');
vrai(/if \(nv\) \{ v = \{ \.\.\.v, non_verifiable: nv \}; relancer = false; \}/.test(R) && !/non_verifiable: nv[^}]*verifie: true/.test(R), '20) runner : verdict inchangé (non vérifié), seule la relance est évitée');
vrai(/if \(v && !v\.verifie && !v\.hors_perimetre\)/.test(R), '20) hors périmètre : jamais concerné (relance gardée)');
vrai(/reserve: v\.non_verifiable\.acces/.test(R), '20) meta.fin.reserve posé pour le Pilote');
vrai(/runner\.crochets\.pcEnLigne = \(\) => pcEnLigne\(\)/.test(src('../server/index.mjs')), '20) état du PC fourni par le serveur');
const P = src('../server/preuve.mjs');
vrai(!/non_verifiable|accesManquant/.test(P), '20) preuve.mjs non modifié (pas d’assouplissement du vérificateur)');

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
