// Preuves des routines suivi / extraire-faits (03/12/2026, fix/taches-quotidiennes) : le serveur note les lectures
// (chercher_conversations) et les faits privés (ranger_fait_prive), relance l'agent sur ce qui manque, et donne le relevé
// au vérificateur. Pur + dossier jetable ; aucun modèle.
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attendus, fusionner, createPreuvesRoutines } from '../server/preuves-routines.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 600)}` : ''); } };
const ROOT = join(import.meta.dirname, '..');

// Consignes au format exact des routines (server/routines.mjs).
const cExtraire = `Applique la skill…\n\n## Conversations à lire (2, au plus 15 par nuit)\n` +
  `- Tri des téléchargements · claude-code/pc · fil « claude-code/pc|abc123 » · 40 messages de l’utilisateur · /mnt/nas/Brut/conversations/x.jsonl\n` +
  `- Oral d'anglais · jacquard · fil « jacquard|36d700ce » · nouveaux messages après 2026-12-02T10:00:00Z seulement · /mnt/nas/Brut/conversations/y.jsonl\n\nLire un fil…`;
const cSuivi = `Tiens le journal…\n\n## Nouveautés de Brut depuis le dernier passage\n- /mnt/nas/Brut/conversations/jacquard/2026/12/341867dc.jsonl lignes 1 à 120\n- /mnt/nas/Brut/notes vocales/2026-12-02.md lignes 5 à 9\n\nLire ces lignes…`;

console.log('Lecture de la consigne');
const a1 = attendus(cExtraire), a2 = attendus(cSuivi);
vrai(a1.length === 2 && a1[0].type === 'fil' && a1[0].cle === 'claude-code/pc|abc123' && a1[1].cle === 'jacquard|36d700ce', 'extraire-faits : les fils de la liste', JSON.stringify(a1));
vrai(a2.length === 2 && a2[0].type === 'fichier' && a2[0].de === 1 && a2[0].a === 120 && a2[1].cle === '/mnt/nas/Brut/notes vocales/2026-12-02.md', 'suivi : fichiers et plages de lignes (chemin avec espace compris)', JSON.stringify(a2));
vrai(attendus('Rien à lire ici.').length === 0, 'consigne sans liste : rien d’attendu');
vrai(JSON.stringify(fusionner([[0, 9], [10, 19], [30, 39], [5, 12]])) === '[[0,19],[30,39]]', 'union des plages lues');

const dir = mkdtempSync(join(tmpdir(), 'jacquard-preuves-'));
try {
  const P = createPreuvesRoutines({ dataDir: dir });
  const t1 = { id: 43, consigne: cExtraire };
  console.log('extraire-faits');
  vrai(/pas ouverte/.test(P.relance(t1)) && /abc123/.test(P.relance(t1)), 'rien lu : relance qui nomme chaque fil');
  P.lectureFil(43, 'claude-code/pc|abc123', { decalage: 0, n: 25, total: 40, auteur: 'proprio' });
  let b = P.bilan(t1);
  vrai(b.manquants.length === 2 && /25\/40 messages lus : reprendre avec decalage = 25/.test(b.manquants[0].reste), 'lecture partielle : reste précis (decalage)', JSON.stringify(b.manquants));
  P.lectureFil(43, 'claude-code/pc|abc123', { decalage: 25, n: 15, total: 40 });
  P.lectureFil(43, 'jacquard|36d700ce', { n: 0, total: 0, auteur: 'proprio', apres: '2026-12-31T00:00:00Z' });
  vrai(P.bilan(t1).manquants.length === 2, 'les pages de filtres différents ne complètent aucune source');
  P.lectureFil(43, 'claude-code/pc|abc123', { decalage: 25, n: 15, total: 40, auteur: 'proprio' });
  P.lectureFil(43, 'jacquard|36d700ce', { decalage: 0, n: 0, total: 0, auteur: 'proprio', apres: '2026-12-02T10:00:00Z' });
  b = P.bilan(t1);
  vrai(!b.manquants.length && b.lus.length === 2 && P.relance(t1) === null, 'tout lu (dont un fil sans message nouveau) : pas de relance', JSON.stringify(b));
  P.lectureFil(43, 'jacquard|36d700ce', { decalage: 1, n: 1, total: 2, auteur: 'proprio', apres: '2026-12-02T10:00:00Z' });
  vrai(P.bilan(t1).manquants.length === 1, 'une preuve de source vide ne cache pas une pagination devenue incomplète');
  P.lectureFil(43, 'jacquard|36d700ce', { decalage: 0, n: 1, total: 2, auteur: 'proprio', apres: '2026-12-02T10:00:00Z' });
  P.faitPrive(43); P.faitPrive(43);
  const r = P.releve(t1);
  vrai(/2\/2 source\(s\) lue\(s\) en entier/.test(r) && /40\/40 messages \(proprio\)/.test(r) && /ranger_fait_prive : 2/.test(r), 'relevé : lectures complètes et 2 faits privés comptés', r);
  vrai(/ce relevé fait foi/.test(r) && /filtre « messages de l’utilisateur »/.test(r), 'relevé : dit au vérificateur ce qu’il ne peut pas voir et que le filtre est voulu');
  vrai(!/abc123.*:.*[a-z]{20}/.test(readFileSync(join(dir, 'preuves-routines', '43.json'), 'utf8')) && !/fait/.test(readFileSync(join(dir, 'preuves-routines', '43.json'), 'utf8')), 'fichier de preuves : des comptes et des clés, aucun contenu');
  console.log('suivi');
  const t2 = { id: 42, consigne: cSuivi };
  P.lectureFichier(42, '/mnt/nas/Brut/conversations/jacquard/2026/12/341867dc.jsonl', { de: 1, a: 60 });
  b = P.bilan(t2);
  vrai(b.manquants.length === 2 && /jusqu'à la ligne 60 : reprendre avec de_ligne = 61/.test(b.manquants[0].reste) && /pas ouvert/.test(b.manquants[1].reste), 'fichier lu à moitié : reprise à la bonne ligne ; fichier non ouvert signalé', JSON.stringify(b.manquants));
  P.lectureFichier(42, '/mnt/nas/Brut/conversations/jacquard/2026/12/341867dc.jsonl', { de: 61, a: 120 });
  P.lectureFichier(42, '/mnt/nas/Brut/notes vocales/2026-12-02.md', { de: 5, a: 9 });
  vrai(P.relance(t2) === null && /2\/2/.test(P.releve(t2)) && /ranger_fait_prive : 0/.test(P.releve(t2)), 'suivi complet ; 0 fait privé compté (rien d’inventé)');
  vrai(P.bilan({ id: 99, consigne: cSuivi }).manquants.length === 2, 'les preuves sont par tâche (une autre tâche ne profite pas des lectures)');
  console.log('Compte des faits par le serveur');
  const J = join(dir, 'Suivi', 'journal'), PR = join(dir, 'Suivi', '_propositions');
  mkdirSync(J, { recursive: true }); mkdirSync(PR, { recursive: true });
  writeFileSync(join(J, '2026-12.md'), '# Journal — 2026-12\n[N1 libre] 2026-12-01 · ancien · source : a#L1\n');
  writeFileSync(join(J, '2026-11.md'), '# Journal — 2026-11\n');
  P.instantane(42, [J, PR]);
  appendFileSync(join(J, '2026-12.md'), '[N1 libre] 2026-12-02 · a · source : b#L2\n[N2 perso] 2026-12-02 · b · source : b#L3\n[N1 libre] 2026-12-02 · c · source : b#L4\n');
  appendFileSync(join(J, '2026-11.md'), '[N2 perso] 2026-11-30 · d · source : c#L9\n');
  writeFileSync(join(PR, '2026-12-03.md'), '- [N1 libre] proposition · source : b#L5\n');
  const aj = P.ajouts(42);
  vrai(aj.n1 === 3 && aj.n2 === 2 && aj.fichiers.length === 3, 'lignes ajoutées pendant la tâche : 3 N1, 2 N2 (journal des deux mois + propositions), l’ancienne ligne ignorée', JSON.stringify(aj));
  vrai(/3 \[N1 libre\], 2 \[N2 perso\]/.test(P.releve(t2)) && /Ce compte fait foi/.test(P.releve(t2)), 'relevé : compte du serveur, qui fait foi sur la ligne finale de l’agent');
  vrai(P.ajouts(43) === null, 'sans instantané : pas de compte inventé');
} finally { rmSync(dir, { recursive: true, force: true }); }

console.log('Câblage');
const src = f => readFileSync(join(ROOT, f), 'utf8');
const ra = src('server/routes-agents.mjs'), rn = src('server/runner.mjs'), rm = src('server/routines.mjs');
vrai(/preuvesDe\(ROOT\)\.lectureFil\(/.test(ra) && /preuvesDe\(ROOT\)\.lectureFichier\(/.test(ra) && /preuvesDe\(ROOT\)\.faitPrive\(/.test(ra), 'routes : lectures (fil, fichier) et faits privés notés par le serveur');
vrai(/preuvesRoutines\.relance\(/.test(rn) && /RELANCES_PREUVES/.test(rn) && /releveServeur: estRoutineSuivi/.test(rn) && /releve\.push\(releveServeur\)/.test(rn), 'runner : relance ciblée avant vérification, relevé donné au vérificateur');
vrai(rn.includes('const routineSuivi = !!task_id && lecturePriveePermise') && rn.includes("routineSuivi ? ['Bash', ...OUTILS_RETIRES_ROUTINES") && rn.includes("OUTILS_RETIRES_ROUTINES = ['executer_script', 'executer_code']") && rn.includes('routineSuivi ? OUTILS_RETIRES_ROUTINES'), 'runner : ni Bash ni executer_script / executer_code pour ces routines (deny natif + outils MCP retirés)');
vrai(rm.split('instantaneSuivi(t.id)').length - 1 === 2, 'routines : instantané de Suivi au lancement des deux routines');
vrai((rm.match(/Faits N3 \(privés\) : l'outil ranger_fait_prive/g) || []).length === 2 && /une lecture par script ou par Read ne compte pas/.test(rm), 'routines : N3 par ranger_fait_prive, lectures par chercher_conversations');
vrai(/'ranger_fait_prive'/.test(src('server/mcp.mjs').match(/const BASE = \[[^\]]+\]/)?.[0] || '') && /'chercher_conversations'/.test(src('server/mcp.mjs').match(/const BASE = \[[^\]]+\]/)?.[0] || ''), 'outils de base des fils et tâches : ranger_fait_prive et chercher_conversations');

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
