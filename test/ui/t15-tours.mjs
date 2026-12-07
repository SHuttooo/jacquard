// Suite 15 : lot 4 « interface à la Cursor / Claude Code » (29/11/2026). Copie isolée de Jacquard, faux modèle, Chromium.
//   - diff par fichier modifié pendant une réponse, commentaire sur une ligne → « Envoyer à l'agent » ;
//   - point de restauration sur un message de l’utilisateur (conversation + fichiers), texte remis dans la saisie ;
//   - mode Question (lecture seule : aucune écriture), mode Plan (étapes commentables, Continuer) ;
//   - question à côté (/side) dans un panneau, sans toucher au fil ; panneau des sous-fils dans « En dessous ».
// Usage : node test/ui/t15-tours.mjs [dossier du code] ; CAPTURES=<dossier> pour enregistrer des captures.
import { chromium } from 'playwright';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const MOCK = 7991, PORT = 7992, B = `http://127.0.0.1:${PORT}`;
const CAPT = process.env.CAPTURES || null;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 300) : ''}`); };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

// Faux modèle : « OUTIL:<nom>:<json> » appelle un outil local ; « DEMANDE_PLAN » répond un plan numéroté ; sinon « pong ».
const vus = [];
const PLAN = 'Voici ce que je propose :\n\n1. Lire `notes/a.txt` pour voir son contenu.\n2. Remplacer la ligne 2 par « DEUX ».\n3. Vérifier le résultat en relisant le fichier.\n\nRisques : aucun.';
const mockSrv = http.createServer(async (req, rs) => {
  let body = ''; for await (const c of req) body += c;
  if (req.url.endsWith('/models')) { rs.writeHead(200, { 'content-type': 'application/json' }); return rs.end(JSON.stringify({ data: [{ id: 'faux-modele' }] })); }
  const j = JSON.parse(body || '{}');
  const users = (j.messages || []).filter(m => m.role === 'user');
  const dernier = String(users.at(-1)?.content || '');
  vus.push({ dernier, outils: (j.tools || []).map(t => t.function?.name) });
  const dejaOutil = (j.messages || []).at(-1)?.role === 'tool';
  let texte = 'pong';
  const mo = dernier.match(/OUTIL:(\w+):(\{.*\})/);
  if (mo && !dejaOutil && j.tools) {
    rs.writeHead(200, { 'content-type': 'application/json' });
    return rs.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'call_' + vus.length, type: 'function', function: { name: mo[1], arguments: mo[2] } }] } }], usage: { prompt_tokens: 100, completion_tokens: 5 } }));
  }
  if (dejaOutil) texte = 'résultat outil : ' + String((j.messages || []).at(-1).content).slice(0, 200);
  else if (/DEMANDE_PLAN/.test(dernier)) texte = PLAN;
  if (j.stream) {
    rs.writeHead(200, { 'content-type': 'text/event-stream' });
    rs.write(`data: ${JSON.stringify({ choices: [{ delta: { content: texte } }] })}\n\n`);
    rs.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 2 } })}\n\ndata: [DONE]\n\n`);
    return rs.end();
  }
  rs.writeHead(200, { 'content-type': 'application/json' });
  rs.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: texte } }], usage: { prompt_tokens: 100, completion_tokens: 2 } }));
});
await new Promise(ok => mockSrv.listen(MOCK, '127.0.0.1', ok));

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-tours-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: { dossier_central: null, archive_nas: null, profil: [] }, fin: { bilan_explicite: false } /* banc de l’interface : pas de tour de bilan automatique (lot 1) entre les gestes */, fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const env = { ...process.env, JACQUARD_TEST_DIR: join(run, 'data'), JACQUARD_PORT: String(PORT) }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 150; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }
// Fichier écrit par l'agent (dossier du projet de test, où qu'il soit sous le dossier temporaire).
function trouver(nom, dir = run) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'app') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) { const r = trouver(nom, p); if (r) return r; }
    else if (p.replace(/\\/g, '/').endsWith(nom)) return p;
  }
  return null;
}

let br, page;
const erreurs = [];
try {
  await demarrer();
  br = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', deviceScaleFactor: CAPT ? 2 : 1 });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  const api = (p, method = 'GET', body) => page.evaluate(async ([p, method, body]) => { const r = await fetch(p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [p, method, body]);
  const A = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await api(`/api/threads/${A}`, 'PATCH', { title: 'Essai lot 4' });
  await page.goto(`${B}/#/p/jacquard/t/${A}`); await page.waitForSelector('#input'); await sleep(800);
  const nBot = () => page.$$eval('#view .m-bot', l => l.length);
  const envoyer = async (t, attendreBots) => { const n = await nBot(); await page.fill('#input', t); await page.press('#input', 'Enter'); for (let i = 0; i < 60; i++) { await sleep(250); if (await nBot() >= n + (attendreBots ?? 1)) break; } await sleep(700); };
  const messages = async (tid = A) => (await api(`/api/threads/${tid}`)).j.messages || [];
  // Fin de tour fiable (lot 1) : après un tour qui écrit, Jacquard peut demander un bilan (court tour sans outils) ; on attend
  // que le fil soit libre avant d'envoyer la suite, sinon le message part dans la file d'attente.
  // (le bilan part ~1,5 s après la fin du tour : le fil doit rester libre 3 s d'affilée)
  const libre = async (tid = A) => { let k = 0; for (let i = 0; i < 120 && k < 6; i++) { k = (await api(`/api/threads/${tid}`)).j.occupe ? 0 : k + 1; await sleep(500); } };

  // ---------- Diff par fichier ----------
  await envoyer('OUTIL:ecrire_fichier:{"chemin":"notes/a.txt","contenu":"un\\ndeux\\ntrois\\n"}');
  await envoyer('OUTIL:ecrire_fichier:{"chemin":"notes/a.txt","contenu":"un\\nDEUX\\ntrois\\nquatre\\n"}');
  const fa = trouver('notes/a.txt');
  check('L’agent a bien écrit notes/a.txt (deux tours)', fa && readFileSync(fa, 'utf8') === 'un\nDEUX\ntrois\nquatre\n', fa ? readFileSync(fa, 'utf8') : 'introuvable');
  for (let i = 0; i < 20 && (await page.$$('#view .l4-modifs')).length < 2; i++) await sleep(250);
  const boutons = await page.$$eval('#view .l4-modifs', l => l.map(b => b.textContent));
  check('« 1 fichier modifié » sous chacune des deux réponses', boutons.length === 2 && boutons.every(t => /1 fichier modifié/.test(t)), boutons.join(' | '));
  await page.locator('#view .l4-modifs').nth(1).click();
  await page.waitForSelector('.l4-diff .l4-f', { timeout: 8000 });
  const d2 = await page.evaluate(() => ({ nom: document.querySelector('.l4-f-nom')?.textContent, pm: document.querySelector('.l4-pm')?.textContent.trim(), aj: [...document.querySelectorAll('tr.l4-l.aj .l4-code')].map(x => x.textContent), re: [...document.querySelectorAll('tr.l4-l.re .l4-code')].map(x => x.textContent) }));
  check('Diff du 2e tour : notes/a.txt, +2 −1', d2.nom === 'notes/a.txt' && d2.pm === '+2 −1', JSON.stringify(d2));
  check('Diff du 2e tour : « deux » retiré, « DEUX » et « quatre » ajoutés', d2.re.join() === 'deux' && d2.aj.join() === 'DEUX,quatre', JSON.stringify(d2));
  // Commentaire sur la ligne « DEUX », puis envoi à l'agent.
  await page.locator('tr.l4-l.aj', { hasText: 'DEUX' }).click();
  await page.fill('tr.l4-cbox textarea', 'Mets plutôt « deux » en minuscules.');
  if (CAPT) await page.screenshot({ path: join(CAPT, 'l4-diff-commentaire.png') });
  await page.click('tr.l4-cbox [data-a="ok"]');
  const btn = await page.textContent('#l4-envoyer-comms');
  check('Commentaire ajouté : « Envoyer à l’agent (1) »', /\(1\)/.test(btn), btn);
  await libre();
  const avantComm = (await messages()).length;
  await page.click('#l4-envoyer-comms');
  for (let i = 0; i < 40 && (await messages()).length <= avantComm + 1; i++) await sleep(250);
  const mc = (await messages()).filter(m => m.author === 'proprio').at(-1)?.content || '';
  check('Message envoyé à l’agent : fichier, ligne, extrait et commentaire', /notes\/a\.txt, ligne 2/.test(mc) && /DEUX/.test(mc) && /minuscules/.test(mc), mc.slice(0, 200));
  await sleep(800);
  // Diff du 1er tour : fichier créé, « après » = état juste après ce tour (pas l'état actuel).
  await page.locator('#view .l4-modifs').first().click();
  await page.waitForSelector('.l4-diff .l4-f', { timeout: 8000 });
  const d1 = await page.evaluate(() => ({ tag: document.querySelector('.l4-f .tag')?.textContent, pm: document.querySelector('.l4-pm')?.textContent.trim(), aj: [...document.querySelectorAll('tr.l4-l.aj .l4-code')].map(x => x.textContent) }));
  check('Diff du 1er tour : fichier nouveau, +3 (un, deux, trois : l’état juste après CE tour)', d1.tag === 'nouveau' && d1.pm === '+3 −0' && d1.aj.join() === 'un,deux,trois', JSON.stringify(d1));
  await page.keyboard.press('Escape'); await sleep(300);
  check('Échap ferme la fenêtre des changements', await page.$eval('#modal', m => m.hidden));

  // ---------- Point de restauration ----------
  const u2 = (await messages()).filter(m => m.author === 'proprio')[1];
  await page.hover(`#view .m-user-wrap[data-mid="${u2.id}"]`);
  await page.click(`#view .m-user-wrap[data-mid="${u2.id}"] .l4-rest`);
  await page.waitForSelector('#modal .l4-boite #l4-rf', { timeout: 5000 });
  const txtR = await page.textContent('#modal .l4-boite');
  check('Restauration : la fenêtre annonce les messages archivés et le fichier remis', /archivés/.test(txtR) && /notes\/a\.txt/.test(txtR), txtR.slice(0, 200));
  if (CAPT) await page.screenshot({ path: join(CAPT, 'l4-restauration.png') });
  await page.click('#modal .l4-boite button.primary');
  await sleep(1500);
  check('Fichier remis comme avant le 2e message', readFileSync(fa, 'utf8') === 'un\ndeux\ntrois\n', readFileSync(fa, 'utf8'));
  const visibles = (await messages()).filter(m => m.role !== 'evenement' && !m.masque);
  check('Conversation revenue avant le 2e message (2 messages visibles)', visibles.length === 2, visibles.map(m => m.content.slice(0, 30)).join(' | '));
  check('Le texte du 2e message revient dans la zone de saisie', (await page.$eval('#input', i => i.value)).startsWith('OUTIL:ecrire_fichier'), await page.$eval('#input', i => i.value));
  const retour = (await api(`/api/threads/${A}`)).j.messages.find(m => m.role === 'evenement' && /Retour au message/.test(m.content));
  check('Événement « retour arrière » visible et annulable dans le fil', !!retour && !!(await page.$('#view [data-rewind-annuler]')), retour?.content);
  await page.fill('#input', '');

  // ---------- Mode Question (lecture seule) ----------
  await page.click('#mode [data-mode="question"]');
  check('Mode Question : texte d’aide de la saisie', /sans rien modifier/.test(await page.getAttribute('#input', 'placeholder')));
  vus.length = 0;
  await envoyer('OUTIL:ecrire_fichier:{"chemin":"notes/q.txt","contenu":"interdit"}');
  check('Mode Question : aucun fichier écrit', !trouver('notes/q.txt'));
  check('Mode Question : l’outil d’écriture n’est pas proposé au modèle', vus.length && vus.every(v => !v.outils.includes('ecrire_fichier')), JSON.stringify(vus.map(v => v.outils)));
  check('Mode Question : consigne de lecture seule transmise', vus.some(v => /MODE QUESTION/.test(v.dernier)));
  const uq = (await messages()).filter(m => m.author === 'proprio').at(-1);
  check('Mode Question : message marqué (mode_tour) et repère affiché', JSON.parse(uq.meta || '{}').mode_tour === 'question' && /Question · lecture seule/.test(await page.textContent(`#view .m-user-wrap[data-mid="${uq.id}"]`)));
  const thr = (await api(`/api/threads/${A}`)).j.thread;
  check('Mode Question : le réglage du fil n’a pas changé (classique)', (thr.permissions || 'classique') === 'classique', thr.permissions);

  // ---------- Mode Plan commentable ----------
  await page.click('#mode [data-mode="plan"]');
  await envoyer('DEMANDE_PLAN : passer la ligne 2 en majuscules');
  await page.waitForSelector('#view .l4-plan', { timeout: 8000 });
  const nEt = await page.$$eval('#view .l4-plan .l4-etape', l => l.length);
  check('Plan affiché en 3 étapes commentables', nEt === 3, nEt);
  await page.locator('#view .l4-plan .l4-etape').nth(1).locator('[data-l4-commenter]').click();
  await page.waitForSelector('#modal .l4-boite textarea');
  await page.fill('#modal .l4-boite textarea', 'Garde aussi une copie de l’ancienne ligne.');
  await page.click('#modal .l4-boite button.primary');
  await sleep(400);
  check('Étape 2 commentée (repère + texte)', await page.$eval('#view .l4-plan .l4-etape:nth-child(2)', e => e.classList.contains('commentee') && /copie/.test(e.textContent)));
  if (CAPT) { await page.locator('#view .l4-plan').scrollIntoViewIfNeeded(); await page.screenshot({ path: join(CAPT, 'l4-plan.png') }); }
  vus.length = 0;
  await page.click('#view [data-l4-plan-continuer]');
  await sleep(1500);
  const uc = (await messages()).filter(m => m.author === 'proprio').at(-1);
  check('Continuer : message « Plan validé » avec le commentaire de l’étape 2', /Plan validé/.test(uc.content) && /Étape 2/.test(uc.content) && /copie/.test(uc.content), uc.content.slice(0, 200));
  check('Continuer : le tour suivant n’est plus en lecture seule', !JSON.parse(uc.meta || '{}').mode_tour && vus.some(v => v.outils.includes('ecrire_fichier')), JSON.stringify(vus.map(v => v.outils)));
  check('Continuer : la saisie repasse en mode Message', await page.$eval('#mode [data-mode="msg"]', b => b.classList.contains('on')));
  check('Le plan déjà validé n’a plus de bouton Continuer', !(await page.$('#view [data-l4-plan-continuer]')));

  // ---------- Question à côté (/side) ----------
  await sleep(500);
  const avantCote = (await messages()).length;
  await page.fill('#input', '/side Combien de lignes fait notes/a.txt ?'); await page.press('#input', 'Enter');
  await page.waitForSelector('#l4-cote.ouvert', { timeout: 5000 });
  for (let i = 0; i < 40 && !(await page.$('#l4-cote .l4-cr .m-body')); i++) await sleep(250);
  const rep = await page.textContent('#l4-cote .l4-cote-b').catch(() => '');
  // (Le contexte transmis contient « OUTIL:ecrire_fichier » des messages précédents : le faux modèle tente d'écrire,
  // et la lecture seule le refuse. Les deux réponses possibles valent preuve.)
  check('/side : panneau « À côté » ouvert avec la question et la réponse', /Combien de lignes/.test(rep) && /pong|niveau Lecture : écriture interdite|outil inconnu : ecrire_fichier/.test(rep), rep.slice(0, 200));
  if (CAPT) await page.screenshot({ path: join(CAPT, 'l4-a-cote.png') });
  check('/side : le fil principal n’a reçu aucun message', (await messages()).length === avantCote, `${avantCote} → ${(await messages()).length}`);
  const cote = (await api(`/api/tours/cote?fil=${A}`)).j.fils || [];
  const mCote = cote[0] ? await messages(cote[0].id) : [];
  check('/side : fil à côté en lecture seule, avec le contexte du fil', cote.length === 1 && JSON.parse(mCote[0]?.meta || '{}').mode_tour === 'question' && /Derniers échanges/.test(mCote[0]?.content || ''), JSON.stringify(cote));
  check('/side : le fil à côté n’apparaît pas dans la barre des fils', !(await page.$(`#threads [data-thread="${cote[0]?.id}"]`)));
  await page.click('#l4-cote [data-l4-cote-inserer]');
  check('« Citer dans le fil » met la réponse en citation dans la saisie', (await page.$eval('#input', i => i.value)).startsWith('> '), await page.$eval('#input', i => i.value));
  await page.fill('#input', '');
  await page.click('#l4-cote [data-l4-cote-fermer]'); await sleep(300);
  check('Panneau « À côté » refermé', !(await page.$('#l4-cote.ouvert')));

  // ---------- Sous-fils de ce fil (onglet « En dessous ») ----------
  // L'instantané d'orchestration est simulé : deux fils lancés par ce fil, dont un au travail.
  const maintenant = new Date().toISOString();
  await page.route('**/api/orchestration*', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ at: maintenant, limites: { simultanes_max: 4, profondeur_max: 3 }, global: { agents: 1, agents_max: 4, file: 0 }, compteurs: {}, noeuds: [
    { id: 'sf-1', titre: 'Écrire les tests du parseur', project_id: 'jacquard', projet: 'Jacquard', kind: 'fil', parent_thread_id: A, etat: 'en_cours', provider: 'claude', model: 'sonnet', derniere: { texte: 'Lit tests/parseur.test.mjs', at: maintenant }, maj_le: maintenant },
    { id: 'sf-2', titre: 'Relire la doc', project_id: 'jacquard', projet: 'Jacquard', kind: 'fil', parent_thread_id: A, etat: 'fini', provider: 'lmstudio', model: 'faux-modele', maj_le: maintenant },
    { id: 'sf-3', titre: 'Sous-fil du sous-fil', project_id: 'jacquard', projet: 'Jacquard', kind: 'fil', parent_thread_id: 'sf-1', etat: 'file', provider: null, model: null, maj_le: maintenant },
  ] }) }));
  await page.reload(); await page.waitForSelector('#input'); await sleep(1200);
  await page.evaluate(() => { document.body.classList.add('right-open'); document.querySelector('[data-rt="dessous"]')?.click(); });
  await sleep(600);
  const sf = await page.$$eval('#right-body .pd-l[data-pd-k^="f:"]', l => l.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  check('Sous-fils : les 3 fils lancés depuis ce fil (petit-enfant compris)', sf.length === 3, sf.join(' | '));
  check('Sous-fils : modèle, état et dernière activité dans le détail de la ligne', /sonnet/.test(sf[0] || '') && /travaille/.test(sf[0] || '') && /Lit tests\/parseur/.test(sf[0] || ''), sf[0]);
  if (CAPT) await page.screenshot({ path: join(CAPT, 'l4-sous-fils.png') });
  check('Sous-fils : chaque ligne ouvre son fil', await page.$eval('#right-body .pd-l[data-pd-k="f:sf-1"] .pd-o', b => b.matches('[data-thread-go="jacquard:sf-1"]')));

  // ---------- Passer à un fil propre (/handoff) ----------
  await page.fill('#input', '/handoff Finir la ligne 2'); await page.press('#input', 'Enter');
  for (let i = 0; i < 30 && page.url().includes(A); i++) await sleep(200);
  await sleep(1000);
  const val = await page.$eval('#input', i => i.value);
  check('/handoff : nouveau fil ouvert, brouillon de reprise à relire dans la saisie', !page.url().includes(A) && /^Finir la ligne 2/.test(val) && val.includes(A) && /Derniers échanges/.test(val), page.url() + ' | ' + val.slice(0, 160));
  check('/handoff : rien n’est envoyé tout seul', !(await page.$('#view .m-user')));

  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Déroulé sans exception', false, 'erreurs JS : ' + erreurs.join(' | ') + ' | ' + String(e.message).split('\n')[0] + ' | ' + log.slice(-400)); }
finally {
  await br?.close().catch(() => {}); await arreter(); mockSrv.close();
  const ok = res.filter(r => r.ok).length;
  console.log(`\n[tours] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
