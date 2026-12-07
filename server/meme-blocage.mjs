// Même blocage redit (02/12, fil « Simulateur DCA » relancé 3 fois, même « PAS FINI » remonté 3 fois au coordinateur) :
// deux réponses d'un fil qui disent la même chose (même étape, même cause) → le fil est « Bloqué », il n'est plus relancé,
// et le blocage remonte UNE fois au coordinateur (server/chien-de-garde.mjs, server/orchestration.mjs). Pur, sans modèle.
const sansAccents = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const VIDES = new Set('le la les de des du un une et ou a au aux en est sont pas ne que qui dans pour par sur avec ce cette ces il elle je tu on se sa son ses mon ma mes ton ta tes leur leurs plus mais donc car ni deja encore bien tout tous'.split(' '));
export const motsDe = t => new Set(sansAccents(t).toLowerCase().replace(/[^a-z0-9_]+/g, ' ').split(' ').filter(w => w.length > 2 && !VIDES.has(w)));
export function similarite(a, b) { const A = motsDe(a), B = motsDe(b); if (!A.size || !B.size) return 0; let i = 0; for (const x of A) if (B.has(x)) i++; return i / (A.size + B.size - i); }
export const SEUIL_MEME = 0.55;
/** Deux textes disent-ils le même blocage ? (assez longs, mots proches) */
export const memeBlocage = (a, b, seuil = SEUIL_MEME) => String(a || '').trim().length >= 60 && String(b || '').trim().length >= 60 && similarite(a, b) >= seuil;
/** Cause lisible d'un blocage : la première phrase qui parle de blocage, sinon le début. */
export function causeDe(texte, n = 300) {
  const t = String(texte || '').replace(/[*`_>#]/g, '').replace(/\s+/g, ' ').trim();
  const ph = t.split(/(?<=[.!?])\s+/).find(p => /bloqu|impossible|ne (renvoie|retourne|voit|peut)|refus|manque|absent/i.test(p)) || t;
  return ph.length > n ? ph.slice(0, n - 1) + '…' : ph;
}
