// Environnement propre pour les tests lancés DEPUIS UN AGENT (essai réel des capacités d'Évolution, 30/11) : l'agent hérite
// des réglages de SON garde (JACQUARD_DIRS, JACQUARD_READ_DIRS, JACQUARD_RESEAU, JACQUARD_FIL…) et les tests qui lancent le garde
// ou un serveur d'essai les lui transmettaient : test-securite (5 échecs) et test-actions-exterieures (7 échecs) rougissaient
// à tort dans un chantier. Importé EN PREMIER par ces tests ; sans effet hors d'un agent (variables absentes).
export const VARIABLES_AGENT = /^(JACQUARD_(DIRS|READ_DIRS|READ_DENY|ASK_DIRS|MCP_OK|RULES|LOG|FIL|PROJET|PROJET_DIR|RESEAU|PROTEGE_EXTRA|SHELL|SNAP|CENTRAL|VERSIONS|MODE|PERMISSIONS|ASKLOG|ALLOW|LECTURE_PRIVEE|CHANTIER|CHANTIER_BRANCHE|TMP_DIR|URL|TOKEN|PROJECT|THREAD|INCOGNITO|ROLE|ROLE_OUTILS|ROLE_RETIRES|DROITS_OUTILS|BAC_URL|BAC_JETON|DOMAINES)|MCP_TOOL_TIMEOUT)$/;
export function nettoyerEnvAgent(env = process.env) {
  const retirees = Object.keys(env).filter(k => VARIABLES_AGENT.test(k));
  for (const k of retirees) delete env[k];
  return retirees;
}
nettoyerEnvAgent();
