#!/usr/bin/env node
// Tests de server/historique-projets.mjs (07/12) : un dépôt Git par projet, à côté du dossier ; commit regroupé après
// les tours ; gros médias, secrets et sous-dépôts exclus ; retour en arrière sans rien perdre ; poussée Forgejo (dépôt
// privé créé au besoin, jeton jamais dans la ligne de commande), jamais pour un projet sensible.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createHistoriqueProjets } from '../server/historique-projets.mjs';

let n = 0;
const vrai = (c, m) => { assert.ok(c, m); n++; console.log('✓', m); };
const T = mkdtempSync(join(tmpdir(), 'jq-histo-'));
const projets = { alpha: { id: 'alpha', name: 'Alpha' }, secret: { id: 'secret', name: 'Secret', sensible: 1 } };
const fils = { f1: { id: 'f1', title: 'Rédiger la lettre', provider: 'claude', model: 'opus' }, f2: { id: 'f2', title: 'Fil caché', incognito: 1 } };
const db = { getProject: id => projets[id] || null, getThread: id => fils[id] || null };
const dir = id => { const d = join(T, 'projets', id); mkdirSync(d, { recursive: true }); return d; };
const journal = [];
const forgeDir = join(T, 'forge');
const appels = [];
const fakeFetch = async (url, o = {}) => {
  appels.push({ url, methode: o.method || 'GET', auth: o.headers?.authorization });
  const m = url.match(/\/repos\/([^/]+)\/([^/]+)$/);
  if (m && !o.method) return { status: existsSync(join(forgeDir, m[1], `${m[2]}.git`)) ? 200 : 404, ok: existsSync(join(forgeDir, m[1], `${m[2]}.git`)) };
  if (/\/user\/repos$/.test(url) && o.method === 'POST') { const b = JSON.parse(o.body); vrai(b.private === true, 'dépôt Forgejo créé en PRIVÉ'); execFileSync('git', ['init', '-q', '--bare', join(forgeDir, 'proprio', `${b.name}.git`)]); return { status: 201, ok: true }; }
  return { status: 500, ok: false };
};
const reglages = { taille_max_mo: 1, forgejo: { url: `file://${forgeDir}`, proprietaire: 'proprio' } };
const H = createHistoriqueProjets({ db, projectDir: dir, dossier: join(T, 'historique-projets'), reglages: () => reglages, journal: (p, l) => journal.push(l), env: { ...process.env, FORGEJO_TOKEN: 'jeton-tres-secret' }, fetch: fakeFetch, delaiMs: 50, cles: () => ({}) });
const git = (...a) => execFileSync('git', ['--git-dir', H.gitDir('alpha'), ...a], { encoding: 'utf8' }).trim();
const attendre = ms => new Promise(r => setTimeout(r, ms));

const A = dir('alpha');
writeFileSync(join(A, 'lettre.md'), 'Version 1\n');
mkdirSync(join(A, 'donnees'), { recursive: true });
writeFileSync(join(A, 'donnees', 'notes.txt'), 'note\n');
writeFileSync(join(A, 'film.mp4'), 'x');                              // média : exclu par motif
writeFileSync(join(A, 'gros.pdf'), Buffer.alloc(2 * 1048576, 1));     // > 1 Mo : exclu par taille
writeFileSync(join(A, '.env'), 'CLE=abc\n');                          // secret
writeFileSync(join(A, 'api-token.txt'), 'abc\n');                     // secret
mkdirSync(join(A, 'code', '.git'), { recursive: true }); writeFileSync(join(A, 'code', 'x.py'), 'print(1)\n'); // a son propre Git
mkdirSync(join(A, 'projets', 'enfant'), { recursive: true }); for (const f of ['CONTEXTE.md', 'memoire.md', 'plan.md']) writeFileSync(join(A, 'projets', 'enfant', f), 'x\n'); // sous-projet
mkdirSync(join(A, 'node_modules', 'p'), { recursive: true }); writeFileSync(join(A, 'node_modules', 'p', 'i.js'), '1');

let r = await H.sauvegarder('alpha', { message: 'Premier', pousser: false });
vrai(r.sha && /^[0-9a-f]{40}$/.test(r.sha), 'premier enregistrement : un commit');
vrai(!existsSync(join(A, '.git')), 'aucun .git dans le dossier du projet (dépôt rangé à côté)');
const suivis = git('ls-files').split('\n');
vrai(suivis.includes('lettre.md') && suivis.includes('donnees/notes.txt'), 'fichiers ordinaires suivis');
for (const f of ['projets/enfant/plan.md', 'film.mp4', 'gros.pdf', '.env', 'api-token.txt', 'code/x.py', 'node_modules/p/i.js']) vrai(!suivis.includes(f), `${f} n'entre pas dans Git`);
const l0 = await H.liste('alpha');
vrai(l0.exclus.some(x => x.chemin === 'gros.pdf' && /NAS/.test(x.raison)) && l0.exclus.some(x => x.chemin === 'code/' && /propre Git/.test(x.raison)), 'liste des exclus avec la raison (gros fichier → NAS, sous-dépôt)');
r = await H.sauvegarder('alpha', { pousser: false });
vrai(r.rien === true && git('rev-list', '--count', 'HEAD') === '1', 'rien de changé : pas de commit vide');

// Commit regroupé après une rafale de messages de deux fils ; un fil incognito n'est pas nommé.
writeFileSync(join(A, 'lettre.md'), 'Version 2\n');
H.signaler('alpha', { fil: 'f1' }); H.signaler('alpha', { fil: 'f2' }); H.signaler('alpha', { fil: 'f1' });
await attendre(200); await H._attendre('alpha');
vrai(git('rev-list', '--count', 'HEAD') === '2', 'trois messages en rafale → un seul commit');
const msg = git('log', '-1', '--format=%B');
vrai(/Rédiger la lettre/.test(msg) && !/Fil caché/.test(msg), 'message du commit : titre du fil, pas le fil incognito');
vrai(H.signaler('inconnu') === false, 'projet inconnu : ignoré');

// Un fichier devenu trop gros sort de l'index (il reste dans le dossier et dans l'ancienne version).
writeFileSync(join(A, 'donnees', 'notes.txt'), Buffer.alloc(2 * 1048576, 2));
await H.sauvegarder('alpha', { message: 'notes grossies', pousser: false });
vrai(!git('ls-files').split('\n').includes('donnees/notes.txt') && existsSync(join(A, 'donnees', 'notes.txt')), 'fichier devenu gros : retiré de Git, laissé sur le disque');
writeFileSync(join(A, 'donnees', 'notes.txt'), 'note\n');
await H.sauvegarder('alpha', { message: 'notes', pousser: false });

// Liste, détail, diff, contenu.
const l = await H.liste('alpha');
vrai(l.versions.length === 4 && l.versions[0].titre === 'notes' && l.versions.at(-1).titre === 'Premier', 'liste des versions, la plus récente d’abord');
const v1 = l.versions.at(-1).sha, v2 = l.versions[2].sha;
vrai((await H.version('alpha', v2)).fichiers.some(f => f.chemin === 'lettre.md' && f.etat === 'modifié'), 'détail d’une version : fichiers modifiés');
vrai(/-Version 1\n\+Version 2/.test((await H.diff('alpha', v2, 'lettre.md')).diff), 'différences d’un fichier');
vrai(String(await H.contenu('alpha', v1, 'lettre.md')) === 'Version 1\n', 'contenu d’un fichier dans une ancienne version');
await assert.rejects(H.diff('alpha', v2, '../x'), /invalide/); n++; console.log('✓ chemin avec .. refusé');
await assert.rejects(H.version('alpha', 'HEAD;rm'), /inconnue/); n++; console.log('✓ version non hexadécimale refusée');

// Retour en arrière d'un fichier puis du projet : rien n'est perdu.
writeFileSync(join(A, 'lettre.md'), 'Version 3 pas encore enregistrée\n');
r = await H.restaurer('alpha', v1, { chemin: 'lettre.md' });
vrai(readFileSync(join(A, 'lettre.md'), 'utf8') === 'Version 1\n', 'fichier remis à la version choisie');
const titres = git('log', '-2', '--format=%s').split('\n');
vrai(/^Retour de lettre\.md/.test(titres[0]) && titres[1] === 'Avant retour en arrière', 'l’état non enregistré est sauvé AVANT le retour');
vrai(String(await H.contenu('alpha', git('rev-parse', 'HEAD~1'), 'lettre.md')) === 'Version 3 pas encore enregistrée\n', 'la version d’avant reste lisible dans l’historique');
await assert.rejects(H.restaurer('alpha', v1, { chemin: 'nouveau.md' }), /n'existait pas/); n++; console.log('✓ retour d’un fichier absent de la version : refusé, rien changé');
writeFileSync(join(A, 'ajout.md'), 'ajouté après\n'); await H.sauvegarder('alpha', { pousser: false });
const avant = Number(git('rev-list', '--count', 'HEAD'));
r = await H.restaurer('alpha', v2);
vrai(readFileSync(join(A, 'lettre.md'), 'utf8') === 'Version 2\n' && !existsSync(join(A, 'ajout.md')), 'projet entier remis à la version choisie');
vrai(existsSync(join(A, 'gros.pdf')) && existsSync(join(A, 'film.mp4')) && existsSync(join(A, '.env')) && existsSync(join(A, 'code', 'x.py')), 'gros médias, secrets et sous-dépôt jamais touchés par un retour');
vrai(Number(git('rev-list', '--count', 'HEAD')) === avant + 1 && git('cat-file', '-t', v1) === 'commit', 'retour = nouveau commit ; aucune version effacée');

// Poussée vers Forgejo.
let p = await H.pousser('alpha');
vrai(p.pousse === true, 'poussée vers Forgejo réussie');
const nu = join(forgeDir, 'proprio', 'projet-alpha.git');
vrai(execFileSync('git', ['--git-dir', nu, 'rev-parse', 'main'], { encoding: 'utf8' }).trim() === git('rev-parse', 'HEAD'), 'Forgejo a la même dernière version');
vrai(appels.every(a => a.auth === 'token jeton-tres-secret'), 'API Forgejo appelée avec le jeton');
vrai(!readFileSync(join(H.gitDir('alpha'), 'config'), 'utf8').includes('jeton-tres-secret') && !/jeton-tres-secret/.test(JSON.stringify(await H.liste('alpha'))), 'jeton jamais écrit dans le dépôt ni rendu à l’interface');
const nbPost = appels.filter(a => a.methode === 'POST').length;
writeFileSync(join(A, 'lettre.md'), 'Version 4\n'); await H.sauvegarder('alpha', { pousser: false });
p = await H.pousser('alpha');
vrai(p.pousse && appels.filter(a => a.methode === 'POST').length === nbPost, 'deuxième poussée : dépôt existant, pas recréé');

const S = dir('secret'); writeFileSync(join(S, 'x.md'), 'privé\n');
await H.sauvegarder('secret', { pousser: false });
p = await H.pousser('secret');
vrai(!p.pousse && !existsSync(join(forgeDir, 'proprio', 'projet-secret.git')) && existsSync(join(H.gitDir('secret'), 'HEAD')), 'projet sensible : historique sur le NAS, jamais poussé');
vrai((await H.liste('secret')).forgejo === null, 'projet sensible : pas de lien Forgejo affiché');

const H2 = createHistoriqueProjets({ db, projectDir: dir, dossier: join(T, 'historique-projets'), reglages: () => reglages, env: { PATH: process.env.PATH }, fetch: fakeFetch, cles: () => ({}) });
p = await H2.pousser('alpha');
vrai(!p.pousse && /jeton/.test(p.raison), 'sans jeton : rien ne part, raison notée');

projets.code = { id: 'code', name: 'Code' }; { const C = dir('code'); mkdirSync(join(C, '.git')); writeFileSync(join(C, 'a.js'), '1'); }
vrai((await H.sauvegarder('code')).deja_git && !existsSync(H.gitDir('code')), 'dossier du projet déjà dépôt Git (jacquard-next) : pas de second historique');
{ appels.length = 0; const H3 = createHistoriqueProjets({ db, projectDir: dir, dossier: join(T, 'historique-projets'), reglages: () => reglages, env: { PATH: process.env.PATH }, fetch: fakeFetch, cles: () => ({ forgejo: { cle: 'jeton-du-fichier-secret' } }) });
  writeFileSync(join(A, 'lettre.md'), 'Version 5\n'); await H3.sauvegarder('alpha', { pousser: false }); const p3 = await H3.pousser('alpha');
  vrai(p3.pousse && appels.every(a => a.auth === 'token jeton-du-fichier-secret'), 'jeton lu dans le fichier secret des services du NAS (clé forgejo)'); }
{ appels.length = 0; const r2 = { ...reglages, forgejo: { ...reglages.forgejo, cle: 'forgejo_historique' } };
  const H4 = createHistoriqueProjets({ db, projectDir: dir, dossier: join(T, 'historique-projets'), reglages: () => r2, env: { PATH: process.env.PATH }, fetch: fakeFetch, cles: () => ({ forgejo_agents: { cle: 'jeton-agents' }, forgejo_historique: { cle: 'jeton-dedie' } }) });
  writeFileSync(join(A, 'lettre.md'), 'Version 6\n'); await H4.sauvegarder('alpha', { pousser: false }); const p4 = await H4.pousser('alpha');
  vrai(p4.pousse && appels.length && appels.every(a => a.auth === 'token jeton-dedie'), 'clé réglable (forgejo.cle) : jeton du compte dédié, jamais celui des agents'); }
// Secrets dans le contenu : jamais dans Git, même sous un nom banal ; _prive exclu.
{
  writeFileSync(join(A, 'notes-config.md'), '# Réglages\nmot_de_passe = Tr0ub4dor&3xyz\n');
  writeFileSync(join(A, 'cle.txt'), '\u002d----BEGIN OPENSSH PRIVATE KEY-----\nabc\n');
  writeFileSync(join(A, 'doc.md'), 'Le jeton se lit avec process.env.FORGEJO_TOKEN ; token: ${x}\n');
  mkdirSync(join(A, '_prive'), { recursive: true }); writeFileSync(join(A, '_prive', 'n3.md'), 'privé\n');
  await H.sauvegarder('alpha', { pousser: false });
  const ls = git('ls-files').split('\n');
  vrai(!ls.includes('notes-config.md') && !ls.includes('cle.txt') && existsSync(join(A, 'cle.txt')), 'mot de passe en clair et clé privée sous des noms banals : hors de Git, laissés sur le disque');
  vrai(ls.includes('doc.md'), 'texte qui parle d’un jeton sans le contenir : gardé (pas de faux positif)');
  vrai(!ls.some(f => f.startsWith('_prive/')), 'dossier _prive (N3) jamais dans Git');
  const ex = (await H.liste('alpha')).exclus;
  vrai(ex.some(x => x.chemin === 'cle.txt' && /clé privée/.test(x.raison)), 'l’onglet Historique dit quel fichier est gardé hors de Git et pourquoi');
  writeFileSync(join(A, 'cle.txt'), '\u002d----BEGIN OPENSSH PRIVATE KEY-----\nautre\n');
  await H.sauvegarder('alpha', { pousser: false });
  vrai(!git('ls-files').split('\n').includes('cle.txt'), 'fichier à secret modifié ensuite : reste hors de Git');
  vrai(!/BEGIN OPENSSH|Tr0ub4dor/.test(execFileSync('git', ['--git-dir', H.gitDir('alpha'), 'log', '-p', '--all'], { encoding: 'utf8' })), 'aucun secret dans tout l’historique');
  // Alerte faible (motif « mot de passe en clair » sur du code) : le fichier reste versionné, l'alerte est seulement signalée.
  mkdirSync(join(A, 'Source'), { recursive: true });
  writeFileSync(join(A, 'Source', 'OroMenu.cpp'), 'void AOroMenu::Gagner()\n{\n\tJeton = ++JetonCourant;\n\tJeton++;\n}\n');
  writeFileSync(join(A, 'serveur.mjs'), "const TOKEN = randomBytes(24).toString('hex');\n");
  await H.sauvegarder('alpha', { pousser: false });
  const ls2 = git('ls-files').split('\n');
  vrai(ls2.includes('Source/OroMenu.cpp') && ls2.includes('serveur.mjs'), 'OroMenu.cpp avec « Jeton = ++JetonCourant » et TOKEN = randomBytes(…) : restent versionnés (alerte faible)');
  const l2 = await H.liste('alpha');
  vrai(l2.alertes?.some(x => x.chemin === 'Source/OroMenu.cpp' && /à vérifier/.test(x.raison)) && !l2.exclus.some(x => x.chemin === 'Source/OroMenu.cpp'), 'alerte faible signalée dans l’onglet Historique, sans exclusion');
  vrai(journal.some(l => /à vérifier/.test(l) && /OroMenu\.cpp/.test(l)), 'alerte faible notée au journal du projet');
  vrai(!git('ls-files').split('\n').includes('notes-config.md'), 'mot de passe littéral (Tr0ub4dor…) : reste une alerte forte, hors de Git');
  writeFileSync(join(A, 'Source', 'OroMenu.cpp'), 'void AOroMenu::Gagner() {}\n');
  await H.sauvegarder('alpha', { pousser: false });
  vrai(!(await H.liste('alpha')).alertes?.some(x => x.chemin === 'Source/OroMenu.cpp'), 'alerte faible levée quand le fichier ne la déclenche plus');
}
reglages.actif = false;
vrai(H.signaler('alpha', { fil: 'f1' }) === false && (await H.sauvegarder('alpha')).coupe, 'historique coupé dans les réglages : aucun commit');
reglages.actif = true;
vrai(readdirSync(join(T, 'historique-projets')).filter(x => x.endsWith('.git')).sort().join(',') === 'alpha.git,secret.git', 'un dépôt par projet');

console.log(`\n${n} vérifications OK — historique Git des projets`);
