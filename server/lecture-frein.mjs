// Frein des relectures (07/12, point 17 Astrolab) : le Pilote sous Gemini (Antigravity) a relu 36 fois son contexte.md dans
// un même tour, par tranches de 30 lignes (debut 652, 682, 742…). Chaque page relue repart dans le contexte : des centaines
// de milliers de jetons pour rien. Ici, par serveur jacquard-fichiers (un par tour sous agy) :
//  - le même passage (même fichier, même début, même taille) lu une 3e fois → refusé, avec quoi faire à la place ;
//  - un même fichier : une lecture complète (autant de pages qu'il en faut) plus 2 relectures, puis refus.
// Le refus dit de répondre avec ce qui a été lu, ou de chercher un détail précis (chercher), au lieu de relire. Pur.

/** Pages nécessaires pour lire un fichier en entier, à budgetOctets par page (au moins 1). */
export const pagesPour = (octets, budgetOctets) => Math.max(1, Math.ceil(Number(octets || 0) / Math.max(1, Number(budgetOctets) || 1)));

export function creerFreinLecture({ maxMemePassage = 2, relecturesFichier = 2 } = {}) {
  const fichiers = new Map(), passages = new Map();
  return {
    /** À appeler avant de servir une page : { stop: false } ou { stop: true, motif }. */
    noter(chemin, { debut = 1, lignes = 0, pages = 1 } = {}) {
      const nf = (fichiers.get(chemin) || 0) + 1;
      const k = `${chemin}#${debut}#${lignes}`;
      const np = (passages.get(k) || 0) + 1;
      if (np > maxMemePassage) return { stop: true, motif: `Tu as déjà lu ce passage de ${chemin} (à partir de la ligne ${debut}) ${np - 1} fois dans ce tour : ne le relis pas. Réponds avec ce que tu as lu ; s'il te manque un détail précis, utilise chercher (un motif) sur ce fichier.` };
      const max = Math.max(3, pages + relecturesFichier);
      if (nf > max) return { stop: true, motif: `${nf - 1} lectures de ${chemin} dans ce tour (${pages} page(s) suffisent pour le lire en entier) : arrête de le relire par tranches. Réponds avec ce que tu sais ; pour un détail précis, utilise chercher (un motif) sur ce fichier.` };
      fichiers.set(chemin, nf); passages.set(k, np);
      return { stop: false, n: nf };
    },
  };
}

// Recherche d'un fichier introuvable répétée (07/12, Astrolab : le Pilote a cherché 3 fois de suite resume.txt et hote_00.png,
// alors que son script écrivait ailleurs). La 1re fois, l'erreur montre le dossier parent le plus proche qui existe ;
// la 2e recherche du même chemin dans le tour est refusée et renvoie ce même listage, au lieu de rappeler l'outil.
const cleChemin = c => String(c || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
export function creerFreinIntrouvable() {
  const vus = new Map();
  return {
    /** Déjà introuvable dans ce tour ? → texte du refus (avec le listage noté la 1re fois), sinon null. */
    refus(outil, chemin) {
      const v = vus.get(`${outil}|${cleChemin(chemin)}`);
      return v == null ? null : `Déjà cherché dans ce tour, toujours introuvable : ${chemin}. Ne le cherche plus sous ce nom.${v ? ' ' + v : ''} Si un script devait le produire, regarde la liste des fichiers créés que la commande a rendue, ou cherche par motif (lister_fichiers, chercher).`;
    },
    noter(outil, chemin, listage = '') { vus.set(`${outil}|${cleChemin(chemin)}`, String(listage || '').slice(0, 1500)); },
  };
}

/** Enveloppe un outil distant (pc_lire…) : retient un « introuvable » et refuse de relancer la même recherche. */
export function avecFreinIntrouvable(outil, run, frein = creerFreinIntrouvable()) {
  const RE = /introuvable|n'existe pas|not found|ENOENT/i;
  return async a => {
    const r0 = frein.refus(outil, a?.chemin);
    if (r0) throw new Error(r0);
    try {
      const r = await run(a);
      const s = typeof r === 'string' ? r : typeof (r?.erreur ?? r?.error) === 'string' ? `erreur : ${r.erreur ?? r.error}` : JSON.stringify(r ?? '');
      if (RE.test(s) && /erreur|error/i.test(s)) frein.noter(outil, a?.chemin, (s.match(/(?:contenu de|dossier existant)[^"\]}]{0,1200}/i) || [''])[0]);
      return r;
    } catch (e) {
      if (RE.test(String(e?.message || ''))) frein.noter(outil, a?.chemin, (String(e.message).match(/(?:contenu de|dossier existant)[\s\S]{0,1200}/i) || [''])[0]);
      throw e;
    }
  };
}
