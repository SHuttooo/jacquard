// Part de quota d'Évolution (02/12/2026, server/evolution-quota.mjs + Pilote) : base jetable, aucun modèle.
//   - mesure : jetons des tours du Pilote (tâche du lot, relecture, fil du lot, projet jacquard-next) / tous les jetons,
//     sur 7 jours glissants (lectures du cache exclues, comme le compteur local des quotas) ;
//   - au-delà de part_max et du plancher : passage sans nouveau chantier, UN message dans « Évolution — mises en service » ;
//   - reprise seule quand la part redescend ; part visible dans etat().
// Usage : node --no-warnings scripts/test-evolution-quota.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import YAML from 'yaml';
import { openDb } from '../server/db.mjs';
import { createPiloteEvolution, heureParis } from '../server/pilote-evolution.mjs';
import { mesurerQuotaEvolution, decisionQuota, reglageQuota, jetonsRuns, QUOTA_DEFAUT, messagePauseQuota } from '../server/evolution-quota.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 600)}` : ''); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-evolution-quota-'));
const ROOT = join(import.meta.dirname, '..');
const parisA = h => { const d = new Date('2026-12-02T00:00:00Z'); for (let i = 0; i < 48; i++) { const t = d.getTime() + i * 3600e3; if (heureParis(t) === h) return t; } return d.getTime(); };

// ---------- 1. Pur ----------
console.log('Décision');
vrai(decisionQuota({ jetons: 3e6, total: 10e6, part_max: 0.15, plancher_jetons: 2e6 }).depasse, '30 % > 15 % et au-dessus du plancher : dépassé');
vrai(!decisionQuota({ jetons: 1e6, total: 2e6, part_max: 0.15, plancher_jetons: 2e6 }).depasse, '50 % mais sous le plancher (1 M < 2 M) : pas de pause');
vrai(!decisionQuota({ jetons: 1e6, total: 10e6, part_max: 0.15, plancher_jetons: 0 }).depasse, '10 % < 15 % : pas de pause');
vrai(!decisionQuota({ jetons: 5e6, total: 0, part_max: 0.15, plancher_jetons: 0 }).depasse && decisionQuota({ jetons: 0, total: 0, part_max: 0.15, plancher_jetons: 0 }).part === 0, 'total nul : part 0, jamais de division par zéro');
vrai(!decisionQuota({ jetons: 9e6, total: 10e6, part_max: 0.15, plancher_jetons: 0, actif: false }).depasse, 'quota.actif: false : jamais de pause');
const rq = reglageQuota({ part_max: 7, fenetre_jours: -1, plancher_jetons: 'x' });
vrai(rq.part_max === QUOTA_DEFAUT.part_max && rq.fenetre_jours === 7 && rq.plancher_jetons === QUOTA_DEFAUT.plancher_jetons, 'valeurs absurdes → défauts', JSON.stringify(rq));
const cfg = YAML.parse(readFileSync(join(ROOT, 'config', 'jacquard.yaml'), 'utf8'));
vrai(cfg.evolution?.quota?.part_max === 0.15 && cfg.evolution.quota.fenetre_jours === 7 && cfg.evolution.quota.plancher_jetons > 0, 'jacquard.yaml › evolution.quota : 0.15, 7 jours, plancher', JSON.stringify(cfg.evolution?.quota));

// ---------- 2. Mesure sur une base ----------
console.log('Mesure');
const db = openDb(join(dir, 'j.db'));
if (!db.getProject('jacquard-next')) db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
if (!db.getProject('autre')) db.createProject({ id: 'autre', name: 'Autre' });
let maintenant = parisA(3);
const fiches = [{ id: 'bbbbbbbbbbb1', gravite: 'genant', titre: 'La liste des tâches se trie mal', statut: 'nouveau', occurrences: 2 },
  { id: 'bbbbbbbbbbb2', gravite: 'genant', titre: 'Le panneau Fils déborde', statut: 'nouveau', occurrences: 1 }];
const autoAm = { fiches: () => fiches, suivreFiche: (id, o) => { const f = fiches.find(x => x.id === id); if (f) f.statut = o.statut; return { ok: true }; } };
const runner = { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() };
const P = createPiloteEvolution({ db, runner, autoAm, root: dir, chantiers: { assurer: () => null }, reglages: () => ({ quota: { part_max: 0.15, fenetre_jours: 7, plancher_jetons: 2e6 } }),
  maintenant: () => maintenant, executer: () => ({ code: 0, sortie: '' }) });
// Un lot du Pilote : tâche 501 (codeur) dans le fil thL, relecture 502.
db.raw.prepare(`INSERT INTO evolution_lots(fiche, titre, thread_id, task_id, etat, audit_task, cree_le) VALUES ('zzzzzzzzzzz1', 'ancien', 'thL', 501, 'livre', 502, ?)`).run(new Date(maintenant - 2 * 86400e3).toISOString());
const run = (o) => db.raw.prepare(`INSERT INTO runs(thread_id, project_id, task_id, kind, provider, input_tokens, output_tokens, cache_tokens, cache_ecrit, neufs, started_at) VALUES (?, ?, ?, 'tache', 'claude', ?, ?, ?, ?, ?, ?)`)
  .run(o.th ?? null, o.p ?? 'autre', o.task ?? null, o.in ?? 0, o.out ?? 0, o.cache ?? 0, o.ecrit ?? 0, o.neufs ?? null, new Date(maintenant - (o.jours ?? 1) * 86400e3).toISOString());
run({ p: 'jacquard-next', task: 501, out: 1e6, neufs: 500e3, cache: 50e6 });        // codeur : 1,5 M (le cache relu ne compte pas)
run({ p: 'jacquard-next', task: 502, th: 'thAuditeur', out: 500e3, ecrit: 500e3 }); // relecture : 1 M
run({ p: 'jacquard-next', th: 'thL', out: 500e3 });                                  // vérification dans le fil du lot : 0,5 M
run({ p: 'jacquard-next', task: 501, out: 9e6, jours: 9 });                          // hors fenêtre (9 jours)
run({ p: 'autre', task: 501, out: 1e6 });                                          // même n° de tâche, autre projet : pas Évolution
run({ p: 'autre', out: 5e6 });                                                     // le reste de Jacquard
const m = mesurerQuotaEvolution(db, { maintenant, reglage: { part_max: 0.15, fenetre_jours: 7, plancher_jetons: 2e6 } });
vrai(m.jetons === 3e6, 'jetons d’Évolution = codeur + relecture + fil du lot (3 M), hors fenêtre et autre projet exclus, cache relu exclu', JSON.stringify(m));
vrai(m.total === 9e6 && Math.abs(m.part - 0.333) < 0.001 && m.depasse, 'total 9 M, part 33 % : dépassé', JSON.stringify(m));
vrai(jetonsRuns(db, { depuis: new Date(maintenant - 30 * 86400e3).toISOString() }) === 18e6, 'jetonsRuns sans filtre : tous les tours de la période');
vrai(/pause/.test(messagePauseQuota(m)) && /33\.3 %/.test(messagePauseQuota(m)) && /15 %/.test(messagePauseQuota(m)), 'message de pause lisible (part et plafond)', messagePauseQuota(m));
// Faille 8 (03/12) : une erreur SQL de mesure n'est jamais « 0 jeton » : elle vaut dépassement (pause).
{ const casse = { raw: { prepare: () => { throw new Error('no such column: neufs'); } } };
  const me = mesurerQuotaEvolution(casse, { maintenant, reglage: {} });
  vrai(jetonsRuns(casse, { depuis: 'x' }) === null && me.depasse === true && /impossible/.test(me.erreur) && /pause/.test(messagePauseQuota(me)), 'erreur SQL de mesure : dépassement (pause), message clair', JSON.stringify(me)); }

// ---------- 3. Pilote : pause, un seul message, reprise ----------
console.log('Pilote');
const p1 = P.passage({ origine: 'test' });
vrai(p1.rien && /part de quota d'Évolution dépassée/.test(p1.info) && !p1.lances, 'passage de nuit : aucun chantier lancé, raison donnée', JSON.stringify(p1));
const fil = P.etat().fil_mise_en_service;
const msgs = () => db.listMessages(fil).filter(x => /Évolution en pause \(part de quota\)/.test(x.content));
vrai(fil && msgs().length === 1, 'un message dans « Évolution — mises en service »', fil);
P.tick(); P.passage({ origine: 'test' }); P.tick();
vrai(msgs().length === 1, 'ticks et passages suivants : toujours un seul message');
const e1 = P.etat();
vrai(e1.quota && e1.quota.pause === true && e1.quota.part > 0.3 && /33\.3 %/.test(e1.quota.resume), 'etat() : part, plafond, pause', JSON.stringify(e1.quota));
run({ p: 'autre', out: 20e6 }); // l’utilisateur travaille beaucoup ailleurs : la part retombe à 3 / 29 ≈ 10 %
P.tick();
const e2 = P.etat();
vrai(e2.quota.pause === false && e2.quota.part < 0.15, 'part redescendue : pause levée seule', JSON.stringify(e2.quota));
const p2 = P.passage({ origine: 'test' });
vrai(p2.lances?.length >= 1, 'passage suivant : un chantier relancé', JSON.stringify(p2));
// Boucle coupée : aucune mesure ni message.
const Pc = createPiloteEvolution({ db, runner, autoAm, root: dir, chantiers: { assurer: () => null }, reglages: () => ({ autonome: false, quota: { part_max: 0.01, plancher_jetons: 0 } }), maintenant: () => maintenant, executer: () => ({ code: 0, sortie: '' }) });
const avant = db.listMessages(fil).length; Pc.tick();
vrai(db.listMessages(fil).length === avant, 'boucle coupée : pas de message de pause');

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
