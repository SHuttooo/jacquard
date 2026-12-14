// Comptes Google propres à Jacquard (API Gmail + Agenda, OAuth géré par Jacquard), un jeton par compte (perso, pro).
// Pourquoi (29/11) : les connecteurs claude.ai (Gmail, Agenda) n'existent que pour Claude ; quand Jacquard bascule sur
// Gemini / Codex (quota Claude à 92-99 %), ils disparaissaient. Ici, c'est Jacquard qui parle à Google : les outils
// (chercher_mails, lire_mail, brouillon_mail, lire_agenda, proposer_evenement) marchent quel que soit le modèle.
// Choix de l’utilisateur (25/11) : lecture + brouillons pour les agents ; ENVOI d'un mail et CRÉATION d'un événement seulement
// après son clic sur la carte (« Message proposé », « En attente de toi »). Aucun agent n'a d'outil d'envoi.
// Jetons : dans le dossier des secrets de Jacquard (~/.jacquard/google), CHIFFRÉS (AES-256-GCM, clé locale aléatoire
// ~/.jacquard/google/cle, 0600), jamais renvoyés à l'interface ni aux agents.
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, statSync, chmodSync, readdirSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes, createHash, createCipheriv, createDecipheriv } from 'node:crypto';
import { SERVICES, demandesDe, niveauxAccordes, creerApis } from './google-apis.mjs';
import { imagesDistantes } from './messages-medias.mjs';
import { choisirCorps, ENTETES_AUTO, cleEntete } from './messages-modele.mjs';

// Portées de base : lire les mails, brouillons + envoi (compose), événements de l'agenda (lire, créer).
// Drive (06/12) : Drive complet (chercher, lire, créer, modifier ; partage et corbeille restent des cartes), Docs, Sheets,
// Contacts en lecture, Tâches. Demandées à chaque (re)connexion ; un jeton qui ne les a pas toutes est « à reconnecter »
// (etat().comptes[].manque), au lieu d'une erreur muette au premier appel.
const AUTH = 'https://www.googleapis.com/auth/';
export const SCOPES_MINIMALES = [`${AUTH}gmail.readonly`, `${AUTH}gmail.compose`, `${AUTH}calendar.events`];
export const SCOPES = [...SCOPES_MINIMALES, `${AUTH}drive`, `${AUTH}documents`, `${AUTH}spreadsheets`, `${AUTH}contacts.readonly`, `${AUTH}tasks`];
// JACQUARD_GOOGLE_PORTEES=minimales : seulement Gmail + Agenda à la connexion, le reste à la demande (ancien fonctionnement ;
// sert aux tests des droits incrémentaux).
// Une portée plus large couvre la plus étroite (contacts couvre contacts.readonly, gmail.modify couvre gmail.readonly…).
const COUVRE = { [`${AUTH}gmail.readonly`]: [`${AUTH}gmail.modify`, 'https://mail.google.com/'], [`${AUTH}gmail.compose`]: [`${AUTH}gmail.modify`, 'https://mail.google.com/'],
  [`${AUTH}calendar.events`]: [`${AUTH}calendar`], [`${AUTH}contacts.readonly`]: [`${AUTH}contacts`] };
// Portées de base absentes d'un jeton (liste séparée par des espaces). Jeton ancien sans liste : on ne sait pas → rien.
export function porteesManquantes(portees, base = SCOPES) {
  if (!portees) return [];
  const a = new Set(String(portees).split(/\s+/).filter(Boolean));
  return base.filter(x => !a.has(x) && !(COUVRE[x] || []).some(y => a.has(y)));
}
const NOMS_PORTEES = { 'gmail.readonly': 'Gmail (lecture)', 'gmail.compose': 'Gmail (brouillons)', 'calendar.events': 'Agenda', drive: 'Drive', documents: 'Docs', spreadsheets: 'Sheets', 'contacts.readonly': 'Contacts', tasks: 'Tâches' };
export const nomPortee = p => NOMS_PORTEES[String(p).replace(AUTH, '')] || String(p).replace(AUTH, '');
const PORTEE_AGENDA = 'https://www.googleapis.com/auth/calendar.events';
const REDIRECT_BUREAU = 'http://127.0.0.1:53682/';
export const CHEMIN_RETOUR = '/oauth/google';
// Comptes : plus de liste codée en dur (registre comptes.json dans le dossier des secrets + jetons <id>.chiffre).
export const MAX_COMPTES = 12;
const RESERVES = ['client', 'cle', 'comptes'];
const ID_OK = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const BASES = { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', gmail: 'https://gmail.googleapis.com/gmail/v1/users/me', agenda: 'https://www.googleapis.com/calendar/v3',
  drive: 'https://www.googleapis.com/drive/v3', upload: 'https://www.googleapis.com/upload/drive/v3', tasks: 'https://tasks.googleapis.com/tasks/v1', people: 'https://people.googleapis.com/v1', youtube: 'https://www.googleapis.com/youtube/v3',
  sheets: 'https://sheets.googleapis.com/v4', docs: 'https://docs.googleapis.com/v1' };

// Erreur avec un code lisible par le serveur : client_absent | non_connecte | expire | portee | google.
export class ErreurGoogle extends Error { constructor(code, message, compte = null, extra = {}) { super(message); this.code = code; this.compte = compte; Object.assign(this, extra); } }

// Destinataires d'un mail avant l'envoi : chaque entrée (séparée par , ou ;) doit porter une vraie adresse. Un nom seul
// (« Papa ») ou une adresse mal formée bloque l'envoi avec un message clair, au lieu d'une erreur Google.
export function verifierDestinataires(liste, { obligatoire = true } = {}) {
  const l = String(liste || '').split(/[,;]/).map(s => s.trim()).filter(Boolean);
  if (!l.length) { if (obligatoire) throw new Error('aucun destinataire'); return []; }
  const mauvais = l.filter(s => { const m = s.match(/<([^<>\s]+)>\s*$/); const a = m ? m[1] : s; return !/^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i.test(a); });
  if (mauvais.length) throw new Error(`destinataire sans adresse valide : ${mauvais.map(s => `« ${s} »`).join(', ')} (corrige-le dans la carte)`);
  return l;
}

// Client OAuth en mode « Test » (écran de consentement non publié) : Google retire l'accès durable 7 jours après la
// connexion. Échéance estimée depuis connecte_le ; alerte 24 h avant. JACQUARD_GOOGLE_JETON_JOURS=0 : client publié, pas d'échéance.
export const DUREE_JETON_TEST_J = 7;
export function echeanceJeton(t, { maintenant = Date.now(), jours = DUREE_JETON_TEST_J, alerteH = 24 } = {}) {
  if (!t?.refresh_token || !jours || !t.connecte_le || isNaN(new Date(t.connecte_le))) return null;
  const fin = new Date(t.connecte_le).getTime() + jours * 86400e3;
  return { expire_le: new Date(fin).toISOString(), restant_h: Math.round((fin - maintenant) / 36e4) / 10, alerte: fin > maintenant && fin - maintenant <= alerteH * 36e5, depasse: fin <= maintenant };
}

const DOSSIER_DEFAUT =() => join(process.env.JACQUARD_SECRETS_DIR || join(homedir(), '.jacquard'), 'google');

export function createGmail({ dossier = process.env.JACQUARD_GMAIL_DIR || DOSSIER_DEFAUT(), bases = {}, fetch: fetch_ = globalThis.fetch, maintenant = () => Date.now(), dureeJetonJours = Number(process.env.JACQUARD_GOOGLE_JETON_JOURS ?? DUREE_JETON_TEST_J), portees: BASE_PORTEES = process.env.JACQUARD_GOOGLE_PORTEES === 'minimales' ? SCOPES_MINIMALES : SCOPES } = {}) {
  const B = { ...BASES, ...bases };
  mkdirSync(dossier, { recursive: true });
  const fichier = n => join(dossier, n);
  const ecrireBrut = (n, contenu) => { writeFileSync(fichier(n), contenu, { mode: 0o600 }); try { chmodSync(fichier(n), 0o600); } catch {} };

  // ---------- Chiffrement des jetons (clé locale aléatoire, une fois pour toutes) ----------
  let cle = null;
  const laCle = () => {
    if (cle) return cle;
    if (existsSync(fichier('cle'))) cle = Buffer.from(readFileSync(fichier('cle'), 'utf8').trim(), 'base64');
    if (!cle || cle.length !== 32) { cle = randomBytes(32); ecrireBrut('cle', cle.toString('base64')); }
    return cle;
  };
  const lire = n => {
    try {
      const o = JSON.parse(readFileSync(fichier(`${n}.chiffre`), 'utf8'));
      const d = createDecipheriv('aes-256-gcm', laCle(), Buffer.from(o.iv, 'base64'));
      d.setAuthTag(Buffer.from(o.tag, 'base64'));
      return JSON.parse(Buffer.concat([d.update(Buffer.from(o.data, 'base64')), d.final()]).toString('utf8'));
    } catch { return null; }
  };
  const ecrire = (n, obj) => {
    const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', laCle(), iv);
    const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
    ecrireBrut(`${n}.chiffre`, JSON.stringify({ v: 1, algo: 'aes-256-gcm', iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') }));
  };
  // Ancien format (server/gmail.mjs du 25/11 : JSON en clair dans ~/.jacquard/gmail ou dans ce dossier) : repris et chiffré.
  for (const d of [...new Set([dossier, join(dirname(dossier), 'gmail')])]) {
    for (const n of ['client', 'perso', 'pro']) { // anciens fichiers du 25/11 (migration seulement)
      const f = join(d, `${n}.json`);
      if (!existsSync(f) || lire(n)) continue;
      try { ecrire(n, JSON.parse(readFileSync(f, 'utf8'))); rmSync(f, { force: true }); } catch {}
    }
  }

  const client = () => { const c = lire('client'); const v = c?.web || c?.installed; return v ? { ...v, type: c.web ? 'web' : 'bureau' } : null; };
  const enAttente = new Map(); // state → { compte, verifier, redirect, at }
  const verifCompte = c => { if (!ID_OK.test(String(c)) || RESERVES.includes(c)) throw new Error(`identifiant de compte invalide : ${c}`); return c; };

  // ---------- Registre des comptes (identifiant libre + nom affiché ; non secret, sans adresse) ----------
  // Migration : tout jeton <id>.chiffre déjà présent (perso, pro…) devient un compte, sans reconnexion ; un jeton déposé
  // plus tard (ancienne version en service pendant la mise à jour) est repris au prochain appel.
  const nomPar = id => { const t = id.replace(/[-_]+/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
  const registre = () => { try { const o = JSON.parse(readFileSync(fichier('comptes.json'), 'utf8')); return (Array.isArray(o.comptes) ? o.comptes : []).filter(c => ID_OK.test(String(c?.id)) && !RESERVES.includes(c.id)).map(c => ({ id: c.id, nom: String(c.nom || nomPar(c.id)).slice(0, 40), fournisseur: c.fournisseur || 'google' })); } catch { return []; } };
  const ecrireRegistre = l => ecrireBrut('comptes.json', JSON.stringify({ v: 1, comptes: l }, null, 1));
  function liste() {
    const reg = registre(); let change = false;
    let fichiers = []; try { fichiers = readdirSync(dossier).filter(n => n.endsWith('.chiffre')).map(n => n.slice(0, -8)).filter(n => ID_OK.test(n) && !RESERVES.includes(n)).sort(); } catch {}
    for (const id of fichiers) if (!reg.some(c => c.id === id)) { reg.push({ id, nom: nomPar(id), fournisseur: 'google' }); change = true; }
    if (change) { try { ecrireRegistre(reg); } catch {} }
    return reg;
  }
  const comptes = () => liste().map(c => c.id);
  const slug = nom => String(nom || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');
  function ajouterCompte({ nom, id = null, fournisseur = 'google' } = {}) {
    if (fournisseur !== 'google') throw new Error(`fournisseur pas encore pris en charge : ${fournisseur}`);
    nom = String(nom || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!nom) throw new Error('donne un nom au compte (ex. « Perso », « Travail »)');
    const l = liste(); if (l.length >= MAX_COMPTES) throw new Error(`${MAX_COMPTES} comptes au plus`);
    let i = id ? String(id).toLowerCase() : slug(nom) || 'compte';
    if (id) { if (!ID_OK.test(i) || RESERVES.includes(i)) throw new Error('identifiant : lettres minuscules, chiffres, - et _ (32 au plus)'); if (l.some(c => c.id === i)) throw new Error(`l’identifiant « ${i} » existe déjà`); }
    else { const base = RESERVES.includes(i) ? 'compte' : i; i = base; for (let n = 2; l.some(c => c.id === i); n++) i = `${base.slice(0, 29)}-${n}`; }
    const c = { id: i, nom, fournisseur }; ecrireRegistre([...l, c]); return c;
  }
  function renommerCompte(id, nom) {
    nom = String(nom || '').replace(/\s+/g, ' ').trim().slice(0, 40); if (!nom) throw new Error('nom vide');
    const l = liste(); const c = l.find(x => x.id === id); if (!c) throw new Error(`compte inconnu : ${id}`);
    c.nom = nom; ecrireRegistre(l); return c;
  }
  // Retirer = oublier le compte ET son jeton (le client OAuth reste).
  function retirerCompte(id) {
    verifCompte(id); const l = liste(); if (!l.some(c => c.id === id)) throw new Error(`compte inconnu : ${id}`);
    rmSync(fichier(`${id}.chiffre`), { force: true }); ecrireRegistre(l.filter(c => c.id !== id));
  }
  const assurerCompte = id => { verifCompte(id); if (!liste().some(c => c.id === id)) { const l = liste(); if (l.length >= MAX_COMPTES) throw new Error(`${MAX_COMPTES} comptes au plus`); ecrireRegistre([...l, { id, nom: nomPar(id), fournisseur: 'google' }]); } return id; };

  function etat() {
    const c = client();
    return { client: !!c, type_client: c?.type || null, chemin_retour: CHEMIN_RETOUR,
      services: Object.entries(SERVICES).map(([id, v]) => ({ id, nom: v.nom })),
      comptes: liste().map(({ id: n, nom, fournisseur }) => { const t = lire(n); const ech = c?.dureeConfirmee ? null : echeanceJeton(t, { maintenant: maintenant(), jours: dureeJetonJours });
        const manque = t?.refresh_token ? porteesManquantes(t.portees, BASE_PORTEES) : [];
        return { compte: n, nom, fournisseur, services: t?.refresh_token ? niveauxAccordes(t.portees) : {}, connecte: !!t?.refresh_token, adresse: t?.adresse || null, agenda: !!t?.refresh_token && aAgenda(t), expire: !!t?.expire_le_refus || !!ech?.depasse, connecte_le: t?.connecte_le || null, ...(ech ? { echeance: ech } : {}),
          // Nouvelles autorisations de Jacquard pas encore données par ce compte : bouton « Reconnecter » mis en avant.
          ...(manque.length ? { manque: manque.map(nomPortee), a_reconnecter: true } : {}) }; }) };
  }
  const aAgenda = t => !t.portees || String(t.portees).split(/\s+/).includes(PORTEE_AGENDA);

  // Le JSON du client OAuth (téléchargé dans la console Google Cloud) : on n'en garde que ce qui sert.
  function enregistrerClient(texte) {
    let o; try { o = JSON.parse(texte); } catch { throw new Error('ce n’est pas un fichier JSON'); }
    const web = o.web, c = o.web || o.installed;
    if (!c?.client_id || !c?.client_secret) throw new Error('il manque client_id / client_secret (télécharge le JSON du client OAuth « Application Web »)');
    ecrire('client', web ? { web: { client_id: c.client_id, client_secret: c.client_secret, redirect_uris: (web.redirect_uris || []).slice(0, 10) } } : { installed: { client_id: c.client_id, client_secret: c.client_secret } });
  }
  // Adresse de connexion Google. redirect : l'adresse de retour de Jacquard (https://<nas>.ts.net:8444/oauth/google) pour un
  // client « Application Web » ; un ancien client « Application de bureau » garde le retour 127.0.0.1 (adresse à coller).
  // demandes : ['drive', 'tasks:ecriture'…] = autorisations à AJOUTER (incrémental : les droits déjà accordés sont redemandés avec).
  function urlConnexion(compte, redirect = null, { demandes = [] } = {}) {
    assurerCompte(compte);
    const c = client(); if (!c) throw new ErreurGoogle('client_absent', 'client OAuth Google pas encore enregistré (Réglages › Messagerie)');
    const r = c.type === 'web' ? redirect : REDIRECT_BUREAU;
    if (!r) throw new Error('adresse de retour inconnue');
    if (c.type === 'web' && c.redirect_uris?.length && !c.redirect_uris.includes(r)) throw new Error(`l’adresse de retour ${r} n’est pas dans le client Google : ajoute-la dans la console (URI de redirection autorisés), puis retélécharge le JSON`);
    for (const [s, v] of enAttente) if (Date.now() - v.at > 15 * 60e3) enAttente.delete(s);
    const verifier = randomBytes(32).toString('base64url');
    const state = `${compte}.${randomBytes(16).toString('hex')}`;
    enAttente.set(state, { compte, verifier, redirect: r, at: Date.now() });
    const q = new URLSearchParams({ client_id: c.client_id, redirect_uri: r, response_type: 'code', scope: scopeDemande(compte, demandes), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
    return `${B.auth}?${q}`;
  }
  function scopeDemande(compte, demandes) {
    const t = lire(compte);
    const dejaAccordes = t?.refresh_token ? String(t.portees || '').split(/\s+/).filter(Boolean) : [];
    return [...new Set([...BASE_PORTEES, ...dejaAccordes, ...demandesDe(demandes)])].join(' ');
  }
  // Retour de Google : soit l'adresse de retour reçue par Jacquard (client Web), soit l'adresse collée par l’utilisateur (client bureau).
  // Le « state » est obligatoire, à usage unique, valable 15 min : sans lui, rien ne se passe.
  async function terminerConnexion(adresseOuParams) {
    let code = null, state = null, erreur = null;
    if (adresseOuParams && typeof adresseOuParams === 'object') ({ code = null, state = null, error: erreur = null } = adresseOuParams);
    else { try { const u = new URL(String(adresseOuParams || '').trim()); code = u.searchParams.get('code'); state = u.searchParams.get('state'); erreur = u.searchParams.get('error'); } catch {} }
    const att = state && enAttente.get(state);
    if (!att || Date.now() - att.at > 15 * 60e3) throw new Error('lien de connexion inconnu ou trop ancien : recommence depuis Réglages › Messagerie');
    enAttente.delete(state);
    if (erreur) throw new Error(`connexion annulée chez Google (${erreur})`);
    if (!code) throw new Error('Google n’a pas renvoyé de code');
    const c = client();
    const j = await jsonToken({ code, client_id: c.client_id, client_secret: c.client_secret, redirect_uri: att.redirect, grant_type: 'authorization_code', code_verifier: att.verifier });
    if (!j.refresh_token) throw new Error('Google n’a pas donné d’accès durable (refresh_token) : retire l’accès de Jacquard dans ton compte Google puis reconnecte');
    const jeton = { refresh_token: j.refresh_token, access_token: j.access_token, expire: Date.now() + ((j.expires_in || 3600) - 60) * 1000, portees: j.scope || BASE_PORTEES.join(' '), connecte_le: new Date().toISOString() };
    ecrire(att.compte, jeton);
    const prof = await apiGmail(att.compte, 'profile');
    ecrire(att.compte, { ...jeton, adresse: prof.emailAddress });
    return { compte: att.compte, adresse: prof.emailAddress };
  }
  function deconnecter(compte) { verifCompte(compte); rmSync(fichier(`${compte}.chiffre`), { force: true }); }

  async function jsonToken(params) {
    const r = await fetch_(B.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new ErreurGoogle(j.error === 'invalid_grant' ? 'expire' : 'google', `Google a refusé : ${j.error_description || j.error || r.status}`); e.statut = r.status; throw e; }
    return j;
  }
  async function jetonAcces(compte, { forcer = false } = {}) {
    const t = lire(verifCompte(compte));
    if (!client()) throw new ErreurGoogle('client_absent', 'client OAuth Google pas encore enregistré', compte);
    if (!t?.refresh_token) throw new ErreurGoogle('non_connecte', `compte Google « ${compte} » pas connecté à Jacquard`, compte);
    if (!forcer && t.access_token && t.expire > Date.now()) return t.access_token;
    const c = client();
    let j;
    try { j = await jsonToken({ refresh_token: t.refresh_token, client_id: c.client_id, client_secret: c.client_secret, grant_type: 'refresh_token' }); }
    catch (e) {
      // Autorisation retirée ou expirée (invalid_grant) : on le note, l'interface et les agents le disent clairement.
      if (e.code === 'expire') { ecrire(compte, { ...t, access_token: null, expire_le_refus: new Date().toISOString() }); throw new ErreurGoogle('expire', `l’autorisation Google du compte « ${compte} » a expiré ou a été retirée`, compte); }
      throw e;
    }
    // Une date ancienne seule ne prouve rien. Google doit avoir accepté le renouvellement après J+7.
    if (j.access_token && !c.dureeConfirmee && maintenant() > Date.parse(t.connecte_le) + DUREE_JETON_TEST_J * 86400e3) {
      const origine = lire('client');
      const profil = origine?.web || origine?.installed;
      if (profil?.client_id === c.client_id) { profil.dureeConfirmee = true; ecrire('client', origine); }
    }
    ecrire(compte, { ...t, access_token: j.access_token, expire: Date.now() + ((j.expires_in || 3600) - 60) * 1000, ...(j.scope ? { portees: j.scope } : {}), expire_le_refus: null });
    return j.access_token;
  }
  // Appel d'API : un 401 (jeton d'accès refusé) → un seul nouvel essai avec un jeton rafraîchi.
  async function appel(compte, url, o = {}, essai = 0) {
    const { method = 'GET', body, brut = null, texte = false, binaire = false } = o;
    const r = await fetch_(url, { method, headers: { authorization: `Bearer ${await jetonAcces(compte, { forcer: essai > 0 })}`, ...(brut ? { 'content-type': brut.type } : body ? { 'content-type': 'application/json' } : {}) }, body: brut ? brut.data : body && JSON.stringify(body) });
    // Fichier binaire (export Drive en docx / xlsx / pdf…) : octets tels quels, bornés à 60 Mo.
    if (binaire && r.ok) { const b = Buffer.from(await r.arrayBuffer()); if (b.length > 60 * 1024 * 1024) throw new ErreurGoogle('google', 'fichier trop gros (60 Mo au plus)', compte); return b; }
    const t = await r.text().catch(() => ''); let j = {}; try { j = t ? JSON.parse(t) : {}; } catch {}
    if (r.status === 401 && !essai) return appel(compte, url, o, 1);
    if (r.status === 401) throw new ErreurGoogle('expire', `Google refuse l’accès au compte « ${compte} »`, compte);
    if (r.status === 403 && /insufficient|scope|permission/i.test(JSON.stringify(j.error || ''))) throw new ErreurGoogle('portee', `le compte « ${compte} » n’a pas donné cette autorisation à Jacquard (reconnecte-le pour l’accorder)`, compte);
    if (!r.ok) throw new ErreurGoogle('google', `Google : ${j.error?.message || r.status}`, compte);
    return texte ? t : j;
  }
  const apiGmail = (compte, chemin, o) => appel(compte, `${B.gmail}/${chemin}`, o);
  const apiAgenda = (compte, chemin, o) => appel(compte, `${B.agenda}/${chemin}`, o);
  // Drive, Tâches, Contacts, YouTube (server/google-apis.mjs) : droits vérifiés AVANT chaque appel (service + niveau).
  const exiger = (compte, service, niveau = 'lecture') => {
    verifCompte(compte);
    if (!client()) throw new ErreurGoogle('client_absent', 'client OAuth Google pas encore enregistré', compte);
    const t = lire(compte);
    if (!t?.refresh_token) throw new ErreurGoogle('non_connecte', `compte Google « ${compte} » pas connecté à Jacquard`, compte);
    if (!niveauxAccordes(t.portees)[service]?.[niveau]) throw new ErreurGoogle('portee', `le compte « ${compte} » n’a pas encore autorisé ${SERVICES[service].nom} (${niveau === 'ecriture' ? 'écriture' : 'lecture'}) : reconnecte ton compte Google en accordant ce droit (Réglages › Connecteurs › Comptes Google)`, compte, { service, niveau });
  };
  const apis = creerApis({ appel, exiger, B });

  // ---------- Lecture des mails (agents) ----------
  const entete = (m, n) => m.payload?.headers?.find(h => h.name.toLowerCase() === n)?.value || '';
  // En-têtes des envois en nombre (06/12) : la messagerie s'en sert pour ne pas classer un rappel d'appli « à répondre ».
  // 07/12 : aussi les en-têtes des plateformes d'envoi (X-Mailer, X-MSFBL, Feedback-ID, Return-Path…) : voir ENTETES_AUTO.
  const entetesAuto = m => Object.fromEntries(ENTETES_AUTO.map(n => [cleEntete(n), entete(m, n.toLowerCase())]).filter(([, v]) => v));
  async function chercher(compte, requete = '', max = 10) {
    const l = await apiGmail(compte, `messages?${new URLSearchParams({ q: String(requete || ''), maxResults: String(Math.min(Math.max(Number(max) || 10, 1), 25)) })}`);
    const out = [];
    for (const { id } of l.messages || []) {
      const m = await apiGmail(compte, `messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date${ENTETES_AUTO.map(n => `&metadataHeaders=${n}`).join('')}`);
      out.push({ id, fil: m.threadId, de: entete(m, 'from'), a: entete(m, 'to'), objet: entete(m, 'subject'), date: entete(m, 'date'), extrait: m.snippet, libelles: m.labelIds, entetes_auto: entetesAuto(m) });
    }
    return out;
  }
  async function lire1(compte, id) {
    const m = await apiGmail(compte, `messages/${encodeURIComponent(id)}?format=full`);
    const plains = [], htmls = [], pj = [], images = [];
    const parcourir = p => {
      if (!p) return;
      // Images distantes du HTML (pixels de suivi possibles) : notées, jamais chargées sans le geste de l’utilisateur.
      if (p.mimeType === 'text/html' && p.body?.data && images.length < 20) for (const u of imagesDistantes(Buffer.from(p.body.data, 'base64url').toString('utf8'))) if (!images.includes(u) && images.length < 20) images.push(u);
      if (p.filename) pj.push({ nom: p.filename, type: p.mimeType, taille: p.body?.size || 0 });
      // 07/12 : la partie text/plain si elle est correcte, sinon le HTML converti EN GARDANT les retours à la ligne.
      else if (p.mimeType === 'text/plain' && p.body?.data) plains.push(Buffer.from(p.body.data, 'base64url').toString('utf8'));
      else if (p.mimeType === 'text/html' && p.body?.data) htmls.push(Buffer.from(p.body.data, 'base64url').toString('utf8'));
      for (const q of p.parts || []) parcourir(q);
    };
    parcourir(m.payload);
    return { id, fil: m.threadId, de: entete(m, 'from'), a: entete(m, 'to'), cc: entete(m, 'cc'), objet: entete(m, 'subject'), date: entete(m, 'date'), texte: choisirCorps({ plain: plains, html: htmls }).slice(0, 20000), pieces_jointes: pj,
      // Pour répondre dans la même conversation (messagerie unifiée, lot 5) : Répondre-à, Message-ID, References.
      reponse_a: entete(m, 'reply-to'), message_id: entete(m, 'message-id'), references: entete(m, 'references'), entetes_auto: entetesAuto(m), ...(images.length ? { images_distantes: images } : {}) };
  }

  // ---------- Pièces jointes (02/12, outil telecharger_pieces_jointes) : lecture seule (portée gmail.readonly) ----------
  // Liste des parties qui portent un fichier : nom, type, taille, attachmentId (ou données en ligne pour les petites).
  async function piecesJointes(compte, id) {
    const m = await apiGmail(compte, `messages/${encodeURIComponent(id)}?format=full`);
    const pj = [];
    const parcourir = p => {
      if (!p) return;
      if (p.filename && (p.body?.attachmentId || p.body?.data)) pj.push({ nom: p.filename, type: String(p.mimeType || '').toLowerCase(), taille: p.body?.size || 0, attachmentId: p.body?.attachmentId || null, enLigne: p.body?.attachmentId ? null : p.body.data });
      for (const q of p.parts || []) parcourir(q);
    };
    parcourir(m.payload);
    return { id, de: entete(m, 'from'), objet: entete(m, 'subject'), date: entete(m, 'date'), recu_le: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : null, pieces: pj };
  }
  // Octets d'une pièce jointe (users.messages.attachments.get : { size, data en base64url }).
  async function piece(compte, idMail, p) {
    if (p.enLigne) return Buffer.from(p.enLigne, 'base64url');
    const r = await apiGmail(compte, `messages/${encodeURIComponent(idMail)}/attachments/${encodeURIComponent(p.attachmentId)}`);
    if (!r?.data) throw new ErreurGoogle('google', `pièce jointe vide ou introuvable (${p.nom})`, compte);
    return Buffer.from(r.data, 'base64url');
  }

  // ---------- Message MIME (brouillon et envoi) ----------
  const b64 = s => Buffer.from(s, 'utf8').toString('base64');
  const uneLigne = s => String(s ?? '').replace(/[\r\n]+/g, ' ').trim(); // pas d'injection d'en-tête
  const motEntete = s => { s = uneLigne(s); return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`; };
  // reponse (facultatif) : { message_id, references } du mail auquel on répond → en-têtes In-Reply-To / References.
  const idMessage = s => (uneLigne(s).match(/<[^<>\s]+>/g) || []).join(' ');
  function mime(compte, { a, cc = '', objet = '', texte, fichiers = [], reponse = null }) {
    const t = lire(verifCompte(compte));
    const frontiere = `jacquard-${randomBytes(8).toString('hex')}`;
    const tete = [...(t?.adresse ? [`From: ${uneLigne(t.adresse)}`] : []), `To: ${uneLigne(a)}`, ...(uneLigne(cc) ? [`Cc: ${uneLigne(cc)}`] : []), `Subject: ${motEntete(objet)}`,
      ...(idMessage(reponse?.message_id) ? [`In-Reply-To: ${idMessage(reponse.message_id).split(' ')[0]}`, `References: ${idMessage(`${reponse.references || ''} ${reponse.message_id}`).split(' ').filter((x, i, l) => l.indexOf(x) === i).join(' ')}`] : []), 'MIME-Version: 1.0'];
    const corpsTexte = b64(String(texte ?? '')).replace(/(.{76})/g, '$1\r\n');
    if (!fichiers.length) return [...tete, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', corpsTexte].join('\r\n');
    const parts = [`--${frontiere}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', corpsTexte];
    let total = 0;
    for (const f of fichiers) {
      total += statSync(f).size; if (total > 20 * 1024 * 1024) throw new Error('pièces jointes trop lourdes (20 Mo au plus)');
      parts.push(`--${frontiere}`, `Content-Type: application/octet-stream; name="${motEntete(basename(f))}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${motEntete(basename(f))}"`, '', readFileSync(f).toString('base64').replace(/(.{76})/g, '$1\r\n'));
    }
    parts.push(`--${frontiere}--`);
    return [...tete, `Content-Type: multipart/mixed; boundary="${frontiere}"`, '', ...parts].join('\r\n');
  }
  // Brouillon : rien ne part (outil des agents, et bouton « Mettre en brouillon » de la carte).
  async function brouillon(compte, msg) {
    const r = await apiGmail(compte, 'drafts', { method: 'POST', body: { message: { raw: Buffer.from(mime(compte, msg), 'utf8').toString('base64url'), ...(msg.reponse?.fil ? { threadId: String(msg.reponse.fil) } : {}) } } });
    return { id: r.id, message: r.message?.id || null, compte, adresse: lire(compte)?.adresse || null };
  }
  // Envoi réel : appelé UNIQUEMENT par la route du clic « Envoyer » de l’utilisateur (server/index.mjs, /api/envois/:id).
  async function envoyer(compte, msg) {
    const r = await apiGmail(compte, 'messages/send', { method: 'POST', body: { raw: Buffer.from(mime(compte, msg), 'utf8').toString('base64url'), ...(msg.reponse?.fil ? { threadId: String(msg.reponse.fil) } : {}) } });
    return { id: r.id, de: lire(compte)?.adresse };
  }

  // ---------- Agenda ----------
  const momentEv = x => x?.dateTime || x?.date || null;
  async function evenements(compte, { debut, fin, requete = '', max = 20 } = {}) {
    const t0 = debut ? new Date(debut) : new Date();
    const t1 = fin ? new Date(fin) : new Date(t0.getTime() + 7 * 86400e3);
    if (isNaN(t0) || isNaN(t1)) throw new Error('dates : format ISO attendu (ex. 2026-12-01 ou 2026-12-01T09:00:00+01:00)');
    const q = new URLSearchParams({ timeMin: t0.toISOString(), timeMax: t1.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: String(Math.min(Math.max(Number(max) || 20, 1), 50)), ...(requete ? { q: String(requete) } : {}) });
    const l = await apiAgenda(compte, `calendars/primary/events?${q}`);
    return (l.items || []).map(e => ({ id: e.id, titre: e.summary || '(sans titre)', debut: momentEv(e.start), fin: momentEv(e.end), lieu: e.location || '', description: String(e.description || '').slice(0, 500), participants: (e.attendees || []).map(p => p.email), lien: e.htmlLink || null }));
  }
  // Événement normalisé (vérifié AVANT la carte, pour que l’utilisateur valide exactement ce qui sera créé).
  function normaliserEvenement(e = {}) {
    const titre = uneLigne(e.titre).slice(0, 200);
    if (!titre) throw new Error('titre de l’événement obligatoire');
    const jour = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
    const journee = jour(e.debut) && (!e.fin || jour(e.fin));
    if (!journee && (isNaN(new Date(e.debut)) || !e.debut)) throw new Error('debut : date ISO (2026-12-01 pour une journée entière, ou 2026-12-01T09:00:00+01:00)');
    let fin = e.fin;
    if (!fin) fin = journee ? new Date(new Date(`${e.debut}T00:00:00Z`).getTime() + 86400e3).toISOString().slice(0, 10) : new Date(new Date(e.debut).getTime() + 3600e3).toISOString();
    if (!journee && (isNaN(new Date(fin)) || new Date(fin) <= new Date(e.debut))) throw new Error('fin : après le début');
    return { titre, debut: String(e.debut), fin: String(fin), journee, lieu: uneLigne(e.lieu).slice(0, 300), description: String(e.description || '').slice(0, 4000), fuseau: uneLigne(e.fuseau || 'Europe/Paris').slice(0, 60) };
  }
  // Création : appelée UNIQUEMENT par l'exécuteur de la carte validée par l’utilisateur. Sans invités : aucune invitation ne part.
  async function creerEvenement(compte, e) {
    const n = normaliserEvenement(e);
    const quand = v => n.journee ? { date: v } : { dateTime: new Date(v).toISOString(), timeZone: n.fuseau };
    const r = await apiAgenda(compte, 'calendars/primary/events?sendUpdates=none', { method: 'POST', body: { summary: n.titre, ...(n.lieu ? { location: n.lieu } : {}), ...(n.description ? { description: n.description } : {}), start: quand(n.debut), end: quand(n.fin) } });
    return { id: r.id, lien: r.htmlLink || null };
  }

  return { ...apis, comptes, liste, parDefaut: () => comptes()[0] || null, ajouterCompte, renommerCompte, retirerCompte, exiger, etat, enregistrerClient, urlConnexion, terminerConnexion, deconnecter, chercher, lire: lire1, piecesJointes, piece, brouillon, envoyer, evenements, normaliserEvenement, creerEvenement,
    existe: c => !!lire(c)?.refresh_token, aAgenda: c => { const t = lire(c); return !!t?.refresh_token && aAgenda(t); }, typeClient: () => client()?.type || null };
}
