// voir_image connu du garde (02/12, « ok noyau voir_image garde.mjs ») : l'outil de lecture d'une image n'est plus refusé
// comme « outil Jacquard inconnu », et le garde reste fermé aux outils vraiment inconnus.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
mkdirSync(join(ROOT, 'data'), { recursive: true });
const W = mkdtempSync(join(ROOT, 'data', 'essai-garde-voir-image-'));
let ok = 0, ko = 0, n = 0;
const check = (nom, c, info = '') => { if (c) { ok++; console.log('OK   ', nom); } else { ko++; console.log('ÉCHEC', nom, String(info).slice(0, 300)); } };
function juger(tool, input, mode = 'patron') {
  // Objet ENV complet (sans hériter de process.env) : JACQUARD_LOG vide, aucun refus voulu ne va dans le vrai journal.
  const ENV = { PATH: process.env.PATH, HOME: W, JACQUARD_DIRS: W, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_ASKLOG: '', JACQUARD_SNAP: '', JACQUARD_ALLOW: '', JACQUARD_MODE: mode, JACQUARD_PERMISSIONS: 'classique' };
  const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name: tool, tool_input: input, cwd: W, tool_use_id: `toolu_vi${++n}` }), env: ENV, encoding: 'utf8', timeout: 60000 });
  let o = {}; try { o = JSON.parse(r.stdout || '{}').hookSpecificOutput || {}; } catch {}
  const d = o.permissionDecision;
  return { classe: r.status !== 0 ? 'erreur' : d === 'deny' ? 'interdit' : d === 'ask' ? 'accord' : 'libre', raison: String(o.permissionDecisionReason || r.stderr || '') };
}
const vi = juger('mcp__jacquard__voir_image', { chemin: join(W, 'photo.png'), question: 'que montre la photo ?' });
check('voir_image : accepté par le garde (lecture, sans carte)', vi.classe === 'libre', JSON.stringify(vi));
check('voir_image : plus jamais « outil Jacquard inconnu du garde »', !/inconnu du garde/.test(vi.raison), vi.raison);
const inc = juger('mcp__jacquard__outil_qui_n_existe_pas', { x: 1 });
check('Un outil vraiment inconnu reste refusé', inc.classe === 'interdit' && /inconnu du garde/.test(inc.raison), JSON.stringify(inc));
const br = juger('mcp__jacquard__brouillon', { action: 'lire' });
check('Les autres outils internes restent acceptés (brouillon)', br.classe === 'libre', JSON.stringify(br));
console.log(`\n[garde-voir-image] ${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
