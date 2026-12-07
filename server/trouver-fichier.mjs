// Fichier cité dans le chat par son seul nom (04/12, fil TP : « TP3_M2_NOM.zip » écrit sans son dossier → le lien le
// cherchait à la racine du projet → « Ce fichier n'existe plus »). Retrouve le fichier, dans cet ordre :
//   1. le chemin tel quel, depuis la racine du projet ;
//   2. dans un dossier cité par les derniers messages du fil (« dans donnees/tp-m2/rendu/ », chemin d'un Write,
//      commande « cd … ») : dossier + nom ;
//   3. par son nom dans tout le projet (profondeur 8, 20 000 entrées au plus) : s'il n'y en a qu'un, ou sinon le plus récent
//      parmi ceux qui sont sous un dossier cité.
// Lecture seule ; ne sort jamais du dossier du projet (chemins réels) ; ignore les dossiers cachés et node_modules.
import { existsSync, statSync, readdirSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute, join, sep } from 'node:path';

const rel = (base, p) => relative(base, p).split(sep).join('/');
const dedans = (base, p) => { const r = relative(base, p); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };
const fichier = p => { try { return statSync(p).isFile(); } catch { return false; } };

/** Dossiers (relatifs au projet) cités dans des textes : chemins écrits en clair ou entre accents graves. */
export function dossiersCites(textes, base) {
  const out = [];
  const ajoute = d => {
    d = String(d || '').replace(/\\/g, '/').replace(/^["'`]|["'`]$/g, '').replace(/\/+$/, '');
    if (!d || d.length > 400) return;
    let a = isAbsolute(d) ? d : resolve(base, d);
    if (fichier(a)) a = resolve(a, '..');
    try { a = realpathSync(a); } catch { return; }
    if (!dedans(base, a)) return;
    try { if (!statSync(a).isDirectory()) return; } catch { return; }
    const r = rel(base, a); if (!out.includes(r)) out.push(r);
  };
  for (const t of textes) for (const m of String(t || '').matchAll(/(?:^|[\s`"'(=])((?:\/|\.{0,2}\/)?[\w.@+-]+(?:\/[\w.@+ -]*[\w.@+-])+\/?)/g)) ajoute(m[1]);
  return out;
}

/**
 * @param {string} base dossier du projet
 * @param {string} chemin nom ou chemin relatif cité
 * @param {string[]} textes derniers messages du fil (plus récent d'abord), où chercher les dossiers cités
 * @returns {{ chemin: string, par: string } | null}
 */
export function trouverFichier(base, chemin, textes = []) {
  try { base = realpathSync(base); } catch { return null; }
  const c = String(chemin || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!c || c.includes('..') || /(^|\/)\.(git|claude)(\/|$)/.test(c)) return null;
  const sur = p => { try { const r = realpathSync(p); return dedans(base, r) && fichier(r) ? rel(base, r) : null; } catch { return null; } };
  const direct = sur(resolve(base, c)); if (direct) return { chemin: direct, par: 'tel quel' };
  const cites = dossiersCites(textes, base);
  for (const d of cites) { const r = sur(resolve(base, d, c)); if (r) return { chemin: r, par: `dossier cité « ${d} »` }; }
  // Par le nom dans le projet.
  const trouves = []; let vus = 0;
  const fouiller = (d, prof) => {
    if (prof > 8 || vus > 20000) return;
    let l = []; try { l = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of l) {
      if (++vus > 20000) return;
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === '__pycache__') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) fouiller(p, prof + 1);
      else if (('/' + rel(base, p)).endsWith('/' + c)) trouves.push(rel(base, p));
    }
  };
  fouiller(base, 0);
  if (trouves.length === 1) return { chemin: trouves[0], par: 'nom unique dans le projet' };
  if (trouves.length > 1) {
    const proches = trouves.filter(t => cites.some(d => t.startsWith(d + '/')));
    const l = (proches.length ? proches : trouves).map(t => ({ t, m: (() => { try { return statSync(resolve(base, t)).mtimeMs; } catch { return 0; } })() })).sort((a, b) => b.m - a.m);
    return { chemin: l[0].t, par: `${trouves.length} fichiers de ce nom : le plus récent${proches.length ? ' sous un dossier cité' : ''}`, autres: l.slice(1, 5).map(x => x.t) };
  }
  return null;
}
