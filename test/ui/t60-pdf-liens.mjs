// Suite 60 : liens cliquables dans l'aperçu PDF (pdf.js) et « Ouvrir dans Chrome », dans un vrai navigateur, sur une
// COPIE isolée de Jacquard (port libre au hasard, identité du serveur vérifiée avant la connexion).
// PDF d'essai écrit à la main : page 1 avec un lien web, un lien interne vers la page 2, un lien « javascript: » (à
// ignorer) ; page 2 sans lien.
// Usage : node test/ui/t60-pdf-liens.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const OUT = join(RACINE, 'test', 'resultats', 'pdf-liens'); mkdirSync(OUT, { recursive: true });
let ok = 0, ko = 0;
const check = (n, c, d = '') => { if (c) { ok++; console.log('OK   ' + n); } else { ko++; console.log('ÉCHEC ' + n + (d ? ' — ' + String(d).slice(0, 400) : '')); } return !!c; };
const LOGIN = { identifiant: 'proprio', nom: 'Test', phrase: 'phrase de test longue' };
const WEB = 'https://exemple.test/documentation?p=1';

// ---------- PDF d'essai (objets numérotés, table xref exacte) ----------
function pdfAvecLiens() {
  const flux = t => `<< /Length ${Buffer.byteLength(t)} >>\nstream\n${t}\nendstream`;
  const p1 = 'BT /F1 18 Tf 72 720 Td (Page un : lien web) Tj ET\nBT /F1 18 Tf 72 640 Td (Aller a la page deux) Tj ET\nBT /F1 18 Tf 72 560 Td (Lien script) Tj ET';
  const p2 = 'BT /F1 18 Tf 72 720 Td (Page deux) Tj ET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R /Annots [8 0 R 9 0 R 10 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    flux(p1), flux(p2),
    `<< /Type /Annot /Subtype /Link /Rect [70 712 330 740] /Border [0 0 0] /A << /S /URI /URI (${WEB}) >> >>`,
    '<< /Type /Annot /Subtype /Link /Rect [70 632 330 660] /Border [0 0 0] /Dest [4 0 R /XYZ 0 792 0] >>',
    '<< /Type /Annot /Subtype /Link /Rect [70 552 330 580] /Border [0 0 0] /A << /S /URI /URI (javascript:alert(1)) >> >>',
  ];
  let s = '%PDF-1.4\n'; const off = [];
  objs.forEach((o, i) => { off.push(Buffer.byteLength(s)); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = Buffer.byteLength(s);
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  s += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(s, 'latin1');
}

const portLibre = () => new Promise((ok_, ko_) => { const s = createServer(); s.unref(); s.on('error', ko_); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok_(p)); }); });

async function lancer(src) {
  const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-pdf-liens-'));
  const app = join(run, 'app'); mkdirSync(app, { recursive: true });
  for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config', 'electron']) if (existsSync(join(src, d))) cpSync(join(src, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
  cpSync(join(src, 'package.json'), join(app, 'package.json'));
  symlinkSync(existsSync(join(src, 'node_modules')) ? join(src, 'node_modules') : join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
  writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: { dossier_central: null, archive_nas: null, profil: [] }, fournisseurs: { codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
  const pj = join(run, 'data', 'projets', 'jacquard'); mkdirSync(pj, { recursive: true });
  writeFileSync(join(pj, 'guide.pdf'), pdfAvecLiens());
  const port = await portLibre();
  const env = { ...process.env, JACQUARD_TEST_DIR: join(run, 'data'), JACQUARD_PORT: String(port), JACQUARD_GMAIL_DIR: join(run, 'google'), JACQUARD_ATTENTE_AUTO: '0' };
  const proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  let ident = false;
  for (let i = 0; i < 300 && !ident; i++) { try { const r = await fetch(`${base}/api/login/etat`); ident = r.ok && typeof (await r.json()) === 'object'; } catch { await sleep(200); } }
  return { proc, base, ident };
}

let br, J;
try {
  J = await lancer(SRC);
  if (!check('Serveur de test : le nôtre (route de connexion de Jacquard)', J.ident)) throw new Error('serveur introuvable');
  br = await chromium.launch({ headless: true });
  const ctx = await br.newContext({ viewport: { width: 1500, height: 950 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const erreurs = [], dehors = [];
  page.on('pageerror', e => erreurs.push(e.message));
  page.on('request', r => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !/^(data|blob):/.test(r.url())) dehors.push(r.url()); });
  await ctx.route(u => !['127.0.0.1', 'localhost'].includes(u.hostname) && /^https?:$/.test(u.protocol), r => r.abort());
  await page.goto(J.base + '/offline.html');
  await page.evaluate(async l => fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }), LOGIN);
  await page.goto(J.base + '/'); await sleep(2000);
  await page.evaluate(() => { window.__ouverts = []; window.open = (u, t, f) => { window.__ouverts.push([String(u), t, f]); return null; }; });
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('bt-ouvrir', { detail: { pid: 'jacquard', chemin: 'guide.pdf' } })));
  await page.waitForSelector('#ap-b .bt-pdf-page[data-page="1"] canvas', { timeout: 30000 }).catch(() => {});
  await page.waitForSelector('#ap-b .bt-pdf-page[data-page="1"] .bt-pdf-lien', { timeout: 10000 }).catch(() => {});
  const liens = await page.$$eval('#ap-b .bt-pdf-page[data-page="1"] a.bt-pdf-lien', l => l.map(a => ({ href: a.getAttribute('href'), target: a.target, rel: a.rel, dest: a.dataset.btDest || '', w: a.getBoundingClientRect().width, h: a.getBoundingClientRect().height })));
  const web = liens.find(l => l.href === WEB);
  check('Lien web du PDF : un <a> avec la bonne adresse', !!web, JSON.stringify(liens));
  check('Lien web : nouvel onglet, sans accès à la page (noopener noreferrer)', web?.target === '_blank' && /noopener/.test(web?.rel) && /noreferrer/.test(web?.rel), JSON.stringify(web));
  check('Lien web : zone cliquable à la taille du lien (≈ 260 × 28 pt à l’échelle)', web && web.w > 100 && web.h > 10 && web.w / web.h > 5, JSON.stringify(web));
  check('Lien « javascript: » du PDF : ignoré', !liens.some(l => /^javascript:/i.test(l.href || '')) && liens.length === 2, JSON.stringify(liens));
  const interne = liens.find(l => l.dest);
  check('Lien interne : présent (saut de page)', !!interne, JSON.stringify(liens));
  // Clic sur le lien interne → la page 2 arrive en haut de l'aperçu.
  const avant = await page.$eval('#ap-b .bt-pdf-page[data-page="2"]', e => e.getBoundingClientRect().top);
  await page.click('#ap-b .bt-pdf-page[data-page="1"] a.bt-pdf-lien[data-bt-dest]'); await sleep(600);
  const apres = await page.$eval('#ap-b .bt-pdf-page[data-page="2"]', e => e.getBoundingClientRect().top);
  const haut = await page.$eval('#ap-b', e => e.getBoundingClientRect().top);
  check('Lien interne : saute à la page 2', apres < avant - 200 && Math.abs(apres - haut) < 120, JSON.stringify({ avant, apres, haut }));
  check('Lien interne : l’adresse de Jacquard ne change pas', new URL(page.url()).hash === '' || !/#$/.test(page.url()), page.url());
  await page.screenshot({ path: join(OUT, '1-liens.png') });
  // Lien web cliqué : nouvel onglet demandé (bloqué hors de Jacquard ici), Jacquard reste sur sa page.
  await page.$eval('#ap-b .bt-pdf-page[data-page="1"]', e => e.scrollIntoView());
  const [onglet] = await Promise.all([ctx.waitForEvent('page', { timeout: 5000 }).catch(() => null), page.click(`#ap-b a.bt-pdf-lien[href="${WEB}"]`)]);
  check('Clic sur le lien web : ouvert dans un nouvel onglet, Jacquard reste en place', !!onglet && new URL(page.url()).origin === J.base, page.url());
  await onglet?.close().catch(() => {});

  // « Ouvrir dans Chrome » : navigateur → nouvel onglet sur le PDF ; appli de bureau → commande de l'appli (projet, chemin).
  check('Barre du PDF : bouton « Ouvrir dans Chrome »', !!(await page.$('#ap-b [data-bt-chrome]')));
  await page.click('#ap-b [data-bt-chrome]'); await sleep(300);
  const ouverts = await page.evaluate(() => window.__ouverts);
  check('Navigateur : « Ouvrir dans Chrome » ouvre le PDF dans un nouvel onglet', ouverts.length === 1 && /\/api\/projects\/jacquard\/brut\?chemin=guide\.pdf/.test(ouverts[0][0]) && ouverts[0][1] === '_blank', JSON.stringify(ouverts));
  await page.evaluate(() => { window.__appels = []; window.jacquardDesktop = { ouvrirDansChrome: async (pid, rel) => { window.__appels.push([pid, rel]); return { ok: true, avec: 'chrome' }; } }; });
  await page.click('#ap-b [data-bt-chrome]'); await sleep(300);
  const appels = await page.evaluate(() => window.__appels), msg = await page.$eval('#ap-b [data-bt-msg]', e => e.innerText).catch(() => '');
  check('Appli de bureau : demande (projet, chemin) à l’appli, aucun onglet', JSON.stringify(appels) === '[["jacquard","guide.pdf"]]' && (await page.evaluate(() => window.__ouverts.length)) === 1, JSON.stringify(appels));
  check('Appli de bureau : « Ouvert dans Chrome. » affiché', /Ouvert dans Chrome/.test(msg), msg);
  await page.evaluate(() => { window.jacquardDesktop.ouvrirDansChrome = async () => { throw new Error("Error invoking remote method 'jacquard:fichier-ouvrir-chrome': Error: indisponible"); }; });
  await page.click('#ap-b [data-bt-chrome]'); await sleep(300);
  const msg2 = await page.$eval('#ap-b [data-bt-msg]', e => e.innerText).catch(() => '');
  check('Appli de bureau : échec dit simplement', /Ouverture impossible : indisponible/.test(msg2), msg2);
  // Zoom : les liens suivent la page redessinée.
  await page.click('#ap-b [data-bt-zoom="+"]'); await sleep(1500);
  const w2 = await page.$eval(`#ap-b a.bt-pdf-lien[href="${WEB}"]`, a => a.getBoundingClientRect().width).catch(() => 0);
  check('Zoom : liens redessinés à la nouvelle échelle', w2 > (web?.w || 0) * 1.1, JSON.stringify({ avant: web?.w, apres: w2 }));
  check('Aucune requête hors de Jacquard depuis l’aperçu', !dehors.filter(u => u !== WEB).length, dehors.join(' '));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('exception', false, e.stack); }
finally { await br?.close(); J?.proc.kill(); }
console.log(`\n${ok} OK, ${ko} échec(s) — captures dans ${OUT}`);
process.exit(ko ? 1 : 0);
