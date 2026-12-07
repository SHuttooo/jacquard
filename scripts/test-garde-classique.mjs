// Garde (accord écrit de l’utilisateur du 26/11, docs/proposition-garde-2026-11-26.md) : faux refus corrigés, et mode Classique
// qui ne demande que l'irrémédiable ou le grave. Les absolus restent des refus.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = mkdtempSync(join(tmpdir(), 'jacquard-garde-cl-'));
const dir = join(base, 'projet'), tmp = join(base, 'tmp-projet');
mkdirSync(dir, { recursive: true }); mkdirSync(join(tmp, 't'), { recursive: true });
let ok = 0, ko = 0;
const vrai = (c, m) => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m); } };
const garde = (command, { patron = false, mode = 'classique', tool = 'Bash', input = null, versions = '' } = {}) => {
  const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name: tool, tool_input: input || { command }, cwd: dir }), encoding: 'utf8',
    env: { ...process.env, ...(patron ? { JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: mode } : { JACQUARD_MODE: '' }), JACQUARD_DIRS: dir, JACQUARD_TMP_DIR: tmp, JACQUARD_SHELL: 'large', JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_ASKLOG: '', JACQUARD_ALLOW: '', JACQUARD_SNAP: '', JACQUARD_VERSIONS: versions } });
  return (r.stdout.match(/"permissionDecision":"(\w+)"/) || [])[1] || 'ok';
};
try {
  // 1. Faux refus (agent hors patron)
  vrai(garde('grep -n "[voir l\'image]" web/app.js') === 'ok', 'crochet sans fermeture : plus d\'erreur interne du garde');
  vrai(garde('grep -n "s[s.index" server/x.mjs') === 'ok', 'motif « s[s.index » : pas de plantage');
  vrai(garde('cat .env.exemple') === 'ok' && garde('cat deploy/nas/.env') === 'deny', '.env.exemple lisible, .env toujours refusé');
  vrai(garde('cd $TMPDIR/t && git apply --check ../p.patch') === 'ok', '« .. » après cd $TMPDIR : jugé depuis le bon dossier');
  vrai(garde('cat ../../etc/passwd') === 'deny', '« .. » qui sort du projet : toujours refusé');
  vrai(garde('cat x/credentials.json') === 'deny' && garde('git push origin next') === 'deny', 'absolus hors patron inchangés (credentials, push)');
  if (process.platform !== 'win32') {
    vrai(garde('git diff --no-index /dev/null a.txt 2>/dev/null') === 'ok', '/dev/null n\'est pas un dossier de l’utilisateur');
    vrai(garde('ls /etc | head -5') === 'ok', 'ls simple d\'un dossier hors projet : noms seulement, permis');
    vrai(garde('cat /etc/hostname') === 'deny' && garde('ls -R /etc') === 'deny', 'lire un fichier hors projet ou ls -R : toujours refusé');
  }
  // 2. Mode Classique (patron)
  const P = c => garde(c, { patron: true, mode: 'classique' });
  vrai(P('git rebase next') === 'ok' && P('git restore web/app.js') === 'ok' && P('git checkout -- web/app.js') === 'ok', 'Classique : rebase / restore / checkout -- sans carte');
  vrai(P('npm install yaml') === 'ok' && P('npm i -D vitest') === 'ok', 'Classique : paquet npm dans le projet sans carte');
  vrai(P('node -e "console.log(1)"') === 'ok' && P('python3 -c "print(1)"') === 'ok', 'Classique : code en ligne sans carte');
  vrai(P('chmod +x scripts/x.sh') === 'ok' && P('chmod 755 scripts/x.sh') === 'ok', 'Classique : chmod dans ses dossiers sans carte');
  vrai(P('chmod 777 x') === 'ask' && P('chmod o+w x') === 'ask' && P('chmod a+w x') === 'ask', 'Classique : chmod qui ouvre l\'écriture à tous → carte');
  vrai(P('npm install -g serve') === 'ask' && P('sudo apt-get install jq') !== 'ok' && P('pip install requests') === 'ask', 'Classique : installation globale/système ou pip hors projet → carte');
  vrai(P('git push origin next') === 'ask' && P('git reset --hard HEAD~1') === 'ask' && P('git clean -fd') === 'ask', 'Classique : push, reset --hard, clean → carte');
  vrai(P('curl https://exemple.fr') === 'ask' && P('docker restart jacquard') === 'ask', 'Classique : réseau sortant, docker → carte');
  // Audit du 30/11 : un brouillon récent de l'agent (notes.txt vient d'être créé) se supprime sans carte ; un dossier
  // (récursif) ou ce qui est hors des dossiers de travail garde sa carte (scripts/test-audit-30-11.mjs : gros, ancien…).
  // Garde v2 (30/11) : la carte « suppression » ne dépend plus de l'âge du fichier mais de la COPIE : sans dossier de
  // versions (aucune copie possible) toute suppression est une carte ; avec, une suppression lisible est libre (corbeille).
  vrai(P('rm -rf ancien-dossier') === 'ask' && P('rm notes.txt') === 'ask', 'Garde v2, sans dossier de versions : suppression → carte (aucune copie possible)');
  const PV = c => garde(c, { patron: true, mode: 'classique', versions: join(base, 'versions') });
  vrai(PV('rm -rf ancien-dossier') === 'ok' && PV('rm notes.txt') === 'ok' && PV('git clean -fd') === 'ask', 'Garde v2, copie gardée : suppression lisible sans carte ; git clean → carte');
  vrai(P('git push --force origin next') === 'deny' && P('cat ~/.ssh/id_rsa') === 'deny', 'Classique : absolus toujours refusés');
  // Essais réels du 26/11 (fil TP4) : lecture + recherche d'à côté, sans carte ni refus ; récursif sur le dossier verrouillé : refus.
  const nas = join(base, 'nas'); mkdirSync(join(nas, 'Suivi', '_prive'), { recursive: true }); mkdirSync(join(nas, 'Cours'), { recursive: true });
  vrai(P(`ls ${nas}/Cours; ls ${nas}; find ${nas}/Cours -iname "*TP4*" 2>/dev/null | head`) === 'ok', 'ls du dossier parent + find ailleurs, avec 2>/dev/null : ni refus ni carte');
  vrai(P(`find ${nas} -iname "*TP4*"`) === 'deny' && P(`ls ${nas}; grep -r x ${nas}/Suivi`) === 'deny', 'recherche récursive sur un dossier qui contient le verrou : toujours refusée');
  vrai(P('cp notes.md /opt/n.md 2>/dev/null') === 'ask', 'écriture hors de ses dossiers (avec 2>/dev/null) : toujours une carte');
  // Essai TP4 (proposition-garde-tp4.md) : plus d'« erreur interne » sur « [ », lectures sans carte.
  const raison = c => spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: c }, cwd: dir }), encoding: 'utf8',
    env: { ...process.env, JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: 'classique', JACQUARD_DIRS: dir, JACQUARD_TMP_DIR: tmp, JACQUARD_SHELL: 'large', JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_ASKLOG: '', JACQUARD_ALLOW: '', JACQUARD_SNAP: '' } }).stdout;
  vrai(P(`python3 -c "buf=b''; print(buf[0:1])"`) === 'ok', 'python3 -c avec « [ » : sans erreur interne ni carte');
  vrai(/réseau sortant/.test(raison(`curl -s 'https://api.github.com/users/x/repos?per_page=100&a[0'`)) && !/erreur interne/.test(raison(`curl -s 'https://x.fr/a[0'`)), 'curl avec « [ » : carte « réseau sortant », pas d\'erreur interne');
  vrai(P('ls /usr/bin/python3* 2>/dev/null') === 'ok' && P(`ls -la ${nas}/Cours 2>&1; wc -l ${nas}/Cours/x 2>&1`) === 'ok', 'ls avec 2>/dev/null ou 2>&1 : aucune raison d\'écriture');
  vrai(P(`git log --format='%an <%ae>' -3`) === 'ok' && P(`grep '>' notes.md`) === 'ok', '« > » entre guillemets : pas une redirection');
  // 3. Garde v2 : les anciens modes suivent tous le même classement
  const D = c => garde(c, { patron: true, mode: 'demander' });
  // Garde v2 : un seul classement ; l'ancien mode Demander (fils pas encore migrés) suit Auto.
  vrai(D('npm install yaml') === 'ok' && D('git rebase next') === 'ok' && D('git push origin next') === 'ask', 'Garde v2 : ancien mode Demander = même classement qu’Auto');
} finally { try { rmSync(base, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
