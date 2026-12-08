// Intégration de next en cours ? (point du lot 14, 07/12). Le lot 14 du Pilote (fiche 61fffff5bc6c) a été lancé à 22:03 sur
// next 940a1265, puis next a été refait par l'intégration groupée : le lot a fini en échec une minute plus tard (« la base
// du lot n'est plus dans next »). Le Pilote ne lance donc pas de lot pendant une intégration ; il repasse par la retente
// toutes les 5 min (comme pour une charge lourde).
//
// Deux signes, l'un ou l'autre suffit :
//   1. verrou d'intégration : data/integration-next.lock présent et récent (posé par le fil d'intégration, retiré à la fin ;
//      un verrou plus vieux que verrou_max_h est oublié, pour qu'un verrou laissé par erreur ne bloque pas le Pilote) ;
//   2. next a bougé depuis moins de calme_min minutes : heure du dernier mouvement de la branche (reflog git), ou, sans
//      reflog, changement de commit vu par le Pilote lui-même. Un next qui bouge, c'est une intégration (ou une livraison)
//      en cours : on attend qu'il soit calme. Une heure future (horloge décalée) ne compte pas.
import { execFileSync } from 'node:child_process';
import { existsSync, statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Commit de next et heure (ms) de son dernier mouvement d'après le reflog, ou null. */
export function lireNextGit(root) {
  const g = args => { try { return execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000 }).trim(); } catch { return null; } };
  const sha = g(['rev-parse', '--verify', '--quiet', 'refs/heads/next']);
  if (!sha) return null;
  const r = g(['reflog', 'show', '--date=unix', '-n', '1', '--format=%gd', 'refs/heads/next']) || '';
  const m = /@\{(\d{9,})\}/.exec(r);
  return { sha, t: m ? Number(m[1]) * 1000 : null };
}

export function createIntegrationNext({ root, maintenant = () => Date.now(), verrou = join(root, 'data', 'integration-next.lock'), calme_min = 10, verrou_max_h = 3, lireNext = () => lireNextGit(root) } = {}) {
  let vu = null; // { sha, le } : dernier commit de next vu par le Pilote, et quand il a changé (0 = inconnu)
  function etat() {
    const now = maintenant();
    if (verrou && existsSync(verrou)) {
      let age = Infinity, qui = ''; try { age = now - statSync(verrou).mtimeMs; qui = readFileSync(verrou, 'utf8').replace(/\s+/g, ' ').trim().slice(0, 120); } catch {}
      if (age >= -60e3 && age < verrou_max_h * 3600e3) return { en_cours: true, raison: `intégration de next en cours (verrou d'intégration${qui ? ` : ${qui}` : ''})` };
    }
    let n = null; try { n = lireNext(); } catch {}
    if (!n?.sha) return { en_cours: false };
    if (!vu) vu = { sha: n.sha, le: 0 };
    else if (vu.sha !== n.sha) { if (vu.connu && vu.sha.length >= 7 && n.sha.startsWith(vu.sha)) vu.sha = n.sha; else vu = { sha: n.sha, le: n.t && n.t <= now ? 0 : now }; } // reflog lisible : son heure fait foi
    const bouge = vu.connu && vu.sha === n.sha ? 0 : Math.max(n.t && n.t <= now ? n.t : 0, vu.le);
    const depuis = now - bouge;
    if (bouge && depuis >= 0 && depuis < calme_min * 60e3) return { en_cours: true, raison: `next a bougé il y a ${Math.max(1, Math.round(depuis / 60e3))} min (intégration ou livraison en cours) : un lot lancé maintenant risquerait de perdre sa base ; j'attends ${calme_min} min de calme` };
    return { en_cours: false };
  }
  /** Mouvement de next fait par le Pilote lui-même (sa livraison) : pas un signe d'intégration. */
  function connu(sha) { if (sha) vu = { sha: String(sha).trim(), le: 0, connu: true }; }
  return { etat, connu };
}
