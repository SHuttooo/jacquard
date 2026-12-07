// Version du schéma de la base (revue d'architecture, recommandation 12 ; amélioration autonome du 30/11).
//
// Jusqu'au 30/11, le schéma évoluait « à la volée » : CREATE TABLE IF NOT EXISTS et colonnes ajoutées au démarrage
// (addCol), dans db.mjs et dans une vingtaine de modules. C'est idempotent mais sans trace : rien ne dit quelle version
// de la base on a, ni si un retour arrière du code tombe sur une base plus récente.
//
// Désormais :
//   - PRAGMA user_version = numéro de la dernière migration appliquée ; table schema_migrations = l'historique (numéro,
//     nom, date, sauvegarde) ;
//   - les migrations sont NUMÉROTÉES ci-dessous et s'appliquent dans l'ordre, chacune dans une transaction ;
//   - avant toute migration qui change la base, une copie cohérente est faite (VACUUM INTO) dans
//     <dossier de la base>/sauvegardes-schema/ (les `garder` plus récentes sont gardées) ; en cas d'échec, rien n'est
//     appliqué (ROLLBACK), le démarrage s'arrête avec un message clair et le chemin de la sauvegarde ;
//   - au démarrage, une base PLUS RÉCENTE que le code (retour arrière) est signalée (alerte dans /api/sante) mais ne bloque
//     pas : le code ancien ignore les colonnes qu'il ne connaît pas, et le service doit pouvoir repartir.
// Migration 1 = la base historique (tout ce que le code crée déjà à la volée) : rien à changer, donc pas de sauvegarde.
// Pour la suite : ajouter { numero: 2, nom, appliquer(db) } (SQL qui n'est PAS déjà fait à la volée), jamais renuméroter.
import { mkdirSync, readdirSync, rmSync, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const MIGRATIONS = [
  { numero: 1, nom: 'base historique : tables et colonnes créées à la volée jusqu’au 30/11/2026', sauvegarde: false, appliquer: () => {} },
];

export const versionAttendue = (migrations = MIGRATIONS) => migrations.reduce((m, x) => Math.max(m, x.numero), 0);

function verifierListe(migrations) {
  const nums = migrations.map(m => m.numero);
  if (nums.some((n, i) => !Number.isInteger(n) || n < 1 || (i && n <= nums[i - 1]))) throw new Error('schéma : migrations mal numérotées (entiers croissants à partir de 1)');
}

/** Sauvegarde cohérente de la base avant migration. Rend le chemin de la copie. */
export function sauvegarder(db, chemin, { avant, apres, garder = 5 } = {}) {
  const dir = join(dirname(chemin), 'sauvegardes-schema');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const f = join(dir, `jacquard-v${avant}-vers-v${apres}-${stamp}.db`);
  if (existsSync(f)) rmSync(f);
  db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`);
  // Ménage : les `garder` plus récentes.
  const l = readdirSync(dir).filter(n => /^jacquard-v\d+-vers-v\d+-.*\.db$/.test(n)).map(n => ({ n, t: statSync(join(dir, n)).mtimeMs })).sort((a, b) => b.t - a.t);
  for (const x of l.slice(garder)) { try { rmSync(join(dir, x.n)); } catch {} }
  return f;
}

/**
 * Vérifie la version de la base et applique les migrations en attente. Appelé par openDb, après la création à la volée.
 * @returns {{ version, attendue, appliquees: number[], sauvegarde: string|null, alerte: string|null, historique: object[] }}
 */
export function migrerSchema(db, { chemin, migrations = MIGRATIONS, garder = 5, journal = m => console.log(m) } = {}) {
  verifierListe(migrations);
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (numero INTEGER PRIMARY KEY, nom TEXT NOT NULL, applique_le TEXT NOT NULL, sauvegarde TEXT)`);
  const lire = () => Number(db.prepare('PRAGMA user_version').get().user_version || 0);
  const attendue = versionAttendue(migrations);
  let version = lire();
  const etat = { version, attendue, appliquees: [], sauvegarde: null, alerte: null };
  if (version > attendue) {
    etat.alerte = `base en version ${version}, ce code connaît jusqu’à ${attendue} (retour arrière du code ?) : aucune migration ; le service tourne, les nouveautés de la base sont ignorées`;
    journal(`Schéma : ${etat.alerte}`);
  }
  const enAttente = migrations.filter(m => m.numero > version);
  if (enAttente.length) {
    const memoire = !chemin || chemin === ':memory:';
    if (!memoire && enAttente.some(m => m.sauvegarde !== false) && version > 0) {
      etat.sauvegarde = sauvegarder(db, chemin, { avant: version, apres: enAttente.at(-1).numero, garder });
      journal(`Schéma : sauvegarde avant migration → ${etat.sauvegarde}`);
    }
    for (const m of enAttente) {
      db.exec('BEGIN IMMEDIATE');
      try {
        m.appliquer(db);
        db.prepare(`INSERT OR REPLACE INTO schema_migrations(numero, nom, applique_le, sauvegarde) VALUES (?, ?, ?, ?)`).run(m.numero, m.nom, new Date().toISOString(), etat.sauvegarde);
        db.exec(`PRAGMA user_version = ${Number(m.numero)}`);
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch {}
        throw new Error(`schéma : la migration ${m.numero} (${m.nom}) a échoué, rien n’est appliqué : ${e.message}${etat.sauvegarde ? ` (sauvegarde d’avant : ${etat.sauvegarde})` : ''}`);
      }
      etat.appliquees.push(m.numero);
    }
    version = lire();
    etat.version = version;
    journal(`Schéma : base en version ${version} (migrations ${etat.appliquees.join(', ')})`);
  }
  etat.historique = db.prepare('SELECT numero, nom, applique_le, sauvegarde FROM schema_migrations ORDER BY numero').all().map(r => ({ ...r }));
  return etat;
}
