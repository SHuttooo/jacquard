// Messagerie, retouches du 07/12 : retours à la ligne des mails HTML gardés ; mails automatiques (Conduiteo, banque) jamais
// « à répondre », un vrai humain (RH) toujours.
// Usage : node --test test/messagerie-retouches.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerBoite } from '../server/messages-boite.mjs';
import { htmlVersTexte, choisirCorps, texteAplati, enTetesAutomatiques, expediteurAutomatique, corpsAutomatique } from '../server/messages-modele.mjs';
import { synchroniserGmail } from '../server/messages-connecteurs.mjs';

// Notification de banque type : tables imbriquées, <div>, <br>, titres, entités, style et commentaires.
const HTML_BANQUE = `<!DOCTYPE html><html><head><title>Notification</title><style>p { color: red }</style></head>
<body><!-- en-tête --><table width="600" cellpadding="0"><tr><td><img src="https://banque.example/logo.png" alt=""></td></tr>
<tr><td><h1>Nouveaux documents &eacute;lectroniques &agrave; votre disposition</h1></td></tr>
<tr><td><p>Bonjour,</p>
<p>De nouveaux documents sont disponibles dans votre espace&nbsp;:<br>
- Relev&eacute; de compte<br>- Avis d&rsquo;op&eacute;ration</p><p></p><p></p><p></p>
<div>Connectez-vous &agrave; votre espace client pour les consulter.</div><div>Cordialement,</div><div>Votre conseiller</div></td></tr>
<tr><td style="font-size:10px">Ceci est un message automatique, merci de ne pas y r&eacute;pondre.</td></tr></table></body></html>`;

test('htmlVersTexte : la structure d’un mail de banque reste (titres, paragraphes, <br>, <div>, <tr>)', () => {
  const t = htmlVersTexte(HTML_BANQUE);
  assert.ok(!/[<>]/.test(t), 'aucune balise');
  assert.ok(!/p \{ color/.test(t) && !/Notification/.test(t) && !/en-tête/.test(t), 'ni style, ni <title>, ni commentaire');
  assert.match(t, /^Nouveaux documents électroniques à votre disposition\n\nBonjour,\n\nDe nouveaux documents sont disponibles dans votre espace :\n- Relevé de compte\n- Avis d’opération\n/);
  assert.match(t, /\nConnectez-vous à votre espace client pour les consulter\.\nCordialement,\nVotre conseiller\n/);
  assert.ok(t.endsWith('Ceci est un message automatique, merci de ne pas y répondre.'));
  assert.ok(!/\n{4,}/.test(t), 'jamais plus de 2 lignes vides de suite');
  assert.ok(t.split('\n').length >= 9, 'plusieurs lignes, pas un seul bloc');
  assert.ok(!texteAplati(`Objet\n\n${t}`));
  assert.equal(htmlVersTexte('<p>a</p><li>b</li><li>c</li>'), 'a\n\n- b\n- c');
  assert.equal(htmlVersTexte('<script>alert(1)</script>&lt;b&gt;texte&lt;/b&gt;'), '<b>texte</b>', 'entités décodées en texte, jamais interprétées');
});

test('choisirCorps : la partie texte/plain si elle est correcte, le HTML converti sinon', () => {
  const plain = 'Bonjour,\n\nDe nouveaux documents sont disponibles dans votre espace client. Connectez-vous pour les consulter.\n\nCordialement,\nVotre conseiller';
  assert.equal(choisirCorps({ plain: [plain], html: [HTML_BANQUE] }), plain);
  assert.match(choisirCorps({ plain: ['Voir la version web'], html: [HTML_BANQUE] }), /^Nouveaux documents/, 'texte/plain réduit à un lien : HTML');
  assert.match(choisirCorps({ plain: [], html: [HTML_BANQUE] }), /\n- Relevé de compte\n/);
  assert.equal(choisirCorps({ plain: ['Salut,\r\nça marche.'], html: [] }), 'Salut,\nça marche.');
});

test('texteAplati : repère un corps rangé en un seul bloc', () => {
  assert.ok(texteAplati(`Nouveaux documents\n\n${'Bonjour, de nouveaux documents sont disponibles. '.repeat(6)}`));
  assert.ok(!texteAplati('Objet\n\nCourt message sans retour.'));
  assert.ok(!texteAplati(`Objet\n\nLigne 1\n${'x'.repeat(300)}`));
});

// En-têtes réels (relevés le 07/12) de « Ton prochain cours approche ! » de l'auto-école : AUCUN List-*, Precedence ni
// Auto-Submitted, d'où le badge « à répondre » à tort. Ce qui le trahit : Feedback-ID, X-MSFBL, X-Batch-ID, Return-Path.
const STYCH = { de_nom: 'Auto-école Conduiteo', de_id: 'mail@hello.conduiteo.fr',
  entetes: { feedback_id: 'orchestration_06f:project_06d::batch', x_msfbl: '76V8waFxn6qc', x_batch_id: 'AZoQZEKF', return_path: '<msprvs1=20801eT1=bounces-18020-271@hello.conduiteo.fr>' } };
const RH = { de_nom: 'Julie Martin', de_id: 'julie.martin@entreprise-exemple.fr', entetes: {},
  texte: 'Bonjour l’utilisateur,\n\nSuite à notre échange, pourriez-vous m’envoyer vos disponibilités pour un entretien la semaine prochaine ?\n\nBien cordialement,\nJulie Martin\nResponsable RH' };

test('mail automatique : en-têtes d’ESP, sous-domaine d’envoi, lien de désinscription ; un RH reste humain', () => {
  assert.ok(enTetesAutomatiques(STYCH.entetes));
  for (const k of Object.keys(STYCH.entetes)) assert.ok(enTetesAutomatiques({ [k]: STYCH.entetes[k] }), `${k} seul suffit`);
  assert.equal(enTetesAutomatiques({ x_mailer: 'Sendinblue' }), 'x-mailer: Sendinblue');
  assert.equal(enTetesAutomatiques({ x_mailer: 'Microsoft Outlook 16.0' }), '', 'un client mail humain ne compte pas');
  assert.equal(enTetesAutomatiques({ return_path: '<julie.martin@entreprise-exemple.fr>' }), '');
  assert.ok(expediteurAutomatique({ reseau: 'gmail', ...STYCH }), 'mail@hello.conduiteo.fr');
  for (const a of ['news@marque.fr', 'x@news.marque.com', 'rappel@auto-ecole.fr', 'reminders@app.io', 'contact@em.boutique.fr'])
    assert.ok(expediteurAutomatique({ reseau: 'gmail', de_id: a }), a);
  for (const a of ['julie@etu.mail.univ-exemple.fr', 'paul@hello.fr', 'emma.mailhot@entreprise.fr', 'karim@info-conseil.fr'])
    assert.ok(!expediteurAutomatique({ reseau: 'gmail', de_id: a }), `${a} : une personne`);
  assert.ok(corpsAutomatique('Pour ne plus recevoir ces messages, cliquez ici : se désinscrire.'));
  assert.ok(corpsAutomatique('Unsubscribe | Manage preferences'));
  assert.equal(corpsAutomatique(RH.texte), '');
  assert.ok(!expediteurAutomatique({ reseau: 'gmail', de_nom: RH.de_nom, de_id: RH.de_id, texte: RH.texte }));
  assert.equal(enTetesAutomatiques(RH.entetes), '');
});

const boiteTemp = () => { const dir = mkdtempSync(join(tmpdir(), 'jacquard-retouches-')); return { dir, ouvrir: () => creerBoite({ archive: join(dir, 'a'), index: join(dir, 'i.db'), cles: join(dir, 'c') }) }; };

test('synchro Gmail : Conduiteo (en-têtes d’ESP) et un mail avec lien de désinscription jamais « à répondre », le RH oui', async () => {
  const { dir, ouvrir } = boiteTemp(); const bx = ouvrir();
  const mails = {
    s1: { id: 's1', fil: 'ts1', de: `${STYCH.de_nom} <${STYCH.de_id}>`, a: 'moi@exemple.org', objet: 'Ton prochain cours approche !', date: '2026-12-07T09:00:00Z', extrait: 'Ton cours est demain', libelles: ['INBOX'], entetes_auto: STYCH.entetes },
    n1: { id: 'n1', fil: 'tn1', de: 'Club Exemple <club@exemple-asso.fr>', a: 'moi@exemple.org', objet: 'Programme de décembre', date: '2026-12-07T09:30:00Z', extrait: 'Programme', libelles: ['INBOX'], entetes_auto: {}, texte: 'Le programme de décembre est en ligne.\n\nSe désinscrire' },
    h1: { id: 'h1', fil: 'th1', de: `${RH.de_nom} <${RH.de_id}>`, a: 'moi@exemple.org', objet: 'Entretien', date: '2026-12-07T10:00:00Z', extrait: 'Disponibilités ?', libelles: ['INBOX'], entetes_auto: {}, texte: RH.texte },
  };
  const gmail = { existe: () => true, liste: () => [{ id: 'perso', nom: 'Perso' }], etat: () => ({ comptes: [] }),
    chercher: async () => Object.values(mails), lire: async (c, id) => ({ ...mails[id], texte: mails[id].texte || mails[id].extrait }) };
  try {
    await synchroniserGmail(bx, gmail, 'perso', {});
    const l = bx.lister({});
    const t = x => l.find(c => c.titre === x);
    assert.equal(t('Ton prochain cours approche !').a_repondre, false); assert.equal(t('Ton prochain cours approche !').automatique, true);
    assert.equal(t('Programme de décembre').a_repondre, false);
    assert.equal(t('Entretien').a_repondre, true, 'un humain qui écrit reste « à répondre »');
    assert.equal(bx.totaux().a_repondre, 1);
  } finally { bx.fermer(); rmSync(dir, { recursive: true, force: true }); }
});

test('reclassement au démarrage : une fois, idempotent ; le RH reste « à répondre »', () => {
  const { dir, ouvrir } = boiteTemp(); let bx = ouvrir();
  try {
    bx.ajouter([
      { reseau: 'gmail', compte: 'perso', conversation: 'ts', conversation_titre: 'Ton prochain cours approche !', id: 's', de: { nom: STYCH.de_nom, id: STYCH.de_id }, date: '2026-12-07T09:00:00Z', texte: 'Ton prochain cours approche !\n\nTon cours est demain.' },
      { reseau: 'gmail', compte: 'perso', conversation: 'th', conversation_titre: 'Entretien', id: 'h', de: { nom: RH.de_nom, id: RH.de_id }, date: '2026-12-07T10:00:00Z', texte: `Entretien\n\n${RH.texte}` },
    ], { origine: 'test' });
    // État d'avant le correctif : tout « à répondre » en base, reclassement pas encore passé.
    bx.db.exec("UPDATE conversations SET a_repondre = 1; DELETE FROM curseurs WHERE source = 'mails_auto_v2'");
    assert.equal(bx.totaux().a_repondre, 2);
    bx.fermer(); bx = ouvrir();
    assert.equal(bx.totaux().a_repondre, 1, 'Conduiteo reclassé au démarrage');
    assert.equal(bx.lister({ a_repondre: true })[0].titre, 'Entretien');
    assert.ok(bx.curseur('mails_auto_v2'));
    bx.fermer(); bx = ouvrir();
    assert.equal(bx.totaux().a_repondre, 1, 'idempotent');
  } finally { bx.fermer(); rmSync(dir, { recursive: true, force: true }); }
});

test('remplacerTexte : corps aplati relu (index + recherche), une seule fois', () => {
  const { dir, ouvrir } = boiteTemp(); const bx = ouvrir();
  try {
    const plat = `Nouveaux documents\n\n${htmlVersTexte(HTML_BANQUE).replace(/\s+/g, ' ')}`;
    bx.ajouter([{ reseau: 'gmail', compte: 'perso', conversation: 'tb', conversation_titre: 'Nouveaux documents', id: 'b', de: { nom: 'Banque Exemple', id: 'ne-pas-repondre@banque-exemple.fr' }, date: '2026-12-07T08:00:00Z', texte: plat }], { origine: 'test' });
    const conv = bx.lister({})[0].conv;
    const [m] = bx.messagesBruts(conv);
    assert.ok(texteAplati(m.texte));
    assert.equal(bx.remplacerTexte(m.cle, `Nouveaux documents\n\n${htmlVersTexte(HTML_BANQUE)}`), true);
    const [n] = bx.messagesBruts(conv);
    assert.ok(!texteAplati(n.texte)); assert.equal(n.meta.relu, 1);
    assert.match(n.texte, /\n- Relevé de compte\n/);
    assert.equal(bx.chercher('conseiller', { mode: 'mots' }).conversations.length, 1, 'index plein texte à jour (une entrée)');
  } finally { bx.fermer(); rmSync(dir, { recursive: true, force: true }); }
});

test('ouverture d’une conversation : corps Gmail aplati relu chez Gmail, une seule fois', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { createRoutesBoite } = await import('../server/messages-routes.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-retouches-r-'));
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE projects (id TEXT PRIMARY KEY);
    CREATE TABLE envois (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, canal TEXT, destinataires TEXT, cc TEXT, objet TEXT, texte TEXT, raison TEXT, created_at TEXT,
      statut TEXT DEFAULT 'en_attente', resultat TEXT, decided_at TEXT, compte TEXT, pieces_jointes TEXT NOT NULL DEFAULT '[]', modifie INTEGER DEFAULT 0, suggestions TEXT, reponse_a TEXT, empreinte TEXT);
    INSERT INTO projects (id) VALUES ('jacquard');`);
  let lus = 0;
  const gmail = { lire: async (compte, id) => { lus++; return { id, objet: 'Nouveaux documents', texte: htmlVersTexte(HTML_BANQUE) }; } };
  const routes = createRoutesBoite({ dossierArchive: join(dir, 'archive'), fichierIndex: join(dir, 'boite.db'), dossierCles: join(dir, 'cles'), db: { raw }, owns: () => true,
    gmail, comptesGmail: () => ['perso'], readBody: async req => req.body || {}, json: (res, code, o) => { res.code = code; res.body = o; }, discordActif: () => false,
    fetchImpl: async () => { throw new Error('aucun réseau dans les tests'); } });
  const appel = async chemin => { const res = {}; await routes({ method: 'GET', headers: {} }, res, new URL(`http://x${chemin}`), { id: 'proprio' }); return res; };
  try {
    const bx = routes.boite();
    bx.ajouter([{ reseau: 'gmail', compte: 'perso', conversation: 'tb', conversation_titre: 'Nouveaux documents', id: 'b1', de: { nom: 'Banque Exemple', id: 'ne-pas-repondre@banque-exemple.fr' }, date: '2026-12-07T08:00:00Z',
      texte: `Nouveaux documents\n\n${htmlVersTexte(HTML_BANQUE).replace(/\s+/g, ' ')}` }], { origine: 'test' });
    const conv = bx.lister({})[0].conv;
    const r = await appel(`/api/boite/conversation/${conv}`);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.match(r.body.messages[0].texte, /\n- Relevé de compte\n/, 'affiché avec ses retours à la ligne dès la première ouverture');
    await appel(`/api/boite/conversation/${conv}`);
    assert.equal(lus, 1, 'relu une seule fois');
  } finally { try { routes.boite().fermer(); } catch {} rmSync(dir, { recursive: true, force: true }); }
});
