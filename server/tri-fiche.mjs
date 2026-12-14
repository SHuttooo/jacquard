// Tri léger d'une fiche AVANT de lancer un chantier (08/12, déblocage fait par Claude Code).
// Nuit du 07 au 08/12 : 5 lots sur 12 vides (fiche déjà corrigée dans next, non reproductible, avis 3/5, fiche fourre-tout).
// Chaque lot vide prenait un créneau de 20 à 40 min. Avant un chantier, le Pilote trie la fiche :
//   1. sans modèle (gratuit) : un commit de next cite la fiche → déjà corrigée ; une erreur automatique qui ne revient plus
//      depuis 72 h → à vérifier ; une fiche « avis » (note x/5, critiques regroupées) → pas actionnable ;
//   2. sinon, sur un PETIT modèle (sans outil, sans chantier) : ACTIONNABLE / DÉJÀ CORRIGÉE / NON ACTIONNABLE / À DÉCOUPER.
// Une fiche écartée passe « à vérifier » avec la raison (réversible à la main), sans consommer de lot ni de place.
// Le verdict est gardé dans la fiche (pilote.tri) tant que la fiche ne change pas (même « derniere »), 24 h au plus.

export const REGLAGES_TRI = {
  actif: true,
  modele: 'claude:haiku',      // petit modèle, sans outil
  effort: 'low',
  silence_h: 72,               // erreur automatique sans nouvelle occurrence depuis 72 h → à vérifier
  validite_h: 24,              // verdict gardé 24 h (ou jusqu'à une nouvelle occurrence)
  delai_s: 180,
};
export const reglagesTri = (x = {}) => ({ ...REGLAGES_TRI, ...(x && typeof x === 'object' ? x : {}) });

const uneLigne = (t, n = 300) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const RE_AVIS = /\bnot[ée]e? \d\s*\/\s*5\b|\bcorrige ou critique\b|\bjug[ée] inutile\b|\(👎\)/i;
const SOURCES_AVIS = new Set(['critique', 'vote']);
/** La fiche vient-elle d'une erreur relevée automatiquement (et non d'une demande de l’utilisateur ou d'un agent) ? Pur. */
export function estErreurAuto(f = {}) {
  if (f.origine === 'proprio' || f.source === 'bouton') return false;
  return !!(f.signal || (f.signaux || []).length) && (f.source === 'erreur' || f.origine === 'serveur' || /^L'outil \S+ échoue|^Tour en échec|^Reprise chez/i.test(f.titre || ''));
}
const priorisee = f => f && f.priorite !== undefined && f.priorite !== null && f.priorite !== '' && Number.isFinite(Number(f.priorite));

/**
 * Tri sans modèle. commitsCitant(id) → [« sha sujet »] (commits de next qui citent la fiche). Rend
 * { verdict: 'deja_corrige' | 'a_verifier' | 'non_actionnable', raison } ou null (au modèle de trancher). Pur.
 */
export function triSansModele(f = {}, { commitsCitant = () => [], maintenant = Date.now(), reglages = REGLAGES_TRI } = {}) {
  const c = (commitsCitant(f.id) || []).filter(Boolean);
  if (c.length) return { verdict: 'deja_corrige', raison: `déjà corrigée : le commit ${uneLigne(c[0], 120)} de next cite la fiche` };
  if (priorisee(f)) return null; // posée ou priorisée à la main : jamais écartée sur un simple indice
  if (SOURCES_AVIS.has(f.source) || RE_AVIS.test(f.titre || '')) return { verdict: 'non_actionnable', raison: 'avis ou critiques regroupées, pas un défaut précis : à trier à la main ou à découper' };
  const derniere = Date.parse(f.derniere || f.premiere || '');
  if (estErreurAuto(f) && Number.isFinite(derniere) && maintenant - derniere > reglages.silence_h * 3600e3)
    return { verdict: 'a_verifier', raison: `l'erreur ne revient plus depuis ${Math.floor((maintenant - derniere) / 3600e3)} h (dernière : ${String(f.derniere || f.premiere).slice(0, 16)}) : sans doute corrigée` };
  return null;
}

export const SYSTEME_TRI = `Tu tries une fiche d'amélioration de Jacquard (assistant personnel, Node 24 ESM) AVANT qu'un agent code dessus. Tu n'as que la fiche et les derniers commits de la branche next : tu ne modifies rien, tu n'ouvres rien. Réponds en UNE ligne, en français :
TRI : ACTIONNABLE — <le défaut précis à corriger>
TRI : DÉJÀ CORRIGÉE — <commit qui la corrige>
TRI : NON ACTIONNABLE — <pourquoi : avis, fourre-tout, pas de défaut reproductible>
TRI : À DÉCOUPER — <sous-fiche 1> ; <sous-fiche 2> ; …   (fiche qui mélange plusieurs défauts sans rapport)
En cas de doute, ACTIONNABLE.`;
export function promptTri(f = {}, { commits = [] } = {}) {
  return [`# Fiche ${f.id || ''} [${f.gravite || 'genant'}] : ${uneLigne(f.titre, 300)}`,
    f.constat ? `Constat : ${uneLigne(f.constat, 900)}` : '', f.proposition ? `Piste : ${uneLigne(f.proposition, 500)}` : '',
    (f.constats || []).length ? `Occurrences (${f.occurrences || f.constats.length}) : ${f.constats.slice(-5).map(x => uneLigne(x, 200)).join(' | ')}` : '',
    `Première : ${String(f.premiere || '?').slice(0, 16)} ; dernière : ${String(f.derniere || '?').slice(0, 16)}`,
    '# Derniers commits de next', ...(commits.length ? commits.slice(0, 40).map(x => `- ${uneLigne(x, 160)}`) : ['- (aucun lu)']),
    'Une ligne TRI.'].filter(Boolean).join('\n');
}
/** Lit la ligne TRI. Illisible → ACTIONNABLE (le tri ne doit jamais empêcher un vrai lot). Pur. */
export function lireTri(texte) {
  const m = [...String(texte || '').replace(/[*_`]+/g, '').matchAll(/TRI\s*:\s*(ACTIONNABLE|D[ÉE]J[ÀA] CORRIG[ÉE]E?|NON ACTIONNABLE|[ÀA] D[ÉE]COUPER)\s*[—–:-]?\s*((?:(?!TRI\s*:)[^\n])*)/gi)].at(-1);
  if (!m) return { verdict: 'actionnable', raison: 'tri illisible : lot lancé', illisible: true };
  const v = m[1].toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const raison = uneLigne(m[2], 400);
  if (v.startsWith('ACTIONNABLE')) return { verdict: 'actionnable', raison };
  if (v.startsWith('DEJA')) return { verdict: 'deja_corrige', raison: `déjà corrigée d'après le tri : ${raison || '?'}` };
  if (v.startsWith('NON')) return { verdict: 'non_actionnable', raison: `pas actionnable d'après le tri : ${raison || '?'}` };
  const parts = raison.split(/\s*;\s*/).map(x => x.trim()).filter(x => x.length >= 8).slice(0, 6);
  return parts.length >= 2 ? { verdict: 'a_decouper', raison: `à découper d'après le tri en ${parts.length} fiches`, parties: parts } : { verdict: 'actionnable', raison: 'découpe sans sous-fiches lisibles : lot lancé' };
}
/** Verdict gardé encore valable ? (même « derniere », moins de validite_h). Pur. */
/** Fiche posée ou priorisée à la main : un verdict du modèle « déjà corrigée » ou « non actionnable » n'écarte pas
 * la fiche (le lot part, la raison est gardée) ; seule une preuve sans modèle (commit de next qui cite la fiche) l'écarte. Pur. */
export function verdictPourFiche(f = {}, v = {}) {
  if (!priorisee(f) || !['deja_corrige', 'non_actionnable'].includes(v?.verdict)) return v;
  return { ...v, verdict: 'actionnable', raison: `fiche priorisée à la main : lot lancé malgré le tri (${v.verdict} : ${uneLigne(v.raison, 200)})`, ignore: v.verdict };
}
export function triValable(f = {}, { maintenant = Date.now(), reglages = REGLAGES_TRI } = {}) {
  const t = f.pilote?.tri; if (!t?.verdict || !t.le) return null;
  if ((t.derniere || null) !== (f.derniere || null)) return null;
  const horodatage = Date.parse(t.le);
  const limite = maintenant - reglages.validite_h * 3600e3;
  return Number.isFinite(horodatage) && horodatage <= maintenant && horodatage > limite ? t : null;
}
