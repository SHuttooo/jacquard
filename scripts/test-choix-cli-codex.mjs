import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { creerDetecteurCodex } from '../server/providers/versions-codex.mjs';
import { createCodexCli } from '../server/providers/codex-cli.mjs';

const env = { PATH: 'outils;autres', ProgramFiles: 'Program Files', LOCALAPPDATA: 'local' };
const store = join(env.ProgramFiles, 'WindowsApps', 'OpenAI.Codex_1_x64__id', 'app', 'resources', 'codex.exe');
const local = join('local','OpenAI','Codex','bin','recent','codex.exe');
const premier = join('outils','codex.exe'), second = join('autres','codex.exe');
const versions = new Map([[premier,'0.9.4'],[second,'0.177.3-alpha.10'],[store,'0.177.3'],[local,'0.167.0-alpha']]);
let lectures = 0, mtime = 1;
const detecter = creerDetecteurCodex({
  env, windows:true,
  lister: dir => dir.endsWith('WindowsApps') ? ['Autre', 'OpenAI.Codex_1_x64__id'] : ['recent'],
  stat: p => versions.has(p) ? {mtimeMs: p === local ? 100 : p === store ? mtime : 1, isFile:()=>true} : null,
  executer: async (p,args,options) => {
    assert.deepEqual(args,['--version']);
    assert.ok(options.windowsHide && options.timeout > 0 && options.timeout <= 3000);
    lectures++;
    return {stdout:'codex-cli ' + versions.get(p)};
  },
});
const [a,b] = await Promise.all([detecter('auto'), detecter('auto')]);
assert.equal(a.chemin_cli,store,'Le Store stable prime sur PATH pré-version et fichier local récent');
assert.deepEqual(a,b);
assert.equal(a.version_cli,'0.177.3');
assert.equal(lectures,4,'Une seule sonde par chemin et mtime, même en concurrence');
mtime++;
versions.set(store,'0.177.3-alpha.2');
assert.equal((await detecter('auto')).chemin_cli,second,'Ordre numérique des identifiants de pré-version');
assert.equal(lectures,5,'Seul le fichier modifié est relu');
mtime++;
versions.set(store,'inconnue');
assert.equal((await detecter('auto')).chemin_cli,second,'Une version illisible ne gagne pas');
console.log('Choix Codex, semver, sondes et cache OK');

test('Windows avec uniquement le lanceur npm codex.cmd', async () => {
  const dir = mkdtempSync(join(tmpdir(),'npm & codex-'));
  try {
    const chemin_cli = join(dir,'codex.cmd');
    writeFileSync(chemin_cli,'@if "%1"=="--version" echo codex-cli 0.180.0\r\n@if "%1 %2"=="login status" echo Logged in using ChatGPT\r\n');
    const windows = process.platform === 'win32';
    const npm = creerDetecteurCodex({windows:true, env:{PATH:dir}, lister:()=>[],
      executer:windows ? undefined : async()=>({stdout:'codex-cli 0.180.0'})});
    assert.deepEqual(await npm('auto'),{chemin_cli,version_cli:'0.180.0'});
    if (windows) {
      const cli = createCodexCli({isolement:false},{profil:{home:dir},detecter:npm,publication:()=>({})});
      assert.equal((await cli.status()).ok,true,'Le lanceur npm accepte aussi la sonde de connexion');
    }
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('Une sonde expirée est réessayée sans changement du fichier', async () => {
  let t = 0, essais = 0;
  const sonder = creerDetecteurCodex({windows:false,env:{PATH:'bin'},maintenant:()=>t,
    stat:()=>({mtimeMs:1,mode:0o755,isFile:()=>true}),
    executer:async()=>{
      if (++essais === 1) throw Error('timeout');
      return {stdout:'codex-cli 0.180.1'};
    }});
  assert.equal((await sonder()).version_cli,null);
  await sonder();
  assert.equal(essais,1);
  t += 30000;
  assert.equal((await sonder()).version_cli,'0.180.1');
  t += 60000;
  await sonder();
  assert.equal(essais,2,'Un succès reste en cache');
});
