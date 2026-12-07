// Gaspillage de tokens (audit du 06/12/2026, server/gaspillage.mjs) : A filet anti-boucle des relances automatiques,
// B tâches de fond (quota hebdo, backoff des routines, vérificateur indisponible), C modèle des tours de fond,
// D mesure (tokens des tours en échec, difficulté pour tous les moteurs). Aucun appel de modèle : faux fournisseurs.
// Usage : node --no-warnings scripts/test-gaspillage-tokens.mjs
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-gaspillage-'));
process.env.JACQUARD_TEST_DIR = tmp;
const YAML = (await import('yaml')).default;
const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
const G = await imp('gaspillage.mjs');
const { openDb } = await imp('db.mjs');

// ---------- A. Compteur pur (en base) ----------
{
  const db = openDb(join(tmp, 'a.db'));
  const ra = G.createRelancesAuto({ db, reglage: () => ({ max: 3 }) });
  const th = 'fil-a';
  check('A. Message de l’utilisateur : jamais refusé', ra.avant(th, { author: 'proprio' }) === null);
  for (let i = 0; i < 3; i++) { check(`A. Relance auto ${i + 1}/3 : part`, ra.avant(th, { author: 'jacquard' }) === null); ra.apres(th, { author: 'jacquard', progres: false }); }
  const r4 = ra.avant(th, { author: 'jacquard' });
  check('A. 4e relance sans progrès : refusée, signalée une fois (premier)', r4?.refus && r4.premier && r4.n === 3 && r4.max === 3, JSON.stringify(r4));
  const r5 = ra.avant(th, { author: 'fil:x' });
  check('A. 5e (agent) : refusée sans nouveau signalement', r5?.refus && !r5.premier);
  check('A. Tour de bilan (sans outils) : passe quand même', ra.avant(th, { author: 'jacquard', bilan: true }) === null);
  check('A. Message de l’utilisateur : compteur remis à zéro', ra.avant(th, { author: 'proprio' }) === null && ra.etat(th).n === 0);
  ra.apres(th, { author: 'jacquard' }); ra.apres(th, { author: 'jacquard' }); ra.apres(th, { author: 'jacquard', progres: true });
  check('A. Un progrès remet le compte à zéro', ra.etat(th).n === 0);
  const ra2 = G.createRelancesAuto({ db, reglage: () => ({ max: 3 }) });
  ra.apres(th, { author: 'jacquard' });
  check('A. Compteur gardé en base (survit à un redémarrage)', ra2.etat(th).n === 1);
  check('A. Seuil réglable, valeurs absurdes → 3', G.reglageRelances({ max: 5 }).max === 5 && G.reglageRelances({ max: -2 }).max === 3 && G.reglageRelances({ actif: false }).actif === false);
  check('A. Le texte du journal porte le seuil', /seuil 3/.test(G.texteRelances({ n: 3, max: 3 })));
  check('A. Progrès : outil de Jacquard qui agit oui, lecture non',
    G.progresRelance({ outils: [{ name: 'mcp__jacquard__lancer_fil' }] }) && !G.progresRelance({ outils: [{ name: 'mcp__jacquard__lire_fil' }, { name: 'Read' }] }) && G.progresRelance({ prog: { progres: true } }));
}

// ---------- B. Pur ----------
{
  const { natureLimite } = await imp('fiabilite.mjs');
  const now = Date.parse('2026-12-03T10:00:00Z');
  const n1 = natureLimite('You\'ve hit your weekly limit · resets 1pm (Europe/Paris)', { maintenant: now });
  check('B. « hit your weekly limit » = quota, remise 13 h heure de Paris', n1?.type === 'quota' && new Date(n1.jusqua).toISOString() === '2026-12-03T12:00:00.000Z', JSON.stringify(n1));
  const n2 = natureLimite('You\'ve hit your weekly limit · resets Dec 7, 9am (Europe/Paris)', { maintenant: now });
  check('B. « resets Dec 7, 9am » : date comprise', n2?.type === 'quota' && new Date(n2.jusqua).toISOString() === '2026-12-07T08:00:00.000Z', JSON.stringify(n2));
  check('B. Même erreur à des heures différentes = même signature', G.signatureErreur('weekly limit · resets 1pm') === G.signatureErreur('weekly limit · resets 3pm'));
  const h = x => new Date(now - x * 3600e3).toISOString();
  const deux = [{ at: h(1), ok: false, erreur: 'hit your weekly limit · resets 1pm' }, { at: h(25), ok: false, erreur: 'hit your weekly limit · resets 2pm' }];
  const bo = G.backoffRoutine(deux, { maintenant: now });
  check('B. Routine : 2 échecs de suite avec la même erreur → en attente 6 h', bo && bo.n === 2 && Math.round((bo.jusqua - now) / 3600e3) === 5, JSON.stringify(bo));
  check('B. Routine : 1 seul échec → relancée', G.backoffRoutine(deux.slice(0, 1), { maintenant: now }) === null);
  check('B. Routine : erreurs différentes → relancée', G.backoffRoutine([deux[0], { at: h(25), ok: false, erreur: 'autre chose' }], { maintenant: now }) === null);
  check('B. Routine : dernier passage réussi → relancée', G.backoffRoutine([{ at: h(1), ok: true }, ...deux], { maintenant: now }) === null);
  check('B. Routine : 3 échecs → attente 24 h', Math.round((G.backoffRoutine([...deux, { at: h(49), ok: false, erreur: 'hit your weekly limit · resets 9am' }], { maintenant: now }).jusqua - now) / 3600e3) === 23);
  check('B. Routine : attente passée → relancée', G.backoffRoutine(deux, { maintenant: now + 7 * 3600e3 }) === null);
  check('B. Vérificateur « n\'a pas pu conclure » = indisponible (pas « incomplet »)', G.verificationIndisponible({ complet: false, manque: ['le vérificateur n\'a pas pu conclure', 'x'], _model: null }) && !G.verificationIndisponible({ complet: false, manque: ['test manquant'], _model: 'claude sonnet' }));
}

// ---------- C. Pur ----------
{
  const P = { claude: { id: 'claude', type: 'claude-cli' } };
  const ch = [{ provider: P.claude, model: 'opus' }, { provider: P.claude, model: 'sonnet' }];
  const ids = c => c.map(x => x.model).join('>');
  const r = G.chaineFond(ch, { author: 'jacquard', texte: 'Reprends le plan et lis les fichiers.' });
  check('C. Tour de fond (jacquard) : Sonnet devant, Opus en secours', r && ids(r.chain) === 'sonnet>opus', r && ids(r.chain));
  check('C. Message de l’utilisateur : inchangé', G.chaineFond(ch, { author: 'proprio', texte: 'lis' }) === null);
  check('C. Coordinateur / coordination : inchangé (plancher)', G.chaineFond(ch, { author: 'jacquard', coordinateur: true }) === null && G.chaineFond(ch, { author: 'jacquard', role: 'coordination' }) === null);
  check('C. Décision ou correctif : Opus garde la tête', G.chaineFond(ch, { author: 'fil:x', texte: 'Corrige le bug du runner' }) === null && G.chaineFond(ch, { author: 'jacquard', texte: 'Décide entre A et B' }) === null);
  check('C. Tête déjà Sonnet : inchangé', G.chaineFond(ch.slice(1), { author: 'jacquard' }) === null);
  check('C. Réglage coupé : inchangé', G.chaineFond(ch, { author: 'jacquard', reglage: { actif: false } }) === null);
}

// ---------- Runner réel, faux moteurs ----------
const { createContexte } = await imp('contexte.mjs');
const { createArchive } = await imp('archive.mjs');
const { createRunner } = await imp('runner.mjs');
const r2 = JSON.parse(JSON.stringify(regles));
const db = openDb(join(tmp, 'j.db'));
const contexte = createContexte({ root: ROOT, projetsDir: join(tmp, 'projets'), db, getRegles: () => r2 });
const appels = [];
let echouer = null; // erreur à lever au prochain appel (avec .usage éventuel)
const faux = (id, type) => ({ id, nom: id, type, local: false, modele_defaut: '', supportsHistory: false,
  status: async () => ({ ok: true }),
  async *chat({ model }) {
    appels.push(`${id}:${model || ''}`);
    if (echouer) { const e = echouer; echouer = null; throw e; }
    yield { type: 'text', text: `réponse de ${id}` }; yield { type: 'done', usage: { input_tokens: 10, output_tokens: 2 } };
  } });
const byId = { claude: faux('claude', 'faux'), antigravity: faux('antigravity', 'agy-cli') };
const getProviders = () => ({ list: Object.values(byId), byId });
const runner = createRunner({ db, archive: createArchive({ localDir: join(tmp, 'archive') }), contexte, getRegles: () => r2, getProviders, root: ROOT, token: 'x', port: 1,
  reglages: () => ({ relances_auto: { max: 3 } }) });
byId.claude.type = 'claude-cli';
const fiches = [];
runner.crochets.ficheRelances = o => { fiches.push(o); return { ok: true }; };
const attendre = ms => new Promise(r => setTimeout(r, ms));
const tour = async (th, { author = 'proprio', text = 'Salut', sel = 'auto' } = {}) => {
  for (let i = 0; i < 50 && runner.running?.has?.(th.id); i++) await attendre(100);
  const n = appels.length;
  try { await runner.runTurn({ thread: db.getThread(th.id), sel, text, author }); } catch (e) { return `ERREUR ${e.message}`; }
  return appels.slice(n).join(' ');
};

// A. runner : 3 relances automatiques sans progrès, la 4e est refusée, pause + fiche une fois.
{
  const th = db.createThread({ project_id: 'jacquard', title: 'Boucle' });
  const res = [];
  for (let i = 0; i < 3; i++) res.push(await tour(th, { author: 'jacquard', text: 'Reprends ton plan là où tu en étais.' }));
  check('A. runner : 3 relances automatiques partent', res.every(x => !/^ERREUR/.test(x)), res.join(' | '));
  const r4 = await tour(th, { author: 'jacquard', text: 'Reprends ton plan là où tu en étais.' });
  check('A. runner : 4e relance refusée (fil en pause)', /^ERREUR fil en pause/.test(r4), r4);
  check('A. runner : fil en pause_filet (carte « T\'attend »)', db.getThread(th.id).etat === 'pause_filet');
  check('A. runner : une fiche Évolution notée', fiches.length === 1 && /boucle/i.test(fiches[0].titre), JSON.stringify(fiches));
  const act = db.raw.prepare(`SELECT texte FROM activity WHERE thread_id = ? AND texte LIKE 'Filet anti-boucle%'`).all(th.id).map(x => x.texte);
  check('A. runner : seuil écrit dans le journal', act.length === 1 && /seuil 3/.test(act[0]), JSON.stringify(act));
  const r5 = await tour(th, { author: 'jacquard', text: 'Reprends.' });
  check('A. runner : 5e refusée, pas de 2e fiche', /^ERREUR/.test(r5) && fiches.length === 1);
  const r6 = await tour(th, { author: 'proprio', text: 'Vas-y, continue.' });
  check('A. runner : un message de l’utilisateur repart', !/^ERREUR/.test(r6) && runner.relancesAuto.etat(th.id).n === 0, r6);
}

// C. runner : tour de fond en auto → Sonnet ; l’utilisateur → chaîne de l’utilisateur ; choix manuel → jamais touché.
{
  const th = db.createThread({ project_id: 'jacquard', title: 'Fond' });
  const aM = await tour(th, { author: 'proprio', text: 'Salut, ça va ?' });
  const aJ = await tour(th, { author: 'jacquard', text: 'Lis le compte rendu du sous-fil et range-le.' });
  check(`C. runner : l’utilisateur → ${aM}, fond → claude:sonnet`, aJ === 'claude:sonnet' && aM !== aJ, `${aM} / ${aJ}`);
  runner.relancesAuto.remettre(th.id);
  db.raw.prepare(`UPDATE threads SET choix_modele = 'claude:opus' WHERE id = ?`).run(th.id);
  const aX = await tour(th, { author: 'jacquard', text: 'Lis le compte rendu du sous-fil et range-le.' });
  check('C. runner : choix manuel claude:opus gardé pour un tour de fond', aX === 'claude:opus', aX);
  const r = db.raw.prepare(`SELECT model, modele_exact FROM runs WHERE thread_id = ? ORDER BY id`).all(th.id);
  check('C. runner : modèle tracé dans runs', r.length >= 3 && r[1].model === 'sonnet', JSON.stringify(r));
}

// D. runner : difficulté pour tous les moteurs ; tokens d'un tour en échec quand le moteur les donne.
{
  const th = db.createThread({ project_id: 'jacquard', title: 'Mesure' });
  await tour(th, { author: 'proprio', text: 'Salut', sel: 'antigravity:gemini-4-argon' });
  await tour(th, { author: 'proprio', text: 'Fais un audit complet de l\'architecture, compare les options et analyse étape par étape en détail.' });
  const d = db.raw.prepare(`SELECT provider, difficulte, niveau FROM runs WHERE thread_id = ? ORDER BY id`).all(th.id);
  check('D. difficulté notée pour Gemini et pour Claude (colonne dédiée)', d.length === 2 && d[0].provider === 'antigravity' && d[0].difficulte === 'simple' && d[1].provider === 'claude' && d[1].difficulte === 'difficile' && d[0].niveau !== d[0].difficulte, JSON.stringify(d));
  const e = new Error('erreur du moteur après travail'); e.usage = { input_tokens: 1200, output_tokens: 34, neufs: 200, cache_tokens: 1000, cache_ecrit: 0 };
  echouer = e;
  const ar = await tour(th, { author: 'proprio', text: 'Encore', sel: 'claude:sonnet' });
  const f = db.raw.prepare(`SELECT ok, input_tokens, output_tokens, difficulte FROM runs WHERE thread_id = ? AND ok = 0 ORDER BY id DESC LIMIT 1`).get(th.id);
  check('D. tour en échec : tokens donnés par le moteur enregistrés', f && f.input_tokens === 1200 && f.output_tokens === 34 && f.difficulte, `${ar} ${JSON.stringify(f)}`);
}

// B. runner : un échec « weekly limit » d'une tâche de fond met le moteur à l'écart jusqu'à la remise, une ligne au journal.
{
  check('B. runner : Claude disponible avant', !runner.sante.misALEcart(byId.claude));
  db.addRun({ kind: 'suggestion', provider: 'claude', model: 'haiku', ok: false, erreur: 'You\'ve hit your weekly limit · resets 1pm (Europe/Paris)', duree_ms: 1 });
  db.addRun({ kind: 'contexte_projet', provider: 'claude', model: 'haiku', ok: false, erreur: 'You\'ve hit your weekly limit · resets 1pm (Europe/Paris)', duree_ms: 1 });
  const e = runner.sante.misALEcart(byId.claude);
  check('B. runner : Claude à l\'écart (quota) jusqu\'à la remise', e?.quota && e.jusqua > Date.now(), JSON.stringify(e));
  const st = await runner.sante.disponible(byId.claude);
  check('B. runner : les appels de fond suivants voient Claude indisponible', st.ok === false, JSON.stringify(st));
  const l = db.raw.prepare(`SELECT texte FROM activity WHERE texte LIKE '%quota épuisé%tâches de fond%'`).all();
  check('B. runner : une seule ligne au journal (secours nommés)', l.length === 1 && /secours/.test(l[0].texte), JSON.stringify(l));
  const n0 = appels.length;
  db.addRun({ kind: 'suggestion', provider: 'antigravity', model: 'flash', ok: false, erreur: 'erreur de contenu', duree_ms: 1 });
  check('B. runner : une erreur qui n\'est pas un quota ne met rien à l\'écart', !runner.sante.misALEcart(byId.antigravity) && appels.length === n0);
}

try { rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
