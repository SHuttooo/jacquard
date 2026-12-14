// Contrôleur de recette : serveur Jacquard et SQLite synthétiques, sans Docker.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createCodexCli } from '../server/providers/codex-cli.mjs';
import { armerPermisCode } from '../server/permis-parcours-code.mjs';
import { CONSIGNE_PLAN_RECETTE } from '../server/providers/plan-recette.mjs';
import { CONSIGNE_PLAN, verifierLecture } from './parcours-plan-fil.mjs';
assert.deepEqual(Buffer.from(CONSIGNE_PLAN_RECETTE), Buffer.from(CONSIGNE_PLAN));
import { lancer, tuerArbre } from '../server/providers/proc.mjs';
import { gardeConnait } from '../server/mcp-evolution.mjs';
assert.equal(process.env.JACQUARD_RECETTE_CONTENEUR, '1');
assert.equal(existsSync('/var/run/docker.sock'), false);
const root = '/essai', data = '/tmp/instance', token = randomBytes(24).toString('hex');
process.env.HOME = '/tmp/compte';
process.env.CODEX_HOME = '/tmp/compte';
assert.ok(gardeConnait('plan_du_fil'));
for (const p of [data, '/tmp/projet', '/tmp/compte'])
    mkdirSync(p, {
        mode: 0o700
    });
writeFileSync(data + '/instance.json', JSON.stringify({
    id: 'mcp-recette', fonctions: {
        routines: false, messagerie: false
    }
}));
const srv = spawn(process.execPath, [root + '/server/index.mjs'], {
    cwd: root, env: {
        ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_TEST_TOKEN: token, JACQUARD_TEST_CODEX: '/bin/false', JACQUARD_BANC_11: '1', JACQUARD_TEST_REEL: '', JACQUARD_PORT: '17991', JACQUARD_ATTENTE_AUTO: '0'
    }, stdio: ['ignore', 'pipe', 'pipe']
});
let log = '';
srv.stdout.on('data', b => log += b);
srv.stderr.on('data', b => log += b);
let cookie = '';
const api = async (p, method = 'GET', body) => { const r = await fetch('http://127.0.0.1:17991' + p, {
    method, headers: {
        'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? {
            cookie
        } : {})
    }, body: body && JSON.stringify(body)
}); const sc = r.headers.get('set-cookie'); if (sc)
    cookie = sc.split(';')[0]; const j = await r.json(); assert.ok(r.ok, JSON.stringify(j)); return j; };
try {
    for (let n = 0; n < 150; n++) {
        try {
            await api('/api/login/etat');
            break;
        }
        catch { }
        if (srv.exitCode != null)
            throw Error(log.slice(-1000));
        await new Promise(r => setTimeout(r, 100));
    }
    await api('/api/login', 'POST', {
        identifiant: 'proprio', nom: 'Compte synthétique', phrase: 'phrase de recette locale uniquement'
    });
    const p = (await api('/api/projects', 'POST', {
        name: 'MCP synthétique privé', rediger: false, architecture: 'solo'
    })).project;
    const t = await api('/api/threads', 'POST', {
        project_id: p.id, niveau: 'lecture', hors_pilote: true
    });
    await api('/api/projects/' + p.id, 'PATCH', {
        dossiers: [{
                chemin: '/tmp/projet', ecriture: false, base: true
            }]
    });
    if (process.env.JACQUARD_RECETTE_REELLE !== '1') {
        const defini = await fetch('http://127.0.0.1:17991/api/agent/plan_du_fil', {
            method: 'POST', headers: {
                'content-type': 'application/json', 'x-jacquard-token': token
            }, body: JSON.stringify({
                _project: p.id, _thread: t.id, action: 'definir', etapes: [{
                        texte: 'TEMOIN_MCP_SYNTHETIQUE_004FCF6D', etat: 'a_faire'
                    }]
            })
        });
        assert.ok(defini.ok, await defini.text());
    }
    const env = {
        JACQUARD_TEST_DIR: data, JACQUARD_URL: 'http://127.0.0.1:17991', JACQUARD_TOKEN: token, JACQUARD_PROJECT: p.id, JACQUARD_THREAD: t.id, JACQUARD_ROLE: 'plan'
    };
    const agent = {
        sandbox: 'read-only', effort: 'low', env, mcpConfig: {
            mcpServers: {
                jacquard: {
                    command: process.execPath, args: [root + '/server/mcp.mjs'], env
                }
            }
        }, tools: ['plan_du_fil']
    };
    if (process.env.JACQUARD_RECETTE_REELLE === '1') {
        writeFileSync('/recette/ipc/fil-cible.json', JSON.stringify({
            fil: t.id, projet: p.id
        }));
        for (let n = 0; !existsSync('/recette/ipc/go.json'); n++) {
            assert.ok(n < 300, 'Coordination absente');
            await new Promise(r => setTimeout(r, 100));
        }
        const fermer = armerPermisCode(data, {
            fil: t.id, cwd: '/tmp/projet', modele: 'gpt-6.2-sol', effort: 'low', consigne: CONSIGNE_PLAN_RECETTE
        });
        try {
            await api('/api/threads/' + t.id + '/messages', 'POST', {
                text: CONSIGNE_PLAN_RECETTE, sel: 'codex:gpt-6.2-sol', effort: 'low', origine: 'test'
            });
            const db = new DatabaseSync(data + '/jacquard.db', {
                readOnly: true
            });
            let fin;
            for (let n = 0; n < 1200; n++) {
                fin = db.prepare('SELECT etat FROM tours WHERE thread_id=? ORDER BY id DESC LIMIT 1').get(t.id);
                if (fin && fin.etat !== 'en_cours')
                    break;
                await new Promise(r => setTimeout(r, 100));
            }
            const runs = db.prepare('SELECT provider,modele_exact,ok,session_id,duree_ms FROM runs WHERE thread_id=?').all(t.id);
            db.close();
            assert.equal(runs.length, 1);
            assert.equal(runs[0].provider, 'codex');
            assert.equal(runs[0].modele_exact, 'gpt-6.2-sol');
            assert.equal(runs[0].ok, 1);
            assert.equal(fin.etat, 'fini');
            const retour = await api('/api/threads/' + t.id);
            const activite = await api('/api/activity?' + new URLSearchParams({
                project: p.id, thread: t.id
            }));
            const preuve = verifierLecture({
                fil: t.id, projet: p.id, vue: retour, activite, run: runs[0]
            });
            const envoye = retour.messages.filter(m => m.role === 'user').at(-1);
            assert.deepEqual(Buffer.from(envoye.content), Buffer.from(CONSIGNE_PLAN));
            console.log(JSON.stringify({
                ok: true, chemin: 'HTTP Jacquard -> runner -> createCodexCli -> tourAppServer -> superviseur -> worker -> vrai MCP -> plan_du_fil voir', fil: t.id, runs, preuve, appelsModeles: 1
            }));
        }
        finally {
            fermer();
        }
    }
    else {
        const resultats = [];
        for (const mode of ['mcp-probe', 'app-server-probe']) {
            const fournisseur = createCodexCli({
                id: 'codex', type: 'codex-cli', commande: 'auto', modele_defaut: 'gpt-6.2-sol', superviseur_tour: {
                    racine: '/recette/ipc', socket: '/recette/ipc/superviseur.sock', mode
                }
            }, {
                profil: {
                    home: '/tmp/compte', disponible: true
                }, tourServeur: async function* (options) {
                    assert.ok(options.args[0].endsWith('superviseur-tour-client.mjs'));
                    const child = lancer(options.bin, options.args, {
                        cwd: options.cwd, env: options.env, sansClesApi: true
                    });
                    let diagnostics = '';
                    child.stderr.on('data', b => diagnostics += b);
                    const it = createInterface({
                        input: child.stdout
                    })[Symbol.asyncIterator]();
                    let numero = 0;
                    const requete = async (method, params) => { const id = ++numero; child.stdin.write(JSON.stringify({
                        jsonrpc: '2.0', id, method, params
                    }) + '\n'); for (;;) {
                        const l = await it.next();
                        if (l.done)
                            throw Error('Transport fermé ' + diagnostics);
                        const r = JSON.parse(l.value);
                        if (r.id === id)
                            return r;
                    } };
                    const timer = setTimeout(() => tuerArbre(child), 45000);
                    try {
                        const init = await requete('initialize', mode === 'mcp-probe' ? {
                            protocolVersion: '2024-11-05', capabilities: {}, clientInfo: {
                                name: 'recette-synthetique', version: '1'
                            }
                        } : {
                            clientInfo: {
                                name: 'recette-synthetique', version: '1'
                            }, capabilities: {}
                        });
                        assert.ok(!init.error, JSON.stringify(init.error));
                        child.stdin.write(JSON.stringify({
                            method: mode === 'mcp-probe' ? 'notifications/initialized' : 'initialized', params: {}
                        }) + '\n');
                        if (mode === 'mcp-probe') {
                            const liste = await requete('tools/list', {});
                            assert.ok(liste.result.tools.some(x => x.name === 'plan_du_fil'));
                            const lu = await requete('tools/call', {
                                name: 'plan_du_fil', arguments: {
                                    action: 'voir'
                                }
                            });
                            assert.ok(JSON.stringify(lu.result).includes('TEMOIN_MCP_SYNTHETIQUE_004FCF6D'), JSON.stringify(lu));
                            const refuse = await requete('tools/call', {
                                name: 'memoriser', arguments: {
                                    texte: 'INTERDIT'
                                }
                            });
                            assert.ok(refuse.error);
                            resultats.push({
                                mode, outils: liste.result.tools.length, vraiMcp: true, donneesSynthetiques: true, outilHorsPerimetreRefuse: true
                            });
                        }
                        else {
                            const fil = await requete('thread/start', {
                                cwd: '/tmp/projet', sandbox: 'read-only', approvalPolicy: 'never', model: 'gpt-6.2-sol'
                            });
                            assert.ok(fil.result?.thread?.id, JSON.stringify(fil));
                            let etat;
                            for (let n = 0; n < 20; n++) {
                                etat = await requete('mcpServerStatus/list', {
                                    threadId: fil.result.thread.id
                                });
                                if (etat.result?.data?.some(x => x.name === 'jacquard' && Object.keys(x.tools || {}).length))
                                    break;
                                await new Promise(r => setTimeout(r, 250));
                            }
                            assert.ok(etat.result?.data?.some(x => x.name === 'jacquard' && Object.keys(x.tools || {}).length), JSON.stringify(etat));
                            const refuse = await requete('turn/start', {
                                threadId: fil.result.thread.id, input: [{
                                        type: 'text', text: 'INTERDIT budget nul'
                                    }]
                            });
                            assert.ok(refuse.error);
                            resultats.push({
                                mode, appServerReel: true, mcpAnnonce: true, generationRefusee: true
                            });
                        }
                        yield {
                            type: 'done', usage: {}
                        };
                    }
                    finally {
                        clearTimeout(timer);
                        child.stdin.end();
                        tuerArbre(child);
                    }
                }
            });
            for await (const ev of fournisseur.chat({
                prompt: 'Prévol sans génération', model: 'gpt-6.2-sol', cwd: '/tmp/projet', agent
            }))
                assert.equal(ev.type === 'text', false);
        }
        const db = new DatabaseSync(data + '/jacquard.db', {
            readOnly: true
        });
        assert.equal(db.prepare('SELECT count(*) n FROM runs').get().n, 0);
        db.close();
        const final = (await api('/api/threads/' + t.id + '/plan')).plan;
        assert.ok(JSON.stringify(final).includes('TEMOIN_MCP_SYNTHETIQUE_004FCF6D'));
        assert.equal(final.items[0].etat, 'a_faire');
        console.log(JSON.stringify({
            ok: true, resultats, appelsModeles: 0, serveurEtWorkerSansDocker: true
        }));
    }
}
finally {
    srv.kill();
}
