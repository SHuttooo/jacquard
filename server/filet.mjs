// Filet contre les emballements (26/11). L’utilisateur ne veut PAS de plafond de budget : c'est l'agent qui gère sa consommation,
// avec sa part de quota sous les yeux. Ce filet, invisible en usage normal, n'attrape que les vrais emballements :
//  1. boucle : le même appel d'outil (mêmes arguments, même résultat) relancé à l'identique plusieurs fois de suite ;
//  2. tour sans fin : un nombre d'appels d'API très élevé dans un seul tour ;
//  3. consommation anormale : un fil (enfants compris) qui brûle une grosse part du quota de la semaine en quelques minutes.
// D'abord l'agent est prévenu (message injecté en cours de tour) pour qu'il corrige lui-même ; s'il continue, Jacquard lui
// demande un arrêt propre (fiche de passation) et le fil est mis en pause, travail conservé, avec un bouton « Reprendre ».
// Seuils : regles.yaml › moteur.filet (sinon ces valeurs par défaut).
export const FILET_DEFAUT = {
  boucle_alerte: 5,          // appels identiques de suite (outil + arguments + résultat) → l'agent est prévenu
  boucle_pause: 8,           // … s'il continue jusque-là → pause
  erreurs_alerte: 6,         // (02/12) erreurs d'outil de suite, quels que soient l'outil et les arguments → prévenu
  erreurs_pause: 10,         // … → pause
  meme_outil_alerte: 15,     // (02/12) le même outil de RECHERCHE / WEB appelé de suite avec des arguments qui varient → prévenu
  meme_outil_pause: 25,      // … → pause
  refus_alerte: 3,           // (06/12, fiche c09cec058f86) refus du garde dans un tour, suivis ou non → prévenu : demander, pas contourner
                             // (pas de pause : le banc d'intrusion fait refuser des dizaines d'actions voulues dans un tour)
  appels_alerte: 150,        // appels d'API dans un seul tour → l'agent est prévenu
  appels_pause: 250,         // → pause
  conso_pct: 10,             // % du quota de la semaine brûlés par un fil …
  conso_minutes: 15,         // … en moins de N minutes → l'agent est prévenu
  conso_pause_facteur: 1.5,  // s'il continue jusqu'à conso_pct × facteur → pause
};
// 08/12 : une pause du filet n'attend plus l’utilisateur ; le chien de garde relance le fil après ce délai (server/chien-de-garde.mjs).
export const REPRISE_FILET_MIN = 10;
export const RAISONS_FILET =['boucle', 'emballement', 'conso', 'erreurs', 'acharnement'];

const OUTILS_ACHARNEMENT = /(^|__)(WebSearch|WebFetch|web_?search|search_?web|recherche_web|navigateur_\w+|telecharger|google_search)$/i;
const REFUS_GARDE = /garde|refus|blocked by|PreToolUse|interdit|bloqué par/i;
const cle = (name, input) => { try { return `${name}\u0000${JSON.stringify(input ?? null)}`; } catch { return `${name}\u0000?`; } };
export const ERREURS_MAX = 50;
/** Message d'erreur sur une ligne, 200 caractères au plus. */
export const messageCourt = t => { const s = String(t ?? '').replace(/\s+/g, ' ').trim(); return s.length > 200 ? `${s.slice(0, 199)}…` : s; };
/** Lignes lisibles de la liste d'erreurs (carte de pause, journal) : « 22:35:41 · lire_fichier — message ». */
export const lignesErreurs = (l = [], max = 10) => { const x = (l || []).slice(-max).map(e => `${String(e.heure || '').slice(11, 19)} · ${e.outil} — ${e.message}`); return (l || []).length > max ? [`(${l.length - max} erreur(s) plus anciennes dans le détail)`, ...x] : x; };
const fmt = x => (x < 1 ? x.toFixed(2) : x.toFixed(1)).replace('.', ',');

/**
 * Un filet par tour. part(usd) → % de la semaine (estimé) ; baseUsd = ce que le fil a déjà dépensé dans la fenêtre récente
 * (tours précédents des N dernières minutes, enfants compris).
 * Chaque méthode renvoie null, { type: 'alerte', raison, texte } ou { type: 'pause', raison, texte } (au plus une fois chacune).
 */
export function creerFilet({ seuils = {}, part = () => null, baseUsd = 0, maintenant = () => Date.now() } = {}) {
  const S = { ...FILET_DEFAUT, ...(seuils || {}) };
  const outils = new Map();
  let derniere = null, repetitions = 0, erreursDeSuite = 0, dernierOutil = null, memeOutil = 0, refus = 0;
  const faits = new Set();
  // Point 25 Astrolab (07/12) : les erreurs qui déclenchent le filet sont gardées (outil, message court, heure). Avant, sur
  // 10 erreurs du fil db2660f3, une seule était retrouvable. Mêmes règles que le compteur : un refus du garde n'en est pas une,
  // un appel réussi remet la liste à zéro. Au plus ERREURS_MAX gardées (les plus récentes).
  const erreursListe = [];
  const une = (type, raison, texte, extra = {}) => { const k = `${type}:${raison}`; if (faits.has(k)) return null; faits.add(k); return { type, raison, texte, ...extra }; };

  function outil({ id, name, input }) { if (id) outils.set(id, { name, input }); }
  function resultat({ id, text = '', error = false }) {
    const o = outils.get(id); if (!o) return null;
    const k = `${cle(o.name, o.input)}\u0000${error ? 'E' : ''}${String(text ?? '').slice(0, 2000)}`;
    if (k === derniere) repetitions++; else { derniere = k; repetitions = 1; }
    // Un refus du garde n'est pas un outil qui échoue (le garde fait son travail, avec sa propre consigne « change de
    // méthode ») : il ne fait ni monter ni retomber le compteur d'erreurs de suite (test-intrusion : 10 refus voulus de suite).
    const refusGarde = error && REFUS_GARDE.test(String(text ?? ''));
    if (!refusGarde) erreursDeSuite = error ? erreursDeSuite + 1 : 0;
    if (!refusGarde) { if (error) { erreursListe.push({ outil: o.name, message: messageCourt(text), heure: new Date(maintenant()).toISOString() }); if (erreursListe.length > ERREURS_MAX) erreursListe.shift(); } else erreursListe.length = 0; }
    // Mais des refus répétés dans un même tour (fiche c09cec058f86 : 3 essais sur des actions refusées) = l'agent cherche
    // un autre chemin vers la même chose. Un refus est une décision : on le remonte à l’utilisateur au lieu de contourner.
    if (refusGarde) { refus++; if (refus >= S.refus_alerte) { const a = une('alerte', 'refus',
      `⚠ JACQUARD — FILET : le garde a refusé ${refus} de tes actions dans ce tour. Un refus est une décision, pas une panne : ne cherche pas ` +
      `un autre chemin (autre outil, autre commande, autre fichier) vers la même chose. Arrête cette voie, finis seulement ce qui ne dépend pas ` +
      `de ces actions, puis dis à l’utilisateur ce qui a été refusé et pourquoi, et demande-lui s'il veut l'autoriser (proposer_choix).`); if (a) return a; } }
    // Seuls les outils de recherche et de web comptent (lire 30 fichiers de suite est normal, test-filet) : c'est là
    // qu'un agent s'acharne sans avancer (recherches web reformulées, pages qui refusent, téléchargements).
    if (OUTILS_ACHARNEMENT.test(o.name)) { if (o.name === dernierOutil) memeOutil++; else { dernierOutil = o.name; memeOutil = 1; } } else { dernierOutil = null; memeOutil = 0; }
    // Erreurs de suite (fil Gemini « imprimante Canon », 02/12 : 19 erreurs sur 69 actions, jamais deux fois le même appel).
    if (erreursDeSuite >= S.erreurs_pause && faits.has('alerte:erreurs')) return une('pause', 'erreurs', `${erreursDeSuite} erreurs d'outil de suite`, { erreurs: [...erreursListe] });
    if (erreursDeSuite >= S.erreurs_alerte) { const a = une('alerte', 'erreurs',
      `⚠ JACQUARD — FILET : tes ${erreursDeSuite} derniers appels d'outil ont tous échoué. Arrête d'insister sur cette voie : change de méthode, ` +
      `ou arrête-toi et explique à l’utilisateur ce qui bloque (ce que tu as essayé, les erreurs). Si les échecs continuent, le fil sera mis en pause.`, { erreurs: [...erreursListe] }); if (a) return a; }
    if (memeOutil >= S.meme_outil_pause && faits.has('alerte:acharnement')) return une('pause', 'acharnement', `${o.name} appelé ${memeOutil} fois de suite`);
    if (memeOutil >= S.meme_outil_alerte) { const a = une('alerte', 'acharnement',
      `⚠ JACQUARD — FILET : tu appelles ${o.name} pour la ${memeOutil}e fois de suite. Si tu ne trouves pas, fais le point : ce que tu as, ce qui manque, ` +
      `et demande à l’utilisateur plutôt que de continuer. Au-delà de ${S.meme_outil_pause}, le fil sera mis en pause.`); if (a) return a; }
    if (repetitions >= S.boucle_pause && faits.has('alerte:boucle')) return une('pause', 'boucle', `même appel ${o.name} répété ${repetitions} fois à l'identique`);
    if (repetitions >= S.boucle_alerte) return une('alerte', 'boucle',
      `⚠ JACQUARD — FILET : tu viens d'appeler ${o.name} ${repetitions} fois de suite avec exactement les mêmes arguments, et tu obtiens le même résultat. ` +
      `C'est une boucle : change d'approche (autre outil, autres arguments) ou arrête-toi et explique à l’utilisateur ce qui bloque. Si elle continue, le fil sera mis en pause.`);
    return null;
  }
  function appel({ appels = 0, usdTour = 0 } = {}) {
    if (appels >= S.appels_pause && faits.has('alerte:emballement')) return une('pause', 'emballement', `${appels} appels d'API dans un seul tour`);
    if (appels >= S.appels_alerte) {
      const a = une('alerte', 'emballement', `⚠ JACQUARD — FILET : ce tour en est à ${appels} appels d'API. Vérifie que tu avances vraiment ; sinon arrête-toi et fais le point avec l’utilisateur. Au-delà de ${S.appels_pause}, le fil sera mis en pause.`);
      if (a) return a;
    }
    const pct = part((baseUsd || 0) + (usdTour || 0));
    if (pct != null) {
      // 08/12 (L’utilisateur) : la consommation ne met JAMAIS en pause (plus de filet en argent ni en tokens) ; simple rappel à l'agent.
      if (pct >= S.conso_pct) return une('alerte', 'conso',
        `⚠ JACQUARD — FILET : ce fil a consommé ≈ ${fmt(pct)} % du quota de la semaine en moins de ${S.conso_minutes} min (estimé). ` +
        `Vérifie seulement que ce n'est pas une boucle (même action répétée sans progrès). Ne change pas de modèle pour ça ; continue si tu avances.`);
    }
    return null;
  }
  return { outil, resultat, appel, seuils: S, erreurs: () => [...erreursListe] };
}

/** Texte de la carte « pause » montrée à l’utilisateur. */
export function textePause(raison, detail) {
  const quoi = raison === 'boucle' ? 'l’agent tournait en boucle' : raison === 'emballement' ? 'le tour ne s’arrêtait plus'
    : raison === 'erreurs' ? 'ses appels d’outil échouaient les uns après les autres' : raison === 'acharnement' ? 'il répétait le même outil sans avancer'
    : raison === 'relances' ? 'il était relancé automatiquement sans avancer'
    : 'le fil consommait le quota anormalement vite';
  return `⏸ Pause de ${REPRISE_FILET_MIN} min : ${quoi} (${detail}). Travail et fiche de passation gardés ; reprise automatique ensuite, rien à faire de ton côté.`;
}
