// Suite 24 (30/11) : interface allégée et nouveaux thèmes, sur une COPIE isolée de Jacquard (faux modèle local), avec
// captures. Demande de l’utilisateur : « qu'on n'affiche pas tout ce qui est le temps que ça a pris, 654 000 lus, 15 écrits…
// seulement quand je mets le curseur à un endroit » et « un thème white, un thème grey, un thème avec des couleurs
// différentes, un truc plus light ».
// Vérifie : détails techniques (durée, tokens, modèle exact) masqués par défaut sous une réponse, visibles au survol de
// la ligne d'en-tête (ordinateur) ou d'un toucher sur « i » (téléphone) ; réglage « Afficher les détails techniques »
// (Réglages › Général) retenu ; chaque thème (Sombre, Clair, Gris, Nuit, Sauge, Sable, Suivre le système) appliqué
// partout (barre latérale, fil, code, diff, cartes, modale, menu, panneau « En attente », téléphone), retenu après
// rechargement ; contrastes AA de base mesurés dans la page. Puis (« 50 nuances de bleu et de noir ») : galerie de
// thèmes (Réglages › Apparence, ~20 thèmes, chacun vérifié partout), couleur de chaque projet (auto stable, Réglages du
// projet, clic droit), états / catégories de cartes / types de fichiers colorés, « Créer mon thème » (aperçu en direct,
// alerte si illisible, sauvegarde). AVANT=<code de base> : planche avant / après. Captures : test/resultats/themes/.
// Usage : node test/ui/t24-leger-themes.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { pathToFileURL } from 'node:url';
import { sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = join(RACINE, 'test', 'resultats', 'themes'); mkdirSync(OUT, { recursive: true });
const MOCK = 7986, PORT = 7987, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t24';
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 500) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur', phrase: 'phrase de test longue' };
const THEMES = ['sombre', 'clair', 'gris', 'nuit', 'sauge', 'sable', 'jacquard', 'jacquard-clair'];
const NOMS = { jacquard: 'Jacquard', 'jacquard-clair': 'Jacquard clair', sombre: 'Sombre', clair: 'Clair', gris: 'Gris', nuit: 'Nuit', sauge: 'Sauge', sable: 'Sable' };

// Faux modèle : une vraie réponse en Markdown (liste, code, tableau) avec un usage chiffré (tokens lus / écrits du cache),
// « OUTIL:<nom>:<json> » appelle un outil local (écriture de fichier → étapes et modifications).
const REPONSE = 'Voici le point sur le **banc de la nuit** :\n\n- 42 tests passés, 1 à revoir (`t18`)\n- la dictée répond en moins d’une seconde\n- rien n’a été envoyé sans ton accord\n\n```js\nexport function somme(a, b) {\n  return a + b; // vérifié\n}\n```\n\n| Étape | État |\n|---|---|\n| Tests | ✓ fait |\n| Mise en service | à valider |\n\nJe te propose de valider la mise en service ce soir.';
const usage = { prompt_tokens: 654321, completion_tokens: 1530, prompt_tokens_details: { cached_tokens: 640000 } };
const mockSrv = http.createServer(async (req, rs) => {
  let body = ''; for await (const c of req) body += c;
  if (req.url.endsWith('/models')) { rs.writeHead(200, { 'content-type': 'application/json' }); return rs.end(JSON.stringify({ data: [{ id: 'faux-modele' }] })); }
  const j = JSON.parse(body || '{}');
  const dernier = String((j.messages || []).filter(m => m.role === 'user').at(-1)?.content || '');
  const dejaOutil = (j.messages || []).at(-1)?.role === 'tool';
  const mo = dernier.match(/OUTIL:(\w+):(\{.*\})/);
  if (mo && !dejaOutil && j.tools) {
    rs.writeHead(200, { 'content-type': 'application/json' });
    return rs.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'call_' + Date.now(), type: 'function', function: { name: mo[1], arguments: mo[2] } }] } }], usage }));
  }
  const texte = dejaOutil ? 'C’est fait : `notes/plan.txt` est à jour (une ligne changée, une ajoutée).' : REPONSE;
  if (j.stream) {
    rs.writeHead(200, { 'content-type': 'text/event-stream' });
    rs.write(`data: ${JSON.stringify({ choices: [{ delta: { content: texte } }] })}\n\n`);
    rs.write(`data: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`);
    return rs.end();
  }
  rs.writeHead(200, { 'content-type': 'application/json' });
  rs.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: texte } }], usage }));
});
await new Promise(ok => mockSrv.listen(MOCK, '127.0.0.1', ok));

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-themes-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: { dossier_central: null, archive_nas: null, profil: [] }, fin: { bilan_explicite: false }, fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const env = { ...process.env, JACQUARD_TEST_DIR: join(run, 'data'), JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON, JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer(dossier = app) { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(dossier, 'server', 'index.mjs')], { env, cwd: dossier, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 200; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

// ---------- Mesures dans la page ----------
// Détails techniques visibles ? (au moins un élément .tech affiché sous la dernière réponse)
const TECH = () => { const m = [...document.querySelectorAll('#view .m-bot')].at(-1); if (!m) return null; const t = [...m.querySelectorAll('.m-who .tech')]; const vis = t.filter(e => e.getClientRects().length && getComputedStyle(e).display !== 'none'); const who = m.querySelector('.m-who'); return { n: t.length, visibles: vis.length, texteVisible: who.innerText, i: !!m.querySelector('.tech-i') }; };
// Couleurs effectives d'une liste de zones (fond opaque le plus proche) + variables du thème.
const ZONES = sels => {
  const rgb = s => { const m = (s.match(/[\d.]+/g) || []).map(Number); if (!m.length) return [0, 0, 0, 0]; return s.startsWith('color(') ? [m[0] * 255, m[1] * 255, m[2] * 255, m[3] ?? 1] : m; };
  const fond = e => { for (let x = e; x; x = x.parentElement) { const c = rgb(getComputedStyle(x).backgroundColor); if ((c[3] ?? 1) > 0.5) return c.slice(0, 3); } return [255, 255, 255]; };
  const cs = getComputedStyle(document.documentElement), v = k => cs.getPropertyValue(k).trim();
  const out = {};
  for (const s of sels) { const e = document.querySelector(s); if (e) out[s] = fond(e).join(','); }
  return { zones: out, vars: { bg: v('--o-bg'), bg2: v('--o-bg-2'), surface: v('--o-surface'), text: v('--o-text'), accent: v('--o-accent') }, palette: document.documentElement.dataset.palette, ton: document.documentElement.dataset.ton, scheme: cs.colorScheme };
};
// Contrastes AA de base : chaque texte visible de la page contre son fond effectif (≥ 4.5:1, ≥ 3:1 si grand ou gras).
const CONTRASTES = racine => {
  const rgb = s => { const m = (s.match(/[\d.]+/g) || []).map(Number); if (!m.length) return [0, 0, 0, 1]; return s.startsWith('color(') ? [m[0] * 255, m[1] * 255, m[2] * 255, m[3] ?? 1] : m; };
  const lum = c => { const [r, g, b] = c.slice(0, 3).map(v => v / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const melange = (h, b) => { const a = h[3] ?? 1; return [0, 1, 2].map(i => h[i] * a + b[i] * (1 - a)); };
  const fond = e => { const pile = []; for (let x = e; x; x = x.parentElement) { const c = rgb(getComputedStyle(x).backgroundColor); if ((c[3] ?? 1) > 0) pile.push(c); if ((c[3] ?? 1) >= 0.99) break; } let f = [255, 255, 255]; for (const c of pile.reverse()) f = melange(c, f); return f; };
  const ko = []; let n = 0;
  const w = document.createTreeWalker(document.querySelector(racine) || document.body, NodeFilter.SHOW_TEXT);
  const vus = new Set();
  while (w.nextNode()) {
    const t = w.currentNode; if (!t.textContent.trim()) continue;
    const e = t.parentElement; if (!e || vus.has(e)) continue; vus.add(e);
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (!r.width || !r.height || s.visibility === 'hidden' || Number(s.opacity) < 0.5 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    let op = 1; for (let x = e; x; x = x.parentElement) op *= Number(getComputedStyle(x).opacity); if (op < 0.5) continue;
    if (e.closest('#crumbs .sep, svg, .th-mini, .pal-apercu, [disabled], .fcard .t, .m-ev-l, img, input::placeholder, .tl-mini')) continue;
    const fg = melange(rgb(s.color), fond(e)), bg = fond(e);
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x), cr = (a + 0.05) / (b + 0.05);
    const grand = parseFloat(s.fontSize) >= 18.66 || (parseFloat(s.fontSize) >= 14 && Number(s.fontWeight) >= 700);
    n++;
    if (cr < (grand ? 3 : 4.5)) ko.push(`${cr.toFixed(2)} « ${t.textContent.trim().slice(0, 30)} » (${e.className || e.tagName})`);
  }
  return { n, ko };
};

const mock = { close: () => mockSrv.close() };
const MARQUER = () => { document.getElementById('derniere')?.removeAttribute('id'); const m = [...document.querySelectorAll('#view .m-bot')].at(-1); if (m) m.id = 'derniere'; return !!m; };
let br, page, A, D;
const erreurs = [];
const captures = {}; // thème -> { bureau, tel, attente }
try {
  // ---------- 0. Contrastes calculés : thèmes dérivés et teintes des projets ----------
  {
    const T = await import(pathToFileURL(join(SRC, 'web', 'teintes.js')).href);
    const css = readFileSync(join(SRC, 'web', 'style.css'), 'utf8') + readFileSync(join(SRC, 'web', 'themes.css'), 'utf8');
    const clairs = new Set(['clair', 'gris', 'sauge', 'sable', 'jacquard-clair']), fonds = {};
    for (const m of css.matchAll(/:root(?:, :root)?\[data-palette="([\w-]+)"\] \{([^}]*)\}/g)) { const v = {}; for (const d of m[2].matchAll(/(--o-(?:bg|bg-2|surface|surface-2)):\s*(#[0-9a-f]{6})/gi)) v[d[1]] = d[2]; fonds[m[1]] = { ton: clairs.has(m[1]) ? 'clair' : 'sombre', f: Object.values(v) }; }
    const ko = [];
    for (const [id, g] of Object.entries(T.GALERIE_DERIVES)) { const r = T.deriverTheme(g.spec); if (r.alertes.some(a => a.grave)) ko.push(id + ' illisible'); fonds[id] = { ton: r.ton, f: ['--o-bg', '--o-bg-2', '--o-surface', '--o-surface-2'].map(k => r.vars[k]) }; for (const [k, min] of [['--o-text-2', 4.5], ['--o-muted', 4.5], ['--o-accent', 4.5], ['--o-attn', 4.5], ['--o-ok', 4.5], ['--o-bad', 4.5], ['--o-encours', 4.5]]) { const mn = Math.min(...fonds[id].f.slice(0, 3).map(f => T.contraste(r.vars[k], f))); if (mn < min) ko.push(`${id} ${k} ${mn.toFixed(2)}`); } if (T.contraste(r.vars['--o-on-accent'], r.vars['--o-accent']) < 4.5) ko.push(id + ' sur-accent'); }
    for (const [id, t] of Object.entries(fonds)) for (const [k, c] of Object.entries(T.variablesCommunes(t.ton))) { const mn = Math.min(...t.f.map(f => T.contraste(c, f))); if (mn < 4.5) ko.push(`${id} ${k} ${mn.toFixed(2)}`); }
    check(`Contrastes calculés : ${Object.keys(fonds).length} thèmes ; texte secondaire, discret, accent, états, « en cours » et les 12 teintes de projets ≥ 4.5:1 sur fond, panneau et carte`, !ko.length && Object.keys(fonds).length >= 20, ko.slice(0, 8).join(' | '));
    const auto = ['astrolab', 'brumes', 'relais', 'bot-trading', 'recherche-de-stage'].map(T.couleurAuto);
    check('Teinte automatique stable et variée (hachage de l’identifiant)', auto.join() === ['astrolab', 'brumes', 'relais', 'bot-trading', 'recherche-de-stage'].map(T.couleurAuto).join() && new Set(auto).size >= 3, auto.join(','));
  }
  await demarrer();
  br = await chromium.launch({ headless: true, args: ['--disable-features=NativeNotifications,SystemNotifications'] });
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { localStorage.setItem('jacquard.sel', JSON.stringify('lmstudio:faux-modele')); await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  const api = (p, method = 'GET', body, h = {}) => page.evaluate(async ([p, method, body, h]) => { const r = await fetch(p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...h }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [p, method, body, h]);
  const libre = async () => { let k = 0; for (let i = 0; i < 120 && k < 4; i++) { k = (await api(`/api/threads/${A}`)).j.occupe ? 0 : k + 1; await sleep(400); } };
  // Un projet et un fil réalistes, une réponse riche, une écriture de fichier (étapes + modifications), une question.
  const proj = (await api('/api/projects', 'POST', { name: 'Recherche de stage', rediger: false })).j.project;
  await api('/api/projects', 'POST', { name: 'Bourse', rediger: false });
  for (const n of ['Candidatures', 'Entretiens', 'Lettres de motivation']) await api('/api/projects', 'POST', { name: n, parent_id: proj.id, rediger: false });
  A = (await api('/api/threads', 'POST', { project_id: proj.id })).j.id;
  await api(`/api/threads/${A}`, 'PATCH', { title: 'Point du matin' });
  const B2 = (await api('/api/threads', 'POST', { project_id: proj.id })).j.id;
  await api(`/api/threads/${B2}`, 'PATCH', { title: 'Relancer Thales et Safran' });
  await page.goto(`${B}/#/p/${proj.id}/t/${A}`); await page.waitForSelector('#input'); await sleep(700);
  const envoyer = async t => { const n = await page.$$eval('#view .m-bot', l => l.length); await page.fill('#input', t); await page.press('#input', 'Enter'); for (let i = 0; i < 80; i++) { await sleep(250); if (await page.$$eval('#view .m-bot', l => l.length) > n) break; } await libre(); await sleep(600); };
  await envoyer('OUTIL:ecrire_fichier:{"chemin":"notes/plan.txt","contenu":"lundi : tests\\nmardi : mise en service\\nmercredi : bilan\\n"}');
  await envoyer('Fais le point du banc de la nuit');
  D = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await api(`/api/threads/${D}`, 'PATCH', { title: 'Plan de la semaine' });
  await api(`/api/threads/${D}/messages`, 'POST', { text: 'OUTIL:ecrire_fichier:{"chemin":"notes/plan.txt","contenu":"lundi : tests\\nmardi : mise en service\\nmercredi : bilan\\n"}', sel: 'lmstudio:faux-modele' });
  for (let i = 0, k = 0; i < 120 && k < 4; i++) { k = (await api(`/api/threads/${D}`)).j.occupe ? 0 : k + 1; await sleep(400); }
  await api('/api/agent/demander_a_utilisateur', 'POST', { _project: proj.id, _thread: A, type: 'question', titre: 'Je mets en service ce soir à 22 h ?' }, { 'x-jacquard-token': JETON });
  await page.reload(); await page.waitForSelector('#view .m-bot'); await sleep(900); await page.evaluate(MARQUER);

  // ---------- 1. Détails techniques masqués par défaut ----------
  let t = await page.evaluate(TECH);
  check('Sous la réponse : durée, tokens et modèle exact sont dans la page (rien de supprimé)', t && t.n >= 2, JSON.stringify(t));
  check('… mais masqués par défaut (aucun détail technique affiché)', t && t.visibles === 0 && !/lus|écrits|neufs|\d+,\d s/.test(t.texteVisible), JSON.stringify(t));
  const tour = await page.$eval('#derniere .u-tour', e => e.textContent).catch(() => '');
  check('Le détail replié contient bien les tokens lus / écrits', /lus/.test(tour) && /écrits/.test(tour), tour);
  await page.mouse.move(5, 5); await sleep(200);
  await page.screenshot({ path: join(OUT, 'details-1-masques.png') });
  // Survol de la ligne d'en-tête de la réponse : tout apparaît ; on s'en va : tout se replie.
  await page.hover('#derniere .m-who .tag'); await sleep(250);
  t = await page.evaluate(TECH);
  check('Survol de la ligne du haut de la réponse (ordinateur) : détails techniques visibles', t.visibles >= 2 && /lus/.test(t.texteVisible) && /écrits/.test(t.texteVisible), JSON.stringify(t));
  await page.screenshot({ path: join(OUT, 'details-2-survol.png') });
  await page.hover('#derniere .m-body'); await sleep(250);
  t = await page.evaluate(TECH);
  check('Survol du texte de la réponse seulement : rien de technique (pas de bruit en lisant)', t.visibles === 0, JSON.stringify(t));
  // Clic sur « i » : épinglé ; second clic : replié.
  await page.hover('#derniere'); await page.click('#derniere .tech-i'); await page.mouse.move(5, 5); await sleep(200);
  t = await page.evaluate(TECH);
  check('Clic sur « i » : détails affichés et gardés sans survol', t.visibles >= 2, JSON.stringify(t));
  await page.hover('#derniere'); await page.click('#derniere .tech-i'); await page.mouse.move(5, 5); await sleep(200);
  check('Second clic sur « i » : replié', (await page.evaluate(TECH)).visibles === 0);
  // Agents en cours : modèle exact replié aussi.
  await page.goto(`${B}/#/manager`); await sleep(900);
  const ag = await page.evaluate(() => [...document.querySelectorAll('.ag-m .tech')].map(e => getComputedStyle(e).display));
  check('Agents en cours : le modèle exact est replié (survol ou « i »)', ag.every(d => d === 'none'), JSON.stringify(ag));

  // ---------- 2. Réglage « Afficher les détails techniques » ----------
  await page.goto(`${B}/#/reglages/apparence`); await page.waitForSelector('[data-tech-toggle]', { timeout: 15000 });
  check('Réglages › Apparence : « Afficher les détails techniques », désactivé par défaut', !(await page.$eval('[data-tech-toggle]', e => e.checked)) && /Afficher les détails techniques/.test(await page.$eval('#reg-b', e => e.innerText)));
  await page.click('[data-tech-toggle]'); await sleep(200);
  check('Activé : classe tech-visible posée tout de suite', await page.evaluate(() => document.documentElement.classList.contains('tech-visible')));
  await page.goto(`${B}/#/p/${proj.id}/t/${A}`); await page.reload(); await page.waitForSelector('#view .m-bot'); await sleep(700); await page.mouse.move(5, 5);
  t = await page.evaluate(TECH);
  check('… et après rechargement, détails visibles sans survol (réglage retenu)', t.visibles >= 2 && /lus/.test(t.texteVisible), JSON.stringify(t));
  await page.screenshot({ path: join(OUT, 'details-3-reglage-active.png') });
  await page.goto(`${B}/#/reglages/apparence`); await page.waitForSelector('[data-tech-toggle]');
  await page.click('[data-tech-toggle]'); await sleep(200);
  check('Désactivé : retour au repli', await page.evaluate(() => !document.documentElement.classList.contains('tech-visible') && localStorage.getItem('jacquard.detailsTech') === 'false'));

  // ---------- 3. Thèmes ----------
  const tuiles = await page.$$eval('#reg-b .th-galerie [data-palette]', l => l.map(b => b.dataset.palette));
  check(`Galerie (Réglages › Apparence) : ${tuiles.length - 1} thèmes variés (clairs, sombres, pastel, contraste élevé, rétro…) + Suivre le système`, tuiles.length >= 19 && ['sombre', 'clair', 'gris', 'nuit', 'sauge', 'sable', 'systeme', 'basalte', 'cuivre', 'pastel', 'contraste', 'retro', 'ocean'].every(x => tuiles.includes(x)), tuiles.join(','));
  const rails = await page.$$eval('#reg-b .th-rail', l => l.map(r => ({ n: r.children.length, defile: getComputedStyle(r).overflowX })));
  check('Galerie : rangées qui défilent (Clairs, Sombres, Caractère)', rails.length >= 3 && rails.every(r => r.defile === 'auto'), JSON.stringify(rails));
  await page.screenshot({ path: join(OUT, 'reglages-sombre.png') });
  for (const th of THEMES) {
    await page.goto(`${B}/#/reglages/apparence`); await page.waitForSelector(`#reg-b [data-palette="${th}"]`);
    await page.click(`#reg-b [data-palette="${th}"]`); await sleep(250);
    const z = await page.evaluate(ZONES, ['body', '.dialog']);
    check(`${NOMS[th]} : aperçu immédiat (thème posé, modale aux couleurs du thème)`, z.palette === th && z.zones['.dialog'] && await page.$eval(`#reg-b [data-palette="${th}"]`, e => e.classList.contains('on')), JSON.stringify(z));
    await page.screenshot({ path: join(OUT, `reglages-${th}.png`) });
    // Fil (bureau) : barre latérale, fil, code, cartes.
    await page.goto(`${B}/#/p/${proj.id}/t/${A}`); await page.reload(); await page.waitForSelector('#view .m-bot'); await sleep(900);
    await page.evaluate(() => { const v = document.querySelector('#view'); v.scrollTop = v.scrollHeight; }); await sleep(300);
    await page.mouse.move(5, 5);
    const zf = await page.evaluate(ZONES, ['#side', '#view', '#top', '.m-user', '.m-body pre', '#composer .comp-box', '.m-body table']);
    const dark = th === 'sombre' || th === 'nuit' || th === 'jacquard';
    const lumi = s => { const [r, g, b] = s.split(',').map(Number); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
    const zonesOk = Object.values(zf.zones).every(c => dark ? lumi(c) < 0.35 : lumi(c) > 0.8);
    check(`${NOMS[th]} : retenu après rechargement, et appliqué partout dans le fil (barre latérale, en-tête, fil, message, code, tableau, saisie)`, zf.palette === th && zf.ton === (dark ? 'sombre' : 'clair') && zf.scheme === (dark ? 'dark' : 'light') && Object.keys(zf.zones).length >= 6 && zonesOk, JSON.stringify(zf));
    const c = await page.evaluate(CONTRASTES, '#app');
    check(`${NOMS[th]} : contrastes AA de base dans tout l’écran (${c.n} textes mesurés)`, c.n > 30 && !c.ko.length, c.ko.slice(0, 8).join(' | '));
    captures[th] = { bureau: join(OUT, `bureau-${th}.png`) };
    await page.screenshot({ path: captures[th].bureau });
    await page.click('[data-attente-ouvrir]'); await sleep(500);
    const za = await page.evaluate(ZONES, ['#attente-pop']);
    const ca = await page.evaluate(CONTRASTES, '#attente-pop');
    check(`${NOMS[th]} : panneau « En attente de toi » aux couleurs du thème, lisible`, za.zones['#attente-pop'] && (dark ? lumi(za.zones['#attente-pop']) < 0.35 : lumi(za.zones['#attente-pop']) > 0.8) && !ca.ko.length, JSON.stringify(za.zones) + ' ' + ca.ko.slice(0, 5).join(' | '));
    captures[th].attente = join(OUT, `attente-${th}.png`);
    await page.screenshot({ path: captures[th].attente });
    await page.keyboard.press('Escape'); await sleep(200);
    // Modifications (diff) d'un tour, menu « … », panneau En attente.
    // Modifications d'un tour (diff) : panneau de côté aux couleurs du thème.
    await page.goto(`${B}/#/p/jacquard/t/${D}`); await page.reload(); await page.waitForSelector('#view .m-bot'); await sleep(800);
    const bm = await page.$('#view .l4-modifs');
    if (check(`${NOMS[th]} : bouton « fichier modifié » présent`, !!bm)) {
      await bm.click(); await page.waitForSelector('.l4-diff .l4-l', { timeout: 8000 }).catch(() => {}); await sleep(500);
      const zd = await page.evaluate(ZONES, ['.l4-diff', '.l4-diff .l4-l.aj td']);
      const cd = await page.evaluate(CONTRASTES, '.l4-diff');
      check(`${NOMS[th]} : diff (lignes ajoutées en vert) aux couleurs du thème, lisible`, zd.zones['.l4-diff'] && zd.zones['.l4-diff .l4-l.aj td'] && (dark ? lumi(zd.zones['.l4-diff']) < 0.35 : lumi(zd.zones['.l4-diff']) > 0.8) && !cd.ko.length && cd.n > 3, JSON.stringify(zd.zones) + ' ' + cd.ko.slice(0, 5).join(' | '));
      captures[th].diff = join(OUT, `diff-${th}.png`);
      await page.screenshot({ path: captures[th].diff });
      await page.keyboard.press('Escape'); await sleep(300);
      if (await page.$('#modal:not([hidden]) .l4-diff')) { await page.reload(); await page.waitForSelector('#view .m-bot'); await sleep(700); }
    }
  }
  // Suivre le système : Clair le jour, Sombre la nuit, en direct.
  await page.goto(`${B}/#/reglages/apparence`); await page.waitForSelector('#reg-b [data-palette="systeme"]');
  await page.emulateMedia({ colorScheme: 'light' }); await page.click('#reg-b [data-palette="systeme"]'); await sleep(200);
  const s1 = await page.evaluate(() => document.documentElement.dataset.palette);
  await page.emulateMedia({ colorScheme: 'dark' }); await sleep(300);
  const s2 = await page.evaluate(() => document.documentElement.dataset.palette);
  await page.reload(); await sleep(600);
  const s3 = await page.evaluate(() => [document.documentElement.dataset.palette, document.documentElement.dataset.theme]);
  check('« Suivre le système » : Clair en mode jour, Sombre en mode nuit, en direct et après rechargement', s1 === 'clair' && s2 === 'sombre' && s3[0] === 'sombre' && s3[1] === 'systeme', JSON.stringify([s1, s2, s3]));
  // Ancien choix (Basalte) toujours reconnu ; valeur inconnue → Sombre.
  await page.evaluate(() => localStorage.setItem('jacquard.palette', JSON.stringify('cuivre'))); await page.reload(); await sleep(500);
  const old = await page.evaluate(() => document.documentElement.dataset.palette);
  await page.evaluate(() => localStorage.setItem('jacquard.palette', JSON.stringify('nimporte'))); await page.reload(); await sleep(500);
  const inc = await page.evaluate(() => document.documentElement.dataset.palette);
  check('Anciennes teintes toujours reconnues (Cuivre) ; choix inconnu → Sombre', old === 'cuivre' && inc === 'sombre', JSON.stringify([old, inc]));
  // Pas d'éclair sombre au chargement d'un thème clair : le thème est posé avant app.js (theme-init.js).
  await page.evaluate(() => localStorage.setItem('jacquard.palette', JSON.stringify('clair')));
  await page.goto(B + '/', { waitUntil: 'commit' });
  const tot = await page.evaluate(() => new Promise(ok => { const f = () => document.body ? ok([document.documentElement.dataset.palette, getComputedStyle(document.body).backgroundColor]) : requestAnimationFrame(f); f(); }));
  check('Thème clair posé dès le premier affichage (pas d’éclair sombre)', tot[0] === 'clair' && /255, 255, 255/.test(tot[1]), JSON.stringify(tot));

  // ---------- 3b. Rond d'usage : le fournisseur du modèle choisi ----------
  // Forfaits simulés : Claude à 26 %, Antigravity à 93 % (le plus entamé). L’utilisateur est sur Claude : le rond doit dire 26 %.
  {
    const dans = h => new Date(Date.now() + h * 3600e3).toISOString();
    await page.route('**/api/quotas', r => r.fulfill({ json: { quotas: [
      { provider: 'claude', plan: 'max', fenetres: [{ id: 'seven_day', nom: 'Semaine, tous modèles', usedPct: 26, resetsAt: dans(70) }, { id: 'five_hour', nom: '5 heures', usedPct: 9, resetsAt: dans(3) }] },
      { provider: 'antigravity', plan: 'ai-pro', fenetres: [{ id: 'semaine-gemini', nom: 'Semaine, Gemini', usedPct: 93, resetsAt: dans(30) }] }] } }));
    await page.evaluate(() => localStorage.setItem('jacquard.palette', JSON.stringify('clair')));
    const rond = () => page.evaluate(() => { const b = document.querySelector('#quota-rond'), a = b.querySelector('.qr-arc'); const [l, t] = ((a.style.strokeDasharray || '0 1').match(/[\d.]+/g) || [0, 1]).map(Number); return { prov: b.dataset.prov, pct: Math.round(100 * l / t), titre: b.title, bad: b.classList.contains('bad') }; });
    const ouvrirB2 = async sel => { const fil = (await api('/api/threads', 'POST', { project_id: proj.id })).j.id; /* fil neuf : aucun modèle mémorisé côté serveur */ await page.evaluate(v => { localStorage.setItem('jacquard.sel', JSON.stringify(v)); localStorage.removeItem('jacquard.selByThread'); }, sel); await page.goto(`${B}/#/p/${proj.id}/t/${fil}`); await page.reload(); await page.waitForSelector('#input'); await page.waitForFunction(() => document.querySelector('#quota-rond')?.title?.includes('Forfait') || /local/.test(document.querySelector('#quota-rond')?.title || ''), null, { timeout: 15000 }).catch(() => {}); await sleep(500); };
    // Le sélecteur (vrai geste) : d'un modèle local vers « Auto » ; le rond suit aussitôt.
    await ouvrirB2('lmstudio:faux-modele');
    let r = await rond();
    check('Modèle local choisi : « Modèle local : pas de quota », rond vide', r.prov === 'local' && r.pct === 0 && /Modèle local/.test(r.titre), JSON.stringify(r));
    await page.screenshot({ path: join(OUT, 'rond-1-local.png') });
    await page.click('#pick-model'); await page.waitForSelector('#popover:not([hidden]) .model-pop', { timeout: 8000 }); await page.click('#popover [data-ong="auto"]'); await sleep(250);
    await page.click('#popover [data-v="auto"]'); await sleep(300);
    r = await rond();
    check('Changement de modèle → « Auto » : le rond se met à jour tout de suite sur le fournisseur que l’auto prendrait (Claude, 26 %)', r.prov === 'claude' && r.pct === 26 && /Forfait Claude/.test(r.titre), JSON.stringify(r));
    await ouvrirB2('claude:opus');
    r = await rond();
    check('Rond d’usage, modèle Claude choisi : chiffre de Claude (26 %), pas celui d’Antigravity (93 %), l’infobulle le dit', r.prov === 'claude' && r.pct === 26 && !r.bad && /Forfait Claude/.test(r.titre) && /26 %/.test(r.titre), JSON.stringify(r));
    await page.click('#quota-rond'); await page.waitForSelector('#popover:not([hidden]) .usage-pop', { timeout: 5000 }).catch(() => {}); await sleep(300);
    await page.screenshot({ path: join(OUT, 'rond-2-claude.png') });
    await page.keyboard.press('Escape'); await sleep(200);
    await ouvrirB2('antigravity:auto');
    r = await rond();
    check('Modèle Antigravity choisi : chiffre d’Antigravity (93 %, rouge)', r.prov === 'antigravity' && r.pct === 93 && r.bad && /Forfait Google Antigravity|Forfait Antigravity|Antigravity/.test(r.titre), JSON.stringify(r));
    await ouvrirB2('codex:');
    r = await rond();
    check('Fournisseur sans mesure (Codex) : rond vide, « pas encore de mesure » pour lui', r.prov === 'codex' && r.pct === 0 && /Codex|ChatGPT/.test(r.titre) && /pas encore de mesure/.test(r.titre), JSON.stringify(r));
    await page.unroute('**/api/quotas');
    await page.evaluate(() => { localStorage.setItem('jacquard.sel', JSON.stringify('lmstudio:faux-modele')); localStorage.removeItem('jacquard.selByThread'); });
  }

  // ---------- 3c. Toute la galerie : chaque thème appliqué partout, lisible ----------
  {
    await page.goto(`${B}/#/reglages/apparence`); await page.waitForSelector('#reg-b .th-galerie');
    await page.screenshot({ path: join(OUT, 'galerie.png') });
    const ids = tuiles.filter(x => x !== 'systeme' && !THEMES.includes(x));
    const lumi = s => { const [r, g, b] = s.split(',').map(Number); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
    const mauvais = [];
    for (const id of ids) {
      await page.goto(`${B}/#/reglages/apparence`); await page.waitForSelector(`#reg-b [data-palette="${id}"]`);
      await page.click(`#reg-b [data-palette="${id}"]`); await sleep(150);
      await page.goto(`${B}/#/p/${proj.id}/t/${A}`); await page.reload(); await page.waitForSelector('#view .m-bot'); await sleep(600);
      await page.evaluate(() => { const v = document.querySelector('#view'); v.scrollTop = v.scrollHeight; }); await page.mouse.move(5, 5); await sleep(200);
      const z = await page.evaluate(ZONES, ['#side', '#view', '#top', '.m-body pre', '#composer .comp-box']);
      const c = await page.evaluate(CONTRASTES, '#app');
      const clair = z.ton === 'clair', zonesOk = Object.values(z.zones).every(x => clair ? lumi(x) > 0.6 : lumi(x) < 0.4);
      if (!zonesOk || c.ko.length || c.n < 30 || (await page.evaluate(() => document.documentElement.dataset.theme)) !== id) mauvais.push(`${id}: ${JSON.stringify(z.zones)} ${c.ko.slice(0, 4).join(' | ')}`);
      if (['pastel', 'contraste', 'retro', 'ocean'].includes(id)) await page.screenshot({ path: join(OUT, `bureau-${id}.png`) });
    }
    check(`Galerie : les ${ids.length} autres thèmes appliqués partout (barre latérale, en-tête, fil, code, saisie), retenus après rechargement, contrastes AA de base`, !mauvais.length && ids.length >= 13, mauvais.slice(0, 4).join(' || '));
    await page.evaluate(() => localStorage.setItem('jacquard.palette', JSON.stringify('sombre')));
  }

  // ---------- 3d. Couleur de chaque projet ----------
  {
    await page.goto(`${B}/#/p/${proj.id}/t/${A}`); await page.reload(); await page.waitForSelector('#view .m-bot'); await sleep(900);
    const lire = () => page.evaluate(() => {
      const rgb = s => (s.match(/[\d.]+/g) || []).map(Number);
      const lum = c => { const [r, g, b] = c.slice(0, 3).map(v => v / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
      const fondSide = rgb(getComputedStyle(document.querySelector('#side')).backgroundColor);
      const icones = [...document.querySelectorAll('#epingles [data-go], #children [data-go], .scope-cur, .ar-cur')].map(b => { const i = b.querySelector('i[data-i="folder"]'); const c = i ? getComputedStyle(i).color : ''; return { pid: b.dataset.go || 'courant', pc: b.dataset.pc || '', couleur: c, cr: i ? Math.round(100 * cr(rgb(c), fondSide)) / 100 : 0 }; });
      const ariane = [...document.querySelectorAll('#crumbs button[data-pc]')].map(b => ({ pc: b.dataset.pc, point: getComputedStyle(b, '::before').backgroundColor }));
      return { icones, ariane };
    });
    let l = await lire();
    const couleurs = new Set(l.icones.map(x => x.couleur));
    check(`Projets : chaque icône de projet a sa teinte (barre latérale, épinglés, en-tête du projet ; ${couleurs.size} teintes pour ${l.icones.length} projets)`, l.icones.length >= 4 && l.icones.every(x => x.pc) && couleurs.size >= 4 /* version publique : aucun projet épinglé par défaut */, JSON.stringify(l.icones));
    check('Projets : icônes colorées lisibles sur la barre latérale (≥ 3:1, AA des éléments graphiques)', l.icones.every(x => x.cr >= 3), JSON.stringify(l.icones.map(x => `${x.pid}:${x.cr}`)));
    check('Fil d’Ariane : un point de la teinte du projet', l.ariane.length >= 1 && l.ariane.every(x => !/rgba\(0, 0, 0, 0\)/.test(x.point)), JSON.stringify(l.ariane));
    const avant = Object.fromEntries(l.icones.map(x => [x.pid, x.pc]));
    await page.reload(); await page.waitForSelector('#view .m-bot'); await sleep(900);
    l = await lire();
    check('Teinte stable : la même après rechargement', l.icones.every(x => avant[x.pid] === x.pc), JSON.stringify({ avant, apres: l.icones.map(x => [x.pid, x.pc]) }));
    await page.screenshot({ path: join(OUT, 'projets-1-auto.png') });
    // Réglages du projet : choisir Violet.
    await page.click('.scope-cur, .ar-cur .ar-reg'); await page.waitForSelector('#modal [data-pc-pid]', { timeout: 8000 });
    await page.screenshot({ path: join(OUT, 'projets-2-reglages.png') });
    await page.click('#modal [data-pc-val="violet"]'); await sleep(700);
    const pj = (await api(`/api/projects/${proj.id}`)).j.project;
    await page.keyboard.press('Escape'); await sleep(400);
    const scope = await page.evaluate(() => document.querySelector('.scope-cur, .ar-cur')?.dataset.pc);
    check('Réglages du projet › Couleur : Violet enregistré (serveur) et appliqué tout de suite', pj?.couleur === 'violet' && scope === 'violet', JSON.stringify({ couleur: pj?.couleur, scope }));
    // Clic droit sur un sous-projet : Couleur… › Rose.
    const sous = await page.$eval('#children [data-go]', b => b.dataset.go);
    await page.click(`#children [data-go="${sous}"]`, { button: 'right' }); await page.waitForSelector('#ctxmenu');
    await page.click('#ctxmenu .cm-item:has-text("Couleur")'); await sleep(250);
    await page.screenshot({ path: join(OUT, 'projets-3-clic-droit.png') });
    await page.click('#ctxmenu .cm-item:has-text("Rose")'); await sleep(800);
    const ps = (await api(`/api/projects/${sous}`)).j.project;
    const pcSous = await page.evaluate(s => document.querySelector(`#children [data-go="${s}"]`)?.dataset.pc, sous);
    check('Clic droit › Couleur… › Rose : enregistré et appliqué à l’icône', ps?.couleur === 'rose' && pcSous === 'rose', JSON.stringify({ couleur: ps?.couleur, pcSous }));
    const refus = await api(`/api/projects/${sous}`, 'PATCH', { couleur: 'fluo' });
    check('Couleur inconnue refusée par le serveur', refus.status === 400, refus.status);
    await api(`/api/projects/${sous}`, 'PATCH', { couleur: '' });
    check('Couleur vide = retour à la teinte automatique', (await api(`/api/projects/${sous}`)).j.project?.couleur == null);
  }

  // ---------- 3e. États, catégories de cartes, types de fichiers ----------
  {
    await page.goto(`${B}/#/p/${proj.id}/t/${A}`); await page.reload(); await page.waitForSelector('#view .m-bot'); await sleep(900);
    await page.goto(`${B}/#/p/jacquard/t/${D}`); await page.reload(); await page.waitForSelector('#view .m-bot'); await sleep(800);
    const ft = await page.$$eval('.fcard .t', l => l.map(e => ({ t: e.textContent.trim(), type: e.dataset.extType || '', c: getComputedStyle(e).color })));
    check('Pastilles de fichiers : couleur selon le type (TXT → document)', ft.length >= 1 && ft.every(x => x.type), JSON.stringify(ft));
    await page.goto(`${B}/#/p/${proj.id}/t/${A}`); await page.reload(); await page.waitForSelector('#view .m-bot'); await sleep(800);
    await page.click('[data-attente-ouvrir]'); await sleep(500);
    const cat = await page.evaluate(() => { const a = document.querySelector('#attente-pop .aq[data-type]'); if (!a) return null; const t = document.createElement('span'); t.style.color = 'var(--o-encours)'; document.body.append(t); const bleu = getComputedStyle(t).color; t.remove(); return { type: a.dataset.type, bord: getComputedStyle(a).borderLeftColor, bleu, large: getComputedStyle(a).borderLeftWidth }; });
    check('Cartes « En attente de toi » : couleur par catégorie (question = bleu « en cours »)', cat?.type === 'question' && cat.bord === cat.bleu && cat.large === '3px', JSON.stringify(cat));
    await page.screenshot({ path: join(OUT, 'categories-attente.png') });
    await page.keyboard.press('Escape'); await sleep(200);
    const nav = await page.$$eval('.side-nav > .item[data-nav] i[data-i]', l => new Set(l.map(i => getComputedStyle(i).color)).size);
    check('Menu de gauche : icônes d’une seule teinte sobre, comme le menu de Claude (01/12)', nav <= 2, nav);
  }

  // ---------- 3f. « Créer mon thème » ----------
  {
    await page.goto(`${B}/#/reglages/apparence`); await page.waitForSelector('[data-th-creer]');
    await page.click('[data-th-creer]'); await page.waitForSelector('#th-editeur [data-th-c="fond"]');
    const regler = v => page.evaluate(v => { for (const [k, x] of Object.entries(v)) { const i = document.querySelector(`#th-editeur [data-th-c="${k}"]`); i.value = x; i.dispatchEvent(new Event('input', { bubbles: true })); } }, v);
    await regler({ fond: '#777777', surface: '#7a7a7a', texte: '#8a8a8a' }); await sleep(200);
    const ill = await page.evaluate(() => ({ grave: [...document.querySelectorAll('#th-editeur [data-th-alertes] li.grave')].map(l => l.textContent), off: document.querySelector('#th-editeur [data-th-garder]').disabled, bg: getComputedStyle(document.body).backgroundColor }));
    check('Créer mon thème : aperçu en direct sur toute l’appli, alerte « illisible » et enregistrement bloqué', ill.grave.length >= 1 && ill.off && /119, 119, 119/.test(ill.bg), JSON.stringify(ill));
    await page.screenshot({ path: join(OUT, 'editeur-1-illisible.png') });
    await regler({ fond: '#fff7ef', surface: '#ffffff', texte: '#2a1d14', accent: '#ffb347', attn: '#b26b00', encours: '#2b6cd6', ok: '#2f8f4e', bad: '#c43d3d' }); await sleep(200);
    await page.fill('#th-editeur [data-th-nom]', 'Abricot');
    const bon = await page.evaluate(() => ({ alertes: [...document.querySelectorAll('#th-editeur [data-th-alertes] li')].map(l => l.textContent), off: document.querySelector('#th-editeur [data-th-garder]').disabled, accent: getComputedStyle(document.documentElement).getPropertyValue('--o-accent').trim() }));
    check('Couleur trop pâle (accent abricot sur crème) : renforcée automatiquement et signalée, enregistrement possible', !bon.off && bon.alertes.some(a => /Accent/.test(a)) && bon.accent.toLowerCase() !== '#ffb347', JSON.stringify(bon));
    await page.screenshot({ path: join(OUT, 'editeur-2-apercu.png') });
    await page.click('#th-editeur [data-th-garder]'); await sleep(400);
    const g = await page.evaluate(() => ({ perso: JSON.parse(localStorage.getItem('jacquard.themesPerso') || '[]'), choix: JSON.parse(localStorage.getItem('jacquard.palette')), tuile: !!document.querySelector('#reg-b .th-groupe [data-palette^="perso-"]') }));
    check('Enregistré : ajouté à la galerie (« Mes thèmes ») et appliqué', g.perso.length === 1 && g.perso[0].nom === 'Abricot' && g.choix === g.perso[0].id && g.tuile, JSON.stringify(g));
    await page.goto(`${B}/#/p/${proj.id}/t/${A}`); await page.reload(); await page.waitForSelector('#view .m-bot'); await sleep(800); await page.mouse.move(5, 5);
    const z = await page.evaluate(ZONES, ['#view']); const c = await page.evaluate(CONTRASTES, '#app');
    check('Mon thème retenu après rechargement, lisible partout (contrastes AA de base)', z.palette === 'derive' && z.vars.bg === '#fff7ef' && !c.ko.length, JSON.stringify(z.vars) + ' ' + c.ko.slice(0, 5).join(' | '));
    await page.screenshot({ path: join(OUT, 'editeur-3-applique.png') });
    await page.goto(`${B}/#/reglages/apparence`); await page.waitForSelector('[data-th-suppr]');
    await page.click('[data-th-suppr]'); await sleep(300);
    check('Supprimer mon thème : retiré de la galerie, retour au thème Sombre', await page.evaluate(() => JSON.parse(localStorage.getItem('jacquard.themesPerso') || '[]').length === 0 && document.documentElement.dataset.palette === 'sombre'));
  }

  // ---------- 4. Téléphone ----------
  const tel = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block', userAgent: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' });
  const p2 = await tel.newPage(); p2.on('pageerror', e => erreurs.push('tel: ' + e.message));
  await p2.goto(B + '/offline.html');
  await p2.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  await p2.goto(`${B}/#/p/${proj.id}/t/${A}`); await p2.waitForSelector('#view .m-bot'); await sleep(900); await p2.evaluate(MARQUER);
  t = await p2.evaluate(TECH);
  const iVis = await p2.$eval('#derniere .tech-i', e => { const r = e.getBoundingClientRect(); return r.width > 0 && Number(getComputedStyle(e).opacity) > 0.5; });
  check('Téléphone : détails masqués, petite icône « i » visible', t.visibles === 0 && iVis, JSON.stringify(t));
  await p2.tap('#derniere .tech-i'); await sleep(250);
  t = await p2.evaluate(TECH);
  check('Téléphone : toucher « i » montre durée et tokens', t.visibles >= 2 && /lus/.test(t.texteVisible), JSON.stringify(t));
  await p2.screenshot({ path: join(OUT, 'details-4-telephone-i.png') });
  await p2.tap('#derniere .tech-i'); await sleep(200);
  check('Téléphone : second toucher, replié', (await p2.evaluate(TECH)).visibles === 0);
  for (const th of THEMES) {
    await p2.evaluate(x => localStorage.setItem('jacquard.palette', JSON.stringify(x)), th);
    await p2.goto(`${B}/#/p/${proj.id}/t/${A}`); await p2.reload(); await p2.waitForSelector('#view .m-bot'); await sleep(800);
    const z = await p2.evaluate(ZONES, ['#view', '#top', '#composer .comp-box']);
    const c = await p2.evaluate(CONTRASTES, '#app');
    check(`Téléphone, ${NOMS[th]} : thème appliqué, contrastes AA de base`, z.palette === th && !c.ko.length && c.n > 15, c.ko.slice(0, 6).join(' | '));
    captures[th].tel = join(OUT, `telephone-${th}.png`);
    await p2.screenshot({ path: captures[th].tel });
  }
  await tel.close();
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));

  // ---------- 5. Planches (une par thème + récapitulative) ----------
  const b64 = f => 'data:image/png;base64,' + readFileSync(f).toString('base64');
  const planche = await br.newPage({ viewport: { width: 1920, height: 300 } });
  for (const th of THEMES) {
    const k = captures[th];
    await planche.setContent(`<body style="margin:0;background:#e9eaee;font:600 22px system-ui;padding:24px;width:fit-content"><div style="margin:0 0 14px">${NOMS[th]}</div><div style="display:flex;gap:20px;align-items:flex-start"><img src="${b64(k.bureau)}" style="width:1180px;border-radius:10px;box-shadow:0 6px 24px #0003"><img src="${b64(k.tel)}" style="width:310px;border-radius:24px;box-shadow:0 6px 24px #0003"><img src="${b64(k.attente)}" style="width:420px;height:738px;object-fit:cover;object-position:right top;border-radius:10px;box-shadow:0 6px 24px #0003"></div></body>`);
    await planche.screenshot({ path: join(OUT, `planche-${th}.png`), fullPage: true });
  }
  await planche.setContent(`<body style="margin:0;background:#e9eaee;font:600 20px system-ui;padding:24px"><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:22px">${THEMES.map(th => `<div><div style="margin:0 0 8px">${NOMS[th]}</div><div style="display:flex;gap:10px;align-items:flex-start"><img src="${b64(captures[th].bureau)}" style="width:470px;border-radius:8px;box-shadow:0 4px 16px #0003"><img src="${b64(captures[th].tel)}" style="width:125px;border-radius:12px;box-shadow:0 4px 16px #0003"></div></div>`).join('')}</div></body>`);
  await planche.setViewportSize({ width: 1880, height: 300 });
  await planche.screenshot({ path: join(OUT, 'planche-recapitulative.png'), fullPage: true });
  // ---------- 6. Avant / après (AVANT=<dossier du code de base>) : même base de test, mêmes écrans ----------
  if (process.env.AVANT && existsSync(join(process.env.AVANT, 'server', 'index.mjs'))) {
    const avant = join(run, 'avant'); mkdirSync(avant, { recursive: true });
    for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(process.env.AVANT, d), join(avant, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
    cpSync(join(process.env.AVANT, 'package.json'), join(avant, 'package.json'));
    symlinkSync(join(RACINE, 'node_modules'), join(avant, 'node_modules'), 'junction');
    cpSync(join(app, 'config', 'local.yaml'), join(avant, 'config', 'local.yaml'));
    await arreter(); await demarrer(avant);
    const prendre = async (nom, opts) => {
      const c = await br.newContext({ serviceWorkers: 'block', ...opts }); const p = await c.newPage();
      await p.goto(B + '/offline.html');
      await p.evaluate(async l => { localStorage.clear(); await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
      await p.goto(`${B}/#/p/${proj.id}/t/${A}`); await p.waitForSelector('#view .m-bot'); await sleep(1200);
      await p.evaluate(() => { const v = document.querySelector('#view'); v.scrollTop = v.scrollHeight; }); await sleep(300);
      const f = join(OUT, `avant-${nom}.png`); await p.screenshot({ path: f }); await c.close(); return f;
    };
    const av = { bureau: await prendre('bureau', { viewport: { width: 1440, height: 900 } }), tel: await prendre('telephone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' }) };
    const ligne = (titre, k) => `<div style="margin:0 0 22px"><div style="margin:0 0 8px">${titre}</div><div style="display:flex;gap:16px;align-items:flex-start"><img src="${b64(k.bureau)}" style="width:1180px;border-radius:10px;box-shadow:0 6px 24px #0003"><img src="${b64(k.tel)}" style="width:310px;border-radius:24px;box-shadow:0 6px 24px #0003"></div></div>`;
    await planche.setViewportSize({ width: 1560, height: 300 });
    await planche.setContent(`<body style="margin:0;background:#e9eaee;font:600 22px system-ui;padding:24px;width:fit-content">${ligne('Avant (Basalte, base fix/repondre-attente)', av)}${ligne('Après · Sombre', captures.sombre)}${ligne('Après · Clair', captures.clair)}</body>`);
    await planche.screenshot({ path: join(OUT, 'planche-avant-apres.png'), fullPage: true });
    await planche.setContent(`<body style="margin:0;background:#e9eaee;font:600 22px system-ui;padding:24px;width:fit-content">${ligne('Après · Pastel', { bureau: join(OUT, 'bureau-pastel.png'), tel: captures.sauge.tel })}${ligne('Après · Océan', { bureau: join(OUT, 'bureau-ocean.png'), tel: captures.nuit.tel })}${ligne('Après · Rétro', { bureau: join(OUT, 'bureau-retro.png'), tel: captures.sombre.tel })}</body>`);
    await planche.screenshot({ path: join(OUT, 'planche-galerie-extraits.png'), fullPage: true });
    check('Planche avant / après (bureau + téléphone) produite', existsSync(join(OUT, 'planche-avant-apres.png')));
  }
} catch (e) {
  check('Banc sans plantage', false, e.stack || e.message);
} finally {
  await br?.close().catch(() => {});
  await arreter(); mock.close();
}
writeFileSync(join(OUT, 'resultats.json'), JSON.stringify(res, null, 1));
const ko = res.filter(r => !r.ok).length;
console.log(`\n${res.length - ko}/${res.length} vérifications OK — captures : ${OUT}`);
if (ko) console.log(log.slice(-1500));
process.exit(ko ? 1 : 0);
