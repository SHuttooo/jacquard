// Messagerie unifiée (30/11) : un connecteur par réseau, même contrat pour tous.
//   { reseau, lecture: 'api' | 'import' | 'pont' | 'aucune', envoi: 'carte' | 'copier' | 'aucun', synchroniser?(boite, o) }
// - LECTURE : import de fichiers d'export (tous les réseaux, sans compte) ; synchronisation par API officielle quand elle
//   existe et que l’utilisateur a relié le compte (Gmail aujourd'hui ; Discord par bot officiel, prêt mais pas relié).
// - ENVOI : JAMAIS depuis un connecteur. Une réponse devient une ligne « envois » en attente (carte « Message à valider »,
//   empreinte du contenu figé, server/accords-exterieurs.mjs). Gmail : la carte peut envoyer (route POST /api/envois/:id,
//   clic de l’utilisateur). Autres réseaux : la carte ne sait que « Copier » (L’utilisateur colle et envoie lui-même dans l'app).
// - Aucun connecteur n'expose d'outil aux agents. Les connecteurs non officiels (ponts WhatsApp, selfbots) ne sont PAS
//   implémentés : risque de bannissement et contraires aux CGU (voir RESEAUX_INFO.risques).
import { sourceGmail } from './messagerie.mjs';
import { decoderEntites, enTetesAutomatiques, corpsAutomatique } from './messages-modele.mjs';

export const RESEAUX_INFO = {
  gmail: { lecture: 'api', envoi: 'carte', comment: 'Déjà relié (Réglages › Messagerie). « Synchroniser » range les mails récents dans la boîte unifiée.', risques: 'Faible : API officielle Google. Jeton du mode Test : 7 jours.' },
  outlook: { lecture: 'import', envoi: 'copier', comment: 'Outlook de l’école : exporter les mails en .eml (glisser depuis Outlook web / Thunderbird) ou .mbox, puis déposer ici. API Microsoft Graph possible plus tard si l’école autorise l’application (OAuth).', risques: 'Faible. L’école peut refuser une application tierce (accord administrateur).' },
  mail: { lecture: 'import', envoi: 'copier', comment: 'Tout fichier .eml ou .mbox.', risques: 'Faible.' },
  whatsapp: { lecture: 'import', envoi: 'copier', comment: 'Dans WhatsApp : la discussion › ⋮ › Plus › Exporter la discussion (avec ou sans médias) → .txt ou .zip, à déposer ici. Une discussion à la fois.', risques: 'Import : aucun. Ponts automatiques (mautrix-whatsapp, Baileys, whatsapp-web.js) : NON branchés, contraires aux CGU de WhatsApp grand public, bannissement possible sans préavis. WhatsApp Business (API officielle) : payant, réservé à un usage pro.' },
  discord: { lecture: 'import', envoi: 'copier', comment: 'Paquet de données (Paramètres › Données et confidentialité › Demander mes données, ~30 jours) ou export DiscordChatExporter (.json). Option bot officiel : lit seulement les salons des serveurs où l’utilisateur l’invite (pas les messages privés).', risques: 'Import : aucun. Bot officiel : faible (prévu par Discord). Selfbot (automatiser son propre compte) : interdit, NON implémenté.' },
  telegram: { lecture: 'import', envoi: 'copier', comment: 'Telegram Desktop › Paramètres › Avancé › Exporter les données Telegram (format JSON) → result.json.', risques: 'Import : aucun. Client API (MTProto, api_id perso) possible plus tard : toléré, mais bannissement en cas d’usage jugé abusif.' },
  signal: { lecture: 'import', envoi: 'copier', comment: 'Signal n’a pas d’export officiel : outil signal-export (sur le PC, base de Signal Desktop) → Markdown, à déposer ici.', risques: 'Import : aucun (lecture locale). signal-cli en appareil lié : non branché, CGU muettes.' },
  sms: { lecture: 'import', envoi: 'copier', comment: 'Android : application « SMS Backup & Restore » → sauvegarde XML, à déposer ici.', risques: 'Aucun (fichier local). Passerelle SMS sur le téléphone : possible plus tard.' },
  linkedin: { lecture: 'import', envoi: 'copier', comment: 'LinkedIn › Préférences › Confidentialité des données › Obtenir une copie de vos données › Messages → messages.csv.', risques: 'Import : aucun. Automatisation de la messagerie : interdite par les CGU, API réservée aux partenaires : NON implémentée.' },
  instagram: { lecture: 'import', envoi: 'copier', comment: 'Instagram › Espace comptes › Télécharger vos informations › Messages, format JSON.', risques: 'Import : aucun. Compte perso : aucun accès API officiel ; automatisation interdite.' },
  messenger: { lecture: 'import', envoi: 'copier', comment: 'Facebook › Espace comptes › Télécharger vos informations › Messages, format JSON.', risques: 'Import : aucun. Compte perso : aucun accès API officiel.' },
  slack: { lecture: 'import', envoi: 'copier', comment: 'Export d’espace de travail (administrateur) → .zip. API officielle possible plus tard (application interne, débit limité).', risques: 'Faible.' },
  autre: { lecture: 'import', envoi: 'copier', comment: 'CSV générique : colonnes date, de, texte, conversation (et moi : oui/non).', risques: 'Aucun.' },
};

// ---------------- Gmail : les mails récents rangés dans la boîte (lecture seule chez Google) ----------------
// Chaque mail lu une fois (déjà présent = pas relu) ; la réponse reste possible dans le fil (Message-ID, References gardés).
export async function synchroniserGmail(boite, gmail, compte, { requete = '', max = 50, adresses = [] } = {}) {
  const s = sourceGmail(gmail, compte);
  if (!s.disponible()) throw Object.assign(new Error(`compte ${compte} pas connecté : Réglages › Messagerie`), { code: 'non_connecte' });
  const liste = await s.lister({ requete, max });
  const moi = adresses.map(a => String(a).toLowerCase());
  const nouveaux = [];
  let reclasses = 0;
  for (const m of liste) {
    const existe = boite.db.prepare('SELECT 1 FROM messages WHERE reseau = ? AND compte = ? AND id = ?').get('gmail', compte, String(m.id));
    // En-têtes d'envoi en nombre (List-Unsubscribe, List-Id, Auto-Submitted, Precedence) lus dans les métadonnées de la liste :
    // un mail déjà rangé est reclassé « automatique » (plus « à répondre ») sans être relu.
    const autoListe = enTetesAutomatiques(m.entetes_auto);
    if (existe) { if (autoListe && boite.marquerAutomatique?.('gmail', compte, m.id, autoListe)) reclasses++; continue; }
    let l; try { l = await s.lire(m.id); } catch { continue; }
    const auto = autoListe || enTetesAutomatiques(l.entetes_auto) || corpsAutomatique(l.texte); // 07/12 : lien de désinscription dans le corps
    l = { ...l, objet: decoderEntites(l.objet || ''), de_nom: l.de_nom ? decoderEntites(l.de_nom) : l.de_nom, texte: l.texte ? decoderEntites(l.texte) : l.texte, extrait: l.extrait ? decoderEntites(l.extrait) : l.extrait };
    nouveaux.push({ reseau: 'gmail', compte, conversation: l.fil || m.fil || m.id, conversation_titre: String(l.objet || '').replace(/^\s*((re|ré|rép|tr|fwd?)\s*:\s*)+/i, '') || l.objet, id: m.id,
      de: { nom: l.de_nom || l.de, id: l.de_adresse || '' }, moi: moi.includes(String(l.de_adresse || '').toLowerCase()), date: l.date, texte: `${l.objet}\n\n${l.texte || l.extrait || ''}`.trim(),
      lu: !m.non_lu, pieces_jointes: (l.pieces_jointes || []).map(p => ({ nom: p.nom || p.filename || 'piece-jointe', type: p.type || p.mimeType || null, taille: p.taille || null })),
      meta: { message_id: l.message_id, references: l.references, repondre_a: l.repondre_a, fil: l.fil || m.fil, objet: l.objet, a: l.a, cc: l.cc, ...(auto ? { auto } : {}), ...(l.images_distantes?.length ? { images_distantes: l.images_distantes } : {}) } });
  }
  const r = boite.ajouter(nouveaux, { origine: 'gmail', nom: `gmail:${compte}`, format: 'gmail-api' });
  boite.curseur(`gmail:${compte}`, new Date().toISOString());
  return { ...r, vus: liste.length, reclasses };
}

// ---------------- Discord : bot officiel (prêt, pas relié) ----------------
// l’utilisateur crée une application sur discord.com/developers, ajoute un bot (intention « Message Content » cochée), l'invite
// sur SES serveurs avec la seule permission « Lire l'historique des messages », et donne le jeton + la liste des salons
// dans Réglages (fichier secret ~/.jacquard/messages/discord-bot.json, jamais dans le dépôt). Lecture seule : le bot ne
// poste rien (Jacquard n'appelle jamais POST /channels/…/messages).
export function connecteurDiscordBot({ jeton, salons = [], fetch: f = globalThis.fetch, base = 'https://discord.com/api/v10', moiIds = [] }) {
  if (!jeton) throw Object.assign(new Error('bot Discord pas configuré (jeton absent)'), { code: 'non_configure' });
  const get = async chemin => {
    const r = await f(`${base}${chemin}`, { method: 'GET', headers: { authorization: `Bot ${jeton}`, 'user-agent': 'Jacquard (messagerie, lecture seule)' } });
    if (r.status === 429) throw Object.assign(new Error('Discord : trop de requêtes, réessaie plus tard'), { code: 'limite' });
    if (!r.ok) throw Object.assign(new Error(`Discord : ${r.status}`), { code: r.status === 401 ? 'jeton' : 'discord' });
    return r.json();
  };
  return {
    reseau: 'discord',
    async synchroniser(boite, { max = 500 } = {}) {
      let total = { ajoutes: 0, doublons: 0, rejets: 0, salons: 0 };
      for (const salon of salons.map(String).filter(s => /^\d{5,25}$/.test(s))) {
        const info = await get(`/channels/${salon}`).catch(() => ({}));
        let apres = boite.curseur(`discord-bot:${salon}`) || '0';
        const msgs = [];
        for (let page = 0; page < Math.ceil(max / 100); page++) {
          const l = await get(`/channels/${salon}/messages?limit=100&after=${encodeURIComponent(apres)}`);
          if (!Array.isArray(l) || !l.length) break;
          l.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
          for (const m of l) msgs.push({ reseau: 'discord', compte: 'bot', conversation: salon, conversation_titre: info.name ? `#${info.name}` : `Salon ${salon}`, id: m.id,
            de: { nom: m.author?.global_name || m.author?.username || 'inconnu', id: m.author?.id || '' }, moi: moiIds.includes(m.author?.id), date: m.timestamp, texte: m.content || '',
            pieces_jointes: (m.attachments || []).map(a => ({ nom: a.filename, type: a.content_type || null, taille: a.size || null, ...(a.url ? { source: a.url } : {}) })), meta: { salon: info.name || salon } });
          apres = l.at(-1).id;
          if (l.length < 100) break;
        }
        const r = boite.ajouter(msgs, { origine: 'discord-bot', nom: `discord:${salon}`, format: 'discord-api' });
        boite.curseur(`discord-bot:${salon}`, apres);
        total = { ajoutes: total.ajoutes + r.ajoutes, doublons: total.doublons + r.doublons, rejets: total.rejets + r.rejets, salons: total.salons + 1 };
      }
      return total;
    },
  };
}
