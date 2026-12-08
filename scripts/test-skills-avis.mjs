// Avis des agents sur les skills et rôles (07/12, server/skills-avis.mjs) : noter_skill (seulement ce que le fil a
// utilisé, un avis par fil et par élément, retour ≤ 200 caractères), rappel économe (seuil 8 tours / 30 min / compaction,
// jamais deux fois de suite), note combinée l’utilisateur 70 % / agents 30 % (classement de chercher_skill), carte (« Toi »,
// « Agents », 5 derniers avis avec le fil), revue de la semaine (mal notée par les agents → amélioration « à relire »),
// stockage en base seulement (aucun fichier). Usage : node scripts/test-skills-avis.mjs
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createCompetences } from '../server/competences.mjs';
import { createRolesFils } from '../server/roles.mjs';
import { createClassement } from '../server/classement.mjs';
import { createSkillsModule } from '../server/skills-module.mjs';
import { noteCombinee, ligneAvis, POIDS, SEUIL_AVIS } from '../server/skills-avis.mjs';
import { outilsSkills, ajouterOutilsSkills } from '../server/mcp-skills.mjs';
import { agentsHtml, avisAgentsHtml, noteHtml } from '../web/skills.js';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-skills-avis-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i : JSON.stringify(i).slice(0, 500)); } };
const MIN = 60e3;
const fichiers = d => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? fichiers(p) : [p]; });

try {
  // ---------------- Pur
  check('Poids écrits : l’utilisateur 70 %, agents 30 %', POIDS.proprio === 0.7 && POIDS.agents === 0.3);
  check('Note combinée : sans avis d’agents = note de l’utilisateur ; 5/5 des agents relève, 1/5 abaisse', noteCombinee(0.6, null, 0) === 0.6 && noteCombinee(0.6, 5, 3) === 0.72 && noteCombinee(0.6, 1, 3) === 0.42);
  const ligne = ligneAvis([{ nom: 'comparatif-a', type: 'skill' }, { nom: 'codeur', type: 'role' }]);
  const tokens = Math.ceil(ligne.length / 3.5);
  console.log(`INFO ligne du rappel : ${ligne.length} caractères ≈ ${tokens} tokens, au plus une fois par seuil (${SEUIL_AVIS.tours} tours / ${SEUIL_AVIS.minutes} min)`);
  check('Ligne du rappel courte (< 70 tokens) et nomme les éléments', tokens < 70 && /noter_skill/.test(ligne) && /comparatif-a/.test(ligne) && /codeur \(rôle\)/.test(ligne), ligne);

  // ---------------- Base jetable
  const db = openDb(join(dir, 'u.db'));
  const proj = db.createProject({ name: 'Projet essai', niveau: 'edition' });
  const fil = db.createThread({ project_id: proj.id, title: 'Comparer des aspirateurs' });
  const fil2 = db.createThread({ project_id: proj.id, title: 'Autre fil' });
  const fil3 = db.createThread({ project_id: proj.id, title: 'Troisième fil' });
  const competences = createCompetences({ root: ROOT, dataDir: dir, db });
  const roles = createRolesFils({ db, root: ROOT, etats: competences.etats });
  const classement = createClassement({ db, maintenant: () => t });
  const bus = new EventEmitter();
  let t = Date.now(), connu = true;
  const ameliorations = [];
  const mod = createSkillsModule({ db, competences, roles, classement, automatique: false, rng: () => 1, maintenant: () => t, bus, outilConnu: () => connu,
    ameliorer: async o => { ameliorations.push(o); return { corps: `${o.corps}\n\nÉtape ajoutée : vérifier le prix livré.` }; } });
  competences.ecrire('jacquard', 'comparatif-a', { description: 'Quand il faut comparer des prix en détail', corps: 'Compare trois offres.', entete: { competences: 'comparatif-prix' } });
  competences.ecrire('jacquard', 'comparatif-b', { description: 'Quand il faut comparer des prix rapidement', corps: 'Compare vite.', entete: { competences: 'comparatif-prix' } });
  const role = roles.tous(null).roles.find(r => r.pour.includes('fil') && r.pour.every(p => p === 'fil'));
  const usage = (th, categorie, candidat) => classement.usage({ categorie, candidat, thread_id: th.id, project_id: proj.id, source: 'test' });
  usage(fil, 'skill', 'comparatif-a'); usage(fil, 'role', role.id);

  // noter_skill : contrôles.
  let r = mod.noterParAgent({ thread_id: fil.id, avis: [{ nom: 'comparatif-b', type: 'skill', note: 4, retour: 'bien' }] });
  check('Refusé : skill que le fil n’a pas utilisée', !r.enregistres.length && /pas utilisé/.test(r.refuses[0]?.raison), r);
  r = mod.noterParAgent({ thread_id: fil.id, avis: [{ nom: 'comparatif-a', type: 'skill', note: 7 }] });
  check('Refusé : note hors 1-5', !r.enregistres.length && /1 à 5/.test(r.refuses[0]?.raison), r);
  r = mod.noterParAgent({ thread_id: fil.id, avis: [{ nom: 'comparatif-a', type: 'skill', note: 2, retour: 'x'.repeat(400) }, { nom: role.id, type: 'role', note: 5, retour: 'rôle clair' }] });
  const ligneA = db.raw.prepare(`SELECT * FROM skills_avis_agents WHERE nom = 'comparatif-a'`).all();
  check('Plusieurs avis en un appel ; retour coupé à 200 caractères', r.enregistres.length === 2 && ligneA.length === 1 && ligneA[0].retour.length === 200, { r, n: ligneA[0]?.retour?.length });
  mod.noterParAgent({ thread_id: fil.id, avis: [{ nom: 'comparatif-a', type: 'skill', note: 4, retour: 'utile, manque le prix livré' }] });
  const l2 = db.raw.prepare(`SELECT * FROM skills_avis_agents WHERE nom = 'comparatif-a'`).all();
  check('Un avis par fil et par élément : le dernier remplace l’ancien', l2.length === 1 && l2[0].note === 4 && /prix livré/.test(l2[0].retour), l2);

  // Rappel économe.
  usage(fil2, 'skill', 'comparatif-a'); usage(fil2, 'skill', 'comparatif-b');
  check('Rappel : rien avant le seuil (fil neuf, 0 tour)', mod.avisPourTour(db.getThread(fil2.id)) === null);
  for (let i = 0; i < 8; i++) { t += 1000; db.addMessage({ thread_id: fil2.id, role: 'user', author: 'proprio', content: `tour ${i}` }); }
  t += 1000;
  const l8 = mod.avisPourTour(db.getThread(fil2.id));
  check('Rappel après 8 tours : une ligne nommant les éléments pas encore notés', /noter_skill/.test(l8 || '') && /comparatif-a/.test(l8) && /comparatif-b/.test(l8), l8);
  check('Rappel : pas deux fois de suite (seuil compté depuis la demande)', mod.avisPourTour(db.getThread(fil2.id)) === null);
  t += 31 * MIN;
  check('Rappel : de nouveau après 30 min', /noter_skill/.test(mod.avisPourTour(db.getThread(fil2.id)) || ''));
  mod.noterParAgent({ thread_id: fil2.id, avis: [{ nom: 'comparatif-a', note: 1, retour: 'oublie les frais de port' }, { nom: 'comparatif-b', note: 5, retour: 'rapide et juste' }] });
  t += 60 * MIN;
  check('Rappel : plus rien quand tout est noté', mod.avisPourTour(db.getThread(fil2.id)) === null);
  usage(fil3, 'skill', 'comparatif-a');
  check('Rappel : rien juste après la première utilisation', mod.avisPourTour(db.getThread(fil3.id)) === null);
  bus.emit('ev', { type: 'compaction', thread_id: fil3.id, etat: 'fini' });
  check('Rappel : compaction de fin de session → ligne au tour suivant', /comparatif-a/.test(mod.avisPourTour(db.getThread(fil3.id)) || ''));
  connu = false; t += 120 * MIN;
  check('Rappel : jamais si le garde ne connaît pas noter_skill', mod.avisPourTour(db.getThread(fil3.id)) === null);
  connu = true;
  db.raw.prepare(`UPDATE threads SET incognito = 1 WHERE id = ?`).run(fil3.id);
  check('Fil incognito : ni rappel ni avis', mod.avisPourTour(db.getThread(fil3.id)) === null && mod.noterParAgent({ thread_id: fil3.id, avis: [{ nom: 'comparatif-a', note: 5 }] }).enregistres.length === 0);
  db.raw.prepare(`UPDATE threads SET incognito = 0 WHERE id = ?`).run(fil3.id);
  mod.noterParAgent({ thread_id: fil3.id, avis: [{ nom: 'comparatif-a', note: 2, retour: 'trop long pour un achat simple' }] });

  // Carte et classement.
  const p = mod.page({ type: 'skill' });
  const a = p.cartes.find(c => c.nom === 'comparatif-a'), b = p.cartes.find(c => c.nom === 'comparatif-b');
  check('Carte : Agents = moyenne et nombre entier d’avis (4, 1, 2 → 2,3 sur 3)', a.agents.n === 3 && a.agents.moyenne === 2.3 && b.agents.n === 1 && b.agents.moyenne === 5, { a: a.agents, b: b.agents });
  check('Carte : 5 derniers avis avec le fil d’origine (titre, projet)', a.avis_agents.length === 3 && a.avis_agents.some(x => x.titre === 'Comparer des aspirateurs' && x.project_id === proj.id && /prix livré/.test(x.retour)), a.avis_agents);
  check('Carte : « Toi » distinct (pas d’étoiles de l’utilisateur tant qu’il n’a pas noté)', a.etoiles === null && a.avis === 0);
  check('Classement : note combinée 70/30 (agents 5/5 > agents 2,3/5)', b.note > a.note && Math.abs(b.note - noteCombinee(b.note_proprio, 5, 1)) < 1e-9, { a: a.note, b: b.note });
  check('chercher_skill : l’élément mieux noté par les agents passe devant', mod.chercher({ competence: 'comparatif-prix' }).resultats[0]?.nom === 'comparatif-b');
  mod.noter({ type: 'skill', nom: 'comparatif-a', etoiles: 5 }); mod.noter({ type: 'skill', nom: 'comparatif-a', etoiles: 5 });
  const a2 = mod.page({ type: 'skill' }).cartes.find(c => c.nom === 'comparatif-a');
  check('L’utilisateur pèse le plus : ses 5 étoiles remontent la skill malgré les agents', a2.note > a.note && a2.etoiles >= 4 && a2.agents.n === 3, { avant: a.note, apres: a2.note });

  // Rendu.
  const h = agentsHtml(a) + avisAgentsHtml(a);
  check('Rendu : « Agents : 2,3/5 · 3 avis » et dépliant « Avis des agents » avec lien vers le fil', /2,3\/5 · 3 avis/.test(h) && /Avis des agents \(3\)/.test(h) && h.includes(`#/p/${encodeURIComponent(proj.id)}/t/${encodeURIComponent(fil.id)}`), h);
  check('Rendu : « Toi » et « Agents » séparés ; sans avis d’agents, rien d’inventé', /Toi/.test(noteHtml(a)) && /pas encore d’avis/.test(agentsHtml({ agents: { n: 0, moyenne: null } })) && avisAgentsHtml({ avis_agents: [] }) === '');

  // Revue de la semaine.
  const bil = await mod.hebdo({ forcer: true });
  const rv = mod.aRelire().find(x => x.nom === 'comparatif-a' && x.genre === 'revue');
  check('Revue : mal notée par les agents (2,3/5 sur 3) signalée avec leurs retours', /mal notée par les agents/.test(rv?.raison || '') && /frais de port/.test(rv.raison), { rv, bil });
  check('Revue : amélioration réécrite à partir des retours, dans « À relire » (pas appliquée)', /frais de port/.test(ameliorations[0]?.raison || '') && /prix livré/.test(rv?.contenu?.corps || '') && !/prix livré/.test(competences.lire('jacquard', 'comparatif-a').corps), ameliorations[0]?.raison);
  check('Revue : la skill bien notée par les agents n’est pas signalée', !mod.aRelire().some(x => x.nom === 'comparatif-b' && x.genre === 'revue' && /agents/.test(x.raison || '')));

  // Stockage : base seulement.
  check('Aucun fichier d’avis écrit (tout est en base)', !fichiers(dir).some(f => /avis|retour|feedback/i.test(f.replace(dir, ''))), fichiers(dir).filter(f => !/SKILL\.md|\.db|plugin\.json|\.json$/.test(f)));

  // Outils et branchements.
  const src = "const OUTILS_JACQUARD = new Set(('lire_skill chercher_skill noter_skill').split(' '))";
  const o = outilsSkills(() => {}, { source: src }).find(x => x.name === 'noter_skill');
  check('MCP : noter_skill montré si le garde le connaît, schéma liste d’avis', o && o.inputSchema.properties.avis.type === 'array' && !outilsSkills(() => {}, { source: "new Set(('lire_skill').split(' '))" }).some(x => x.name === 'noter_skill'));
  check('MCP : noter_skill là où lire_skill est permis', ajouterOutilsSkills({ fil: ['lire_skill'], autre: ['lire_fil'] }, { source: src }).fil.includes('noter_skill'));
  const runner = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8'), idx = readFileSync(join(ROOT, 'server', 'index.mjs'), 'utf8'), ra = readFileSync(join(ROOT, 'server', 'routes-agents.mjs'), 'utf8');
  check('Branché : crochet avisSkills du tour (runner), module (index), route noter_skill', /crochets\.avisSkills\(thread\)/.test(runner) && /runner\.crochets\.avisSkills = /.test(idx) && /case 'noter_skill'/.test(ra));
  console.log(/noter_skill/.test(readFileSync(join(ROOT, 'server', 'garde.mjs'), 'utf8')) ? 'INFO garde : noter_skill connu (commit noyau présent)' : 'INFO garde : noter_skill inconnu (commit noyau à accepter)');
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
