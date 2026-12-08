// Offres lues dans la page elle-même (03/12, « ça a du mal à bien voir les prix exactement ») : les sites marchands et les
// comparateurs publient pour Google des données structurées (JSON-LD schema.org Product / Offer / AggregateOffer, balises
// meta product:price, microdonnées itemprop). On les lit ici, côté serveur, pour que le modèle reçoive le prix EXACT, le
// port, le stock, le vendeur et les avis au lieu de les deviner dans le texte ou dans un extrait de recherche.
// Pur : ni réseau ni disque. Appelé par server/telechargement.mjs (lire_page, telecharger) sur chaque page HTML.

const nombre = v => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).replace(/[\s  ]/g, '').replace(/[^\d.,-]/g, '');
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); else s = s.replace(/,/g, '');
  const n = Number(s); return Number.isFinite(n) ? n : null;
};
const texte = v => (v == null ? '' : Array.isArray(v) ? texte(v[0]) : typeof v === 'object' ? texte(v.name ?? v['@value'] ?? v.url ?? '') : String(v)).replace(/\s+/g, ' ').trim();
const typeDe = o => [].concat(o?.['@type'] || []).map(String);
const DISPO = { InStock: 'en stock', OnlineOnly: 'en stock (en ligne)', LimitedAvailability: 'stock limité', InStoreOnly: 'en magasin seulement', PreOrder: 'précommande', PreSale: 'prévente', BackOrder: 'sur commande', OutOfStock: 'en rupture', SoldOut: 'épuisé', Discontinued: 'plus fabriqué' };
const dispo = v => { const k = texte(v).split('/').pop(); return DISPO[k] || (k ? k : null); };
const decode = s => String(s).replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** Tous les objets JSON-LD de la page (graphes aplatis). */
export function jsonLd(html) {
  const out = [];
  const re = /<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(String(html)))) {
    let j; try { j = JSON.parse(m[1].trim().replace(/^<!--|-->$/g, '')); } catch { try { j = JSON.parse(decode(m[1].trim())); } catch { continue; } }
    const pile = [j];
    while (pile.length && out.length < 400) {
      const x = pile.pop();
      if (Array.isArray(x)) { pile.push(...[...x].reverse()); continue; } // pile : à l'envers pour garder l'ordre de la page
      if (!x || typeof x !== 'object') continue;
      out.push(x);
      if (x['@graph']) pile.push(x['@graph']);
      if (Array.isArray(x.itemListElement)) pile.push(...x.itemListElement.map(e => e.item || e).reverse());
    }
  }
  return out;
}

function port(o) {
  const sd = [].concat(o.shippingDetails || [])[0];
  const r = sd?.shippingRate || sd?.shippingRate?.[0];
  const v = nombre(r?.value ?? r?.price);
  if (v != null) return v === 0 ? 'gratuit' : `${v.toFixed(2).replace('.', ',')} ${texte(r.currency) || '€'}`.replace(' EUR', ' €');
  return null;
}
function offreSimple(o, base) {
  const prix = nombre(o.price ?? o.lowPrice ?? o.priceSpecification?.price ?? [].concat(o.priceSpecification || [])[0]?.price);
  return {
    prix, devise: texte(o.priceCurrency ?? o.priceSpecification?.priceCurrency) || null,
    prix_max: nombre(o.highPrice), nb_offres: nombre(o.offerCount),
    vendeur: texte(o.seller) || null, disponibilite: dispo(o.availability), etat: dispo(o.itemCondition)?.replace(/Condition$/, '') || null,
    port: port(o), lien: (() => { try { return o.url ? new URL(texte(o.url), base).href : null; } catch { return null; } })(),
    valide_jusqu_au: texte(o.priceValidUntil) || null,
  };
}

/**
 * Offre(s) d'une page produit, ou null si la page n'en publie pas.
 * { nom, marque, image, gtin, ref, note, nb_avis, prix, devise, prix_barre?, port, disponibilite, vendeur, offres: [...], source }
 */
export function offreDePage(html, adresse = '') {
  const h = String(html || '');
  const objets = jsonLd(h);
  const produit = objets.find(o => typeDe(o).some(t => /^(Product|ProductGroup|IndividualProduct|Car|Book|Vehicle)$/.test(t)) && (o.offers || o.name));
  let offres = [];
  if (produit) {
    const brut = [].concat(produit.offers || []);
    for (const o of brut) {
      if (typeDe(o).includes('AggregateOffer') && Array.isArray(o.offers) && o.offers.length) offres.push(offreSimple(o, adresse), ...o.offers.map(x => offreSimple(x, adresse)));
      else offres.push(offreSimple(o, adresse));
    }
  } else {
    for (const o of objets.filter(o => typeDe(o).some(t => /Offer$/.test(t)))) offres.push(offreSimple(o, adresse));
  }
  // Balises meta (Open Graph produit, Facebook) et microdonnées : repli quand il n'y a pas de JSON-LD.
  const meta = n => decode((h.match(new RegExp(`<meta[^>]+(?:property|name|itemprop)\\s*=\\s*["']${n}["'][^>]*content\\s*=\\s*["']([^"']*)["']`, 'i')) || h.match(new RegExp(`<meta[^>]+content\\s*=\\s*["']([^"']*)["'][^>]*(?:property|name|itemprop)\\s*=\\s*["']${n}["']`, 'i')) || [])[1] || '');
  if (!offres.some(o => o.prix != null)) {
    const p = nombre(meta('product:price:amount') || meta('og:price:amount') || meta('price') || (h.match(/itemprop=["']price["'][^>]*content=["']([^"']+)["']/i) || [])[1]);
    if (p != null) offres.unshift({ prix: p, devise: meta('product:price:currency') || meta('og:price:currency') || meta('priceCurrency') || null, vendeur: null, disponibilite: dispo(meta('product:availability') || meta('og:availability')), port: null, lien: null });
  }
  offres = offres.filter(o => o.prix != null);
  if (!offres.length) return null;
  const agg = produit?.aggregateRating || objets.find(o => typeDe(o).includes('AggregateRating'));
  const tri = [...offres].sort((a, b) => a.prix - b.prix);
  const principale = offres[0];
  const img = [].concat(produit?.image || [])[0];
  const r = {
    nom: texte(produit?.name) || decode(meta('og:title')) || null,
    marque: texte(produit?.brand) || null,
    image: (() => { const u = texte(img) || decode(meta('og:image')); try { return u ? new URL(u, adresse).href : null; } catch { return null; } })(),
    gtin: texte(produit?.gtin13 || produit?.gtin || produit?.gtin12 || produit?.ean) || null,
    ref: texte(produit?.mpn || produit?.sku) || null,
    note: agg ? nombre(agg.ratingValue) : null, note_max: agg ? nombre(agg.bestRating) || 5 : null,
    nb_avis: agg ? nombre(agg.reviewCount ?? agg.ratingCount) : null,
    prix: principale.prix, devise: principale.devise || 'EUR',
    prix_min: tri[0].prix, prix_max: tri.at(-1).prix,
    port: principale.port, disponibilite: principale.disponibilite, vendeur: principale.vendeur,
    offres: offres.slice(0, 20),
    source: 'données structurées de la page (lues par Jacquard, pas devinées)',
  };
  const barre = nombre(meta('product:original_price:amount') || meta('og:original_price:amount'));
  if (barre && barre > r.prix) r.prix_barre = barre;
  for (const k of Object.keys(r)) if (r[k] == null) delete r[k];
  if (r.offres.length === 1) delete r.offres, delete r.prix_min, delete r.prix_max;
  return r;
}

/**
 * Page de résultats (recherche d'une marketplace, liste d'un comparateur) : chaque produit publié en données structurées
 * (ItemList / plusieurs Product) → [{ nom, prix, devise, lien, image, note, nb_avis, vendeur, disponibilite }], ou [].
 */
// Extraction HTML de secours pour les pages de recherche marchandes sans JSON-LD (LDLC, Materiel.net…) :
// tuiles <li> ou <article> contenant un lien vers une fiche produit, un prix (dont « 289€95 » / « 289€<sup>95</sup> ») et une photo.
function produitsDeTuilesHtml(html, adresse = '') {
  const h = String(html || '');
  const sansBalises = t => decode(String(t || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  const abs = u => { try { const x = new URL(decode(u), adresse || undefined); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
  const fauxImg = u => !u || /^data:/i.test(u) || /(lazy|placeholder|blank|spacer|transparent|loader|loading|pixel|1x1|no[-_]?image|logo|picto|icon|badge|star)/i.test(u);
  const prixDeBloc = b => {
    const t = sansBalises(b);
    const mEurSup = t.match(/(\d{1,3}(?:[ \u00a0\u202f.]\d{3})*)\s?€\s?(\d{2})(?!\d)/);
    if (mEurSup) return Number(`${mEurSup[1].replace(/[\s\u00a0\u202f.]/g, '')}.${mEurSup[2]}`);
    const mStd = t.match(/(\d{1,3}(?:[ \u00a0\u202f.]\d{3})*(?:[.,]\d{1,2})?)\s?€/);
    if (mStd) return nombre(mStd[1]);
    return null;
  };
  const vus = new Set(), out = [];
  const blocs = [...h.matchAll(/<(li|article)\b[^>]*class=["'][^"']*(?:pdt-item|product|item|card)[^"']*["'][^>]*>([\s\S]*?)<\/\1>/gi)];
  for (const m of blocs) {
    const b = m[2];
    const mLien = b.match(/<a\b[^>]+href=["']([^"'#]+(?:\/fiche\/|\/produit\/|\/product\/|\/dp\/)[^"'#]*)["'][^>]*>([\s\S]*?)<\/a>/i)
      || b.match(/<h[234][^>]*>\s*<a\b[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!mLien) continue;
    const lien = abs(mLien[1]);
    if (!lien || vus.has(lien)) continue;
    const prix = prixDeBloc(b);
    if (prix == null || prix <= 0) continue;
    let nom = sansBalises(mLien[2]);
    if (nom.length < 4) {
      const mTitre = b.match(/<h[234][^>]*>([\s\S]*?)<\/h[234]>/i) || b.match(/<img\b[^>]+alt=["']([^"']{6,200})["']/i);
      if (mTitre) nom = sansBalises(mTitre[1]);
    }
    if (!nom || nom.length < 4) continue;
    let image = null;
    for (const im of b.matchAll(/<img\b([^>]*)>/gi)) {
      const attrs = im[1];
      for (const a of ['data-src', 'data-lazy-src', 'data-original', 'data-lazy', 'data-srcset', 'srcset', 'src']) {
        const mv = attrs.match(new RegExp(`\\b${a}\\s*=\\s*["']([^"']+)["']`, 'i'));
        if (!mv) continue;
        const val = a.includes('srcset') ? mv[1].split(',').map(x => x.trim().split(/\s+/)[0]).filter(Boolean).pop() : mv[1];
        const u = val ? abs(val) : null;
        if (u && !fauxImg(u)) { image = u; break; }
      }
      if (image) break;
    }
    vus.add(lien);
    const x = { nom: nom.slice(0, 160), prix, devise: 'EUR', lien, ...(image ? { image } : {}) };
    out.push(x);
    if (out.length >= 40) break;
  }
  return out.length >= 2 ? out : [];
}

export function produitsDeListe(html, adresse = '') {
  const vus = new Set(), out = [];
  for (const o of jsonLd(html)) {
    if (!typeDe(o).some(t => /^(Product|IndividualProduct)$/.test(t)) || !o.name) continue;
    const of = [].concat(o.offers || [])[0] || {};
    const s = offreSimple(of, adresse);
    let lien = null; try { lien = new URL(texte(o.url || of.url || ''), adresse).href; } catch {}
    const cle = lien || texte(o.name); if (vus.has(cle)) continue; vus.add(cle);
    const img = [].concat(o.image || [])[0];
    const x = { nom: texte(o.name), prix: s.prix, devise: s.devise, lien, image: (() => { try { return img ? new URL(texte(img), adresse).href : null; } catch { return null; } })(),
      note: o.aggregateRating ? nombre(o.aggregateRating.ratingValue) : null, nb_avis: o.aggregateRating ? nombre(o.aggregateRating.reviewCount ?? o.aggregateRating.ratingCount) : null,
      vendeur: s.vendeur, disponibilite: s.disponibilite, port: s.port };
    for (const k of Object.keys(x)) if (x[k] == null) delete x[k];
    out.push(x); if (out.length >= 40) break;
  }
  if (out.length >= 2) return out;
  return produitsDeTuilesHtml(html, adresse);
}

/** Adresses de recherche des marketplaces et comparateurs (lecture seule) : { site: url } pour une requête. */
export const RECHERCHES = {
  'Google Shopping': q => `https://www.google.fr/search?udm=28&hl=fr&gl=fr&q=${encodeURIComponent(q)}`,
  'Amazon': q => `https://www.amazon.fr/s?k=${encodeURIComponent(q)}`,
  'Cdiscount': q => `https://www.cdiscount.com/search/10/${encodeURIComponent(q.replace(/\s+/g, '+'))}.html`,
  'Fnac': q => `https://www.fnac.com/SearchResult/ResultList.aspx?Search=${encodeURIComponent(q)}`,
  'Darty': q => `https://www.darty.com/nav/recherche?text=${encodeURIComponent(q)}`,
  'Boulanger': q => `https://www.boulanger.com/resultats?tr=${encodeURIComponent(q)}`,
  'Leboncoin': q => `https://www.leboncoin.fr/recherche?text=${encodeURIComponent(q)}`,
  'Vinted': q => `https://www.vinted.fr/catalog?search_text=${encodeURIComponent(q)}`,
  'eBay': q => `https://www.ebay.fr/sch/i.html?_nkw=${encodeURIComponent(q)}`,
  'Rakuten': q => `https://fr.shopping.rakuten.com/search/${encodeURIComponent(q)}`,
  'AliExpress': q => `https://fr.aliexpress.com/w/wholesale-${encodeURIComponent(q.replace(/\s+/g, '-'))}.html`,
  'Etsy': q => `https://www.etsy.com/fr/search?q=${encodeURIComponent(q)}`,
  'idealo': q => `https://www.idealo.fr/prechcat.html?q=${encodeURIComponent(q)}`,
  'LeDénicheur': q => `https://ledenicheur.fr/search?search=${encodeURIComponent(q)}`,
  'Back Market': q => `https://www.backmarket.fr/fr-fr/search?q=${encodeURIComponent(q)}`,
};

/**
 * Tuiles de résultats d'une page de recherche, lues dans le NAVIGATEUR sans tête (page.evaluate) : marche sans connaître
 * le site (Google Shopping, Amazon, idealo, Vinted, Fnac…). Principe : chaque prix affiché (« 39,90 € ») → le plus petit
 * bloc autour qui contient aussi un lien et une image = une tuile ; on garde la famille de tuiles la plus nombreuse (les
 * vrais résultats, pas les pubs ni les menus). Rend [{ nom, prix, prix_barre?, lien, image?, vendeur?, port?, note?, avis? }].
 */
export const TUILES_JS = `(() => {
  const RX = /(\\d{1,3}(?:[ \\u00a0\\u202f.]\\d{3})*)\\s?€\\s?(\\d{2})(?!\\d)|(\\d{1,3}(?:[ \\u00a0\\u202f.]\\d{3})*(?:[.,]\\d{1,2})?)\\s?€|€\\s?(\\d{1,3}(?:[ \\u00a0\\u202f.]\\d{3})*(?:[.,]\\d{1,2})?)/;
  const num = t => { const m = String(t).match(RX); if (!m) return null; let s = m[1] && m[2] ? m[1].replace(/[\\s\\u00a0\\u202f.]/g, '') + '.' + m[2] : (m[3] || m[4]).replace(/[\\s\\u00a0\\u202f]/g, ''); if (/,\\d{1,2}$/.test(s)) s = s.replace(/\\./g, '').replace(',', '.'); else if (/\\.\\d{3}$/.test(s)) s = s.replace(/\\./g, ''); const n = Number(s); return Number.isFinite(n) && n > 0 && n < 1e6 ? n : null; };
  const prixEls = [...document.querySelectorAll('body *')].filter(e => { const t = (e.textContent || '').replace(/\\s+/g, ' ').trim(); return t.length < 40 && RX.test(t) && ![...e.children].some(c => RX.test(c.textContent || '')); });
  const vraiLien = r => [...(r.matches('a[href]') ? [r] : []), ...r.querySelectorAll('a[href]')].find(a => { const h = (a.getAttribute('href') || '').trim(); return h && !/^(#|javascript:)/i.test(h); }) || null;
  const tuiles = new Map();
  for (const p of prixEls) {
    let e = p;
    for (let i = 0; i < 12 && e && e !== document.body; i++, e = e.parentElement) {
      const img = e.querySelector('img'), a = vraiLien(e);
      if (img && a) { if ((e.textContent || '').replace(/\\s+/g, ' ').length < 1500 && !tuiles.has(e)) tuiles.set(e, p); break; }
    }
  }
  // Une tuile qui en contient une autre : on garde la plus petite.
  const l = [...tuiles.keys()].filter(t => ![...tuiles.keys()].some(u => u !== t && t.contains(u)));
  const sig = e => e.tagName + '.' + [...e.classList].sort().join('.').slice(0, 80) + '@' + (e.parentElement?.tagName || '');
  const familles = new Map(); for (const t of l) { const s = sig(t); familles.set(s, [...(familles.get(s) || []), t]); }
  let garde = [...familles.values()].sort((a, b) => b.length - a.length)[0] || [];
  if (garde.length < 3) garde = l;
  const out = [];
  for (const t of garde.slice(0, 40)) {
    const a = [...(t.matches('a[href]') ? [t] : []), ...t.querySelectorAll('a[href]')].find(x => /\\/(fiche|produit|product|dp)\\//i.test(x.getAttribute('href') || '')) || vraiLien(t);
    if (!a) continue;
    const img = t.querySelector('img');
    const lignes = (t.innerText || t.textContent || '').split('\\n').map(s => s.trim()).filter(Boolean);
    const cand = [...t.querySelectorAll('h1,h2,h3,h4,[title],a[href]')].map(e => (e.getAttribute('title') || e.textContent || '').replace(/\\s+/g, ' ').trim()).filter(s => s.length >= 8 && !RX.test(s) && s.length < 200);
    const nom = cand.sort((x, y) => y.length - x.length)[0] || (img?.alt || '').trim() || lignes.find(s => s.length >= 8 && !RX.test(s));
    if (!nom) continue;
    const prixL = [...t.querySelectorAll('*')].filter(e => RX.test(e.textContent || '') && (e.textContent || '').replace(/\\s+/g, ' ').length < 40 && ![...e.children].some(c => RX.test(c.textContent || '')));
    const barre = prixL.find(e => e.closest('s,del,strike') || getComputedStyle(e).textDecorationLine.includes('line-through'));
    const vrai = prixL.find(e => e !== barre && !/port|livraison|frais|\\/\\s?(kg|l|100\\s?g|m)/i.test(e.textContent || ''));
    const prix = num(vrai?.textContent || '');
    if (prix == null) continue;
    const portL = lignes.find(s => /livraison|port|frais d/i.test(s));
    const noteE = t.querySelector('[aria-label*="sur 5"],[aria-label*="out of 5"],[aria-label*="étoile"],[title*="sur 5"]');
    const noteT = (noteE?.getAttribute('aria-label') || noteE?.getAttribute('title') || '').match(/(\\d[.,]?\\d?)/);
    const avis = (lignes.find(s => /^\\(?\\d[\\d\\s.]*\\)?$/.test(s) || /\\d+\\s*(avis|évaluations|notes)/i.test(s)) || '').match(/\\d[\\d\\s.]*/);
    const vend = lignes.find(s => /^(par|vendu par|vendeur)\\s/i.test(s)) || lignes.find(s => /\\.(fr|com)$/i.test(s) && s.length < 40);
    let lien = null; try { lien = new URL(a.getAttribute('href'), location.href).href; } catch {}
    // Image : les sites chargent leurs vignettes à la demande (data-src, srcset) et mettent un faux src en attendant
    // (gif transparent, « lazy.png ») : 07/12, toutes les cartes avaient la même image. On prend la vraie adresse.
    const faux = u => !u || /^data:/.test(u) || /(lazy|placeholder|blank|spacer|transparent|loader|loading|pixel|1x1|no[-_]?image)/i.test(u);
    const srcset = v => String(v || '').split(',').map(x => x.trim().split(/\\s+/)[0]).filter(Boolean).pop() || '';
    const src = [img?.getAttribute('data-src'), img?.getAttribute('data-lazy-src'), img?.getAttribute('data-original'), img?.getAttribute('data-lazy'), srcset(img?.getAttribute('data-srcset')), srcset(img?.getAttribute('srcset')), srcset(t.querySelector('source')?.getAttribute('srcset')), img?.currentSrc, img?.getAttribute('src')]
      .map(x => { try { return x ? new URL(x, location.href).href : ''; } catch { return ''; } }).find(x => /^https?:/.test(x) && !faux(x)) || '';
    out.push({ nom: nom.slice(0, 160), prix, ...(barre ? { prix_barre: num(barre.textContent) } : {}), lien, ...(/^https?:/.test(src) ? { image: src } : {}),
      ...(vend ? { vendeur: vend.replace(/^(par|vendu par|vendeur)\\s+/i, '').slice(0, 60) } : {}), ...(portL ? { port: portL.slice(0, 60) } : {}),
      ...(noteT ? { note: Number(noteT[1].replace(',', '.')) } : {}), ...(avis ? { avis: Number(avis[0].replace(/\\D/g, '')) } : {}) });
  }
  return out;
})()`;

/** Vrai si l'adresse est une page de recherche d'une marketplace ou d'un comparateur connu (lue par le navigateur). */
export function estRechercheMarchande(u) {
  try {
    const x = new URL(u), h = x.hostname.replace(/^www\.|^fr\./, ''), q = x.search + x.pathname;
    return /(^|\.)(google\.\w+)$/.test(h) && /udm=28|tbm=shop/.test(x.search)
      || /^(amazon\.fr|cdiscount\.com|fnac\.com|darty\.com|boulanger\.com|leboncoin\.fr|vinted\.fr|ebay\.fr|shopping\.rakuten\.com|aliexpress\.com|etsy\.com|idealo\.fr|ledenicheur\.fr|backmarket\.fr|cultura\.com|carrefour\.fr|leclerc\.com|e\.leclerc|manomano\.fr|decathlon\.fr|ikea\.com|zalando\.fr|temu\.com|natureetdecouvertes\.com|ldlc\.com|materiel\.net|topachat\.com|grosbill\.com|alternate\.fr|rueducommerce\.fr|cybertek\.fr|dealabs\.com|auchan\.fr|darty\.com)$/.test(h) && /(\/s\b|search|recherche|catalog|sch\/|prechcat|wholesale|SearchResult|resultats|\?q=|[?&]k=)/i.test(q);
  } catch { return false; }
}

// Comparateurs, guides d'achat et sites de tests (essai réel 07/12 : casque → quechoisir, ledenicheur, meilleurtest) :
// utiles pour juger un prix ou comparer, jamais en lien d'achat principal d'un produit (ils vont dans « liens » ou « offres »).
export const COMPARATEURS_CONNUS = [
  'quechoisir.org', 'ledenicheur.fr', 'ledenicheur.com', 'idealo.fr', 'idealo.com', 'idealo.de', 'idealo.co.uk',
  'meilleurtest.fr', 'gpuprix.com', 'comparateur-gamer.fr', 'lesnumeriques.com', 'rtings.com',
  'frandroid.com', 'clubic.com', '01net.com', 'tomsguide.fr', 'tomshardware.fr', 'tomshardware.com',
  'touslesprix.com', 'kelkoo.fr', 'shopping.com', 'achetezfacile.com', 'monsieurprix.com',
  'prisjakt.nu', 'pricespy.co.uk', 'geizhals.de', 'geizhals.eu', 'camelcamelcamel.com', 'keepa.com',
  'test-achats.be', 'choisir.com', 'guide-achat.fr', 'comparatif.fr', 'lecomparateur.fr',
];

/** Vrai si l'adresse pointe vers un comparateur, agrégateur ou site de tests connu (jamais lien marchand principal). */
export function estComparateur(u) {
  try {
    const h = new URL(String(u || '').trim()).hostname.toLowerCase().replace(/^www\./, '');
    return COMPARATEURS_CONNUS.some(d => h === d || h.endsWith('.' + d));
  } catch { return false; }
}

/** Rétrograde un lien principal de produit vers un comparateur connu : promeut une offre marchande si disponible, sinon déplace le comparateur dans « liens ». Pur. */
export function filtrerComparateurProduit(p) {
  if (!p || typeof p !== 'object' || !p.lien || !estComparateur(p.lien)) return { produit: p, retrograde: false };
  const urlComp = String(p.lien).trim();
  let hote = ''; try { hote = new URL(urlComp).hostname.replace(/^www\./, ''); } catch {}
  const offres = Array.isArray(p.offres) ? p.offres : [];
  const idxMarchand = offres.findIndex(o => { const u = o?.lien || o?.url; return u && /^https?:\/\//i.test(String(u)) && !estComparateur(u); });
  const liensActuels = Array.isArray(p.liens) ? p.liens.slice() : (p.liens ? [p.liens] : []);
  const deja = liensActuels.some(l => (typeof l === 'string' ? l : (l?.url || l?.lien)) === urlComp);
  const liens = deja ? liensActuels : [...liensActuels, { nom: `Comparateur (${hote || 'source'})`, url: urlComp }];
  if (idxMarchand >= 0) {
    const m = offres[idxMarchand];
    const resteOffres = offres.filter((_, i) => i !== idxMarchand);
    return {
      produit: { ...p, lien: m.lien || m.url, ...(m.vendeur ? { vendeur: m.vendeur } : {}), ...(p.prix == null && m.prix != null ? { prix: m.prix } : {}), offres: resteOffres, liens },
      retrograde: true, promu: true, comparateur: hote,
    };
  }
  const copie = { ...p, liens };
  delete copie.lien;
  return { produit: copie, retrograde: true, promu: false, comparateur: hote };
}
