// Test des comptes et du cloisonnement, sur une instance isolée (port 7786, base temporaire). Aucun modèle n'est appelé.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-test-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7786' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
const B = 'http://127.0.0.1:7786';
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };

function client(extra = {}) {
  let cookie = '';
  return async (path, { method = 'GET', body } = {}) => {
    const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...extra, ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const j = await r.json().catch(() => ({}));
    return { status: r.status, j };
  };
}

try {
  await attendreServeur(B + '/api/login/etat');
  const A = client(), C = client(), X = client();
  check('Sans compte : API fermée', (await X('/api/projects')).status === 401);
  check('Création du compte admin', (await A('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'L’utilisateur', phrase: 'phrase de test longue' } })).status === 200);
  const moiA = (await A('/api/moi')).j;
  check('Admin : racine « jacquard »', moiA.racine === 'jacquard' && moiA.role === 'admin', JSON.stringify(moiA));
  const pA = (await A('/api/projects', { method: 'POST', body: { name: 'Projet secret A', rediger: false } })).j.project;
  check('Admin crée un projet', !!pA?.id);
  const cr = await A('/api/comptes', { method: 'POST', body: { nom: 'L’utilisateur Études', identifiant: 'etudes', phrase: 'autre phrase de test', personne: 'moi', plafond_tokens: 1000 } });
  check('Admin crée un 2e compte', cr.status === 201, JSON.stringify(cr.j));
  check('Mauvaise phrase refusée', (await C('/api/login', { method: 'POST', body: { identifiant: 'etudes', phrase: 'faux' } })).status === 401);
  check('Connexion du 2e compte', (await C('/api/login', { method: 'POST', body: { identifiant: 'etudes', phrase: 'autre phrase de test' } })).status === 200);
  const moiC = (await C('/api/moi')).j;
  check('2e compte : sa propre racine', moiC.racine && moiC.racine !== 'jacquard', moiC.racine);
  const listC = (await C('/api/projects')).j;
  check('2e compte ne voit pas les projets de l\'admin', Array.isArray(listC) && !listC.some(p => p.id === pA.id || p.id === 'jacquard'), JSON.stringify(listC.map(p => p.id)));
  check('2e compte : accès direct au projet de l\'admin refusé', (await C(`/api/projects/${pA.id}`)).status === 404);
  const tA = (await A('/api/threads', { method: 'POST', body: { project_id: pA.id } })).j;
  check('2e compte : fil de l\'admin introuvable', (await C(`/api/threads/${tA.id}`)).status === 404);
  check('2e compte : impossible de créer un fil dans le projet de l\'admin', (await C('/api/threads', { method: 'POST', body: { project_id: pA.id } })).status === 404);
  check('2e compte : impossible de créer un sous-projet chez l\'admin', (await C('/api/projects', { method: 'POST', body: { name: 'intrus', parent_id: 'jacquard', rediger: false } })).status === 403);
  check('2e compte : bourse réservée', (await C('/api/bourse/resume')).status === 403);
  check('2e compte : gestion des comptes réservée', (await C('/api/comptes')).status === 403);
  check('2e compte : base (NAS) réservée', (await C('/api/base/racines')).status === 403);
  const pC = (await C('/api/projects', { method: 'POST', body: { name: 'Projet C', rediger: false } })).j.project;
  check('2e compte crée son projet', !!pC?.id);
  check('Admin ne voit pas le projet du 2e compte dans sa liste', !(await A('/api/projects')).j.some(p => p.id === pC.id));
  check('Déconnexion', (await C('/api/login/sortir', { method: 'POST' })).status === 200 && (await C('/api/projects')).status === 401);
  // --- Fichiers du projet : liste, aperçu, protections ---
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const pdir = join(dir, 'projets', pA.id);
  mkdirSync(join(pdir, 'livrables'), { recursive: true });
  writeFileSync(join(pdir, 'livrables', 'rapport.md'), '# Rapport\n\n- point 1');
  writeFileSync(join(pdir, 'livrables', 'x.exe'), 'MZ');
  const lst = await A(`/api/projects/${pA.id}/fichiers?chemin=livrables`);
  check('Fichiers : liste du dossier', lst.status === 200 && lst.j.items.some(i => i.nom === 'rapport.md'));
  const raw = await fetch(`${B}/api/projects/${pA.id}/brut?chemin=livrables/rapport.md`, { headers: { cookie: (await (async () => { const r = await fetch(B + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify({ identifiant: 'proprio', phrase: 'phrase de test longue' }) }); return r.headers.get('set-cookie').split(';')[0]; })()) } });
  check('Fichiers : aperçu texte', raw.status === 200 && (await raw.text()).startsWith('# Rapport'));
  check('Fichiers : sortie du projet refusée', [403, 404].includes((await A(`/api/projects/${pA.id}/brut?chemin=../../jacquard.db`)).status));
  check('Fichiers : ouvrir un .exe refusé', (await A(`/api/projects/${pA.id}/ouvrir?chemin=livrables/x.exe`, { method: 'POST', body: {} })).status === (process.platform === 'win32' ? 403 : 501));
  check('Fichiers : autre compte refusé', (await C(`/api/projects/${pA.id}/fichiers`)).status === 401 || (await C(`/api/projects/${pA.id}/fichiers`)).status === 404);

  // --- Circuit d'accord : un envoi proposé n'est visible que par son propriétaire, et rien ne part sans décision ---
  const { DatabaseSync } = await import('node:sqlite');
  const tdb = new DatabaseSync(join(dir, 'jacquard.db'));
  tdb.prepare(`INSERT INTO envois(project_id, canal, destinataires, objet, texte, created_at) VALUES (?, 'autre', 'louis@exemple.fr', 'Test', 'Bonjour Louis', ?)`).run(pA.id, new Date().toISOString());
  const envs = (await A('/api/envois')).j;
  check('Envoi proposé visible par son propriétaire, en attente', envs.length === 1 && envs[0].statut === 'en_attente');
  check('Envoi invisible pour un autre compte', (await C('/api/login', { method: 'POST', body: { identifiant: 'etudes', phrase: 'autre phrase de test' } })).status === 200 && (await C('/api/envois')).j.length === 0);
  check('Autre compte ne peut pas décider', (await C(`/api/envois/${envs[0].id}`, { method: 'POST', body: { decision: 'copie' } })).status === 404);
  check('Brouillon refusé pour un canal non Gmail', (await A(`/api/envois/${envs[0].id}`, { method: 'POST', body: { decision: 'brouillon' } })).status === 400);
  check('Refus enregistré', (await A(`/api/envois/${envs[0].id}`, { method: 'POST', body: { decision: 'refuse' } })).j.statut === 'refuse');
  check('Pas de deuxième décision', (await A(`/api/envois/${envs[0].id}`, { method: 'POST', body: { decision: 'copie' } })).status === 409);
  tdb.close();

  const list = (await A('/api/comptes')).j;
  check('Plafond de tokens enregistré', list.find(u => u.identifiant === 'etudes')?.plafond_tokens === 1000);
  const u2 = list.find(u => u.identifiant === 'etudes');
  await A(`/api/comptes/${u2.id}`, { method: 'PATCH', body: { actif: false } });
  check('Compte désactivé : connexion refusée', (await C('/api/login', { method: 'POST', body: { identifiant: 'etudes', phrase: 'autre phrase de test' } })).status === 401);
  // Hors du PC (Jacquard sur le NAS, téléphone) : action sensible = phrase retapée.
  const D = client({ 'x-forwarded-for': '100.64.0.9', 'tailscale-user-login': 'proprio@exemple' });
  check('Connexion à distance', (await D('/api/login', { method: 'POST', body: { identifiant: 'proprio', phrase: 'phrase de test longue' } })).status === 200);
  const r1 = await D('/api/comptes', { method: 'POST', body: { nom: 'X', identifiant: 'xdist', phrase: 'encore une phrase test' } });
  check('Action sensible à distance : phrase demandée', r1.status === 403 && r1.j.confiance === true, JSON.stringify(r1));
  check('Mauvaise phrase de confirmation refusée', (await D('/api/login/confirmer', { method: 'POST', body: { phrase: 'faux' } })).status === 401);
  check('Bonne phrase acceptée', (await D('/api/login/confirmer', { method: 'POST', body: { phrase: 'phrase de test longue' } })).status === 200);
  check('Action sensible permise après confirmation', (await D('/api/comptes', { method: 'POST', body: { nom: 'X', identifiant: 'xdist', phrase: 'encore une phrase test' } })).status === 201);
} catch (e) { ko++; console.log('ERREUR', e.message, log.slice(-1500)); }
finally {
  srv.kill();
  await new Promise(r => setTimeout(r, 500));
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`);
  process.exit(ko ? 1 : 0);
}
