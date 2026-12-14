// Départ sur base figée, reprise d'un conflit et sérialisation des intégrations dans un vrai dépôt jetable.
// Dépôt git, base et dossiers jetables, aucun modèle, aucun réseau.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createPiloteEvolution } from '../server/pilote-evolution.mjs';
import { createIntegrationNext, lireNextGit } from '../server/integration-next.mjs';
import { createChantiers, ENV_GIT_AGENT } from '../server/chantiers.mjs';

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
  g(['checkout', '-q', '-b', 'next']); writeFileSync(join(root, 'server', 'groupe.mjs'), 'export const g = 1;\n'); g(['add', '-A']); g(['commit', '-qm', 'groupe en test']);
  const b0 = g(['rev-parse', 'HEAD']);
  const ln = lireNextGit(root);
  vrai(ln?.sha === b0 && Number.isFinite(ln.t) && Math.abs(ln.t - Date.now()) < 5 * MIN, 'lecture réelle : commit de next et heure de son dernier mouvement (reflog git)', JSON.stringify(ln));

  g(['checkout', '-q', 'master']);
  const nextDir = join(dir, 'next');
  g(['worktree', 'add', '-q', nextDir, 'next']);
  const db = openDb(join(dir, 'pilote.db'));
  db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
  const fiche = { id: 'fffffffff001', gravite: 'genant', titre: 'Routine en échec dans le Suivi', statut: 'nouveau', occurrences: 1 };
  const autoAm = { fiches: () => [fiche], suivreFiche: (_, o) => { fiche.statut = o.statut; return { ok: true }; } };
  const S = { t: ln.t + MIN, journal: [] };
  const chantiers = createChantiers({ root, nextDir });
  const integration = createIntegrationNext({ root, maintenant: () => S.t });
  const P = createPiloteEvolution({ db, runner: { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() }, autoAm, root, chantiers,
    charge: { etat: () => ({ libre: true }) }, integration, recalerFileNext: false,
    maintenant: () => S.t, journal: x => S.journal.push(x),
    reglages: () => ({ simultanes: 1, intervalle_h: 2, quota: { part_max: 1, plancher_jetons: 1e12 } }) });
  const commettre = (cwd, fichier, contenu) => {
    writeFileSync(join(cwd, 'server', fichier), contenu);
    g(['add', '-A'], cwd);
    g(['commit', '-qm', fichier], cwd);
    return g(['rev-parse', 'HEAD'], cwd);
  };

  console.log('B. Le calme ne bloque que l’intégration');
  const passage = P.passage({ origine: 'routine' });
  const lance = passage.lances?.[0];
  vrai(lance?.base === b0 && P.lot(lance.lot).base === b0, 'next a bougé il y a une minute : départ sur le SHA exact', JSON.stringify(passage));
  if (!lance) throw new Error('lot absent');
  vrai(S.journal.some(x => x.includes(`lot lancé sur la base ${b0}`)), 'journal de départ avec la base complète');
  const source = chantiers.dirDe(lance.thread_id);
  const pointe = commettre(source, 'outil.mjs', 'export const v = 2;\n');
  db.raw.prepare("UPDATE evolution_lots SET etat = 'vert' WHERE id = ?").run(lance.lot);
  await P.livrer({ id: lance.lot });
  vrai(P.lot(lance.lot).etat === 'vert' && /intégration reportée/.test(P.lot(lance.lot).erreur), 'le lot vert attend le calme, sans écrire dans next');
  vrai(g(['rev-parse', 'next']) === b0, 'next intact pendant le report');

  console.log('C. Conflit au recalage : le même correctif est repris sur la nouvelle base');
  const nouvelleBase = commettre(nextDir, 'outil.mjs', 'export const v = 3;\n');
  S.t += 12 * MIN;
  const enConflit = await P.livrer({ id: lance.lot });
  vrai(enConflit?.etat === 'a_refaire' && /outil.mjs/.test(enConflit.erreur), 'conflit signalé avec le fichier');
  vrai(g(['rev-parse', 'HEAD'], source) === pointe && g(['rev-parse', 'next']) === nouvelleBase, 'le correctif original et next restent intacts');
  S.t += 5 * MIN;
  const compterReprises = () => db.raw.prepare('SELECT COUNT(*) n FROM evolution_lots WHERE fiche = ? AND id > ?').get(fiche.id, lance.lot).n;
  db.raw.exec(`CREATE TRIGGER interrompre_reprise BEFORE UPDATE ON evolution_etat
    WHEN OLD.k = 'relances_base' AND NEW.v = '[]'
    BEGIN SELECT RAISE(ABORT, 'interruption avant retrait de la file'); END`);
  P.retenterApresCharge();
  vrai(compterReprises() === 0, 'interruption avant retrait : aucun lot de reprise persistant');
  db.raw.exec('DROP TRIGGER interrompre_reprise');
  const reprise = P.passage({ origine: 'test-redemarrage' })?.lances?.[0];
  vrai(compterReprises() === 1, 'nouveau passage après interruption : un seul lot de reprise');
  vrai(reprise?.relance_de === lance.lot && reprise.base === nouvelleBase, 'la reprise part sur la nouvelle base');
  vrai(reprise && JSON.stringify(db.getTask(reprise.task_id)).includes(`git diff ${b0}..${pointe}`), 'consigne de reprise avec la plage du correctif conservé');

  console.log('D. Deux intégrations ne peuvent pas écrire next en même temps');
  const premier = chantiers.assurer('premier', { fige: true });
  const second = chantiers.assurer('second', { fige: true });
  commettre(premier.dir, 'premier.mjs', 'export const premier = 1;\n');
  commettre(second.dir, 'second.mjs', 'export const second = 1;\n');
  const dernier = commettre(nextDir, 'independant.mjs', 'export const independant = 1;\n');
  let liberer, signaler;
  const bloque = new Promise(resolve => { liberer = resolve; });
  const entre = new Promise(resolve => { signaler = resolve; });
  let secondCommence = false;
  const p1 = chantiers.livrer('premier', { base: premier.base, verifierRecalage: async () => { signaler(); await bloque; return { ok: true }; } });
  const p2 = chantiers.livrer('second', { base: second.base, verifierRecalage: () => { secondCommence = true; return { ok: true }; } });
  await Promise.race([entre, p1]);
  vrai(!secondCommence && g(['rev-parse', 'next']) === dernier, 'le second attend la validation du premier');
  liberer();
  const [un, deux] = await Promise.all([p1, p2]);
  vrai(un.ok && deux.ok && un.next_apres === deux.next_avant && deux.recalage?.a.startsWith(un.next_apres), 'le second est recalé sur le résultat du premier');
  vrai(/premier.mjs/.test(g(['ls-tree', '-r', '--name-only', 'next'])) && /second.mjs/.test(g(['ls-tree', '-r', '--name-only', 'next'])), 'les deux correctifs sont présents dans next');
} catch (e) { ko++; console.log('  ÉCHEC exception', e?.stack || e); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
