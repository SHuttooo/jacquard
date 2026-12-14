import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { existsSync } from 'node:fs';
import { verifierAcpAgy } from '../server/providers/agy-acp.mjs';

function binaireSimule(repondre, observer = () => {}) {
  return (bin, args, options, fini) => {
    observer({ bin, args, options });
    let contenu = '';
    return { stdin: new Writable({
      write(chunk, enc, cb) { contenu += chunk; cb(); },
      final(cb) {
        const lignes = contenu.trim().split('\n').map(l => JSON.parse(l));
        assert.equal(lignes.length, 1);
        assert.equal(lignes[0].method, 'initialize');
        assert.equal(lignes[0].params.protocolVersion, 1);
        assert.equal(lignes[0].params.clientCapabilities.terminal, false);
        assert.equal(lignes[0].params.clientCapabilities.fs.writeTextFile, false);
        setImmediate(() => fini(null, repondre(lignes[0].id)));
        cb();
      },
    }) };
  };
}

test('ACP initialise un profil isolé, sans prompt ni identité du compte', async () => {
  let dossier;
  const executer = binaireSimule(id => JSON.stringify({ jsonrpc: '2.0', id, result: {
    protocolVersion: 1, agentInfo: { version: 'test' }, agentCapabilities: { loadSession: true,
      _meta: { antigravity: { systemPrompt: { append: true } } } },
  } }), ({ bin, args, options }) => {
    assert.equal(bin, 'agy-fixture');
    assert.equal(args[0], 'acp');
    for (const flag of ['--stdio', '--sandbox', '--disable-telemetry', '--include-default-customizations=false']) {
      assert.ok(args.includes(flag));
    }
    dossier = options.cwd;
    assert.equal(options.env.HOME, dossier);
    assert.equal(options.env.GOOGLE_APPLICATION_CREDENTIALS, undefined);
    assert.equal(args[args.indexOf('--gemini-dir') + 1], dossier);
    assert.equal(existsSync(dossier), true);
  });
  assert.deepEqual(await verifierAcpAgy('agy-fixture', { executer }),
    { ok: true, version: 1, version_agent: 'test', reprise: true, instructions: true });
  assert.equal(existsSync(dossier), false);
});

test('Une version différente, une sortie vide ou un mauvais identifiant ne confirment pas ACP v1', async () => {
  for (const sortie of ['', 'interrompu', '{"jsonrpc":"2.0","id":2,"result":{"protocolVersion":1}}',
    '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":2}}']) {
    const etat = await verifierAcpAgy('agy-fixture', { executer: binaireSimule(() => sortie) });
    assert.equal(etat.ok, false);
    assert.ok(etat.detail);
  }
});
