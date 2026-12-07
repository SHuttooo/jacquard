// Passage de nuit du 30/11 « erreurs et refus évitables » : reproduction des 3 fiches et non-régression.
//  1. « garde indisponible (ENOENT … 'introuvable.yaml') » (15×) : refus VOULU d'un test du garde, écrit dans le vrai journal
//     parce que le test héritait du JACQUARD_LOG de l'agent → classé « essai » (normal) ; aucun test ne doit plus hériter.
//  2. Read hors des dossiers (13×) : /etc/hostname refusé en Read alors que « cat /etc/hostname » passe (noyau → proposition) ;
//     le code de Jacquard se lit dans le chantier (consigne du chantier).
//  3. Glob « motif de recherche hors du dossier » (10×) : corrigé dans le noyau le 29/11 (b6f5ca5) ; rejoué ici.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classerRefus } from '../server/feedback-erreurs.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const GARDE = join(ROOT, 'server', 'garde.mjs');
let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('  ok  ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (info ? ' — ' + info : '')); } };

/** Nombre d'appels du garde (spawnSync … garde.mjs) qui ne fixent pas JACQUARD_LOG. JACQUARD_LOG compte s'il est dans l'appel
 *  (ligne + 3 suivantes), ou dans la définition, AVANT l'appel, d'un objet passé comme env : « env », « env: X »,
 *  ou étalé « env: { ...X } » (définition = de « const|let|var X = » à l'accolade qui la ferme, 16 lignes au plus, sans dépasser l'appel). */
function appelsSansJournal(src) {
  const lignes = src.split('\n');
  let n = 0;
  lignes.forEach((l, i) => {
    if (!/spawnSync\(process\.execPath,\s*\[[^\]]*garde\.mjs/.test(l) && !/spawnSync\(process\.execPath,\s*\[GARDE\]/.test(l)) return;
    const bloc = lignes.slice(i, i + 4).join(' '); // l'appel et ses 3 lignes suivantes (options souvent écrites à la ligne)
    if (/JACQUARD_LOG/.test(bloc)) return;
    const noms = new Set();
    if (/[{,]\s*env\s*[,}]/.test(bloc)) noms.add('env');
    const m = bloc.match(/\benv\s*:\s*([A-Za-z_$][\w$]*)/); if (m) noms.add(m[1]);
    const o = bloc.match(/\benv\s*:\s*\{([^}]*)\}/); if (o) for (const s of o[1].matchAll(/\.\.\.\s*([A-Za-z_$][\w$]*)/g)) noms.add(s[1]);
    noms.delete('process');
    const fixe = [...noms].some(nom => {
      const re = new RegExp(`\\b(?:const|let|var)\\s+${nom.replace(/\$/g, '\\$')}\\s*=`);
      for (let k = i - 1; k >= 0; k--) {
        if (!re.test(lignes[k])) continue;
        // La définition seule : jusqu'à l'accolade qui la ferme (16 lignes au plus, jamais au-delà de l'appel).
        let prof = 0, def = '';
        for (let j = k; j < Math.min(k + 16, i); j++) {
          def += ' ' + lignes[j];
          prof += (lignes[j].match(/\{/g) || []).length - (lignes[j].match(/\}/g) || []).length;
          if (prof <= 0 && /\}/.test(lignes[j])) break;
        }
        return /JACQUARD_LOG/.test(def);
      }
      return false;
    });
    if (!fixe) n++;
  });
  return n;
}

const T = mkdtempSync(join(tmpdir(), 'fb-nuit-'));
const PR = join(T, 'projet'), PROJETS = join(T, 'nas', 'Projets'), BRUT = join(T, 'nas', 'Brut'), APP = join(T, 'app'), TMP = join(T, 'tmp');
for (const d of [PR, join(PROJETS, 'jacquard', 'x', 'audits'), join(BRUT, 'logs'), join(APP, 'docs'), TMP]) mkdirSync(d, { recursive: true });
const ENV = { JACQUARD_DIRS: PR, JACQUARD_READ_DIRS: [PROJETS, BRUT, APP].join(';'), JACQUARD_TMP_DIR: TMP, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_ASKLOG: '', JACQUARD_ALLOW: '', JACQUARD_SNAP: '', JACQUARD_MODE: '', JACQUARD_PROTEGE_EXTRA: '', JACQUARD_LECTURE_PRIVEE: '' };
const garde = (tool_name, tool_input, env = {}) => {
  const r = spawnSync(process.execPath, [GARDE], { input: JSON.stringify({ tool_name, tool_input, cwd: PR }), encoding: 'utf8', env: { ...process.env, ...ENV, ...env } });
  const m = r.stdout.match(/"permissionDecision":"(\w+)","permissionDecisionReason":"([^"]*)/);
  return { d: m ? m[1] : 'ok', raison: m ? m[2] : '' };
};

console.log('Fiche 1 : garde indisponible (introuvable.yaml)');
{
  const LOG = join(T, 'refus.jsonl');
  // Reproduction : un test qui hérite du JACQUARD_LOG d'un agent écrit son refus voulu dans le journal suivi.
  garde('Read', { file_path: 'x' }, { JACQUARD_RULES: 'introuvable.yaml', JACQUARD_LOG: LOG });
  const ligne = existsSync(LOG) ? JSON.parse(readFileSync(LOG, 'utf8').trim().split('\n').pop()) : null;
  check('Reproduit : le refus du test arrive dans le journal du garde', /garde indisponible \(ENOENT.*introuvable\.yaml/.test(ligne?.reason || ''), ligne?.reason);
  const c = classerRefus({ outil: ligne?.tool || '?', raison: ligne?.reason || '', commande: '' });
  // Sous Windows, Node écrit le chemin ABSOLU du fichier introuvable (C:\…\introuvable.yaml) : le classement ne peut pas le
  // distinguer d'une vraie panne (chemin absolu = panne_garde, vérifié plus bas). Le cas se juge sur Linux (NAS, conteneur).
  if (process.platform === 'win32') console.log('  (sauté sous Windows) Classé « essai » : chemin absolu dans la raison — vérifié sur Linux');
  else check('Classé « essai » (refus normal, pas de fiche)', c.categorie === 'essai' && c.classe === 'normal', JSON.stringify(c));
  // Non-régression : une vraie panne (chemin absolu du serveur, ou erreur interne) reste un défaut.
  const vraie = classerRefus({ outil: '?', raison: "garde indisponible (ENOENT: no such file or directory, open '/app/config/regles.yaml'), action refusée par prudence" });
  check('Règles absentes en chemin absolu : toujours « panne_garde »', vraie.categorie === 'panne_garde' && vraie.classe === 'defaut', JSON.stringify(vraie));
  const win = classerRefus({ outil: '?', raison: "garde indisponible (ENOENT: no such file or directory, open 'C:\\Jacquard\\config\\regles.yaml'), action refusée par prudence" });
  check('Règles absentes en chemin Windows : toujours « panne_garde »', win.categorie === 'panne_garde', JSON.stringify(win));
  const interne = classerRefus({ outil: '?', raison: 'erreur interne du garde (Invalid regular expression: /^[$/i: Unterminated character class), action refusée par prudence' });
  check('Erreur interne du garde : toujours « panne_garde »', interne.categorie === 'panne_garde', JSON.stringify(interne));
  // Aucun test ne lance plus le garde sans fixer son journal (sinon il écrit dans le vrai, hérité de l'agent).
  const fautifs = [];
  for (const d of ['scripts', join('scripts', 'banc-reel')]) {
    if (!existsSync(join(ROOT, d))) continue;
    for (const f of readdirSync(join(ROOT, d)).filter(f => /^test-.*\.mjs$/.test(f))) {
      const n = appelsSansJournal(readFileSync(join(ROOT, d, f), 'utf8'));
      if (n) fautifs.push(`${d}/${f}${n > 1 ? ` (${n}×)` : ''}`);
    }
  }
  check('Tous les tests qui lancent le garde fixent JACQUARD_LOG', fautifs.length === 0, fautifs.join(', '));
  // Le détecteur lui-même (02/12 : faux positif sur test-garde-pc-ps.mjs, env défini AVANT l'appel) : sans rien masquer.
  const appel = env => `  const r = ${'spawn' + 'Sync'}(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: '{}', ${env}encoding: 'utf8' });`;
  check('Détecteur : env passé par variable, défini avant l’appel avec JACQUARD_LOG → accepté',
    appelsSansJournal(`function j() {\n  const env = { PATH: '',\n    JACQUARD_DIRS: W, JACQUARD_LOG: '' };\n${appel('env, ')}\n}`) === 0
    && appelsSansJournal(`const E2 = {\n  JACQUARD_LOG: '',\n};\n${appel('env: E2, ')}`) === 0
    && appelsSansJournal(`const ENV = { JACQUARD_LOG: '' };\n${appel('env: { ...process.env, ...ENV }, ')}`) === 0);
  check('Détecteur : vrai oubli toujours vu (env sans JACQUARD_LOG, pas d’env, JACQUARD_LOG d’un autre objet)',
    appelsSansJournal(`const env = { PATH: '', JACQUARD_DIRS: W };\n${appel('env, ')}`) === 1
    && appelsSansJournal(appel('')) === 1
    && appelsSansJournal(`const AUTRE = { JACQUARD_LOG: '' };\nconst env = { PATH: '' };\n${appel('env, ')}`) === 1
    && appelsSansJournal(`const env = { PATH: '' };\nconst AUTRE = { JACQUARD_LOG: '' };\n${appel('env, ')}`) === 1);
}

console.log('Fiche 2 : Read hors des dossiers autorisés');
{
  const r = garde('Read', { file_path: '/etc/hostname' });
  check('Corrigé (C1, « ok accords anodins ») : Read /etc/hostname passe', r.d === 'ok', r.d);
  // Incohérence (proposition noyau) : la même lecture système passe en Bash (lectureSysteme) mais pas avec l'outil Read.
  const b = garde('Bash', { command: 'cat /etc/os-release' }, { JACQUARD_SHELL: 'large' });
  const rr = garde('Read', { file_path: '/etc/os-release' });
  check('Corrigé (C1) : « cat /etc/os-release » et Read /etc/os-release passent tous les deux', b.d === 'ok' && rr.d === 'ok', `${b.d} / ${rr.d}`);
  check('Lecture d’un dossier donné en lecture : permise', garde('Read', { file_path: join(APP, 'docs', 'a.md') }).d === 'ok');
  check('Lecture vraiment hors dossiers : toujours refusée', garde('Read', { file_path: join(T, 'ailleurs', 'a.md') }).d === 'deny');
  const consigne = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
  check('Consigne du chantier : le code de Jacquard se lit dans le chantier, pas sous /app', /se lit dans ton chantier, jamais sous \/app/.test(consigne));
}

console.log('Fiche 3 : Glob « motif de recherche hors du dossier »');
{
  // Exemples du 29/11 (avant b6f5ca5), transposés dans des dossiers jetables donnés en lecture.
  for (const p of [join(PROJETS, 'jacquard', '**', 'audits', '*.md'), join(BRUT, 'logs', '*.log'), join(APP, 'docs', 'rapport-tests-*')]) {
    const r = garde('Glob', { pattern: p });
    check(`Glob absolu dans un dossier en lecture : permis (${p.slice(T.length)})`, r.d === 'ok', r.raison);
  }
  check('Glob absolu hors des dossiers : toujours refusé', garde('Glob', { pattern: join(T, 'ailleurs', '**', '*.md') }).d === 'deny');
  check('Glob qui remonte hors du projet : toujours refusé', garde('Glob', { pattern: '../../**/*.md' }).d === 'deny');
}

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
