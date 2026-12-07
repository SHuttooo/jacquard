// Version du schéma de la base (server/schema-version.mjs) : migrations numérotées, sauvegarde avant, vérifiée au démarrage.
import { mkdtempSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../server/db.mjs';
import { MIGRATIONS, migrerSchema, versionAttendue } from '../server/schema-version.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-schema-'));
const chemin = join(dir, 'jacquard.db');
const sauvegardes = () => existsSync(join(dir, 'sauvegardes-schema')) ? readdirSync(join(dir, 'sauvegardes-schema')) : [];
const colonnes = (db, t) => db.raw.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
try {
  // 1. Base neuve : version = dernière migration connue, historique, pas de sauvegarde (rien à protéger).
  let db = openDb(chemin);
  check('Base neuve : version attendue', db.schema.version === versionAttendue() && db.schema.attendue === versionAttendue(), JSON.stringify(db.schema));
  check('Base neuve : historique des migrations', db.schema.historique.length === MIGRATIONS.length && db.schema.historique[0].numero === 1);
  check('Base neuve : aucune sauvegarde', !db.schema.sauvegarde && sauvegardes().length === 0);
  db.raw.close();

  // 2. Redémarrage : rien à faire.
  db = openDb(chemin);
  check('Redémarrage : aucune migration rejouée', db.schema.appliquees.length === 0 && !db.schema.alerte, JSON.stringify(db.schema));
  db.raw.prepare(`INSERT INTO projects(id, name, kind, created_at) VALUES ('p1', 'Projet 1', 'general', ?)`).run(new Date().toISOString());
  db.raw.close();

  // 3. Nouvelle migration : sauvegarde AVANT, puis appliquée, version montée.
  const M2 = [...MIGRATIONS, { numero: 2, nom: 'essai : colonne projects.essai', appliquer: d => d.exec(`ALTER TABLE projects ADD COLUMN essai TEXT`) }];
  db = openDb(chemin, { migrations: M2 });
  check('Migration 2 appliquée, version 2', db.schema.version === 2 && db.schema.appliquees.join() === '2' && colonnes(db, 'projects').includes('essai'), JSON.stringify(db.schema));
  check('Sauvegarde faite avant la migration', !!db.schema.sauvegarde && sauvegardes().length === 1 && /jacquard-v1-vers-v2-/.test(db.schema.sauvegarde), JSON.stringify(sauvegardes()));
  const copie = new DatabaseSync(db.schema.sauvegarde, { readOnly: true });
  const vc = copie.prepare('PRAGMA user_version').get().user_version, pc = copie.prepare(`SELECT COUNT(*) n FROM projects WHERE id = 'p1'`).get().n;
  const cc = copie.prepare('PRAGMA table_info(projects)').all().map(c => c.name);
  copie.close();
  check('La sauvegarde est la base d’AVANT (v1, données présentes, sans la colonne)', vc === 1 && pc === 1 && !cc.includes('essai'), JSON.stringify({ vc, pc }));
  check('Historique : migration 2 avec le chemin de la sauvegarde', db.schema.historique.find(h => h.numero === 2)?.sauvegarde === db.schema.sauvegarde);
  db.raw.close();

  // 4. Migration qui échoue : rien d'appliqué, message clair avec la sauvegarde, version inchangée.
  const M3 = [...M2, { numero: 3, nom: 'essai qui casse', appliquer: d => { d.exec(`ALTER TABLE projects ADD COLUMN moitie TEXT`); throw new Error('panne simulée'); } }];
  let err = null; try { openDb(chemin, { migrations: M3 }); } catch (e) { err = e; }
  check('Migration en échec : démarrage arrêté avec un message clair', err && /migration 3/.test(err.message) && /rien n’est appliqué/.test(err.message) && /sauvegarde d’avant/.test(err.message), err?.message);
  db = openDb(chemin, { migrations: M2 });
  check('… version toujours 2, aucune moitié de migration', db.schema.version === 2 && !colonnes(db, 'projects').includes('moitie'), JSON.stringify(db.schema));
  db.raw.close();

  // 5. Retour arrière du code : base plus récente que le code → alerte, pas de blocage, rien de touché.
  db = openDb(chemin);
  check('Base plus récente que le code : alerte sans blocage', db.schema.version === 2 && db.schema.attendue === 1 && /retour arrière/.test(db.schema.alerte || ''), JSON.stringify(db.schema));
  db.raw.close();

  // 6. Numérotation contrôlée, et ménage des sauvegardes.
  let e2 = null; try { migrerSchema(new DatabaseSync(':memory:'), { migrations: [{ numero: 2, nom: 'a', appliquer() {} }, { numero: 2, nom: 'b', appliquer() {} }] }); } catch (e) { e2 = e; }
  check('Migrations mal numérotées : refusées', /mal numérotées/.test(e2?.message || ''));
  const mem = migrerSchema(new DatabaseSync(':memory:'), {});
  check('Base en mémoire : migrée sans sauvegarde', mem.version === versionAttendue() && !mem.sauvegarde);
  let suite = M2;
  for (let n = 3; n <= 9; n++) { suite = [...suite, { numero: n, nom: `essai ${n}`, appliquer() {} }]; const d = new DatabaseSync(chemin); migrerSchema(d, { chemin, migrations: suite, garder: 3, journal() {} }); d.close(); }
  check('Sauvegardes : seules les 3 plus récentes sont gardées', sauvegardes().length === 3, JSON.stringify(sauvegardes()));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
