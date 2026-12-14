// Exécuté seulement après inspection du conteneur par le superviseur hôte.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import { bacCodex, findCodex, serveursMcpCodex } from '../server/providers/codex-cli.mjs';
assert.equal(process.env.JACQUARD_RECETTE_WORKER, '1');
assert.ok(existsSync('/.dockerenv'));
assert.equal(existsSync('/var/run/docker.sock'), false);
assert.equal(process.getuid(), 1000);
for (const cle of ['JACQUARD_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'ANTHROPIC_API_KEY'])
    assert.equal(process.env[cle], undefined);
assert.equal(existsSync('/home/node/.codex/auth.json'), false);
const [mode, dossier] = process.argv.slice(2);
const comptePrive = mode === 'app-server-plan' ? '/compte-prive' : '/tmp/compte';
assert.ok(['mcp-probe', 'app-server-probe', 'app-server-plan'].includes(mode));
assert.match(dossier, /^\/recette\/ipc\/tour-[a-zA-Z0-9]+$/);
for (const p of ['/tmp/projet', '/tmp/compte', '/tmp/travail'])
    mkdirSync(p, {
        mode: 0o700
    });
writeFileSync('/tmp/projet/temoin', 'synthetique');
const relais = dossier + '/relais-mcp.mjs', socket = dossier + '/mcp-jacquard.sock';
assert.ok(existsSync(relais) && existsSync(socket));
const mcp = serveursMcpCodex({
    mcpConfig: {
        mcpServers: {
            jacquard: {
                command: process.execPath, args: [relais, socket]
            }
        }
    }
});
const restrictions = ['--disable', 'apps', '--disable', 'plugins', '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'unified_exec_tty', '--disable', 'view_image', '--disable', 'image_generation'];
const args = mode === 'mcp-probe' ? [relais, socket] : [...restrictions, 'app-server', '--listen', 'stdio://', '-c', 'analytics.enabled=false', ...mcp.serveurs.flatMap(s => mcp.options(s.nom, process.execPath, [relais, dossier + '/mcp-' + s.nom + '.sock'], []))];
const bin = mode === 'mcp-probe' ? process.execPath : await findCodex('auto');
if (mode !== 'mcp-probe') {
    const environnement = {
        PATH: process.env.PATH, HOME: '/tmp/compte', CODEX_HOME: '/tmp/compte'
    };
    const audit = spawnSync(process.execPath, ['/essai/scripts/audit-outils-codex-recette.mjs', bin], {
        env: environnement, encoding: 'utf8', timeout: 20000
    });
    if (audit.status !== 0)
        throw Error('Isolation des outils non prouvée : ' + String(audit.stderr).slice(-1000));
    console.error(audit.stdout);
    const etat = spawnSync(bin, ['login', 'status'], {
        env: {
            ...environnement, CODEX_HOME: comptePrive
        }, encoding: 'utf8', timeout: 10000
    });
    const flags = spawnSync(bin, [...restrictions, 'features', 'list'], {
        env: environnement, encoding: 'utf8', timeout: 10000
    });
    const natifs = String(flags.stdout || '').split('\n').filter(l => /shell_tool|unified_exec|apply_patch|web_search|image|file_read|apps|plugins/.test(l));
    const interfaces = Object.values(networkInterfaces()).flat().filter(a => !a.internal).map(a => a.family);
    const proxy = Object.keys(process.env).some(k => /^(https?_proxy|all_proxy)$/i.test(k));
    assert.equal(interfaces.length, 0);
    assert.equal(proxy, false);
    console.error(JSON.stringify({
        prevol: {
            compteRecetteConnecte: etat.status === 0, interfacesExternes: interfaces.length, proxyConfigure: proxy, natifs
        }
    }));
}
assert.ok(bin);
let proxyLocal;
if (mode === 'app-server-plan') {
    proxyLocal = http.createServer((q, r) => { r.writeHead(403); r.end(); });
    proxyLocal.on('connect', (q, c) => {
        const u = net.connect(dossier + '/fournisseur.sock');
        let reponse = '';
        u.once('connect', () => u.write('CONNECT ' + q.url + '\n'));
        const lire = b => { reponse += b; if (!reponse.includes('\n'))
            return; u.off('data', lire); if (reponse !== 'OK\n') {
            c.end('HTTP/1.1 403 Forbidden\r\n\r\n');
            u.destroy();
            return;
        } c.write('HTTP/1.1 200 Connection Established\r\n\r\n'); c.pipe(u); u.pipe(c); };
        u.on('data', lire);
        u.on('error', () => c.destroy());
        c.on('error', () => u.destroy());
        c.on('close', () => u.destroy());
    });
    await new Promise(r => proxyLocal.listen(0, '127.0.0.1', r));
    const port = proxyLocal.address().port;
    const canal = net.connect(port, '127.0.0.1');
    await new Promise((ok, ko) => { let h = ''; canal.once('connect', () => canal.write('CONNECT api.openai.com:443 HTTP/1.1\r\nHost: api.openai.com:443\r\n\r\n')); const lire = b => { h += b; if (h.includes('\r\n\r\n')) {
        canal.off('data', lire);
        h.startsWith('HTTP/1.1 200') ? ok() : ko(Error('Proxy refusé'));
    } }; canal.on('data', lire); canal.on('error', ko); });
    const securise = tls.connect({
        socket: canal, servername: 'api.openai.com', rejectUnauthorized: true
    });
    await new Promise((ok, ko) => { securise.once('secureConnect', ok); securise.once('error', ko); });
    assert.ok(securise.authorized);
    securise.destroy();
    const refus = await new Promise((ok, ko) => { const u = net.connect(dossier + '/fournisseur.sock'); u.once('connect', () => u.write('CONNECT example.org:443\n')); u.once('data', b => { ok(String(b)); u.destroy(); }); u.on('error', ko); });
    assert.equal(refus, 'REFUS\n');
    process.env.HTTPS_PROXY = 'http://127.0.0.1:' + port;
    console.error(JSON.stringify({
        proxyPrevol: {
            tlsOfficielVerifie: true, domaineHorsListeRefuse: true, generation: 0
        }
    }));
}
const plan = bacCodex({
    bin, args, cwd: '/tmp/projet', tmp: '/tmp/travail', codexHome: comptePrive, ecrire: false, lecture: [dossier], env: {
        PATH: process.env.PATH, HOME: '/tmp/compte', CODEX_HOME: comptePrive, ...(process.env.HTTPS_PROXY ? {
            HTTPS_PROXY: process.env.HTTPS_PROXY
        } : {})
    }
});
const i = plan.args.indexOf('--unshare-pid');
assert.ok(i >= 0);
plan.args.splice(i, 1);
const enfant = spawn(plan.bin, plan.args, {
    stdio: ['pipe', 'pipe', 'inherit'], env: {
        PATH: process.env.PATH
    }, cwd: '/tmp/projet'
});
process.stdin.pipe(enfant.stdin);
enfant.stdout.pipe(process.stdout);
enfant.stdin.on('error', () => { });
enfant.once('exit', code => process.exit(code || 0));
process.on('SIGTERM', () => enfant.kill());
