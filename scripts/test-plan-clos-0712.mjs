// Fiche 7 (07/12) : plan du fil à la fin d'un tour.
// Cas réels : « Préparer l'exposé estimation de profondeur » (tour fini, étape « Créer le sous-projet… » avec le rond qui
// tourne) et un tour « rien à modifier » dont le plan restait dessous avec « Lire relecture, yaml v1, skills » qui tournait.
// Règles : tour fini → plus aucun rond qui tourne ; plan replié en une ligne « Plan : 4/5 faits, 1 pas fait » ; rien du
// tout s'il est entièrement fait ou si aucune étape n'a été faite ; une étape qui attend l’utilisateur reste visible, en orange.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { openDb } from '../server/db.mjs';
import { createContexte } from '../server/contexte.mjs';
import { createArchive } from '../server/archive.mjs';
import { createRunner } from '../server/runner.mjs';
import { planHtml } from '../web/plan-fil.js';
import { carteHtml } from '../web/plan-survol.js';

let ok = 0;
const cas = (nom, f) => { f(); ok++; console.log('OK  ', nom); };

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'jacquard-plan-clos-'));
process.env.JACQUARD_TEST_DIR = dir;
const db = openDb(join(dir, 'jacquard.db'));
try {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
    cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
  const regles = YAML.parse(readFileSync(join(root, 'config/regles.yaml'), 'utf8'));
  const contexte = createContexte({ root, projetsDir: join(dir, 'projets'), db, getRegles: () => regles });
  let action = () => {};
  const faux = {
    id: 'claude', nom: 'Claude fictif', type: 'faux', modele_defaut: 'sonnet', supportsHistory: false,
    status: async () => ({ ok: true }),
    async *chat() { action(); yield { type: 'text', text: 'Fin du tour.' }; yield { type: 'done' }; },
  };
  const runner = createRunner({ db, root, contexte, archive: createArchive({ localDir: join(dir, 'archive') }),
    getRegles: () => regles, getProviders: () => ({ list: [faux], byId: { claude: faux } }), token: 'test', port: 1 });
  const tour = async (titre, etapes, avant = () => {}) => {
    const thread = db.createThread({ project_id: 'jacquard', title: titre });
    action = () => { runner.planFil.agir(thread.id, { action: 'definir', etapes }); avant(thread); };
    await runner.runTurn({ thread, sel: 'claude:sonnet', text: 'Essai.', author: 'proprio' });
    return runner.planFil.lire(thread.id);
  };

  // --- Serveur : fin de tour ---
  const exposé = await tour('Préparer l\'exposé', [
    { texte: 'Lire les articles', etat: 'fait' }, { texte: 'Plan', etat: 'fait' }, { texte: 'Diapos', etat: 'fait' },
    { texte: 'Notes', etat: 'fait' }, { texte: 'Créer le sous-projet et y copier les 2 articles', etat: 'en_cours', actif: 'Création…' }]);
  cas('tour fini, 4/5 faits : l\'étape en cours devient « non_fait », jamais « en_cours »', () => {
    assert.deepEqual(exposé.items.map(i => i.etat), ['fait', 'fait', 'fait', 'fait', 'non_fait']);
    assert.equal(exposé.en_cours, 0);
  });

  const rien = await tour('Relire', [
    { texte: 'Lire relecture, yaml v1, skills', etat: 'en_cours' }, { texte: 'Corriger' }, { texte: 'Tester' }]);
  cas('tour « rien à modifier » (aucune étape faite) : le plan est retiré', () => assert.equal(rien, null));

  const attend = await tour('Question', [
    { texte: 'Lire', etat: 'fait' }, { texte: 'Demander le choix à l’utilisateur', etat: 'en_cours' }, { texte: 'Appliquer' }],
    th => db.raw.prepare(`INSERT INTO demandes(type, thread_id, titre, cree_le) VALUES ('question', ?, 'Choix', ?)`).run(th.id, new Date().toISOString()));
  cas('demande ouverte à l’utilisateur : l\'étape en cours devient « attend »', () =>
    assert.deepEqual(attend.items.map(i => i.etat), ['fait', 'attend', 'non_fait']));

  const attendSeul = await tour('Question d\'abord', [{ texte: 'Demander', etat: 'en_cours' }, { texte: 'Faire' }],
    th => db.raw.prepare(`INSERT INTO demandes(type, thread_id, titre, cree_le) VALUES ('question', ?, 'Choix', ?)`).run(th.id, new Date().toISOString()));
  cas('aucune étape faite mais une attend l’utilisateur : le plan reste', () =>
    assert.deepEqual(attendSeul.items.map(i => i.etat), ['attend', 'non_fait']));

  // --- Interface : rendu selon l'état réel (actif = un agent travaille sur ce fil) ---
  cas('tour fini : une seule ligne « Plan : 4/5 faits, 1 pas fait », sans rond qui tourne', () => {
    const h = planHtml(exposé, { actif: false, tid: 'x1' });
    assert.match(h, /Plan : 4\/5 faits, 1 pas fait/);
    assert.equal((h.match(/<li /g) || []).length, 1);
    assert.doesNotMatch(h, /pf-en_cours|aria-current/);
    assert.match(h, /Voir les étapes/);
  });
  cas('déplié après la fin : étape « pas faite », rond vide gris', () => {
    const d = planHtml(exposé, { actif: false, toutVoir: true });
    assert.equal((d.match(/pf-i pf-non_fait/g) || []).length, 1);
    assert.match(d, /Créer le sous-projet et y copier les 2 articles<\/span><span class="pf-etat">pas faite/);
    assert.doesNotMatch(d, /pf-en_cours/);
    assert.match(readFileSync(join(root, 'web/tours.css'), 'utf8'), /\.pf-non_fait \.pf-c \{ border: 1\.5px solid var\(--o-muted\)/);
  });
  cas('ancien plan resté « en cours » en base, fil au repos : aucun rond qui tourne', () => {
    const vieux = { items: [{ texte: 'A', etat: 'fait' }, { texte: 'Créer le sous-projet', etat: 'en_cours' }, { texte: 'C', etat: 'a_faire' }] };
    const h = planHtml(vieux, { actif: false });
    assert.doesNotMatch(h, /pf-en_cours|pf-a_faire/);
    assert.match(h, /Plan : 1\/3 fait, 2 pas faits/);
  });
  cas('ancien plan « rien fait » et fil au repos : rien d\'affiché', () => {
    const vieux = { items: [{ texte: 'Lire relecture, yaml v1, skills', etat: 'en_cours' }, { texte: 'B', etat: 'a_faire' }] };
    assert.equal(planHtml(vieux, { actif: false }), '');
  });
  cas('plan entièrement fait et fil au repos : il disparaît', () =>
    assert.equal(planHtml({ items: [{ texte: 'A', etat: 'fait' }, { texte: 'B', etat: 'fait' }] }, { actif: false }), ''));
  cas('étape qui attend l’utilisateur : ligne orange « t’attend »', () => {
    const h = planHtml(attend, { actif: false });
    assert.match(h, /Plan : 1\/3 fait, 1 pas fait, 1 t’attend/);
    assert.match(h, /pf-resume pf-attend/);
    assert.match(readFileSync(join(root, 'web/tours.css'), 'utf8'), /\.pf-attend \.pf-c \{ border: 1\.5px solid var\(--o-attn\)/);
  });
  cas('agent au travail : le rond qui tourne reste sur l\'étape en cours', () => {
    const h = planHtml({ items: [{ texte: 'A', etat: 'fait' }, { texte: 'B', etat: 'en_cours' }] }, { actif: true });
    assert.match(h, /pf-en_cours/);
  });
  cas('survol d\'un fil au repos : étapes visibles, « pas faite », sans rond qui tourne', () => {
    const h = carteHtml({ id: 'f', titre: 'Exposé', occupe: false, plan: { items: [{ texte: 'A', etat: 'fait' }, { texte: 'B', etat: 'en_cours' }] } });
    assert.match(h, /pas faite/);
    assert.doesNotMatch(h, /pf-en_cours/);
  });
  console.log(`${ok} OK, 0 échec(s)`);
} finally {
  db.raw.close();
  rmSync(dir, { recursive: true, force: true });
}
