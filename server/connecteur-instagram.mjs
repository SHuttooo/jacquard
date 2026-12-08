// Messagerie unifiée, lot 2 (06/12) : Instagram par l'API OFFICIELLE « Instagram API with Instagram Login »
// (compte professionnel ou Créateur, autorisations instagram_business_basic + instagram_business_manage_messages).
// Doc vérifiée le 06/12/2026 (developers.facebook.com/docs/instagram-platform/…) :
//   - conversations : GET graph.instagram.com/v27.0/me/conversations?platform=instagram → data[{ id, updated_time }]
//   - messages d'une conversation : GET /<conv>?fields=messages → messages.data[{ id, created_time }]
//     (détails disponibles pour les 20 derniers messages seulement) ; détail : GET /<msg>?fields=id,created_time,from,to,message
//   - jeton longue durée (60 jours) : GET graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=…
//     (jeton âgé d'au moins 24 h et pas expiré) → { access_token, token_type, expires_in }
//   - envoi : POST /v27.0/<IG_ID>/messages { recipient: { id }, message: { text } } (1000 octets max), dans la fenêtre de
//     24 h qui suit le dernier message de la personne.
// Pas de webhook (le NAS n'est pas joignable depuis Internet) : interrogation toutes les ~10 min et sur « Actualiser ».
// Le jeton est un SECRET : fichier 0600 dans le dossier des secrets de la messagerie, jamais dans le dépôt, jamais renvoyé
// à l'interface (seulement l'état : relié, expire le …, à reconnecter).
import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync, chmodSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { compteSur } from './messages-modele.mjs';

export const IG_HOTE = 'https://graph.instagram.com';
export const IG_VERSION = 'v27.0';
export const IG_API = `${IG_HOTE}/${IG_VERSION}`;
const JOUR = 24 * 3600e3;
export const RAFRAICHIR_AVANT_J = 10;   // rafraîchi quand il reste moins de 10 jours
export const FENETRE_REPONSE_H = 24;

const ecrireSecret = (f, o) => { mkdirSync(dirname(f), { recursive: true, mode: 0o700 }); const t = `${f}.tmp-${randomBytes(4).toString('hex')}`; writeFileSync(t, JSON.stringify(o, null, 2), { mode: 0o600 }); renameSync(t, f); try { chmodSync(f, 0o600); } catch {} };

/** Un message de l'API → forme commune de la boîte (server/messages-modele.mjs). */
export function normaliserMessageInstagram(m, { igId, compte = 'principal', conv, titre = null } = {}) {
  const de = m?.from || {};
  const moi = !!igId && String(de.id || '') === String(igId);
  const autre = moi ? (m?.to?.data || [])[0] : de;
  return {
    reseau: 'instagram', compte, conversation: String(conv || ''), conversation_titre: titre || (autre?.username ? `@${autre.username}` : 'Instagram'), id: String(m?.id || ''),
    de: { nom: de.username ? `@${de.username}` : (moi ? 'Moi' : 'inconnu'), id: String(de.id || '') }, moi, date: m?.created_time || null, texte: String(m?.message || ''),
    pieces_jointes: (m?.attachments?.data || []).map((a, i) => { const u = a.image_data?.url || a.video_data?.url || a.file_url || null; return { nom: a.name || `piece-jointe-${i + 1}${a.image_data ? '.jpg' : a.video_data ? '.mp4' : ''}`, type: a.mime_type || (a.image_data ? 'image/jpeg' : a.video_data ? 'video/mp4' : null), taille: a.size || null, ...(u ? { source: u } : {}) }; }),
    meta: { type: 'instagram' },
  };
}

export function creerConnecteurInstagram({ fichier, fetch: f = globalThis.fetch, maintenant = () => new Date() }) {
  const lire = () => { try { return existsSync(fichier) ? JSON.parse(readFileSync(fichier, 'utf8')) : null; } catch { return null; } };
  const ecrire = o => ecrireSecret(fichier, o);
  const appel = async (url, opts = {}) => {
    const r = await f(url, { ...opts, headers: { 'user-agent': 'Jacquard (messagerie)', ...(opts.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) {
      const e = j.error || {};
      throw Object.assign(new Error(`Instagram : ${e.message || r.status}`), { code: e.code === 190 ? 'jeton' : r.status === 429 || e.code === 4 || e.code === 17 ? 'limite' : 'instagram', statut: r.status, api: e.code || null });
    }
    return j;
  };
  const avecJeton = (chemin, jeton, params = {}) => `${IG_API}${chemin}?${new URLSearchParams({ ...params, access_token: jeton })}`;

  function etat() {
    const c = lire();
    if (!c?.jeton) return { relie: false };
    const reste = c.expire_le ? new Date(c.expire_le).getTime() - maintenant().getTime() : null;
    return { relie: true, username: c.username || null, ig_id: c.ig_id || null, app_id: c.app_id || null, expire_le: c.expire_le || null, expire_estimee: !!c.expire_estimee,
      a_reconnecter: !!c.a_reconnecter || (reste != null && reste <= 0), derniere_synchro: c.derniere_synchro || null, erreur: c.erreur || null };
  }
  // Coller un jeton (Réglages / « + Ajouter un compte ») : vérifié tout de suite auprès d'Instagram.
  async function enregistrer({ jeton, app_id = null } = {}) {
    jeton = String(jeton || '').trim();
    if (!/^[A-Za-z0-9_|.-]{20,600}$/.test(jeton)) throw new Error('jeton Instagram illisible (colle le jeton longue durée en entier)');
    const moi = await appel(avecJeton('/me', jeton, { fields: 'user_id,username' }));
    const n = maintenant();
    const c = { jeton, app_id: app_id ? String(app_id).replace(/\D/g, '').slice(0, 30) || null : null, ig_id: String(moi.user_id || moi.id || ''), username: moi.username || null,
      obtenu_le: n.toISOString(), expire_le: new Date(n.getTime() + 60 * JOUR).toISOString(), expire_estimee: true, a_reconnecter: false, erreur: null };
    ecrire(c);
    return etat();
  }
  async function tester() {
    const c = lire(); if (!c?.jeton) throw Object.assign(new Error('Instagram pas relié'), { code: 'non_configure' });
    try { const moi = await appel(avecJeton('/me', c.jeton, { fields: 'user_id,username' })); ecrire({ ...c, username: moi.username || c.username, ig_id: String(moi.user_id || c.ig_id || ''), erreur: null, a_reconnecter: false }); return { ok: true, ...etat() }; }
    catch (e) { ecrire({ ...c, erreur: e.message, a_reconnecter: e.code === 'jeton' }); throw e; }
  }
  // Jeton longue durée : rafraîchi avant échéance (âge ≥ 24 h, il reste < 10 jours ou l'échéance n'est qu'estimée).
  async function rafraichirSiBesoin({ force = false } = {}) {
    const c = lire(); if (!c?.jeton) return { fait: false, raison: 'non relié' };
    const n = maintenant().getTime();
    const age = n - new Date(c.obtenu_le || 0).getTime();
    const reste = c.expire_le ? new Date(c.expire_le).getTime() - n : 0;
    if (reste <= 0 && c.expire_le) { ecrire({ ...c, a_reconnecter: true, erreur: 'jeton expiré : colle un nouveau jeton' }); return { fait: false, raison: 'expiré' }; }
    if (age < JOUR) return { fait: false, raison: 'jeton de moins de 24 h' };
    if (!force && !c.expire_estimee && reste > RAFRAICHIR_AVANT_J * JOUR) return { fait: false, raison: 'pas encore' };
    try {
      const r = await appel(`${IG_HOTE}/refresh_access_token?${new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: c.jeton })}`);
      if (!r.access_token) throw new Error('Instagram : réponse sans jeton');
      ecrire({ ...c, jeton: r.access_token, obtenu_le: new Date(n).toISOString(), expire_le: new Date(n + (Number(r.expires_in) || 60 * 86400) * 1000).toISOString(), expire_estimee: false, a_reconnecter: false, erreur: null });
      return { fait: true };
    } catch (e) { ecrire({ ...c, erreur: e.message, a_reconnecter: e.code === 'jeton' }); return { fait: false, raison: e.message }; }
  }
  // Conversations récentes → boîte. Un message déjà rangé n'est pas relu ; une conversation inchangée n'est pas rouverte.
  async function synchroniser(boite, { maxConversations = 25 } = {}) {
    await rafraichirSiBesoin();
    const c = lire(); if (!c?.jeton) throw Object.assign(new Error('Instagram pas relié : « + Ajouter un compte » › Instagram'), { code: 'non_configure' });
    const compte = compteSur(c.username || 'principal');
    let total = { ajoutes: 0, doublons: 0, rejets: 0, conversations: 0 };
    try {
      const l = await appel(avecJeton('/me/conversations', c.jeton, { platform: 'instagram', fields: 'id,updated_time' }));
      for (const cv of (l.data || []).slice(0, maxConversations)) {
        const cle = `instagram:${cv.id}`;
        if (cv.updated_time && boite.curseur(cle) === String(cv.updated_time)) continue;
        const d = await appel(avecJeton(`/${encodeURIComponent(cv.id)}`, c.jeton, { fields: 'messages' }));
        const nouveaux = [];
        for (const mm of (d.messages?.data || []).slice(0, 20)) {
          if (boite.db.prepare('SELECT 1 FROM messages WHERE reseau = ? AND compte = ? AND id = ?').get('instagram', compte, String(mm.id))) continue;
          let m; try { m = await appel(avecJeton(`/${encodeURIComponent(mm.id)}`, c.jeton, { fields: 'id,created_time,from,to,message,attachments' })); } catch { continue; }
          nouveaux.push(normaliserMessageInstagram(m, { igId: c.ig_id, compte, conv: cv.id }));
        }
        // Titre stable : l'autre personne (pas le dernier expéditeur).
        const autre = nouveaux.find(x => !x.moi)?.conversation_titre; if (autre) for (const x of nouveaux) x.conversation_titre = autre;
        const r = nouveaux.length ? boite.ajouter(nouveaux, { origine: 'instagram', nom: `instagram:${compte}`, format: 'instagram-api' }) : { ajoutes: 0, doublons: 0, rejets: 0 };
        if (cv.updated_time) boite.curseur(cle, String(cv.updated_time));
        total = { ajoutes: total.ajoutes + r.ajoutes, doublons: total.doublons + r.doublons, rejets: total.rejets + r.rejets, conversations: total.conversations + 1 };
      }
      ecrire({ ...lire(), derniere_synchro: maintenant().toISOString(), erreur: null });
    } catch (e) { ecrire({ ...lire(), erreur: e.message, a_reconnecter: e.code === 'jeton' }); throw e; }
    return total;
  }
  // Envoi réel : appelé SEULEMENT par la route du clic « Envoyer » de l’utilisateur sur la carte (POST /api/envois/:id).
  async function envoyer({ destinataire, texte }) {
    const c = lire(); if (!c?.jeton || !c.ig_id) throw new Error('Instagram pas relié');
    if (!/^\d{5,30}$/.test(String(destinataire || ''))) throw new Error('destinataire Instagram inconnu');
    if (Buffer.byteLength(String(texte || ''), 'utf8') > 1000) throw new Error('message Instagram trop long (1000 octets au plus)');
    const r = await appel(`${IG_API}/${encodeURIComponent(c.ig_id)}/messages`, { method: 'POST', headers: { authorization: `Bearer ${c.jeton}`, 'content-type': 'application/json' },
      body: JSON.stringify({ recipient: { id: String(destinataire) }, message: { text: String(texte) } }) });
    return { message_id: r.message_id || null, de: c.username ? `@${c.username}` : 'Instagram' };
  }
  const retirer = () => { try { rmSync(fichier, { force: true }); } catch {} return { relie: false }; };
  return { etat, enregistrer, tester, rafraichirSiBesoin, synchroniser, envoyer, retirer, relie: () => !!lire()?.jeton };
}
