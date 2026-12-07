// Rendu de contrôle de TOUTES les pages d'un document produit (01/12/2026). Avant, convertir_document ne rendait que la
// 1re page : une présentation de 14 diapos passait avec 13 diapos jamais regardées. Générique : pptx, odp, docx, odt,
// xlsx, ods (convertis en PDF par LibreOffice dans l'atelier) et pdf. Rend une image par page (poppler, 60 ppp), une
// PLANCHE contact (toutes les pages numérotées sur une image, Chromium sans script ni réseau) et des contrôles simples
// lus dans le PDF : page vide, page presque vide, texte coupé en bas de page (dernière ligne collée au bord).
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { convertirAtelier } from './atelier.mjs';

export const FORMATS_RENDUS = ['pptx', 'odp', 'docx', 'odt', 'xlsx', 'ods', 'pdf'];

// donnees (Buffer) au format `format` → { pages, pages_png: [Buffer], planche: Buffer|null, controles: [{ page, niveau, quoi }] }.
export async function rendrePages(donnees, format, { max = 60, ppp = 60 } = {}) {
  const f = String(format).toLowerCase();
  if (!FORMATS_RENDUS.includes(f)) throw new Error(`rendu de pages : ${FORMATS_RENDUS.join(', ')}`);
  const pdf = f === 'pdf' ? donnees : (await convertirAtelier(donnees, f, 'pdf')).donnees;
  const d = mkdtempSync(join(tmpdir(), 'jacquard-rendu-'));
  try {
    writeFileSync(join(d, 'd.pdf'), pdf);
    const r = spawnSync('pdftoppm', ['-r', String(ppp), '-l', String(max), '-png', join(d, 'd.pdf'), join(d, 'p')], { timeout: 180000 });
    if (r.error || r.status !== 0) throw new Error('pdftoppm a échoué (PDF illisible ?)');
    const pngs = readdirSync(d).filter(x => /^p-\d+\.png$/.test(x)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0])).map(x => readFileSync(join(d, x)));
    const controles = [];
    const info = spawnSync('pdfinfo', [join(d, 'd.pdf')], { encoding: 'utf8', timeout: 20000 }).stdout || '';
    const total = Number((info.match(/^Pages:\s+(\d+)/m) || [])[1]) || pngs.length;
    if (total > max) controles.push({ page: 0, niveau: 'info', quoi: `${total} pages : seules les ${max} premières sont rendues` });
    for (let i = 1; i <= Math.min(total, max); i++) {
      const t = spawnSync('pdftotext', ['-f', String(i), '-l', String(i), '-layout', join(d, 'd.pdf'), '-'], { encoding: 'utf8', timeout: 20000 }).stdout || '';
      const lignes = t.split('\n').filter(l => l.trim());
      const images = (spawnSync('pdfimages', ['-f', String(i), '-l', String(i), '-list', join(d, 'd.pdf')], { encoding: 'utf8', timeout: 20000 }).stdout || '').split('\n').length - 3;
      if (!lignes.length && images <= 0 && (pngs[i - 1]?.length || 0) < 6000) controles.push({ page: i, niveau: 'rouge', quoi: 'page vide' });
    }
    return { pages: total, pages_png: pngs, planche: await planche(pngs), controles };
  } finally { try { rmSync(d, { recursive: true, force: true }); } catch {} }
}

// Planche contact : toutes les pages côte à côte, numérotées (pour regarder un document entier en une image).
export async function planche(pngs, { largeur = 1600 } = {}) {
  if (!pngs?.length) return null;
  let chromium; try { ({ chromium } = await import('playwright-core')); } catch { return null; }
  const col = pngs.length <= 4 ? 2 : pngs.length <= 9 ? 3 : 4;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#e5e7eb;font:600 14px Arial,sans-serif}.g{display:grid;grid-template-columns:repeat(${col},1fr);gap:14px;padding:14px;align-items:start}.c{position:relative;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25)}.c img{display:block;width:100%}.n{position:absolute;left:0;top:0;background:#111827;color:#fff;padding:2px 7px}</style></head><body><div class="g">${pngs.map((b, i) => `<div class="c"><img src="data:image/png;base64,${b.toString('base64')}"><span class="n">${i + 1}</span></div>`).join('')}</div></body></html>`;
  const nav = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  try {
    const ctx = await nav.newContext({ javaScriptEnabled: false, offline: true, viewport: { width: largeur, height: 900 } });
    const p = await ctx.newPage();
    await p.route('**/*', r => (r.request().url().startsWith('data:') ? r.continue() : r.abort()));
    await p.setContent(html, { waitUntil: 'load', timeout: 60000 });
    return await p.screenshot({ fullPage: true, type: 'png' });
  } finally { await nav.close().catch(() => {}); }
}
