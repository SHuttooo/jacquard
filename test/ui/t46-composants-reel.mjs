// Suite 46 (02/12) — composants du chat dans le VRAI Jacquard (copie isolée, faux modèle) : une réponse de recherche de
// produits (bloc ```produits) s'affiche en cartes dans le fil, une adresse nue devient le nom du site, un fichier cité
// devient une carte avec icône qui s'ouvre dans l'aperçu À CÔTÉ du chat, et « Retour » depuis la page Fichiers ramène
// au fil (pas à l'accueil). Vignettes : la route réelle /api/vignette, cache prérempli si JACQUARD_VIGNETTES=<dossier>
// (images <clé>.jpeg récupérées par server/vignettes.mjs sur le PC), sinon l'initiale du produit.
// Usage : node test/ui/t46-composants-reel.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const OUT = join(process.env.JACQUARD_RESULTATS || join(RACINE, 'test', 'resultats'), 'composants-reel'); mkdirSync(OUT, { recursive: true });
const MOCK = 7961, PORT = 7962, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t46';
let nok = 0, nko = 0;
const check = (nom, ok, d = '') => { ok ? nok++ : nko++; console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && d ? ' — ' + String(d).slice(0, 400) : ''}`); };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t46-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fin: { bilan_explicite: false }, fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, claude: { actif: false }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const DATA = join(run, 'data');

const L = { ads1300: 'https://www.idealo.fr/prix/204057916/brother-ads-1300.html', ads1800: 'https://www.amazon.fr/dp/B0CYTKGLRP', ds410: 'https://www.idealo.fr/prix/5773016/epson-workforce-ds-410.html', mb5150: 'https://www.idealo.fr/prix/5035001/canon-maxify-mb5150.html', mf463: 'https://www.idealo.fr/prix/203058439/canon-i-sensys-mf463dw.html' };
const VIG = process.env.JACQUARD_VIGNETTES;
if (VIG && existsSync(VIG)) { const d = join(DATA, 'vignettes'); mkdirSync(d, { recursive: true }); for (const [k, u] of Object.entries(L)) { const f = readdirSync(VIG).find(n => n.startsWith(k + '.')); if (!f) continue; const h = createHash('sha1').update(u).digest('hex'); writeFileSync(join(d, h + '.img'), readFileSync(join(VIG, f))); writeFileSync(join(d, h + '.json'), JSON.stringify({ ok: true, type: 'image/jpeg', source: u })); } }

const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON, JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }

const REPONSE = `Je prendrais le **duo Brother ADS-1300 + HL-L2400DW** : un scanner recto verso en un passage à 60 faces/min et une petite laser qui ne sèche jamais. Si tu veux une seule machine, la Canon MF463dw scanne encore plus vite.

\`\`\`produits
${JSON.stringify({ criteres: [{ cle: 'scan', nom: 'Scan recto verso', mieux: 'haut' }, { cle: 'chargeur', nom: 'Chargeur' }, { cle: 'type', nom: 'Type' }], choix: 0, produits: [
  { nom: 'Brother ADS-1300 + HL-L2400DW', prix: '≈ 342 €', prix_note: 'les deux', lien: L.ads1300, resume: 'Scanner dédié ultra-rapide + petite laser N&B.', valeurs: { scan: '60 ipm', chargeur: '20 feuilles', type: 'Scanner + laser' }, liens: [{ nom: 'Amazon', url: 'https://www.amazon.fr/dp/B0D1T3SN8B' }] },
  { nom: 'Brother ADS-1800W', prix: '286,76 €', lien: L.ads1800, resume: 'Scan Wi-Fi direct vers Paperless sur le NAS.', valeurs: { scan: '60 ipm', chargeur: '20 feuilles', type: 'Scanner Wi-Fi' }, liens: [{ nom: 'Offres Idealo', url: 'https://www.idealo.fr/' }] },
  { nom: 'Epson WorkForce DS-410', prix: '≈ 284 €', lien: L.ds410, resume: 'Chargeur 50 feuilles pour les grosses liasses.', valeurs: { scan: '52 ipm', chargeur: '50 feuilles', type: 'Scanner USB' } },
  { nom: 'Canon MAXIFY MB5150', prix: 'dès 145 €', lien: L.mb5150, resume: 'La moins chère ; jet d\'encre : imprimer toutes les 2-3 semaines.', valeurs: { scan: '23 ipm', chargeur: '50 feuilles', type: 'Jet d\'encre' } },
  { nom: 'Canon i-SENSYS MF463dw', prix: '≈ 368 €', lien: L.mf463, resume: 'Une seule machine laser, scan le plus rapide.', valeurs: { scan: '100 ipm', chargeur: '50 feuilles', type: 'Laser N&B' }, liens: [{ nom: 'Fiche Canon', url: 'https://www.canon.fr/' }] }] }, null, 1)}
\`\`\`

Prix relevés le 02/12 sur les comparateurs (https://www.idealo.fr/prix/204057916/brother-ads-1300.html), à confirmer. Trace enregistrée dans \`notes/CARNET.md\`.`;

const mock = await fauxModele(MOCK);
let br;
try {
  await demarrer();
  br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 1500, height: 1000 }, serviceWorkers: 'block', colorScheme: 'dark' });
  const page = await ctx.newPage();
  const erreurs = []; page.on('pageerror', e => { if (!/serviceWorker.*sandboxed/.test(e.message)) erreurs.push(e.message); });
  const api = (c, m = 'GET', b) => page.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [c, m, b]);
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  const F = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id; await api(`/api/threads/${F}`, 'PATCH', { title: 'Choisir imprimante et scanner' });
  const libre = async () => { for (let i = 0; i < 80; i++) { await sleep(250); const d = (await api(`/api/threads/${F}`)).j; if (!d.occupe) return d; } };
  const dire = async t => { await api(`/api/threads/${F}/messages`, 'POST', { text: t, sel: 'lmstudio:faux-modele' }); await sleep(400); return libre(); };
  await page.goto(`${B}/#/p/jacquard/t/${F}`); await page.waitForSelector('#input', { timeout: 15000 }); await sleep(800);
  await dire('OUTIL:ecrire_fichier:' + JSON.stringify({ chemin: 'notes/CARNET.md', contenu: '# Carnet — Choisir imprimante et scanner\n\nPremière sélection proposée.\n' }));
  await dire('Trouve-moi la meilleure imprimante / scanner pas trop chère. REPONDS:' + Buffer.from(REPONSE).toString('base64'));
  // Vue Boutique par défaut depuis le 07/12 (« une sorte d'Amazon intégré »).
  await page.waitForSelector('#view .cc-bt', { timeout: 15000 }); await sleep(1200);
  check('Réponse du modèle : 5 produits en vitrine dans le fil', await page.locator('#view .cc-bt').count() === 5);
  check('« Mon choix » sur le duo Brother', (await page.locator('#view .cc-bt.cc-choisi .cc-bt-nom').textContent())?.includes('ADS-1300'));
  const vigOk = await page.evaluate(() => [...document.querySelectorAll('#view .cc-vig img')].filter(i => i.complete && i.naturalWidth > 0).length);
  check(`Vignettes servies par Jacquard (${vigOk}/5)`, VIG ? vigOk === 5 : true, vigOk);
  const nu = page.locator('#view a.lien-site').last();
  check('Adresse nue affichée comme nom du site', (await nu.textContent()) === 'idealo.fr' && (await nu.getAttribute('title')).startsWith('https://www.idealo.fr/prix/'));
  check('Fichier cité : carte avec icône', await page.locator('#view a.fichier-cite svg').count() >= 1 && (await page.locator('#view a.fichier-cite .fc-nom').last().textContent()) === 'CARNET.md');
  const msg = page.locator('#view .m-body', { has: page.locator('.cc-bt') }).last();
  await msg.screenshot({ path: join(OUT, 'reponse-produits.png') });
  await page.locator('#view a.fichier-cite').last().click(); await sleep(1200);
  check('Clic sur le fichier : aperçu ouvert À CÔTÉ du chat, pas la page Fichiers', !(await page.locator('#apercu').isHidden()) && (await page.locator('#ap-nom').textContent()) === 'CARNET.md' && (await page.evaluate(() => location.hash)).includes(`/t/${F}`));
  await page.screenshot({ path: join(OUT, 'fichier-apercu.png') });
  await page.evaluate(() => { document.querySelector('#ap-x, [data-ap-fermer]')?.click(); });
  await page.evaluate(() => { location.hash = '#/fichiers'; }); await sleep(1200);
  await page.locator('#crumbs button').first().click(); await sleep(1000);
  check('Retour depuis Fichiers : revient au fil d\'origine', (await page.evaluate(() => location.hash)).includes(`/t/${F}`), await page.evaluate(() => location.hash));
  // Rendu en direct (02/12) : une page intégrée n'est pas recréée à chaque morceau de texte ; « <br> » d'un tableau = retour à la ligne.
  await dire('OUTIL:ecrire_fichier:' + JSON.stringify({ chemin: 'pages/comparatif.page.html', contenu: '<!doctype html><html><body style="margin:0;background:#1b1d22;color:#eee;font:14px sans-serif"><div style="height:300px;padding:12px">Comparatif (essai)</div></body></html>' }));
  const LIGNES = ['Voici le comparatif :', '', '![Comparatif](pages/comparatif.page.html)', '', '| Modèle | Prix |', '|---|---|', '| Canon MF461dw II<br>Laser N&B | 361,34 €<br>hors port |', ''];
  await dire('Montre le comparatif REPONDS:' + Buffer.from(LIGNES.join('\n')).toString('base64'));
  await page.waitForSelector('#view iframe.md-page-f.charge', { timeout: 15000, state: 'attached' });
  // Même chose qu'en direct : le HTML du message grandit morceau par morceau (web/fusion-dom.js, utilisé par web/app.js).
  const direct = await page.evaluate(async () => {
    const { fusionnerDom } = await import('/fusion-dom.js');
    const fig = document.querySelector('#view figure.md-page').outerHTML;
    const zone = document.createElement('div'); document.querySelector('#view .conv').append(zone);
    const poser = h => { const t = document.createElement('template'); t.innerHTML = h; fusionnerDom(zone, t.content); };
    let charges = 0;
    poser(`<p>Voici</p>${fig}<p>Ligne 1</p>`);
    const f = zone.querySelector('iframe'); f.addEventListener('load', () => charges++);
    await new Promise(r => setTimeout(r, 800)); const avant = charges;
    for (let i = 2; i < 8; i++) { poser(`<p>Voici le comparatif</p>${fig}<p>Ligne 1</p>${'<p>suite</p>'.repeat(i)}<div class="md-tab"><table><tr><td>x${i}</td></tr></table></div>`); await new Promise(r => setTimeout(r, 120)); }
    await new Promise(r => setTimeout(r, 800));
    const ok = zone.querySelector('iframe') === f && charges === avant && zone.querySelectorAll('p').length === 9;
    zone.remove(); return ok;
  });
  check('Pendant que Jacquard écrit : la page intégrée reste en place, pas rechargée (pas de page blanche)', direct);
  await libre(); await sleep(800);
  const cellule = page.locator('#view .md-tab td').first();
  check('« <br> » dans un tableau : retour à la ligne, pas de texte « <br> »', (await cellule.innerHTML()).includes('<br>') && !(await page.locator('#view .md-tab').last().innerText()).includes('<br>'));
  check('Aucune erreur JavaScript', erreurs.length === 0, erreurs.join(' | '));
} catch (e) { check('Déroulé sans exception', false, e.stack); console.log(log.slice(-1500)); }
finally { await br?.close(); if (proc?.exitCode === null) proc.kill(); mock.close?.(); }
console.log(`\n${nok} OK, ${nko} échec(s) — captures : ${OUT}`);
process.exit(nko ? 1 : 0);
