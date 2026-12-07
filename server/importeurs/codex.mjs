// Codex (OpenAI) : ~/.codex/sessions/AAAA/MM/JJ/rollout-*.jsonl (une session par fichier) et session_index.jsonl
// (titres des fils : thread_name). Lignes : session_meta (id, cwd, originator), response_item (message user/assistant,
// function_call, custom_tool_call…), event_msg (événements, ignorés). Sorties d'outils : jamais archivées en entier.
// Sessions lancées par Jacquard : originator codex_exec, ou dossier de travail de Jacquard → auteur « jacquard ».
// archived_sessions (compressé) : listé dans le manifeste, non lu.
import { texteDe, iso, resumeOutil } from './commun.mjs';
import { titreHeuristique, meilleurTitre } from './titres.mjs';
import { projetDe } from './projets.mjs';

const ROLLOUT = /(^|\/)rollout-[^/]*\.jsonl$/i;
const RAPPEL = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
const INJECTE = /^\s*(<environment_context>|<user_instructions>|<permissions\b|<INSTRUCTIONS>|# AGENTS\.md|<turn_aborted>|<user_shell_command>|<skill>|\[external unsupported block)/;
const DOSSIER_JACQUARD = /(Temp|tmp)[-\\/](jacquard-|jtest)|jacquard[\\/]data[\\/](projets|work)|^\/app\/data\/|[\\/]projets[\\/]jacquard[\\/]projets/i;

function texteDeContenu(contenu) {
  if (typeof contenu === 'string') return contenu;
  return (contenu || []).map(c => (c.type === 'input_text' || c.type === 'output_text' || c.type === 'text') ? c.text || '' : '').join('\n');
}
const imagesDe = contenu => (Array.isArray(contenu) ? contenu.filter(c => /image/.test(c.type)).map(() => 'image') : []);

export default {
  source: 'codex',
  detecter(e) {
    const r = e.fichiers.filter(f => ROLLOUT.test(f));
    if (!r.length) return 0;
    return /"type"\s*:\s*"session_meta"/.test(e.lire(r[0]).subarray(0, 20000).toString('utf8')) ? 10 : 0;
  },
  lire(e, ctx = {}) {
    const titres = new Map();
    const utilises = [];
    for (const f of e.fichiers.filter(x => /(^|\/)session_index\.jsonl$/i.test(x))) {
      utilises.push(f);
      for (const l of texteDe(e, f).split('\n')) { try { const x = JSON.parse(l); if (x.id && x.thread_name) titres.set(x.id, x.thread_name); } catch {} }
    }
    for (const [k, v] of Object.entries(ctx.titres || {})) titres.set(k, v?.titre || v);
    const conversations = [];
    for (const f of e.fichiers.filter(x => ROLLOUT.test(x))) {
      utilises.push(f);
      let meta = null; const messages = [];
      let n = 0;
      for (const l of texteDe(e, f).split('\n')) {
        if (!l.trim()) continue;
        let r; try { r = JSON.parse(l); } catch { continue; }
        n++;
        const p = r.payload || {};
        const ts = iso(r.timestamp);
        if (r.type === 'session_meta') { meta ||= p; continue; }
        if (r.type !== 'response_item') continue;
        const jacquard = meta && (meta.originator === 'codex_exec' || DOSSIER_JACQUARD.test(meta.cwd || ''));
        const id = `${p.id || p.call_id || 'l'}:${n}`;
        if (p.type === 'message') {
          if (p.role === 'developer' || p.role === 'system') continue;
          let t = texteDeContenu(p.content).replace(RAPPEL, '').trim();
          const pj = imagesDe(p.content);
          if (p.role === 'user') {
            t = t.replace(/\[external unsupported block: image\]\s*/g, '').trim();
            if (!t && !pj.length) continue;
            const injecte = INJECTE.test(t);
            messages.push({ id, horodatage: ts, role: injecte ? 'system' : 'user', auteur: injecte ? 'systeme' : jacquard ? 'jacquard' : 'proprio', modele: null, texte: t, pieces_jointes: pj, parent_id: null });
          } else if (p.role === 'assistant') {
            if (!t) continue;
            // Session reprise d'un autre agent (Claude Code) : appels et résultats d'outils en texte.
            const appel = t.match(/^\[external_agent_tool_call: ([^\]]+)\]\n([\s\S]*?)\[\/external_agent_tool_call\]/);
            if (appel) { messages.push({ id, horodatage: ts, role: 'tool', auteur: 'codex', modele: meta?.model || null, texte: resumeOutil(appel[1], appel[2].trim()), pieces_jointes: [], parent_id: null }); continue; }
            if (/^\[external_agent_tool_result/.test(t)) continue;
            messages.push({ id, horodatage: ts, role: 'assistant', auteur: 'codex', modele: meta?.model || null, texte: t, pieces_jointes: [], parent_id: null });
          }
        } else if (p.type === 'function_call' || p.type === 'custom_tool_call' || p.type === 'local_shell_call') {
          let args = p.arguments ?? p.input ?? p.action;
          if (typeof args === 'string') { try { args = JSON.parse(args); } catch {} }
          if (args && typeof args === 'object' && Array.isArray(args.command)) args = { command: args.command.join(' ') };
          messages.push({ id, horodatage: ts, role: 'tool', auteur: 'codex', modele: null, texte: resumeOutil(p.name || p.type, args), pieces_jointes: [], parent_id: null });
        }
      }
      if (!messages.length) continue;
      const cid = meta?.id || meta?.session_id || f.split('/').pop().replace(/^rollout-|\.jsonl$/g, '');
      const premier = messages.find(m => m.auteur === 'proprio')?.texte || messages.find(m => m.role === 'user')?.texte;
      const best = meilleurTitre(titres.get(cid) ? { titre: titres.get(cid), origine: 'application' } : null, { titre: titreHeuristique(premier), origine: 'heuristique' });
      const users = messages.filter(m => m.role === 'user');
      conversations.push({
        id: cid, titre: best?.titre || 'Session Codex', titre_origine: best?.origine || 'defaut', titre_source: titres.get(cid) || null,
        canal: 'codex', projet: projetDe(meta?.cwd), lance_depuis: users.length && users.every(m => m.auteur === 'jacquard') ? 'jacquard' : null,
        debut: messages[0].horodatage, fin: messages.at(-1).horodatage,
        meta: { dossier: meta?.cwd || null, origine: meta?.originator || null, version: meta?.cli_version || null, source_appli: meta?.source || null },
        messages,
      });
    }
    const nonLus = e.fichiers.filter(f => /archived_sessions\//.test(f)).map(f => ({ fichier: f, raison: 'session archivée compressée : non lue' }));
    return { conversations, fichiersUtilises: utilises, nonLus };
  },
};
