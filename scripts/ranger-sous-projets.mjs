// Range les sous-projets DANS le dossier de leur projet parent (01/12/2026, accord de l’utilisateur : « tout en arbre »).
//   projets/cours-robotique  →  projets/ecole-demo/projets/cours-robotique
// Rien n'est supprimé : le dossier est déplacé (même disque) et un lien est laissé à l'ancien endroit, pour que les anciens
// chemins (liens dans les messages, sessions de Claude Code) marchent encore. Les sessions de Claude Code de ces projets
// sont reliées au nouveau chemin (lien dans ~/.claude/projects) : les fils reprennent leur session.
// Sans --oui : montre seulement ce qui serait fait. À lancer DANS le conteneur jacquard, depuis /app :
//   node scripts/ranger-sous-projets.mjs [--oui]
import { existsSync, lstatSync, mkdirSync, renameSync, symlinkSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import YAML from 'yaml';
import { readFileSync } from 'node:fs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const oui = process.argv.includes('--oui');
const conf = (() => { try { return YAML.parse(readFileSync(join(ROOT, 'config', 'jacquard.yaml'), 'utf8')) || {}; } catch { return {}; } })();
const local = (() => { try { return YAML.parse(readFileSync(join(ROOT, 'config', 'local.yaml'), 'utf8')) || {}; } catch { return {}; } })();
const abs = p => (p.startsWith('/') ? p : join(ROOT, p));
const chercher = o => { if (!o || typeof o !== 'object') return null; if (typeof o.dossier_projets === 'string') return o.dossier_projets; for (const v of Object.values(o)) { const r = chercher(v); if (r) return r; } return null; };
const projetsDir = process.env.JACQUARD_PROJETS || abs(chercher(local) || conf.dossier_projets || 'data/projets');
const db = new DatabaseSync(process.env.JACQUARD_DB || join(ROOT, 'data', 'jacquard.db'), { readOnly: true });
const P = new Map(db.prepare(`SELECT id, name, parent_id, dossier FROM projects`).all().map(p => [p.id, p]));
const claudeProjets = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');
const nomClaude = chemin => chemin.replace(/[^a-zA-Z0-9]/g, '-');

function cible(id, n = 0) {
  const p = P.get(id), parent = p?.parent_id ? P.get(p.parent_id) : null;
  if (!parent || !parent.parent_id || n > 8) return join(projetsDir, id);
  return join(parent.dossier || cible(parent.id, n + 1), 'projets', id);
}
// Les parents d'abord (un sous-sous-projet suit son parent déjà rangé).
const profondeur = id => { let d = 0, p = P.get(id); while (p?.parent_id && d < 9) { d++; p = P.get(p.parent_id); } return d; };
const liste = [...P.values()].filter(p => !p.dossier).sort((a, b) => profondeur(a.id) - profondeur(b.id));
let n = 0;
for (const p of liste) {
  const plat = join(projetsDir, p.id), range = cible(p.id);
  if (range === plat || !existsSync(plat) || lstatSync(plat).isSymbolicLink() || existsSync(range)) continue;
  n++;
  console.log(`${oui ? 'RANGE' : 'rangerait'} : ${p.name} (${p.id})\n   ${plat}\n → ${range}`);
  const sessions = existsSync(claudeProjets) ? readdirSync(claudeProjets).filter(d => d === nomClaude(plat) || d.startsWith(nomClaude(plat) + '-fils-')) : [];
  for (const s of sessions) console.log(`   sessions Claude : ${s} → ${nomClaude(range) + s.slice(nomClaude(plat).length)}`);
  if (!oui) continue;
  mkdirSync(dirname(range), { recursive: true });
  renameSync(plat, range);
  symlinkSync(range, plat);
  for (const s of sessions) { const nv = join(claudeProjets, nomClaude(range) + s.slice(nomClaude(plat).length)); if (!existsSync(nv)) symlinkSync(join(claudeProjets, s), nv); }
}
console.log(n ? `${n} sous-projet(s) ${oui ? 'rangé(s)' : 'à ranger (relance avec --oui)'}` : 'rien à ranger');
