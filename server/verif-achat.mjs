// Vérification de fin de tour pour les demandes d'achat (essai réel 07/12) :
// 1. Toute réponse à une demande d'achat qui liste ≥ 2 produits ou bons plans DOIT contenir un bloc ```produits (vue Boutique),
//    quel que soit le moteur (Claude, Gemini, Codex). Sinon : signalée et relancée une fois (tour court sans outils).
// 2. Détecte aussi si un bloc ```produits contient des liens principaux pointant vers un comparateur connu.
// Pur : aucun réseau ni disque.
import { estDemandeAchat } from './routage-leger.mjs';
import { estComparateur } from './offres.mjs';

export const MARQUEUR_VERIF_ACHAT = '(Vérification achat';
const RX_BLOC_PRODUITS = /```produits\b([\s\S]*?)```/gi;
const RX_PRIX = /(?:\d{1,3}(?:[ \u00a0\u202f.]\d{3})*(?:[.,]\d{1,2})?\s?(?:€|euros?\b)|\d+\s?€\s?\d{2}\b)/i;
const RX_LIGNE_LISTE = /^\s*(?:[-*•]|\d+[.)])\s+(.+)$/;
const RX_LIGNE_TABLEAU = /^\|(.+)\|$/;
const RX_GRAS_PRODUIT = /\*\*[^*\n]{3,100}\*\*/;

/** Nombre estimé de produits/offres listés en texte brut (hors bloc ```produits). Pur. */
export function compterProduitsTexte(reponse = '') {
  const lignes = String(reponse || '').split('\n');
  let n = 0;
  let dansCode = false;
  for (const brut of lignes) {
    const l = brut.trim();
    if (/^```/.test(l)) { dansCode = !dansCode; continue; }
    if (dansCode || !l) continue;
    // Ignorer la section « Sources : » ou les lignes de séparateur de tableau Markdown.
    if (/^\|[\s:-]+\|$/.test(l) || /^sources?\s*:/i.test(l)) continue;
    const mListe = RX_LIGNE_LISTE.exec(l);
    if (mListe) {
      const corps = mListe[1];
      // Une puce avec un prix, ou une puce avec un lien vers un deal / produit (ex. Dealabs).
      if (RX_PRIX.test(corps) || /https?:\/\/[^\s)]+(?:bons-plans|fiche|produit|product|\/dp\/)/i.test(corps)) { n++; continue; }
    }
    const mTab = RX_LIGNE_TABLEAU.exec(l);
    if (mTab && RX_PRIX.test(mTab[1])) { n++; continue; }
    // Ligne autonome mettant en gras un nom de modèle avec un prix sur la même ligne (hors simple phrase d'intro).
    if (RX_GRAS_PRODUIT.test(l) && RX_PRIX.test(l) && l.length < 180 && /[:—–-]/.test(l)) n++;
  }
  return n;
}

/** Extrait les liens principaux de produits pointant vers un comparateur connu dans les blocs ```produits. Pur. */
export function comparateursDansBlocs(reponse = '') {
  const out = [];
  RX_BLOC_PRODUITS.lastIndex = 0;
  let m;
  while ((m = RX_BLOC_PRODUITS.exec(String(reponse || '')))) {
    let data;
    try { data = JSON.parse(m[1].trim().replace(/,\s*([}\]])/g, '$1')); } catch { continue; }
    const liste = Array.isArray(data) ? data : (Array.isArray(data?.produits) ? data.produits : Array.isArray(data?.items) ? data.items : []);
    for (const p of liste) {
      if (p?.lien && estComparateur(p.lien)) out.push({ nom: p.nom || '', lien: p.lien });
    }
  }
  return out;
}

/**
 * Contrôle de fin de tour d'une réponse d'achat.
 * Rend { ok: true, comparateurs } ou { ok: false, nbProduits, raison, consigne, alerte, alerteRelance, comparateurs }.
 */
export function verifierReponseAchat({ demande = '', reponse = '' } = {}) {
  const rep = String(reponse || '');
  const aBloc = /```produits\b/i.test(rep);
  const comparateurs = aBloc ? comparateursDansBlocs(rep) : [];
  if (!estDemandeAchat(demande)) return { ok: true, comparateurs };
  if (aBloc) return { ok: true, comparateurs };
  const nbProduits = compterProduitsTexte(rep);
  if (nbProduits < 2) return { ok: true, nbProduits, comparateurs };
  const raison = `${nbProduits} produits/offres listés sans bloc \`\`\`produits`;
  return {
    ok: false,
    nbProduits,
    raison,
    comparateurs,
    consigne: `${MARQUEUR_VERIF_ACHAT} : ta réponse liste ${nbProduits} produits ou bons plans sans bloc \`\`\`produits. Sans refaire de recherches ni appeler d'outil, reformate ces mêmes offres vérifiées en un bloc \`\`\`produits (JSON, vue Boutique) avec, pour chaque produit, un lien marchand direct dans "lien" — les comparateurs vont uniquement dans "liens" ou "offres".)`,
    alerteRelance: `> ℹ️ Vérification achat (Jacquard) : ${raison} — relance courte sans outils pour afficher la vitrine Boutique.`,
    alerte: `> ⚠️ Vérification achat (Jacquard) : ${raison} (bloc \`\`\`produits attendu dès 2 produits).`,
  };
}
