// Lot 4 de l'audit tokens (08/12/2026) :
//   A. un Pilote (fil « coordinateur » d'un projet) garde son moteur choisi (Opus par défaut) : ni routage Auto par
//      difficulté, ni routage léger (Haiku / Sonnet), ni plancher oublié chez Antigravity. Le 08/12, le Pilote Astrolab
//      passait sur Haiku (« type vérification simple ») et sur Gemini Carbon (« demande courant ») parce que choisirAuto
//      recevait le type du TOUR (chat) et non celui du fil. Les sous-fils de lecture et de tri restent allégés ;
//   B. le classement des tâches et des consignes d'agent ne compte plus leur gabarit (fin de tâche « rapport de preuve »,
//      méthode d'un chantier Évolution, « ## Compte rendu », chemins de fichiers, format long et numéroté). Une consigne
//      d'agent ne descend jamais en « simple » ; une vraie tâche difficile reste « difficile » ; les messages de l’utilisateur
//      sont classés exactement comme avant.
// Pur, sans base, sans moteur, sans réseau.   node --no-warnings scripts/test-tokens-lot4.mjs
import { classerDifficulte, partieUtile, choisirAuto, allegerChaine, estPilote, estBrief, rolePlancher } from '../server/difficulte.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i.slice(0, 600) : JSON.stringify(i).slice(0, 600)); } };

// ------------------------------------------------------------------ A. Pilote : moteur gardé
const pilote = { id: 'p1', kind: 'coordinateur', project_id: 'jeu' }, projetJeu = { id: 'jeu', parent_id: 'jacquard' };
const principal = { id: 'c1', kind: 'coordinateur', project_id: 'jacquard' }, racine = { id: 'jacquard', parent_id: null };
const fil = { id: 'f1', kind: 'fil', project_id: 'jeu' };
check('estPilote : fil coordinateur d\'un projet', estPilote(pilote, projetJeu) === true);
check('estPilote : conversation principale (racine) → non', estPilote(principal, racine) === false);
check('estPilote : sous-fil → non', estPilote(fil, projetJeu) === false);
check('rolePlancher : coordinateur reconnu même si le tour est « chat »', rolePlancher({ role: 'chat', kind: 'chat', coordinateur: true }) === 'coordination');
check('rolePlancher : sous-fil chat → aucun plancher', rolePlancher({ role: 'chat', kind: 'chat' }) === null);

const optsPilote = { kind: 'chat', role: 'chat', coordinateur: true, pilote: true };
for (const [nom, texte] of [
  ['« ok continue »', 'ok continue'],
  ['« vérifie que le lot 75 compile » (type vérification simple)', 'vérifie que le lot 75 compile'],
  ['« résume-moi les audits »', 'Tu peux me résumer ici les audits qui ont été faits ?'],
  ['relais de sous-fil', '✓ Le fil « Relire le diff du lot 76 » (projet Jeu) a répondu — [ouvrir le fil](#/p/jeu/t/x) :\nRien de bloquant.'],
]) {
  const a = await choisirAuto('claude:auto', { texte, ...optsPilote });
  check(`Pilote en Auto Claude, ${nom} → Opus`, a.modele === 'opus', a);
}
{ // Avant le correctif : sans le drapeau coordinateur, le même tour descendait (preuve que le test passe par le code changé).
  const a = await choisirAuto('claude:auto', { texte: 'vérifie que le lot 75 compile', kind: 'chat', role: 'chat' });
  check('témoin : sous-fil « vérifie… » → modèle léger (inchangé)', a.modele !== 'opus', a);
}
// Antigravity : familles comme le 07/12 (pas d'Argon) ; un Pilote « courant » ne prend plus la famille moyenne.
const agy = { type: 'agy-cli', status: async () => ({ familles: { 'gemini-4-neon': { niveaux: ['low', 'high', 'xhigh'] }, 'gemini-4-carbon': { niveaux: ['low', 'medium'] }, 'gemini-4-hydrogen-flash': { niveaux: ['low'] } } }) };
{
  const a = await choisirAuto('antigravity:auto', { texte: 'Pourquoi tu continues pas ? Tu veux attendre quelque chose ?', ...optsPilote, providers: { antigravity: agy } });
  check('Pilote en Auto Antigravity, demande « courant » → famille la plus forte (plancher coordination)', a.modele === 'gemini-4-neon', a);
  const b = await choisirAuto('antigravity:auto', { texte: 'continue', ...optsPilote, providers: { antigravity: agy } });
  check('Pilote en Auto Antigravity, « continue » → pas Hydrogen/Flash', b.modele === 'gemini-4-neon', b);
  const c = await choisirAuto('antigravity:auto', { texte: 'continue', kind: 'chat', role: 'chat', providers: { antigravity: agy } });
  check('témoin : sous-fil « continue » → famille légère (inchangé)', c.modele === 'gemini-4-hydrogen-flash', c);
}
// Chaîne automatique allégée (#54 / 03/12) : plus jamais pour un Pilote ; inchangée ailleurs.
const opus = { provider: { id: 'claude', type: 'claude-cli' }, model: 'opus' }, sonnet = { provider: { id: 'claude', type: 'claude-cli' }, model: 'sonnet' };
check('allegerChaine : Pilote + « vérifie que le lot compile » → chaîne gardée (Opus)', allegerChaine([opus, sonnet], { texte: 'vérifie que le lot 75 compile', role: 'chat', coordinateur: true, pilote: true }) === null);
check('allegerChaine : Pilote + « lis ce fichier » → chaîne gardée', allegerChaine([opus, sonnet], { texte: 'lis le fichier donnees/vision.md', role: 'chat', coordinateur: true, pilote: true }) === null);
{
  const al = allegerChaine([opus, sonnet], { texte: 'vérifie que le lot 75 compile', role: 'chat' });
  check('allegerChaine : sous-fil de vérification → toujours allégé (lecture/tri restent légers)', !!al && al.vers !== 'opus', al);
}
{
  const a = await choisirAuto('claude:auto', { texte: 'Fais l\'audit complet de l\'architecture et propose une stratégie de migration', ...optsPilote });
  check('Pilote, vraie décision → Opus', a.modele === 'opus', a);
}

// ------------------------------------------------------------------ B. Classement des tâches et consignes d'agent
const QUEUE = "Travaille jusqu'à ce que TOUT soit fait. Ne dis pas que c'est fini s'il reste quelque chose. Termine par un **rapport de preuve** : ce que tu as fait, les fichiers créés ou modifiés, et comment vérifier.";
const METHODE = `Ton dossier de travail : ton chantier git /app/data/chantiers/abcd1234 (branche chantier/<fil>, partie de next). Méthode :
1. REPRODUIS : un test (scripts/test-*.mjs) ou un scénario qui montre le défaut.
2. CORRIGE hors noyau (jamais server/garde.mjs, config/regles.yaml). Si ton changement ASSOUPLIT LE GARDE, écris-le en tête de ton bilan.
3. TESTE : ajoute un test ; il doit ÉCHOUER sans ton correctif. Prouve-le avec « node scripts/tester-avant-correctif.mjs ».
4. NE LIVRE PAS : Jacquard vérifie lui-même ton chantier (relecture par l'Auditeur), puis le livre dans next.
5. Ne demande jamais à l’utilisateur de lancer une commande que le NAS peut faire.
6. Termine par un bilan court : reproduit ? corrigé (commit) ? test ? proposition noyau ?
7. Fin de tour : ne finis jamais un tour sur une question « A ou B ? » quand une des options est faisable sans l’utilisateur.`;
const tacheEvo = (constat, piste) => `# Tâche #12 : Évolution : Titre du fil coupé (spécialiste : codeur)\n\nChantier Évolution automatique (Pilote Évolution, même méthode que Claude Code). Fiche 0a1b2c3d4e5f [genant] : « Titre du fil coupé » (1×).\nFiche complète (lis-la d'abord) : donnees/evolution/0a1b2c3d4e5f.json — sources, exemples, piste. Index : donnees/evolution/INDEX.md.\nConstat : ${constat}\nPiste : ${piste}\n${METHODE}\n\n${QUEUE}`;
{
  const t = tacheEvo('Dans la barre du haut, le nom du fil est tronqué à 20 caractères.', 'Afficher le nom entier sur deux lignes.');
  const c = classerDifficulte({ texte: t, kind: 'tache', role: 'tache', tache: true });
  check('tâche Évolution simple (titre tronqué) → courant, plus difficile', c.niveau === 'courant', c);
  check('… gabarit retiré : ni « preuve », ni « auditeur », ni « liste de points »', !c.raisons.some(r => /preuve|auditeur|liste de points|très long/.test(r)), c.raisons);
  const u = partieUtile(t);
  check('partieUtile : fin de tâche et méthode Évolution retirées', !/rapport de preuve|REPRODUIS|Fin de tour/.test(u) && /Constat : Dans la barre/.test(u), u);
}
{
  const t = tacheEvo('Les sessions Codex relisent tout leur historique ; la reprise bornée ne s\'applique pas.', "Concevoir une stratégie de reprise et migrer l'architecture des sessions, avec une analyse détaillée des cas limites.");
  const c = classerDifficulte({ texte: t, kind: 'tache', role: 'tache', tache: true });
  check('vraie tâche difficile (stratégie, architecture, migration) → difficile', c.niveau === 'difficile', c);
}
{
  const t = `# Tâche #7 : Comparer deux offres (spécialiste : chercheur)\n\nCompare les avantages et inconvénients des deux contrats et démontre lequel coûte le moins sur 3 ans.\n\n${QUEUE}`;
  check('tâche de raisonnement (comparaison, démonstration) → difficile', classerDifficulte({ texte: t, kind: 'tache', role: 'tache', tache: true }).niveau === 'difficile');
}
{
  const t = `# Tâche #8 : Relever (spécialiste : resume)\n\nok\n\n${QUEUE}`;
  check('tâche très courte → jamais « simple » (consigne d\'agent)', classerDifficulte({ texte: t, kind: 'tache', role: 'tache', tache: true }).niveau !== 'simple');
}
{
  const brief = `## But\nRelire donnees/lots/76B/contrat.md : chaque critère est-il observable sur une capture ?\n\n## Contexte\nVoir \`architecture/ARCHITECTURE.md\` et donnees/cameras.yaml (lignes 161-232).\n\n## Fini quand\nrelecture-juge.md existe.\n\n## Compte rendu\nTermine par un compte rendu court : le résultat d'abord, puis le livrable, puis ce qui reste. Le détail va dans le livrable (preuve, audit, architecture).`;
  const c = classerDifficulte({ texte: brief });
  check('brief « ## But » : chemins et « ## Compte rendu » non comptés → courant', c.niveau === 'courant', c);
  check('estBrief reconnaît « ## But », « # Ton rôle », « # Tâche », « 📨 »', ['## But\nx', '# Ton rôle : Codeur\nx', '# Tâche #3 : x', '📨 Message du fil « P » : x'].every(estBrief));
  const b2 = `## But\nPasse en revue les deux options.\n\n## Compte rendu\nok`;
  check('brief court → jamais « simple »', classerDifficulte({ texte: b2 }).niveau !== 'simple');
}
{
  const s = "Seconde passe (relecture croisée du lot 18, fiche 6c857f40380f) : les relecteurs demandent des corrections.\nRemarques fusionnées :\n- [isolée, codex:gpt : VÉRIFIE-LA dans le code avant de corriger ; si elle est fausse, dis pourquoi dans ton bilan] [server/x.mjs] Le titre est coupé.\nCorrige ce qui est fondé dans ton chantier, relance « node scripts/tests-cibles.mjs », commite. NE LIVRE PAS.\nFin de tour : ne finis jamais un tour sur une question « A ou B ? » quand une des options est faisable sans l’utilisateur.";
  const c = classerDifficulte({ texte: `# Tâche #20 : Évolution (seconde passe) : Titre (spécialiste : codeur)\n\n${s}\n\n${QUEUE}`, kind: 'tache', role: 'tache', tache: true });
  check('seconde passe sans fond difficile → courant', c.niveau === 'courant', c);
}
// Messages de l’utilisateur : mêmes règles qu'avant (aucun gabarit d'agent).
for (const [texte, attendu] of [
  ['ok continue', 'simple'],
  ['merci', 'simple'],
  ['Tu peux me résumer ici les audits qui ont été faits ?', 'courant'],
  ["Fais un audit complet de l'architecture et compare les avantages et inconvénients des deux options, étape par étape.", 'difficile'],
  ['Corrige le bug du fichier server/runner.mjs et écris un test', 'courant'],
]) {
  const c = classerDifficulte({ texte });
  check(`message de l’utilisateur « ${texte.slice(0, 40)} » → ${attendu} (inchangé)`, c.niveau === attendu && !estBrief(texte), c);
}
{ // Une tâche de l’utilisateur n'est pas un « modèle fixe » : le routage léger reste possible pour elle.
  const c = classerDifficulte({ texte: `# Tâche #9 : Trier mes mails\n\ntrie mes mails de la semaine\n\n${QUEUE}`, kind: 'tache', tache: true });
  check('tâche : pas marquée modele_fixe (routage léger des tâches de l’utilisateur inchangé)', !c.modele_fixe, c);
}

console.log(`\ntest-tokens-lot4 : ${ok}/${ok + ko}`);
process.exit(ko ? 1 : 0);
