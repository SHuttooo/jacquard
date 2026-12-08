#!/usr/bin/env node
// Test dédié Fiche 8a : outil intégré creer_zip (sans bac ni accord, confinement au projet,
// zones protégées/secrets refusés, limites de taille/nombre, route /api/agent/creer_zip,
// disponibilité pour Claude / Gemini / Codex).
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { creerArchiveZip, estZoneProtegee } from '../server/creer-zip.mjs';
import { listerZip, lireEntreeZip } from '../server/archive-zip.mjs';
import { routesAgents } from '../server/routes-agents.mjs';
import { CATALOGUE_AGY } from '../server/consigne-agy.mjs';
import { FREQUENTS } from '../server/mcp-socle.mjs';
import { RETIRES_LOCAL } from '../server/outils-jacquard-local.mjs';
import { gardeConnait } from '../server/mcp-evolution.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, cond, info = '') => {
  if (cond) { ok++; console.log('OK  ', nom); }
  else { ko++; console.log('ÉCHEC', nom, String(info).slice(0, 300)); }
};

const T = mkdtempSync(join(tmpdir(), 'jacquard-creer-zip-'));
const PROJ = join(T, 'projet');
const DEHORS = join(T, 'dehors');
mkdirSync(join(PROJ, 'donnees', 'expose', 'images'), { recursive: true });
mkdirSync(join(PROJ, 'donnees', 'a'), { recursive: true });
mkdirSync(join(PROJ, 'donnees', 'b'), { recursive: true });
mkdirSync(join(PROJ, '.git'), { recursive: true });
mkdirSync(join(PROJ, '.claude'), { recursive: true });
mkdirSync(join(PROJ, '_prive'), { recursive: true });
mkdirSync(DEHORS, { recursive: true });

writeFileSync(join(PROJ, 'donnees', 'expose', 'plan.md'), '# Exposé M2\nBonjour l’utilisateur.');
writeFileSync(join(PROJ, 'donnees', 'expose', 'images', 'robot.txt'), 'schema robot');
writeFileSync(join(PROJ, 'donnees', 'expose', '.env'), 'SECRET=1234');
writeFileSync(join(PROJ, 'donnees', 'expose', 'notes.tmp'), 'brouillon');
writeFileSync(join(PROJ, 'donnees', 'a', 'note.txt'), 'version A');
writeFileSync(join(PROJ, 'donnees', 'b', 'note.txt'), 'version B');
writeFileSync(join(PROJ, '.env'), 'API_KEY=xxx');
writeFileSync(join(PROJ, '.git', 'config'), '[core]');
writeFileSync(join(PROJ, '.claude', 'settings.json'), '{}');
writeFileSync(join(PROJ, '_prive', 'journal.md'), 'privé');
writeFileSync(join(PROJ, 'credentials.json'), '{"secret":"x"}');
writeFileSync(join(DEHORS, 'secret-hors-projet.txt'), 'hors projet');
symlinkSync(join(DEHORS, 'secret-hors-projet.txt'), join(PROJ, 'lien-dehors.txt'));
symlinkSync(DEHORS, join(PROJ, 'dossier-lien-dehors'));
mkdirSync(join(PROJ, 'donnees', 'avec-lien'), { recursive: true });
symlinkSync(join(DEHORS, 'secret-hors-projet.txt'), join(PROJ, 'donnees', 'avec-lien', 'piege.txt'));

try {
  // 1. Archiver un dossier récursivement : contenu lisible par listerZip / lireEntreeZip, secrets ignorés.
  const r1 = creerArchiveZip({
    base: PROJ,
    sources: ['donnees/expose'],
    destination: 'donnees/expose.zip',
    exclure: ['*.tmp'],
  });
  check('Zip d’un dossier créé sans erreur', r1.ok === true && r1.fichier === 'donnees/expose.zip' && r1.fichiers === 2, JSON.stringify(r1));
  const liste1 = listerZip(join(PROJ, r1.fichier));
  const noms1 = liste1.entrees.filter(e => !e.dossier).map(e => e.chemin);
  check('Entrées exactes dans le zip (sans .env ni *.tmp)', noms1.includes('expose/plan.md') && noms1.includes('expose/images/robot.txt') && noms1.length === 2, JSON.stringify(noms1));
  const lu1 = lireEntreeZip(join(PROJ, r1.fichier), 'expose/plan.md').toString('utf8');
  check('Contenu décompressé exact (UTF-8)', lu1 === '# Exposé M2\nBonjour l’utilisateur.', lu1);
  check('.env et *.tmp tracés dans ignores', (r1.ignores || []).some(x => x.endsWith('.env')) && (r1.ignores || []).some(x => x.endsWith('notes.tmp')), JSON.stringify(r1.ignores));

  // 2. Non-écrasement : redemander la même destination crée un fichier distinct sans écraser expose.zip.
  const r2 = creerArchiveZip({ base: PROJ, sources: ['donnees/expose/plan.md'], destination: 'donnees/expose.zip' });
  check('Jamais d’écrasement : deuxième archive nommée expose (2).zip', r2.ok && r2.fichier === 'donnees/expose (2).zip' && existsSync(join(PROJ, 'donnees/expose.zip')) && existsSync(join(PROJ, 'donnees/expose (2).zip')), JSON.stringify(r2));

  // 3. Collision de noms de fichiers de dossiers différents → chemins relatifs gardés.
  const rCol = creerArchiveZip({ base: PROJ, sources: ['donnees/a/note.txt', 'donnees/b/note.txt'], destination: 'donnees/notes.zip' });
  const nomsCol = listerZip(join(PROJ, rCol.fichier)).entrees.filter(e => !e.dossier).map(e => e.chemin);
  check('Collision de noms résolue par chemins relatifs', nomsCol.includes('donnees/a/note.txt') && nomsCol.includes('donnees/b/note.txt'), JSON.stringify(nomsCol));

  // 4. Chemins hors projet et symlinks refusés (403).
  const doitRefuser = (label, fn, codeAttendu = 403) => {
    let e = null;
    try { fn(); } catch (err) { e = err; }
    check(label, !!e && (codeAttendu == null || e.status === codeAttendu), e ? `status=${e.status} msg=${e.message}` : 'pas d’erreur');
  };
  doitRefuser('Source avec .. hors projet refusée (403)', () => creerArchiveZip({ base: PROJ, sources: ['../dehors/secret-hors-projet.txt'], destination: 'donnees/x.zip' }), 403);
  doitRefuser('Source absolue refusée (403)', () => creerArchiveZip({ base: PROJ, sources: ['/etc/passwd'], destination: 'donnees/x.zip' }), 403);
  doitRefuser('Destination hors projet (..) refusée (403)', () => creerArchiveZip({ base: PROJ, sources: ['donnees/expose/plan.md'], destination: '../dehors/out.zip' }), 403);
  doitRefuser('Destination absolue refusée (403)', () => creerArchiveZip({ base: PROJ, sources: ['donnees/expose/plan.md'], destination: join(DEHORS, 'abs.zip') }), 403);
  doitRefuser('Symlink direct hors projet refusé (403)', () => creerArchiveZip({ base: PROJ, sources: ['lien-dehors.txt'], destination: 'donnees/x.zip' }), 403);
  doitRefuser('Symlink dans sous-dossier hors projet refusé (403)', () => creerArchiveZip({ base: PROJ, sources: ['donnees/avec-lien'], destination: 'donnees/x.zip' }), 403);
  doitRefuser('Destination via symlink hors projet refusée (403)', () => creerArchiveZip({ base: PROJ, sources: ['donnees/expose/plan.md'], destination: 'dossier-lien-dehors/sous/out.zip' }), 403);

  // 5. Zones protégées et secrets refusés (403).
  doitRefuser('Source .env refusée (403)', () => creerArchiveZip({ base: PROJ, sources: ['.env'], destination: 'donnees/x.zip' }), 403);
  doitRefuser('Source .git refusée (403)', () => creerArchiveZip({ base: PROJ, sources: ['.git/config'], destination: 'donnees/x.zip' }), 403);
  doitRefuser('Source .claude refusée (403)', () => creerArchiveZip({ base: PROJ, sources: ['.claude/settings.json'], destination: 'donnees/x.zip' }), 403);
  doitRefuser('Source _prive refusée (403)', () => creerArchiveZip({ base: PROJ, sources: ['_prive/journal.md'], destination: 'donnees/x.zip' }), 403);
  doitRefuser('Source credentials.json refusée (403)', () => creerArchiveZip({ base: PROJ, sources: ['credentials.json'], destination: 'donnees/x.zip' }), 403);
  doitRefuser('Destination dans .git refusée (403)', () => creerArchiveZip({ base: PROJ, sources: ['donnees/expose/plan.md'], destination: '.git/out.zip' }), 403);
  check('estZoneProtegee détecte .env, _prive, .git', estZoneProtegee('.env') && estZoneProtegee('a/_prive/x.txt') && estZoneProtegee('.git/HEAD'));

  // 6. Extension et plafonds de taille / nombre de fichiers.
  doitRefuser('Destination sans .zip refusée (400)', () => creerArchiveZip({ base: PROJ, sources: ['donnees/expose/plan.md'], destination: 'donnees/archive.tar' }), 400);
  doitRefuser('Plafond de nombre de fichiers (413)', () => creerArchiveZip({ base: PROJ, sources: ['donnees/expose'], destination: 'donnees/lim.zip', maxFichiers: 1 }), 413);
  doitRefuser('Plafond de taille par fichier (413)', () => creerArchiveZip({ base: PROJ, sources: ['donnees/expose/plan.md'], destination: 'donnees/lim.zip', maxTailleFichier: 5 }), 413);
  doitRefuser('Plafond de taille totale (413)', () => creerArchiveZip({ base: PROJ, sources: ['donnees/expose'], destination: 'donnees/lim.zip', maxTailleTotale: 20 }), 413);

  // 7. Route /api/agent/creer_zip : sans bac ni accord en Édition, refusée en Lecture.
  const appelerRoute = async (body, niveau = 'edition') => routesAgents({
    TOKEN: 'test',
    readBody: async () => ({ _project: 'm2', _thread: 'th1', ...body }),
    ownerOf: () => 'proprio',
    runner: { niveauDe: () => niveau, logActivity() {} },
    db: { getProject: () => ({ id: 'm2' }), getThread: () => ({ id: 'th1', niveau }), ancestors: () => [] },
    contexte: { projectDir: () => PROJ },
    agentQuota: () => false,
    json: (_res, status, corps) => ({ status, corps }),
  }, { headers: { 'x-jacquard-token': 'test' } }, { end() {} }, { p: '/api/agent/creer_zip' });

  const repEdit = await appelerRoute({ sources: ['donnees/expose'], destination: 'donnees/partage.zip' }, 'edition');
  check('Route /api/agent/creer_zip : 200 en Édition sans bac ni accord', repEdit.status === 200 && repEdit.corps?.ok === true && repEdit.corps?.fichier === 'donnees/partage.zip', JSON.stringify(repEdit));
  const repLect = await appelerRoute({ sources: ['donnees/expose'], destination: 'donnees/refus.zip' }, 'lecture');
  check('Route /api/agent/creer_zip : 403 en Lecture seule', repLect.status === 403 && /Lecture/.test(repLect.corps?.error || ''), JSON.stringify(repLect));
  const repHors = await appelerRoute({ sources: ['../dehors/secret-hors-projet.txt'], destination: 'donnees/refus.zip' }, 'edition');
  check('Route /api/agent/creer_zip : 403 si chemin hors projet', repHors.status === 403, JSON.stringify(repHors));

  // 8. Parité moteurs (Claude, Gemini, Codex, local) + proposition noyau.
  const srcMcp = readFileSync(join(ROOT, 'server', 'mcp.mjs'), 'utf8');
  const srcDocMoteurs = readFileSync(join(ROOT, 'docs', 'outils-par-moteur.md'), 'utf8');
  const srcPropNoyau = readFileSync(join(ROOT, 'docs', 'proposition-noyau-creer-zip.md'), 'utf8');
  check('creer_zip déclaré dans server/mcp.mjs et rattaché aux rôles (gardeConnait)', /name:\s*'creer_zip'/.test(srcMcp) && /gardeConnait\('creer_zip'\)/.test(srcMcp));
  check('creer_zip dans FREQUENTS (mcp-socle.mjs) et CATALOGUE_AGY (Gemini)', FREQUENTS.has('creer_zip') && CATALOGUE_AGY.some(([n]) => n === 'creer_zip'));
  check('creer_zip non retiré au modèle local', !RETIRES_LOCAL.includes('creer_zip'));
  check('gardeConnait reconnaît creer_zip dès ajout dans OUTILS_JACQUARD', gardeConnait('creer_zip', "const OUTILS_JACQUARD = new Set(('convertir_document creer_zip').split(' '));") === true);
  check('docs/outils-par-moteur.md et docs/proposition-noyau-creer-zip.md documentent creer_zip', /creer_zip/.test(srcDocMoteurs) && /OUTILS_JACQUARD/.test(srcPropNoyau) && /creer_zip/.test(srcPropNoyau));
} finally {
  rmSync(T, { recursive: true, force: true });
}

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
