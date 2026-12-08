// Garde-fou du profil de l'appli de bureau (07/12, « que ce problème ne revienne jamais ») — Windows seulement.
// Incident : l'appli Claude (paquet MSIX) a lancé Jacquard ; Windows a alors VIRTUALISÉ %APPDATA%\Jacquard dans
// %LOCALAPPDATA%\Packages\<paquet>\LocalCache\Roaming\Jacquard. Au lancement normal suivant, le vrai profil n'avait plus
// pc-jeton.txt : l'exécuteur PC ne démarrait pas et le PC devenait injoignable, sans aucun message.
//  1. recupererProfil : jeton PC absent → cherche une copie virtualisée (Jacquard, puis ancien Jacquard) qui en a un et
//     recopie ses fichiers du premier niveau QUI MANQUENT (jamais d'écrasement, jamais d'effacement ; pas les fichiers
//     internes de Chromium ni les verrous).
//  2. paquetIsolant : l'appli tourne-t-elle elle-même dans le conteneur d'un autre paquet ? Un fichier sonde écrit dans
//     le profil apparaît-il dans un LocalCache de Packages ? → nom du paquet, sinon null.
// Pur Node (pas d'Electron), testé par scripts/test-profil-pc.mjs.
const fs = require('node:fs');
const path = require('node:path');

const NE_PAS_COPIER = /^(lockfile|Singleton\w*|Local State|Preferences|Secure Preferences|LOCK|LOG(\.old)?|.*\.(lock|tmp|log))$/i;
const NOMS = ['Jacquard', 'Jacquard'];

/** Dossiers de profil virtualisés existants : Packages\<paquet>\LocalCache\Roaming\<nom>, Jacquard d'abord. */
function copiesVirtualisees(localAppData, noms = NOMS) {
  const base = localAppData && path.join(localAppData, 'Packages');
  let paquets = [];
  try { paquets = fs.readdirSync(base, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch { return []; }
  const l = [];
  for (const nom of noms) for (const p of paquets) {
    const d = path.join(base, p, 'LocalCache', 'Roaming', nom);
    try { if (fs.statSync(d).isDirectory()) l.push({ paquet: p, dossier: d }); } catch {}
  }
  return l;
}

/** Jeton PC manquant : recopie depuis une copie virtualisée qui l'a. Rend { recupere, depuis, fichiers }. */
function recupererProfil({ userData, localAppData, jeton = 'pc-jeton.txt' }) {
  if (!userData || fs.existsSync(path.join(userData, jeton))) return { recupere: false, raison: 'jeton présent' };
  for (const c of copiesVirtualisees(localAppData)) {
    if (!fs.existsSync(path.join(c.dossier, jeton))) continue;
    if (path.resolve(c.dossier) === path.resolve(userData)) continue;
    fs.mkdirSync(userData, { recursive: true });
    const fichiers = [];
    for (const f of fs.readdirSync(c.dossier, { withFileTypes: true })) {
      if (!f.isFile() || NE_PAS_COPIER.test(f.name)) continue;
      const cible = path.join(userData, f.name);
      if (fs.existsSync(cible)) continue;
      try { fs.copyFileSync(path.join(c.dossier, f.name), cible, fs.constants.COPYFILE_EXCL); fichiers.push(f.name); } catch {}
    }
    if (fichiers.includes(jeton)) return { recupere: true, depuis: c.dossier, paquet: c.paquet, fichiers };
  }
  return { recupere: false, raison: 'aucune copie avec jeton' };
}

/** Nom du paquet qui isole ce profil (appli lancée depuis une appli MSIX), sinon null. */
function paquetIsolant({ userData, localAppData }) {
  if (!userData || !localAppData) return null;
  const nom = `.sonde-profil-${process.pid}-${Date.now()}`;
  const sonde = path.join(userData, nom);
  try { fs.mkdirSync(userData, { recursive: true }); fs.writeFileSync(sonde, 'sonde'); } catch { return null; }
  try {
    for (const c of copiesVirtualisees(localAppData, [path.basename(userData)])) if (fs.existsSync(path.join(c.dossier, nom))) return c.paquet;
    return null;
  } finally { try { fs.unlinkSync(sonde); } catch {} }
}

module.exports = { recupererProfil, paquetIsolant, copiesVirtualisees, NE_PAS_COPIER };
