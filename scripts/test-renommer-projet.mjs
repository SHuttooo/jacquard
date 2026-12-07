// Renommer un projet avec gerer_projet : seul le nom affiché change ; l'id, le dossier, le parent, l'archive et les tâches restent.
// Turbo (mis explicitement) : direct. Autre mode (« demander ») : carte d'accord. On remet le nom d'origine à la fin. Instance isolée, vrai appel Claude (haiku).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-renommer-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7799' }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7799';
let cookie = '', ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const NOM0 = 'Veille essai';
  const NOM1 = 'Veille IA — outils Claude & Antigravity';
  const p = (await f('/api/projects', { method: 'POST', body: { name: NOM0, rediger: false } })).project;
  const t = (await f('/api/tasks', { method: 'POST', body: { project_id: p.id, titre: 'Tâche témoin', consigne: 'ne rien faire' } }));
  const tache = t.task || t;
  // Un message témoin dans l'archive du projet (écrit directement dans la base de test).
  const base = new DatabaseSync(join(dir, 'jacquard.db'));
  const fil = base.prepare('SELECT id FROM threads WHERE project_id = ? LIMIT 1').get(p.id);
  const now = new Date().toISOString();
  base.prepare('INSERT INTO messages (uid, thread_id, role, author, content, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(randomBytes(6).toString('hex'), fil.id, 'user', 'proprio', 'mottémoinrenommage dans l archive', now);
  const photo = () => ({
    projet: base.prepare('SELECT id, parent_id, archive FROM projects WHERE id = ?').get(p.id),
    fils: base.prepare('SELECT COUNT(*) n FROM threads WHERE project_id = ?').get(p.id).n,
    taches: base.prepare('SELECT id, project_id, etat FROM tasks WHERE project_id = ?').all(p.id).map(x => `${x.id}:${x.etat}`).join(','),
    contexte: existsSync(join(dir, 'projets', p.id, 'CONTEXTE.md')) ? readFileSync(join(dir, 'projets', p.id, 'CONTEXTE.md'), 'utf8') : null,
  });
  const avant = photo();
  check('Préparation : projet, tâche, fil, message témoin', !!fil && !!tache?.id && avant.taches.length > 0 && avant.contexte !== null, JSON.stringify({ avant, tache }));

  const coord = (await f('/api/projects/jacquard')).coordinateur;
  let n = 0;
  const attendre = async () => { for (let i = 0; i < 180; i++) { const l = await f('/api/permissions'); if (l.length) return l[0]; const d = await f(`/api/threads/${coord.id}`); if (!d.occupe && d.messages.filter(m => m.role === 'assistant').length >= n) return null; await sleep(1000); } };
  const fin = async () => { for (let i = 0; i < 90; i++) { const d = await f(`/api/threads/${coord.id}`); if (!d.occupe) return; await sleep(1000); } };

  // 1) Turbo : renommé directement, sans carte. Le mode par défaut d'un fil est Auto-édition : on passe le fil en Turbo explicitement.
  await f(`/api/threads/${coord.id}`, { method: 'PATCH', body: { permissions: 'turbo' } });
  n = 1;
  await f(`/api/threads/${coord.id}/messages`, { method: 'POST', body: { text: `Renomme le projet ${p.id} avec gerer_projet (action renommer, nom « ${NOM1} »). Réponds juste « fait ».`, sel: 'claude:haiku' } });
  const c1 = await attendre();
  await fin();
  const apres = (await f(`/api/projects/${p.id}`)).project;
  check('Turbo : renommé sans carte', !c1 && apres?.name === NOM1, JSON.stringify({ c1, name: apres?.name }));
  const ph1 = photo();
  check('Id, parent, archive inchangés', JSON.stringify(ph1.projet) === JSON.stringify(avant.projet), JSON.stringify(ph1.projet));
  check('Dossier et CONTEXTE.md intacts', ph1.contexte === avant.contexte);
  check('Fils et tâches toujours rattachés', ph1.fils === avant.fils && ph1.taches === avant.taches, JSON.stringify(ph1));
  const s = await f(`/api/search?q=mott%C3%A9moinrenommage&project=${p.id}`);
  check('Archive : le message témoin se retrouve par l\'id du projet', Array.isArray(s) && s.length >= 1, JSON.stringify(s).slice(0, 300));

  // 2) Mode « demander » : carte d'accord, puis on remet le nom d'origine.
  await f(`/api/threads/${coord.id}`, { method: 'PATCH', body: { permissions: 'demander' } });
  n = 2;
  await f(`/api/threads/${coord.id}/messages`, { method: 'POST', body: { text: `Renomme le projet ${p.id} avec gerer_projet (action renommer, nom « ${NOM0} »). Réponds juste « fait ».`, sel: 'claude:haiku' } });
  const c2 = await attendre();
  check('Hors Turbo : carte d’accord qui dit le nouveau nom', !!c2 && /Renommer/.test(c2.phrase || '') && (c2.phrase || '').includes(NOM0), JSON.stringify(c2));
  if (c2) await f(`/api/permissions/${c2.id}`, { method: 'POST', body: { decision: 'oui' } });
  await fin();
  const remis = (await f(`/api/projects/${p.id}`)).project;
  const ph2 = photo();
  check('État remis : nom d’origine, le reste identique', remis?.name === NOM0 && JSON.stringify(ph2) === JSON.stringify(avant), JSON.stringify({ name: remis?.name, ph2 }));
  base.close();
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); await sleep(800); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
