// Traduction de chemins (axe A13, Windows ↔ Ubuntu ↔ NAS) : UNE seule fonction pour tout Jacquard.
//   racine logique  {racine:Suivi}/journal/2026-11.md
//   Windows         \\nas\donnees\Suivi\journal\2026-11.md
//   Ubuntu / NAS    /mnt/nas/Suivi/journal/2026-11.md
// Les profils (config/machines/<nom>.yaml) disent où est chaque racine ; ce module ne connaît aucun chemin en dur.
// Espaces, accents et séparateurs mélangés sont gardés tels quels (seuls les séparateurs changent).
import { lireProfil, tableRacines, versLogique, versPhysique } from './portabilite.mjs';

const cache = new Map();
function table(root, machine, vars = {}) {
  const k = `${machine}|${JSON.stringify(vars)}`;
  if (!cache.has(k)) { const p = lireProfil(root, machine, vars); cache.set(k, { p, t: tableRacines(p, { existe: () => false }) }); }
  return cache.get(k);
}

// Chemin d'une machine → racine logique (null si hors des racines du profil).
export function enLogique(root, chemin, machine, vars) { const { p, t } = table(root, machine, vars); return versLogique(chemin, t, p.windows); }
// Racine logique → chemin sur une machine.
export function enPhysique(root, logique, machine, vars) { return versPhysique(logique, table(root, machine, vars).t); }
// Chemin de la machine A → même endroit sur la machine B (null si A ne le connaît pas).
export function traduireChemin(root, chemin, de, vers, vars = {}) {
  const l = enLogique(root, chemin, de, vars);
  return l ? enPhysique(root, l, vers, vars) : null;
}
// Profil de la machine (os, shell, outils, machine physique) : sert au choix d'exécutant.
export const profilMachine = (root, machine, vars) => table(root, machine, vars).p;
