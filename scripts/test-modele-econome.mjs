// #54 (30/11, demande de l’utilisateur) : modèle moins cher par défaut selon le type de travail. Administratif, veille (lecture
// de pages), extraction mécanique et documents de conception simples → Sonnet ou Haiku (ou Gemini), pas Opus ; Opus reste
// pour la coordination et le code difficile. Planchers de l’utilisateur inchangés : coordination ≥ Opus/Argon, code ≥ Sonnet/Argon.
// Sans modèle ni réseau. Lancer : node --no-warnings scripts/test-modele-econome.mjs
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { genreTravail, choisirAuto, allegerChaine, PLAFOND_GENRE } from '../server/difficulte.mjs';
import { modeleParType, typeDuBrief, MODELES_PAR_TYPE, opusEconome } from '../server/delegation.mjs';
import { chargerRoles, choisirModele } from '../server/roles.mjs';
import { ROLES_DIRECTEURS } from '../server/veille-pilote.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i : JSON.stringify(i)); } };

// 1. Genre de travail reconnu (sans appel de modèle).
const CAS = [
  ['Peux-tu remplir le formulaire de la CAF et préparer le courrier de résiliation ?', 'administratif'],
  ['Dans le contrat avec l’école, est-ce que je dois avoir une assurance pour travailler ?', 'administratif'],
  ['Fais la veille des nouveautés de Claude Code de la semaine (changelog, blog).', 'veille'],
  ['Lis la page des tarifs et résume-la en 5 points.', 'veille'],
  ['Extrais toutes les dates du PDF et fais la liste dans un tableau des échéances.', 'extraction'],
  ['Rédige un cahier des charges court pour la page Réglages.', 'conception_simple'],
  ['Corrige le bug du script de déploiement (Traceback dans maj.sh).', null],
  ['Fais un audit complet de l’architecture et propose une migration étape par étape.', null],
  ['Refactorise runner.mjs pour extraire la chaîne des modèles.', null],
  ['salut', null],
];
for (const [t, g] of CAS) check(`genre « ${t.slice(0, 50)}… » → ${g}`, genreTravail(t) === g, String(genreTravail(t)));

// 2. Auto par fournisseur : plafond du genre, planchers respectés.
const familles = { 'gemini-3.8-pro': { niveaux: ['low', 'high', 'xhigh'] }, 'gemini-4-argon': { niveaux: ['low', 'high'] }, 'gemini-3.8-flash': { niveaux: ['low'] } };
const providers = { antigravity: { type: 'agy-cli', status: async () => ({ familles }) }, claude: {} };
const LONG_ADMIN = 'Analyse complète et détaillée de mon dossier administratif : compare les trois devis, vérifie les attestations, les contrats et les factures, puis propose étape par étape les démarches à faire. ' + 'Contexte : micro-entreprise, URSSAF, assurance. '.repeat(10);
const a1 = await choisirAuto('claude:auto', { texte: LONG_ADMIN, providers });
check('Claude Auto : administratif long et « difficile » → Sonnet (plafond du genre), pas Opus', a1.modele === 'sonnet' && a1.genre === 'administratif', a1);
const a2 = await choisirAuto('antigravity:auto', { texte: LONG_ADMIN, providers });
check('Gemini Auto : administratif → Argon (niveau courant), pas Pro', a2.modele === 'gemini-4-argon', a2.modele);
const a3 = await choisirAuto('claude:auto', { texte: 'Extrais et recopie en détail, étape par étape, toutes les lignes des 4 relevés : ' + 'x '.repeat(400), providers });
check('Claude Auto : extraction mécanique → Haiku', a3.modele === 'haiku', a3);
const a4 = await choisirAuto('claude:auto', { texte: LONG_ADMIN, role: 'coordination', providers });
check('Coordination : jamais plafonnée (Opus)', a4.modele === 'opus', a4.modele);
const a5 = await choisirAuto('claude:auto', { texte: 'Extrais les lignes du relevé et fais la liste.', role: 'code', providers });
check('Code + extraction : plancher Sonnet (jamais Haiku)', a5.modele === 'sonnet', a5.modele);
const a6 = await choisirAuto('claude:auto', { texte: 'Fais un audit complet de l’architecture et propose une refactorisation étape par étape avec migration.', providers });
check('Travail lourd : Opus inchangé', a6.modele === 'opus', a6.modele);
check('Plafonds : jamais au-dessus de « courant »', Object.values(PLAFOND_GENRE).every(n => ['simple', 'courant'].includes(n)));

// 3. Chaîne automatique allégée (runner) : Opus en tête seulement quand le travail l'exige.
const C = { type: 'claude-cli', id: 'claude' }, G = { type: 'agy-cli', id: 'antigravity' };
const chaine = () => [{ provider: C, model: 'opus' }, { provider: C, model: 'sonnet' }, { provider: G, model: '' }];
const m = r => r ? r.chain.map(x => x.model || x.provider.id) : null;
let r = allegerChaine(chaine(), { texte: 'Prépare la déclaration URSSAF du trimestre et range la facture.', role: 'chat' });
check('Fil « chat » administratif : Sonnet devant, Opus en secours (sans doublon)', JSON.stringify(m(r)) === JSON.stringify(['sonnet', 'opus', 'antigravity']), m(r));
r = allegerChaine(chaine(), { texte: 'Extrais les montants des 3 factures et fais la liste.', role: 'tache' });
check('Tâche d’extraction : Haiku devant', m(r)?.[0] === 'haiku', m(r));
r = allegerChaine([{ provider: C, model: 'opus' }], { texte: 'Ajoute une option --sec au script de sauvegarde.', role: 'code' });
check('Code non difficile : Sonnet devant (plancher code), Opus en secours', JSON.stringify(m(r)) === JSON.stringify(['sonnet', 'opus']), m(r));
r = allegerChaine([{ provider: C, model: 'opus' }], { texte: 'Conçois et implémente la migration complète de l’architecture de sécurité, étape par étape, avec preuve.', role: 'code' });
check('Code difficile : Opus garde la tête', r === null, m(r));
r = allegerChaine(chaine(), { texte: 'Prépare la déclaration URSSAF du trimestre.', role: 'coordination' });
check('Coordination : chaîne inchangée', r === null);
r = allegerChaine(chaine(), { texte: 'Prépare la déclaration URSSAF du trimestre.', role: 'chat', coordinateur: true });
check('Coordinateur (principal ou pilote) : chaîne inchangée', r === null);
r = allegerChaine([{ provider: G, model: '' }, { provider: C, model: 'opus' }], { texte: 'Range la facture.', role: 'chat' });
check('Chaîne qui ne commence pas par Claude Opus : inchangée', r === null);
r = allegerChaine(chaine(), { texte: 'Explique-moi ce poème en détail.', role: 'chat' });
check('Conversation ordinaire (aucun genre léger) : inchangée', r === null);

// 4. lancer_fil sans modèle : type léger déduit du brief → modèle fixé (jamais Opus).
check('Types légers dans MODELES_PAR_TYPE, sans Opus', ['administratif', 'veille', 'extraction', 'document'].every(t => MODELES_PAR_TYPE[t] && !MODELES_PAR_TYPE[t].some(s => /opus/.test(s))));
check('Brief administratif → type « administratif »', typeDuBrief({ but: 'Ranger la facture EcoleDemo dans Administratif et noter l’échéance', contexte: 'micro-entreprise' }, genreTravail) === 'administratif');
check('Brief de veille → type « veille »', typeDuBrief({ but: 'Veille des nouveautés Antigravity', fini_quand: 'rapport écrit' }, genreTravail) === 'veille');
check('Brief de code → pas de type léger', typeDuBrief({ but: 'Corriger le bug du script de déploiement', contexte: 'maj.sh' }, genreTravail) === null);
const essayer = s => { if (!/^claude:|^antigravity:/.test(s)) throw new Error('absent'); };
check('modeleParType(administratif) → claude:sonnet', modeleParType('administratif', { essayer }) === 'claude:sonnet');
check('modeleParType(extraction) → claude:haiku', modeleParType('extraction', { essayer }) === 'claude:haiku');
check('Sans Claude : modeleParType(veille) → Gemini Auto', modeleParType('veille', { essayer: s => { if (!s.startsWith('antigravity:')) throw new Error('x'); } }) === 'antigravity:auto');
// Opus demandé par un agent (lancer_fil, ouvrir_fil) pour un travail léger → ramené ; jamais pour du code ou de la conception.
check('Opus demandé pour « Démarrage administratif : facture » → Sonnet', opusEconome('claude:opus', 'Démarrage administratif : facture École Démo', genreTravail)?.sel === 'claude:sonnet');
check('Opus demandé pour une extraction → Haiku', opusEconome('claude:opus', 'Extrais les montants des relevés et fais la liste', genreTravail)?.sel === 'claude:haiku');
check('Opus demandé pour du code difficile → gardé', opusEconome('claude:opus', 'Harnais : droits délégués aux fils, refactorisation du garde', genreTravail) === null);
check('Sonnet demandé → inchangé', opusEconome('claude:sonnet', 'Range la facture', genreTravail) === null);
const routes = readFileSync(join(ROOT, 'server', 'routes-agents.mjs'), 'utf8');
check('lancer_fil et ouvrir_fil appliquent opusEconome', (routes.match(/opusEconome\(sel/g) || []).length === 2);
const mcp = readFileSync(join(ROOT, 'server', 'mcp.mjs'), 'utf8');
check('lancer_fil : les types légers sont dans l’énumération du schéma', /'administratif', 'veille', 'extraction', 'document'\]/.test(mcp));

// 5. Rôles : Opus conseillé en premier seulement pour coordonner, concevoir ou déboguer (code difficile).
const { roles } = chargerRoles(ROOT);
// Coordination (principal, pilotes, orchestrateur), conception, débogage et audit de sécurité : travail difficile.
const OPUS_PERMIS = new Set(['jacquard-principal', 'principal-econome', ...ROLES_DIRECTEURS, 'architecte', 'debogueur', 'auditeur']);
for (const d of roles.filter(x => x.modele?.conseille?.length)) {
  const premier = d.modele.conseille[0];
  if (/opus/.test(premier)) check(`Rôle ${d.id} : Opus en premier seulement si coordination ou code difficile`, OPUS_PERMIS.has(d.id), premier);
}
const red = roles.find(x => x.id === 'redacteur');
check('Rédacteur : Sonnet d’abord (Opus en secours), plancher Sonnet gardé', red.modele.conseille[0] === 'claude:sonnet' && red.modele.plancher === 'sonnet');
check('Rédacteur : choisirModele → claude:sonnet', choisirModele(red, { essayer: () => {} }).sel === 'claude:sonnet');
const orch = roles.find(x => x.id === 'orchestrateur');
check('Orchestrateur (coordination) : toujours Opus', choisirModele(orch, { essayer: () => {} }).sel === 'claude:opus');
const codeur = roles.find(x => x.id === 'codeur');
check('Codeur : plancher Sonnet (demande Haiku → Sonnet)', choisirModele(codeur, { demande: 'claude:haiku', essayer: () => {} }).sel === 'claude:sonnet');

// 6. Consigne de la conversation principale : règle du modèle économe.
const consigne = readFileSync(join(ROOT, 'prompts', 'roles', 'jacquard-principal', 'consigne.md'), 'utf8');
check('Consigne du principal : Opus seulement pour coordonner ou du code difficile', /Opus seulement pour coordonner/.test(consigne) && /extraction/.test(consigne));
check('Consigne du principal : bloc système toujours court (< 1500 caractères, test-roles)', consigne.length < 1500 - 150);
check('Rôle jacquard-principal toujours valide', YAML.parse(readFileSync(join(ROOT, 'prompts', 'roles', 'jacquard-principal', 'role.yaml'), 'utf8')).id === 'jacquard-principal' && consigne.length < 4000);

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
