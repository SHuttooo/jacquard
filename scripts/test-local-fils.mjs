// Test #81 : le modèle local (Qwen, LM Studio) est réservé aux fils. Jamais pour la conversation principale ni un Pilote
// (fil « coordinateur ») : choix refusé par le serveur, chaîne Auto et secours sans local, onglet Local masqué dans le
// sélecteur ; dans un fil : permis, avec le profil allégé ; projet sensible : local toujours permis.
// Partie 1 : fonctions pures (server/local-fils.mjs). Partie 2 : instance isolée (faux LM Studio, aucun vrai modèle).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { localInterdit, selEstLocal, refusChoixLocal, filtrerLocaux, profilAllege } from '../server/local-fils.mjs';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const t = (n, c, i = '') => { if (c) { ok++; console.log('  ok ', n); } else { ko++; console.log('  KO ', n, i); } };

// ---------- 1. Fonctions pures ----------
const principal = { id: 'p', kind: 'coordinateur' }, fil = { id: 'f', kind: 'chat' };
const normal = { id: 'jacquard', sensible: 0 }, sensible = { id: 's', sensible: 1 };
t('principal (coordinateur) : local interdit', localInterdit({ thread: principal, project: normal }) === true);
t('rôle coordination : local interdit', localInterdit({ thread: fil, project: normal, role: 'coordination' }) === true);
t('fil : local permis', localInterdit({ thread: fil, project: normal }) === false);
t('tâche confiée au coordinateur : local permis (c\'est un travail de fil)', localInterdit({ thread: principal, project: normal, task_id: 3 }) === false);
t('projet sensible : local toujours permis (seuls les locaux y ont droit)', localInterdit({ thread: principal, project: sensible, role: 'coordination' }) === false);
const byId = { lmstudio: { id: 'lmstudio', local: true }, claude: { id: 'claude', local: false } };
t('selEstLocal : lmstudio:qwen, local:auto, ollama', selEstLocal('lmstudio:qwen/qwen3.8-27b') && selEstLocal('local:auto') && selEstLocal('ollama:x'));
t('selEstLocal : fournisseur local déclaré (byId)', selEstLocal('monlocal:m', { monlocal: { local: true } }) === true);
t('selEstLocal : claude, auto → non', !selEstLocal('claude:opus', byId) && !selEstLocal('auto', byId));
t('refus du choix local pour le principal, message clair', /réservé aux fils/.test(refusChoixLocal({ thread: principal, project: normal, sel: 'lmstudio:qwen', byId }) || ''));
t('pas de refus pour un fil', refusChoixLocal({ thread: fil, project: normal, sel: 'lmstudio:qwen', byId }) === null);
t('pas de refus de Claude pour le principal', refusChoixLocal({ thread: principal, project: normal, sel: 'claude:opus', byId }) === null);
const chaine = [{ provider: { id: 'claude', type: 'claude-cli' }, model: 'opus' }, { provider: { id: 'lmstudio', type: 'openai-local', local: true }, model: 'q' }];
const f1 = filtrerLocaux(chaine, { thread: principal, project: normal });
t('chaîne du principal : local retiré', f1.chain.length === 1 && f1.chain[0].provider.id === 'claude' && f1.retires.length === 1);
t('chaîne d\'un fil : inchangée', filtrerLocaux(chaine, { thread: fil, project: normal }).chain.length === 2);
t('profil allégé du local : sans consigne de bilan ni consommation', profilAllege({ type: 'openai-local' }).actif && !profilAllege({ type: 'openai-local' }).consigneBilan && !profilAllege({ type: 'openai-local' }).consommation);
t('profil complet si « prompt: complet »', profilAllege({ type: 'openai-local', prompt: 'complet' }).actif === false);
t('Claude : rien retiré', profilAllege({ type: 'claude-cli' }).consigneBilan === true);

// ---------- 2. Sélecteur web : onglet Local masqué pour un fil coordinateur ----------
const app = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
t('web : onglet Local conditionné au fil (sansLocal)', /const sansLocal = S\.thread\?\.kind === 'coordinateur' && !S\.proj\?\.project\?\.sensible;/.test(app) && /\['local', 'Local', S\.providers\.some\(p => p\.local\) && !sansLocal\]/.test(app));
t('web : onglet actif Local ramené à Auto', /if \(sansLocal && actif === 'local'\) actif = 'auto';/.test(app));

// ---------- 3. Instance isolée : faux LM Studio, vrais contrôles du serveur ----------
const faux = createServer((req, res) => {
  let b = ''; req.on('data', d => b += d); req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url.includes('/models')) return res.end(JSON.stringify({ data: [{ id: 'faux', loaded_context_length: 32768, state: 'loaded' }] }));
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'réponse du faux local' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3 } }));
  });
});
await new Promise(r => faux.listen(0, '127.0.0.1', r));
const lm = `http://127.0.0.1:${faux.address().port}/v1`;
const dir = mkdtempSync(join(tmpdir(), 'jacquard-local-fils-'));
const PORT = 7796, B = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(PORT), JACQUARD_TEST_LMSTUDIO: lm, JACQUARD_ACCORDS_RELANCER: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
let journal = ''; srv.stdout.on('data', d => journal += d); srv.stderr.on('data', d => journal += d);
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pj = (await f('/api/projects/jacquard')).j || {};
  const coord = pj.coordinateur;
  const ths = pj;
  t('instance : conversation principale trouvée', !!coord, JSON.stringify(ths).slice(0, 200));
  if (coord) {
    const r1 = await f(`/api/threads/${coord.id}`, { method: 'PATCH', body: { choix_modele: 'lmstudio:faux' } });
    t('principal : choix « lmstudio » refusé (400, réservé aux fils)', r1.status === 400 && /réservé aux fils/.test(r1.j?.error || ''), JSON.stringify(r1));
    const r2 = await f(`/api/threads/${coord.id}`, { method: 'PATCH', body: { choix_modele: 'local:auto' } });
    t('principal : « local:auto » refusé', r2.status === 400);
    const r3 = await f(`/api/threads/${coord.id}`, { method: 'PATCH', body: { choix_modele: 'auto' } });
    t('principal : Auto accepté', r3.status === 200, JSON.stringify(r3));
  }
  const nf = await f('/api/threads', { method: 'POST', body: { project_id: 'jacquard', title: 'Fil simple' } });
  const filId = nf.j?.id || nf.j?.thread?.id;
  t('instance : fil créé', !!filId, JSON.stringify(nf));
  if (filId) {
    const r4 = await f(`/api/threads/${filId}`, { method: 'PATCH', body: { choix_modele: 'lmstudio:faux' } });
    t('fil : choix du modèle local accepté', r4.status === 200 && r4.j?.choix_modele === 'lmstudio:faux', JSON.stringify(r4).slice(0, 300));
  }
} catch (e) { t('instance', false, e.message); }
finally { srv.kill(); faux.close(); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
if (ko && journal) console.log(journal.split('\n').slice(-15).join('\n'));
console.log(`\ntest-local-fils : ${ok}/${ok + ko}`);
process.exit(ko ? 1 : 0);
