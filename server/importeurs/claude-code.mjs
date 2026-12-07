// Claude Code : fichiers de session .jsonl (~/.claude/projects/<dossier>/<session>.jsonl, sous-agents dans
// <session>/subagents/agent-*.jsonl), zip session-export-*.zip de l'application de bureau (transcript.jsonl,
// <session>.jsonl, metadata.json avec le titre) et history.jsonl (historique des invites tapées).
// Appels d'outils : une ligne (role tool). Sorties d'outils : jamais archivées en entier.
// Auteur : « proprio » seulement pour ce qu'il a tapé ; les messages injectés (rappels système, relais, notifications,
// sessions lancées par Jacquard en mode -p) ont un autre auteur et ne vont pas dans le corpus.
import { texteDe, jsonDe, iso, resumeOutil } from './commun.mjs';
import { meilleurTitre, titreHeuristique } from './titres.mjs';
import { projetDe } from './projets.mjs';

const RAPPEL = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
const AUTOMATIQUE = /^\s*(<relay\b|<etat_actuel>|<task-notification\b|<local-command-|<bash-(stdout|stderr)|<user-prompt-submit-hook|<ide_|<browser_instruction|Caveat: |\[Request interrupted|This session is being continued from a previous conversation|<artifact-content-authored-by-others|The summarized conversation)/;
const ENTITES = { '&#39;': "'", '&quot;': '"', '&lt;': '<', '&gt;': '>', '&amp;': '&', '&#x27;': "'" };
const decoder = t => t.replace(/&(#39|#x27|quot|lt|gt|amp);/g, m => ENTITES[m] || m);
// Sessions lancées par Jacquard (dossiers de ses projets, bancs d'essai jetables) : prompts écrits par Jacquard.
const DOSSIER_JACQUARD = /(Temp|tmp)[-\\/]jacquard-|jacquard-(banc|cap|chg|choix|coord|test)|jacquard[\\/]data[\\/]projets([\\/]|$)|^\/app\/data\/projets|[\\/]projets[\\/]jacquard[\\/]projets([\\/]|$)/i;

function texteContenu(contenu) {
  if (typeof contenu === 'string') return { texte: contenu, pj: [], resultat: false };
  const morceaux = [], pj = [];
  let resultat = false;
  for (const c of contenu || []) {
    if (c.type === 'text') morceaux.push(c.text || '');
    else if (c.type === 'image') pj.push(c.source?.media_type ? `image (${c.source.media_type})` : 'image');
    else if (c.type === 'document') pj.push(c.title || 'document');
    else if (c.type === 'tool_result') resultat = true;
  }
  return { texte: morceaux.join('\n'), pj, resultat };
}

// Message tapé par l’utilisateur arrivé par un projet claude.ai (<wake> … <message from="human">texte</message>).
function messagesReveil(t) {
  const out = [];
  const re = /<message\b[^>]*from="human"[^>]*>([\s\S]*?)<\/message>/g;
  let m;
  while ((m = re.exec(t))) out.push(decoder(m[1].trim()));
  return out.join('\n\n');
}

// Première ligne utile de la consigne d'une session lancée depuis un fil de projet (<relay …><note>…</note>).
function consigneRelais(t) {
  const m = String(t).match(/<note>([\s\S]*?)<\/note>/);
  const corps = decoder(m ? m[1] : String(t).replace(/<[^>]+>/g, ' '));
  for (const brut of corps.split('\n')) {
    const l = brut.replace(/^[#>*\-\s]+/, '').trim();
    if (l.length < 8 || /^(the note below|précision|contexte\b)/i.test(l)) continue;
    return titreHeuristique(l.replace(/^(mission|tâche|objectif|but)\s*:\s*/i, ''), 70);
  }
  return null;
}

function classer(r, texte, fichier) {
  if (r.isMeta) return { role: 'system', auteur: 'systeme' };
  if (r.isSidechain) return { role: 'user', auteur: 'agent' };
  if (r.entrypoint === 'sdk-cli' || DOSSIER_JACQUARD.test(r.cwd || '') || DOSSIER_JACQUARD.test(fichier)) return { role: 'user', auteur: 'jacquard' };
  if (r.promptSource === 'system' || /notification/.test(r.origin?.kind || '')) return { role: 'system', auteur: 'systeme' };
  if (/^\s*<wake\b/.test(texte)) return { role: 'user', auteur: 'proprio', reveil: true };
  // Message envoyé par Jacquard à ses agents : bloc <etat_actuel> (en tête jusqu'au 29/11, en fin de message depuis).
  if (AUTOMATIQUE.test(texte) || /<etat_actuel>[\s\S]*<\/etat_actuel>/.test(texte)) return { role: 'system', auteur: 'systeme' };
  return { role: 'user', auteur: 'proprio' };
}

const estSession = (e, rel) => {
  if (!/\.jsonl$/i.test(rel) || /(^|\/)history\.jsonl$/i.test(rel)) return false;
  // Les sessions récentes commencent souvent par des lignes de métadonnées (titre, mode, instantanés de fichiers parfois
  // volumineux) : les messages peuvent n'apparaître qu'après les 8 premiers Ko (cas réel : session de 91 Mo jamais archivée).
  const debut = e.lire(rel).subarray(0, 8000).toString('utf8');
  return /"sessionId"\s*:/.test(debut) && /"type"\s*:\s*"(user|assistant|queue-operation|summary|system|custom-title|agent-name|permission-mode|last-prompt|file-history-snapshot)"/.test(debut);
};

export default {
  source: 'claude-code',
  detecter(e) {
    const jsonl = e.fichiers.filter(f => /\.jsonl$/i.test(f));
    if (!jsonl.length) return 0;
    if (jsonl.some(f => /(^|\/)history\.jsonl$/i.test(f)) && /"display"\s*:/.test(e.lire(jsonl.find(f => /history\.jsonl$/i.test(f))).subarray(0, 4000).toString('utf8'))) return 8;
    return jsonl.slice(0, 5).some(f => estSession(e, f)) ? 9 : 0;
  },
  lire(e, ctx = {}) {
    const machine = ctx.machine || 'pc';
    const convs = new Map();
    const utilises = [];
    // Titres donnés par l'application de bureau : <session>/custom-title.json vaut pour CETTE session seulement ;
    // metadata.json seulement dans un zip d'export (une seule session).
    const titres = new Map();
    let titreZip = null;
    const titresSession = new Map(), titresIa = new Map();
    // Titres venus d'ailleurs (application de bureau : id de session → { titre, origine, lance_depuis }).
    const externes = ctx.titres instanceof Map ? ctx.titres : new Map(Object.entries(ctx.titres || {}));
    for (const f of e.fichiers) {
      const ct = f.match(/(?:^|\/)([^/]+)\/custom-title\.json$/i);
      if (ct) { try { const t = jsonDe(e, f).customTitle; if (t) titres.set(ct[1], t); } catch {} }
      if (e.type === 'zip' && /(^|\/)metadata\.json$/i.test(f) && e.taille(f) < 5e6) { try { titreZip = jsonDe(e, f).title || titreZip; } catch {} }
    }
    for (const f of e.fichiers) {
      if (/(^|\/)history\.jsonl$/i.test(f)) {
        utilises.push(f);
        for (const l of texteDe(e, f).split('\n')) {
          if (!l.trim()) continue;
          let h; try { h = JSON.parse(l); } catch { continue; }
          if (!h.display || !h.timestamp) continue;
          const sid = h.sessionId || `${h.project || 'inconnu'}:${iso(h.timestamp).slice(0, 10)}`;
          const id = `historique:${sid}`;
          if (!convs.has(id)) convs.set(id, { id, titre: `Invites tapées — ${String(h.project || '').split(/[\\/]/).pop() || 'sans dossier'}`, canal: 'claude-code', meta: { type: 'historique-invites', dossier: h.project || null, session: h.sessionId || null, machine }, messages: [] });
          const pj = Object.values(h.pastedContents || {}).map(p => p?.type === 'image' ? 'image collée' : 'texte collé');
          convs.get(id).messages.push({ id: `h:${h.timestamp}`, horodatage: iso(h.timestamp), role: 'user', auteur: 'proprio', modele: null, texte: h.display, pieces_jointes: pj, parent_id: null });
        }
        continue;
      }
      if (!estSession(e, f)) continue;
      utilises.push(f);
      const sous = f.match(/subagents\/(agent-[^/.]+)\.jsonl$/i);
      for (const l of texteDe(e, f).split('\n')) {
        if (!l.trim()) continue;
        let r; try { r = JSON.parse(l); } catch { continue; }
        // Titres écrits dans la session elle-même : /rename (custom-title) et titre généré par Claude Code (ai-title).
        if (r.type === 'custom-title' && r.customTitle && !sous) { titresSession.set(r.sessionId, { titre: r.customTitle, origine: 'session' }); continue; }
        if (r.type === 'ai-title' && r.aiTitle && !sous) { titresIa.set(r.sessionId, { titre: r.aiTitle, origine: 'ai-title' }); continue; }
        if (r.type !== 'user' && r.type !== 'assistant') continue;
        const sid = r.sessionId || f;
        const id = sous ? `${sid}:${sous[1]}` : sid;
        if (!convs.has(id)) convs.set(id, { id, titre: null, canal: 'claude-code', meta: { dossier: r.cwd || null, branche_git: r.gitBranch || null, entree: r.entrypoint || null, version: r.version || null, machine, ...(sous ? { session_parente: sid, sous_agent: sous[1] } : {}) }, messages: [] });
        const c = convs.get(id);
        const ts = iso(r.timestamp);
        if (r.type === 'user') {
          const { texte: brut, pj, resultat } = texteContenu(r.message?.content);
          if (resultat) continue; // résultat d'outil
          let texte = brut.replace(RAPPEL, '').trim();
          if (!texte && !pj.length) continue;
          const cl = classer(r, texte, f);
          if (/^\s*<relay\b/.test(texte) && !c.relais && !c.messages.some(m => m.auteur === 'proprio')) { c.relais = consigneRelais(texte); c.meta.lance_depuis = 'fil-de-projet'; }
          if (cl.reveil) { texte = messagesReveil(texte) || texte; c.meta.lance_depuis ||= 'fil-de-projet'; }
          // Commande tapée (/compact, /model…) : on garde « /commande arguments ».
          const cmd = texte.match(/<command-name>([^<]*)<\/command-name>[\s\S]*?(?:<command-args>([^<]*)<\/command-args>)?/);
          if (cmd) texte = `${cmd[1].trim()} ${(cmd[2] || '').trim()}`.trim();
          c.messages.push({ id: r.uuid, horodatage: ts, role: cl.role, auteur: cl.auteur, modele: null, texte, pieces_jointes: pj, parent_id: r.parentUuid || null });
          if (!c.titre && cl.auteur === 'proprio') c.titre = texte.replace(/\s+/g, ' ');
        } else {
          const m = r.message || {};
          const blocs = Array.isArray(m.content) ? m.content : [{ type: 'text', text: String(m.content || '') }];
          blocs.forEach((b, i) => {
            const suffixe = blocs.length > 1 ? `:${i}` : '';
            // Message fabriqué par Claude Code (« No response requested », coupure…) : pas un modèle.
            if (m.model === '<synthetic>') { if (b.type === 'text' && b.text?.trim()) c.messages.push({ id: r.uuid + suffixe, horodatage: ts, role: 'system', auteur: 'systeme', modele: null, texte: b.text, pieces_jointes: [], parent_id: r.parentUuid || null }); return; }
            if (b.type === 'text' && b.text?.trim()) c.messages.push({ id: r.uuid + suffixe, horodatage: ts, role: 'assistant', auteur: m.model || 'claude', modele: m.model || null, texte: b.text, pieces_jointes: [], parent_id: r.parentUuid || null });
            else if (b.type === 'tool_use') c.messages.push({ id: r.uuid + suffixe, horodatage: ts, role: 'tool', auteur: m.model || 'claude', modele: m.model || null, texte: resumeOutil(b.name, b.input), pieces_jointes: [], parent_id: r.parentUuid || null });
          });
        }
      }
    }
    const conversations = [];
    for (const c of convs.values()) {
      // Même message lu deux fois (transcript.jsonl et <session>.jsonl dans un export) : gardé une fois.
      const vus = new Set();
      c.messages = c.messages.filter(m => (vus.has(m.id) ? false : vus.add(m.id)));
      if (!c.messages.length) continue;
      c.messages.sort((a, b) => String(a.horodatage).localeCompare(String(b.horodatage)));
      const dossier = String(c.meta.dossier || '').split(/[\\/]/).filter(Boolean).pop();
      const titreDonne = titres.get(c.id) || (e.type === 'zip' ? titreZip || [...titres.values()][0] : null);
      const premier = c.titre; // premier message de l’utilisateur
      // Ancienne règle, gardée telle quelle : elle donne titre_source (le titre des fils déjà archivés et de leur nom).
      let ancien = premier;
      if (!c.meta.type && titreDonne && !c.meta.sous_agent) ancien = titreDonne;
      ancien = ancien || (c.meta.sous_agent ? `Sous-agent ${c.meta.sous_agent}` : 'Session');
      if (dossier && !c.meta.type && !/^scratch-/.test(dossier)) ancien = `${dossier} — ${ancien}`;
      c.titre_source = ancien;
      c.projet = c.meta.type ? projetDe(c.meta.dossier) : projetDe(c.meta.dossier);
      if (c.meta.session_parente) c.parent_id = c.meta.session_parente;
      const ext = c.meta.sous_agent ? null : externes.get(c.id);
      const users = c.messages.filter(m => m.role === 'user');
      c.lance_depuis = c.meta.sous_agent ? 'sous-agent' : (users.length && users.every(m => m.auteur === 'jacquard')) ? 'jacquard' : (c.meta.lance_depuis || ext?.lance_depuis || null);
      if (c.meta.type) { c.titre = ancien; c.titre_origine = 'application'; }
      else {
        const premierUser = users.find(m => m.auteur !== 'systeme')?.texte;
        const best = meilleurTitre(
          titresSession.get(c.id), ext, titreDonne && !c.meta.sous_agent ? { titre: titreDonne, origine: 'bureau' } : null, titresIa.get(c.id),
          c.relais ? { titre: c.relais, origine: 'relais' } : null,
          { titre: titreHeuristique(premier || premierUser), origine: 'heuristique' });
        if (best) { c.titre = best.titre; c.titre_origine = best.origine; }
        else { c.titre = premier ? premier.slice(0, 90) : ancien; c.titre_origine = premier ? 'premier-message' : 'defaut'; }
        if (c.meta.sous_agent) c.titre = `Sous-agent : ${c.titre}`;
      }
      c.debut = c.messages[0].horodatage;
      c.fin = c.messages.at(-1).horodatage;
      conversations.push(c);
    }
    return { conversations, fichiersUtilises: e.type === 'dossier' ? utilises : e.fichiers, sousDossier: machine };
  },
};
