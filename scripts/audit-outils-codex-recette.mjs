// Audit de schéma sur un faux endpoint LOCAL. Ne constitue pas un tour réel.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
const bin = process.argv[2];
let obtenir;
const recu = new Promise(r => obtenir = r);
const faux = http.createServer((q, r) => { let corps = ''; q.on('data', b => corps += b); q.on('end', () => { try {
    obtenir(JSON.parse(corps));
}
catch { } r.writeHead(503, {
    'content-type': 'application/json'
}); r.end('{"error":{"message":"Audit local terminé"}}'); }); });
await new Promise(r => faux.listen(0, '127.0.0.1', r));
const port = faux.address().port;
const flags = ['--disable', 'apps', '--disable', 'plugins', '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'unified_exec_tty', '--disable', 'view_image', '--disable', 'image_generation'];
const args = [...flags, '-c', 'model_providers.auditlocal.name="Audit local sans compte"', '-c', `model_providers.auditlocal.base_url="http://127.0.0.1:${port}/v1"`, '-c', 'model_providers.auditlocal.wire_api="responses"', '-c', 'model_providers.auditlocal.requires_openai_auth=false', 'app-server', '--listen', 'stdio://'];
const enfant = spawn(bin, args, {
    env: {
        PATH: process.env.PATH, HOME: '/tmp/compte', CODEX_HOME: '/tmp/compte'
    }, stdio: ['pipe', 'pipe', 'pipe']
});
let erreur = '', numero = 0;
enfant.stderr.on('data', b => erreur += b);
const attentes = new Map();
const requete = (method, params) => new Promise((ok, ko) => { const id = ++numero; attentes.set(id, {
    ok, ko
}); enfant.stdin.write(JSON.stringify({
    id, method, params
}) + '\n'); });
const lignes = createInterface({
    input: enfant.stdout
});
lignes.on('line', l => { try {
    const m = JSON.parse(l);
    const a = attentes.get(m.id);
    if (a) {
        attentes.delete(m.id);
        m.error ? a.ko(Error(m.error.message)) : a.ok(m.result);
    }
}
catch { } });
const limite = setTimeout(() => enfant.kill('SIGKILL'), 15000);
try {
    await requete('initialize', {
        clientInfo: {
            name: 'audit-local', version: '1'
        }, capabilities: {}
    });
    enfant.stdin.write(JSON.stringify({
        method: 'initialized'
    }) + '\n');
    const thread = await requete('thread/start', {
        cwd: '/tmp/projet', sandbox: 'read-only', approvalPolicy: 'never', model: 'gpt-6.2-sol', modelProvider: 'auditlocal'
    });
    await requete('turn/start', {
        threadId: thread.thread.id, input: [{
                type: 'text', text: 'Audit local des outils, ne fais rien.'
            }], effort: 'low'
    });
    const corps = await Promise.race([recu, new Promise((_, ko) => enfant.once('exit', () => ko(Error('Audit local sans schéma : ' + erreur.slice(-500)))))]);
    assert.equal(corps.model, 'gpt-6.2-sol');
    assert.ok(Array.isArray(corps.input), 'Requête Responses attendue');
    assert.ok(corps.tools === undefined || Array.isArray(corps.tools));
    const noms = (corps.tools || []).map(t => t.name || t.function?.name || t.type);
    assert.equal(noms.some(n => /shell|exec|read_|image|file|apply_patch|web_search|browser/i.test(n)), false, 'Outils natifs hors plan : ' + noms.join(','));
    console.log(JSON.stringify({
        auditLocal: true, aucunCompte: true, aucunFournisseurReel: true, noms, natifsLectureExecutionAbsents: true
    }));
}
finally {
    clearTimeout(limite);
    enfant.kill('SIGKILL');
    faux.closeAllConnections();
    faux.close();
}
