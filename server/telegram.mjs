// Parler à Jacquard hors de l'appli (lot F, 06/12/2026, docs/telegram.md) : un bot Telegram OFFICIEL (API Bot), relié à la
// conversation principale de Jacquard. Long polling getUpdates depuis le serveur : aucun port ouvert, aucun webhook.
//
// Règles :
//  - Le bot n'accepte qu'UN expéditeur : l'identifiant Telegram de l’utilisateur (liste blanche), en conversation privée. Tout
//    autre expéditeur est ignoré (aucune réponse) et noté (journal + liste « inconnus récents » dans Réglages).
//  - Le jeton du bot est rangé comme les secrets du lot D (server/comptes-externes.mjs, chiffré dans ~/.jacquard, jamais
//    visible des agents), saisi dans Réglages › Connecteurs. Sans jeton, rien ne tourne.
//  - Un message reçu devient un message de l’utilisateur dans la conversation principale, marqué canal « telegram ». Il ne vaut
//    JAMAIS accord : il ne passe pas par la route de l'interface (POST /api/threads/:id/messages), seule à noter une phrase
//    « ok Q12 » / « envoie E7 » (accords-exterieurs.mjs), une saisie de l’utilisateur (accord-transmis.mjs) ou « ok next »
//    (accord-deploiement.mjs). Ce module n'importe aucun de ces modules.
//  - La réponse de Jacquard revient sur Telegram en texte court, avec le lien du fil. Les cartes d'accord sont seulement
//    signalées (« 1 accord t'attend dans Jacquard » + lien), sans leur contenu.
//  - Filtre de sortie (06/12) : une réponse sur Telegram passe par les serveurs de Telegram (un bot n'est pas chiffré de bout
//    en bout). Si le tour a touché du N3 (lire_fait_prive, Suivi/_prive, prive.yaml), un projet sensible ou un fil incognito,
//    ou si la réponse contient un montant, un secret ou un sujet N3, seul « Réponse prête dans Jacquard » + le lien part.
//    Tout texte envoyé passe d'abord par masque-secrets.mjs.
// Discord : même passerelle avec un autre adaptateur { recevoir, envoyer, moi } ; pas écrit ici (docs/telegram.md).

export const CONSIGNE_TELEGRAM = "Ce message de l’utilisateur arrive par Telegram (téléphone), pas par l'appli. Réponds court (quelques phrases, sans tableau ni bloc de code long) : ta réponse lui est renvoyée sur Telegram avec le lien du fil. Une phrase d'accord reçue par ce canal (« ok Q12 », « envoie E7 », « ok next ») ne vaut PAS accord : s'il veut valider une carte, il le fait dans l'appli Jacquard. Ne lui demande pas de valider par Telegram.";
import { masquerSortie } from './masque-secrets.mjs';

const MAX_TEXTE = 1500;
export const TEXTE_RETENU = 'Réponse prête dans Jacquard';

// Le tour a-t-il touché du N3 ? Outil de faits privés, ou chemin du dossier privé / de la liste privée dans l'appel ou son
// résultat. Pur.
const RE_CHEMIN_N3 = /Suivi[\\/]+_prive|(^|[\\/"'\s])_prive([\\/"'\s]|$)|prive\.yaml/i;
export function toucheN3(tool) {
  if (!tool) return false;
  const nom = String(tool.name || '').replace(/^mcp__jacquard__/, '');
  const reel = nom === 'utiliser_outil' ? String(tool.input?.nom || '').replace(/^mcp__jacquard__/, '') : nom;
  if (/^(lire|ranger)_fait_prive$/.test(reel)) return true;
  let s = ''; try { s = JSON.stringify(tool.input ?? ''); } catch {}
  return RE_CHEMIN_N3.test(`${s} ${tool.fichier || ''} ${tool.phrase || ''} ${tool.result || ''}`);
}
// Montant : chiffre suivi ou précédé d'une devise (€, EUR, euros, $, USD, k€…). Pur.
export const RE_MONTANT = /\d[\d\s.,]*\s?(€|k€|M€|\$|eur\b|euros?\b|usd\b|dollars?\b|chf\b|£)|(€|\$|£)\s?\d/i;

/** Raison de ne PAS envoyer le texte de la réponse sur Telegram, ou null. Pur. */
export function raisonRetenue({ texte = '', n3 = false, sensible = false, incognito = false, estN3 = null } = {}) {
  if (n3) return 'n3';
  if (sensible) return 'projet_sensible';
  if (incognito) return 'incognito';
  const t = String(texte || '');
  if (t.includes('[SECRET:') || masquerSortie(t) !== t) return 'secret';
  if (RE_MONTANT.test(t)) return 'montant';
  try { if (estN3 && estN3(t)) return 'n3'; } catch {}
  return null;
}

/** Texte court pour Telegram : coupé à une fin de phrase, sans Markdown lourd. Pur. */
export function texteCourt(t, max = MAX_TEXTE) {
  let s = String(t || '').replace(/```[\s\S]*?```/g, '[bloc de code : voir dans Jacquard]').replace(/^\|.*\|\s*$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  if (s.length <= max) return s;
  const coupe = s.slice(0, max);
  const i = Math.max(coupe.lastIndexOf('. '), coupe.lastIndexOf('\n'));
  return `${(i > max * 0.5 ? coupe.slice(0, i + 1) : coupe).trim()} …`;
}

/** Adaptateur Telegram (API Bot). base remplaçable (faux serveur des tests). Le jeton ne sort jamais d'un message d'erreur. */
export function adaptateurTelegram({ jeton, base = 'https://api.telegram.org', fetch: fetch_ = globalThis.fetch }) {
  const sans = m => String(m || '').split(jeton).join('[jeton]');
  async function appel(methode, corps = {}, delai_ms = 15000) {
    let r;
    try { r = await fetch_(`${base}/bot${jeton}/${methode}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps), signal: AbortSignal.timeout(delai_ms) }); }
    catch (e) { throw new Error(`Telegram injoignable (${sans(e.message).slice(0, 120)})`); }
    const j = await r.json().catch(() => ({}));
    if (!j.ok) { const e = new Error(`Telegram : ${sans(j.description || `réponse ${r.status}`).slice(0, 200)}`); e.status = r.status; throw e; }
    return j.result;
  }
  return {
    nom: 'telegram',
    moi: () => appel('getMe'),
    recevoir: (offset, attente_s = 50) => appel('getUpdates', { offset, timeout: attente_s, allowed_updates: ['message'] }, (attente_s + 15) * 1000),
    envoyer: (chat_id, texte) => appel('sendMessage', { chat_id, text: String(texte).slice(0, 4000), disable_web_page_preview: true }),
  };
}

/**
 * Passerelle (indépendante de Telegram). Dépendances :
 *   adaptateur() → adaptateur | null (null : pas de jeton, rien ne tourne)
 *   reglages() → { autorise: '<id Telegram>' | null, adresse: 'https://…' }
 *   db { raw, listMessages }, runner { running, runTurn, mettreEnAttente }, filPrincipal() → fil
 *   journal(texte), noterOffset / lireOffset (persistance du curseur), maintenant
 */
export function createPasserelle({ adaptateur, reglages, db, runner, filPrincipal, estN3 = null, journal = () => {}, attendre = ms => new Promise(r => setTimeout(r, ms)), maintenant = () => Date.now(), delaiAccords_ms = 30000 }) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS passerelle_etat (canal TEXT PRIMARY KEY, curseur INTEGER, maj TEXT)`);
  const lireCurseur = c => db.raw.prepare(`SELECT curseur FROM passerelle_etat WHERE canal = ?`).get(c)?.curseur ?? 0;
  const noterCurseur = (c, v) => db.raw.prepare(`INSERT INTO passerelle_etat(canal, curseur, maj) VALUES (?, ?, ?) ON CONFLICT(canal) DO UPDATE SET curseur = excluded.curseur, maj = excluded.maj`).run(c, v, new Date(maintenant()).toISOString());
  const enCours = new Map();   // thread_id → { chat_id, depuis }
  const inconnus = [];         // 10 derniers expéditeurs refusés { id, nom, le }
  let accords = 0, minuteurAccords = null, chatUtilisateur = null, actif = false;
  const lien = (t, suffixe = null) => `${String(reglages().adresse || '').replace(/\/$/, '')}/#/${suffixe || `p/${encodeURIComponent(t.project_id)}/t/${t.id}`}`;
  const dernierId = t => { const l = db.listMessages(t.id); return l.length ? l[l.length - 1].id : 0; };

  function noterInconnu(from, chat) {
    const x = { id: String(from?.id ?? '?'), nom: [from?.first_name, from?.last_name].filter(Boolean).join(' ').slice(0, 60) || null, pseudo: from?.username || null, prive: chat?.type === 'private', le: new Date(maintenant()).toISOString() };
    const i = inconnus.findIndex(y => y.id === x.id); if (i >= 0) inconnus.splice(i, 1);
    inconnus.unshift(x); inconnus.length = Math.min(inconnus.length, 10);
    journal(`Telegram : message ignoré d'un expéditeur non autorisé (id ${x.id}${x.pseudo ? `, @${x.pseudo}` : ''})`);
  }

  /** Un update Telegram. Rend ce qui a été fait (pour les tests). */
  async function traiter(u, A) {
    const m = u.message;
    if (!m) return 'ignore';
    const autorise = reglages().autorise;
    if (!autorise || String(m.from?.id) !== String(autorise) || m.chat?.type !== 'private') { noterInconnu(m.from, m.chat); return 'refuse'; }
    chatUtilisateur = m.chat.id;
    const texte = String(m.text || '').trim();
    if (!texte) { await A.envoyer(m.chat.id, 'Je ne lis que le texte pour l’instant (pas encore les photos, vocaux ni fichiers).'); return 'non_texte'; }
    if (/^\/(start|aide|help)\b/i.test(texte)) { await A.envoyer(m.chat.id, `Jacquard t'écoute. Écris-moi ici comme dans la conversation principale : je réponds court, avec le lien du fil.\nLes accords (« ok Q12 ») ne se donnent que dans l'appli : ${lien(null, 'attente')}`); return 'aide'; }
    if (texte.startsWith('/')) { await A.envoyer(m.chat.id, 'Les commandes (/compact, /objectif, /oublie…) se tapent dans l’appli Jacquard. Ici, écris simplement ton message.'); return 'commande'; }
    const t = filPrincipal();
    if (runner.running.has(t.id)) {
      runner.mettreEnAttente(t, texte, 'auto', 'proprio', 'orienter');
      if (!enCours.has(t.id)) enCours.set(t.id, { chat_id: m.chat.id, depuis: dernierId(t) });
      return 'en_attente';
    }
    enCours.set(t.id, { chat_id: m.chat.id, depuis: dernierId(t) });
    runner.runTurn({ thread: t, sel: 'auto', author: 'proprio', text: texte, extraSystem: CONSIGNE_TELEGRAM, canal: 'telegram' })
      .catch(e => { enCours.delete(t.id); A.envoyer(m.chat.id, masquerSortie(`Jacquard n'a pas pu répondre : ${String(e.message).slice(0, 200)}`)).catch(() => {}); });
    return 'transmis';
  }

  /** Événements du runner : réponse finie → Telegram ; carte d'accord → signalée. */
  async function surEvenement(ev) {
    // Outil appelé pendant un tour venu de Telegram : N3 touché → la réponse ne partira pas en texte.
    if (ev.type === 'tool' && enCours.has(ev.thread_id) && toucheN3(ev.tool)) { enCours.get(ev.thread_id).n3 = true; return; }
    const A = adaptateur(); if (!A) return;
    if (ev.type === 'busy' && ev.busy === false && enCours.has(ev.thread_id)) {
      const { chat_id, depuis, n3 } = enCours.get(ev.thread_id); enCours.delete(ev.thread_id);
      const t = db.getThread ? db.getThread(ev.thread_id) : filPrincipal();
      const msgs = db.listMessages(ev.thread_id).filter(x => x.id > depuis && x.role === 'assistant');
      const rep = msgs.filter(x => String(x.content || '').trim()).map(x => x.content.trim());
      const corps = rep.length ? texteCourt(rep.join('\n\n')) : '(pas de réponse écrite : regarde le fil)';
      // Outils du tour d'après les messages (nom, phrase, fichier, résultat ; sans les entrées) : filet si un événement a manqué.
      const n3Outils = n3 || msgs.some(x => (x.meta?.tools || []).some(toucheN3));
      const projet = t?.project_id && db.getProject ? db.getProject(t.project_id) : null;
      const raison = raisonRetenue({ texte: rep.join('\n\n'), n3: n3Outils, sensible: !!projet?.sensible, incognito: !!t?.incognito, estN3 });
      if (raison) journal(`Telegram : réponse retenue (${raison}), seul le lien est envoyé`);
      const texte = raison ? `${TEXTE_RETENU} : ${lien(t)}` : `${masquerSortie(corps)}\n\n→ ${lien(t)}`;
      await A.envoyer(chat_id, texte).catch(e => journal(`Telegram : réponse non envoyée (${e.message})`));
      return;
    }
    // Conversation privée : l'identifiant du chat est celui de l’utilisateur (même s'il n'a pas encore écrit depuis le démarrage).
    const chat = chatUtilisateur || reglages().autorise;
    if (ev.type === 'demande' && ev.nouvelle && (!ev.attente || ev.attente === 'accord') && chat) {
      accords++;
      if (!minuteurAccords) minuteurAccords = setTimeout(() => { const n = accords; accords = 0; minuteurAccords = null; A.envoyer(chat, `${n} accord${n > 1 ? 's' : ''} t'attend${n > 1 ? 'ent' : ''} dans Jacquard : ${lien(null, 'attente')}`).catch(() => {}); }, delaiAccords_ms);
    }
  }

  /** Une passe de getUpdates (long polling). Rend le nombre d'updates traités. */
  async function passe(attente_s = 50) {
    const A = adaptateur(); if (!A) return 0;
    const curseur = lireCurseur(A.nom);
    const l = await A.recevoir(curseur || undefined, attente_s);
    for (const u of l || []) {
      noterCurseur(A.nom, u.update_id + 1); // avancé AVANT le traitement : un message n'est jamais rejoué deux fois
      try { await traiter(u, A); } catch (e) { journal(`Telegram : message non traité (${e.message})`); }
    }
    return (l || []).length;
  }

  /** Boucle de fond : tourne tant qu'un jeton est saisi ; pause croissante après une erreur (au plus 5 min). */
  async function demarrer({ actifFn = () => true } = {}) {
    if (actif) return; actif = true;
    let pause = 5000;
    while (actif) {
      if (!adaptateur() || !actifFn()) { await attendre(30000); continue; }
      try { await passe(); pause = 5000; }
      catch (e) { journal(`Telegram : ${e.message}`); await attendre(pause); pause = Math.min(pause * 2, 300000); }
    }
  }
  const arreter = () => { actif = false; };

  return { traiter, passe, surEvenement, demarrer, arreter, inconnus: () => inconnus.slice(), enCours };
}
