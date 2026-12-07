// Suite 28 (30/11) : aperçu bureautique dans un vrai navigateur (Chromium de l'image), sur une COPIE isolée de Jacquard.
// Vérifie : Excel XML et xlsx en tableau à onglets (jamais le XML brut, formules à part), docx en page, pptx en diapos,
// PDF en pages pdf.js (servi par Jacquard) avec UNE seule barre (page n/N, zoom, télécharger), aucune requête hors de
// Jacquard, « Exporter en… » qui écrit le fichier à côté. Captures : test/resultats/bureautique/ (avant = visionneuse de
// Chrome dans l'ancienne version, si un 2e dossier de code est donné).
// Usage : node test/ui/t28-bureautique.mjs [dossier du code] [dossier du code « avant » (facultatif)]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, readFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE), AVANT = process.argv[3] ? resolve(process.argv[3]) : null;
const OUT = join(RACINE, 'test', 'resultats', 'bureautique'); mkdirSync(OUT, { recursive: true });
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

// Fichiers d'essai produits par les convertisseurs du code testé (vrais xlsx / docx / pptx / pdf).
const { lireSource, exporter, pdfDepuisHtml } = await import(join(SRC, 'server', 'bureautique.mjs'));
const fix = mkdtempSync(join(tmpdir(), 'jacquard-bur-ui-'));
const XML = process.env.BUREAUTIQUE_XML && existsSync(process.env.BUREAUTIQUE_XML) ? readFileSync(process.env.BUREAUTIQUE_XML) : null;
writeFileSync(join(fix, 'Comptes.xml'), XML || `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Bord"><Table><Row><Cell ss:Formula="=SUM(Factures!R2C3:R9C3)"/></Row></Table></Worksheet><Worksheet ss:Name="Factures"><Table><Row><Cell><Data ss:Type="String">Heures</Data></Cell><Cell><Data ss:Type="String">Taux</Data></Cell><Cell><Data ss:Type="String">Montant</Data></Cell></Row><Row><Cell><Data ss:Type="Number">9</Data></Cell><Cell><Data ss:Type="Number">40</Data></Cell><Cell ss:Formula="=RC[-2]*RC[-1]"/></Row></Table></Worksheet></Workbook>`);
writeFileSync(join(fix, 'rapport.md'), '# Rapport de stage\n\nPremière partie, avec du **gras** et de l’*italique*.\n\n## Objectifs\n- Comprendre le robot\n- Programmer en Python\n  - capteurs\n\n| Semaine | Tâche |\n|---|---|\n| 1 | Montage |\n| 2 | Code |\n\n> À relire avec le tuteur.\n');
writeFileSync(join(fix, 'cours.diapos.md'), '# Cours de robotique\n## Séance 1 — capteurs\n\n---\n\n# Objectifs\n- Comprendre un capteur à ultrasons\n- Lire une distance en Python\n- Faire éviter un obstacle au robot\n\nNotes : apporter les robots chargés\n\n---\n\n# Exercice\n1. Brancher le capteur\n2. Afficher la distance\n');
const fichiers = {
  'Comptes.xml': readFileSync(join(fix, 'Comptes.xml')),
  'Comptes.xlsx': await exporter(lireSource(join(fix, 'Comptes.xml')), 'xlsx'),
  'rapport.md': readFileSync(join(fix, 'rapport.md')),
  'rapport.docx': await exporter(lireSource(join(fix, 'rapport.md')), 'docx'),
  'cours.diapos.md': readFileSync(join(fix, 'cours.diapos.md')),
  'cours.pptx': await exporter(lireSource(join(fix, 'cours.diapos.md')), 'pptx'),
  'rapport.pdf': await exporter(lireSource(join(fix, 'rapport.md')), 'pdf'),
};

async function lancerJacquard(src, port) {
  const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-bureautique-'));
  const app = join(run, 'app'); mkdirSync(app, { recursive: true });
  for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config', 'electron']) if (existsSync(join(src, d))) cpSync(join(src, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
  cpSync(join(src, 'package.json'), join(app, 'package.json'));
  symlinkSync(existsSync(join(src, 'node_modules')) ? join(src, 'node_modules') : join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
  writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: { dossier_central: null, archive_nas: null, profil: [] }, fournisseurs: { codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
  const pj = join(run, 'data', 'projets', 'jacquard'); mkdirSync(pj, { recursive: true });
  for (const [n, b] of Object.entries(fichiers)) writeFileSync(join(pj, n), b);
  const env = { ...process.env, JACQUARD_TEST_DIR: join(run, 'data'), JACQUARD_PORT: String(port), JACQUARD_GMAIL_DIR: join(run, 'google'), JACQUARD_ATTENTE_AUTO: '0' };
  const proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: 'ignore' });
  for (let i = 0; i < 300; i++) { try { await fetch(`http://127.0.0.1:${port}/api/login/etat`); break; } catch { await sleep(200); } }
  return { proc, base: `http://127.0.0.1:${port}`, pj };
}

let br, J, A;
try {
  br = await chromium.launch({ headless: true });
  // ---------- Avant : l'ancienne version montrait le PDF dans la visionneuse intégrée de Chrome ----------
  if (AVANT) {
    A = await lancerJacquard(AVANT, 7992);
    const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    const p = await ctx.newPage();
    await p.goto(A.base + '/offline.html'); await p.evaluate(async l => fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }), LOGIN);
    await p.goto(A.base + '/'); await sleep(1500);
    // Ancien aperçu : un Excel XML était montré en code brut (le PDF passait par la visionneuse de Chrome, absente du
    // Chromium sans écran : elle ne peut pas être capturée ici).
    await p.evaluate(async () => { const t = await fetch('/api/projects/jacquard/brut?chemin=Comptes.xml').then(r => r.text()); const ap = document.getElementById('apercu'); if (ap) { ap.hidden = false; document.body.classList.add('ap-on'); document.getElementById('ap-b').innerHTML = `<div class="m-body"><pre><code>${t.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).slice(0, 20000)}</code></pre></div>`; } });
    await sleep(500); await p.screenshot({ path: join(OUT, 'avant-excel-xml-code-brut.png') });
    await ctx.close();
  }
  // ---------- Après ----------
  J = await lancerJacquard(SRC, 7993);
  const ctx = await br.newContext({ viewport: { width: 1500, height: 950 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const erreurs = [], dehors = [];
  page.on('pageerror', e => erreurs.push(e.message));
  page.on('request', r => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !/^(data|blob):/.test(r.url())) dehors.push(r.url()); });
  await page.goto(J.base + '/offline.html');
  await page.evaluate(async l => fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }), LOGIN);
  await page.goto(J.base + '/'); await sleep(2000);
  const ouvrir = async chemin => { await page.evaluate(c => document.dispatchEvent(new CustomEvent('bt-ouvrir', { detail: { pid: 'jacquard', chemin: c } })), chemin); await page.waitForFunction(() => !/Chargement…/.test(document.querySelector('#ap-b')?.innerText || 'Chargement…'), null, { timeout: 30000 }).catch(() => {}); await sleep(700); };
  const cap = n => page.screenshot({ path: join(OUT, `${n}.png`) });
  const barres = () => page.$$eval('#ap-b .bt-barre-unique', l => l.length);

  await ouvrir('Comptes.xml');
  const t1 = await page.$eval('#ap-b', e => e.innerText).catch(() => '');
  check('Excel XML : tableau à onglets, pas le XML brut', !!(await page.$('#ap-b .bt-classeur')) && !/<Workbook|urn:schemas/.test(t1), t1.slice(0, 200));
  check('Excel XML : invitation à l’exporter en .xlsx', /Excel XML 2003/.test(t1));
  check('Une seule barre (zoom, exporter, voir le code, télécharger)', (await barres()) === 1 && /Voir le code/.test(t1) && /Télécharger/.test(t1));
  const onglets = await page.$$eval('#ap-b .bt-onglet', l => l.map(b => b.innerText));
  check('Onglets du classeur', onglets.length >= 2, onglets.join(' | '));
  await cap('1-excel-xml-onglets');
  await page.click('#ap-b .bt-onglet:nth-of-type(2)'); await sleep(300);
  const vis = await page.$eval('#ap-b .bt-feuille:not([hidden])', e => e.innerText).catch(() => '');
  check('Changement d’onglet', vis && vis !== '' , vis.slice(0, 120));
  const fx = await page.$('#ap-b [data-bt-formules]'); if (fx) { await fx.check(); await sleep(200); }
  check('Bascule « Formules » : =formule affichée', /=/.test(await page.$eval('#ap-b', e => e.innerText)));
  await cap('2-excel-xml-formules');
  await page.click('#ap-b [data-bt-code]'); await sleep(500);
  check('« Voir le code » montre le XML à part', /Workbook/.test(await page.$eval('#ap-b [data-bt-source]', e => e.innerText).catch(() => '')));
  await page.click('#ap-b [data-bt-code]');
  await page.selectOption('#ap-b [data-bt-export]', 'xlsx'); await page.waitForSelector('#ap-b [data-bt-ouvrir]', { timeout: 30000 }).catch(() => {});
  check('« Exporter en Excel » : fichier écrit à côté', existsSync(join(J.pj, 'Comptes.xlsx')) && /Comptes \(2\)\.xlsx|Comptes\.xlsx/.test(await page.$eval('#ap-b [data-bt-msg]', e => e.innerText).catch(() => '')));
  await cap('3-export-xlsx');

  await ouvrir('Comptes.xlsx');
  check('xlsx : tableau calculé (montant 360,00 ou 360)', /360/.test(await page.$eval('#ap-b', e => e.innerText)));
  await cap('4-xlsx');

  await ouvrir('rapport.docx');
  const doc = await page.$eval('#ap-b .bt-page', e => e.innerHTML).catch(() => '');
  check('docx : page rendue (titre, liste, tableau)', /<h1/.test(doc) && /<ul/.test(doc) && /<table/.test(doc) && (await barres()) === 1);
  await cap('5-docx');

  await ouvrir('cours.pptx');
  const nd = await page.$$eval('#ap-b .bt-diapo', l => l.length);
  check('pptx : 3 diapos rendues, position « 1 / 3 »', nd === 3 && /1 \/ 3/.test(await page.$eval('#ap-b [data-bt-pos]', e => e.innerText).catch(() => '')), nd);
  await cap('6-pptx');

  await ouvrir('cours.diapos.md');
  check('Diapos Markdown (format de travail) : rendues en diapos', (await page.$$eval('#ap-b .bt-diapo', l => l.length)) === 3);

  await ouvrir('rapport.pdf');
  await page.waitForSelector('#ap-b .bt-pdf-page canvas', { timeout: 30000 }).catch(() => {});
  check('PDF : pages dessinées par pdf.js (canvas), sans la visionneuse de Chrome', (await page.$$eval('#ap-b .bt-pdf-page canvas', l => l.length)) >= 1 && !(await page.$('#ap-b iframe, #ap-b embed')));
  check('PDF : une seule barre, « page n / N », zoom, télécharger', (await barres()) === 1 && /\d+ \/ \d+/.test(await page.$eval('#ap-b [data-bt-pos]', e => e.innerText).catch(() => '')) && !!(await page.$('#ap-b [data-bt-zoom="+"]')));
  await cap('7-pdf-apres');
  await page.click('#ap-b [data-bt-zoom="+"]'); await sleep(1200);
  check('Zoom : 120 %', /120 %/.test(await page.$eval('#ap-b [data-bt-zval]', e => e.innerText)));

  await ouvrir('rapport.md');
  check('Markdown : barre « Exporter en… » au-dessus du rendu habituel', !!(await page.$('#ap-b [data-bt-export]')) && !!(await page.$('#ap-b .m-body')));

  // Thème sombre : la barre suit les couleurs de Jacquard.
  await page.emulateMedia({ colorScheme: 'dark' }); await ouvrir('Comptes.xlsx'); await cap('8-xlsx-sombre');
  // Téléphone
  await page.setViewportSize({ width: 390, height: 844 }); await ouvrir('cours.pptx'); await cap('9-pptx-telephone');

  check('Aucune requête hors de Jacquard (pas de CDN, pas de ressource du fichier)', !dehors.length, dehors.join(' '));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('exception', false, e.stack); }
finally { await br?.close(); J?.proc.kill(); A?.proc.kill(); }
writeFileSync(join(OUT, 'resultats.json'), JSON.stringify(res, null, 1));
const ko = res.filter(r => !r.ok).length;
console.log(`\n${res.length - ko}/${res.length} vérifications réussies — captures dans ${OUT}`);
process.exit(ko ? 1 : 0);
