// Comptes externes (lot D, 06/12/2026, docs/comptes-externes.md) : ce que l’utilisateur relie à Jacquard en plus de Google.
//   - imap   : une boîte mail de plus (école, travail, autre fournisseur), en LECTURE seule (server/imap-lecture.mjs) ;
//   - caldav : un agenda CalDAV de plus (Nextcloud, iCloud, Fastmail…), en lecture seule (server/agenda-externe.mjs) ;
//   - ics    : un agenda par adresse d'abonnement .ics (emploi du temps de l'école…), en lecture seule ;
//   - api    : la clé d'un service déclaré dans config/services-cles.yaml (server/services-cles.mjs).
// Les agents s'en servent par les outils qui existent déjà : chercher_mails / lire_mail / lire_agenda avec compte = l'id,
// services_nas avec service = l'id du service à clé. Aucun outil nouveau.
//
// SECRETS (mot de passe, clé) : chiffrés (AES-256-GCM, clé locale aléatoire) dans <JACQUARD_SECRETS_DIR ou ~/.jacquard>/comptes-externes,
// dossier que le garde refuse à tous les agents (« .jacquard » est un nom sensible, server/garde.mjs). Ils ne sortent jamais
// de ce module que vers la connexion elle-même : etat() et liste() ne les rendent pas, ni le journal, ni les réponses.
// Le registre (comptes.json) ne contient que le non-secret : id, nom, type, hôte, utilisateur, adresse de l'agenda.
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';

export const TYPES = ['imap', 'caldav', 'ics', 'api', 'telegram'];
// Comptes lisibles par les outils mail / agenda des agents (le jeton Telegram et les clés d'API n'y sont jamais).
export const TYPES_LECTURE = ['imap', 'caldav', 'ics'];
export const MAX_COMPTES = 20;
const ID_OK = /^[a-z0-9][a-z0-9_-]{0,31}$/;
// Identifiants des comptes Google et mots réservés : un compte externe ne peut pas les prendre.
const RESERVES = ['client', 'cle', 'comptes', 'aucun', 'tous', 'google'];
export const DOSSIER_DEFAUT = () => join(process.env.JACQUARD_SECRETS_DIR || join(homedir(), '.jacquard'), 'comptes-externes');

const uneLigne = (s, n = 200) => String(s ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
const slug = nom => String(nom || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');

/** Adresse http(s) propre (webcal:// accepté pour un .ics), sans identifiant dedans. Rend la chaîne ou lève. */
export function verifierUrl(u, { webcal = false } = {}) {
  let s = String(u || '').trim();
  if (webcal) s = s.replace(/^webcals?:\/\//i, 'https://');
  let x; try { x = new URL(s); } catch { throw new Error('adresse invalide (https://…)'); }
  if (!/^https?:$/.test(x.protocol)) throw new Error('adresse : http(s) seulement');
  if (x.username || x.password) throw new Error('pas d’identifiant dans l’adresse : mets-le dans les champs prévus (il sera chiffré)');
  return x.toString();
}

/** Champs non secrets d'un compte, vérifiés selon son type. Pur. */
export function normaliser(type, o = {}) {
  if (!TYPES.includes(type)) throw new Error(`type : ${TYPES.join(', ')}`);
  if (type === 'imap') {
    const hote = uneLigne(o.hote, 120).toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(hote)) throw new Error('serveur IMAP : nom d’hôte (ex. imap.ecole.fr)');
    const port = Number(o.port || 993);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('port invalide');
    if (port === 143 && !o.sans_tls) throw new Error('port 143 sans chiffrement : refusé (utilise 993, IMAP sur TLS)');
    const utilisateur = uneLigne(o.utilisateur, 120);
    if (!utilisateur) throw new Error('identifiant de connexion requis');
    return { hote, port, utilisateur, dossier: uneLigne(o.dossier || 'INBOX', 80) };
  }
  if (type === 'caldav') return { url: verifierUrl(o.url), utilisateur: uneLigne(o.utilisateur, 120) || null };
  if (type === 'ics') return { url: verifierUrl(o.url, { webcal: true }), utilisateur: uneLigne(o.utilisateur, 120) || null };
  // Bot Telegram (lot F, server/telegram.mjs) : le jeton est le secret ; autorise = identifiant Telegram de l’utilisateur, seul
  // expéditeur accepté (vide : le bot ignore tout le monde et note seulement les expéditeurs, à reconnaître dans Réglages).
  if (type === 'telegram') { const a = String(o.autorise ?? '').trim(); if (a && !/^\d{3,15}$/.test(a)) throw new Error('identifiant Telegram : un nombre (ex. 123456789)'); return { autorise: a || null }; }
  const service = String(o.service || '').toLowerCase();
  if (!ID_OK.test(service)) throw new Error('service : identifiant déclaré dans config/services-cles.yaml');
  return { service };
}

export function createComptesExternes({ dossier = process.env.JACQUARD_COMPTES_EXTERNES_DIR || DOSSIER_DEFAUT(), maintenant = () => new Date() } = {}) {
  mkdirSync(dossier, { recursive: true });
  try { chmodSync(dossier, 0o700); } catch {}
  const f = n => join(dossier, n);
  const ecrireBrut = (n, contenu) => { writeFileSync(f(n), contenu, { mode: 0o600 }); try { chmodSync(f(n), 0o600); } catch {} };
  let cle = null;
  const laCle = () => {
    if (cle) return cle;
    if (existsSync(f('cle'))) cle = Buffer.from(readFileSync(f('cle'), 'utf8').trim(), 'base64');
    if (!cle || cle.length !== 32) { cle = randomBytes(32); ecrireBrut('cle', cle.toString('base64')); }
    return cle;
  };
  const lireSecret = id => {
    try {
      const o = JSON.parse(readFileSync(f(`${id}.chiffre`), 'utf8'));
      const d = createDecipheriv('aes-256-gcm', laCle(), Buffer.from(o.iv, 'base64'));
      d.setAuthTag(Buffer.from(o.tag, 'base64'));
      return JSON.parse(Buffer.concat([d.update(Buffer.from(o.data, 'base64')), d.final()]).toString('utf8'));
    } catch { return null; }
  };
  const ecrireSecret = (id, obj) => {
    const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', laCle(), iv);
    const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
    ecrireBrut(`${id}.chiffre`, JSON.stringify({ v: 1, algo: 'aes-256-gcm', iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') }));
  };
  const registre = () => { try { const o = JSON.parse(readFileSync(f('comptes.json'), 'utf8')); return (Array.isArray(o.comptes) ? o.comptes : []).filter(c => ID_OK.test(String(c?.id)) && TYPES.includes(c.type)); } catch { return []; } };
  const ecrireRegistre = l => ecrireBrut('comptes.json', JSON.stringify({ v: 1, comptes: l }, null, 1));

  const liste = () => registre();
  const lire = id => registre().find(c => c.id === id) || null;
  const aSecret = id => existsSync(f(`${id}.chiffre`));

  /** Ajoute (ou remplace, si id donné et existant) un compte. secret : mot de passe ou clé (jamais rendu). */
  function ajouter({ type, nom, id = null, secret = '', ...champs }, { reservesEnPlus = [] } = {}) {
    const n = normaliser(type, champs);
    nom = uneLigne(nom, 40) || (type === 'api' ? n.service : type === 'telegram' ? 'Telegram' : '');
    if (!nom) throw new Error('donne un nom (ex. « Mail de l’école », « Emploi du temps »)');
    const l = registre();
    const existant = id ? l.find(c => c.id === id) : null;
    let i = existant ? existant.id : (type === 'api' ? n.service : type === 'telegram' ? 'telegram' : (id ? String(id).toLowerCase() : slug(nom) || type));
    if (!existant) {
      if (!ID_OK.test(i)) throw new Error('identifiant : lettres minuscules, chiffres, - et _ (32 au plus)');
      if (type === 'api' && l.some(c => c.id === i)) return remplacerSecret(i, secret);
      if (type === 'telegram' && l.some(c => c.id === i)) return modifier(i, { ...n, ...(secret ? { secret } : {}) });
      const pris = x => l.some(c => c.id === x) || RESERVES.includes(x) || reservesEnPlus.includes(x);
      if (pris(i)) { const base = i.slice(0, 28); for (let k = 2; pris(i); k++) i = `${base}-${k}`; }
      if (l.length >= MAX_COMPTES) throw new Error(`${MAX_COMPTES} comptes externes au plus`);
    }
    const s = String(secret || '');
    if ((type === 'imap' || type === 'api' || type === 'telegram') && !s && !(existant && aSecret(i))) throw new Error(type === 'api' ? 'clé requise' : type === 'telegram' ? 'jeton du bot requis (donné par BotFather)' : 'mot de passe requis (pour un compte Google, Microsoft ou iCloud : un mot de passe d’application)');
    if (s.length > 4000) throw new Error('secret trop long');
    const c = { id: i, type, nom, ...n, ajoute_le: existant?.ajoute_le || maintenant().toISOString() };
    ecrireRegistre(existant ? l.map(x => (x.id === i ? c : x)) : [...l, c]);
    if (s) ecrireSecret(i, { secret: s });
    return vue(c);
  }
  function remplacerSecret(id, secret) {
    const c = lire(id); if (!c) throw new Error(`compte inconnu : ${id}`);
    const s = String(secret || ''); if (!s) throw new Error('secret vide'); if (s.length > 4000) throw new Error('secret trop long');
    ecrireSecret(id, { secret: s });
    return vue(c);
  }
  /** Change les champs non secrets d'un compte (et le secret s'il est donné). */
  function modifier(id, { secret = '', ...champs } = {}) {
    const l = registre(); const c = l.find(x => x.id === id); if (!c) throw new Error(`compte inconnu : ${id}`);
    const n = normaliser(c.type, { ...c, ...champs });
    const nc = { ...c, ...n };
    ecrireRegistre(l.map(x => (x.id === id ? nc : x)));
    if (secret) ecrireSecret(id, { secret: String(secret) });
    return vue(nc);
  }
  function retirer(id) {
    const l = registre(); if (!l.some(c => c.id === id)) throw new Error(`compte inconnu : ${id}`);
    rmSync(f(`${id}.chiffre`), { force: true });
    ecrireRegistre(l.filter(c => c.id !== id));
  }
  /** Vue sans secret (pour l'interface et les agents). */
  const vue = c => ({ id: c.id, type: c.type, nom: c.nom, ...(c.hote ? { hote: c.hote, port: c.port, dossier: c.dossier } : {}), ...(c.url ? { site: (() => { try { return new URL(c.url).host; } catch { return null; } })() } : {}), ...(c.utilisateur ? { utilisateur: c.utilisateur } : {}), ...(c.service ? { service: c.service } : {}), ...(c.type === 'telegram' ? { autorise: c.autorise || null } : {}), secret_enregistre: aSecret(c.id), ajoute_le: c.ajoute_le || null });
  const etat = () => registre().map(vue);
  /** Le compte AVEC son secret, pour la connexion seulement (jamais renvoyé tel quel). */
  const pourConnexion = id => { const c = lire(id); if (!c) return null; return { ...c, secret: lireSecret(id)?.secret || null }; };
  const ids = (type = null) => registre().filter(c => !type || (Array.isArray(type) ? type.includes(c.type) : c.type === type)).map(c => c.id);

  return { liste, lire, etat, ajouter, modifier, remplacerSecret, retirer, pourConnexion, ids, dossier };
}

// Instance partagée (serveur, routes d'agent, services à clé). En mode test (JACQUARD_TEST_DIR), dans le dossier de test.
let partage = null;
export function comptesExternesPartages() {
  return partage ||= createComptesExternes({ dossier: process.env.JACQUARD_COMPTES_EXTERNES_DIR || (process.env.JACQUARD_TEST_DIR ? join(process.env.JACQUARD_TEST_DIR, 'comptes-externes') : DOSSIER_DEFAUT()) });
}
