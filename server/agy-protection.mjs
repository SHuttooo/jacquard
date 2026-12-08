// Protection du compte Google d'Antigravity (agy) (#82, 30/11, l’utilisateur : risque de suspension du compte).
// Un seul compte Google derrière tous les appels agy de Jacquard : un rythme trop soutenu, des rafales parallèles ou des
// relances après un refus « abus » peuvent le faire suspendre. Ce module, partagé par tous les appels agy du serveur
// (providers/agy-cli.mjs : conversations, résumés, vérifications… ; images.mjs : images), tient :
//   - un rythme maximal : par minute (au-delà, l'appel ATTEND son tour, au plus attente_max_s) et par heure (au-delà,
//     refus clair, rien ne part) ;
//   - un nombre maximal d'appels en même temps (paralleles) : les suivants attendent leur tour ;
//   - la détection des erreurs d'abus ou de compte (429, « too many requests », « suspended », « abuse », « verify your
//     account »…) : agy est mis EN PAUSE (plus aucun appel, même choisi à la main) et l’utilisateur est prévenu par un geste
//     dans « En attente de toi » (vérifier le compte) ; la pause se lève à l'échéance, ou dès que l’utilisateur coche le geste.
// Réglages : config/local.yaml, fournisseurs → antigravity → protection (valeurs par défaut prudentes ci-dessous).
// La pause survit au redémarrage (fichier data/agy-protection.json, branché par server/index.mjs).
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const PROTECTION_DEFAUT = Object.freeze({
  actif: true,
  par_minute: 4,          // appels agy lancés par minute glissante (au-delà : attente)
  par_heure: 40,          // appels agy lancés par heure glissante (au-delà : refus)
  paralleles: 2,          // appels agy en même temps (au-delà : attente)
  attente_max_s: 120,     // attente maximale d'un appel pour un créneau (minute ou parallèles), puis refus clair
  pause_limite_min: 30,   // pause après un 429 / « too many requests »
  pause_compte_h: 24,     // pause après « suspended », « abuse », « verify your account »… (levée plus tôt si l’utilisateur coche le geste)
});

const BORNES = { par_minute: [1, 60], par_heure: [1, 2000], paralleles: [1, 8], attente_max_s: [0, 900], pause_limite_min: [1, 24 * 60], pause_compte_h: [1, 24 * 14] };

/** Réglages effectifs : défauts prudents, valeurs de local.yaml bornées (une faute de frappe ne lève jamais la protection). */
export function reglagesProtection(r = {}) {
  const o = { ...PROTECTION_DEFAUT };
  if (r && typeof r === 'object') {
    if (r.actif === false) o.actif = false;
    for (const [k, [mi, ma]] of Object.entries(BORNES)) {
      const v = Number(r[k]);
      if (r[k] != null && Number.isFinite(v)) o[k] = Math.min(ma, Math.max(mi, v));
    }
  }
  return o;
}

// Erreurs de COMPTE (risque de suspension) : jamais un simple quota épuisé.
const RE_COMPTE = /suspend|\babus(e|ive|if)\b|\bbanned\b|account (has been |is |was )?(disabled|locked|restricted|terminated|blocked)|compte (a été |est )?(suspendu|bloqué|désactivé|restreint)|unusual (activity|traffic)|activité inhabituelle|\b(verify|vérifie[rz]?)\b.{0,40}\b(account|identity|compte|identité|it'?s you|que c'est (bien )?vous)|verification required|vérification requise|violat(ion|es|ed|ing)? (of )?(the )?(terms|policy|policies)|terms of service violation/i;
// Trop de requêtes (429) : signe d'un rythme jugé trop soutenu par Google.
const RE_LIMITE = /\b429\b|too many requests|rate[ _-]?limit(ed|_exceeded| exceeded)?|trop de (requêtes|demandes)/i;

/**
 * Nature d'une erreur d'appel agy : 'compte' (abus, suspension, vérification), 'limite' (429), ou null (autre).
 * Seuls les messages d'ERREUR passent ici (jamais le texte des réponses du modèle).
 */
export function natureErreurAgy(message) {
  const m = String(message || '');
  if (!m) return null;
  if (RE_COMPTE.test(m)) return 'compte';
  if (RE_LIMITE.test(m)) return 'limite';
  return null;
}

const hhmm = ms => new Date(ms).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * @param {object} o
 * @param {() => number} [o.now] horloge (tests)
 * @param {(ms:number, signal?:AbortSignal) => Promise<void>} [o.dormir] attente (tests)
 * @param {string|null} [o.fichier] pause gardée sur disque
 * @param {(a:{nature:string, titre:string, detail:string, jusqua:number}) => (number|string|null)} [o.alerter] dépose le geste
 *   dans « En attente de toi » et rend son identifiant
 * @param {(id) => boolean} [o.demandeFermee] le geste a été coché ou écarté par l’utilisateur → la pause se lève
 * @param {(texte:string, niveau?:string) => void} [o.journal] ligne d'Activité
 */
export function createProtectionAgy({ now = Date.now, dormir = null, fichier = null, alerter = null, demandeFermee = null, journal = null } = {}) {
  const lances = []; // horodatages des appels lancés (dernière heure)
  let actifs = 0;
  let pause = null;  // { jusqua, nature, raison, alerte }
  const file = [];   // résolveurs en attente d'un changement (fin d'un appel)
  const dodo = dormir || ((ms, signal) => new Promise((ok, ko) => {
    const t = setTimeout(() => { signal?.removeEventListener?.('abort', fin); ok(); }, ms);
    const fin = () => { clearTimeout(t); ko(new Error('appel annulé')); };
    if (signal?.aborted) return fin();
    signal?.addEventListener?.('abort', fin, { once: true });
  }));

  if (fichier) { try { const p = JSON.parse(readFileSync(fichier, 'utf8')); if (p && p.jusqua > now()) pause = p; } catch {} }
  const sauver = () => {
    if (!fichier) return;
    try { mkdirSync(dirname(fichier), { recursive: true }); const tmp = `${fichier}.tmp`; writeFileSync(tmp, JSON.stringify(pause || {})); renameSync(tmp, fichier); } catch {}
  };

  /** Pause en cours (ou null) ; levée à l'échéance ou quand l’utilisateur a coché le geste. */
  function enPause() {
    if (!pause) return null;
    if (pause.jusqua <= now()) { pause = null; sauver(); journal?.('Antigravity : fin de la pause de protection (échéance)', 'info'); return null; }
    if (pause.alerte != null && demandeFermee) {
      let ferme = false; try { ferme = !!demandeFermee(pause.alerte); } catch {}
      if (ferme) { pause = null; sauver(); journal?.('Antigravity : pause de protection levée (geste coché par l’utilisateur)', 'info'); return null; }
    }
    return pause;
  }
  const texteRefusPause = p => `Antigravity en pause de protection du compte Google jusqu'à ${hhmm(p.jusqua)} (${p.raison}) : rien n'est envoyé. ${p.alerte != null ? `Voir « En attente de toi » (Q${p.alerte}).` : ''}`.trim();

  const purger = () => { const lim = now() - 3600e3; while (lances.length && lances[0] <= lim) lances.shift(); };
  const reveiller = () => { for (const r of file.splice(0)) r(); };

  /**
   * Réserve un créneau d'appel agy. Rend une fonction liberer() à appeler à la fin de l'appel (succès ou échec).
   * Lève une erreur claire (rien n'est lancé) : pause, rythme horaire atteint, attente trop longue.
   */
  // attente_max_s : attente propre à cet appel (fils de fond d'Évolution, 03/12 : mieux vaut attendre son tour que basculer
  // sur un autre moteur plus cher) ; bornée comme le réglage, jamais une levée des autres limites.
  async function acquerir({ reglages: r = {}, signal = null, quoi = 'appel', attente_max_s = null } = {}) {
    const R = reglagesProtection(r);
    const a = Number(attente_max_s);
    if (attente_max_s != null && Number.isFinite(a)) R.attente_max_s = Math.min(BORNES.attente_max_s[1], Math.max(R.attente_max_s, a));
    const debut = now();
    for (;;) {
      if (signal?.aborted) throw new Error('appel annulé');
      const p = enPause();
      if (p) throw new Error(texteRefusPause(p));
      if (!R.actif) break;
      purger();
      if (lances.length >= R.par_heure) {
        const libre = lances[lances.length - R.par_heure] + 3600e3;
        journal?.(`Antigravity : rythme maximal atteint (${R.par_heure} appels en 1 h) — ${quoi} refusé`, 'alerte');
        throw new Error(`Antigravity : rythme maximal atteint (${R.par_heure} appels en une heure, protection du compte Google) : rien n'est envoyé ; nouvel essai possible vers ${hhmm(libre)}. Ce n'est pas une question pour l’utilisateur (fiche 256bc455d18a) : programme un réveil vers ${hhmm(libre)} et reprends seul, ou continue sans Antigravity d'ici là.`);
      }
      const derniereMinute = lances.filter(t => t > now() - 60e3);
      const attenteMinute = derniereMinute.length >= R.par_minute ? derniereMinute[derniereMinute.length - R.par_minute] + 60e3 - now() : 0;
      if (attenteMinute <= 0 && actifs < R.paralleles) break;
      const deja = now() - debut;
      if (deja >= R.attente_max_s * 1000) {
        throw new Error(`Antigravity : ${actifs >= R.paralleles ? `déjà ${actifs} appels en cours (au plus ${R.paralleles} en même temps)` : `au plus ${R.par_minute} appels par minute`} — attente de plus de ${R.attente_max_s} s, ${quoi} non envoyé (protection du compte Google).`);
      }
      // Attente : fin d'un appel en cours (réveil), ou libération d'un créneau de la minute ; jamais plus que le reste permis.
      const reste = R.attente_max_s * 1000 - deja;
      const ms = Math.max(50, Math.min(reste, attenteMinute > 0 ? attenteMinute : 1000));
      const annule = signal ? new Promise((_, ko) => { if (signal.aborted) ko(new Error('appel annulé')); else signal.addEventListener?.('abort', () => ko(new Error('appel annulé')), { once: true }); }) : null;
      annule?.catch(() => {}); // (rejet observé par la course ; jamais « non géré » s'il arrive après)
      await Promise.race([dodo(ms, signal), new Promise(ok => file.push(ok)), ...(annule ? [annule] : [])]);
    }
    lances.push(now()); actifs++;
    let libre = false;
    return () => { if (libre) return; libre = true; actifs = Math.max(0, actifs - 1); reveiller(); };
  }

  /**
   * Erreur d'un appel agy : abus / compte → pause longue + geste ; 429 → pause courte + geste. Rend la nature (ou null).
   */
  function noterErreur(message, { reglages: r = {} } = {}) {
    const nature = natureErreurAgy(message);
    if (!nature) return null;
    const R = reglagesProtection(r);
    const duree = nature === 'compte' ? R.pause_compte_h * 3600e3 : R.pause_limite_min * 60e3;
    const jusqua = Math.max(now() + duree, pause?.jusqua || 0);
    const extrait = String(message).replace(/\s+/g, ' ').trim().slice(0, 300);
    const raison = nature === 'compte' ? 'Google signale un problème de compte (abus, suspension ou vérification)' : 'Google refuse : trop de requêtes (429)';
    const deja = pause && pause.jusqua > now();
    pause = { jusqua, nature: deja && pause.nature === 'compte' ? 'compte' : nature, raison: deja && pause.nature === 'compte' ? pause.raison : raison, alerte: pause?.alerte ?? null, depuis: deja ? pause.depuis : now(), message: extrait };
    journal?.(`Antigravity mis en pause jusqu'à ${hhmm(jusqua)} : ${raison} — « ${extrait.slice(0, 160)} »`, 'alerte');
    if (alerter && pause.alerte == null) {
      const titre = pause.nature === 'compte'
        ? 'Vérifier le compte Google d\'Antigravity : Google signale un abus, une suspension ou une vérification'
        : 'Vérifier le compte Google d\'Antigravity : trop de requêtes (429), agy en pause';
      const detail = `Jacquard a mis Antigravity (agy) en pause jusqu'à ${hhmm(jusqua)} pour protéger ton compte Google : plus aucun appel agy, même choisi à la main ; Claude prend le relais en Auto.\n\nMessage reçu : « ${extrait} »\n\nÀ faire : ouvre ton compte Google (ou l'appli Antigravity) et regarde s'il demande une vérification ou signale une restriction. Quand c'est bon, coche « Fait » : la pause se lève tout de suite. Rythme réglable dans config/local.yaml (fournisseurs → antigravity → protection : par_minute, par_heure, paralleles).`;
      try { const id = alerter({ nature: pause.nature, titre, detail, jusqua }); if (id != null) pause.alerte = id; } catch {}
    }
    sauver();
    return nature;
  }

  function lever(raison = 'levée à la main') { if (!pause) return false; pause = null; sauver(); journal?.(`Antigravity : pause de protection levée (${raison})`, 'info'); return true; }

  /** Saturation immédiate (sans lancer d'appel) : 'horaire' (refus immédiat jusqu'à jusqua) ou 'paralleles' (tous les créneaux pris), ou null. */
  function sature(r = {}) {
    const R = reglagesProtection(r);
    if (!R.actif || enPause()) return null;
    purger();
    if (lances.length >= R.par_heure) {
      const jusqua = lances[lances.length - R.par_heure] + 3600e3;
      return { raison: 'horaire', jusqua, en_cours: actifs, paralleles: R.paralleles, derniere_heure: lances.length, par_heure: R.par_heure };
    }
    if (actifs >= R.paralleles) {
      return { raison: 'paralleles', jusqua: null, en_cours: actifs, paralleles: R.paralleles, derniere_heure: lances.length, par_heure: R.par_heure };
    }
    return null;
  }

  function etat(r = {}) {
    purger();
    const R = reglagesProtection(r);
    const p = enPause();
    return { actif: R.actif, reglages: R, en_cours: actifs, derniere_minute: lances.filter(t => t > now() - 60e3).length, derniere_heure: lances.length,
      pause: p ? { jusqua: new Date(p.jusqua).toISOString(), nature: p.nature, raison: p.raison, alerte: p.alerte, libelle: texteRefusPause(p) } : null };
  }

  return { acquerir, noterErreur, enPause, lever, etat, sature, texteRefusPause };
}

// ---------- Instance partagée du serveur (un seul compte Google) ----------
let partagee = createProtectionAgy();
/** Instance partagée par tous les appels agy du processus. */
export const protectionAgy = () => partagee;
/** Branché au démarrage par server/index.mjs (fichier de pause, geste « En attente de toi », Activité). */
export function brancherProtectionAgy(o = {}) { partagee = createProtectionAgy(o); return partagee; }
