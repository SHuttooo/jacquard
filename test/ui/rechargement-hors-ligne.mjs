import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

// PW_CHROME : chemin d’Edge. PW_PLAYWRIGHT : index.mjs local si Playwright n’est pas installé dans ce worktree.
const { chromium } = await import(process.env.PW_PLAYWRIGHT ? pathToFileURL(resolve(process.env.PW_PLAYWRIGHT)).href : 'playwright');

const web = process.env.PW_WEB_SOURCE ? new URL(pathToFileURL(resolve(process.env.PW_WEB_SOURCE)).href + '/') : new URL('../../web/', import.meta.url);
const types = { js: 'text/javascript', css: 'text/css', html: 'text/html', svg: 'image/svg+xml', png: 'image/png' };
let compte = 'proprio', revision = 'r1', bloque = false;
let requetesRefusees = 0;
const horodatage = new Date().toISOString();
const projet = { id: 'jacquard', name: 'Projet témoin' };
const normal = { id: 'rap', project_id: 'jacquard', title: 'Rapport azur' };
const incognito = { id: 'prive', project_id: 'jacquard', title: 'Violet confidentiel', incognito: true, prive: true };
const sensible = { id: 'sensible', project_id: 'jacquard', title: 'Dossier sensible', prive: true };
const fils = [normal, incognito, sensible];
const tests = {
  '/api/regles': { niveaux: {}, architectures: {} },
  '/api/projects': [projet],
  '/api/projects/jacquard': { project: projet, chemin: [projet], enfants: [], fils, taches: [], donnees: [] },
  '/api/envois': [], '/api/tasks': [], '/api/demandes': [], '/api/activity': [],
  '/api/fichiers/lieux': { nas: [{ id: 'nas-test', nom: 'NAS de test', existe: true }], pc: {}, raccourcis: [] },
};
const reponseFil = fil => ({ thread: fil, copie_locale: !fil.prive, chemin: [projet], attente: [],
  messages: [{ id: fil.id, role: 'assistant', content: 'Contenu témoin ' + fil.title, created_at: horodatage, thread_id: fil.id }] });
const serveur = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (bloque) { requetesRefusees++; return req.socket.destroy(); }
  if (!u.pathname.startsWith('/api/')) {
    if (!/^\/[\w./-]*$/.test(u.pathname) || u.pathname.includes('..')) { res.writeHead(404).end(); return; }
    const p = u.pathname.slice(1) || 'index.html';
    try {
      const buf = await readFile(new URL(p, web));
      res.writeHead(200, { 'content-type': types[p.split('.').at(-1)] || 'application/octet-stream' }).end(buf);
    } catch { res.writeHead(404).end(); }
    return;
  }
  let valeur = tests[u.pathname] ?? {};
  if (u.pathname === '/api/login/etat') valeur = { connecte: true, moi: { id: compte, role: 'admin', racine: 'jacquard', nom: 'Profil fictif' } };
  if (u.pathname === '/api/lectures-locales/etat') valeur = { revision };
  if (u.pathname === '/api/recents') valeur = { fils: fils.map(f => ({ ...f, titre: f.title, projet: projet.name, activite: horodatage, etat: 'fini' })), compteurs: { fini: 3 } };
  const fil = fils.find(f => u.pathname === '/api/threads/' + f.id);
  if (fil) {
    if (req.method === 'PATCH') {
      let body = ''; for await (const chunk of req) body += chunk;
      Object.assign(fil, JSON.parse(body));
      fil.prive = !!fil.incognito;
      revision = 'r2';
      valeur = fil;
    } else valeur = reponseFil(fil);
  }
  if (u.pathname === '/api/fichiers/liste') {
    const chemin = u.searchParams.get('chemin') || '';
    valeur = { lieu: 'nas-test', chemin, copie_locale: chemin === 'projet',
      items: [{ nom: chemin === 'projet' ? 'Budget azur.txt' : 'Données confidentielles.txt', dossier: false, taille: 104 }] };
  }
  if (u.pathname === '/api/fichiers/info') valeur = { dossier: true };
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store',
    'X-Jacquard-Compte': encodeURIComponent(JSON.stringify([compte, 'admin', 'jacquard'])) }).end(JSON.stringify(valeur));
});
serveur.listen(0, '127.0.0.1');
await once(serveur, 'listening');
const origine = 'http://127.0.0.1:' + serveur.address().port;
const navigateur = await chromium.launch({
  executablePath: process.env.PW_CHROME || undefined,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
const contexte = await navigateur.newContext({ serviceWorkers: 'allow', ...(process.env.PW_MOBILE ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {}) });
const page = await contexte.newPage();
const href = hash => origine + '/' + hash;
async function h(text) {
  await page.getByRole('heading', { name: text, exact: true }).waitFor({ timeout: 8000 });
}
async function copies() {
  return page.evaluate(async () => {
    const { ouvrirHorsLigne } = await import('/lectures-locales.js');
    return await (await ouvrirHorsLigne())?.lister() || [];
  });
}
async function attendreCopie(texte) {
  for (let i = 0; i < 80; i++) {
    if (JSON.stringify(await copies()).includes(texte)) return;
    await page.waitForTimeout(100);
  }
  assert.fail('Copie absente : ' + texte);
}
try {
  await page.goto(href('#/p/jacquard/t/rap'));
  await page.locator('#view').getByText('Contenu témoin Rapport azur').waitFor();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await attendreCopie('Contenu témoin Rapport azur');

  await page.evaluate(() => { location.hash = '#/p/jacquard/t/prive'; });
  await page.locator('#view').getByText('Contenu témoin Violet confidentiel').waitFor();
  await page.evaluate(() => { location.hash = '#/p/jacquard/t/sensible'; });
  await page.locator('#view').getByText('Contenu témoin Dossier sensible').waitFor();
  await page.evaluate(() => { location.hash = '#/fichiers/nas-test/prive'; });
  await page.getByText('Données confidentielles.txt', { exact: true }).waitFor();
  await page.evaluate(() => { location.hash = '#/fichiers/nas-test/projet'; });
  await page.getByText('Budget azur.txt', { exact: true }).waitFor();
  await attendreCopie('Budget azur.txt');
  await page.evaluate(() => { location.hash = '#/recents'; });
  await page.locator('#view').getByRole('heading', { name: 'Récents' }).waitFor();
  await attendreCopie('recents/');
  assert(!/Violet confidentiel|Dossier sensible|Données confidentielles/.test(JSON.stringify(await copies())));

  await page.evaluate(() => { location.hash = '#/p/jacquard/t/rap'; });
  await contexte.setOffline(true);
  bloque = true;
  await page.reload();
  await h('Rapport azur');
  await page.getByText('Contenu témoin Rapport azur').waitFor();
  assert.equal(await page.locator('#composer').count(), 0);
  for (const [hash, heading] of [['#/recents', 'Récents'], ['#/fichiers/nas-test/projet', 'Fichiers'], ['#/recherche', 'Recherche']]) {
    await page.goto(href(hash));
    await page.reload();
    await h(heading);
    if (heading === 'Récents') await page.getByRole('link', { name: 'Rapport azur' }).waitFor();
    if (heading === 'Fichiers') await page.getByText('Budget azur.txt').waitFor();
    if (heading === 'Recherche') {
      await page.getByRole('searchbox').fill('azur');
      await page.getByRole('link', { name: 'Rapport azur' }).waitFor();
      await page.getByRole('searchbox').fill('confidentiel');
      await page.getByText('Aucun résultat dans les copies de cet appareil.').waitFor();
    }
  }
  await page.goto(href('#/p/jacquard/t/prive'));
  await page.reload();
  await h('Conversation');
  await page.getByText('Aucune copie de cette vue sur cet appareil.').waitFor();
  assert.equal(requetesRefusees, 0, 'Toutes les requêtes réseau sont coupées par Edge pendant la lecture');
  console.log('Edge / SW / reload hors réseau : Conversation, Récents, Fichiers et Recherche OK.');

  bloque = false;
  await contexte.setOffline(false);
  await page.goto(href('#/p/jacquard/t/rap'));
  await page.reload();
  await page.locator('#view').getByText('Contenu témoin Rapport azur').waitFor();
  console.log('Retour réseau et navigation immédiate vers un autre fil OK.');
  // Le retour réseau ne doit ni quitter les copies ni imposer l'ancienne URL.
  for (let tour = 0; tour < 3; tour++) {
    await contexte.setOffline(true); bloque = true;
    await page.goto(href('#/p/jacquard/t/prive')); await page.reload();
    await page.getByText('Aucune copie de cette vue sur cet appareil.').waitFor();
    await page.evaluate(() => { window.documentTemoinRetour = 'copies-conservees'; });
    bloque = false; await contexte.setOffline(false);
    await page.waitForTimeout(200); // laisse online et une éventuelle navigation parasite se produire
    assert.equal(await page.evaluate(() => window.documentTemoinRetour), 'copies-conservees', 'online ne remplace pas le document lu');
    assert.equal(new URL(page.url()).hash, '#/p/jacquard/t/prive');
    await page.locator('#etat-reseau').getByText('Réseau disponible.', { exact: false }).waitFor();
    if (tour === 0 && process.env.CAPTURE_RETOUR) {
      mkdirSync(process.env.CAPTURE_RETOUR, { recursive: true });
      await page.screenshot({ path: resolve(process.env.CAPTURE_RETOUR, `retour-reseau-sans-navigation${process.env.PW_MOBILE ? '-mobile' : ''}.png`) });
    }
    await page.getByRole('button', { name: 'Revenir en ligne', exact: true }).click();
    await page.locator('#view').getByText('Contenu témoin Violet confidentiel').waitFor();
    assert.equal(new URL(page.url()).hash, '#/p/jacquard/t/prive', 'reprise explicite dans la vue choisie');
    await page.goto(href('#/p/jacquard/t/rap'));
    await page.locator('#view').getByText('Contenu témoin Rapport azur').waitFor();
  }
  console.log('3 retours réseau sans navigation forcée, puis reconnexion explicite dans la bonne vue OK.');
  const mutation = page.waitForResponse(r => r.url().endsWith('/api/threads/rap') && r.request().method() === 'PATCH');
  await page.keyboard.press('Control+i');
  assert((await mutation).ok());
  await page.waitForFunction(async () => {
    const { ouvrirHorsLigne } = await import('/lectures-locales.js');
    return !(await (await ouvrirHorsLigne())?.lister()).some(a => a.chemin === 'fil/rap');
  });
  assert.equal(normal.incognito, true);
  await page.evaluate(async () => { const { ouvrirHorsLigne } = await import('/lectures-locales.js'); const c = await ouvrirHorsLigne(); await c.garder('fil/a', { titre: 'Ancien profil' }, c.version()); });
  compte = 'autre';
  await page.reload();
  await page.locator('#crumbs').getByRole('button', { name: 'Rapport azur', exact: true }).waitFor();
  assert(!JSON.stringify(await copies()).includes('Ancien profil'));
  console.log('Incognito après cache, cache sensible et changement de profil OK.');
} finally {
  await navigateur.close();
  serveur.close();
}
