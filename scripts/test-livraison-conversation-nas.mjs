// Livraison conversationnelle indépendante (11/12) : maj.sh juge une candidate sur la route du superviseur quand le bac
// natif est rouge, seulement si on le demande (LIVRAISON=conversation) ou si la route est déjà allumée ; il pose et retire
// l'interrupteur lu par le service. Docker est remplacé par un script qui rejoue les résultats demandés.
// Linux seulement (socket Unix, sh POSIX) : lancé sur l'hôte du NAS, sans conteneur ni fournisseur.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeConversationNas } from '../server/providers/client-codex-nas.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
if (process.platform !== 'linux') { console.log('SKIP test-livraison-conversation-nas : Linux requis'); process.exit(0); }

const J = mkdtempSync(join(tmpdir(), 'livraison-conv-'));
const ipc = join(J, 'etat', 'superviseur-codex');
const bin = join(J, 'bin');
mkdirSync(ipc, { recursive: true, mode: 0o700 }); mkdirSync(bin);
const appels = join(J, 'appels.log');
// Faux docker : santé verte, bac natif selon NATIF, sonde conversationnelle selon CONV ; chaque appel noté.
writeFileSync(join(bin, 'docker'), `#!/bin/sh
echo "$*" >> "${appels}"
case "$*" in
  *verifier-proc-codex.mjs*) exit \${NATIF:-1} ;;
  *test-conversation-codex-nas.mjs*) exit \${CONV:-0} ;;
  *) exit 0 ;;
esac
`);
chmodSync(join(bin, 'docker'), 0o755);
const serveur = net.createServer();
let ok = 0;
const check = (nom, cond, detail = '') => { assert.ok(cond, nom + (detail ? ' — ' + detail : '')); ok++; console.log('ok', nom); };
const maj = join(ROOT, 'deploy', 'nas', 'maj.sh');
function lancer(script, env = {}) {
  writeFileSync(appels, '');
  const r = spawnSync('sh', ['-c', script], { encoding: 'utf8', env: { PATH: bin + ':/usr/bin:/bin', DOSSIER_JACQUARD: J, MAJ: maj, ...env } });
  return { code: r.status, sortie: r.stdout + r.stderr, appels: readFileSync(appels, 'utf8') };
}
const candidat = 'set -- _sourcer; . "$MAJ" >/dev/null 2>&1; candidat_sain';
const marque = join(ipc, 'conversation');

try {
  let r = lancer('sh "$MAJ" conversation-activer');
  check('Sans superviseur : pas d’activation', r.code !== 0 && !existsSync(marque), r.sortie);

  await new Promise(ok => serveur.listen(join(ipc, 'socket'), ok));
  r = lancer('sh "$MAJ" conversation-activer', { CONV: '1' });
  check('Sonde conversationnelle rouge : interrupteur éteint', r.code !== 0 && !existsSync(marque), r.sortie);

  r = lancer(candidat, { NATIF: '1' });
  check('Livraison complète par défaut : bac natif rouge refusé, sonde conversationnelle non consultée',
    r.code !== 0 && !/test-conversation/.test(r.appels) && !existsSync(marque), r.sortie);

  r = lancer(candidat, { NATIF: '1', LIVRAISON: 'conversation', CONV: '1' });
  check('Livraison conversationnelle avec sonde rouge : refusée', r.code !== 0 && !existsSync(marque), r.sortie);

  r = lancer(candidat, { NATIF: '1', LIVRAISON: 'conversation' });
  check('Livraison conversationnelle : bac natif rouge accepté et interrupteur allumé',
    r.code === 0 && readFileSync(marque, 'utf8').trim() === 'actif' && /test-conversation/.test(r.appels), r.sortie);

  check('Le service lit l’interrupteur (fichier + superviseur)', routeConversationNas({ fichier: marque, present: () => true }) === true);
  check('Superviseur absent : route coupée malgré l’interrupteur', routeConversationNas({ fichier: marque, present: () => false }) === false);

  r = lancer(candidat, { NATIF: '1', CONV: '1' });
  check('Route allumée : une candidate suivante dont la conversation casse est refusée', r.code !== 0, r.sortie);
  r = lancer(candidat, { NATIF: '1' });
  check('Route allumée : une candidate suivante saine reste acceptée sans LIVRAISON', r.code === 0, r.sortie);

  r = lancer(candidat, { NATIF: '0', CONV: '1' });
  check('Bac natif vert : livraison complète sans dépendre de la conversation', r.code === 0 && !/test-conversation/.test(r.appels), r.sortie);

  r = lancer('sh "$MAJ" conversation-desactiver');
  check('Désactivation : interrupteur retiré', r.code === 0 && !existsSync(marque), r.sortie);
  check('Service : route coupée sans interrupteur', routeConversationNas({ fichier: marque, present: () => true }) === false);

  writeFileSync(marque, 'inactif\n');
  check('Contenu autre que « actif » : route coupée', routeConversationNas({ fichier: marque, present: () => true }) === false);
  rmSync(marque);
  console.log(`OK ${ok}/${ok} livraison conversationnelle`);
} finally {
  serveur.close();
  rmSync(J, { recursive: true, force: true });
}
