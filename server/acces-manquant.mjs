// « NON VÉRIFIÉ » sans relance quand la preuve dépend d'un accès que le fil n'a pas (point 20 Astrolab, 07/12 : 5 sous-fils
// relancés ce soir pour une capture du PC, un compte, un appareil… qu'ils ne pouvaient pas produire).
//
// Ce module NE TOUCHE PAS au verdict : preuve.mjs juge comme avant (décision de l’utilisateur du 03/12 : pas d'assouplissement du
// vérificateur). Le verdict reste « non vérifié » ; seule la RELANCE est évitée, et le badge dit « non vérifiable ici :
// <accès manquant> », quand le serveur PROUVE l'absence d'accès :
//   - la preuve manquante (v.manque) relève d'une catégorie d'accès (PC, compte, appareil, service) ;
//   - ET le serveur constate que cet accès manquait pendant le tour : PC éteint / appli fermée (état du serveur), ou une
//     erreur d'outil du tour qui le dit (non connecté, appareil absent, service injoignable).
// Une preuve que le fil pouvait produire (fichier, test, commande, git…) garde la relance. Pur.

const CATEGORIES = [
  { id: 'pc', nom: 'le PC de l’utilisateur',
    manque: /\b(PC|Windows|Unreal|UE5|[ée]diteur|en jeu|capture(?: d['’][ée]cran)?|[ée]cran du PC|PowerShell)\b/i,
    erreur: /PC (est )?(absent|[ée]teint|hors ligne|d[ée]connect)|appli(cation)? (Jacquard |du PC )?(est )?ferm[ée]e|aucun PC|pas de PC|PC non associ|introuvable depuis le PC/i },
  { id: 'compte', nom: 'un compte connecté',
    manque: /\b(compte|connexion|connect[ée]|OAuth|identifiants?|session (Google|GitHub|Steam|Epic))\b/i,
    erreur: /non connect[ée]|pas connect[ée]|OAuth|\b401\b|unauthori[sz]ed|jeton (expir[ée]|invalide)|token (expired|invalid)|reconnecte/i },
  { id: 'appareil', nom: 'un appareil',
    manque: /\b(t[ée]l[ée]phone|smartphone|appareil|casque|manette|robot|cam[ée]ra|tablette)\b/i,
    erreur: /appareil (absent|hors ligne|non (trouv|connect))|aucun appareil|device (not found|offline)|t[ée]l[ée]phone (non abonn|hors ligne|absent)/i },
  { id: 'service', nom: 'un service hors ligne',
    manque: /\b(service|serveur|API|site|base de donn[ée]es|Immich|Paperless|Ghostfolio|Wealthfolio|Forgejo)\b/i,
    erreur: /ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENOTFOUND|hors ligne|injoignable|indisponible|\b50[234]\b|service unavailable|bad gateway/i },
];

/**
 * @param {{ manque?: string, outils?: Array<{name?: string, error?: boolean, result?: string}>, pcEnLigne?: boolean|null }} o
 * @returns {null | { id: string, acces: string, preuve: string }}
 */
export function accesManquant({ manque = '', outils = [], pcEnLigne = null } = {}) {
  const m = String(manque || '');
  if (!m.trim()) return null;
  for (const c of CATEGORIES) {
    if (!c.manque.test(m)) continue;
    if (c.id === 'pc' && pcEnLigne === false) return { id: c.id, acces: c.nom, preuve: 'PC éteint ou appli Jacquard fermée pendant le tour (état du serveur)' };
    const e = (outils || []).find(t => t?.error && c.erreur.test(String(t.result || '')));
    if (e) return { id: c.id, acces: c.nom, preuve: `${e.name || 'outil'} : ${String(e.result || '').replace(/\s+/g, ' ').slice(0, 160)}` };
  }
  return null;
}

/** Badge du cas « accès absent » : non vérifiable ici, ce qui a été vérifié, fini avec réserve. */
export function ligneNonVerifiable(v, nv, { verifie = '' } = {}) {
  return `> ⚠ Non vérifiable ici : il manque l'accès à ${nv.acces} (${nv.preuve}). ${verifie ? `Vérifié : ${verifie}. ` : ''}Pas de relance : fini avec réserve, à confirmer quand l'accès sera là (${String(v?.manque || '').slice(0, 160)}).${v?.modele ? ` · ${v.modele}` : ''}`;
}
