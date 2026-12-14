import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { attendreServeur } from './lib-test-serveur.mjs';
import { grouperFilsDirects } from '../web/fils-groupes.js';
import { createPreuvesRoutines } from '../server/preuves-routines.mjs';
import { openDb } from '../server/db.mjs';

test('le regroupement garde les sous-arbres, les agents actifs et les autres projets visibles', () => {
  const ligne = (id, niv, etat = 'fini', kind = 'fil') => ({ t: { id, kind }, niv, etat });
  const arbre = [ligne('pilote', 0, 'inactif', 'coordinateur'), ligne('r1', 1), ligne('sous-fil', 2),
    ligne('r2', 1), ligne('actif', 2, 'en_cours'), ligne('ouvert', 1), ligne('autre1', 1), ligne('autre2', 1),
    ligne('autre3', 1), ligne('autre4', 1)];
  const opts = { projet: 'jacquard', racine: 'jacquard', ouvert: 'ouvert',
    taches: ['r1', 'r2'].map(thread_id => ({ thread_id, origine: 'routine:veille' })) };
  const r = grouperFilsDirects(arbre, opts);
  assert.deepEqual(r.principaux.map(l => l.t.id), ['pilote', 'r2', 'actif', 'ouvert', 'autre1', 'autre2', 'autre3']);
  assert.deepEqual(r.groupes.map(g => [g.id, g.nombre, g.lignes.map(l => l.t.id)]),
    [['routines', 1, ['r1', 'sous-fil']], ['directs', 1, ['autre4']]]);
  assert.equal(grouperFilsDirects(arbre, { ...opts, projet: 'projet-ordinaire' }).principaux, arbre);
  assert.equal(grouperFilsDirects(arbre, { ...opts, projet: 'jacquard-next' }).groupes.at(-1).id, 'evolution');
});

// Route réelle et base SQLite jetable, avec un fournisseur en mémoire et fetch extérieur interdit.
test('titres sans modèle, archive réversible et recherche par nom en HTTP et pour Jacquard', async t => {
  const data = mkdtempSync(join(tmpdir(), 'rangement-fils-'));
  t.after(() => rmSync(data, { force: true, recursive: true }));
  const net = createServer().listen(0, '127.0.0.1');
  await once(net, 'listening');
  const port = net.address().port;
  await new Promise(resolve => net.close(resolve));
  const base = 'http://127.0.0.1:' + port;
  const token = 'jeton-synthetique-rangement';
  const preload = `
    import { registerHooks } from 'node:module';
    const original = globalThis.fetch;
    globalThis.fetch = (url, opts) => {
      if (new URL(url).hostname !== '127.0.0.1') throw Error('Réseau sortant interdit');
      return original(url, opts);
    };
    registerHooks({ load(url, opts, next) {
      const result = next(url, opts);
      if (!url.endsWith('/server/index.mjs')) return result;
      const source = Buffer.from(result.source).toString('utf8');
      if (!source.includes('function getProviders() {')) throw Error('Point de test manquant');
      return { ...result, source: source.replace('function getProviders() {', ${JSON.stringify(`function getProviders() {
        const faux = { id: 'codex', type: 'codex-cli', modeles: ['modele-fictif'], modele_defaut: 'modele-fictif',
          async status() { return { ok: true, models: ['modele-fictif'] }; },
          async *chat({ systemPrompt }) {
            const verification = /^Tu es un vérificateur strict/.test(systemPrompt);
            yield { type: 'text', text: verification ? JSON.stringify({ complet: true, manque: [], regles_respectees: true }) : 'Réponse de test.' };
            yield { type: 'done', usage: { modele_exact: 'modele-fictif' } };
          } };
        return { list: [faux], byId: { codex: faux }, defaut: 'codex', abonnements: {}, images: {} };
      }
      function fournisseursSansTest() {`)}) };
    } });
  `;
  const child = spawn(process.execPath, ['--no-warnings', '--import', 'data:text/javascript,' + encodeURIComponent(preload), 'server/index.mjs'], {
    env: { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_TEST_REEL: '0', JACQUARD_PORT: String(port), JACQUARD_TEST_TOKEN: token, JACQUARD_ATTENTE_AUTO: '0' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const termine = once(child, 'exit');
  let logs = '';
  for (const flux of [child.stdout, child.stderr]) flux.on('data', x => { logs += x; });
  let cookie;
  async function api(p, method = 'GET', body, agent = false) {
    const headers = { 'x-jacquard-client': '1', 'content-type': 'application/json', connection: 'close' };
    if (cookie) headers.cookie = cookie;
    if (agent) headers['x-jacquard-token'] = token;
    const r = await fetch(base + p, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(3000) });
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
    const valeur = await r.json();
    assert(r.ok, JSON.stringify(valeur));
    return valeur;
  }
  async function envoyer(fil, text) {
    return api('/api/threads/' + fil + '/messages', 'POST', { text, sel: 'codex:modele-fictif' });
  }
  async function attendreFil(id, condition) {
    for (let i = 0; i < 80; i++) {
      const f = await api('/api/threads/' + id + '?vu=0');
      if (condition(f)) return f;
      await pause(125);
    }
    assert.fail('Tour attendu non terminé : ' + logs);
  }
  async function attendreTache(id) {
    for (let i = 0; i < 80; i++) {
      const taches = await api('/api/tasks?project=jacquard');
      const t = taches.find(t => t.id === id);
      if (['bloque', 'fait', 'alerte'].includes(t?.etat)) return t;
      await pause(125);
    }
    assert.fail('Tâche attendue non terminée : ' + logs);
  }
  try {
    assert(await attendreServeur(base + '/api/login/etat', { delai_s: 15 }), logs);
    await api('/api/login', 'POST', { identifiant: 'proprio', nom: 'Essai', phrase: 'Phrase synthétique complète de test' });
    const fil = await api('/api/threads', 'POST', { project_id: 'jacquard' });
    await envoyer(fil.id, 'Bonjour Jacquard !');
    const bonjour = await attendreFil(fil.id, f => f.messages.some(m => m.role === 'assistant') && !f.occupe);
    assert.equal(bonjour.thread.title, 'Nouveau fil');
    assert.equal(bonjour.copie_locale, true);
    const avantPrive = (await api('/api/lectures-locales/etat')).revision;
    await api('/api/threads/' + fil.id, 'PATCH', { incognito: true });
    assert.notEqual((await api('/api/lectures-locales/etat')).revision, avantPrive);
    assert.equal((await api('/api/threads/' + fil.id + '?vu=0')).copie_locale, false);
    await api('/api/threads/' + fil.id, 'PATCH', { incognito: false });
    await envoyer(fil.id, 'Peux-tu vérifier le rapport solaire jeudi ?');
    const titre = await attendreFil(fil.id, f => f.thread.title === 'Vérifier le rapport solaire jeudi' && !f.occupe);
    assert.equal(titre.thread.title, 'Vérifier le rapport solaire jeudi');
    const nom = 'Éclipse Boréale 538';
    await api('/api/threads/' + fil.id, 'PATCH', { title: nom });
    await envoyer(fil.id, 'Vérifie aussi la section planning.');
    const renomme = await attendreFil(fil.id, f => f.messages.some(m => m.content === 'Vérifie aussi la section planning.') && !f.occupe);
    assert.equal(renomme.thread.title, nom);
    const plan = await api('/api/agent/plan_du_fil', 'POST', { _project: 'jacquard', _thread: fil.id, action: 'titre', titre: 'Ranger le rapport solaire' }, true);
    assert.equal(plan.inchange, true);
    await api('/api/threads/' + fil.id, 'PATCH', { archive: 1 });
    const liste = await api('/api/fils-archives?projet=jacquard');
    assert(liste.fils.some(t => t.id === fil.id && t.title === nom));
    const q = 'eclipse boreale 538';
    const prive = await api('/api/threads', 'POST', { project_id: 'jacquard', incognito: true });
    await api('/api/threads/' + prive.id, 'PATCH', { title: nom, archive: 1 });
    const r = await api('/api/search?q=' + encodeURIComponent(q));
    assert.deepEqual(r.map(e => [e.thread_id, e.correspondance, e.archive]), [[fil.id, 'titre', 1]]);
    const a = await api('/api/agent/chercher', 'POST', { question: q, _project: 'jacquard' }, true);
    assert.deepEqual(a.map(e => e.thread_id), [fil.id]);

    // Données historiques : le flag a été posé sur l'ancêtre après la création.
    // Les descendants ont incognito=0/sensible=0, mais héritent de la confidentialité.
    const temoinTitre = 'Quartz descendant témoin';
    const temoinTexte = 'Le marqueur du plein texte est boussole lagune.';
    const baseTemoin = openDb(join(data, 'jacquard.db'));
    let filSensible, filIncognito, filTitrePublic, filTextePublic;
    try {
      const sensible = baseTemoin.createProject({ name: 'Racine sensible de test', sensible: 1 });
      const enfant = baseTemoin.createProject({ name: 'Enfant de test', parent_id: sensible.id });
      const descendant = baseTemoin.createProject({ name: 'Petit-enfant de test', parent_id: enfant.id });
      assert.equal(descendant.sensible, 0);
      filSensible = baseTemoin.createThread({ project_id: descendant.id, title: temoinTitre }).id;
      const intermediaire = baseTemoin.createThread({ title: 'Fil intermédiaire' });
      filIncognito = baseTemoin.createThread({ title: temoinTitre }).id;
      baseTemoin.raw.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(prive.id, intermediaire.id);
      baseTemoin.raw.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(intermediaire.id, filIncognito);
      assert.ok(baseTemoin.filDeLigneePrivee(baseTemoin.getThread(filIncognito)));
      filTitrePublic = baseTemoin.createThread({ title: temoinTitre }).id;
      filTextePublic = baseTemoin.createThread({ title: 'Fil public pour le plein texte' }).id;
      for (const id of [filSensible, filIncognito, filTextePublic]) {
        baseTemoin.addMessage({ thread_id: id, role: 'user', author: 'proprio', content: temoinTexte });
      }
    } finally { baseTemoin.raw.close(); }
    assert.equal((await api('/api/threads/' + filIncognito + '?vu=0')).copie_locale, false);
    assert.equal((await api('/api/threads/' + filSensible + '?vu=0')).copie_locale, false);
    assert.equal((await api('/api/threads/' + filTitrePublic + '?vu=0')).copie_locale, true);
    const listeRacine = await api('/api/projects/jacquard');
    assert.equal(listeRacine.fils.find(t => t.id === filIncognito).prive, true);
    for (const [question, visiblesAgent, visiblesHumain] of [
      [temoinTitre, [filTitrePublic], [filTitrePublic, filSensible]],
      ['boussole lagune', [filTextePublic], [filTextePublic, filSensible]],
    ]) {
      const agent = await api('/api/agent/chercher', 'POST', { question, _project: 'jacquard' }, true);
      assert.deepEqual(agent.map(r => r.thread_id).sort(), visiblesAgent.sort());
      const humain = await api('/api/search?q=' + encodeURIComponent(question));
      assert.deepEqual(humain.map(r => r.thread_id).sort(), visiblesHumain.sort());
      assert.ok(!humain.some(r => r.thread_id === filIncognito));
    }

    await api('/api/fils/' + fil.id + '/desarchiver', 'POST', {});
    const restaure = await api('/api/threads/' + fil.id + '?vu=0');
    assert.equal(restaure.thread.archive, 0);
    assert.equal(restaure.thread.title, nom);
    assert(restaure.messages.length >= 5);

    await t.test('les preuves serveur priment sur un vérificateur qui répond complet', async () => {
      // Vérificateur volontairement complaisant : une lecture manquante doit le tenir hors du parcours.
      const fichier = '/Brut/conversations/source-synthetique.jsonl';
      const consigne = '## Nouveautés de Brut depuis le dernier passage\n- ' + fichier + ' lignes 1 à 3';
      const db = openDb(join(data, 'jacquard.db'));
      try {
        const creer = titre => db.createTask({ project_id: 'jacquard', titre, consigne, origine: 'routine:suivi', max_essais: 1 });
        const sansPreuve = creer('Routine sans lecture');
        const lue = creer('Routine avec preuve serveur');
        createPreuvesRoutines({ dataDir: data }).lectureFichier(lue.id, fichier, { de: 1, a: 3 });

        await api('/api/tasks/' + sansPreuve.id + '/lancer', 'POST', { sel: 'codex:modele-fictif' });
        const stop = await attendreTache(sansPreuve.id);
        assert.equal(stop.etat, 'bloque');
        assert.equal(stop.essais, 1);
        const verdict = JSON.parse(stop.verdict);
        assert.equal(verdict.complet, false);
        assert.match(verdict.preuves, /^0\/1/);
        assert.match(verdict.manque[0], /source-synthetique\.jsonl/);
        const verification = db.raw.prepare("SELECT COUNT(*) AS n FROM runs WHERE kind = 'verification' AND task_id = ?");
        assert.equal(verification.get(sansPreuve.id).n, 0);
        assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM tours WHERE thread_id = ? AND kind = 'tache'").get(stop.thread_id).n, 3);

        await api('/api/tasks/' + lue.id + '/lancer', 'POST', { sel: 'codex:modele-fictif' });
        const fait = await attendreTache(lue.id);
        assert.equal(fait.etat, 'fait');
        assert.equal(verification.get(lue.id).n, 1);
      } finally { db.raw.close(); }
    });
  } finally {
    if (child.exitCode === null) { child.kill(); await termine; }
  }
});
