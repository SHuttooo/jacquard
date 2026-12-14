// Sécurité HTTP de Jacquard : hôtes autorisés (anti DNS rebinding), origine, en-tête obligatoire (anti CSRF),
// comptes (identifiant + phrase de passe, rôles), sessions, journal d'audit en ajout seul hors de portée des agents.
import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync, appendFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { nouveauDefi, verifierInscription, verifierAssertion, deB64u, b64u } from './webauthn.mjs';

const SECRETS = process.env.JACQUARD_TEST_DIR ? join(process.env.JACQUARD_TEST_DIR, 'secrets') : (process.env.JACQUARD_SECRETS_DIR || join(homedir(), '.jacquard')); // JACQUARD_SECRETS_DIR : instance importée (A13)
const OLD_HASH = join(SECRETS, 'phrase.hash');
const AUDIT = join(SECRETS, 'audit');
// Session glissante : 30 jours SANS utilisation la font expirer ; chaque utilisation la prolonge (au plus une écriture
// toutes les 12 h). Plafond absolu de 180 jours depuis la connexion, puis on se reconnecte (un toucher avec une clé d'accès).
export const DUREE = 30 * 86400e3, DUREE_MAX = 180 * 86400e3, RENOUV = 12 * 3600e3;
const CONFIANCE = 10 * 60e3, ENROLEMENT = 5 * 60e3;

// ---------- Confiance « locale » (requête venue du PC lui-même) ----------
// Sur le PC de l’utilisateur (Jacquard local, appli bureau sur http://127.0.0.1:7777), une requête sur 127.0.0.1 sans en-tête de
// proxy vient bien du PC : elle saute la phrase de confiance pour les actions sensibles.
// Sur le NAS / en conteneur, c'est FAUX : les vrais appareils arrivent par Tailscale serve puis le proxy Docker (jamais
// sur 127.0.0.1 dans le conteneur), et tout ce qui arrive sur 127.0.0.1 vient de l'INTÉRIEUR du conteneur : agents,
// serveurs MCP, scripts lancés par un agent. Là, l'adresse ne prouve rien : seule une requête qui porte le jeton interne
// (en-tête x-jacquard-interne) est « locale ». Faille corrigée le 29/11/2026 (fix/loopback).
export function enConteneur() { return existsSync('/.dockerenv') || existsSync('/run/.containerenv'); }
export function confianceBoucleAutorisee({ conteneur = false, machine = null, test = false, env = {} } = {}) {
  // Instance de test : comportement du PC par défaut (les tests créent le compte depuis 127.0.0.1) ;
  // JACQUARD_TEST_CONFIANCE_BOUCLE=0 simule le NAS.
  if (test) return env.JACQUARD_TEST_CONFIANCE_BOUCLE !== '0';
  // Le réglage machine (config/local.yaml) peut seulement RESSERRER : en conteneur, jamais de confiance par l'adresse.
  if (conteneur) return false;
  if (String(machine || '').trim().toLowerCase() === 'nas') return false;
  return true;
}
// Jeton interne : 32 octets au hasard à chaque démarrage, gardé en MÉMOIRE seulement (jamais écrit sur disque, jamais
// dans process.env, donc jamais hérité par les CLI des agents ni par leurs serveurs MCP). Tests : imposé par
// JACQUARD_TEST_JETON_INTERNE, lu puis retiré de l'environnement dès le chargement de ce module.
const JETON_TEST = process.env.JACQUARD_TEST_DIR ? process.env.JACQUARD_TEST_JETON_INTERNE : null;
delete process.env.JACQUARD_TEST_JETON_INTERNE;
const JETON_INTERNE = Buffer.from(JETON_TEST && JETON_TEST.length >= 16 ? JETON_TEST : randomBytes(32).toString('hex'));

// Nom lisible de l'appareil, tiré du navigateur (affiché dans « Appareils connectés »).
export function nomAppareil(ua = '') {
  ua = String(ua);
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iPhone' : /Windows/i.test(ua) ? 'Windows' : /Mac OS X|Macintosh/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'appareil';
  const app = /Electron\//.test(ua) ? 'appli bureau' : /EdgA?\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /node|undici/i.test(ua) ? 'script' : 'navigateur';
  return `${os} · ${app}`;
}

export function createSecurite({ port, hotes = [], db, onNewUser, confianceBoucle = true }) {
  mkdirSync(AUDIT, { recursive: true });
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, ...hotes]);
  // Sessions gardées en base (sous forme d'empreinte) : elles survivent aux redémarrages du serveur.
  db.raw.exec(`CREATE TABLE IF NOT EXISTS sessions (h TEXT PRIMARY KEY, user_id TEXT NOT NULL, exp INTEGER NOT NULL, appareil TEXT)`);
  // Colonnes ajoutées : confiance (10 min), création, dernière utilisation, nom de l'appareil, moyen de connexion, et
  // fenêtre d'inscription d'une clé d'accès juste après une connexion par la phrase (5 min, cette session seulement).
  const colsS = db.raw.prepare(`PRAGMA table_info(sessions)`).all().map(c => c.name);
  for (const [c, t] of [['confiance_exp', 'INTEGER'], ['cree', 'INTEGER'], ['vu', 'INTEGER'], ['nom', 'TEXT'], ['alias', 'TEXT'], ['via', 'TEXT'], ['enrol_exp', 'INTEGER']]) if (!colsS.includes(c)) db.raw.exec(`ALTER TABLE sessions ADD COLUMN ${c} ${t}`);
  db.raw.prepare(`UPDATE sessions SET cree = exp - ?, vu = exp - ? WHERE cree IS NULL`).run(DUREE, DUREE);
  // Clés d'accès (passkeys) : seulement la clé PUBLIQUE ; la clé privée reste dans l'appareil (Windows Hello, empreinte).
  db.raw.exec(`CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, rp_id TEXT NOT NULL, alg INTEGER NOT NULL,
    jwk TEXT NOT NULL, compteur INTEGER NOT NULL DEFAULT 0, nom TEXT, transports TEXT, cree INTEGER NOT NULL, vu INTEGER)`);
  const H = id => createHash('sha256').update(String(id)).digest('hex');
  const fluxParSession = new Map();
  function suivreFlux(req, res) {
    const id = cookieOf(req).jacquard_session;
    if (!id) return;
    const h = H(id);
    const flux = fluxParSession.get(h) || new Set();
    fluxParSession.set(h, flux);
    flux.add(res);
    res.once('close', () => {
      flux.delete(res);
      if (!flux.size) fluxParSession.delete(h);
    });
  }
  function fermerFlux(h) {
    for (const res of fluxParSession.get(h) || []) res.end();
  }
  const sessions = {
    get: id => { const r = db.raw.prepare(`SELECT * FROM sessions WHERE h = ?`).get(H(id)); return r ? { h: r.h, exp: r.exp, user_id: r.user_id, appareil: r.appareil, confiance_exp: r.confiance_exp || 0, cree: r.cree || 0, vu: r.vu || 0, nom: r.nom, via: r.via, enrol_exp: r.enrol_exp || 0 } : undefined; },
    confirmer: (id, exp) => db.raw.prepare(`UPDATE sessions SET confiance_exp = ? WHERE h = ?`).run(exp, H(id)),
    set: (id, s) => db.raw.prepare(`INSERT OR REPLACE INTO sessions(h, user_id, exp, appareil, cree, vu, nom, via, enrol_exp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(H(id), s.user_id, s.exp, s.appareil, s.cree, s.vu, s.nom || null, s.via || null, s.enrol_exp || null),
    prolonger: (h, exp, vu) => db.raw.prepare(`UPDATE sessions SET exp = ?, vu = ? WHERE h = ?`).run(exp, vu, h),
    delete: id => db.raw.prepare(`DELETE FROM sessions WHERE h = ?`).run(H(id)),
    deleteUser: uid => db.raw.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(uid),
  };
  db.raw.prepare(`DELETE FROM sessions WHERE exp < ?`).run(Date.now());
  let lastHash = '';

  db.raw.exec(`CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, identifiant TEXT NOT NULL UNIQUE, nom TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'utilisateur',      -- admin | utilisateur
    personne TEXT NOT NULL DEFAULT 'moi',          -- moi (L’utilisateur, ses abonnements) | autre (modèles locaux ou son propre abonnement)
    hash TEXT NOT NULL, racine TEXT, profil TEXT, actif INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)`);
  if (!db.raw.prepare(`PRAGMA table_info(users)`).all().some(c => c.name === 'plafond_tokens')) db.raw.exec(`ALTER TABLE users ADD COLUMN plafond_tokens INTEGER`);

  const hashOf = p => { const salt = randomBytes(16); return `${salt.toString('hex')}:${scryptSync(String(p), salt, 64).toString('hex')}`; };
  const verify = (p, h) => { try { const [s, x] = h.split(':'); return timingSafeEqual(scryptSync(String(p), Buffer.from(s, 'hex'), 64), Buffer.from(x, 'hex')); } catch { return false; } };
  const users = () => db.raw.prepare(`SELECT id, identifiant, nom, role, personne, racine, actif, plafond_tokens, created_at FROM users ORDER BY created_at`).all();
  const getUser = id => db.raw.prepare(`SELECT id, identifiant, nom, role, personne, racine, profil, actif, plafond_tokens FROM users WHERE id = ?`).get(id);
  const nbUsers = () => db.raw.prepare(`SELECT COUNT(*) n FROM users`).get().n;

  function createUser({ identifiant, nom, role = 'utilisateur', personne = 'moi', phrase, hash = null, plafond_tokens = null }) {
    identifiant = String(identifiant || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{2,32}$/.test(identifiant)) throw new Error('identifiant : 2 à 32 caractères (lettres, chiffres, . _ -)');
    if (!hash && String(phrase || '').length < 10) throw new Error('phrase de passe : au moins 10 caractères');
    if (db.raw.prepare(`SELECT 1 FROM users WHERE identifiant = ?`).get(identifiant)) throw new Error('identifiant déjà pris');
    const id = nbUsers() === 0 ? 'proprio' : `u-${randomBytes(4).toString('hex')}`;
    db.raw.prepare(`INSERT INTO users(id, identifiant, nom, role, personne, hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, identifiant, String(nom || identifiant).slice(0, 60), role === 'admin' ? 'admin' : 'utilisateur', personne === 'autre' ? 'autre' : 'moi', hash || hashOf(phrase), new Date().toISOString());
    if (plafond_tokens) db.raw.prepare(`UPDATE users SET plafond_tokens = ? WHERE id = ?`).run(Math.max(0, Math.floor(Number(plafond_tokens))) || null, id);
    const racine = onNewUser(getUser(id));
    db.raw.prepare(`UPDATE users SET racine = ? WHERE id = ?`).run(racine, id);
    return getUser(id);
  }
  function setPhrase(id, phrase) {
    if (String(phrase || '').length < 10) throw new Error('phrase de passe : au moins 10 caractères');
    db.raw.prepare(`UPDATE users SET hash = ? WHERE id = ?`).run(hashOf(phrase), id);
  }

  // Ancienne phrase unique (v0.3) → compte administrateur « proprio ».
  if (nbUsers() === 0 && existsSync(OLD_HASH)) {
    try { const c = (() => { try { return JSON.parse(readFileSync(OLD_HASH.replace(/\.hash$/, '.compte.json'), 'utf8')); } catch { return {}; } })(); createUser({ identifiant: c.identifiant || 'proprio', nom: c.nom || 'L’utilisateur', role: 'admin', personne: 'moi', hash: readFileSync(OLD_HASH, 'utf8').trim() }); renameSync(OLD_HASH, OLD_HASH + '.migre'); } catch (e) { console.error('migration phrase', e.message); }
  }

  const cookieOf = req => Object.fromEntries((req.headers.cookie || '').split(/;\s*/).filter(Boolean).map(c => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
  function session(req) {
    const id = cookieOf(req).jacquard_session;
    const s = id && sessions.get(id);
    if (!s) return null;
    if (s.exp < Date.now()) { sessions.delete(id); return null; }
    const u = getUser(s.user_id);
    if (!u || !u.actif) { sessions.delete(id); return null; }
    return { ...s, id, user: u };
  }
  // Cookie persistant (Max-Age) : Secure dès que la page est servie en HTTPS (Tailscale serve).
  function poserCookie(res, req, id, exp) {
    const secure = req.headers['x-forwarded-proto'] === 'https' || /^https:/i.test(String(req.headers.origin || '')) ? '; Secure' : '';
    res.setHeader('set-cookie', `jacquard_session=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.max(0, Math.round((exp - Date.now()) / 1000))}${secure}`);
  }
  // Session glissante : utilisée, elle repart pour 30 jours (cookie renvoyé), sans dépasser 180 jours depuis la connexion.
  function prolonger(req, res, s) {
    const now = Date.now();
    if (!s || now - (s.vu || 0) < RENOUV) return;
    const exp = Math.min(now + DUREE, (s.cree || now) + DUREE_MAX);
    if (exp <= s.exp) return;
    sessions.prolonger(s.h, exp, now);
    poserCookie(res, req, s.id, exp);
  }
  function openSession(res, req, user, via = 'phrase') {
    const id = randomBytes(32).toString('hex'), now = Date.now(), exp = now + DUREE;
    sessions.set(id, { exp, user_id: user.id, appareil: isLocal(req) ? 'pc' : (req.headers['tailscale-user-login'] || 'distant'), cree: now, vu: now, nom: nomAppareil(req.headers['user-agent']), via,
      // Juste après la phrase : 5 minutes pour ajouter une clé d'accès sur cet appareil sans la retaper.
      enrol_exp: via === 'phrase' ? now + ENROLEMENT : null });
    poserCookie(res, req, id, exp);
  }
  // Arrivée sur 127.0.0.1 sans en-tête de proxy (pas via Tailscale serve).
  const boucle = req => !req.headers['tailscale-user-login'] && !req.headers['x-forwarded-for'] && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  const jetonInterneOk = req => { const v = req.headers['x-jacquard-interne']; if (typeof v !== 'string' || !v) return false; const b = Buffer.from(v); return b.length === JETON_INTERNE.length && timingSafeEqual(b, JETON_INTERNE); };
  // Une requête vient-elle du PC lui-même ? Sur le PC : l'adresse suffit. Sur le NAS / en conteneur : adresse ET jeton interne.
  const isLocal = req => boucle(req) && (confianceBoucle || jetonInterneOk(req));
  // Actions sensibles : depuis le PC lui-même, ou après avoir retapé sa phrase (valable 10 minutes, pour cette session seulement).
  const confiance = req => isLocal(req) || ((session(req)?.confiance_exp || 0) > Date.now());

  function audit(req, extra = {}) {
    const line = { at: new Date().toISOString(), m: req.method, url: req.url.slice(0, 200), compte: req.user?.identifiant || null, appareil: req.headers['tailscale-user-login'] || (isLocal(req) ? (confianceBoucle ? 'pc' : 'interne') : boucle(req) ? 'boucle-sans-jeton' : 'inconnu'), origin: req.headers.origin || null, ...extra };
    line.prev = lastHash;
    const s = JSON.stringify(line);
    lastHash = createHash('sha256').update(s).digest('hex').slice(0, 16);
    try { appendFileSync(join(AUDIT, `${line.at.slice(0, 7)}.jsonl`), s + '\n', 'utf8'); } catch {}
  }

  /** En tête de chaque requête. Renvoie true si la requête a été refusée (réponse déjà envoyée). Pose req.user. */
  function garde(req, res, url) {
    const deny = (code, msg) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: msg })); audit(req, { refus: code }); return true; };
    if (!allowedHosts.has(String(req.headers.host || '').toLowerCase())) return deny(421, 'hôte non autorisé');
    const origin = req.headers.origin;
    const p = url.pathname;
    // Extension Chrome « Jacquard » (07/12, server/navigateur-pc.mjs) : origine chrome-extension://, jeton propre vérifié
    // dans la route ; seulement sous /api/chrome/ext/ (jamais une session, jamais une autre route).
    const extChrome = p.startsWith('/api/chrome/ext/') && /^chrome-extension:\/\/[a-p]{32}$/.test(String(origin || ''));
    if (origin && origin !== 'null' && !extChrome) {
      let h = ''; try { h = new URL(origin).host.toLowerCase(); } catch {}
      if (!allowedHosts.has(h)) return deny(403, 'origine refusée');
    }
    const write = !['GET', 'HEAD'].includes(req.method);
    if (write && req.headers['x-jacquard-client'] !== '1' && !p.startsWith('/api/agent/')) return deny(403, 'en-tête x-jacquard-client manquant');
    // /api/pc/travail : l'appli du PC (exécuteur) s'authentifie par son propre jeton, vérifié dans la route ; de même
    // /api/chrome/ext/ (extension Chrome, server/navigateur-pc.mjs).
    const public_ = p.startsWith('/api/login') || !p.startsWith('/api/') || p.startsWith('/api/agent/') || p.startsWith('/api/pc/travail') || p.startsWith('/api/chrome/ext/');
    if (!public_) {
      const s = session(req);
      if (!s) return deny(401, nbUsers() ? 'connexion requise' : 'aucun compte : crée le compte administrateur depuis le PC');
      req.user = s.user;
      req.appareil = s.appareil;
      req.sessionNom = s.nom || null; // « Windows · appli bureau » : connexion ouverte dans l'appli du PC (association auto du PC)
      prolonger(req, res, s);
    }
    if (write) audit(req);
    return false;
  }

  async function routes(req, res, url, readBody, json) {
    const p = url.pathname;
    if (p === '/api/login/etat') {
      const s = session(req);
      if (s) prolonger(req, res, s);
      return json(res, 200, { comptes: nbUsers(), connecte: !!s, local: isLocal(req), passkeys: s ? passkeysDe(s.user.id, rpIdDe(req)).length : undefined, via: s?.via || null,
        enrolement: s ? s.enrol_exp > Date.now() : undefined,
        moi: s ? { id: s.user.id, nom: s.user.nom, identifiant: s.user.identifiant, role: s.user.role, personne: s.user.personne, racine: s.user.racine } : null }), true;
    }
    if (p.startsWith('/api/login/passkey') || p.startsWith('/api/login/appareils')) return routesPasskey(req, res, url, readBody, json);
    if (p === '/api/login' && req.method === 'POST') {
      const b = await readBody(req);
      if (!nbUsers()) {
        // Premier compte (administrateur) : seulement depuis le PC lui-même.
        if (!isLocal(req)) return json(res, 403, { error: 'le premier compte se crée sur le serveur : docker compose -f deploy/docker/docker-compose.yml run --rm --no-deps jacquard node scripts/creer-admin.mjs, puis docker restart jacquard' }), true;
        try {
          const u = createUser({ identifiant: b.identifiant || 'proprio', nom: b.nom || 'L’utilisateur', role: 'admin', personne: 'moi', phrase: b.phrase });
          audit(req, { action: 'admin-cree', compte: u.identifiant });
          openSession(res, req, u);
          return json(res, 200, { ok: true }), true;
        } catch (e) { return json(res, 400, { error: e.message }), true; }
      }
      await new Promise(r => setTimeout(r, 400)); // ralentit les essais
      const row = db.raw.prepare(`SELECT * FROM users WHERE identifiant = ? AND actif = 1`).get(String(b.identifiant || '').trim().toLowerCase());
      if (!row || !verify(b.phrase, row.hash)) { audit(req, { action: 'connexion-echec', compte: String(b.identifiant || '').slice(0, 40) }); return json(res, 401, { error: 'identifiant ou phrase incorrect' }), true; }
      audit(req, { action: 'connexion', compte: row.identifiant });
      openSession(res, req, row);
      return json(res, 200, { ok: true }), true;
    }
    if (p === '/api/login/confirmer' && req.method === 'POST') {
      const s = session(req);
      if (!s) return json(res, 401, { error: 'connexion requise' }), true;
      await new Promise(r => setTimeout(r, 400));
      const b = await readBody(req);
      const row = db.raw.prepare(`SELECT hash FROM users WHERE id = ?`).get(s.user.id);
      if (!verify(b.phrase, row.hash)) { audit(req, { action: 'confirmation-echec', compte: s.user.identifiant }); return json(res, 401, { error: 'phrase incorrecte' }), true; }
      sessions.confirmer(s.id, Date.now() + 10 * 60e3);
      audit(req, { action: 'confirmation', compte: s.user.identifiant });
      return json(res, 200, { ok: true, jusqua: Date.now() + 10 * 60e3 }), true;
    }
    if (p === '/api/login/sortir' && req.method === 'POST') {
      const id = cookieOf(req).jacquard_session; if (id) { sessions.delete(id); fermerFlux(H(id)); }
      res.setHeader('set-cookie', 'jacquard_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
      return json(res, 200, { ok: true }), true;
    }
    return false;
  }

  // ---------- Clés d'accès (passkeys) et appareils connectés ----------
  // Identifiant du site (rpId) = nom de l'hôte demandé, déjà contrôlé par garde() (hôtes autorisés). Une clé créée sur
  // nas.exemple.ts.net ne sert que là.
  const rpIdDe = req => String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
  const passkeysDe = (uid, rpId) => db.raw.prepare(`SELECT id, nom, cree, vu, transports, rp_id FROM passkeys WHERE user_id = ?${rpId ? ' AND rp_id = ?' : ''} ORDER BY cree`).all(...(rpId ? [uid, rpId] : [uid]));
  // Défis à usage unique, 3 minutes, liés à un usage (connexion, confirmation, ajout) et, sauf connexion, à un compte.
  const defis = new Map();
  function creerDefi(usage, rpId, user_id = null) {
    const now = Date.now();
    for (const [k, v] of defis) if (v.exp < now) defis.delete(k);
    if (defis.size > 500) defis.delete(defis.keys().next().value);
    const d = nouveauDefi(); defis.set(d, { usage, rpId, user_id, exp: now + 3 * 60e3 }); return d;
  }
  function prendreDefi(reponse, usage, rpId, user_id = null) {
    let c = null; try { c = JSON.parse(deB64u(reponse?.response?.clientDataJSON).toString('utf8')).challenge; } catch {}
    const d = c && defis.get(c);
    if (!d) return null;
    defis.delete(c);
    if (d.exp < Date.now() || d.usage !== usage || d.rpId !== rpId || (d.user_id && d.user_id !== user_id)) return null;
    return c;
  }
  const lireCle = id => db.raw.prepare(`SELECT * FROM passkeys WHERE id = ?`).get(String(id || ''));
  function verifierCle(req, reponse, usage, s = null) {
    const rpId = rpIdDe(req);
    const cle = lireCle(reponse?.id || reponse?.rawId);
    const defi = prendreDefi(reponse, usage, rpId, s?.user.id || null);
    if (!defi) throw Object.assign(new Error('défi expiré ou inconnu : recommence'), { code: 400 });
    if (!cle || cle.rp_id !== rpId) throw Object.assign(new Error('clé d\'accès inconnue ici (supprimée, ou créée sur une autre adresse)'), { code: 401 });
    if (s && cle.user_id !== s.user.id) throw Object.assign(new Error('cette clé appartient à un autre compte'), { code: 401 });
    const r = verifierAssertion({ reponse, defi, rpId, hotes: allowedHosts, cle: { alg: cle.alg, jwk: JSON.parse(cle.jwk) }, compteurConnu: cle.compteur });
    db.raw.prepare(`UPDATE passkeys SET compteur = ?, vu = ? WHERE id = ?`).run(r.compteur, Date.now(), cle.id);
    return cle;
  }
  async function routesPasskey(req, res, url, readBody, json) {
    const p = url.pathname, rpId = rpIdDe(req);
    const fail = (e, extra = {}) => { audit(req, { action: 'passkey-echec', raison: String(e.message).slice(0, 120), ...extra }); return json(res, e.code === 401 ? 401 : 400, { error: e.message }), true; };
    // Connexion sans identifiant ni phrase : la clé « découvrable » de l'appareil dit qui l'on est.
    if (p === '/api/login/passkey/defi' && req.method === 'POST') {
      const b = await readBody(req);
      const usage = ['connexion', 'confirmation', 'ajout'].includes(b.usage) ? b.usage : 'connexion';
      if (usage === 'connexion') {
        if (!nbUsers()) return json(res, 409, { error: 'aucun compte' }), true;
        return json(res, 200, { publicKey: { challenge: creerDefi('connexion', rpId), rpId, timeout: 120000, userVerification: 'required', allowCredentials: [] } }), true;
      }
      const s = session(req);
      if (!s) return json(res, 401, { error: 'connexion requise' }), true;
      if (usage === 'confirmation') {
        const cles = passkeysDe(s.user.id, rpId);
        if (!cles.length) return json(res, 404, { error: 'aucune clé d\'accès sur ce compte pour cette adresse' }), true;
        return json(res, 200, { publicKey: { challenge: creerDefi('confirmation', rpId, s.user.id), rpId, timeout: 120000, userVerification: 'required', allowCredentials: cles.map(c => ({ type: 'public-key', id: c.id, ...(c.transports ? { transports: JSON.parse(c.transports) } : {}) })) } }), true;
      }
      // Ajouter une clé = action sensible : phrase retapée il y a moins de 10 min, ou connexion par la phrase il y a moins de 5 min.
      if (!(confiance(req) || s.enrol_exp > Date.now())) return json(res, 403, { error: 'ajouter Windows Hello ou l\'empreinte demande de retaper ta phrase', confiance: true }), true;
      return json(res, 200, { publicKey: {
        challenge: creerDefi('ajout', rpId, s.user.id), rp: { id: rpId, name: 'Jacquard' },
        user: { id: b64u(Buffer.from(s.user.id)), name: s.user.identifiant, displayName: s.user.nom },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }, { type: 'public-key', alg: -8 }],
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        attestation: 'none', timeout: 120000,
        excludeCredentials: passkeysDe(s.user.id, rpId).map(c => ({ type: 'public-key', id: c.id })) } }), true;
    }
    if (p === '/api/login/passkey/ajouter' && req.method === 'POST') {
      const s = session(req);
      if (!s) return json(res, 401, { error: 'connexion requise' }), true;
      if (!(confiance(req) || s.enrol_exp > Date.now())) return json(res, 403, { error: 'ajouter une clé d\'accès demande de retaper ta phrase', confiance: true }), true;
      const b = await readBody(req);
      try {
        const defi = prendreDefi(b.reponse, 'ajout', rpId, s.user.id);
        if (!defi) throw Object.assign(new Error('défi expiré ou inconnu : recommence'), { code: 400 });
        const k = verifierInscription({ reponse: b.reponse, defi, rpId, hotes: allowedHosts });
        if (lireCle(k.id)) throw Object.assign(new Error('clé déjà enregistrée'), { code: 400 });
        const nom = String(b.nom || nomAppareil(req.headers['user-agent'])).slice(0, 60);
        db.raw.prepare(`INSERT INTO passkeys(id, user_id, rp_id, alg, jwk, compteur, nom, transports, cree) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(k.id, s.user.id, rpId, k.alg, JSON.stringify(k.jwk), k.compteur, nom, JSON.stringify(k.transports), Date.now());
        // La fenêtre d'inscription ne sert qu'une fois.
        db.raw.prepare(`UPDATE sessions SET enrol_exp = NULL WHERE h = ?`).run(s.h);
        audit(req, { action: 'passkey-ajoutee', compte: s.user.identifiant, cle: k.id.slice(0, 12), nom });
        return json(res, 200, { ok: true, id: k.id, nom }), true;
      } catch (e) { return fail(e, { compte: s.user.identifiant }); }
    }
    if (p === '/api/login/passkey/connexion' && req.method === 'POST') {
      await new Promise(r => setTimeout(r, 200));
      const b = await readBody(req);
      try {
        const cle = verifierCle(req, b.reponse, 'connexion');
        const u = db.raw.prepare(`SELECT * FROM users WHERE id = ? AND actif = 1`).get(cle.user_id);
        if (!u) throw Object.assign(new Error('compte désactivé'), { code: 401 });
        // La clé découvrable renvoie l'identifiant du compte (userHandle) : il doit correspondre.
        const uh = b.reponse?.response?.userHandle;
        if (uh && deB64u(uh).toString('utf8') !== u.id) throw Object.assign(new Error('clé incohérente avec le compte'), { code: 401 });
        audit(req, { action: 'connexion', compte: u.identifiant, via: 'passkey', cle: cle.id.slice(0, 12) });
        openSession(res, req, u, 'passkey');
        return json(res, 200, { ok: true }), true;
      } catch (e) { return fail(e); }
    }
    const s = session(req);
    if (!s) return json(res, 401, { error: 'connexion requise' }), true;
    // Confirmation d'une action sensible par Windows Hello / empreinte au lieu de retaper la phrase (même 10 minutes).
    if (p === '/api/login/passkey/confirmer' && req.method === 'POST') {
      const b = await readBody(req);
      try {
        const cle = verifierCle(req, b.reponse, 'confirmation', s);
        sessions.confirmer(s.id, Date.now() + CONFIANCE);
        audit(req, { action: 'confirmation', compte: s.user.identifiant, via: 'passkey', cle: cle.id.slice(0, 12) });
        return json(res, 200, { ok: true, jusqua: Date.now() + CONFIANCE }), true;
      } catch (e) { return fail(e, { compte: s.user.identifiant }); }
    }
    if (p === '/api/login/passkeys' && req.method === 'GET') return json(res, 200, passkeysDe(s.user.id).map(c => ({ id: c.id, nom: c.nom, cree: c.cree, vu: c.vu, ici: c.rp_id === rpId }))), true;
    let m;
    // Retirer une clé : protège (appareil perdu), donc sans phrase ; journalisé.
    if ((m = p.match(/^\/api\/login\/passkeys\/([\w-]{8,})$/)) && req.method === 'DELETE') {
      const r = db.raw.prepare(`DELETE FROM passkeys WHERE id = ? AND user_id = ?`).run(m[1], s.user.id);
      if (!r.changes) return json(res, 404, { error: 'clé introuvable' }), true;
      audit(req, { action: 'passkey-retiree', compte: s.user.identifiant, cle: m[1].slice(0, 12) });
      return json(res, 200, { ok: true }), true;
    }
    // Appareils connectés (sessions de ce compte) : nom, connexion, dernière utilisation ; on peut en déconnecter un.
    if (p === '/api/login/appareils' && req.method === 'GET') {
      const l = db.raw.prepare(`SELECT h, nom, alias, via, cree, vu, exp FROM sessions WHERE user_id = ? AND exp > ? ORDER BY vu DESC`).all(s.user.id, Date.now());
      return json(res, 200, l.map(x => ({ id: x.h.slice(0, 16), nom: x.nom || 'appareil', alias: x.alias || null, via: x.via || 'phrase', cree: x.cree, vu: x.vu, exp: x.exp, en_ligne: fluxParSession.has(x.h) || x.h === s.h, actuel: x.h === s.h }))), true;
    }
    if ((m = p.match(/^\/api\/login\/appareils\/([0-9a-f]{16})$/)) && req.method === 'PATCH') {
      const body = await readBody(req);
      const alias = typeof body?.alias === 'string' ? body.alias.trim() : null;
      if (alias === null || alias.length > 64 || /[\x00-\x1f\x7f]/.test(alias)) return json(res, 400, { error: 'Nom invalide' }), true;
      const r = db.raw.prepare('UPDATE sessions SET alias = ? WHERE user_id = ? AND substr(h,1,16) = ? AND exp > ?').run(alias || null, s.user.id, m[1], Date.now());
      return json(res, r.changes ? 200 : 404, r.changes ? { ok: true } : { error: 'Session introuvable' }), true;
    }
    if ((m = p.match(/^\/api\/login\/appareils\/([0-9a-f]{16})$/)) && req.method === 'DELETE') {
      const r = db.raw.prepare(`DELETE FROM sessions WHERE user_id = ? AND substr(h, 1, 16) = ? AND h != ? RETURNING h`).get(s.user.id, m[1], s.h);
      if (!r) return json(res, 404, { error: 'appareil introuvable (ou c\'est celui-ci : utilise « Se déconnecter »)' }), true;
      fermerFlux(r.h);
      audit(req, { action: 'appareil-deconnecte', compte: s.user.identifiant });
      return json(res, 200, { ok: true }), true;
    }
    return json(res, 404, { error: 'introuvable' }), true;
  }

  // Gestion des comptes (administrateur seulement, depuis le PC pour les changements sensibles).
  async function comptes(req, res, url, readBody, json) {
    const p = url.pathname;
    // « /api/comptes-externes » (Réglages › Connecteurs, server/comptes-externes-routes.mjs) n'est PAS la gestion des comptes :
    // le préfixe seul l'avalait et la demandait « retape ta phrase » (403 en lecture, banc du 08/12).
    if (p !== '/api/comptes' && !p.startsWith('/api/comptes/')) return false;
    if (p === '/api/comptes/ma-phrase' && req.method === 'POST') {
      const b = await readBody(req);
      const row = db.raw.prepare(`SELECT hash FROM users WHERE id = ?`).get(req.user.id);
      if (!verify(b.ancienne, row.hash)) return json(res, 401, { error: 'phrase actuelle incorrecte' }), true;
      try { setPhrase(req.user.id, b.nouvelle); } catch (e) { return json(res, 400, { error: e.message }), true; }
      audit(req, { action: 'phrase-changee' });
      return json(res, 200, { ok: true }), true;
    }
    if (req.user.role !== 'admin') return json(res, 403, { error: 'réservé à l\'administrateur' }), true;
    if (p === '/api/comptes' && req.method === 'GET') return json(res, 200, users()), true;
    if (!confiance(req)) return json(res, 403, { error: 'la gestion des comptes demande de retaper ta phrase', confiance: true }), true;
    if (p === '/api/comptes' && req.method === 'POST') {
      const b = await readBody(req);
      try { const u = createUser(b); audit(req, { action: 'compte-cree', cible: u.identifiant }); return json(res, 201, u), true; }
      catch (e) { return json(res, 400, { error: e.message }), true; }
    }
    let m;
    if ((m = p.match(/^\/api\/comptes\/([\w-]+)$/)) && req.method === 'PATCH') {
      const b = await readBody(req);
      const u = getUser(m[1]);
      if (!u) return json(res, 404, { error: 'compte introuvable' }), true;
      if (u.id === req.user.id && (b.actif === false || b.role === 'utilisateur')) return json(res, 400, { error: 'tu ne peux pas te retirer tes propres droits' }), true;
      if ('actif' in b) db.raw.prepare(`UPDATE users SET actif = ? WHERE id = ?`).run(b.actif ? 1 : 0, u.id);
      if (b.role) db.raw.prepare(`UPDATE users SET role = ? WHERE id = ?`).run(b.role === 'admin' ? 'admin' : 'utilisateur', u.id);
      if (b.personne) db.raw.prepare(`UPDATE users SET personne = ? WHERE id = ?`).run(b.personne === 'autre' ? 'autre' : 'moi', u.id);
      if ('plafond_tokens' in b) db.raw.prepare(`UPDATE users SET plafond_tokens = ? WHERE id = ?`).run(b.plafond_tokens ? Math.floor(Number(b.plafond_tokens)) : null, u.id);
      if (b.phrase) { try { setPhrase(u.id, b.phrase); } catch (e) { return json(res, 400, { error: e.message }), true; } }
      if (b.actif === false) sessions.deleteUser(u.id);
      audit(req, { action: 'compte-modifie', cible: u.identifiant, champs: Object.keys(b).filter(k => k !== 'phrase') });
      return json(res, 200, getUser(u.id)), true;
    }
    return json(res, 404, { error: 'introuvable' }), true;
  }

  // Phrase écrite exigée pour le noyau de Jacquard (server/promotion.mjs) : vérifiée ici, jamais stockée.
  function verifierPhrase(userId, phrase) { const row = db.raw.prepare(`SELECT hash FROM users WHERE id = ?`).get(userId); return !!row && verify(phrase, row.hash); }
  // En-tête pour un appel interne du serveur à lui-même (même processus) : le jeton ne quitte jamais la mémoire.
  const enteteInterne = () => ({ 'x-jacquard-interne': JETON_INTERNE.toString() });
  return { garde, routes, comptes, suivreFlux, audit, isLocal, confiance, getUser, users, verifierPhrase, enteteInterne, modeLocal: confianceBoucle ? 'boucle' : 'jeton' };
}
