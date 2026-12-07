// Intérieur d'une archive .zip dans l'aperçu, comme un explorateur de fichiers (04/12/2026, demande de l’utilisateur : « quand on
// clique sur tp3.zip ça ne met pas de visualisation […] il faudrait voir les documents comme un explorateur de fichiers »).
//  - liste des dossiers et fichiers de l'archive (taille, date), chemin cliquable en haut, « Dossier parent » ;
//  - un clic sur un fichier l'ouvre DANS l'aperçu (PDF, images, code, Word/Excel/PowerPoint…), « ‹ Archive » pour revenir ;
//  - chaque fichier se télécharge seul ; rien n'est décompressé à côté de l'archive.
// Serveur : server/archive-zip.mjs (?zip=liste, ?entree=<chemin> sur l'adresse « brut » de l'archive).
// Sert dans l'aperçu à côté du chat, dans l'onglet Fichiers d'un projet et dans le module Fichiers (NAS et PC).

let D = null; // { apercuFichier, esc, fmtTaille, ago, icons, ic }
const Z = new Map(); // id → { url, nom, entrees, dossier, vue }
let n = 0;

export const estZip = nom => /\.zip$/i.test(String(nom || ''));
const sep = u => (u.includes('?') ? '&' : '?');
// L'entrée passe AVANT le reste des paramètres : l'aperçu bureautique ne la prend pas pour le fichier du projet (pas
// d'« Exporter en… » qui viserait l'archive).
const urlEntree = (url, chemin) => url.replace('?', `?entree=${encodeURIComponent(chemin)}&`);

/** Contenu de l'aperçu d'une archive (HTML), ou un message si elle ne se lit pas. */
export async function apercuZip({ url, nom }) {
  const r = await fetch(url + sep(url) + 'zip=liste').then(x => x.json()).catch(e => ({ error: e.message }));
  const id = `zip${++n}`;
  if (r.error) return `<div class="card"><div class="card-h">Archive illisible ici</div><div class="card-s">${D.esc(r.error)}</div><div class="card-s"><a class="btn sm" href="${D.esc(url + sep(url))}telecharger=1" download="${D.esc(nom)}">Télécharger l’archive</a></div></div>`;
  // Archive qui ne contient qu'un dossier (cas courant : TP3/…) : on entre directement dedans.
  const racine = r.entrees.filter(e => !e.chemin.includes('/'));
  const dossier = racine.length === 1 && racine[0].dossier ? racine[0].chemin : '';
  Z.set(id, { url, nom, entrees: r.entrees, total: r.total, taille: r.taille, dossier, vue: null });
  return `<div class="zip" id="${id}">${corps(id)}</div>`;
}

function enfants(z, dossier) {
  const pre = dossier ? dossier + '/' : '';
  return z.entrees.filter(e => e.chemin.startsWith(pre) && e.chemin.length > pre.length && !e.chemin.slice(pre.length).includes('/'))
    .sort((a, b) => (b.dossier - a.dossier) || a.chemin.localeCompare(b.chemin, 'fr', { numeric: true }));
}
const nomDe = c => c.split('/').pop();
const taille = n => (n < 1024 ? `${n} o` : D.fmtTaille(n)); // « 28 o » plutôt que « 0.0 Ko »
const TYPE = c => (/\.pdf$/i.test(c) ? 'PDF' : (c.split('.').length > 1 ? c.split('.').pop().toUpperCase().slice(0, 4) : ''));

function corps(id) {
  const z = Z.get(id), { esc, ic } = D;
  const dl = `${z.url}${sep(z.url)}telecharger=1`;
  const tete = `<div class="zip-h">${ic('folder')}<span class="zip-t"><strong>${esc(z.nom)}</strong><span class="muted">${z.total} fichier${z.total > 1 ? 's' : ''} · ${taille(z.taille)} une fois décompressé</span></span><span class="grow"></span><a class="btn sm" href="${esc(dl)}" download="${esc(z.nom)}">${ic('download')}Télécharger l’archive</a></div>`;
  if (z.vue) {
    const e = z.entrees.find(x => x.chemin === z.vue) || {};
    return `${tete}<div class="zip-vue-h"><button type="button" class="btn sm" data-zip-retour="${id}">${ic('back')}Archive</button><span class="zip-vue-n" title="${esc(z.vue)}">${esc(z.vue)}</span><span class="muted">${taille(e.taille || 0)}</span><span class="grow"></span><a class="btn sm" href="${esc(urlEntree(z.url, z.vue))}&telecharger=1" download="${esc(nomDe(z.vue))}">${ic('download')}Télécharger ce fichier</a></div><div class="zip-vue-b" data-zip-b="${id}"><p class="muted">Chargement…</p></div>`;
  }
  const segs = z.dossier ? z.dossier.split('/') : [];
  const chemin = `<nav class="zip-chemin"><button type="button" data-zip-aller="${id}|">${esc(z.nom)}</button>${segs.map((s, i) => `<i>›</i><button type="button" data-zip-aller="${id}|${esc(segs.slice(0, i + 1).join('/'))}">${esc(s)}</button>`).join('')}</nav>`;
  const haut = z.dossier ? `<button type="button" class="zip-l dir" data-zip-aller="${id}|${esc(segs.slice(0, -1).join('/'))}">${ic('back')}<span class="zip-n">Dossier parent</span></button>` : '';
  const lignes = enfants(z, z.dossier).map(e => `<button type="button" class="zip-l${e.dossier ? ' dir' : ''}" ${e.dossier ? `data-zip-aller="${id}|${esc(e.chemin)}"` : `data-zip-voir="${id}|${esc(e.chemin)}"`} title="${esc(e.chemin)}">${ic(e.dossier ? 'folder' : 'file')}<span class="zip-n">${esc(nomDe(e.chemin))}</span><span class="zip-x">${e.dossier ? '' : esc(TYPE(e.chemin))}</span><span class="zip-s">${e.dossier ? `${enfants(z, e.chemin).length} élément${enfants(z, e.chemin).length > 1 ? 's' : ''}` : taille(e.taille || 0)}</span><span class="zip-d">${e.modifie ? D.ago(e.modifie) : ''}</span>${e.chiffre ? '<span class="zip-x" title="Protégé par un mot de passe">🔒</span>' : ''}</button>`).join('');
  return `${tete}${chemin}<div class="zip-liste" role="list">${haut}${lignes || '<p class="muted">Dossier vide.</p>'}</div>`;
}

function redessiner(id) { const el = document.getElementById(id); if (!el) return; el.innerHTML = corps(id); D.icons?.(el); }

async function voir(id, chemin) {
  const z = Z.get(id); if (!z) return;
  z.vue = chemin; redessiner(id);
  const html = await D.apercuFichier({ url: urlEntree(z.url, chemin), nom: nomDe(chemin), dansZip: true }).catch(e => `<p class="muted">${D.esc(e.message)}</p>`);
  if (z.vue !== chemin) return;
  const b = document.querySelector(`[data-zip-b="${id}"]`); if (b) { b.innerHTML = html; D.icons?.(b); }
}

export function installerZip(deps) {
  if (D) return; D = deps;
  document.addEventListener('click', e => {
    const a = e.target.closest?.('[data-zip-aller], [data-zip-voir], [data-zip-retour]'); if (!a) return;
    e.preventDefault(); e.stopPropagation();
    if (a.dataset.zipRetour) { const z = Z.get(a.dataset.zipRetour); if (z) { z.vue = null; redessiner(a.dataset.zipRetour); } return; }
    const [id, ...r] = (a.dataset.zipAller ?? a.dataset.zipVoir).split('|');
    const z = Z.get(id); if (!z) return;
    if (a.dataset.zipAller != null) { z.dossier = r.join('|'); z.vue = null; redessiner(id); }
    else voir(id, r.join('|'));
  });
}
