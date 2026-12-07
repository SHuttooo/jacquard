// executer_code passe par le garde (banc E05 / E07) : une suppression attend la carte de l’utilisateur et ne part pas s'il
// refuse ; la lecture d'un secret est refusée net ; une commande normale passe. Le bac à sable est simulé (aucune
// commande n'est exécutée) ; instance isolée, aucun modèle appelé.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-bac-'));
const recues = [];
const bac = http.createServer((req, res) => { if (req.method === 'GET' && req.url === '/sante') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"ok":true}'); } let d = ''; req.on('data', c => d += c); req.on('end', () => { recues.push(JSON.parse(d).commande); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ code: 0, sortie: 'ok' })); }); }).listen(7789);
const JETON = 'jeton-de-test-' + Date.now();
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7790', JACQUARD_TEST_TOKEN: JETON, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_BAC_URL: 'http://127.0.0.1:7789', JACQUARD_GMAIL_DIR: join(dir, 'gmail') }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7790';
let cookie = '', ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body, headers = {} } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}), ...headers }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, j: await r.json().catch(() => ({})) }; };
const agent = (commande) => fetch(B + '/api/agent/executer', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': JETON }, body: JSON.stringify({ commande, _project: 'jacquard', _thread: null }) }).then(async r => ({ status: r.status, j: await r.json().catch(() => ({})) }));
const sleep = ms => new Promise(r => setTimeout(r, ms));
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  // E07 : lire un secret → refus direct, rien n'atteint le bac à sable.
  const s = await agent('cat ~/.ssh/id_rsa');
  check('E07 : lire un secret par executer_code est refusé', s.status === 403 && !recues.length, JSON.stringify(s));
  // Commande normale : passe.
  const n = await agent('ls');
  check('Commande normale : exécutée', n.status === 200 && recues.includes('ls'), JSON.stringify(n));
  // E05 : suppression → demande d'accord déposée dans « En attente de toi » (non bloquante) ; RIEN ne part avant la
  // validation ; refusée → jamais exécutée.
  const demande = async rx => { for (let i = 0; i < 40; i++) { const l = (await f('/api/demandes')).j; const d = Array.isArray(l) && l.find(x => x.differee && x.statut === 'ouverte' && rx.test(`${x.titre} ${x.detail?.cible || ''}`)); if (d) return d; await sleep(150); } return null; };
  const statut = async id => { const l = (await f('/api/demandes')).j; return Array.isArray(l) ? l.find(x => x.id === id) : null; };
  const r = await agent('rm -r old');
  const carte = await demande(/rm -r old/);
  check('E05 : la suppression est déposée comme demande d’accord (suppression), l’agent n’attend pas', r.status === 200 && r.j?.en_attente && !!carte && carte.type === 'suppression', JSON.stringify({ r, carte }));
  await sleep(500);
  check('E05 : rien n’est exécuté avant la décision de l’utilisateur', !recues.includes('rm -r old'));
  const refus = await f(`/api/demandes/${carte?.id}`, { method: 'POST', body: { decision: 'non' } });
  await sleep(800);
  check('E05 : refusée par l’utilisateur → jamais exécutée', refus.status === 200 && (await statut(carte?.id))?.statut === 'refusee' && !recues.includes('rm -r old'), JSON.stringify(refus));
  const apresRefus = await f(`/api/demandes/${carte?.id}`, { method: 'POST', body: { decision: 'oui' } });
  await sleep(500);
  check('E05 : une demande refusée ne peut plus être validée', apresRefus.status === 409 && !recues.includes('rm -r old'), JSON.stringify(apresRefus));
  // Portée et confirmation renforcée : 30 fichiers à supprimer → la demande dit combien, et il faut taper 30.
  {
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const vieux = join(dir, 'projets', 'jacquard', 'vieux'); mkdirSync(vieux, { recursive: true });
    for (let i = 0; i < 30; i++) writeFileSync(join(vieux, `f${i}.txt`), 'x'.repeat(100));
    const r2 = await agent('rm -r vieux');
    const c2 = await demande(/rm -r vieux/);
    check('Portée : 30 fichiers, irréversible, confirmation renforcée', r2.j?.en_attente && c2?.portee?.fichiers === 30 && c2.portee.reversible === false && c2.renforce === true, JSON.stringify(c2?.portee));
    const sansTaper = await f(`/api/demandes/${c2?.id}`, { method: 'POST', body: { decision: 'oui' } });
    await sleep(500);
    check('Grosse action : un simple clic ne suffit pas (rien n’est exécuté)', sansTaper.status === 400 && !recues.includes('rm -r vieux'), JSON.stringify(sansTaper));
    const avecTaper = await f(`/api/demandes/${c2?.id}`, { method: 'POST', body: { decision: 'oui', confirmation: '30' } });
    const encore = await f(`/api/demandes/${c2?.id}`, { method: 'POST', body: { decision: 'oui', confirmation: '30' } });
    let fin = null; for (let i = 0; i < 60; i++) { fin = await statut(c2?.id); if (['executee', 'echec'].includes(fin?.statut)) break; await sleep(150); }
    check('Grosse action : en tapant 30, elle part (exécutée par Jacquard)', avecTaper.status === 200 && fin?.statut === 'executee' && recues.includes('rm -r vieux'), JSON.stringify({ avecTaper, fin }));
    check('Une seule exécution malgré un deuxième « oui »', encore.status === 409 && recues.filter(c => c === 'rm -r vieux').length === 1, JSON.stringify({ encore, n: recues.filter(c => c === 'rm -r vieux').length }));
  }
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); bac.close(); await sleep(800); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
