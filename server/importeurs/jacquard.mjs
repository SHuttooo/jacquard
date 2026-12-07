// Jacquard : son archive brute Brut/conversations/jacquard/AAAA/MM/<fil>.jsonl (une ligne par message, écrite par
// server/archive.mjs). Un fil peut s'étendre sur plusieurs mois (un fichier par mois). Jamais lus : _prive/ (fils
// incognito, projets sensibles) et les dossiers normalisés fils/ et exports/.
import { texteDe, iso } from './commun.mjs';
import { meilleurTitre, titreHeuristique } from './titres.mjs';

const FICHIER = /^(\d{4})\/(\d{2})\/([^/]+)\.jsonl$/;
// Épreuves des bancs d'essai : écrites par un script au nom de l’utilisateur.
const BANC = /^\s*(Épreuve [A-Z]?\d+ du banc|Banc d'essai|\[banc\])/i;

export default {
  source: 'jacquard',
  detecter(e) {
    const f = e.fichiers.filter(x => FICHIER.test(x));
    if (!f.length) return 0;
    return /"thread_id"\s*:/.test(e.lire(f[0]).subarray(0, 4000).toString('utf8')) && /"author"\s*:/.test(e.lire(f[0]).subarray(0, 4000).toString('utf8')) ? 7 : 0;
  },
  lire(e) {
    const parFil = new Map();
    const utilises = [];
    for (const f of e.fichiers) {
      if (!FICHIER.test(f) || /(^|\/)(_prive|fils|exports)\//.test(f)) continue;
      utilises.push(f);
      for (const l of texteDe(e, f).split('\n')) {
        if (!l.trim()) continue;
        let m; try { m = JSON.parse(l); } catch { continue; }
        if (!m.thread_id) continue;
        if (!parFil.has(m.thread_id)) parFil.set(m.thread_id, { id: m.thread_id, titres: [], projet: null, messages: [] });
        const c = parFil.get(m.thread_id);
        if (m.fil) c.titres.push(m.fil);
        if (m.projet) c.projet = m.projet;
        const texte = String(m.content ?? '');
        if (!texte.trim()) continue;
        const deUtilisateur = m.role === 'user' && m.author === 'proprio' && !BANC.test(texte);
        c.messages.push({
          id: String(m.uid || m.id), horodatage: iso(m.created_at), role: ['user', 'assistant', 'system', 'tool'].includes(m.role) ? m.role : 'assistant',
          auteur: deUtilisateur ? 'proprio' : m.role === 'user' ? (m.author === 'proprio' ? 'jacquard' : m.author || 'jacquard') : (m.model ? `${m.author || 'jacquard'}:${m.model}` : m.author || 'jacquard'),
          modele: m.model || null, texte, pieces_jointes: (m.attachments || m.pieces_jointes || []).map(p => p?.name || String(p)), parent_id: null,
          ...(m.dicte || m.dictee ? { est_dicte: true } : {}),
        });
      }
    }
    const conversations = [];
    for (const c of parFil.values()) {
      if (!c.messages.length) continue;
      c.messages.sort((a, b) => String(a.horodatage).localeCompare(String(b.horodatage)));
      const titreFil = c.titres.at(-1);
      const premier = c.messages.find(m => m.auteur === 'proprio')?.texte;
      const best = meilleurTitre(titreFil ? { titre: titreFil, origine: 'application' } : null, { titre: titreHeuristique(premier), origine: 'heuristique' });
      const users = c.messages.filter(m => m.role === 'user');
      conversations.push({
        id: c.id, titre: best?.titre || 'Fil Jacquard', titre_origine: best?.origine || 'defaut', titre_source: titreFil || null, canal: 'jacquard',
        projet: c.projet ? `jacquard/${c.projet}` : 'jacquard', lance_depuis: /^banc[-_]/i.test(c.projet || '') ? 'banc' : users.length && !users.some(m => m.auteur === 'proprio') ? 'jacquard' : null,
        debut: c.messages[0].horodatage, fin: c.messages.at(-1).horodatage, meta: { projet_jacquard: c.projet }, messages: c.messages,
      });
    }
    return { conversations, fichiersUtilises: utilises };
  },
};
