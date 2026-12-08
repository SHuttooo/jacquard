#!/usr/bin/env node
// Test dédié Fiche 8b : la notification d'échec (ou de réessai) d'une carte dit la cause en clair
// (ex. « Q224 : le bac à sable du NAS ne répondait pas, je réessaie dès qu’il revient »).
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createAccords } from '../server/accords.mjs';
import { causeEchecCarteEnClair, texteNotificationCarte } from '../server/reessai-executeur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, cond, info = '') => {
  if (cond) { ok++; console.log('OK  ', nom); }
  else { ko++; console.log('ÉCHEC', nom, String(info).slice(0, 300)); }
};

// 1. Formatage pur des causes d'échec en clair.
{
  const m1 = texteNotificationCarte({
    id: 224,
    statut: 'reessai',
    info: 'nas-docker : aucun exécutant disponible pour [] (nas-docker indisponible)',
    executeur: 'nas-docker',
    indisponible: true,
    reessai: true,
  });
  check('Q224 bac à sable indispo avec réessai : message exact en clair', m1 === 'Q224 : le bac à sable du NAS ne répondait pas, je réessaie dès qu’il revient', m1);

  const m2 = texteNotificationCarte({
    id: 224,
    statut: 'echec',
    info: 'nas-docker : bac à sable injoignable : fetch failed',
    executeur: 'nas-docker',
    indisponible: true,
    reessai: false,
  });
  check('Q224 bac à sable indispo sans réessai : cause claire', m2 === 'Q224 : le bac à sable du NAS ne répond pas', m2);

  const m3 = texteNotificationCarte({
    id: 18,
    statut: 'reessai',
    info: 'le PC est éteint ou l’appli Jacquard y est fermée',
    executeur: 'pc',
    indisponible: true,
    reessai: true,
  });
  check('PC indispo avec réessai : cause claire', m3 === 'Q18 : le PC ne répondait pas, je réessaie dès qu’il revient', m3);

  const m4 = causeEchecCarteEnClair({ info: 'commande arrêtée (délai de 120 s)' });
  check('Délai dépassé : cause claire', m4 === 'la commande a dépassé le délai autorisé', m4);

  const m5 = causeEchecCarteEnClair({ info: 'échec : nas-docker : ModuleNotFoundError: No module named foo' });
  check('Erreur ordinaire : préfixe technique retiré, cause gardée', m5 === 'ModuleNotFoundError: No module named foo', m5);
}

// 2. Flux complet dans createAccords : événement SSE + notification push + ligne dans le fil.
const T = mkdtempSync(join(tmpdir(), 'jacquard-notif-echec-'));
process.env.JACQUARD_ACCORDS_RELANCER = '0';
try {
  const db = openDb(join(T, 'u.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
    cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT, vivante INTEGER NOT NULL DEFAULT 1, par_appareil TEXT)`);
  const proj = db.createProject({ name: 'M2', niveau: 'edition' });
  const fil = db.createThread({ project_id: proj.id, title: 'Exposé M2' });
  const bus = new EventEmitter();
  const evenements = [], notifs = [];
  bus.on('ev', ev => evenements.push(ev));
  const runner = { bus, running: new Set(), emit: ev => bus.emit('ev', ev), logActivity: () => {}, enqueue: () => {}, runTurn: async () => {} };

  const accords = createAccords({
    db, runner, root: ROOT,
    executeurs: {
      executer_code: async () => ({
        ok: false,
        indisponible: true,
        executeur: 'nas-docker',
        info: 'nas-docker : aucun exécutant disponible pour [] (nas-docker indisponible)',
      }),
    },
    notifier: (owner, n) => notifs.push({ owner, ...n }),
    titreFil: () => 'Exposé M2',
  });

  const depot = accords.deposer({
    proprio: 'proprio',
    from: proj.id,
    th: fil.id,
    outil: 'executer_code',
    input: { commande: 'python3 faire_zip.py', executeur: 'nas-docker' },
    phrase: 'Donner l’Exécution et lancer dans le bac à sable : python3 faire_zip.py',
    raison: 'exécution dans le bac à sable',
  });
  check('Carte déposée', depot.id > 0, JSON.stringify(depot));

  const rep = accords.repondre(depot.id, { oui: true });
  check('Validation lancée', rep.code === 200 && rep.statut === 'en_cours', JSON.stringify(rep));
  // Attendre la fin de l'exécution asynchrone.
  for (let i = 0; i < 40 && !evenements.some(e => e.type === 'demande' && e.id === depot.id && e.statut === 'echec'); i++) {
    await new Promise(r => setTimeout(r, 25));
  }

  const evEchec = evenements.find(e => e.type === 'demande' && e.id === depot.id && e.statut === 'echec');
  check('Événement SSE d’échec contient la cause en clair (raison)', !!evEchec && evEchec.raison === 'le bac à sable du NAS ne répond pas', JSON.stringify(evEchec));

  const notifEchec = notifs.find(n => n.tag === `q-${depot.id}` && /Échec/.test(n.titre));
  check('Notification push/cloche contient Q<id> et la cause en clair', !!notifEchec && notifEchec.corps === `Q${depot.id} : le bac à sable du NAS ne répond pas`, JSON.stringify(notifEchec));

  const msgs = db.raw.prepare(`SELECT role, content FROM messages WHERE thread_id = ?`).all(fil.id);
  check('Ligne d’événement dans le fil contient la cause en clair', msgs.some(m => m.role === 'evenement' && m.content.includes(`Q${depot.id}`) && m.content.includes('le bac à sable du NAS ne répond pas')), JSON.stringify(msgs));
} finally {
  rmSync(T, { recursive: true, force: true });
}

// 3. Interface web/app.js : affiche ev.raison au lieu du générique « Qn : échec à l'exécution ».
{
  const appJs = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
  check('web/app.js affiche ev.raison sur statut echec', /ev\.statut === 'echec' && ev\.id\) toast\(`Q\$\{ev\.id\} : \$\{ev\.raison/.test(appJs));
  check('web/app.js affiche ev.raison sur statut reessai', /ev\.statut === 'reessai' \|\| ev\.reessai\) && ev\.id\) toast\(`Q\$\{ev\.id\} : \$\{ev\.raison/.test(appJs));
  check('web/app.js connaît l’état reessai dans ETAT_ACCORD', /reessai:\s*'réessai dès retour de l’exécutant'/.test(appJs));
}

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
