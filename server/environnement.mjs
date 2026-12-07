// Fiche d'environnement d'un projet (axe A13, Windows ↔ Ubuntu) : environnement.yaml à la racine du projet.
// Dit sur quel système le projet tourne (exigé ou préféré), la distribution ROS, la chaîne d'outils, les commandes
// d'installation et de compilation PAR SYSTÈME, les variables. Jacquard s'en sert pour choisir l'exécutant
// (executeurs.mjs) et la montre à l'agent au démarrage d'un fil (contexte.mjs). Lecture seule : Jacquard ne l'écrit pas.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';

const OS = ['windows', 'ubuntu', 'indifferent'];
const CHAMPS = ['os', 'os_prefere', 'ros', 'toolchain', 'capacites', 'installer', 'compiler', 'lancer', 'tester', 'variables', 'notes'];

export function lireEnvironnement(dossier) {
  const f = dossier && join(dossier, 'environnement.yaml');
  if (!f || !existsSync(f)) return null;
  let y; try { y = YAML.parse(readFileSync(f, 'utf8')) || {}; } catch (e) { return { erreur: `environnement.yaml illisible : ${e.message}` }; }
  const erreurs = [];
  for (const k of Object.keys(y)) if (!CHAMPS.includes(k)) erreurs.push(`champ inconnu « ${k} »`);
  const os = y.os || 'indifferent';
  if (!OS.includes(os)) erreurs.push(`os = ${OS.join(' | ')}`);
  if (y.os_prefere && !OS.includes(y.os_prefere)) erreurs.push(`os_prefere = ${OS.join(' | ')}`);
  return {
    os, os_exige: os === 'indifferent' ? null : os, os_prefere: y.os_prefere || (os !== 'indifferent' ? os : null),
    ros: y.ros || null, toolchain: y.toolchain || {}, capacites: Array.isArray(y.capacites) ? y.capacites.map(String) : [],
    installer: y.installer || {}, compiler: y.compiler || {}, lancer: y.lancer || {}, tester: y.tester || {}, variables: y.variables || {}, notes: y.notes || '',
    erreurs,
  };
}

// Résumé court pour l'agent (début de fil) : quel système, quelles commandes sur le système où il est.
export function resumeEnvironnement(env, osCourant = process.platform === 'win32' ? 'windows' : 'ubuntu') {
  if (!env) return '';
  if (env.erreur) return `# Environnement du projet\n${env.erreur}`;
  const cmd = (o, nom) => o?.[osCourant] ? `- ${nom} (${osCourant}) : \`${[].concat(o[osCourant]).join(' && ')}\`` : null;
  const l = [
    `# Environnement du projet (environnement.yaml)`,
    `- Système : ${env.os_exige ? `${env.os_exige} EXIGÉ` : 'indifférent'}${env.os_prefere && !env.os_exige ? ` (préféré : ${env.os_prefere})` : ''} ; ici : ${osCourant}${env.os_exige && env.os_exige !== osCourant ? ' → ce projet doit tourner sur l\'autre système : passe par executer_code (Jacquard choisit l\'exécutant) ou demande à l’utilisateur de basculer' : ''}`,
    env.ros ? `- ROS : ${typeof env.ros === 'object' ? Object.entries(env.ros).map(([k, v]) => `${k} ${v}`).join(', ') : env.ros}` : null,
    Object.keys(env.toolchain).length ? `- Outils : ${Object.entries(env.toolchain).map(([k, v]) => `${k} ${v}`).join(', ')}` : null,
    env.capacites.length ? `- Capacités nécessaires : ${env.capacites.join(', ')}` : null,
    cmd(env.installer, 'installer'), cmd(env.compiler, 'compiler'), cmd(env.tester, 'tester'), cmd(env.lancer, 'lancer'),
    env.erreurs?.length ? `- À corriger dans environnement.yaml : ${env.erreurs.join(' ; ')}` : null,
  ];
  return l.filter(Boolean).join('\n');
}
