// Onglet « Contexte » façon Claude (01/12/2026 soir, l’utilisateur : capture de l'onglet Context de Claude : Instructions,
// Memory, Files avec type / date / auteur, « Add context », espace utilisé). Ce que lit chaque agent du projet :
//   Instructions  le but du projet, CONTEXTE.md (et sa fiche automatique) ;
//   Mémoire       mémoire longue de Jacquard puis de chaque projet du chemin (memoire.md, héritée), carnets des fils (CARNET.md) ;
//   Fichiers      dossiers donnés au projet, données (donnees/) et sources du carnet (sources/), le plus récent d'abord ;
//   Espace        taille du dossier du projet.
// Lecture seule ; chaque entrée donne le projet et le chemin relatif pour l'aperçu (/api/projects/<id>/brut?chemin=…).
import { existsSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative, extname } from 'node:path';

const MAX_FICHIERS = 400, MAX_CARNETS = 60, MAX_PROF = 6;
const ext = n => (extname(n).slice(1) || '').toUpperCase().slice(0, 4);
function fichier(dir, abs, extra = {}) {
  try { const s = statSync(abs); return { nom: abs.split(/[\\/]/).pop(), chemin: relative(dir, abs).split('\\').join('/'), taille: s.size, modifie: s.mtime.toISOString(), type: ext(abs), ...extra }; } catch { return null; }
}
// Parcours borné (profondeur, nombre) : jamais de dossiers cachés ni node_modules.
function parcourir(racine, { max = MAX_FICHIERS, prof = MAX_PROF, garder = () => true } = {}) {
  const out = [];
  const pile = [[racine, 0]];
  while (pile.length && out.length < max) {
    const [d, n] = pile.pop();
    let l = []; try { l = readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of l) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const a = join(d, e.name);
      if (e.isDirectory()) { if (n < prof) pile.push([a, n + 1]); }
      else if (garder(e.name, a)) { out.push(a); if (out.length >= max) break; }
    }
  }
  return out;
}
function taille(racine) {
  let t = 0, n = 0; const pile = [racine];
  while (pile.length && n < 20000) { const d = pile.pop(); let l = []; try { l = readdirSync(d, { withFileTypes: true }); } catch { continue; } for (const e of l) { const a = join(d, e.name); n++; if (e.isDirectory()) pile.push(a); else try { t += statSync(a).size; } catch {} } }
  return t;
}
const extrait = (t, n = 160) => String(t || '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/[#*_>`]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);

export function contexteVue({ db, contexte, projet, fil = null }) {
  const dir = contexte.projectDir(projet.id);
  // Instructions
  const ctxF = join(dir, 'CONTEXTE.md');
  const ctxT = existsSync(ctxF) ? readFileSync(ctxF, 'utf8') : '';
  const instructions = [
    ...(projet.but ? [{ id: 'but', nom: 'But du projet', extrait: extrait(projet.but), projet: projet.id }] : []),
    { id: 'contexte', nom: 'CONTEXTE.md', extrait: extrait(ctxT) || 'Vide : ajoute ici ce que chaque agent doit savoir.', projet: projet.id, chemin: ctxT ? 'CONTEXTE.md' : null, modifie: ctxT ? statSync(ctxF).mtime.toISOString() : null },
  ];
  // Mémoire : du plus général (Jacquard) au projet ouvert, puis les carnets de ses fils.
  const chemin = (() => { try { return db.ancestors(projet.id); } catch { return [projet]; } })();
  const memoire = [];
  for (const p of chemin) {
    const f = join(contexte.projectDir(p.id), 'memoire.md');
    if (existsSync(f)) { const x = fichier(contexte.projectDir(p.id), f, { projet: p.id, nom: `Mémoire longue · ${p.name}`, extrait: extrait(readFileSync(f, 'utf8'), 120), herite: p.id !== projet.id }); if (x) memoire.push(x); }
  }
  const fdir = join(dir, 'fils');
  const titres = new Map();
  try { for (const t of db.listThreads(projet.id)) titres.set(t.id, t.title); } catch {}
  const carnets = existsSync(fdir) ? parcourir(fdir, { max: MAX_CARNETS * 4, garder: n => n === 'CARNET.md' }).map(a => fichier(dir, a, { projet: projet.id })).filter(Boolean) : [];
  carnets.sort((a, b) => b.modifie.localeCompare(a.modifie));
  const nCarnets = carnets.length;
  for (const c of carnets.slice(0, MAX_CARNETS)) {
    const segs = c.chemin.split('/'); const id = segs[segs.length - 2] || '';
    const titre = [...titres.entries()].find(([k]) => k === id || k.startsWith(id))?.[1];
    memoire.push({ ...c, nom: `Carnet · ${titre || id}`, carnet: true, courant: !!fil && (fil === id || fil.startsWith(id)) });
  }
  // Fichiers : dossiers donnés, puis données et sources (le plus récent d'abord).
  let dossiers = []; try { dossiers = JSON.parse(projet.dossiers || '[]'); } catch {}
  const fichiers = [
    ...dossiers.map(d => ({ dossier: true, nom: String(d.chemin).split(/[\\/]/).filter(Boolean).pop() || d.chemin, chemin_complet: d.chemin, acces: d.base ? 'dossier de travail' : d.ecriture ? 'lecture et écriture' : 'lecture seule' })),
  ];
  const docs = [];
  for (const [sous, origine] of [['donnees', 'Données'], ['sources', 'Sources']]) {
    const r = join(dir, sous);
    if (existsSync(r)) for (const a of parcourir(r, { max: MAX_FICHIERS })) { const x = fichier(dir, a, { projet: projet.id, origine }); if (x) docs.push(x); }
  }
  docs.sort((a, b) => b.modifie.localeCompare(a.modifie));
  return {
    projet: { id: projet.id, nom: projet.name },
    instructions, memoire, n_carnets: nCarnets,
    fichiers: [...fichiers, ...docs.slice(0, MAX_FICHIERS)], n_fichiers: fichiers.length + docs.length,
    espace: { octets: taille(dir), dossier: dir },
  };
}
