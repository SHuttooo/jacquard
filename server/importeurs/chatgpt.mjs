// Export ChatGPT (Paramètres › Contrôles des données › Exporter) : zip ou dossier avec conversations.json
// (ou conversations-000.json, -001…). Chaque conversation est un arbre « mapping » ; la branche courante part de
// current_node et remonte les parents. Les autres nœuds (réponses régénérées, messages modifiés) sont gardés avec
// branche_alternative: true.
import { jsonDe, iso, resumeOutil } from './commun.mjs';

const FICHIERS_CONV = /(^|\/)conversations(-\d+)?\.json$/i;

function texteParties(contenu) {
  if (!contenu) return { texte: '', pj: [] };
  const pj = [];
  const morceaux = [];
  const ct = contenu.content_type;
  if (ct === 'code' || ct === 'execution_output') morceaux.push(contenu.text || '');
  else if (ct === 'tether_quote') morceaux.push([contenu.title, contenu.url, contenu.text].filter(Boolean).join('\n'));
  else if (ct === 'thoughts') morceaux.push(...(contenu.thoughts || []).map(t => t.content || t.summary || ''));
  else if (ct === 'reasoning_recap') morceaux.push(contenu.content || '');
  for (const p of contenu.parts || []) {
    if (typeof p === 'string') morceaux.push(p);
    else if (p && typeof p === 'object') {
      if (p.content_type === 'image_asset_pointer' || p.asset_pointer) pj.push(String(p.asset_pointer || 'image').replace(/^[a-z-]+:\/\//, ''));
      else if (p.content_type === 'audio_transcription' && p.text) morceaux.push(p.text);
      else if (typeof p.text === 'string') morceaux.push(p.text);
    }
  }
  return { texte: morceaux.filter(Boolean).join('\n'), pj };
}

export default {
  source: 'chatgpt',
  detecter(e) {
    const f = e.fichiers.find(x => FICHIERS_CONV.test(x));
    if (!f) return 0;
    // ChatGPT : « mapping » ; Claude.ai : « chat_messages ».
    const debut = e.lire(f).subarray(0, 20000).toString('utf8');
    return /"mapping"\s*:/.test(debut) ? 10 : 0;
  },
  lire(e) {
    const fichiersConv = e.fichiers.filter(x => FICHIERS_CONV.test(x));
    const conversations = [];
    const piecesExport = e.fichiers.filter(x => !/\.(json|html)$/i.test(x) || /^(file-|dalle|audio)/i.test(x.split('/').pop()));
    for (const f of fichiersConv) {
      const liste = jsonDe(e, f);
      for (const c of Array.isArray(liste) ? liste : []) {
        const id = c.conversation_id || c.id;
        if (!id || !c.mapping) continue;
        const map = c.mapping;
        // Branche courante.
        const courante = new Set();
        let n = c.current_node;
        while (n && map[n] && !courante.has(n)) { courante.add(n); n = map[n].parent; }
        const messages = [];
        const noeuds = Object.values(map).filter(x => x.message);
        noeuds.sort((a, b) => (a.message.create_time || 0) - (b.message.create_time || 0));
        for (const nd of noeuds) {
          const m = nd.message;
          const md = m.metadata || {};
          if (md.is_visually_hidden_from_conversation) continue;
          let role = m.author?.role || 'user';
          let { texte, pj } = texteParties(m.content);
          for (const a of md.attachments || []) pj.push(a.name || a.id);
          if (m.content?.content_type === 'user_editable_context') { role = 'system'; texte = [m.content.user_profile, m.content.user_instructions].filter(Boolean).join('\n'); }
          if (role === 'tool') texte = resumeOutil(m.author?.name || 'outil', texte);
          else if (role === 'assistant' && m.recipient && m.recipient !== 'all') { role = 'tool'; texte = resumeOutil(m.recipient, texte); }
          if (!texte.trim() && !pj.length) continue;
          const modele = md.model_slug || md.default_model_slug || null;
          messages.push({
            id: m.id || nd.id,
            horodatage: iso(m.create_time) || iso(c.create_time),
            role: ['user', 'assistant', 'system', 'tool'].includes(role) ? role : 'tool',
            auteur: role === 'user' ? 'proprio' : role === 'assistant' ? (modele || 'chatgpt') : role,
            modele,
            texte,
            pieces_jointes: pj,
            parent_id: nd.parent || null,
            ...(courante.size && !courante.has(nd.id) ? { branche_alternative: true } : {}),
            ...(md.voice_mode_message || m.content?.parts?.some?.(p => p?.content_type === 'audio_transcription') ? { est_dicte: true } : {}),
          });
        }
        conversations.push({
          id, titre: c.title || 'Sans titre', canal: 'chatgpt',
          debut: iso(c.create_time) || messages[0]?.horodatage, fin: iso(c.update_time) || messages.at(-1)?.horodatage,
          meta: { modele_defaut: c.default_model_slug || null, gizmo: c.gizmo_id || null, archive: !!c.is_archived },
          messages,
        });
      }
    }
    return { conversations, fichiersUtilises: e.fichiers, piecesJointes: piecesExport };
  },
};
