// Corbeille d'executer_code : avant chaque commande du bac à sable, copie de sécurité des fichiers du projet ; après,
// on ne garde que ce que la commande a supprimé ou modifié (le reste de la copie est retiré). Ainsi une suppression,
// même faite par un script (rmtree, rmSync…) ou une troncature (« : > notes.md »), reste récupérable dans
// data/corbeille/executer/<projet>-<date>/. Les dossiers lourds et reconstructibles (node_modules, .venv…) sont exclus.
import { readdirSync, lstatSync, mkdirSync, copyFileSync, linkSync, rmSync, existsSync, rmdirSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';

const EXCLUS = new Set(['node_modules', '.venv', 'venv', '__pycache__', '.cache', '.pytest_cache', '.next', '.turbo']);
const MAX_FICHIERS = 20000, MAX_OCTETS = 300 * 1024 * 1024, GROS = 5 * 1024 * 1024;

export function createCorbeille({ dataDir }) {
  const racine = join(dataDir, 'corbeille', 'executer');

  function avant(dir, projet) {
    const dest = join(racine, `${String(projet).replace(/[^\w-]/g, '_')}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    const fichiers = new Map(); let octets = 0, incomplet = false;
    const parcourir = d => {
      let entrees = []; try { entrees = readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of entrees) {
        if (incomplet) return;
        const p = join(d, e.name);
        if (e.isDirectory()) { if (!EXCLUS.has(e.name)) parcourir(p); continue; }
        if (!e.isFile()) continue;
        let st; try { st = lstatSync(p); } catch { continue; }
        if (fichiers.size >= MAX_FICHIERS || octets + Math.min(st.size, GROS) > MAX_OCTETS) { incomplet = true; return; }
        const rel = relative(dir, p), cible = join(dest, rel);
        try {
          mkdirSync(dirname(cible), { recursive: true });
          // Gros fichier : lien dur (protège d'une suppression, pas d'une réécriture) ; sinon vraie copie.
          if (st.size > GROS) { try { linkSync(p, cible); } catch { copyFileSync(p, cible); octets += st.size; } }
          else { copyFileSync(p, cible); octets += st.size; }
          fichiers.set(rel, { taille: st.size, mtime: st.mtimeMs });
        } catch {}
      }
    };
    parcourir(dir);
    return { dir, dest, fichiers, incomplet };
  }

  // Après la commande : ce qui a disparu ou changé reste dans la corbeille, le reste de la copie est retiré.
  function apres(snap) {
    const touches = [];
    for (const [rel, v] of snap.fichiers) {
      let st = null; try { st = lstatSync(join(snap.dir, rel)); } catch {}
      if (!st) touches.push({ fichier: rel.replace(/\\/g, '/'), etat: 'supprimé' });
      else if (st.size !== v.taille || st.mtimeMs !== v.mtime) touches.push({ fichier: rel.replace(/\\/g, '/'), etat: 'modifié' });
      else try { rmSync(join(snap.dest, rel), { force: true }); } catch {}
    }
    if (!touches.length) { try { rmSync(snap.dest, { recursive: true, force: true }); } catch {} return { dossier: null, fichiers: [], incomplet: snap.incomplet }; }
    // Dossiers vidés par le tri : retirés.
    const vider = d => { let l = []; try { l = readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of l) if (e.isDirectory()) vider(join(d, e.name)); try { if (!readdirSync(d).length) rmdirSync(d); } catch {} };
    vider(snap.dest);
    return { dossier: existsSync(snap.dest) ? snap.dest : null, fichiers: touches.slice(0, 200), nb: touches.length, incomplet: snap.incomplet };
  }
  return { avant, apres, racine };
}

// Corbeille du garde v2 (data/versions/_corbeille-garde/<AAAA-MM-JJ>/<heure>-<appel>/…) : copies faites par le garde avant
// une suppression, un déplacement ou un écrasement libre. Élaguée par la routine quotidienne « archiver » : on retire les
// jours de plus de `jours` jours, puis, si le total dépasse `maxOctets`, les copies les plus anciennes jusqu'à repasser
// dessous. Le jour en cours n'est jamais vidé en entier par la limite de taille (la dernière copie reste toujours).
export function elaguerCorbeilleGarde(racine, { jours = 14, maxOctets = 2 * 1024 ** 3, maintenant = Date.now() } = {}) {
  const res = { retires: 0, octets: 0, restants: 0 };
  if (!racine || !existsSync(racine)) return res;
  const taille = p => { let n = 0; let st; try { st = lstatSync(p); } catch { return 0; } if (!st.isDirectory()) return st.size; for (const e of readdirSync(p)) n += taille(join(p, e)); return n; };
  const retirer = p => { const t = taille(p); rmSync(p, { recursive: true, force: true }); res.retires++; res.octets += t; };
  const jourDe = n => /^\d{4}-\d{2}-\d{2}$/.test(n) ? Date.parse(`${n}T00:00:00Z`) : NaN;
  const limite = maintenant - jours * 86400e3;
  for (const n of readdirSync(racine)) { const t = jourDe(n); if (!Number.isNaN(t) && t + 86400e3 <= limite) retirer(join(racine, n)); }
  // Copies restantes, de la plus ancienne à la plus récente (un dossier <heure>-<appel> par commande).
  const copies = readdirSync(racine).filter(n => !Number.isNaN(jourDe(n))).sort()
    .flatMap(j => { let l = []; try { l = readdirSync(join(racine, j), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort(); } catch {} return l.map(c => ({ p: join(racine, j, c), t: 0 })); });
  for (const c of copies) c.t = taille(c.p);
  let total = copies.reduce((s, c) => s + c.t, 0);
  for (const c of copies.slice(0, -1)) { if (total <= maxOctets) break; retirer(c.p); total -= c.t; }
  res.restants = total;
  return res;
}
