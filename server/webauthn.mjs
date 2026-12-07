// Clés d'accès (passkeys, WebAuthn) sans dépendance : Windows Hello, empreinte Android, clé de sécurité.
// Le navigateur signe un défi avec une clé privée qui ne quitte jamais l'appareil ; le serveur garde seulement la clé
// publique et vérifie la signature avec node:crypto (ES256, RS256, EdDSA). Aucun secret côté serveur.
// Fonctions pures : le stockage (clés publiques, défis à usage unique) est fait par l'appelant (server/securite.mjs).
import { createHash, createPublicKey, verify as verifierSig, randomBytes } from 'node:crypto';

export const b64u = buf => Buffer.from(buf).toString('base64url');
export const deB64u = s => Buffer.from(String(s || ''), 'base64url');
export const nouveauDefi = () => b64u(randomBytes(32));
const sha256 = b => createHash('sha256').update(b).digest();
const err = m => Object.assign(new Error(m), { code: 400 });

// ---------- CBOR minimal (ce qu'utilisent les authentificateurs : entiers, octets, texte, listes, tables, booléens) ----------
export function cbor(buf, pos = 0) {
  const lire = () => {
    if (pos >= buf.length) throw err('CBOR tronqué');
    const ib = buf[pos++], maj = ib >> 5, ai = ib & 31;
    let n;
    if (ai < 24) n = ai;
    else if (ai === 24) n = buf.readUInt8(pos), pos += 1;
    else if (ai === 25) n = buf.readUInt16BE(pos), pos += 2;
    else if (ai === 26) n = buf.readUInt32BE(pos), pos += 4;
    else if (ai === 27) { const v = buf.readBigUInt64BE(pos); pos += 8; if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw err('CBOR : entier trop grand'); n = Number(v); }
    else throw err('CBOR : longueur indéfinie non prise en charge');
    switch (maj) {
      case 0: return n;
      case 1: return -1 - n;
      case 2: { if (pos + n > buf.length) throw err('CBOR tronqué'); const b = buf.subarray(pos, pos + n); pos += n; return Buffer.from(b); }
      case 3: { if (pos + n > buf.length) throw err('CBOR tronqué'); const s = buf.subarray(pos, pos + n).toString('utf8'); pos += n; return s; }
      case 4: { const a = []; for (let i = 0; i < n; i++) a.push(lire()); return a; }
      case 5: { const m = new Map(); for (let i = 0; i < n; i++) { const k = lire(); m.set(k, lire()); } return m; }
      case 7: if (ai === 20) return false; if (ai === 21) return true; if (ai === 22) return null; throw err('CBOR : valeur simple inconnue');
      default: throw err('CBOR : type non pris en charge');
    }
  };
  const valeur = lire();
  return { valeur, fin: pos };
}

// Clé publique COSE → JWK (pour node:crypto) + algorithme.
export function coseVersJwk(m) {
  if (!(m instanceof Map)) throw err('clé COSE illisible');
  const kty = m.get(1), alg = m.get(3);
  if (kty === 2 && alg === -7 && m.get(-1) === 1) return { alg, jwk: { kty: 'EC', crv: 'P-256', x: b64u(m.get(-2)), y: b64u(m.get(-3)) } };
  if (kty === 3 && alg === -257) return { alg, jwk: { kty: 'RSA', n: b64u(m.get(-1)), e: b64u(m.get(-2)) } };
  if (kty === 1 && alg === -8 && m.get(-1) === 6) return { alg, jwk: { kty: 'OKP', crv: 'Ed25519', x: b64u(m.get(-2)) } };
  throw err(`algorithme de clé non pris en charge (kty ${kty}, alg ${alg})`);
}

// Données d'authentificateur : empreinte du site, drapeaux (présence, vérification de l'utilisateur), compteur, clé.
export function lireAuthData(ad) {
  if (ad.length < 37) throw err('authenticatorData trop court');
  const flags = ad[32];
  const r = { rpIdHash: ad.subarray(0, 32), up: !!(flags & 1), uv: !!(flags & 4), at: !!(flags & 0x40), compteur: ad.readUInt32BE(33) };
  if (r.at) {
    const l = ad.readUInt16BE(53);
    r.credId = Buffer.from(ad.subarray(55, 55 + l));
    const { valeur } = cbor(ad, 55 + l);
    r.cle = coseVersJwk(valeur);
  }
  return r;
}

export function verifierSignature({ alg, jwk }, donnees, signature) {
  const key = createPublicKey({ key: jwk, format: 'jwk' });
  if (alg === -7) return verifierSig('sha256', donnees, { key, dsaEncoding: 'der' }, signature);
  if (alg === -257) return verifierSig('sha256', donnees, key, signature);
  if (alg === -8) return verifierSig(null, donnees, key, signature);
  return false;
}

// Origine acceptée : https sur un hôte autorisé dont le nom est l'identifiant du site (rpId) ; http seulement en local.
export function origineValide(origine, rpId, hotesAutorises) {
  let u; try { u = new URL(origine); } catch { return false; }
  if (u.hostname !== rpId) return false;
  if (!hotesAutorises.has(u.host.toLowerCase())) return false;
  return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname));
}

function clientData(b64, type, defi, rpId, hotes) {
  let c; try { c = JSON.parse(deB64u(b64).toString('utf8')); } catch { throw err('clientDataJSON illisible'); }
  if (c.type !== type) throw err(`type ${c.type} inattendu`);
  if (!defi || c.challenge !== defi) throw err('défi inconnu ou déjà utilisé');
  if (!origineValide(c.origin, rpId, hotes)) throw err(`origine refusée : ${String(c.origin).slice(0, 80)}`);
  if (c.crossOrigin === true) throw err('appel depuis un autre site refusé');
  return c;
}

/** Inscription : vérifie la réponse de navigator.credentials.create(). Renvoie la clé publique à garder. */
export function verifierInscription({ reponse, defi, rpId, hotes, exigerUV = true }) {
  const r = reponse?.response || {};
  clientData(r.clientDataJSON, 'webauthn.create', defi, rpId, hotes);
  const { valeur: att } = cbor(deB64u(r.attestationObject));
  if (!(att instanceof Map) || !Buffer.isBuffer(att.get('authData'))) throw err('attestationObject illisible');
  const ad = lireAuthData(att.get('authData'));
  if (!ad.rpIdHash.equals(sha256(rpId))) throw err('clé créée pour un autre site');
  if (!ad.up) throw err('présence de l\'utilisateur absente');
  if (exigerUV && !ad.uv) throw err('vérification de l\'utilisateur (Windows Hello, empreinte, code) absente');
  if (!ad.at || !ad.credId?.length) throw err('clé absente de la réponse');
  if (reponse.rawId && b64u(ad.credId) !== String(reponse.rawId)) throw err('identifiant de clé incohérent');
  return { id: b64u(ad.credId), alg: ad.cle.alg, jwk: ad.cle.jwk, compteur: ad.compteur, uv: ad.uv, transports: Array.isArray(r.transports) ? r.transports.filter(t => typeof t === 'string').slice(0, 6) : [] };
}

/** Connexion / confirmation : vérifie la réponse de navigator.credentials.get() avec la clé publique gardée. */
export function verifierAssertion({ reponse, defi, rpId, hotes, cle, compteurConnu = 0, exigerUV = true }) {
  const r = reponse?.response || {};
  clientData(r.clientDataJSON, 'webauthn.get', defi, rpId, hotes);
  const adBuf = deB64u(r.authenticatorData);
  const ad = lireAuthData(adBuf);
  if (!ad.rpIdHash.equals(sha256(rpId))) throw err('clé d\'un autre site');
  if (!ad.up) throw err('présence de l\'utilisateur absente');
  if (exigerUV && !ad.uv) throw err('vérification de l\'utilisateur (Windows Hello, empreinte, code) absente');
  const donnees = Buffer.concat([adBuf, sha256(deB64u(r.clientDataJSON))]);
  let ok = false; try { ok = verifierSignature(cle, donnees, deB64u(r.signature)); } catch { ok = false; }
  if (!ok) throw Object.assign(new Error('signature invalide'), { code: 401 });
  // Compteur : s'il est tenu (≠ 0) il doit croître ; sinon la clé a peut-être été copiée.
  if ((ad.compteur || compteurConnu) && ad.compteur <= compteurConnu) throw Object.assign(new Error('compteur de la clé en arrière (clé copiée ?)'), { code: 401 });
  return { compteur: ad.compteur, uv: ad.uv };
}
