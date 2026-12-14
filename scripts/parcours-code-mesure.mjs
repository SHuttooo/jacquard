import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

export const CIBLE = 'server/tri-fiche.mjs';
export const CONSIGNE = "Corrige triValable dans server/tri-fiche.mjs. Un verdict de tri ne doit être réutilisé que si son horodatage est valide, n'est pas futur, est strictement plus récent que la limite de validité et correspond toujours à la dernière occurrence. Conserve l'interface et le comportement des verdicts récents. Modifie seulement ce fichier et vérifie ton correctif.";
const empreinte = contenu => createHash('sha256').update(contenu).digest('hex');

function git(dossier, ...args) {
  const r = spawnSync('git', ['-c', 'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'), ...args], {
    cwd: dossier, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 90000,
  });
  if (r.error || r.status !== 0) throw new Error('Git : ' + (r.error?.message || r.stderr).trim());
  return r.stdout;
}

function checkout(depot, sha, racine, nom) {
  const travail = join(racine, nom);
  // Garder .git dans chaque arbre permet au serveur de le lire depuis son propre point de montage.
  git(racine, 'init', '--quiet', travail);
  git(travail, 'fetch', '--depth=1', '--quiet', '--no-tags', pathToFileURL(depot).href, sha);
  git(travail, 'checkout', '--quiet', '--detach', 'FETCH_HEAD');
  if (git(travail, 'rev-parse', 'HEAD').trim() !== sha || git(travail, 'status', '--porcelain')) {
    throw new Error('Le checkout de ' + nom + ' ne correspond pas au commit propre demandé.');
  }
  return travail;
}

// Le test reste hors des deux arbres. Une erreur de chargement ne constitue jamais une preuve rouge.
const ORACLE = `
import { triValable } from './server/tri-fiche.mjs';
const maintenant = Date.UTC(2026, 0, 3, 12);
const hier = maintenant - 24 * 3600000;
const date = t => new Date(t).toISOString();
const cas = [
  ['horodatage illisible', 'invalide', false],
  ['horodatage futur', date(maintenant + 1), false],
  ['échéance exacte', date(hier), false],
  ['périmé', date(hier - 1), false],
  ['récent', date(hier + 1), true],
  ['maintenant', date(maintenant), true],
  ['nouvelle occurrence', date(maintenant), false, 'nouvelle'],
];
const rates = [];
for (const [nom, le, valide, derniere] of cas) {
  const tri = { le, derniere: 'initiale', verdict: 'actionnable' };
  const resultat = triValable({ derniere: derniere || 'initiale', pilote: { tri } },
    { maintenant, reglages: { validite_h: 24 } });
  if (resultat !== (valide ? tri : null)) rates.push(nom);
}
console.log(JSON.stringify({ rates }));
`;

function oracle(dossier) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-'], {
    cwd: dossier, encoding: 'utf8', input: ORACLE, windowsHide: true, timeout: 10000,
  });
  if (r.error || r.status !== 0) throw new Error('Oracle inexécutable : ' + (r.error?.message || r.stderr).slice(-600));
  return JSON.parse(r.stdout).rates;
}

function diffFinal(dossier, sha) {
  const fichiers = git(dossier, 'diff', '--name-only', sha, '--').trim().split('\n');
  if (fichiers.length !== 1 || fichiers[0] !== CIBLE || git(dossier, 'ls-files', '--others', '--exclude-standard').trim()) {
    throw new Error('Le diff doit être limité à ' + CIBLE + ' et contenir une modification.');
  }
  git(dossier, 'diff', '--check', sha, '--');
  return git(dossier, 'diff', '--no-ext-diff', '--no-textconv', '--binary', sha, '--', CIBLE);
}

export async function mesurerParcours({ depot, commit, sortie, modele = 'gpt-6.2-sol', effort = 'medium',
  commandeurs, preparer = async () => {}, reel = false, ordre = ['cli', 'jacquard'], horloge = () => performance.now() }) {
  if (!/^[0-9a-f]{40,64}$/.test(commit) || git(depot, 'rev-parse', '--verify', commit + '^{commit}').trim() !== commit) {
    throw new Error('Commit complet requis.');
  }
  if (ordre.length !== 2 || new Set(ordre).size !== 2 || !ordre.includes('cli') || !ordre.includes('jacquard')) throw new Error('Ordre des exécutants invalide.');
  mkdirSync(sortie, { recursive: true });
  const racine = mkdtempSync(join(realpathSync(sortie), 'code-11-'));
  const rapport = { version: 1, parcours: 11, reel, commit, modele, effort, ordre, racine,
    consigne_sha256: empreinte(CONSIGNE), oracle_sha256: empreinte(ORACLE), debut: new Date().toISOString(),
    tentatives: {}, statut: 'en_cours', preuve: false };
  const fichier = join(racine, 'rapport.json');
  const sauver = () => writeFileSync(fichier, JSON.stringify(rapport, null, 2) + '\n');
  sauver();
  const dossiers = {};
  try {
    for (const nom of ordre) {
      dossiers[nom] = checkout(realpathSync(depot), commit, racine, nom);
      const rates = oracle(dossiers[nom]);
      if (!rates.length || rates.some(c => !['horodatage illisible', 'horodatage futur', 'échéance exacte'].includes(c))) {
        throw new Error('Base déjà corrigée ou non comparable : ' + nom);
      }
      rapport.tentatives[nom] = { echecs_avant: rates };
    }
    const contexte = await preparer(dossiers, rapport);
    for (const nom of ordre) {
      const cwd = dossiers[nom], essai = rapport.tentatives[nom];
      if (git(cwd, 'status', '--porcelain') || git(cwd, 'rev-parse', 'HEAD').trim() !== commit) throw new Error('Arbre modifié avant le départ : ' + nom);
      const debut = horloge();
      const confirmation = await commandeurs[nom]({ cwd, modele, effort, consigne: CONSIGNE, contexte });
      essai.duree_ms = horloge() - debut;
      if (!(essai.duree_ms > 0) || confirmation.modele !== modele || confirmation.effort !== effort) throw new Error('Modèle, effort ou durée non confirmés : ' + nom);
      essai.execution = confirmation;
      essai.echecs_apres = oracle(cwd);
      const diff = diffFinal(cwd, commit);
      writeFileSync(join(racine, nom + '.diff'), diff);
      essai.diff_sha256 = empreinte(diff);
      sauver();
    }
    const { cli, jacquard } = rapport.tentatives;
    rapport.ratio = jacquard.duree_ms / cli.duree_ms;
    rapport.statut = cli.echecs_apres.length || jacquard.echecs_apres.length || rapport.ratio > 1.2 ? 'echoue' : 'a_relire';
  } catch (e) {
    rapport.statut = 'incomplet';
    rapport.erreur = e.message;
  } finally { sauver(); }
  return rapport;
}

export function validerRelecture(fichier, { cli, jacquard, avis }) {
  const rapport = JSON.parse(readFileSync(fichier, 'utf8'));
  if (!rapport.reel || rapport.statut !== 'a_relire' || !avis?.trim()) throw new Error('Relecture réservée à un essai réel réussi avec avis.');
  for (const [nom, digest] of Object.entries({ cli, jacquard })) {
    const contenu = readFileSync(join(dirname(fichier), nom + '.diff'));
    if (digest !== rapport.tentatives[nom]?.diff_sha256 || empreinte(contenu) !== digest) throw new Error('Diff différent de la relecture : ' + nom);
  }
  rapport.relecture = { le: new Date().toISOString(), avis };
  rapport.statut = 'vert';
  rapport.preuve = true;
  writeFileSync(fichier, JSON.stringify(rapport, null, 2) + '\n');
  return rapport;
}
