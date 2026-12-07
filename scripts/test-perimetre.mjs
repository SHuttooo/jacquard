// Périmètre strict (#16, 30/11) : un agent ne modifie que ce qui est demandé. Cas réel : « dictée : ajouter AI slop au
// vocabulaire » a aussi retiré « chantier » et « noyau ». Vérifie l'analyse pure (server/perimetre.mjs), la lecture du
// verdict « hors périmètre » (server/preuve.mjs) et le refus de livraison d'un chantier (server/chantiers.mjs).
// Usage : node --no-warnings scripts/test-perimetre.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { analyserPerimetre, changementsDeDiff, changementsDOutils, changementsDuTour, elementDeLigne, consigneHorsPerimetre, ligneHorsPerimetre, fichiersDesFusions } from '../server/perimetre.mjs';
import { empreinteGit } from '../server/fin-fiable.mjs';
import { lireVerdict, collecterPreuves } from '../server/preuve.mjs';
import { createChantiers, ENV_GIT_AGENT } from '../server/chantiers.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, i = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, String(i).slice(0, 400)); } };

// --- Analyse pure ------------------------------------------------------------------------------------------------
const VOCAB = 'vocabulaire:\n  - Jacquard\n  - chantier\n  - noyau\n  - Forgejo\n';
const diffDictee = `diff --git a/config/dictee.yaml b/config/dictee.yaml
--- a/config/dictee.yaml
+++ b/config/dictee.yaml
@@ -1,5 +1,4 @@
 vocabulaire:
   - Jacquard
-  - chantier
-  - noyau
   - Forgejo
+  - AI slop
`;
let p = analyserPerimetre({ demande: 'dictée : ajouter AI slop au vocabulaire', changements: changementsDeDiff(diffDictee) });
vrai(p.hors.length === 1 && p.hors[0].elements.includes('chantier') && p.hors[0].elements.includes('noyau'), 'cas réel : « chantier » et « noyau » retirés sans demande → hors périmètre', JSON.stringify(p));
vrai(/hors périmètre/i.test(p.texte) && /chantier/.test(p.resume), 'texte des preuves et résumé citent les éléments');
vrai(/chantier/.test(consigneHorsPerimetre(p)) && /Remets/.test(consigneHorsPerimetre(p)) && /Hors périmètre/.test(ligneHorsPerimetre(p)), 'consigne de relance et ligne de badge');

p = analyserPerimetre({ demande: 'dictée : ajoute AI slop au vocabulaire', changements: changementsDeDiff(diffDictee.replace('-  - chantier\n-  - noyau\n', '')) });
vrai(!p.hors.length && !p.douteux.length, 'ajout seul : rien à signaler');

p = analyserPerimetre({ demande: 'retire noyau du vocabulaire et ajoute AI slop', changements: changementsDeDiff(diffDictee) });
vrai(!p.hors.length && p.douteux.length === 1 && p.douteux[0].elements.includes('chantier') && !p.douteux[0].elements.includes('noyau'), 'demande de retrait ciblé : l\'élément nommé passe, l\'autre est à justifier (jugé par le modèle)', JSON.stringify(p));

p = analyserPerimetre({ demande: 'nettoie le vocabulaire (doublons, mots inutiles)', changements: changementsDeDiff(diffDictee) });
vrai(!p.hors.length && !p.douteux.length, 'ménage demandé : retraits permis');

// Déplacement et retouche : pas un retrait.
const diffDeplace = `diff --git a/l.txt b/l.txt
--- a/l.txt
+++ b/l.txt
@@ -1,3 +1,4 @@
-chantier
 Jacquard
+Forgejo
+chantier
`;
p = analyserPerimetre({ demande: 'ajoute Forgejo à la liste', changements: changementsDeDiff(diffDeplace) });
vrai(!p.hors.length, 'ligne déplacée : pas un retrait', JSON.stringify(p));
const diffRetouche = `diff --git a/c.yaml b/c.yaml
--- a/c.yaml
+++ b/c.yaml
@@ -1,2 +1,2 @@
-  - Forgjo
+  - Forgejo
-delai_s: 30
+delai_s: 60
`;
p = analyserPerimetre({ demande: 'ajoute un commentaire', changements: changementsDeDiff(diffRetouche) });
vrai(!p.hors.length, 'faute corrigée et valeur de clé changée : modification, pas retrait', JSON.stringify(p));

// Fichier supprimé sans demande ; fichier de code modifié : pas jugé ici.
p = analyserPerimetre({ demande: 'ajoute une option --verbose', changements: [{ fichier: 'scripts/vieux.mjs', supprime: true, retraits: [], ajouts: [] }, { fichier: 'server/a.mjs', retraits: ['const x = 1;'], ajouts: [] }] });
vrai(p.hors.length === 1 && p.hors[0].fichier === 'scripts/vieux.mjs', 'fichier supprimé sans demande → hors périmètre ; code non jugé ligne à ligne');
p = analyserPerimetre({ demande: 'supprime scripts/vieux.mjs', changements: [{ fichier: 'scripts/vieux.mjs', supprime: true, retraits: [], ajouts: [] }] });
vrai(!p.hors.length && !p.douteux.length, 'fichier dont la suppression est demandée : permis');

// Markdown : la prose réécrite n'est pas jugée, une entrée de liste retirée l'est.
p = analyserPerimetre({ demande: 'ajoute une section Installation au README', changements: [{ fichier: 'README.md', retraits: ['Ce projet fait des choses très utiles pour tout le monde, et même davantage que prévu au départ.', '- Linux'], ajouts: ['## Installation', 'Lance npm install.'] }] });
vrai(p.hors.length === 1 && p.hors[0].elements.join() === 'Linux', 'Markdown : seule l\'entrée de liste retirée compte', JSON.stringify(p));
vrai(!analyserPerimetre({ demande: 'ajoute x', changements: [{ fichier: 'CONTEXTE.md', retraits: ['- ancien'], ajouts: [] }] }).hors.length, 'fichiers tenus par Jacquard (CONTEXTE.md…) ignorés');

// Éditions d'outils (hors dépôt git) : Edit/MultiEdit.
const ch = changementsDOutils([{ name: 'Edit', input: { file_path: '/nas/Suivi/lexique-dictee-mots.txt', old_string: 'chantier\nnoyau\nJacquard', new_string: 'Jacquard\nAI slop' } }, { name: 'Read', input: { file_path: '/x' } }]);
vrai(ch.length === 1 && ch[0].retraits.includes('noyau'), 'Edit : retraits lus dans old_string / new_string');
p = analyserPerimetre({ demande: 'ajoute AI slop au lexique', changements: ch });
vrai(p.hors.length === 1 && p.hors[0].elements.includes('noyau'), 'Edit hors dépôt : retrait hors périmètre repéré');
vrai(elementDeLigne('  # commentaire') === null && elementDeLigne('  - terme: chantier').valeur === 'chantier', 'lignes de commentaire ignorées ; entrée « clé: valeur » lue');

// Entrées yaml multi-lignes : ajouter un terme et en retirer deux.
p = analyserPerimetre({ demande: 'ajoute le terme AI slop', changements: [{ fichier: 'Suivi/lexique-dictee.yaml', retraits: ['  - terme: chantier', '    niveau: N1', '  - terme: noyau', '    niveau: N1'], ajouts: ['  - terme: AI slop', '    niveau: N1'] }] });
vrai(p.hors.length === 1 && p.hors[0].elements.some(e => /chantier/.test(e)) && p.hors[0].elements.some(e => /noyau/.test(e)) && !p.hors[0].elements.some(e => /niveau/.test(e)), 'lexique yaml : entrées retirées repérées, lignes de détail ignorées', JSON.stringify(p));

// --- Verdict du petit modèle et preuves ----------------------------------------------------------------------------
let v = lireVerdict('NON VÉRIFIÉ\nManque : hors périmètre : chantier et noyau retirés');
vrai(v && v.verifie === false && v.hors_perimetre, 'verdict « hors périmètre » lu');
v = lireVerdict('VÉRIFIÉ\nManque : hors périmètre : noyau retiré');
vrai(v && v.verifie === false && v.hors_perimetre, '« vérifié » mais hors périmètre → non vérifié');
v = lireVerdict('VÉRIFIÉ\nManque : rien');
vrai(v && v.verifie === true && !v.hors_perimetre, 'verdict vérifié inchangé');
vrai(lireVerdict('{"verifie":true,"manque":"hors périmètre : x"}').verifie === false, 'verdict JSON hors périmètre → non vérifié');
const pr = collecterPreuves({ texte: 'fait', perimetre: '## Périmètre (demande comparée au diff)\nHORS PÉRIMÈTRE : x', max: 6000 });
vrai(pr.startsWith('## Périmètre'), 'section Périmètre en tête des preuves');

// --- Dépôt réel : diff du tour et livraison d'un chantier -----------------------------------------------------------
const root = mkdtempSync(join(tmpdir(), 'jacquard-perimetre-'));
const env = { ...process.env, ...ENV_GIT_AGENT };
const g = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
try {
  g(['init', '-q', '-b', 'master']);
  writeFileSync(join(root, 'dictee.yaml'), VOCAB); writeFileSync(join(root, '.gitignore'), 'data/\n');
  g(['add', '-A']); g(['commit', '-qm', 'base']);
  const avant = g(['rev-parse', 'HEAD']);
  writeFileSync(join(root, 'dictee.yaml'), 'vocabulaire:\n  - Jacquard\n  - Forgejo\n  - AI slop\n');
  g(['commit', '-qam', 'ajout AI slop']);
  p = analyserPerimetre({ demande: 'ajoute AI slop au vocabulaire', changements: changementsDuTour({ dir: root, headAvant: avant, outils: [] }) });
  vrai(p.hors.length === 1 && p.hors[0].fichier === 'dictee.yaml', 'diff du tour lu dans git depuis le HEAD d\'avant le tour', JSON.stringify(p));
  g(['reset', '-q', '--hard', avant]);

  g(['branch', 'next']); g(['worktree', 'add', '-q', join(root, 'data', 'jacquard-next'), 'next']);
  const demandes = { 'aaaaaaaa-1': 'dictée : ajouter AI slop au vocabulaire', 'bbbbbbbb-2': 'dictée : ajouter AI slop au vocabulaire' };
  const C = createChantiers({ root, demandeDe: th => demandes[th] || '' });
  const ca = C.assurer('aaaaaaaa-1');
  writeFileSync(join(ca.dir, 'dictee.yaml'), 'vocabulaire:\n  - Jacquard\n  - Forgejo\n  - AI slop\n'); g(['commit', '-qam', 'AI slop'], ca.dir);
  let r = await C.livrer('aaaaaaaa-1');
  vrai(!r.ok && r.hors_perimetre?.length && /chantier/.test(r.erreur) && !readFileSync(join(root, 'data', 'jacquard-next', 'dictee.yaml'), 'utf8').includes('AI slop'), 'livraison refusée : hors périmètre, next intact', JSON.stringify(r));
  writeFileSync(join(ca.dir, 'dictee.yaml'), VOCAB + '  - AI slop\n'); g(['commit', '-qam', 'remet chantier et noyau'], ca.dir);
  r = await C.livrer('aaaaaaaa-1');
  vrai(r.ok && readFileSync(join(root, 'data', 'jacquard-next', 'dictee.yaml'), 'utf8').includes('noyau'), 'après remise des éléments : livré');
  const cb = C.assurer('bbbbbbbb-2');
  writeFileSync(join(cb.dir, 'dictee.yaml'), 'vocabulaire:\n  - Jacquard\n  - chantier\n  - Forgejo\n  - AI slop\n'); g(['commit', '-qam', 'AI slop, noyau retiré'], cb.dir);
  r = await C.livrer('bbbbbbbb-2', { note: 'retire aussi noyau (demandé par l’utilisateur dans le fil)' });
  vrai(r.ok, 'retrait assumé et nommé dans la note : livré', JSON.stringify(r));
  vrai(createChantiers({ root }).perimetre('aaaaaaaa-1') === null, 'sans demandeDe : pas de contrôle (compatibilité)');
} finally { try { rmSync(root, { recursive: true, force: true }); } catch {} }

// --- Moteur réel + faux fournisseur : tour direct (sans contrôle de preuve) qui retire hors périmètre ------------------
{
  const tmp = mkdtempSync(join(tmpdir(), 'jacquard-perimetre-moteur-'));
  process.env.JACQUARD_TEST_DIR = join(tmp, 'd');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
  const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
  const { openDb } = await imp('db.mjs'); const { createContexte } = await imp('contexte.mjs'); const { createArchive } = await imp('archive.mjs'); const { createRunner } = await imp('runner.mjs');
  const { MARQUEUR_PERIMETRE } = await imp('perimetre.mjs');
  const YAML = (await import('yaml')).default;
  try {
    const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'p.db'));
    const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
    const faux = {
      id: 'faux', nom: 'Faux', type: 'faux', local: true, supportsHistory: true, modele_defaut: 'm', status: async () => ({ ok: true }),
      async *chat({ history = [] }) {
        const dernier = history.at(-1)?.content || '';
        if (dernier.includes(MARQUEUR_PERIMETRE)) { yield { type: 'text', text: 'Remis : « chantier » et « noyau » sont de nouveau dans le lexique.' }; }
        else {
          yield { type: 'tool', id: 't1', name: 'Edit', input: { file_path: '/nas/Suivi/lexique-dictee-mots.txt', old_string: 'chantier\nnoyau\nJacquard', new_string: 'Jacquard\nAI slop' } };
          yield { type: 'text', text: "J'ai ajouté AI slop au lexique." };
        }
        yield { type: 'done', usage: { input_tokens: 100, output_tokens: 10 } };
      },
    };
    const prov = { faux };
    const contexte = createContexte({ root: ROOT, projetsDir: join(process.env.JACQUARD_TEST_DIR, 'projets'), db, getRegles: () => regles });
    const runner = createRunner({ db, archive: createArchive({ localDir: join(process.env.JACQUARD_TEST_DIR, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ list: Object.values(prov), byId: prov }), root: ROOT, token: 'x', port: 1, reglages: () => ({ preuve: { modeles: ['faux:m'] } }) });
    const proj = db.createProject({ name: 'Essai périmètre', niveau: 'edition' });
    const th = db.createThread({ project_id: proj.id, title: 'Dictée' });
    await runner.runTurn({ thread: db.getThread(th.id), sel: 'faux:m', author: 'proprio', text: 'dictée : ajouter AI slop au vocabulaire' });
    const pause = ms => new Promise(r => setTimeout(r, ms));
    for (let i = 0; i < 200 && (db.listMessages(th.id).filter(m => m.role === 'assistant').length < 2 || runner.running.has(th.id)); i++) await pause(50);
    const ms = db.listMessages(th.id), reps = ms.filter(m => m.role === 'assistant');
    const meta = m => { try { return JSON.parse(m.meta || '{}'); } catch { return {}; } };
    vrai(/Hors périmètre/.test(reps[0]?.content || '') && /noyau/.test(reps[0]?.content || ''), 'moteur : ligne « ⚠ Hors périmètre » sous la réponse', reps[0]?.content);
    vrai(meta(reps[0]).perimetre?.hors?.[0]?.elements?.includes('chantier') && meta(reps[0]).perimetre.relance === true, 'moteur : meta.perimetre (éléments, relance)', JSON.stringify(meta(reps[0]).perimetre));
    vrai(ms.filter(m => m.role === 'user' && m.author === 'jacquard' && m.content.startsWith(MARQUEUR_PERIMETRE)).length === 1 && reps.length === 2 && !/Hors périmètre/.test(reps[1]?.content || ''), 'moteur : UNE relance pour remettre les éléments, pas de boucle', JSON.stringify(ms.map(m => [m.role, m.author, m.content.slice(0, 60)])));
  } finally { try { rmSync(tmp, { recursive: true, force: true }); } catch {} }
}

// --- Fusion de next pendant le tour (03/12, noté par Évolution ; règle sûre demandée par le coordinateur) ----------
// Seuls les commits DÉJÀ dans next au début du tour (nextAvant) sont écartés. Cas réels : (a) commit direct du fil,
// (b) commit sur une branche annexe fusionnée dans le chantier, (c) fusion de next. Aucun commit ni fichier du fil ne
// doit sortir du contrôle ; next avancé PENDANT le tour reste jugé (prudence) ; livraison dans next sans effet.
{
  const tmp2 = mkdtempSync(join(tmpdir(), 'perim-fusion-'));
  const g = (...a) => execFileSync('git', a, { cwd: tmp2, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const ecrire = (n, t) => writeFileSync(join(tmp2, n), t);
  try {
    g('init', '-q', '-b', 'chantier'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'core.autocrlf', 'false');
    ecrire('CHANGELOG.md', '# Notes\n- v1 : ancienne note\n- v0 : premiere\n');
    ecrire('liste.yaml', 'mots:\n  - alpha\n  - beta\n');
    ecrire('vieux.txt', 'a jeter\n');
    ecrire('mien.yaml', 'cle: 1\n');
    ecrire('autre.yaml', 'x:\n  - un\n  - deux\n');
    g('add', '-A'); g('commit', '-q', '-m', 'base');
    g('branch', 'next');
    g('checkout', '-q', 'next');
    ecrire('CHANGELOG.md', '# Notes\n- v2 : nouvelle note\n'); ecrire('liste.yaml', 'mots:\n  - alpha\n');
    g('rm', '-q', 'vieux.txt'); g('add', '-A'); g('commit', '-q', '-m', 'Notes de version (next)');
    g('checkout', '-q', 'chantier');
    // Début du tour : HEAD et next notés (empreinteGit).
    const headAvant = g('rev-parse', 'HEAD'), nextAvant = g('rev-parse', 'next');
    const debut = new Date(Date.now() - 60e3).toISOString();
    // (a) commit direct du fil
    ecrire('mien.yaml', 'cle: 2\n'); g('add', '-A'); g('commit', '-q', '-m', 'correctif du fil (a)');
    // (b) branche annexe : un commit qui retire un élément d'une autre liste, fusionnée dans le chantier
    g('checkout', '-q', '-b', 'annexe');
    ecrire('autre.yaml', 'x:\n  - un\n'); g('add', '-A'); g('commit', '-q', '-m', 'commit annexe (b)');
    g('checkout', '-q', 'chantier'); g('merge', '-q', '--no-ff', '--no-edit', '-m', 'fusion annexe (b)', 'annexe');
    // (c) fusion de next
    g('merge', '-q', '--no-ff', '--no-edit', '-m', 'fusion de next (c)', 'next');
    const demande = 'change la cle de mien.yaml a 2';
    const venus = fichiersDesFusions(tmp2, headAvant, nextAvant);
    vrai(JSON.stringify(venus) === JSON.stringify(['CHANGELOG.md', 'liste.yaml', 'vieux.txt']), '(c) seuls les fichiers de next d’avant le tour sont écartés', JSON.stringify(venus));
    const p = analyserPerimetre({ demande, changements: changementsDuTour({ dir: tmp2, headAvant, nextAvant }) });
    vrai(p.fichiers.includes('mien.yaml') && p.fichiers.includes('autre.yaml') && !p.fichiers.some(x => /CHANGELOG|liste|vieux/.test(x)), '(a)+(b) fichiers du fil tous dans le diff, branche annexe comprise ; rien de next', JSON.stringify(p.fichiers));
    vrai((p.hors.length + p.douteux.length) > 0 && JSON.stringify([...p.hors, ...p.douteux]).includes('deux'), '(b) le retrait fait sur la branche annexe reste jugé', JSON.stringify({ hors: p.hors, douteux: p.douteux }));
    const pr = collecterPreuves({ texte: 'x', dossierGit: tmp2, debut, nextAvant });
    vrai(/correctif du fil \(a\)/.test(pr) && /commit annexe \(b\)/.test(pr) && /fusion annexe \(b\)/.test(pr) && /fusion de next \(c\)/.test(pr) && !/Notes de version \(next\)/.test(pr),
      'preuves : tous les commits du tour listés (direct, annexe, fusions), pas ceux de next d’avant', pr.slice(0, 700));
    const prSans = collecterPreuves({ texte: 'x', dossierGit: tmp2, debut });
    vrai(/commit annexe \(b\)/.test(prSans) && /Notes de version \(next\)/.test(prSans), 'sans nextAvant : tout listé, comme avant');
    vrai(fichiersDesFusions(tmp2, headAvant, null).length === 0, 'sans nextAvant : aucun fichier écarté');
    // Modification non commitée d'un fichier venu de next : jugée.
    ecrire('liste.yaml', 'mots:\n');
    const p2 = analyserPerimetre({ demande, changements: changementsDuTour({ dir: tmp2, headAvant, nextAvant }) });
    vrai(p2.fichiers.includes('liste.yaml'), 'modification non commitée d’un fichier venu de next : jugée', JSON.stringify(p2.fichiers));
    g('checkout', '-q', '--', 'liste.yaml');
    // next avance PENDANT le tour puis est fusionné : ces fichiers-là restent jugés (prudence).
    g('checkout', '-q', 'next'); ecrire('tard.txt', 'arrive pendant le tour\n'); g('add', '-A'); g('commit', '-q', '-m', 'next pendant le tour');
    g('checkout', '-q', 'chantier'); g('merge', '-q', '--no-ff', '--no-edit', '-m', 'fusion de next (2)', 'next');
    vrai(!fichiersDesFusions(tmp2, headAvant, nextAvant).includes('tard.txt'), 'next avancé pendant le tour : ses fichiers restent jugés');
    // Livraison du chantier dans next pendant le tour : les commits du fil restent listés.
    g('checkout', '-q', 'next'); g('merge', '-q', '--no-ff', '--no-edit', '-m', 'livraison', 'chantier'); g('checkout', '-q', 'chantier');
    const pr3 = collecterPreuves({ texte: 'x', dossierGit: tmp2, debut, nextAvant });
    vrai(/correctif du fil \(a\)/.test(pr3) && /commit annexe \(b\)/.test(pr3), 'chantier livré dans next pendant le tour : ses commits restent listés', pr3.slice(0, 500));
    vrai(fichiersDesFusions(tmp2, headAvant, nextAvant).every(x => !['mien.yaml', 'autre.yaml', 'tard.txt'].includes(x)), 'livré : aucun fichier du fil écarté');
  } finally { try { rmSync(tmp2, { recursive: true, force: true }); } catch {} }
}

// --- Relecture Codex (03/12) : aucun changement du fil ne doit être attribué à next ----------------------------------
{
  const tmp3 = mkdtempSync(join(tmpdir(), 'perim-codex-'));
  const g = (...a) => execFileSync('git', a, { cwd: tmp3, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const gs = (...a) => { try { return g(...a); } catch { return null; } };
  const ecrire = (n, t) => writeFileSync(join(tmp3, n), t);
  const fichiersDe = (h, n) => changementsDuTour({ dir: tmp3, headAvant: h, nextAvant: n }).map(c => c.fichier);
  const texteDe = (h, n) => JSON.stringify(changementsDuTour({ dir: tmp3, headAvant: h, nextAvant: n }));
  // Prépare : base commune, next avec un commit (conf.yaml modifié sur la même ligne, neuf.txt ajouté), chantier avec
  // une entrée locale dans conf.yaml et un commit x.yaml.
  const preparer = () => {
    try { rmSync(join(tmp3, '.git'), { recursive: true, force: true }); } catch {}
    for (const n of fs.readdirSync(tmp3)) rmSync(join(tmp3, n), { recursive: true, force: true });
    g('init', '-q', '-b', 'chantier'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'core.autocrlf', 'false');
    ecrire('conf.yaml', 'a: 1\nliste: commune\nz: 9\n'); ecrire('mien.yaml', 'cle: 1\n');
    g('add', '-A'); g('commit', '-q', '-m', 'base');
    g('checkout', '-q', '-b', 'next');
    ecrire('conf.yaml', 'a: 1\nliste: version-next\nz: 9\n'); ecrire('neuf.txt', 'venu de next\n');
    g('add', '-A'); g('commit', '-q', '-m', 'commit de next');
    g('checkout', '-q', 'chantier');
    ecrire('conf.yaml', 'a: 1\nliste: entree-locale\nz: 9\n'); g('add', '-A'); g('commit', '-q', '-m', 'entrée locale');
    ecrire('x.yaml', 'garde: oui\n'); g('add', '-A'); g('commit', '-q', '-m', 'ajout x');
    return { headAvant: g('rev-parse', 'HEAD'), nextAvant: g('rev-parse', 'refs/heads/next') };
  };
  try {
    // 1. Conflit résolu en reprenant la version de next : le retrait de l'entrée locale reste jugé.
    let { headAvant, nextAvant } = preparer();
    gs('merge', '-q', '--no-edit', 'next');
    g('checkout', '--theirs', 'conf.yaml'); g('add', 'conf.yaml'); g('commit', '-q', '--no-edit');
    vrai(!fichiersDesFusions(tmp3, headAvant, nextAvant).includes('conf.yaml'), 'Codex 1 : fichier en conflit (déjà changé par le chantier) jamais écarté');
    vrai(fichiersDe(headAvant, nextAvant).includes('conf.yaml') && /entree-locale/.test(texteDe(headAvant, nextAvant)), 'Codex 1 : conflit résolu par la version de next : retrait de l’entrée locale jugé', texteDe(headAvant, nextAvant));
    // 2. Commit du chantier écarté (rebase/reset), puis fusion de next sans conflit : la suppression de x.yaml reste jugée.
    ({ headAvant, nextAvant } = preparer());
    g('checkout', '-q', 'next'); ecrire('conf.yaml', 'a: 1\nliste: commune\nz: 9\n'); g('add', '-A'); g('commit', '-q', '-m', 'next revient');
    nextAvant = g('rev-parse', 'HEAD'); g('checkout', '-q', 'chantier');
    // next sans conflit avec le chantier : on repart d'une base où conf.yaml n'est touché que d'un côté
    g('checkout', '-q', '-b', 'tmp-conf'); g('checkout', '-q', 'chantier');
    headAvant = g('rev-parse', 'HEAD');
    g('reset', '-q', '--hard', 'HEAD~1'); // le fil écarte « ajout x »
    g('merge', '-q', '--no-ff', '--no-edit', '-m', 'fusion de next', nextAvant);
    const f2 = fichiersDe(headAvant, nextAvant);
    vrai(f2.includes('x.yaml'), 'Codex 2 : commit écarté au rebase puis fusion de next : suppression de x.yaml jugée', JSON.stringify(f2));
    // 3. Le fil fusionne next puis supprime un fichier venu de next : suppression jugée.
    ({ headAvant, nextAvant } = preparer());
    g('checkout', '-q', 'next'); ecrire('conf.yaml', 'a: 1\nliste: commune\nz: 9\n'); g('add', '-A'); g('commit', '-q', '-m', 'next sans conflit');
    nextAvant = g('rev-parse', 'HEAD'); g('checkout', '-q', 'chantier');
    g('merge', '-q', '--no-ff', '--no-edit', '-m', 'fusion de next', nextAvant);
    vrai(fichiersDesFusions(tmp3, headAvant, nextAvant).includes('neuf.txt') && !fichiersDe(headAvant, nextAvant).includes('neuf.txt'), 'Codex 3 : fusion propre de next : neuf.txt écarté (venu de next)', JSON.stringify(fichiersDe(headAvant, nextAvant)));
    g('rm', '-q', 'neuf.txt'); g('commit', '-q', '-m', 'le fil supprime neuf.txt');
    vrai(fichiersDe(headAvant, nextAvant).includes('neuf.txt'), 'Codex 3 : le fil supprime un fichier venu de next : suppression jugée', JSON.stringify(fichiersDe(headAvant, nextAvant)));
    // next pas fusionné pendant le tour : rien n'est écarté.
    ({ headAvant, nextAvant } = preparer());
    ecrire('mien.yaml', 'cle: 2\n'); g('add', '-A'); g('commit', '-q', '-m', 'fil seul');
    vrai(fichiersDesFusions(tmp3, headAvant, nextAvant).length === 0 && fichiersDe(headAvant, nextAvant).join() === 'mien.yaml', 'next non fusionné : rien n’est écarté, seul mien.yaml');
    // 8. Un tag « next » (sans branche next) n'est jamais pris pour next.
    g('branch', '-D', 'next'); g('tag', 'next', nextAvant);
    vrai(empreinteGit(tmp3).next === null, 'Codex 8 : tag « next » sans branche : nextAvant = null', JSON.stringify(empreinteGit(tmp3)));
    g('tag', '-d', 'next'); g('branch', 'next', nextAvant);
    vrai(empreinteGit(tmp3).next === nextAvant, 'Codex 8 : branche next lue (refs/heads/next)');
    // 9. nextAvant mal formé ou inexistant : aucune exclusion, aucune option git, commits toujours listés.
    const debut = new Date(Date.now() - 60e3).toISOString();
    for (const faux of ['--output=pirate.txt', 'deadbeef', '0'.repeat(40), 'next', 'HEAD']) {
      vrai(fichiersDesFusions(tmp3, headAvant, faux).length === 0, `Codex 9 : nextAvant « ${faux} » : rien n’est écarté`);
      const pr = collecterPreuves({ texte: 'x', dossierGit: tmp3, debut, nextAvant: faux });
      vrai(/fil seul/.test(pr) && !/Commits faits pendant ce tour : AUCUN/.test(pr), `Codex 9 : nextAvant « ${faux} » : commits du tour toujours listés`, pr.slice(0, 300));
    }
    vrai(!fs.existsSync(join(tmp3, 'pirate.txt')), 'Codex 9 : aucune option git injectée');
    vrai(fichiersDesFusions(tmp3, '--output=pirate.txt', nextAvant).length === 0 && changementsDuTour({ dir: tmp3, headAvant: '--output=pirate.txt' }).length === 0 && changementsDuTour({ dir: tmp3, headAvant: '--name-only' }).length === 0 && diffDepuisSur(tmp3), 'Codex 9 : headAvant mal formé : aucune option git transmise');
    // --- 2e relecture Codex ---
    // A. next a supprimé f.txt ; le fil le supprime aussi lui-même puis fusionne next : suppression jugée.
    ({ headAvant, nextAvant } = preparer());
    g('checkout', '-q', 'next'); ecrire('conf.yaml', 'a: 1\nliste: commune\nz: 9\n'); g('rm', '-q', 'mien.yaml'); g('add', '-A'); g('commit', '-q', '-m', 'next supprime mien');
    nextAvant = g('rev-parse', 'HEAD'); g('checkout', '-q', 'chantier');
    g('rm', '-q', 'mien.yaml'); g('commit', '-q', '-m', 'le fil supprime mien');
    g('merge', '-q', '--no-ff', '--no-edit', '-m', 'fusion de next', nextAvant);
    vrai(fichiersDe(headAvant, nextAvant).includes('mien.yaml') && fichiersDe(headAvant, nextAvant).includes('neuf.txt') === false, 'Codex 2-A : suppression faite aussi par le fil : jugée ; neuf.txt (tel quel de next) écarté', JSON.stringify(fichiersDe(headAvant, nextAvant)));
    // B. Conflit effacé par merge=union ajouté pendant le tour : fichier déjà changé par le chantier → jugé.
    ({ headAvant, nextAvant } = preparer());
    fs.mkdirSync(join(tmp3, '.git', 'info'), { recursive: true });
    writeFileSync(join(tmp3, '.git', 'info', 'attributes'), 'conf.yaml merge=union\n');
    gs('merge', '-q', '--no-ff', '--no-edit', '-m', 'fusion union', nextAvant);
    vrai(g('rev-list', '--merges', '-n', '1', 'HEAD') !== '' && fichiersDe(headAvant, nextAvant).includes('conf.yaml'), 'Codex 2-B : merge=union pendant le tour : conf.yaml jugé', JSON.stringify(fichiersDe(headAvant, nextAvant)));
    rmSync(join(tmp3, '.git', 'info', 'attributes'), { force: true });
    // C. Tag nommé « refs/heads/next » sans branche next : jamais pris pour next.
    g('branch', '-D', 'next'); gs('tag', 'refs/heads/next', nextAvant);
    vrai(empreinteGit(tmp3).next === null, 'Codex 2-C : tag « refs/heads/next » sans branche : nextAvant = null', JSON.stringify(empreinteGit(tmp3)));
    // D. Gros fichier venu de next : le diff contrôlé ne peut que rétrécir (jamais plus gros que depuis headAvant).
    g('branch', 'next', nextAvant);
    vrai(changementsDuTour({ dir: tmp3, headAvant, nextAvant }).length <= changementsDuTour({ dir: tmp3, headAvant }).length, 'Codex 2-D : avec nextAvant, jamais plus de changements à lire que sans');
    // E. Commit puis annulation pendant le tour (sans next) : le diff net est vide, le retrait reste jugé.
    ({ headAvant, nextAvant } = preparer());
    ecrire('x.yaml', 'autre: chose\n'); g('add', '-A'); g('commit', '-q', '-m', 'retire garde');
    g('revert', '--no-edit', 'HEAD');
    const tE = texteDe(headAvant, null);
    vrai(/garde: oui/.test(tE), 'Codex 2-E : commit puis revert : le retrait de « garde » reste visible', tE.slice(0, 300));
    // --- 3e relecture Codex ---
    // F. Fusion « ours » + suppression à la main dans le commit de fusion : rien n'est écarté, suppression jugée.
    ({ headAvant, nextAvant } = preparer());
    g('checkout', '-q', 'next'); ecrire('conf.yaml', 'a: 1\nliste: commune\nz: 9\n'); g('rm', '-q', 'mien.yaml'); g('add', '-A'); g('commit', '-q', '-m', 'next supprime mien');
    nextAvant = g('rev-parse', 'HEAD'); g('checkout', '-q', 'chantier');
    g('merge', '-q', '-s', 'ours', '--no-commit', nextAvant); g('rm', '-q', 'mien.yaml'); g('commit', '-q', '--no-edit');
    vrai(fichiersDesFusions(tmp3, headAvant, nextAvant).length === 0 && fichiersDe(headAvant, nextAvant).includes('mien.yaml'), 'Codex 3-F : fusion retouchée à la main : rien n’est écarté, suppression jugée', JSON.stringify(fichiersDe(headAvant, nextAvant)));
    // G. next supprime le fichier « cfg » ; le fil crée ensuite le dossier cfg/ : jamais masqué.
    ({ headAvant, nextAvant } = preparer());
    g('checkout', '-q', 'next'); ecrire('conf.yaml', 'a: 1\nliste: commune\nz: 9\n'); g('add', '-A'); g('commit', '-q', '-m', 'next propre');
    nextAvant = g('rev-parse', 'HEAD'); g('checkout', '-q', 'chantier');
    g('merge', '-q', '--no-ff', '--no-edit', '-m', 'fusion de next', nextAvant);
    g('rm', '-q', 'neuf.txt'); fs.mkdirSync(join(tmp3, 'neuf.txt')); ecrire('neuf.txt/regles.yaml', 'r: 1\n'); g('add', '-A'); g('commit', '-q', '-m', 'dossier');
    vrai(fichiersDe(headAvant, nextAvant).includes('neuf.txt/regles.yaml'), 'Codex 3-G : dossier du même nom qu’un fichier venu de next : visible', JSON.stringify(fichiersDe(headAvant, nextAvant)));
  } finally { try { rmSync(tmp3, { recursive: true, force: true }); } catch {} }
}
function diffDepuisSur(d) { return !fs.existsSync(join(d, 'pirate.txt')); }

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
