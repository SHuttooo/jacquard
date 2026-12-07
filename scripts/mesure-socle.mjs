// Mesure statique du socle par rôle (audit des conversations, 27/11) : ce que Jacquard ajoute à chaque session, sans
// appeler de modèle. Pour chaque rôle : prompt système de Jacquard, bloc de session (1er message) et définitions des
// outils MCP de Jacquard (nom + description + schéma, tels que tools/list les donne).
//   node scripts/mesure-socle.mjs [--json] [--compact]   (--modes : outils par rôle en mode complet / compact / differe / local)
// Ne compte PAS : le prompt système et les outils intégrés de Claude Code, le profil réel de l’utilisateur (≤ 1 800 car.,
// absent ici), l'historique du fil. Estimation tokens ≈ caractères / 3,5 (texte français + JSON).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { openDb } from '../server/db.mjs';
import { createContexte } from '../server/contexte.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const tok = c => Math.round(c / 3.5);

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

export async function mesurerSocle({ envOutils = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-socle-'));
  try {
    const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
    const db = openDb(join(dir, 'jacquard.db'));
    db.raw.exec(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, identifiant TEXT, nom TEXT, role TEXT, personne TEXT, hash TEXT, racine TEXT, profil TEXT, actif INTEGER, plafond_tokens INTEGER, created_at TEXT)`);
    db.raw.prepare(`INSERT OR IGNORE INTO users(id, identifiant, nom, personne, created_at) VALUES ('proprio', 'proprio', 'L’utilisateur', 'moi', ?)`).run(new Date().toISOString());
    db.raw.prepare(`UPDATE projects SET owner_id = 'proprio' WHERE id = 'jacquard'`).run();
    const sous = db.createProject({ name: 'Cours M2', parent_id: 'jacquard', niveau: 'edition', owner_id: 'proprio' });
    const code = db.createProject({ name: 'Code', parent_id: 'jacquard', kind: 'code', niveau: 'execution', owner_id: 'proprio' });
    for (let i = 0; i < 20; i++) db.createProject({ name: `Projet ${i}`, parent_id: 'jacquard', but: 'Un projet de l’utilisateur avec un but décrit en une phrase moyenne.', owner_id: 'proprio' });
    const contexte = createContexte({ root: ROOT, projetsDir: join(dir, 'projets'), db, getRegles: () => regles });
    const cas = [
      { role: 'coordination', nom: 'Conversation principale (coordinateur)', projet: 'jacquard', kind: 'coordinateur', niveau: 'execution' },
      { role: 'patron', nom: 'Fil direct sous Jacquard (patron, tous les outils)', projet: 'jacquard', kind: 'fil', niveau: 'execution' },
      { role: 'pilote', nom: 'Pilote d\'un projet', projet: sous.id, kind: 'coordinateur', niveau: 'edition' },
      { role: 'fil', nom: 'Fil d\'un projet', projet: sous.id, kind: 'fil', niveau: 'edition' },
      { role: 'code', nom: 'Fil d\'un projet de code', projet: code.id, kind: 'fil', niveau: 'execution' },
    ];
    const out = [];
    for (const c of cas) {
      const sys = contexte.systemPrompt({ project_id: c.projet, niveau: c.niveau, incognito: false, threadKind: c.kind });
      const bloc = contexte.blocSession({ project_id: c.projet, niveau: c.niveau, incognito: false, threadKind: c.kind });
      const outils = await outilsDuRole(c.role, envOutils);
      const carOutils = JSON.stringify(outils).length;
      const desc = outils.reduce((n, t) => n + String(t.description || '').length, 0);
      const plusLongs = [...outils].sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length).slice(0, 5).map(t => `${t.name} ${JSON.stringify(t).length}`);
      out.push({ ...c, car_systeme: sys.length, car_bloc: bloc.length, nb_outils: outils.length, car_outils: carOutils, car_descriptions: desc, total_car: sys.length + bloc.length + carOutils, tokens_estimes: tok(sys.length + bloc.length + carOutils), outils_plus_longs: plusLongs });
    }
    return out;
  } finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
}

// Comparaison des modes d'outils (lot 2) : complet (tout décrit), compact (socle du 29/11), differe (essentiels + catalogue).
export async function comparerModes() {
  const roles = ['coordination', 'patron', 'pilote', 'pilote_code', 'fil', 'code', 'plan', 'auditeur'];
  const modes = { complet: { JACQUARD_OUTILS_MODE: 'complet' }, compact: { JACQUARD_OUTILS_MODE: 'compact' }, differe: { JACQUARD_OUTILS_MODE: 'differe' },
    // Modèle local (Qwen à 32 k) : même pont que server/outils-jacquard-local.mjs (essentiels réduits).
    local: { JACQUARD_OUTILS_MODE: 'differe', JACQUARD_OUTILS_ESSENTIELS: 'demander_a_utilisateur,lire_memoire,lire_skill' } };
  const out = [];
  for (const role of roles) {
    const l = { role };
    for (const [m, env] of Object.entries(modes)) { const o = await outilsDuRole(role, env); l[m] = { nb: o.length, car: JSON.stringify(o).length, tokens: tok(JSON.stringify(o).length) }; }
    out.push(l);
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--modes')) {
    const r = await comparerModes();
    if (process.argv.includes('--json')) console.log(JSON.stringify(r, null, 2));
    else {
      console.log('Définitions des outils MCP de Jacquard par rôle et par mode (nb outils listés · tokens ≈ car. / 3,5)');
      console.log('rôle'.padEnd(14), ...['complet', 'compact', 'differe', 'local'].map(m => m.padStart(16)), '  gain differe/compact');
      for (const x of r) console.log(x.role.padEnd(14), ...['complet', 'compact', 'differe', 'local'].map(m => `${x[m].nb} · ${x[m].tokens}`.padStart(16)), `  -${Math.round(100 - 100 * x.differe.car / x.compact.car)} %`);
    }
    process.exit(0);
  }
  const r = await mesurerSocle({ envOutils: process.argv.includes('--compact') ? { JACQUARD_OUTILS_MODE: 'compact' } : {} });
  if (process.argv.includes('--json')) console.log(JSON.stringify(r, null, 2));
  else {
    console.log('Socle ajouté par Jacquard par rôle (caractères ; tokens ≈ car. / 3,5 ; hors Claude Code, profil réel et historique)');
    for (const x of r) console.log(`- ${x.nom.padEnd(50)} système ${String(x.car_systeme).padStart(6)} · bloc ${String(x.car_bloc).padStart(5)} · outils ${String(x.nb_outils).padStart(2)} = ${String(x.car_outils).padStart(6)} · total ${String(x.total_car).padStart(6)} car. ≈ ${x.tokens_estimes} tokens\n    outils les plus longs : ${x.outils_plus_longs.join(', ')}`);
  }
  process.exit(0);
}
