// Pilote Évolution, audit des jetons du 06/12 : codeur des lots, cadence de jour, effort noté, cache d'antigravity compté.
//   1. Un lot seul est codé par Claude (Sonnet ; Opus si la fiche est difficile) ; Gemini seulement si Claude est en quota.
//   2. Cadence : l'intervalle de jour part du dernier passage qui a LANCÉ un chantier, pas d'un passage vide.
//   3. runner : tours.effort n'est plus jamais null ; agy : la part relue en cache n'est plus comptée en jetons neufs.
// Base et dossiers jetables, aucun modèle.
//   node --no-warnings scripts/test-evo-routage-0612.mjs
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createPiloteEvolution, heureParis, REGLAGES_PILOTE } from '../server/pilote-evolution.mjs';
import { estQuota } from '../server/fond-secours.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 600)}` : ''); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-evo-routage-'));
const ROOT = join(import.meta.dirname, '..');
const parisA = h => { const d = new Date('2026-12-02T00:00:00Z'); for (let i = 0; i < 48; i++) { const t = d.getTime() + i * 3600e3; if (heureParis(t) === h) return t; } return d.getTime(); };

try {
  const db = openDb(join(dir, 'j.db'));
  if (!db.getProject('jacquard-next')) db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
  const fiches = [];
  const autoAm = { fiches: () => fiches, suivreFiche: (id, o) => { const f = fiches.find(x => x.id === id); if (f) f.statut = o.statut; return { ok: true }; } };
  const runner = { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() };
  let maintenant = parisA(14);
  const P = createPiloteEvolution({ db, runner, autoAm, root: dir, chantiers: { assurer: () => null }, reglages: () => ({ essai: { actif: true, par_jour: 9, par_nuit: 9 } }), maintenant: () => maintenant, executer: () => ({ code: 0, sortie: '' }), recalerFileNext: false });
  const finir = () => db.raw.prepare(`UPDATE evolution_lots SET etat = 'echec' WHERE etat = 'travail'`).run();
  const choixDuLot = lance => db.getThread(lance.thread_id)?.choix_modele;

  console.log('1 — codeur des lots');
  vrai(REGLAGES_PILOTE.codeur?.defaut === 'claude:opus' && REGLAGES_PILOTE.codeur?.difficile === 'claude:opus' && REGLAGES_PILOTE.codeur?.secours_quota === 'antigravity:', 'réglage par défaut (08/12) : Opus, Opus si difficile, Gemini sur quota', JSON.stringify(REGLAGES_PILOTE.codeur));
  fiches.push({ id: 'bbbbbbbbbbb1', gravite: 'genant', titre: 'La date du résumé est fausse', statut: 'nouveau', occurrences: 3 });
  const a = P.passage({ origine: 'test' });
  vrai(a.lances?.length === 1 && choixDuLot(a.lances[0]) === 'claude:opus', 'fiche courante → Claude Opus (08/12 : Sonnet rendait des lots incomplets)', JSON.stringify(a) + ' ' + choixDuLot(a.lances?.[0] || {}));
  finir(); maintenant += 600e3;
  fiches.push({ id: 'bbbbbbbbbbb2', gravite: 'genant', titre: 'Audit complet et refactorisation de l’architecture des tâches : concevoir un plan détaillé', constat: 'Analyse approfondie nécessaire, en détail, de toute la conception.', statut: 'nouveau', occurrences: 9 });
  const b = P.passage({ origine: 'test' });
  vrai(b.lances?.length === 1 && b.lances[0].fiche === 'bbbbbbbbbbb2' && choixDuLot(b.lances[0]) === 'claude:opus', 'fiche difficile → Claude Opus', JSON.stringify(b) + ' ' + choixDuLot(b.lances?.[0] || {}));
  finir(); maintenant += 600e3;
  const msgQuota = "Claude AI usage limit reached|" + Math.floor((Date.now() + 3 * 3600e3) / 1000);
  const msg = [msgQuota, 'You have hit your usage limit', 'quota atteint (forfait épuisé)', '5-hour limit reached ∙ resets 3am'].find(m => estQuota(m));
  vrai(!!msg, 'précondition : un message de quota reconnu par estQuota');
  db.addRun({ project_id: 'jacquard-next', kind: 'tache', provider: 'claude', model: 'sonnet', ok: false, erreur: msg || 'quota', input_tokens: 0, output_tokens: 0, duree_ms: 1, started_at: new Date(maintenant - 3600e3).toISOString() });
  fiches.push({ id: 'bbbbbbbbbbb3', gravite: 'genant', titre: 'Le panneau Fils déborde', statut: 'nouveau', occurrences: 1 });
  const c = P.passage({ origine: 'test' });
  vrai(c.lances?.length === 1 && /^antigravity:/.test(choixDuLot(c.lances[0]) || ''), 'Claude en quota → Gemini (antigravity) en secours', JSON.stringify(c) + ' ' + choixDuLot(c.lances?.[0] || {}));
  finir();

  console.log('2 — cadence de jour');
  const P2 = createPiloteEvolution({ db: openDb(join(dir, 'k.db')), runner, autoAm: { fiches: () => fiches2, suivreFiche: () => ({ ok: true }) }, root: dir, chantiers: { assurer: () => null }, reglages: () => ({ essai: { actif: true, par_jour: 9, par_nuit: 9 } }), maintenant: () => maintenant, executer: () => ({ code: 0, sortie: '' }), recalerFileNext: false });
  const db2 = openDb(join(dir, 'k.db')); if (!db2.getProject('jacquard-next')) db2.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
  const fiches2 = [];
  maintenant = parisA(14);
  const v = P2.passage({ origine: 'routine' });
  vrai(v.rien && !v.lances, '14 h : rien à prendre (passage vide)', JSON.stringify(v));
  fiches2.push({ id: 'ccccccccccc1', gravite: 'genant', titre: 'La liste des tâches se trie mal', statut: 'nouveau', occurrences: 2 });
  maintenant = parisA(15);
  const l = P2.passage({ origine: 'routine' });
  vrai(l.lances?.length === 1, '15 h : le passage vide de 14 h ne coûte plus une heure → lancé', JSON.stringify(l));
  db2.raw.prepare(`UPDATE evolution_lots SET etat = 'echec' WHERE etat = 'travail'`).run();
  fiches2.push({ id: 'ccccccccccc2', gravite: 'genant', titre: 'La date du carnet est fausse', statut: 'nouveau', occurrences: 2 });
  maintenant = parisA(16);
  const g = P2.passage({ origine: 'routine' });
  vrai(g.rien && /prochain passage de jour/.test(g.info || ''), '16 h : l’intervalle de 2 h part du lancement de 15 h', JSON.stringify(g));
  maintenant = parisA(17);
  const l2 = P2.passage({ origine: 'routine' });
  vrai(l2.lances?.length === 1, '17 h : 2 h après le lancement → lancé', JSON.stringify(l2));

  console.log('2b — enchaînement de nuit');
  const fiches3 = [{ id: 'ddddddddddd1', gravite: 'genant', titre: 'La liste se trie mal', statut: 'nouveau', occurrences: 2 }, { id: 'ddddddddddd2', gravite: 'genant', titre: 'Le carnet déborde', statut: 'nouveau', occurrences: 1 }];
  const db3 = openDb(join(dir, 'n.db')); if (!db3.getProject('jacquard-next')) db3.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
  const P3 = createPiloteEvolution({ db: db3, runner, autoAm: { fiches: () => fiches3, suivreFiche: () => ({ ok: true }) }, root: dir, chantiers: { assurer: () => null }, reglages: () => ({ essai: { actif: true, par_jour: 2, par_nuit: 8 } }), maintenant: () => maintenant, executer: () => ({ code: 0, sortie: '' }), recalerFileNext: false });
  maintenant = parisA(14);
  vrai(P3.enchainerNuit() === null, 'de jour : pas d’enchaînement (cadence normale)');
  maintenant = parisA(2);
  const e1 = P3.enchainerNuit();
  vrai(e1?.lances?.length === 1, 'la nuit, aucun lot en cours → un passage lance le suivant tout de suite', JSON.stringify(e1));
  maintenant += 5 * 60e3;
  vrai(P3.enchainerNuit()?.lances === undefined, 'lot encore en travail → rien de plus (un à la fois)');
  db3.raw.prepare(`UPDATE evolution_lots SET etat = 'echec' WHERE etat = 'travail'`).run();
  maintenant += 5 * 60e3;
  const e2 = P3.enchainerNuit();
  vrai(e2?.lances?.length === 1, 'lot fini → le suivant part au tick suivant, sans attendre l’heure', JSON.stringify(e2));

  console.log('3 — effort noté, cache d’antigravity');
  const run = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
  vrai(/UPDATE tours SET effort = \? WHERE id = \?'\)\.run\(agent\.effort \|\| \(provider\.type === 'agy-cli' \? 'high' : 'defaut'\), tourId\)/.test(run), 'runner : effort appliqué noté dans tours (jamais null)');
  const agy = readFileSync(join(ROOT, 'server', 'providers', 'agy-cli.mjs'), 'utf8');
  vrai(/totalCache \+= j\.usage\?\.cache_read_tokens \|\| 0/.test(agy) && /cache_tokens: totalCache, neufs: Math\.max\(0, totalIn - totalCache\)/.test(agy), 'agy : cache relu rendu à part (cache_tokens, neufs)');
} finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} } // base encore ouverte sous Windows

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
