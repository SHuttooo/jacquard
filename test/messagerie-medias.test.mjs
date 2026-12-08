// Médias de la messagerie (07/12) : type par octets magiques, SVG jamais en ligne, exécutable marqué risqué, route
// /api/boite/media (en-têtes sûrs), pièces jointes dans la carte « Message à valider », transfert qui crée une carte sans
// rien envoyer, envoi Discord / mail avec fichiers (au clic seulement), GIF animé d'exemple valide.
// Usage : node --test test/messagerie-medias.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { createRoutesBoite } from '../server/messages-routes.mjs';
import { typeParOctets, classerPiece, imagesDistantes, urlMediaPermise, plage, photoExemple, gifExemple, pdfExemple, exeExemple, nomPieceEnvoi } from '../server/messages-medias.mjs';
import { construireMail } from '../server/connecteur-imap.mjs';
import { envoyerDiscord } from '../server/connecteur-discord-bot.mjs';
import { normaliserMessage } from '../server/messages-modele.mjs';

const SVG = Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

test('type par octets magiques : le contenu décide, pas le nom', () => {
  assert.equal(typeParOctets(photoExemple()).mime, 'image/png');
  assert.equal(typeParOctets(gifExemple()).mime, 'image/gif');
  assert.equal(typeParOctets(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])).mime, 'image/jpeg');
  assert.equal(typeParOctets(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1')).mime, 'image/webp');
  assert.equal(typeParOctets(Buffer.from('\0\0\0\x18ftypisom\0\0\0\0', 'latin1')).mime, 'video/mp4');
  assert.equal(typeParOctets(Buffer.from('\0\0\0\x18ftypheic\0\0\0\0', 'latin1')).genre, 'heic');
  assert.equal(typeParOctets(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('....webm')])).mime, 'video/webm');
  assert.equal(typeParOctets(pdfExemple()).mime, 'application/pdf');
  assert.equal(typeParOctets(exeExemple()).genre, 'executable');
  assert.equal(typeParOctets(SVG).genre, 'svg');
  assert.equal(typeParOctets(Buffer.from('<html><script>x</script>')).genre, 'script');
  // Un « .jpg » qui est un exécutable : jamais une image.
  const k = classerPiece({ nom: 'vacances.jpg', type: 'image/jpeg' }, exeExemple());
  assert.equal(k.affichage, 'fichier'); assert.match(k.risque, /exécutable/);
  // Un « .png » qui est du texte : carte fichier, pas d'image.
  assert.equal(classerPiece({ nom: 'x.png' }, Buffer.from('bonjour tout le monde')).affichage, 'fichier');
});

test('SVG jamais en ligne, exécutable / macro marqués risqués, taille max en ligne', () => {
  assert.equal(classerPiece({ nom: 'logo.svg' }, SVG).affichage, 'fichier');
  assert.equal(classerPiece({ nom: 'logo.svg', type: 'image/svg+xml' }).affichage, 'fichier');
  assert.match(classerPiece({ nom: 'Facture.pdf.exe' }, exeExemple()).risque, /exécutable|double extension/);
  assert.match(classerPiece({ nom: 'budget.xlsm' }).risque, /macro/);
  assert.equal(classerPiece({ nom: 'photo.png' }, photoExemple()).affichage, 'image');
  assert.equal(classerPiece({ nom: 'anim.gif' }, gifExemple()).affichage, 'image');
  assert.equal(classerPiece({ nom: 'doc.pdf' }, pdfExemple()).affichage, 'pdf');
  const gros = Buffer.concat([photoExemple(), Buffer.alloc(26 * 1024 ** 2)]);
  assert.equal(classerPiece({ nom: 'gros.png' }, gros).affichage, 'fichier');
  assert.equal(classerPiece({ nom: 'gros.mp4', taille: 30 * 1024 ** 2 }).affichage, 'fichier');
});

test('GIF animé d’exemple : 8 images, boucle, flux LZW bien formé', () => {
  const g = gifExemple();
  assert.equal(g.subarray(0, 6).toString('latin1'), 'GIF89a');
  assert.ok(g.includes(Buffer.from('NETSCAPE2.0', 'latin1')));
  let images = 0; for (let i = 0; i < g.length - 1; i++) if (g[i] === 0x21 && g[i + 1] === 0xf9) images++;
  assert.equal(images, 8);
  assert.equal(g.at(-1), 0x3b);
  // Décodeur LZW minimal (largeur variable, comme un navigateur) : chaque image redonne 96×72 pixels.
  let pos = 13 + 24 + 19, decodes = 0;
  while (g[pos] !== 0x3b) {
    if (g[pos] === 0x21) { pos += 2; while (g[pos]) pos += g[pos] + 1; pos++; continue; }
    assert.equal(g[pos], 0x2c); pos += 10;
    const min = g[pos++]; const data = [];
    while (g[pos]) { data.push(...g.subarray(pos + 1, pos + 1 + g[pos])); pos += g[pos] + 1; } pos++;
    const clear = 1 << min, eoi = clear + 1; let larg = min + 1, dict = [], prev = null, bit = 0; const sortie = [];
    const reset = () => { dict = Array.from({ length: clear + 2 }, (_, i) => (i < clear ? [i] : [])); larg = min + 1; prev = null; };
    reset();
    for (;;) {
      let c = 0; for (let k = 0; k < larg; k++, bit++) c |= ((data[bit >> 3] >> (bit & 7)) & 1) << k;
      if (c === clear) { reset(); continue; } if (c === eoi) break;
      const e = c < dict.length ? dict[c] : [...prev, prev[0]];
      sortie.push(...e);
      if (prev) dict.push([...prev, e[0]]);
      prev = e;
      if (dict.length === 1 << larg && larg < 12) larg++;
    }
    assert.equal(sortie.length, 96 * 72); decodes++;
  }
  assert.equal(decodes, 8);
});

test('images distantes des mails, hôtes de médias permis, plages, noms sûrs', () => {
  assert.deepEqual(imagesDistantes('<p><img src="https://suivi.example/p.gif?u=1&amp;x=2" width=1><img src="http://x/y.png"><img src=data:x></p>'), ['https://suivi.example/p.gif?u=1&x=2']);
  assert.equal(normaliserMessage({ reseau: 'gmail', conversation: 'a', de: 'x', texte: 't', meta: { images_distantes: ['https://a.b/c.png', 'javascript:alert(1)'] } }).meta.images_distantes.length, 1);
  assert.ok(urlMediaPermise('https://cdn.discordapp.com/attachments/1/2/a.png?ex=1'));
  assert.ok(urlMediaPermise('https://scontent-cdg4-1.cdninstagram.com/v/x.jpg'));
  assert.ok(!urlMediaPermise('http://cdn.discordapp.com/a.png'));
  assert.ok(!urlMediaPermise('https://evil.example/a.png'));
  assert.ok(!urlMediaPermise('https://cdn.discordapp.com.evil.example/a.png'));
  assert.deepEqual(plage('bytes=0-99', 1000), { debut: 0, fin: 99 });
  assert.deepEqual(plage('bytes=900-', 1000), { debut: 900, fin: 999 });
  assert.ok(plage('bytes=2000-', 1000).invalide);
  assert.equal(nomPieceEnvoi('../../etc/passwd'), 'passwd');
  assert.equal(nomPieceEnvoi('C:\\x\\..\\photo <1>.png'), 'photo _1_.png');
});

// ---------------- Routes, avec une vraie base « envois » ----------------
function monter({ fetchImpl } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-medias-'));
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE projects (id TEXT PRIMARY KEY);
    CREATE TABLE envois (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, canal TEXT, destinataires TEXT, cc TEXT, objet TEXT, texte TEXT, raison TEXT, created_at TEXT,
      statut TEXT DEFAULT 'en_attente', resultat TEXT, decided_at TEXT, compte TEXT, pieces_jointes TEXT NOT NULL DEFAULT '[]', modifie INTEGER DEFAULT 0, suggestions TEXT, reponse_a TEXT, empreinte TEXT);
    INSERT INTO projects (id) VALUES ('jacquard');`);
  const projet = join(dir, 'projet'); mkdirSync(projet, { recursive: true });
  const envoyes = [];
  const routes = createRoutesBoite({
    dossierArchive: join(dir, 'archive'), fichierIndex: join(dir, 'boite.db'), dossierCles: join(dir, 'cles'),
    db: { raw }, owns: () => true, dossierProjet: () => projet,
    readBody: async req => req.body || {}, json: (res, code, o) => { res.code = code; res.body = o; },
    maintenant: () => new Date('2026-12-07T12:00:00Z'), discordActif: () => false,
    fetchImpl: fetchImpl || (async (...a) => { envoyes.push(a); throw new Error('aucun réseau dans les tests'); }),
  });
  const appel = async (method, chemin, body, { octets = null } = {}) => {
    const res = { entetes: null, octets: null, writeHead(c, h) { this.code = c; this.entetes = h; }, end(o) { this.octets = o ? Buffer.from(o) : null; } };
    const req = octets ? Object.assign(Readable.from([octets]), { method, headers: { 'content-length': String(octets.length) } }) : { method, body, headers: {} };
    await routes(req, res, new URL(`http://x${chemin}`), { id: 'proprio' });
    return res;
  };
  return { dir, raw, projet, routes, appel, envoyes, fin: () => { try { routes.boite().fermer(); } catch {} rmSync(dir, { recursive: true, force: true }); } };
}
const convPar = async (E, titre, demo = true) => (await E.appel('GET', `/api/boite?limite=500${demo ? '&demo=1' : ''}`)).body.conversations.find(c => c.titre === titre);

test('route média : photo, GIF et PDF en ligne avec type vérifié, nosniff et CSP sandbox ; exécutable et SVG refusés', async () => {
  const E = monter();
  try {
    const fam = await convPar(E, 'Famille');
    const msgs = (await E.appel('GET', `/api/boite/conversation/${fam.conv}?demo=1`)).body.messages;
    const pjs = msgs.flatMap(m => m.pieces_jointes);
    const photo = pjs.find(p => p.nom === 'photo-dimanche.png'), gif = pjs.find(p => p.nom === 'balle-qui-rebondit.gif');
    assert.ok(photo?.sha256 && gif?.sha256, 'photo et GIF d’exemple rangés en quarantaine');
    for (const [p, mime] of [[photo, 'image/png'], [gif, 'image/gif']]) {
      const r = await E.appel('GET', `/api/boite/media/${p.sha256}?demo=1`);
      assert.equal(r.code, 200); assert.equal(r.entetes['content-type'], mime);
      assert.equal(r.entetes['x-content-type-options'], 'nosniff');
      assert.match(r.entetes['content-security-policy'], /sandbox/); assert.match(r.entetes['content-security-policy'], /default-src 'none'/);
      assert.match(r.entetes['content-disposition'], /^inline/);
    }
    const rando = await convPar(E, 'Sortie de dimanche : covoiturage');
    const mail = (await E.appel('GET', `/api/boite/conversation/${rando.conv}?demo=1`)).body;
    const pdf = mail.messages[0].pieces_jointes[0];
    assert.equal((await E.appel('GET', `/api/boite/media/${pdf.sha256}?demo=1`)).entetes['content-type'], 'application/pdf');
    assert.equal(mail.messages[0].meta.images_distantes.length, 2, 'images distantes notées, pas chargées');
    assert.deepEqual(mail.images_expediteurs, []);
    // Plage (lecture vidéo) : 206.
    const r206 = { writeHead(c, h) { this.code = c; this.h = h; }, end(o) { this.o = o; } };
    await E.routes({ method: 'GET', headers: { range: 'bytes=0-9' } }, r206, new URL(`http://x/api/boite/media/${photo.sha256}?demo=1`), { id: 'proprio' });
    assert.equal(r206.code, 206); assert.equal(r206.o.length, 10); assert.match(r206.h['content-range'], /^bytes 0-9\/\d+$/);
    // Exécutable déguisé en facture : jamais en ligne.
    const sms = await convPar(E, 'Inconnu');
    const exe = (await E.appel('GET', `/api/boite/conversation/${sms.conv}?demo=1`)).body.messages.flatMap(m => m.pieces_jointes).find(p => /\.exe$/.test(p.nom));
    assert.match(exe.risque, /exécutable|double extension/);
    const rExe = await E.appel('GET', `/api/boite/media/${exe.sha256}?demo=1`);
    assert.equal(rExe.code, 415); assert.ok(rExe.body.risque);
    // SVG rangé en quarantaine : refusé en ligne.
    const bx = E.routes.boite(); const sha = bx.garderPieceJointe(SVG, 'logo.svg');
    const rSvg = await E.appel('GET', `/api/boite/media/${sha}`);
    assert.equal(rSvg.code, 415); assert.equal(rSvg.octets, null);
  } finally { E.fin(); }
});

test('pièces jointes : joindre (octets vérifiés), carte « Message à valider » avec ses fichiers, rien ne part', async () => {
  const E = monter();
  try {
    const bx = E.routes.boite();
    bx.ajouter([{ reseau: 'whatsapp', compte: 'perso', conversation: 'thomas', conversation_titre: 'Thomas', de: { nom: 'Thomas' }, date: '2026-12-07T10:00:00Z', texte: 'Tu as les photos ?' }], { origine: 'test', nom: 't' });
    const conv = (await convPar(E, 'Thomas', false)).conv;
    const j = await E.appel('POST', `/api/boite/joindre?nom=${encodeURIComponent('../photo.png')}`, null, { octets: photoExemple() });
    assert.equal(j.code, 200, JSON.stringify(j.body));
    assert.match(j.body.piece.chemin, /^messagerie\/pieces\/\d{8}-[0-9a-f]{10}\/photo\.png$/);
    assert.equal(j.body.piece.affichage, 'image'); assert.equal(j.body.piece.mime, 'image/png');
    assert.ok(existsSync(join(E.projet, ...j.body.piece.chemin.split('/'))));
    const jExe = await E.appel('POST', '/api/boite/joindre?nom=outil.exe', null, { octets: exeExemple() });
    assert.match(jExe.body.piece.risque, /exécutable/);
    // Un chemin qui ne vient pas de la messagerie : refusé.
    const ko = await E.appel('POST', '/api/boite/brouillon', { conv, texte: 'tiens', pieces: ['../../.ssh/id_rsa'] });
    assert.equal(ko.code, 400);
    const r = await E.appel('POST', '/api/boite/brouillon', { conv, texte: 'Les voilà', pieces: [j.body.piece.chemin] });
    assert.equal(r.code, 200, JSON.stringify(r.body));
    const e = E.raw.prepare('SELECT * FROM envois WHERE id = ?').get(r.body.envoi.id);
    assert.equal(e.statut, 'en_attente'); assert.equal(e.canal, 'autre', 'WhatsApp : « Copier le texte » + « Télécharger les fichiers »');
    assert.deepEqual(JSON.parse(e.pieces_jointes), [j.body.piece.chemin]);
    assert.match(r.body.note, /Télécharger les fichiers/);
    const carte = (await E.appel('GET', `/api/boite/conversation/${conv}`)).body.brouillons[0];
    assert.equal(carte.pieces_jointes[0].nom, 'photo.png'); assert.equal(carte.pieces_jointes[0].affichage, 'image');
    const dl = await E.appel('GET', `/api/boite/envoi-pj/${e.id}/0`);
    assert.equal(dl.code, 200); assert.match(dl.entetes['content-disposition'], /^attachment/); assert.ok(dl.octets.equals(photoExemple()));
    assert.equal(E.envoyes.length, 0, 'aucun appel réseau');
  } finally { E.fin(); }
});

test('transférer : crée une carte dans la conversation choisie, message cité + pièces jointes, rien n’est envoyé', async () => {
  const E = monter();
  try {
    const bx = E.routes.boite();
    bx.ajouter([
      { reseau: 'whatsapp', compte: 'perso', conversation: 'maman', conversation_titre: 'Maman', de: { nom: 'Maman' }, date: '2026-12-07T09:00:00Z', texte: 'Regarde la photo du chat', pieces_jointes: [{ nom: 'chat.png', type: 'image/png', taille: 1, sha256: bx.garderPieceJointe(photoExemple(), 'chat.png') }, 'video-pas-exportee.mp4'] },
      { reseau: 'telegram', compte: 'perso', conversation: 'lea', conversation_titre: 'Léa', de: { nom: 'Léa' }, date: '2026-12-07T09:30:00Z', texte: 'Coucou' },
    ], { origine: 'test', nom: 't' });
    const src = (await E.appel('GET', `/api/boite/conversation/${(await convPar(E, 'Maman', false)).conv}`)).body.messages[0];
    const vers = (await convPar(E, 'Léa', false)).conv;
    const r = await E.appel('POST', '/api/boite/transferer', { cle: src.cle, vers, texte: 'Trop mignon' });
    assert.equal(r.code, 200, JSON.stringify(r.body));
    const e = E.raw.prepare('SELECT * FROM envois WHERE id = ?').get(r.body.envoi.id);
    assert.equal(e.statut, 'en_attente', 'une carte, pas un envoi');
    assert.match(e.texte, /^Trop mignon\n\n---------- Message transféré ----------\nDe : Maman/);
    assert.match(e.texte, /Regarde la photo du chat/);
    assert.match(e.texte, /video-pas-exportee\.mp4/, 'pièce jointe seulement nommée : signalée');
    const pj = JSON.parse(e.pieces_jointes);
    assert.equal(pj.length, 1); assert.ok(readFileSync(join(E.projet, ...pj[0].split('/'))).equals(photoExemple()));
    assert.equal(JSON.parse(e.reponse_a).conv, vers);
    assert.equal(JSON.parse(e.reponse_a).transfert, src.cle);
    assert.equal(E.envoyes.length, 0);
    // Répondre à ce message : citation « > Nom : extrait ».
    const lea = (await E.appel('GET', `/api/boite/conversation/${vers}`)).body.messages[0];
    const rc = await E.appel('POST', '/api/boite/brouillon', { conv: vers, texte: 'Coucou toi', citation: lea.cle });
    assert.match(E.raw.prepare('SELECT texte FROM envois WHERE id = ?').get(rc.body.envoi.id).texte, /^> Léa : Coucou\n\nCoucou toi$/);
    // Citation d'un message d'une autre conversation : refusée.
    assert.equal((await E.appel('POST', '/api/boite/brouillon', { conv: vers, texte: 'x', citation: src.cle })).code, 400);
  } finally { E.fin(); }
});

test('GIF : sélecteur (reçus + collection), le GIF choisi devient une pièce jointe ; un faux GIF est refusé', async () => {
  const E = monter();
  try {
    const l = (await E.appel('GET', '/api/boite/gifs?demo=1')).body.gifs;
    const g = l.find(x => x.nom === 'balle-qui-rebondit.gif'); assert.ok(g);
    const c = await E.appel('POST', '/api/boite/gifs/choisir', { id: g.id, demo: true });
    assert.equal(c.code, 200, JSON.stringify(c.body)); assert.equal(c.body.piece.mime, 'image/gif');
    assert.equal((await E.appel('POST', '/api/boite/gifs/ajouter?nom=faux.gif', null, { octets: exeExemple() })).code, 415);
    const a = await E.appel('POST', '/api/boite/gifs/ajouter?nom=danse', null, { octets: gifExemple() });
    assert.equal(a.body.gif.nom, 'danse.gif');
    assert.ok((await E.appel('GET', '/api/boite/gifs')).body.gifs.some(x => x.id === 'c:danse.gif'));
  } finally { E.fin(); }
});

test('images de l’expéditeur : autorisées seulement sur geste, puis retirables', async () => {
  const E = monter();
  try {
    assert.deepEqual((await E.appel('POST', '/api/boite/images-expediteur', { expediteur: 'Bureau@Rando-exemple.org', demo: true })).body.images_expediteurs, ['bureau@rando-exemple.org']);
    assert.deepEqual((await E.appel('POST', '/api/boite/images-expediteur', { expediteur: 'bureau@rando-exemple.org', autoriser: false, demo: true })).body.images_expediteurs, []);
  } finally { E.fin(); }
});

test('pièce jointe distante : récupérée seulement depuis un hôte connu, rangée en quarantaine', async () => {
  const appels = [];
  const E = monter({ fetchImpl: async u => { appels.push(u); return { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => gifExemple() }; } });
  try {
    const bx = E.routes.boite();
    bx.ajouter([{ reseau: 'discord', compte: 'bot', conversation: '123456', conversation_titre: '#general', de: { nom: 'Paul' }, date: '2026-12-07T09:00:00Z', texte: 'regarde',
      pieces_jointes: [{ nom: 'danse.gif', type: 'image/gif', source: 'https://cdn.discordapp.com/attachments/1/2/danse.gif' }, { nom: 'x.png', source: 'https://evil.example/x.png' }] }], { origine: 'test', nom: 't' });
    const m = (await E.appel('GET', `/api/boite/conversation/${(await convPar(E, '#general', false)).conv}`)).body.messages[0];
    const r = await E.appel('POST', '/api/boite/pj-recuperer', { cle: m.cle, index: 0 });
    assert.equal(r.code, 200, JSON.stringify(r.body)); assert.match(r.body.piece.sha256, /^[0-9a-f]{64}$/);
    assert.equal((await E.appel('GET', `/api/boite/media/${r.body.piece.sha256}`)).entetes['content-type'], 'image/gif');
    assert.equal((await E.appel('POST', '/api/boite/pj-recuperer', { cle: m.cle, index: 1 })).code, 409, 'hôte inconnu : jamais récupéré');
    assert.equal(appels.length, 1);
  } finally { E.fin(); }
});

test('envoi au clic : Discord en multipart avec fichiers, mail IMAP/SMTP en multipart/mixed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-envoi-pj-'));
  try {
    const f = join(dir, 'photo.png'); (await import('node:fs')).writeFileSync(f, photoExemple());
    let vu = null;
    await envoyerDiscord({ jeton: 'j', salon: '123456', texte: 'voilà', fichiers: [f], fetch: async (u, o) => { vu = o; return { ok: true, json: async () => ({ id: '9' }) }; } });
    assert.ok(vu.body instanceof FormData); assert.equal(vu.headers['content-type'], undefined);
    assert.deepEqual(JSON.parse(vu.body.get('payload_json')).attachments, [{ id: 0, filename: 'photo.png' }]);
    assert.equal(vu.body.get('files[0]').size, photoExemple().length);
    const { brut } = construireMail({ de: 'moi@exemple.org', a: 'toi@exemple.org', objet: 'Photo', texte: 'La voici', fichiers: [{ nom: 'photo.png', octets: photoExemple() }] });
    assert.match(brut, /Content-Type: multipart\/mixed; boundary="jacquard-/);
    assert.match(brut, /Content-Disposition: attachment; filename="photo\.png"/);
    assert.ok(brut.includes(photoExemple().toString('base64').slice(0, 76)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------------- Rendu (web/boite.js) dans un faux DOM, sur la boîte d'exemple ----------------
import { renderBoite } from '../web/boite.js';
import { reponsesExemple } from '../scripts/apercu-messagerie.mjs';
function fauxDom() {
  const els = new Map();
  const el = sel => {
    if (!els.has(sel)) els.set(sel, new Proxy({ innerHTML: '', value: '', style: {}, dataset: {}, isConnected: true, scrollTop: 0, scrollHeight: 0, clientHeight: 0,
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {}, querySelector: s => el(`${sel} ${s}`), querySelectorAll: () => [], focus() {}, click() {}, requestSubmit() {} },
    { get: (o, k) => (k in o ? o[k] : undefined), set: (o, k, x) => { o[k] = x; return true; } }));
    return els.get(sel);
  };
  const v = el('vue'); v.querySelector = s => el(s); v.addEventListener = () => {};
  return { v, html: s => el(s).innerHTML };
}
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.history ??= { state: null, replaceState() {} };
globalThis.document ??= { hidden: true };
globalThis.CSS ??= { escape: s => s };
let EX;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function rendre(titre, brouillons = []) {
  EX ||= await reponsesExemple(new Date('2026-12-07T12:00:00Z'));
  const c = EX.boite.conversations.find(x => x.titre === titre);
  const api = async chemin => { const u = new URL(chemin, 'http://x'), m = u.pathname.match(/^\/api\/boite\/conversation\/(\w+)$/); if (u.pathname === '/api/boite') return EX.boite; if (m) return { ...EX.conversations[m[1]], brouillons }; throw new Error(`hors test : ${chemin}`); };
  const { v, html } = fauxDom();
  await renderBoite(v, { api, esc, toast() {}, confirmer: async () => false, focus: c.conv });
  v.isConnected = false;
  return html('#bx-fil');
}

test('rendu : photo et GIF dans la bulle (clic = visionneuse), « ⋯ » sur chaque message, trombone et GIF dans la saisie', async () => {
  const fil = await rendre('Famille');
  const photo = EX.conversations[EX.boite.conversations.find(x => x.titre === 'Famille').conv].messages.flatMap(m => m.pieces_jointes).find(p => p.nom === 'photo-dimanche.png');
  assert.match(fil, new RegExp(`class="bx-media bx-media-image" data-voir="${photo.sha256}" data-voir-genre="image"`));
  assert.match(fil, new RegExp(`<img src="/api/boite/media/${photo.sha256}" alt="photo-dimanche.png" loading="lazy"`));
  assert.match(fil, /alt="balle-qui-rebondit\.gif"/);
  assert.match(fil, /data-msg-menu="[0-9a-f]+"/);
  assert.match(fil, /data-joindre/); assert.match(fil, /data-gifs/); assert.match(fil, /id="bx-joindre" multiple hidden/);
});

test('rendu : exécutable en carte « risqué » (jamais d’image), PDF en carte « Ouvrir », images distantes bloquées', async () => {
  const sms = await rendre('Inconnu');
  const carte = sms.match(/<div class="bx-fichier bx-fichier-risque"[\s\S]*?<\/span><\/div>/)?.[0] || '';
  assert.match(carte, /Facture-decembre\.pdf\.exe/); assert.match(carte, /Risqué : /); assert.match(carte, /Télécharger/);
  assert.doesNotMatch(sms, /<img[^>]*Facture/);
  const mail = await rendre('Sortie de dimanche : covoiturage');
  assert.match(mail, /data-voir-genre="pdf" data-voir-nom="itineraire-dimanche\.pdf">Ouvrir/);
  assert.match(mail, /2 images distantes bloquées/);
  assert.match(mail, /data-images-exp="bureau@rando-exemple\.org">Afficher les images de cet expéditeur/);
  assert.doesNotMatch(mail, /suivi-exemple\.invalid/, 'le pixel de suivi n’est jamais dans la page');
});

test('rendu : carte « Message à valider » avec fichiers ; hors Gmail « Copier le texte » + « Télécharger les fichiers »', async () => {
  const fil = await rendre('Thomas', [{ id: 9, statut: 'en_attente', canal: 'autre', destinataires: 'Thomas (WhatsApp)', texte: 'Les voilà', pieces_jointes: [{ i: 0, nom: 'photo.png', taille: 7000, affichage: 'image' }, { i: 1, nom: 'outil.exe', taille: 256, affichage: 'fichier', risque: 'exécutable ou script' }] }]);
  assert.match(fil, /data-env-pj-tout[^>]*>Télécharger les fichiers/);
  assert.match(fil, /data-dec="copie"[^>]*>Copier le texte/);
  assert.match(fil, /bx-joint bx-joint-risque" title="Risqué : exécutable ou script"/);
  assert.doesNotMatch(fil, /data-dec="envoyer"/);
});
