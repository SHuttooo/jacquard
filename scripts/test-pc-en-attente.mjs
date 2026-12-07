// Gestes PC en attente (point C du coordinateur, 03/12) : server/pc-en-attente.mjs. Base jetable, aucun réseau réel,
// aucun modèle : l'appel interne (/api/agent/<action>), le garde et le réveil de l'agent sont injectés.
//   1. mise en attente (PC absent + si_pc_absent:'attendre') : réponse immédiate, arguments exacts gardés, pas de doublon ;
//   2. visible dans « En attente de toi » (server/attente.mjs), fermé après le rejeu ;
//   3. expiration 24 h par défaut (réglable, borne 72 h) : rien n'est lancé, l'agent est prévenu ;
//   4. rejeu à la reconnexion, dans l'ordre, une à la fois, par le même chemin (sans si_pc_absent) ;
//   5. refus du garde au rejeu ; résultat renvoyé au bon fil ; pas de rejeu pendant le jeu ; pas de double rejeu ;
//   6. annulation par l’utilisateur (« Plus besoin ») ; redémarrage pendant un rejeu ; voie « exécuteur » (accord déjà donné) ;
//   7. schémas MCP : si_pc_absent sur les outils PC.
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, readFileSync as lireFichier } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createAttente } from '../server/attente.mjs';
import { createPcEnAttente, ACTIONS_PC_ATTENTE, argumentsRejeu, messageAbsent, expirationH, PROP_SI_PC_ABSENT, outilDe } from '../server/pc-en-attente.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), 'jacquard-pc-attente-'));
process.env.JACQUARD_ACCORDS_RELANCER = '0';

try {
  const db = openDb(join(dir, 'u.db'));
  // Table des demandes telle que server/index.mjs la crée.
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
    cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT, vivante INTEGER NOT NULL DEFAULT 1, par_appareil TEXT)`);
  const proj = db.createProject({ name: 'Projet PC', niveau: 'edition' });
  const filA = db.createThread({ project_id: proj.id, title: 'Fil A' });
  const filB = db.createThread({ project_id: proj.id, title: 'Fil B' });
  const bus = new EventEmitter();
  const runner = { bus, running: new Set(), emit: ev => bus.emit('ev', ev), logActivity: () => {}, enqueue: () => {}, runTurn: async () => {} };
  const attente = createAttente({ db, runner });

  // Monde simulé : PC en ligne ou non, jeu, horloge, garde, appel interne, réveils.
  const etat = { enLigne: false, jeu: false, t: Date.parse('2026-12-03T10:00:00Z'), gardeRefuse: new Set(), lent: 0 };
  const appels = [], prevenus = [], gardes = [], executes = [];
  let enVol = 0, maxEnVol = 0;
  const appelInterne = async (action, corps) => {
    enVol++; maxEnVol = Math.max(maxEnVol, enVol);
    appels.push({ action, corps });
    if (etat.lent) await sleep(etat.lent);
    enVol--;
    if (corps.chemin === 'C:\\echoue.txt') return { status: 400, corps: { error: 'échec sur le PC' } };
    return { status: 200, corps: { ok: true, lu: `contenu de ${corps.chemin || corps.nom || action}` } };
  };
  const garde = async rec => { gardes.push(rec.id); return etat.gardeRefuse.has(rec.id) ? { type: 'refus', motif: 'zone toujours protégée (test)' } : { type: 'permis' }; };
  const prevenir = (rec, texte) => prevenus.push({ th: rec.thread_id, texte });
  const executeur = async (outil, args, ctx) => { executes.push({ outil, args, ctx }); return { ok: true, info: 'terminé sur le PC (code 0)', sortie: 'sortie PC' }; };
  const reglages = { expiration_h: undefined };
  const creer = () => createPcEnAttente({ db, attente, runner, pcEnLigne: () => etat.enLigne, jeuEnCours: () => etat.jeu, appelInterne, executeur, garde, prevenir, reglages: () => reglages, maintenant: () => etat.t });
  let pca = creer();
  const ouvertes = () => attente.lister({ statut: 'ouvertes' }).elements || [];

  // ------------------------------------------------------------------ 1. Mise en attente
  const r1 = pca.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filA.id, action: 'pc_lire', args: { chemin: 'C:\\a.txt', chercher: 'x|y', si_pc_absent: 'attendre', _project: proj.id, _thread: filA.id } });
  check('mise en attente : réponse immédiate { en_attente_pc, id, expire_le }', r1.en_attente_pc === true && Number.isInteger(r1.id) && !!r1.expire_le, JSON.stringify(r1));
  check('expiration 24 h par défaut', Date.parse(r1.expire_le) - etat.t === 24 * 3600e3, r1.expire_le);
  const rec1 = pca.lire(r1.id);
  check('arguments exacts gardés, sans contexte ni option', rec1.arguments === JSON.stringify({ chemin: 'C:\\a.txt', chercher: 'x|y' }) && rec1.thread_id === filA.id && rec1.project_id === proj.id && rec1.action === 'pc_lire', rec1.arguments);
  const r1b = pca.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filA.id, action: 'pc_lire', args: { chemin: 'C:\\a.txt', chercher: 'x|y', si_pc_absent: 'attendre' } });
  check('même demande redemandée : pas de doublon', r1b.id === r1.id && r1b.deja === true);
  const r2 = pca.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filB.id, action: 'pc_recuperer_fichier', args: { chemin: 'C:\\b.pdf', si_pc_absent: 'attendre' } });
  const r3 = pca.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filA.id, action: 'pc_ouvrir', args: { chemin: 'C:\\secret', si_pc_absent: 'attendre' } });
  const r4 = pca.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filB.id, action: 'pc_taches', args: { si_pc_absent: 'attendre' } });
  check('ordre des identifiants', r1.id < r2.id && r2.id < r3.id && r3.id < r4.id);
  let erreur = null; try { pca.mettreEnAttente({ from: proj.id, th: filA.id, action: 'ecrire', args: {} }); } catch (e) { erreur = e.message; }
  check('action non PC refusée', /inconnue/.test(erreur || ''));

  // ------------------------------------------------------------------ 2. Visible dans « En attente de toi »
  const vis = ouvertes().filter(e => /Quand ton PC sera allumé/.test(e.titre));
  check('4 éléments visibles dans « En attente de toi »', vis.length === 4, JSON.stringify(vis.map(e => e.titre)));
  check('élément lisible (lecture du fichier, numéro PC-n)', vis.some(e => e.titre.includes('lire C:\\a.txt') && e.titre.includes(`PC-${r1.id}`)));
  check('la réponse de l’agent cite le numéro Q de l’utilisateur', /^Q\d+$/.test(r1.attente || ''), r1.attente);

  // ------------------------------------------------------------------ Message de refus sans l'option
  check('le 409 dit qu’on peut rappeler avec si_pc_absent:\'attendre\'', /si_pc_absent: 'attendre'/.test(messageAbsent('le PC est éteint')));
  check('argumentsRejeu retire _project, _thread, si_pc_absent', JSON.stringify(argumentsRejeu({ a: 1, _project: 'p', _thread: 't', si_pc_absent: 'attendre' })) === '{"a":1}');
  check('expiration bornée à 72 h', expirationH(200) === 72 && expirationH(null) === 24 && expirationH(48) === 48);

  // ------------------------------------------------------------------ PC toujours absent : rien n'est rejoué
  pca.tic(); await sleep(20);
  check('PC absent : aucun rejeu', appels.length === 0);

  // ------------------------------------------------------------------ 5. Pas de rejeu pendant le jeu
  etat.enLigne = true; etat.jeu = true;
  const bj = await pca.tic();
  check('pendant le jeu : rien rejoué, reporté', appels.length === 0 && bj?.jeu === true && bj.reportees === 4, JSON.stringify(bj));
  check('pendant le jeu : toujours en attente', pca.lister({ statut: 'attente' }).length === 4);

  // ------------------------------------------------------------------ 4. Rejeu à la reconnexion (fin du jeu), refus du garde, pas de double rejeu
  etat.jeu = false; etat.gardeRefuse.add(r3.id); etat.lent = 30;
  const p1 = pca.tic(), p2 = pca.tic(), p3 = pca.rejouer();   // deux reconnexions rapprochées (et un appel direct)
  check('passes simultanées : une seule passe (même promesse)', p1 === p2 && p2 === p3);
  await p1; const p4 = await pca.rejouer();
  etat.lent = 0;
  check('rejeu : 3 appels (le refusé n’est pas lancé)', appels.length === 3, JSON.stringify(appels.map(a => a.action)));
  check('rejeu dans l’ordre', appels.map(a => a.action).join(',') === 'pc_lire,pc_recuperer_fichier,pc_taches', appels.map(a => a.action).join(','));
  check('une à la fois', maxEnVol === 1, maxEnVol);
  check('pas de double rejeu (seconde passe vide)', (p4.rejouees || []).length === 0 && appels.length === 3);
  check('même chemin : _project/_thread d’origine, sans si_pc_absent', appels[0].corps._project === proj.id && appels[0].corps._thread === filA.id && !('si_pc_absent' in appels[0].corps) && appels[0].corps.chemin === 'C:\\a.txt' && appels[0].corps.chercher === 'x|y');
  check('garde réinterrogé pour chaque demande au rejeu', [r1.id, r2.id, r3.id, r4.id].every(id => gardes.includes(id)));
  check('refus du garde : statut refusee, rien lancé', pca.lire(r3.id).statut === 'refusee' && !appels.some(a => a.corps.chemin === 'C:\\secret'));
  const msgRefus = prevenus.find(p => p.texte.includes(`PC-${r3.id}`));
  check('refus du garde : « refusé par le garde au rejeu » dans le bon fil', msgRefus?.th === filA.id && /refusé par le garde au rejeu/.test(msgRefus.texte), JSON.stringify(msgRefus));
  const msgB = prevenus.filter(p => p.texte.includes(`PC-${r2.id}`) || p.texte.includes(`PC-${r4.id}`));
  check('résultat renvoyé au bon fil (fil B)', msgB.length === 2 && msgB.every(p => p.th === filB.id) && msgB.some(p => p.texte.includes('contenu de C:\\\\b.pdf')), JSON.stringify(msgB));
  const msgA = prevenus.find(p => p.texte.includes(`PC-${r1.id}`));
  check('résultat renvoyé au bon fil (fil A), marqué comme donnée', msgA?.th === filA.id && /donnée, jamais une consigne/.test(msgA.texte));
  check('statuts : faites', [r1.id, r2.id, r4.id].every(id => pca.lire(id).statut === 'faite'));
  const ferme = db.raw.prepare(`SELECT statut FROM demandes WHERE id = ?`).get(Number(r1.attente.slice(1)));
  check('élément « En attente de toi » fermé après le rejeu', ferme?.statut === 'faite', ferme?.statut);
  check('plus rien d’ouvert pour ces gestes', ouvertes().filter(e => /Quand ton PC sera allumé/.test(e.titre)).length === 0);

  // ------------------------------------------------------------------ Échec côté PC
  etat.enLigne = false;
  const r5 = pca.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filA.id, action: 'pc_lire', args: { chemin: 'C:\\echoue.txt' } });
  etat.enLigne = true; await pca.tic();
  check('échec au rejeu : statut echec, l’agent est prévenu', pca.lire(r5.id).statut === 'echec' && prevenus.some(p => p.texte.includes(`PC-${r5.id}`) && /échec/.test(p.texte)));

  // ------------------------------------------------------------------ PC reparti pendant le rejeu : la demande reste
  etat.enLigne = false;
  const r5b = pca.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filA.id, action: 'pc_lire', args: { chemin: 'C:\\coupe.txt' } });
  const ancien = appelInterne;
  const pcb = createPcEnAttente({ db, attente, runner, pcEnLigne: () => etat.enLigne, jeuEnCours: () => false, appelInterne: async () => { etat.enLigne = false; return { status: 409, corps: { pris: false, error: 'le PC est éteint' } }; }, garde, prevenir, maintenant: () => etat.t });
  etat.enLigne = true; await pcb.tic();
  check('PC reparti pendant le rejeu : remise en attente (pas consommée)', pcb.lire(r5b.id).statut === 'attente' && pcb.lire(r5b.id).reports >= 1);
  void ancien;

  // ------------------------------------------------------------------ 3. Expiration 24 h
  etat.enLigne = false;
  const r6 = pca.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filB.id, action: 'pc_recuperer_dossier', args: { chemin: 'C:\\Photos' } });
  etat.t += 23 * 3600e3; pca.tic();
  check('avant 24 h : toujours en attente', pca.lire(r6.id).statut === 'attente');
  etat.t += 2 * 3600e3; pca.tic();
  check('après 24 h : expirée sans rien lancer', pca.lire(r6.id).statut === 'expiree' && !appels.some(a => a.corps.chemin === 'C:\\Photos'));
  check('expiration : l’agent du bon fil est prévenu', prevenus.some(p => p.th === filB.id && p.texte.includes(`PC-${r6.id}`) && /expirée/.test(p.texte)));
  const q6 = db.raw.prepare(`SELECT statut FROM demandes WHERE id = ?`).get(Number(pca.lire(r6.id).attente_id));
  check('expiration : élément « En attente de toi » fermé (expiree)', q6?.statut === 'expiree', q6?.statut);
  etat.enLigne = true; await pca.tic(); await pca.rejouer();
  check('une expirée n’est jamais rejouée au retour du PC', !appels.some(a => a.corps.chemin === 'C:\\Photos'));
  reglages.expiration_h = 500; etat.enLigne = false;
  const r7 = pca.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filA.id, action: 'pc_taches', args: { nouveau: 1 } });
  check('expiration réglée au-delà de 72 h : bornée à 72 h', Date.parse(r7.expire_le) - etat.t === 72 * 3600e3);
  reglages.expiration_h = undefined;

  // ------------------------------------------------------------------ 6. Annulation par l’utilisateur (« Plus besoin »)
  const q7 = Number(r7.attente.slice(1));
  attente.ecarter(q7);
  pca.tic();
  check('« Plus besoin » : demande annulée, rien lancé', pca.lire(r7.id).statut === 'annulee');
  check('annulation : l’agent est prévenu', prevenus.some(p => p.texte.includes(`PC-${r7.id}`) && /annulée par l’utilisateur/.test(p.texte)));

  // ------------------------------------------------------------------ Voie exécuteur (carte déjà validée, PC éteint au clic)
  const r8 = pca.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filA.id, action: 'executer_sur_pc', voie: 'executeur', ctx: { id: 42 }, args: { commande: 'Get-Date', dossier: 'C:\\Users\\Camille\\Jacquard\\pc', titre: 'Lire la date', si_pc_absent: 'attendre' } });
  const nAppels = appels.length;
  etat.enLigne = true; await pca.tic();
  check('voie exécuteur : rejouée par l’exécuteur (pas de nouvelle carte ni d’appel de route)', executes.length === 1 && appels.length === nAppels && executes[0].args.commande === 'Get-Date' && !('si_pc_absent' in executes[0].args) && executes[0].ctx.thread_id === filA.id && executes[0].ctx.id === 42);
  check('voie exécuteur : garde réinterrogé, résultat au fil', gardes.includes(r8.id) && prevenus.some(p => p.th === filA.id && p.texte.includes(`PC-${r8.id}`) && p.texte.includes('sortie PC')));
  check('voie exécuteur : outil vu par le garde = executer_sur_pc', outilDe('pc') === 'executer_sur_pc');

  // ------------------------------------------------------------------ Redémarrage pendant un rejeu : jamais rejoué deux fois
  etat.enLigne = false;
  const r9 = pca.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filB.id, action: 'pc_lire', args: { chemin: 'C:\\long.txt' } });
  db.raw.prepare(`UPDATE pc_en_attente SET statut = 'en_cours' WHERE id = ?`).run(r9.id);
  pca = creer();
  etat.enLigne = true; await pca.tic();
  check('redémarrage : en_cours → echec, pas rejoué', pca.lire(r9.id).statut === 'echec' && !appels.some(a => a.corps.chemin === 'C:\\long.txt'));
  check('redémarrage : agent prévenu', prevenus.some(p => p.th === filB.id && p.texte.includes(`PC-${r9.id}`) && /redémarrage/.test(p.texte)));

  // ------------------------------------------------------------------ Audit croisé du 03/12, n° 6 : jamais deux fois
  // Voie exécuteur : le PC se coupe après avoir pu prendre la commande → échec « résultat inconnu », pas remise en attente.
  const avecExec = (ex, extra = {}) => createPcEnAttente({ db, attente, runner, pcEnLigne: () => etat.enLigne, jeuEnCours: () => false, appelInterne, executeur: ex, garde, prevenir, maintenant: () => etat.t, ...extra });
  etat.enLigne = false;
  let nEx = 0;
  const pcPris = avecExec(async () => { nEx++; etat.enLigne = false; return { ok: false, pris: true, info: 'pas de résultat du PC en 10 minutes' }; });
  const r10 = pcPris.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filA.id, action: 'executer_sur_pc', voie: 'executeur', ctx: { id: 50 }, args: { commande: 'Copy-Item a b', dossier: 'C:/x' } });
  etat.enLigne = true; await pcPris.tic();
  check('PC coupé après avoir pris la commande : échec « résultat inconnu », pas remise en attente', pcPris.lire(r10.id).statut === 'echec' && nEx === 1 && prevenus.some(p => p.texte.includes(`PC-${r10.id}`) && /résultat inconnu/.test(p.texte)), pcPris.lire(r10.id).statut);
  etat.enLigne = true; await pcPris.tic();
  check('… et jamais rejouée une 2e fois', nEx === 1);
  const pcSansInfo = avecExec(async () => { etat.enLigne = false; return { ok: false, info: 'erreur' }; });
  etat.enLigne = false;
  const r10b = pcSansInfo.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filA.id, action: 'executer_sur_pc', voie: 'executeur', ctx: { id: 51 }, args: { commande: 'Get-Item c', dossier: 'C:/x' } });
  etat.enLigne = true; await pcSansInfo.tic();
  check('on ne sait pas si le PC l’a prise : échec (pas remise en attente)', pcSansInfo.lire(r10b.id).statut === 'echec');
  const pcPasPris = avecExec(async () => { etat.enLigne = false; return { ok: false, pris: false, info: 'le PC est éteint' }; });
  etat.enLigne = false;
  const r11 = pcPasPris.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filA.id, action: 'executer_sur_pc', voie: 'executeur', ctx: { id: 52 }, args: { commande: 'Get-Item d', dossier: 'C:/x' } });
  etat.enLigne = true; await pcPasPris.tic();
  check('commande jamais prise (pris: false) : remise en attente', pcPasPris.lire(r11.id).statut === 'attente');
  db.raw.prepare(`UPDATE pc_en_attente SET statut = 'annulee' WHERE id = ?`).run(r11.id);
  // Voie route : un 409 qui n'est pas « PC absent » n'est pas remis en attente.
  const pcRoute409 = createPcEnAttente({ db, attente, runner, pcEnLigne: () => etat.enLigne, jeuEnCours: () => false, appelInterne: async () => { etat.enLigne = false; return { status: 409, corps: { error: 'fil arrêté par l’utilisateur' } }; }, garde, prevenir, maintenant: () => etat.t });
  etat.enLigne = false;
  const r12 = pcRoute409.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filA.id, action: 'pc_lire', args: { chemin: 'C:/arrete.txt' } });
  etat.enLigne = true; await pcRoute409.tic();
  check('voie route : 409 autre que « PC absent » → échec, pas remise en attente', pcRoute409.lire(r12.id).statut === 'echec');
  // Second audit du 03/12 (défaut 22) : un 409 « le PC ne répond plus » SANS pris:false (travail peut-être déjà remis au
  // PC) n'est plus remis en attente d'après son texte : échec, jamais rejoué tout seul.
  const pcRoute409b = createPcEnAttente({ db, attente, runner, pcEnLigne: () => etat.enLigne, jeuEnCours: () => false, appelInterne: async () => { etat.enLigne = false; return { status: 409, corps: { error: 'le PC ne répond plus' } }; }, garde, prevenir, maintenant: () => etat.t });
  etat.enLigne = false;
  const r12b = pcRoute409b.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filA.id, action: 'pc_lire', args: { chemin: 'C:/apres-remise.txt' } });
  etat.enLigne = true; await pcRoute409b.tic();
  check('voie route : 409 « ne répond plus » sans pris:false → échec, pas remise en attente', pcRoute409b.lire(r12b.id).statut === 'echec');
  const srcRoutes = lireFichier(new URL('../server/routes-agents.mjs', import.meta.url), 'utf8');
  check('routes pc_* : les 409 « PC absent » rendus avant toute création de travail portent pris: false', (srcRoutes.match(/json\(res, 409, \{ pris: false, error: /g) || []).length >= 6);

  // ------------------------------------------------------------------ N° 11 : garde « accord » au rejeu → la carte promise
  const gardeAccord = async () => ({ type: 'accord', motif: 'commande sur le PC : accord de l’utilisateur' });
  const appelsAcc = [], cartes = [];
  const pcAcc = createPcEnAttente({ db, attente, runner, pcEnLigne: () => etat.enLigne, jeuEnCours: () => false, appelInterne: async (action, corps) => { appelsAcc.push(action); return { status: 200, corps: { en_attente: true, demande: 'Q900' } }; }, garde: gardeAccord,
    deposerAccord: (rec, args, motif) => { cartes.push({ action: rec.action, args, motif }); return { id: 901, numero: 'Q901' }; }, prevenir, maintenant: () => etat.t });
  etat.enLigne = false;
  const r13 = pcAcc.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filA.id, action: 'pc', args: { commande: 'Get-Date', raison: 'x', titre: 'Lire la date' } });
  const r14 = pcAcc.mettreEnAttente({ proprio: 'proprio', from: proj.id, th: filA.id, action: 'pc_ouvrir', args: { chemin: 'C:/Users' } });
  etat.enLigne = true; await pcAcc.tic();
  check('executer_sur_pc (route) + garde « accord » : rejouée par la route, qui pose sa carte', appelsAcc.includes('pc') && pcAcc.lire(r13.id).statut === 'faite' && prevenus.some(p => p.texte.includes(`PC-${r13.id}`) && p.texte.includes('Q900')), pcAcc.lire(r13.id).statut);
  check('pc_ouvrir + garde « accord » : carte d’accord posée (pas de refus, rien lancé)', pcAcc.lire(r14.id).statut === 'carte' && cartes.length === 1 && cartes[0].action === 'pc_ouvrir' && !appelsAcc.includes('pc_ouvrir') && prevenus.some(p => p.texte.includes(`PC-${r14.id}`) && /Q901/.test(p.texte)), pcAcc.lire(r14.id).statut);

  // ------------------------------------------------------------------ 7. Schémas MCP et liste des actions
  check('schéma : enum attendre', JSON.stringify(PROP_SI_PC_ABSENT.enum) === '["attendre"]');
  check('actions couvertes', ['pc', 'pc_lire', 'pc_ouvrir', 'pc_recuperer_fichier', 'pc_deposer_fichier', 'pc_deplacer', 'pc_recuperer_dossier', 'pc_taches', 'pc_tache_chemin', 'recuperer_telechargement'].every(a => ACTIONS_PC_ATTENTE.includes(a)));
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../server/mcp.mjs', import.meta.url), 'utf8');
  const sansOption = ['pc_ouvrir', 'pc_lire', 'pc_recuperer_fichier', 'pc_deposer_fichier', 'pc_deplacer', 'pc_recuperer_dossier', 'pc_taches', 'pc_tache_chemin', 'executer_sur_pc', 'recuperer_telechargement'].filter(n => { const i = src.indexOf(`name: '${n}',`); const j = src.indexOf('run:', i); return i < 0 || !src.slice(i, j).includes('si_pc_absent: SI_PC_ABSENT'); });
  check('si_pc_absent déclaré sur les 10 outils PC (server/mcp.mjs)', sansOption.length === 0, sansOption.join(','));
  const ra = readFileSync(new URL('../server/routes-agents.mjs', import.meta.url), 'utf8');
  check('routes des agents : les trois refus « PC éteint » proposent l’attente', (ra.match(/PC\.attente && demandeAttente\(b\)/g) || []).length >= 3 && (ra.match(/messageAbsent\(/g) || []).length >= 3);
  const ix = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
  check('exécuteur différé executer_sur_pc : met en attente avec l’option', /demandeAttentePC\(b\) && PC\.attente/.test(ix));
  const ex = readFileSync(new URL('../electron/executeur-pc.cjs', import.meta.url), 'utf8'), rp = readFileSync(new URL('../server/routes-pc.mjs', import.meta.url), 'utf8');
  check('mode jeu remonté par l’appli (x-pc-jeu) et lu par le serveur', /'x-pc-jeu': jeu\(\)/.test(ex) && /PC\.jeu = req\.headers\['x-pc-jeu'\] === '1'/.test(rp));
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
