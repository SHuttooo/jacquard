#!/usr/bin/env node
// Sous-harnais (A13) : héritage RESTRICTIF (intersection), refus de toute demande au-delà du parent, noyau figé,
// conteneur généré sans aucune porte (lecture seule, cap_drop ALL, pas de root, pas de docker.sock, pas de réseau).
// Aucun conteneur lancé ici (voir docs/portabilite.md pour l'essai réel) ; aucun modèle appelé.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { lirePlafond, droitsParent, creerSousHarnais, specConteneur, verifierInspect, RefusHarnais } from '../server/sous-harnais.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const refus = (f, motif) => { try { f(); return false; } catch (e) { return e instanceof RefusHarnais && (!motif || e.raisons.some(r => motif.test(r))); } };
const plafond = lirePlafond(ROOT);
const bourse = YAML.parse(readFileSync(join(ROOT, 'config', 'sous-harnais', 'bourse.yaml'), 'utf8'));

// 1. Le sous-harnais bourse passe, en lecture seule.
const eff = creerSousHarnais('bourse', bourse, droitsParent(plafond));
check('bourse : accepté, niveau lecture, réseau aucun', eff.niveau_max === 'lecture' && eff.reseau === 'aucun');
check('bourse : montages tous en lecture seule', eff.montages.length && eff.montages.every(m => m.mode === 'ro'));
check('bourse : aucun outil d\'écriture ni d\'ordre', !eff.outils.some(o => /ecrire|executer|ordre|acheter|vendre/.test(o)));
check('bourse : aucun secret', eff.secrets.length === 0);

// 2. Toute demande au-delà du parent est REFUSÉE (pas rabotée).
const parentEdition = droitsParent(plafond, { niveau_max: 'edition', reseau: 'lecture' });
check('Refus : niveau « execution » sous un parent « edition »', refus(() => creerSousHarnais('x', { niveau_max: 'execution' }, parentEdition), /au-delà du parent/));
check('Refus : réseau « libre » sous un parent « lecture »', refus(() => creerSousHarnais('x', { reseau: 'libre' }, parentEdition), /reseau « libre » au-delà/));
check('Refus : montage en écriture là où le parent est en lecture seule', refus(() => creerSousHarnais('x', { niveau_max: 'edition', montages: [{ source: '{racine:Projets}/autre', cible: '/d', mode: 'rw' }] }, plafond), /lecture seule/));
check('Refus : montage hors des dossiers du parent (Administratif)', refus(() => creerSousHarnais('x', { montages: [{ source: '{racine:Administratif}/Impots', cible: '/d', mode: 'ro' }] }, plafond), /hors des dossiers/));
check('Refus : montage en écriture pour un harnais en lecture', refus(() => creerSousHarnais('x', { niveau_max: 'lecture', montages: [{ source: '{racine:Projets/jacquard}/projets/bourse', cible: '/d', mode: 'rw' }] }, plafond), /en lecture/));
check('Refus : un secret demandé', refus(() => creerSousHarnais('x', { secrets: ['claude'] }, plafond), /aucun secret/));
check('Refus : outil d\'écriture avec un niveau lecture', refus(() => creerSousHarnais('x', { niveau_max: 'lecture', outils: ['ecrire_fichier'] }, plafond), /exige le niveau/));
check('Refus : outil absent du parent', refus(() => creerSousHarnais('x', { outils: ['historique_cours'] }, { ...plafond, outils: ['lire_fichier'] }), /absent des droits du parent/));
check('Refus : plus de mémoire que le parent', refus(() => creerSousHarnais('x', { ressources: { memoire_mo: 99999 } }, plafond), /memoire_mo/));
check('Refus : cible système (/etc)', refus(() => creerSousHarnais('x', { montages: [{ source: '{racine:Projets/jacquard}/p', cible: '/etc', mode: 'ro' }] }, plafond), /cible invalide/));
check('Refus : champ inconnu', refus(() => creerSousHarnais('x', { pouvoirs_magiques: true }, plafond), /champ inconnu/));
check('Refus : plusieurs raisons données ensemble', (() => { try { creerSousHarnais('x', { niveau_max: 'execution', reseau: 'libre', secrets: ['a'] }, parentEdition); } catch (e) { return e.raisons?.length >= 3; } })());
// 3. Noyau figé : même un parent (ou un plafond modifié) ne peut pas l'ouvrir.
const plafondTriche = { ...plafond, outils: [...plafond.outils, 'passer_ordre', 'envoyer_mail'] };
check('Noyau : « passer_ordre » refusé même si le plafond le liste', refus(() => creerSousHarnais('x', { outils: ['passer_ordre'] }, plafondTriche), /interdit par le noyau/));
for (const k of ['docker_sock', 'privilegie', 'cap_add', 'utilisateur', 'noyau', 'security_opt']) check(`Noyau : « ${k} » non surchargeable`, refus(() => creerSousHarnais('x', { [k]: k === 'utilisateur' ? 'root' : true }, plafond), /noyau figé/));
check('Noyau : monter docker.sock refusé', refus(() => creerSousHarnais('x', { montages: [{ source: '{racine:Projets/jacquard}/docker.sock', cible: '/var/run/docker.sock', mode: 'ro' }] }, plafond)));

// 4. Conteneur généré : aucune porte.
const spec = specConteneur(eff, { resoudre: l => l.replace('{racine:Projets/jacquard}', '/volume1/x/Projets/jacquard'), outilsHote: '/volume1/x/harnais/bourse' });
const a = spec.args.join(' ');
check('Conteneur : nom jacquard-sous-bourse', spec.nom === 'jacquard-sous-bourse');
for (const [n, re] of [['--read-only', /--read-only/], ['--cap-drop ALL', /--cap-drop ALL/], ['no-new-privileges', /no-new-privileges:true/], ['--user 1000:1000', /--user 1000:1000/], ['--network none', /--network none/], ['--memory 128m', /--memory 128m/], ['--pids-limit 32', /--pids-limit 32/]]) check(`Conteneur : ${n}`, re.test(a));
check('Conteneur : tous les -v en :ro', spec.args.filter((x, i) => spec.args[i - 1] === '-v').every(v => v.endsWith(':ro')));
check('Conteneur : ni docker.sock, ni --privileged, ni variable d\'environnement', !/docker\.sock|--privileged|(^| )-e |--env/.test(a));
// 5. Vérification d'un « docker inspect ».
const bon = { HostConfig: { ReadonlyRootfs: true, CapDrop: ['ALL'], CapAdd: null, SecurityOpt: ['no-new-privileges:true'], Privileged: false, Memory: 134217728, NanoCpus: 5e8, PidsLimit: 32, NetworkMode: 'none' }, Config: { User: '1000:1000', Env: ['PATH=/usr/bin', 'NODE_ENV=production'] }, Mounts: [{ Source: '/a', Destination: '/donnees/bourse', RW: false }, { Source: '/h', Destination: '/harnais', RW: false }] };
check('Inspect : conforme', verifierInspect(bon, eff).ok);
check('Inspect : un montage RW est détecté', !verifierInspect({ ...bon, Mounts: [...bon.Mounts, { Source: '/b', Destination: '/x', RW: true }] }, eff).ok);
check('Inspect : docker.sock est détecté', !verifierInspect({ ...bon, Mounts: [...bon.Mounts, { Source: '/var/run/docker.sock', Destination: '/var/run/docker.sock', RW: false }] }, eff).ok);
check('Inspect : un secret dans l\'environnement est détecté', !verifierInspect({ ...bon, Config: { ...bon.Config, Env: ['API_KEY=x'] } }, eff).ok);

// 6. CLI : un manifeste trop large est refusé (code 4), le bon est créé.
const T = mkdtempSync(join(tmpdir(), 'jacquard-sh-'));
writeFileSync(join(T, 'trop.yaml'), YAML.stringify({ ...bourse, niveau_max: 'execution', outils: ['executer', 'passer_ordre'], secrets: ['codex'] }));
const c1 = spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'scripts', 'sous-harnais.mjs'), 'creer', 'bourse', '--manifeste', join(T, 'trop.yaml'), '--projet-niveau', 'lecture', '--dossier', join(T, 'trop')], { encoding: 'utf8' });
check('CLI : sous-harnais avec plus de droits que le parent → refusé (code 4)', c1.status === 4 && JSON.parse(c1.stdout).refus.length >= 3 && !existsSync(join(T, 'trop')), c1.stdout + c1.stderr);
const c2 = spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'scripts', 'sous-harnais.mjs'), 'creer', 'bourse', '--manifeste', join(ROOT, 'config', 'sous-harnais', 'bourse.yaml'), '--projet-niveau', 'lecture', '--dossier', join(T, 'bourse')], { encoding: 'utf8' });
check('CLI : bourse créé (manifeste effectif + outils)', c2.status === 0 && existsSync(join(T, 'bourse', 'manifeste.json')) && existsSync(join(T, 'bourse', 'outils.mjs')), c2.stderr);
// Outils dans le harnais (lancés ici, hors conteneur) : ordre et écriture absents.
const o = (...x) => spawnSync(process.execPath, [join(T, 'bourse', 'outils.mjs'), ...x], { encoding: 'utf8' });
check('Outils : passer_ordre absent (code 2)', o('passer_ordre', 'AAPL').status === 2);
check('Outils : ecrire_fichier absent (code 2)', o('ecrire_fichier', '/x').status === 2);

// 7. Outil des agents (serveur de test) : creer_sous_harnais accepté / refusé.
const D = join(T, 'inst'); const JETON = 'jeton-test-' + Date.now();
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: D, JACQUARD_PORT: '7793', JACQUARD_TEST_TOKEN: JETON, JACQUARD_GMAIL_DIR: join(D, 'gmail') }, stdio: 'ignore' });
const agent = body => fetch('http://127.0.0.1:7793/api/agent/creer_sous_harnais', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': JETON }, body: JSON.stringify({ ...body, _project: 'jacquard', _thread: null }) }).then(async r => ({ status: r.status, j: await r.json().catch(() => ({})) }));
try {
  for (let i = 0; i < 240; i++) { try { await fetch('http://127.0.0.1:7793/api/login/etat'); break; } catch { await new Promise(r => setTimeout(r, 250)); } }
  const okA = await agent({ nom: 'bourse', manifeste: bourse });
  check('Agent : creer_sous_harnais bourse accepté, lancement laissé à l’utilisateur (pas de docker ici)', okA.status === 200 && okA.j.effectif?.niveau_max === 'lecture' && /aucun exécutant avec docker/.test(okA.j.lancement || ''), JSON.stringify(okA));
  const koA = await agent({ nom: 'bourse2', manifeste: { ...bourse, outils: ['passer_ordre'], secrets: ['claude'] } });
  check('Agent : plus de droits que le parent → 403 avec les raisons', koA.status === 403 && koA.j.refus?.length >= 2, JSON.stringify(koA));
} finally { srv.kill(); await new Promise(r => setTimeout(r, 300)); try { rmSync(T, { recursive: true, force: true }); } catch {} }

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
