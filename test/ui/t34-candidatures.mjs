// Suite 34 (#125 Candidatures) dans un vrai navigateur (Chromium de l'image), sur une COPIE isolée de Jacquard, avec
// captures (test/resultats/candidatures/). Vérifie : #/candidatures (bouton de navigation, liste, nouvelle candidature),
// données N2 dans Suivi/candidatures, montant refusé, relance due → geste « Relancer… » dans « En attente de toi »
// (rien envoyé), « Préparer avec Jacquard » (skill et gabarit « candidature »), « Relance faite », document lié, téléphone.
// Usage : node test/ui/t34-candidatures.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = join(RACINE, 'test', 'resultats', 'candidatures'); mkdirSync(OUT, { recursive: true });
const MOCK = 7993, PORT = 7994, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { if (typeof detail !== 'string') detail = JSON.stringify(detail); res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-candidatures-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: { dossier_central: null, archive_nas: null, profil: [] }, fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const DATA = join(run, 'data'), SUIVI = join(run, 'Suivi'); mkdirSync(SUIVI, { recursive: true });
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_TEST_SUIVI: SUIVI, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [], toasts = [];
const cap = n => page.screenshot({ path: join(OUT, n + '.png') });
const vue = () => page.evaluate(() => ({ txt: document.querySelector('#view')?.innerText || '', scrollW: document.documentElement.scrollWidth, w: innerWidth }));
const fichier = () => { try { return JSON.parse(readFileSync(join(SUIVI, 'candidatures', 'candidatures.json'), 'utf8')); } catch { return null; } };
const gestes = () => { const d = new DatabaseSync(join(DATA, 'jacquard.db'), { readOnly: true }); try { return d.prepare(`SELECT id, titre, statut FROM demandes WHERE titre LIKE 'Relancer %'`).all(); } finally { d.close(); } };
try {
  await demarrer();
  br = await chromium.launch({ headless: true });
  const ctx = await br.newContext({ viewport: { width: 1500, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);

  // (1) Vue vide + bouton de navigation.
  await page.goto(B + '/#/candidatures'); await page.reload(); await sleep(1500);
  await page.exposeFunction('noterToast', t => toasts.push(t)).catch(() => {});
  await page.evaluate(() => new MutationObserver(m => m.forEach(x => x.addedNodes.forEach(n => n.classList?.contains('toast') && window.noterToast(n.innerText)))).observe(document.body, { childList: true, subtree: true }));
  let v = await vue();
  await cap('1-vide');
  check('#/candidatures : la vue s’affiche (vide, N2 expliqué)', /Candidatures/.test(v.txt) && /Aucune candidature/.test(v.txt), v.txt.slice(0, 400));
  check('Bouton « Candidatures » dans la barre de gauche', await page.$('.side-nav [data-nav="candidatures"]') !== null);

  // (2) Nouvelle candidature, envoyée il y a 15 jours.
  await page.click('[data-cd-nouvelle]'); await sleep(800);
  const quinze = new Date(Date.now() - 15 * 86400e3).toISOString().slice(0, 10);
  await page.fill('#cd-entreprise', 'RoboStart'); await page.fill('#cd-poste', 'Stage robotique humanoïde');
  await page.selectOption('#cd-etat', 'envoyee'); await page.fill('#cd-date', quinze);
  await page.fill('#cd-lien', 'https://jobs.exemple/robostart'); await page.fill('#cd-contact', 'Responsable RH');
  await cap('2-nouvelle');
  await page.click('[data-cd-creer]'); await sleep(1500);
  v = await vue();
  await cap('3-fiche');
  check('Ajout : fiche ouverte (#/candidatures/1), relance conseillée affichée', /#\/candidatures\/1$/.test(await page.evaluate(() => location.hash)) && /Sans réponse depuis 15 jours/.test(v.txt), v.txt.slice(0, 600));
  const f1 = fichier();
  check('Données dans Suivi/candidatures/candidatures.json, niveau N2', f1?.niveau === 'N2' && f1.candidatures[0]?.entreprise === 'RoboStart' && f1.candidatures[0].date === quinze, f1);
  check('Liste : « à relancer » sur la ligne', /à relancer \(15 j\)/.test(await page.$eval('#cd-liste', e => e.innerText)));

  // (3) Montant refusé.
  await page.fill('#cd-notes', 'prétentions 42k brut'); await page.click('[data-cd-enregistrer]'); await sleep(1000);
  check('Montant refusé (salaire = N3), rien écrit dans Suivi', toasts.some(t => /montant/.test(t)) && !/42k/.test(readFileSync(join(SUIVI, 'candidatures', 'candidatures.json'), 'utf8')), toasts);
  await page.fill('#cd-notes', 'Contact au salon Innorobo'); await page.click('[data-cd-enregistrer]'); await sleep(1200);
  check('Notes ordinaires enregistrées', fichier()?.candidatures[0].notes === 'Contact au salon Innorobo');

  // (4) Relances dues → geste dans « En attente de toi », rien envoyé.
  await page.click('[data-cd-relances]'); await sleep(1200);
  const g = gestes();
  await cap('4-relances');
  check('« Relances dues » : un geste « Relancer RoboStart… » ouvert dans En attente', g.length === 1 && g[0].statut === 'ouverte' && /Relancer RoboStart \(Stage robotique humanoïde\) : sans réponse depuis 15 jours/.test(g[0].titre), g);
  check('Aucun envoi préparé (table envois vide)', (() => { const d = new DatabaseSync(join(DATA, 'jacquard.db'), { readOnly: true }); try { return (d.prepare(`SELECT COUNT(*) n FROM envois`).get()?.n || 0) === 0; } catch { return true; } finally { d.close(); } })());
  await page.click('[data-cd-relances]'); await sleep(1000);
  check('Deuxième clic : pas de doublon', gestes().length === 1);

  // (5) Préparer avec Jacquard (gabarits réutilisés).
  await page.reload(); await sleep(1500);
  await page.click('[data-cd-preparer="relance"]'); await sleep(1000);
  const consigne = await page.$eval('#cd-consigne', e => e.value).catch(() => '');
  await cap('5-preparer');
  check('Préparer la relance : consigne avec la skill et le gabarit « candidature », sans envoi', /mail de relance/.test(consigne) && /skill « candidature »/.test(consigne) && /gabarit « candidature »/.test(consigne) && /N’envoie rien/.test(consigne), consigne);

  // (6) Document lié, puis relance faite (le geste se coche).
  await page.fill('#cd-doc-nom', 'CV'); await page.fill('#cd-doc-chemin', '/mnt/nas/Travail/CV/2026/cv-v8.pdf'); await page.click('[data-cd-doc-ajouter]'); await sleep(1200);
  check('Document lié (chemin du CV)', /cv-v8\.pdf/.test((await vue()).txt) && fichier()?.candidatures[0].documents.length === 1);
  await page.click('[data-cd-relance-faite]'); await sleep(1500);
  v = await vue();
  await cap('6-relance-faite');
  check('Relance faite : état « Relancée », relance listée', fichier()?.candidatures[0].etat === 'relancee' && fichier()?.candidatures[0].relances.length === 1 && /Relancée/.test(v.txt));
  check('Relance faite : le geste « Relancer… » est coché dans En attente', gestes()[0]?.statut !== 'ouverte', gestes());

  // (7) Filtre par état, téléphone.
  await page.click('[data-cd-etat="entretien"]'); await sleep(800);
  check('Filtre « Entretien » : aucune', /Aucune candidature ne correspond/.test(await page.$eval('#cd-liste', e => e.innerText)));
  await page.click('[data-cd-etat=""]'); await sleep(800);
  await page.setViewportSize({ width: 390, height: 844 }); await sleep(600);
  v = await vue();
  await cap('7-telephone');
  check('Téléphone : pas de défilement horizontal', v.scrollW <= v.w, JSON.stringify({ s: v.scrollW, w: v.w }));
  check('Aucune erreur JavaScript dans la page', !erreurs.length, erreurs.join(' | '));
} catch (e) {
  check('Suite sans exception', false, e.stack || e.message);
  try { await cap('erreur'); } catch {}
} finally {
  try { await br?.close(); } catch {}
  try { proc?.kill('SIGTERM'); } catch {}
  try { mock?.close?.(); } catch {}
}
writeFileSync(join(OUT, 'rapport.json'), JSON.stringify({ quand: new Date().toISOString(), res }, null, 1));
const ko = res.filter(r => !r.ok).length;
console.log(`\n${res.length - ko}/${res.length} OK${ko ? ` — ${ko} échec(s)` : ''} · captures : ${OUT}`);
process.exit(ko ? 1 : 0);
