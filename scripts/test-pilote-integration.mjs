// Pilote et intégration de next (07/12, lot 14). Le lot 14 (fiche 61fffff5bc6c) a été lancé à 22:03 sur next 940a1265 ; next
// a été refait par l'intégration groupée et le lot a fini en échec une minute plus tard (« la base du lot n'est plus dans
// next »). Désormais :
//   A. intégration en cours = verrou data/integration-next.lock récent, ou next qui a bougé depuis moins de 10 min (reflog,
//      ou changement vu par le Pilote) ; la livraison du Pilote lui-même ne compte pas ;
//   B. pendant une intégration, aucun lot n'est lancé : la retente repasse toutes les 5 min, et lance dès que next est calme ;
//   C. un lot dont la base disparaît est relancé UNE fois sur un chantier neuf (pas compté comme échec), puis échec net.
// Dépôt git, base et dossiers jetables, aucun modèle, aucun réseau.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createPiloteEvolution } from '../server/pilote-evolution.mjs';
import { createIntegrationNext, lireNextGit } from '../server/integration-next.mjs';
import { ENV_GIT_AGENT } from '../server/chantiers.mjs';

let ok = 0, ko = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 400) : ''}`); } };
const dir = mkdtempSync(join(tmpdir(), 'pilote-integration-'));
const MIN = 60e3;

try {
  console.log('A. Signes d’une intégration en cours');
  {
    const S = { t: Date.parse('2026-12-07T22:00:00Z'), next: { sha: 'a'.repeat(40), t: Date.parse('2026-12-07T21:00:00Z') } };
    const verrou = join(dir, 'integration-next.lock');
    const I = createIntegrationNext({ root: dir, verrou, maintenant: () => S.t, lireNext: () => S.next });
    vrai(!I.etat().en_cours, 'next immobile depuis 1 h : pas d’intégration');
    S.next = { sha: 'b'.repeat(40), t: S.t - 3 * MIN };
    const e = I.etat();
    vrai(e.en_cours && /il y a 3 min/.test(e.raison), 'next refait il y a 3 min (reflog) : intégration en cours', JSON.stringify(e));
    S.t += 8 * MIN;
    vrai(!I.etat().en_cours, '11 min après le dernier mouvement : calme');
    S.next = { sha: 'c'.repeat(40), t: null };
    vrai(I.etat().en_cours, 'sans reflog : changement de commit vu par le Pilote → intégration en cours');
    S.t += 10 * MIN;
    vrai(!I.etat().en_cours, '10 min sans changement : calme');
    I.connu('d'.repeat(12)); S.next = { sha: 'd'.repeat(40), t: S.t - MIN };
    vrai(!I.etat().en_cours, 'livraison du Pilote lui-même (sha connu, même abrégé) : pas une intégration');
    S.next = { sha: 'e'.repeat(40), t: S.t };
    vrai(I.etat().en_cours, 'puis next refait par quelqu’un d’autre : de nouveau en cours');
    S.t += 20 * MIN;
    S.next = { sha: 'e'.repeat(40), t: S.t + 5 * MIN };
    vrai(!I.etat().en_cours, 'heure de reflog dans le futur (horloge décalée) : ignorée');
    writeFileSync(verrou, 'intégration groupée 07/12 (fil d’intégration)\n');
    utimesSync(verrou, new Date(S.t), new Date(S.t));
    const v = I.etat();
    vrai(v.en_cours && /verrou d'intégration : intégration groupée/.test(v.raison), 'verrou d’intégration récent : en cours (avec son texte)', JSON.stringify(v));
    utimesSync(verrou, new Date(S.t - 4 * 3600e3), new Date(S.t - 4 * 3600e3));
    vrai(!I.etat().en_cours, 'verrou de plus de 3 h (oublié) : ignoré');
    rmSync(verrou);
    vrai(!createIntegrationNext({ root: dir, lireNext: () => null }).etat().en_cours, 'pas de branche next : jamais bloquant');
  }

  // Dépôt réel : master, next, un chantier parti de next, puis next refait sans la base du chantier.
  const root = join(dir, 'depot'); mkdirSync(join(root, 'server'), { recursive: true });
  const env = { ...process.env, ...ENV_GIT_AGENT };
  const g = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
  writeFileSync(join(root, '.gitignore'), 'data/\n'); writeFileSync(join(root, 'server', 'outil.mjs'), 'export const v = 1;\n');
  g(['init', '-q', '-b', 'master']); g(['add', '-A']); g(['commit', '-qm', 'base']);
  const m0 = g(['rev-parse', 'HEAD']);
  g(['checkout', '-q', '-b', 'next']); writeFileSync(join(root, 'server', 'groupe.mjs'), 'export const g = 1;\n'); g(['add', '-A']); g(['commit', '-qm', 'groupe en test']);
  const b0 = g(['rev-parse', 'HEAD']);
  const ln = lireNextGit(root);
  vrai(ln?.sha === b0 && Number.isFinite(ln.t) && Math.abs(ln.t - Date.now()) < 5 * MIN, 'lecture réelle : commit de next et heure de son dernier mouvement (reflog git)', JSON.stringify(ln));

  console.log('B. Pas de lot pendant une intégration : retente toutes les 5 min');
  const monter = () => {
    const db = openDb(join(dir, `p${Math.random().toString(36).slice(2)}.db`));
    if (!db.getProject('jacquard-next')) db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
    const fiches = ['fffffffff001', 'fffffffff002'].map((id, i) => ({ id, gravite: 'genant', titre: `Routine ${i + 1} en échec dans le Suivi`, statut: 'nouveau', occurrences: 1 }));
    const autoAm = { fiches: () => fiches, suivreFiche: (id, o) => { const x = fiches.find(y => y.id === id); if (x) x.statut = o.statut; return { ok: true }; } };
    const S = { t: Date.parse('2026-12-07T13:20:00Z'), integ: { en_cours: true, raison: 'next a bougé il y a 1 min (intégration ou livraison en cours)' }, journal: [] };
    const P = createPiloteEvolution({ db, runner: { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() }, autoAm, root, chantiers: { assurer: () => null, dirDe: () => root },
      charge: { etat: () => ({ libre: true }) }, integration: { etat: () => S.integ, connu: () => {} }, recalerFileNext: false, fileNext: { pleine: () => ({ pleine: false }) },
      maintenant: () => S.t, journal: x => S.journal.push(x),
      reglages: () => ({ simultanes: 1, intervalle_h: 2, quota: { part_max: 1, plancher_jetons: 1e12 } }), executer: () => ({ code: 0, sortie: '' }) });
    return { db, P, S, fiches, avance: m => { S.t += m * MIN; } };
  };
  {
    const { P, S, avance } = monter();
    const p0 = P.passage({ origine: 'routine' });
    vrai(p0.rien && p0.integration && p0.charge && !p0.lances?.length && /intégration ou livraison/.test(p0.info), 'passage pendant l’intégration : rien lancé, raison donnée', JSON.stringify(p0));
    avance(5);
    const r1 = P.retenterApresCharge();
    vrai(r1?.integration && !r1.lances?.length, '5 min après : retente, intégration toujours en cours, rien lancé', JSON.stringify(r1));
    S.integ = { en_cours: false };
    avance(5);
    const r2 = P.retenterApresCharge();
    vrai(r2?.lances?.length === 1, 'next calme : la retente lance le chantier', JSON.stringify(r2));
    vrai(S.journal.some(x => /pas de nouveau chantier : next a bougé/.test(x)), 'journal : la raison du passage sauté est écrite');
  }

  console.log('C. Base disparue : relance une fois sur la nouvelle base, puis échec net');
  {
    const { db, P, S, fiches, avance } = monter();
    S.integ = { en_cours: false };
    // Chantier parti de next (b0) avec un commit ; puis next refait sans b0 (intégration qui retire le groupe en test).
    g(['checkout', '-q', '-b', 'chantier/aaaa1111', b0]); writeFileSync(join(root, 'server', 'routine.mjs'), 'export const r = 1;\n'); g(['add', '-A']); g(['commit', '-qm', 'correctif routine']);
    g(['checkout', '-q', 'next']); g(['reset', '-q', '--hard', m0]); g(['checkout', '-q', 'master']);
    const ins = (fiche, base, branche) => Number(db.raw.prepare(`INSERT INTO evolution_lots(fiche, titre, thread_id, task_id, etat, branche, moteur, base, cree_le, maj_le) VALUES (?, ?, ?, NULL, 'travail', ?, 'claude:opus', ?, ?, ?)`)
      .run(fiche, 'Routine 1 en échec dans le Suivi', db.createThread({ project_id: 'jacquard-next', title: 'Évolution · test', kind: 'tache' }).id, branche, base, new Date(S.t).toISOString(), new Date(S.t).toISOString()).lastInsertRowid);
    const lot = id => db.raw.prepare('SELECT * FROM evolution_lots WHERE id = ?').get(id);
    const id1 = ins(fiches[0].id, b0, 'chantier/aaaa1111');
    await P.verifier(lot(id1));
    const l1 = lot(id1);
    vrai(l1.etat === 'abandonne' && /n'est plus dans next.*relancé une fois/.test(l1.erreur || ''), 'lot perdu : « abandonne », raison + relance annoncée (pas un échec de la fiche)', JSON.stringify(l1));
    vrai(S.journal.some(x => /relancé une fois sur un chantier neuf/.test(x)), 'journal : relance annoncée');
    const echecs = db.raw.prepare(`SELECT COUNT(*) n FROM evolution_lots WHERE fiche = ? AND etat IN ('echec','vide','noyau')`).get(fiches[0].id).n;
    vrai(echecs === 0, 'aucun échec compté pour la fiche');
    // Next encore en mouvement : la relance attend ; puis calme → relancée en priorité, même si un lot vient d'être lancé.
    S.integ = { en_cours: true, raison: 'next a bougé il y a 2 min' };
    avance(5);
    const r1 = P.retenterApresCharge();
    vrai(r1?.integration && !r1.lances?.length, 'retente armée par la relance ; next bouge encore : rien lancé', JSON.stringify(r1));
    S.integ = { en_cours: false };
    avance(5);
    const r2 = P.retenterApresCharge();
    const nouv = r2?.lances?.[0];
    vrai(r2?.relance_base && r2.lances.length === 1 && nouv.fiche === fiches[0].id && nouv.relance_de === id1, 'next calme : la fiche du lot perdu est relancée (un seul chantier neuf)', JSON.stringify(r2));
    vrai(lot(nouv.lot)?.moteur === 'claude:opus', 'même moteur que le lot perdu', JSON.stringify(lot(nouv.lot)));
    const p3 = P.passage({ origine: 'routine' });
    vrai(!p3.lances?.length, 'pas de seconde relance au passage suivant (liste vidée)', JSON.stringify(p3));
    // La relance perd sa base à son tour : échec net, pas de troisième chantier.
    db.raw.prepare(`UPDATE evolution_lots SET etat = 'travail', branche = 'chantier/aaaa1111', base = ? WHERE id = ?`).run(b0, nouv.lot);
    await P.verifier(lot(nouv.lot));
    const l2 = lot(nouv.lot);
    vrai(l2.etat === 'echec' && /n'est plus dans next/.test(l2.erreur || '') && !/relancé une fois/.test(l2.erreur || ''), 'relance qui perd sa base à son tour : échec net', JSON.stringify(l2));
    avance(10);
    const p4 = P.passage({ origine: 'proprio' });
    vrai(!(p4.lances || []).some(x => x.relance_de), 'et aucune autre relance', JSON.stringify(p4));
  }
} catch (e) { ko++; console.log('  ÉCHEC exception', e?.stack || e); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
