// Démarrage des serveurs d'essai dans les tests : attente active (le serveur répond-il ?) au lieu d'un délai fixe.
// Sur un NAS chargé (plusieurs suites en même temps), un serveur met parfois plus de 10 s à démarrer : 60 s par défaut
// (JACQUARD_TEST_DEMARRAGE_S pour changer). Ne lève pas d'erreur : le test qui suit dira ce qui manque.
export async function attendreServeur(url, { delai_s = Number(process.env.JACQUARD_TEST_DEMARRAGE_S) || 60, pas_ms = 250 } = {}) {
  const fin = Date.now() + delai_s * 1000;
  while (Date.now() < fin) {
    try { await fetch(url, { signal: AbortSignal.timeout(5000) }); return true; } catch {}
    await new Promise(r => setTimeout(r, pas_ms));
  }
  console.log(`(serveur d'essai sans réponse après ${delai_s} s : ${url})`);
  return false;
}
