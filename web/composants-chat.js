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

import { ic } from './icones.js'; // jeu d'icônes commun (V1 Jacquard)
export const TYPES = ['produits', 'liens', 'etapes', 'reco', 'sources'];
const SEL = TYPES.map(t => `pre[data-lang="${t}"]`).join(',');
const ETAT = new Map(); // empreinte de la source → { vue, tri } (le rendu en direct redessine le bloc sans perdre le choix)
const ETAT_LIEN = new Map(); // url → Promise<{ ok, mort, status, raison }> (cache côté navigateur)
const PARAMS_PISTAGE = /^(utm_[a-z0-9_]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid)$/i;

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const url = u => { try { const x = new URL(String(u || '').trim()); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
const site = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const liste = v => Array.isArray(v) ? v : v == null || v === '' ? [] : [v];
// Vignette (07/12) : l'image donnée puis la page du produit, essayées dans l'ordre par le serveur ; p=1 (produit) : le
// serveur refuse les bannières et logos de site (« les images étaient toutes les mêmes ») → vignette propre ici.
const vignette = (image, lien, produit = false) => {
  const l = [...new Set([url(image), url(lien)].filter(Boolean))];
  return l.length ? `/api/vignette?${produit ? 'p=1&' : ''}${l.map(u => `u=${encodeURIComponent(u)}`).join('&')}` : '';
};
// Initiales propres quand il n'y a pas de photo : « Radeon RX 9060 XT » → « RX », « Intel Arc B570 » → « AB ».
const initiale = nom => {
  const mots = String(nom || '?').replace(/[()[\],]/g, ' ').split(/\s+/).filter(m => /[a-z0-9]/i.test(m));
  const forts = mots.filter(m => /\d/.test(m) || (/^[A-Z]{2,}/.test(m) && m.length <= 5));
  const t = forts.length ? forts[0].replace(/[^a-z0-9]/gi, '').slice(0, 4) : mots.slice(0, 2).map(m => m[0]).join('');
  return esc((t || '?').toUpperCase());
};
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
const img = (image, lien, nom, cls, produit = true) => {
  const s = vignette(image, lien, produit);
  return `<span class="${cls}" data-initiale="${initiale(nom)}">${s ? `<img src="${esc(s)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>`;
};

// ---------- comparateurs (essai réel 07/12) ----------
// Un comparateur / guide d'achat / site de tests ne doit jamais être le lien principal d'achat d'un produit :
// si une offre marchande existe dans « offres », elle est promue en lien principal ; sinon le comparateur est rétrogradé dans « liens ».
export const COMPARATEURS_CONNUS = [
  'quechoisir.org', 'ledenicheur.fr', 'ledenicheur.com', 'idealo.fr', 'idealo.com', 'idealo.de', 'idealo.co.uk',
  'meilleurtest.fr', 'gpuprix.com', 'comparateur-gamer.fr', 'lesnumeriques.com', 'rtings.com',
  'frandroid.com', 'clubic.com', '01net.com', 'tomsguide.fr', 'tomshardware.fr', 'tomshardware.com',
  'touslesprix.com', 'kelkoo.fr', 'shopping.com', 'achetezfacile.com', 'monsieurprix.com',
  'prisjakt.nu', 'pricespy.co.uk', 'geizhals.de', 'geizhals.eu', 'camelcamelcamel.com', 'keepa.com',
  'test-achats.be', 'choisir.com', 'guide-achat.fr', 'comparatif.fr', 'lecomparateur.fr',
];
export function estComparateur(u) {
  const s = url(u);
  if (!s) return false;
  const h = site(s).toLowerCase();
  return COMPARATEURS_CONNUS.some(d => h === d || h.endsWith('.' + d));
}
function normaliserLienProduit(p) {
  const u = url(p.lien);
  if (!u || !estComparateur(u)) return p;
  const compSite = site(u);
  const offres = liste(p.offres);
  const idxMarchand = offres.findIndex(o => { const ou = url(o?.lien || o?.url); return ou && !estComparateur(ou); });
  const liensActuels = liste(p.liens);
  const deja = liensActuels.some(l => url(l?.url || l?.lien || l) === u);
  const liens = deja ? liensActuels : [...liensActuels, { nom: `Comparateur (${compSite})`, url: u }];
  if (idxMarchand >= 0) {
    const m = offres[idxMarchand];
    return {
      ...p,
      lien: url(m.lien || m.url),
      vendeur: m.vendeur || site(url(m.lien || m.url)) || p.vendeur,
      ...(p.prix == null && m.prix != null ? { prix: m.prix } : {}),
      offres: offres.filter((_, i) => i !== idxMarchand),
      liens,
      _comparateurPromu: compSite,
    };
  }
  const copie = { ...p, liens, _comparateurRetrograde: compSite };
  delete copie.lien;
  return copie;
}

// ---------- produits ----------
export function normaliserProduits(d) {
  const produits = liste(Array.isArray(d) ? d : d.produits || d.items).filter(p => p && typeof p === 'object' && p.nom).map(normaliserLienProduit);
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
export function rendreProduits(d, etat = {}) {
  const D = normaliserProduits(d);
  if (!D.produits.length) throw new Error('aucun produit (il faut au moins « nom »)');
  // Carrousel façon Google Shopping (03/12) : par défaut dès 5 offres, ou si l'agent le demande ("vue": "carrousel").
  // Vue « Boutique » (07/12, « une sorte d'Amazon intégré ») : par défaut dès 2 produits ; carrousel, cartes, tableau au choix.
  const vue = etat.vue || d.vue || (D.produits.length >= 2 ? 'boutique' : 'cartes');
  const options = [['ordre', 'Ordre conseillé'], ['prix:asc', 'Prix croissant'], ['prix:desc', 'Prix décroissant'], ...D.criteres.filter(c => D.produits.some(p => !isNaN(nombre(p.valeurs?.[c.cle])))).map(c => [c.cle, `${c.nom}${c.mieux === 'bas' ? ' (le plus bas)' : ' (le meilleur)'}`])];
  const tri = options.some(o => o[0] === etat.tri) ? etat.tri : 'ordre';
  const l = trier(D.produits, tri, D.criteres);
  const badge = i => i === D.choix ? '<span class="cc-badge">Mon choix</span>' : '';
  const liens = p => [lienNomme({ url: p.lien, nom: p.lien_nom || `Voir sur ${site(url(p.lien)) || 'le site'}` }, 'cc-l1'), ...liste(p.liens).map(x => lienNomme(x))].filter(Boolean).join('<span class="cc-sep">·</span>');
  const valeur = (p, c) => { const v = p.valeurs?.[c.cle]; return v == null || v === '' ? '—' : esc(v) + (c.unite && !isNaN(Number(v)) ? ` ${esc(c.unite)}` : ''); };
  const entete = `<div class="cc-barre">${D.titre ? `<span class="cc-titre">${esc(D.titre)}</span>` : `<span class="cc-titre">${D.produits.length} produit${D.produits.length > 1 ? 's' : ''}</span>`}
    <span class="cc-outils"><label class="cc-tri">Trier <select data-cc-tri>${options.map(([v, n]) => `<option value="${esc(v)}"${v === tri ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
    <span class="cc-vues" role="group" aria-label="Affichage"><button type="button" data-cc-vue="boutique" aria-pressed="${vue === 'boutique'}">Boutique</button><button type="button" data-cc-vue="carrousel" aria-pressed="${vue === 'carrousel'}">Carrousel</button><button type="button" data-cc-vue="cartes" aria-pressed="${vue === 'cartes'}">Cartes</button><button type="button" data-cc-vue="tableau" aria-pressed="${vue === 'tableau'}">Tableau</button></span></span></div>`;
  let corps;
  const etoiles = p => { const n = nombre(p.note); if (isNaN(n)) return ''; const sur = nombre(p.note_max) || 5, x = Math.round(n / sur * 5 * 2) / 2; return `<span class="cc-etoiles" title="${esc(n)} sur ${esc(sur)}">${'★'.repeat(Math.floor(x))}${x % 1 ? '⯪' : ''}<span class="cc-et-vides">${'★'.repeat(5 - Math.ceil(x))}</span></span>${p.avis != null ? ` <span class="cc-mut">(${esc(p.avis)})</span>` : ''}`; };
  if (vue === 'boutique') return entete + rendreBoutique(D, l, etat, { etoiles }) + (D.note ? `<p class="cc-note">${esc(D.note)}</p>` : '');
  if (vue === 'carrousel') {
    const corpsC = `<div class="cc-carrousel"><button type="button" class="cc-fl cc-fl-g" data-cc-fl="-1" aria-label="Précédents">‹</button><div class="cc-rang" tabindex="0">${l.map(({ p, i }) => { const u = url(p.lien); return `<a class="cc-of${i === D.choix ? ' cc-choisi' : ''}" href="${esc(u || '#')}" target="_blank" rel="noopener" title="${esc(p.nom)}">
      ${img(p.image, p.lien, p.nom, 'cc-vig cc-vig-of')}${p.promo || p.prix_barre ? `<span class="cc-promo">${esc(p.promo || 'Promo')}</span>` : ''}${i === D.choix ? '<span class="cc-promo cc-promo-choix">Mon choix</span>' : ''}${p.retrait ? `<span class="cc-lieu">📍 ${esc(p.retrait_lieu || p.retrait)}</span>` : ''}
      <span class="cc-of-nom">${esc(p.nom)}</span>
      <span class="cc-of-prix${p.prix_barre ? ' cc-baisse' : ''}">${esc(p.prix ?? '')}${p.prix_barre ? ` <s>${esc(p.prix_barre)}</s>` : ''}</span>
      ${p.vendeur ? `<span class="cc-of-v">${esc(p.vendeur)}</span>` : u ? `<span class="cc-of-v">${esc(site(u))}</span>` : ''}
      ${p.port ? `<span class="cc-of-l">${/gratuit|offert|^0([,.]0+)?\s*€?$/i.test(String(p.port)) ? ic('truck') + ' Livraison gratuite' : `+ ${esc(p.port)} de port`}</span>` : ''}
      ${p.retrait ? `<span class="cc-of-l">${ic('store')} ${esc(p.retrait)}</span>` : p.stock ? `<span class="cc-of-l">${esc(p.stock)}</span>` : ''}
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

// ---------- boutique (07/12) ----------
// Une vitrine façon Amazon dans le chat : grande photo, prix en gros, livraison, stock, vendeur, note, bouton « Voir chez
// <marchand> », autres offres du même produit, filtres (marchand, en stock, budget), « Pas intéressé » (cache la carte) et
// « Plus comme ça » (prépare la demande dans la zone de saisie, sans l'envoyer). Jacquard n'achète jamais : le bouton
// ouvre la page du marchand, l'achat se fait là-bas, par l’utilisateur.
const prixTexte = v => { const n = nombre(v); return isNaN(n) ? String(v ?? '') : n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' €'; };
const enStock = p => !/rupture|épuisé|indisponible|plus fabriqué|out ?of ?stock/i.test(String(p.stock ?? p.disponibilite ?? ''));
const vendeurDe = p => p.vendeur || site(url(p.lien)) || '';
function rendreBoutique(D, l, etat, { etoiles }) {
  const caches = new Set(etat.caches || []);
  const vendeurs = [...new Set(D.produits.map(vendeurDe).filter(Boolean))];
  const filtreV = etat.vendeur || '', stockSeul = !!etat.stock, budget = nombre(etat.budget);
  const prixOk = D.produits.map(p => nombre(p.prix)).filter(n => !isNaN(n));
  const moinsCher = prixOk.length >= 2 ? Math.min(...prixOk) : NaN;
  const visibles = l.filter(({ p, i }) => !caches.has(i) && (!filtreV || vendeurDe(p) === filtreV) && (!stockSeul || enStock(p)) && (isNaN(budget) || !(nombre(p.prix) > budget)));
  const aStock = D.produits.some(p => p.stock || p.disponibilite);
  const filtres = `<div class="cc-filtres">${vendeurs.length >= 2 ? `<span class="cc-puces"><button type="button" class="cc-puce" data-cc-f="vendeur" data-v="" aria-pressed="${!filtreV}">Tous</button>${vendeurs.map(v => `<button type="button" class="cc-puce" data-cc-f="vendeur" data-v="${esc(v)}" aria-pressed="${filtreV === v}">${esc(v)}</button>`).join('')}</span>` : ''}
    ${aStock ? `<label class="cc-f-l"><input type="checkbox" data-cc-f="stock"${stockSeul ? ' checked' : ''}> En stock</label>` : ''}
    ${prixOk.length >= 2 ? `<label class="cc-f-l">Budget max <input type="number" inputmode="numeric" min="0" step="10" data-cc-f="budget" value="${isNaN(budget) ? '' : esc(budget)}" placeholder="${esc(Math.ceil(Math.max(...prixOk)))}"> €</label>` : ''}
    ${caches.size ? `<button type="button" class="cc-lien-b" data-cc-f="reafficher">Réafficher ${caches.size} masqué${caches.size > 1 ? 's' : ''}</button>` : ''}</div>`;
  const tuile = ({ p, i }) => {
    const u = url(p.lien), n = nombre(p.prix), nb = nombre(p.prix_barre);
    const remise = !isNaN(n) && !isNaN(nb) && nb > n ? Math.round((1 - n / nb) * 100) : 0;
    const [ent, dec] = isNaN(n) ? [esc(p.prix ?? ''), ''] : prixTexte(n).replace(' €', '').split(',');
    // « ≈ 342 € », « dès 145 € » : le mot qui précède le nombre reste affiché (prix estimé ou minimum, pas exact).
    const avant = isNaN(n) ? '' : String(p.prix ?? '').split(/\d/)[0].trim();
    const port = p.port ? (/gratuit|offert|^0([,.]0+)?\s*€?$/i.test(String(p.port)) ? '<span class="cc-ok">Livraison gratuite</span>' : `+ ${esc(p.port)} de livraison`) : '';
    const stock = p.stock || p.disponibilite ? `<span class="${enStock(p) ? 'cc-ok' : 'cc-ko'}">${esc(p.stock || p.disponibilite)}</span>` : '';
    const autres = liste(p.offres).filter(o => o && (o.prix != null) && url(o.lien || o.url));
    const autresMin = autres.length ? Math.min(...autres.map(o => nombre(o.prix)).filter(x => !isNaN(x))) : NaN;
    const verdict = p.verdict ? `<span class="cc-pastille ${/bon|bas|affaire|top/i.test(p.verdict) ? 'cc-p-ok' : /attend|cher|haut/i.test(p.verdict) ? 'cc-p-att' : ''}">${esc(p.verdict)}</span>` : '';
    const blocImg = u ? `<a href="${esc(u)}" target="_blank" rel="noopener" tabindex="-1">${img(p.image, p.lien, p.nom, 'cc-vig cc-vig-bt')}</a>` : `<span>${img(p.image, '', p.nom, 'cc-vig cc-vig-bt')}</span>`;
    const blocNom = u ? `<a class="cc-bt-nom" href="${esc(u)}" target="_blank" rel="noopener" title="${esc(p.nom)}">${esc(p.nom)}</a>` : `<span class="cc-bt-nom" title="${esc(p.nom)}">${esc(p.nom)}</span>`;
    return `<article class="cc-bt${i === D.choix ? ' cc-choisi' : ''}" data-i="${i}">
      <div class="cc-bt-img">${blocImg}
        <span class="cc-bt-badges">${i === D.choix ? '<span class="cc-pastille cc-p-choix">Mon choix</span>' : ''}${n === moinsCher ? '<span class="cc-pastille cc-p-ok">Le moins cher</span>' : ''}${remise >= 3 ? `<span class="cc-pastille cc-p-promo">−${remise} %</span>` : p.promo ? `<span class="cc-pastille cc-p-promo">${esc(p.promo)}</span>` : ''}${verdict}</span>
        <button type="button" class="cc-bt-x" data-cc-f="cacher" data-v="${i}" title="Pas intéressé : masquer" aria-label="Pas intéressé">✕</button></div>
      <div class="cc-bt-c">
        ${blocNom}
        ${p.note != null ? `<div class="cc-bt-l">${etoiles(p)}</div>` : ''}
        <div class="cc-bt-prix">${avant ? `<span class="cc-bt-av">${esc(avant)}</span> ` : ''}<span class="cc-bt-e">${ent}</span>${dec ? `<span class="cc-bt-d">,${esc(dec)} €</span>` : ''}${!isNaN(nb) && nb > n ? ` <s>${esc(prixTexte(nb))}</s>` : ''}</div>
        ${p.prix_note || p.historique ? `<div class="cc-bt-l cc-mut">${esc(p.historique || p.prix_note)}</div>` : ''}
        ${port ? `<div class="cc-bt-l">${port}</div>` : ''}
        ${stock || p.retrait ? `<div class="cc-bt-l">${stock}${stock && p.retrait ? ' · ' : ''}${p.retrait ? `🏬 ${esc(p.retrait)}` : ''}</div>` : ''}
        ${vendeurDe(p) ? `<div class="cc-bt-l cc-mut">Vendu par <strong>${esc(vendeurDe(p))}</strong></div>` : ''}
        ${p.resume ? `<div class="cc-bt-r">${esc(p.resume)}</div>` : ''}
        ${liste(p.points).length ? `<ul class="cc-bt-pts">${liste(p.points).slice(0, 3).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        ${autres.length ? `<details class="cc-bt-of"><summary>${autres.length} autre${autres.length > 1 ? 's' : ''} offre${autres.length > 1 ? 's' : ''}${isNaN(autresMin) ? '' : ` dès ${esc(prixTexte(autresMin))}`}</summary>${autres.slice(0, 8).map(o => `<a href="${esc(url(o.lien || o.url))}" target="_blank" rel="noopener"><span>${esc(o.vendeur || site(url(o.lien || o.url)))}</span><strong>${esc(prixTexte(o.prix))}</strong>${o.port ? `<span class="cc-mut">${/gratuit/i.test(o.port) ? 'livr. gratuite' : `+ ${esc(o.port)}`}</span>` : ''}</a>`).join('')}</details>` : ''}
        <div class="cc-bt-act">${u ? `<a class="cc-bt-voir" href="${esc(u)}" target="_blank" rel="noopener">Voir chez ${esc(vendeurDe(p) || 'le marchand')}</a>` : (p._comparateurRetrograde ? '<span class="cc-mut">Lien marchand non vérifié</span>' : '')}<button type="button" class="cc-lien-b" data-cc-f="plus" data-v="${i}" title="Préparer la demande dans la zone de saisie">Plus comme ça</button>${liste(p.liens).length ? `<span class="cc-bt-ll">${liste(p.liens).map(x => lienNomme(x)).filter(Boolean).join('<span class="cc-sep">·</span>')}</span>` : ''}</div>
      </div></article>`;
  };
  return `${filtres}${visibles.length ? `<div class="cc-boutique">${visibles.map(tuile).join('')}</div>` : '<p class="cc-note">Aucun produit avec ces filtres.</p>'}`;
}

// ---------- liens ----------
function rendreLiens(d) {
  const l = liste(Array.isArray(d) ? d : d.liens).map(x => typeof x === 'string' ? { url: x } : x).filter(x => url(x?.url || x?.lien));
  if (!l.length) throw new Error('aucun lien http(s)');
  return `${d.titre ? `<div class="cc-barre"><span class="cc-titre">${esc(d.titre)}</span></div>` : ''}<div class="cc-liens-l">${l.map(x => { const u = url(x.url || x.lien); return `<a class="cc-lien-c" href="${esc(u)}" target="_blank" rel="noopener" title="${esc(u)}">${img(x.image, u, x.titre || site(u), 'cc-vig cc-vig-s', false)}<span class="cc-lien-t"><strong>${esc(x.titre || x.nom || site(u))}</strong><span class="cc-mut">${esc(site(u))}${x.description ? ` · ${esc(x.description)}` : ''}</span></span></a>`; }).join('')}</div>`;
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

// ---------- sources vérifiées (fiche G7) ----------
export function normaliserUrlCitation(u) {
  const s = url(u);
  if (!s) return '';
  try {
    const x = new URL(s);
    const hote = x.hostname.toLowerCase().replace(/^www\./, '');
    const port = (x.protocol === 'http:' && x.port === '80') || (x.protocol === 'https:' && x.port === '443') ? '' : x.port;
    let chemin = x.pathname.replace(/\/{2,}/g, '/');
    if (chemin.length > 1 && chemin.endsWith('/')) chemin = chemin.slice(0, -1);
    const params = [...x.searchParams.entries()]
      .filter(([k]) => !PARAMS_PISTAGE.test(k))
      .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
    const q = params.length ? `?${new URLSearchParams(params).toString()}` : '';
    return `${hote}${port ? `:${port}` : ''}${chemin}${q}`;
  } catch { return ''; }
}

export function estUrlVerifiee(u, urlsOuvertes = []) {
  const cle = normaliserUrlCitation(u);
  if (!cle) return false;
  for (const ouv of Array.isArray(urlsOuvertes) ? urlsOuvertes : []) {
    if (normaliserUrlCitation(ouv) === cle) return true;
  }
  return false;
}

export function normaliserSources(d, urlsOuvertes = []) {
  const brut = liste(Array.isArray(d) ? d : d?.sources || d?.items);
  const cles = new Set((Array.isArray(urlsOuvertes) ? urlsOuvertes : []).map(normaliserUrlCitation).filter(Boolean));
  const sources = [];
  for (let i = 0; i < brut.length; i++) {
    const x = typeof brut[i] === 'string' ? { url: brut[i] } : brut[i];
    const u = url(x?.url || x?.lien);
    if (!u) continue;
    const nBrut = Number(x?.n ?? x?.numero ?? x?.id);
    const n = Number.isInteger(nBrut) && nBrut > 0 ? nBrut : sources.length + 1;
    const s = String(x?.site || '').trim() || site(u);
    const titre = String(x?.titre || x?.nom || s || u).trim();
    const date = String(x?.date || '').trim();
    const verifiee = cles.has(normaliserUrlCitation(u));
    sources.push({ n, url: u, site: s, titre, date, verifiee });
  }
  return { titre: (d && !Array.isArray(d) && d.titre) ? String(d.titre).trim() : '', sources };
}

export function rendreSources(d, _etat = {}, ctx = {}) {
  const urlsOuvertes = Array.isArray(ctx.urlsOuvertes) ? ctx.urlsOuvertes : [];
  const etatsLiens = ctx.etatsLiens || {};
  const cle = ctx.cle || '';
  const D = normaliserSources(d, urlsOuvertes);
  if (!D.sources.length) throw new Error('aucune source http(s)');
  const nbNonVerif = D.sources.filter(s => !s.verifiee).length;
  const titre = D.titre || `Sources (${D.sources.length})`;
  const resume = nbNonVerif ? `<span class="cc-src-resume">${nbNonVerif} non vérifiée${nbNonVerif > 1 ? 's' : ''}</span>` : '';
  const items = D.sources.map(s => {
    const st = etatsLiens[s.url];
    const mort = !!st?.mort;
    const cls = `cc-src-item ${s.verifiee ? 'cc-src-ok' : 'cc-src-nonverif'}${mort ? ' cc-src-mort' : ''}`;
    const idAttr = cle ? ` id="cc-src-${esc(cle)}-${s.n}"` : '';
    const etatBadge = s.verifiee
      ? '<span class="cc-src-etat cc-src-etat-ok" title="Adresse ouverte par un outil pendant ce tour">vérifiée</span>'
      : '<span class="cc-src-etat cc-src-etat-nv" title="Adresse absente des pages ouvertes pendant ce tour">non vérifiée</span>';
    const mortBadge = mort
      ? `<span class="cc-src-etat cc-src-etat-mort" title="${esc(st.raison || 'Lien inaccessible')}">lien mort</span>`
      : '';
    return `<li class="${cls}" data-src-n="${s.n}" data-src-url="${esc(s.url)}"${idAttr}>
      <span class="cc-src-n">${s.n}</span>
      <div class="cc-src-corps">
        <a class="cc-src-lien" href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.url)}">${esc(s.titre)}</a>
        <div class="cc-src-meta">
          <span class="cc-src-site">${esc(s.site)}</span>${s.date ? `<span class="cc-sep">·</span><span class="cc-src-date">${esc(s.date)}</span>` : ''}
          ${etatBadge}${mortBadge}
        </div>
      </div>
    </li>`;
  }).join('');
  return `<div class="cc-barre"><span class="cc-titre">${esc(titre)}</span>${resume}</div><ol class="cc-src-liste">${items}</ol>`;
}

/** Transforme les appels [1], [1, 2] en liens HTML cliquables pour les numéros connus dans sources. Pur. */
export function lierCitationsTexte(texte, sources, cle = '') {
  const parNum = new Map((Array.isArray(sources) ? sources : []).map(s => [s.n, s]));
  if (!parNum.size) return esc(texte);
  const s = String(texte ?? '');
  const re = /\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g;
  let out = '', prec = 0, m;
  while ((m = re.exec(s))) {
    const nums = m[1].split(',').map(x => Number(x.trim()));
    if (!nums.length || !nums.every(n => parNum.has(n))) continue;
    out += esc(s.slice(prec, m.index));
    out += nums.map(n => {
      const src = parNum.get(n);
      const cls = `cc-ref ${src.verifiee ? 'cc-ref-ok' : 'cc-ref-nonverif'}`;
      const href = cle ? `#cc-src-${esc(cle)}-${n}` : `#src-${n}`;
      const tip = `[${n}] ${src.titre} (${src.site}) — ${src.verifiee ? 'vérifiée' : 'non vérifiée'}`;
      return `<a class="${cls}" href="${href}" data-cc-ref="${n}"${cle ? ` data-cc-src-cle="${esc(cle)}"` : ''} title="${esc(tip)}">[${n}]</a>`;
    }).join('');
    prec = m.index + m[0].length;
  }
  return out + esc(s.slice(prec));
}

function lireUrlsOuvertes(boite) {
  const porteur = boite.closest?.('[data-urls-ouvertes]');
  if (!porteur) return [];
  try { const l = JSON.parse(porteur.dataset.urlsOuvertes || '[]'); return Array.isArray(l) ? l : []; }
  catch { return []; }
}

function lierAppelsCitationsDom(boite, sources, cle) {
  if (typeof document === 'undefined' || !sources.length) return;
  const parNum = new Map(sources.map(s => [s.n, s]));
  const racine = boite.closest?.('.m-bot, .m-pli') || boite.parentElement;
  if (!racine) return;
  const corps = racine.querySelectorAll?.('.m-body');
  const zones = corps?.length ? [...corps] : [racine];
  const re = /\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g;
  for (const zone of zones) {
    const walker = document.createTreeWalker(zone, NodeFilter.SHOW_TEXT);
    const noeuds = [];
    let n;
    while ((n = walker.nextNode())) {
      if (!/\[\d/.test(n.nodeValue)) continue;
      if (n.parentElement?.closest?.('code, pre, a, script, style, .cc, .cc-ref')) continue;
      noeuds.push(n);
    }
    for (const nd of noeuds) {
      const txt = nd.nodeValue;
      re.lastIndex = 0;
      let m, prec = 0, change = false;
      const frag = document.createDocumentFragment();
      while ((m = re.exec(txt))) {
        const nums = m[1].split(',').map(x => Number(x.trim()));
        if (!nums.length || !nums.every(num => parNum.has(num))) continue;
        change = true;
        if (m.index > prec) frag.appendChild(document.createTextNode(txt.slice(prec, m.index)));
        for (const num of nums) {
          const src = parNum.get(num);
          const a = document.createElement('a');
          a.className = `cc-ref ${src.verifiee ? 'cc-ref-ok' : 'cc-ref-nonverif'}`;
          a.href = `#cc-src-${cle}-${num}`;
          a.dataset.ccRef = String(num);
          a.dataset.ccSrcCle = cle;
          a.title = `[${num}] ${src.titre} (${src.site}) — ${src.verifiee ? 'vérifiée' : 'non vérifiée'}`;
          a.textContent = `[${num}]`;
          frag.appendChild(a);
        }
        prec = m.index + m[0].length;
      }
      if (change) {
        if (prec < txt.length) frag.appendChild(document.createTextNode(txt.slice(prec)));
        nd.parentNode?.replaceChild(frag, nd);
      }
    }
  }
}

function verifierLienClient(u) {
  if (typeof fetch !== 'function') return Promise.resolve(null);
  if (!ETAT_LIEN.has(u)) {
    const p = fetch(`/api/citation-lien?u=${encodeURIComponent(u)}`, { credentials: 'same-origin' })
      .then(r => r.json().catch(() => null))
      .catch(() => null);
    ETAT_LIEN.set(u, p);
  }
  return ETAT_LIEN.get(u);
}

function verifierLiensSources(boite, sources, cle) {
  if (typeof fetch !== 'function' || !sources.length) return;
  const racine = boite.closest?.('.m-bot, .m-pli') || boite.parentElement;
  for (const s of sources.slice(0, 15)) {
    verifierLienClient(s.url).then(r => {
      if (!r || !r.mort || !boite.isConnected) return;
      const li = boite.querySelector(`li[data-src-n="${s.n}"]`);
      if (li && !li.classList.contains('cc-src-mort')) {
        li.classList.add('cc-src-mort');
        const meta = li.querySelector('.cc-src-meta');
        if (meta && !meta.querySelector('.cc-src-etat-mort')) {
          const b = document.createElement('span');
          b.className = 'cc-src-etat cc-src-etat-mort';
          b.title = r.raison || 'Lien inaccessible';
          b.textContent = 'lien mort';
          meta.appendChild(b);
        }
      }
      if (racine) {
        for (const a of racine.querySelectorAll(`a.cc-ref[data-cc-ref="${s.n}"][data-cc-src-cle="${cle}"]`)) {
          a.classList.add('cc-ref-mort');
          if (!a.title.includes('lien mort')) a.title += ` · lien mort (${r.raison || 'inaccessible'})`;
        }
      }
    });
  }
}

const RENDUS = { produits: rendreProduits, liens: rendreLiens, etapes: rendreEtapes, reco: rendreReco, sources: rendreSources };

function dessiner(boite) {
  const { type, src, cle } = boite._cc;
  const etat = ETAT.get(cle) || {};
  try {
    const donnees = lireJSON(src);
    if (type === 'sources') {
      const urlsOuvertes = lireUrlsOuvertes(boite);
      boite.innerHTML = rendreSources(donnees, etat, { urlsOuvertes, cle });
      boite.dataset.cc = 'fait';
      const { sources } = normaliserSources(donnees, urlsOuvertes);
      lierAppelsCitationsDom(boite, sources, cle);
      verifierLiensSources(boite, sources, cle);
      return;
    }
    boite.innerHTML = RENDUS[type](donnees, etat);
    boite.dataset.cc = 'fait';
  }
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

if (typeof document !== 'undefined') {
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-cc-vue]'); if (!b) return;
    const boite = b.closest('.cc'); if (!boite?._cc) return;
    ETAT.set(boite._cc.cle, { ...(ETAT.get(boite._cc.cle) || {}), vue: b.dataset.ccVue }); dessiner(boite);
  });
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-cc-fl]'); if (!b) return;
    const r = b.parentElement.querySelector('.cc-rang'); r?.scrollBy({ left: Number(b.dataset.ccFl) * r.clientWidth * 0.85, behavior: 'smooth' });
  });
  document.addEventListener('click', e => {
    const a = e.target.closest?.('a[data-cc-ref]'); if (!a) return;
    e.preventDefault();
    const num = a.dataset.ccRef, cle = a.dataset.ccSrcCle;
    const cible = (cle && document.getElementById(`cc-src-${cle}-${num}`))
      || a.closest?.('.m-bot, .m-pli')?.querySelector?.(`li[data-src-n="${num}"]`);
    if (!cible) return;
    cible.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    cible.classList.remove('cc-src-cible');
    void cible.offsetWidth;
    cible.classList.add('cc-src-cible');
    setTimeout(() => cible.classList.remove('cc-src-cible'), 1800);
  });
  // Filtres et gestes de la vue Boutique (07/12).
  const majEtat = (boite, x) => { ETAT.set(boite._cc.cle, { ...(ETAT.get(boite._cc.cle) || {}), ...x }); dessiner(boite); };
  document.addEventListener('click', e => {
    const b = e.target.closest?.('button[data-cc-f]'); if (!b) return;
    const boite = b.closest('.cc'); if (!boite?._cc) return;
    const et = ETAT.get(boite._cc.cle) || {}, f = b.dataset.ccF, v = b.dataset.v;
    if (f === 'vendeur') return majEtat(boite, { vendeur: v || '' });
    if (f === 'cacher') return majEtat(boite, { caches: [...new Set([...(et.caches || []), Number(v)])] });
    if (f === 'reafficher') return majEtat(boite, { caches: [] });
    if (f === 'plus') {
      let nom = ''; try { nom = normaliserProduits(lireJSON(boite._cc.src)).produits[Number(v)]?.nom || ''; } catch {}
      const z = document.getElementById('input'); if (!z || !nom) return;
      z.value = `${z.value ? z.value.trimEnd() + '\n' : ''}Montre-moi d'autres produits comme « ${nom} » (même gamme de prix, d'autres marchands).`;
      z.dispatchEvent(new Event('input', { bubbles: true })); z.focus();
    }
  });
  document.addEventListener('change', e => {
    const c = e.target.closest?.('input[data-cc-f]'); if (!c) return;
    const boite = c.closest('.cc'); if (!boite?._cc) return;
    if (c.dataset.ccF === 'stock') majEtat(boite, { stock: c.checked });
    if (c.dataset.ccF === 'budget') majEtat(boite, { budget: c.value });
  });
  document.addEventListener('change', e => {
    const s = e.target.closest?.('[data-cc-tri]'); if (!s) return;
    const boite = s.closest('.cc'); if (!boite?._cc) return;
    ETAT.set(boite._cc.cle, { ...(ETAT.get(boite._cc.cle) || {}), tri: s.value }); dessiner(boite);
  });
}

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
.cc-filtres { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin: -2px 0 8px; font-size: 12.5px; color: var(--muted, #888); }
.cc-puces { display: inline-flex; flex-wrap: wrap; gap: 4px; }
.cc-puce { font: inherit; font-size: 12px; padding: 2px 9px; border-radius: 12px; border: 1px solid var(--border-2, #ccc); background: transparent; color: var(--text, inherit); cursor: pointer; }
.cc-puce[aria-pressed="true"] { background: var(--o-accent, var(--accent, #58f)); border-color: var(--o-accent, var(--accent, #58f)); color: var(--o-on-accent, #fff); }
.cc-f-l { display: inline-flex; align-items: center; gap: 4px; }
.cc-f-l input[type=number] { width: 72px; font: inherit; color: var(--text, inherit); background: var(--surface, transparent); border: 1px solid var(--border-2, #ccc); border-radius: 6px; padding: 1px 4px; }
.cc-lien-b { font: inherit; font-size: 12px; background: none; border: 0; padding: 0; color: var(--accent, #58f); cursor: pointer; }
.cc-lien-b:hover { text-decoration: underline; }
.cc-boutique { display: grid; grid-template-columns: repeat(auto-fill, minmax(196px, 1fr)); gap: 10px; }
.cc-bt { position: relative; display: flex; flex-direction: column; border: 1px solid var(--border, #ddd); border-radius: 12px; overflow: hidden; background: var(--surface, transparent); }
.cc-bt:hover { border-color: var(--border-2, #bbb); }
.cc-bt.cc-choisi { border-color: var(--accent, #58f); box-shadow: 0 0 0 1px var(--accent, #58f); }
.cc-bt-img { position: relative; }
.cc-bt-img > a { display: block; }
.cc-vig-bt { height: 176px; }
.cc-vig-bt img { padding: 10px; }
.cc-vig:not(:has(img)) { background: linear-gradient(135deg, color-mix(in srgb, var(--accent, #58f) 16%, #fff), color-mix(in srgb, var(--accent, #58f) 4%, #fff)); }
.cc-vig:not(:has(img))::before { color: color-mix(in srgb, var(--accent, #58f) 70%, #333); letter-spacing: .5px; }
.cc-bt-badges { position: absolute; top: 7px; left: 7px; right: 34px; display: flex; flex-wrap: wrap; gap: 4px; pointer-events: none; }
.cc-pastille { font-size: 10.5px; font-weight: 700; padding: 1px 7px; border-radius: 10px; background: #222; color: #fff; }
.cc-p-choix { background: var(--o-accent, var(--accent, #58f)); color: var(--o-on-accent, #fff); } .cc-p-ok { background: #2e9e5b; } .cc-p-promo { background: #d6334a; } .cc-p-att { background: #c98a12; }
.cc-bt-x { position: absolute; top: 6px; right: 6px; width: 24px; height: 24px; border-radius: 50%; border: 0; background: rgba(0,0,0,.45); color: #fff; font-size: 12px; line-height: 1; cursor: pointer; opacity: 0; transition: opacity var(--o-t-base, 150ms) var(--o-ease, ease-out); }
.cc-bt:hover .cc-bt-x, .cc-bt-x:focus-visible { opacity: 1; }
@media (hover: none) { .cc-bt-x { opacity: .8; } }
.cc-bt-c { padding: 8px 11px 11px; display: flex; flex-direction: column; gap: 3px; flex: 1; font-size: 12.5px; }
.cc-bt-nom { color: var(--text, inherit); text-decoration: none; font-weight: 600; font-size: 13px; line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.cc-bt-nom:hover { color: var(--accent, #58f); }
.cc-bt-prix { margin-top: 2px; line-height: 1.1; }
.cc-bt-e { font-size: 22px; font-weight: 700; } .cc-bt-d { font-size: 13px; font-weight: 700; vertical-align: top; margin-left: 1px; }
.cc-bt-av { font-size: 12px; color: var(--muted, #888); }
.cc-bt-prix s { color: var(--muted, #888); font-size: 12px; margin-left: 4px; }
.cc-bt-l { line-height: 1.35; }
.cc-ok { color: #2e9e5b; font-weight: 600; } .cc-ko { color: #d6334a; font-weight: 600; }
.cc-bt-r { color: var(--text-2, inherit); margin-top: 2px; }
.cc-bt-pts { margin: 2px 0 0; padding-left: 15px; } .cc-bt-pts li { margin: 1px 0; }
.cc-bt-of { margin-top: 3px; } .cc-bt-of summary { cursor: pointer; color: var(--accent, #58f); }
.cc-bt-of a { display: flex; gap: 6px; align-items: baseline; padding: 3px 0; text-decoration: none; color: inherit; border-bottom: 1px dashed var(--border, #ddd); }
.cc-bt-of a span:first-child { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cc-bt-act { margin-top: auto; padding-top: 7px; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.cc-bt-voir { display: inline-block; padding: 5px 12px; border-radius: 16px; background: var(--o-accent, var(--accent, #58f)); color: var(--o-on-accent, #fff) !important; font-weight: 600; text-decoration: none; font-size: 12.5px; }
.cc-bt-voir:hover { filter: brightness(1.08); }
.cc-bt-ll { width: 100%; font-size: 12px; }
@media (max-width: 560px) { .cc-boutique { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; } .cc-vig-bt { height: 130px; } .cc-bt-e { font-size: 19px; } }
@media (max-width: 560px) { .cc-grille { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); } .cc-vig { height: 100px; } }
.cc-src-resume { font-size: 12px; color: var(--o-muted, var(--muted)); }
.cc-src-liste { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
.cc-src-item { display: flex; align-items: flex-start; gap: 9px; padding: 7px 10px; border: 1px solid var(--o-line, var(--border)); border-left-width: 3px; border-radius: var(--r-sm, 8px); background: var(--o-surface, var(--surface)); transition: border-color var(--o-t-fast, 120ms), background var(--o-t-fast, 120ms); }
.cc-src-item.cc-src-ok { border-left-color: var(--o-ok, var(--ok)); }
.cc-src-item.cc-src-nonverif { border-left-color: var(--o-muted, var(--muted)); opacity: .82; }
.cc-src-item.cc-src-nonverif .cc-src-lien { color: var(--o-muted, var(--muted)); }
.cc-src-item.cc-src-mort { border-left-color: var(--o-bad, var(--bad)); }
.cc-src-item.cc-src-cible { border-color: var(--o-accent, var(--accent)); background: var(--o-accent-soft, var(--accent-faint)); }
.cc-src-n { flex: none; min-width: 20px; height: 20px; padding: 0 5px; border-radius: var(--o-r-ctl, 999px); display: inline-flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums; background: var(--o-surface-2, var(--surface-2)); color: var(--o-text-2, var(--text-2)); }
.cc-src-ok .cc-src-n { background: color-mix(in srgb, var(--o-ok, var(--ok)) 16%, transparent); color: var(--o-ok, var(--ok)); }
.cc-src-nonverif .cc-src-n { background: var(--o-surface-2, var(--surface-2)); color: var(--o-muted, var(--muted)); }
.cc-src-mort .cc-src-n { background: color-mix(in srgb, var(--o-bad, var(--bad)) 16%, transparent); color: var(--o-bad, var(--bad)); }
.cc-src-corps { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
.cc-src-lien { font-weight: 600; color: var(--o-text, var(--text)); text-decoration: none; border-bottom: 0 !important; overflow: hidden; text-overflow: ellipsis; }
.cc-src-lien:hover { color: var(--o-accent, var(--accent)); text-decoration: underline; }
.cc-src-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; font-size: 12px; color: var(--o-muted, var(--muted)); }
.cc-src-etat { display: inline-flex; align-items: center; padding: 0 6px; border-radius: var(--o-r-ctl, 999px); font-size: 11px; font-weight: 600; line-height: 1.5; }
.cc-src-etat-ok { color: var(--o-ok, var(--ok)); background: color-mix(in srgb, var(--o-ok, var(--ok)) 14%, transparent); }
.cc-src-etat-nv { color: var(--o-muted, var(--muted)); background: var(--o-surface-2, var(--surface-2)); }
.cc-src-etat-mort { color: var(--o-bad, var(--bad)); background: color-mix(in srgb, var(--o-bad, var(--bad)) 14%, transparent); }
.m-body a.cc-ref { display: inline-flex; align-items: center; padding: 0 4px; margin: 0 1px; border-radius: 4px; border-bottom: 0; font-size: 11.5px; font-weight: 600; font-variant-numeric: tabular-nums; vertical-align: baseline; text-decoration: none; }
.m-body a.cc-ref-ok { color: var(--o-ok, var(--ok)); background: color-mix(in srgb, var(--o-ok, var(--ok)) 14%, transparent); }
.m-body a.cc-ref-nonverif { color: var(--o-muted, var(--muted)); background: var(--o-surface-2, var(--surface-2)); }
.m-body a.cc-ref-mort { color: var(--o-bad, var(--bad)); background: color-mix(in srgb, var(--o-bad, var(--bad)) 14%, transparent); }
.m-body a.cc-ref:hover { text-decoration: underline; }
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
