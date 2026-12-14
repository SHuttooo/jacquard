// Retrait sûr d'un chantier (worktree git) qui contient des liens, comme node_modules → node_modules du dépôt.
// Git pour Windows (2.44, vérifié le 14/12) traverse une jonction pendant « git worktree remove --force » et VIDE sa
// cible : le 13/12 à 20h42, le retrait d'un worktree temporaire a vidé C:\Users\Camille\Jacquard\code\node_modules ;
// l'appli de bureau ne pouvait plus lire les réglages de la dictée, whisper ne démarrait plus et la dictée restait
// bloquée sur « transcription… ». Règle : on défait d'abord les liens (le lien seul, jamais sa cible) ; si un lien
// résiste, on laisse le dossier en place plutôt que de risquer un effacement qui le traverserait.
// Utilisable aussi à la main : node server/retrait-chantier.mjs <dépôt> <dossier du chantier>
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, rmSync, unlinkSync, rmdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const estLien = p => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };
function retirerLien(p) {
  try { unlinkSync(p); } catch { try { rmdirSync(p); } catch {} } // jonction Windows : unlink, sinon rmdir (le lien seul)
  return !estLien(p) && !existsSync(p);
}

/** Liens directement dans le dossier du chantier (node_modules → dépôt, en pratique). */
export function liensDe(dir) {
  let noms = [];
  try { noms = readdirSync(dir); } catch { return []; }
  return noms.map(n => join(dir, n)).filter(estLien);
}

/** Défait les liens du chantier. Rend la liste de ceux qui résistent (vide = rien ne pointe plus hors du chantier). */
export function defaireLiens(dir) {
  return liensDe(dir).filter(p => !retirerLien(p));
}

/**
 * Retire le chantier `dir` du dépôt `depot` sans jamais toucher la cible de ses liens.
 * git : fonction (args) → sortie ou null en cas d'échec (par défaut : git -C depot).
 * Rend { ok, reste } : reste = liens qui ont résisté (le dossier est alors laissé tel quel).
 */
export function retirerChantier({ depot, dir, git = null }) {
  if (!existsSync(dir)) return { ok: true, reste: [] };
  const reste = defaireLiens(dir);
  if (reste.length) return { ok: false, reste };
  const g = git || (args => { try { return execFileSync('git', ['-C', depot, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); } catch { return null; } });
  g(['worktree', 'remove', '--force', dir]);
  // Node ne traverse pas les liens en effaçant ; il n'en reste de toute façon plus aucun ici.
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  return { ok: !existsSync(dir), reste: [] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [depot, dir] = process.argv.slice(2);
  if (!depot || !dir) { console.error('usage : node server/retrait-chantier.mjs <dépôt> <dossier du chantier>'); process.exit(2); }
  const r = retirerChantier({ depot: resolve(depot), dir: resolve(dir) });
  console.log(r.ok ? `chantier retiré : ${dir}` : `chantier laissé en place (lien qui résiste : ${r.reste.join(', ')})`);
  process.exit(r.ok ? 0 : 1);
}
