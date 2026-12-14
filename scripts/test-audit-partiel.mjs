import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dossier = mkdtempSync(join(tmpdir(), 'audit-nas-'));

try {
  const audit = readFileSync(new URL('./audit-autonomie-nas.sh', import.meta.url), 'utf8')
    .replace('base=/volume1/docker/apps/jacquard', 'base=$AUDIT_TEST_DIR')
    .replace("'/app/data/jacquard.db'", 'process.env.AUDIT_TEST_DB');

  writeFileSync(join(dossier, 'timeout'), `#!/bin/sh
shift
case "$1 $2" in
  'git -C') printf 'revision-test\\n' ;;
  'docker inspect') printf 'running/healthy\\n' ;;
  'docker exec') exec "$AUDIT_TEST_NODE" --no-warnings - ;;
  'systemctl --user') printf 'chantiers.json\\n' ;;
  *) exit 99 ;;
esac
`, { mode: 0o700 });

  const base = join(dossier, 'runs.db');
  const db = new DatabaseSync(base);
  try {
    db.exec('CREATE TABLE runs (provider TEXT, kind TEXT, started_at TEXT, ok INTEGER, erreur TEXT)');
    const ajouter = db.prepare("INSERT INTO runs VALUES ('codex', ?, ?, ?, ?)");
    const recent = new Date(Date.now() - 3_600_000).toISOString();
    const ancien = new Date(Date.now() - 25 * 3_600_000).toISOString();

    for (const [observations, tacheObservee, attendu, detail] of [
      [[1, 0], false, 'degrade', 'succes_partiel 1/2 bwrap=1'],
      [[0], true, 'degrade', 'aucun_succes 0/1 bwrap=1'],
      [[], true, 'partiel', 'non_observe'],
      [[1], true, 'observe', 'succes 1/1 bwrap=0'],
    ]) {
      db.exec('DELETE FROM runs');
      ajouter.run('chat', ancien, 0, 'bwrap');
      for (const ok of observations) ajouter.run('chat', recent, ok, ok ? null : 'bwrap');
      if (tacheObservee) ajouter.run('tache', recent, 1, null);
      for (const fonction of ['verification', 'contexte_projet']) {
        ajouter.run(fonction, recent, 1, null);
      }

      const resultat = spawnSync('sh', [], {
        input: audit,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: dossier + delimiter + process.env.PATH,
          AUDIT_TEST_DIR: dossier,
          AUDIT_TEST_DB: base,
          AUDIT_TEST_NODE: process.execPath,
        },
      });
      assert.ifError(resultat.error);
      const lignes = resultat.stdout.trimEnd().split('\n');
      assert.ok(lignes.includes(`codex_24h_chat=${detail}`), resultat.stdout);
      assert.ok(lignes.includes(`historique_codex=${attendu}`), resultat.stdout);
    }
  } finally {
    db.close();
  }
} finally {
  rmSync(dossier, { recursive: true, force: true });
}

console.log('Historique NAS vérifié hors réseau.');
