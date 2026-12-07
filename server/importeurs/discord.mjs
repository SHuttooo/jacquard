// Discord : deux formats.
// 1. Paquet de données (Paramètres › Données et vie privée › Demander mes données) : messages/index.json,
//    messages/c<id>/channel.json et messages.json (ou messages.csv). Ce paquet ne contient QUE les messages de
//    l’utilisateur : auteur = proprio.
// 2. JSON de DiscordChatExporter : { guild, channel, messages: [{ id, timestamp, content, author{id,name}, … }] }.
//    auteur = proprio si l'id ou le pseudo de l'auteur est dans identites.discord (config/local.yaml).
import { jsonDe, texteDe, iso } from './commun.mjs';

function csv(texte) {
  const lignes = [];
  let champ = '', ligne = [], guillemets = false;
  for (let i = 0; i < texte.length; i++) {
    const c = texte[i];
    if (guillemets) {
      if (c === '"' && texte[i + 1] === '"') { champ += '"'; i++; }
      else if (c === '"') guillemets = false;
      else champ += c;
    } else if (c === '"') guillemets = true;
    else if (c === ',') { ligne.push(champ); champ = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && texte[i + 1] === '\n') i++; ligne.push(champ); lignes.push(ligne); ligne = []; champ = ''; }
    else champ += c;
  }
  if (champ || ligne.length) { ligne.push(champ); lignes.push(ligne); }
  const [tete, ...corps] = lignes;
  return corps.filter(l => l.length > 1).map(l => Object.fromEntries((tete || []).map((k, i) => [k.trim(), l[i]])));
}

const nomCanal = ch => ch?.guild ? `discord:${ch.guild.name || ch.guild.id}` : 'discord:mp';

export default {
  source: 'discord',
  detecter(e) {
    if (e.fichiers.some(f => /(^|\/)messages\/c?\d+\/(messages\.(json|csv)|channel\.json)$/i.test(f))) return 10;
    const j = e.fichiers.filter(f => /\.json$/i.test(f)).slice(0, 5);
    for (const f of j) { const d = e.lire(f).subarray(0, 4000).toString('utf8'); if (/"guild"\s*:/.test(d) && /"channel"\s*:/.test(d) && /"messages"\s*:/.test(d)) return 9; }
    return 0;
  },
  lire(e, ctx = {}) {
    const id = ctx.identites?.discord || {};
    const ids = new Set((id.ids || []).map(String));
    const pseudos = new Set((id.pseudos || []).map(s => String(s).toLowerCase()));
    const conversations = [], utilises = [];
    // 1. Paquet de données.
    let index = {};
    const fIndex = e.fichiers.find(f => /(^|\/)messages\/index\.json$/i.test(f));
    if (fIndex) { try { index = jsonDe(e, fIndex); } catch {} utilises.push(fIndex); }
    const dossiers = new Set(e.fichiers.map(f => f.match(/^(.*messages\/c?\d+)\/(messages\.(json|csv)|channel\.json)$/i)?.[1]).filter(Boolean));
    for (const d of dossiers) {
      const fCh = `${d}/channel.json`, fJ = `${d}/messages.json`, fC = `${d}/messages.csv`;
      let ch = {};
      if (e.fichiers.includes(fCh)) { try { ch = jsonDe(e, fCh); } catch {} utilises.push(fCh); }
      const cid = ch.id || d.match(/c?(\d+)$/)[1];
      let lignes = [];
      if (e.fichiers.includes(fJ)) { lignes = jsonDe(e, fJ) || []; utilises.push(fJ); }
      else if (e.fichiers.includes(fC)) { lignes = csv(texteDe(e, fC)); utilises.push(fC); }
      const messages = lignes.map(m => ({
        id: String(m.ID ?? m.id),
        horodatage: iso(m.Timestamp ?? m.timestamp),
        role: 'user', auteur: 'proprio', modele: null,
        texte: String(m.Contents ?? m.content ?? ''),
        pieces_jointes: String(m.Attachments ?? m.attachments ?? '').split(/\s+/).filter(Boolean).map(u => u.split('?')[0].split('/').pop()),
        parent_id: null,
      })).filter(m => m.texte.trim() || m.pieces_jointes.length);
      if (!messages.length) continue;
      messages.sort((a, b) => String(a.horodatage).localeCompare(String(b.horodatage)));
      const titre = ch.name ? `${ch.guild?.name ? ch.guild.name + ' #' : '#'}${ch.name}` : (index[cid] || `Canal ${cid}`);
      conversations.push({ id: String(cid), titre, canal: nomCanal(ch), debut: messages[0].horodatage, fin: messages.at(-1).horodatage, meta: { type_canal: ch.type ?? null, serveur: ch.guild?.name || null, format: 'paquet-discord' }, messages });
    }
    // 2. DiscordChatExporter.
    for (const f of e.fichiers.filter(x => /\.json$/i.test(x) && !utilises.includes(x))) {
      let j; try { j = jsonDe(e, f); } catch { continue; }
      if (!j?.channel || !Array.isArray(j.messages)) continue;
      utilises.push(f);
      const messages = j.messages.map(m => {
        const moi = ids.has(String(m.author?.id)) || pseudos.has(String(m.author?.name || '').toLowerCase()) || pseudos.has(String(m.author?.nickname || '').toLowerCase());
        return {
          id: String(m.id), horodatage: iso(m.timestamp), role: m.author?.isBot ? 'assistant' : 'user',
          auteur: moi ? 'proprio' : (m.author?.nickname || m.author?.name || 'inconnu'), modele: null,
          texte: String(m.content || '') + (m.embeds?.length ? `\n[${m.embeds.length} intégration(s)]` : ''),
          pieces_jointes: (m.attachments || []).map(a => a.fileName || a.url?.split('/').pop()).filter(Boolean),
          parent_id: m.reference?.messageId || null,
        };
      }).filter(m => m.texte.trim() || m.pieces_jointes.length);
      if (!messages.length) continue;
      const ch = { ...j.channel, guild: j.guild };
      conversations.push({ id: String(j.channel.id), titre: `${j.guild?.name ? j.guild.name + ' #' : '#'}${j.channel.name || j.channel.id}`, canal: nomCanal(ch), debut: messages[0].horodatage, fin: messages.at(-1).horodatage, meta: { categorie: j.channel.category || null, serveur: j.guild?.name || null, format: 'discordchatexporter' }, messages });
    }
    return { conversations, fichiersUtilises: e.type === 'dossier' ? utilises : e.fichiers };
  },
};
