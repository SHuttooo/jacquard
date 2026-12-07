// Suite 33 (#60 annuaire, #105 tables de la base) dans un vrai navigateur (Chromium de l'image), sur une COPIE isolée de
// Jacquard, avec captures (test/resultats/personnes-tables/). Aucun compte réel : exports simulés.
// Vérifie : #/personnes (liste, fiche, historique, même numéro sur deux réseaux = une fiche, doublon PROPOSÉ et fusionné
// au clic), lien « fiche » depuis un message de #/messagerie, onglet « Tables » de #/base (liste, nombre de lignes, aperçu
// paginé, recherche, colonnes sensibles masquées : jamais le hash ni la session), téléphone sans défilement horizontal.
// Usage : node test/ui/t33-personnes-tables.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = join(RACINE, 'test', 'resultats', 'personnes-tables'); mkdirSync(OUT, { recursive: true });
const MOCK = 7995, PORT = 7996, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-personnes-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: { dossier_central: null, archive_nas: null, profil: [] }, fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const DATA = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }

// Exports simulés : Paul sur WhatsApp (avec son numéro) et par SMS (même numéro écrit autrement), Maman deux fois.
const waPaul = `29/11/2026 14:03 - +33 6 12 34 56 78: Salut l’utilisateur\n29/11/2026 14:05 - l’utilisateur: Salut ! Ça va ?\n29/11/2026 14:08 - +33 6 12 34 56 78: Tu viens au match demain ?\n`;
const sms = `<?xml version='1.0'?><smses><sms address="0612345678" date="1795936000000" type="1" body="J’arrive dans 5 min" read="0" contact_name="Paul" /></smses>`;
const waMaman = `28/11/2026 10:00 - Maman: Tu viens dimanche ?\n28/11/2026 10:02 - Maman: Apporte le pain.\n`;
const sigMaman = '[2026-11-20 09:00] Maman: Bien arrivée.\n';

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const cap = n => page.screenshot({ path: join(OUT, n + '.png') });
const vue = () => page.evaluate(() => ({ txt: document.querySelector('#view')?.innerText || '', html: document.querySelector('#view')?.innerHTML || '', scrollW: document.documentElement.scrollWidth, w: innerWidth }));
try {
  await demarrer();
  br = await chromium.launch({ headless: true });
  const ctx = await br.newContext({ viewport: { width: 1500, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  const importer = (nom, contenu) => page.evaluate(async ([n, c]) => (await fetch(`/api/boite/import?nom=${encodeURIComponent(n)}&moi=l’utilisateur`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-jacquard-client': '1' }, body: c })).json(), [nom, contenu]);
  const imp = [await importer('Discussion WhatsApp avec Paul.txt', waPaul), await importer('sms.xml', sms), await importer('Discussion WhatsApp avec Maman.txt', waMaman), await importer('Maman.md', sigMaman)];
  check('Exports importés dans la boîte', imp.every(r => r.ok && r.ajoutes >= 1), JSON.stringify(imp));

  // (1) Annuaire : liste.
  await page.goto(B + '/#/personnes'); await page.reload(); await sleep(1500);
  let v = await vue();
  await cap('1-personnes-liste');
  check('#/personnes : la vue s’affiche avec les fiches tirées des messages', /Personnes/.test(v.txt) && /Maman/.test(v.txt), v.txt.slice(0, 500));
  const lignes = await page.$$eval('#pe-liste .ac-ligne', l => l.map(a => a.innerText));
  const lignesPaul = lignes.filter(l => /12 34 56 78|Paul/.test(l));
  check('Même numéro (WhatsApp « +33 6 … » et SMS « 06… ») = UNE fiche, au nom de Paul', lignesPaul.length === 1 && /^Paul/.test(lignesPaul[0]) && /whatsapp/i.test(lignesPaul[0]) && /sms/i.test(lignesPaul[0]), JSON.stringify(lignes));
  check('L’utilisateur lui-même n’a pas de fiche', !lignes.some(l => /^l’utilisateur/.test(l)), JSON.stringify(lignes));
  check('Bouton « Personnes » dans la barre de gauche', await page.$('.side-nav [data-nav="personnes"]') !== null);

  // (2) Fiche + historique.
  await page.click('#pe-liste .ac-ligne:has-text("Paul")'); await sleep(1200);
  v = await vue();
  await cap('2-fiche-paul');
  check('Fiche : identifiants (téléphone) et historique des échanges des deux réseaux', /Téléphone/.test(v.txt) && /\+33612345678|\+33 6 12 34 56 78|0612345678/.test(v.txt) && /match demain/.test(v.txt) && /5 min/.test(v.txt), v.txt.slice(0, 900));
  check('Fiche : les réponses de l’utilisateur font partie des échanges', /Ça va/.test(v.txt));
  await page.fill('#pe-notes', 'Copain du foot.'); await page.click('[data-pe-notes]'); await sleep(600);
  await page.selectOption('#pe-projet', { index: 1 }).catch(() => {}); await sleep(800);
  const fichePaul = await page.evaluate(async () => { const id = location.hash.split('/').pop(); return (await (await fetch('/api/personnes/' + id)).json()).personne; });
  check('Notes et projet lié enregistrés', fichePaul.notes === 'Copain du foot.' && fichePaul.projets.length === 1, JSON.stringify(fichePaul));

  // (3) Doublons possibles : les deux « Maman » (WhatsApp, Signal) proposés, pas fusionnés ; fusion au clic.
  const avant = await page.evaluate(async () => (await (await fetch('/api/personnes')).json()).personnes.filter(p => p.nom === 'Maman').length);
  check('Deux fiches « Maman » (nom seul sur deux réseaux) : PAS fusionnées toutes seules', avant === 2, avant);
  await page.click('[data-pe-sugg]'); await sleep(1000);
  v = await vue();
  await cap('3-doublons');
  check('Doublons possibles : la paire « Maman » est proposée, avec la raison', /Doublons possibles/.test(v.txt) && /même nom/.test(v.txt), v.txt.slice(0, 600));
  await page.click('.pe-sugg [data-pe-fusion="ab"]'); await sleep(500);
  await page.click('#boite [data-oui]'); await sleep(1200);
  const apres = await page.evaluate(async () => (await (await fetch('/api/personnes')).json()).personnes.filter(p => p.nom === 'Maman'));
  check('Fusion au clic : une seule fiche « Maman » avec les messages des deux réseaux', apres.length === 1 && apres[0].messages === 3 && apres[0].reseaux.length === 2, JSON.stringify(apres));

  // (4) Lien depuis un message de la messagerie vers la fiche.
  await page.goto(B + '/#/messagerie'); await page.reload(); await sleep(1500);
  await page.click('.ac-ligne:has-text("5 min"), .ac-ligne:has-text("Paul")'); await sleep(1200);
  const lien = await page.$('.bx-msgs a.bx-fiche-personne');
  check('Messagerie : lien « fiche » sur le message reçu', !!lien);
  if (lien) { await lien.click(); await sleep(1800); }
  v = await vue();
  await cap('4-lien-message-fiche');
  check('Lien « fiche » : ouvre la fiche de l’expéditeur (même fiche que Paul)', /#\/personnes\/\d+$/.test(await page.evaluate(() => location.hash)) && /Copain du foot/.test(await page.$eval('#pe-notes', e => e.value).catch(() => '')), await page.evaluate(() => location.hash));

  // (5) Téléphone : pas de défilement horizontal.
  await page.setViewportSize({ width: 390, height: 844 }); await sleep(600);
  v = await vue();
  await cap('5-personnes-telephone');
  check('Téléphone : fiche sans défilement horizontal', v.scrollW <= v.w, JSON.stringify({ s: v.scrollW, w: v.w }));
  await page.setViewportSize({ width: 1500, height: 900 });

  // (6) Base › Tables : lecture seule, colonnes sensibles masquées.
  const secrets = (() => { const d = new DatabaseSync(join(DATA, 'jacquard.db'), { readOnly: true }); const r = { hash: d.prepare("SELECT hash FROM users WHERE id = 'proprio'").get()?.hash, h: d.prepare('SELECT h FROM sessions LIMIT 1').get()?.h }; d.close(); return r; })();
  await page.goto(B + '/#/base'); await page.reload(); await sleep(1500);
  await page.click('[data-root="__tables"]'); await sleep(1500);
  v = await vue();
  await cap('6-tables-liste');
  check('Base › Tables : liste des tables avec le nombre de lignes', /messages/.test(v.txt) && /users/.test(v.txt) && /sessions/.test(v.txt) && /lecture seule/.test(v.txt), v.txt.slice(0, 500));
  await page.click('[data-bt-table="users"]'); await sleep(1200);
  v = await vue();
  await cap('7-table-users');
  check('Table users : le compte visible, le hash du mot de passe JAMAIS dans la page', /utilisateur/.test(v.txt) && /masqué/.test(v.txt) && secrets.hash && !v.html.includes(secrets.hash.slice(-20)), v.txt.slice(0, 400));
  await page.click('[data-bt-table="sessions"]'); await sleep(1200);
  v = await vue();
  check('Table sessions : l’empreinte de session JAMAIS dans la page', secrets.h && !v.html.includes(secrets.h) && /masqué/.test(v.txt), v.txt.slice(0, 300));
  check('Aucun bouton de modification dans l’onglet Tables', !(await page.$$eval('#ex-view button', l => l.map(b => b.innerText))).some(t => /supprimer|modifier|enregistrer|effacer/i.test(t)));
  await page.click('[data-bt-table="projects"]'); await sleep(1000);
  await page.fill('#bt-q', 'jacquard'); await page.press('#bt-q', 'Enter'); await sleep(1000);
  v = await vue();
  await cap('8-table-recherche');
  check('Recherche simple dans une table', /contenant « jacquard »/.test(v.txt) && /1–/.test(v.txt), v.txt.slice(0, 400));
  const ecriture = await page.evaluate(async () => (await fetch('/api/base/tables/users', { method: 'POST', headers: { 'x-jacquard-client': '1', 'content-type': 'application/json' }, body: '{}' })).status);
  check('Écriture par la route des tables refusée (405)', ecriture === 405, ecriture);

  check('Aucune erreur JavaScript dans la page', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Banc sans exception', false, e.stack || e.message); }
finally {
  await br?.close().catch(() => {}); if (proc?.exitCode === null) proc.kill(); mock.close();
  writeFileSync(join(OUT, 'resultats.json'), JSON.stringify(res, null, 1));
  try { rmSync(run, { recursive: true, force: true }); } catch {}
}
const nko = res.filter(r => !r.ok).length;
console.log(`\nt33-personnes-tables : ${res.length - nko} OK, ${nko} échec(s) — captures dans ${OUT}`);
process.exit(nko ? 1 : 0);
