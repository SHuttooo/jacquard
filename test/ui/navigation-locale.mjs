// Navigation réelle avec un réseau entièrement simulé. Le serveur lent ne peut
// répondre qu'après l'assertion de premier affichage.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const web = new URL('../../web/', import.meta.url);
const origine = 'http://jacquard.test';
const shell = await readFile(new URL('sw.js', web), 'utf8');
assert(shell.includes("'/architecture-fil.js'"));
assert(shell.includes("'/fils-groupes.js'"));
const navigateur = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
try {
  const contexte = await navigateur.newContext({ serviceWorkers: 'block' });
  const page = await contexte.newPage();
  const erreurs = [];
  page.on('pageerror', e => erreurs.push(e.message));
  let version = 'Version locale', compte = 'proprio', revision = 'rev-1', attente = null;
  const projet = { id: 'jacquard', name: 'Projet test' };
  const fils = [
    { id: 'parent', project_id: 'jacquard', title: 'Rapport mensuel', stade: 'fait', activite: new Date().toISOString() },
    { id: 'enfant', project_id: 'jacquard', parent_thread_id: 'parent', title: 'Vérifier les sources', stade: 'travaille', activite: new Date().toISOString() },
    { id: 'orphelin', project_id: 'jacquard', parent_thread_id: 'masque', title: 'Relire le devis', stade: 'prevu' },
  ];
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url()), chemin = url.pathname;
    if (url.origin !== origine) return route.abort();
    if (!chemin.startsWith('/api/')) {
      const nom = chemin.slice(1) || 'index.html';
      const type = nom.endsWith('.js') ? 'text/javascript' : nom.endsWith('.css') ? 'text/css' : 'text/html';
      try { return await route.fulfill({ contentType: type, body: await readFile(new URL(nom, web)) }); }
      catch { return route.fulfill({ status: 404 }); }
    }
    const headers = { 'X-Jacquard-Compte': encodeURIComponent(JSON.stringify([compte, 'admin', 'jacquard'])) };
    if (chemin === '/api/images' && attente) await attente;
    const fil = fils.find(f => chemin === '/api/threads/' + f.id);
    if (fil && route.request().method() === 'PATCH') {
      Object.assign(fil, route.request().postDataJSON());
      return route.fulfill({ json: fil, headers });
    }
    const reponses = {
      '/api/lectures-locales/etat': { revision },
      '/api/login/etat': { connecte: true, moi: { id: compte, role: 'admin', racine: 'jacquard', nom: 'Test' } },
      '/api/projects': [projet], '/api/projects/jacquard': { project: projet, chemin: [projet], enfants: [], fils, taches: [], donnees: [] },
      '/api/regles': { niveaux: {}, architectures: {} }, '/api/images/fournisseurs': { fournisseurs: [], dossier: 'test' },
      '/api/images': { copie_locale: !projet.sensible, images: [{ id: 'image', prompt: version, statut: 'echec', cree_le: '2026-01-01' }] },
      '/api/recents': { fils: [], compteurs: {} }, '/api/activity': [], '/api/tasks': [], '/api/demandes': [], '/api/envois': [],
      '/api/carte': { projets: [{ ...projet, pilote: { id: 'principal', stade: 'prevu' } }], fils, taches: [], liens: { lances: [], mails: [] } },
      ...Object.fromEntries(fils.map(thread => ['/api/threads/' + thread.id, { thread, copie_locale: !thread.incognito && !projet.sensible, messages: [{ id: 21, thread_id: thread.id, role: 'assistant', content: 'Contenu témoin ' + thread.id, created_at: new Date().toISOString() }], chemin: [projet], attente: [] }])),
    };
    return route.fulfill({ json: reponses[chemin] ?? {}, headers });
  });
  const cache = () => page.evaluate(() => new Promise((ok, ko) => {
    const req = indexedDB.open('jacquard-lectures-v1', 2);
    req.onerror = () => ko(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const contenu = db.transaction('vues').objectStore('vues').getAll();
      contenu.onsuccess = () => { db.close(); ok(JSON.stringify(contenu.result)); };
      contenu.onerror = () => { db.close(); ko(contenu.error); };
    };
  }));
  async function attendreCache(texte, attendu) {
    for (let n = 0; n < 60; n++) {
      if ((await cache()).includes(texte) === attendu) return;
      await page.waitForTimeout(100);
    }
    assert.fail('L’état du cache ne correspond pas au témoin ' + texte);
  }
  await page.goto(origine + '/#/images', { waitUntil: 'domcontentloaded' });
  const carte = texte => page.locator('#view figcaption').filter({ hasText: texte });
  await carte(version).waitFor();
  await attendreCache(version, true);
  await page.evaluate(() => { location.hash = '#/recents'; });
  await page.locator('#crumbs').getByText('Récents').waitFor();
  await page.waitForTimeout(3100); // expiration de la courte fenêtre de fraîcheur
  let liberer;
  attente = new Promise(resolve => { liberer = resolve; });
  version = 'Version synchronisée';
  const debut = performance.now();
  await page.evaluate(() => { location.hash = '#/images'; });
  await carte('Version locale').waitFor({ timeout: 1500 });
  console.log('Copie affichée, requêtes bloquées :', Math.round(performance.now() - debut), 'ms');
  liberer(); attente = null;
  await carte(version).waitFor();

  compte = 'autre'; version = 'Deuxième compte';
  attente = new Promise(resolve => { liberer = resolve; });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#crumbs').getByText('Images').waitFor();
  assert.equal(await carte('Version synchronisée').count(), 0);
  await attendreCache('Version synchronisée', false);
  liberer(); attente = null;
  await carte(version).waitFor();
  console.log('Synchronisation et séparation des comptes vérifiées.');
  await page.evaluate(() => { location.hash = '#/carte/fil/parent'; });
  const branche = page.locator('#view');
  await branche.getByRole('heading', { name: 'Rapport mensuel' }).waitFor({ timeout: 5000 });
  await branche.getByRole('link', { name: 'Vérifier les sources' }).click();
  await branche.getByRole('heading', { name: 'Vérifier les sources' }).waitFor();
  await branche.getByRole('link', { name: 'Rapport mensuel' }).click();
  await branche.getByRole('heading', { name: 'Sous-fils directs (1)', exact: true }).waitFor();
  await branche.getByRole('link', { name: 'Architecture globale' }).click();
  await branche.getByRole('heading', { name: 'Architecture globale' }).waitFor({ timeout: 5000 });
  await page.evaluate(() => { location.hash = '#/carte/fil/orphelin'; });
  await branche.getByRole('navigation', { name: 'Fils parents' }).getByRole('link', { name: 'Projet test' }).click();
  await branche.getByRole('heading', { name: 'Sous-fils directs (2)', exact: true }).waitFor();
  await branche.getByRole('link', { name: 'Rapport mensuel' }).click();
  await branche.getByRole('link', { name: 'Vérifier les sources' }).click();
  await branche.getByRole('link', { name: 'Ouvrir la conversation' }).click();
  await page.locator('#crumbs').getByRole('button', { name: 'Vérifier les sources', exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/p/jacquard/t/enfant');
  await page.locator('#threads [data-thread="enfant"]').click({ button: 'right' });
  await page.getByText('Architecture du fil', { exact: true }).click();
  await branche.getByRole('heading', { name: 'Vérifier les sources' }).waitFor();
  await page.evaluate(() => { location.hash = '#/carte/fil/inexistant'; });
  await branche.getByText('Ce fil ne figure plus dans la carte de ce compte.').waitFor();
  await page.evaluate(() => { location.hash = '#/p/jacquard/t/parent'; });
  await page.locator('#view').getByText('Contenu témoin parent').waitFor();
  await attendreCache('Contenu témoin parent', true);
  const incognito = page.waitForResponse(r => r.url().endsWith('/api/threads/parent') && r.request().method() === 'PATCH');
  await page.keyboard.press('Control+i');
  assert((await incognito).ok());
  await attendreCache('Contenu témoin parent', false);
  assert.equal(fils[0].incognito, true);
  await page.evaluate(() => { location.hash = '#/p/jacquard/t/enfant'; });
  await page.locator('#view').getByText('Contenu témoin enfant').waitFor();
  await page.evaluate(() => { location.hash = '#/p/jacquard/t/parent'; });
  await page.locator('#view').getByText('Contenu témoin parent').waitFor();
  assert.equal((await cache()).includes('Rapport mensuel'), false);
  assert.equal((await cache()).includes('Contenu témoin parent'), false);

  projet.sensible = true;
  revision = 'rev-privee';
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#view').getByText('Contenu témoin parent').waitFor();
  await attendreCache('Contenu témoin enfant', false);
  await page.evaluate(() => { location.hash = '#/p/jacquard/t/enfant'; });
  await page.locator('#view').getByText('Contenu témoin enfant').waitFor();
  assert.equal((await cache()).includes('Contenu témoin enfant'), false);
  assert.equal((await cache()).includes('Projet test'), false);
  // Une écriture déjà préparée dans un autre onglet ne réintroduit pas une copie révoquée.
  const second = await page.context().newPage();
  await second.goto(origine + '/offline.html');
  await page.evaluate(async () => {
    const { lecturesLocales } = await import('/lectures-locales.js');
    const garde = await lecturesLocales(['autre', 'admin', 'jacquard'], 'rev-privee');
    const versionAncienne = garde.version();
    window.ecritureEnVol = () => garde.garder('fil/perime', { titre: 'Témoin périmé' }, versionAncienne);
  });
  await second.evaluate(async () => {
    const { lecturesLocales } = await import('/lectures-locales.js');
    const garde = await lecturesLocales(['autre', 'admin', 'jacquard'], 'rev-privee');
    await garde.vider();
  });
  await page.evaluate(() => window.ecritureEnVol());
  assert.equal((await cache()).includes('Témoin périmé'), false);
  await second.close();
  assert.deepEqual(erreurs, []);
  console.log('Cache inspecté après changement de compte, bascule incognito et mise en projet sensible.');
  console.log('Carte globale, parent, sous-fil, retour au Pilote, conversation, menu contextuel et fil absent vérifiés.');
} finally {
  await navigateur.close();
}
