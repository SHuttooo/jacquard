// Cartes de décision avec option recommandée (lot E, 30/11) : proposer_choix pose la question à l’utilisateur (carte dans le
// fil, « En attente de toi », notification) ET le fil CONTINUE sur l'option recommandée sans attendre — sauf si le choix
// engage quelque chose d'IRRÉMÉDIABLE (envoi, suppression définitive, argent, noyau de Jacquard, mise en service) : là
// seulement, le fil attend la réponse. Si l’utilisateur choisit ensuite une autre option, le fil reçoit son choix et s'adapte ;
// s'il confirme l'option recommandée, rien ne réveille le fil (il a déjà fait le bon choix).
// Le garde reste au-dessus : une action irrémédiable passe de toute façon par sa carte d'accord.

const RE_IRREMEDIABLE = /\b(envo[iy]\w*|publi\w*|post(er|é)\b|supprim\w*|effac\w*|d[ée]finitiv\w*|d[ée]truire|vider|paie\w*|pay\w*|achat|ach[eè]t\w*|commande[rz]?\b|virement|argent|euros?|bourse|ordre de|noyau|garde\b|d[ée]ploi\w*|mise en service|mettre en service|irr[ée]versible|irr[ée]m[ée]diable|force[- ]push|push --force|r[ée]siliation|r[ée]silier|signer|candidature)\b|€|\$\s?\d/i;

/** Le choix engage-t-il quelque chose d'irrémédiable ? (irremediable: true de l'agent, ou mots de la question et des options) */
export function choixIrremediable(b = {}) {
  if (b.irremediable === true || b.irremediable === 'true') return true;
  const texte = [b.question, ...(Array.isArray(b.options) ? b.options.flatMap(o => [o?.titre, o?.detail]) : [])].filter(Boolean).join(' \n ');
  return RE_IRREMEDIABLE.test(texte);
}

/** Le fil doit-il attendre la réponse ? Seulement si l'agent le demande ET que c'est irrémédiable. */
export function choixBloquant(b = {}) {
  const veut = b.attendre === true || b.attendre === 'true';
  const irr = choixIrremediable(b);
  return { attendre: veut && irr, irremediable: irr, refuse_attente: veut && !irr };
}

/**
 * Fiche 11 : si une option est recommandée et que le choix est réversible (non irrémédiable, sans attente),
 * l'agent la prend directement et le dit dans le fil (« J'ai pris X, réversible »), sans carte question ni notification.
 */
export function choixReversibleDirect(b = {}, { opts = null } = {}) {
  const liste = Array.isArray(opts) ? opts : (Array.isArray(b.options) ? b.options : []);
  const reco = Number(b.recommande);
  const bloc = choixBloquant({ ...b, options: liste });
  if (!liste.length || !Number.isInteger(reco) || reco < 1 || reco > liste.length) return { direct: false, raison: 'sans_recommandation', bloc };
  if (bloc.irremediable || bloc.attendre) return { direct: false, raison: 'irremediable', bloc };
  const opt = liste[reco - 1];
  if (!opt?.titre) return { direct: false, raison: 'option_invalide', bloc };
  return { direct: true, option: reco, titre: opt.titre, bloc };
}

/**
 * Réponse de l’utilisateur à une carte : que faire du fil ?
 *  - 'rien'     : il confirme l'option sur laquelle le fil a déjà continué (aucun réveil, une ligne dans le fil) ;
 *  - 'reveiller': autre option, précision libre, ou question bloquante → le fil reçoit le choix (texte) et s'adapte.
 */
export function suiteReponseChoix(choix = {}, { option = null, precision = '' } = {}) {
  const i = Number(option) || null;
  const opt = i ? choix.options?.[i - 1] : null;
  const continueSur = Number(choix.continue_sur) || null;
  const base = opt ? `Mon choix : ${i}. ${opt.titre}${precision ? ` — ${String(precision).slice(0, 500)}` : ''}` : String(precision || '').slice(0, 1000);
  if (!base) return { error: 'choisis une option' };
  const option_titre = opt ? `${opt.titre}${precision ? ` — ${String(precision).slice(0, 200)}` : ''}` : String(precision || '').slice(0, 200);
  if (continueSur && i === continueSur && !precision) return { action: 'rien', reponse: base, option_titre, texte: `[Réponse à ta question « ${choix.question} »] ${base} (l'option sur laquelle tu as continué : rien à changer)` };
  const note = continueSur && i !== continueSur
    ? `\n(Jacquard : en attendant sa réponse, tu as continué sur l'option ${continueSur} « ${choix.options?.[continueSur - 1]?.titre || ''} ». Adapte ce qui est déjà fait à ce choix — défais ou refais ce qui doit l'être — puis rends le résultat.)`
    : '';
  return { action: 'reveiller', reponse: base, option_titre, texte: `[Réponse à ta question « ${choix.question} »] ${base}${note}` };
}

/** Libellé humain court de l'option choisie (sans le préfixe « Mon choix : 1. »). */
export function libelleOptionChoisie(choix = {}) {
  if (!choix || typeof choix !== 'object') return '';
  const brut = choix.option_choisie || choix.reponse || '';
  return String(brut).replace(/^Mon choix\s*:\s*\d+\.\s*/i, '').replace(/^répondu\s*:\s*/i, '').trim();
}

/** Formate une date ISO en heure de Paris « 14h30 » (chaîne vide si absente ou invalide). */
export function formaterHeureReponse(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(':', 'h');
}

/** Message clair quand l’utilisateur touche un bouton d'une carte déjà répondue : « Tu as déjà répondu : <option>, <heure> ». */
export function messageDejaRepondu(choix = {}) {
  const lib = libelleOptionChoisie(choix);
  const h = formaterHeureReponse(choix?.repondu_le);
  if (lib && h) return `Tu as déjà répondu : ${lib}, ${h}`;
  if (lib) return `Tu as déjà répondu : ${lib}`;
  if (h) return `Tu as déjà répondu à ${h}`;
  return 'Tu as déjà répondu à cette question';
}
