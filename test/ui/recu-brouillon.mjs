import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const web = new URL('../../web/', import.meta.url);
const origine = 'http://jacquard.test';
const projet = { id: 'jacquard', name: 'Projet test' };
const fil = { id: 'fil', project_id: 'jacquard', title: 'Conversation de test' };
const heure = h => '2026-12-10T' + h + ':00Z';
const messages = ['14:50', '15:30', '15:31', '15:32'].map((h, i) => ({
  id: i + 1, thread_id: fil.id, created_at: heure(h), author: 'proprio', role: 'user', content: 'Message test ' + h,
}));
const recu = { id: 21, statut: 'brouillon', thread_id: fil.id, canal: 'gmail', decided_at: heure('14:54'), objet: 'Objet témoin' };
const donnees = {
  '/api/login/etat': { connecte: true, moi: { id: 'test', role: 'admin', racine: 'jacquard', nom: 'Test' } },
  '/api/projects': [projet], '/api/projects/jacquard': { project: projet, chemin: [projet], enfants: [], fils: [], threads: [fil], tasks: [], taches: [] },
  '/api/threads/fil': { thread: fil, messages }, '/api/envois': [recu],
  '/api/recents': { fils: [], compteurs: {} }, '/api/activity': [], '/api/tasks': [], '/api/demandes': [],
  '/api/regles': { niveaux: {}, architectures: {} },
};
const navigateur = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
try {
  const page = await navigateur.newPage({ serviceWorkers: 'block' });
  let sessionOuverte = true;
  const fermetures = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origine) return route.abort();
    if (url.pathname === '/api/controle') return route.fulfill({ json: { id: 'session-test', ouverte: sessionOuverte, thread_id: fil.id } });
    if (url.pathname === '/api/controle/onglets') return route.fulfill({ json: { onglets: sessionOuverte ? [{ id: 'dernier', titre: 'Page témoin', url: 'about:blank', suivi: true }] : [] } });
    if (url.pathname === '/api/controle/nav') {
      fermetures.push(route.request().postDataJSON());
      sessionOuverte = false;
      return route.fulfill({ json: { session: { ouverte: false } } });
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: donnees[url.pathname] ?? {} });
    const nom = url.pathname.slice(1) || 'index.html';
    try { return await route.fulfill({ contentType: nom.endsWith('.js') ? 'text/javascript' : nom.endsWith('.css') ? 'text/css' : 'text/html', body: await readFile(new URL(nom, web)) }); }
    catch { return route.fulfill({ status: 404 }); }
  });
  await page.goto(origine + '/#/p/jacquard/t/fil', { waitUntil: 'domcontentloaded' });
  for (let passage = 0; passage < 2; passage++) {
    if (passage) await page.reload({ waitUntil: 'domcontentloaded' });
    const vue = page.locator('#view'), carte = vue.locator('details.envoi.fini');
    await carte.waitFor({ timeout: 8000 });
    assert.equal(await carte.count(), 1);
    assert.equal(await carte.evaluate(el => el.open), false);
    const contenu = await vue.innerText();
    const ordre = [messages[0].content, 'Brouillon créé dans Gmail', ...messages.slice(1).map(m => m.content)];
    let position = -1;
    for (const texte of ordre) { const i = contenu.indexOf(texte); assert.ok(i > position, texte); position = i; }
    await carte.locator('summary').click();
    await carte.getByText('Objet témoin', { exact: true }).waitFor();
    assert.equal(await carte.locator('[data-envoi]').count(), 0);
    const boutonNav = page.locator('#nav-direct-btn'), panneau = page.locator('#nav-pane');
    const boutonPanneau = page.locator('#top [data-act="toggle-right"]');
    if (!passage) {
      await panneau.getByRole('tab', { name: /Page témoin/ }).waitFor();
      await boutonPanneau.click();
      await panneau.waitFor({ state: 'hidden' });
      await boutonNav.click();
      await panneau.getByRole('button', { name: 'Fermer l’onglet' }).click();
      await panneau.locator('.np-ouvrir').waitFor();
      assert.deepEqual(fermetures, [{ action: 'fermer', id: 'dernier' }]);
    } else {
      await panneau.waitFor({ state: 'hidden' });
      await boutonPanneau.click();
      assert.equal(await boutonNav.getAttribute('aria-pressed'), 'false');
      await boutonNav.click();
      await panneau.locator('.np-ouvrir').waitFor();
      assert.equal(await panneau.getByRole('tab').count(), 0);
      await panneau.locator('[data-fermer-vide]').click();
      await panneau.waitFor({ state: 'hidden' });
    }
  }
  console.log('Reçu unique et replié à 14:54 entre quatre messages, avant et après rechargement.');
  console.log('Boutons Navigateur et Panneau distincts, fermeture du dernier onglet et session toujours fermée après rechargement.');
} finally { await navigateur.close(); }
