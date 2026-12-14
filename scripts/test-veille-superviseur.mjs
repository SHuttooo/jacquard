import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, mkdirSync, rmdirSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const sh = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\sh.exe' : '/bin/sh';
const script = fileURLToPath(new URL('../deploy/nas/veille-superviseur.sh',import.meta.url)).replaceAll('\\','/');
const cwd = mkdtempSync(join(tmpdir(),'veille-superviseur-'));
const lire = nom => existsSync(join(cwd,nom)) ? readFileSync(join(cwd,nom),'utf8').trim().split('\n') : [];
try {
  assert.ok(existsSync(script),'La veille du superviseur existe');
  writeFileSync(join(cwd,'systemctl'), [
    '#!/bin/sh',
    'test "$XDG_RUNTIME_DIR" = "/run/user/$(id -u)" || exit 99',
    'test "$1" = --user || exit 98',
    'case "$2" in',
    '  show) if [ "$CHARGE" = bloque ]; then echo show >> blocages; exec /bin/sleep 30; fi; echo "$CHARGE" ;;',
    '  is-active) test "$ACTIF" = oui ;;',
    '  *) echo "$*" >> appels; exit "$RESULTAT" ;;',
    'esac',
  ].join('\n')+'\n',{mode:0o755});
  writeFileSync(join(cwd,'date'),'#!/bin/sh\nif [ "$1" = +%s ]; then echo "$TEMPS"; else echo "2026-12-13T10:00:00"; fi\n',{mode:0o755});
  function verifier(temps,CHARGE,ACTIF,RESULTAT='0',sansOutils=false) {
    const env = {...process.env,CHARGE,ACTIF,RESULTAT,TEMPS:String(temps),JACQUARD_JOURNAL_DIR:'.',JACQUARD_VEILLE_DIR:'.'};
    // Git Bash préfixe lui-même /usr/bin au PATH au démarrage.
    const chemin = sansOutils ? '$PWD' : '$PWD:$PATH';
    const r = spawnSync(sh,['-c',`export PATH="${chemin}"; . "$1"`,'veille',script],{cwd,env,windowsHide:true,encoding:'utf8',timeout:10000});
    assert.equal(r.status,0,r.error?.message || r.stderr);
    assert.equal(r.stdout+r.stderr,'','Veille silencieuse');
  }
  const action = ['--user daemon-reload','--user start superviseur-codex.service'];
  verifier(1000,'loaded','oui');
  assert.deepEqual(lire('appels'),[],'Aucune action si actif');
  assert.deepEqual(lire('veille-superviseur.log'),[]);
  verifier(1000,'not-found','oui');
  assert.deepEqual(lire('appels'),action,'Unité non chargée après montage tardif');
  verifier(1119,'loaded','non');
  assert.deepEqual(lire('appels'),action,'Aucune relance avant 120 s');
  mkdirSync(join(cwd,'.veille-superviseur.lock'));
  utimesSync(join(cwd,'.veille-superviseur.lock'),new Date(0),new Date(0));
  verifier(1120,'loaded','non');
  assert.deepEqual(lire('appels'),action,'Même ancien, le verrou concurrent reste en place');
  rmdirSync(join(cwd,'.veille-superviseur.lock'));
  verifier(1120,'loaded','non','1');
  verifier(1180,'loaded','non');
  assert.deepEqual(lire('appels'),[...action,...action],'Reprise à 120 s et temporisation même en échec');
  const log = lire('veille-superviseur.log');
  assert.equal(log.length,2,'Une ligne par action');
  assert.match(log[0],/^2026-12-13T10:00:00/);
  assert.match(log[1],/échec/);
  verifier(1240,'loaded','non','1');
  assert.equal(lire('appels').length,4,'Deux pannes consécutives espacent les tentatives à 240 s');
  verifier(1360,'loaded','non','1');
  assert.equal(lire('appels').length,6);
  verifier(1361,'loaded','oui');
  verifier(1500,'loaded','non');
  assert.equal(lire('appels').length,8,'Une reprise remet la temporisation à zéro');
  const maintenance = join(cwd,'.veille-superviseur.maintenance');
  writeFileSync(maintenance,'');
  verifier(5000,'loaded','non');
  assert.equal(lire('appels').length,8,'Arrêt volontaire respecté pendant la maintenance');
  rmSync(maintenance);
  verifier(5000,'loaded','non');
  assert.equal(lire('appels').length,10,'Reprise après maintenance');
  const service = readFileSync(new URL('../deploy/nas/superviseur-codex.service',import.meta.url),'utf8');
  assert.match(service,/^StartLimitIntervalSec=[1-9]\d+$/m);
  assert.match(service,/^StartLimitBurst=[1-9]\d*$/m);
  // PATH minimal sans flock ni timeout. Accélérer les secondes du compte à rebours.
  for (const outil of ['id','mkdir','rmdir','rm'])
    writeFileSync(join(cwd,outil),`#!/bin/sh\nPATH=/usr/bin:/bin exec ${outil} "$@"\n`,{mode:0o755});
  writeFileSync(join(cwd,'sleep'),'#!/bin/sh\nexec /bin/sleep 0.1\n',{mode:0o755});
  verifier(9000,'bloque','non','0',true);
  assert.deepEqual(lire('blocages'),['show']);
  assert.equal(lire('appels').length,10,'Un état indéterminé ne déclenche pas de relance');
  assert.ok(!existsSync(join(cwd,'.veille-superviseur.lock')),'Verrou libéré après expiration');
  verifier(9000,'loaded','non','0',true);
  assert.equal(lire('appels').length,12,'Repli POSIX opérationnel');

  writeFileSync(join(cwd,'flock'),'#!/bin/sh\necho "$*" >> verrous\ntest "$ACTIF" != occupe\n',{mode:0o755});
  writeFileSync(join(cwd,'timeout'),'#!/bin/sh\necho "$*" >> bornes\nshift 3\nexec "$@"\n',{mode:0o755});
  verifier(12000,'loaded','occupe');
  assert.deepEqual(lire('verrous'),['-n 9']);
  assert.deepEqual(lire('bornes'),[],'Aucune sonde si flock refuse le verrou');
  verifier(12000,'loaded','non');
  assert.deepEqual(lire('bornes').map(l=>l.split(' ').slice(0,6).join(' ')),
    ['show','is-active','daemon-reload','start'].map(cmd=>'-s KILL 10 systemctl --user '+cmd));
  assert.equal(lire('appels').length,14);
  console.log('Veille sh, activité, verrou, cadence, échec et journal OK');
} finally { rmSync(cwd,{recursive:true,force:true}); }
