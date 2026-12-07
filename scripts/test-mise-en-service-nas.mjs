// Audit croisé du 03/12, n° 7 : logique de scripts/mise-en-service-nas.sh, sans NAS ni Docker. Un faux « docker » (dans le
// PATH) et un faux maj.sh rejouent l'état du dépôt et du conteneur depuis des fichiers d'un dossier jetable. Vérifie :
// SHA essayé = SHA déployé, next qui bouge pendant l'essai, jacquard-next au mauvais commit, maj.sh en échec (code ou sortie
// sans déploiement), santé KO, retour arrière vérifié. Il faut un « sh » (Linux, ou Git Bash sous Windows) : sinon, sauté.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, delimiter } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
if (spawnSync('sh', ['-c', 'exit 0'], { windowsHide: true }).status !== 0) { console.log('sh introuvable : test sauté'); process.exit(0); }

const N = 'a'.repeat(40), M = 'b'.repeat(40), N2 = 'c'.repeat(40);
const DOCKER = `#!/bin/sh
E="$MES_ETAT"
lire() { cat "$E/$1" 2>/dev/null; }
case "$1" in
  run) for a in "$@"; do last=$a; done; case "$last" in next) lire next;; master) lire master;; HEAD) lire head;; esac;;
  inspect) lire started;;
  ps|logs) ;;
  exec)
    shift; shift
    case "$1" in
      git) case "$*" in *merge-base*) exit 1;; *rev-parse*) lire service;; esac;;
      node) lire sante;;
      sh) case "$3" in
            *jacquard-next*) [ -f "$E/bouge_next" ] && cp "$E/bouge_next" "$E/next"
              case "$3" in *"'$(cat "$E/jn")'"*) exit 0;; *) exit 4;; esac;;
          esac;;
    esac;;
esac
exit 0
`;
const MAJ = `#!/bin/sh
E="$MES_ETAT"
echo "$*" >> "$E/appels"
case "$1" in
  deployer) [ -f "$E/maj_rien" ] || { echo "$2" > "$E/service"; echo "x$(cat "$E/started")" > "$E/started"; echo "Déploiement 1 : 3 changement(s), redemarrage"; echo "jacquard redémarré"; }; exit "$(cat "$E/maj_rc" 2>/dev/null || echo 0)";;
  revenir) [ -f "$E/revenir_rien" ] || cat "$E/master" > "$E/service"; echo "Retour arrière"; exit 0;;
esac
`;

function scenario(nom, regler = () => {}) {
  const d = mkdtempSync(join(tmpdir(), 'jacquard-mes-'));
  const bin = join(d, 'bin'), E = join(d, 'etat'), J = join(d, 'J');
  for (const x of [bin, E, join(J, 'code', 'deploy', 'nas'), join(J, 'code', 'scripts')]) mkdirSync(x, { recursive: true });
  writeFileSync(join(bin, 'docker'), DOCKER); chmodSync(join(bin, 'docker'), 0o755);
  writeFileSync(join(J, 'code', 'deploy', 'nas', 'maj.sh'), MAJ);
  writeFileSync(join(J, 'code', 'scripts', 'lourd.sh'), 'echo libre\n');
  const etat = { next: N, master: M, head: M, service: M, jn: N, started: 't0', sante: '{"ok":true}' };
  regler(etat);
  for (const [k, v] of Object.entries(etat)) if (v != null) writeFileSync(join(E, k), String(v) + '\n');
  const r = spawnSync('sh', [join(ROOT, 'scripts', 'mise-en-service-nas.sh'), '--next', N.slice(0, 7), '--master', M.slice(0, 7)], {
    encoding: 'utf8', windowsHide: true, timeout: 60000,
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, JACQUARD_HOTE: J, MES_ETAT: E, MES_PAUSE: '0', MES_ESSAIS: '2', MES_PAUSE_RETOUR: '0' } });
  const appels = existsSync(join(E, 'appels')) ? readFileSync(join(E, 'appels'), 'utf8').trim().split('\n').filter(Boolean) : [];
  const service = readFileSync(join(E, 'service'), 'utf8').trim();
  try { rmSync(d, { recursive: true, force: true }); } catch {}
  return { code: r.status, sortie: `${r.stdout}${r.stderr}`, appels, service, nom };
}

const a = scenario('nominal');
check('nominal : code 0, SHA complet de next déployé (pas la branche)', a.code === 0 && a.appels[0] === `deployer ${N} --oui` && a.service === N, JSON.stringify(a));
const b = scenario('maj sans effet', e => { e.maj_rien = 1; });
check('maj.sh sort 0 sans rien déployer : détecté, PAS de retour arrière (ancien master sain), code 1', b.code === 1 && !b.appels.includes('revenir') && /RIEN DÉPLOYÉ/.test(b.sortie) && b.service === M, JSON.stringify(b));
const b2 = scenario('maj refusé avant bascule', e => { e.maj_rien = 1; e.maj_rc = 1; });
check('maj.sh refusé avant bascule (code 1, en service = ancien master, santé bonne) : jamais « revenir », code 1', b2.code === 1 && !b2.appels.includes('revenir') && /RIEN DÉPLOYÉ/.test(b2.sortie) && b2.service === M, JSON.stringify(b2));
const b3 = scenario('rien déployé mais santé KO', e => { e.maj_rien = 1; e.sante = '{"ok":false}'; });
check('en service = ancien master mais santé KO : retour arrière quand même', b3.appels.includes('revenir') && /RETOUR ARRIÈRE/.test(b3.sortie), JSON.stringify(b3));
const c = scenario('maj en échec', e => { e.maj_rc = 1; });
check('maj.sh en échec (code ≠ 0, plus masqué par tail) : retour arrière, code 1', c.code === 1 && c.appels.includes('revenir') && /code 1/.test(c.sortie), c.sortie);
const d = scenario('next bouge', e => { e.bouge_next = N2; });
check('next avance pendant l\'essai : arrêt, rien déployé', d.code === 1 && !d.appels.length && /next a bougé/.test(d.sortie), d.sortie);
const e = scenario('jacquard-next ailleurs', x => { x.jn = N2; });
check('jacquard-next pas au commit contrôlé : essai refusé, rien déployé', e.code === 1 && !e.appels.length && /code 4/.test(e.sortie), e.sortie);
const f = scenario('santé KO', x => { x.sante = '{"ok":false}'; });
check('santé KO : retour arrière vérifié (en service = ancien master), code 1', f.code === 1 && f.appels.includes('revenir') && f.service === M && /retour arrière vérifié/.test(f.sortie), f.sortie);
const g = scenario('retour sans effet', x => { x.sante = '{"ok":false}'; x.revenir_rien = 1; });
check('retour arrière qui ne prend pas : alerte, code 2', g.code === 2 && /ALERTE/.test(g.sortie), g.sortie);
const h = scenario('pas redémarré', x => { x.started = null; });
check('sans heure de démarrage lisible : pas de faux succès ni plantage', [0, 1].includes(h.code));
check('copie de maj.sh par mktemp (plus de /tmp/maj-mes.sh fixe)', /mktemp/.test(readFileSync(join(ROOT, 'scripts', 'mise-en-service-nas.sh'), 'utf8')) && !/\/tmp\/maj-mes\.sh/.test(readFileSync(join(ROOT, 'scripts', 'mise-en-service-nas.sh'), 'utf8')));

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
