// Notifications sur le téléphone (Web Push), sans service tiers ni paquet : clés VAPID générées une fois.
// Le contenu (titre du fil + une ligne) est CHIFFRÉ de bout en bout (RFC 8291, aes128gcm) : le service de push du
// téléphone (Google, Mozilla…) ne voit qu'un paquet illisible. Le texte est en plus nettoyé (jetons, clés, mots de passe
// masqués) car il s'affiche sur l'écran verrouillé. Un ancien abonnement sans clés reçoit un message vide, et le
// téléphone, réveillé, demande lui-même à Jacquard ce qui l'attend.
import { generateKeyPairSync, createSign, createECDH, createHmac, createCipheriv, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { creerSilence } from './notifs-silence.mjs';

const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deb64u = s => Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const hmac = (cle, ...donnees) => { const h = createHmac('sha256', cle); for (const d of donnees) h.update(d); return h.digest(); };

// Texte affichable sur un écran verrouillé : une ligne, court, sans rien qui ressemble à un secret.
export function nettoyer(s, max = 140) {
  let t = String(s ?? '').replace(/```[\s\S]*?```/g, ' ').replace(/[`*_#>|]/g, '').replace(/\s+/g, ' ').trim();
  t = t
    .replace(/\b(sk|pk|rk)-[A-Za-z0-9_-]{12,}/g, '•••')                       // clés API (OpenAI, Anthropic…)
    .replace(/\b(gh[pousr]|glpat|xox[abpr])[-_][A-Za-z0-9_-]{10,}/g, '•••')   // jetons GitHub, GitLab, Slack
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '•••')                                  // AWS
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g, '•••') // JWT
    .replace(/-----BEGIN [A-Z ]+-----[\s\S]*?(-----END [A-Z ]+-----|$)/g, '•••')
    .replace(/\b((?:mot de passe|password|passwd|pwd|secret|token|jeton|api[_-]?key|cl[ée] api)\s*[:=]\s*)\S+/gi, '$1•••')
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, '•••')
    .replace(/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, '•••');
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

// Chiffrement Web Push (RFC 8291 + RFC 8188, un seul enregistrement).
export function chiffrer(texte, { p256dh, auth }) {
  const uaPublic = deb64u(p256dh), authSecret = deb64u(auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error('clés d’abonnement invalides');
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(uaPublic);
  const ikm = hmac(hmac(authSecret, secret), Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1]));
  const sel = randomBytes(16);
  const prk = hmac(sel, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])).subarray(0, 12);
  const c = createCipheriv('aes-128-gcm', cek, nonce);
  const chiffre = Buffer.concat([c.update(Buffer.concat([Buffer.from(texte, 'utf8'), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([sel, rs, Buffer.from([asPublic.length]), asPublic, chiffre]);
}

export function createPush({ db }) {
  const dir = process.env.JACQUARD_TEST_DIR ? join(process.env.JACQUARD_TEST_DIR, 'secrets') : (process.env.JACQUARD_SECRETS_DIR || join(homedir(), '.jacquard')); // JACQUARD_SECRETS_DIR : instance importée (A13)
  mkdirSync(dir, { recursive: true });
  const f = join(dir, 'vapid.json');
  let k;
  if (existsSync(f)) k = JSON.parse(readFileSync(f, 'utf8'));
  else {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    k = { prive: privateKey.export({ type: 'pkcs8', format: 'pem' }), public: b64u(publicKey.export({ type: 'spki', format: 'der' }).subarray(-65)) };
    writeFileSync(f, JSON.stringify(k), { mode: 0o600 });
  }
  db.raw.exec(`CREATE TABLE IF NOT EXISTS push_abonnements (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL, appareil TEXT, created_at TEXT NOT NULL)`);
  for (const c of ['p256dh TEXT', 'auth TEXT']) { try { db.raw.exec(`ALTER TABLE push_abonnements ADD COLUMN ${c}`); } catch {} }
  // Journal des notifications envoyées (sans le texte chiffré) : preuve de livraison au service de push, et débogage.
  db.raw.exec(`CREATE TABLE IF NOT EXISTS push_journal (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, type TEXT, thread_id TEXT, titre TEXT, corps TEXT, url TEXT, resultats TEXT, cree_le TEXT NOT NULL)`);

  function jwt(aud) {
    const h = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
    const p = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:jacquard@localhost' }));
    const sig = createSign('SHA256').update(`${h}.${p}`).sign({ key: k.prive, dsaEncoding: 'ieee-p1363' });
    return `${h}.${p}.${b64u(sig)}`;
  }
  // n : { type, titre, corps, url, tag, thread_id, demande, perm, envoi }. Sans n : message vide (ancien comportement).
  // Interrupteur global « silencieux » (06/12, server/notifs-silence.mjs) : rien ne part vers les appareils ; la ligne
  // reste au journal (type, titre) pour que la cloche les montre ensuite.
  const silence = creerSilence(db.raw);
  async function envoyer(userId, n = null) {
    if (silence.actif(userId)) {
      try { db.raw.prepare(`INSERT INTO push_journal(user_id, type, thread_id, titre, corps, url, resultats, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(userId, n?.type || 'vide', n?.thread_id || null, n ? nettoyer(n.titre, 80) : null, n ? nettoyer(n.corps, 160) : null, n?.url || null, JSON.stringify([{ silence: true }]), new Date().toISOString()); } catch {}
      return [];
    }
    const subs = db.raw.prepare(`SELECT endpoint, p256dh, auth FROM push_abonnements WHERE user_id = ?`).all(userId);
    const charge = n ? JSON.stringify({ ...n, titre: nettoyer(n.titre, 80), corps: nettoyer(n.corps, 160) }) : null;
    const resultats = await Promise.all(subs.map(async s => {
      const hote = (() => { try { return new URL(s.endpoint).host; } catch { return '?'; } })();
      try {
        const aud = new URL(s.endpoint).origin;
        const headers = { TTL: '86400', Urgency: n?.type === 'attente' ? 'high' : 'normal', Authorization: `vapid t=${jwt(aud)}, k=${k.public}` };
        let body;
        if (charge && s.p256dh && s.auth) { body = chiffrer(charge, s); headers['Content-Encoding'] = 'aes128gcm'; headers['Content-Type'] = 'application/octet-stream'; }
        if (n?.tag) headers.Topic = String(n.tag).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || undefined; // le service remplace un message pas encore livré du même fil
        if (!headers.Topic) delete headers.Topic;
        const r = await fetch(s.endpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(10000) });
        if (r.status === 404 || r.status === 410) db.raw.prepare(`DELETE FROM push_abonnements WHERE endpoint = ?`).run(s.endpoint); // abonnement expiré
        return { hote, statut: r.status, chiffre: !!body };
      } catch (e) { console.error('push :', e.message); return { hote, erreur: e.message }; }
    }));
    try { db.raw.prepare(`INSERT INTO push_journal(user_id, type, thread_id, titre, corps, url, resultats, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(userId, n?.type || 'vide', n?.thread_id || null, n ? nettoyer(n.titre, 80) : null, n ? nettoyer(n.corps, 160) : null, n?.url || null, JSON.stringify(resultats), new Date().toISOString()); } catch {}
    return resultats;
  }
  function abonner(userId, sub, appareil) {
    const ep = String(sub?.endpoint || '');
    if (!/^https:\/\//.test(ep)) throw new Error('abonnement invalide');
    const p256dh = sub?.keys?.p256dh ? String(sub.keys.p256dh) : null, auth = sub?.keys?.auth ? String(sub.keys.auth) : null;
    db.raw.prepare(`INSERT OR REPLACE INTO push_abonnements(endpoint, user_id, appareil, created_at, p256dh, auth) VALUES (?, ?, ?, ?, ?, ?)`).run(ep, userId, String(appareil || '').slice(0, 120), new Date().toISOString(), p256dh, auth);
  }
  const desabonner = (userId, endpoint) => db.raw.prepare(`DELETE FROM push_abonnements WHERE user_id = ? AND endpoint = ?`).run(userId, String(endpoint || '')).changes;
  const journal = (userId, n = 20) => db.raw.prepare(`SELECT id, type, thread_id, titre, corps, url, resultats, cree_le FROM push_journal WHERE user_id = ? ORDER BY id DESC LIMIT ?`).all(userId, n).map(x => ({ ...x, resultats: JSON.parse(x.resultats || '[]') }));
  const appareils = userId => db.raw.prepare(`SELECT endpoint, appareil, created_at FROM push_abonnements WHERE user_id = ? ORDER BY created_at DESC`).all(userId).map(x => ({ hote: (() => { try { return new URL(x.endpoint).host; } catch { return '?'; } })(), endpoint: x.endpoint, appareil: x.appareil, depuis: x.created_at }));
  return { clePublique: k.public, envoyer, silence: userId => silence.lire(userId), reglerSilence: (userId, mode) => silence.regler(userId, mode), abonner, desabonner, journal, appareils, nb: userId => db.raw.prepare(`SELECT COUNT(*) n FROM push_abonnements WHERE user_id = ?`).get(userId).n };
}
