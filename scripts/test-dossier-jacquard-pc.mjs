// Test #59 : ce que Jacquard crée sur le PC va dans Documents\Projets\_jacquard (dossier dédié, créé au besoin), plus à la
// racine ; état des lieux de la racine en LECTURE SEULE (rien déplacé ni supprimé). Node seul, sans Electron.
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, existsSync, rmSync, utimesSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const D = require(join(ROOT, 'electron', 'dossier-jacquard-pc.cjs'));
const E = require(join(ROOT, 'electron', 'executeur-pc.cjs'));
let ok = 0, ko = 0;
const t = (n, c, i = '') => { if (c) { ok++; console.log('  ok ', n); } else { ko++; console.log('  KO ', n, i); } };

// ---------- Dossier par défaut ----------
const W = 'C:\\Users\\M\\Documents\\Projets';
t('dossier dédié Windows', D.dossierJacquard(W, { plateforme: 'win32' }) === 'C:\\Users\\M\\Jacquard\\pc');
t('dansDossierJacquard : Jacquard\\pc et ses sous-dossiers (hors des projets, 1/12)', D.dansDossierJacquard('C:\\Users\\M\\Jacquard\\pc', W, { plateforme: 'win32' }) && D.dansDossierJacquard('C:\\Users\\M\\Jacquard\\pc' + '\\essai', W, { plateforme: 'win32' }) && !D.dansDossierJacquard(W + '\\_jacquard', W, { plateforme: 'win32' }));
t('dansDossierJacquard : pas la racine, pas un projet', !D.dansDossierJacquard(W, W, { plateforme: 'win32' }) && !D.dansDossierJacquard(W + '\\Astrolab', W, { plateforme: 'win32' }) && !D.dansDossierJacquard(W + '\\_jacquard2', W, { plateforme: 'win32' }));
const zones = { zoneDe: () => null, zoneCitee: () => null };
t('exécuteur (serveur ancien, sans accès) : défaut = Jacquard\\pc', E.choisirDossier({}, { racine: W, plateforme: 'win32', zones: null }).dossier === 'C:\\Users\\M\\Jacquard\\pc');
t('exécuteur (accès « projets ») : défaut = Jacquard\\pc', E.choisirDossier({ acces: { preset: 'projets' } }, { racine: W, plateforme: 'win32', zones }).dossier === 'C:\\Users\\M\\Jacquard\\pc');
t('exécuteur (accès « tout ») : défaut = Jacquard\\pc', E.choisirDossier({ acces: { preset: 'tout' } }, { racine: W, plateforme: 'win32', zones }).dossier === 'C:\\Users\\M\\Jacquard\\pc');
t('exécuteur : un dossier de projet donné reste tel quel', E.choisirDossier({ dossier: W + '\\Astrolab', acces: { preset: 'projets' } }, { racine: W, plateforme: 'win32', zones }).dossier === W + '\\Astrolab');
t('exécuteur : la racine donnée explicitement reste permise (choix de l’utilisateur)', E.choisirDossier({ dossier: W, acces: { preset: 'projets' } }, { racine: W, plateforme: 'win32', zones }).dossier === W);
t('exécuteur « perso » : le premier dossier choisi, pas _jacquard', E.choisirDossier({ acces: { preset: 'perso', dossiers: ['D:\\Travail'] } }, { racine: W, plateforme: 'win32', zones }).dossier === 'D:\\Travail');

// ---------- Création au besoin (vraie arborescence temporaire) ----------
const base = mkdtempSync(join(tmpdir(), 'jacquard-pc-dossier-'));
const racine = join(base, 'Documents', 'Projets'); mkdirSync(racine, { recursive: true });
const DJP = join(base, 'Jacquard', 'pc');
t('assurer : crée Jacquard/pc/essai', D.assurerDossierJacquard(join(DJP, 'essai'), racine, { plateforme: 'posix' }) && existsSync(join(DJP, 'essai')));
t('assurer : ne crée RIEN hors de Jacquard/pc', D.assurerDossierJacquard(join(racine, 'autre'), racine, { plateforme: 'posix' }) === false && !existsSync(join(racine, 'autre')));
rmSync(join(base, 'Jacquard'), { recursive: true });

// Exécuteur complet (faux NAS) : un travail sans dossier tourne dans _jacquard, créé au besoin, rien à la racine.
if (process.platform !== 'win32') {
  const jeton = join(base, 'jeton'); writeFileSync(jeton, 'j');
  const journalCmd = join(base, 'commandes-pc.jsonl');
  const resultats = [];
  let donne = false;
  const fauxFetch = async (url, o = {}) => {
    if (/\/api\/pc\/travail(\?|$)/.test(url)) { if (donne) return { ok: true, json: async () => ({}) }; donne = true; return { ok: true, json: async () => ({ id: 1, mode: 'agent', langage: 'bash', commande: 'echo ok > ici.txt', origine: 'bouton', force: true }) }; }
    resultats.push(JSON.parse(o.body || '{}')); return { ok: true, json: async () => ({ ok: true }) };
  };
  const ex = E.creerExecuteur({ origin: 'http://faux', jetonFichier: jeton, racine, root: ROOT, node: process.execPath, journal: journalCmd, plateforme: 'linux', fetch: fauxFetch });
  ex.demarrer?.();
  for (let i = 0; i < 100 && !resultats.some(r => 'code' in r); i++) await new Promise(r => setTimeout(r, 100));
  ex.arreter?.();
  const fin = resultats.find(r => 'code' in r);
  t('exécuteur : travail sans dossier exécuté', !!fin, JSON.stringify(resultats).slice(0, 300));
  t('… dans Jacquard/pc (créé au besoin, hors des projets)', existsSync(join(DJP, 'ici.txt')), JSON.stringify(fin || resultats.at(-1)).slice(0, 300));
  t('… rien créé dans Projets', readdirSync(racine).join(',') === '', readdirSync(racine).join(','));
}

// ---------- État des lieux (lecture seule) ----------
for (const d of ['Astrolab', 'jacquard', 'jacquard-essai-maj', 'Cours robot', '_audit-profil-sources', 'wip']) mkdirSync(join(racine, d), { recursive: true });
writeFileSync(join(racine, 'jacquard', '.keep'), '');
mkdirSync(join(racine, 'wip', '.cc-writes'));
for (const f of ['accords.bundle', 'jacquard-maj-test.log', '_audit-evolution-2026-11-30.md', 'cmd-1764540000000-0a1b2c3d.ps1', 'notes perso.txt', 'resultat.csv']) writeFileSync(join(racine, f), 'x');
// « resultat.csv » : créé pendant une commande de Jacquard lancée dans la racine (journal de l'appli).
const st = statSync(join(racine, 'resultat.csv'));
const cree = (st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs);
const journal = join(base, 'commandes-pc.jsonl');
writeFileSync(journal, [
  JSON.stringify({ at: new Date(cree + 500).toISOString(), etape: 'fin', dossier: racine, commande: 'Export-Csv resultat.csv', duree_ms: 2000, code: 0 }),
  JSON.stringify({ at: new Date(cree - 864e5).toISOString(), etape: 'fin', dossier: join(racine, 'Astrolab'), commande: 'git status', duree_ms: 10 }),
  'ligne illisible',
].join('\n'));
// « notes perso.txt » vieillie (créée bien avant toute commande) : ne doit pas être suspecte.
for (const n of ['notes perso.txt', 'Cours robot', 'Astrolab']) utimesSync(join(racine, n), new Date('2026-01-01'), new Date('2026-01-01'));
const avant = readdirSync(racine).sort().join('|');
const r = D.etatDesLieux({ racine, journal, connus: ['Astrolab'] , plateforme: 'posix' });
const noms = l => l.map(e => e.nom).sort();
t('état des lieux : lecture seule (racine inchangée)', readdirSync(racine).sort().join('|') === avant);
t('sûrs : bundle, log jacquard-, rapport daté, script cmd-, dossier avec .cc-writes', ['_audit-evolution-2026-11-30.md', 'accords.bundle', 'cmd-1764540000000-0a1b2c3d.ps1', 'jacquard-maj-test.log', 'wip'].every(n => noms(r.jacquard).includes(n)), JSON.stringify(noms(r.jacquard)));
t('probables : copies jacquard-…, dossiers « _… », fichier créé pendant une commande', ['jacquard-essai-maj', '_audit-profil-sources', 'resultat.csv'].every(n => noms(r.probables).includes(n)), JSON.stringify(noms(r.probables)));
t('à toi : projet connu, code de Jacquard (« jacquard »), dossier ordinaire', ['Astrolab', 'jacquard', 'Cours robot'].every(n => noms(r.autres).includes(n)), JSON.stringify(noms(r.autres)));
t('raison donnée pour chaque élément suspect', [...r.jacquard, ...r.probables].every(e => e.raisons.length > 0));
t('_jacquard lui-même jamais listé', ![...r.jacquard, ...r.probables, ...r.autres].some(e => e.nom === '_jacquard'));
const txt = D.texteEtatDesLieux(r);
t('texte : dit que rien n\'a été déplacé', /Rien n'a été déplacé ni supprimé/.test(txt));
t('racine absente : signalée, sans erreur', D.etatDesLieux({ racine: join(base, 'nexistepas') }).existe === false);
// Le script en ligne de commande (même module), sortie JSON.
const out = JSON.parse(execFileSync(process.execPath, [join(ROOT, 'scripts', 'etat-lieux-projets-pc.mjs'), '--racine', racine, '--journal', journal, '--json'], { encoding: 'utf8' }));
t('commande PC (--json) : même résultat, rien déplacé', out.jacquard.length === r.jacquard.length && readdirSync(racine).sort().join('|') === avant, JSON.stringify(out).slice(0, 200));
rmSync(base, { recursive: true, force: true });

console.log(`\ntest-dossier-jacquard-pc : ${ok}/${ok + ko}`);
process.exit(ko ? 1 : 0);
