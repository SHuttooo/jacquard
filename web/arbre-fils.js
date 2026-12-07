// Arbre des fils d'un projet pour la vue Architecture (30/11/2026, demande de l’utilisateur : « dans l'architecture je ne vois pas
// tous les threads »). Un fil lancé par un autre est rangé juste sous son parent, décalé d'un cran (niv). Un parent que les
// filtres masquent (fini depuis longtemps) reste montré s'il a un descendant visible : aucun fil ne perd son lien.
// Module sans dépendance (testé sans navigateur : scripts/test-arbre-demandes.mjs).
//   tout : tous les éléments du projet ({ type: 'fil' | 'tache', tid, par, … }) ; vis : ceux que les filtres laissent passer ;
//   tri : comparateur entre frères. Rend la liste ordonnée, chaque élément portant `niv`.
export function arbreFils(tout, vis, tri = () => 0) {
  const par = new Map(tout.filter(i => i.type === 'fil').map(i => [i.tid, i]));
  const gardes = new Set(vis);
  for (const it of vis) { let p = par.get(it.par), n = 0; while (p && n++ < 20) { gardes.add(p); p = par.get(p.par); } }
  const liste = [...gardes], enf = new Map();
  for (const it of liste) {
    const k = it.type === 'fil' && it.par && par.has(it.par) && gardes.has(par.get(it.par)) ? it.par : null;
    if (!enf.has(k)) enf.set(k, []);
    enf.get(k).push(it);
  }
  const out = [], vus = new Set();
  const poser = (it, niv) => {
    if (vus.has(it)) return;
    vus.add(it); out.push(Object.assign(it, { niv }));
    if (it.type === 'fil') for (const c of (enf.get(it.tid) || []).sort(tri)) poser(c, niv + 1);
  };
  for (const r of (enf.get(null) || []).sort(tri).sort((a, b) => !!b.role - !!a.role)) poser(r, 0);
  for (const it of liste) if (!vus.has(it)) poser(it, 0);   // sécurité : un cycle ne fait rien disparaître
  return out;
}
