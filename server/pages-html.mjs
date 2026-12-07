// Pages interactives (01/12/2026, équivalent des « artefacts » de Claude et du canvas de ChatGPT / Gemini).
// Un agent écrit une page HTML autonome (nom.page.html : HTML, CSS et JavaScript dans le même fichier, images en data:).
// Jacquard l'affiche dans l'aperçu, dans un cadre isolé sans réseau (server/index.mjs, « rendu=1 » : CSP sandbox
// allow-scripts, default-src 'none'). Ce module fait la VÉRIFICATION avant livraison, comme ArtifactCheck :
//   capturerPage(html) → captures ordinateur (1280 px) et téléphone (390 px), thèmes clair et sombre, + contrôles :
//   erreurs JavaScript, débordement en largeur, page vide au repos, ressource externe demandée (bloquée), fond transparent.
//   pdfDepuisPage(html) → PDF A4 (impression de la page).
// Le navigateur ne charge RIEN d'extérieur : toute requête autre que data:, blob: ou about: est refusée et signalée.
import { injecterPont } from './pages-pont.mjs';
export const MAX_PAGE = 8 * 1024 * 1024;
const RESEAU_LOCAL = /^(data|blob|about):/;

async function navigateur() {
  let chromium;
  try { ({ chromium } = await import('playwright-core')); } catch { throw new Error('vérification des pages indisponible : playwright-core absent'); }
  return chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
}

/** Captures et contrôles d'une page HTML. Rend { captures: [{ theme, largeur, png }], controles: [{ niveau, quoi }] }. */
export async function capturerPage(html, { largeurs = [1280, 390], themes = ['light', 'dark'], hauteurMax = 2600 } = {}) {
  const texte = String(html ?? '');
  if (Buffer.byteLength(texte) > MAX_PAGE) throw new Error('page trop lourde (8 Mo au plus, images comprises)');
  const nav = await navigateur();
  const controles = [], bloquees = new Set(), captures = [];
  try {
    for (const theme of themes) for (const largeur of largeurs) {
      const tel = largeur < 600;
      const ctx = await nav.newContext({ viewport: { width: largeur, height: tel ? 844 : 900 }, colorScheme: theme, deviceScaleFactor: 1, offline: true, ...(tel ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      const erreurs = [];
      p.on('pageerror', e => erreurs.push(String(e?.message || e).slice(0, 300)));
      p.on('console', m => { if (m.type() === 'error' && !/net::ERR_|Failed to load resource/.test(m.text())) erreurs.push(m.text().slice(0, 300)); });
      await p.route('**/*', r => { const u = r.request().url(); if (RESEAU_LOCAL.test(u)) return r.continue(); bloquees.add(u.slice(0, 160)); return r.abort(); });
      try { await p.setContent(injecterPont(texte), { waitUntil: 'load', timeout: 20000 }); } catch (e) { erreurs.push(`chargement : ${e.message.split('\n')[0]}`); }
      await p.waitForTimeout(700); // animations d'entrée, premiers calculs
      const m = await p.evaluate(() => {
        const d = document.documentElement, b = document.body;
        const fond = b ? getComputedStyle(b).backgroundColor : '';
        return { sw: d.scrollWidth, cw: d.clientWidth, h: Math.max(d.scrollHeight, b?.scrollHeight || 0), texte: (b?.innerText || '').trim().length, visuels: document.querySelectorAll('canvas,svg,img,video,picture').length, fond };
      }).catch(() => ({ sw: 0, cw: 0, h: 900, texte: 0, visuels: 0, fond: '' }));
      const hauteur = Math.max(200, Math.min(m.h || 900, hauteurMax));
      const png = await p.screenshot({ fullPage: true, clip: { x: 0, y: 0, width: largeur, height: hauteur }, type: 'png' }).catch(() => null);
      if (png) captures.push({ theme, largeur, png });
      const ici = `${tel ? 'téléphone' : 'ordinateur'}, thème ${theme === 'dark' ? 'sombre' : 'clair'}`;
      if (m.sw > m.cw + 2) controles.push({ niveau: 'rouge', quoi: `${ici} : la page déborde en largeur (${m.sw} px pour ${m.cw} px) : grille sur une colonne, min-width: 0, tableaux dans un bloc qui défile` });
      if (!m.texte && !m.visuels) controles.push({ niveau: 'rouge', quoi: `${ici} : rien n'est visible au repos (contenu rempli trop tard, ou opacity: 0 qui attend une animation)` });
      if (/rgba\(0, 0, 0, 0\)|transparent/.test(m.fond)) controles.push({ niveau: 'orange', quoi: 'fond du body transparent : donne-lui une couleur explicite (variable du thème)' });
      for (const e of erreurs) controles.push({ niveau: 'rouge', quoi: `erreur JavaScript (${ici}) : ${e}` });
      await ctx.close();
    }
  } finally { await nav.close().catch(() => {}); }
  if (bloquees.size) controles.unshift({ niveau: 'rouge', quoi: `ressource externe demandée et bloquée (la page doit tout contenir : CSS et JS dans le fichier, images en data:) : ${[...bloquees].slice(0, 4).join(' ; ')}` });
  const vus = new Set();
  return { captures, controles: controles.filter(c => (vus.has(c.quoi) ? false : vus.add(c.quoi))) };
}

/** Page HTML → PDF A4 (impression, fonds compris), sans réseau. */
export async function pdfDepuisPage(html) {
  const nav = await navigateur();
  try {
    const ctx = await nav.newContext({ offline: true, colorScheme: 'light' });
    const p = await ctx.newPage();
    await p.route('**/*', r => (RESEAU_LOCAL.test(r.request().url()) ? r.continue() : r.abort()));
    await p.setContent(String(html ?? ''), { waitUntil: 'load', timeout: 20000 });
    await p.waitForTimeout(500);
    return await p.pdf({ format: 'A4', printBackground: true, margin: { top: '12mm', bottom: '12mm', left: '10mm', right: '10mm' } });
  } finally { await nav.close().catch(() => {}); }
}
