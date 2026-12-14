// Aperçu des fichiers bureautiques dans Jacquard (docs/bureautique.md) : classeurs (xlsx, ods, xls, Excel XML, csv,
// .classeur.yaml/json) en tableau à onglets, documents (docx, odt, doc) en page, présentations (pptx, odp, .diapos.md) en
// diapos, PDF en pages rendues par pdf.js (servi par Jacquard, sans CDN, sans script du PDF). UNE barre sobre par aperçu :
// position (page / diapo n sur N), zoom, exporter en…, voir le code (formats texte), télécharger.
// Sûreté : le serveur rend des données ; le HTML est construit ici avec tout échappé (web/bureautique-rendu.js).
import { esc, rendreClasseur, rendreDocument, rendrePresentation, CSS } from '/bureautique-rendu.js';

const TEXTE = /\.(xml|csv|tsv|json|ya?ml|md|typ)$/i;
const GERES = /\.(xlsx|xlsm|xls|ods|xml|csv|tsv|docx|doc|odt|rtf|pptx|ppt|odp|pdf|typ)$|\.classeur\.(json|ya?ml)$|\.diapos\.md$/i;
const NOMS_FORMATS = { xlsx: 'Excel (.xlsx)', ods: 'OpenDocument (.ods)', csv: 'CSV', pdf: 'PDF', 'classeur.json': 'Format de travail (.classeur.json)', docx: 'Word (.docx)', odt: 'OpenDocument (.odt)', md: 'Markdown (.md)', pptx: 'PowerPoint (.pptx)', 'diapos.md': 'Diapos Markdown' };
let n = 0, installe = false;

function installer() {
  if (installe) return; installe = true;
  const st = document.createElement('style'); st.textContent = CSS + CSS_BARRE; document.head.appendChild(st);
  document.addEventListener('click', e => {
    const o = e.target.closest('[data-bt-onglet]');
    if (o) { const c = document.getElementById(o.dataset.btCible); if (!c) return; c.querySelectorAll('[data-bt-onglet]').forEach(b => b.classList.toggle('on', b === o)); c.querySelectorAll('[data-bt-feuille]').forEach(f => { f.hidden = f.dataset.btFeuille !== o.dataset.btOnglet; }); return; }
    const z = e.target.closest('[data-bt-zoom]');
    if (z) { const a = z.closest('.bt-apercu'); zoomer(a, z.dataset.btZoom); return; }
    const oc = e.target.closest('[data-bt-chrome]');
    if (oc) { ouvrirDansChrome(oc.closest('.bt-apercu')); return; }
    const c = e.target.closest('[data-bt-code]');
    if (c) { const a = c.closest('.bt-apercu'); voirCode(a, c); return; }
  });
  document.addEventListener('change', e => {
    const f = e.target.closest('[data-bt-formules]');
    if (f) { const c = document.getElementById(f.dataset.btFormules); c?.querySelectorAll('td.bt-fx').forEach(td => { if (!td.dataset.v) td.dataset.v = td.textContent; td.textContent = f.checked ? td.title : td.dataset.v; }); return; }
    const x = e.target.closest('[data-bt-export]');
    if (x && x.value) exporter(x.closest('.bt-apercu'), x);
  });
  // Les aperçus sont insérés en HTML par l'interface : on prépare ceux qui apparaissent (PDF, suivi de position).
  new MutationObserver(() => document.querySelectorAll('.bt-apercu:not([data-pret])').forEach(preparer)).observe(document.body, { childList: true, subtree: true });
}

// Appelé par apercuFichier (web/app.js) ; null = pas un fichier bureautique (l'aperçu habituel s'en charge).
export async function apercuBureautique({ url, nom }) {
  if (!GERES.test(nom)) return null;
  installer();
  const id = `bt${++n}`;
  const proj = String(url).match(/^\/api\/projects\/([\w-]+)\/brut\?chemin=([^&]+)/);
  const dl = proj ? `${url}&telecharger=1` : url;
  const base = { id, url, nom, pid: proj?.[1] || '', chemin: proj ? decodeURIComponent(proj[2]) : '' };
  if (/\.pdf$/i.test(nom)) return cadre(base, { type: 'pdf', formats: [] }, `<div class="bt-pdfjs" data-bt-url="${esc(url)}"><p class="bt-note">Chargement du PDF…</p></div>`, dl);
  const o = await fetch(url + (url.includes('?') ? '&' : '?') + 'office=1').then(r => r.json()).catch(e => ({ error: e.message }));
  if (o.error) {
    if (/\.xml$/i.test(nom)) return null; // XML ordinaire : vue code habituelle
    return cadre(base, { formats: [] }, `<div class="card"><div class="card-h">Aperçu impossible</div><div class="card-s">${esc(o.error)}</div></div>`, dl);
  }
  let corps = '';
  if (o.type === 'classeur') corps = rendreClasseur(o, { id: `${id}-c` });
  else if (o.type === 'document') corps = `<div class="bt-fond">${rendreDocument(o.blocs)}</div>`;
  else if (o.type === 'presentation') corps = rendrePresentation(o);
  else if (o.type === 'typst') corps = '<p class="bt-note">Source Typst : « Exporter en PDF » pour le rendu, « Voir le code » pour la source.</p>';
  const note = o.source === 'excel-xml' ? '<p class="bt-info">Classeur au vieux format « Excel XML 2003 » : exporte-le en .xlsx pour un vrai fichier Excel.</p>' : '';
  return cadre(base, o, note + corps, dl);
}

function cadre(b, o, corps, dl) {
  const formats = (o.formats || []).map(f => `<option value="${esc(f)}">${esc(NOMS_FORMATS[f] || f)}</option>`).join('');
  const pos = o.type === 'pdf' ? '<span class="bt-pos" data-bt-pos>…</span>' : o.type === 'presentation' ? `<span class="bt-pos" data-bt-pos>1 / ${(o.diapos || []).length}</span>` : '';
  return `<div class="bt-apercu" id="${esc(b.id)}" data-type="${esc(o.type || '')}" data-url="${esc(b.url)}" data-pid="${esc(b.pid)}" data-chemin="${esc(b.chemin)}">
<div class="bt-barre-unique">${pos}<span class="bt-groupe"><button type="button" class="btn sm" data-bt-zoom="-" title="Réduire" aria-label="Réduire">−</button><span class="bt-zoom" data-bt-zval>100 %</span><button type="button" class="btn sm" data-bt-zoom="+" title="Agrandir" aria-label="Agrandir">+</button></span>
<span class="bt-esp"></span>${o.type === 'pdf' ? '<button type="button" class="btn sm" data-bt-chrome title="Ouvrir ce PDF dans Chrome">Ouvrir dans Chrome</button>' : ''}${formats && b.pid ? `<select class="bt-select" data-bt-export aria-label="Exporter en"><option value="">Exporter en…</option>${formats}</select>` : ''}${TEXTE.test(b.nom) ? '<button type="button" class="btn sm" data-bt-code>Voir le code</button>' : ''}<a class="btn sm" href="${esc(dl)}" download="${esc(b.nom.split('/').pop())}">Télécharger</a></div>
<div class="bt-msg" data-bt-msg hidden></div>
<div class="bt-corps" data-bt-corps>${corps}</div><div class="bt-source" data-bt-source hidden></div></div>`;
}

function zoomer(a, sens) {
  const z = Math.min(3, Math.max(0.4, (Number(a.dataset.zoom) || 1) * (sens === '+' ? 1.2 : 1 / 1.2)));
  a.dataset.zoom = z.toFixed(3);
  a.querySelector('[data-bt-zval]').textContent = `${Math.round(z * 100)} %`;
  if (a.dataset.type === 'pdf') rendrePdfZoom(a); else a.querySelector('[data-bt-corps]').style.zoom = z;
}
async function voirCode(a, b) {
  const src = a.querySelector('[data-bt-source]'), corps = a.querySelector('[data-bt-corps]');
  if (src.hidden) {
    if (!src.dataset.charge) { const t = await fetch(a.dataset.url).then(r => r.text()).catch(e => `⚠ ${e.message}`); src.innerHTML = `<div class="m-body bt-code"><pre><code>${esc(t.slice(0, 400000))}</code></pre></div>`; src.dataset.charge = '1'; }
    src.hidden = false; corps.hidden = true; b.textContent = 'Voir le rendu';
  } else { src.hidden = true; corps.hidden = false; b.textContent = 'Voir le code'; }
}
async function exporter(a, sel) {
  const format = sel.value; sel.value = '';
  const msg = a.querySelector('[data-bt-msg]'); msg.hidden = false; msg.textContent = `Conversion en ${NOMS_FORMATS[format] || format}…`;
  try {
    const r = await fetch(`/api/projects/${encodeURIComponent(a.dataset.pid)}/convertir?chemin=${encodeURIComponent(a.dataset.chemin)}&format=${encodeURIComponent(format)}`, { method: 'POST' });
    const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status);
    msg.innerHTML = `Créé à côté : <b>${esc(j.chemin)}</b> <button type="button" class="btn sm" data-bt-ouvrir>Ouvrir</button>`;
    msg.querySelector('[data-bt-ouvrir]').onclick = () => document.dispatchEvent(new CustomEvent('bt-ouvrir', { detail: { pid: a.dataset.pid, chemin: j.chemin } }));
  } catch (e) { msg.textContent = `Conversion impossible : ${e.message}`; }
}

// Position (page / diapo n sur N) d'après le défilement.
function suivrePosition(a, selecteur) {
  const pos = a.querySelector('[data-bt-pos]'); if (!pos) return;
  const el = () => [...a.querySelectorAll(selecteur)];
  const scroller = a.closest('#ap-b, .ex-view, #fx-view') || window;
  const maj = () => { const l = el(); if (!l.length) return; const h = (scroller === window ? window.innerHeight : scroller.getBoundingClientRect().bottom) ; let k = 0; l.forEach((x, i) => { if (x.getBoundingClientRect().top < h * 0.45) k = i; }); pos.textContent = `${k + 1} / ${l.length}`; };
  (scroller === window ? window : scroller).addEventListener('scroll', maj, { passive: true }); maj();
}
function preparer(a) {
  a.dataset.pret = '1';
  if (a.dataset.type === 'presentation') suivrePosition(a, '.bt-diapo-cadre');
  if (a.dataset.type === 'pdf') chargerPdf(a);
}

// ---------- PDF (pdf.js local) ----------
let pdfjs = null;
async function chargerPdf(a) {
  const boite = a.querySelector('.bt-pdfjs');
  try {
    if (!pdfjs) { pdfjs = await import('/vendor/pdfjs/pdf.min.mjs'); pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs'; }
    const data = await fetch(boite.dataset.btUrl).then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))));
    const doc = await pdfjs.getDocument({ data, isEvalSupported: false, enableXfa: false, disableFontFace: false, stopAtErrors: false }).promise;
    a._pdf = doc;
    const larg = Math.min(boite.clientWidth || 820, 900);
    const p1 = await doc.getPage(1); const v1 = p1.getViewport({ scale: 1 });
    a._base = larg / v1.width;
    boite.innerHTML = Array.from({ length: doc.numPages }, (_, i) => `<div class="bt-pdf-page" data-page="${i + 1}" style="width:${Math.round(v1.width * a._base)}px;height:${Math.round(v1.height * a._base)}px"></div>`).join('');
    const obs = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) dessinerPage(a, e.target); }), { root: a.closest('#ap-b') || null, rootMargin: '600px 0px' });
    boite.querySelectorAll('.bt-pdf-page').forEach(p => obs.observe(p));
    a._obs = obs;
    suivrePosition(a, '.bt-pdf-page');
  } catch (e) { boite.innerHTML = `<p class="bt-note">PDF illisible : ${esc(e.message)}</p>`; }
}
async function dessinerPage(a, div) {
  const z = (Number(a.dataset.zoom) || 1) * a._base;
  if (div.dataset.z === String(z)) return; div.dataset.z = String(z);
  const page = await a._pdf.getPage(Number(div.dataset.page));
  const v = page.getViewport({ scale: z }), r = window.devicePixelRatio || 1;
  const c = document.createElement('canvas'); c.width = Math.floor(v.width * r); c.height = Math.floor(v.height * r);
  c.style.width = `${Math.floor(v.width)}px`; c.style.height = `${Math.floor(v.height)}px`;
  div.style.width = c.style.width; div.style.height = c.style.height;
  await page.render({ canvasContext: c.getContext('2d'), viewport: v, transform: r !== 1 ? [r, 0, 0, r, 0, 0] : null }).promise;
  const liens = await calqueLiens(a, page, v).catch(() => null); // un lien illisible n'empêche jamais la page de s'afficher
  div.replaceChildren(c, ...(liens ? [liens] : []));
}
// Liens du PDF (annotations « Link » lues par pdf.js) : un <a> posé sur la zone de chaque lien. Lien web → nouvel onglet
// (l'appli de bureau l'ouvre dans le navigateur du PC) ; lien interne → saut à la page dans l'aperçu. Seuls http(s) et
// mailto sont gardés ; aucun script ni action du PDF n'est exécuté.
const LIEN_SUR = /^(https?:|mailto:)/i;
async function calqueLiens(a, page, v) {
  let ann = [];
  try { ann = await page.getAnnotations({ intent: 'display' }); } catch { return null; }
  const calque = document.createElement('div'); calque.className = 'bt-pdf-liens';
  for (const x of ann) {
    if (x.subtype !== 'Link' || !Array.isArray(x.rect)) continue;
    const el = document.createElement('a'); el.className = 'bt-pdf-lien';
    if (x.url && LIEN_SUR.test(x.url)) { el.href = x.url; el.target = '_blank'; el.rel = 'noopener noreferrer'; el.title = x.url; }
    else if (x.dest) { el.href = '#'; el.dataset.btDest = '1'; el.title = 'Aller à la page'; el.addEventListener('click', e => { e.preventDefault(); allerDest(a, x.dest); }); }
    else continue;
    const [x1, y1] = v.convertToViewportPoint(x.rect[0], x.rect[1]), [x2, y2] = v.convertToViewportPoint(x.rect[2], x.rect[3]);
    el.style.cssText = `left:${Math.min(x1, x2)}px;top:${Math.min(y1, y2)}px;width:${Math.abs(x2 - x1)}px;height:${Math.abs(y2 - y1)}px`;
    calque.appendChild(el);
  }
  return calque.childElementCount ? calque : null;
}
async function allerDest(a, dest) {
  try {
    const d = typeof dest === 'string' ? await a._pdf.getDestination(dest) : dest;
    if (!Array.isArray(d) || d[0] == null) return;
    const i = typeof d[0] === 'object' ? await a._pdf.getPageIndex(d[0]) : Number(d[0]);
    a.querySelector(`.bt-pdf-page[data-page="${i + 1}"]`)?.scrollIntoView({ block: 'start' });
  } catch { /* destination illisible : rien */ }
}

// « Ouvrir dans Chrome » : appli de bureau → le fichier est copié sur le PC puis ouvert dans Chrome ; navigateur →
// nouvel onglet (même session).
async function ouvrirDansChrome(a) {
  const msg = a.querySelector('[data-bt-msg]');
  const d = window.jacquardDesktop;
  if (d?.ouvrirDansChrome && a.dataset.pid && a.dataset.chemin) {
    msg.hidden = false; msg.textContent = 'Ouverture dans Chrome…';
    try { const r = await d.ouvrirDansChrome(a.dataset.pid, a.dataset.chemin); msg.textContent = r?.avec === 'defaut' ? 'Chrome introuvable : ouvert avec l’application par défaut.' : 'Ouvert dans Chrome.'; setTimeout(() => { msg.hidden = true; }, 4000); }
    catch (e) { msg.textContent = `Ouverture impossible : ${String(e?.message || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '')}`; }
    return;
  }
  window.open(a.dataset.url, '_blank', 'noopener');
}
async function rendrePdfZoom(a) {
  if (!a._pdf) return;
  const z = (Number(a.dataset.zoom) || 1) * a._base;
  for (const div of a.querySelectorAll('.bt-pdf-page')) {
    const page = await a._pdf.getPage(Number(div.dataset.page)); const v = page.getViewport({ scale: z });
    div.style.width = `${Math.floor(v.width)}px`; div.style.height = `${Math.floor(v.height)}px`; div.dataset.z = ''; div.replaceChildren();
    const b = div.getBoundingClientRect(); if (b.bottom > -600 && b.top < innerHeight + 600) dessinerPage(a, div);
  }
}

const CSS_BARRE = `
.bt-apercu{display:flex;flex-direction:column;gap:8px}
.bt-barre-unique{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 8px;background:var(--surface,var(--o-surface,#fff));border:1px solid var(--border,#ddd);border-radius:var(--r,8px)}
.bt-barre-unique>*{flex:0 0 auto;align-self:center}
.bt-groupe{display:inline-flex;align-items:center;gap:4px}.bt-zoom{min-width:46px;text-align:center;font-size:12px;color:var(--muted,#666)}
.bt-pos{font-size:12px;color:var(--muted,#666);min-width:52px;font-variant-numeric:tabular-nums}
.bt-select{font:inherit;font-size:12px;padding:3px 6px;border:1px solid var(--border,#ccc);border-radius:6px;background:transparent;color:inherit}
.bt-msg{font-size:13px;padding:6px 10px;border-radius:6px;background:var(--o-surface,rgba(127,127,127,.08))}
.bt-info{font-size:13px;color:var(--muted,#666);margin:0 0 6px}
.bt-fond{background:rgba(127,127,127,.08);padding:20px 8px;border-radius:8px}
.bt-pdfjs{display:flex;flex-direction:column;align-items:center;gap:12px;padding:8px 0}
.bt-pdf-page{position:relative;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.25);max-width:none}
.bt-pdf-liens{position:absolute;inset:0;pointer-events:none}
.bt-pdf-lien{position:absolute;display:block;pointer-events:auto;cursor:pointer;border-radius:2px}
.bt-pdf-lien:hover{background:rgba(255,200,0,.22);outline:1px solid rgba(255,170,0,.6)}
.bt-pdf-page canvas{display:block}
`;

// Markdown (rendu par l'interface elle-même) : seulement la barre « Exporter en… / Télécharger » au-dessus.
export function barreMarkdown({ url, nom }) {
  installer();
  const proj = String(url).match(/^\/api\/projects\/([\w-]+)\/brut\?chemin=([^&]+)/);
  if (!proj) return '';
  const id = `bt${++n}`;
  const formats = ['docx', 'odt', 'pdf'].map(f => `<option value="${f}">${esc(NOMS_FORMATS[f])}</option>`).join('');
  return `<div class="bt-apercu" id="${id}" data-type="markdown" data-url="${esc(url)}" data-pid="${esc(proj[1])}" data-chemin="${esc(decodeURIComponent(proj[2]))}"><div class="bt-barre-unique"><span class="bt-esp"></span><select class="bt-select" data-bt-export aria-label="Exporter en"><option value="">Exporter en…</option>${formats}</select><a class="btn sm" href="${esc(url)}&telecharger=1" download="${esc(nom.split('/').pop())}">Télécharger</a></div><div class="bt-msg" data-bt-msg hidden></div></div>`;
}
