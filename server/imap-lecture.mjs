// Boîte mail IMAP en LECTURE seule (lot D, 06/12/2026) : sans dépendance (node:tls), juste ce qu'il faut pour chercher et
// lire. La boîte est ouverte par EXAMINE (lecture seule : rien n'est marqué lu), les corps sont lus par BODY.PEEK.
// Aucun envoi, aucun déplacement, aucune suppression : ces commandes IMAP ne sont jamais écrites ici.
// Recherche : la syntaxe Gmail courante est traduite (from:, to:, subject:, newer_than:7d, older_than:, is:unread, mots).
import tls from 'node:tls';
import net from 'node:net';

const MOIS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateImap = d => `${d.getUTCDate()}-${MOIS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
// Chaîne IMAP entre guillemets : ASCII imprimable seulement (les accents sont retirés : SEARCH reste simple et sûr).
const ascii = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\x20-\x7e]/g, '');
const qLogin = s => `"${String(s).replace(/[\\"]/g, m => `\\${m}`)}"`;
export const q = s => `"${ascii(s).replace(/[\\"]/g, m => `\\${m}`)}"`;

/** Requête façon Gmail → critères IMAP SEARCH. Pur. */
export function critereImap(requete = '', maintenant = new Date()) {
  const out = [];
  const re = /(-?)(from|to|subject|newer_than|older_than|is|in|label):("[^"]*"|\S+)|"([^"]+)"|(\S+)/gi;
  let m;
  while ((m = re.exec(String(requete || '')))) {
    const [, neg, cle, val0, phrase, mot] = m;
    if (cle) {
      const val = val0.replace(/^"|"$/g, '');
      const k = cle.toLowerCase();
      let c = null;
      if (k === 'from') c = `FROM ${q(val)}`;
      else if (k === 'to') c = `TO ${q(val)}`;
      else if (k === 'subject') c = `SUBJECT ${q(val)}`;
      else if (k === 'newer_than' || k === 'older_than') {
        const d = /^(\d{1,4})([dwmy])$/i.exec(val); if (!d) continue;
        const jours = Number(d[1]) * { d: 1, w: 7, m: 30, y: 365 }[d[2].toLowerCase()];
        c = `${k === 'newer_than' ? 'SINCE' : 'BEFORE'} ${dateImap(new Date(maintenant.getTime() - jours * 86400e3))}`;
      } else if (k === 'is') c = { unread: 'UNSEEN', read: 'SEEN', starred: 'FLAGGED', important: 'FLAGGED' }[val.toLowerCase()] || null;
      if (c) out.push(neg ? `NOT ${c}` : c);
      continue;
    }
    const t = phrase || mot;
    if (ascii(t).trim()) out.push(`TEXT ${q(t)}`);
  }
  return out.length ? out.join(' ') : 'ALL';
}

// ---------- Décodage des en-têtes et du MIME ----------
function decoderCharset(buf, charset = 'utf-8') {
  const cs = String(charset || 'utf-8').toLowerCase().replace(/^"|"$/g, '');
  try { return new TextDecoder(cs === 'latin1' || cs === 'iso-8859-1' ? 'windows-1252' : cs).decode(buf); } catch { return buf.toString('utf8'); }
}
const qpEnOctets = s => { const o = []; const t = String(s).replace(/=\r?\n/g, ''); for (let i = 0; i < t.length; i++) { if (t[i] === '=' && /^[0-9a-f]{2}$/i.test(t.slice(i + 1, i + 3))) { o.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2; } else o.push(t.charCodeAt(i) & 0xff); } return Buffer.from(o); };
/** En-tête encodé RFC 2047 (=?utf-8?B?…?= / =?iso-8859-1?Q?…?=) → texte. Pur. */
export function decoderEntete(v) {
  return String(v || '').replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, cs, enc, t) => {
    try { return decoderCharset(enc.toLowerCase() === 'b' ? Buffer.from(t, 'base64') : qpEnOctets(t.replace(/_/g, ' ')), cs); } catch { return t; }
  }).replace(/\s+/g, ' ').trim();
}
/** En-têtes bruts → { nom en minuscules: valeur } (lignes repliées recollées). Pur. */
export function lireEntetes(texte) {
  const o = {};
  for (const l of String(texte || '').replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) { const i = l.indexOf(':'); if (i > 0) { const k = l.slice(0, i).trim().toLowerCase(); if (!(k in o)) o[k] = l.slice(i + 1).trim(); } }
  return o;
}
const param = (v, nom) => { const m = new RegExp(`${nom}\\*?=("([^"]*)"|[^;\\s]+)`, 'i').exec(String(v || '')); return m ? (m[2] ?? m[1]).replace(/^utf-8''/i, '') : null; };
const sansHtml = h => String(h).replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, '').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();

/** Message brut (octets) → { entetes, texte, pieces_jointes }. Pur. */
export function lireMime(brut) {
  const b = Buffer.isBuffer(brut) ? brut : Buffer.from(String(brut), 'binary');
  const textes = [], htmls = [], pj = [];
  const partie = (buf, profondeur = 0) => {
    const s = buf.toString('latin1');
    const fin = s.search(/\r?\n\r?\n/);
    const tete = fin < 0 ? s : s.slice(0, fin);
    const corps = fin < 0 ? Buffer.alloc(0) : buf.subarray(Buffer.byteLength(s.slice(0, fin), 'latin1') + (s.slice(fin).startsWith('\r\n\r\n') ? 4 : 2));
    const h = lireEntetes(tete);
    const ct = h['content-type'] || 'text/plain';
    const type = ct.split(';')[0].trim().toLowerCase();
    const nomFichier = param(h['content-disposition'], 'filename') || param(ct, 'name');
    if (type.startsWith('multipart/') && profondeur < 8) {
      const bord = param(ct, 'boundary'); if (!bord) return h;
      const c = corps.toString('latin1');
      const morceaux = c.split(`--${bord}`).slice(1);
      for (const m of morceaux) { if (m.startsWith('--')) break; partie(Buffer.from(m.replace(/^\r?\n/, ''), 'latin1'), profondeur + 1); }
      return h;
    }
    const enc = String(h['content-transfer-encoding'] || '').toLowerCase();
    const octets = enc === 'base64' ? Buffer.from(corps.toString('latin1').replace(/\s+/g, ''), 'base64') : enc === 'quoted-printable' ? qpEnOctets(corps.toString('latin1')) : corps;
    if (nomFichier || /^attachment/i.test(h['content-disposition'] || '')) { pj.push({ nom: decoderEntete(nomFichier || 'piece'), type, taille: octets.length }); return h; }
    if (type === 'text/plain') textes.push(decoderCharset(octets, param(ct, 'charset')));
    else if (type === 'text/html') htmls.push(sansHtml(decoderCharset(octets, param(ct, 'charset'))));
    return h;
  };
  const h = partie(b);
  return { entetes: h, texte: (textes.length ? textes : htmls).join('\n\n').slice(0, 20000), pieces_jointes: pj };
}

// ---------- Session IMAP ----------
/** Lecteur de réponses IMAP : lignes + littéraux {n}. Rend { pousser(buf), prochaine() → Promise<{ texte, litteraux }> }. */
export function lecteurImap() {
  let tampon = Buffer.alloc(0);
  const prets = [], attentes = [];
  let courant = null; // { texte, litteraux, besoin }
  const livrer = r => { const a = attentes.shift(); if (a) a(r); else prets.push(r); };
  function analyser() {
    for (;;) {
      if (courant?.besoin != null) {
        if (tampon.length < courant.besoin) return;
        courant.litteraux.push(tampon.subarray(0, courant.besoin)); tampon = tampon.subarray(courant.besoin); courant.besoin = null;
        continue;
      }
      const i = tampon.indexOf('\r\n'); if (i < 0) return;
      const ligne = tampon.subarray(0, i).toString('utf8'); tampon = tampon.subarray(i + 2);
      courant = courant || { texte: '', litteraux: [], etiquettes: [] };
      const m = /\{(\d+)\}$/.exec(ligne);
      courant.texte += ligne;
      if (m) { courant.etiquettes.push(ligne.slice(-120)); courant.besoin = Number(m[1]); if (courant.besoin > 30 * 1024 * 1024) throw new Error('message trop gros'); continue; }
      const r = courant; courant = null; livrer(r);
    }
  }
  return {
    pousser(buf) { tampon = Buffer.concat([tampon, buf]); analyser(); },
    prochaine() { return prets.length ? Promise.resolve(prets.shift()) : new Promise(r => attentes.push(r)); },
  };
}

/**
 * Ouvre une session. compte : { hote, port, utilisateur, secret, dossier, sans_tls? }. connecter (tests) : (opts) → socket.
 * Rend { commande(texte) → { statut, reponses: [{ texte, litteraux }] }, fermer() }.
 */
export async function ouvrirImap(compte, { delai_ms = 20000, connecter = null } = {}) {
  const opts = { host: compte.hote, port: compte.port || 993, servername: compte.hote };
  const sock = connecter ? connecter(opts) : compte.sans_tls ? net.connect(opts) : tls.connect({ ...opts, minVersion: 'TLSv1.2' });
  const L = lecteurImap();
  let erreur = null;
  sock.on('data', d => { try { L.pousser(d); } catch (e) { erreur = e; sock.destroy(); } });
  const fini = new Promise((_, rej) => { sock.on('error', e => rej(erreur || e)); sock.on('close', () => rej(erreur || new Error('connexion IMAP fermée'))); });
  fini.catch(() => {});
  sock.setTimeout?.(delai_ms, () => { erreur = new Error('IMAP : délai dépassé'); sock.destroy(); });
  const lire = () => Promise.race([L.prochaine(), fini]);
  const salut = await lire();
  if (!/^\* (OK|PREAUTH)/i.test(salut.texte)) { sock.destroy(); throw new Error(`IMAP : accueil inattendu (${salut.texte.slice(0, 80)})`); }
  let n = 0;
  async function commande(texte, { suite = null } = {}) {
    const tag = `J${++n}`;
    sock.write(`${tag} ${texte}\r\n`);
    const reponses = [];
    for (;;) {
      const r = await lire();
      if (r.texte.startsWith('+')) { sock.write(suite != null ? `${suite}\r\n` : '*\r\n'); continue; }
      if (r.texte.startsWith(`${tag} `)) { const st = /^\S+ (OK|NO|BAD)/i.exec(r.texte)?.[1]?.toUpperCase() || 'BAD'; return { statut: st, message: r.texte.slice(tag.length + 1), reponses }; }
      reponses.push(r);
    }
  }
  const fermer = () => { try { sock.write(`J${++n} LOGOUT\r\n`); } catch {} setTimeout(() => sock.destroy(), 200).unref?.(); };
  return { commande, fermer };
}

async function session(compte, o, fn) {
  if (!compte?.secret) throw new Error('mot de passe absent : à saisir dans Réglages › Comptes et clés');
  const S = await ouvrirImap(compte, o);
  try {
    // Identifiant et mot de passe en ASCII imprimable : LOGIN ; sinon (accents…) AUTHENTICATE PLAIN, en base64.
    const imprimable = x => /^[\x20-\x7e]*$/.test(x);
    const l = imprimable(compte.utilisateur) && imprimable(compte.secret)
      ? await S.commande(`LOGIN ${qLogin(compte.utilisateur)} ${qLogin(compte.secret)}`)
      : await S.commande('AUTHENTICATE PLAIN', { suite: Buffer.from(`\0${compte.utilisateur}\0${compte.secret}`, 'utf8').toString('base64') });
    if (l.statut !== 'OK') throw new Error('IMAP : connexion refusée (identifiant ou mot de passe ; pour Google, Microsoft ou iCloud, un mot de passe d’application)');
    const e = await S.commande(`EXAMINE ${q(compte.dossier || 'INBOX')}`);
    if (e.statut !== 'OK') throw new Error(`IMAP : dossier « ${compte.dossier || 'INBOX'} » introuvable`);
    return await fn(S);
  } finally { S.fermer(); }
}

/** Cherche : [{ id, de, a, objet, date, extrait, libelles }] (le plus récent d'abord), comme gmail.chercher. */
export async function chercherImap(compte, requete = '', max = 10, o = {}) {
  max = Math.min(Math.max(Number(max) || 10, 1), 25);
  return session(compte, o, async S => {
    const r = await S.commande(`UID SEARCH ${critereImap(requete, o.maintenant ? o.maintenant() : new Date())}`);
    if (r.statut !== 'OK') throw new Error(`IMAP : recherche refusée (${r.message.slice(0, 80)})`);
    const uids = (r.reponses.find(x => /^\* SEARCH/i.test(x.texte))?.texte.replace(/^\* SEARCH/i, '').trim().split(/\s+/) || []).filter(x => /^\d+$/.test(x)).map(Number).sort((a, b) => a - b).slice(-max).reverse();
    if (!uids.length) return [];
    const f = await S.commande(`UID FETCH ${uids.join(',')} (UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID REFERENCES)] BODY.PEEK[TEXT]<0.600>)`);
    const parUid = new Map();
    for (const x of f.reponses) {
      const uid = /UID (\d+)/i.exec(x.texte)?.[1]; if (!uid) continue;
      // Les éléments peuvent revenir dans un autre ordre : chaque littéral est repéré par ce qui le précède.
      const lit = re => { const i = x.etiquettes.findIndex(e => re.test(e)); return i >= 0 ? x.litteraux[i].toString('utf8') : ''; };
      const h = lireEntetes(lit(/HEADER\.FIELDS/i));
      const brut = lit(/BODY\[TEXT\]/i);
      parUid.set(Number(uid), { id: uid, message_id: h['message-id'] || '', references: h.references || '', de: decoderEntete(h.from), a: decoderEntete(h.to), objet: decoderEntete(h.subject), date: h.date || '', extrait: brut.replace(/=\r?\n/g, '').replace(/<[^>]+>/g, ' ').replace(/^[A-Za-z-]+:.*$/gm, '').replace(/--[\w=._-]{6,}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200), libelles: /\\Seen/i.test(x.texte) ? [] : ['UNREAD'] });
    }
    return uids.map(u => parUid.get(u)).filter(Boolean);
  });
}

/** Lit un mail entier (id = UID donné par chercherImap), sans le marquer lu. */
export async function lireImap(compte, id, o = {}) {
  if (!/^\d{1,10}$/.test(String(id))) throw new Error('id : numéro donné par chercher_mails');
  return session(compte, o, async S => {
    const f = await S.commande(`UID FETCH ${id} (UID BODY.PEEK[])`);
    const x = f.reponses.find(r => new RegExp(`UID ${id}\\b`).test(r.texte) && r.litteraux.length);
    if (!x) throw new Error('mail introuvable');
    const m = lireMime(x.litteraux[0]);
    const h = m.entetes;
    return { id: String(id), de: decoderEntete(h.from), a: decoderEntete(h.to), cc: decoderEntete(h.cc), objet: decoderEntete(h.subject), date: h.date || '', texte: m.texte, pieces_jointes: m.pieces_jointes, reponse_a: decoderEntete(h['reply-to']), message_id: h['message-id'] || '', references: h.references || '' };
  });
}

/** Essai de connexion (Réglages › Tester) : { ok, messages } sans rien lire. */
export async function testerImap(compte, o = {}) {
  return session(compte, o, async S => { const r = await S.commande(`STATUS ${q(compte.dossier || 'INBOX')} (MESSAGES UNSEEN)`); const m = /MESSAGES (\d+).*UNSEEN (\d+)/i.exec(r.reponses.map(x => x.texte).join(' ')); return { ok: true, messages: m ? Number(m[1]) : null, non_lus: m ? Number(m[2]) : null }; });
}
