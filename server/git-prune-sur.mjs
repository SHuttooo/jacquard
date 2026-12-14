// « git worktree prune » sans risque (incident du 13/12) : lancé là où les worktrees ne sont pas visibles (conteneur sans
// /app/data, disque non monté), prune efface les dossiers d'administration de TOUS les chantiers d'un coup. On regarde
// d'abord ce qu'il ferait (--dry-run -v) et on refuse au-delà de quelques entrées : un nettoyage normal n'en retire qu'une
// ou deux (le worktree qu'on vient d'enlever).

import { spawnSync } from 'node:child_process';

export const PRUNE_MAX = 3;

/** Nombre d'entrées que prune retirerait, d'après la sortie de « git worktree prune --dry-run -v ». */
export function entreesPrune(sortie) {
  return String(sortie || '').split('\n').filter(l => /^Removing worktrees\//.test(l.trim())).length;
}

/** Lance git dans cwd et rend stdout + stderr (prune -v écrit sur stderr) ; lève si le code n'est pas 0. */
function gitSortie(args, { cwd, env } = {}) {
  const r = spawnSync('git', args, { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
  if (r.error || r.status !== 0) throw new Error(String(r.error?.message || r.stderr || 'git en échec').trim());
  return `${r.stdout || ''}${r.stderr || ''}`;
}

/**
 * Prune du dépôt de cwd, seulement si l'aperçu retire au plus max entrées. Rend { ok, retirees, refus? }.
 * git : pour les tests, fonction (args) → sortie combinée.
 */
export function pruneSur({ cwd, env, max = PRUNE_MAX, journal = () => {}, git = args => gitSortie(args, { cwd, env }) } = {}) {
  let apercu;
  try { apercu = git(['worktree', 'prune', '--dry-run', '-v']); } catch (e) { return { ok: false, retirees: 0, refus: 'aperçu impossible : ' + String(e?.message || e).slice(0, 120) }; }
  const n = entreesPrune(apercu);
  if (n === 0) return { ok: true, retirees: 0 };
  if (n > max) {
    const refus = `git worktree prune refusé : il retirerait ${n} worktrees (plus de ${max}) ; les chantiers ne sont sans doute pas visibles ici (dossier data non monté ?)`;
    journal(refus);
    return { ok: false, retirees: 0, refus };
  }
  try { git(['worktree', 'prune']); return { ok: true, retirees: n }; } catch (e) { return { ok: false, retirees: 0, refus: String(e?.message || e).slice(0, 160) }; }
}
