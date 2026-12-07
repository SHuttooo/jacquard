// Fichiers de la conversation = vrais fichiers (30/11) : route de téléchargement en lecture seule
// (server/fichier-telechargeable.mjs + /api/projects/<id>/telecharger) et logique de chemin de l'appli de bureau
// (electron/fichier-glisser.cjs, sans Electron). Rien n'est lancé sur le PC : presse-papiers et téléchargement simulés.
// Lancer : node --no-warnings scripts/test-fichiers-glisser.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, rmSync, readdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attendreServeur } from './lib-test-serveur.mjs';
import { resoudre, entetes, typeMime, TAILLE_MAX } from '../server/fichier-telechargeable.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const require = createRequire(import.meta.url);
const G = require('../electron/fichier-glisser.cjs');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };

// ---------- A. Résolution du chemin (serveur) ----------
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-glisser-'));
const base = join(tmp, 'projet'), dehors = join(tmp, 'dehors');
for (const d of ['donnees', 'donnees/_prive', 'Brut', '.git', '.claude', 'sous/dossier', 'secrets']) mkdirSync(join(base, d), { recursive: true });
mkdirSync(dehors, { recursive: true });
writeFileSync(join(dehors, 'secret.txt'), 'hors projet');
const F = { 'donnees/2026-001_2026-11-30.html': '<h1>facture</h1>', 'donnees/note.md': '# note', 'sous/dossier/a.csv': 'a;b', 'donnees/_prive/x.txt': 'privé', 'Brut/b.txt': 'brut', '.git/config': 'git', '.claude/s.json': '{}', '.env': 'K=1', 'donnees/cle.pem': 'pem', 'donnees/jetons.txt': 't', 'donnees/base.db': 'db', 'secrets/a.txt': 's' };
for (const [k, v] of Object.entries(F)) writeFileSync(join(base, k), v);
console.log('— A. Résolution du chemin');
let r = resoudre(base, 'donnees/2026-001_2026-11-30.html');
check('Fichier du projet : accepté, nom et type', r.ok && r.nom === '2026-001_2026-11-30.html' && r.type === 'text/html' && r.taille === F['donnees/2026-001_2026-11-30.html'].length, JSON.stringify(r));
check('Chemin avec barres inverses (Windows) accepté', resoudre(base, 'sous\\dossier\\a.csv').ok);
check('Barre initiale ignorée', resoudre(base, '/donnees/note.md').ok);
for (const [chemin, code] of [['', 400], [null, 400], ['../dehors/secret.txt', 403], ['donnees/../../dehors/secret.txt', 403], ['..\\dehors\\secret.txt', 403], ['C:\\Windows\\win.ini', 403], ['donnees/_prive/x.txt', 403], ['_PRIVE/x.txt', 403], ['Brut/b.txt', 403], ['brut/b.txt', 403], ['.git/config', 403], ['.claude/s.json', 403], ['.env', 403], ['donnees/cle.pem', 403], ['donnees/jetons.txt', 403], ['donnees/base.db', 403], ['secrets/a.txt', 403], ['sous/dossier', 400], ['donnees/inconnu.txt', 404], ['a\0b', 400], ['x'.repeat(600), 400]]) {
  const x = resoudre(base, chemin);
  check(`Refusé (${code}) : ${String(chemin).slice(0, 40).replace('\0', '\\0')}`, !x.ok && x.code === code, JSON.stringify(x));
}
try { symlinkSync(dehors, join(base, 'lien'), 'junction'); check('Lien vers un dossier hors projet : refusé', resoudre(base, 'lien/secret.txt').ok === false); }
catch (e) { console.log('(lien symbolique impossible ici, ignoré :', e.code, ')'); }
try { symlinkSync(join(base, 'Brut'), join(base, 'raccourci'), 'junction'); check('Lien vers Brut dans le projet : refusé', resoudre(base, 'raccourci/b.txt').ok === false); }
catch { /* idem */ }
const h = entetes(resoudre(base, 'donnees/note.md'));
check('En-têtes : pièce jointe, nosniff, sandbox, jamais de cache partagé', /^attachment;/.test(h['content-disposition']) && h['x-content-type-options'] === 'nosniff' && /sandbox/.test(h['content-security-policy']) && /no-store/.test(h['cache-control']));
check('Type MIME connu et inconnu', typeMime('a.pdf') === 'application/pdf' && typeMime('a.xyz') === 'application/octet-stream');
check('Taille maximale raisonnable', TAILLE_MAX >= 100e6 && TAILLE_MAX <= 2e9);

// ---------- B. Route sur un serveur d'essai ----------
console.log('— B. Route /api/projects/<id>/telecharger');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-glisser-srv-'));
const PORT = 7797, B = `http://127.0.0.1:${PORT}`;
const INTERNE = 'jeton-interne-de-test-' + 'z'.repeat(20), AGENT = 'jeton-agent-de-test-' + 'a'.repeat(20);
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
  env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(PORT), JACQUARD_GMAIL_DIR: join(dir, 'gmail'), JACQUARD_TEST_CONFIANCE_BOUCLE: '0', JACQUARD_TEST_JETON_INTERNE: INTERNE, JACQUARD_TEST_TOKEN: AGENT }, stdio: 'ignore' });
const f = async (p, { method = 'GET', body, headers = {}, cookie = '' } = {}) => {
  const res = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(headers['x-jacquard-interne'] ? {} : { 'x-forwarded-for': '100.64.0.2' }), ...(cookie ? { cookie } : {}), ...headers }, body: body && JSON.stringify(body) });
  const sc = res.headers.get('set-cookie');
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, h: res.headers, buf, texte: buf.toString('utf8'), cookie: sc ? sc.split(';')[0] : '' };
};
try {
  await attendreServeur(B + '/api/login/etat');
  const admin = (await f('/api/login', { method: 'POST', headers: { 'x-jacquard-interne': INTERNE, 'user-agent': 'node' }, body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } })).cookie;
  check('Compte de l’utilisateur créé', !!admin);
  const cree = await f('/api/comptes', { method: 'POST', cookie: admin, headers: { 'x-jacquard-interne': INTERNE }, body: { identifiant: 'autre', nom: 'Autre', phrase: 'une autre phrase de test', role: 'utilisateur' } });
  const autre = (await f('/api/login', { method: 'POST', headers: { 'user-agent': 'node' }, body: { identifiant: 'autre', phrase: 'une autre phrase de test' } })).cookie;
  check('Second compte créé', cree.status === 201 && !!autre, cree.texte);
  const proj = JSON.parse((await f('/api/projects', { method: 'POST', cookie: admin, body: { name: 'Essai fichiers' } })).texte);
  const pid = proj.id || proj.project?.id; if (!pid) console.log('projet:', JSON.stringify(proj).slice(0, 300));
  const dp = join(dir, 'projets', pid);
  check('Projet créé', !!pid && existsSync(join(dp, 'CONTEXTE.md')), JSON.stringify(proj).slice(0, 200));
  for (const d of ['donnees/_prive', 'Brut']) mkdirSync(join(dp, d), { recursive: true });
  const contenu = Buffer.from('<h1>facture 2026-001</h1>é');
  writeFileSync(join(dp, 'donnees', '2026-001_2026-11-30.html'), contenu);
  writeFileSync(join(dp, 'donnees', '_prive', 'x.txt'), 'privé'); writeFileSync(join(dp, 'Brut', 'b.txt'), 'brut'); writeFileSync(join(dp, '.env'), 'K=1');
  const U = c => `/api/projects/${pid}/telecharger?chemin=${encodeURIComponent(c)}`;
  let x = await f(U('donnees/2026-001_2026-11-30.html'));
  check('Sans session : refusé (401)', x.status === 401, x.status);
  x = await f(U('donnees/2026-001_2026-11-30.html'), { headers: { 'x-jacquard-token': AGENT, authorization: `Bearer ${AGENT}` } });
  check('Un agent (jeton, sans session) : refusé (401)', x.status === 401, x.status);
  x = await f(U('donnees/2026-001_2026-11-30.html'), { cookie: admin });
  check('L’utilisateur : fichier servi tel quel (octets identiques)', x.status === 200 && x.buf.equals(contenu), x.status + ' ' + x.texte.slice(0, 80));
  check('… en pièce jointe, nom exact, type html, nosniff, sandbox', /^attachment;.*2026-001_2026-11-30\.html/.test(x.h.get('content-disposition')) && x.h.get('content-type') === 'text/html' && x.h.get('x-content-type-options') === 'nosniff' && /sandbox/.test(x.h.get('content-security-policy')) && Number(x.h.get('content-length')) === contenu.length, JSON.stringify([...x.h]));
  x = await f(U('donnees/2026-001_2026-11-30.html'), { method: 'HEAD', cookie: admin });
  check('HEAD : en-têtes sans corps', x.status === 200 && x.buf.length === 0 && Number(x.h.get('content-length')) === contenu.length);
  x = await f(U('donnees/2026-001_2026-11-30.html'), { method: 'POST', cookie: admin, body: {} });
  check('Écriture (POST) : refusée (405), lecture seule', x.status === 405, x.status);
  x = await f(U('donnees/2026-001_2026-11-30.html'), { cookie: autre });
  check('Autre compte (projet qui ne lui appartient pas) : introuvable (404)', x.status === 404, x.status);
  x = await f(`/api/projects/inconnu-xyz/telecharger?chemin=a.txt`, { cookie: admin });
  check('Projet inexistant : 404', x.status === 404, x.status);
  for (const [c, code] of [['donnees/_prive/x.txt', 403], ['Brut/b.txt', 403], ['.env', 403], ['../../../etc/passwd', 403], ['..%2f..%2fjacquard.db', 403], ['donnees', 400], ['', 400], ['donnees/absent.txt', 404]]) {
    x = await f(U(c), { cookie: admin });
    check(`L’utilisateur, chemin « ${c} » : refusé (${code})`, x.status === code, x.status + ' ' + x.texte.slice(0, 100));
  }
  x = await f(`/api/projects/${pid}/telecharger?chemin=${encodeURIComponent('donnees/2026-001_2026-11-30.html')}`, { cookie: admin, headers: { origin: 'https://evil.example' } });
  check('Origine étrangère : refusée', x.status === 403, x.status);
} finally { srv.kill(); }

// ---------- C. Appli de bureau : logique de chemin (electron/fichier-glisser.cjs) ----------
console.log('— C. Appli de bureau : chemins et presse-papiers');
for (const [pid, rel] of [['../x', 'a.txt'], ['a b', 'a.txt'], ['', 'a.txt'], ['p', ''], ['p', '../a.txt'], ['p', 'a/../../b'], ['p', 'C:\\Windows\\win.ini'], ['p', 'donnees/_prive/x'], ['p', 'Brut/x'], ['p', '.git/config'], ['p', 'a\0b'], ['p', 'x'.repeat(500)], [5, 'a'], ['p', null]]) {
  let err = null; try { G.valider(pid, rel); } catch (e) { err = e; }
  check(`valider refuse (${JSON.stringify(pid)}, ${JSON.stringify(String(rel).slice(0, 30))})`, !!err);
}
const v = G.valider('mon-projet', '\\donnees\\2026-001_2026-11-30.html');
check('valider accepte un chemin normal', v.pid === 'mon-projet' && v.rel === 'donnees/2026-001_2026-11-30.html' && v.nom === '2026-001_2026-11-30.html', JSON.stringify(v));
check('nomSur : caractères interdits, nom réservé, points finaux, vide', G.nomSur('a:b*c?.txt') === 'a_b_c_.txt' && G.nomSur('CON.txt') === '_CON.txt' && G.nomSur('x. .') === 'x' && G.nomSur('') === 'fichier' && G.nomSur('..\\..\\x.txt') === '.._.._x.txt' && G.nomSur('é'.repeat(300) + '.pdf').length <= 150);

const dossier = join(tmp, 'temp-appli', 'jacquard-fichiers');
let appels = [], t0 = 1e12, mode = 'ok';
const recuperer = async u => { appels.push(u); if (mode === 'ko') return { ok: false, status: 404, headers: new Map(), arrayBuffer: async () => new ArrayBuffer(0) }; const b = Buffer.from('contenu:' + u); return { ok: true, status: 200, headers: new Map([['content-length', String(b.length)]]), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) }; };
const g = G.creerGlisseur({ dossier, origin: 'https://jacquard.exemple', recuperer, maintenant: () => t0 });
check('Avant téléchargement : rien de prêt', g.pret('p', 'donnees/a.html') === null);
const fichier = await g.preparer('p', 'donnees/a.html');
check('Téléchargé dans le dossier temporaire, nom d’origine, contenu reçu', fichier.startsWith(dossier + sep) && fichier.endsWith(sep + 'a.html') && readFileSync(fichier, 'utf8').startsWith('contenu:https://jacquard.exemple/api/projects/p/telecharger?chemin=donnees%2Fa.html'), fichier);
check('Une seule requête, vers la route de lecture seule', appels.length === 1 && /^https:\/\/jacquard\.exemple\/api\/projects\/p\/telecharger\?chemin=/.test(appels[0]));
check('pret() rend le même fichier, sans réseau', g.pret('p', 'donnees/a.html') === fichier && appels.length === 1);
await g.preparer('p', 'donnees/a.html'); check('Deuxième préparation : réutilisée (pas de nouvelle requête)', appels.length === 1);
await Promise.all([g.preparer('p', 'donnees/b.html'), g.preparer('p', 'donnees/b.html')]); check('Deux préparations en même temps : un seul téléchargement', appels.length === 2);
t0 += G.VALIDITE_MS + 1;
check('Après la validité : plus prêt (la page retombe sur le glisser du navigateur)', g.pret('p', 'donnees/a.html') === null);
await g.preparer('p', 'donnees/a.html'); check('… puis retéléchargé', appels.length === 3);
const avant = appels.length;
for (const [p, rel] of [['p', '../../x'], ['p', 'C:\\x'], ['../p', 'a'], ['p', 'Brut/a']]) { let e = null; try { await g.preparer(p, rel); } catch (err) { e = err; } check(`Chemin refusé AVANT toute requête : ${p} ${rel}`, !!e && appels.length === avant); }
check('pret() avec un chemin non préparé ou hostile : null', g.pret('p', 'autre.txt') === null && g.pret('p', '../x') === null && g.pret(1, 2) === null);
mode = 'ko'; let e1 = null; try { await g.preparer('p', 'donnees/inconnu.html'); } catch (e) { e1 = e; }
check('Téléchargement refusé par Jacquard (404/403) : erreur claire, rien d’écrit', !!e1 && /HTTP 404/.test(e1.message) && g.pret('p', 'donnees/inconnu.html') === null);
mode = 'ok';
const hostile = await g.preparer('p', 'donnees/..\\..\\evil.txt').catch(e => e);
check('Nom piégé (..\\..) : refusé', hostile instanceof Error);
const bizarre = await g.preparer('p', 'donnees/a:b*c.txt');
check('Nom de fichier à caractères interdits : assaini, reste dans le dossier temporaire', G.dedans(dossier, bizarre) && /a_b_c\.txt$/.test(bizarre), bizarre);
// Purge des vieux fichiers
const vieux = join(dossier, 'vieux'); mkdirSync(vieux, { recursive: true }); writeFileSync(join(vieux, 'x.txt'), 'x');
const ancien = new Date(Date.now() - 3 * 24 * 3600e3); utimesSync(vieux, ancien, ancien);
const g2 = G.creerGlisseur({ dossier, origin: 'https://jacquard.exemple', recuperer, maintenant: () => Date.now() }); g2.purger();
check('Purge : un dossier vieux de 3 jours est effacé, les récents restent', !existsSync(vieux) && readdirSync(dossier).length >= 1);

// Presse-papiers : le FICHIER (PowerShell sans fenêtre, chemin par variable d'environnement, jamais dans la commande)
const c = G.commandeCopie('C:\\Users\\M\\x; Remove-Item -Recurse C:\\ #.txt');
check('Commande : PowerShell caché, chemin hors de la ligne de commande (pas d’injection)', c.exe === 'powershell.exe' && c.args.includes('Hidden') && c.args.includes('-NonInteractive') && !c.args.join(' ').includes('Remove-Item') && c.env.JACQUARD_FICHIER.includes('Remove-Item') && c.args.at(-1) === 'Set-Clipboard -LiteralPath $env:JACQUARD_FICHIER');
let vu = null, secoursAppele = null;
let how = await G.copierFichier(fichier, dossier, { lancer: async (exe, args, o) => { vu = { exe, args, env: o.env, cache: o.windowsHide }; return 0; }, secours: f2 => { secoursAppele = f2; } });
check('Copie réussie par PowerShell : fichier mis en variable, fenêtre cachée, pas de secours', how === 'powershell' && vu.env.JACQUARD_FICHIER === fichier && vu.cache === true && !secoursAppele);
how = await G.copierFichier(fichier, dossier, { lancer: async () => 1, secours: f2 => { secoursAppele = f2; } });
check('PowerShell en échec : secours FileNameW (presse-papiers natif)', how === 'filenamew' && secoursAppele === fichier);
how = await G.copierFichier(fichier, dossier, { lancer: async () => { throw new Error('introuvable'); }, secours: f2 => { secoursAppele = f2 + '!'; } });
check('PowerShell absent : secours aussi', how === 'filenamew' && secoursAppele === fichier + '!');
let e2 = null; try { await G.copierFichier(join(tmp, 'projet', 'donnees', 'note.md'), dossier, { lancer: async () => 0 }); } catch (e) { e2 = e; }
check('Un fichier hors du dossier temporaire n’est jamais copié', !!e2);
const buf = G.bufferFileNameW('C:\\t\\a.txt');
check('Format FileNameW : UTF-16 terminé par un nul', buf.length === ('C:\\t\\a.txt'.length + 1) * 2 && buf.readUInt16LE(buf.length - 2) === 0 && buf.toString('utf16le', 0, buf.length - 2) === 'C:\\t\\a.txt');

// Fil de fer : le branchement Electron ne reçoit jamais de chemin du PC et ne sert que la fenêtre de Jacquard.
const main = readFileSync(join(ROOT, 'electron', 'main.cjs'), 'utf8'), pre = readFileSync(join(ROOT, 'electron', 'preload.cjs'), 'utf8');
check('main.cjs : les trois commandes vérifient la fenêtre appelante et n’utilisent que le glisseur validé', /depuisJacquard\(e\)[\s\S]*jacquard:fichier-glisser[\s\S]*g\.pret\(pid, rel\)[\s\S]*startDrag\(\{ file: fichier/.test(main) && (main.match(/depuisJacquard\(e\)/g) || []).length >= 3);
check('preload.cjs : (projet, chemin relatif) seulement, aucun chemin du PC en paramètre', /preparerFichier: \(pid, rel\)/.test(pre) && /glisserFichier: \(pid, rel\)/.test(pre) && /copierFichier: \(pid, rel\)/.test(pre) && !/startDrag|clipboard/.test(pre));

// Glisser ou coller vers la zone de saisie (30/11) : toute adresse interne d'un fichier de projet, quel que soit son
// type, est reconnue (pour devenir une pièce jointe) ; rien d'autre ne l'est.
{
  const { fichierInterne, fichierDuTransfert, MIME_FICHIER } = await import('../web/fichiers-glisser.js');
  const O = 'https://nas.exemple:8444', rel = 'donnees/pieces-jointes/7ee01bb1/2026-11-30-19-43-15-document.pdf';
  const url = `${O}/api/projects/jacquard/telecharger?chemin=${encodeURIComponent(rel)}`;
  check('Adresse de la capture de l’utilisateur (PDF) → { jacquard, chemin, nom }', JSON.stringify(fichierInterne(url, O)) === JSON.stringify({ pid: 'jacquard', rel, nom: rel.split('/').pop() }));
  check('Tous les types (pdf, png, docx, xlsx, md, zip) : même traitement', ['a.pdf', 'b.png', 'c.docx', 'd.xlsx', 'e.md', 'f.zip'].every(n => fichierInterne(`/api/projects/p-1/telecharger?chemin=donnees%2F${n}`, O)?.nom === n));
  check('Adresse d’aperçu (brut) et text/uri-list avec commentaire : reconnues', fichierInterne(`/api/projects/jacquard/brut?chemin=donnees%2Fx.png`, O)?.rel === 'donnees/x.png' && fichierInterne(`# lien\r\n${url}\r\n`, O)?.pid === 'jacquard');
  check('Refusées : autre site, autre route, phrase, plusieurs adresses, remontée de dossier, sans chemin', [`https://ailleurs.org/api/projects/jacquard/telecharger?chemin=a.pdf`, `${O}/api/projects/jacquard/fichiers?chemin=a.pdf`, `voir ${url}`, `${url}\n${url}`, `${O}/api/projects/jacquard/telecharger?chemin=..%2F..%2Fetc%2Fpasswd`, `${O}/api/projects/jacquard/telecharger`, '', null].every(t => fichierInterne(t, O) === null));
  const dt = d => ({ getData: k => d[k] || '' });
  check('Transfert : type dédié d’abord, puis text/uri-list, puis text/plain', fichierDuTransfert(dt({ [MIME_FICHIER]: JSON.stringify({ pid: 'jacquard', rel: 'donnees/a.zip' }) }), O)?.nom === 'a.zip' && fichierDuTransfert(dt({ 'text/uri-list': url }), O)?.pid === 'jacquard' && fichierDuTransfert(dt({ 'text/plain': url }), O)?.pid === 'jacquard' && fichierDuTransfert(dt({ 'text/plain': 'bonjour' }), O) === null);
}

rmSync(tmp, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true });
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
