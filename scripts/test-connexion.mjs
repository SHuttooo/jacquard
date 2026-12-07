// Test de la connexion : session glissante, clés d'accès (passkeys / WebAuthn) avec un authentificateur logiciel
// (ES256 comme une clé Android, RS256 comme Windows Hello), confirmation des actions sensibles, appareils connectés.
// Instance isolée (port 7787, base temporaire). Aucun modèle n'est appelé.
import { spawn } from 'node:child_process';
import { generateKeyPairSync, createHash, sign, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attendreServeur } from './lib-test-serveur.mjs';
import { cbor } from '../server/webauthn.mjs';
import { nomAppareil } from '../server/securite.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-test-cx-'));
const PORT = 7787, B = `http://127.0.0.1:${PORT}`, ORIGINE = B, RP = '127.0.0.1';
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };

// Client HTTP avec son propre cookie. distant = comme à travers Tailscale serve (pas « le PC lui-même »).
function client(distant = true, extra = {}) {
  const c = { cookie: '', dernierSetCookie: null };
  c.f = async (path, { method = 'GET', body, headers = {} } = {}) => {
    const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(distant ? { 'x-forwarded-for': '100.64.0.9', 'tailscale-user-login': 'proprio@exemple' } : {}), 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile', ...extra, ...headers, ...(c.cookie ? { cookie: c.cookie } : {}) }, body: body && JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); c.dernierSetCookie = sc; if (sc) c.cookie = sc.split(';')[0];
    return { status: r.status, j: await r.json().catch(() => ({})), sc };
  };
  return c;
}

// ---------- Authentificateur logiciel ----------
function cborEnc(v) {
  const tete = (maj, n) => n < 24 ? Buffer.from([maj << 5 | n]) : n < 256 ? Buffer.from([maj << 5 | 24, n]) : n < 65536 ? Buffer.from([maj << 5 | 25, n >> 8, n & 255]) : Buffer.concat([Buffer.from([maj << 5 | 26]), (b => (b.writeUInt32BE(n), b))(Buffer.alloc(4))]);
  if (Number.isInteger(v)) return v >= 0 ? tete(0, v) : tete(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([tete(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([tete(3, b.length), b]); }
  if (v instanceof Map) return Buffer.concat([tete(5, v.size), ...[...v].flatMap(([k, x]) => [cborEnc(k), cborEnc(x)])]);
  throw new Error('cbor ' + typeof v);
}
const sha = b => createHash('sha256').update(b).digest();
const u = b => Buffer.from(b).toString('base64url');
function authentificateur({ type = 'ec', userId }) {
  const { privateKey, publicKey } = type === 'rsa' ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = randomBytes(32);
  const cose = type === 'rsa' ? new Map([[1, 3], [3, -257], [-1, Buffer.from(jwk.n, 'base64url')], [-2, Buffer.from(jwk.e, 'base64url')]])
    : new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]);
  let compteur = 0;
  const cd = (t, challenge, origin) => Buffer.from(JSON.stringify({ type: t, challenge, origin, crossOrigin: false }));
  const ad = (flags, n, extra = Buffer.alloc(0)) => { const c = Buffer.alloc(4); c.writeUInt32BE(n); return Buffer.concat([sha(RP), Buffer.from([flags]), c, extra]); };
  return {
    id: u(credId),
    creer(o, { origin = ORIGINE, uv = true } = {}) {
      const l = Buffer.alloc(2); l.writeUInt16BE(credId.length);
      const authData = ad(0x41 | (uv ? 4 : 0), compteur, Buffer.concat([Buffer.alloc(16), l, credId, cborEnc(cose)]));
      return { id: u(credId), rawId: u(credId), type: 'public-key', response: { clientDataJSON: u(cd('webauthn.create', o.challenge, origin)), attestationObject: u(cborEnc(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]))), transports: ['internal'] } };
    },
    signer(o, { origin = ORIGINE, uv = true, n = ++compteur, abimer = false } = {}) {
      const authData = ad(0x01 | (uv ? 4 : 0), n), cdj = cd('webauthn.get', o.challenge, origin);
      let sig = sign('sha256', Buffer.concat([authData, sha(cdj)]), type === 'rsa' ? privateKey : { key: privateKey, dsaEncoding: 'der' });
      if (abimer) sig = Buffer.from(sig.map((x, i) => i === 10 ? x ^ 1 : x));
      return { id: u(credId), rawId: u(credId), type: 'public-key', response: { clientDataJSON: u(cdj), authenticatorData: u(authData), signature: u(sig), userHandle: u(Buffer.from(userId)) } };
    },
  };
}
const defi = async (c, usage) => (await c.f('/api/login/passkey/defi', { method: 'POST', body: { usage } })).j.publicKey;

try {
  // CBOR : lecture de ce que fabrique l'authentificateur.
  const m = cbor(cborEnc(new Map([['a', 1], [-2, Buffer.from([1, 2])], [3, -257]]))).valeur;
  check('CBOR : table, entiers négatifs, octets', m.get('a') === 1 && m.get(-2).equals(Buffer.from([1, 2])) && m.get(3) === -257);
  check('Nom d\'appareil lisible', nomAppareil('Mozilla/5.0 (Windows NT 10.0) Chrome/130 Electron/33.0') === 'Windows · appli bureau' && nomAppareil('Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile') === 'Android · Chrome');

  await attendreServeur(B + '/api/login/etat');
  const PC = client(false);
  check('Compte administrateur créé depuis le PC', (await PC.f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'L’utilisateur', phrase: 'phrase de test longue' } })).status === 200);
  check('Cookie persistant : Max-Age 30 jours, HttpOnly, SameSite=Strict', /Max-Age=2592000/.test(PC.dernierSetCookie) && /HttpOnly/.test(PC.dernierSetCookie) && /SameSite=Strict/.test(PC.dernierSetCookie), PC.dernierSetCookie);

  // --- Téléphone : connexion par la phrase, puis clé d'accès ajoutée tout de suite (sans retaper la phrase) ---
  const T = client(true);
  const lg = await T.f('/api/login', { method: 'POST', body: { identifiant: 'proprio', phrase: 'phrase de test longue' }, headers: { 'x-forwarded-proto': 'https' } });
  check('Connexion à distance par la phrase', lg.status === 200);
  check('Cookie Secure derrière HTTPS (Tailscale serve)', /; Secure/.test(lg.sc || ''), lg.sc);
  const etat = (await T.f('/api/login/etat')).j;
  check('État : fenêtre d\'ajout d\'une clé ouverte, aucune clé encore', etat.enrolement === true && etat.passkeys === 0, JSON.stringify(etat));
  const moi = (await T.f('/api/moi')).j;
  const K1 = authentificateur({ type: 'ec', userId: moi.id });
  const oA = await defi(T, 'ajout');
  check('Options d\'ajout : clé découvrable, vérification de l\'utilisateur exigée, ES256 + RS256', oA?.authenticatorSelection?.residentKey === 'required' && oA.authenticatorSelection.userVerification === 'required' && oA.pubKeyCredParams.some(x => x.alg === -7) && oA.pubKeyCredParams.some(x => x.alg === -257) && oA.rp.id === RP, JSON.stringify(oA));
  const aj = await T.f('/api/login/passkey/ajouter', { method: 'POST', body: { reponse: K1.creer(oA) } });
  check('Clé ES256 (empreinte Android) ajoutée', aj.status === 200, JSON.stringify(aj.j));
  const o2 = await T.f('/api/login/passkey/defi', { method: 'POST', body: { usage: 'ajout' } });
  check('Fenêtre d\'ajout à usage unique : une 2e clé redemande la phrase', o2.status === 403 && o2.j.confiance === true, JSON.stringify(o2));

  // --- Ajout refusé : sans vérification de l'utilisateur, mauvaise origine, défi rejoué ---
  const T2 = client(true);
  await T2.f('/api/login', { method: 'POST', body: { identifiant: 'proprio', phrase: 'phrase de test longue' } });
  const Kx = authentificateur({ type: 'ec', userId: moi.id });
  let o = await defi(T2, 'ajout');
  check('Ajout refusé sans Windows Hello / empreinte (UV absent)', (await T2.f('/api/login/passkey/ajouter', { method: 'POST', body: { reponse: Kx.creer(o, { uv: false }) } })).status === 400);
  o = await defi(T2, 'ajout');
  check('Ajout refusé depuis une autre origine', (await T2.f('/api/login/passkey/ajouter', { method: 'POST', body: { reponse: Kx.creer(o, { origin: 'https://evil.example' }) } })).status === 400);

  // --- Connexion sans phrase ---
  const N = client(true);
  check('Nouvel appareil sans cookie : API fermée', (await N.f('/api/projects')).status === 401);
  let oc = await defi(N, 'connexion');
  check('Défi de connexion sans identifiant (clé découvrable)', oc?.challenge && Array.isArray(oc.allowCredentials) && oc.allowCredentials.length === 0 && oc.userVerification === 'required');
  const rep = K1.signer(oc);
  const cx = await N.f('/api/login/passkey/connexion', { method: 'POST', body: { reponse: rep } });
  check('Connexion par clé d\'accès', cx.status === 200 && (await N.f('/api/moi')).j.id === moi.id, JSON.stringify(cx.j));
  const R = client(true);
  check('Réponse rejouée refusée (défi à usage unique)', (await R.f('/api/login/passkey/connexion', { method: 'POST', body: { reponse: rep } })).status === 400);
  oc = await defi(R, 'connexion');
  check('Signature falsifiée refusée', (await R.f('/api/login/passkey/connexion', { method: 'POST', body: { reponse: K1.signer(oc, { abimer: true }) } })).status === 401);
  oc = await defi(R, 'connexion');
  check('Origine étrangère refusée', (await R.f('/api/login/passkey/connexion', { method: 'POST', body: { reponse: K1.signer(oc, { origin: 'https://evil.example' }) } })).status === 400);
  oc = await defi(R, 'connexion');
  check('Sans vérification de l\'utilisateur refusée', (await R.f('/api/login/passkey/connexion', { method: 'POST', body: { reponse: K1.signer(oc, { uv: false }) } })).status === 400);
  oc = await defi(R, 'connexion');
  check('Compteur en arrière refusé (clé copiée)', (await R.f('/api/login/passkey/connexion', { method: 'POST', body: { reponse: K1.signer(oc, { n: 1 }) } })).status === 401);
  oc = await defi(R, 'connexion');
  check('Clé inconnue refusée', (await R.f('/api/login/passkey/connexion', { method: 'POST', body: { reponse: Kx.signer(oc) } })).status === 401);
  check('Toujours pas de session après ces refus', (await R.f('/api/projects')).status === 401);

  // --- Windows Hello (RS256) sur le PC, ajouté après avoir retapé la phrase ---
  const W = client(true, { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130 Electron/33.0' });
  await W.f('/api/login', { method: 'POST', body: { identifiant: 'proprio', phrase: 'phrase de test longue' } });
  const K2 = authentificateur({ type: 'rsa', userId: moi.id });
  const aw = await W.f('/api/login/passkey/ajouter', { method: 'POST', body: { reponse: K2.creer(await defi(W, 'ajout'), {}) } });
  check('Clé RS256 (Windows Hello) ajoutée', aw.status === 200, JSON.stringify(aw.j));

  // --- Action sensible : confirmée par la clé au lieu de la phrase ---
  const r1 = await N.f('/api/comptes', { method: 'POST', body: { nom: 'Études', identifiant: 'etudes', phrase: 'autre phrase de test' } });
  check('Action sensible à distance : confirmation demandée', r1.status === 403 && r1.j.confiance === true);
  const oconf = await defi(N, 'confirmation');
  check('Défi de confirmation limité aux clés du compte', oconf.allowCredentials.length === 2 && oconf.allowCredentials.some(c => c.id === K1.id) && oconf.allowCredentials.some(c => c.id === K2.id));
  check('Confirmation par empreinte', (await N.f('/api/login/passkey/confirmer', { method: 'POST', body: { reponse: K1.signer(oconf) } })).status === 200);
  check('Action sensible permise après la confirmation par clé', (await N.f('/api/comptes', { method: 'POST', body: { nom: 'Études', identifiant: 'etudes', phrase: 'autre phrase de test' } })).status === 201);
  // Un défi de confirmation ne sert pas à se connecter (et inversement).
  const N2 = client(true); await N2.f('/api/login/passkey/connexion', { method: 'POST', body: { reponse: K2.signer(await defi(N2, 'connexion')) } });
  const odc = await defi(N2, 'confirmation');
  check('Défi de confirmation inutilisable pour une connexion', (await client(true).f('/api/login/passkey/connexion', { method: 'POST', body: { reponse: K2.signer(odc) } })).status === 400);

  // --- La clé d'un autre compte ne confirme rien ---
  const E = client(true);
  await E.f('/api/login', { method: 'POST', body: { identifiant: 'etudes', phrase: 'autre phrase de test' } });
  const moiE = (await E.f('/api/moi')).j;
  const KE = authentificateur({ type: 'ec', userId: moiE.id });
  check('2e compte : sa propre clé', (await E.f('/api/login/passkey/ajouter', { method: 'POST', body: { reponse: KE.creer(await defi(E, 'ajout')) } })).status === 200);
  const oE = await defi(N, 'confirmation');
  check('Clé d\'un autre compte refusée pour confirmer', (await N.f('/api/login/passkey/confirmer', { method: 'POST', body: { reponse: KE.signer(oE) } })).status === 401);
  check('2e compte ne voit que ses clés', (await E.f('/api/login/passkeys')).j.length === 1);

  // --- Session glissante (base modifiée directement pour simuler le temps) ---
  const { DatabaseSync } = await import('node:sqlite');
  const tdb = new DatabaseSync(join(dir, 'jacquard.db'));
  const h = createHash('sha256').update(N.cookie.split('=')[1]).digest('hex');
  const J = 86400e3, now = Date.now();
  tdb.prepare(`UPDATE sessions SET exp = ?, vu = ?, cree = ? WHERE h = ?`).run(now + 2 * J, now - 28 * J, now - 28 * J, h);
  const av = N.cookie;
  const rg = await N.f('/api/projects');
  const s1 = tdb.prepare(`SELECT exp, vu FROM sessions WHERE h = ?`).get(h);
  check('Session utilisée : prolongée de 30 jours (glissante)', rg.status === 200 && s1.exp > now + 29 * J && s1.vu >= now, JSON.stringify(s1));
  check('Cookie renvoyé avec la nouvelle durée', /Max-Age=(259\d{4})/.test(rg.sc || '') && N.cookie === av, rg.sc);
  const rg2 = await N.f('/api/projects');
  check('Pas de réécriture à chaque requête (une fois toutes les 12 h)', !rg2.sc);
  tdb.prepare(`UPDATE sessions SET exp = ?, vu = ?, cree = ? WHERE h = ?`).run(now + J, now - 13 * 3600e3, now - 179 * J, h);
  await N.f('/api/projects');
  const s2 = tdb.prepare(`SELECT exp, cree FROM sessions WHERE h = ?`).get(h);
  check('Plafond absolu de 180 jours depuis la connexion', s2.exp <= s2.cree + 180 * J + 1000 && s2.exp > now + J - 1000, JSON.stringify(s2));
  tdb.prepare(`UPDATE sessions SET exp = ? WHERE h = ?`).run(now - 1000, h);
  check('Session expirée : refusée', (await N.f('/api/projects')).status === 401);

  // --- Appareils connectés, retrait d'une clé ---
  const apps = (await W.f('/api/login/appareils')).j;
  check('Appareils connectés : nom, moyen, appareil actuel', apps.some(a => a.actuel && a.nom === 'Windows · appli bureau') && apps.some(a => a.via === 'passkey'), JSON.stringify(apps));
  const autre = apps.find(a => !a.actuel && a.via === 'passkey');
  check('Déconnecter un autre appareil', (await W.f(`/api/login/appareils/${autre.id}`, { method: 'DELETE' })).status === 200 && (await N2.f('/api/projects')).status === 401);
  check('Retirer une clé', (await W.f(`/api/login/passkeys/${K1.id}`, { method: 'DELETE' })).status === 200);
  const R2 = client(true);
  check('Clé retirée : connexion refusée', (await R2.f('/api/login/passkey/connexion', { method: 'POST', body: { reponse: K1.signer(await defi(R2, 'connexion')) } })).status === 401);
  check('Retirer la clé d\'un autre compte : introuvable', (await W.f(`/api/login/passkeys/${KE.id}`, { method: 'DELETE' })).status === 404);
  check('Sans en-tête x-jacquard-client : refusé (anti-CSRF)', (await fetch(B + '/api/login/passkey/connexion', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status === 403);
  check('La phrase marche toujours (secours)', (await client(true).f('/api/login', { method: 'POST', body: { identifiant: 'proprio', phrase: 'phrase de test longue' } })).status === 200);
  tdb.close();
} catch (e) { ko++; console.log('ERREUR', e.stack, log.slice(-1500)); }
finally {
  srv.kill();
  await new Promise(r => setTimeout(r, 500));
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`);
  process.exit(ko ? 1 : 0);
}
