// File next qui ne reste plus bouchée (06/12/2026, audit : deux lots du 03/12, 888770a4 et ebf4993a, recopiés dans master
// sous 086a0ebd et 0aa81cd5, ont gardé 2 des 3 places pendant 3 jours ; le Pilote n'a rien pris ; Q154 écartée puis
// recréée en Q157 pour les mêmes lots ; étiquette lourd.lock.qui restée « suite de la nuit, 04:00 » à 19 h).
//   1. dejaEnServiceParPatch : branche dont les commits sont dans master sous un autre sha (git cherry) → oui, avec les sha ;
//   2. retirerDoublons : ces lots sortent de la file (« en_service »), la place est libre, l'événement porte les sha ;
//   3. pleine() : un lot qui attend « ok next » depuis plus de 24 h n'occupe plus de place (plafond dur 2 × max) ;
//   4. alerte « file pleine » : pas recréée pour les mêmes lots après un écart de l’utilisateur ; fermée avec la raison ;
//   5. lourd.sh qui : « libre » et étiquette périmée effacée quand personne ne tient le verrou.
// Base et dépôt git jetables, aucun modèle, aucun réseau. Usage : node --no-warnings scripts/test-pilote-file-bloquee.mjs
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createFileNext, rangeAPart, ATTENTE_ACCORD_MS } from '../server/file-next.mjs';
import { dejaEnServiceParPatch, createRecalageFile } from '../server/recalage-file.mjs';
import { createAlerteFilePleine } from '../server/routes-file-next.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 600)); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-file-bloquee-'));

try {
  // ---------- 1. Dépôt jetable : un lot recopié dans master par cherry-pick ----------
  const depot = join(dir, 'depot');
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: depot, env, encoding: 'utf8', windowsHide: true }).trim();
  execFileSync('git', ['init', '-q', '-b', 'master', depot], { env, windowsHide: true });
  writeFileSync(join(depot, 'a.txt'), 'a\n'); git('add', '.'); git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'chantier/888770a4');
  writeFileSync(join(depot, 'outils.txt'), 'correctif\n'); git('add', '.'); git('commit', '-q', '-m', 'Outils et feedback (03/12)');
  const lot1 = git('rev-parse', 'HEAD');
  git('checkout', '-q', 'master');
  writeFileSync(join(depot, 'b.txt'), 'b\n'); git('add', '.'); git('commit', '-q', '-m', 'autre travail sur master');
  git('cherry-pick', lot1);                               // même patch, autre sha (cas 086a0ebd)
  const copie = git('rev-parse', '--short', 'HEAD');
  git('checkout', '-q', '-b', 'chantier/neuf', 'master~1');
  writeFileSync(join(depot, 'neuf.txt'), 'neuf\n'); git('add', '.'); git('commit', '-q', '-m', 'travail neuf');
  git('checkout', '-q', 'master');

  const d1 = await dejaEnServiceParPatch({ root: depot, branche: 'chantier/888770a4', base: 'master', env });
  check('lot recopié dans master : déjà en service', d1.oui === true, JSON.stringify(d1));
  check('lot recopié : sha de master donné (copie du cherry-pick)', d1.sous.includes(copie), JSON.stringify(d1));
  const d2 = await dejaEnServiceParPatch({ root: depot, branche: 'chantier/neuf', base: 'master', env });
  check('lot avec un vrai changement : pas déjà en service', d2.oui === false, JSON.stringify(d2));
  const d3 = await dejaEnServiceParPatch({ root: depot, branche: 'chantier/inconnue', base: 'master', env });
  check('branche inconnue : non (jamais retirée par erreur)', d3.oui === false);

  // ---------- 2. File : retirerDoublons ----------
  const db = openDb(join(dir, 'f.db'));
  const proj = db.createProject({ name: 'Jacquard essai', niveau: 'edition' });
  const fil = () => db.createThread({ project_id: proj.id, title: 'Lot' }).id;
  let horloge = Date.parse('2026-12-03T19:36:00Z');
  const f = createFileNext({ db, maintenant: () => horloge });
  const l1 = f.proposerVert({ titre: 'Corriger les bugs d\'outils du 03/12', branche: 'chantier/888770a4', commit: lot1, thread_id: fil(), project_id: proj.id, origine: 'chantier_vert' });
  const l2 = f.proposerVert({ titre: 'Travail neuf', branche: 'chantier/neuf', commit: 'x', thread_id: fil(), project_id: proj.id, origine: 'chantier_vert' });
  check('deux lots proposés d\'office', l1.ok && l2.ok, JSON.stringify([l1, l2]));
  const journal = [], evts = [];
  const rec = createRecalageFile({ fileNext: f, root: depot, base: () => 'master', journal: t => journal.push(t), emit: e => evts.push(e), relancerTests: async () => ({ ok: true }) });
  // le module lit les vraies branches du dépôt jetable (variables d'identité git inutiles en lecture)
  const sortis = await rec.retirerDoublons({ dejaEnService: (l, b) => dejaEnServiceParPatch({ root: depot, branche: l.branche, base: b, env }) });
  check('retirerDoublons : seul le lot recopié sort', sortis.length === 1 && sortis[0].branche === 'chantier/888770a4', JSON.stringify(sortis));
  const vu = f.voir();
  check('lot recopié : « en_service » avec « déjà en service sous <sha> »', vu.finis.some(l => l.branche === 'chantier/888770a4' && l.etat === 'en_service' && l.note.includes(`déjà en service sous ${copie}`)), JSON.stringify(vu.finis));
  check('lot neuf : toujours en attente', vu.lots.some(l => l.branche === 'chantier/neuf' && l.etat === 'en_attente'));
  check('journal + événement file-next avec les doublons', journal.some(t => /déjà en service sous/.test(t)) && evts.some(e => e.type === 'file-next' && e.doublons?.length === 1));

  // ---------- 3. pleine() : attente d'accord > 24 h rangée à part ----------
  const l3 = f.proposerVert({ titre: 'Lot 3', branche: 'chantier/l3', commit: 'y', thread_id: fil(), project_id: proj.id, origine: 'pilote' });
  const l4 = f.proposerVert({ titre: 'Lot 4', branche: 'chantier/l4', commit: 'z', thread_id: fil(), project_id: proj.id, origine: 'pilote' });
  check('3 lots en attente d\'accord, à l\'heure de la proposition : file pleine', f.pleine().pleine === true && f.pleine().n === 3, JSON.stringify(f.pleine()));
  check('rangeAPart : pas avant 24 h', !rangeAPart({ etat: 'en_attente', accord_requis: 1, cree_le: new Date(horloge).toISOString() }, horloge + ATTENTE_ACCORD_MS - 1000));
  horloge += ATTENTE_ACCORD_MS + 60e3;
  const p = f.pleine();
  check('après 24 h sans « ok next » : plus de place prise, file non pleine', p.pleine === false && p.n === 0 && p.a_part.length === 3, JSON.stringify(p));
  for (let i = 0; i < 3; i++) f.proposerVert({ titre: `Récent ${i}`, branche: `chantier/r${i}`, commit: `c${i}`, thread_id: fil(), project_id: proj.id, origine: 'pilote' });
  check('plafond dur : 3 rangés à part + 3 récents = 6 → pleine', f.pleine().pleine === true, JSON.stringify(f.pleine()));
  check('les lots rangés à part restent visibles dans la file', f.voir().lots.length === 6);

  // ---------- 4. Alerte « file pleine » : pas de boucle Q154 → Q157 ----------
  // Table demandes (créée par server/index.mjs en service) : même forme minimale ici.
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
  const deposes = [], ecartes = [];
  let prochain = 500;
  const attente = {
    deposer: o => { const id = prochain++; db.raw.prepare(`INSERT INTO demandes (id, cle, type, titre, detail, statut, cree_le) VALUES (?, ?, 'geste', ?, ?, 'ouverte', ?)`).run(id, o.cle, o.titre, o.detail, new Date().toISOString()); deposes.push(id); return { id }; },
    ecarter: (id, { raison } = {}) => { db.raw.prepare(`UPDATE demandes SET statut = 'ecartee', reponse = ? WHERE id = ?`).run(raison ? `plus besoin (${raison})` : 'plus besoin (écarté par l’utilisateur)', id); ecartes.push({ id, raison }); return { ok: true }; },
  };
  const al = createAlerteFilePleine({ db, fileNext: f, attente });
  const a1 = al.verifier();
  check('file pleine : une demande déposée', a1.depose && deposes.length === 1, JSON.stringify(a1));
  attente.ecarter(deposes[0]);                            // l’utilisateur l'écarte (cas Q154)
  const a2 = al.verifier();
  check('mêmes lots après un écart de l’utilisateur : pas recréée (plus de Q157)', !a2.depose && deposes.length === 1 && a2.deja_ecartee === deposes[0], JSON.stringify(a2));
  f.retirer(f.pleine().a_part[0].id, { note: 'retiré par l’utilisateur (essai)' }); // la file change : autres lots
  const a3 = al.verifier();
  check('autres lots (toujours pleine) : nouvelle demande', a3.depose && deposes.length === 2, JSON.stringify(a3));
  for (const l of f.voir().lots) f.changerEtat(l.id, 'retire', { note: 'essai' });
  const a4 = al.verifier({ raison: 'lot 1 (chantier/888770a4) déjà en service sous 086a0ebd' });
  check('file redescendue : demande fermée avec le sha', a4.ecarte === deposes[1] && /déjà en service sous 086a0ebd/.test(ecartes.at(-1).raison || ''), JSON.stringify([a4, ecartes.at(-1)]));

  // ---------- 5. lourd.sh qui ----------
  const sh = spawnSync('sh', ['-c', 'command -v flock'], { encoding: 'utf8' });
  if (sh.status === 0 && sh.stdout.trim()) {
    const verrou = join(dir, 'lourd.lock'); writeFileSync(verrou, ''); writeFileSync(`${verrou}.qui`, 'chantier « suite de la nuit », depuis 2026-12-06 04:00:50, PID 173272 sur x\n');
    const r = spawnSync('sh', [join(ROOT, 'scripts', 'lourd.sh'), 'qui'], { encoding: 'utf8', env: { ...process.env, LOURD_VERROU: verrou } });
    check('lourd.sh qui : « libre » quand personne ne tient le verrou', r.stdout.trim() === 'libre', r.stdout + r.stderr);
    check('lourd.sh qui : étiquette périmée effacée', !existsSync(`${verrou}.qui`));
    const tenu = spawnSync('sh', ['-c', `exec 7>>"${verrou}"; flock -n 7; echo 'chantier « essai »' > "${verrou}.qui"; LOURD_VERROU="${verrou}" sh "${join(ROOT, 'scripts', 'lourd.sh')}" qui`], { encoding: 'utf8' });
    check('lourd.sh qui : verrou vraiment tenu → détenteur affiché, étiquette gardée', /essai/.test(tenu.stdout) && existsSync(`${verrou}.qui`), tenu.stdout + tenu.stderr);
  } else console.log('(flock absent : partie lourd.sh sautée — elle tourne sur le NAS)');
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
