// Suite 35 (01/12/2026, trois retours de l’utilisateur sur l'interface), sur une COPIE isolée de Jacquard, avec captures :
//  1. commandes PC : le serveur leur donne un titre en français (« Copier … »), jamais le code brut ; depuis le 01/12 au
//     soir, elles ne sont plus des lignes du panneau Fils (une commande n'est pas un fil) ;
//  2. plan du fil : au-dessus de la zone de saisie, jamais sur les messages ; liste bornée en hauteur ; ouvert au bureau,
//     replié (une ligne) au téléphone, un clic l'ouvre ; pas de défilement horizontal ;
//  3. fil « pas fini » : le statut dit ce qu'il faut faire (« Pas commencé : à relancer », « Pas fini : reste … »).
// La commande PC est écrite dans la vraie base de la copie : le titre vient du vrai serveur (server/titre-commande.mjs).
// Usage : node test/ui/t35-plan-titres.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'plan-titres'); mkdirSync(OUT, { recursive: true });
const MOCK = 7995, PORT = 7996, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t35-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const DATA = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0', JACQUARD_TEST_TOKEN: 'jeton-t35', JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_JOURNAL_URL: 'http://127.0.0.1:9', JACQUARD_JOURNAL_JETON_FICHIER: '/nonexistent' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }
const trouverBase = d => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) { const r = trouverBase(p); if (r) return r; } else if (e.name === 'jacquard.db') return p; } return null; };

const mock = await fauxModele(MOCK);
let br, page, A;
const erreurs = [];
const api = (chemin, method = 'GET', body) => page.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body]);
const il = h => new Date(Date.now() - h * 3600e3).toISOString();
const CMD = `$ErrorActionPreference='Stop'; $d='\\\\nas\\donnees\\Administratif\\Pro'; $p='\\\\nas\\donnees\\Projets\\factures'; Copy-Item -LiteralPath "$p\\Facture Prénom Nom - novembre 2026.pdf" -Destination "$d\\04-Factures\\2026\\" -Force; Copy-Item -LiteralPath "$p\\LISEZMOI-micro-entreprise.md" -Destination "$d\\LISEZMOI.md" -Force`;
const PLAN = { items: [{ texte: 'Lire consignes et rapport', etat: 'fait' }, { texte: 'Récupérer les figures du rapport + Gantt', etat: 'en_cours' }, { texte: 'Écrire les diapos et le script oral', etat: 'a_faire' }, { texte: 'Convertir en pptx et vérifier chaque diapo', etat: 'a_faire' }, { texte: 'Compte rendu et points à vérifier', etat: 'a_faire' }, { texte: 'Relire avec ChatGPT', etat: 'a_faire' }, { texte: 'Répéter l’oral', etat: 'a_faire' }, { texte: 'Envoyer au prof', etat: 'a_faire' }], faits: 1, total: 8 };
const zone = () => page.evaluate(() => {
  const g = e => { if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), h: Math.round(r.height) }; };
  const pf = document.querySelector('#view .plan-fil'), conv = document.querySelector('#view .conv');
  const enfants = conv ? [...conv.children] : [], iPlan = enfants.findIndex(c => c.contains(pf)), iMsg = enfants.map((c, i) => c.querySelector?.('.m-bot, .m-user-wrap') || c.matches?.('.m-bot, .m-user-wrap') ? i : -1).filter(i => i >= 0).at(-1);
  const sticky = pf ? getComputedStyle(pf).position : '';
  const av = enfants[iPlan - 1], ap = enfants[iPlan + 1];
  return { plan: g(pf), box: g(document.querySelector('#composer .comp-box')), apresMessages: iPlan > iMsg, enTete: !!(av && (av.matches?.('.m-user-wrap') || av.querySelector?.('.m-user-wrap'))) && !(ap && (ap.matches?.('.m-user-wrap') || ap.querySelector?.('.m-user-wrap'))), sticky, lignes: pf ? [...pf.querySelectorAll('.pf-i')].map(l => l.className.replace('pf-i ', '')) : [], plus: pf?.querySelector('.pf-plus')?.innerText || '', entete: !!pf?.querySelector('.pf-h'), tourne: pf ? getComputedStyle(pf.querySelector('.pf-en_cours .pf-c') || pf).animationName : '', defil: document.documentElement.scrollWidth <= innerWidth + 1 };
});

try {
  await demarrer();
  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1500, height: 950 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  A = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await api(`/api/threads/${A}`, 'PATCH', { title: 'Oral anglais : présentation' });

  // Commande PC finie, dans la vraie base de la copie (sans titre d'agent : le serveur doit en déduire un).
  const base = trouverBase(DATA);
  check('Base de la copie trouvée', !!base, DATA);
  const db = new DatabaseSync(base);
  db.prepare(`INSERT INTO pc_travaux(owner, project_id, thread_id, commande, dossier, statut, code, cree_le, fini_le) VALUES ('proprio', 'jacquard', ?, ?, NULL, 'fini', 0, ?, ?)`).run(A, CMD, il(0.3), il(0.2));
  db.prepare(`INSERT INTO pc_travaux(owner, project_id, thread_id, commande, dossier, statut, code, cree_le, fini_le, titre) VALUES ('proprio', 'jacquard', ?, 'Get-ChildItem C:\\x', NULL, 'fini', 1, ?, ?, 'Lister les figures du rapport')`).run(A, il(0.2), il(0.1));
  // Messages du fil : une question de l’utilisateur (✅ posée par Jacquard) et une réponse avec une image de la bibliothèque.
  let uid = 0;
  const msg = (th, role, author, content, meta, h) => db.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(`t35-${++uid}`, th, role, author, content, meta ? JSON.stringify(meta) : null, il(h));
  msg(A, 'user', 'proprio', 'Tu l’as fait toi-même ?', { reactions: [{ e: '✅', par: 'jacquard' }] }, 0.6);
  msg(A, 'evenement', 'jacquard', 'Demande fermée seule : Lance une commande : cp -n "/mnt/nas/Projets/jacquard/projets/jacquard/donnees/pieces/attestation.pdf" "/mnt/nas/Administratif/Pro/02-ACRE/" (Q94) — le fil a continué sans elle (tour suivant terminé)', { attente: { id: 94, statut: 'expiree' } }, 0.7);
  msg(A, 'evenement', 'jacquard', "🔧 Rétrospective : Quatre reprises et quatre demandes de validation pour un simple rangement de fichier : l'agent a exploré l'arborescence NAS avec Sonnet et 7…. J'ai retenu une leçon : « Rangement de documents sur le NAS dans Administratif ».", { auto_amelioration: 'lecon:1' }, 0.68);
  msg(A, 'assistant', 'claude', 'J’ai renvoyé les corrections au designer. [Diapos de l’oral](#/p/jacquard/t/0000aaaa-0002)', null, 0.62);
  msg(A, 'assistant', 'claude', 'Voici la première diapo.\n\n[voir l’image](#/images/img-essai)\n\nOui, je l’ai faite moi-même.', null, 0.55);
  // Trois fils en échec où l’utilisateur a écrit (pour masquer dans les Récents) et un fil « pas fini » (doit aller dans Finis).
  const fils = [];
  for (const [titre, meta] of [['Échec ancien 1', { echec: true }], ['Échec ancien 2', { echec: true }], ['Échec ancien 3', { echec: true }], ['Oral anglais pas fini', { fin: { statut: 'pas_fini' } }]]) {
    const id = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
    await api(`/api/threads/${id}`, 'PATCH', { title: titre });
    msg(id, 'user', 'proprio', 'Fais-le', null, 3); msg(id, 'assistant', 'claude', titre.startsWith('Oral') ? 'Deux images faites, le reste de la présentation est à refaire.\n\nStatut : PAS FINI' : 'Échec : délai dépassé', meta, 2.9);
    fils.push(id);
  }
  db.close();
  globalThis.msg2 = (d2, th) => d2.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, created_at) VALUES (?, ?, 'user', 'proprio', 'Relis les diapos', ?)`).run('t35-c-' + th, th, new Date().toISOString());
  { const r = (await api('/api/recents?limite=15')).j; const de = id => r.fils.find(f => f.id === id);
    check('Récents : un fil « pas fini » est dans Finis (« Pas fini : à reprendre »), pas dans Échecs', de(fils[3])?.etat === 'fini' && /Pas fini/.test(de(fils[3])?.detail || ''), JSON.stringify(de(fils[3])));
    check('Récents : les trois échecs sont listés', fils.slice(0, 3).every(id => de(id)?.etat === 'echec'), JSON.stringify(r.fils.map(f => [f.titre, f.etat]))); }
  globalThis.__fils = fils;
  const ec = (await api(`/api/en-cours?fil=${A}`)).j;
  const pcs = (ec.finis || []).filter(f => f.type === 'pc');
  check('Serveur : titres lisibles des commandes PC (« Copier … », titre de l’agent gardé)', pcs.some(f => /^Copier /.test(f.titre) && !/[$;\\]/.test(f.titre)) && pcs.some(f => f.titre === 'Lister les figures du rapport'), JSON.stringify(pcs.map(f => f.titre)));

  // Plan du fil et un sous-fil « pas fini » (instantané d'orchestration simulé : la logique serveur est testée à part).
  let routeVue = 0;
  await page.route(`**/api/threads/${A}*`, async r => { if (r.request().method() !== 'GET') return r.continue(); routeVue++; const x = await r.fetch(); const j = await x.json(); j.plan = globalThis.__planFini ? { ...PLAN, items: PLAN.items.map(i => ({ ...i, etat: 'fait' })), maj_le: il(0.65) } : { ...PLAN, maj_le: new Date().toISOString() }; return r.fulfill({ response: x, body: JSON.stringify(j) }); });
  await page.route('**/api/orchestration*', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ at: new Date().toISOString(), limites: {}, global: {}, compteurs: {}, noeuds: [
    { id: '0000aaaa-0001', titre: 'PDF de la facture 2026-001', etat: 'a_relire', fin: 'pas_fini', reste: { rien: true }, project_id: 'jacquard', projet: 'Jacquard', kind: 'fil', parent_thread_id: A, derniere: { texte: 'Délègue à un sous-agent : Convertir facture HTML en PDF', at: il(0.4) }, maj_le: il(0.4) },
    { id: '0000aaaa-0002', titre: 'Diapos de l’oral', etat: 'a_relire', fin: 'pas_fini', reste: { reste: 'la conversion en pptx' }, project_id: 'jacquard', projet: 'Jacquard', kind: 'fil', parent_thread_id: A, maj_le: il(0.5) },
  ] }) }));
  // Image de la bibliothèque : une petite image servie par la route (pour juger du cadre autour).
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mN8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64');
  await page.route('**/api/images/img-essai/fichier', r => r.fulfill({ contentType: 'image/png', body: PNG }));

  await page.goto(`${B}/#/p/jacquard/t/${A}`); await page.waitForSelector('#input'); await sleep(2500);

  // ---------- 1. Commandes PC dans le panneau ----------
  // « Terminés » (replié) contient les commandes finies : on l'ouvre, puis on lit ce qui s'affiche (titres et statuts).
  await page.evaluate(() => document.querySelectorAll('#right-body details').forEach(d => { d.open = true; })); await sleep(200);
  const panneau = await page.$eval('#right-body', b => [...b.querySelectorAll('.pd-o')].map(o => o.innerText.replace(/\s+/g, ' ')).join(' ¦ ')).catch(() => '');
  await page.$('#right').then(r => r?.screenshot({ path: join(OUT, 'bureau-panneau.png') }));
  // 01/12 soir (Q104-Q106, « c'est les fils qu'on met dans Inactifs ») : une commande PC finie n'est plus une ligne de fil.
  // Son titre lisible reste vérifié côté serveur (plus haut) ; ici : aucune ligne PC, aucun code brut, aucun statut PC.
  check('Panneau : aucune commande PC finie listée comme un fil, aucun code brut', !/Copier|Lister les figures/.test(panneau) && !/\$ErrorActionPreference|Copy-Item|Get-ChildItem|\\\\drive/.test(panneau), panneau.slice(0, 600));
  check('Panneau : ni « Fait sur le PC » ni « Commande terminée sur le PC » ni « Refusé par le PC »', !/(Fait|Refusé|Échoué) sur le PC|Fait sur le PC|Refusé par le PC|Commande terminée sur le PC/.test(panneau), panneau.slice(0, 600));
  check('Panneau : aucune ligne « r:pc » (commande PC) dans le DOM', await page.evaluate(() => !document.querySelector('#right-body [data-pd-k^="r:pc"]')));
  check('Panneau : « Pas commencé : à relancer » et « Pas fini : reste la conversion en pptx »', /Pas commencé : à relancer/.test(panneau) && /Pas fini : reste la conversion en pptx/.test(panneau), panneau.slice(0, 800));

  // ---------- 2. Plan comme Claude : carte en bas du fil (bureau) ----------
  let z = await zone();
  await page.$eval('#view .plan-fil', e => e.scrollIntoView({ block: 'center' })).catch(() => {});
  await page.screenshot({ path: join(OUT, 'bureau-plan.png') });
  check('Plan : une carte DANS le fil, en haut de la réponse (juste sous le message de l’utilisateur ; plus de bandeau en haut)', z.plan && z.enTete && z.sticky !== 'sticky' && z.sticky !== 'fixed' && !z.entete, JSON.stringify(z));
  check('Plan : 5 lignes (fait, en cours qui tourne, à faire) + « Afficher 3 de plus »', z.lignes.length === 5 && z.lignes[0] === 'pf-fait' && z.lignes[1] === 'pf-en_cours' && z.lignes[2] === 'pf-a_faire' && z.tourne === 'pf-tourne' && /Afficher 3 de plus/.test(z.plus), JSON.stringify(z));
  await page.click('#view .plan-fil .pf-plus'); await sleep(300); z = await zone();
  check('Plan : « Afficher 3 de plus » montre les 8 étapes, puis « Réduire »', z.lignes.length === 8 && /Réduire/.test(z.plus), JSON.stringify(z));
  await page.click('#view .plan-fil .pf-plus'); await sleep(300);
  // Plan TERMINÉ (01/12) : figé dans l'historique, avant le premier message de l’utilisateur écrit après sa fin ; il remonte.
  globalThis.__planFini = true;
  await page.reload(); await page.waitForSelector('#view .plan-fil', { timeout: 10000 }); await sleep(600);
  const fige = await page.evaluate(() => { const c = [...document.querySelector('#view .conv').children]; const i = c.findIndex(x => x.querySelector?.('.plan-fil') || x.matches?.('.plan-fil')); const u = c.findIndex(x => x.querySelector?.('.m-user-wrap') || x.matches?.('.m-user-wrap')); return { i, u, n: c.length, txt: document.querySelector('#view .plan-fil')?.innerText.replace(/\s+/g, ' ') }; });
  await page.screenshot({ path: join(OUT, 'bureau-plan-termine.png') });
  check('Plan terminé : une ligne « Plan terminé », figée AVANT le message écrit ensuite (il remonte avec le fil)', fige.i >= 0 && fige.i < fige.u && /Plan terminé : 8 étapes/.test(fige.txt), JSON.stringify(fige));
  globalThis.__planFini = false;
  await page.reload(); await page.waitForSelector('#view .plan-fil', { timeout: 10000 }); await sleep(600);

  // ---------- 3. Réactions cliquables (comme Claude) ----------
  const reacs = sel => page.$$eval(sel + ' .m-reac .reac', l => l.map(b => ({ t: b.innerText.replace(/\s+/g, ''), moi: b.classList.contains('moi'), btn: b.tagName === 'BUTTON' })));
  let r = await reacs('.m-user-wrap');
  check('Réaction de Jacquard : une pastille-bouton « ✅ 1 »', r.length === 1 && r[0].btn && r[0].t === '✅1' && !r[0].moi, JSON.stringify(r));
  await page.click('.m-user-wrap .m-reac .reac'); await sleep(1600); r = await reacs('.m-user-wrap');
  await page.screenshot({ path: join(OUT, 'bureau-reactions.png'), clip: await page.$eval('.m-user-wrap', e => { const b = e.getBoundingClientRect(); return { x: Math.max(0, b.x - 20), y: Math.max(0, b.y - 10), width: Math.min(b.width + 40, 1000), height: b.height + 20 }; }) });
  check('Clic sur la pastille : l’utilisateur s’y joint (« ✅ 2 », en surbrillance)', r[0]?.t === '✅2' && r[0].moi, JSON.stringify(r));
  await page.click('.m-user-wrap .m-reac .reac'); await sleep(1600); r = await reacs('.m-user-wrap');
  check('Second clic : retirée (« ✅ 1 »)', r[0]?.t === '✅1' && !r[0].moi, JSON.stringify(r));
  await page.hover('.m-bot'); await sleep(200);
  const plusVisible = await page.$eval('.m-bot .reac-plus', b => getComputedStyle(b.closest('.m-reac')).opacity === '1' && b.getBoundingClientRect().width > 0);
  check('Réponse de Jacquard : bouton ☺+ au survol', plusVisible);
  await page.click('.m-bot .reac-plus'); await sleep(300);
  await page.screenshot({ path: join(OUT, 'bureau-choix-reaction.png') });
  await page.click('#popover .reac-c[data-v="👍"]'); await sleep(900); r = await reacs('.m-bot');
  check('☺+ puis 👍 : réaction ajoutée sous la réponse (« 👍 1 », la mienne)', r.length === 1 && r[0].t === '👍1' && r[0].moi, JSON.stringify(r));

  // ---------- 4. Image sans cadre ----------
  await page.focus('.m-body a.img-fil').catch(() => {}); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); await sleep(150);
  const img = await page.$eval('.m-body a.img-fil', a => { const s = getComputedStyle(a), i = getComputedStyle(a.querySelector('img')); return { ombreLien: s.boxShadow, bordLien: s.borderBottomStyle, bordImg: i.borderTopStyle === 'none' || i.borderTopWidth === '0px', large: a.getBoundingClientRect().width <= a.querySelector('img').getBoundingClientRect().width + 2 }; });
  check('Image : aucun cadre noir et bleu autour (ni anneau sur le lien, ni bordure), lien à la taille de l’image', img.ombreLien === 'none' && img.bordLien === 'none' && img.bordImg && img.large, JSON.stringify(img));

  // ---------- 2 ter. Demande d'accord de CE fil : carte dans la conversation ----------
  const dq = await page.evaluate(async a => { const r = await fetch('/api/agent/dossier', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': 'jeton-t35' }, body: JSON.stringify({ _project: 'jacquard', _thread: a, chemin: '/tmp', raison: 'lire les médias du site (openamr)' }) }); return r.json(); }, A);
  await page.reload(); await page.waitForSelector('#view .dq-fil', { timeout: 10000 }).catch(() => {}); await sleep(500);
  const carte = await page.evaluate(() => { const c = document.querySelector('#view .dq-fil'); return c ? { txt: c.innerText.replace(/\s+/g, ' '), boutons: c.querySelectorAll('button').length } : null; });
  await page.$eval('#view .dq-fil', e => e.scrollIntoView({ block: 'center' })).catch(() => {}); await page.screenshot({ path: join(OUT, 'bureau-demande-dans-le-fil.png') });
  check('Demande d’accord de ce fil : une carte DANS la conversation, avec ses boutons', !!carte && /Jacquard te demande/.test(carte.txt) && /accès/.test(carte.txt) && !/Voir le fil/.test(carte.txt) && carte.boutons >= 1, JSON.stringify({ dq, carte }));
  await page.click('#view .dq-fil [data-dq-rep$=":non"]').catch(() => page.click('#view .dq-fil button:has-text("Refuser")')); await sleep(1500);
  check('Refuser depuis la carte du fil : la carte disparaît', !(await page.$('#view .dq-fil')));

  // ---------- 4 bis. Lignes système courtes, dépliables ----------
  const ev = await page.$$eval('#view .m-ev.ev-court, #view a.m-ev.acc', l => l.map(e => ({ h: Math.round(e.getBoundingClientRect().height), t: e.innerText.replace(/\s+/g, ' ').trim() })));
  check('Lignes système : une ligne courte chacune (« Demande Q94 fermée… », « 🔧 Leçon retenue… »)', ev.length >= 2 && ev.every(x => x.h <= 30) && ev.some(x => /Demande Q94 fermée/.test(x.t)) && ev.some(x => /Leçon retenue/.test(x.t)), JSON.stringify(ev));
  await page.click('#view .m-ev.ev-court'); await sleep(200);
  const evo = await page.$eval('#view .m-ev.ev-court', e => ({ h: Math.round(e.getBoundingClientRect().height), t: e.innerText }));
  await page.$eval('#view .m-ev.ev-court', e => e.scrollIntoView({ block: 'center' })); await page.screenshot({ path: join(OUT, 'bureau-lignes-systeme.png') });
  check('Clic : la ligne se déplie et montre tout le texte', /Quatre reprises/.test(evo.t), JSON.stringify(evo));

  // ---------- 5. Récents par date, masquer, tout effacer (Tout voir), remettre ----------
  const lignesRc = (z = '#recents') => page.$$eval(z + ' .rc-1', l => l.map(x => x.dataset.rcOuvrir.split(':')[1]));
  let lr = await lignesRc();
  const barre = await page.evaluate(() => ({ pastilles: document.querySelectorAll('#recents [data-rc-pil]').length, jours: [...document.querySelectorAll('#recents .rc-jour')].map(j => j.textContent) }));
  await page.$('#side').then(s => s?.screenshot({ path: join(OUT, 'bureau-recents.png') }));
  check('Récents (gauche) : par date, sans les onglets À toi / En cours / Échecs / Finis', barre.pastilles === 0 && barre.jours[0] === 'Aujourd’hui', JSON.stringify(barre));
  check('Récents : le fil le plus récent en haut, tous les états mêlés', lr[0] === A && fils.every(id => lr.includes(id)), JSON.stringify(lr));
  await page.hover(`#recents .rc-1[data-rc-ouvrir$="${fils[0]}"]`); await sleep(150);
  await page.$('#side').then(s => s?.screenshot({ path: join(OUT, 'bureau-recents-survol.png') }));
  await page.click(`#recents .rc-1[data-rc-ouvrir$="${fils[0]}"] [data-rc-masquer]`); await sleep(1200); lr = await lignesRc();
  check('× au survol : le fil disparaît des Récents', !lr.includes(fils[0]) && lr.includes(fils[1]), JSON.stringify(lr));
  await page.goto(`${B}/#/recents`); await page.waitForSelector('#rcp-sel [data-rc-pil]'); await sleep(800);
  await page.click('#rcp [data-rc-pil="echec"]'); await sleep(300);
  check('Tout voir › Échecs : « Tout effacer » proposé', !!(await page.$('#rcp [data-rc-effacer]')));
  await page.click('#rcp [data-rc-effacer]'); await sleep(1200); lr = await lignesRc('#rcp');
  check('« Tout effacer » : plus aucun échec listé', !fils.slice(0, 3).some(id => lr.includes(id)), JSON.stringify(lr));
  await page.click('#rcp [data-rc-pil="fini"]'); await sleep(300); lr = await lignesRc('#rcp');
  check('Tout voir › Finis : le fil « pas fini » y est (plus dans Échecs)', lr.includes(fils[3]), JSON.stringify(lr));
  await page.check('#rcp-masques'); await sleep(1200);
  await page.click('#rcp [data-rc-pil="echec"]'); await sleep(300);
  const remettre = await page.$$('#rcp [data-rc-remettre]');
  check('Tout voir › Montrer les masqués : les 3 masqués, avec « Remettre »', remettre.length === 3, remettre.length);
  await remettre[0].click(); await sleep(1200);
  const rien = (await api('/api/recents?limite=15')).j.fils.filter(f => fils.slice(0, 3).includes(f.id));
  check('Remettre : le fil revient dans les Récents (les autres restent masqués)', rien.length === 1, JSON.stringify(rien.map(f => f.titre)));
  await page.uncheck('#rcp-masques');

  // ---------- 6. Icônes du haut : masquer, ordre, toujours accessibles ----------
  await page.goto(`${B}/#/p/jacquard/t/${A}`); await page.waitForSelector('#input'); await sleep(1000);
  await page.click('[data-act="settings"]'); await page.waitForSelector('#modal .reg-menu'); await page.click('#modal .reg-menu [data-sec="general"]');
  // Menu en liste (01/12) : « Livrables » décochée (va dans « Plus »), « Messagerie » remontée avant « Fichiers ».
  await page.waitForSelector('#reg-icones [data-icone="livrables"]', { timeout: 8000 });
  await page.uncheck('#reg-icones [data-icone="livrables"] [data-icone-voir]'); await sleep(300);
  for (let i = 0; i < 4; i++) { await page.click('#reg-icones [data-icone="messagerie"] [data-icone-haut]'); await sleep(250); }
  await page.$eval('#reg-icones', e => e.scrollIntoView()); await page.screenshot({ path: join(OUT, 'reglages-icones.png') });
  await page.keyboard.press('Escape'); await sleep(300);
  const nav = await page.evaluate(() => [...document.querySelectorAll('.side-nav > [data-nav]')].filter(b => b.checkVisibility()).map(b => b.dataset.nav));
  check('« Livrables » retirée du menu ; « Messagerie » remontée avant « Fichiers »', !nav.includes('livrables') && nav.indexOf('messagerie') >= 0 && nav.indexOf('messagerie') < nav.indexOf('fichiers'), JSON.stringify(nav));
  check('Entrée « Plus » au bout du menu', !!(await page.$('.side-nav > .nav-plus')));
  await page.click('.side-nav > .nav-plus'); await sleep(300);
  await page.click('.nav-plus-pop [data-npp-aller="livrables"]'); await sleep(600);
  check('« Plus › Livrables » ouvre toujours le module', /#\/livrables/.test(page.url()), page.url());
  const ordre = (await api('/api/moi/ordre')).j;
  check('Gardé sur le serveur (tous les appareils)', (ordre.ordre?.nav_masques || []).includes('livrables'), JSON.stringify(ordre));
  await page.goto(`${B}/#/p/jacquard/t/${A}`); await page.waitForSelector('#input'); await sleep(800);
  await page.keyboard.press('Control+k'); await page.waitForSelector('#pal-q'); await page.fill('#pal-q', 'Candidatures'); await sleep(300);
  check('Palette (Ctrl+K) : « Candidatures » toujours là', /Candidatures/.test(await page.$eval('#pal-l', l => l.innerText)));
  await page.keyboard.press('Escape');

  // ---------- 7. Carte des sous-fils relancés, fil d'Ariane avec l'arbre, sous-arbre déplacé ----------
  await page.goto(`${B}/#/p/jacquard/t/${A}`); await page.waitForSelector('#input'); await sleep(1500);
  const relance = await page.evaluate(() => [...document.querySelectorAll('#view .m-bot')].filter(b => /renvoyé les corrections/.test(b.innerText)).map(b => b.querySelector('.fl-bloc')?.innerText.replace(/\s+/g, ' ') || null));
  check('Message qui relance un sous-fil (lien dans le texte) : sa carte de sous-fils, à sa place', relance.length === 1 && /Diapos de l’oral/.test(relance[0] || ''), JSON.stringify(relance));
  const Bf = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id, Cf = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await api(`/api/threads/${Bf}`, 'PATCH', { title: 'Oral anglais v6 : pptx (designer)' }); await api(`/api/threads/${Cf}`, 'PATCH', { title: 'Relecture des diapos' });
  { const d2 = new DatabaseSync(base); d2.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(A, Bf); d2.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(Bf, Cf); globalThis.msg2(d2, Cf); d2.close(); }
  await page.goto(`${B}/#/p/jacquard/t/${Cf}`); await page.reload(); await page.waitForSelector('#input'); await sleep(1500);
  const ariane = await page.$eval('#crumbs', c => [...c.querySelectorAll('button')].filter(b => b.checkVisibility()).map(b => b.innerText.trim()));
  await page.screenshot({ path: join(OUT, 'bureau-fil-ariane.png'), clip: { x: 0, y: 0, width: 1500, height: 60 } });
  check('Fil d’Ariane : Jacquard / … / parent direct / fil courant (l’arbre des fils est respecté)', ariane[0] === 'Jacquard' && ariane.includes('…') && ariane.includes('Oral anglais v6 : pptx (designer)') && ariane.at(-1) === 'Relecture des diapos' && (ariane.includes('…') || ariane.includes('Oral anglais : présentation')), JSON.stringify(ariane));
  const proj = (await api('/api/projects', 'POST', { name: 'Cours ROB4', but: 'essai', parent_id: 'jacquard' })).j;
  const pid = proj.id || proj.project?.id;
  const r7 = await api(`/api/threads/${Bf}`, 'PATCH', { project_id: pid });
  const c7 = (await api(`/api/threads/${Cf}?vu=0`)).j.thread;
  check('Déplacer un fil : son sous-fil le suit (même projet, toujours son enfant)', r7.status === 200 && c7?.project_id === pid && c7?.parent_thread_id === Bf, JSON.stringify({ s: r7.status, pid, c7: c7 && { p: c7.project_id, par: c7.parent_thread_id } }));
  await page.setViewportSize({ width: 390, height: 800 }); await page.goto(`${B}/#/p/${pid}/t/${Cf}`); await page.reload(); await page.waitForSelector('#input'); await sleep(1500);
  const arT = await page.$eval('#crumbs', c => [...c.querySelectorAll('button')].filter(b => b.checkVisibility()).map(b => b.innerText.trim()));
  await page.screenshot({ path: join(OUT, 'telephone-fil-ariane.png'), clip: { x: 0, y: 0, width: 390, height: 110 } });
  check('Téléphone : « ‹ parent » + fil courant', arT.length === 2 && /^‹ Oral anglais v6/.test(arT[0]) && arT[1] === 'Relecture des diapos', JSON.stringify(arT));
  await page.setViewportSize({ width: 1500, height: 950 });

  // ---------- 2 bis. Téléphone ----------
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`${B}/#/p/jacquard/t/${A}`); await page.reload(); await page.waitForSelector('#input'); await sleep(2000);
  await page.$eval('#view .plan-fil', e => e.scrollIntoView({ block: 'end' })).catch(() => {}); await sleep(200);
  z = await zone();
  await page.screenshot({ path: join(OUT, 'telephone-plan.png') });
  check('Téléphone : carte du plan dans le fil, dans l’écran, sans défilement horizontal', z.plan && z.plan.left >= 0 && z.plan.right <= 390 && z.defil && z.lignes.length === 5, JSON.stringify(z));
  const tel = await page.$$eval('.m-reac .reac', l => l.map(b => { const r = b.getBoundingClientRect(); return { h: Math.round(r.height), dedans: r.right <= innerWidth }; }));
  await page.$('.m-bot').then(e => e?.scrollIntoViewIfNeeded()); await page.screenshot({ path: join(OUT, 'telephone-reactions.png') });
  check('Téléphone : pastilles de réaction assez grandes pour le doigt, dans l’écran', tel.length >= 2 && tel.every(x => x.h >= 30 && x.dedans), JSON.stringify(tel));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (er) { check('Déroulé sans exception', false, er.stack + ' | ' + log.slice(-300)); try { await page?.screenshot({ path: join(OUT, 'zz-erreur.png') }); } catch {} }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  writeFileSync(join(OUT, 'resultats-t35-plan-titres.json'), JSON.stringify({ suite: 'plan-titres', at: new Date().toISOString(), ok, total: res.length, res }, null, 1));
  console.log(`\n[plan-titres-ui] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
