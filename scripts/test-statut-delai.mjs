// Statut honnête des tours et reprise après le délai maximum (audit du 29/11/2026).
// Avant : un tour coupé à 20 min affichait « ⏹ Interrompu. », la conversation principale disait « ✓ Terminé », et rien
// ne reprenait. Ici : instance isolée, faux modèle local (aucun appel réel), délai du tour ramené à 3 s.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { statutFinTour } from '../server/statut-tour.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));

// ---------- 1. Statut de fin de tour (fonction pure) ----------
const s1 = statutFinTour({ content: 'J\'ai lu les fichiers.\n\n⏹ Interrompu.', meta: '{}' });
check('« ⏹ Interrompu » → Interrompu, jamais Terminé', s1.statut === 'interrompu' && s1.prefixe.startsWith('⏸') && s1.ligne === '⏹ Interrompu.', JSON.stringify(s1));
const s2 = statutFinTour({ content: 'Travail.\n\n⏹ Arrêté : délai maximum du tour (20 min) dépassé.\n\n⏸ Reprises automatiques épuisées (3) : le travail n\'est pas fini.', meta: JSON.stringify({ interrompu: 'delai' }) });
check('Délai dépassé → Interrompu, avec la raison dans la ligne', s2.statut === 'interrompu' && /délai maximum/.test(s2.ligne) && /épuisées/.test(s2.ligne), JSON.stringify(s2));
check('Suite automatique en cours → rien à annoncer', statutFinTour({ content: 'x\n⏹ Arrêté : délai', meta: { interrompu: 'delai', suite_auto: { n: 1, max: 3 } } }).suite === true);
const s4 = statutFinTour({ content: 'Bilan : tout est fait.', meta: '{}' });
check('Tour normal → Terminé', s4.statut === 'termine' && s4.prefixe === '✓ Terminé' && s4.ligne === 'Bilan : tout est fait.');
check('Échec → Échec', statutFinTour({ content: '⚠️ Aucun modèle n\'a pu répondre.', meta: { echec: true } }).statut === 'echec');

// ---------- 2. Instance isolée : délai de 3 s, faux modèle ----------
const dir = mkdtempSync(join(tmpdir(), 'jacquard-delai-'));
const portLibre = () => new Promise(r => { const x = http.createServer().listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => r(p)); }); });
const P = { srv: await portLibre(), modele: await portLibre() };
let appels = 0;
// CAS-A : coupé une fois, puis la suite automatique répond (bilan). CAS-B : ne répond jamais (reprises épuisées).
// CAS-C : arrêté par l’utilisateur (bouton Stop) : pas de reprise.
const modele = http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'faux' }] })); }
  appels++;
  const repondre = txt => {
    if (JSON.parse(b || '{}').stream) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: txt } }] })}\n\ndata: [DONE]\n\n`); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: txt } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  };
  if (/CAS-A/.test(b) && /Suite automatique 1\/3/.test(b)) return repondre('Bilan vérifié : sujet A fait (preuve : test vert).');
  // CAS-E : messages écrits pendant le tour coupé. Le dernier message reçu dit de quel tour il s'agit.
  if (/CAS-E/.test(b)) {
    const msgs = JSON.parse(b || '{}').messages || [], dernier = String(msgs.at(-1)?.content || '');
    if (/KIWI/.test(dernier)) return repondre('KIWI reçu après la reprise.');
    if (/Suite automatique 1\/3/.test(dernier)) return repondre(`Reprise E : ${/CERISE/.test(dernier) ? 'CERISE vue' : 'CERISE absente'}${/KIWI/.test(b) ? ' ; KIWI trop tôt' : ''}.`);
  }
  if (/CAS-D/.test(b) && /Bilan obligatoire/.test(b)) return repondre('Bilan du CAS-D : étape 1 faite, le reste à faire.');
  if (/Résume|condenses/.test(b) && !/CAS-/.test(b)) return repondre('résumé');
  // sinon : ne répond jamais (le tour sera coupé par le délai ou par Stop)
  req.on('close', () => {});
}).listen(P.modele, '127.0.0.1');
const B = `http://127.0.0.1:${P.srv}`;
const HOME = join(dir, 'home'); mkdirSync(HOME);
const bin = join(dir, 'bin'); mkdirSync(bin);
writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "pas de claude ici" >&2\nexit 1\n'); chmodSync(join(bin, 'claude'), 0o755);
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
  env: { ...process.env, HOME, USERPROFILE: HOME, PATH: bin + delimiter + process.env.PATH, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(P.srv), JACQUARD_TEST_LMSTUDIO: `http://127.0.0.1:${P.modele}/v1`, JACQUARD_TEST_DELAI_TOUR_MS: '3000', JACQUARD_ACCORDS_RELANCER: '0' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let errSrv = ''; srv.stderr.on('data', d => { errSrv += d; });
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return { status: r.status, ...j }; };
const msgs = async tid => ((await f(`/api/threads/${tid}`)).messages || []);
const attendreQue = async (tid, cond, s = 40) => { let m = []; for (let i = 0; i < s * 4; i++) { m = await msgs(tid); if (cond(m)) return m; await pause(250); } return m; };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Délai', rediger: false } })).project;

  // CAS-A
  const a = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await f(`/api/threads/${a.id}/messages`, { method: 'POST', body: { text: 'CAS-A : fais le sujet A puis ton bilan.', sel: 'lmstudio:faux' } });
  let m = await attendreQue(a.id, x => x.filter(y => y.role === 'assistant').length >= 2, 30);
  const repA = m.filter(x => x.role === 'assistant');
  check('A : le tour coupé dit « Arrêté : délai maximum » (pas « Interrompu » muet)', /⏹ Arrêté : délai maximum du tour \(3 s\) dépassé/.test(repA[0]?.content || ''), repA[0]?.content);
  check('A : il annonce la reprise automatique 1/3', /↻ Reprise automatique 1\/3/.test(repA[0]?.content || ''), repA[0]?.content);
  const metaA = typeof repA[0]?.meta === 'string' ? JSON.parse(repA[0].meta) : repA[0]?.meta || {};
  check('A : statut enregistré (interrompu = délai, suite_auto)', metaA.interrompu === 'delai' && metaA.suite_auto?.n === 1, JSON.stringify(metaA));
  check('A : la suite automatique est partie toute seule, dans le même fil', m.some(x => x.role === 'user' && x.author === 'jacquard' && /^\(Suite automatique 1\/3/.test(x.content)), JSON.stringify(m.map(x => [x.role, x.author, x.content.slice(0, 60)])));
  check('A : la suite finit par le bilan vérifié', /Bilan vérifié/.test(repA[1]?.content || ''), repA[1]?.content);
  check('A : la consigne de suite demande le bilan avec preuves', m.some(x => /bilan vérifié/.test(x.content) && /preuve/.test(x.content) && x.author === 'jacquard'));

  // CAS-B : jamais de réponse → 3 reprises puis arrêt honnête
  const b = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await f(`/api/threads/${b.id}/messages`, { method: 'POST', body: { text: 'CAS-B : travail sans fin.', sel: 'lmstudio:faux' } });
  m = await attendreQue(b.id, x => x.some(y => y.role === 'assistant' && /bilan coupé lui aussi/.test(y.content)), 55);
  const repB = m.filter(x => x.role === 'assistant');
  check('B : 3 reprises automatiques, puis un tour de bilan (5 tours coupés)', repB.length === 5 && m.filter(x => x.author === 'jacquard' && /^\(Suite automatique/.test(x.content)).length === 3 && m.filter(x => x.author === 'jacquard' && /^\(Bilan obligatoire/.test(x.content)).length === 1, JSON.stringify(m.map(x => [x.role, x.content.slice(0, 50)])));
  check('B : la 3e reprise exige le bilan (dernière)', m.some(x => /^\(Suite automatique 3\/3/.test(x.content) && /DERNIÈRE/.test(x.content)));
  check('B : reprises épuisées → « Jacquard demande maintenant le bilan »', /⏸ Reprises automatiques épuisées \(3\) : le travail n'est pas fini\. Jacquard demande maintenant le bilan/.test(repB[3]?.content || ''), repB[3]?.content);
  check('B : la consigne de bilan interdit les outils et la reprise du travail', m.some(x => /^\(Bilan obligatoire/.test(x.content) && /AUCUN outil/.test(x.content)));
  check('B : bilan coupé lui aussi → arrêt honnête « pas fini »', /bilan coupé lui aussi : le travail n'est pas fini/.test(repB.at(-1)?.content || ''), repB.at(-1)?.content);
  await pause(3500);
  check('B : rien ne repart après l\'épuisement', (await msgs(b.id)).filter(x => x.role === 'assistant').length === 5);
  check('B : statut final = Interrompu (jamais Terminé)', statutFinTour(repB.at(-1)).statut === 'interrompu');

  // CAS-D : jamais fini, mais le tour de bilan répond → bilan écrit, statut « pas fini » (pas « Terminé »)
  const dd = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await f(`/api/threads/${dd.id}/messages`, { method: 'POST', body: { text: 'CAS-D : travail sans fin, bilan possible.', sel: 'lmstudio:faux' } });
  m = await attendreQue(dd.id, x => x.some(y => y.role === 'assistant' && /bilan écrit après/.test(y.content)), 55);
  const repD = m.filter(x => x.role === 'assistant');
  check('D : le tour de bilan rend le bilan', /Bilan du CAS-D/.test(repD.at(-1)?.content || ''), repD.at(-1)?.content);
  check('D : il est marqué « Travail pas fini : bilan écrit après 3 reprises »', /⏸ Travail pas fini : bilan écrit après 3 reprises automatiques/.test(repD.at(-1)?.content || ''), repD.at(-1)?.content);
  check('D : statut = Interrompu (pas fini), jamais Terminé', statutFinTour(repD.at(-1)).statut === 'interrompu' && !statutFinTour(repD.at(-1)).suite, JSON.stringify(statutFinTour(repD.at(-1))));

  // CAS-E : coupé par le délai pendant que l’utilisateur a écrit deux messages : « Orienter » (CERISE) part AVEC la reprise
  // automatique, « Après la fin » (KIWI) reste en file et part après la reprise. Rien n'est rendu à la zone de saisie.
  const e = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await f(`/api/threads/${e.id}/messages`, { method: 'POST', body: { text: 'CAS-E : long travail.', sel: 'lmstudio:faux' } });
  await pause(800);
  const eo = await f(`/api/threads/${e.id}/messages`, { method: 'POST', body: { text: 'Orienter : pense à la CERISE.', sel: 'lmstudio:faux' } });
  const ea = await f(`/api/threads/${e.id}/messages`, { method: 'POST', body: { text: 'Après la fin : dis KIWI.', sel: 'lmstudio:faux', envoi: 'apres' } });
  check('E : deux messages en file pendant le tour (Orienter, Après la fin)', eo.status === 202 && ea.status === 202 && eo.envoi === 'orienter' && ea.envoi === 'apres', JSON.stringify({ eo, ea }));
  // Pendant l'écart entre le tour coupé et la reprise : toujours en file, rien de rendu.
  m = await attendreQue(e.id, x => x.some(y => y.role === 'assistant' && /Reprise automatique 1\/3/.test(y.content)), 15);
  const vE = await f(`/api/threads/${e.id}`);
  check('E : tour coupé → rien n’est rendu à la zone de saisie', !(vE.rendus || []).length, JSON.stringify({ rendus: vE.rendus, attente: vE.attente }));
  m = await attendreQue(e.id, x => x.some(y => /KIWI reçu/.test(y.content)), 25);
  const iCoupe = m.findIndex(x => x.role === 'assistant' && /Reprise automatique 1\/3/.test(x.content));
  const iCer = m.findIndex(x => x.content === 'Orienter : pense à la CERISE.'), iCons = m.findIndex(x => /^\(Suite automatique 1\/3/.test(x.content));
  const iRep = m.findIndex(x => /^Reprise E/.test(x.content)), iKiwi = m.findIndex(x => x.content === 'Après la fin : dis KIWI.');
  check('E : « Orienter » part AVEC la reprise (affiché après le tour coupé, avant la consigne de reprise)', iCoupe >= 0 && iCer > iCoupe && iCons > iCer && m[iCer].author === 'proprio' && /CERISE vue/.test(m[iRep]?.content || ''), JSON.stringify(m.map(x => [x.role, x.author, x.content.slice(0, 50)])));
  check('E : « Après la fin » reste en file pendant la reprise, puis part juste après elle', iRep > iCons && !/KIWI trop tôt/.test(m[iRep].content) && iKiwi > iRep && /KIWI reçu/.test(m[iKiwi + 1]?.content || ''), JSON.stringify(m.map(x => [x.role, x.content.slice(0, 50)])));
  check('E : plus rien en attente ni rendu à la fin', !((await f(`/api/threads/${e.id}`)).attente || []).length && !((await f(`/api/threads/${e.id}`)).rendus || []).length);

  // CAS-C : Stop de l’utilisateur → pas de reprise
  const c = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await f(`/api/threads/${c.id}/messages`, { method: 'POST', body: { text: 'CAS-C : long travail.', sel: 'lmstudio:faux' } });
  await pause(1000);
  await f(`/api/threads/${c.id}/stop`, { method: 'POST' });
  m = await attendreQue(c.id, x => x.some(y => y.role === 'assistant'), 10);
  await pause(4000); m = await msgs(c.id);
  const repC = m.filter(x => x.role === 'assistant');
  check('C : arrêté par l’utilisateur → « ⏹ Interrompu. », aucune reprise', repC.length === 1 && /⏹ Interrompu\./.test(repC[0].content) && !/Reprise automatique/.test(repC[0].content), JSON.stringify(m.map(x => [x.role, x.content.slice(0, 60)])));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally {
  srv.kill(); modele.close(); modele.closeAllConnections?.();
  await pause(800);
  if (ko && errSrv) console.log('--- stderr serveur ---\n' + errSrv.slice(-1500));
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
