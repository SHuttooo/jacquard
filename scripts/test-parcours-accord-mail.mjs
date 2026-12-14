// Parcours 6. Page Messagerie et route de brouillon de production, transport mail synthétique.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright';
import { createRoutesMessagerie } from '../server/messagerie-routes.mjs';
import { empreinteEnvoi } from '../server/accords-exterieurs.mjs';

const adresse = 'destinataire@example.invalid';
const objet = 'Validation du lot synthétique';
const texte = 'Bonjour,\n\nVoici le résultat du test & sa pièce de contrôle.';
const message = { id: 'm1', fil: 'f1', de: 'Destinataire fictif <' + adresse + '>', objet,
  date: '2026-01-02T12:00:00Z', libelles: ['INBOX'], texte: 'Courrier de la boîte de test.' };
const expeditions = [];
const interdit = canal => { expeditions.push(canal); throw new Error('Sortie interdite dans le banc'); };
const gmail = {
  comptes: () => ['fixture'], existe: id => id === 'fixture', liste: () => [{ id: 'fixture', nom: 'Compte fictif' }],
  etat: () => ({ comptes: [] }), chercher: async () => [message],
  lire: async (compte, id) => { assert.equal(compte, 'fixture'); assert.equal(id, message.id); return message; },
  envoyer: () => interdit('envoi'), brouillon: () => interdit('brouillon distant'),
};
const raw = new DatabaseSync(':memory:');
raw.exec(`CREATE TABLE envois(id INTEGER PRIMARY KEY, project_id TEXT, thread_id TEXT, canal TEXT, destinataires TEXT,
  cc TEXT, objet TEXT, texte TEXT, raison TEXT, statut TEXT DEFAULT 'en_attente', resultat TEXT, created_at TEXT,
  decided_at TEXT, compte TEXT, pieces_jointes TEXT, reponse_a TEXT, empreinte TEXT)`);
const json = (res, code, data) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
const routes = createRoutesMessagerie({
  gmail, db: { raw }, owns: (_, id) => id === 'projet-fictif', emit() {}, json,
  readBody: async req => { let body = ''; for await (const chunk of req) body += chunk; return JSON.parse(body); },
  noterEmpreinte: id => {
    const e = raw.prepare('SELECT * FROM envois WHERE id = ?').get(id);
    const valeur = empreinteEnvoi(e, '.');
    raw.prepare('UPDATE envois SET empreinte = ? WHERE id = ?').run(valeur, id);
    return valeur;
  },
});
const pageHote = `<!doctype html><meta charset="utf-8"><main></main><script type="module">
  import { renderMessagerie } from '/messagerie.js';
  const api = async (path, opts = {}) => {
    const r = await fetch(path, { ...opts, headers: { 'content-type': 'application/json' }, body: JSON.stringify(opts.body) });
    const result = await r.json(); if (!r.ok) throw Error(result.error); return result;
  };
  const esc = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  await renderMessagerie(document.querySelector('main'), { api, esc, toast() {} });
</script>`;
const moduleWeb = readFileSync(new URL('../web/messagerie.js', import.meta.url));
const serveur = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/') { res.setHeader('content-type', 'text/html;charset=utf-8'); return res.end(pageHote); }
    if (url.pathname === '/relire-mail.js') { res.setHeader('content-type', 'text/javascript'); return res.end(readFileSync(new URL('../web/relire-mail.js', import.meta.url))); }
    if (url.pathname === '/messagerie.js') { res.setHeader('content-type', 'text/javascript'); return res.end(moduleWeb); }
    if (url.pathname.startsWith('/api/envois/')) return interdit('décision HTTP');
    // Identifiant de rôle réservé par la route ; aucune session ni identité du poste.
    if (await routes(req, res, url, { id: 'proprio', racine: 'projet-fictif' })) return;
    json(res, 404, {});
  } catch (e) { json(res, 500, { error: e.message }); }
});
let browser;
try {
  await new Promise((ok, ko) => { serveur.once('error', ko); serveur.listen(0, '127.0.0.1', ok); });
  const origine = 'http://127.0.0.1:' + serveur.address().port;
  browser = await chromium.launch({ headless: true, executablePath: process.env.PW_CHROME || undefined,
    args: ['--disable-background-networking', '--disable-component-update', '--proxy-server=http://127.0.0.1:1',
      '--proxy-bypass-list=127.0.0.1', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const sorties = [];
  await ctx.route('**/*', route => {
    if (new URL(route.request().url()).origin === origine) return route.continue();
    sorties.push(route.request().url()); return route.abort();
  });
  const page = await ctx.newPage();
  await page.goto(origine);
  await page.getByText(objet, { exact: true }).click();
  await page.locator('.ms-corps').getByText(message.texte, { exact: true }).waitFor();
  await page.locator('#ms-texte').fill(texte);
  await page.locator('#ms-citer').uncheck();
  await page.getByRole('button', { name: 'Préparer le brouillon' }).click();
  const carte = page.locator('.ms-brouillon');
  await carte.getByText('à valider', { exact: true }).waitFor();
  assert.equal(await carte.locator('[data-champ=destinataires]').inputValue(), adresse);
  assert.equal(await carte.locator('[data-champ=objet]').inputValue(), 'Re: ' + objet);
  assert.equal(await carte.locator('[data-champ=texte]').inputValue(), texte);
  assert.ok(await carte.getByRole('button', { name: 'Envoyer…' }).isVisible());
  await carte.locator('[data-dec="envoyer"]').click();
  const revue = page.getByRole('dialog');
  assert.ok((await revue.innerText()).includes(adresse));
  assert.ok((await revue.innerText()).includes(objet));
  assert.equal(await revue.locator('p').textContent(), texte);
  assert.equal(await revue.locator('input').count(), 0);
  await revue.getByText('Annuler').click();
  assert.deepEqual(expeditions, []);
  let decision;
  await page.route('**/api/envois/*', async route => {
    decision = route.request().postDataJSON();
    await route.fulfill({ json: { ok: true, resultat: 'simulation' } });
  });
  await carte.locator('[data-dec="envoyer"]').click();
  await Promise.all([page.waitForResponse(r => r.url().includes('/api/envois/')), revue.locator('[value="valider"]').click()]);
  assert.deepEqual(decision, { decision: 'envoyer', empreinte: raw.prepare('SELECT empreinte FROM envois').get().empreinte, relu: true });
  const lignes = raw.prepare('SELECT * FROM envois').all();
  assert.equal(lignes.length, 1);
  assert.equal(lignes[0].statut, 'en_attente');
  assert.equal(lignes[0].empreinte, empreinteEnvoi(lignes[0], '.'));
  await browser.close(); browser = null;
  assert.deepEqual(expeditions, []); assert.deepEqual(sorties, []);
  console.log('Parcours 6 OK : relecture, annulation et validation explicite avec empreinte. Transport simule.');
} finally {
  try { await browser?.close(); } finally {
    serveur.closeAllConnections();
    await new Promise(ok => serveur.close(ok));
    raw.close();
  }
}
