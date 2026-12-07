// Pilote Évolution, nuits de l'essai (03/12) : journal de chaque passage (« rien : <raison> » / « lancé <fiche> », une
// ligne « rien » identique au plus une fois par heure), plafond de l'essai compté PAR NUIT (0 h-7 h, Paris) et non plus
// sur 24 h glissantes, témoin de nuit au premier passage après 7 h (nuit sans passage : Jacquard tournait → fiche
// « bloquant » ; NAS/Jacquard éteint pendant la nuit → information « idée », nuit non comptée). Base jetable, aucun modèle.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createPiloteEvolution, heureParis, debutNuit, verdictNuit } from '../server/pilote-evolution.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 600)}` : ''); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-pilote-nuit-'));
// Horodatage de « jour à h:mm, heure de Paris ».
const paris = (jour, h, m = 0) => { const d = Date.parse(`${jour}T00:00:00Z`) - 6 * 3600e3; for (let i = 0; i < 36; i++) { const t = d + i * 3600e3; if (heureParis(t) === h && new Date(t + 6 * 3600e3).toISOString().slice(0, 10) >= jour) return t + m * 60e3; } throw new Error('heure introuvable'); };
try {
  console.log('Fonctions pures');
  const t3 = paris('2026-12-03', 3);
  vrai(debutNuit(t3, 0) === paris('2026-12-03', 0) && debutNuit(paris('2026-12-03', 12), 0) === paris('2026-12-03', 0), 'debutNuit : minuit de Paris de la nuit en cours / passée');
  const deb = paris('2026-12-03', 0), fin = paris('2026-12-03', 7);
  vrai(verdictNuit({ debut: deb, fin, demarrage: deb - 86400e3, dernierPassageNuit: new Date(paris('2026-12-03', 2)).toISOString() }).passe, 'verdictNuit : passage pendant la nuit → comptée');
  vrai(verdictNuit({ debut: deb, fin, demarrage: deb - 86400e3 }).eteint === false, 'verdictNuit : Jacquard tournait toute la nuit sans passage → pas « éteint » (bloquant)');
  vrai(verdictNuit({ debut: deb, fin, demarrage: paris('2026-12-03', 12, 4) }).eteint === true, 'verdictNuit : redémarré à 12 h 04 → éteint pendant la nuit');
  vrai(verdictNuit({ debut: deb, fin, demarrage: paris('2026-12-03', 2) }).eteint === false, 'verdictNuit : redémarré à 2 h, encore 5 h de nuit sans passage → bloquant');

  const db = openDb(join(dir, 'j.db'));
  db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
  const fiches = Array.from({ length: 6 }, (_, i) => ({ id: `bbbbbbbbbbb${i}`, gravite: 'genant', titre: `La liste ${i} se trie mal`, statut: 'nouveau', occurrences: 10 - i }));
  const signalees = [], journal = [];
  const autoAm = { fiches: () => fiches, suivreFiche: (id, o) => { const f = fiches.find(x => x.id === id); if (f) f.statut = o.statut; return { ok: true }; }, evolution: o => { signalees.push(o); return { fiche: `f${signalees.length}` }; } };
  const runner = { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() };
  let maintenant = paris('2026-12-02', 14), U = { hote: 10 * 86400, jacquard: 10 * 86400 };
  // Intégration (03/12) : l'essai par défaut compte désormais par_nuit ET par_jour (fix/transition-fiches, test-fiches-transition) ;
  // ce test garde l'ancien essai explicite (nuit seulement, plafond compté par nuit) qu'il vérifie.
  const ESSAI_NUIT = { actif: true, plafond_jour: 1, par_passage: 0, par_passage_nuit: 1, simultanes: 1 };
  const P = createPiloteEvolution({ db, runner, autoAm, root: dir, chantiers: { assurer: () => null }, reglages: () => ({ essai: ESSAI_NUIT }), maintenant: () => maintenant,
    executer: () => ({ code: 0, sortie: '' }), journal: t => journal.push({ t, at: maintenant }), uptimes: () => U });
  const lignes = re => journal.filter(x => re.test(x.t));
  const libererLots = () => db.raw.prepare(`UPDATE evolution_lots SET etat = 'echec' WHERE etat = 'travail'`).run();

  console.log('a) Journal des passages');
  let r = P.passage({ origine: 'test' });
  vrai(r.rien && lignes(/passage — rien : hors fenêtre/).length === 1, 'le jour : « rien : hors fenêtre … » écrit dans activity', JSON.stringify(journal));
  // Faille 9 (03/12) : première nuit sans historique, Jacquard tournait (uptime 10 j) et aucun passage → alerte dès cette nuit.
  vrai(r.temoin?.passe === false && !r.temoin.eteint && signalees.length === 1 && signalees[0].gravite === 'bloquant' && P.etat().nuits_essai.length === 1, 'première nuit sans passage alors que Jacquard tournait : « bloquant » dès la première nuit', JSON.stringify({ t: r.temoin, signalees }));
  signalees.length = 0;
  maintenant += 20 * 60e3; P.passage({ origine: 'test' });
  vrai(lignes(/passage — rien/).length === 1, 'même « rien » 20 min plus tard : pas réécrit');
  maintenant += 45 * 60e3; P.passage({ origine: 'test' });
  vrai(lignes(/passage — rien/).length === 2, 'une heure plus tard : réécrit une fois');
  P.regler({ actif: false }); P.passage({ origine: 'test' }); P.regler({ actif: true });
  vrai(lignes(/rien : boucle Évolution coupée/).length === 1, 'interrupteur coupé : « rien : boucle … coupée » (raison différente → écrite tout de suite)');

  console.log('b) Plafond par nuit');
  maintenant = paris('2026-12-03', 1);
  r = P.passage({ origine: 'test' });
  vrai(r.lances?.length === 1 && lignes(/passage — lancé bbbbbbbbbbb0/).length === 1, 'nuit 1 à 1 h : un chantier lancé, « lancé <fiche> » écrit', JSON.stringify(r));
  libererLots(); maintenant = paris('2026-12-03', 2);
  r = P.passage({ origine: 'test' });
  vrai(r.rien && /plafond de 1 chantier\(s\) par nuit/.test(r.info) && lignes(/rien : plafond de 1 chantier\(s\) par nuit/).length === 1, 'même nuit à 2 h : plafond par nuit atteint (raison écrite)', JSON.stringify(r));
  maintenant = paris('2026-12-04', 0, 30); // 23 h 30 plus tard : en 24 h glissantes, ce serait encore bloqué
  r = P.passage({ origine: 'test' });
  vrai(r.lances?.length === 1, 'nuit suivante à 0 h 30 (moins de 24 h après) : nouveau chantier permis', JSON.stringify(r));
  vrai(P.etat().lances_nuit === 1, 'état : lances_nuit compté depuis minuit');

  console.log('c) Témoin de nuit');
  libererLots();
  maintenant = paris('2026-12-04', 8, 20);
  r = P.passage({ origine: 'test' });
  vrai(r.temoin?.passe === true && !signalees.length && P.etat().nuits_essai.at(-1)?.comptee === true, 'matin après une nuit avec passages : nuit comptée, aucune fiche', JSON.stringify(r.temoin));
  maintenant = paris('2026-12-04', 9, 20); r = P.passage({ origine: 'test' });
  vrai(!r.temoin, 'deuxième passage du matin : témoin déjà fait');
  // Nuit 4→5 : Jacquard tourne toute la nuit, aucun passage (routine muette).
  maintenant = paris('2026-12-05', 8, 20); U = { hote: 12 * 86400, jacquard: 12 * 86400 };
  r = P.passage({ origine: 'test' });
  const fb = signalees.at(-1);
  const filMs = P.etat().fil_mise_en_service;
  vrai(r.temoin?.passe === false && !r.temoin.eteint && fb?.gravite === 'bloquant' && /Le Pilote n’a pas tourné cette nuit/.test(fb.titre) && /Dernier passage :/.test(fb.constat) && /hôte démarré depuis/.test(fb.constat), 'Jacquard tournait sans passage : fiche « bloquant » « Le Pilote n’a pas tourné cette nuit » (dernier passage, uptime)', JSON.stringify(fb));
  vrai(!!filMs && db.listMessages(filMs).some(m => /Le Pilote n’a pas tourné cette nuit/.test(m.content)), 'posté dans « Évolution — mises en service »');
  vrai(P.etat().nuits_essai.at(-1)?.comptee === false && P.etat().nuits_essai.at(-1)?.raison === 'pas de passage', 'nuit notée « pas de passage »');
  // Nuit 5→6 : NAS éteint à 23 h 58, redémarré à 12 h 04 (cas du 03/12).
  maintenant = paris('2026-12-06', 12, 20); U = { hote: 16 * 60, jacquard: 14 * 60 };
  r = P.passage({ origine: 'test' });
  const fe = signalees.at(-1);
  vrai(r.temoin?.eteint === true && fe?.gravite === 'idee' && /éteint pendant la nuit \(redémarré à [^)]*12:0[46]\)/.test(fe.titre) && /non comptée/.test(fe.titre), 'NAS éteint pendant la nuit : information « idée » (redémarré à 12 h 04), pas « bloquant »', JSON.stringify(fe));
  vrai(P.etat().nuits_essai.at(-1)?.comptee === false && P.etat().nuits_essai.at(-1)?.raison === 'éteint' && signalees.filter(x => x.gravite === 'bloquant').length === 1, 'nuit éteinte non comptée dans l’essai, aucun « bloquant » de plus');
  vrai(db.listMessages(filMs).some(m => /éteint pendant la nuit/.test(m.content)), 'information postée dans le fil des mises en service');

  console.log('d) Première nuit (faille 9)');
  { const db2 = openDb(join(dir, 'j2.db')); db2.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
    const sig2 = [];
    const am2 = { fiches: () => [], suivreFiche: () => ({ ok: true }), evolution: o => { sig2.push(o); return { fiche: `g${sig2.length}` }; } };
    let t2 = paris('2026-12-10', 10), U2 = { hote: 10 * 86400, jacquard: 30 * 60 }; // Jacquard (re)démarré à 9 h 30 : après la nuit
    const P2 = createPiloteEvolution({ db: db2, runner: { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() }, autoAm: am2, root: dir, chantiers: { assurer: () => null },
      reglages: () => ({ essai: { actif: true } }), maintenant: () => t2, executer: () => ({ code: 0, sortie: '' }), uptimes: () => U2 });
    let r2 = P2.passage({ origine: 'test' });
    vrai(!r2.temoin && !sig2.length && Array.isArray(P2.etat().nuits_essai) && P2.etat().nuits_essai.length === 0, 'première mise en service du témoin, Jacquard démarré après la nuit : pas d’alerte, historique ouvert vide', JSON.stringify({ t: r2.temoin, sig2 }));
    t2 = paris('2026-12-11', 8, 20); U2 = { hote: 11 * 86400, jacquard: 23 * 3600 };
    r2 = P2.passage({ origine: 'test' });
    vrai(r2.temoin?.passe === false && sig2.length === 1 && sig2[0].gravite === 'bloquant', 'puis la première vraie nuit sans passage : « bloquant »', JSON.stringify({ t: r2.temoin, sig2 }));
    db2.close?.(); }
} catch (e) { ko++; console.log('  ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
