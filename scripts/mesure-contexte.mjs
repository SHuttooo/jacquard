// Mesure du contexte de DÉPART d'un tour (03/12, test réel : Pilote de jacquard-next parti à ~234 k tokens, 9 min, 2,89 $ pour
// 10 lignes). Reconstruit avec le vrai code, sur une base jetable, ce que reçoit le PREMIER appel d'un tour Claude Code :
//   - prompt système de Jacquard (socle, rôle, règles ; server/contexte.mjs systemPrompt) ;
//   - bloc de session (fiche et mémoire du projet, 1er message d'une session neuve ; contexte.blocSession) ;
//   - outils MCP de Jacquard du rôle (tools/list réel de server/mcp.mjs, mode par défaut) ;
//   - outils natifs de Claude Code donnés au niveau (liste réelle de regles.yaml ; taille = ESTIMATION fixe, non mesurable
//     sans lancer Claude Code) et prompt de base de Claude Code (estimation fixe) ;
//   - skills (noms + descriptions des SKILL.md des dossiers donnés à l'agent, server/competences.mjs) ;
//   - historique du fil : session NEUVE (vue bornée de server/fil-contexte.mjs) ou session REPRISE (--resume : tout ce que
//     la session a accumulé ; ici le contexte mesuré au tour précédent, 234 k comme dans le rapport), avant et après la
//     reprise bornée (server/reprise-bornee.mjs).
// Aucun modèle appelé, aucun réseau. Tokens ≈ caractères / 3,5 (estimateur du dépôt, server/fil-contexte.mjs).
//   node scripts/mesure-contexte.mjs [--json] [--contexte 234000]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { openDb } from '../server/db.mjs';
import { createContexte } from '../server/contexte.mjs';
import { createCompetences } from '../server/competences.mjs';
import { createFilContexte, CAR_PAR_TOKEN } from '../server/fil-contexte.mjs';
import { decisionReprise } from '../server/reprise-bornee.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const tok = c => Math.round(c / CAR_PAR_TOKEN);

// Outils natifs de Claude Code : tokens par définition, ESTIMÉS (ordre de grandeur des définitions publiques de Claude Code ;
// PowerShell mesuré le 25/11 ≈ 3 900). Le prompt de base de Claude Code (avant --append-system-prompt-file) : ≈ 3 500.
export const NATIFS_ESTIMES = { Bash: 2800, PowerShell: 3900, Read: 500, Edit: 400, Write: 250, NotebookEdit: 350, Glob: 200, Grep: 700,
  WebSearch: 300, WebFetch: 350, TodoWrite: 2200, Task: 1500, Agent: 1500, TaskCreate: 400, TaskUpdate: 400, TaskList: 200, TaskGet: 200, Skill: 400, ToolSearch: 400 };
export const BASE_CLAUDE_CODE = 3500;

export async function outilsDuRole(role, envPlus = {}) {
  return new Promise(ok => {
    const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_ROLE: role, JACQUARD_URL: 'http://127.0.0.1:1', JACQUARD_TOKEN: 'x', ...envPlus }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    let buf = '';
    const fin = r => { try { p.kill(); } catch {} ok(r); };
    p.stdout.on('data', d => { buf += d; for (const l of buf.split('\n')) { try { const m = JSON.parse(l); if (m.id === 2) return fin(m.result.tools); } catch {} } });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
    setTimeout(() => fin([]), 10000);
  });
}

// Noms + descriptions des skills (seule partie dans le contexte ; le texte est lu à la demande par l'outil Skill).
function tailleSkills(dossiers) {
  let car = 0, nb = 0;
  for (const d of dossiers) {
    const sk = join(d, 'skills');
    if (!existsSync(sk)) continue;
    for (const n of readdirSync(sk)) {
      const f = join(sk, n, 'SKILL.md');
      if (!existsSync(f)) continue;
      const m = readFileSync(f, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (m) { car += m[1].length; nb++; }
    }
  }
  return { nb, car };
}

/**
 * Mesure par morceau, pour chaque cas. contexteRepris : contexte mesuré au tour précédent de la session reprise (234 k dans
 * le rapport). reglagesCompaction : section compaction de jacquard.yaml (reprise_bornee: false = comportement d'avant).
 */
export async function mesurerContexte({ contexteRepris = 234000, reglagesCompaction = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-contexte-'));
  try {
    const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
    const db = openDb(join(dir, 'jacquard.db'));
    db.raw.exec(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, identifiant TEXT, nom TEXT, role TEXT, personne TEXT, hash TEXT, racine TEXT, profil TEXT, actif INTEGER, plafond_tokens INTEGER, created_at TEXT)`);
    db.raw.prepare(`INSERT OR IGNORE INTO users(id, identifiant, nom, personne, created_at) VALUES ('proprio', 'proprio', 'L’utilisateur', 'moi', ?)`).run(new Date().toISOString());
    db.raw.prepare(`UPDATE projects SET owner_id = 'proprio' WHERE id = 'jacquard'`).run();
    // jacquard-next simulé : projet de code sous Jacquard, niveau exécution (comme sur le NAS).
    const next = db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', parent_id: 'jacquard', kind: 'code', niveau: 'execution', but: 'Faire évoluer Jacquard (code, interface, règles, architecture) dans la copie next, tester, puis demander à l’utilisateur la mise en service.', owner_id: 'proprio' });
    for (let i = 0; i < 20; i++) db.createProject({ name: `Projet ${i}`, parent_id: 'jacquard', but: 'Un projet de l’utilisateur avec un but décrit en une phrase moyenne.', owner_id: 'proprio' });
    const contexte = createContexte({ root: ROOT, projetsDir: join(dir, 'projets'), db, getRegles: () => regles });
    const competences = createCompetences({ root: ROOT, dataDir: dir, db, dossiersProjet: () => [] });
    const filCtx = createFilContexte({ db, getRegles: () => regles, resolveChain: () => [], contexte, emit: () => {}, logActivity: () => {}, reglages: () => reglagesCompaction, racineClaude: () => dir, dossierTmp: () => join(dir, 'tmp') });
    const provider = { id: 'claude', type: 'claude-cli', fenetre: 1000000 };
    const cas = [
      { role: 'pilote_code', nom: 'Pilote de jacquard-next (coordinateur)', projet: next.id, kind: 'coordinateur', niveau: 'execution', patron: false },
      { role: 'code', nom: 'Fil codeur de jacquard-next', projet: next.id, kind: 'fil', niveau: 'execution', patron: false },
      { role: 'coordination', nom: 'Conversation principale (Jacquard)', projet: 'jacquard', kind: 'coordinateur', niveau: 'execution', patron: true },
    ];
    const out = [];
    for (const c of cas) {
      // Fil simulé : 300 échanges (≈ 2 500 caractères chacun), comme un Pilote qui tourne depuis des jours.
      const th = db.createThread({ project_id: c.projet, title: c.nom, kind: c.kind });
      let dernier = 0;
      for (let i = 0; i < 300; i++) dernier = db.addMessage({ thread_id: th.id, role: i % 2 ? 'assistant' : 'user', author: i % 2 ? 'claude' : 'proprio', content: `Échange ${i} : ` + 'détail du travail, fichiers lus, commandes et résultats de tests. '.repeat(38) }).id;
      db.setProviderSession(th.id, 'claude', 'session-simulee', dernier);
      db.raw.prepare(`UPDATE threads SET contexte_tokens = ? WHERE id = ?`).run(contexteRepris, th.id);
      const thread = db.getThread(th.id);
      const sys = contexte.systemPrompt({ project_id: c.projet, niveau: c.niveau, incognito: false, threadKind: c.kind });
      const bloc = contexte.blocSession({ project_id: c.projet, niveau: c.niveau, incognito: false, threadKind: c.kind });
      const outils = await outilsDuRole(c.role);
      const carOutils = JSON.stringify(outils).length;
      const natifs = c.patron && c.kind === 'coordinateur' ? ['WebSearch', 'WebFetch'] : (regles.niveaux?.[c.niveau]?.outils || []).filter(o => o !== 'PowerShell' && !['TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet'].includes(o));
      const tokNatifs = natifs.reduce((n, o) => n + (NATIFS_ESTIMES[o] || 400), 0);
      const sk = c.patron && c.kind === 'coordinateur' ? { nb: 0, car: 0 } : tailleSkills(competences.dossiersAgent(c.projet));
      // Historique : session neuve (vue bornée) et session reprise (avant / après la reprise bornée).
      const cibles = filCtx.ciblesFil(thread, { provider, model: 'opus' });
      const tokVue = tok(filCtx.texteVue(filCtx.vue(thread.id), { budgetTokens: cibles.budgetVueTokens }).length);
      const sess = db.getProviderSession(thread.id, 'claude');
      const d = decisionReprise({ sess, contexteTokens: thread.contexte_tokens, cibles, reglages: reglagesCompaction });
      const socle = tok(sys.length) + tok(carOutils) + tokNatifs + BASE_CLAUDE_CODE + tok(sk.car);
      // Session reprise : le contexte mesuré au tour précédent contient déjà le socle ; l'historique = le reste.
      const tokHistorique = d.neuve || !sess ? tok(bloc.length) + tokVue : Math.max(0, contexteRepris - socle);
      const morceaux = {
        systeme_jacquard: tok(sys.length),
        bloc_session: d.neuve || !sess ? tok(bloc.length) : 0,
        outils_mcp_jacquard: tok(carOutils),
        outils_natifs_estimes: tokNatifs,
        base_claude_code_estimee: BASE_CLAUDE_CODE,
        skills: tok(sk.car),
        historique: d.neuve || !sess ? tokVue : tokHistorique,
      };
      out.push({ ...c, nb_outils_mcp: outils.length, outils_mcp: outils.map(t => t.name), natifs, nb_skills: sk.nb, seuil: cibles.seuil, passation: cibles.passation, budget_vue: cibles.budgetVueTokens,
        reprise: d.neuve ? 'session neuve (reprise bornée)' : 'session reprise (--resume)', raison: d.raison, morceaux, total: Object.values(morceaux).reduce((a, b) => a + b, 0) });
    }
    return out;
  } finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--contexte');
  const contexteRepris = i > 0 ? Number(process.argv[i + 1]) : 234000;
  const avant = await mesurerContexte({ contexteRepris, reglagesCompaction: { reprise_bornee: false } });
  const apres = await mesurerContexte({ contexteRepris });
  if (process.argv.includes('--json')) { console.log(JSON.stringify({ avant, apres }, null, 2)); process.exit(0); }
  console.log(`Contexte du PREMIER appel d'un tour (tokens ≈ car. / 3,5 ; session reprise mesurée à ${contexteRepris} au tour précédent ; Opus 1 M)`);
  const noms = Object.keys(avant[0].morceaux);
  for (let k = 0; k < avant.length; k++) {
    const a = avant[k], b = apres[k];
    console.log(`\n${a.nom} — rôle ${a.role}, ${a.nb_outils_mcp} outils MCP Jacquard, ${a.natifs.length} natifs, ${a.nb_skills} skills ; seuil ${a.seuil}, passation ${a.passation}, vue ${a.budget_vue}`);
    console.log(`  ${'morceau'.padEnd(26)} ${'avant'.padStart(8)} ${'après'.padStart(8)}`);
    for (const n of noms) console.log(`  ${n.padEnd(26)} ${String(a.morceaux[n]).padStart(8)} ${String(b.morceaux[n]).padStart(8)}`);
    console.log(`  ${'TOTAL'.padEnd(26)} ${String(a.total).padStart(8)} ${String(b.total).padStart(8)}   (avant : ${a.reprise} ; après : ${b.reprise} — ${b.raison})`);
  }
  process.exit(0);
}
