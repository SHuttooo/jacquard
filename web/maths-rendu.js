// Formules LaTeX dans les messages (01/12/2026, demande de l’utilisateur) : md() (web/app.js) produit
// <span class="md-math" data-tex="…"> (en ligne, $…$ ou \(…\)) et <div class="md-math md-math-b" data-tex="…"> (bloc, $$…$$
// ou \[…\]) ; ce module les repère dès qu'ils apparaissent (MutationObserver, comme web/mermaid-rendu.js) et les dessine.
// - Bibliothèque LOCALE servie par Jacquard : KaTeX 0.16.11 (web/vendor/katex, licence MIT), aucun CDN, chargée seulement à
//   la première formule.
// - Rendu sûr : trust: false (pas de \href, \url, \includegraphics, \htmlClass…), maxExpand borné, erreurs affichées en
//   rouge sans casser le message ; le texte source reste en infobulle.
const DOSSIER = '/vendor/katex';
let chargement = null;

function charger() {
  if (globalThis.katex) return Promise.resolve(globalThis.katex);
  if (chargement) return chargement;
  chargement = new Promise((ok, ko) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = `${DOSSIER}/katex.min.css`;
    document.head.appendChild(css);
    const s = document.createElement('script');
    s.src = `${DOSSIER}/katex.min.js`; s.async = true;
    s.onload = () => (globalThis.katex ? ok(globalThis.katex) : ko(new Error('KaTeX introuvable après chargement')));
    s.onerror = () => { chargement = null; ko(new Error('bibliothèque KaTeX non chargée')); };
    document.head.appendChild(s);
  });
  return chargement;
}

const cache = new Map(); // « b|tex » → html

async function rendre(el) {
  if (el.dataset.rendu) return;
  el.dataset.rendu = '1';
  const tex = el.dataset.tex || '', bloc = el.classList.contains('md-math-b'), cle = `${bloc ? 'b' : 'i'}|${tex}`;
  try {
    const k = await charger();
    if (!cache.has(cle)) cache.set(cle, k.renderToString(tex, { displayMode: bloc, throwOnError: false, trust: false, strict: 'ignore', maxExpand: 500, maxSize: 30, output: 'htmlAndMathml' }));
    el.innerHTML = cache.get(cle);
    el.title = tex;
  } catch { el.textContent = bloc ? `$$${tex}$$` : `$${tex}$`; }
}

export function installerMaths(racine = document.body) {
  const balayer = n => { if (n.nodeType !== 1) return; if (n.matches?.('.md-math[data-tex]')) rendre(n); n.querySelectorAll?.('.md-math[data-tex]:not([data-rendu])').forEach(rendre); };
  balayer(racine);
  new MutationObserver(ms => { for (const m of ms) m.addedNodes.forEach(balayer); }).observe(racine, { childList: true, subtree: true });
}
