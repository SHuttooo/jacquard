// Messagerie unifiée, lot 2 (06/12) : Discord par BOT OFFICIEL, en direct par la passerelle (WebSocket natif de Node,
// aucune dépendance). Le bot lit les salons des serveurs où l’utilisateur l'a invité et les messages privés envoyés AU bot ;
// il n'a jamais accès au compte perso de l’utilisateur (un « selfbot » est interdit par Discord : jamais fait ici).
//   Intents : GUILDS, GUILD_MESSAGES, DIRECT_MESSAGES, MESSAGE_CONTENT (à cocher dans le portail développeur).
//   Invitation : https://discord.com/oauth2/authorize?client_id=<appli>&scope=bot&permissions=<lire salons + historique + envoyer>
// Le jeton est un SECRET (fichier 0600 du dossier des secrets de la messagerie, discord-bot.json), jamais renvoyé à
// l'interface. Envoi : seulement sur le clic « Envoyer » de l’utilisateur (carte « Message à valider », POST /api/envois/:id).
import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync, chmodSync, rmSync } from 'node:fs';
import { dirname, basename } from 'node:path';
import { randomBytes } from 'node:crypto';

export const API = 'https://discord.com/api/v10';
export const PASSERELLE = 'wss://gateway.discord.gg/?v=10&encoding=json';
export const INTENTS = (1 << 0) | (1 << 9) | (1 << 12) | (1 << 15);          // GUILDS | GUILD_MESSAGES | DIRECT_MESSAGES | MESSAGE_CONTENT
export const PERMISSIONS = (1 << 10) | (1 << 11) | (1 << 16);               // VIEW_CHANNEL | SEND_MESSAGES | READ_MESSAGE_HISTORY
export const lienInvitation = appId => (/^\d{5,25}$/.test(String(appId || '')) ? `https://discord.com/oauth2/authorize?client_id=${appId}&scope=bot&permissions=${PERMISSIONS}` : null);

const ecrireSecret = (f, o) => { mkdirSync(dirname(f), { recursive: true, mode: 0o700 }); const t = `${f}.tmp-${randomBytes(4).toString('hex')}`; writeFileSync(t, JSON.stringify(o, null, 2), { mode: 0o600 }); renameSync(t, f); try { chmodSync(f, 0o600); } catch {} };
export function lireConfDiscord(fichier) { try { return existsSync(fichier) ? JSON.parse(readFileSync(fichier, 'utf8')) : null; } catch { return null; } }
export function enregistrerConfDiscord(fichier, { jeton, app_id = null, salons = null } = {}) {
  const avant = lireConfDiscord(fichier) || {};
  jeton = String(jeton || '').trim() || avant.jeton;
  if (!/^[A-Za-z0-9_.-]{50,100}$/.test(String(jeton || ''))) throw new Error('jeton du bot Discord illisible (Portail développeur › Bot › Reset Token, puis colle-le ici)');
  const c = { ...avant, jeton, app_id: app_id != null ? (String(app_id).replace(/\D/g, '').slice(0, 25) || null) : avant.app_id || null,
    salons: Array.isArray(salons) ? salons.map(String).filter(s => /^\d{5,25}$/.test(s)).slice(0, 100) : avant.salons || [] };
  ecrireSecret(fichier, c);
  return c;
}
export const retirerConfDiscord = fichier => { try { rmSync(fichier, { force: true }); } catch {} };

/** MESSAGE_CREATE de la passerelle (ou message REST) → forme commune de la boîte. */
export function normaliserMessageDiscord(m, { botId = null, salons = new Map(), serveurs = new Map() } = {}) {
  const auteur = m?.author || {};
  const salon = salons.get(String(m?.channel_id)) || null;
  const mp = !m?.guild_id;
  const nomAuteur = auteur.global_name || auteur.username || 'inconnu';
  return {
    reseau: 'discord', compte: 'bot', conversation: String(m?.channel_id || ''),
    conversation_titre: mp ? `Message privé · ${salon?.destinataire || (String(auteur.id) === String(botId) ? 'conversation' : nomAuteur)}` : `#${salon?.nom || m.channel_id}${serveurs.get(String(m.guild_id)) ? ` (${serveurs.get(String(m.guild_id))})` : ''}`,
    id: String(m?.id || ''), de: { nom: nomAuteur, id: String(auteur.id || '') }, moi: !!botId && String(auteur.id) === String(botId), date: m?.timestamp || null, texte: String(m?.content || ''),
    pieces_jointes: (m?.attachments || []).map(a => ({ nom: a.filename || 'piece-jointe', type: a.content_type || null, taille: a.size || null, ...(a.url ? { source: a.url } : {}) })),
    meta: { salon: salon?.nom || String(m?.channel_id || ''), serveur: serveurs.get(String(m?.guild_id)) || null, type: mp ? 'mp' : 'salon' },
  };
}

// Passerelle : HELLO → battements de cœur + IDENTIFY ; READY ; GUILD_CREATE (noms des salons) ; MESSAGE_CREATE → boîte.
// Reprise (RESUME) après coupure ; arrêt net si le jeton est refusé (4004) ou si l'intent « Message Content » n'est pas
// coché (4014) : l'état le dit dans « + Ajouter un compte » › Discord.
export function creerPasserelleDiscord({ jeton, ranger, WebSocketImpl = globalThis.WebSocket, url = PASSERELLE, journal = () => {}, delaiReconnexion = n => Math.min(60e3, 2000 * 2 ** n) }) {
  const E = { ws: null, seq: null, session: null, reprise: null, botId: null, nomBot: null, battement: null, ackRecu: true, essais: 0, arrete: false, etat: 'arrêté', erreur: null, recus: 0, dernier: null };
  const salons = new Map(), serveurs = new Map();
  const envoyer = o => { try { E.ws?.send(JSON.stringify(o)); } catch {} };
  const arreterBattement = () => { if (E.battement) clearInterval(E.battement); E.battement = null; };
  function ouvrir(reprendre = false) {
    if (E.arrete) return;
    if (!WebSocketImpl) { E.etat = 'erreur'; E.erreur = 'WebSocket indisponible dans cette version de Node (22 ou plus requis)'; return; }
    E.etat = 'connexion';
    const ws = new WebSocketImpl(reprendre && E.reprise ? `${E.reprise}/?v=10&encoding=json` : url);
    E.ws = ws;
    ws.onmessage = ev => { let p; try { p = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')); } catch { return; } recevoir(p, reprendre); };
    ws.onclose = ev => {
      arreterBattement();
      if (E.ws !== ws) return;
      const code = ev?.code;
      if (code === 4004) { E.etat = 'erreur'; E.erreur = 'jeton du bot refusé par Discord : colle un nouveau jeton'; E.arrete = true; return; }
      if (code === 4014) { E.etat = 'erreur'; E.erreur = 'intent « Message Content » non autorisé : coche-le dans le portail développeur (Bot › Privileged Gateway Intents)'; E.arrete = true; return; }
      if (E.arrete) { E.etat = 'arrêté'; return; }
      E.etat = 'reconnexion';
      const peutReprendre = ![4007, 4009].includes(code) && E.session;
      if (!peutReprendre) { E.session = null; E.seq = null; }
      const t = setTimeout(() => ouvrir(!!peutReprendre), delaiReconnexion(E.essais++)); t.unref?.();
    };
    ws.onerror = () => {};
  }
  function recevoir(p) {
    if (p.s != null) E.seq = p.s;
    if (p.op === 10) {
      arreterBattement();
      const iv = Number(p.d?.heartbeat_interval) || 41250;
      E.ackRecu = true;
      E.battement = setInterval(() => { if (!E.ackRecu) { try { E.ws?.close(4000); } catch {} return; } E.ackRecu = false; envoyer({ op: 1, d: E.seq }); }, iv); E.battement.unref?.();
      if (E.session && E.seq != null) envoyer({ op: 6, d: { token: jeton, session_id: E.session, seq: E.seq } });
      else envoyer({ op: 2, d: { token: jeton, intents: INTENTS, properties: { os: 'linux', browser: 'jacquard', device: 'jacquard' } } });
      return;
    }
    if (p.op === 11) { E.ackRecu = true; return; }
    if (p.op === 1) { envoyer({ op: 1, d: E.seq }); return; }
    if (p.op === 7) { try { E.ws?.close(4000); } catch {} return; }
    if (p.op === 9) { if (!p.d) { E.session = null; E.seq = null; } try { E.ws?.close(4000); } catch {} return; }
    if (p.op !== 0) return;
    const d = p.d || {};
    if (p.t === 'READY') { E.session = d.session_id; E.reprise = d.resume_gateway_url || null; E.botId = d.user?.id || null; E.nomBot = d.user?.username || null; E.etat = 'connecté'; E.erreur = null; E.essais = 0; return; }
    if (p.t === 'RESUMED') { E.etat = 'connecté'; E.essais = 0; return; }
    if (p.t === 'GUILD_CREATE') { serveurs.set(String(d.id), d.name || ''); for (const c of d.channels || []) salons.set(String(c.id), { nom: c.name || String(c.id) }); return; }
    if (p.t === 'CHANNEL_CREATE' || p.t === 'CHANNEL_UPDATE') { salons.set(String(d.id), { nom: d.name || null, destinataire: d.recipients?.[0]?.global_name || d.recipients?.[0]?.username || null }); return; }
    if (p.t === 'MESSAGE_CREATE') {
      try { ranger([normaliserMessageDiscord(d, { botId: E.botId, salons, serveurs })]); E.recus++; E.dernier = new Date().toISOString(); }
      catch (e) { journal(`discord : message non rangé (${e.message})`); }
    }
  }
  return {
    demarrer() { E.arrete = false; E.erreur = null; if (!E.ws || E.etat === 'arrêté' || E.etat === 'erreur') ouvrir(false); return this.etat(); },
    arreter() { E.arrete = true; arreterBattement(); try { E.ws?.close(1000); } catch {} E.ws = null; E.etat = 'arrêté'; return this.etat(); },
    etat: () => ({ etat: E.etat, erreur: E.erreur, bot: E.nomBot, serveurs: serveurs.size, recus: E.recus, dernier: E.dernier }),
    _recevoir: recevoir, // tests
  };
}

// Envoi réel dans un salon ou un message privé du bot : SEULEMENT sur le clic de l’utilisateur (route POST /api/envois/:id).
// fichiers (07/12) : chemins locaux déjà vérifiés (pièces jointes de la carte validée) ; 10 au plus, 25 Mo au total.
export async function envoyerDiscord({ jeton, salon, texte, fichiers = [], fetch: f = globalThis.fetch }) {
  if (!/^\d{5,25}$/.test(String(salon || ''))) throw new Error('salon Discord inconnu');
  const t = String(texte || '');
  if (!t.trim() && !fichiers.length) throw new Error('message vide');
  if (t.length > 2000) throw new Error('message Discord trop long (2000 caractères au plus)');
  if (fichiers.length > 10) throw new Error('Discord : 10 fichiers au plus par message');
  const charge = { content: t, allowed_mentions: { parse: [] } };
  const entetes = { authorization: `Bot ${jeton}`, 'user-agent': 'Jacquard (messagerie)' };
  let corps;
  if (fichiers.length) { // multipart : payload_json + files[n]
    const fd = new FormData(); let total = 0;
    charge.attachments = fichiers.map((p, i) => ({ id: i, filename: basename(p) }));
    fd.append('payload_json', JSON.stringify(charge));
    fichiers.forEach((p, i) => { const o = readFileSync(p); total += o.length; if (total > 25 * 1024 ** 2) throw new Error('Discord : 25 Mo au plus par message'); fd.append(`files[${i}]`, new Blob([o]), basename(p)); });
    corps = fd;
  } else { corps = JSON.stringify(charge); entetes['content-type'] = 'application/json'; }
  const r = await f(`${API}/channels/${salon}/messages`, { method: 'POST', headers: entetes, body: corps });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Discord : ${j.message || r.status}`);
  return { message_id: j.id || null };
}
