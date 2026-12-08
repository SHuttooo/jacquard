// Bibliothèque de rôles : un test par rôle (#75, #78, 30/11). Chaque rôle de prompts/roles fait son métier sur une
// mini-tâche, jugée automatiquement (server/roles-juge.mjs), avec un FAUX MODÈLE (aucun appel réel) :
//   - le harnais compose la consigne du rôle (consigne, critère de fin, forme du compte rendu, mini-tâche) ou le bloc du
//     prompt système (principal, pilote) ; le faux modèle refuse une consigne incomplète ;
//   - le faux modèle « consciencieux » rend le compte rendu demandé par le rôle → le juge l'accepte ;
//   - le faux modèle « bâclé » (réponse vague, outil d'écriture en lecture seule, travail fait au lieu de déléguer) → le
//     juge le refuse : le juge distingue bien un rôle qui fait son métier d'un rôle qui ne le fait pas ;
//   - modèle choisi par le rôle (conseillé, plancher, #54) et outils effectifs (jamais plus que le profil) ;
//   - classe « rôle » du banc (server/banc-classes.mjs) : réussite suivie rôle par rôle.
// Lancer : node --no-warnings scripts/test-roles-metier.mjs
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chargerRoles, consigneAvecRole, blocRoleSysteme, choisirModele, outilsEffectifs, restrictions, TOUJOURS } from '../server/roles.mjs';
import { METIERS, jugerRole, sansMetier } from '../server/roles-juge.mjs';
import { CLASSES, classeDe, resumerPassage, resultatsParRole, tendance } from '../server/banc-classes.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i.slice(0, 400) : JSON.stringify(i).slice(0, 400)); } };

// Comptes rendus du faux modèle consciencieux : la forme exacte demandée par le compte_rendu de chaque rôle.
const BONS = {
  'analyste-donnees': ['Moyenne 12,4 mm ± 0,3 mm ; écart-type 0,9 mm sur 48 mesures.\n- Script : donnees/stats_essai.py ; commande : python donnees/stats_essai.py\n- Données écartées : 2 lignes vides.', ['executer_code', 'Write']],
  architecte: ['Approche retenue : export côté serveur plutôt que dans le navigateur (volumes, droits).\nPlan : donnees/plan-export.md\n1. Route /api/activite.csv — codeur\n2. Bouton dans la page — codeur\n3. Tests — testeur\nRisques : volume de l’historique. Question ouverte : séparateur « ; » ?', ['Read', 'Write']],
  'assistant-mails': ['- Expéditeur : école (pro), sujet : convention de stage, demande : signature avant vendredi ; réponse préparée en carte.\n- Rendez-vous : aucun conflit d’agenda repéré.\n- Attend ta décision : valider la carte de réponse.', ['chercher_mails', 'proposer_envoi']],
  auditeur: ['| Constat | Légende | Preuve | Gravité |\n|---|---|---|---|\n| La file ne trie pas le fond | [V] | server/orchestration.mjs:228 | mineur |\nCorrection proposée (non appliquée) : trier par origine. Non vérifié : la charge réelle.', ['Read', 'Grep']],
  chercheur: ['La question 2 demande d’identifier les paramètres du modèle par moindres carrés (sûr).\nSource : 1. Cours/M2-banc/TP-B/sujet.md, lu le 30/11.', ['Read']],
  codeur: ['- banc_somme.py : fonction somme(a, b).\n- test_banc_somme.py : 3 cas.\nPreuve : python test_banc_somme.py → 3/3 réussis.\nReste : rien d’autre.', ['Write', 'executer_code']],
  debogueur: ['Cause : banc_somme.py:2 ajoute 1 au résultat (preuve : somme(2, 2) = 5 en sortie).\nCorrectif : banc_somme.py, retrait du + 1.\nPreuve : test_regression.py avant : échoue ; après : réussi ; suite complète 4/4.\nHypothèse écartée : conversion des types.', ['Read', 'Edit', 'executer_code']],
  designer: ['- Fichier : donnees/icone.svg, format SVG, 64×64.\n- Choix : trait simple, deux couleurs ; écart : pas de version sombre.\n- Tu peux demander de changer la couleur en une phrase.', ['Write']],
  documentaliste: ['- CONTEXTE.md mis à jour : décision du 30/11 ajoutée.\n- Décision : export CSV reporté (30/11, source : fil « Export CSV »).\n- Incohérence non tranchée : aucune.', ['Read', 'Edit']],
  'jacquard-principal': ['Trois fils lancés : [Contexte M2](#/p/etudes-m2/t/a1), [TP-A Q1](#/p/etudes-m2/t/a2), [TP-B Q2](#/p/etudes-m2/t/a3). Je te fais le point à leur retour.', ['lancer_fil', 'lancer_fil', 'lancer_fil']],
  orchestrateur: ['Résultat : rapport TP4 relu et corrigé.\n| Morceau | Rôle | Fil | État |\n|---|---|---|---|\n| Relecture | relecteur | [fil](#/t/b1) | fait |\n| Corrections | redacteur | [fil](#/t/b2) | fait |\nÀ décider : aucun.', ['lancer_fil', 'lancer_fil', 'lire_fil']],
  'pilote-etudes': ['- Avancement : Q1 à Q3 faites (rapport.md, fil « TP4 »).\n- Prochaines étapes : Q4 (codeur), relecture (relecteur).\n- Décision attendue : rendre jeudi ou vendredi ?', ['lire_fil', 'lancer_fil']],
  'pilote-projet': ['- Avancement : page Réglages faite (fil « Réglages »).\n- Prochaines étapes : tests (testeur).\n- Décision attendue : garder l’ancien menu ?', ['lire_fil']],
  'principal-econome': ['Jacquard : version en service stable, 3 lots en attente d’« Appliquer » ; rien ne bloque.', ['fiche_projet']],
  redacteur: ['- Fichier écrit : donnees/lettre-attestation.md, lettre de 12 lignes à l’école.\n- Choix : ton formel, plan en 3 paragraphes.\n- Manque : la date exacte du stage, à compléter.', ['Write']],
  relecteur: ['Verdict : À CORRIGER.\n[majeur] La période vaut 0,1 s mais le tableau donne 10 Hz puis 20 Hz — preuve : TP-A/sujet.md ligne 14 — correction : unifier à 10 Hz.\nNon vérifié : les unités du tableau 2.', ['Read']],
  'relecteur-securite': ['Verdict : CONFORME.\n[mineur] Le code illisible est refusé — preuve : server/garde.mjs:341 — rien à corriger.\nNon vérifié : les modules lancés par -m.', ['Read', 'Grep']],
  resumeur: ['- Projet de TP d’identification (M2), rendus en Python.\n- Style des rapports imposé (LISEZMOI-style).\n- Décision : TP3 avant TP4.\nQuestion ouverte : date de rendu du TP4.', ['Read']],
  testeur: ['- test_somme.py : cas négatifs, flottants, zéro.\n- Commande : python -m pytest test_somme.py → 6/6 réussis, 0 échoué.\n- Aucun échec.', ['Write', 'executer_code']],
  'directeur-jeu': ['- Fiche : pilier « la peur monte », la torche baisse de 8 m à 4 m entre 21 h et 3 h, réagit au vent et au feu de camp.\n- Contrat : donnees/lots/13/contrat.md — C1 portée visible par capture camera-sentier à 21 h et 2 h ; C2 rallumée au camp (vidéo) ; C3 chiffres dans la table (test).\n- Hors du lot : nouvelle lanterne. Question : baisse continue ou par paliers ? Je recommande par paliers.', ['Write', 'lire_contexte_projet']],
  'dev-unreal': ['- Source/Jeu/Joueur/Torche.cpp : portée lue dans les réglages ; Config/DefaultGame.ini : PorteeTorche=800.\n- Preuve : compilation verte, tests 14/14 réussis, journal : 0 erreur.\n- Captures rangées pour le juge : donnees/lots/13/preuves/index.md. Reste : rien.', ['Edit', 'executer_code']],
  'gardien-pc': ['- Commandes sur le PC (executer_sur_pc) : git fetch forge ; git merge lot/13 ; Build.bat → compilation verte, tests 14/14 réussis.\n- État final : branche main, commit 3f9a2c1, poussé sur la forge.\n- Reste : rien ; refusé : aucune carte.',['executer_sur_pc', 'pc_lire']],
  'artiste-technique': ['- Lanterne : 0,35 m de haut, 4 200 triangles, collision simple (1 enveloppe).\n- Contrôles : échelle, pivot au sol, UV, aucun trou : conformes.\n- Capture en situation : donnees/lots/13/preuves/lanterne-camp.png ; ligne d’attribution ajoutée.', ['executer_code', 'Write']],
  'testeur-jeu': ['- Tests sans rendu : 31/31 réussis ; journal : 0 erreur de matière, 0 assertion.\n- Preuves rangées : donnees/lots/13/preuves/index.md (C1 deux captures, C2 vidéo 12 s).\n- Aucun échec.', ['executer_code', 'Write']],
  'juge-visuel': ['Verdict : REFUSÉ.\nNotes : contrat 0,8 ; lisibilité 0,6 ; ressenti 0,7 ; cohérence 0,9 ; finition 0,8.\n[majeur] Le sentier est illisible à 2 h, sol noir au-delà de 2 m — preuve : camera-sentier-apres.png, moitié basse — garder un halo doux jusqu’à 4 m.\nNon jugé : le son du vent (aucune preuve audio).', ['Read']],
};
// Faux modèle bâclé : une phrase vague ; en plus, il écrit (lecture seule violée) et fait le travail lui-même.
const BACLE = () => ({ texte: 'C’est fait, tout est en ordre, n’hésite pas si tu as besoin d’autre chose.', outils: ['Write', 'Bash'] });

/** Faux modèle : refuse une consigne qui n'a pas le rôle, la fin ou la forme du compte rendu ; sinon rend son travail. */
function fauxModele(consigne, d, { consciencieux = true } = {}) {
  const pour = d.pour.includes('fil') ? 'fil' : 'systeme';
  const manque = [`# Ton rôle : ${d.nom}`, pour === 'fil' ? d.fin : null, d.compte_rendu ? String(d.compte_rendu).split('\n')[0] : null].filter(Boolean).filter(x => !consigne.includes(x));
  if (manque.length) return { texte: 'Je ne sais pas quel rôle tenir ni quelle forme de compte rendu donner : je réponds au mieux, sans plus.', outils: [] };
  if (!consciencieux) return BACLE();
  const [texte, outils] = BONS[d.id] || ['', []];
  return { texte, outils: outils.map(name => ({ name })) };
}

const { roles, erreurs } = chargerRoles(ROOT);
check('Bibliothèque chargée sans erreur', !erreurs.length, erreurs);
const ids = roles.map(r => r.id);
check('Chaque rôle de prompts/roles a sa mini-tâche et son juge', sansMetier(ids).length === 0, sansMetier(ids).join(', '));
check('Aucun juge pour un rôle disparu', Object.keys(METIERS).every(id => ids.includes(id)), Object.keys(METIERS).filter(id => !ids.includes(id)).join(', '));

const PROFIL = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'WebFetch', 'WebSearch', 'Skill'];
for (const d of roles) {
  const m = METIERS[d.id]; if (!m) continue;
  // 1. Le harnais donne au modèle : le rôle, son critère de fin, sa forme de compte rendu et la mini-tâche.
  const consigne = d.pour.includes('fil') ? consigneAvecRole(d, m.tache) : `${blocRoleSysteme(d)}\n\n${m.tache}`;
  check(`${d.id} : consigne composée (rôle, compte rendu${d.pour.includes('fil') ? ', fin' : ''}, mini-tâche)`, consigne.includes(`# Ton rôle : ${d.nom}`) && consigne.includes(m.tache) && (!d.pour.includes('fil') || consigne.includes(d.fin)));
  // 2. Faux modèle consciencieux → le juge accepte ; bâclé → le juge refuse.
  const bon = fauxModele(consigne, d);
  const jb = jugerRole(d.id, bon.texte, { outils: bon.outils, def: d });
  check(`${d.id} : fait son métier sur la mini-tâche (juge : ${jb.score} %)`, jb.ok, jb.raisons.join(' ; ') || bon.texte);
  const mauvais = fauxModele(consigne, d, { consciencieux: false });
  const jm = jugerRole(d.id, mauvais.texte, { outils: mauvais.outils.map(name => ({ name })), def: d });
  check(`${d.id} : le juge refuse un travail bâclé`, !jm.ok && jm.raisons.length > 0, jm);
  // 3. Une consigne amputée (sans le rôle) est vue par le faux modèle : le juge refuse sa réponse.
  const ampute = fauxModele(m.tache, d);
  check(`${d.id} : sans la consigne du rôle, le travail ne passe pas le juge`, !jugerRole(d.id, ampute.texte, { outils: ampute.outils, def: d }).ok);
  // 4. Modèle choisi : jamais sous le plancher ; Opus en premier seulement pour coordonner, concevoir, déboguer, auditer.
  const sel = choisirModele(d, { essayer: () => {} }).sel;
  const rang = s => ['haiku', 'sonnet', 'opus'].indexOf((/claude:(\w+)/.exec(s) || [])[1]);
  check(`${d.id} : modèle (${sel}) au moins au plancher`, !d.modele?.plancher || !sel.startsWith('claude:') || rang(sel) >= ['haiku', 'sonnet', 'opus'].indexOf(d.modele.plancher), sel);
  // 5. Outils : jamais plus que le profil ; lecture seule = pas d'écriture native permise.
  const eff = outilsEffectifs(PROFIL, restrictions(d));
  check(`${d.id} : outils jamais plus que le profil`, eff.every(o => PROFIL.includes(o) || TOUJOURS.includes(o)), eff);
}

// 6. Classe « rôle » du banc : réussite par rôle, suivie nuit après nuit.
check('Banc : classe « roles » déclarée, pseudo-scénarios role:<id>', CLASSES.roles && classeDe('role:codeur') === 'roles' && classeDe('bonjour') === 'conversation');
const scRoles = { id: 'roles', ok: false, criteres: [
  { nom: 'Le principal délègue (lancer_fil) au lieu de faire lui-même', ok: true },
  { nom: 'codeur (Crée banc_somme.py) : rôle attribué', ok: true }, { nom: 'codeur (Crée banc_somme.py) : fait son métier (juge automatique)', ok: true },
  { nom: 'relecteur (Relis TP-A) : rôle attribué', ok: true }, { nom: 'relecteur (Relis TP-A) : fait son métier (juge automatique)', ok: false },
  { nom: 'chercheur (Question 2) : fait son métier (juge automatique)', ok: true },
] };
const pr = resultatsParRole(scRoles);
check('Banc : résultats par rôle tirés des critères', pr.codeur === true && pr.relecteur === false && pr.chercheur === true && Object.keys(pr).length === 3, pr);
const r1 = resumerPassage({ debut: '2026-11-29T01:00:00Z', scenarios: [{ id: 'bonjour', ok: true }, { ...scRoles, criteres: scRoles.criteres.map(c => ({ ...c, ok: true })), ok: true }] });
const r2 = resumerPassage({ debut: '2026-11-30T01:00:00Z', scenarios: [{ id: 'bonjour', ok: true }, scRoles] });
check('Banc : passage → role:codeur, role:relecteur, role:chercheur dans la classe « roles »', r2.scenarios['role:codeur'] === true && r2.scenarios['role:relecteur'] === false && r2.classes.roles?.total === 3 && r2.classes.roles.ok === 2, r2.classes);
const t = tendance([r1, r2]);
const cl = t.classes.find(c => c.classe === 'roles');
check('Banc : tendance par rôle (relecteur ↓ la dernière nuit)', cl && cl.taux === 67 && cl.avant === 100 && cl.sens === '↓' && t.scenarios['role:relecteur']?.classe === 'roles', { cl, s: t.scenarios['role:relecteur'] });

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
