// Fichiers montrés par Jacquard, intégrés DANS le fil (01/12/2026, demande de l’utilisateur : « Que ça soit n'importe quoi, ça
// doit être intégré dans le chat », « il faudrait pas avoir la sorte de barre pour monter et descendre à droite »,
// « pas d'ouverture automatique »). afficher_fichier (et l'atelier) n'ouvrent plus l'aperçu à côté : la réponse garde la
// liste des fichiers montrés (meta.montres, server/runner.mjs) et chacun s'affiche en place, sous le texte.
//   - page interactive (.html) : cadre isolé à sa hauteur réelle (le pont des pages envoie la hauteur, web/pages-pont.js) ;
//   - image, vidéo, son : en place ;
//   - tout le reste (documents, classeurs, présentations, PDF, Markdown, CSV, code) : le même rendu que l'aperçu, chargé
//     une fois puis gardé en mémoire (le fil est redessiné souvent).
// « Ouvrir à côté » reste possible (bouton sous chaque fichier).
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brut = (pid, chemin) => `/api/projects/${encodeURIComponent(pid)}/brut?chemin=${encodeURIComponent(chemin)}`;
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i, VIDEO = /\.(mp4|webm|mov)$/i, AUDIO = /\.(mp3|wav|ogg|m4a|flac)$/i, PAGE = /\.html?$/i;

/** Liste propre et sans doublon (au plus 12) des fichiers montrés : [{ pid, chemin }]. */
export function listeMontres(l, pidDefaut) {
  const vus = new Set(), out = [];
  for (const x of Array.isArray(l) ? l : []) {
    const chemin = String((typeof x === 'string' ? x : x?.chemin) || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const pid = (typeof x === 'object' && x?.pid) || pidDefaut;
    if (!chemin || !pid || /(^|\/)\.\.(\/|$)/.test(chemin)) continue;
    const k = pid + '|' + chemin; if (vus.has(k)) continue;
    vus.add(k); out.push({ pid, chemin });
    if (out.length >= 12) break;
  }
  return out;
}

function corps({ pid, chemin }) {
  const nom = chemin.split('/').pop(), u = brut(pid, chemin);
  if (PAGE.test(chemin)) return `<iframe class="md-page-f" src="${esc(u)}&rendu=1" sandbox="allow-scripts" referrerpolicy="no-referrer" loading="lazy" title="${esc(nom)}"></iframe>`;
  if (IMAGE.test(chemin)) return `<img class="md-img m-montre-img" src="${esc(u)}" alt="${esc(nom)}" loading="lazy">`;
  if (VIDEO.test(chemin)) return `<video class="md-video" controls preload="metadata" src="${esc(u)}"></video>`;
  if (AUDIO.test(chemin)) return `<audio controls preload="metadata" src="${esc(u)}" style="width:100%"></audio>`;
  return `<div class="m-montre-b" data-montre-async="${esc(pid + '|' + chemin)}"><p class="muted">Chargement de ${esc(nom)}…</p></div>`;
}

/** HTML des fichiers montrés par une réponse (vide s'il n'y en a pas). */
export function montresHtml(l, pidDefaut) {
  const m = listeMontres(l, pidDefaut);
  if (!m.length) return '';
  return `<div class="m-montres">${m.map(x => {
    const nom = x.chemin.split('/').pop();
    // .md-page : même cadre que les pages citées dans le texte (pont des pages, rechargement sur place après une modification).
    const cls = PAGE.test(x.chemin) ? 'md-page m-montre m-montre-page' : 'm-montre';
    return `<figure class="${cls}" data-page="${esc(x.chemin)}" data-montre="${esc(x.pid + '|' + x.chemin)}">${corps(x)}<figcaption><span title="${esc(x.chemin)}">${esc(nom)}</span><button type="button" class="lien md-page-o" data-preview="${esc(x.chemin)}" data-preview-pid="${esc(x.pid)}">Ouvrir à côté</button></figcaption></figure>`;
  }).join('')}</div>`;
}

// Rendu des autres fichiers, gardé en mémoire : le fil est redessiné à chaque événement, le contenu ne doit pas clignoter.
const CACHE = new Map(), EN_COURS = new Map();
/** Remplit les fichiers montrés pas encore rendus dans « racine ». rendu(pid, chemin) → Promise<html> (l'aperçu commun). */
export function remplirMontres(racine, rendu) {
  if (!racine) return;
  for (const el of racine.querySelectorAll('[data-montre-async]')) {
    const k = el.dataset.montreAsync;
    if (el.dataset.rempli === k) continue;
    if (CACHE.has(k)) { el.innerHTML = CACHE.get(k); el.dataset.rempli = k; continue; }
    if (!EN_COURS.has(k)) {
      const i = k.indexOf('|');
      EN_COURS.set(k, Promise.resolve(rendu(k.slice(0, i), k.slice(i + 1))).catch(e => `<p class="muted">Aperçu impossible : ${esc(e?.message || e)}</p>`)
        .then(h => { CACHE.set(k, h); EN_COURS.delete(k); return h; }));
    }
    EN_COURS.get(k).then(h => { for (const x of document.querySelectorAll('[data-montre-async]')) if (x.dataset.montreAsync === k && x.dataset.rempli !== k) { x.innerHTML = h; x.dataset.rempli = k; } });
  }
}
/** Un fichier montré a été modifié : son rendu est refait au prochain dessin. */
export function oublierMontre(pid, chemin) {
  const k = pid + '|' + chemin;
  CACHE.delete(k);
  for (const x of document.querySelectorAll('[data-montre-async]')) if (x.dataset.montreAsync === k) delete x.dataset.rempli;
}
