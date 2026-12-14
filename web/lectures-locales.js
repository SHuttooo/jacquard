// Copies de lecture d'un compte connecté. IndexedDB évite la sérialisation synchrone
// de longues listes sur le fil de rendu. Une erreur de stockage laisse passer le réseau.
const SEMAINE = 7 * 86400000;
const MAX = 96;
export const CLE_COMPTE_LOCAL = 'jacquard-lectures-compte-v2';
const CLE_VERSION = 'jacquard-lectures-version-v2';
const CLE_CONFIDENTIALITE = 'jacquard-lectures-confidentialite-v2';
const CLE_SESSION = 'jacquard-lectures-hors-ligne';
const DUREE_HORS_LIGNE = 12 * 3600000;

export function autoriserHorsLigne(compte, revision) {
  ecrireEtat(CLE_SESSION, JSON.stringify({ compte, revision, expire: Date.now() + DUREE_HORS_LIGNE }));
}
export function retirerHorsLigne() { ecrireEtat(CLE_SESSION, ''); }

export async function ouvrirHorsLigne() {
  let s;
  try { s = JSON.parse(lireEtat(CLE_SESSION)); } catch {}
  if (!s?.compte?.[0] || !(s.expire > Date.now()) || lireEtat(CLE_COMPTE_LOCAL) !== JSON.stringify(s.compte)
      || lireEtat(CLE_CONFIDENTIALITE) !== s.revision) return null;
  return lecturesLocales(s.compte, s.revision);
}

function lireEtat(cle) { try { return localStorage.getItem(cle); } catch { return null; } }
function ecrireEtat(cle, valeur) { try { localStorage.setItem(cle, valeur); return true; } catch { return false; } }
let ouverture;
function base() {
  if (!ouverture) ouverture = new Promise((ok, ko) => {
    const r = indexedDB.open('jacquard-lectures-v1', 2);
    r.onupgradeneeded = () => {
      if (r.result.objectStoreNames.contains('vues')) r.result.deleteObjectStore('vues');
      r.result.createObjectStore('vues').createIndex('date', 'date');
    };
    r.onsuccess = () => {
      r.result.onversionchange = () => { r.result.close(); ouverture = null; };
      ok(r.result);
    };
    r.onerror = () => { ouverture = null; ko(r.error); };
    r.onblocked = () => { ouverture = null; ko(new Error('Ancien cache ouvert dans un autre onglet.')); };
  });
  return ouverture;
}
export async function lecturesLocales(compte, revision) {
  const identite = JSON.stringify(compte);
  const prefixe = identite + '/';
  let generation = 0;
  const actif = () => lireEtat(CLE_COMPTE_LOCAL) === identite;
  const version = () => actif() ? lireEtat(CLE_VERSION) : null;
  const lire = async chemin => {
    const v = version();
    if (!v) return;
    try {
      const db = await base();
      const entree = await new Promise((ok, ko) => {
        const r = db.transaction('vues').objectStore('vues').get(prefixe + chemin);
        r.onsuccess = () => ok(r.result);
        r.onerror = () => ko(r.error);
      });
      if (entree?.version === v && version() === v && Date.now() - entree.date < SEMAINE) return entree;
    } catch {}
  };
  const lister = async () => {
    const v = version();
    if (!v) return [];
    try {
      const db = await base();
      const vues = db.transaction('vues').objectStore('vues');
      const lignes = await new Promise((ok, ko) => {
        const liste = [], r = vues.openCursor(IDBKeyRange.bound(prefixe, prefixe + '\uffff'));
        r.onerror = () => ko(r.error);
        r.onsuccess = () => {
          const c = r.result;
          if (!c) { ok(liste); return; }
          if (c.value.version === v && Date.now() - c.value.date < SEMAINE) {
            liste.push({ chemin: c.key.slice(prefixe.length), ...c.value });
          }
          c.continue();
        };
      });
      return version() === v ? lignes : [];
    } catch { return []; }
  };
  const garder = async (chemin, valeur, v) => {
    try {
      const db = await base();
      if (!v || version() !== v) return;
      const tx = db.transaction('vues', 'readwrite');
      const s = tx.objectStore('vues');
      s.put({ valeur, date: Date.now(), version: v }, prefixe + chemin);
      const n = s.count();
      n.onsuccess = () => {
        let surplus = n.result - MAX;
        if (surplus <= 0) return;
        const c = s.index('date').openCursor();
        c.onsuccess = () => { if (c.result && surplus-- > 0) { c.result.delete(); c.result.continue(); } };
      };
      await new Promise(resolve => { tx.oncomplete = tx.onerror = tx.onabort = resolve; });
    } catch {}
  };
  const vider = async ({ tout = false } = {}) => {
    if (actif()) ecrireEtat(CLE_VERSION, `${Date.now()}:${++generation}:${Math.random()}`);
    try {
      const db = await base();
      const tx = db.transaction('vues', 'readwrite');
      const vues = tx.objectStore('vues');
      if (tout) vues.clear();
      else vues.delete(IDBKeyRange.bound(prefixe, prefixe + '\uffff'));
      await new Promise(resolve => { tx.oncomplete = tx.onabort = tx.onerror = resolve; });
    } catch {}
  };
  if (!actif() || lireEtat(CLE_CONFIDENTIALITE) !== revision) {
    // Révoquer les lectures des autres onglets avant d'effacer leurs anciennes copies.
    ecrireEtat(CLE_VERSION, '');
    if (!ecrireEtat(CLE_COMPTE_LOCAL, identite) || !ecrireEtat(CLE_CONFIDENTIALITE, revision)) return null;
    await vider({ tout: true });
  }
  return { lire, lister, garder, vider, version, actif, identite };
}
