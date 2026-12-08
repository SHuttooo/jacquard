// Outils des agents du module « Skills et rôles » (07/12, server/skills-module.mjs) : chercher_skill (tous les moteurs :
// Claude, Gemini, Codex, Qwen local) et proposer_skill (même outil que proposer_competence, nom plus parlant).
// Proposés dès que le garde les connaît (liste OUTILS_JACQUARD de server/garde.mjs, noyau : commit « noyau: » du chantier
// feat/module-skills) ; avant, le garde refuserait l'appel : inutile de les montrer.
import { gardeConnait } from './mcp-evolution.mjs';

export const NOMS_OUTILS_SKILLS = ['chercher_skill', 'proposer_skill', 'noter_skill'];
/** chercher_skill : partout où l'on peut déjà lire une skill ; proposer_skill : là où proposer_competence est permis. */
export function ajouterOutilsSkills(OUTILS_PAR_ROLE, { source = null } = {}) {
  for (const k of Object.keys(OUTILS_PAR_ROLE)) {
    const l = OUTILS_PAR_ROLE[k]; if (!l) continue;
    if (l.includes('lire_skill') && !l.includes('chercher_skill') && gardeConnait('chercher_skill', source)) l.push('chercher_skill');
    // noter_skill (avis des agents, 07/12) : partout où l'on peut lire une skill.
    if (l.includes('lire_skill') && !l.includes('noter_skill') && gardeConnait('noter_skill', source)) l.push('noter_skill');
    if (l.includes('proposer_competence') && !l.includes('proposer_skill') && gardeConnait('proposer_skill', source)) l.push('proposer_skill');
  }
  return OUTILS_PAR_ROLE;
}

export function outilsSkills(call, { source = null } = {}) {
  const out = [];
  if (gardeConnait('chercher_skill', source)) out.push({
    name: 'chercher_skill',
    description: "Avant une tâche non triviale : trouve la meilleure méthode (skill) de Jacquard pour ce que tu vas faire, ou le meilleur rôle pour lancer un fil (type: 'role'). Seules les skills et rôles ACTIFS reviennent, classés par compétence demandée, puis pertinence, puis note de l’utilisateur (5 au plus). Ensuite : lire_skill(nom) (ou l'outil Skill) et suis-la ; un rôle se donne à lancer_fil({ role }). Rien ne correspond : le besoin est noté pour la veille de la semaine, travaille avec ta méthode habituelle. Lecture seule.",
    inputSchema: { type: 'object', properties: {
      q: { type: 'string', description: 'ce que tu veux faire, en quelques mots (ex. « comparer des prix », « rapport de TP »)' },
      competence: { type: 'string', description: 'compétence cherchée, minuscules-et-tirets sans accents (ex. recherche-web, comparatif-prix, unreal-cpp)' },
      type: { type: 'string', enum: ['skill', 'role'], description: 'skill (défaut) ou role (meilleur rôle actif pour lancer_fil)' },
      limite: { type: 'number', description: '1 à 10 (5 par défaut)' },
    } },
    run: a => call('chercher_skill', a),
  });
  if (gardeConnait('proposer_skill', source)) out.push({
    name: 'proposer_skill',
    description: "Même outil que proposer_competence : enregistre un savoir-faire réutilisable comme skill (procédure qui se répète, consigne que l’utilisateur redonne, piège à éviter), après contrôles automatiques du serveur. nom : minuscules-et-tirets ; description : QUAND l'utiliser ; corps : la méthode en étapes concrètes.",
    inputSchema: { type: 'object', properties: { nom: { type: 'string' }, description: { type: 'string' }, corps: { type: 'string' }, portee: { type: 'string', description: 'jacquard ou projet:<id> ; par défaut le projet courant' }, constat: { type: 'string', description: 'ce qui clochait ou se répétait, en une phrase' } }, required: ['nom', 'description', 'corps'] },
    run: a => call('proposer_skill', a),
  });
  if (gardeConnait('noter_skill', source)) out.push({
    name: 'noter_skill',
    description: "Ton avis sur les skills et rôles que CE fil a utilisés : une note de 1 à 5 et un retour court (200 caractères au plus : ce qui a aidé ou manqué). Plusieurs en un seul appel, seulement quand on te le demande (fin de longue session). Un avis par fil et par élément : le dernier remplace l'ancien.",
    inputSchema: { type: 'object', properties: { avis: { type: 'array', items: { type: 'object', properties: {
      nom: { type: 'string' }, type: { type: 'string', enum: ['skill', 'role'] }, note: { type: 'number', description: '1 à 5' }, retour: { type: 'string', description: '200 caractères au plus' } }, required: ['nom', 'note'] } } }, required: ['avis'] },
    run: a => call('noter_skill', a),
  });
  return out;
}
