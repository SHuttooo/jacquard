// Bug du 03/12 (empreinte 4037d64e2ef0) : un fil coordinateur passé sur Gemini (Antigravity) avec un gros contexte (> 150 Ko)
// devait lire sa conversation par lire_fichier (jacquard-fichiers), mais ce serveur n'exposait AUCUN outil (le coordinateur n'a
// pas Read) : « outil inconnu », et read_file natif refusé par read_file(*). Ce test prouve que lire_fichier est exposé au
// moteur Gemini dans tous les cas où son contexte est rangé dans un fichier, et qu'il reste borné à ce contexte.
import { preparerAppelAgy } from '../server/providers/agy-cli.mjs';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, ko = 0;
const t = (n, c) => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n); } };

// Le runner range le contexte dans un fichier et confie ce dossier à jacquard-fichiers (JACQUARD_CONTEXTE_AGY).
const src = readFileSync(join(root, 'server', 'providers', 'agy-cli.mjs'), 'utf8');
t('agy-cli confie le dossier du contexte à jacquard-fichiers', /envEtape\.JACQUARD_CONTEXTE_AGY = dossier/.test(src));
const base = mkdtempSync(join(tmpdir(), 'jacquard-agyctx-'));
const gros = 'ligne de conversation '.repeat(10000);
const appel = preparerAppelAgy(gros, { outilsJacquard: true, dossierTmp: base });
const fCtx = join(appel.dossier, 'contexte.md');
t('gros contexte rangé dans un fichier', readFileSync(fCtx, 'utf8') === gros);
t('consigne : lire avec lire_fichier de jacquard-fichiers', JSON.parse(appel.stdin).message.content.includes('lire_fichier du serveur jacquard-fichiers'));

const w = mkdtempSync(join(tmpdir(), 'jacquard-agyctx-ch-'));
writeFileSync(join(w, 'autre.md'), 'secret du chantier\n');
async function serveur(outils, contexte) {
  const env = { ...process.env, JACQUARD_DIRS: w, JACQUARD_TMP_DIR: '', JACQUARD_RULES: join(root, 'config', 'regles.yaml'), JACQUARD_OUTILS: outils,
    JACQUARD_PERMISSIONS: 'classique', JACQUARD_SNAP: '', JACQUARD_MODE: '', JACQUARD_CLIENT: 'agy',
    JACQUARD_READ_DIRS: contexte || '', JACQUARD_CONTEXTE_AGY: contexte || '' };
  const p = spawn(process.execPath, [join(root, 'server', 'mcp-fichiers.mjs')], { cwd: w, env });
  let buf = ''; const att = new Map(); let n = 0;
  p.stdout.on('data', x => { buf += x; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); att.get(m.id)?.(m); } catch {} } });
  const rpc = (method, params) => new Promise(r => { const id = ++n; att.set(id, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  await rpc('initialize', {});
  const noms = (await rpc('tools/list', {})).result.tools.map(x => x.name);
  return { noms, call: async (name, a) => (await rpc('tools/call', { name, arguments: a })).result, fin: () => p.kill() };
}

// 1) Coordinateur (WebSearch, WebFetch : pas de Read), contexte en fichier : le cas du bug.
let s = await serveur('WebSearch,WebFetch', appel.dossier);
t('coordinateur sur Gemini : lire_fichier exposé', s.noms.includes('lire_fichier'));
t('coordinateur : rien d\'autre (ni écriture ni commande)', s.noms.length === 1);
let r = await s.call('lire_fichier', { chemin: fCtx, lignes: 3 });
t('coordinateur : lit son contexte', !r.isError && r.content[0].text.startsWith('1\tligne de conversation'));
r = await s.call('lire_fichier', { chemin: join(w, 'autre.md') });
t('coordinateur : un autre fichier reste refusé', r.isError && !r.content[0].text.includes('secret du chantier'));
r = await s.call('lire_fichier', { chemin: join(appel.dossier, '..', 'x') });
t('coordinateur : pas de sortie du dossier par « .. »', r.isError);
s.fin();

// 2) Coordinateur sans contexte en fichier : comme avant, aucun outil fichier (Claude non plus).
s = await serveur('WebSearch,WebFetch', '');
t('coordinateur, contexte direct : aucun outil fichier', s.noms.length === 0);
s.fin();

// 3) Fil d'exécution (Read…) : lire_fichier exposé, contexte et chantier lisibles.
s = await serveur('Read,Write,Edit,Glob,Grep', appel.dossier);
t('exécution : lire_fichier et écriture exposés', s.noms.includes('lire_fichier') && s.noms.includes('ecrire_fichier'));
r = await s.call('lire_fichier', { chemin: fCtx, lignes: 1 });
t('exécution : lit son contexte', !r.isError && r.content[0].text.includes('ligne de conversation'));
r = await s.call('lire_fichier', { chemin: 'autre.md' });
t('exécution : lit le chantier', !r.isError && r.content[0].text.includes('secret du chantier'));
s.fin();

// 4) Suite du 03/12 : la consigne d'agy citait lire_fichier / lister_fichiers à tous les rôles ; la conversation principale
// (coordinateur, comme Claude : WebSearch, WebFetch) ne les a pas → « outil inconnu ». Consigne selon le rôle, et rappel
// à chaque REPRISE de session (--conversation), car une session reprise garde la consigne de son début.
const { consigneOutilsAgy, cataloguePour, NATIF_AGY } = await import('../server/consigne-agy.mjs');
const cCoord = consigneOutilsAgy(['WebSearch', 'WebFetch']);
t('consigne coordinateur : aucun outil de jacquard-fichiers cité', !Object.keys(NATIF_AGY).some(n => new RegExp(`^- ${n} :`, 'm').test(cCoord)));
t('consigne coordinateur : lecture par lecture_rapide, ne pas appeler lire_fichier', /^- lecture_rapide :/m.test(cCoord) && /ne les appelle pas/.test(cCoord));
const cExec = consigneOutilsAgy(['Read', 'Write', 'Edit', 'Glob', 'Grep']);
t('consigne exécution : lire_fichier, lister_fichiers, ecrire_fichier cités', ['lire_fichier', 'lister_fichiers', 'ecrire_fichier'].every(n => new RegExp(`^- ${n} :`, 'm').test(cExec)) && !/ne les appelle pas/.test(cExec));
t('consigne sans Bash : commande non cité (fiche 7f46832ef053)', !/^- commande :/m.test(cExec));
const cBash = consigneOutilsAgy(['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash']);
t('consigne avec Bash : commande cité avec ses paramètres exacts (évite read_file commande.json, fiche 7f46832ef053)', /^- commande : commande\*, dossier, delai_s/m.test(cBash));
t('consigne lecture seule : pas ecrire_fichier', !cataloguePour(['Read', 'Glob', 'Grep']).some(([n]) => n === 'ecrire_fichier'));
t('consigne sans liste : catalogue entier (inchangé)', consigneOutilsAgy().includes('- lire_fichier :'));
// Chaque outil cité au coordinateur existe vraiment pour lui (serveur réel, rôle coordinateur, sans contexte en fichier).
s = await serveur('WebSearch,WebFetch', '');
const cites = cataloguePour(['WebSearch', 'WebFetch']).map(([n]) => n).filter(n => NATIF_AGY[n]);
t('coordinateur : chaque outil fichier cité est exposé', cites.every(n => s.noms.includes(n)));
s.fin();
const srcAgy = readFileSync(join(root, 'server', 'providers', 'agy-cli.mjs'), 'utf8');
t('agy-cli : consigne selon les outils du fil', /consigneOutilsAgy\(agent\.tools\)/.test(srcAgy));
t('agy-cli : rappel à la reprise pour un fil sans fichiers', /const rappel = sessionId && outilsJacquard && sansFichiersAgy\(agent\.tools\)/.test(srcAgy) && /sessionId \? rappel \+ prompt/.test(srcAgy));

rmSync(base, { recursive: true, force: true }); rmSync(w, { recursive: true, force: true });
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exitCode = ko ? 1 : 0;
