// « T'attend » allégé (06/12/2026) : n'y montrer que ce qui exige vraiment un geste de l’utilisateur.
//   1. tâches de fond : quota / reprise programmée → « En cours » ; échecs hors quota → une ligne groupée (comptée une fois) ;
//   2. reprise programmée lue dans l'activité (« reprise vers HH:MM », heure de Paris) → reprise_le, « reprend à HHhMM » ;
//   3. tâches quotidiennes datées remplacées par une instance plus récente réussie → annule, « remplacée par #n » ;
//   4. « Peut attendre » : non urgent ouvert depuis plus de 24 h → repli, hors compteur ;
//   5. résumé d'une ligne en tête.
// Pur + base SQLite jetable (pas de serveur, pas de modèle).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { trierTachesFond, estQuotaTache, texteReprise, titreQuotidien, remplacantQuotidien, peutAttendre, resumeAttente, texteTachesFond, titreCourt } from '../web/attente-tri.js';
import { boiteDemandes, raisonsImportante } from '../web/demandes-boite.js';
import { openDb } from '../server/db.mjs';
import { createAttente } from '../server/attente.mjs';

let ok = 0, ko = 0;
const t = (nom, v, info = '') => { if (v) { ok++; console.log('  ok  ', nom); } else { ko++; console.log('  ÉCHEC', nom, info); } };
const J = x => JSON.stringify(x);
const H = 3600e3, NOW = Date.parse('2026-12-06T18:00:00Z');
const il = ms => new Date(NOW - ms).toISOString();

console.log('1. Tâches de fond : regroupement');
{
  const l = [
    { id: 69, etat: 'bloque', titre: 'Suggestion', verdict: "You've hit your weekly limit · resets Dec 8" },
    { id: 70, etat: 'bloque', titre: 'Vérif', verdict: 'le vérificateur n’a pas pu conclure ; aucun vérificateur disponible (quota)' },
    { id: 71, etat: 'bloque', titre: 'Contexte projet', verdict: 'tests rouges : 3 échecs', essais: 3, max_essais: 3 },
    { id: 72, etat: 'alerte', titre: 'Audit', verdict: 'quota mais règle enfreinte' },
    { id: 73, etat: 'a_faire', titre: 'Reprise', reprise_le: new Date(NOW + 2 * H).toISOString() },
    { id: 74, etat: 'fait', titre: 'Finie' },
    { id: 75, etat: 'bloque', titre: 'Rate', verdict: 'HTTP 429 Too Many Requests' },
  ];
  const r = trierTachesFond(l);
  t('quota (limite hebdo, aucun vérificateur, 429) → reprise', J(r.reprise.map(x => x.id).sort()) === J([69, 70, 73, 75]), J(r.reprise.map(x => x.id)));
  t('échec hors quota + règle enfreinte → à toi', J(r.aToi.map(x => x.id)) === J([71, 72]), J(r.aToi.map(x => x.id)));
  t('une tâche finie n’est nulle part', ![...r.reprise, ...r.aToi].some(x => x.id === 74));
  t('règle enfreinte jamais en reprise (même avec « quota »)', !r.reprise.some(x => x.id === 72));
  t('drapeau quota du serveur respecté', estQuotaTache({ quota: true, verdict: 'x' }) && !estQuotaTache({ verdict: 'assertion échouée' }));
  t('libellé groupé (pluriel)', texteTachesFond(3) === '3 tâches de fond n’y arrivent pas' && texteTachesFond(1) === '1 tâche de fond n’y arrive pas');
  t('liste vide', J(trierTachesFond([])) === J({ reprise: [], aToi: [] }) && J(trierTachesFond()) === J({ reprise: [], aToi: [] }));
}

console.log('2. Délais de reprise');
{
  const dans = ms => ({ reprise_le: new Date(NOW + ms).toISOString() });
  t('« reprend à 21h00 » (heure de Paris)', texteReprise(dans(2 * H), { maintenant: NOW }) === 'reprend à 21h00', texteReprise(dans(2 * H), { maintenant: NOW }));
  t('heure passée → « reprend dès que possible »', texteReprise({ reprise_le: il(60e3) }, { maintenant: NOW }) === 'reprend dès que possible');
  t('sans heure, quota → « attend la fin du quota »', texteReprise({ verdict: 'weekly limit' }, { maintenant: NOW }) === 'attend la fin du quota');
}

console.log('3. Tâches quotidiennes datées');
{
  t('titre daté reconnu (tiret long)', J(titreQuotidien('Suivi de l’utilisateur — 2026-12-05')) === J({ base: 'Suivi de l’utilisateur', date: '2026-12-05' }));
  t('titre daté reconnu (tiret court)', titreQuotidien('Faits des conversations du jour - 2026-12-04')?.base === 'Faits des conversations du jour');
  t('titre sans date → null', titreQuotidien('Suivi de l’utilisateur') === null && titreQuotidien('2026-12-05') === null);
  const vieille = { id: 10, project_id: 'p', etat: 'bloque', titre: 'Suivi de l’utilisateur — 2026-12-04' };
  const toutes = [vieille, { id: 9, project_id: 'p', etat: 'fait', titre: 'Suivi de l’utilisateur — 2026-12-03' },
    { id: 12, project_id: 'p', etat: 'bloque', titre: 'Suivi de l’utilisateur — 2026-12-05' }, { id: 14, project_id: 'p', etat: 'fait', titre: 'Suivi de l’utilisateur — 2026-12-06' },
    { id: 15, project_id: 'autre', etat: 'fait', titre: 'Suivi de l’utilisateur — 2026-12-07' }, { id: 16, project_id: 'p', etat: 'fait', titre: 'Suivi de l’utilisateur (perso) — 2026-12-07' }];
  t('remplacée par la plus récente réussie du même titre, même projet', remplacantQuotidien(vieille, toutes)?.id === 14, J(remplacantQuotidien(vieille, toutes)));
  t('une plus ancienne réussie ne remplace pas', remplacantQuotidien({ ...vieille, id: 20 }, toutes) === null);
  t('instance plus récente SANS date réussie → remplace', remplacantQuotidien(vieille, [{ id: 11, project_id: 'p', etat: 'verifie', titre: 'Suivi de l’utilisateur' }])?.id === 11);
  t('une tâche non quotidienne n’est jamais remplacée', remplacantQuotidien({ id: 1, etat: 'bloque', titre: 'Audit' }, toutes) === null);
  t('une tâche qui n’est plus en échec n’est pas touchée', remplacantQuotidien({ ...vieille, etat: 'a_faire' }, toutes) === null);
}

console.log('4. « Peut attendre » (24 h)');
{
  const d = (id, o = {}) => ({ id, statut: 'ouverte', type: 'question', titre: 'Valider le banc de sécurité', cree_le: il(30 * H), project_id: 'jacquard', thread_id: null, chaine_fils: [], priorite: 'normale', ...o });
  t('question simple ouverte depuis 30 h → peut attendre', peutAttendre(d(1), { maintenant: NOW }));
  t('même question depuis 2 h → reste', !peutAttendre(d(1, { cree_le: il(2 * H) }), { maintenant: NOW }));
  for (const [nom, o] of [['envoi', { type: 'envoi' }], ['suppression', { type: 'suppression' }], ['urgente (haute)', { priorite: 'haute' }], ['bloquante', { priorite: 'bloquante' }], ['confirmation renforcée', { renforce: true }], ['PR', { pr: { titre: 'x' } }]])
    t(`${nom} → reste, même vieille`, !peutAttendre(d(2, o), { maintenant: NOW }));
  for (const [nom, titre] of [['argent', 'Payer la facture EDF'], ['noyau', 'Modifier garde.mjs'], ['extérieur', 'git push vers la forge']]) {
    const x = d(3, { titre }); t(`${nom} → reste, même vieille`, !peutAttendre(x, { raisons: raisonsImportante(x, { maintenant: NOW }), maintenant: NOW }));
  }
  t('une demande fermée ne « peut » rien', !peutAttendre(d(4, { statut: 'faite' }), { maintenant: NOW }));
  const B = boiteDemandes([d(5), d(6, { cree_le: il(H) }), d(7, { type: 'envoi', titre: 'Mail à Paul' }), d(8, { thread_id: 'f', chaine_fils: ['p1'], cree_le: il(H / 6) })], { maintenant: NOW });
  t('boîte : vieille non urgente → attendre (non comptée)', B.nAttendre === 1 && B.attendre[0].demandes[0].id === 5, J(B.attendre));
  t('boîte : récente + envoi restent importantes', B.nImportantes === 2 && J(B.importantes.flatMap(g => g.demandes.map(x => x.id)).sort()) === J([6, 7]), J(B.importantes));
  t('boîte : mineure du fil parent inchangée', B.nMineures === 1);
  t('délai réglable (attendreH)', boiteDemandes([d(9, { cree_le: il(3 * H) })], { maintenant: NOW, attendreH: 2 }).nAttendre === 1);
}

console.log('5. Résumé et titres');
{
  t('rien', resumeAttente(0) === 'Rien ne t’attend');
  t('2 choses', resumeAttente(2) === '2 choses pour toi');
  t('1 chose + 3 qui peuvent attendre', resumeAttente(1, 3) === '1 chose pour toi · 3 peuvent attendre', resumeAttente(1, 3));
  t('rien + 1 qui peut attendre', resumeAttente(0, 1) === 'Rien ne t’attend · 1 peut attendre');
  const long = 'File de déploiement pleine : le lot « messagerie unifiée » attend que la file next se libère avant de partir';
  t('titre court sur une ligne (≤ 70, finit par …)', titreCourt(long).length <= 70 && titreCourt(long).endsWith('…') && titreCourt('Court') === 'Court');
}

console.log('6. Serveur : rangement des quotidiennes et reprises programmées (base jetable)');
{
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-attente-allegee-'));
  const db = openDb(join(dir, 'j.db'));
  try {
    db.createProject({ id: 'p', name: 'P', parent_id: null });
    // Tables posées par le serveur au démarrage (server/runner.mjs, server/index.mjs).
    db.raw.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER,
      agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
    db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
      priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
      cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
    const emis = [], activites = [];
    const runner = { emit: e => emis.push(e), running: new Set(), enqueue() {}, logActivity: a => { activites.push(a); } };
    const A = createAttente({ db, runner, reglages: () => ({}) });
    const R = db.raw, maj = (id, etat, verdict = null, quand = new Date().toISOString()) => R.prepare(`UPDATE tasks SET etat = ?, verdict = ?, updated_at = ? WHERE id = ?`).run(etat, verdict, quand, id);
    const nt = titre => db.createTask({ project_id: 'p', titre, consigne: 'x' }).id;
    const a = nt('Suivi de l’utilisateur — 2026-12-04'); maj(a, 'bloque', 'tests rouges');
    const b = nt('Faits des conversations du jour — 2026-12-04'); maj(b, 'bloque', 'tests rouges');
    const c = nt('Suivi de l’utilisateur — 2026-12-05'); maj(c, 'fait');
    const q = nt('Contexte projet'); maj(q, 'bloque', "You've hit your weekly limit");
    const r = nt('Vérification du lot'); maj(r, 'a_faire');
    const at = new Date().toISOString();
    R.prepare(`INSERT INTO activity(project_id, task_id, agent, texte, niveau, at) VALUES ('p', ?, 'jacquard', ?, 'alerte', ?)`).run(r, `Tâche #${r} : aucun vérificateur disponible (quota), pas d'essai compté ; reprise vers 23:30`, at);
    const l = A.tachesEnAttente();
    const ta = db.getTask(a), tb = db.getTask(b);
    t('ancienne quotidienne rangée : annule, « remplacée par #n »', ta.etat === 'annule' && ta.verdict === `remplacée par #${c}`, J(ta));
    t('autre quotidienne sans remplaçant : inchangée', tb.etat === 'bloque');
    t('rangée = plus rendue', !l.some(x => x.id === a) && l.some(x => x.id === b));
    t('événement « task » émis + ligne d’activité', emis.some(e => e.type === 'task' && e.task?.id === a) && activites.some(x => x.task_id === a));
    const xq = l.find(x => x.id === q);
    t('tâche bloquée par quota : drapeau quota', xq?.quota === true, J(xq));
    const xr = l.find(x => x.id === r);
    const attendu = (() => { const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(xr?.reprise_le || 0)); return p; })();
    t('reprise programmée rendue avec reprise_le à 23:30 (Paris), dans le futur', !!xr && attendu === '23:30' && Date.parse(xr.reprise_le) > Date.parse(at) - 60e3 && Date.parse(xr.reprise_le) - Date.parse(at) <= 24 * H, J(xr));
    const tri = trierTachesFond(l);
    t('tri : quota + reprise → En cours ; échec → T’attend', J(tri.reprise.map(x => x.id).sort((m, n) => m - n)) === J([q, r]) && J(tri.aToi.map(x => x.id)) === J([b]), J(tri));
    // Une annonce plus ancienne que le dernier changement de la tâche est périmée.
    maj(r, 'a_faire', null, new Date(Date.now() + 5 * 60e3).toISOString());
    t('annonce périmée (tâche changée depuis) : plus rendue', !A.tachesEnAttente().some(x => x.id === r));
    t('deuxième passage : rien à ranger', A.rangerQuotidiennes() === 0);
  } finally { try { db.raw.close?.(); } catch {} rmSync(dir, { recursive: true, force: true }); }
}

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
