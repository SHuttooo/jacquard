// Évals en classes du banc réel (server/banc-classes.mjs) : classes, historique par passage, tendance par nuit,
// stabilité des scénarios, lignes du point du matin (server/routines.mjs). Sans modèle ni réseau.
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { CLASSES, classeDe, nuitDe, resumerPassage, lireHistorique, ajouterHistorique, tendance, texteTendance, stabilite } from '../server/banc-classes.mjs';
import { openDb } from '../server/db.mjs';
import { createRoutines } from '../server/routines.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-banc-classes-'));
try {
  // 1. Chaque scénario du robot a une classe (un nouveau scénario sans classe ferait « Autres » : on le voit ici).
  const robot = readFileSync(join(ROOT, 'scripts', 'banc-reel', 'robot.mjs'), 'utf8');
  const ids = [...robot.matchAll(/^scenario\('([a-z-]+)'/gm)].map(m => m[1]);
  check('Robot : tous les scénarios ont une classe', ids.length >= 10 && ids.every(id => classeDe(id) !== 'autres'), ids.filter(id => classeDe(id) === 'autres').join(','));
  check('Classes : aucun scénario dans deux classes', new Set(Object.values(CLASSES).flatMap(c => c.scenarios)).size === Object.values(CLASSES).flatMap(c => c.scenarios).length);
  check('Nuit : un passage de 02:00 compte pour la veille, un de 23:00 pour le jour même', nuitDe('2026-11-30T01:00:00Z') === '2026-11-29' && nuitDe('2026-11-29T22:00:00Z') === '2026-11-29');

  // 2. Résumé d'un passage.
  const rapport = (debut, ko = []) => ({ debut, scenarios: ['bonjour', 'pendant', 'accord', 'envoi', 'tp', 'roles', 'relancer'].map(id => ({ id, ok: !ko.includes(id) })) });
  const r = resumerPassage(rapport('2026-11-30T01:00:00Z', ['roles']), { commit: 'abc1234' });
  check('Résumé : total, réussis, commit', r.total === 7 && r.reussis === 6 && r.commit === 'abc1234');
  check('Résumé : réussite par classe', r.classes.delegation.ok === 2 && r.classes.delegation.total === 3 && r.classes.conversation.ok === 2, JSON.stringify(r.classes));

  // 3. Historique : nuits d'avant toutes vertes, dernière nuit roles en échec → tendance ↓ sur la délégation.
  const H = join(dir, 'banc-nuit', 'historique.jsonl');
  for (let j = 20; j <= 28; j++) ajouterHistorique(H, resumerPassage(rapport(`2026-11-${j}T01:30:00Z`, j === 22 ? ['tp'] : [])));
  ajouterHistorique(H, resumerPassage(rapport('2026-11-30T01:00:00Z', ['roles', 'relancer']), { commit: 'abc1234' }));
  ajouterHistorique(H, resumerPassage(rapport('2026-11-30T02:00:00Z', ['roles']), { commit: 'abc1234' }));
  writeFileSync(H, readFileSync(H, 'utf8') + 'ligne abîmée\n');
  const h = lireHistorique(H);
  check('Historique : lignes lues, ligne abîmée ignorée', h.length === 11);
  const t = tendance(h, { nuits: 7 });
  const del = t.classes.find(c => c.classe === 'delegation'), conv = t.classes.find(c => c.classe === 'conversation');
  check('Tendance : dernière nuit (29/11), 2 passages, commit', t.nuit === '2026-11-29' && t.passages === 2 && t.commit === 'abc1234' && t.reussis === 11 && t.total === 14, JSON.stringify({ n: t.nuit, p: t.passages, r: t.reussis, tt: t.total }));
  check('Tendance : délégation en baisse (50 % contre les nuits d’avant)', del.taux === 50 && del.sens === '↓' && del.avant > 90, JSON.stringify(del));
  check('Tendance : conversation stable', conv.taux === 100 && conv.sens === '=', JSON.stringify(conv));
  check('Stabilité : roles « passe souvent » sur 8 nuits, tp aussi (un échec), bonjour « passe toujours »', t.scenarios.roles.stabilite === 'passe souvent' && t.scenarios.tp.stabilite === 'passe souvent' && t.scenarios.bonjour.stabilite === 'passe toujours', JSON.stringify(t.scenarios.roles));
  check('Stabilité : moins de 3 passages = trop tôt ; moins de 2 sur 3 = fragile', stabilite({ ok: 1, total: 2 }) === 'trop tôt' && stabilite({ ok: 1, total: 3 }) === 'fragile');
  const txt = texteTendance(t, { maintenant: Date.parse('2026-11-30T07:00:00Z') });
  check('Texte du matin : réussite, classes, tendance, stabilité', txt && /11\/14 scénarios réussis/.test(txt[0]) && /Délégation et rôles 50 % ↓ \(avant/.test(txt[0]) && /code abc1234/.test(txt[0]) && /passent souvent/.test(txt[1] || ''), JSON.stringify(txt));
  check('Texte du matin : rien si le dernier passage a plus de 36 h', texteTendance(t, { maintenant: Date.parse('2026-12-03T07:00:00Z') }) === null);
  check('Historique vide : pas de tendance', tendance([]) === null && texteTendance(null) === null);

  // 4. Ligne de commande (celle de lancer.sh).
  const rap = join(dir, 'rapport.json'); writeFileSync(rap, JSON.stringify(rapport('2026-11-30T03:00:00Z')));
  const out = execFileSync(process.execPath, [join(ROOT, 'server', 'banc-classes.mjs'), 'ajouter', rap, H, 'def5678'], { encoding: 'utf8' });
  check('Ligne de commande « ajouter » : une ligne de plus, avec le commit', /7\/7/.test(out) && lireHistorique(H).at(-1).commit === 'def5678', out);

  // 5. Point du matin : la tendance du banc y figure (aucun modèle appelé).
  const rootR = join(dir, 'racine'); mkdirSync(join(rootR, 'config'), { recursive: true }); mkdirSync(join(rootR, 'data', 'banc-nuit'), { recursive: true });
  writeFileSync(join(rootR, 'data', 'banc-nuit', 'historique.jsonl'), readFileSync(H, 'utf8').replace(/2026-11-30T0[123]/g, m => m.replace('2026-11-30', new Date().toISOString().slice(0, 10))));
  writeFileSync(join(rootR, 'config', 'routines.yaml'), 'routines:\n  - id: matin\n    nom: Point du matin\n    quand: tous les jours 07:30\n    type: point_du_matin\n');
  const db = openDb(join(dir, 'jacquard.db'));
  db.createThread({ project_id: 'jacquard', title: 'Conversation principale', kind: 'coordinateur' });
  const runner = { emit() {}, logActivity() {}, runTask() {} };
  const avant = process.env.JACQUARD_TEST_DIR; process.env.JACQUARD_TEST_DIR = dir;
  const Rt = createRoutines({ root: rootR, db, runner, contexte: { journal() {} }, createProject: () => null, heureParis: () => ({ jour: 'lundi', date: '2026-11-30', hm: '07:30', heure: '07', jourMois: 30 }) });
  if (avant === undefined) delete process.env.JACQUARD_TEST_DIR; else process.env.JACQUARD_TEST_DIR = avant;
  await Rt.lancer('matin');
  const coord = db.coordinatorThread('jacquard');
  const m = db.raw.prepare(`SELECT content FROM messages WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(coord.id)?.content || '';
  check('Point du matin : réussite du banc par classe et tendance', /Point du matin/.test(m) && /Banc réel \(nuit du/.test(m) && /Par classe : /.test(m), m);
  db.raw.close();
  check('Fichier d’historique non élagué par le point du matin', existsSync(join(rootR, 'data', 'banc-nuit', 'historique.jsonl')));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
