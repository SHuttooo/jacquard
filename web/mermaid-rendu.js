// Graphes Mermaid dans les réponses (fiche du 30/11 : un bloc ```mermaid s'affichait en texte brut).
// Module à part, sans toucher au rendu Markdown (web/app.js) : md() produit <pre data-lang="mermaid"><code>…</code></pre> ;
// ce module repère ces blocs dès qu'ils apparaissent (MutationObserver) et les remplace à l'écran par le graphe.
// - Bibliothèque LOCALE servie par Jacquard (web/vendor/mermaid.min.js, Mermaid 11.17.2, licence MIT dans
//   web/vendor/LICENSE-mermaid.txt) : aucun CDN, chargée seulement au premier graphe (3,5 Mo, compressée par le serveur).
// - Rendu sûr : securityLevel « strict » (textes nettoyés par DOMPurify, pas de clic ni de script dans le graphe),
//   htmlLabels coupé (étiquettes en SVG pur), pas de directive « init » qui changerait ces réglages (retirée avant rendu).
// - Le code source reste là, replié (« Code du graphe ») ; un graphe illisible garde le texte et le dit.
// - Pendant la réponse en direct, le même texte n'est rendu qu'une fois (cache par texte source).

const VENDOR = '/vendor/mermaid.min.js';
const cache = new Map(); // texte source → { svg } | { erreur }
let chargement = null, numero = 0;

function charger() {
  if (globalThis.mermaid) return Promise.resolve(globalThis.mermaid);
  if (chargement) return chargement;
  chargement = new Promise((ok, ko) => {
    const s = document.createElement('script');
    s.src = VENDOR; s.async = true;
    s.onload = () => globalThis.mermaid ? ok(globalThis.mermaid) : ko(new Error('Mermaid introuvable après chargement'));
    s.onerror = () => { chargement = null; ko(new Error('bibliothèque Mermaid non chargée')); };
    document.head.appendChild(s);
  });
  return chargement;
}

// Thème du graphe d'après le fond RÉEL de l'interface (thèmes de Jacquard : sombre par défaut, clair, neutres…), pas
// seulement d'après la préférence du système : sinon des traits sombres sur fond sombre.
function fondDe(el) {
  for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
    const m = getComputedStyle(e).backgroundColor.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/);
    if (m && (m[4] === undefined || Number(m[4]) > 0.5)) return [m[1], m[2], m[3]].map(Number);
  }
  return null;
}
function sombre(el = document.body) {
  const f = fondDe(el);
  if (f) return (0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]) / 255 < 0.5;
  return !!matchMedia?.('(prefers-color-scheme: dark)').matches;
}

let initialise = null;
function preparer(m, theme) {
  if (initialise === theme) return;
  m.initialize({ startOnLoad: false, securityLevel: 'strict', theme, fontFamily: 'inherit', htmlLabels: false,
    flowchart: { htmlLabels: false }, maxTextSize: 50000, suppressErrorRendering: true });
  initialise = theme;
}

// Directives %%{init: …}%% et blocs « config » en tête : retirés (ils pourraient rouvrir securityLevel ou htmlLabels).
const nettoyer = src => String(src).replace(/%%\{[\s\S]*?\}%%/g, '').replace(/^\s*---\n[\s\S]*?\n---\n/, '').trim();

async function rendre(pre) {
  pre.dataset.mermaid = 'en-cours';
  const source = pre.querySelector('code')?.textContent ?? pre.textContent ?? '';
  const src = nettoyer(source);
  if (!src) { pre.dataset.mermaid = 'vide'; return; }
  const theme = sombre(pre.parentElement || document.body) ? 'dark' : 'default';
  const cle = `${theme}|${src}`;
  let r = cache.get(cle);
  if (!r) {
    try {
      const m = await charger(); preparer(m, theme);
      const { svg } = await m.render(`jacquard-mermaid-${++numero}`, src);
      r = { svg };
    } catch (e) { r = { erreur: String(e?.message || e).split('\n')[0].slice(0, 200) }; }
    cache.set(cle, r);
    if (cache.size > 200) cache.delete(cache.keys().next().value);
  }
  if (!pre.isConnected) return;
  const boite = document.createElement('div');
  boite.className = 'mermaid-rendu';
  if (r.svg) {
    const graphe = document.createElement('div');
    graphe.className = 'mermaid-graphe';
    graphe.innerHTML = r.svg; // SVG produit par Mermaid en mode strict (textes nettoyés par DOMPurify)
    for (const x of graphe.querySelectorAll('script, foreignObject')) x.remove();
    for (const el of graphe.querySelectorAll('*')) for (const a of [...el.attributes]) if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) el.removeAttribute(a.name);
    boite.appendChild(graphe);
  } else {
    const n = document.createElement('div');
    n.className = 'mermaid-erreur';
    n.textContent = `Graphe non affiché (syntaxe Mermaid non reconnue : ${r.erreur}). Le code est ci-dessous.`;
    boite.appendChild(n);
  }
  const det = document.createElement('details');
  det.className = 'mermaid-code';
  if (!r.svg) det.open = true;
  const sum = document.createElement('summary'); sum.textContent = 'Code du graphe';
  det.appendChild(sum);
  pre.replaceWith(boite);
  det.appendChild(pre);
  boite.appendChild(det);
  pre.dataset.mermaid = r.svg ? 'fait' : 'erreur';
}

function parcourir(racine) {
  const liste = racine.matches?.('pre[data-lang="mermaid"]') ? [racine] : [...(racine.querySelectorAll?.('pre[data-lang="mermaid"]:not([data-mermaid])') || [])];
  for (const pre of liste) if (!pre.dataset.mermaid) rendre(pre).catch(() => {});
}

const STYLE = `
.mermaid-rendu { margin: 8px 0; }
.mermaid-graphe { overflow-x: auto; padding: 8px; border: 1px solid var(--border, #ddd); border-radius: 8px; background: var(--surface, transparent); }
.mermaid-graphe svg { max-width: 100%; height: auto; display: block; margin: 0 auto; }
.mermaid-erreur { font-size: 12px; color: var(--muted, #888); margin-bottom: 4px; }
.mermaid-code > summary { font-size: 12px; color: var(--muted, #888); cursor: pointer; margin-top: 4px; }
`;

function demarrer() {
  if (!document.getElementById('mermaid-rendu-style')) {
    const st = document.createElement('style'); st.id = 'mermaid-rendu-style'; st.textContent = STYLE; document.head.appendChild(st);
  }
  parcourir(document.body);
  new MutationObserver(muts => { for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) parcourir(n); })
    .observe(document.body, { childList: true, subtree: true });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', demarrer); else demarrer();
export { parcourir, nettoyer };
