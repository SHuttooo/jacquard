// Non-régression fiche 57db89bbf79d : utiliser_outil / telecharger / lire_page sur HTTP 403/404/410 distants.
// Vérifie :
//  1. Un 404/410 ne bloque que l'URL précise (et son adresse_finale), jamais tout l'hôte (même après 3 liens morts
//     ou une redirection vers un autre hôte) ; le blocage par hôte reste réservé au 403.
//  2. Une erreur avec status=404 et un message sans code HTTP mémorise bien l'URL (et adresse_finale) pour bloquer
//     le réessai en 409 sans appel réseau, et ne crée pas de faux bug harnais ; une vraie erreur interne/500 remonte.
//  3. classerErreurOutil, createFeedbackErreurs et createAutoAmelioration ignorent les 403/404/410 distants (y compris
//     multi-lignes) uniquement pour telecharger/lire_page/utiliser_outil, sans masquer les pannes d'autres outils
//     (ex. generer_image).
//  4. utiliser_outil est déballé vers le vrai nom d'outil dans feedback-erreurs et auto-amelioration (objet ou JSON string),
//     et reste « utiliser_outil » quand input.nom manque.
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
import { createCompetences } from '../server/competences.mjs';
import { createAutoAmelioration } from '../server/auto-amelioration.mjs';
import { createFeedbackErreurs, classerErreurOutil } from '../server/feedback-erreurs.mjs';
import { echecConnuTelechargement, noterEchecTelechargement, routesAgents } from '../server/routes-agents.mjs';

let ok = 0, ko = 0;
const check = (nom, cond, info = '') => {
  if (cond) { ok++; console.log('  ok  ' + nom); }
  else { ko++; console.log('  ÉCHEC ' + nom + (info ? ' — ' + info : '')); }
};

const T = mkdtempSync(join(tmpdir(), 'test-tel404-fb-'));
try {
  // 1. 404/410 mémorisés par URL (sans bloquer l'hôte) ; status en repli quand le message n'a pas le code
  console.log('1. Mémorisation 404/410 par URL (sans blocage global d\'hôte) et repli sur status');
  {
    const t0 = Date.now();
    const fil = 'fil-devine-404';
    noterEchecTelechargement(fil, 'https://marchand.example/p1', 'le site a répondu 404', t0);
    noterEchecTelechargement(fil, 'https://marchand.example/p2', 'le site a répondu 404', t0 + 100);
    noterEchecTelechargement(fil, 'https://marchand.example/p3', 'le site a répondu 410', t0 + 200);
    check('Les 3 URLs 404/410 sont individuellement bloquées',
      echecConnuTelechargement(fil, 'https://marchand.example/p1', t0 + 300)?.code === 404
      && echecConnuTelechargement(fil, 'https://marchand.example/p3', t0 + 300)?.code === 410);
    check('Après 3 URLs 404/410 distinctes : une 4e URL valide du même hôte reste permise',
      echecConnuTelechargement(fil, 'https://marchand.example/p4', t0 + 300) === null);
    check('Repli sur status=404 quand le message ne contient pas le code HTTP',
      noterEchecTelechargement(fil, 'https://marchand.example/sans-code', 'ressource introuvable', t0 + 400, 404) === 404
      && echecConnuTelechargement(fil, 'https://marchand.example/sans-code', t0 + 500)?.code === 404);
  }

  // 2. Route telecharger / lire_page : 404 sans code dans message, redirection inter-hôtes, 0 faux bug harnais
  console.log('2. Route telecharger/lire_page : status sans code, redirection inter-hôtes et remontees');
  {
    const bugs = [];
    const appelRoute = async (action, body, telechargerFn) => {
      let statut = 0, corps = null;
      const res = { statusCode: 200, setHeader() {}, end(x) { corps = JSON.parse(String(x || '{}')); } };
      const json = (r, s, o) => { statut = s; r.statusCode = s; r.end(JSON.stringify(o)); };
      await routesAgents({
        TOKEN: 'tok', ROOT: T, readBody: async () => body, ownerOf: () => 'proprio', json,
        runner: { estArrete: () => false, logActivity() {} },
        remontees: { remonter(spec) { bugs.push(spec); } },
        db: { getThread: () => null, raw: { prepare: () => ({ get: () => null }) } },
        agentQuota: () => false, existsSync: () => false, readFileSync: () => '',
        getRegles: () => ({ garde: { domaines_interdits: [] } }),
        contexte: { projectDir: () => T, journal() {} },
        environnements: null, lireDemandeGarde: () => null, estExterieur: () => false,
        telechargerFn,
      }, { headers: { 'x-jacquard-token': 'tok' } }, res, { m: 'POST', p: `/api/agent/${action}`, q: {} });
      return { status: statut, j: corps };
    };

    // Erreur avec status=404 et message sans code HTTP : mémorisée pour bloquer le réessai en 409 sans appel réseau
    let appelsSansCode = 0;
    const faux404SansCode = async () => {
      appelsSansCode++;
      throw Object.assign(new Error('ressource introuvable'), { status: 404, adresse_finale: 'https://cible.example/absent' });
    };
    const s1 = await appelRoute('lire_page', { _project: 'jacquard', _thread: 'fil-sans-code', url: 'https://depart.example/lien-mort' }, faux404SansCode);
    const s2 = await appelRoute('lire_page', { _project: 'jacquard', _thread: 'fil-sans-code', url: 'https://depart.example/lien-mort' }, faux404SansCode);
    const s3 = await appelRoute('telecharger', { _project: 'jacquard', _thread: 'fil-sans-code', url: 'https://cible.example/absent' }, faux404SansCode);
    check('Erreur status=404 sans code dans le message : 1er appel 502 avec mention HTTP 404, réessais sur départ et finale bloqués en 409',
      appelsSansCode === 1 && s1.status === 502 && /HTTP 404/.test(s1.j?.error || '') && s2.status === 409 && s3.status === 409,
      JSON.stringify({ appelsSansCode, s1, s2, s3 }));

    // Redirection inter-hôtes en 404 (même répétée 3 fois) : ne bloque pas d'autres URLs de l'hôte de départ ni d'arrivée
    let appelsRedir = 0;
    const faux404InterHotes = async ({ adresse }) => {
      appelsRedir++;
      const slug = new URL(adresse).pathname;
      if (slug === '/valide') return { fichier: 'donnees/telechargements/valide.txt', taille: 10, type: 'text/plain', page: true, adresse_finale: adresse };
      throw Object.assign(new Error('le site a répondu 404'), { status: 404, adresse_finale: `https://cible.example${slug}` });
    };
    await appelRoute('lire_page', { _project: 'jacquard', _thread: 'fil-inter-hotes', url: 'https://depart.example/a' }, faux404InterHotes);
    await appelRoute('lire_page', { _project: 'jacquard', _thread: 'fil-inter-hotes', url: 'https://depart.example/b' }, faux404InterHotes);
    await appelRoute('lire_page', { _project: 'jacquard', _thread: 'fil-inter-hotes', url: 'https://depart.example/c' }, faux404InterHotes);
    const rValideDepart = await appelRoute('lire_page', { _project: 'jacquard', _thread: 'fil-inter-hotes', url: 'https://depart.example/valide' }, faux404InterHotes);
    const rValideCible = await appelRoute('lire_page', { _project: 'jacquard', _thread: 'fil-inter-hotes', url: 'https://cible.example/valide' }, faux404InterHotes);
    check('Après 3 redirections inter-hôtes en 404 : une URL valide sur l\'hôte de départ et sur l\'hôte cible passent encore',
      appelsRedir === 5 && rValideDepart.status === 200 && rValideCible.status === 200,
      JSON.stringify({ appelsRedir, rValideDepart: rValideDepart.status, rValideCible: rValideCible.status }));

    check('HTTP 404 distant sur lire_page/telecharger ne remonte aucun faux bug harnais',
      bugs.length === 0, JSON.stringify(bugs));

    // Une erreur 500/interne non 403/404/410 continue de remonter en bug harnais
    const fauxCrash = async () => { throw new Error('erreur interne inattendue'); };
    const rCrash = await appelRoute('telecharger', { _project: 'jacquard', _thread: 'fil-route-crash', url: 'https://crash.example/x' }, fauxCrash);
    check('Erreur interne sans 403/404/410 continue de remonter dans remontees',
      rCrash.status === 502 && bugs.length === 1 && bugs[0].outil === 'telecharger', JSON.stringify({ rCrash, bugs }));
  }

  // 3. classerErreurOutil : 403/404/410 distants ignorés uniquement pour telecharger/lire_page/utiliser_outil, y compris multi-lignes
  console.log('3. Classement classerErreurOutil');
  {
    const m404 = 'téléchargement impossible : le site a répondu 404 (HTTP 404 : ne réessaie pas cette adresse, change de méthode)';
    const m403 = 'téléchargement impossible : le site a répondu 403 (refus des robots) et le navigateur sans tête n\'a pas pu lire la page : timeout (HTTP 403 : ne réessaie pas cette adresse, change de méthode)';
    const m410 = 'téléchargement impossible : le site a répondu 410 (HTTP 410 : ne réessaie pas cette adresse, change de méthode)';
    const m503_403 = 'téléchargement impossible : le site a répondu 503, et 403 au navigateur sans tête : page illisible (HTTP 403 : ne réessaie pas cette adresse, change de méthode)';
    const mMulti = 'téléchargement impossible : détail ligne 1\nligne 2 (HTTP 404 : ne réessaie pas cette adresse, change de méthode)';
    const m500 = 'téléchargement impossible : le site a répondu 500';
    check('404 distant via utiliser_outil → null (pas outil_jacquard)', classerErreurOutil('mcp__jacquard__utiliser_outil', m404) === null);
    check('403 distant via lire_page → null', classerErreurOutil('mcp__jacquard__lire_page', m403) === null);
    check('410 distant via telecharger → null', classerErreurOutil('mcp__jacquard__telecharger', m410) === null);
    check('503 puis 403 navigateur → null', classerErreurOutil('mcp__jacquard__lire_page', m503_403) === null);
    check('Message multi-lignes avec \\n avant (HTTP 404 : ...) sur lire_page → null', classerErreurOutil('mcp__jacquard__lire_page', mMulti) === null);
    check('500 distant / vraie panne → toujours classé outil_jacquard', classerErreurOutil('mcp__jacquard__telecharger', m500)?.categorie === 'outil_jacquard');
    check('Autre outil (generer_image) avec texte « téléchargement impossible : le site a répondu 404 » → NON filtré (classé outil_jacquard)',
      classerErreurOutil('mcp__jacquard__generer_image', m404)?.categorie === 'outil_jacquard');
  }

  // 4. Bus feedback-erreurs + auto-amelioration : 404 ignoré, autres outils non masqués, déballage utiliser_outil
  console.log('4. Bus : 404 ignoré sur lire_page/telecharger, conservé sur autres outils, déballage utiliser_outil');
  {
    const db = openDb(join(T, 'jacquard.db'));
    db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
    const proj = db.createProject({ name: 'Projet test', niveau: 'edition' });
    const th = db.createThread({ project_id: proj.id, title: 'Fil test' });
    const evoDir = join(T, 'evolution'); mkdirSync(evoDir, { recursive: true });
    const bus = new EventEmitter();
    const runner = { bus, emit: ev => bus.emit('ev', ev), logActivity() {} };
    const competences = createCompetences({ root: ROOT, dataDir: join(T, 'data'), db });
    const autoAm = createAutoAmelioration({ db, competences, runner, dossierEvolution: () => evoDir });
    createFeedbackErreurs({ db, autoAm, runner, dossierEvolution: () => evoDir });

    const sigAvant = db.raw.prepare('SELECT COUNT(*) n FROM auto_signaux').get().n;
    runner.emit({ type: 'tool', thread_id: th.id, project_id: proj.id, tool: { id: 'u1', name: 'mcp__jacquard__utiliser_outil', input: { nom: 'lire_page', arguments: { url: 'https://exemple.test/absent' } } } });
    runner.emit({ type: 'tool_result', thread_id: th.id, project_id: proj.id, id: 'u1', error: true, text: 'téléchargement impossible : le site a répondu 404 (HTTP 404 : ne réessaie pas cette adresse, change de méthode)' });
    runner.emit({ type: 'tool', thread_id: th.id, project_id: proj.id, tool: { id: 'u1m', name: 'mcp__jacquard__telecharger', input: { url: 'https://exemple.test/multi' } } });
    runner.emit({ type: 'tool_result', thread_id: th.id, project_id: proj.id, id: 'u1m', error: true, text: 'téléchargement impossible : erreur\ndétail (HTTP 404 : ne réessaie pas cette adresse, change de méthode)' });
    check('Bus : 404 distant (mono et multi-lignes) via lire_page/telecharger → 0 groupe feedback et 0 signal auto',
      db.raw.prepare('SELECT COUNT(*) n FROM feedback_groupes').get().n === 0
      && db.raw.prepare('SELECT COUNT(*) n FROM auto_signaux').get().n === sigAvant);

    // Autre outil (generer_image via utiliser_outil) dont le message contient « téléchargement impossible : le site a répondu 404 » → NON masqué
    runner.emit({ type: 'tool', thread_id: th.id, project_id: proj.id, tool: { id: 'u2', name: 'mcp__jacquard__utiliser_outil', input: { nom: 'generer_image', arguments: {} } } });
    runner.emit({ type: 'tool_result', thread_id: th.id, project_id: proj.id, id: 'u2', error: true, text: 'téléchargement impossible : le site a répondu 404' });
    const g2 = db.raw.prepare('SELECT outil, titre FROM feedback_groupes WHERE outil = ?').get('generer_image');
    const s2 = db.raw.prepare("SELECT cle FROM auto_signaux WHERE cle LIKE 'outil:generer_image|%'").get();
    check('Bus : panne generer_image (même avec message 404) attribuée à generer_image et NON masquée dans feedback et auto',
      !!g2 && /generer_image/.test(g2.titre) && !!s2, JSON.stringify({ g2, s2 }));

    // Vraie panne via utiliser_outil (input JSON string) → déballée vers convertir_document
    runner.emit({ type: 'tool', thread_id: th.id, project_id: proj.id, tool: { id: 'u3', name: 'utiliser_outil', input: '{"nom":"convertir_document","arguments":{}}' } });
    runner.emit({ type: 'tool_result', thread_id: th.id, project_id: proj.id, id: 'u3', error: true, text: 'libreoffice absent' });
    const g3 = db.raw.prepare('SELECT outil, titre FROM feedback_groupes WHERE outil = ?').get('convertir_document');
    check('Bus : utiliser_outil avec input JSON string déballé vers convertir_document',
      !!g3 && /convertir_document/.test(g3.titre), JSON.stringify(g3));

    // Erreur de utiliser_outil lui-même (sans input.nom) → reste utiliser_outil
    runner.emit({ type: 'tool', thread_id: th.id, project_id: proj.id, tool: { id: 'u4', name: 'mcp__jacquard__utiliser_outil', input: {} } });
    runner.emit({ type: 'tool_result', thread_id: th.id, project_id: proj.id, id: 'u4', error: true, text: 'paramètre requis manquant : nom' });
    const g4 = db.raw.prepare('SELECT outil, titre FROM feedback_groupes WHERE outil = ?').get('utiliser_outil');
    check('Bus : utiliser_outil sans input.nom reste attribué à utiliser_outil',
      !!g4 && /utiliser_outil/.test(g4.titre), JSON.stringify(g4));

    db.close?.();
  }
} finally {
  try { rmSync(T, { recursive: true, force: true }); } catch {} // Windows : base SQLite encore ouverte (EPERM), sans effet sur le résultat
}

console.log(`\n[telecharger-404-feedback] ${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
