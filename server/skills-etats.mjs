// État des skills et des rôles (module « Skills et rôles », 07/12) : activée / désactivée, « à relire » (import ou
// proposition en attente de la validation de l’utilisateur), étoiles données à la main, petites infos (source, empreinte).
// Une skill ou un rôle DÉSACTIVÉ n'est plus donné aux agents : ni dans les listes (lire_skill, bibliotheque,
// chercher_skill, contexte), ni dans le dossier de plugins de Claude (--plugin-dir filtré), ni pour lancer_fil.
// Rien n'est effacé : réactiver d'un clic. Sans base (tests unitaires), l'état vit en mémoire.
//
// Fichier miroir <data>/competences/.inactifs.json : lu par le serveur MCP (processus à part, sans base) pour ne pas
// proposer un rôle désactivé dans lancer_fil. Le dossier data/competences est protégé (config/protege.yaml) : un agent
// ne peut pas l'écrire.
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';

export const TYPES = ['skill', 'role'];
export const STATUTS = [null, 'a_relire', 'refuse'];

export function createEtats(db, { fichier = null, maintenant = () => new Date().toISOString() } = {}) {
  let base = false;
  try { db.raw.exec(`CREATE TABLE IF NOT EXISTS skills_etats (type TEXT NOT NULL, nom TEXT NOT NULL, actif INTEGER NOT NULL DEFAULT 1, statut TEXT,
    etoiles INTEGER, info TEXT, maj_le TEXT, par TEXT, PRIMARY KEY (type, nom))`); base = true; } catch {}
  const mem = new Map();
  let version = 0;
  const cle = (type, nom) => `${type}|${nom}`;
  const lireLigne = (type, nom) => {
    if (!base) return mem.get(cle(type, nom)) || null;
    try { return db.raw.prepare(`SELECT * FROM skills_etats WHERE type = ? AND nom = ?`).get(type, String(nom)) || null; } catch { return null; }
  };
  const decoder = l => {
    let info = {}; try { info = l?.info ? (typeof l.info === 'string' ? JSON.parse(l.info) : l.info) : {}; } catch {}
    return { actif: l ? !!l.actif : true, statut: l?.statut || null, etoiles: l?.etoiles ?? null, info: info || {}, maj_le: l?.maj_le || null, par: l?.par || null };
  };
  /** État d'une skill ou d'un rôle (défaut : activé, aucun statut). */
  const lire = (type, nom) => decoder(lireLigne(type, nom));
  function miroir() {
    if (!fichier) return;
    try {
      mkdirSync(dirname(fichier), { recursive: true });
      const t = `${fichier}.tmp-${process.pid}`;
      writeFileSync(t, JSON.stringify({ skills: [...inactifs('skill')], roles: [...inactifs('role')], le: maintenant() }));
      renameSync(t, fichier);
    } catch {}
  }
  /** Règle l'état (champs donnés seulement ; info fusionnée). → état */
  function regler(type, nom, { actif, statut, etoiles, info, par = 'proprio' } = {}) {
    if (!TYPES.includes(type)) throw new Error('type : skill ou role');
    nom = String(nom || '').trim(); if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(nom)) throw new Error('nom invalide');
    if (statut !== undefined && !STATUTS.includes(statut)) throw new Error('statut : a_relire, refuse ou rien');
    if (etoiles !== undefined && etoiles !== null && !(Number.isInteger(etoiles) && etoiles >= 1 && etoiles <= 5)) throw new Error('étoiles : 1 à 5');
    const a = decoder(lireLigne(type, nom));
    const n = { actif: actif === undefined ? a.actif : !!actif, statut: statut === undefined ? a.statut : statut, etoiles: etoiles === undefined ? a.etoiles : etoiles,
      info: info === undefined ? a.info : { ...a.info, ...info }, maj_le: maintenant(), par: String(par || '').slice(0, 80) };
    if (base) db.raw.prepare(`INSERT OR REPLACE INTO skills_etats(type, nom, actif, statut, etoiles, info, maj_le, par) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(type, nom, n.actif ? 1 : 0, n.statut, n.etoiles, JSON.stringify(n.info || {}), n.maj_le, n.par);
    else mem.set(cle(type, nom), { ...n, actif: n.actif ? 1 : 0 });
    version++;
    if (a.actif !== n.actif) miroir();
    return lire(type, nom);
  }
  /** Noms désactivés d'un type (Set). */
  function inactifs(type) {
    if (!base) return new Set([...mem].filter(([k, v]) => k.startsWith(`${type}|`) && !v.actif).map(([k]) => k.slice(type.length + 1)));
    try { return new Set(db.raw.prepare(`SELECT nom FROM skills_etats WHERE type = ? AND actif = 0`).all(type).map(x => x.nom)); } catch { return new Set(); }
  }
  /** Tous les états connus d'un type : Map nom → état. */
  function tous(type) {
    const l = base ? (() => { try { return db.raw.prepare(`SELECT * FROM skills_etats WHERE type = ?`).all(type); } catch { return []; } })()
      : [...mem].filter(([k]) => k.startsWith(`${type}|`)).map(([k, v]) => ({ ...v, nom: k.slice(type.length + 1) }));
    return new Map(l.map(x => [x.nom, decoder(x)]));
  }
  const estActif = (type, nom) => lire(type, nom).actif;
  if (fichier && !existsSync(fichier)) miroir();
  return { lire, regler, inactifs, tous, estActif, version: () => version, miroir };
}

/** Rôles désactivés d'après le fichier miroir (serveur MCP, sans base). Pur hors lecture. → Set */
export function rolesInactifsFichier(fichier) {
  try { return new Set(JSON.parse(readFileSync(fichier, 'utf8')).roles || []); } catch { return new Set(); }
}
export const fichierInactifs = dataDir => join(dataDir, 'competences', '.inactifs.json');
