import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

// config/local.yaml : profils_codex: [travail, personnel]. Chaque identifiant
// désigne un dossier déjà préparé par l’administrateur sous ~/.jacquard/profils-codex.
export function creerProfilsCodex({ raw, dossier, config, homeDefaut }) {
  raw.exec('CREATE TABLE IF NOT EXISTS choix_profil_codex (instance INTEGER PRIMARY KEY CHECK(instance=1), profil TEXT NOT NULL)');
  const choix = raw.prepare('SELECT profil FROM choix_profil_codex WHERE instance=1');
  const enregistrer = raw.prepare('INSERT INTO choix_profil_codex VALUES(1, ?) ON CONFLICT(instance) DO UPDATE SET profil=excluded.profil');
  const ids = () => {
    const liste = config();
    return ['defaut', ...new Set((Array.isArray(liste) ? liste : []).filter(id =>
      typeof id === 'string' && /^[a-z][a-z0-9_-]{0,39}$/.test(id) && id !== 'defaut'))];
  };
  function profil(id) {
    if (id === 'defaut') return { id, home: homeDefaut(), disponible: true };
    if (!ids().includes(id)) return { id, disponible: false };
    try {
      if (!lstatSync(dossier).isDirectory()) return { id, disponible: false };
      const home = join(realpathSync(dossier), id);
      if (lstatSync(home).isDirectory() && realpathSync(home) === home) return { id, home, disponible: true };
    } catch {}
    return { id, disponible: false };
  }
  const actif = () => profil(choix.get()?.profil || 'defaut');
  const vue = () => {
    const courant = actif().id;
    const connus = new Set([...ids(), courant]);
    return { actif: courant, profils: [...connus].map(id => ({ id, disponible: profil(id).disponible })) };
  };
  function choisir(id) {
    if (!ids().includes(id) || !profil(id).disponible) return false;
    enregistrer.run(id);
    return true;
  }
  return { actif, vue, choisir };
}

export async function reglerProfilCodex({ registre, principal, methode, lire, quotas, surChoix }) {
  if (!principal) return [403, { error: 'Réservé au propriétaire de l’instance.' }];
  if (methode === 'PUT') {
    const b = await lire();
    if (!b || Object.keys(b).length !== 1 || !registre.choisir(b.id)) return [400, { error: 'Profil Codex inconnu ou indisponible.' }];
    surChoix();
  } else if (methode !== 'GET') return [405, { error: 'Méthode inconnue.' }];
  const vue = registre.vue();
  // Capturer une vue et sa mesure ensemble, y compris si un second appareil bascule entre-temps.
  const q = await quotas();
  return [200, { ...vue, plan: q?.plan || null, fenetres: (q?.fenetres || []).map(({ id, nom, usedPct, resetsAt }) => ({ id, nom, usedPct, resetsAt })) }];
}
