#!/usr/bin/env node
// Test dédié Fiche 8d : ne pas proposer une carte d'accord quand l'exécutant visé est déjà indisponible
// (réponse immédiate à l'agent avec la cause, zéro demande déposée dans « En attente de toi »).
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createAccords } from '../server/accords.mjs';
import { routesAgents } from '../server/routes-agents.mjs';
import { initRecurrents } from '../server/recurrents.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, cond, info = '') => {
  if (cond) { ok++; console.log('OK  ', nom); }
  else { ko++; console.log('ÉCHEC', nom, String(info).slice(0, 300)); }
};

const T = mkdtempSync(join(tmpdir(), 'jacquard-carte-indispo-'));
const PROJ_ROOT = join(T, 'projets');
const PROJ_DIR = join(PROJ_ROOT, 'm2');
mkdirSync(PROJ_DIR, { recursive: true });
process.env.JACQUARD_ACCORDS_RELANCER = '0';

try {
  const db = openDb(join(T, 'u.db'));
  initRecurrents(db);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
    cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT, vivante INTEGER NOT NULL DEFAULT 1, par_appareil TEXT)`);
  const proj = db.createProject({ name: 'Études M2', niveau: 'edition' });
  const fil = db.createThread({ project_id: proj.id, title: 'Exposé M2' });

  const bus = new EventEmitter();
  const runner = { bus, running: new Set(), niveauDe: () => 'edition', emit: ev => bus.emit('ev', ev), logActivity: () => {}, enqueue: () => {}, runTurn: async () => {} };
  const nbDemandes = () => db.raw.prepare(`SELECT COUNT(*) AS n FROM demandes`).get().n;

  // Helper pour appeler routesAgents sur /api/agent/executer ou /api/agent/pc.
  const appeler = async ({ path, body, choixEx, accords, pcVu = 0, pcFichier = join(T, 'pc-absent.sha256') }) => routesAgents({
    TOKEN: 'test',
    DIFFERE: true,
    readBody: async () => ({ _project: proj.id, _thread: fil.id, ...body }),
    ownerOf: () => 'proprio',
    runner,
    db,
    conf: { dossier_projets: PROJ_ROOT },
    abs: p => p,
    relative,
    isAbsolute,
    existsSync,
    contexte: { projectDir: () => PROJ_DIR },
    agentQuota: () => false,
    lireEnvironnement: () => null,
    executeurs: { choisir: async () => choixEx },
    gardeBac: () => ({ permissionDecision: 'allow' }),
    accords,
    PC: { fichier: pcFichier, vu: pcVu, attente: null },
    json: (_res, status, corps) => ({ status, corps }),
  }, { headers: { 'x-jacquard-token': 'test' } }, { end() {} }, { p: path });

  let depotsAppeles = 0;
  const accordsSpy = { deposer: () => { depotsAppeles++; return { id: 99, numero: 'Q99', texte: 'déposée' }; } };

  // 1. Cas réel Q224 : fil en Édition, nas-docker indisponible, aucun autre exécutant → 503 immédiat, aucune carte.
  const r1 = await appeler({
    path: '/api/agent/executer',
    body: { commande: 'python3 faire_zip.py' },
    choixEx: { executeur: null, essais: ['nas-docker indisponible', 'pc-windows indisponible'] },
    accords: accordsSpy,
  });
  check('executer_code sans exécutant dispo : 503, carte_proposee:false, 0 dépôt', r1.status === 503 && r1.corps?.carte_proposee === false && r1.corps?.indisponible === true && /aucune carte/.test(r1.corps?.error || '') && depotsAppeles === 0, JSON.stringify(r1));

  // 2. Cas Q224 avec PC Windows allumé : nas-docker indisponible → pas de carte « dans le bac à sable » !
  const r2 = await appeler({
    path: '/api/agent/executer',
    body: { commande: 'python3 faire_zip.py' },
    choixEx: { executeur: { id: 'pc-windows', nom: 'PC Windows', carte: 'toujours' }, essais: ['nas-docker indisponible'] },
    accords: accordsSpy,
  });
  check('executer_code (carte bac à sable) alors que nas-docker est HS et PC en repli : 503, 0 carte', r2.status === 503 && r2.corps?.carte_proposee === false && r2.corps?.executeur === 'nas-docker' && depotsAppeles === 0, JSON.stringify(r2));

  // 3. Quand nas-docker EST disponible : la carte « Exécution pour ce fil » est bien déposée.
  const r3 = await appeler({
    path: '/api/agent/executer',
    body: { commande: 'python3 faire_zip.py' },
    choixEx: { executeur: { id: 'nas-docker', nom: 'Bac à sable du NAS', type: 'bac-a-sable' }, essais: [] },
    accords: accordsSpy,
  });
  check('executer_code quand nas-docker est disponible : 200 et carte déposée', r3.status === 200 && r3.corps?.en_attente === true && r3.corps?.demande === 'Q99' && depotsAppeles === 1, JSON.stringify(r3));

  // 4. executer_sur_pc quand le PC est absent : 409 immédiat, carte_proposee:false, 0 carte.
  depotsAppeles = 0;
  const r4 = await appeler({
    path: '/api/agent/pc',
    body: { commande: 'Get-ChildItem' },
    choixEx: { executeur: null, essais: [] },
    accords: accordsSpy,
    pcVu: 0,
  });
  check('executer_sur_pc quand PC absent : 409, carte_proposee:false, 0 dépôt', r4.status === 409 && r4.corps?.carte_proposee === false && r4.corps?.indisponible === true && /aucune carte/.test(r4.corps?.error || '') && depotsAppeles === 0, JSON.stringify(r4));

  // 5. Garde-fou central dans createAccords (deposer + verifierExecuteur) : 0 ligne en base si indisponible.
  let bacOk = false;
  const accordsReel = createAccords({
    db, runner, root: ROOT,
    verifierExecuteur: (outil, input) => {
      if (outil === 'executer_code' && !bacOk) return { ok: false, executeur: input?.executeur || 'nas-docker', raison: 'bac à sable indisponible' };
      return { ok: true };
    },
  });
  const avant = nbDemandes();
  const dRefus = accordsReel.deposer({
    proprio: 'proprio', from: proj.id, th: fil.id,
    outil: 'executer_code',
    input: { commande: 'python3 faire_zip.py', executeur: 'nas-docker' },
    phrase: 'Lancer dans le bac à sable : python3 faire_zip.py',
    raison: 'test garde-fou',
  });
  check('accords.deposer refuse si verifierExecuteur dit indispo (0 ligne en base)', dRefus.refuse_indisponible === true && dRefus.id === null && nbDemandes() === avant && /le bac à sable du NAS ne répond pas/.test(dRefus.texte), JSON.stringify(dRefus));

  // Et la route /api/agent/executer propage ce refus en 503 si l'exécutant tombe juste entre choisir() et deposer().
  const r5 = await appeler({
    path: '/api/agent/executer',
    body: { commande: 'python3 faire_zip.py' },
    choixEx: { executeur: { id: 'nas-docker', nom: 'Bac à sable du NAS', type: 'bac-a-sable' }, essais: [] },
    accords: accordsReel,
  });
  check('Route /api/agent/executer renvoie 503 si accords.deposer signale refuse_indisponible', r5.status === 503 && r5.corps?.carte_proposee === false && nbDemandes() === avant, JSON.stringify(r5));

  // Quand le bac redevient dispo : accords.deposer crée bien la carte.
  bacOk = true;
  const dOk = accordsReel.deposer({
    proprio: 'proprio', from: proj.id, th: fil.id,
    outil: 'executer_code',
    input: { commande: 'python3 faire_zip.py', executeur: 'nas-docker' },
    phrase: 'Lancer dans le bac à sable : python3 faire_zip.py',
    raison: 'test dispo',
  });
  check('accords.deposer crée la carte dès que l’exécutant est disponible', dOk.id > 0 && nbDemandes() === avant + 1, JSON.stringify(dOk));

  // 6. lancerAttente dans server/index.mjs vérifie la dispo AVANT viaAccord.
  const srcIndex = readFileSync(join(ROOT, 'server', 'index.mjs'), 'utf8');
  const blocBac = srcIndex.slice(srcIndex.indexOf("if (det.ou === 'bac')"), srcIndex.indexOf("if (det.ou === 'nas')"));
  check('lancerAttente (bac) vérifie executeurs.choisir AVANT viaAccord', blocBac.indexOf('executeurs.choisir') > 0 && blocBac.indexOf('executeurs.choisir') < blocBac.indexOf("viaAccord('executer_code'"));
  const blocPc = srcIndex.slice(srcIndex.indexOf("if (det.ou === 'pc') {"), srcIndex.indexOf("return { etat: 'echec', info: 'commande à lancer à la main"));
  check('lancerAttente (pc) vérifie disponibiliteExecuteur(pc) AVANT viaAccord', blocPc.indexOf("disponibiliteExecuteur('pc')") > 0 && blocPc.indexOf("disponibiliteExecuteur('pc')") < blocPc.indexOf("viaAccord('executer_sur_pc'"));
} finally {
  rmSync(T, { recursive: true, force: true });
}

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
