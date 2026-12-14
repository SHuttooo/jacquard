// Verrou des charges lourdes et Évolution (09/12, fiche 006b7053202e). Le 09/12, aucun lot lancé de 03:33 à 12:37 :
// 43 passages du Pilote sur 46 refusés parce qu'un test lourd tenait le verrou (36 fois les tests de relecture des lots
// eux-mêmes, test-securite.mjs rejoué une dizaine de fois par lot ; 7 fois les intégrations groupées).
//   V1  le CODAGE d'un lot ne prend pas le verrou : un verrou tenu ne retient plus le lancement, la charge moyenne oui ;
//   V2  lourd.sh est une vraie FILE (ordre d'arrivée, tickets morts retirés, attente longue, message clair) ;
//   V3  un passage refusé pour charge repart DÈS que la charge est libre (veille de 30 s), sans attendre 5 min ni l'heure ;
//   V4  plus de alerte_sans_lot_h heures sans lot lancé, passages refusés → une ligne au journal, une fiche, /api/sante ;
//   V5  un test vert sur le même commit du chantier et la même base n'est pas rejoué (preuve avant correctif comprise).
// Léger : aucun modèle, aucun réseau ; V2 lance de courts « sleep » sous lourd.sh (ignoré là où flock manque : Windows).
// Lancer : node --no-warnings scripts/test-verrou-lourd-file.mjs
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createChargeNas, decisionCharge } from '../server/charge-nas.mjs';
import { createPiloteEvolution, SUITE_GARDE } from '../server/pilote-evolution.mjs';
import { createCompetences } from '../server/competences.mjs';
import { createAutoAmelioration } from '../server/auto-amelioration.mjs';
import { createRetoursEvolution } from '../server/retours-evolution.mjs';
import { createChantiers, ENV_GIT_AGENT } from '../server/chantiers.mjs';

let ok = 0, ko = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 400) : ''}`); } };
const dir = mkdtempSync(join(tmpdir(), 'verrou-lourd-file-'));
const MIN = 60e3;
const LOURD = new URL('./lourd.sh', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
let n = 0;

// Pilote minimal (comme test-pilote-retente-lourd) : deux fiches, une vraie décision de charge (createChargeNas).
function monter({ plus = {} } = {}) {
  const db = openDb(join(dir, `p${n++}.db`));
  if (!db.getProject('jacquard-next')) db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
  const fiches = ['eeeeeeeeeee1', 'eeeeeeeeeee2'].map((id, i) => ({ id, gravite: 'genant', titre: `Défaut ${i + 1} à corriger dans le panneau`, statut: 'nouveau', occurrences: 1 }));
  const notes = [];
  const autoAm = { fiches: () => fiches, suivreFiche: (id, o) => { const x = fiches.find(y => y.id === id); if (x) x.statut = o.statut; return { ok: true }; }, evolution: o => { notes.push(o); return { ok: true, fiche: 'ffffffffffff' }; } };
  const rp = { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() };
  const S = { t: Date.parse('2026-12-09T09:20:00Z'), qui: null, charge: 0.5, journal: [] };
  const charge = createChargeNas({ qui: () => S.qui, lireCharge: () => S.charge, seuil: () => 4, cacheMs: 0, maintenant: () => S.t });
  const P = createPiloteEvolution({ db, runner: rp, autoAm, root: dir, chantiers: { assurer: () => null }, charge,
    recalerFileNext: false, fileNext: { pleine: () => ({ pleine: false }) },
    maintenant: () => S.t, journal: t => S.journal.push(t),
    reglages: () => ({ simultanes: 1, intervalle_h: 0, quota: { part_max: 1, plancher_jetons: 1e12 }, ...plus }), executer: () => ({ code: 0, sortie: '' }) });
  return { P, S, db, notes, avance: m => { S.t += m * MIN; } };
}

try {
  console.log('V1. Le codage d’un lot ne prend pas le verrou des charges lourdes');
  {
    vrai(decisionCharge({ lourd: 'tests groupe 36', charge: 0.5, seuil: 4, codage: true }).libre, 'décision : verrou tenu, NAS peu chargé, codage → libre');
    vrai(!decisionCharge({ lourd: 'tests groupe 36', charge: 0.5, seuil: 4 }).libre, '… sans « codage » (tests, intégration) : le verrou retient toujours');
    vrai(!decisionCharge({ lourd: 'tests groupe 36', charge: 9, seuil: 4, codage: true }).libre, '… NAS chargé : le codage attend aussi');
    const { P, S } = monter();
    S.qui = 'chantier « groupe 36 », depuis 2026-12-09 12:01:43, PID 3252680 sur DRIVE-UTILISATEUR';
    const r = P.passage({ origine: 'routine' });
    vrai(r.lances?.length === 1 && !r.charge, 'Pilote : verrou tenu par une intégration, NAS calme → un lot est lancé', JSON.stringify(r));
    S.charge = 9;
    const C = createChargeNas({ qui: () => 'x', lireCharge: () => 9, seuil: () => 4, cacheMs: 0 });
    vrai(!C.etat({ codage: true }).libre && /NAS chargé/.test(C.etat({ codage: true }).raison), 'charge-nas : NAS chargé → codage retenu, raison claire');
    vrai(C.etat().lourd === 'x', 'charge-nas : le détenteur du verrou reste visible (information)');
  }

  console.log('V3. Un passage refusé pour charge repart dès que la charge est libre');
  {
    const { P, S, avance } = monter();
    S.charge = 9;
    const p0 = P.passage({ origine: 'routine' });
    vrai(p0.rien && p0.charge, 'NAS chargé : passage refusé', JSON.stringify(p0));
    avance(0.5);
    vrai(P.retenterSiLibre() === null, '30 s après, toujours chargé : rien (un seul coup d’œil, aucun passage)');
    S.charge = 0.5; avance(0.5);
    const r = P.retenterSiLibre();
    vrai(r?.lances?.length === 1, 'la charge retombe : lancé 1 min après le refus, sans attendre le pas de 5 min ni l’heure', JSON.stringify(r));
    avance(0.5);
    vrai(P.retenterSiLibre() === null, 'ensuite plus rien à relancer');
  }

  console.log('V4. Alerte au-delà de 2 h sans lot lancé');
  {
    const { P, S, notes, avance } = monter();
    S.charge = 9;
    for (let m = 0; m < 100; m += 20) { P.passage({ origine: "routine" }); avance(20); }
    vrai(!P.sansLot().alerte && !S.journal.some(t => /ALERTE/.test(t)), 'moins de 2 h : pas d’alerte', JSON.stringify(P.sansLot()));
    avance(25);
    const r = P.passage({ origine: 'routine' });
    vrai(r.alerte_sans_lot?.alerte && P.sansLot().alerte && P.etat().sans_lot?.alerte, '2 h de passages refusés : alerte (passage, sansLot, etat)', JSON.stringify(P.sansLot()));
    vrai(S.journal.filter(t => /ALERTE/.test(t)).length === 1 && notes.length === 1 && notes[0].signal === 'evolution-sans-lot' && /charge du NAS : \d+/.test(notes[0].constat), 'une ligne au journal et une fiche (signal evolution-sans-lot) avec les raisons comptées', JSON.stringify(notes));
    avance(20); P.passage({ origine: 'routine' });
    vrai(S.journal.filter(t => /ALERTE/.test(t)).length === 1 && notes.length === 1, 'une seule alerte par épisode');
    S.charge = 0.5; avance(5);
    const l = P.passage({ origine: 'routine' });
    vrai(l.lances?.length === 1 && !P.sansLot().alerte, 'un lot part : l’alerte retombe', JSON.stringify(P.sansLot()));
    // Dernier lot ancien (30 h sans rien à prendre), puis UN passage refusé : la durée part du début du blocage, pas d'alerte.
    { const { P: P3, S: S3, db: db3, notes: n3 } = monter(); db3.raw.prepare(`INSERT INTO evolution_etat(k, v) VALUES ('dernier_lancement', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run(JSON.stringify(new Date(S3.t - 30 * 3600e3).toISOString()));
      S3.charge = 9; P3.passage({ origine: 'routine' });
      vrai(!P3.sansLot().alerte && !n3.length && !S3.journal.some(t => /ALERTE/.test(t)), 'dernier lot il y a 30 h, blocage d’une minute : pas d’alerte (mesure depuis le début du blocage)', JSON.stringify(P3.sansLot()));
      S3.t += 125 * MIN; P3.passage({ origine: 'routine' });
      vrai(P3.sansLot().alerte && n3.length === 1, '… 2 h de blocage plus tard : alerte', JSON.stringify(P3.sansLot())); }
    const { P: P2, S: S2 } = monter();
    S2.charge = 0.5; P2.passage({ origine: "routine" });
    vrai(!P2.sansLot().alerte, 'rien de refusé : jamais d’alerte (le rythme et « rien à prendre » ne comptent pas)');
  }

  console.log('V2. lourd.sh : une vraie file d’attente');
  {
    const flock = process.platform !== 'win32' && spawnSync('sh', ['-c', 'command -v flock'], { encoding: 'utf8' }).status === 0;
    if (!flock) console.log('  (ignoré ici : pas de flock — ce cas tourne sur le NAS)');
    else {
      const v = join(dir, 'l.lock'), ordre = join(dir, 'ordre.txt');
      const env = { ...process.env, LOURD_VERROU: v, LOURD_NICE: '0' };
      delete env.LOURD_VERROU_TENU;
      const lancer = (nom, cmd, e = {}) => new Promise(res => { const p = spawn('sh', [LOURD, '--nom', nom, '--', 'sh', '-c', cmd], { env: { ...env, ...e } }); let err = ''; p.stderr.on('data', d => { err += d; }); p.on('close', code => res({ code, err })); });
      const pause = ms => new Promise(r => setTimeout(r, ms));
      const tient = lancer('tient', 'sleep 3');
      await pause(500);
      const attente = [];
      for (const x of ['A', 'B', 'C', 'D', 'E']) { attente.push(lancer(x, `echo ${x} >> ${ordre}`)); await pause(300); }
      await pause(300);
      const file = execFileSync('sh', [LOURD, 'file'], { env, encoding: 'utf8' });
      vrai(/^A \(depuis/.test(file) && file.trim().split('\n').length === 5 && /^E /.test(file.trim().split('\n')[4]), '« lourd.sh file » montre les 5 charges en attente, dans l’ordre', file);
      const rs = await Promise.all([tient, ...attente]);
      vrai(rs.every(r => r.code === 0), 'toutes lancées, aucune abandonnée', JSON.stringify(rs.map(r => r.code)));
      vrai(readFileSync(ordre, 'utf8').split('\n').filter(Boolean).join('') === 'ABCDE', 'servies dans l’ordre d’arrivée', readFileSync(ordre, 'utf8'));
      vrai(/attend son tour dans la file \(\d+ devant/.test(rs[3].err), 'message d’attente avec la position', rs[3].err);
      // Ticket mort (processus tué) : retiré par le suivant, qui ne l'attend pas.
      mkdirSync(`${v}.file`, { recursive: true }); writeFileSync(join(`${v}.file`, '0000000001-0000000001-mort'), 'mort\n');
      const t0 = Date.now(); const m = await lancer('apres-mort', 'true');
      vrai(m.code === 0 && Date.now() - t0 < 4000 && !existsSync(join(`${v}.file`, '0000000001-0000000001-mort')), 'ticket mort retiré, la suivante passe aussitôt', JSON.stringify(m));
      // Attente bornée : message clair, code 75, ticket retiré.
      const t2 = lancer('long', 'sleep 4'); await pause(400);
      const ab = await lancer('presse', 'true', { LOURD_ATTENTE: '1' }); await t2;
      vrai(ab.code === 75 && /ABANDON de « presse » : toujours dans la file après 1 s/.test(ab.err) && readdirSync(`${v}.file`).filter(x => !x.startsWith('.')).length === 0, 'attente dépassée : abandon clair (code 75), ticket retiré', JSON.stringify(ab));
      const src = readFileSync(LOURD, 'utf8');
      vrai(/ATTENTE=\$\{LOURD_ATTENTE:-14400\}/.test(src), 'attente par défaut : 4 h (plus d’abandon à 30 min)');
    }
  }

  console.log('V5. Un test déjà vert sur le même commit et la même base n’est pas rejoué');
  {
    const root = join(dir, 'depot'), envg = { ...process.env, ...ENV_GIT_AGENT };
    const g = (args, cwd = root) => execFileSync('git', args, { cwd, env: envg, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
    for (const d of ['server', 'scripts', 'config']) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, '.gitignore'), 'data/\nnode_modules\n');
    writeFileSync(join(root, 'server', 'outil.mjs'), 'export const v = 1;\n');
    writeFileSync(join(root, 'config', 'protege.yaml'), "noyau:\n  - '^server/garde\\.mjs$'\n");
    writeFileSync(join(root, 'config', 'tests-connus.yaml'), 'echecs_connus: []\n');
    writeFileSync(join(root, 'scripts', 'test-outil.mjs'), "import '../server/outil.mjs';\n");
    writeFileSync(join(root, 'scripts', 'test-neuf.mjs'), "import '../server/outil.mjs';\n");
    for (const t of SUITE_GARDE) writeFileSync(join(root, t), '// garde\n');
    g(['init', '-q', '-b', 'master']); g(['add', '-A']); g(['commit', '-qm', 'base']);
    g(['branch', 'next']); g(['worktree', 'add', '-q', join(root, 'data', 'jacquard-next'), 'next']);
    const chantiers = createChantiers({ root });
    const db = openDb(join(dir, 'v5.db'));
    db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
    const proj = db.createProject({ name: 'Projet essai', niveau: 'edition' });
    const bus = new EventEmitter();
    const runner = { bus, emit: ev => bus.emit('ev', ev), runTask: () => {}, chantiers };
    const evoDir = join(dir, 'next-donnees', 'evolution');
    const autoAm = createAutoAmelioration({ db, competences: createCompetences({ root, dataDir: join(dir, 'data'), db }), runner, dossierEvolution: () => evoDir });
    const retours = createRetoursEvolution({ db, autoAm, runner, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc') }).brancher();
    let ROUGES = new Set();
    const appels = [];
    const executer = (cmd, args, o = {}) => { const t = args.at(-1); appels.push({ t, base: !!o.base }); const r = ROUGES.has(t) && !o.base; return { code: r ? 1 : 0, sortie: r ? '  ÉCHEC cas\n0 ok, 1 échec(s)' : 'ok' }; };
    const P = createPiloteEvolution({ db, runner, autoAm, retours, root, chantiers, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc'),
      reglages: () => ({ plafond_jour: 10, par_passage: 1, par_passage_nuit: 1, simultanes: 3, simultanes_max: 3, max_echecs: 5, relecture: false, banc_interface: false, preuve_avant_correctif: false }),
      maintenant: () => Date.parse('2026-12-05T00:04:00Z'), executer, essaiDemarrage: async () => ({ ok: true }) });
    retours.signaler({ source: 'agent', titre: 'La valeur de outil.mjs est fausse (doit valoir 2)', gravite: 'bloquant', project_id: proj.id });
    const lot = P.passage({ origine: 'test' }).lances?.[0];
    const d = chantiers.dirDe(lot.thread_id);
    writeFileSync(join(d, 'server', 'outil.mjs'), 'export const v = 2;\n'); g(['add', '-A'], d); g(['commit', '-qm', 'outil 2'], d);
    // 1re vérification : test-neuf rouge (nouveau), les verts avant lui sont notés.
    ROUGES = new Set(['scripts/test-neuf.mjs']);
    const L1 = await P.verifier(P.lot(lot.lot));
    const verts1 = JSON.parse(L1.tests || '{}').resultats.filter(x => x.ok).map(x => x.test);
    vrai(L1.etat === 'echec' && verts1.length >= 1, '1re vérification : un rouge, des verts', `${L1.etat} ${verts1}`);
    // 2e vérification, MÊME commit (report, relecture) : les verts ne sont pas rejoués.
    ROUGES = new Set(); const n2 = appels.length;
    const L2 = await P.verifier(P.lot(lot.lot));
    const rejoues = appels.slice(n2).filter(x => !x.base).map(x => x.t);
    const r2 = JSON.parse(L2.tests || '{}').resultats;
    vrai(verts1.every(t => !rejoues.includes(t)) && rejoues.includes('scripts/test-neuf.mjs') && verts1.every(t => r2.find(x => x.test === t)?.cache === true), '2e vérification sur le même commit : verts non rejoués (marqués « cache »), le rouge d’avant est rejoué', JSON.stringify({ rejoues, verts1 }));
    // Nouveau commit : tout est rejoué.
    writeFileSync(join(d, 'server', 'outil.mjs'), 'export const v = 3;\n'); g(['add', '-A'], d); g(['commit', '-qm', 'outil 3'], d);
    const n3 = appels.length;
    await P.verifier(P.lot(lot.lot));
    const rejoues3 = appels.slice(n3).filter(x => !x.base).map(x => x.t);
    vrai(verts1.every(t => rejoues3.includes(t)), 'nouveau commit dans le chantier : tous les tests sont rejoués', JSON.stringify(rejoues3));
  }
} catch (e) { ko++; console.log('  ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
