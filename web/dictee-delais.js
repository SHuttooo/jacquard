// Délais de la dictée (14/12) : la transcription ne peut plus rester bloquée sur « transcription… ».
// Chaque morceau a un délai (20 s par l'appli de bureau, 35 s par le serveur), l'arrêt attend au plus 45 s en tout,
// Échap rend la main tout de suite, et un morceau perdu garde son texte partiel (déjà affiché en gris).
// Module sans dépendance, testé sans navigateur (test/dictee-delais.test.mjs).
export const DELAIS = { pc: 20000, serveur: 35000, partiel: 10000, arret: 45000 };

/** p, bornée : rejette après ms (erreur .delai = true) ou dès que signal est abandonné (.abandon = true). */
export function borner(p, ms, signal = null, quoi = 'transcription') {
  return new Promise((ok, ko) => {
    let fini = false;
    const finir = f => v => { if (fini) return; fini = true; clearTimeout(t); signal?.removeEventListener?.('abort', surAbandon); f(v); };
    const surAbandon = () => finir(ko)(Object.assign(new Error(`${quoi} abandonnée`), { abandon: true }));
    const t = setTimeout(() => finir(ko)(Object.assign(new Error(`${quoi} : pas de réponse en ${Math.round(ms / 1000)} s`), { delai: true })), ms);
    if (signal?.aborted) return surAbandon();
    signal?.addEventListener?.('abort', surAbandon, { once: true });
    Promise.resolve(p).then(finir(ok), finir(ko));
  });
}

/**
 * Un morceau : d'abord l'appli de bureau (whisper du PC), sinon le serveur.
 * bureau(wav, ctx, partiel) → Promise<string> | null (pas d'appli de bureau) ; serveur(wav, ctx, partiel, signal) → Promise<string>.
 * avis(message) : la dictée locale est indisponible pour une raison connue (dite une fois, puis repli sur le serveur).
 * Un délai dépassé côté PC n'est pas renvoyé au serveur (il repasserait par le même whisper muet) : erreur nette.
 */
export async function transcrireBorne({ bureau, serveur, wav, ctx = '', partiel = false, signal = null, delais = DELAIS, avis = () => {} }) {
  if (bureau) {
    try { return String(await borner(bureau(wav, ctx, partiel), partiel ? delais.partiel : delais.pc, signal)).trim(); }
    catch (e) {
      if (e.delai || e.abandon) throw e;
      const m = String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
      if (/dictée locale indisponible/i.test(m)) avis(m);
    }
  }
  const ctl = new AbortController();
  const lier = () => ctl.abort();
  signal?.addEventListener?.('abort', lier, { once: true });
  try { return String(await borner(serveur(wav, ctx, partiel, ctl.signal), partiel ? delais.partiel : delais.serveur, signal) ?? '').trim(); }
  catch (e) { ctl.abort(); throw e; }
  finally { signal?.removeEventListener?.('abort', lier); }
}

/**
 * Attente de la fin des morceaux à l'arrêt : 'fini', 'delai' (plus de ms) ou 'abandon' (abandon résolue : Échap).
 */
export function attendreFin(file, ms, abandon = null) {
  let t;
  return Promise.race([
    Promise.resolve(file).then(() => 'fini', () => 'fini'),
    new Promise(ok => { t = setTimeout(() => ok('delai'), ms); }),
    ...(abandon ? [Promise.resolve(abandon).then(() => 'abandon')] : []),
  ]).finally(() => clearTimeout(t));
}

/**
 * Morceaux non transcrits (absents de faits, ou tous les vides si faits est omis) : leur texte partiel (provisoire)
 * prend la place. Rend le nombre de morceaux complétés ainsi.
 */
export function garderPartiels(textes, provisoires, faits = null) {
  let n = 0;
  for (let i = 0; i < textes.length; i++) if (!textes[i] && provisoires[i] && !faits?.has(i)) { textes[i] = provisoires[i]; n++; }
  return n;
}
