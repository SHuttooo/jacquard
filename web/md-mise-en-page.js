// Images et mise en page dans le Markdown de Jacquard (chat et aperçu des fichiers .md) — 30/11.
// Fonctions pures (sans DOM), utilisées par md() de web/app.js et testées par scripts/test-md-mise-en-page.mjs.
//
// - Image Markdown `![légende](chemin)` ou balise <img src alt width> : le chemin est relatif au dossier du .md affiché
//   (aperçu) ou à la racine du dossier du projet (chat). Il est servi par la route existante du projet
//   (/api/projects/<id>/brut?chemin=…), qui refuse déjà tout ce qui sort du projet ou qui est protégé. Ici on refuse en plus
//   avant même d'appeler : schéma (http:, data:, file:…), « // », antislash, « .. » qui remonte au-dessus de la racine du
//   projet, dossier caché, extension qui n'est pas une image.
// - HTML : liste blanche stricte, reconstruite balise par balise (jamais recopiée) : figure, figcaption, div (classes de la
//   liste ci-dessous seulement), img (src, alt, width). Tout le reste (script, iframe, onerror, style…) reste du TEXTE visible.
// Le texte arrive déjà échappé par md() (&lt; &gt; &quot; &amp; &#39;).

export const CLASSES_DIV = new Set(['img-g', 'img-d', 'galerie']);
export const CLASSES_FIGURE = new Set(['cote', 'centre']);
export const EXT_IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
// Page interactive (01/12/2026) : `![titre](tableau.page.html)` dans un message → la page s'affiche DANS le message, dans un
// cadre isolé (sandbox allow-scripts, sans même origine : aucun accès à Jacquard ; la route « rendu=1 » coupe tout réseau).
export const EXT_PAGE = /\.html?$/i;
export const EXT_VIDEO = /\.(mp4|webm)$/i;
export const EXT_AUDIO = /\.(mp3|m4a|wav|ogg|oga)$/i;

// Formules LaTeX (01/12/2026) : $$…$$ et \[…\] en bloc, $…$ et \(…\) en ligne → éléments dessinés par KaTeX
// (web/maths-rendu.js). Un « $ » de prix (« 5 $ et 10 $ », « $5 ») ne déclenche rien : pas d'espace juste après le $ ouvrant
// ni juste avant le $ fermant, pas de chiffre collé après le $ fermant. s : texte déjà échappé ; ranger : met de côté.
export function formules(s, ranger) {
  const garde = (tex, bloc) => ranger(bloc ? `<div class="md-math md-math-b" data-tex="${tex}">${tex}</div>` : `<span class="md-math" data-tex="${tex}">${tex}</span>`);
  return s
    .replace(/\$\$([\s\S]{1,4000}?)\$\$/g, (t, tex) => (tex.trim() ? `\n\n${garde(tex.trim(), true)}\n\n` : t))
    .replace(/\\\[([\s\S]{1,4000}?)\\\]/g, (t, tex) => (tex.trim() ? `\n\n${garde(tex.trim(), true)}\n\n` : t))
    .replace(/\\\(([^\n]{1,500}?)\\\)/g, (t, tex) => garde(tex.trim(), false))
    .replace(/(^|[^\w$\\])\$(?=\S)([^$\n]{1,500}?)(?<=\S)\$(?![\w$])/g, (t, av, tex) => (/^\d+([.,]\d+)?$/.test(tex) ? t : av + garde(tex, false)));
}

// Son (résumé audio, lecture) dans un message : lecteur intégré.
export function audioHtml(src, alt, ctx) {
  const chemin = ctx?.pid ? cheminImage(src, ctx.dossier, EXT_AUDIO) : null;
  if (!chemin) return `<span class="md-img-ko" title="Son introuvable ou refusé">♪ ${alt || echapper(decoder(src)).slice(0, 80)}</span>`;
  return `<figure class="md-audio"><audio src="${echapper(urlImage(ctx.pid, chemin))}" controls preload="metadata"></audio>${alt ? `<figcaption>${alt}</figcaption>` : ''}</figure>`;
}

// Vidéo ou animation (mp4, webm) dans un message : lecteur intégré, en boucle et sans le son si elle est courte.
export function videoHtml(src, alt, ctx) {
  const chemin = ctx?.pid ? cheminImage(src, ctx.dossier, EXT_VIDEO) : null;
  if (!chemin) return `<span class="md-img-ko" title="Vidéo introuvable ou refusée">▶ ${alt || echapper(decoder(src)).slice(0, 80)}</span>`;
  return `<video class="md-video" src="${echapper(urlImage(ctx.pid, chemin))}" controls loop muted playsinline preload="metadata" title="${alt}"></video>`;
}

const decoder = s => String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const echapper = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Chemin écrit dans le Markdown (échappé) + dossier du fichier (relatif au projet, '' = racine) → chemin relatif à la
// racine du projet, ou null si refusé.
export function cheminImage(src, dossier = '', ext = EXT_IMAGE) {
  let s = decoder(src).trim();
  if (!s || /^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('//') || /[\\\0]/.test(s)) return null;
  s = s.replace(/[?#].*$/, '');
  try { s = decodeURIComponent(s); } catch { return null; }
  if (/[\\\0]/.test(s)) return null;
  const sortie = s.startsWith('/') ? [] : String(dossier || '').replace(/\\/g, '/').split('/').filter(Boolean);
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (!sortie.length) return null; sortie.pop(); continue; }
    if (seg.startsWith('.')) return null;
    sortie.push(seg);
  }
  if (!sortie.length || !ext.test(sortie[sortie.length - 1])) return null;
  return sortie.join('/');
}

/** Adresse de repli d'une image servie par /api/projects/<id>/brut?chemin=x : le même chemin sous fils/<id8>/ (null si déjà dedans ou autre route). Pur. */
export function repliImageFil(src, threadId) {
  const m = /^(\/api\/projects\/[^/]+\/brut\?chemin=)([^&]+)(.*)$/.exec(String(src || ''));
  if (!m || !threadId) return null;
  let c; try { c = decodeURIComponent(m[2]); } catch { return null; }
  if (c.startsWith('fils/')) return null;
  return `${m[1]}${encodeURIComponent(`fils/${String(threadId).slice(0, 8)}/${c}`)}${m[3]}`;
}

export const urlImage =(pid, chemin) => `/api/projects/${encodeURIComponent(pid)}/brut?chemin=${encodeURIComponent(chemin)}`;

// ctx = { pid, dossier }. alt : déjà échappé. width : nombre (facultatif).
export function imageHtml(src, alt, ctx, width) {
  const chemin = ctx?.pid ? cheminImage(src, ctx.dossier) : null;
  if (!chemin) return `<span class="md-img-ko" title="Image introuvable ou refusée">🖼 ${alt || echapper(decoder(src)).slice(0, 80)}</span>`;
  const w = Number(width) >= 20 && Number(width) <= 1200 ? ` style="max-width:${Math.round(Number(width))}px"` : '';
  return `<img class="md-img" src="${echapper(urlImage(ctx.pid, chemin))}" alt="${alt}" loading="lazy"${w}>`;
}

// Page interactive dans le message : cadre isolé de hauteur réglable, légende, « Ouvrir à côté ». data-page sert à la
// recharger sur place quand l'agent la modifie et la réaffiche (événement « afficher »).
export function pageHtml(src, alt, ctx) {
  const chemin = ctx?.pid ? cheminImage(src, ctx.dossier, EXT_PAGE) : null;
  if (!chemin) return `<span class="md-img-ko" title="Page introuvable ou refusée">▦ ${alt || echapper(decoder(src)).slice(0, 80)}</span>`;
  const url = urlImage(ctx.pid, chemin) + '&rendu=1';
  return `<figure class="md-page" data-page="${echapper(chemin)}"><iframe class="md-page-f" src="${echapper(url)}" sandbox="allow-scripts" referrerpolicy="no-referrer" loading="lazy" title="${alt || 'page'}"></iframe><figcaption><span>${alt || echapper(chemin)}</span><button type="button" class="lien md-page-o" data-preview="${echapper(chemin)}">Ouvrir à côté</button></figcaption></figure>`;
}

const attr = (attrs, nom) => { const m = attrs.match(new RegExp(`(?:^|\\s)${nom}\\s*=\\s*(?:&quot;((?:(?!&quot;).)*)&quot;|&#39;((?:(?!&#39;).)*)&#39;)`, 'i')); return m ? (m[1] ?? m[2]) : null; };

// s : texte échappé (blocs de code déjà mis de côté). ranger(html) met un fragment de côté et rend son marqueur.
// Images Markdown puis balises autorisées ; rend le texte transformé.
export function miseEnPage(s, ctx, ranger) {
  s = s.replace(/!\[([^\]\n]*)\]\(([^)\s]+)(?:\s+&quot;[^\n]*?&quot;)?\)/g, (tout, alt, src) => /^(https?:|\/\/)/i.test(decoder(src)) ? tout : ranger(EXT_PAGE.test(decoder(src).replace(/[?#].*$/, '')) ? pageHtml(src, alt, ctx) : EXT_VIDEO.test(decoder(src).replace(/[?#].*$/, '')) ? videoHtml(src, alt, ctx) : EXT_AUDIO.test(decoder(src).replace(/[?#].*$/, '')) ? audioHtml(src, alt, ctx) : imageHtml(src, alt, ctx)));
  const pile = [];
  // <details><summary>…</summary> … </details> (07/12) : détail replié d'une réponse ou d'un compte rendu ; sans attribut.
  s = s.replace(/&lt;(\/?)(figure|figcaption|div|img|details|summary)\b((?:(?!&gt;).)*?)\/?&gt;/gis, (tout, ferme, nom, attrs) => {
    nom = nom.toLowerCase();
    if (nom === 'img') return ferme ? tout : ranger(imageHtml(attr(attrs, 'src') ?? '', attr(attrs, 'alt') ?? '', ctx, attr(attrs, 'width')));
    const bloc = h => `\n\n${ranger(h)}\n\n`;
    if (ferme) {
      const i = pile.lastIndexOf(nom);
      if (i < 0) return ''; // fermeture sans ouverture : ignorée
      const fermees = pile.splice(i).reverse();
      return bloc(fermees.map(n => `</${n}>`).join(''));
    }
    const permises = nom === 'div' ? CLASSES_DIV : nom === 'figure' ? CLASSES_FIGURE : null;
    const classes = permises ? (attr(attrs, 'class') || '').split(/\s+/).filter(c => permises.has(c)) : [];
    pile.push(nom);
    return bloc(`<${nom}${classes.length ? ` class="${classes.join(' ')}"` : ''}>`);
  });
  if (pile.length) s += `\n\n${ranger(pile.reverse().map(n => `</${n}>`).join(''))}`;
  return s;
}
