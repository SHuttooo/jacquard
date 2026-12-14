import assert from 'node:assert/strict';
import { test } from 'node:test';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { createAgyCli } from '../server/providers/agy-cli.mjs';
import { createClaudeCli } from '../server/providers/claude-cli.mjs';
import { createMistralVibe } from '../server/providers/mistral-vibe.mjs';

for (const creer of [createAgyCli, createClaudeCli, createMistralVibe]) {
  test(creer.name + ' conserve la sonde la plus récente', async t => {
    const f = creer({commande:process.execPath});
    const finir = [];
    if (creer === createClaudeCli) {
      const simulation = t.mock.method(childProcess,'execFile',(_bin,_args,_opts,cb)=>{
        finir.push(detail=>cb(null,detail));
      });
      syncBuiltinESMExports();
      t.after(()=>{ simulation.mock.restore(); syncBuiltinESMExports(); });
    } else {
      f._status = () => new Promise(ok=>finir.push(detail=>ok({detail})));
    }
    const ancienne = f.status(), recente = f.status({rafraichir:true});
    finir[1]('récent');
    await recente;
    finir[0]('ancien');
    await ancienne;
    assert.equal((await f.status()).detail,'récent');
  });
}
