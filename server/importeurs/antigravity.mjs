// Antigravity (Google) : dossier ~/.gemini/antigravity. Lisible : brain/<conversation>/.system_generated/logs/
// transcript_full.jsonl (ou transcript.jsonl) — étapes USER_INPUT, PLANNER_RESPONSE (réponse, appels d'outils), GENERIC
// (sorties d'outils, non archivées en entier) — et les artefacts markdown de brain/<conversation>/*.md.
// Non lisible : conversations/*.db (SQLite de protobuf), *.pb : listés dans le manifeste, NI lus NI copiés (on ne peut pas
// y masquer les secrets).
import { DatabaseSync } from 'node:sqlite';
import { texteDe, iso, resumeOutil, couper } from './commun.mjs';
import { meilleurTitre, titreHeuristique } from './titres.mjs';

// Titres donnés par Antigravity : annotations/<id>.pbtxt (title:"…") et conversation_summaries.db (titre, agent,
// conversation parente). La base est seulement OUVERTE EN LECTURE pour ces colonnes ; elle n'est jamais copiée.
function titresAntigravity(e) {
  const t = new Map();
  for (const f of e.fichiers) {
    const m = f.match(/(?:^|\/)annotations\/([^/]+)\.pbtxt$/);
    if (!m) continue;
    const x = texteDe(e, f).match(/^title:"((?:[^"\\]|\\.)*)"/m);
    if (x) t.set(m[1], { titre: x[1].replace(/\\"/g, '"'), origine: 'application' });
  }
  const db = e.fichiers.find(f => /(^|\/)conversation_summaries\.db$/.test(f));
  if (db && e.cheminReel) {
    try {
      const d = new DatabaseSync(e.cheminReel(db), { readOnly: true });
      for (const r of d.prepare('SELECT conversation_id, title, agent_name, parent_conversation_id FROM conversation_summaries').all()) {
        const x = t.get(r.conversation_id) || {};
        t.set(r.conversation_id, { ...x, ...(r.title ? { titre: r.title, origine: 'application' } : {}), agent: r.agent_name || null, parent: r.parent_conversation_id || null });
      }
      d.close();
    } catch {}
  }
  return t;
}

const TRANSCRIPT = /(^|\/)brain\/([^/]+)\/\.system_generated\/logs\/(transcript_full|transcript)\.jsonl$/;

function demandeUtilisateur(t) {
  const m = String(t || '').match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  return (m ? m[1] : String(t || '')).trim();
}

export default {
  source: 'antigravity',
  detecter(e) {
    return e.fichiers.some(f => TRANSCRIPT.test(f)) ? 10 : 0;
  },
  lire(e) {
    const parConv = new Map();
    const titresAppli = titresAntigravity(e);
    for (const f of e.fichiers) { const m = f.match(TRANSCRIPT); if (m && (!parConv.has(m[2]) || m[3] === 'transcript_full')) parConv.set(m[2], f); }
    const conversations = [], utilises = [], pieces = [], nonLus = [];
    for (const [id, f] of parConv) {
      utilises.push(f);
      const prefixe = f.slice(0, f.indexOf('brain/') + 6 + id.length + 1);
      const artefacts = e.fichiers.filter(x => x.startsWith(prefixe) && !x.slice(prefixe.length).includes('/') && /\.md$/i.test(x));
      utilises.push(...artefacts);
      const medias = e.fichiers.filter(x => x.startsWith(prefixe) && !x.slice(prefixe.length).includes('/') && /\.(png|jpe?g|webp|gif)$/i.test(x));
      pieces.push(...medias);
      const messages = [];
      for (const l of texteDe(e, f).split('\n')) {
        if (!l.trim()) continue;
        let s; try { s = JSON.parse(l); } catch { continue; }
        const base = { id: `${id}:${s.step_index}`, horodatage: iso(s.created_at), parent_id: null, pieces_jointes: (s.media || []).map(x => String(x.uri || '').split('/').pop()).filter(Boolean) };
        // Demandes déposées par un pont automatique (argon-pont, Jacquard) : pas écrites par l’utilisateur.
        if (s.type === 'USER_INPUT') { const t = demandeUtilisateur(s.content); messages.push({ ...base, role: 'user', auteur: s.source !== 'USER_EXPLICIT' ? 'systeme' : /argon-pont[\\/]demandes|^Tu es un agent de (?:Jacquard|Jacquard)/i.test(t) ? 'jacquard' : 'proprio', modele: null, texte: t }); }
        else if (s.type === 'PLANNER_RESPONSE') {
          if (s.content) messages.push({ ...base, role: 'assistant', auteur: 'antigravity', modele: s.model || null, texte: s.content });
          (s.tool_calls || []).forEach((t, i) => {
            let args = t.args;
            if (args && typeof args === 'object') { const o = {}; for (const [k, v] of Object.entries(args)) { try { o[k.replace(/^[A-Z]/, c => c.toLowerCase())] = typeof v === 'string' ? JSON.parse(v) : v; } catch { o[k] = v; } } args = o; }
            messages.push({ ...base, id: `${base.id}:o${i}`, role: 'tool', auteur: 'antigravity', modele: null, texte: resumeOutil(t.name, args) });
          });
        } else if (s.type === 'ERROR_MESSAGE') messages.push({ ...base, role: 'system', auteur: 'systeme', modele: null, texte: couper(s.content, 500) });
      }
      for (const a of artefacts) messages.push({ id: `${id}:artefact:${a.split('/').pop()}`, horodatage: messages.at(-1)?.horodatage || null, role: 'assistant', auteur: 'antigravity', modele: null, texte: `Artefact ${a.split('/').pop()}\n\n${texteDe(e, a)}`, pieces_jointes: [a.split('/').pop()], parent_id: null });
      const premiers = messages.filter(m => m.texte?.trim());
      if (!premiers.length) continue;
      const premierUser = messages.find(m => m.auteur === 'proprio')?.texte || messages.find(m => m.role === 'user')?.texte;
      const ancien = (premierUser || 'Conversation Antigravity').replace(/\s+/g, ' ');
      const appli = titresAppli.get(id);
      const best = meilleurTitre(appli, { titre: titreHeuristique(premierUser), origine: 'heuristique' });
      const users = messages.filter(m => m.role === 'user');
      conversations.push({
        id, titre: best?.titre || ancien, titre_origine: best?.origine || 'defaut', titre_source: ancien, canal: 'antigravity',
        ...(appli?.parent ? { parent_id: appli.parent } : {}),
        lance_depuis: appli?.parent ? 'sous-agent' : users.length && users.every(m => m.auteur !== 'proprio') ? 'jacquard' : null,
        debut: premiers[0].horodatage, fin: premiers.at(-1).horodatage, meta: { dossier_brain: prefixe, ...(appli?.agent ? { agent: appli.agent } : {}) }, messages: premiers,
      });
    }
    for (const f of e.fichiers) if (/\.(db|pb|sqlite)$/i.test(f) && /(^|\/)(conversations|implicit|annotations)\//.test(f)) nonLus.push({ fichier: f, raison: 'base binaire (protobuf) : non lue, non copiée' });
    return { conversations, fichiersUtilises: utilises, piecesJointes: pieces, nonLus };
  },
};
