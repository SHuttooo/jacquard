// Antigravity avec les outils de Jacquard (27/11) : arguments d'agy, config MCP, outils fichiers sous le garde.
import { preparerAppelAgy, assurerConfigMcp } from '../server/providers/agy-cli.mjs';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, ko = 0;
const t = (n, c) => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n); } };

const sans = preparerAppelAgy('x', {}).args;
t('sans outils Jacquard : mode Plan, pas de --settings', sans.includes('plan') && !sans.includes('--settings'));
const avec = preparerAppelAgy('x', { outilsJacquard: true }).args;
const st = JSON.parse(avec[avec.indexOf('--settings') + 1]);
t('avec outils Jacquard : mode auto', avec[avec.indexOf('--mode') + 1] === 'auto' && avec.includes('--sandbox'));
t('natifs refusés (écriture, commande, lecture, web)', ['write_file(*)', 'command(*)', 'read_file(*)', 'read_url(*)'].every(r => st.permissions.deny.includes(r)));
t('MCP jacquard et jacquard-fichiers permis', st.permissions.allow.includes('mcp(jacquard/*)') && st.permissions.allow.includes('mcp(jacquard-fichiers/*)'));

const d = mkdtempSync(join(tmpdir(), 'jacquard-argon-')), f = join(d, 'mcp_config.json');
writeFileSync(f, JSON.stringify({ mcpServers: { autre: { command: 'x' } } }));
const J = { command: process.execPath, args: [join(root, 'server', 'mcp.mjs')], env: { JACQUARD_TOKEN: 'secret' } };
t('config MCP écrite', assurerConfigMcp(J, f) === true);
const c = JSON.parse(readFileSync(f, 'utf8'));
t('autres serveurs gardés, jeton jamais écrit', c.mcpServers.autre && c.mcpServers['jacquard-fichiers'].args[0].endsWith('mcp-fichiers.mjs') && !readFileSync(f, 'utf8').includes('secret'));
t('config MCP inchangée au 2e appel', assurerConfigMcp(J, f) === false);

// Serveur jacquard-fichiers réel, garde réel (regles.yaml du dépôt).
const w = mkdtempSync(join(tmpdir(), 'jacquard-argon-ch-'));
const env = { ...process.env, JACQUARD_DIRS: w, JACQUARD_TMP_DIR: '', JACQUARD_RULES: join(root, 'config', 'regles.yaml'), JACQUARD_OUTILS: 'Read,Write,Edit,Glob,Grep', JACQUARD_PERMISSIONS: 'classique', JACQUARD_SNAP: '', JACQUARD_MODE: '' };
const p = spawn(process.execPath, [join(root, 'server', 'mcp-fichiers.mjs')], { cwd: w, env });
let buf = ''; const att = new Map();
p.stdout.on('data', x => { buf += x; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); att.get(m.id)?.(m); } catch {} } });
let n = 0; const rpc = (method, params) => new Promise(r => { const id = ++n; att.set(id, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const call = async (name, a) => (await rpc('tools/call', { name, arguments: a })).result;
await rpc('initialize', {});
const noms = (await rpc('tools/list', {})).result.tools.map(x => x.name);
t('outils selon le niveau (pas de commande sans Bash)', noms.includes('ecrire_fichier') && !noms.includes('commande'));
let r = await call('ecrire_fichier', { chemin: 'doc.md', contenu: 'ligne 1\n' });
t('écriture dans le chantier permise', !r.isError && readFileSync(join(w, 'doc.md'), 'utf8') === 'ligne 1\n');
r = await call('modifier_fichier', { chemin: 'doc.md', ancien: 'ligne 1', nouveau: 'ligne 1 modifiée' });
t('modification permise', !r.isError && readFileSync(join(w, 'doc.md'), 'utf8').includes('modifiée'));
const dehors = join(mkdtempSync(join(tmpdir(), 'jacquard-argon-dehors-')), 'x.md');
r = await call('ecrire_fichier', { chemin: dehors, contenu: 'non' });
t('écriture hors des dossiers refusée par le garde', r.isError && /Garde Jacquard/.test(r.content[0].text) && !existsSync(dehors));
r = await call('lire_fichier', { chemin: join(homedir(), '.ssh', 'id_rsa') });
t('lecture de ~/.ssh refusée par le garde', r.isError && /Garde Jacquard/.test(r.content[0].text));
r = await call('lire_fichier', { chemin: 'doc.md' });
t('lecture dans le chantier', !r.isError && r.content[0].text.includes('1\tligne 1 modifiée'));
p.kill();
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exitCode = ko ? 1 : 0;
