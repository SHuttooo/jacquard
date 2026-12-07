// Génère les icônes PNG de Jacquard à partir de web/icon.svg (logo « Anneau »), avec Edge en mode sans fenêtre.
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const svg = readFileSync(join(ROOT, 'web', 'icon.svg'), 'utf8');
const sorties = [
  ['web/icon-512.png', 512], ['web/icon-192.png', 192], ['web/favicon-32.png', 32],
  ['electron/icon.png', 256], ['electron/tray.png', 32],
];
const nav = await chromium.launch({ channel: 'msedge', headless: true });
const page = await nav.newPage();
for (const [f, n] of sorties) {
  await page.setViewportSize({ width: n, height: n });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${n}" height="${n}" `)}</body></html>`);
  await page.screenshot({ path: join(ROOT, f), omitBackground: true, clip: { x: 0, y: 0, width: n, height: n } });
  console.log('écrit', f, n);
}
await nav.close();
