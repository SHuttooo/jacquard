// Offres lues dans la page (server/offres.mjs, 03/12) : JSON-LD Product/Offer/AggregateOffer, @graph, port, stock,
// vendeur, avis, meta product:price en repli, page de résultats (ItemList), page sans offre → null.
import { offreDePage, produitsDeListe, RECHERCHES, estRechercheMarchande } from '../server/offres.mjs';
let ok = 0, ko = 0;
const check = (n, c, d = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, JSON.stringify(d).slice(0, 400)); } };
const ld = o => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;

const P1 = ld({ '@context': 'https://schema.org', '@type': 'Product', name: 'Canon i-SENSYS MF461dw II', brand: { '@type': 'Brand', name: 'Canon' }, image: ['/img/mf461.jpg'], gtin13: '4549292221001',
  aggregateRating: { '@type': 'AggregateRating', ratingValue: '4.6', reviewCount: '128' },
  offers: { '@type': 'Offer', price: '361.34', priceCurrency: 'EUR', availability: 'https://schema.org/InStock', seller: { '@type': 'Organization', name: 'Busiboutique' },
    shippingDetails: { '@type': 'OfferShippingDetails', shippingRate: { '@type': 'MonetaryAmount', value: '20.10', currency: 'EUR' } } } });
const o1 = offreDePage(`<html><head>${P1}</head></html>`, 'https://www.busiboutique.com/produit/x.html');
check('Prix exact lu (361,34)', o1?.prix === 361.34 && o1.devise === 'EUR', o1);
check('Vendeur, stock, port, avis, image absolue', o1?.vendeur === 'Busiboutique' && o1.disponibilite === 'en stock' && o1.port === '20,10 €' && o1.note === 4.6 && o1.nb_avis === 128 && o1.image === 'https://www.busiboutique.com/img/mf461.jpg', o1);

const P2 = ld({ '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage', name: 'x' }, { '@type': 'Product', name: 'Kit bougies', offers: { '@type': 'AggregateOffer', lowPrice: '14,99', highPrice: '49,99', offerCount: 12, priceCurrency: 'EUR',
  offers: [{ '@type': 'Offer', price: 14.99, seller: { name: 'La Grande Récré' }, priceCurrency: 'EUR' }, { '@type': 'Offer', price: 22, seller: { name: 'Creavea' }, priceCurrency: 'EUR', shippingDetails: { shippingRate: { value: 0, currency: 'EUR' } } }] } }] });
const o2 = offreDePage(P2, 'https://www.idealo.fr/prix/1/kit.html');
check('Comparateur (AggregateOffer dans @graph) : prix mini 14,99, toutes les offres', o2?.prix === 14.99 && o2.offres?.length === 3 && o2.prix_min === 14.99 && o2.prix_max === 22, o2);
check('Port gratuit reconnu', o2?.offres?.some(x => x.vendeur === 'Creavea' && x.port === 'gratuit'), o2);

const o3 = offreDePage('<meta property="og:title" content="Lampe"><meta property="product:price:amount" content="29.90"><meta property="product:price:currency" content="EUR"><meta property="product:original_price:amount" content="39.90">', 'https://x.fr/l');
check('Repli meta product:price + prix barré', o3?.prix === 29.9 && o3.prix_barre === 39.9 && o3.nom === 'Lampe', o3);
check('Page sans offre → null', offreDePage('<p>Bonjour</p>', 'https://x.fr') === null);
check('JSON-LD cassé ignoré sans erreur', offreDePage('<script type="application/ld+json">{oups</script>', 'https://x.fr') === null);

const L = ld({ '@type': 'ItemList', itemListElement: [1, 2, 3].map(i => ({ '@type': 'ListItem', position: i, item: { '@type': 'Product', name: `Kit ${i}`, url: `/p/${i}`, image: `/i/${i}.jpg`, offers: { '@type': 'Offer', price: 10 * i, priceCurrency: 'EUR' } } })) });
const l = produitsDeListe(L, 'https://www.fnac.com/s');
check('Page de résultats : 3 produits avec prix et liens absolus', l.length === 3 && l[1].prix === 20 && l[2].lien === 'https://www.fnac.com/p/3', l);
check('Adresses de recherche des marketplaces (Amazon, Leboncoin, Vinted…)', RECHERCHES.Amazon('kit bougie').includes('amazon.fr/s?k=kit%20bougie') && Object.keys(RECHERCHES).length >= 12);
check('Pages de recherche reconnues (Amazon, Vinted, Google Shopping), pas les pages produit', estRechercheMarchande('https://www.amazon.fr/s?k=bougie') && estRechercheMarchande('https://www.vinted.fr/catalog?search_text=x') && estRechercheMarchande('https://www.google.fr/search?udm=28&q=x') && !estRechercheMarchande('https://www.amazon.fr/dp/B0D1') && !estRechercheMarchande('https://www.google.fr/search?q=x'));
console.log(`\n${ok} OK, ${ko} échec(s)`); process.exit(ko ? 1 : 0);
