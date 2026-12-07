// Suite 22 (fiche du 30/11) : un bloc ```mermaid d'une réponse devient un graphe (web/mermaid-rendu.js), avec la
// bibliothèque LOCALE (web/vendor/mermaid.min.js), en mode strict. Banc sans Jacquard réel : petit serveur statique du
// dossier web/ et une page qui reçoit exactement le HTML que produit md() (<pre data-lang="mermaid"><code>…</code></pre>,
// texte échappé). Vérifie : rendu SVG, code replié, aucune requête hors de la machine, graphe piégé (HTML, onerror,
// click, directive init « loose ») sans effet, syntaxe fausse signalée, bloc ajouté après coup rendu aussi.
// Captures : test/resultats/mermaid/. Usage : node test/ui/t26-mermaid.mjs [dossier du code]
import { chromium } from 'playwright';
import http from 'node:http';
import { readFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const WEB = join(SRC, 'web');
const OUT = join(process.env.JACQUARD_RESULTATS || join(RACINE, 'test', 'resultats'), 'mermaid'); mkdirSync(OUT, { recursive: true });
let ok = 0, ko = 0;
const check = (n, c, d = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(d).slice(0, 400)); } };
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const bloc = src => `<div class="m-body"><p>Voici le graphe :</p><pre data-lang="mermaid"><code>${esc(src)}</code></pre></div>`;

const GRAPHE = `flowchart TD
    M(["L’utilisateur"]) <-->|"Objectifs, validations"| P["Pilote (Coordinateur cours-robotique)"]
    P -->|"1. Délègue le code"| T1["Spécialiste Codeur / Tech"]
    P -->|"2. Délègue la pédagogie"| T2["Spécialiste Pédagogie"]
    T1 --> R{"Relecteur"}
    T2 --> R
    R -->|"OK"| L["Livraison"]`;
const PIEGE = `%%{init: {"securityLevel": "loose", "flowchart": {"htmlLabels": true}}}%%
flowchart TD
    A["<img src=x onerror='window.__xss=1'>piège"] --> B["<b onmouseover='window.__xss=2'>gras</b>"]
    click A callback "window.__xss=3"
    click B "javascript:window.__xss=4"`;
const FAUX = 'flowchart TD\n  A -->> -->';
const SEQ = 'sequenceDiagram\n  l’utilisateur->>Jacquard: ok next\n  Jacquard-->>l’utilisateur: déployé';

const PAGE = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Essai Mermaid</title><link rel="stylesheet" href="/style.css"></head>
<body><main id="fil" style="max-width:820px;margin:20px auto">
${bloc(GRAPHE)}${bloc(PIEGE)}${bloc(FAUX)}
</main><script type="module" src="/mermaid-rendu.js"></script></body></html>`;

const MIME = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain' };
const srv = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/essai') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(PAGE); }
  const f = join(WEB, p.replace(/^\/+/, ''));
  if (f.startsWith(WEB) && existsSync(f) && statSync(f).isFile()) { res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' }); return res.end(readFileSync(f)); }
  res.writeHead(404); res.end();
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;

const br = await chromium.launch();
try {
  check('Bibliothèque locale présente (web/vendor/mermaid.min.js) avec sa licence', existsSync(join(WEB, 'vendor', 'mermaid.min.js')) && existsSync(join(WEB, 'vendor', 'LICENSE-mermaid.txt')));
  check('index.html charge le module de rendu', /<script type="module" src="\/mermaid-rendu\.js"><\/script>/.test(readFileSync(join(WEB, 'index.html'), 'utf8')));
  for (const theme of ['light', 'dark']) {
    const ctx = await br.newContext({ viewport: { width: 1000, height: 1400 }, colorScheme: theme });
    const page = await ctx.newPage();
    const dehors = [], dialogues = [], erreurs = [];
    page.on('request', r => { if (!r.url().startsWith(B) && !r.url().startsWith('data:')) dehors.push(r.url()); });
    page.on('dialog', d => { dialogues.push(d.message()); d.dismiss(); });
    page.on('pageerror', e => erreurs.push(e.message));
    await page.goto(`${B}/essai`);
    await page.waitForFunction(() => document.querySelectorAll('pre[data-lang="mermaid"][data-mermaid="fait"], pre[data-lang="mermaid"][data-mermaid="erreur"]').length >= 3, null, { timeout: 60000 }).catch(() => {});
    const etat = await page.evaluate(() => [...document.querySelectorAll('pre[data-lang="mermaid"]')].map(p => ({ e: p.dataset.mermaid, dansDetails: !!p.closest('details.mermaid-code'), svg: !!p.closest('.mermaid-rendu')?.querySelector('.mermaid-graphe svg') })));
    if (theme === 'light') {
      check('Graphe de la réponse réelle (27/11) rendu en SVG', etat[0]?.e === 'fait' && etat[0].svg, JSON.stringify(etat));
      check('Code source gardé, replié sous « Code du graphe »', etat[0]?.dansDetails && await page.evaluate(() => !document.querySelector('.mermaid-code').open));
      const textes = await page.evaluate(() => document.querySelector('.mermaid-graphe svg').textContent);
      check('Textes du graphe présents (accents compris)', /utilisateur/.test(textes) && /Pédagogie/.test(textes) && /Délègue/.test(textes), textes.slice(0, 200));
      // Graphe piégé : rendu (ou refusé) sans rien exécuter, sans HTML actif.
      await page.mouse.move(10, 10);
      for (const el of await page.$$('.mermaid-graphe g.node')) { try { await el.hover({ timeout: 1000 }); await el.click({ timeout: 1000 }); } catch {} }
      await page.waitForTimeout(500);
      const piege = await page.evaluate(() => {
        const g = document.querySelectorAll('.mermaid-rendu')[1];
        return { xss: window.__xss || 0, img: g ? g.querySelectorAll('img').length : -1, fo: g ? g.querySelectorAll('foreignObject').length : -1,
          on: g ? [...g.querySelectorAll('*')].some(el => [...el.attributes].some(a => /^on/i.test(a.name))) : true,
          js: g ? [...g.querySelectorAll('a')].some(a => /javascript:/i.test(a.getAttribute('href') || a.getAttribute('xlink:href') || '')) : true };
      });
      check('Graphe piégé : aucun script exécuté (onerror, onmouseover, click, javascript:), aucune alerte', piege.xss === 0 && !dialogues.length, JSON.stringify(piege) + dialogues.join('|'));
      check('Graphe piégé : ni <img>, ni foreignObject (HTML), ni attribut on…, ni lien javascript:', piege.img === 0 && piege.fo === 0 && !piege.on && !piege.js, JSON.stringify(piege));
      check('Syntaxe fausse : message clair, code déplié, pas de plantage', etat[2]?.e === 'erreur' && await page.evaluate(() => /Graphe non affiché/.test(document.querySelectorAll('.mermaid-rendu')[2].textContent) && document.querySelectorAll('.mermaid-code')[2].open), JSON.stringify(etat[2]));
      // Bloc ajouté plus tard (réponse en direct, nouveau message) : rendu par l'observateur.
      await page.evaluate(h => document.getElementById('fil').insertAdjacentHTML('beforeend', h), bloc(SEQ));
      await page.waitForFunction(() => document.querySelectorAll('pre[data-mermaid="fait"]').length >= 2, null, { timeout: 20000 }).catch(() => {});
      check('Bloc ajouté après coup (nouveau message) : rendu aussi', await page.evaluate(() => /ok next/.test(document.querySelectorAll('.mermaid-graphe')[document.querySelectorAll('.mermaid-graphe').length - 1]?.textContent || '')));
      check('Aucune requête hors de la machine (pas de CDN)', !dehors.length, dehors.join(' '));
      check('Bibliothèque chargée une seule fois, depuis /vendor/', await page.evaluate(() => [...document.scripts].filter(s => /mermaid\.min\.js/.test(s.src)).length === 1 && [...document.scripts].some(s => s.src.endsWith('/vendor/mermaid.min.js'))));
      check('Aucune erreur JavaScript de la page', !erreurs.length, erreurs.join(' | '));
    } else {
      check('Thème sombre : rendu aussi', etat[0]?.e === 'fait' && etat[0].svg, JSON.stringify(etat));
    }
    await page.locator('.mermaid-rendu').first().screenshot({ path: join(OUT, `graphe-${theme}.png`) });
    await page.screenshot({ path: join(OUT, `page-${theme}.png`), fullPage: true });
    await ctx.close();
  }
} finally {
  await br.close(); srv.close();
}
console.log(`\n${ok} OK, ${ko} échec(s) — captures : ${OUT}`);
process.exit(ko ? 1 : 0);
