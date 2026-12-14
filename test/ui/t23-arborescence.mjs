// Suite 23 (30/11) : arborescence de la barre de gauche lisible, sur une COPIE isolée de Jacquard avec plusieurs niveaux
// de sous-projets aux noms longs (structure réaliste, aucun contenu personnel) :
// Jacquard › Jacquard — évolution › Cours de robotique en ligne › Administratif de la micro-entreprise › Pilote.
// Vérifie : le chemin complet en haut de la barre (chaque niveau cliquable, nom complet, indenté avec un trait de
// rattachement), la description du projet repliée (dépliée par la flèche, gardée sur l'appareil), noms de projets et de
// fils complets (retour à la ligne, pas de « … »), rail et téléphone. Captures : test/resultats/recents/<préfixe>-*.png.
// Usage : node test/ui/t23-arborescence.mjs [dossier du code] [préfixe=apres] [--captures-seules]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const PREFIXE = process.argv[3] || 'apres';
const CAPTURES_SEULES = process.argv.includes('--captures-seules');
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = join(RACINE, 'test', 'resultats', 'recents'); mkdirSync(OUT, { recursive: true });
const PORT = 7984, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { if (CAPTURES_SEULES) return; res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-arbo-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { actif: false }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const data = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY; delete env.JACQUARD_SUGGESTION;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }

const ids = {};
async function remplir() {
  const { openDb } = await import(join(app, 'server', 'db.mjs'));
  const db = openDb(join(data, 'jacquard.db'));
  const R = db.raw;
  const NOW = Date.now(), il_y_a = min => new Date(NOW - min * 60e3).toISOString();
  R.prepare(`UPDATE projects SET owner_id = 'proprio' WHERE id = 'jacquard'`).run();
  const proj = (name, o = {}) => { const p = db.createProject({ id: o.id || null, name, parent_id: o.parent || 'jacquard', but: o.but || '' }); R.prepare(`UPDATE projects SET owner_id = 'proprio' WHERE id = ?`).run(p.id); return p; };
  const msg = (t, role, author, content, min) => { const m = db.addMessage({ thread_id: t.id, role, author, content }); R.prepare('UPDATE messages SET created_at = ? WHERE id = ?').run(il_y_a(min), m.id); R.prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(il_y_a(min), t.id); };
  const conv = (pid, titre, min) => { const t = db.createThread({ project_id: pid, title: titre }); msg(t, 'user', 'proprio', 'Consigne de test.', min + 1); msg(t, 'assistant', 'jacquard', 'C’est fait.', min); return t; };
  const evo = proj('Jacquard — évolution', { id: 'jacquard-next', but: 'La copie de travail de Jacquard, où il se fait évoluer avant mise en service.' });
  const cours = proj('Cours de robotique en ligne (EcoleDemo)', { parent: evo.id, but: 'Préparer et donner les cours de robotique en ligne : supports, exercices, corrections.' });
  const admin = proj('Administratif de la micro-entreprise (cours de robotique)', { parent: cours.id, but: 'Factures, déclarations trimestrielles, attestations et suivi des paiements de la micro-entreprise qui facture les cours de robotique.' });
  const sous = [proj('Factures et déclarations trimestrielles', { parent: admin.id }), proj('Attestations de formation des élèves', { parent: admin.id }), proj('Banque', { parent: admin.id })];
  for (const n of ['Partie basse humanoïde', 'Veille', 'Domotique', 'Études', 'Site web']) proj(n);
  for (let i = 0; i < 4; i++) conv(cours.id, `Exercice ${i + 1} : identification de paramètres d’un moteur à courant continu`, 30 + i * 60);
  const titres = ['Démarrage administratif : première facture et numéro de SIRET', 'Règles officielles de la micro-entreprise (seuils, TVA, cotisations)', 'PDF de la facture 2026-001', 'Relance de paiement'];
  const filsAdmin = titres.map((t, i) => conv(admin.id, t, 5 + i * 20));
  const pil = db.coordinatorThread(admin.id);
  // Sous-fils (30/11) : un fil lancé par un fil, puis par ce sous-fil ; un fil lancé par le Pilote reste au premier niveau.
  const sousFil = (titre, min, parent) => { const t = conv(admin.id, titre, min); R.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(parent, t.id); return t; };
  const sf1 = sousFil('Sous-fil : vérifier le numéro SIRET', 4, filsAdmin[0].id);
  const sf2 = sousFil('Sous-sous-fil : relire l’avis de situation INSEE', 4.5, sf1.id);
  const sfp = sousFil('Lancé par le Pilote : calendrier des déclarations', 3.5, pil.id);
  Object.assign(ids, { racineFil: filsAdmin[0].id, sf1: sf1.id, sf2: sf2.id, sfp: sfp.id }); msg(pil, 'user', 'proprio', 'Où en est l’administratif ?', 3); msg(pil, 'assistant', 'jacquard', 'Trois fils sont ouverts.', 2);
  for (let i = 0; i < 12; i++) conv('jacquard', `Fil direct ${i + 1}`, 100 + i * 200);
  ids.admin = admin.id; ids.cours = cours.id; ids.pil = pil.id; ids.evo = evo.id;
}

let br, page;
const erreurs = [];
const cap = (n, p = page) => p.screenshot({ path: join(OUT, `${PREFIXE}-${n}.png`) });
const api = (p, chemin, { method = 'GET', body } = {}) => p.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body]);
// Un nom est « tronqué » si son texte déborde de sa boîte (ellipse ou coupure).
const tronques = (p, sel) => p.$$eval(sel, l => l.filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => e.innerText.trim()));
try {
  await demarrer();
  br = await chromium.launch({ headless: true });
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/icon.svg'); // pas offline.html : elle se recharge toutes les 10 s et coupe la navigation suivante si le remplissage est long
  await api(page, '/api/login', { method: 'POST', body: LOGIN });
  await remplir();
  await page.evaluate(() => { try { localStorage.setItem('jacquard.recents-plie', 'true'); } catch {} }); // la liste Récents repliée : on regarde l'arbre
  await page.goto(`${B}/#/p/${ids.admin}/t/${ids.pil}`);
  await page.waitForSelector('#threads [data-thread]', { timeout: 20000 }); await sleep(1200);
  await cap('1-arbo-bureau');

  if (!CAPTURES_SEULES) {
  const chemin = await page.$$eval('#scope .ar-n, #scope .ar-cur .ar-nom', l => l.map(e => e.innerText.trim())).catch(() => []);
  check('Chemin complet sous « Jacquard — évolution » : Cours › Administratif', chemin.join(' › ') === 'Cours de robotique en ligne (EcoleDemo) › Administratif de la micro-entreprise (cours de robotique)', chemin);
  check('« Jacquard — évolution » (déjà sous Jacquard) marquée comme faisant partie du chemin, sans doublon', await page.$eval('.evolution-item', e => e.classList.contains('dans-chemin')) && !chemin.includes('Jacquard — évolution'));
  check('Chaque niveau du chemin est cliquable', (await page.$$eval('#scope .ar-n[data-go]', l => l.length)) === 1);
  const niv = await page.$$eval('#scope .ar-n, #scope .ar-cur', l => l.map(e => Math.round(e.getBoundingClientRect().left + parseFloat(getComputedStyle(e).paddingLeft))));
  check('Niveaux indentés : chaque niveau plus à droite que le précédent', niv.length === 2 && niv[0] < niv[1], niv);
  check('Traits de rattachement dessinés', await page.$$eval('#scope .ar-n, #scope .ar-cur', l => l.slice(1).every(e => getComputedStyle(e, '::before').borderLeftStyle === 'solid')));
  check('Nom du projet ouvert assez large pour ne pas être haché mot à mot (≥ 100 px)', (await page.$eval('#scope .ar-cur .ar-nom', e => e.getBoundingClientRect().width)) >= 100, await page.$eval('#scope .ar-cur .ar-nom', e => e.getBoundingClientRect().width));
  check('Noms du chemin, des sous-projets et des fils : complets, sans « … »', !(await tronques(page, '#scope .ar-nom, #children .lbl, #threads .lbl')).length, await tronques(page, '#scope .ar-nom, #children .lbl, #threads .lbl'));
  check('Description du projet repliée par défaut', !(await page.isVisible('#scope .ar-desc')));
  check('… nom complet et description au survol', /Factures, déclarations/.test(await page.getAttribute('#scope .ar-cur', 'title') || ''));
  await page.click('#scope [data-ar-desc]'); await sleep(250);
  check('La flèche déplie la description', await page.isVisible('#scope .ar-desc') && /Factures, déclarations trimestrielles/.test(await page.innerText('#scope .ar-desc')));
  await cap('2-arbo-description');
  await page.reload(); await page.waitForSelector('#scope .ar-cur', { timeout: 15000 }); await sleep(600);
  check('… dépliage gardé sur l’appareil', await page.isVisible('#scope .ar-desc'));
  await page.click('#scope [data-ar-desc]'); await sleep(200);
  check('Sous-projets et fils du projet ouvert, indentés sous lui', await page.evaluate(() => { const c = document.querySelector('#scope .ar-cur').getBoundingClientRect().left; const k = document.querySelector('#children .item')?.getBoundingClientRect().left; return k > c; }));
  await page.click('#scope .ar-n[data-go]'); await sleep(1200);
  check('Clic sur un niveau du chemin : on y va', page.url().includes(ids.cours));
  await page.goto(`${B}/#/p/${ids.admin}/t/${ids.pil}`); await sleep(1200);
  // Sous-fils sous leur fil parent (30/11) : en retrait, à tous les niveaux, repliables, repli gardé sur l'appareil.
  const ordre = () => page.$$eval('#threads [data-thread]', l => l.map(e => ({ id: e.dataset.thread, niv: Number(e.dataset.niv || 0), x: Math.round(e.querySelector('.lbl').getBoundingClientRect().left) })));
  let o = await ordre();
  const pos = id => o.findIndex(x => x.id === id), de = id => o[pos(id)];
  check('Sous-fil rangé juste sous son parent, un cran en retrait', pos(ids.sf1) === pos(ids.racineFil) + 1 && de(ids.sf1).niv === de(ids.racineFil).niv + 1 && de(ids.sf1).x > de(ids.racineFil).x, JSON.stringify(o));
  check('Sous-sous-fil sous le sous-fil, deux crans en retrait', pos(ids.sf2) === pos(ids.sf1) + 1 && de(ids.sf2).niv === de(ids.sf1).niv + 1 && de(ids.sf2).x > de(ids.sf1).x, JSON.stringify(o));
  // Liste des fils en arbre sous le Pilote (fiche 962da9b1db09) : le Pilote en tête, ses fils un cran dessous.
  check('Fil lancé par le Pilote : premier niveau sous le Pilote', de(ids.pil)?.niv === 0 && de(ids.sfp)?.niv === 1 && de(ids.racineFil)?.niv === 1, JSON.stringify([de(ids.pil), de(ids.sfp), de(ids.racineFil)]));
  await page.$eval('#threads', e => e.scrollIntoView()); await (await page.$('#threads')).screenshot({ path: join(OUT, PREFIXE + '-5-sous-fils.png') });
  await page.click(`#threads [data-fil-plier="${ids.racineFil}"]`); await sleep(300);
  o = await ordre();
  check('Flèche : replie tout le sous-arbre (sous-fil et sous-sous-fil), le parent reste', pos(ids.racineFil) >= 0 && pos(ids.sf1) < 0 && pos(ids.sf2) < 0 && page.url().includes(ids.pil), JSON.stringify(o));
  await page.reload(); await page.waitForSelector('#threads [data-thread]', { timeout: 15000 }); await sleep(800);
  o = await ordre();
  check('… repli gardé sur l’appareil', pos(ids.racineFil) >= 0 && pos(ids.sf1) < 0, JSON.stringify(o));
  await page.click(`#threads [data-fil-plier="${ids.racineFil}"]`); await sleep(300);
  o = await ordre();
  check('Flèche : redéplie', pos(ids.sf1) === pos(ids.racineFil) + 1 && pos(ids.sf2) === pos(ids.sf1) + 1, JSON.stringify(o));
  await page.click(`#threads [data-fil-plier="${ids.sf1}"]`); await sleep(200);
  await page.click(`#threads [data-thread="${ids.racineFil}"] .lbl`); await sleep(1000);
  check('Sous-niveau replié à part (sous-sous-fil caché, sous-fil montré) ; clic sur le nom : ouvre le fil, actif', pos(ids.sf1) >= 0 && (await ordre()).every(x => x.id !== ids.sf2) && await page.$eval(`#threads [data-thread="${ids.racineFil}"]`, e => e.classList.contains('active')));
  await page.goto(`${B}/#/p/${ids.admin}/t/${ids.sf2}`); await sleep(1200);
  o = await ordre();
  check('Fil ouvert sous un parent replié : montré quand même, à sa place', pos(ids.sf2) === pos(ids.sf1) + 1 && await page.$eval(`#threads [data-thread="${ids.sf2}"]`, e => e.classList.contains('active')), JSON.stringify(o));
  await page.evaluate(() => { try { localStorage.removeItem('jacquard.fils-replies'); } catch {} });
  await page.goto(`${B}/#/p/${ids.admin}/t/${ids.pil}`); await sleep(1200);
  check('Fil d’Ariane du haut : noms complets au survol', await page.$$eval('#crumbs button', l => l.every(b => b.title && b.title.length >= b.innerText.trim().replace('…', '').length)));
  }

  // Rail (1000 px) ouvert par ☰, puis téléphone.
  await page.setViewportSize({ width: 1000, height: 800 }); await sleep(400);
  await page.click('[data-act="ouvrir-rail"]').catch(() => {}); await sleep(500);
  await cap('3-arbo-rail-ouvert');
  const tctx = await br.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', isMobile: true, hasTouch: true });
  const tel = await tctx.newPage(); tel.on('pageerror', e => erreurs.push('téléphone : ' + e.message));
  await tel.goto(B + '/offline.html'); await api(tel, '/api/login', { method: 'POST', body: LOGIN });
  await tel.evaluate(() => { try { localStorage.setItem('jacquard.recents-plie', 'true'); } catch {} });
  await tel.goto(`${B}/#/p/${ids.admin}/t/${ids.pil}`); await sleep(2000);
  await tel.click('[data-act="toggle-side"].mobile-only').catch(() => {}); await sleep(600);
  await cap('4-arbo-telephone', tel);
  const telArbo = await tel.evaluate(() => { const s = document.querySelector('#side').getBoundingClientRect().right; return { n: document.querySelectorAll('#scope .ar-n, #scope .ar-cur').length, trop: [...document.querySelectorAll('#side .side-scroll .item, #scope .ar-n, #scope .ar-cur')].filter(e => e.offsetParent && e.getBoundingClientRect().right > s + 1).map(e => `${e.innerText.trim().slice(0, 30)}:${Math.round(e.getBoundingClientRect().right)}>${Math.round(s)}`) }; });
  check('Téléphone : chemin lisible, rien ne déborde du tiroir', telArbo.n === 2 && !telArbo.trop.length, JSON.stringify(telArbo));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { if (!CAPTURES_SEULES) check('Banc sans exception', false, e.stack || e.message); else console.log('exception (captures seules) :', e.message); }
finally {
  await br?.close().catch(() => {}); if (proc?.exitCode === null) proc.kill();
  if (!CAPTURES_SEULES) writeFileSync(join(OUT, 'resultats-arborescence.json'), JSON.stringify(res, null, 1));
  try { rmSync(run, { recursive: true, force: true }); } catch {}
}
const nko = res.filter(r => !r.ok).length;
console.log(`\nt23-arborescence (${PREFIXE}) : ${res.length - nko} OK, ${nko} échec(s) — captures dans ${OUT}`);
process.exit(nko ? 1 : 0);
