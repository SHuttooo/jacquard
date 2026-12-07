// Lecture d'un gros fichier par morceaux (écart E8 avec Claude Code, 1/12, docs/ecarts-claude-code-suite.md).
// Claude Code lit un gros fichier par pages (Read offset/limit) et cherche un passage (Grep) avant de le lire. La
// conversation principale de Jacquard n'a ni Read ni Grep : sa seule lecture, lecture_rapide, rendait les 12 000 premiers
// caractères puis disait « pour la suite, délègue ». Pour « que dit la dernière entrée du journal de X ? » (le plus récent
// est à la FIN), il fallait donc lancer un fil : 30 à 60 s et des centaines de milliers de tokens pour une lecture.
// Ici : une page de lignes numérotées (ligne / lignes, ligne négative = depuis la fin), la fin du fichier (fin: true), ou
// les lignes qui contiennent un mot (motif, texte simple sans expression régulière : aucun risque de motif explosif).
// Pur : ni disque ni réseau ; la route (server/routes-agents.mjs) garde ses contrôles (projet, chemin, secrets, 3 par tour).

export const PAGE_CAR = 12000;     // caractères au plus par page (comme avant)
export const MAX_LIGNES_PAGE = 1000;
export const MAX_TROUVEES = 30;

const lignesDe = t => { const l = String(t ?? '').split('\n'); if (l.length > 1 && l.at(-1) === '') l.pop(); return l; };
const entier = v => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Math.trunc(Number(v)));

/** Vrai si l'appel demande une page (sinon : lecture d'avant, 12 000 premiers caractères). */
export const demandePage = b => !!(b && (b.fin === true || entier(b.ligne) !== null || entier(b.lignes) !== null || (typeof b.motif === 'string' && b.motif.trim())));

/**
 * Page d'un texte. b : { ligne?, lignes?, fin?, motif? }. Rend un objet JSON pour l'agent :
 *  - motif : { motif, total_lignes, trouvees: [{ ligne, texte }], nb, suite }
 *  - page  : { de, a, total_lignes, texte (lignes « n\t… »), suite? }
 */
export function pageDeTexte(texte, b = {}, { pageCar = PAGE_CAR } = {}) {
  const L = lignesDe(texte), N = L.length;
  const motif = typeof b.motif === 'string' ? b.motif.trim().slice(0, 200) : '';
  if (motif) {
    const m = motif.toLowerCase(), trouvees = [];
    let nb = 0;
    for (let i = 0; i < N; i++) if (L[i].toLowerCase().includes(m)) { nb++; if (trouvees.length < MAX_TROUVEES) trouvees.push({ ligne: i + 1, texte: L[i].slice(0, 200) }); }
    return { motif, total_lignes: N, nb, trouvees,
      suite: nb ? `pour lire autour d'une ligne trouvée : ligne = son numéro (moins quelques lignes)${nb > trouvees.length ? ` ; ${nb - trouvees.length} autres lignes non montrées : précise le motif` : ''}` : 'aucune ligne ne contient ce texte' };
  }
  const max = Math.min(Math.max(entier(b.lignes) ?? MAX_LIGNES_PAGE, 1), MAX_LIGNES_PAGE);
  const num = (i, s) => `${i + 1}\t${s}`;
  const out = []; let car = 0, de, a;
  if (b.fin === true || (entier(b.ligne) ?? 0) < 0) {
    // Depuis la fin : on remonte tant que la page tient (lignes entières), au plus `max` lignes (ou |ligne|).
    const voulu = b.fin === true && entier(b.ligne) === null ? max : Math.min(max, Math.abs(entier(b.ligne)));
    for (let i = N - 1; i >= 0 && out.length < voulu; i--) {
      const s = num(i, L[i]);
      if (out.length && car + s.length + 1 > pageCar) break;
      out.unshift(s.length > pageCar ? s.slice(0, pageCar) + ' […ligne coupée]' : s); car += Math.min(s.length, pageCar) + 1; de = i + 1;
    }
    a = N;
  } else {
    const d = Math.min(Math.max(entier(b.ligne) ?? 1, 1), Math.max(N, 1));
    de = d;
    for (let i = d - 1; i < N && out.length < max; i++) {
      const s = num(i, L[i]);
      if (out.length && car + s.length + 1 > pageCar) break;
      out.push(s.length > pageCar ? s.slice(0, pageCar) + ' […ligne coupée]' : s); car += Math.min(s.length, pageCar) + 1; a = i + 1;
    }
    a = a ?? d;
  }
  const r = { de: de ?? 1, a: a ?? 0, total_lignes: N, texte: out.join('\n') };
  if (r.a < N) r.suite = `suite : ligne ${r.a + 1}`;
  if (r.de > 1) r.debut = `début de la page à la ligne ${r.de} (avant : ligne ${Math.max(1, r.de - (r.a - r.de + 1))})`;
  return r;
}

/** Note de la lecture d'avant (sans pagination) quand le fichier dépasse une page : comment lire la suite sans déléguer. */
export function noteTronque(texte, pageCar = PAGE_CAR) {
  const t = String(texte ?? '');
  const N = lignesDe(t).length;
  const vue = lignesDe(t.slice(0, pageCar)).length;
  return `tronqué à ${pageCar} caractères sur ${t.length} (${N} lignes) : suite avec ligne ${vue}, la fin avec fin: true (le plus récent d'un journal), un passage avec motif: "mot"`;
}
