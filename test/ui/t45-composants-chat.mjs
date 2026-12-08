// Composants tout faits du chat (02/12, web/composants-chat.js) : un bloc ```produits / ```liens / ```etapes / ```reco
// d'une réponse devient des cartes. Banc comme t26 (Mermaid) : petit serveur du dossier web/ et une page qui reçoit
// exactement le HTML que produit md() (<pre data-lang="produits"><code>…</code></pre>, texte échappé).
// Vérifie : cartes, « Mon choix », tri par prix et par critère, vue tableau, liens nommés, vignettes servies par
// /api/vignette seulement (aucune requête hors de la machine), piège (HTML dans un nom, lien javascript:) sans effet,
// JSON faux signalé avec le texte, hauteur réelle (pas de barre de défilement verticale interne), téléphone.
// Images réelles : JACQUARD_VIGNETTES=<dossier> (fichiers <clé>.jpeg|png|webp, clé = dernier segment de « lien »).
// Captures : test/resultats/composants-chat/. Usage : node test/ui/t45-composants-chat.mjs [dossier du code]
import { chromium } from 'playwright';
import http from 'node:http';
import { readFileSync, existsSync, mkdirSync, statSync, readdirSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const WEB = join(SRC, 'web');
const OUT = join(process.env.JACQUARD_RESULTATS || join(RACINE, 'test', 'resultats'), 'composants-chat'); mkdirSync(OUT, { recursive: true });
const VIG = process.env.JACQUARD_VIGNETTES || '';
let ok = 0, ko = 0;
const check = (n, c, d = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(d).slice(0, 400)); } };
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const bloc = (lang, obj) => `<pre data-lang="${lang}"><code>${esc(typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2))}</code></pre>`;

const PRODUITS = {
  criteres: [{ cle: 'scan', nom: 'Scan recto verso', mieux: 'haut' }, { cle: 'chargeur', nom: 'Chargeur' }, { cle: 'type', nom: 'Type' }],
  choix: 0,
  produits: [
    { nom: 'Brother ADS-1300 + HL-L2400DW', prix: '≈ 342 €', prix_note: 'les deux', lien: 'https://www.idealo.fr/prix/204057916/ads1300', resume: 'Scanner dédié ultra-rapide + petite laser N&B : le duo le plus malin.', valeurs: { scan: '60 ipm', chargeur: '20 feuilles', type: 'Scanner + laser' }, liens: [{ nom: 'Amazon', url: 'https://www.amazon.fr/dp/B0D1T3SN8B' }, { nom: 'Laser sur Amazon', url: 'https://www.amazon.fr/dp/B0CK2P1PXS' }] },
    { nom: 'Brother ADS-1800W', prix: '286,76 €', prix_barre: '319,00 €', vendeur: 'Amazon.fr', port: 'gratuit', note: 4.5, avis: 212, lien: 'https://www.amazon.fr/dp/ads1800', resume: 'Même vitesse, scan Wi-Fi direct vers Paperless sur le NAS.', valeurs: { scan: '60 ipm', chargeur: '20 feuilles', type: 'Scanner Wi-Fi' }, liens: [{ nom: 'Offres Idealo', url: 'https://www.idealo.fr/' }] },
    { nom: 'Epson WorkForce DS-410', prix: '≈ 284 €', lien: 'https://www.idealo.fr/prix/5773016/ds410', resume: 'Chargeur 50 feuilles pour les grosses liasses.', valeurs: { scan: '52 ipm', chargeur: '50 feuilles', type: 'Scanner USB' }, liens: [{ nom: 'Amazon', url: 'https://www.amazon.fr/dp/B075V457P8' }] },
    { nom: 'Canon MAXIFY MB5150', prix: 'dès 145 €', vendeur: 'Darty', retrait: 'En magasin · 3,2 km', port: '6,99 €', lien: 'https://www.idealo.fr/prix/5035001/mb5150', resume: 'La moins chère, tout-en-un jet d\'encre : imprimer une page toutes les 2-3 semaines.', valeurs: { scan: '23 ipm', chargeur: '50 feuilles', type: 'Jet d\'encre couleur' }, contre: ['Têtes qui sèchent si on n\'imprime pas'], liens: [{ nom: 'Amazon', url: 'https://www.amazon.fr/dp/B01GZ1QA2E' }] },
    { nom: 'Canon i-SENSYS MF463dw', prix: '≈ 368 €', lien: 'https://www.idealo.fr/prix/203058439/mf463', resume: 'Une seule machine laser, aucun souci d\'encre, scan le plus rapide.', valeurs: { scan: '100 ipm', chargeur: '50 feuilles', type: 'Laser N&B tout-en-un' }, liens: [{ nom: 'Fiche Canon', url: 'https://www.canon.fr/' }] },
  ],
  note: 'Prix relevés le 02/12 sur les comparateurs, à confirmer chez le vendeur. Vitesses : maxima annoncés.',
};
const PIEGE = { produits: [{ nom: '<img src=x onerror="window.__xss=1">Piège', prix: '1 €', lien: 'javascript:window.__xss=2', liens: [{ nom: 'mal', url: 'javascript:window.__xss=3' }] }] };
const LIENS = { titre: 'Sources', liens: [{ titre: 'Test Les Numériques', url: 'https://www.lesnumeriques.com/x', description: 'banc de vitesse' }, { titre: 'Fiche Brother', url: 'https://www.brother.fr/x' }] };
const ETAPES = { etapes: [{ titre: 'Brancher le scanner', texte: 'USB-C ou Wi-Fi', fait: true }, { titre: 'Régler le dossier de dépôt Paperless', texte: 'consume sur le NAS' }, { titre: 'Scanner une première liasse' }] };
const RECO = { titre: 'Brother ADS-1800W', prix: '286,76 €', texte: 'Scan Wi-Fi direct vers Paperless, 60 ipm.', lien: 'https://www.amazon.fr/dp/ads1800' };

const PAGE = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Essai composants</title><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/themes.css"></head>
<body style="overflow:auto;height:auto"><main id="fil" style="max-width:860px;margin:20px auto;padding:0 14px">
<div class="m-body"><p>Pour scanner vite à la chaîne en imprimant peu, je prendrais un <strong>scanner dédié recto verso en un passage</strong> et une petite laser : c'est le plus rapide pour le prix.</p>
<div id="b1">${bloc('produits', PRODUITS)}</div>
<div id="b2">${bloc('reco', RECO)}</div><div id="b3">${bloc('etapes', ETAPES)}</div><div id="b4">${bloc('liens', LIENS)}</div>
<div id="b5">${bloc('produits', PIEGE)}</div><div id="b6">${bloc('produits', '{ "produits": [ { "nom": "x" ')}</div></div>
</main><textarea id="input"></textarea><script type="module" src="/composants-chat.js"></script></body></html>`;

const MIME = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const vigDemandes = [], vigProduit = [];
const srv = http.createServer((req, res) => {
  const U = new URL(req.url, 'http://x'), p = decodeURIComponent(U.pathname);
  if (p === '/essai') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(PAGE); }
  if (p === '/api/vignette') {
    const u = U.searchParams.get('u') || ''; vigDemandes.push(u); if (U.searchParams.get('p') === '1') vigProduit.push(u);
    const cle = u.replace(/\/$/, '').split('/').pop();
    const f = VIG && existsSync(VIG) ? readdirSync(VIG).find(n => n.replace(/\.[a-z]+$/, '') === cle) : null;
    if (f) { res.writeHead(200, { 'content-type': MIME[extname(f)] || 'image/jpeg' }); return res.end(readFileSync(join(VIG, f))); }
    res.writeHead(404); return res.end();
  }
  const f = join(WEB, p.replace(/^\/+/, ''));
  if (f.startsWith(WEB) && existsSync(f) && statSync(f).isFile()) { res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' }); return res.end(readFileSync(f)); }
  res.writeHead(404); res.end();
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;

const br = await chromium.launch();
try {
  check('index.html charge le module', /<script type="module" src="\/composants-chat\.js"><\/script>/.test(readFileSync(join(WEB, 'index.html'), 'utf8')));
  for (const theme of ['dark', 'light']) {
    const ctx = await br.newContext({ viewport: { width: 1000, height: 1200 }, colorScheme: theme });
    const page = await ctx.newPage();
    const dehors = [], erreurs = [];
    page.on('request', r => { if (!r.url().startsWith(B) && !r.url().startsWith('data:')) dehors.push(r.url()); });
    page.on('pageerror', e => erreurs.push(e.message));
    page.on('popup', p => p.close());
    await page.goto(B + '/essai');
    if (theme === 'dark') await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'sombre'));
    await page.waitForSelector('#b1 .cc-bt');
    await page.waitForTimeout(500);
    const t = `[${theme}] `;
    // Vue Boutique (07/12, « une sorte d'Amazon intégré ») : par défaut dès 2 produits.
    check(t + 'Boutique par défaut : 5 vignettes produit', await page.locator('#b1 .cc-bt').count() === 5);
    const tx = i => page.locator('#b1 .cc-bt').nth(i).innerText();
    check(t + 'Boutique : « Le moins cher » sur le MB5150 (145 €), « Mon choix » sur le duo', (await tx(3)).includes('Le moins cher') && (await tx(0)).includes('Mon choix'));
    check(t + 'Boutique : remise calculée (−10 %), prix barré, livraison gratuite, vendeur, étoiles', (await tx(1)).includes('−10 %') && (await tx(1)).includes('319,00') && (await tx(1)).includes('Livraison gratuite') && (await tx(1)).includes('Vendu par Amazon.fr') && await page.locator('#b1 .cc-bt').nth(1).locator('.cc-etoiles').count() === 1);
    check(t + 'Boutique : bouton « Voir chez Amazon.fr » vers la page du marchand', await page.locator('#b1 .cc-bt').nth(1).locator('a.cc-bt-voir[href="https://www.amazon.fr/dp/ads1800"]').count() === 1 && (await tx(1)).includes('Voir chez Amazon.fr'));
    check(t + 'Boutique : vignette produit demandée avec p=1 (bannières de site refusées)', vigProduit.length > 0);
    await page.locator('#b1').screenshot({ path: join(OUT, `produits-boutique-${theme}.png`) });
    await page.click('#b1 .cc-puce[data-v="Darty"]');
    check(t + 'Filtre marchand Darty : 1 produit', await page.locator('#b1 .cc-bt').count() === 1 && (await tx(0)).includes('MB5150'));
    await page.click('#b1 .cc-puce[data-v=""]');
    await page.fill('#b1 input[data-cc-f="budget"]', '300'); await page.locator('#b1 input[data-cc-f="budget"]').dispatchEvent('change');
    check(t + 'Budget max 300 € : 3 produits', await page.locator('#b1 .cc-bt').count() === 3, await page.locator('#b1 .cc-bt').count());
    await page.fill('#b1 input[data-cc-f="budget"]', ''); await page.locator('#b1 input[data-cc-f="budget"]').dispatchEvent('change');
    await page.locator('#b1 .cc-bt').nth(4).hover(); await page.click('#b1 .cc-bt >> nth=4 >> .cc-bt-x');
    check(t + '« Pas intéressé » : carte masquée, « Réafficher » proposé', await page.locator('#b1 .cc-bt').count() === 4 && await page.locator('#b1 [data-cc-f="reafficher"]').count() === 1);
    await page.click('#b1 [data-cc-f="reafficher"]');
    await page.click('#b1 .cc-bt >> nth=2 >> [data-cc-f="plus"]');
    check(t + '« Plus comme ça » prépare la demande sans l\'envoyer', (await page.inputValue('#input')).includes('DS-410'));
    await page.fill('#input', '');
    await page.click('#b1 [data-cc-vue="carrousel"]');
    check(t + 'Carrousel (au choix) : 5 offres', await page.locator('#b1 .cc-of').count() === 5 && await page.locator('#b1 .cc-fl-d').count() === 1);
    check(t + 'Carrousel : promo barrée, vendeur, livraison gratuite, retrait, étoiles', (await page.locator('#b1 .cc-of').nth(1).innerText()).includes('319,00') && (await page.locator('#b1 .cc-of').nth(1).innerText()).includes('Livraison gratuite') && await page.locator('#b1 .cc-of').nth(1).locator('.cc-etoiles').count() === 1 && (await page.locator('#b1 .cc-of').nth(3).innerText()).includes('En magasin · 3,2 km'));
    await page.locator('#b1').screenshot({ path: join(OUT, `produits-carrousel-${theme}.png`) });
    await page.click('#b1 [data-cc-vue="cartes"]');
    check(t + '5 cartes produit', await page.locator('#b1 .cc-carte').count() === 5);
    check(t + '« Mon choix » sur le produit conseillé', (await page.locator('#b1 .cc-carte.cc-choisi .cc-nom').textContent())?.includes('ADS-1300'));
    check(t + 'Liens nommés, pas d\'adresse brute', !(await page.locator('#b1').innerText()).includes('https://') && await page.locator('#b1 a:has-text("Amazon")').count() >= 3);
    check(t + 'Vignettes demandées à /api/vignette avec le lien produit', vigDemandes.some(u => u.includes('idealo.fr/prix/204057916')));
    // Hauteur réelle : aucune boîte verticale à défilement dans le composant.
    const defile = await page.evaluate(() => [...document.querySelectorAll('.cc, .cc *')].filter(e => { const s = getComputedStyle(e); return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1; }).length);
    check(t + 'Pas de barre de défilement verticale interne', defile === 0, defile);
    if (theme === 'dark') {
      await page.locator('#b1').screenshot({ path: join(OUT, 'produits-cartes-sombre.png') });
      await page.selectOption('#b1 [data-cc-tri]', 'prix:asc');
      const noms = await page.locator('#b1 .cc-nom').allTextContents();
      check(t + 'Tri prix croissant : MB5150 (145 €) en premier, MF463dw (368 €) en dernier', noms[0].includes('MB5150') && noms.at(-1).includes('MF463'), noms.join(' | '));
      await page.selectOption('#b1 [data-cc-tri]', 'scan');
      const n2 = await page.locator('#b1 .cc-nom').allTextContents();
      check(t + 'Tri par vitesse de scan : MF463dw (100 ipm) en premier', n2[0].includes('MF463'), n2.join(' | '));
      await page.click('#b1 [data-cc-vue="tableau"]');
      check(t + 'Vue tableau : 5 lignes, tri gardé', await page.locator('#b1 .cc-tab tbody tr').count() === 5 && (await page.locator('#b1 .cc-tab tbody tr').first().innerText()).includes('MF463'));
      await page.selectOption('#b1 [data-cc-tri]', 'ordre');
      await page.locator('#b1').screenshot({ path: join(OUT, 'produits-tableau-sombre.png') });
      await page.click('#b1 [data-cc-vue="cartes"]');
      check(t + 'Recommandation, étapes et liens affichés', await page.locator('#b2 .cc-reco').count() === 1 && await page.locator('#b3 .cc-etapes li').count() === 3 && await page.locator('#b4 .cc-lien-c').count() === 2);
      await page.locator('#b2, #b3, #b4').first().screenshot({ path: join(OUT, 'reco-sombre.png') });
      await page.locator('main').screenshot({ path: join(OUT, 'tout-sombre.png') });
      check(t + 'Piège : nom affiché en texte, aucun lien javascript:', await page.evaluate(() => !window.__xss) && await page.locator('#b5 a[href^="javascript"]').count() === 0 && (await page.locator('#b5').innerText()).includes('<img'));
      await page.locator('#b5 a.cc-carte-img').click().catch(() => {});
      check(t + 'Piège : clic sans effet', await page.evaluate(() => !window.__xss));
      check(t + 'JSON faux : signalé, texte gardé', (await page.locator('#b6 .cc-erreur').count()) === 1 && (await page.locator('#b6 pre').innerText()).includes('"nom"'));
    } else await page.locator('#b1').screenshot({ path: join(OUT, 'produits-cartes-clair.png') });
    check(t + 'Aucune requête hors de la machine', dehors.length === 0, dehors.join(' '));
    check(t + 'Aucune erreur JavaScript', erreurs.length === 0, erreurs.join(' | '));
    await ctx.close();
  }
  const tel = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: 'dark' });
  const p = await tel.newPage(); await p.goto(B + '/essai'); await p.waitForSelector('#b1 .cc-bt'); await p.waitForTimeout(400);
  const large = await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  check('[téléphone] pas de défilement horizontal de la page', large);
  await p.locator('#b1').screenshot({ path: join(OUT, 'produits-telephone.png') });
  await tel.close();
} finally { await br.close(); srv.close(); }
console.log(`\n${ok} OK, ${ko} échec(s) — captures : ${OUT}`);
process.exit(ko ? 1 : 0);
