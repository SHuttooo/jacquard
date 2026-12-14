// Les contacts du PC prolongent la présence. La file se réveille sur changement
// de présence ou de mode jeu, sur demande modifiée et à la prochaine expiration.
export function suivrePresencePC({ pc, associe, file, publier, maintenant = Date.now,
  programmer = setTimeout, annuler = clearTimeout, erreur = e => console.error('pc-en-attente', e.message) }) {
  let etat, deconnexion, expiration, enCours = false, aReprendre = false;
  function apres(delai, action) {
    const timer = programmer(action, Math.max(0, Math.min(2147483647, delai)));
    timer.unref?.();
    return timer;
  }
  async function reveiller() {
    if (enCours) { aReprendre = true; return; }
    enCours = true;
    annuler(expiration);
    try {
      // Laisser finir l'écriture qui a émis l'événement avant de relire la file.
      await Promise.resolve();
      do {
        aReprendre = false;
        await file.tic();
      } while (aReprendre);
      const date = file.prochaineExpiration();
      if (Number.isFinite(date)) expiration = apres(date - maintenant(), reveiller);
    } catch (e) {
      erreur(e);
      expiration = apres(3000, reveiller);
    }
    finally { enCours = false; }
  }
  function verifier() {
    annuler(deconnexion);
    const lie = associe(), restant = pc.vu + 20000 - maintenant();
    const ligne = !!pc.vu && restant > 0;
    if (ligne) deconnexion = apres(restant, verifier);
    const jeu = pc.jeu === true;
    if (etat && etat.lie === lie && etat.ligne === ligne && etat.jeu === jeu) return;
    const avant = etat;
    etat = { lie, ligne, jeu };
    if (avant && (avant.lie !== lie || avant.ligne !== ligne)) publier({ associe: lie, en_ligne: ligne });
    return reveiller();
  }
  return { verifier, reveiller };
}
