#!/usr/bin/env node
// Exécutants interchangeables (A13) : la MÊME tâche sur deux exécutants (bac à sable HTTP et processus local) donne le
// MÊME résultat ; choix par capacités ; repli si l'un est indisponible ou échoue ; arrêt ; journal.
// Aucun modèle appelé ; tout se passe dans un dossier temporaire.
import { spawn } from 'node:child_process';
import net from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import { createExecuteurs, lireExecuteurs } from '../server/executeurs.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const T = mkdtempSync(join(tmpdir(), 'jacquard-exec-'));
const PROJ = join(T, 'projets');
mkdirSync(join(PROJ, 'essai'), { recursive: true });
const donnees = Array.from({ length: 1000 }, (_, i) => `ligne ${i} ${i * i}`).join('\n');
writeFileSync(join(PROJ, 'essai', 'donnees.txt'), donnees);
const attendu = createHash('sha256').update(donnees).digest('hex');
const JETON = randomBytes(24).toString('hex');
// Port libre choisi au hasard (un port fixe peut être pris par un autre essai en cours).
const PORT = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const bac = spawn(process.execPath, [join(ROOT, 'server', 'bac-a-sable.mjs')], { env: { ...process.env, BAC_JETON: JETON, BAC_RACINE: PROJ, BAC_PORT: String(PORT) }, stdio: 'ignore' });
const URL_BAC = `http://127.0.0.1:${PORT}`;
try {
  for (let i = 0; i < 40; i++) { try { if ((await fetch(URL_BAC + '/sante')).ok) break; } catch {} await sleep(150); }
  const cap = (o = {}) => ({ gpu: false, blender: false, docker: false, internet: false, donnees_sensibles: false, isolation: false, ...o });
  const liste = [
    { id: 'bac', nom: 'bac', type: 'bac-a-sable', url: URL_BAC, jeton: JETON, priorite: 1, actif: true, capacites: cap({ isolation: true }) },
    { id: 'local', nom: 'local', type: 'local', racine: PROJ, priorite: 2, actif: true, capacites: cap({ internet: true }) },
  ];
  const ex = createExecuteurs({ root: ROOT, liste });
  const tache = { projet: 'essai', commande: `node -e "const c=require('crypto'),f=require('fs');const d=f.readFileSync('donnees.txt');console.log(c.createHash('sha256').update(d).digest('hex'), d.toString().split('\\n').length)"` };

  // 1. Même tâche, deux exécutants, même résultat.
  const surBac = await ex.executer(tache, { exclure: ['local'] });
  const surLocal = await ex.executer(tache, { exclure: ['bac'] });
  check('La tâche tourne dans le bac à sable', surBac.statut === 'fini' && surBac.executeur === 'bac' && surBac.code === 0, JSON.stringify(surBac));
  check('La même tâche tourne en local', surLocal.statut === 'fini' && surLocal.executeur === 'local' && surLocal.code === 0, JSON.stringify(surLocal));
  check('Même résultat sur les deux exécutants (empreinte du fichier + nombre de lignes)', surBac.sortie.trim() === surLocal.sortie.trim() && surBac.sortie.trim() === `${attendu} 1000`, `${surBac.sortie.trim()} | ${surLocal.sortie.trim()}`);

  // 2. Choix par capacités.
  check('Capacité « isolation » → bac à sable', (await ex.choisir({ besoins: ['isolation'] })).executeur?.id === 'bac');
  check('Capacité « internet » → local', (await ex.choisir({ besoins: ['internet'] })).executeur?.id === 'local');
  check('Capacité « gpu » : aucun exécutant', (await ex.choisir({ besoins: ['gpu'] })).executeur === null);
  check('Projet sensible : aucun exécutant sans « donnees_sensibles »', (await ex.choisir({ sensible: true })).executeur === null);
  let inconnue = false; try { await ex.choisir({ besoins: ['teleportation'] }); } catch { inconnue = true; }
  check('Capacité inconnue refusée', inconnue);
  const sansGpu = await ex.executer(tache, { besoins: ['gpu'] });
  check('Tâche « gpu » sans exécutant : statut aucun_executeur, rien lancé', sansGpu.statut === 'aucun_executeur' && !sansGpu.executeur);

  // 3. Repli : exécutant prioritaire injoignable, puis exécutant qui échoue au démarrage.
  const ex2 = createExecuteurs({ root: ROOT, liste: [{ ...liste[0], url: 'http://127.0.0.1:9' }, liste[1]] });
  const r2 = await ex2.executer(tache);
  check('Repli : bac injoignable → local, même résultat', r2.executeur === 'local' && r2.sortie.trim() === `${attendu} 1000` && r2.essais.some(e => /bac indisponible/.test(e)), JSON.stringify(r2.essais));
  const ex3 = createExecuteurs({ root: ROOT, liste: [{ ...liste[0], jeton: 'faux-jeton-faux-jeton-faux-jeton' }, liste[1]] });
  const r3 = await ex3.executer(tache);
  check('Repli : bac qui refuse (jeton) → local', r3.executeur === 'local' && r3.statut === 'fini' && r3.essais.some(e => /jeton invalide/.test(e)), JSON.stringify(r3.essais));
  const r4 = await ex3.executer(tache, { repli: false });
  check('Sans repli : l\'erreur remonte, rien d\'autre ne tourne', r4.statut === 'erreur' && r4.executeur === 'bac');

  // 4. Interface commune : lancer / etat / journal / arreter.
  const id = await ex.lancer({ projet: 'essai', commande: `node -e "console.log('debut'); setTimeout(() => console.log('fin'), 30000)"`, delai_s: 60 }, { exclure: ['bac'] });
  await sleep(1500);
  check('etat() : en cours sur local', ex.etat(id)?.statut === 'en_cours' && ex.etat(id)?.executeur === 'local', JSON.stringify(ex.etat(id)));
  check('journal() : sortie partielle visible', /debut/.test(ex.journal(id) || ''));
  check('arreter() : accepté', ex.arreter(id) === true);
  for (let i = 0; i < 40 && !ex.etat(id)?.fin; i++) await sleep(200);
  check('Après arrêt : statut « arrete », pas de « fin » affichée', ex.etat(id)?.statut === 'arrete' && !/fin/.test(ex.journal(id) || ''), JSON.stringify(ex.etat(id)));
  check('Dossier hors des projets refusé (local)', (await ex.executer({ projet: '..', commande: 'echo x' }, { exclure: ['bac'], repli: false })).statut === 'erreur');

  // 5. La config réelle se lit, rien n'est actif sans être déclaré.
  const reel = lireExecuteurs(ROOT);
  check('config/executeurs.yaml : nas-docker, pc-windows, pc-ubuntu, local, cloud-claude', ['nas-docker', 'pc-windows', 'pc-ubuntu', 'local', 'cloud-claude'].every(i => reel.some(e => e.id === i)));
  check('config : « local » et « cloud » désactivés pour les agents', reel.find(e => e.id === 'local').actif === false && reel.find(e => e.id === 'cloud-claude').actif === false);
  check('config : le PC (les deux systèmes) demande toujours une carte', ['pc-windows', 'pc-ubuntu'].every(i => reel.find(e => e.id === i).carte === 'toujours'));
  check('config : pc-windows et pc-ubuntu = même machine physique, deux OS', reel.find(e => e.id === 'pc-windows').machine_physique === reel.find(e => e.id === 'pc-ubuntu').machine_physique && reel.find(e => e.id === 'pc-ubuntu').os === 'ubuntu');

  // 6. Double démarrage : la même machine sous Windows OU sous Ubuntu (heartbeat), choix par l'OS du projet.
  let osDemarre = 'windows';
  const pcFaux = { disponible: e => !e?.os || e.os === osDemarre, executer: async (t) => ({ code: 0, sortie: `fait sur ${osDemarre}`, erreurs: '' }) };
  const ex4 = createExecuteurs({ root: ROOT, liste: reel.map(e => ({ ...e, actif: e.id === 'pc-windows' || e.id === 'pc-ubuntu' })), deps: { pc: pcFaux } });
  check('PC sous Windows : un projet « ubuntu exigé » ne trouve aucun exécutant', (await ex4.choisir({ os: 'ubuntu' })).executeur === null);
  check('PC sous Windows : un projet Windows → pc-windows', (await ex4.choisir({ os: 'windows' })).executeur?.id === 'pc-windows');
  check('PC sous Windows : besoin ros2 → aucun (ROS 2 est sous Ubuntu)', (await ex4.choisir({ besoins: ['ros2'] })).executeur === null);
  const rL = await ex4.executer({ commande: 'for i in 8 10; do cp "/mnt/nas/Travail/img$i.png" donnees/; done' });
  check('Commande Linux (for…do, /mnt/) : jamais envoyée au PC Windows, erreur qui explique', rL.executeur == null && /Linux/.test(rL.erreur || ''), JSON.stringify(rL));
  const rW = await ex4.executer({ commande: 'Get-ChildItem C:/Users' });
  check('Commande Windows : toujours sur le PC Windows', rW.executeur === 'pc-windows', JSON.stringify(rW));
  osDemarre = 'ubuntu';
  check('PC redémarré sous Ubuntu : projet ROS 2 → pc-ubuntu', (await ex4.choisir({ besoins: ['ros2'], os: 'ubuntu' })).executeur?.id === 'pc-ubuntu');
  check('PC sous Ubuntu : pc-windows n’est plus disponible (jamais les deux)', (await ex4.choisir({ os: 'windows' })).executeur === null);
  check('Projet indifférent, préférence ubuntu → pc-ubuntu', (await ex4.choisir({ os_prefere: 'ubuntu' })).executeur?.id === 'pc-ubuntu');
  const rU = await ex4.executer({ commande: 'colcon build' }, { os: 'ubuntu' });
  check('La tâche part sur le système démarré', rU.executeur === 'pc-ubuntu' && rU.sortie === 'fait sur ubuntu', JSON.stringify(rU));
} finally {
  bac.kill(); await sleep(200);
  try { rmSync(T, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
