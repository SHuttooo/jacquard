// Mesures de coût sur la base en service (lecture seule), pour #54 (modèle par type de travail) et #23 (tour de la
// conversation principale). Sans appel de modèle.
//   node scripts/mesure-cout-tours.mjs modeles   [--db jacquard.db] [--jours 3] [--json]
//   node scripts/mesure-cout-tours.mjs principal [--db jacquard.db] [--jours 3] [--sessions ~/.claude/projects] [--json]
// modeles   : runs par type de fil et modèle (nombre, coût équivalent API), puis gain estimé des règles #54 rejouées sur les
//             mêmes tours (texte de la demande → genre léger → Sonnet/Haiku au lieu d'Opus ; choix explicites à part).
// principal : tours de la conversation principale (coordinateur du projet racine) : contexte, coût, cache réécrit
//             (sessions neuves ou préfixe changé), et composition du premier appel de la dernière session (système,
//             outils, historique), lue dans le fichier de session de Claude Code (api-request-shape).
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { genreTravail, classerDifficulte, PLAFOND_GENRE } from '../server/difficulte.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const CMD = args[0] || 'modeles';
const JOURS = Number(opt('jours', 3));
const db = new DatabaseSync(opt('db', '/app/data/jacquard.db'), { readOnly: true });
const depuis = new Date(Date.now() - JOURS * 86400e3).toISOString();
const r2 = x => Math.round((x || 0) * 100) / 100;
const json = args.includes('--json');

// Prix relatif des modèles Claude, tiré des données elles-mêmes (costUSD du CLI ÷ tokens pondérés : entrée 1, cache lu
// 0,1, cache écrit 1 h 2, cache écrit 5 min 1,25, sortie 5). Rend le prix de base par million de tokens d'entrée.
function prixDeBase() {
  const acc = {};
  for (const r of db.prepare(`SELECT model_usage_session FROM runs WHERE provider = 'claude' AND model_usage_session IS NOT NULL AND started_at > ?`).all(new Date(Date.now() - 14 * 86400e3).toISOString())) {
    let u; try { u = JSON.parse(r.model_usage_session); } catch { continue; }
    for (const [m, x] of Object.entries(u || {})) {
      const f = /opus/.test(m) ? 'opus' : /sonnet/.test(m) ? 'sonnet' : /haiku/.test(m) ? 'haiku' : null;
      if (!f || !x.costUSD) continue;
      const p = (x.inputTokens || 0) + 0.1 * (x.cacheReadInputTokens || 0) + 2 * (x.cacheCreationEphemeral1hInputTokens || 0) + 1.25 * (x.cacheCreationEphemeral5mInputTokens || 0) + 5 * (x.outputTokens || 0);
      if (p <= 0) continue;
      acc[f] = acc[f] || { usd: 0, p: 0 }; acc[f].usd += x.costUSD; acc[f].p += p;
    }
  }
  const prix = Object.fromEntries(Object.entries(acc).map(([f, a]) => [f, 1e6 * a.usd / a.p]));
  return { opus: prix.opus || 5, sonnet: prix.sonnet || 3, haiku: prix.haiku || 1 };
}
const famille = m => /opus/.test(m || '') ? 'opus' : /sonnet/.test(m || '') ? 'sonnet' : /haiku/.test(m || '') ? 'haiku' : String(m || '?');
const typeFil = r => r.tk === 'coordinateur' ? (r.parent_projet ? 'pilote' : 'principal') : r.tk === 'tache' || r.task_id ? 'tâche' : r.parent_thread_id ? 'sous-fil' : 'fil direct';

function modeles() {
  const runs = db.prepare(`SELECT r.id, r.thread_id, r.task_id, r.kind, r.provider, COALESCE(r.modele_exact, r.model) m, r.cost_equiv_usd usd, r.started_at,
      t.kind tk, t.parent_thread_id, t.choix_modele, p.parent_id parent_projet
    FROM runs r LEFT JOIN threads t ON t.id = r.thread_id LEFT JOIN projects p ON p.id = t.project_id
    WHERE r.started_at > ? AND r.kind IN ('chat', 'tache') AND r.input_tokens > 0`).all(depuis);
  const prix = prixDeBase();
  const parType = {};
  const derniereDemande = db.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'user' AND created_at <= ? ORDER BY id DESC LIMIT 1`);
  let total = 0, gain = 0, gainConsigne = 0; const exemples = []; const opusHorsCoord = {};
  for (const r of runs) {
    const ty = typeFil(r), f = r.provider === 'claude' ? famille(r.m) : `${r.provider}:${r.m || ''}`;
    const k = `${ty} · ${f}`;
    parType[k] = parType[k] || { type: ty, modele: f, tours: 0, usd: 0 };
    parType[k].tours++; parType[k].usd += r.usd || 0; total += r.usd || 0;
    // Règles #54 rejouées : Opus hors coordination, sur un tour dont la demande est d'un genre léger.
    if (r.provider !== 'claude' || f !== 'opus' || ty === 'principal' || ty === 'pilote' || !r.usd) continue;
    const texte = derniereDemande.get(r.thread_id, r.started_at)?.content || '';
    const g = genreTravail(texte);
    const titre = db.prepare('SELECT title FROM threads WHERE id = ?').get(r.thread_id)?.title || '';
    const o = opusHorsCoord[r.thread_id] = opusHorsCoord[r.thread_id] || { type: ty, titre: titre.slice(0, 70), choix: r.choix_modele || 'auto', genre: g || genreTravail(titre) || '-', niveau: classerDifficulte({ texte }).niveau, tours: 0, usd: 0 };
    o.tours++; o.usd = r2(o.usd + r.usd);
    // Genre reconnu dans la demande du tour, ou dans le titre du fil (le brief de lancer_fil / ouvrir_fil).
    const gg = g || genreTravail(titre);
    if (!gg) continue;
    const vers = PLAFOND_GENRE[gg] === 'simple' ? 'haiku' : 'sonnet';
    const g$ = r.usd * (1 - prix[vers] / prix.opus);
    // Choix explicite d'un agent (lancer_fil, ouvrir_fil) : désormais ramené par le serveur (opusEconome) ; compté à part.
    const explicite = r.choix_modele && !/auto$/.test(r.choix_modele);
    if (explicite) gainConsigne += g$; else gain += g$;
    if (exemples.length < 12) exemples.push({ type: ty, genre: gg, vers, explicite: !!explicite, usd: r2(r.usd), demande: texte.replace(/\s+/g, ' ').slice(0, 90) });
  }
  const lignes = Object.values(parType).map(x => ({ ...x, usd: r2(x.usd) })).sort((a, b) => b.usd - a.usd);
  return { jours: JOURS, total_usd: r2(total), prix_base_par_M: Object.fromEntries(Object.entries(prix).map(([k, v]) => [k, r2(v)])), par_type: lignes,
    gain_auto_usd: r2(gain), gain_choix_agent_ramene_usd: r2(gainConsigne), gain_pct: total ? Math.round(1000 * (gain + gainConsigne) / total) / 10 : 0, exemples, opus_hors_coordination: Object.values(opusHorsCoord).sort((a, b) => b.usd - a.usd) };
}

function principal() {
  const coord = db.prepare(`SELECT t.id FROM threads t JOIN projects p ON p.id = t.project_id WHERE t.kind = 'coordinateur' AND p.parent_id IS NULL AND p.id = 'jacquard'`).get();
  const runs = coord ? db.prepare(`SELECT id, session_id, started_at, contexte_tokens ctx, input_tokens, cache_tokens lu, cache_ecrit ecrit, output_tokens sortie, cost_equiv_usd usd FROM runs WHERE thread_id = ? AND kind = 'chat' AND provider = 'claude' AND input_tokens > 0 AND started_at > ? ORDER BY id`).all(coord.id, depuis) : [];
  const n = runs.length, moy = k => n ? Math.round(runs.reduce((a, r) => a + (r[k] || 0), 0) / n) : 0;
  const reecrits = runs.filter(r => (r.ecrit || 0) > 50000);
  const sessions = new Set(runs.map(r => r.session_id).filter(Boolean));
  const res = { jours: JOURS, tours: n, contexte_moyen_tokens: moy('ctx'), entree_moyenne_tokens: moy('input_tokens'), cout_total_usd: r2(runs.reduce((a, r) => a + (r.usd || 0), 0)), cout_moyen_usd: n ? r2(runs.reduce((a, r) => a + (r.usd || 0), 0) / n) : 0,
    tours_cache_reecrit: reecrits.length, cout_tours_cache_reecrit_usd: r2(reecrits.reduce((a, r) => a + (r.usd || 0), 0)), sessions: sessions.size };
  // Composition du premier appel de la dernière session (fichier de session de Claude Code).
  const dirS = opt('sessions', join(homedir(), '.claude', 'projects'));
  const derniere = [...runs].reverse().find(r => r.session_id)?.session_id;
  if (derniere && existsSync(dirS)) {
    const f = readdirSync(dirS).map(d => join(dirS, d, `${derniere}.jsonl`)).find(p => existsSync(p));
    if (f) res.composition = compositionSession(f);
  }
  return res;
}

/** Postes du premier appel d'une session (caractères ; tokens ≈ car. / 3,5 pour le texte, / 2,8 pour le JSON des outils). */
export function compositionSession(fichier) {
  const L = readFileSync(fichier, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const shape = L.find(e => e.type === 'api-request-shape')?.shape;
  const u = L.find(e => e.type === 'user' && e.message);
  const texte = u ? (typeof u.message.content === 'string' ? u.message.content : u.message.content.map(b => b.text || '').join('')) : '';
  const bloc = (a, b) => { const i = texte.indexOf(a), j = texte.indexOf(b, i + 1); return i >= 0 && j > i ? j - i : 0; };
  const outils = shape?.tools || [];
  const parServeur = {};
  for (const t of outils) { const s = /^mcp__([^_].*?)__/.exec(t.name)?.[1] || 'claude-code'; parServeur[s] = (parServeur[s] || 0) + JSON.stringify(t).length; }
  const memoire = texte.indexOf('### Mémoire du fil');
  const usage = L.find(e => e.message?.usage)?.message.usage;
  return {
    session: fichier.split(/[\\/]/).pop(),
    premier_appel_tokens: usage ? (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0) : null,
    systeme_car: (shape?.system || []).reduce((a, b) => a + (b.text || '').length, 0),
    outils: outils.length, outils_differes: outils.filter(t => t.defer_loading).length, outils_car: JSON.stringify(outils).length, outils_par_serveur_car: parServeur,
    instructions_mcp_car: L.filter(e => e.attachment?.type === 'mcp_instructions_delta').reduce((a, e) => a + JSON.stringify(e.attachment.addedBlocks || []).length, 0),
    premier_message_car: texte.length,
    historique_car: bloc('<contexte>', '</contexte>'), dont_memoire_fil_car: memoire > 0 ? Math.max(0, texte.indexOf('</contexte>') - memoire) : 0,
    contexte_projet_car: bloc('<contexte_projet>', '</contexte_projet>'),
  };
}

if (process.argv[1] && /mesure-cout-tours\.mjs$/.test(process.argv[1])) {
  const r = CMD === 'principal' ? principal() : modeles();
  if (json) console.log(JSON.stringify(r, null, 1));
  else if (CMD === 'principal') {
    console.log(`Conversation principale, ${r.jours} derniers jours : ${r.tours} tours, ${r.sessions} sessions, contexte moyen ${r.contexte_moyen_tokens} tokens, coût ${r.cout_total_usd} $ (${r.cout_moyen_usd} $/tour)`);
    console.log(`Tours avec cache réécrit (> 50 k tokens écrits) : ${r.tours_cache_reecrit}, ${r.cout_tours_cache_reecrit_usd} $`);
    if (r.composition) console.log('Premier appel de la dernière session :', JSON.stringify(r.composition, null, 1));
  } else {
    console.log(`Runs (chat, tâche) des ${r.jours} derniers jours : ${r.total_usd} $ équivalent API ; prix de base estimés ($/M) : ${JSON.stringify(r.prix_base_par_M)}`);
    for (const l of r.par_type) console.log(`  ${l.type.padEnd(11)} ${String(l.modele).padEnd(28)} ${String(l.tours).padStart(4)} tours ${String(l.usd).padStart(8)} $`);
    console.log(`Gain estimé des règles #54 rejouées : ${r.gain_auto_usd} $ (chaîne Auto allégée) + ${r.gain_choix_agent_ramene_usd} $ (Opus choisi par un agent pour un travail léger, ramené par le serveur) = ${r.gain_pct} % du total`);
    for (const e of r.exemples) console.log(`   - ${e.type}, ${e.genre} → ${e.vers}${e.explicite ? ' (choix explicite)' : ''}, ${e.usd} $ : ${e.demande}`);
    console.log('Opus hors coordination (fil, type, choix du modèle, genre reconnu, niveau Auto, coût) :');
    for (const o of r.opus_hors_coordination.slice(0, 25)) console.log(`   ${String(o.usd).padStart(6)} $ ${String(o.tours).padStart(3)} tours  ${o.type.padEnd(10)} ${String(o.choix).padEnd(12)} ${String(o.genre).padEnd(14)} ${o.niveau.padEnd(9)} ${o.titre}`);
  }
}
