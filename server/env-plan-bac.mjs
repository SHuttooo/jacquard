/**
 * Plan du bac des commandes (JACQUARD_BAC_BASH) passé aux serveurs MCP de Jacquard (10/12).
 * Sous Linux, UNE variable d'environnement est bornée à 128 Kio (MAX_ARG_STRLEN) : au-delà, le lancement échoue en E2BIG.
 * Le plan grossit avec chaque entrée de /tmp et de /tmp/jacquard (un masque par entrée) ; le 10/12 vers 9 h 10 il a passé
 * 131 072 octets : le relais MCP de Codex ne pouvait plus lancer server/mcp.mjs (E2BIG avalé), et Codex démarrait sans
 * AUCUN outil de Jacquard (« OUTIL_ABSENT » du Pilote). Au-delà du seuil, le plan passe par un fichier PROPRE AU TOUR :
 * dossier 0700 créé par le serveur dans le /tmp de l'hôte (hors de toute zone d'écriture d'un agent : les bacs voient /tmp
 * en lecture seule ou masqué, et leur TMPDIR est ailleurs), fichier en lecture seule (0400), effacé à la fin du tour.
 */
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export const SEUIL_ENV_BAC = 96 * 1024;
export const PREFIXE_PLAN_BAC = 'jacquard-plan-bac-';

/**
 * Environnement d'un serveur MCP sans plan géant : si JACQUARD_BAC_BASH dépasse le seuil, il est remplacé par
 * JACQUARD_BAC_BASH_FICHIER (fichier 0400 du tour). Rend { env, fichier, fermer } ; fermer() efface le fichier du tour.
 */
export function envAvecPlanBac(env = {}, { base = tmpdir(), seuil = SEUIL_ENV_BAC } = {}) {
  const json = env?.JACQUARD_BAC_BASH;
  if (!json || Buffer.byteLength(String(json)) <= seuil) return { env, fichier: null, fermer() {} };
  nettoyerPlans(base);
  const d = mkdtempSync(join(base, PREFIXE_PLAN_BAC)); chmodSync(d, 0o700);
  const fichier = join(d, 'plan.json');
  writeFileSync(fichier, String(json), { mode: 0o400, flag: 'wx' });
  const { JACQUARD_BAC_BASH, ...reste } = env;
  return { env: { ...reste, JACQUARD_BAC_BASH_FICHIER: fichier }, fichier, fermer() { try { rmSync(d, { recursive: true, force: true }); } catch {} } };
}

/** Filet : dossiers de plan de plus d'un jour (tour tué sans fin propre) effacés. */
export function nettoyerPlans(base = tmpdir(), ageMs = 864e5) {
  const now = Date.now();
  let noms = []; try { noms = readdirSync(base).filter(n => n.startsWith(PREFIXE_PLAN_BAC)); } catch { return; }
  for (const n of noms) { const p = join(base, n); try { if (now - statSync(p).mtimeMs > ageMs) rmSync(p, { recursive: true, force: true }); } catch {} }
}

/** Plan du bac lu par un serveur MCP : la variable, sinon le fichier du tour ; null si aucun ou illisible. */
export function lirePlanBac(env = process.env) {
  try {
    if (env.JACQUARD_BAC_BASH) return JSON.parse(env.JACQUARD_BAC_BASH);
    if (env.JACQUARD_BAC_BASH_FICHIER) return JSON.parse(readFileSync(env.JACQUARD_BAC_BASH_FICHIER, 'utf8'));
  } catch {}
  return null;
}
