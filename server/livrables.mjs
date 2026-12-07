// Galerie « Livrables » (01/12/2026, équivalent de la page Artifacts de Claude) : les pages interactives, documents,
// classeurs, présentations et PDF de TOUS les projets de l’utilisateur, du plus récent au plus ancien, pour les rouvrir d'un
// clic sans fouiller projet par projet.
//   - accès : seulement les projets visibles du compte (visible(pid), mêmes règles que le reste de l'interface) ;
//     projets sensibles et incognito jamais listés ;
//   - lecture seule du disque : noms, tailles, dates ; rien n'est ouvert ni copié ; dossiers cachés, .apercus, .git,
//     node_modules et corbeilles ignorés ; profondeur et nombre de fichiers bornés par projet ; cache d'une minute.
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const TYPES_LIVRABLES = {
  page: ['.page.html', '.page.htm'], // seulement les pages faites pour l’utilisateur (un index.html de code n'en est pas une)
  document: ['.docx', '.odt', '.doc', '.rtf'],
  classeur: ['.xlsx', '.ods', '.xls', '.csv'],
  presentation: ['.pptx', '.odp', '.ppt'],
  pdf: ['.pdf'],
};
const typeDe = nom => { const n = nom.toLowerCase(); for (const [t, exts] of Object.entries(TYPES_LIVRABLES)) if (exts.some(e => n.endsWith(e))) return t; return null; };
const IGNORES = /^(\.|_corbeille|_Corbeille|node_modules$|__pycache__$|venv$|\.venv$)/;
const PROFONDEUR = 4, MAX_PAR_PROJET = 3000, CACHE_MS = 60000;

/** Fichiers livrables d'un dossier (récursif borné). Pur : n'ouvre aucun fichier. */
export function scanner(dossier, { profondeur = PROFONDEUR, max = MAX_PAR_PROJET } = {}) {
  const out = []; let vus = 0;
  const marche = (d, n) => {
    let entrees; try { entrees = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entrees) {
      if (++vus > max) return;
      if (IGNORES.test(e.name)) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) { if (n < profondeur) marche(p, n + 1); continue; }
      if (!e.isFile()) continue;
      const type = typeDe(e.name);
      if (!type) continue;
      try { const st = statSync(p); out.push({ rel: relative(dossier, p).split('\\').join('/'), nom: e.name, type, taille: st.size, modifie: st.mtime.toISOString() }); } catch {}
    }
  };
  marche(dossier, 0);
  return out;
}

export function createLivrables({ db, projectDir }) {
  let cache = { le: 0, cle: '', liste: [] };
  return {
    /** visible(pid) : règles d'accès ; type : page | document | classeur | presentation | pdf ; q : texte cherché. */
    lister(visible, { type = null, q = '', limite = 200 } = {}) {
      const projets = db.listProjects().filter(p => visible(p.id) && !p.sensible && !p.incognito);
      const cle = projets.map(p => p.id).join(',');
      if (Date.now() - cache.le > CACHE_MS || cache.cle !== cle) {
        const liste = [];
        for (const p of projets) {
          let dir; try { dir = projectDir(p.id); } catch { continue; }
          if (!dir) continue;
          for (const f of scanner(dir)) liste.push({ ...f, projet: p.id, projet_nom: p.name });
        }
        liste.sort((a, b) => b.modifie.localeCompare(a.modifie));
        cache = { le: Date.now(), cle, liste };
      }
      const mots = String(q || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/\s+/).filter(Boolean);
      const sans = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      const r = cache.liste.filter(f => (!type || f.type === type) && mots.every(m => sans(`${f.nom} ${f.projet_nom} ${f.rel}`).includes(m)));
      const compte = Object.fromEntries(Object.keys(TYPES_LIVRABLES).map(t => [t, cache.liste.filter(f => f.type === t).length]));
      return { total: r.length, compte, fichiers: r.slice(0, Math.min(Math.max(Number(limite) || 200, 1), 500)) };
    },
    vider() { cache = { le: 0, cle: '', liste: [] }; },
  };
}
