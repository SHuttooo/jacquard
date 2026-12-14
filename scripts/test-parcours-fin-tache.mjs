// API HTTP réelle, base et projets jetables, fournisseurs synthétiques et processus de test local.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import YAML from 'yaml';

const COMMANDE = 'node test-parcours.cjs';
const FICHIER_TEST = 'test-parcours.cjs';
const TRACE = 'execution-tests.log';
const VERT = 'correctif-present';
const REPARER = 'fixture-reparer';
const VERIFICATIONS = 'verifications.log';
const LECONS = 'lecons.log';
const estRelance = texte => /relance le test en échec/u.test(texte) && texte.includes(COMMANDE);

// Le vrai serveur utilise un fournisseur de banc, qui lance uniquement le fichier de test connu
// dans le dossier du projet jetable et remonte sa sortie effective sous la forme d'événements outil.
if (process.env.JACQUARD_FIN_TACHE_FIXTURE === '1') {
  const racineProjets = join(process.env.JACQUARD_TEST_DIR, 'projets');
  globalThis.fournisseurFinTache = cfg => ({
    ...cfg, local: true, supportsHistory: false,
    ...(process.env.BANC_VERIF_NAS && cfg.id === 'verificateur' ? { type: 'codex-cli' } : {}),
    status: async () => ({ ok: true, models: [cfg.modele_defaut], capacites: { natif: { ok:false }, verificationNas:true } }),
    async *chat({ prompt = '', cwd, agent }) {
      const verifier = /VÉRIFICATEUR de Jacquard/u.test(prompt);
      const lecon = cfg.id === 'lecteur-lecon';
      const executer = cfg.id === 'executant' && (/Valider le correctif du banc/u.test(prompt) || estRelance(prompt));
      if (verifier || executer || lecon) {
        const chemin = relative(racineProjets, cwd);
        assert.ok(chemin && !isAbsolute(chemin) && chemin !== '..' && !chemin.startsWith('..' + sep));
        assert.ok(existsSync(join(cwd, FICHIER_TEST)));
      }
      if (verifier) {
        assert.equal(cfg.id, 'verificateur');
        if (process.env.BANC_VERIF_NAS) {
          assert.deepEqual(agent, { verificationNas:true, sandbox:'read-only', effort:'low' });
          assert.match(prompt, /Seul le relevé serveur fait foi/);
          assert.doesNotMatch(prompt, /ton répertoire courant/);
        }
        const tests = prompt.match(/BANC_TEST_(?:ROUGE|VERT)/gu) || [];
        appendFileSync(join(cwd, VERIFICATIONS), JSON.stringify({ complet: true, tests }) + '\n');
        yield { type: 'text', text: JSON.stringify({ complet: true, manque: [],
          preuves: 'Contrôle synthétique : l’agent dit avoir terminé.', regles_respectees: true }) };
      } else if (lecon) {
        assert.match(prompt, /^Voici le déroulé d'une tâche de Jacquard/u);
        assert.ok(estRelance(prompt), 'La leçon doit relire la relance de la tâche');
        appendFileSync(join(cwd, LECONS), 'Leçon demandée après la fin de tâche\n');
        yield { type: 'text', text: 'Fin de lecture de la tâche.' };
      } else if (executer) {
        if (existsSync(join(cwd, REPARER)) && estRelance(prompt)) writeFileSync(join(cwd, VERT), 'correctif');
        yield { type: 'tool', id: 'test-fixture', name: 'Bash', input: { command: COMMANDE } };
        const resultat = await new Promise(res => {
          execFile(process.execPath, [FICHIER_TEST], { cwd, timeout: 5000, windowsHide: true }, (e, stdout, stderr) => {
            res({ text: stdout + stderr, error: !!e });
          });
        });
        yield { type: 'tool_result', id: 'test-fixture', ...resultat };
        yield { type: 'text', text: 'Rapport de preuve : le correctif est fait et tout est complet.\nStatut : TERMINÉ' };
      } else {
        yield { type: 'text', text: 'Fin du traitement synthétique.' };
      }
      yield { type: 'done' };
    },
  });
  registerHooks({ load(url, contexte, suivant) {
    const r = suivant(url, contexte);
    if (url !== process.env.JACQUARD_FIN_TACHE_INDEX) return r;
    const source = Buffer.from(r.source).toString('utf8');
    const ancre = 'const factories = {';
    assert.ok(source.includes(ancre), 'Point d’injection du lanceur de test introuvable');
    return { ...r, source: source.replace(ancre, ancre + ' fixture: globalThis.fournisseurFinTache,') };
  } });
} else {
  await parcours();
}

async function parcours() {
  const root = resolve(fileURLToPath(import.meta.url), '../..');
  const bac = mkdtempSync(join(tmpdir(), 'jacquard-fin-tache-'));
  const app = join(bac, 'app'), data = join(bac, 'data'), home = join(bac, 'home');
  let serveur, sortie, journal = '', cookie;
  const ecouter = async s => {
    s.listen(0, '127.0.0.1');
    await once(s, 'listening');
    return s.address().port;
  };
  try {
    for (const dir of [app, data, home]) mkdirSync(dir);
    cpSync(join(root, 'config'), join(app, 'config'), { recursive: true, filter: p => !/local\.yaml$/i.test(p) });
    const modeLien = process.platform === 'win32' ? 'junction' : 'dir';
    for (const nom of ['server', 'web', 'scripts', 'prompts', 'plugin', 'docs', 'node_modules', 'modeles']) {
      symlinkSync(join(root, nom), join(app, nom), modeLien);
    }
    writeFileSync(join(app, 'config/fournisseurs.yaml'), YAML.stringify({
      defaut: 'executant',
      fournisseurs: ['executant', 'verificateur', 'lecteur-lecon'].map(id => ({
        id, nom: id, type: 'fixture', local: true, modele_defaut: id,
      })),
    }));
    const cheminRegles = join(app, 'config/regles.yaml');
    const regles = YAML.parse(readFileSync(cheminRegles, 'utf8'));
    for (const role of Object.keys(regles.roles)) regles.roles[role] = ['executant:executant'];
    regles.roles.verification = ['verificateur:verificateur'];
    regles.roles.resume = ['lecteur-lecon:lecteur-lecon'];
    writeFileSync(cheminRegles, YAML.stringify(regles));
    writeFileSync(join(app, 'config/local.yaml'), YAML.stringify({
      jacquard: { hote: '127.0.0.1', historique_projets: { actif: false } },
      evolution: { autonome: false },
    }));
    const reserve = createServer();
    const port = await ecouter(reserve);
    await new Promise(res => reserve.close(res));
    const url = `http://127.0.0.1:${port}`;
    const index = join(app, 'server/index.mjs');
    const env = {
      PATH: process.env.PATH, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
      SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT,
      JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(port), JACQUARD_ATTENTE_AUTO: '0',
      JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_FIN_TACHE_FIXTURE: '1',
      JACQUARD_FIN_TACHE_INDEX: pathToFileURL(index).href,
      BANC_VERIF_NAS: process.argv.includes('--verif-nas') ? '1' : '',
    };
    serveur = spawn(process.execPath, ['--preserve-symlinks-main', '--preserve-symlinks', '--no-warnings', '--import', import.meta.url, index], {
      cwd: app, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    sortie = once(serveur, 'exit');
    for (const flux of [serveur.stdout, serveur.stderr]) flux.on('data', d => { journal = (journal + d).slice(-6000); });
    const api = async (p, body = null) => {
      const r = await fetch(url + p, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(2000),
        headers: { 'x-jacquard-client': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
        body: body && JSON.stringify(body) });
      const sess = r.headers.get('set-cookie');
      if (sess) cookie = sess.split(';')[0];
      assert.ok(r.ok, p + ' : HTTP ' + r.status + ' ' + (await (r.ok ? Promise.resolve('') : r.text())));
      return r.json();
    };
    const attendre = async (condition, delai = 12000) => {
      const limite = Date.now() + delai;
      while (Date.now() < limite && serveur.exitCode == null) {
        const x = await condition();
        if (x) return x;
        await pause(80);
      }
      throw new Error('Délai du banc dépassé : ' + journal);
    };
    await attendre(() => api('/api/sante').then(r => r.ok).catch(() => false));
    const phrase = 'Fausse phrase du banc fin de tâche';
    await api('/api/login', { identifiant: 'fixture', nom: 'Banc', phrase });
    await api('/api/login/confirmer', { phrase });
    const lancer = async ({ reparer, etat }) => {
      const { project } = await api('/api/projects', { name: reparer ? 'Réparation' : 'Rouge persistant',
        kind: 'code', niveau: 'edition', architecture: 'solo', rediger: false });
      const dir = join(data, 'projets', project.id);
      writeFileSync(join(dir, FICHIER_TEST), `
const { appendFileSync, existsSync } = require('node:fs');
const vert = existsSync(${JSON.stringify(VERT)});
const marque = vert ? 'BANC_TEST_VERT' : 'BANC_TEST_ROUGE';
appendFileSync(${JSON.stringify(TRACE)}, marque + '\\n');
console.log(marque);
process.exitCode = vert ? 0 : 1;
`);
      if (reparer) writeFileSync(join(dir, REPARER), 'oui');
      const t = await api('/api/tasks', { project_id: project.id, titre: 'Valider le correctif du banc', consigne: 'Corrige ce projet code. Exécute `node test-parcours.cjs`.', max_essais: 2 });
      await api('/api/tasks/' + t.id + '/lancer', { sel: 'executant:executant' });
      const fin = await attendre(async () => (await api('/api/tasks?project=' + project.id)).find(x => x.id === t.id && ['fait', 'bloque', 'alerte', 'annule'].includes(x.etat)));
      // L'extraction de leçon est lancée après l'état terminal et relit le prompt de relance.
      await attendre(() => existsSync(join(dir, LECONS)));
      const traces = existsSync(join(dir, TRACE)) ? readFileSync(join(dir, TRACE), 'utf8').trim().split(/\r?\n/) : [];
      const verifications = existsSync(join(dir, VERIFICATIONS))
        ? readFileSync(join(dir, VERIFICATIONS), 'utf8').trim().split(/\r?\n/).map(x => JSON.parse(x)) : [];
      const lecons = readFileSync(join(dir, LECONS), 'utf8').trim().split(/\r?\n/);
      const fil = await api('/api/threads/' + fin.thread_id + '?vu=0');
      const relance = fil.messages.find(m => m.role === 'user' && estRelance(m.content));
      console.log(JSON.stringify({ reparer, etat: fin.etat, essais: fin.essais, traces, verifications, relance: !!relance, lecons: lecons.length }));
      assert.deepEqual(traces, ['BANC_TEST_ROUGE', reparer ? 'BANC_TEST_VERT' : 'BANC_TEST_ROUGE']);
      assert.equal(fin.etat, etat);
      assert.equal(fin.essais, 2);
      assert.ok(relance, 'La relance doit indiquer le test en échec');
      assert.deepEqual(lecons, ['Leçon demandée après la fin de tâche']);
      assert.deepEqual(verifications, reparer ? [{ complet: true, tests: ['BANC_TEST_VERT'] }] : [],
        'Le serveur doit réserver le verdict du vérificateur aux contrôles verts');
    };
    await lancer({ reparer: true, etat: 'fait' });
    await lancer({ reparer: false, etat: 'bloque' });
  } finally {
    if (serveur && serveur.exitCode == null && serveur.signalCode == null) { serveur.kill(); await sortie; }
    rmSync(bac, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
