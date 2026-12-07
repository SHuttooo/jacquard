// Export claude.ai (Settings › Privacy › Export data) : zip avec conversations.json (chat_messages, sender human|assistant,
// content[] et text), projects.json et users.json (copiés avec l'export, pas lus comme conversations).
import { jsonDe, iso, resumeOutil, couper } from './commun.mjs';

const FICHIER = /(^|\/)conversations\.json$/i;

function texteMessage(m) {
  const morceaux = [];
  if (Array.isArray(m.content) && m.content.length) {
    for (const c of m.content) {
      if (c.type === 'text' && c.text) morceaux.push(c.text);
      else if (c.type === 'tool_use') morceaux.push(resumeOutil(c.name || 'outil', c.input));
      else if (c.type === 'tool_result') { /* sortie d'outil : pas archivée en entier */ }
    }
  }
  if (!morceaux.length && m.text) morceaux.push(m.text);
  return morceaux.join('\n');
}

export default {
  source: 'claude-ai',
  detecter(e) {
    const f = e.fichiers.find(x => FICHIER.test(x));
    if (!f) return 0;
    const debut = e.lire(f).subarray(0, 20000).toString('utf8');
    return /"chat_messages"\s*:/.test(debut) ? 10 : 0;
  },
  lire(e) {
    const conversations = [];
    // Nom des projets claude.ai : projects.json de l'export officiel (uuid → name), ou projet.json d'un paquet projet
    // Jacquard (jacquard-paquet-projet). Sert au rattachement des conversations à un projet (config/projets-epingles.yaml).
    const nomsProjets = new Map();
    for (const f of e.fichiers.filter(x => /(^|\/)projects\.json$/i.test(x))) { try { for (const p of jsonDe(e, f) || []) if (p?.uuid && p.name) nomsProjets.set(p.uuid, p.name); } catch {} }
    for (const f of e.fichiers.filter(x => /(^|\/)projet\.json$/i.test(x) && x.split('/').length <= 2)) { try { const p = jsonDe(e, f); if (p?.format === 'jacquard-paquet-projet' && p.nom) { if (p.id) nomsProjets.set(String(p.id), p.nom); if (p.project_uuid) nomsProjets.set(String(p.project_uuid), p.nom); nomsProjets.set('*', p.nom); } } catch {} }
    for (const f of e.fichiers.filter(x => FICHIER.test(x))) {
      for (const c of jsonDe(e, f) || []) {
        if (!c.uuid) continue;
        const messages = [];
        for (const m of c.chat_messages || []) {
          const humain = m.sender === 'human';
          const pj = [...(m.attachments || []).map(a => a.file_name), ...(m.files || []).map(a => a.file_name || a.file_uuid)].filter(Boolean);
          let texte = texteMessage(m);
          // Pièces jointes dont Claude a extrait le texte : on note seulement le nom (le texte est dans la copie de l'export).
          if (!texte.trim() && !pj.length) continue;
          const outilSeul = !humain && Array.isArray(m.content) && m.content.length && m.content.every(x => x.type === 'tool_use' || x.type === 'tool_result');
          messages.push({
            id: m.uuid,
            horodatage: iso(m.created_at) || iso(c.created_at),
            // Paquet projet : une carte d'état (champ kind non nul) est un message système, caché par défaut comme les outils.
            role: m.kind ? 'system' : humain ? 'user' : outilSeul ? 'tool' : 'assistant',
            auteur: humain ? 'proprio' : 'claude',
            modele: c.model || null,
            texte,
            pieces_jointes: pj,
            parent_id: m.parent_message_uuid || null,
          });
        }
        conversations.push({
          id: c.uuid, titre: c.name || 'Sans titre', canal: 'claude-ai',
          debut: iso(c.created_at) || messages[0]?.horodatage, fin: iso(c.updated_at) || messages.at(-1)?.horodatage,
          meta: { projet: c.project_uuid || c.project?.uuid || null, resume: c.summary ? couper(c.summary, 500) : null },
          projet: (() => { const u = c.project_uuid || c.project?.uuid || null; return (u && nomsProjets.get(u)) || nomsProjets.get('*') || (u ? `claude.ai ${String(u).slice(0, 8)}` : null); })(),
          messages,
        });
      }
    }
    return { conversations, fichiersUtilises: e.fichiers };
  },
};
