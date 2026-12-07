// Composants de chat tout faits (02/12, demande de l’utilisateur : « des outils déjà préconçus » que n'importe quel agent peut
// mettre dans le chat au lieu de tout recoder, à commencer par les recherches de produits façon ChatGPT, en mieux).
// L'agent écrit un bloc de code dont la langue nomme le composant et dont le contenu est du JSON :
//   ```produits   { "produits": [ { "nom", "prix", "lien", "image"?, "points"?, "valeurs"?, "liens"? } ], "criteres"?, "choix"? }
//   ```liens      { "liens": [ { "titre", "url", "description"? } ] }            (ou directement la liste)
//   ```etapes     { "etapes": [ { "titre", "texte"?, "fait"? } ] }                (ou directement la liste)
//   ```reco       { "titre", "texte", "lien"?, "image"?, "prix"? }               (recommandation mise en avant)
// Marche quel que soit le moteur (Claude, Gemini, Codex, Qwen) : c'est du texte, rendu ici, à hauteur réelle, sans
// barre de défilement interne. Comme web/mermaid-rendu.js : md() (web/app.js) produit <pre data-lang="…"><code>…</code>
// </pre> (texte échappé) ; ce module le repère (MutationObserver) et le remplace à l'écran. JSON illisible : le texte reste.
// Sûreté : tout texte passe par esc(), seuls les liens http(s) sont gardés, les images passent par /api/vignette
// (server/vignettes.mjs : Jacquard va chercher l'image, le navigateur ne contacte aucun site tiers).
// Catalogue pour les agents : docs/composants-chat.md (résumé dans prompts/jacquard.md).

export const TYPES = ['produits', 'liens', 'etapes', 'reco'];
const SEL = TYPES.map(t => `pre[data-lang="${t}"]`).join(',');
const ETAT = new Map(); // empreinte de la source → { vue, tri } (le rendu en direct redessine le bloc sans perdre le choix)

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const url = u => { try { const x = new URL(String(u || '').trim()); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
const site = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const liste = v => Array.isArray(v) ? v : v == null || v === '' ? [] : [v];
const vignette = (image, lien) => { const s = url(image) || url(lien); return s ? `/api/vignette?u=${encodeURIComponent(s)}` : ''; };
const initiale = nom => esc((String(nom || '?').trim()[0] || '?').toUpperCase());
// Nombre d'une valeur affichée : « 387,50 € » → 387.5 ; « 100 / 80 faces/min » → 100 ; « Dès ~169 € » → 169.
export function nombre(v) {
  if (typeof v === 'number') return v;
  const m = String(v ?? '').replace(/ | /g, ' ').match(/-?\d[\d ]*(?:[.,]\d+)?/);
  return m ? Number(m[0].replace(/ /g, '').replace(',', '.')) : NaN;
}
function empreinte(s) { let h = 5381; for (const c of s) h = (h * 33 + c.charCodeAt(0)) | 0; return (h >>> 0).toString(36); }

// JSON tolérant : virgules finales, guillemets typographiques autour des clés, commentaires // en début de ligne.
export function lireJSON(src) {
  const t = String(src).trim();
  try { return JSON.parse(t); } catch {}
  const t2 = t.replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1').replace(/[“”]/g, '"');
  return JSON.parse(t2);
}

const lienNomme = (l, cls = '') => {
  const u = url(l?.url || l?.lien || l); if (!u) return '';
  const nom = (typeof l === 'object' && (l.nom || l.titre)) || site(u);
  return `<a class="${cls}" href="${esc(u)}" target="_blank" rel="noopener" title="${esc(u)}">${esc(nom)}</a>`;
};
const img = (image, lien, nom, cls) => {
  const s = vignette(image, lien);
  return `<span class="${cls}" data-initiale="${initiale(nom)}">${s ? `<img src="${esc(s)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>`;
};

// ---------- produits ----------
function normaliserProduits(d) {
  const produits = liste(Array.isArray(d) ? d : d.produits || d.items).filter(p => p && typeof p === 'object' && p.nom);
  // Critères : donnés (clé, nom, unité, mieux) ou déduits des clés de « valeurs ».
  let criteres = liste(d.criteres).map(c => typeof c === 'string' ? { cle: c, nom: c } : c).filter(c => c && c.cle);
  if (!criteres.length) { const vus = new Set(); for (const p of produits) for (const k of Object.keys(p.valeurs || {})) if (!vus.has(k)) { vus.add(k); criteres.push({ cle: k, nom: k }); } }
  criteres = criteres.slice(0, 6);
  let choix = d.choix ?? d.recommande;
  if (typeof choix === 'string') choix = produits.findIndex(p => p.nom === choix);
  if (choix == null || choix < 0) choix = produits.findIndex(p => p.choix || p.recommande);
  return { titre: d.titre || '', produits, criteres, choix: choix >= 0 ? choix : -1, note: d.note || '' };
}
function trier(produits, tri, criteres) {
  const l = produits.map((p, i) => ({ p, i }));
  if (!tri || tri === 'ordre') return l;
  const [cle, sens] = tri.split(':');
  const val = x => cle === 'prix' ? nombre(x.p.prix) : nombre(x.p.valeurs?.[cle]);
  const c = criteres.find(c => c.cle === cle);
  const haut = sens ? sens === 'desc' : (c?.mieux || 'haut') === 'haut' && cle !== 'prix';
  return l.sort((a, b) => { const va = val(a), vb = val(b); if (isNaN(va)) return 1; if (isNaN(vb)) return -1; return haut ? vb - va : va - vb; });
}
function rendreProduits(d, etat) {
  const D = normaliserProduits(d);
  if (!D.produits.length) throw new Error('aucun produit (il faut au moins « nom »)');
  // Carrousel façon Google Shopping (03/12) : par défaut dès 5 offres, ou si l'agent le demande ("vue": "carrousel").
  const vue = etat.vue || d.vue || (D.produits.length >= 5 ? 'carrousel' : 'cartes');
  const options = [['ordre', 'Ordre conseillé'], ['prix:asc', 'Prix croissant'], ['prix:desc', 'Prix décroissant'], ...D.criteres.filter(c => D.produits.some(p => !isNaN(nombre(p.valeurs?.[c.cle])))).map(c => [c.cle, `${c.nom}${c.mieux === 'bas' ? ' (le plus bas)' : ' (le meilleur)'}`])];
  const tri = options.some(o => o[0] === etat.tri) ? etat.tri : 'ordre';
  const l = trier(D.produits, tri, D.criteres);
  const badge = i => i === D.choix ? '<span class="cc-badge">Mon choix</span>' : '';
  const liens = p => [lienNomme({ url: p.lien, nom: p.lien_nom || `Voir sur ${site(url(p.lien)) || 'le site'}` }, 'cc-l1'), ...liste(p.liens).map(x => lienNomme(x))].filter(Boolean).join('<span class="cc-sep">·</span>');
  const valeur = (p, c) => { const v = p.valeurs?.[c.cle]; return v == null || v === '' ? '—' : esc(v) + (c.unite && !isNaN(Number(v)) ? ` ${esc(c.unite)}` : ''); };
  const entete = `<div class="cc-barre">${D.titre ? `<span class="cc-titre">${esc(D.titre)}</span>` : `<span class="cc-titre">${D.produits.length} produit${D.produits.length > 1 ? 's' : ''}</span>`}
    <span class="cc-outils"><label class="cc-tri">Trier <select data-cc-tri>${options.map(([v, n]) => `<option value="${esc(v)}"${v === tri ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
    <span class="cc-vues" role="group" aria-label="Affichage"><button type="button" data-cc-vue="carrousel" aria-pressed="${vue === 'carrousel'}">Carrousel</button><button type="button" data-cc-vue="cartes" aria-pressed="${vue === 'cartes'}">Cartes</button><button type="button" data-cc-vue="tableau" aria-pressed="${vue === 'tableau'}">Tableau</button></span></span></div>`;
  let corps;
  const etoiles = p => { const n = nombre(p.note); if (isNaN(n)) return ''; const sur = nombre(p.note_max) || 5, x = Math.round(n / sur * 5 * 2) / 2; return `<span class="cc-etoiles" title="${esc(n)} sur ${esc(sur)}">${'★'.repeat(Math.floor(x))}${x % 1 ? '⯪' : ''}<span class="cc-et-vides">${'★'.repeat(5 - Math.ceil(x))}</span></span>${p.avis != null ? ` <span class="cc-mut">(${esc(p.avis)})</span>` : ''}`; };
  if (vue === 'carrousel') {
    const corpsC = `<div class="cc-carrousel"><button type="button" class="cc-fl cc-fl-g" data-cc-fl="-1" aria-label="Précédents">‹</button><div class="cc-rang" tabindex="0">${l.map(({ p, i }) => { const u = url(p.lien); return `<a class="cc-of${i === D.choix ? ' cc-choisi' : ''}" href="${esc(u || '#')}" target="_blank" rel="noopener" title="${esc(p.nom)}">
      ${img(p.image, p.lien, p.nom, 'cc-vig cc-vig-of')}${p.promo || p.prix_barre ? `<span class="cc-promo">${esc(p.promo || 'Promo')}</span>` : ''}${i === D.choix ? '<span class="cc-promo cc-promo-choix">Mon choix</span>' : ''}${p.retrait ? `<span class="cc-lieu">📍 ${esc(p.retrait_lieu || p.retrait)}</span>` : ''}
      <span class="cc-of-nom">${esc(p.nom)}</span>
      <span class="cc-of-prix${p.prix_barre ? ' cc-baisse' : ''}">${esc(p.prix ?? '')}${p.prix_barre ? ` <s>${esc(p.prix_barre)}</s>` : ''}</span>
      ${p.vendeur ? `<span class="cc-of-v">${esc(p.vendeur)}</span>` : u ? `<span class="cc-of-v">${esc(site(u))}</span>` : ''}
      ${p.port ? `<span class="cc-of-l">${/gratuit|offert|^0([,.]0+)?\s*€?$/i.test(String(p.port)) ? '🚚 Livraison gratuite' : `+ ${esc(p.port)} de port`}</span>` : ''}
      ${p.retrait ? `<span class="cc-of-l">🏬 ${esc(p.retrait)}</span>` : p.stock ? `<span class="cc-of-l">${esc(p.stock)}</span>` : ''}
      ${p.note != null ? `<span class="cc-of-l">${etoiles(p)}</span>` : ''}
    </a>`; }).join('')}</div><button type="button" class="cc-fl cc-fl-d" data-cc-fl="1" aria-label="Suivants">›</button></div>`;
    return `${entete}${corpsC}${D.note ? `<p class="cc-note">${esc(D.note)}</p>` : ''}`;
  }
  if (vue === 'tableau') {
    corps = `<div class="cc-tab-boite"><table class="cc-tab"><thead><tr><th></th><th>Modèle</th><th class="cc-num">Prix</th>${D.criteres.map(c => `<th>${esc(c.nom)}</th>`).join('')}<th>Liens</th></tr></thead><tbody>${l.map(({ p, i }) => `<tr class="${i === D.choix ? 'cc-choisi' : ''}"><td class="cc-td-img">${img(p.image, p.lien, p.nom, 'cc-vig cc-vig-s')}</td><td><strong>${esc(p.nom)}</strong>${badge(i)}${p.resume ? `<div class="cc-mut">${esc(p.resume)}</div>` : ''}</td><td class="cc-num"><strong>${esc(p.prix ?? '—')}</strong>${p.prix_note ? `<div class="cc-mut">${esc(p.prix_note)}</div>` : ''}</td>${D.criteres.map(c => `<td>${valeur(p, c)}</td>`).join('')}<td class="cc-liens">${liens(p)}</td></tr>`).join('')}</tbody></table></div>`;
  } else {
    corps = `<div class="cc-grille">${l.map(({ p, i }) => `<article class="cc-carte${i === D.choix ? ' cc-choisi' : ''}">
      <a class="cc-carte-img" href="${esc(url(p.lien) || '#')}" target="_blank" rel="noopener" tabindex="-1">${img(p.image, p.lien, p.nom, 'cc-vig')}</a>
      <div class="cc-carte-c">${badge(i)}<div class="cc-nom">${esc(p.nom)}</div>
      <div class="cc-prix">${esc(p.prix ?? '')}${p.prix_note ? ` <span class="cc-mut">${esc(p.prix_note)}</span>` : ''}</div>
      ${p.resume ? `<div class="cc-resume">${esc(p.resume)}</div>` : ''}
      ${D.criteres.some(c => p.valeurs?.[c.cle] != null) ? `<dl class="cc-vals">${D.criteres.filter(c => p.valeurs?.[c.cle] != null).map(c => `<dt>${esc(c.nom)}</dt><dd>${valeur(p, c)}</dd>`).join('')}</dl>` : ''}
      ${liste(p.points).length ? `<ul class="cc-points">${liste(p.points).slice(0, 5).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${liste(p.contre).length ? `<ul class="cc-points cc-contre">${liste(p.contre).slice(0, 3).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      <div class="cc-liens">${liens(p)}</div></div></article>`).join('')}</div>`;
  }
  return `${entete}${corps}${D.note ? `<p class="cc-note">${esc(D.note)}</p>` : ''}`;
}

// ---------- liens ----------
function rendreLiens(d) {
  const l = liste(Array.isArray(d) ? d : d.liens).map(x => typeof x === 'string' ? { url: x } : x).filter(x => url(x?.url || x?.lien));
  if (!l.length) throw new Error('aucun lien http(s)');
  return `${d.titre ? `<div class="cc-barre"><span class="cc-titre">${esc(d.titre)}</span></div>` : ''}<div class="cc-liens-l">${l.map(x => { const u = url(x.url || x.lien); return `<a class="cc-lien-c" href="${esc(u)}" target="_blank" rel="noopener" title="${esc(u)}">${img(x.image, u, x.titre || site(u), 'cc-vig cc-vig-s')}<span class="cc-lien-t"><strong>${esc(x.titre || x.nom || site(u))}</strong><span class="cc-mut">${esc(site(u))}${x.description ? ` · ${esc(x.description)}` : ''}</span></span></a>`; }).join('')}</div>`;
}

// ---------- étapes ----------
function rendreEtapes(d) {
  const l = liste(Array.isArray(d) ? d : d.etapes).map(x => typeof x === 'string' ? { titre: x } : x).filter(x => x?.titre);
  if (!l.length) throw new Error('aucune étape');
  return `${d.titre ? `<div class="cc-barre"><span class="cc-titre">${esc(d.titre)}</span></div>` : ''}<ol class="cc-etapes">${l.map((x, i) => `<li class="${x.fait ? 'cc-fait' : ''}"><span class="cc-num-e">${x.fait ? '✓' : i + 1}</span><div><strong>${esc(x.titre)}</strong>${x.texte ? `<div class="cc-mut">${esc(x.texte)}</div>` : ''}${x.lien ? ` ${lienNomme({ url: x.lien, nom: x.lien_nom })}` : ''}</div></li>`).join('')}</ol>`;
}

// ---------- recommandation ----------
function rendreReco(d) {
  if (!d?.titre) throw new Error('« titre » manquant');
  return `<div class="cc-reco">${d.image || d.lien ? img(d.image, d.lien, d.titre, 'cc-vig') : ''}<div><div class="cc-reco-t"><span class="cc-badge">${esc(d.etiquette || 'Recommandé')}</span> <strong>${esc(d.titre)}</strong>${d.prix ? ` <span class="cc-prix">${esc(d.prix)}</span>` : ''}</div>${d.texte ? `<div>${esc(d.texte)}</div>` : ''}<div class="cc-liens">${[d.lien ? lienNomme({ url: d.lien, nom: d.lien_nom }) : '', ...liste(d.liens).map(x => lienNomme(x))].filter(Boolean).join('<span class="cc-sep">·</span>')}</div></div></div>`;
}

const RENDUS = { produits: rendreProduits, liens: rendreLiens, etapes: rendreEtapes, reco: rendreReco };

function dessiner(boite) {
  const { type, src, cle } = boite._cc;
  const etat = ETAT.get(cle) || {};
  try { boite.innerHTML = RENDUS[type](lireJSON(src), etat); boite.dataset.cc = 'fait'; }
  catch (e) {
    boite.dataset.cc = 'erreur';
    boite.innerHTML = `<div class="cc-erreur">Composant « ${esc(type)} » non affiché (${esc(String(e?.message || e).split('\n')[0].slice(0, 160))}). Le texte est ci-dessous.</div><pre><code>${esc(src)}</code></pre>`;
  }
}

function rendre(pre) {
  const type = pre.dataset.lang;
  const src = pre.querySelector('code')?.textContent ?? pre.textContent ?? '';
  const cle = type + empreinte(src);
  const boite = document.createElement('div');
  boite.className = `cc cc-t-${type}`;
  boite._cc = { type, src, cle };
  pre.replaceWith(boite);
  dessiner(boite);
}

export function parcourir(racine) {
  const l = racine.matches?.(SEL) ? [racine] : [...(racine.querySelectorAll?.(SEL) || [])];
  for (const pre of l) rendre(pre);
}

document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-cc-vue]'); if (!b) return;
  const boite = b.closest('.cc'); if (!boite?._cc) return;
  ETAT.set(boite._cc.cle, { ...(ETAT.get(boite._cc.cle) || {}), vue: b.dataset.ccVue }); dessiner(boite);
});
document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-cc-fl]'); if (!b) return;
  const r = b.parentElement.querySelector('.cc-rang'); r?.scrollBy({ left: Number(b.dataset.ccFl) * r.clientWidth * 0.85, behavior: 'smooth' });
});
document.addEventListener('change', e => {
  const s = e.target.closest?.('[data-cc-tri]'); if (!s) return;
  const boite = s.closest('.cc'); if (!boite?._cc) return;
  ETAT.set(boite._cc.cle, { ...(ETAT.get(boite._cc.cle) || {}), tri: s.value }); dessiner(boite);
});

const STYLE = `
.cc { margin: 10px 0; font-size: 13.5px; }
.cc-barre { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.cc-titre { font-weight: 600; }
.cc-outils { display: inline-flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 12.5px; color: var(--muted, #888); }
.cc-tri select { margin-left: 4px; font: inherit; color: var(--text, inherit); background: var(--surface, transparent); border: 1px solid var(--border-2, #ccc); border-radius: 6px; padding: 2px 4px; }
.cc-vues { display: inline-flex; border: 1px solid var(--border-2, #ccc); border-radius: 6px; overflow: hidden; }
.cc-vues button { font: inherit; padding: 2px 9px; background: transparent; color: var(--muted, #888); border: 0; cursor: pointer; }
.cc-vues button[aria-pressed="true"] { background: var(--accent-faint, rgba(100,140,255,.15)); color: var(--text, inherit); }
.cc-grille { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 10px; }
.cc-carte { display: flex; flex-direction: column; border: 1px solid var(--border, #ddd); border-radius: 10px; overflow: hidden; background: var(--surface, transparent); }
.cc-carte.cc-choisi, .cc-tab tr.cc-choisi td { border-color: var(--accent, #58f); }
.cc-carte.cc-choisi { box-shadow: 0 0 0 1px var(--accent, #58f); }
.cc-carte-img { display: block; background: #fff; }
.cc-vig { position: relative; display: flex; align-items: center; justify-content: center; width: 100%; height: 120px; overflow: hidden; background: #fff; flex: none; }
.cc-vig::before { content: attr(data-initiale); font-size: 34px; font-weight: 700; color: #b9bfcc; }
.cc-vig img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; padding: 6px; box-sizing: border-box; background: #fff; }
.cc-vig-s { width: 44px; height: 44px; border-radius: 8px; border: 1px solid var(--border, #ddd); }
.cc-vig-s::before { font-size: 17px; }
.cc-vig-s img { padding: 3px; }
.cc-carte-c { padding: 9px 11px 11px; display: flex; flex-direction: column; gap: 4px; flex: 1; }
.cc-nom { font-weight: 600; line-height: 1.3; }
.cc-prix { font-size: 15px; font-weight: 700; color: var(--accent, #58f); }
.cc-mut { color: var(--muted, #888); font-size: 12px; font-weight: 400; }
.cc-resume { font-size: 12.5px; color: var(--text-2, inherit); }
.cc-vals { display: grid; grid-template-columns: auto 1fr; gap: 1px 8px; margin: 2px 0; font-size: 12.5px; }
.cc-vals dt { color: var(--muted, #888); } .cc-vals dd { margin: 0; font-weight: 600; }
.cc-points { margin: 2px 0; padding-left: 16px; font-size: 12.5px; } .cc-points li { margin: 1px 0; }
.cc-contre li::marker { content: '− '; color: var(--muted, #888); }
.cc-liens { margin-top: auto; padding-top: 4px; font-size: 12.5px; }
.cc-liens a { text-decoration: none; } .cc-liens a:hover { text-decoration: underline; }
.cc-sep { color: var(--muted, #888); margin: 0 5px; }
.cc-badge { display: inline-block; align-self: flex-start; font-size: 11px; font-weight: 600; padding: 1px 7px; border-radius: 10px; background: var(--accent, #58f); color: #fff; margin-right: 4px; }
.cc-tab-boite { overflow-x: auto; }
.cc-tab { border-collapse: collapse; width: 100%; font-size: 13px; }
.cc-tab th { text-align: left; font-weight: 600; font-size: 12px; color: var(--muted, #888); padding: 4px 8px; border-bottom: 1px solid var(--border-2, #ccc); }
.cc-tab td { padding: 7px 8px; border-bottom: 1px solid var(--border, #ddd); vertical-align: top; }
.cc-tab .cc-num { text-align: right; white-space: nowrap; }
.cc-tab .cc-badge { margin-left: 6px; }
.cc-td-img { width: 46px; }
.cc-note { margin: 8px 0 0; color: var(--muted, #888); font-size: 12.5px; }
.cc-liens-l { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 8px; }
.cc-lien-c { display: flex; gap: 10px; align-items: center; padding: 7px 9px; border: 1px solid var(--border, #ddd); border-radius: 10px; text-decoration: none; color: inherit; background: var(--surface, transparent); }
.cc-lien-c:hover { border-color: var(--accent, #58f); }
.cc-lien-t { display: flex; flex-direction: column; min-width: 0; } .cc-lien-t > * { overflow: hidden; text-overflow: ellipsis; }
.cc-etapes { list-style: none; padding: 0; margin: 0; }
.cc-etapes li { display: flex; gap: 10px; padding: 6px 0; }
.cc-num-e { flex: none; width: 22px; height: 22px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; background: var(--accent-faint, rgba(100,140,255,.15)); color: var(--accent, #58f); }
.cc-fait .cc-num-e { background: var(--accent, #58f); color: #fff; }
.cc-reco { display: flex; gap: 12px; align-items: center; padding: 10px 12px; border: 1px solid var(--accent, #58f); border-radius: 10px; background: var(--accent-faint, rgba(100,140,255,.08)); }
.cc-reco > .cc-vig { width: 84px; height: 84px; border-radius: 8px; }
.cc-reco-t { margin-bottom: 3px; }
.cc-erreur { font-size: 12px; color: var(--muted, #888); margin-bottom: 4px; }
.cc-carrousel { position: relative; }
.cc-rang { display: flex; gap: 8px; overflow-x: auto; scroll-snap-type: x proximity; padding: 2px 2px 6px; scrollbar-width: thin; }
.cc-of { position: relative; flex: 0 0 158px; scroll-snap-align: start; display: flex; flex-direction: column; gap: 2px; border: 1px solid var(--border, #ddd); border-radius: 10px; overflow: hidden; background: var(--surface, transparent); color: inherit; text-decoration: none; font-size: 12.5px; padding-bottom: 8px; }
.cc-of:hover { border-color: var(--accent, #58f); }
.cc-of.cc-choisi { box-shadow: 0 0 0 1px var(--accent, #58f); border-color: var(--accent, #58f); }
.cc-of > * { padding: 0 9px; }
.cc-of > .cc-vig-of { padding: 0; height: 150px; margin-bottom: 5px; }
.cc-promo { position: absolute; top: 6px; left: 6px; padding: 1px 6px !important; font-size: 10.5px; font-weight: 700; border-radius: 4px; background: #111; color: #fff; text-transform: uppercase; }
.cc-promo-choix { left: auto; right: 6px; background: var(--accent, #58f); }
.cc-lieu { position: absolute; top: 124px; left: 6px; padding: 1px 6px !important; font-size: 11px; border-radius: 10px; background: rgba(0,0,0,.65); color: #fff; }
.cc-of-nom { color: var(--accent, #58f); line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 2.6em; }
.cc-of-prix { font-weight: 700; font-size: 14px; }
.cc-of-prix.cc-baisse { color: #2e9e5b; }
.cc-of-prix s { color: var(--muted, #888); font-weight: 400; font-size: 12px; }
.cc-of-v { font-weight: 600; }
.cc-of-l { color: var(--muted, #888); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cc-etoiles { color: #f5a623; letter-spacing: -1px; } .cc-et-vides { color: var(--border-2, #ccc); }
.cc-fl { position: absolute; top: 62px; z-index: 2; width: 30px; height: 30px; border-radius: 50%; border: 1px solid var(--border-2, #ccc); background: var(--surface, #fff); color: var(--text, #111); font-size: 18px; line-height: 1; cursor: pointer; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
.cc-fl-g { left: -6px; } .cc-fl-d { right: -6px; }
@media (hover: none) { .cc-fl { display: none; } }
@media (max-width: 560px) { .cc-grille { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); } .cc-vig { height: 100px; } }
`;

function demarrer() {
  if (!document.getElementById('composants-chat-style')) {
    const st = document.createElement('style'); st.id = 'composants-chat-style'; st.textContent = STYLE; document.head.appendChild(st);
  }
  parcourir(document.body);
  new MutationObserver(muts => { for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) parcourir(n); })
    .observe(document.body, { childList: true, subtree: true });
}
if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', demarrer); else demarrer(); }
