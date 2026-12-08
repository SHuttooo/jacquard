// Relecture croisée : remarques bloquantes / extensions, 3e passe en cas de désaccord (08/12).
// Nuit du 07 au 08/12 : 6 lots codés sur 6 refusés après 2 passes. Seules les remarques BLOQUANTES refusent un lot ;
// les extensions deviennent une fiche à part ; un désaccord entre relecteurs est tranché par un 3e moteur sur les seules
// bloquantes. Une vraie régression reste bloquée.
//   node scripts/test-relecture-bloquantes.mjs
import { classerRemarque, statutDesRemarques, lireArbitrage, ficheExtensions, relireLot, consigneSecondePasse, fusionnerRemarques,
  SYSTEME_RELECTEUR, REGLAGES_RELECTURE } from '../server/relecture-croisee.mjs';

let ok = 0, ko = 0;
const vrai = (c, nom, info = '') => { if (c) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom} ${info}`); } };

console.log('1. Classement des remarques');
vrai(classerRemarque('[BLOQUANTE] [server/a.mjs] renvoie undefined').classe === 'bloquante', 'étiquette BLOQUANTE lue');
vrai(classerRemarque('[EXTENSION] [server/a.mjs] couvrir aussi Gemini').classe === 'extension', 'étiquette EXTENSION lue');
vrai(classerRemarque('[EXTENSION] x').texte === 'x' && classerRemarque('[BLOQUANTE] y').texte === 'y', 'étiquette retirée du texte');
vrai(classerRemarque('(bloquant) z').classe === 'bloquante' && classerRemarque('[suggestion] z').classe === 'extension', 'variantes d’étiquette');
vrai(classerRemarque('[server/a.mjs] la valeur 2 casse le cas vide').classe === 'bloquante', 'sans étiquette, défaut réel → bloquante');
vrai(classerRemarque('[server/a.mjs] pourrait aussi couvrir les autres moteurs').classe === 'extension', 'sans étiquette, élargissement → extension');
vrai(classerRemarque('[server/a.mjs] on pourrait aussi gérer ce cas, sinon régression').classe === 'bloquante', 'élargissement + mot de défaut → bloquante (prudence)');
vrai(classerRemarque('remarque neutre sans indice').classe === 'bloquante', 'sans étiquette ni indice → bloquante (prudence)');
// Remarques réelles de la nuit (lots 18 et 19) : de vrais défauts, ils doivent rester bloquants.
vrai(classerRemarque("[server/feedback-erreurs.mjs] `/Eligibility check/i` suffit à classer un message en `tour_connexion`, même sans mention d'Antigravity ni indication d'échec.").classe === 'bloquante', 'nuit, lot 18 : faux positif de motif → reste bloquante');
vrai(classerRemarque('[server/adresses-bloquees.mjs] `adresseCourte` affiche le chemin. Un jeton placé dans `/reset/SECRET123` est donc recopié dans le message de blocage.').classe === 'bloquante', 'nuit, lot 19 : secret recopié → reste bloquante');

console.log('2. Statut d’un relecteur');
const C = t => classerRemarque(t);
vrai(statutDesRemarques({ verdict: 'a_revoir', classees: [C('[EXTENSION] a'), C('[EXTENSION] b')] }).statut === 'ok', '« à revoir » sur des extensions seules → ok');
vrai(statutDesRemarques({ verdict: 'a_revoir', classees: [C('[EXTENSION] a'), C('[BLOQUANTE] b')] }).statut === 'a_revoir', 'une bloquante → à revoir');
vrai(statutDesRemarques({ verdict: 'ok', classees: [C('[BLOQUANTE] b')] }).statut === 'a_revoir', 'bloquante même sous un VERDICT : OK → à revoir');
vrai(statutDesRemarques({ verdict: 'a_revoir', classees: [], raison: 'cas vide non géré, ça plante' }).statut === 'a_revoir', '« à revoir » sans remarque, raison de défaut → à revoir');
vrai(statutDesRemarques({ verdict: 'a_revoir', classees: [], raison: 'pourrait aussi couvrir Gemini' }).statut === 'ok', '« à revoir » sans remarque, raison d’extension → ok');
vrai(/\[BLOQUANTE\]/.test(SYSTEME_RELECTEUR) && /\[EXTENSION\]/.test(SYSTEME_RELECTEUR) && /extensions seules → VERDICT : OK/.test(SYSTEME_RELECTEUR), 'consigne du relecteur : classer chaque remarque');

console.log('3. Arbitrage (lecture)');
let a = lireArbitrage('1 : ÉCARTÉE — hors fiche\n2 : CONFIRMÉE — vrai bug', 2);
vrai(a.lisible && a.ecartees.join() === '0' && a.confirmees.join() === '1', 'lit confirmée / écartée');
a = lireArbitrage('**1 : ECARTEE** — x', 2);
vrai(a.lisible && a.ecartees.join() === '0' && a.confirmees.join() === '1', 'remarque non tranchée = confirmée (prudence), gras retiré');
vrai(!lireArbitrage('je ne sais pas', 1).lisible, 'réponse sans ligne → illisible');

console.log('4. relireLot de bout en bout (faux moteurs)');
const faux = rep => async o => { const fam = o.selection.split(':')[0]; const x = typeof rep[fam] === 'function' ? rep[fam](o) : rep[fam]; return x == null ? { ok: false, indisponible: true, raison: 'absent' } : { ok: true, texte: x, modele_exact: `${fam}:m` }; };
const diff = 'diff --git a/server/a.mjs b/server/a.mjs\n--- a/server/a.mjs\n+++ b/server/a.mjs\n@@ -1 +1 @@\n-export const a = 1;\n+export const a = 2;\n';
const fiche = { id: 'abcdef123456', titre: 'a vaut 1 au lieu de 2' };
const REL = ['codex:gpt-6.2-sol', 'antigravity:'];
let r = await relireLot({ relecteurs: REL, diff, fiche, appeler: faux({
  codex: 'REMARQUES :\n- [EXTENSION] [server/a.mjs] couvrir aussi le cas b\nVERDICT : À REVOIR — couverture incomplète',
  antigravity: 'REMARQUES :\n- [EXTENSION] [server/a.mjs] couvrir aussi le cas b et c\nVERDICT : OK' }) });
vrai(r.decision.etat === 'vert', 'extensions seules des deux côtés → lot vert (livré)', JSON.stringify(r.decision));
vrai(r.fusion.length === 1 && r.fusion[0].classe === 'extension' && r.fusion[0].commune, 'extensions fusionnées et dédoublonnées');
const fx = ficheExtensions({ fusion: r.fusion, lot: 7, fiche });
vrai(fx && fx.gravite === 'idee' && fx.signal === 'relecture-extensions:abcdef123456' && fx.extensions === 1 && /couvrir aussi/.test(fx.constat), 'extensions → une fiche à part, signal par fiche (dédoublonnée)');

// Vraie régression : bloquée par les deux, aucun arbitrage.
let appels = [];
r = await relireLot({ relecteurs: REL, diff, fiche, appeler: async o => { appels.push(o.selection); return faux({
  codex: 'REMARQUES :\n- [BLOQUANTE] [server/a.mjs] régression : a vaut 2 partout, le cas vide casse\nVERDICT : À REVOIR — régression',
  antigravity: 'REMARQUES :\n- [BLOQUANTE] [server/a.mjs] la valeur 2 casse le cas vide (régression)\nVERDICT : À REVOIR — régression' })(o); } });
vrai(r.decision.etat === 'a_revoir' && !r.arbitrage, 'VRAIE RÉGRESSION : les deux bloquent → reste à revoir, pas d’arbitre');
vrai(appels.length === 2, 'pas d’appel d’arbitre quand les relecteurs sont d’accord');
vrai(!ficheExtensions({ fusion: r.fusion, fiche }), 'aucune extension → aucune fiche à part');
const cons = consigneSecondePasse({ fusion: [...r.fusion, { texte: 'couvrir Gemini', moteurs: ['codex'], classe: 'extension', commune: false }], decision: r.decision, lot: 3 });
vrai(/cas vide/.test(cons) && /NE PAS les faire dans ce lot/.test(cons) && !/^- .*couvrir Gemini/m.test(cons), 'seconde passe : seules les bloquantes à corriger, extensions citées à part');

// Vraie régression non étiquetée (vieux relecteur) : bloque aussi.
r = await relireLot({ relecteurs: ['codex:gpt-6.2-sol'], diff, fiche, appeler: faux({ codex: 'REMARQUES :\n- [server/a.mjs] la valeur 2 casse le cas vide\nVERDICT : À REVOIR — cas vide non géré' }) });
vrai(r.decision.etat === 'a_revoir', 'VRAIE RÉGRESSION sans étiquette : reste à revoir');

// Désaccord : Codex OK, Gemini bloque ; 3e moteur (Claude) écarte → vert.
appels = [];
const desaccord = { codex: 'REMARQUES :\n- aucune\nVERDICT : OK', antigravity: 'REMARQUES :\n- [BLOQUANTE] [server/a.mjs] le nom de la constante ne suit pas la fiche\nVERDICT : À REVOIR — écart' };
r = await relireLot({ relecteurs: REL, diff, fiche, codeur: 'local:', appeler: async o => { appels.push(o); return faux({ ...desaccord, claude: o.systeme.startsWith('Tu es le 3e relecteur') ? '1 : ÉCARTÉE — simple nommage, hors défaut' : null })(o); } });
vrai(r.decision.etat === 'vert' && r.decision.arbitre === 'claude:' && r.arbitrage?.ecartees?.length === 1, 'désaccord : la 3e passe écarte la bloquante → lot vert', JSON.stringify(r.decision));
vrai(appels.at(-1).selection === 'claude:' && /le nom de la constante/.test(appels.at(-1).prompt) && /```diff/.test(appels.at(-1).prompt), 'arbitre : un moteur qui n’a pas relu, avec les seules bloquantes et le diff');
vrai(r.fusion.find(x => /nom de la constante/.test(x.texte))?.classe === 'extension', 'bloquante écartée par l’arbitre → devient extension (mise en fiche)');

// Désaccord : l'arbitre confirme → à revoir.
r = await relireLot({ relecteurs: REL, diff, fiche, codeur: 'local:', appeler: faux({ ...desaccord, claude: '1 : CONFIRMÉE — vrai écart avec la fiche' }) });
vrai(r.decision.etat === 'a_revoir' && /3e passe/.test(r.decision.raison), 'désaccord : l’arbitre confirme → reste à revoir');
// Désaccord : arbitre illisible ou absent → prudence, à revoir (comme avant).
r = await relireLot({ relecteurs: REL, diff, fiche, codeur: 'local:', appeler: faux({ ...desaccord, claude: 'je ne sais pas' }) });
vrai(r.decision.etat === 'a_revoir' && r.arbitrage === null, 'arbitre illisible → reste à revoir (rien n’est livré sans verdict)');
// Désaccord, codeur Claude : pas de 3e famille libre → celui qui a accepté tranche.
appels = [];
r = await relireLot({ relecteurs: REL, diff, fiche, codeur: 'claude:opus', appeler: async o => { appels.push(o); return faux({ ...desaccord, codex: o.systeme.startsWith('Tu es le 3e relecteur') ? '1 : ÉCARTÉE — hors fiche' : desaccord.codex })(o); } });
vrai(r.decision.etat === 'vert' && appels.at(-1).selection === 'codex:gpt-6.2-sol', 'codeur Claude : jamais le codeur comme arbitre, repli sur le relecteur qui a accepté');
// Réglage : arbitrage coupé → comportement d'avant.
r = await relireLot({ relecteurs: REL, diff, fiche, codeur: 'local:', reglages: { ...REGLAGES_RELECTURE, arbitrage: false }, appeler: faux({ ...desaccord, claude: '1 : ÉCARTÉE — x' }) });
vrai(r.decision.etat === 'a_revoir' && !r.arbitrage, 'evolution.relecture_croisee.arbitrage: false → pas de 3e passe');

console.log('5. Fusion');
const fu = fusionnerRemarques([{ moteur: 'codex', remarques: [{ texte: '[server/a.mjs] cas vide non géré', classe: 'extension' }] }, { moteur: 'antigravity', remarques: [{ texte: '[server/a.mjs] cas vide non géré du tout', classe: 'bloquante' }] }]);
vrai(fu.length === 1 && fu[0].classe === 'bloquante', 'même remarque, un moteur la dit bloquante → bloquante');
vrai(fusionnerRemarques([{ moteur: 'codex', remarques: ['texte brut'] }])[0].texte === 'texte brut', 'remarques en texte brut toujours acceptées');

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
