// Routage léger par type de demande (03/12, demande de l’utilisateur ; souci 16 du test réel : Opus pour un comparatif de
// souris et un résumé de 5 mails). Résumé de mails, comparatif d'achat, tri de fichiers, vérification → modèle léger
// (Sonnet ou Haiku, effort bas), même dans la conversation principale ; audit multi-sources, code multi-fichiers et
// coordination → Opus (planchers de l’utilisateur inchangés : coordination ≥ Opus/Argon, code ≥ Sonnet/Argon).
// Sans modèle ni réseau. Lancer : node --no-warnings scripts/test-routage-leger.mjs
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { typeDemande, lireRoutageLeger } from '../server/routage-leger.mjs';
import { choisirAuto, allegerChaine } from '../server/difficulte.mjs';
import { typeDuBrief, modeleParType, opusEconome } from '../server/delegation.mjs';
import { genreTravail } from '../server/difficulte.mjs';
import { chargerRoles, choisirModele } from '../server/roles.mjs';
import { reglagesPreuve } from '../server/preuve.mjs';
import { lireConfigCadrage, detecterLivrable, blocLeger } from '../server/cadrage.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i : JSON.stringify(i)); } };

const MAILS = 'Résume-moi les 5 derniers mails pro (lecture seule, rien à envoyer).';
const ACHAT = 'Compare 2 ou 3 souris sans fil à moins de 50 € (sans achat).';
const TRI = 'Trie les fichiers de mon dossier Téléchargements par type.';
const VERIF = 'Vérifie que le lien de la facture EDF est le bon.';
const AUDIT = 'Fais un audit multi-sources de la situation crypto : croise au moins 6 sources et donne une analyse approfondie.';
const CODE = 'Implémente la migration du routage sur plusieurs fichiers (runner.mjs, difficulte.mjs, roles.mjs) avec les tests, étape par étape.';
const COORD = 'Délègue la préparation de l’oral à deux fils (designer et relecteur) et coordonne leur avancement.';

// 1. Config lue et types reconnus sans modèle.
const conf = lireRoutageLeger();
check('config/routage-leger.yaml lue (actif, 6 types)', conf.actif === true && Object.keys(conf.types || {}).length >= 6, Object.keys(conf.types || {}));
const T = t => typeDemande(t)?.type || null;
for (const [t, attendu] of [[MAILS, 'mails'], [ACHAT, 'achat'], [TRI, 'tri'], [VERIF, 'verification'], ['Résume cet article en 3 lignes.', 'resume_court'], ['Lis la page des tarifs de Proton.', 'lecture'],
  [AUDIT, null], [CODE, null], [COORD, null], ['Salut, ça va ?', null], ['Corrige le bug du script de sauvegarde.', null], ['Résume le rapport de 120 pages.', null], [`Résume ces mails : ${'blabla '.repeat(300)}`, null]])
  check(`type « ${t.slice(0, 48)}… » → ${attendu}`, T(t) === attendu, String(T(t)));

// 2. Claude Auto dans la conversation principale (rôle coordination, fil coordinateur).
const P = { role: 'coordination', kind: 'coordinateur' };
const auto = (texte, ctx = P, sel = 'claude:auto', providers = {}) => choisirAuto(sel, { texte, ...ctx, providers });
let a = await auto(MAILS);
check('Principal : résumé de mails → Sonnet, effort low (plus Opus)', a.modele === 'sonnet' && a.effort === 'low', a);
a = await auto(ACHAT);
check('Principal : comparatif d’achat → Sonnet, effort low', a.modele === 'sonnet' && a.effort === 'low', a);
a = await auto(TRI);
check('Principal : tri de fichiers → Haiku, effort low', a.modele === 'haiku' && a.effort === 'low', a);
a = await auto(VERIF);
check('Principal : vérification → Haiku, effort low', a.modele === 'haiku' && a.effort === 'low', a);
a = await auto(AUDIT);
check('Principal : audit multi-sources → Opus (plancher coordination)', a.modele === 'opus', a);
a = await auto(COORD);
check('Principal : coordination (déléguer à des fils) → Opus', a.modele === 'opus', a);
a = await auto(CODE, { role: 'code', chantier: true });
check('Code multi-fichiers (chantier) → Opus', a.modele === 'opus', a);
a = await auto(TRI, { role: 'code', chantier: true });
check('Tri dans un chantier de code : plancher code → Sonnet (jamais Haiku)', a.modele === 'sonnet' && a.effort === 'low', a);
a = await auto(MAILS, P, 'claude:auto');
check('Effort choisi par l’utilisateur gardé', (await choisirAuto('claude:auto', { texte: MAILS, ...P, effort: 'high' })).effort === 'high');

// 3. Gemini Auto : même logique (léger → Argon / Flash ; coordination → plancher Argon).
const familles = { 'gemini-4-pro': { niveaux: ['low', 'high', 'xhigh'] }, 'gemini-4-argon': { niveaux: ['low', 'high'] }, 'gemini-4-flash': { niveaux: ['low'] } };
const prov = { antigravity: { type: 'agy-cli', status: async () => ({ familles }) } };
a = await auto(MAILS, P, 'antigravity:auto', prov);
check('Gemini, principal : mails → Argon', a.modele === 'gemini-4-argon' && a.effort === 'low', a);
a = await auto(TRI, P, 'antigravity:auto', prov);
check('Gemini, principal : tri → Flash', a.modele === 'gemini-4-flash', a);
a = await auto(AUDIT, P, 'antigravity:auto', prov);
check('Gemini, principal : audit multi-sources → Pro', a.modele === 'gemini-4-pro', a);

// 4. Chaîne automatique (« auto ») : coordination [opus, sonnet] allégée seulement pour un type simple.
const C = { type: 'claude-cli', id: 'claude' };
const chaine = () => [{ provider: C, model: 'opus' }, { provider: C, model: 'sonnet' }];
const m = r => r?.chain.map(x => x.model);
let r = allegerChaine(chaine(), { texte: MAILS, role: 'coordination', coordinateur: true });
check('Chaîne principale, mails → Sonnet devant, Opus en secours, effort low', JSON.stringify(m(r)) === '["sonnet","opus"]' && r.effort === 'low', r && { c: m(r), e: r.effort });
r = allegerChaine(chaine(), { texte: ACHAT, role: 'coordination', coordinateur: true });
check('Chaîne principale, achat → Sonnet devant', m(r)?.[0] === 'sonnet', m(r));
r = allegerChaine(chaine(), { texte: TRI, role: 'coordination', coordinateur: true });
check('Chaîne principale, tri → Haiku devant, Opus en secours', JSON.stringify(m(r)) === '["haiku","opus","sonnet"]', m(r));
r = allegerChaine(chaine(), { texte: AUDIT, role: 'coordination', coordinateur: true });
check('Chaîne principale, audit multi-sources → inchangée (Opus)', r === null, m(r));
r = allegerChaine(chaine(), { texte: COORD, role: 'coordination', coordinateur: true });
check('Chaîne principale, coordination → inchangée (Opus)', r === null, m(r));
r = allegerChaine([{ provider: C, model: 'opus' }], { texte: TRI, role: 'chat', chantier: true });
check('Chaîne d’un chantier, tri → Sonnet (plancher code)', m(r)?.[0] === 'sonnet', m(r));
r = allegerChaine([{ provider: C, model: 'opus' }], { texte: CODE, role: 'code' });
check('Chaîne code, multi-fichiers difficile → inchangée', r === null, m(r));

// 5. Délégation (lancer_fil sans modèle, ou Opus demandé par un agent pour un travail simple).
const essayer = () => {};
check('Brief « résumer les mails » → type mails → Sonnet', typeDuBrief({ but: MAILS }, genreTravail) === 'mails' && modeleParType('mails', { essayer }) === 'claude:sonnet');
check('Brief « trier les fichiers » → Haiku', modeleParType(typeDuBrief({ but: TRI }, genreTravail), { essayer }) === 'claude:haiku');
check('Brief de code multi-fichiers → pas de type léger', typeDuBrief({ but: CODE }, genreTravail) === null);
check('Opus demandé pour une vérification → Haiku', opusEconome('claude:opus', VERIF, genreTravail)?.sel === 'claude:haiku');
check('Opus demandé pour de la coordination → gardé', opusEconome('claude:opus', COORD, genreTravail) === null);

// 6. Rôles : lecteur / vérificateur / chercheur en léger par défaut ; planchers coordinateur et codeur intacts.
const { roles } = chargerRoles(ROOT);
const R = id => roles.find(x => x.id === id);
check('Relecteur (vérificateur) : plus d’Opus dans ses modèles conseillés', !R('relecteur').modele.conseille.some(s => /opus/.test(s)), R('relecteur').modele.conseille);
const seulClaude = s => { if (!s.startsWith('claude:')) throw new Error('absent'); };
check('Relecteur, parent Opus, seul Claude → Sonnet', choisirModele(R('relecteur'), { parentSel: 'claude:opus', essayer: seulClaude }).sel === 'claude:sonnet');
check('Relecteur, parent Gemini → Claude Sonnet (plus Opus)', choisirModele(R('relecteur'), { parentSel: 'antigravity:auto', essayer: seulClaude }).sel === 'claude:sonnet');
check('Chercheur : Sonnet d’abord', R('chercheur').modele.conseille[0] === 'claude:sonnet');
check('Résumeur / documentaliste : Haiku ou Sonnet seulement', ['resumeur', 'documentaliste'].every(id => R(id).modele.conseille.every(s => /haiku|sonnet/.test(s))));
check('Plancher jacquard-principal / orchestrateur = Opus (inchangé)', R('jacquard-principal').modele.plancher === 'opus' && R('orchestrateur').modele.plancher === 'opus');
check('Plancher codeur = Sonnet (inchangé)', R('codeur').modele.plancher === 'sonnet' && choisirModele(R('codeur'), { demande: 'claude:haiku', essayer }).sel === 'claude:sonnet');

// 7. Vérification de preuve : modèles légers.
const J = YAML.parse(readFileSync(join(ROOT, 'config', 'jacquard.yaml'), 'utf8'));
const mp = reglagesPreuve(J.preuve || {}).modeles;
check('Preuve : contrôleur léger (Haiku / Gemini Flash), jamais Opus ni Sonnet', mp.length && mp.every(s => /haiku|flash|lite/.test(s)), mp);

// 8. Cadrage : un comparatif d'achat est un travail léger (réponse directe, pas de sous-fil).
const cc = lireConfigCadrage(ROOT);
const det = detecterLivrable({ texte: 'Fais-moi un comparatif de 3 souris sans fil à moins de 50 €', conf: cc });
check('Cadrage : comparatif de souris → type achat (léger)', det?.type === 'achat' && det.def.leger === true, det?.type);
check('Cadrage léger : réponse directe, sans fil ni dossier', /sans lancer de fil/.test(blocLeger({ det })) && !/lancer_fil/.test(blocLeger({ det })));
check('Cadrage : recherche / audit inchangés', detecterLivrable({ texte: 'Fais une petite recherche et un petit audit de ces trois posts', conf: cc })?.type === 'recherche');

// 9. Second audit croisé du 03/12 (défaut 21) : sujet sensible jamais sur Haiku ; achat = intention d'achat + objet.
{
  const { estSensible, plancherSensible } = await import('../server/routage-leger.mjs');
  for (const t of ['Relis la règle du garde sur les accords transmis.', 'Vérifie le déploiement de next sur le NAS.', 'Relis les accords de la file next.', 'Vérifie le contrat de location.'])
    check(`sensible : « ${t} »`, estSensible(t));
  check('non sensible : « Vérifie que le lien de la facture EDF est le bon. »', !estSensible(VERIF));
  const v1 = typeDemande('Relis la règle du garde sur les accords transmis.');
  check('vérification sensible (garde, accords) → type léger mais Sonnet, jamais Haiku', v1 && v1.modele === 'sonnet' && v1.sensible === true, v1);
  const v2 = typeDemande('Vérifie le déploiement de next.');
  check('vérification du déploiement → Sonnet', v2?.modele === 'sonnet', v2);
  const aS = await auto('Vérifie le déploiement de next.');
  check('Auto principal, vérification de déploiement → Sonnet', aS.modele === 'sonnet', aS);
  const aS2 = await auto('Relis le noyau.', { role: 'chat', kind: 'chat' });
  check('Auto fil simple, « relis le noyau » → au moins Sonnet', aS2.modele !== 'haiku', aS2);
  const r2 = allegerChaine([{ provider: C, model: 'opus' }, { provider: C, model: 'sonnet' }], { texte: 'Vérifie les accords du garde.', role: 'coordination', coordinateur: true });
  check('Chaîne principale, vérification des accords du garde → Sonnet devant (pas Haiku)', m(r2)?.[0] === 'sonnet', m(r2));
  check('Opus demandé pour une vérification sensible → pas Haiku', opusEconome('claude:opus', 'Vérifie la sécurité des accords transmis.', genreTravail)?.sel !== 'claude:haiku');
  check('plancherSensible : claude:haiku + garde → claude:sonnet ; non sensible → null', plancherSensible('claude:haiku', 'relis le garde')?.sel === 'claude:sonnet' && plancherSensible('claude:haiku', VERIF) === null);
  for (const t of ['Fais un point sur le routeur du salon.', 'Quel est l’état du routeur ?', 'Le routeur coupe, quel câble changer ?'])
    check(`pas un achat : « ${t} »`, T(t) !== 'achat', T(t));
  check('achat avec intention + objet : « Quelle souris acheter pour moins de 40 € ? »', T('Quelle souris acheter pour moins de 40 € ?') === 'achat');
  const cr = detecterLivrable({ texte: 'Fais-moi un audit du routeur du salon', conf: cc });
  check('Cadrage : « audit du routeur » n\'est pas un comparatif d\'achat', cr?.type !== 'achat', cr?.type);
  check('Cadrage : « compare les logs du routeur » n\'est pas un achat', detecterLivrable({ texte: 'Fais une comparaison des logs du routeur', conf: cc })?.type !== 'achat');
}

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
