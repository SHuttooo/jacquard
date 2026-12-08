#!/usr/bin/env node
// Test dédié Fiche 8c : exécutant indisponible → le harnais garde la commande validée et la relance tout seul
// dès que l'exécutant revient (sans nouvelle carte, sans renvoyer le travail au PC de l’utilisateur).
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createAccords } from '../server/accords.mjs';
import { createExecuteurs, lireReglesReessai } from '../server/executeurs.mjs';
import { createReessaiExecuteur } from '../server/reessai-executeur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, cond, info = '') => {
  if (cond) { ok++; console.log('OK  ', nom); }
  else { ko++; console.log('ÉCHEC', nom, String(info).slice(0, 300)); }
};

// 1. config/executeurs.yaml définit la politique de réessai.
{
  const regles = lireReglesReessai(ROOT);
  check('config/executeurs.yaml : reessai actif et borné', regles.actif === true && regles.delai_sonde_ms >= 1000 && regles.expiration_h > 0 && regles.max_essais > 0, JSON.stringify(regles));
}

// 2. executeurs.mjs marque indisponible: true et pris: false quand le bac à sable est injoignable.
{
  const cap = (o = {}) => ({ gpu: false, blender: false, docker: false, internet: false, donnees_sensibles: false, isolation: true, ...o });
  const ex = createExecuteurs({ root: ROOT, liste: [{ id: 'nas-docker', nom: 'Bac', type: 'bac-a-sable', url: 'http://127.0.0.1:9', jeton: 'x'.repeat(24), priorite: 1, actif: true, capacites: cap() }] });
  const r = await ex.executer({ projet: 'essai', commande: 'echo ok' }, { repli: false });
  check('executeurs.executer : statut aucun_executeur marque indisponible:true et pris:false', r.statut === 'aucun_executeur' && r.indisponible === true && r.pris === false, JSON.stringify(r));
  check('executeurs.estDisponible(nas-docker) rend false si injoignable', (await ex.estDisponible('nas-docker')) === false);
}

// 3. Flux complet createAccords + createReessaiExecuteur : indispo → attente → retour → exécutée une seule fois.
const T = mkdtempSync(join(tmpdir(), 'jacquard-reessai-exec-'));
const origRel = process.env.JACQUARD_ACCORDS_RELANCER;
delete process.env.JACQUARD_ACCORDS_RELANCER; // permet de vérifier si runTurn est appelé ou non !
try {
  const db = openDb(join(T, 'u.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
    cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT, vivante INTEGER NOT NULL DEFAULT 1, par_appareil TEXT)`);
  const proj = db.createProject({ name: 'Études M2', niveau: 'edition' });
  const fil = db.createThread({ project_id: proj.id, title: 'Exposé M2' });

  const bus = new EventEmitter();
  const evs = [], notifs = [], toursLances = [];
  bus.on('ev', e => evs.push(e));
  const runner = {
    bus,
    running: new Set(),
    emit: ev => bus.emit('ev', ev),
    logActivity: () => {},
    enqueue: () => {},
    runTurn: async o => { toursLances.push(o); },
  };

  const etat = { bacDispo: false, tomberAuLancement: false, appels: 0, t: Date.parse('2026-12-07T13:22:00Z') };
  const executerCode = async input => {
    etat.appels++;
    if (!etat.bacDispo || etat.tomberAuLancement) {
      return { ok: false, indisponible: true, pris: false, executeur: 'nas-docker', info: 'nas-docker : aucun exécutant disponible pour [] (nas-docker indisponible)' };
    }
    return { ok: true, executeur: 'nas-docker', info: 'commande terminée (code 0)', sortie: `ok:${input.commande}` };
  };

  let reessai = null;
  const creerReessai = () => createReessaiExecuteur({
    db, runner,
    executeurDisponible: async id => id === 'nas-docker' && etat.bacDispo,
    executer: async rec => executerCode(rec.input),
    reglages: () => ({ actif: true, expiration_h: 2, max_essais: 5 }),
    notifier: (owner, n) => notifs.push({ owner, ...n }),
    titreFil: () => 'Exposé M2',
    maintenant: () => etat.t,
  });
  reessai = creerReessai();

  const accords = createAccords({
    db, runner, root: ROOT,
    executeurs: { executer_code: input => executerCode(input) },
    surIndisponible: (d, r, det) => reessai.planifier({ demande: d, executeur: r.executeur || 'nas-docker', outil: det.outil, input: det.input, detail: det, info: r.info }),
    notifier: (owner, n) => notifs.push({ owner, ...n }),
    titreFil: () => 'Exposé M2',
  });

  // Dépôt de la carte (supposons bac dispo au moment du dépôt, puis tombé avant le clic de l’utilisateur).
  const depot = accords.deposer({
    proprio: 'proprio', from: proj.id, th: fil.id,
    outil: 'executer_code',
    input: { commande: 'python3 faire_zip.py', executeur: 'nas-docker', elever_fil: true },
    phrase: 'Donner l’Exécution et lancer dans le bac à sable : python3 faire_zip.py',
    raison: 'exécution dans le bac à sable',
  });
  accords.repondre(depot.id, { oui: true });
  for (let i = 0; i < 40 && !reessai.enAttente().length; i++) await new Promise(r => setTimeout(r, 20));

  const dAtt = db.raw.prepare(`SELECT statut, reponse FROM demandes WHERE id = ?`).get(depot.id);
  check('Carte mise en réessai (statut reessai, pas echec)', dAtt?.statut === 'reessai' && /le bac à sable du NAS ne répondait pas, je réessaie dès qu’il revient/.test(dAtt?.reponse || ''), JSON.stringify(dAtt));
  check('Notification SSE de réessai claire émise', evs.some(e => e.type === 'demande' && e.id === depot.id && e.statut === 'reessai' && e.reessai === true && e.raison === 'le bac à sable du NAS ne répondait pas, je réessaie dès qu’il revient'), JSON.stringify(evs.filter(e => e.type === 'demande')));
  check('Aucun tour d’échec lancé sur l’agent (pas de renvoi au PC)', toursLances.length === 0, `tours=${toursLances.length}`);

  // Tant que le bac reste indisponible, tic() ne relance rien.
  const b0 = await reessai.tic();
  check('Tant que bac indispo : tic() ne lance rien', b0.executes === 0 && etat.appels === 1 && reessai.enAttente().length === 1, JSON.stringify(b0));

  // Le bac répond à la sonde mais retombe avant d'avoir pris la commande (pris: false) → remise en attente.
  etat.bacDispo = true;
  etat.tomberAuLancement = true;
  const b1 = await reessai.tic();
  check('Bac qui retombe avant prise (pris:false) : reporté en attente', b1.reportes === 1 && reessai.enAttente().length === 1, JSON.stringify(b1));

  // Redémarrage simulé de Jacquard : la commande en attente survit !
  reessai = creerReessai();
  check('Après redémarrage : la commande en attente est toujours là', reessai.enAttente().length === 1);

  // Le bac revient vraiment : tic() relance la commande et la termine.
  etat.tomberAuLancement = false;
  const b2 = await reessai.tic();
  const dFini = db.raw.prepare(`SELECT statut, reponse FROM demandes WHERE id = ?`).get(depot.id);
  check('Au retour du bac : commande relancée et exécutée automatiquement', b2.executes === 1 && dFini?.statut === 'executee', JSON.stringify({ b2, dFini }));
  check('L’agent est réveillé avec le résultat (sans jamais avoir renvoyé au PC)', toursLances.length === 1 && /EXÉCUTÉE.*ok:python3 faire_zip\.py/s.test(toursLances[0].text), JSON.stringify(toursLances[0]?.text));
  const appelsAvant = etat.appels;
  const b3 = await reessai.tic();
  check('Pas de double exécution au tic suivant', b3.executes === 0 && etat.appels === appelsAvant);

  // 4. Expiration sans retour de l'exécutant.
  etat.bacDispo = false;
  const depot2 = accords.deposer({
    proprio: 'proprio', from: proj.id, th: fil.id,
    outil: 'executer_code',
    input: { commande: 'python3 autre.py', executeur: 'nas-docker' },
    phrase: 'Lancer dans le bac à sable : python3 autre.py',
    raison: 'test expiration',
  });
  reessai.planifier({ demande: { id: depot2.id, cle: `accord:exp`, owner: 'proprio', project_id: proj.id, thread_id: fil.id, titre: 'Lancer autre.py' }, executeur: 'nas-docker', outil: 'executer_code', input: { commande: 'python3 autre.py' }, detail: {}, info: 'nas-docker indisponible' });
  etat.t += 3 * 3600e3; // au-delà des 2 h d'expiration
  const bExp = await reessai.tic();
  const dExp = db.raw.prepare(`SELECT statut, reponse FROM demandes WHERE id = ?`).get(depot2.id);
  check('Expiration : passe en échec avec cause claire, rien lancé', bExp.expires === 1 && dExp?.statut === 'echec' && /n’est pas revenu à temps/.test(dExp?.reponse || ''), JSON.stringify({ bExp, dExp }));

  // 5. Consigne dans prompts/jacquard-procedures.md.
  const prompt = readFileSync(join(ROOT, 'prompts', 'jacquard-procedures.md'), 'utf8');
  check('prompts/jacquard-procedures.md : interdit de renvoyer au PC si exécutant indisponible et cite creer_zip', /creer_zip/.test(prompt) && /ne renvoie jamais le travail au PC/.test(prompt));
} finally {
  if (origRel !== undefined) process.env.JACQUARD_ACCORDS_RELANCER = origRel;
  rmSync(T, { recursive: true, force: true });
}

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
