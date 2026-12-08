// Filet anti-emballement et part de quota (26/11) : pas de plafond de budget ; seuls une vraie boucle, un tour sans fin ou
// une consommation anormale déclenchent d'abord un avertissement à l'agent, puis (s'il continue) une pause propre.
// Sans abonnement : modules + runner avec un faux fournisseur.
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-filet-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'unit'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });

const { creerFilet, FILET_DEFAUT } = await imp('filet.mjs');
const { createPartQuota } = await imp('part-quota.mjs');
const { openDb } = await imp('db.mjs');
const { createContexte } = await imp('contexte.mjs');
const { createArchive } = await imp('archive.mjs');
const { createRunner } = await imp('runner.mjs');
const { MARQUEUR_FICHE } = await imp('fil-contexte.mjs');
const YAML = (await import(pathToFileURL(join(ROOT, 'node_modules', 'yaml', 'dist', 'index.js')).href).catch(() => import('yaml'))).default;

// ---------- 1. Filet (module) ----------
const part = usd => (100 * usd) / 1500;
{
  const f = creerFilet({ part });
  const acts = [];
  for (let i = 0; i < 30; i++) { f.outil({ id: 'a' + i, name: 'Read', input: { file_path: `f${i % 7}.js` } }); acts.push(f.resultat({ id: 'a' + i, text: `contenu ${i % 7}` })); }
  for (let i = 1; i <= 120; i++) acts.push(f.appel({ appels: i, usdTour: i * 0.05 }));
  check('Usage normal (30 lectures variées, 120 appels, 6 $ ≈ 0,4 %) : aucun déclenchement', acts.every(a => a === null), JSON.stringify(acts.filter(Boolean)));
}
{
  const f = creerFilet({ part });
  const acts = [];
  for (let i = 0; i < 10; i++) { f.outil({ id: 'b' + i, name: 'Bash', input: { command: 'npm test' } }); acts.push(f.resultat({ id: 'b' + i, text: 'Error: same failure' })); }
  const a = acts.map((x, i) => x && `${i + 1}:${x.type}`).filter(Boolean);
  check(`Boucle : même appel + mêmes arguments + même résultat → alerte au ${FILET_DEFAUT.boucle_alerte}e, pause au ${FILET_DEFAUT.boucle_pause}e`, a.join() === `${FILET_DEFAUT.boucle_alerte}:alerte,${FILET_DEFAUT.boucle_pause}:pause`, a.join());
}
{
  const f = creerFilet({ part });
  const acts = [];
  for (let i = 0; i < 10; i++) { f.outil({ id: 'c' + i, name: 'Bash', input: { command: 'npm test' } }); acts.push(f.resultat({ id: 'c' + i, text: `essai ${i} : ${i} tests verts` })); }
  check('Même commande relancée mais résultat qui change (progrès) : pas une boucle', acts.every(a => a === null));
}
{
  const f = creerFilet({ part });
  const a = [];
  for (let i = 1; i <= 260; i++) { const x = f.appel({ appels: i }); if (x) a.push(`${i}:${x.type}:${x.raison}`); }
  check('Tour sans fin : alerte à 150 appels, pause à 250', a.join() === '150:alerte:emballement,250:pause:emballement', a.join());
}
{
  const f = creerFilet({ part, baseUsd: 60 }); // 4 % déjà brûlés dans les 15 dernières minutes
  const a = [];
  for (const usd of [50, 90, 100, 150, 200]) { const x = f.appel({ appels: 2, usdTour: usd }); if (x) a.push(`${usd}:${x.type}:${x.raison}`); }
  check('Consommation anormale : > 10 % de la semaine en 15 min → simple alerte, JAMAIS de pause (08/12 : plus de filet en argent ni en tokens)', a.join() === '90:alerte:conso', a.join());
  check('Message d’alerte à l’agent : clair, avec quoi faire (boucle ? s’arrêter, prévenir l’utilisateur ; jamais changer de modèle, 07/12)', (t => /boucle/.test(t) && /Ne change pas de modèle/.test(t) && !/moins cher/.test(t))(creerFilet({ part }).appel({ appels: 1, usdTour: 160 })?.texte || ''));
}
{
  const f = creerFilet({ part, seuils: { conso_pct: 2 } });
  check('Seuils réglables (regles.yaml › moteur.filet)', f.appel({ appels: 1, usdTour: 31 })?.raison === 'conso' && f.seuils.conso_pct === 2);
}

// ---------- 2. Part de quota : étalon par plan, appris des mesures (borne basse) ----------
const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'f.db'));
{
  const pq = createPartQuota({ db, getAbonnements: () => ({ claude: { plan: 'ultra' } }) });
  check('Étalon par défaut (plan Ultra) : 100 % de la semaine ≈ 1 500 $ d’équivalent API, estimé', pq.etalon('claude').semaine_usd === 1500 && pq.etalon('claude').source === 'plan');
  check('Part estimée : 15 $ ≈ 1 % de la semaine', Math.abs(pq.part(15) - 1) < 1e-9);
  // Mesures : la jauge passe de 40 % à 44 % pendant que Jacquard dépense 80 $ (fiable) → semaine ≥ 2 000 $.
  const t0 = Date.now() - 3 * 3600e3, iso = d => new Date(t0 + d * 60e3).toISOString();
  const ev = pct => JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'seven_day', resetsAt: 1900000000, unifiedWindows: { seven_day: { utilization: pct, resetsAt: 1900000000 } } } });
  db.raw.prepare(`INSERT INTO quota_snapshots(provider, data, at) VALUES ('claude', ?, ?)`).run(ev(0.40), iso(0));
  db.addRun({ project_id: 'jacquard', kind: 'chat', provider: 'claude', input_tokens: 1000, output_tokens: 10, cost_equiv_usd: 80, started_at: iso(10) });
  db.raw.prepare(`UPDATE runs SET started_at = ? WHERE id = (SELECT MAX(id) FROM runs)`).run(iso(10));
  db.raw.prepare(`INSERT INTO quota_snapshots(provider, data, at) VALUES ('claude', ?, ?)`).run(ev(0.44), iso(30));
  const pq2 = createPartQuota({ db, getAbonnements: () => ({ claude: { plan: 'ultra' } }) });
  check('Étalon appris des mesures réelles (+4 points pour 80 $ → ≥ 2 000 $), gardé seulement s’il dépasse celui du plan', pq2.etalon('claude').semaine_usd === 2000 && pq2.etalon('claude').source === 'appris', JSON.stringify(pq2.etalon('claude')));
  const pq3 = createPartQuota({ db, getAbonnements: () => ({ claude: { plan: 'ultra', equivalent_semaine_usd: 3000 } }) });
  check('Étalon réglé à la main (fournisseurs.yaml) prioritaire', pq3.etalon('claude').semaine_usd === 3000 && pq3.etalon('claude').source === 'reglage');
  const l = pq.ligneAgent({ quotas: [{ provider: 'claude', fenetres: [{ id: 'seven_day', nom: 'Semaine, tous modèles', usedPct: 47, resetsAt: new Date(Date.now() + 86400e3).toISOString(), confiance: 'mesure' }] }, { provider: 'antigravity', fenetres: [{ id: 'g5', nom: '5 heures, Gemini', usedPct: 0, confiance: 'mesure' }] }], fil: { usd: 3, tours: 4, tokens: 1000, allocation: { usd: 15 } }, noms: { claude: 'Claude', antigravity: 'Antigravity' } });
  check('Bloc <consommation> : quotas réels par abonnement, 5 h de Claude non communiqué, part du fil, allocation et part utilisée', /Claude : semaine 47 %, remise à zéro/.test(l) && /Antigravity : 5 heures, Gemini 0 %/.test(l) && /Claude 5 h : non communiqué/.test(l) && /≈ 0,2 % de la semaine Claude \(estimé\)/.test(l) && /Ton allocation : ≈ 1 % ; utilisé 20 %/.test(l), l);
}

// ---------- 3. Runner : pas d'arrêt par budget ; filet avertit puis met en pause ----------
{
  const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
  regles.roles.chat = ['faux:modele'];
  regles.moteur.budgets = { fil: { usd: 0.01 } }; // allocation minuscule : ne doit RIEN bloquer
  let scenario = 'normal';
  const injections = [];
  const faux = {
    id: 'faux', nom: 'Faux', type: 'faux-cli', modele_defaut: 'modele', supportsHistory: false,
    status: async () => ({ ok: true }),
    async *chat({ agent }) {
      let arret = false;
      // Canal des messages en cours de tour (server/file-messages.mjs) : tout ce qui arrive est pris et livré aussitôt.
      const inj = agent.injection;
      inj?.brancher({ surNouveau: () => { const l = inj.prendre(); for (const x of l) { injections.push(x.texte); if (/ARRÊT PROPRE/.test(x.texte)) arret = true; } inj.livre(l.map(x => x.id)); }, retirer: () => false });
      yield { type: 'session', id: 'S-' + Math.random() };
      const n = scenario === 'boucle' ? 12 : 3;
      for (let i = 0; i < n; i++) {
        if (arret) break;
        yield { type: 'tool', id: 't' + i, name: 'Bash', input: { command: scenario === 'boucle' ? 'npm test' : `echo ${i}` } };
        yield { type: 'tool_result', id: 't' + i, text: scenario === 'boucle' ? 'Error: same failure' : `${i}` };
      }
      yield { type: 'text', text: arret ? `Je m'arrête.\n\n${MARQUEUR_FICHE}\n### Objectif\nfaire passer les tests\n### État\nbloqué` : 'Fait.' };
      yield { type: 'done', usage: { input_tokens: 100, output_tokens: 10, cost_equiv_usd: 0.5, neufs: 100 } };
    },
  };
  const prov = { faux };
  const contexte = createContexte({ root: ROOT, projetsDir: join(process.env.JACQUARD_TEST_DIR, 'projets'), db, getRegles: () => regles });
  const runner = createRunner({ db, archive: createArchive({ localDir: join(process.env.JACQUARD_TEST_DIR, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ list: [faux], byId: prov, abonnements: {} }), root: ROOT, token: 'x', port: 1 });
  const th = db.createThread({ project_id: 'jacquard', title: 'essai filet' });
  for (let i = 0; i < 3; i++) await runner.runTurn({ thread: db.getThread(th.id), sel: 'faux:modele', author: 'proprio', text: `demande ${i}` });
  const t1 = db.getThread(th.id);
  const rep = db.listMessages(th.id).filter(m => m.role === 'assistant');
  check('Aucun arrêt par budget : 3 tours passent malgré une allocation de 0,01 $ dépassée (1,50 $)', rep.length === 3 && !t1.etat && !db.listMessages(th.id).some(m => /Budget atteint/.test(m.content)), JSON.stringify({ n: rep.length, etat: t1.etat }));
  check('Usage normal : le filet ne dit rien', injections.length === 0, injections.join(' | '));
  scenario = 'boucle';
  const r = await runner.runTurn({ thread: db.getThread(th.id), sel: 'faux:modele', author: 'proprio', text: 'fais passer les tests' });
  const t2 = db.getThread(th.id);
  check('Boucle : l’agent est d’abord prévenu (message injecté)', /FILET/.test(injections[0] || '') && /boucle/.test(injections[0] || ''), injections[0]);
  check('Boucle qui continue : arrêt propre demandé (fiche de passation)', injections.some(t => /ARRÊT PROPRE/.test(t)), injections.join(' | '));
  check('Fil mis en pause, travail conservé (fiche rangée), carte claire pour l’utilisateur', r.bloque === 'pause' && t2.etat === 'pause_filet' && db.raw.prepare('SELECT COUNT(*) n FROM passations WHERE thread_id = ?').get(th.id).n === 1 && db.listMessages(th.id).some(m => m.role === 'evenement' && /Pause de 10 min/.test(m.content) && /reprise automatique/.test(m.content) && !/[€$]/.test(m.content)),JSON.stringify({ bloque: r.bloque, etat: t2.etat, pass: db.raw.prepare('SELECT COUNT(*) n FROM passations WHERE thread_id = ?').get(th.id).n, ev: db.listMessages(th.id).filter(m => m.role === 'evenement').map(m => m.content) }));
  scenario = 'normal';
  await runner.runTurn({ thread: db.getThread(th.id), sel: 'faux:modele', author: 'proprio', text: 'reprends' });
  check('Reprendre (ou écrire) : le fil repart normalement', !db.getThread(th.id).etat && db.listMessages(th.id).filter(m => m.role === 'assistant').length === 5);
}

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
