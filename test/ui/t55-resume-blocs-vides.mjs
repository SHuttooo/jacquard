// Suite 55 : le fil reste lisible.
//  1. « Contexte résumé ici » : replié par défaut (une ligne), déplié au clic dans un cadre borné ; replié de nouveau
//     au rechargement, même s'il avait été déplié avant (l'ancien état retenu ne le rouvre plus).
//  2. Jamais de bloc de code vide : code vide ou d'espaces invisibles dans la réponse, étapes dont la sortie est vide
//     (« [] », « {"demandes":[]} », contenu texte vide), raisonnement fait d'espaces. Les vrais blocs restent.
// Usage : node test/ui/t55-resume-blocs-vides.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const portLibre = () => new Promise((ok, ko) => { const s = createServer(); s.once('error', ko); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const PORT = await portLibre(), B = `http://127.0.0.1:${PORT}`;
const LOGIN = { identifiant: 'camille', nom: 'Camille (fictif)', phrase: 'phrase de test longue' };

let ok = 0, ko = 0;
const check = (nom, cond, detail = '') => {
  if (cond) { ok++; console.log('OK   ', nom); } else { ko++; console.log('ÉCHEC', nom, detail ? '— ' + String(detail).slice(0, 400) : ''); }
  return !!cond;
};
const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t55-'));
const DATA = join(run, 'data'); mkdirSync(DATA, { recursive: true });
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: 'jeton-de-test-t55', JACQUARD_ATTENTE_AUTO: '0' };
delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '', br;
const erreurs = [];
async function demarrer() {
  proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(SRC, 'server', 'index.mjs')], { env, cwd: SRC, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d);
  for (let i = 0; i < 300; i++) {
    if (proc.exitCode !== null) throw new Error(log.slice(-1500));
    try { await fetch(B + '/api/login/etat'); if (proc.exitCode === null) return; } catch { await sleep(200); }
  }
  throw new Error(log.slice(-1500));
}

try {
  await demarrer();
  br = await chromium.launch({ ...(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {}) });
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  const api = (chemin, method = 'GET', body) => page.evaluate(async ([c, m, b]) => {
    const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, j: await r.json().catch(() => ({})) };
  }, [chemin, method, body]);

  await page.goto(B + '/offline.html');
  // Identité AVANT toute écriture : notre processus vit, il a créé sa propre instance et la base qui répond est vierge ;
  // un autre serveur resté sur ce port ne passe pas.
  const etat0 = (await api('/api/login/etat')).j;
  if (proc.exitCode !== null || /EADDRINUSE/.test(log) || !existsSync(join(DATA, 'instance.json')) || etat0?.comptes !== 0 || etat0?.connecte) throw new Error(`serveur inattendu sur ${B} : ${JSON.stringify(etat0)}`);
  await api('/api/login', 'POST', LOGIN);
  const inst = (await api('/api/instance')).j, attendu = JSON.parse(readFileSync(join(DATA, 'instance.json'), 'utf8'));
  if (!inst?.id || inst.id !== attendu.id || proc.exitCode !== null) throw new Error(`serveur inattendu sur ${B} : ${JSON.stringify(inst)} ≠ ${attendu.id}`);
  const F = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  check('Fil de test créé', !!F);
  const { DatabaseSync } = await import('node:sqlite');
  const base = new DatabaseSync(join(DATA, 'jacquard.db')); base.exec('PRAGMA busy_timeout = 5000');
  const NL = String.fromCharCode(10), F3 = '`'.repeat(3);
  let idEv = 0;
  const ins = (role, content, meta, thinking = null) => { base.exec('BEGIN IMMEDIATE'); const r = base.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, thinking, meta, created_at) VALUES (?1, ?2, ?3, 'jacquard', ?4, ?5, ?6, ?7)`).run(`t55-${Math.random()}`, F, role, content, thinking, meta ? JSON.stringify(meta) : null, new Date().toISOString()); base.exec('COMMIT'); return Number(r.lastInsertRowid); };
  ins('user', 'Bonjour');
  ins('assistant', 'Réponse avant le résumé.');
  const resume = Array.from({ length: 80 }, (_, i) => `Ligne ${i} du résumé du contexte.`).join(NL);
  idEv = ins('evenement', 'Contexte résumé ici', { compaction: { id: 1, declencheur: 'auto', de: 1, a: 2, tokens_avant: 150000, tokens_apres: 30000, modele: 'faux', resume } });
  // Réponse avec des blocs vides partout : code vide, code d'espaces invisibles, étapes à sortie vide, raisonnement vide.
  ins('assistant', ['Voici :', F3, '', F3, 'puis', F3 + 'text', '\u200b \u00a0', F3, 'et un vrai bloc :', F3 + 'json', '{"cle": 1}', F3].join(NL), {
    tools: [
      { id: 'v1', name: 'mcp__jacquard__voir_attente', phrase: 'Relit « En attente de toi »', input: {}, result: '[]' },
      { id: 'v2', name: 'mcp__jacquard__voir_attente', phrase: 'Relit 2', input: { portee: '' }, result: '{"demandes":[],"taches":[]}' },
      { id: 'v3', name: 'mcp__jacquard__lire_fil', phrase: 'Relit 3', input: {}, result: '[{"type":"text","text":""}]' },
      { id: 'v4', name: 'Read', phrase: 'Lit un fichier', input: { file_path: 'a.txt' }, result: 'contenu réel' },
    ] }, ' \n ');
  base.close();

  await page.goto(`${B}/#/p/jacquard/t/${F}`); await page.reload();
  await page.waitForSelector(`details.m-ev[data-kp="e${idEv}"]`, { timeout: 20000 }); await sleep(800);
  const etatEv = () => page.evaluate(id => { const d = document.querySelector(`details.m-ev[data-kp="e${id}"]`); return { open: d?.open, h: Math.round(d?.getBoundingClientRect().height || 0), corps: Math.round(d?.querySelector('.m-ev-b')?.getBoundingClientRect().height || 0) }; }, idEv);
  let e1 = await etatEv();
  check('Résumé du contexte : replié à l’ouverture du fil (une ligne)', e1.open === false && e1.h > 0 && e1.h < 40, JSON.stringify(e1));
  await page.click(`details.m-ev[data-kp="e${idEv}"] > summary`); await sleep(300);
  e1 = await etatEv();
  check('Résumé du contexte : se déplie au clic, dans un cadre borné (pas tout le fil)', e1.open === true && e1.corps > 50 && e1.corps <= 440, JSON.stringify(e1));
  // Un ancien état « déplié » retenu (avant ce correctif) ne le rouvre pas ; un rechargement le replie.
  await page.evaluate(id => localStorage.setItem('ouverts', JSON.stringify(['e' + id])), idEv);
  await page.reload();
  await page.waitForSelector(`details.m-ev[data-kp="e${idEv}"]`, { timeout: 20000 }); await sleep(800);
  e1 = await etatEv();
  check('Résumé du contexte : replié après rechargement, même déplié avant', e1.open === false && e1.h < 40, JSON.stringify(e1));

  const blocs = await page.evaluate(() => ({
    pres: [...document.querySelectorAll('#view pre')].map(p => p.textContent),
    etapes: [...document.querySelectorAll('#view details.step')].map(s => ({ t: s.querySelector('summary')?.textContent.trim(), pre: s.querySelector('pre')?.textContent ?? null })),
    raisonnement: document.querySelectorAll('#view details.think').length,
  }));
  const vide = t => !String(t).replace(/[\u200b-\u200d\u2060\ufeff]/g, '').trim();
  check('Aucun bloc de code vide dans le fil', blocs.pres.length > 0 && !blocs.pres.some(vide), JSON.stringify(blocs.pres));
  check('Étapes à sortie vide (« [] », « {"demandes":[]} », contenu texte vide) : aucun bloc', ['Relit « En attente de toi »', 'Relit 2', 'Relit 3'].every(t => blocs.etapes.find(x => x.t === t)?.pre === null), JSON.stringify(blocs.etapes));
  check('Étape avec une vraie sortie : son bloc reste', /contenu réel/.test(blocs.etapes.find(x => x.t === 'Lit un fichier')?.pre || ''), JSON.stringify(blocs.etapes));
  check('Vrai bloc de code de la réponse gardé', blocs.pres.some(p => /"cle": 1/.test(p)), JSON.stringify(blocs.pres));
  check('Raisonnement fait seulement d’espaces : pas affiché', blocs.raisonnement === 0, String(blocs.raisonnement));
  check('Aucune erreur JavaScript', erreurs.length === 0, erreurs.join(' | '));
} catch (e) {
  ko++; console.log('ÉCHEC exception', e.stack, log.slice(-800));
} finally {
  try { await br?.close(); } catch {}
  try { proc?.kill('SIGTERM'); } catch {}
  await sleep(300);
  try { rmSync(run, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
