// Outil d'agent « deuxieme_avis » (03/12, server/relecture-croisee.mjs) : Jacquard Évolution (pilote et codeurs du projet
// jacquard-next) demande l'avis de Codex et/ou Gemini sur un plan ou une analyse AVANT un gros chantier. Les moteurs sont
// appelés par le serveur, en parallèle et en lecture seule (aucun outil, dossier vide) ; réponse = avis de chaque moteur
// avec son modèle exact + synthèse fusionnée. Réservé aux gros chantiers (seuil : sinon refusé avec la raison).
// Comme signaler_a_evolution : montré aux agents seulement si le garde le connaît (OUTILS_JACQUARD de server/garde.mjs, noyau).
import { gardeConnait } from './mcp-evolution.mjs';

export const NOMS_OUTILS_DEUXIEME_AVIS = ['deuxieme_avis'];
/** Rôles MCP qui reçoivent l'outil (le serveur le refuse hors du projet jacquard-next). */
export const ROLES_DEUXIEME_AVIS = ['pilote', 'pilote_code', 'code'];

export function outilsDeuxiemeAvis(call, callLong, { source = null } = {}) {
  if (!gardeConnait('deuxieme_avis', source)) return [];
  return [{
    name: 'deuxieme_avis',
    description: "Jacquard Évolution seulement (projet jacquard-next) : avant un GROS chantier (≥ 300 lignes estimées, ≥ 5 fichiers, ou garde / sécurité / noyau / accords / déploiement), demande l'avis de Codex et/ou Gemini sur ton plan ou ton analyse. Ils répondent en parallèle, en lecture seule ; tu reçois l'avis de chacun (modèle exact) et une synthèse fusionnée : un point « a_verifier » (un seul moteur) se vérifie dans le code avant d'être suivi. Compte dans la part de quota d'Évolution (un seul moteur si elle est dépassée).",
    inputSchema: { type: 'object', properties: {
      sujet: { type: 'string', description: 'le chantier, en une phrase' },
      texte: { type: 'string', description: 'le plan ou l’analyse à relire (contexte utile compris : les moteurs ne voient rien d’autre)' },
      moteurs: { type: 'array', items: { type: 'string', enum: ['codex', 'gemini', 'claude', 'qwen'] }, description: 'défaut : codex et gemini ; jamais ton propre moteur (écarté)' },
      ampleur: { type: 'object', properties: { lignes_estimees: { type: 'number' }, fichiers: { type: 'number' } }, description: 'taille estimée du chantier (seuil du deuxième avis)' },
    }, required: ['sujet', 'texte'] },
    run: a => callLong('deuxieme_avis', a),
  }];
}
