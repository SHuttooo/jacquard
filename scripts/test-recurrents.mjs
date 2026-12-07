// Tâches récurrentes créées par un agent (point B, 03/12, server/recurrents.mjs, server/mcp-recurrents.mjs). Base jetable,
// aucun modèle, aucun réseau :
//   1. parseur du « quand » (3 formes + variantes) et refus (< 1 h, heure invalide, inconnu) ;
//   2. prochaine échéance (heure de Paris) : même jour, passage de jour, lundi, semaine suivante, toutes les N h, changement d'heure ;
//   3. programmer : fil dédié avec droits ≤ créateur, plafond 20 par projet, doublon, persistance en base ;
//   4. suppression : l’utilisateur (son compte), agent (son projet seulement), désactivation ;
//   5. vérificateur : une échéance lance UN tour (fonction lancer injectée), auteur « jacquard », pas de rattrapage en rafale ;
//   6. refus d'envoi / d'extérieur dans un fil de tâche récurrente et ses sous-fils ; pas de récurrente depuis une récurrente ;
//   7. outils cachés tant que le garde ne les connaît pas.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { initRecurrents, lireRegle, prochaineEcheance, programmerRecurrent, preparerFilRecurrent, listerRecurrents, supprimerRecurrent, routeRecurrentsAgent,
  routeRecurrentsUtilisateur, verifierRecurrents, lancerTourRecurrent, refusFilRecurrent, estFilRecurrent, marquerSousFilRecurrent, MAX_PAR_PROJET, ACTIONS_REFUSEES_RECURRENT } from '../server/recurrents.mjs';
import { outilsRecurrents, NOMS_OUTILS_RECURRENTS } from '../server/mcp-recurrents.mjs';
import { ACTIONS as ACTIONS_SERVICES } from '../server/services-nas.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-recurrents-'));
const T = s => Date.parse(s);

try {
  // ------------------------------------------------------------------ 1. Parseur
  const r1 = lireRegle('tous les jours 08:00');
  check('parseur : tous les jours 08:00', r1.regle?.type === 'jour' && r1.regle.h === 8 && r1.regle.m === 0 && r1.texte === 'tous les jours 08:00', JSON.stringify(r1));
  check('parseur : « Tous les jours à 8h30 »', lireRegle('Tous les jours à 8h30').texte === 'tous les jours 08:30');
  const r2 = lireRegle('chaque lundi 09:30');
  check('parseur : chaque lundi 09:30', r2.regle?.type === 'semaine' && r2.regle.jour === 1 && r2.regle.h === 9 && r2.regle.m === 30, JSON.stringify(r2));
  check('parseur : « tous les vendredis 18h »', lireRegle('tous les vendredis 18h').texte === 'chaque vendredi 18:00', JSON.stringify(lireRegle('tous les vendredis 18h')));
  const r3 = lireRegle('toutes les 6 heures');
  check('parseur : toutes les 6 heures', r3.regle?.type === 'heures' && r3.regle.n === 6, JSON.stringify(r3));
  check('parseur : « toutes les heures » = 1 h', lireRegle('toutes les heures').regle?.n === 1);
  check('refus : toutes les 0 heures', /minimum/.test(lireRegle('toutes les 0 heures').error || ''));
  check('refus : toutes les 30 minutes', /minimum/.test(lireRegle('toutes les 30 minutes').error || ''));
  check('refus : heure 25:00', !!lireRegle('tous les jours 25:00').error);
  check('refus : jour inconnu / texte libre', !!lireRegle('chaque blurp 09:00').error && !!lireRegle('demain matin').error && !!lireRegle('').error);
  check('refus : heures non entières', !!lireRegle('toutes les 1,5 heures').error);

  // ------------------------------------------------------------------ 2. Prochaine échéance (Paris, UTC+1 en décembre)
  const jour8 = r1.regle;
  check('échéance : plus tard le même jour', prochaineEcheance(jour8, T('2026-12-03T05:00:00Z')).toISOString() === '2026-12-03T07:00:00.000Z');
  check('échéance : passage au lendemain', prochaineEcheance(jour8, T('2026-12-03T09:00:00Z')).toISOString() === '2026-12-04T07:00:00.000Z');
  check('échéance : pile à l’heure → le lendemain (strictement après)', prochaineEcheance(jour8, T('2026-12-03T07:00:00Z')).toISOString() === '2026-12-04T07:00:00.000Z');
  check('échéance : 23:30 Paris, passage de jour (et de date UTC)', prochaineEcheance(lireRegle('tous les jours 23:30').regle, T('2026-12-03T22:40:00Z')).toISOString() === '2026-12-04T22:30:00.000Z');
  // 2026-12-03 est un jeudi.
  check('échéance : chaque lundi 09:30 depuis un jeudi', prochaineEcheance(r2.regle, T('2026-12-03T10:00:00Z')).toISOString() === '2026-12-07T08:30:00.000Z');
  check('échéance : lundi 10:00 passé → lundi suivant', prochaineEcheance(r2.regle, T('2026-12-07T09:00:00Z')).toISOString() === '2026-12-14T08:30:00.000Z');
  check('échéance : lundi 08:00 → le jour même 09:30', prochaineEcheance(r2.regle, T('2026-12-07T07:00:00Z')).toISOString() === '2026-12-07T08:30:00.000Z');
  check('échéance : toutes les 6 heures', prochaineEcheance(r3.regle, T('2026-12-03T10:00:00Z')).toISOString() === '2026-12-03T16:00:00.000Z');
  check('échéance : changement d’heure (29/03, 08:00 = 06:00 UTC)', prochaineEcheance(jour8, T('2026-03-28T12:00:00Z')).toISOString() === '2026-03-29T06:00:00.000Z');

  // ------------------------------------------------------------------ 3. Programmer
  const chemin = join(dir, 'r.db');
  let db = openDb(chemin);
  initRecurrents(db);
  { const cols = db.raw.prepare(`PRAGMA table_info(threads)`).all().map(c => c.name);
    for (const [c, d] of [['parent_thread_id', 'TEXT'], ['outils_delegues', 'TEXT'], ['choix_modele', 'TEXT']]) if (!cols.includes(c)) db.raw.exec(`ALTER TABLE threads ADD COLUMN ${c} ${d}`); }
  const p1 = db.createProject({ name: 'Projet un', parent_id: 'jacquard', niveau: 'execution' });
  const p2 = db.createProject({ name: 'Projet deux', parent_id: 'jacquard', niveau: 'edition' });
  const createur = db.createThread({ project_id: p1.id, title: 'Créateur', niveau: 'edition', incognito: 1 });
  db.updateThread(createur.id, { permissions: 'plan' });
  const envFixes = [];
  const environnements = { choisirPourFil: ({ parentFil }) => ({ env: parentFil.id === createur.id ? 'ferme' : 'standard' }), fixerFil: (id, env) => envFixes.push({ id, env }) };
  const rolesBib = { roleDe: id => id === createur.id ? 'chercheur' : null, attribuer: (id, role) => envFixes.push({ id, role }) };
  const niveauDe = t => t.niveau || db.getProject(t.project_id)?.niveau || 'lecture';
  const prep = o => preparerFilRecurrent({ db, ...o, niveauDe, environnements, rolesBib });
  const now0 = T('2026-12-03T09:00:00Z');
  const a = programmerRecurrent({ db, b: { quand: 'tous les jours 08:00', consigne: 'Résumer les nouveautés du projet', titre: 'Résumé du matin' }, from: p1.id, th: createur.id, preparerFil: prep, now: now0 });
  check('programmer : accepté', a.status === 200 && a.corps.ok && a.corps.id, JSON.stringify(a));
  const ft = db.getThread(a.corps.fil);
  check('fil dédié : même projet, autre fil', ft && ft.project_id === p1.id && ft.id !== createur.id);
  check('fil dédié : niveau hérité (édition < exécution du projet)', ft.niveau === 'edition', ft.niveau);
  check('fil dédié : incognito et mode plan recopiés', ft.incognito === 1 && ft.permissions === 'plan', `${ft.incognito} ${ft.permissions}`);
  check('fil dédié : environnement et rôle du créateur', envFixes.some(e => e.id === ft.id && e.env === 'ferme') && envFixes.some(e => e.id === ft.id && e.role === 'chercheur'));
  const ligneA = listerRecurrents(db, { projet: p1.id })[0];
  check('base : projet, fil créateur, rôle et mode du créateur, consigne, règle, prochaine, active, cree_le',
    ligneA.projet === p1.id && ligneA.fil_createur === createur.id && /chercheur/.test(ligneA.role_createur) && ligneA.mode_createur?.niveau === 'edition' && ligneA.mode_createur?.permissions === 'plan'
    && ligneA.consigne && ligneA.prochaine === '2026-12-04T07:00:00.000Z' && ligneA.active && ligneA.cree_le, JSON.stringify(ligneA));
  check('fil dédié marqué récurrent', estFilRecurrent(db, ft.id) && !estFilRecurrent(db, createur.id));
  const dbl = programmerRecurrent({ db, b: { quand: 'Tous les jours à 8h', consigne: 'Résumer les nouveautés du projet' }, from: p1.id, th: createur.id, preparerFil: prep, now: now0 });
  check('doublon (même consigne, même rythme) : rien de créé', dbl.corps.deja && listerRecurrents(db, { projet: p1.id }).length === 1);
  const court = programmerRecurrent({ db, b: { quand: 'toutes les 30 minutes', consigne: 'x' }, from: p1.id, th: createur.id, preparerFil: prep, now: now0 });
  check('minimum 1 h : refusé (400)', court.status === 400 && /minimum/.test(court.corps.error));
  check('sans consigne : refusé', programmerRecurrent({ db, b: { quand: 'toutes les 2 heures' }, from: p1.id, th: createur.id, preparerFil: prep, now: now0 }).status === 400);
  check('sans fil : refusé', programmerRecurrent({ db, b: { quand: 'toutes les 2 heures', consigne: 'x' }, from: p1.id, th: null, preparerFil: prep, now: now0 }).status === 400);
  for (let i = 2; i <= MAX_PAR_PROJET; i++) programmerRecurrent({ db, b: { quand: `toutes les ${i} heures`, consigne: `Tâche ${i}` }, from: p1.id, th: createur.id, preparerFil: prep, now: now0 });
  check(`plafond : ${MAX_PAR_PROJET} dans le projet`, listerRecurrents(db, { projet: p1.id }).length === MAX_PAR_PROJET);
  const trop = programmerRecurrent({ db, b: { quand: 'toutes les 99 heures', consigne: 'Une de trop' }, from: p1.id, th: createur.id, preparerFil: prep, now: now0 });
  check(`plafond : la ${MAX_PAR_PROJET + 1}e est refusée (409)`, trop.status === 409, JSON.stringify(trop));
  // Autre projet : son propre compteur.
  const c2 = db.createThread({ project_id: p2.id, title: 'Créateur 2' });
  const b2 = routeRecurrentsAgent('programmer_recurrent', { quand: 'chaque lundi 09:30', consigne: 'Bilan de la semaine' }, { db, from: p2.id, th: c2.id, proprio: 'proprio', runner: { niveauDe }, environnements, rolesBib });
  check('route agent : programmer dans un autre projet', b2[0] === 200 && b2[1].ok, JSON.stringify(b2));
  check('route agent : lister = son projet seulement', routeRecurrentsAgent('lister_recurrents', {}, { db, from: p2.id }).at(1).taches.length === 1);

  // Persistance : la base rouverte garde tout.
  db.raw.close();
  db = openDb(chemin); initRecurrents(db);
  check('persistance : tâches relues après réouverture', listerRecurrents(db, { owner: 'proprio' }).length === MAX_PAR_PROJET + 1);

  // ------------------------------------------------------------------ 4. Suppression / désactivation
  const idP2 = b2[1].id, idA = a.corps.id;
  const refus = routeRecurrentsAgent('supprimer_recurrent', { id: idA }, { db, from: p2.id });
  check('agent : supprimer une tâche d’un autre projet → refusé (403)', refus[0] === 403 && listerRecurrents(db, { projet: p1.id }).some(r => r.id === idA));
  const okAg = routeRecurrentsAgent('supprimer_recurrent', { id: idP2 }, { db, from: p2.id });
  check('agent : supprimer une tâche de son projet', okAg[0] === 200 && !listerRecurrents(db, { projet: p2.id }).length);
  check('L’utilisateur : GET /api/recurrents (son compte)', routeRecurrentsUtilisateur({ db, p: '/api/recurrents', method: 'GET', owner: 'proprio' })[1].length === MAX_PAR_PROJET);
  check('autre compte : rien vu, rien supprimé', !routeRecurrentsUtilisateur({ db, p: '/api/recurrents', method: 'GET', owner: 'autre' })[1].length
    && routeRecurrentsUtilisateur({ db, p: `/api/recurrents/${idA}`, method: 'DELETE', owner: 'autre' })[0] === 404);
  const des = routeRecurrentsUtilisateur({ db, p: `/api/recurrents/${idA}`, method: 'PUT', b: { active: false }, owner: 'proprio' });
  check('L’utilisateur : désactiver', des[0] === 200 && des[1].active === false);
  const dernier = listerRecurrents(db, { projet: p1.id }).at(-1);
  const sup = routeRecurrentsUtilisateur({ db, p: `/api/recurrents/${dernier.id}`, method: 'DELETE', owner: 'proprio' });
  check('L’utilisateur : DELETE /api/recurrents/:id', sup[0] === 200 && !listerRecurrents(db, { projet: p1.id }).some(r => r.id === dernier.id));
  check('route l’utilisateur : autre chemin → null', routeRecurrentsUtilisateur({ db, p: '/api/rappels', method: 'GET', owner: 'proprio' }) === null);

  // ------------------------------------------------------------------ 5. Vérificateur : une échéance = un tour
  routeRecurrentsUtilisateur({ db, p: `/api/recurrents/${idA}`, method: 'PUT', b: { active: true }, owner: 'proprio' });
  db.raw.prepare(`UPDATE recurrents SET active = 0 WHERE id <> ?`).run(idA);
  db.raw.prepare(`UPDATE recurrents SET prochaine = ? WHERE id = ?`).run('2026-12-04T07:00:00.000Z', idA);
  const lances = [];
  const avant = verifierRecurrents({ db, lancer: r => { lances.push(r.id); return { lance: true }; }, now: T('2026-12-04T06:59:00Z') });
  check('vérificateur : rien avant l’échéance', !avant.length && !lances.length);
  // Jacquard arrêté 3 jours : une seule exécution, puis prochaine depuis maintenant.
  const tick = verifierRecurrents({ db, lancer: r => { lances.push(r.id); return { lance: true }; }, now: T('2026-12-07T12:00:00Z') });
  check('vérificateur : échéance due → lancer appelé une fois', lances.length === 1 && lances[0] === idA && tick.length === 1);
  const apres = listerRecurrents(db, { projet: p1.id }).find(r => r.id === idA);
  check('vérificateur : pas de rattrapage en rafale, prochaine = demain 08:00', apres.prochaine === '2026-12-08T07:00:00.000Z' && apres.derniere_execution === '2026-12-07T12:00:00.000Z' && apres.dernier_resultat === 'lancé', JSON.stringify(apres));
  verifierRecurrents({ db, lancer: r => { lances.push(r.id); return { lance: true }; }, now: T('2026-12-07T12:00:30Z') });
  check('vérificateur : pas deux fois la même échéance', lances.length === 1);
  // Tour réel par lancerTourRecurrent (runner simulé) : fil dédié, auteur « jacquard », consigne et rappel des interdits.
  const tours = [];
  const runner = { running: new Set(), logActivity: () => {}, runTurn: x => { tours.push(x); return Promise.resolve({ message: { content: 'Résumé fait : 3 nouveautés.' } }); } };
  db.raw.prepare(`UPDATE recurrents SET prochaine = ? WHERE id = ?`).run('2026-12-08T07:00:00.000Z', idA);
  verifierRecurrents({ db, lancer: r => lancerTourRecurrent({ db, runner, r }), now: T('2026-12-08T07:00:10Z') });
  check('tour : lancé dans le fil dédié, au nom de « jacquard »', tours.length === 1 && tours[0].thread.id === ft.id && tours[0].author === 'jacquard' && /Résumer les nouveautés/.test(tours[0].text) && /aucun envoi/.test(tours[0].text), JSON.stringify(tours[0]?.author));
  await new Promise(r => setTimeout(r, 20));
  check('tour : résultat noté', /^fait : Résumé fait/.test(listerRecurrents(db, { projet: p1.id }).find(r => r.id === idA).dernier_resultat));
  runner.running.add(ft.id);
  db.raw.prepare(`UPDATE recurrents SET prochaine = ? WHERE id = ?`).run('2026-12-09T07:00:00.000Z', idA);
  verifierRecurrents({ db, lancer: r => lancerTourRecurrent({ db, runner, r }), now: T('2026-12-09T07:00:10Z') });
  check('tour : sauté si le précédent travaille encore', tours.length === 1 && /sauté/.test(listerRecurrents(db, { projet: p1.id }).find(r => r.id === idA).dernier_resultat));
  runner.running.clear();
  check('tâche désactivée : jamais lancée', (() => { const n = tours.length; db.raw.prepare(`UPDATE recurrents SET prochaine = ?, active = 0 WHERE id = ?`).run('2026-12-10T07:00:00.000Z', idA); verifierRecurrents({ db, lancer: r => lancerTourRecurrent({ db, runner, r }), now: T('2026-12-10T08:00:00Z') }); return tours.length === n; })());

  // ------------------------------------------------------------------ 6. Refus d'envoi dans un fil de tâche récurrente
  const env1 = refusFilRecurrent({ db, th: ft.id, action: 'proposer_envoi', b: {} });
  check('refus : proposer_envoi dans un fil récurrent (403, sans carte)', env1?.code === 403 && /aucun envoi/.test(env1.corps.error));
  check('refus : même action dans un fil normal → laissée', refusFilRecurrent({ db, th: createur.id, action: 'proposer_envoi' }) === null);
  for (const act of ['proposer_evenement', 'proposer_google', 'brouillon_mail', 'cloud', 'navigateur_agir', 'creer_tache', 'ouvrir_fil', 'programmer_recurrent']) check(`refus : ${act}`, refusFilRecurrent({ db, th: ft.id, action: act })?.code === 403);
  check('liste des refus complète', ACTIONS_REFUSEES_RECURRENT.includes('proposer_envoi') && ACTIONS_REFUSEES_RECURRENT.includes('lancer_workflow'));
  const enfant = db.createThread({ project_id: p1.id, title: 'Sous-fil' });
  db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(ft.id, enfant.id);
  check('refus : sous-fil lancé depuis le fil récurrent (lancer_fil) aussi', refusFilRecurrent({ db, th: enfant.id, action: 'proposer_envoi' })?.code === 403);
  // Audit croisé du 03/12, n° 5 : écrire à un autre fil ou projet, gestes PC, téléchargement, lecture de page, navigation,
  // Docker du NAS, déploiement, livraison, réveils : refusés aussi (noms des actions de route).
  for (const act of ['ecrire_fil', 'ecrire', 'pc', 'pc_ouvrir', 'pc_lire', 'pc_deposer_fichier', 'pc_deplacer', 'pc_tache_chemin', 'pc_recuperer_dossier', 'telecharger', 'recuperer_telechargement', 'lire_page', 'navigateur_aller', 'docker_nas', 'deployer_next', 'livrer_chantier', 'rappel'])
    check(`refus (audit) : ${act}`, refusFilRecurrent({ db, th: ft.id, action: act })?.code === 403);
  // N° 13 : sous-fils marqués à leur création (au-delà de 15 niveaux), et doute = récurrent.
  let parent = ft.id, profond = null;
  for (let i = 0; i < 20; i++) { const f = db.createThread({ project_id: p1.id, title: `Niveau ${i}` }); db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(parent, f.id); marquerSousFilRecurrent(db, parent, f.id); parent = profond = f.id; }
  check('sous-fil à 20 niveaux du fil récurrent : marqué, refusé', estFilRecurrent(db, profond) && !!db.raw.prepare(`SELECT 1 FROM fils_recurrents WHERE thread_id = ?`).get(profond) && refusFilRecurrent({ db, th: profond, action: 'proposer_envoi' })?.code === 403);
  check('sous-fil d’un fil normal : pas marqué', (() => { const f = db.createThread({ project_id: p1.id, title: 'normal' }); return !marquerSousFilRecurrent(db, createur.id, f.id) && !estFilRecurrent(db, f.id); })());
  check('erreur de lecture : traité comme récurrent (refus)', estFilRecurrent({ raw: { prepare() { throw new Error('base indisponible'); } }, getThread: () => null }, 'x') === true);
  // N° 14 : le mode du créateur est recopié tel quel (pas « auto » d'office).
  const crDem = db.createThread({ project_id: p1.id, title: 'Créateur prudent' });
  db.updateThread(crDem.id, { permissions: 'demander' });
  const fDem = prep({ createur: db.getThread(crDem.id), projet: db.getProject(p1.id), titre: 'prudent' });
  check('fil dédié : mode « demander » du créateur recopié', db.getThread(fDem.fil).permissions === 'demander' && fDem.mode.permissions === 'demander', db.getThread(fDem.fil).permissions);
  const permExt = refusFilRecurrent({ db, th: ft.id, action: 'permission', exterieur: () => true });
  check('refus : demande d’accord vers l’extérieur (patron) → deny sans carte', permExt?.code === 200 && permExt.corps.behavior === 'deny');
  check('demande d’accord non extérieure → suit son cours', refusFilRecurrent({ db, th: ft.id, action: 'permission', exterieur: () => false }) === null);
  const svcEcr = Object.entries(ACTIONS_SERVICES).find(([, v]) => Object.keys(v.ecriture).length);
  if (svcEcr) check(`refus : écriture ${svcEcr[0]} (services_nas)`, refusFilRecurrent({ db, th: ft.id, action: 'services_nas', b: { service: svcEcr[0], action: Object.keys(svcEcr[1].ecriture)[0] } })?.code === 403);
  check('lecture services_nas, lire_fil, lister_recurrents : laissées', ['lire_fil', 'lister_recurrents'].every(x => refusFilRecurrent({ db, th: ft.id, action: x }) === null)
    && refusFilRecurrent({ db, th: ft.id, action: 'services_nas', b: { service: 'immich', action: 'chercher' } }) === null);
  const rec2 = programmerRecurrent({ db, b: { quand: 'toutes les 2 heures', consigne: 'boucle' }, from: p1.id, th: ft.id, preparerFil: prep, now: now0 });
  check('pas de récurrente depuis un fil récurrent', rec2.status === 403);
  // Le fil reste marqué après suppression de la tâche (un tour en cours ne retrouve pas le droit d'envoyer).
  supprimerRecurrent(db, idA, { owner: 'proprio' });
  check('tâche supprimée : son fil reste sans envoi', refusFilRecurrent({ db, th: ft.id, action: 'proposer_envoi' })?.code === 403);

  // ------------------------------------------------------------------ 7. Outils cachés si le garde ne les connaît pas
  const call = () => {};
  check('outils cachés : garde qui ne les connaît pas', outilsRecurrents(call, { source: "const OUTILS_JACQUARD = new Set(('lancer_fil programmer_rappel').split(' '));" }).length === 0);
  const vus = outilsRecurrents(call, { source: `const OUTILS_JACQUARD = new Set(('lancer_fil ${NOMS_OUTILS_RECURRENTS.join(' ')}').split(' '));` });
  check('outils montrés : garde qui les connaît (3)', vus.length === 3 && vus.map(t => t.name).join(',') === NOMS_OUTILS_RECURRENTS.join(','));
  check('schéma : quand et consigne requis', JSON.stringify(vus[0].inputSchema.required) === '["quand","consigne"]');
  db.raw.close();
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
