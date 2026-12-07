// Euros partout (audit du 29/11/2026) : budgets, limites et alertes s'affichaient en dollars (« Budget atteint … $ »,
// « Limite relevée de 10000 $ », « budget de la demande … $ »). Vérifie la conversion, l'absence de « $ » dans les
// textes de montant, et qu'un « Continuer +1 € » relève bien le budget de l'équivalent en dollars.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { eurTexte, eurVersUsd, usdVersEur, TAUX_USD_EUR } from '../server/euros.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };

// ---------- 1. Conversion ----------
check('1 $ → 0,86 €', eurTexte(1) === '0,86 €', eurTexte(1));
check('10000 $ → 8 600,00 €', eurTexte(10000) === '8 600,00 €', eurTexte(10000));
check('petit montant : 3 décimales', eurTexte(0.05) === '0,043 €', eurTexte(0.05));
check('aller-retour euros ↔ dollars', Math.abs(usdVersEur(eurVersUsd(5)) - 5) < 1e-9 && TAUX_USD_EUR === 0.86);
check('montant absent → tiret', eurTexte(null) === '—');

// ---------- 2. Plus aucun montant en dollars dans les textes affichés ----------
const fichiers = ['server/runner.mjs', 'server/index.mjs', 'server/routes-agents.mjs', 'server/orchestration.mjs', 'web/app.js'];
const fautifs = [];
for (const f of fichiers) {
  readFileSync(join(ROOT, f), 'utf8').split('\n').forEach((l, i) => {
    if (/^\s*\/\//.test(l)) return;
    // « 12 $ », « ${x} $ », « + ' $' », « +1 $< » : un montant suivi du signe dollar (pas les ${…} de JavaScript).
    if (/(\d|\}|\)) \$(?!\{)(?=[\s`'"<)/.,;:]|$)|\+ ' \$'|' \$'/.test(l) && /budget|limite|co[uû]t|usd|montant|Continuer|plafond/i.test(l)) fautifs.push(`${f}:${i + 1}: ${l.trim().slice(0, 120)}`);
  });
}
check('Aucun montant suivi de « $ » dans les budgets / limites / coûts', fautifs.length === 0, fautifs.join('\n'));
const app = readFileSync(join(ROOT, 'web/app.js'), 'utf8');
check('Boutons « Continuer +1 € » et « +5 € »', /Continuer \+1 €<\/button>/.test(app) && /\+5 €<\/button>/.test(app));
check('Le clic envoie des euros au serveur', /\{ action, eur: Number\(montant\) \}/.test(app));

// ---------- 3. Instance isolée : relever le budget en euros ----------
const dir = mkdtempSync(join(tmpdir(), 'jacquard-euros-'));
const portLibre = () => new Promise(r => { const x = http.createServer().listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => r(p)); }); });
const P = { srv: await portLibre() };
const HOME = join(dir, 'home'); mkdirSync(HOME);
const bin = join(dir, 'bin'); mkdirSync(bin);
writeFileSync(join(bin, 'claude'), '#!/bin/sh\nexit 1\n'); chmodSync(join(bin, 'claude'), 0o755);
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
  env: { ...process.env, HOME, USERPROFILE: HOME, PATH: bin + delimiter + process.env.PATH, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(P.srv), JACQUARD_ACCORDS_RELANCER: '0' }, stdio: ['ignore', 'ignore', 'pipe'],
});
let errSrv = ''; srv.stderr.on('data', d => { errSrv += d; });
const B = `http://127.0.0.1:${P.srv}`;
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return { status: r.status, ...j }; };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Euros', rediger: false } })).project;
  const t = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await f(`/api/threads/${t.id}/budget`, { method: 'POST', body: { action: 'regler', usd: 1 } });
  const avant = await f(`/api/threads/${t.id}/budget`);
  const r = await f(`/api/threads/${t.id}/budget`, { method: 'POST', body: { action: 'continuer', eur: 0.86 } });
  const apres = await f(`/api/threads/${t.id}/budget`);
  check('« Continuer +0,86 € » relève la limite de 1 $ (équivalent API)', r.status === 200 && Math.abs((apres.limite?.usd ?? 0) - (avant.limite?.usd ?? 0) - 1) < 1e-6, JSON.stringify({ r, avant: avant.limite, apres: apres.limite }));
  const fil = await f(`/api/threads/${t.id}`);
  const ev = (fil.messages || []).map(m => m.content).find(c => /Limite relevée/.test(c)) || '';
  check('Le fil dit « Limite relevée de 0,86 € » (pas de dollars)', /Limite relevée de 0,86 €/.test(ev) && !/\$/.test(ev), ev);
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally {
  srv.kill(); await new Promise(r => setTimeout(r, 800));
  if (ko && errSrv) console.log('--- stderr serveur ---\n' + errSrv.slice(-1500));
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
