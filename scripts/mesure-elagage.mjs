// Mesure (lecture seule) du gain de l'élagage des sorties d'outils sur de VRAIS fils : copie de jacquard.db et dossier
// .claude des comptes. Rien n'est écrit (analyse seule).
// Usage : node scripts/mesure-elagage.mjs <copie-jacquard.db> <racine-home-claude> [protegerTokens=40000]
import { DatabaseSync } from 'node:sqlite';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { trouverSessionClaude, analyserSessionClaude } from '../server/elagage.mjs';

const [dbPath, racine, prot] = process.argv.slice(2);
if (!dbPath || !racine) { console.error('usage : mesure-elagage.mjs <db> <racine> [protegerTokens]'); process.exit(2); }
const protegerTokens = Number(prot) || 40000;
const db = new DatabaseSync(dbPath, { readOnly: true });
const rows = db.prepare(`SELECT ps.thread_id, ps.provider, ps.session_id, t.title, t.contexte_tokens FROM provider_sessions ps LEFT JOIN threads t ON t.id = ps.thread_id`).all();
const sorties = [];
for (const r of rows) {
  const f = trouverSessionClaude(racine, r.session_id);
  if (!f) continue;
  const a = analyserSessionClaude(f, { protegerTokens });
  sorties.push({ fil: String(r.thread_id).slice(0, 8), titre: String(r.title || '').slice(0, 34), sorties: a.nb_sorties, total_k: Math.round(a.total_tokens / 1000), gain_k: Math.round(a.gain_tokens / 1000), elaguables: a.candidates.length, contexte_k: r.contexte_tokens ? Math.round(r.contexte_tokens / 1000) : null });
}
sorties.sort((x, y) => y.gain_k - x.gain_k);
console.table(sorties.slice(0, 15));
const sel = sorties.filter(x => x.gain_k >= 20);
console.log(`sessions Claude retrouvées : ${sorties.length}/${rows.length} ; dont gain >= 20 k tokens (seuil de déclenchement) : ${sel.length}`);
console.log(`total sorties d'outils : ${sorties.reduce((n, x) => n + x.total_k, 0)} k tokens ; élagables (hors ${protegerTokens / 1000} k récents) : ${sorties.reduce((n, x) => n + x.gain_k, 0)} k ; sur les fils déclenchés : ${sel.reduce((n, x) => n + x.gain_k, 0)} k`);

// Toutes les sessions Claude Code du compte (y compris celles dont le fil a été compacté depuis : lignes provider_sessions effacées).
const base = join(racine, '.claude', 'projects');
const toutes = [];
for (const d of readdirSync(base)) {
  let fs_; try { fs_ = readdirSync(join(base, d)); } catch { continue; }
  for (const f of fs_) if (f.endsWith('.jsonl')) {
    const p = join(base, d, f);
    try {
      const a = analyserSessionClaude(p, { protegerTokens });
      const msgCar = a.recs.reduce((n, o) => n + (o?.message ? JSON.stringify(o.message).length : 0), 0);
      toutes.push({ session: f.slice(0, 8), dossier: d.slice(-28), sorties: a.nb_sorties, total_k: Math.round(a.total_tokens / 1000), part_sorties_pct: msgCar ? Math.round(100 * a.total_tokens * 3.5 / msgCar) : 0, gain_k: Math.round(a.gain_tokens / 1000), ko: Math.round(a.taille_octets / 1024) });
    } catch {}
  }
}
toutes.sort((x, y) => y.gain_k - x.gain_k);
console.log('TOUTES les sessions Claude Code du compte (', toutes.length, ') — 12 plus gros gains :');
console.table(toutes.slice(0, 12));
const decl = toutes.filter(x => x.gain_k >= 20);
console.log(`sessions avec gain >= 20 k tokens : ${decl.length}/${toutes.length} ; gain cumulé de celles-ci : ${decl.reduce((n, x) => n + x.gain_k, 0)} k tokens sur ${decl.reduce((n, x) => n + x.total_k, 0)} k de sorties`);
