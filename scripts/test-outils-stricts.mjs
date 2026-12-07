// Fiches du 30/11 (relevées par Jacquard sous Gemini / Antigravity), SANS réseau :
//  n° 4 — TOUS les outils MCP (serveurs jacquard et jacquard-fichiers) sont stricts : paramètre inconnu → erreur qui rappelle
//         le bon schéma, paramètre obligatoire manquant → erreur, et rien n'atteint le serveur de Jacquard. Cas réel :
//         ecrire_a_un_projet appelé avec « message » au lieu de « texte » (message vide créé le 27/11, avant b58c35f).
//         Sous agy (JACQUARD_CLIENT=agy), les paramètres sont écrits dans la description (agy ne peut pas lire ses schémas).
//  n° 3 — sous agy (JACQUARD_SORTIE_MAX_OCTETS=8000), aucune sortie d'outil ne dépasse le seuil d'agy : le texte complet
//         est rangé dans le dossier du fil (lisible) et lire_fichier le relit par pages, chacune sous le seuil.
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 600)); } };

// Faux serveur de Jacquard : compte les appels /api/agent/… (aucun ne doit arriver quand les arguments sont faux).
const appels = [];
const faux = http.createServer((req, res) => { let d = ''; req.on('data', c => d += c); req.on('end', () => { appels.push({ url: req.url, corps: d }); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); }); });
await new Promise(r => faux.listen(0, '127.0.0.1', r));
const URL_ = `http://127.0.0.1:${faux.address().port}`;

function clientMcp(fichier, env, cwd) {
  const p = spawn(process.execPath, ['--no-warnings', join(ROOT, 'server', fichier)], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = ''; const att = new Map(); let n = 0;
  p.stdout.on('data', x => { buf += x; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); att.get(m.id)?.(m); } catch {} } });
  const rpc = (method, params) => new Promise((r, j) => { const id = ++n; const t = setTimeout(() => j(new Error(`pas de réponse : ${method}`)), 20000); att.set(id, m => { clearTimeout(t); r(m); }); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  return { rpc, call: async (name, a) => (await rpc('tools/call', { name, arguments: a })).result, fermer: () => p.kill() };
}
// Valeur valide d'un paramètre (pour tester « inconnu » seul).
const valeur = def => { const t = [].concat(def?.type || 'string')[0]; if (Array.isArray(def?.enum)) return def.enum[0]; return { string: 'x', number: 1, integer: 1, boolean: true, array: [], object: {} }[t] ?? 'x'; };

const tmp = mkdtempSync(join(tmpdir(), 'jacquard-outils-stricts-'));
try {
  // ---------- Serveur jacquard : tous les outils, schémas complets ----------
  const env = { JACQUARD_URL: URL_, JACQUARD_TOKEN: 't', JACQUARD_PROJECT: 'p', JACQUARD_THREAD: 'f', JACQUARD_ROLE: '', JACQUARD_OUTILS_COMPLETS: '1', JACQUARD_TMP_DIR: tmp, JACQUARD_CLIENT: '', JACQUARD_SORTIE_MAX_OCTETS: '' };
  const j = clientMcp('mcp.mjs', env, tmp);
  await j.rpc('initialize', {});
  const outils = (await j.rpc('tools/list', {})).result.tools;
  check(`serveur jacquard : liste complète (${outils.length} outils)`, outils.length > 60, outils.length);
  const fautifsInconnu = [], fautifsManquant = [];
  for (const t of outils) {
    if (t.name === 'demander_permission') continue; // outil de permission du CLI : champs libres voulus
    const props = t.inputSchema?.properties || {}, req = t.inputSchema?.required || [];
    const base = Object.fromEntries(req.map(n => [n, valeur(props[n])]));
    const avant = appels.length;
    const r = await j.call(t.name, { ...base, parametre_invente: 'x' });
    const txt = r?.content?.[0]?.text || '';
    if (!(r?.isError && /paramètre inconnu : parametre_invente/.test(txt) && /attendus :/.test(txt) && appels.length === avant)) fautifsInconnu.push(`${t.name} → ${txt.slice(0, 120)}`);
    if (req.length) {
      const avant2 = appels.length;
      const r2 = await j.call(t.name, {});
      const t2 = r2?.content?.[0]?.text || '';
      if (!(r2?.isError && /manquant/.test(t2) && req.every(n => t2.includes(n)) && appels.length === avant2)) fautifsManquant.push(`${t.name} → ${t2.slice(0, 120)}`);
    }
  }
  check('jacquard : paramètre inconnu refusé sur TOUS les outils, schéma rappelé, rien envoyé au serveur', !fautifsInconnu.length, fautifsInconnu.join('\n'));
  check('jacquard : paramètre obligatoire manquant refusé sur tous les outils qui en ont', !fautifsManquant.length, fautifsManquant.join('\n'));
  let avant = appels.length;
  let r = await j.call('ecrire_a_un_projet', { projet: 'jacquard-next', message: 'bonjour' });
  check('ecrire_a_un_projet avec « message » au lieu de « texte » : erreur claire (texte manquant, message inconnu, « voulais-tu dire texte »), aucun message créé',
    r?.isError && /manquant : texte/.test(r.content[0].text) && /inconnu : message/.test(r.content[0].text) && /voulais-tu dire texte/.test(r.content[0].text) && appels.length === avant, JSON.stringify(r));
  avant = appels.length;
  r = await j.call('ecrire_a_un_projet', { projet: 'jacquard-next', texte: '   ' });
  check('ecrire_a_un_projet avec un texte vide : refusé avant le serveur', r?.isError && /manquant : texte/.test(r.content[0].text) && appels.length === avant, JSON.stringify(r));
  r = await j.call('lister_taches', {});
  check('lister_taches → /api/agent/taches (tâches Jacquard), lire_taches → /api/agent/taches_google', appels.at(-1)?.url === '/api/agent/taches', appels.at(-1)?.url);
  await j.call('lire_taches', {});
  check('lire_taches (Google Tasks) passe par une autre action que lister_taches', appels.at(-1)?.url === '/api/agent/taches_google', appels.at(-1)?.url);
  const descSans = outils.find(t => t.name === 'ecrire_a_un_projet').description;
  check('Hors agy : descriptions inchangées (pas de « Paramètres : »)', !/Paramètres : /.test(descSans));
  j.fermer();

  // ---------- Même serveur sous agy : paramètres dans la description ----------
  const ja = clientMcp('mcp.mjs', { ...env, JACQUARD_CLIENT: 'agy', JACQUARD_SORTIE_MAX_OCTETS: '8000', JACQUARD_OUTILS_COMPLETS: '' }, tmp);
  await ja.rpc('initialize', {});
  const listeAgy = (await ja.rpc('tools/list', {})).result.tools;
  const sansSig = listeAgy.filter(t => Object.keys(t.inputSchema?.properties || {}).length && !/Paramètres : .*\(/.test(t.description));
  check('agy : chaque outil listé porte ses paramètres dans sa description (nom, type, * = obligatoire)', listeAgy.length && !sansSig.length, sansSig.map(t => t.name).join(', '));
  const ua = listeAgy.find(t => t.name === 'utiliser_outil');
  check('agy : utiliser_outil listé avec « nom* (texte) »', !ua || /nom\* \(texte\)/.test(ua.description), ua?.description);
  // Grosse sortie sous agy : coupée par Jacquard sous 8 000 octets, texte complet dans le dossier du fil.
  ja.fermer();

  // ---------- Serveur jacquard-fichiers ----------
  const w = join(tmp, 'travail'); mkdirSync(w, { recursive: true });
  const gros = Array.from({ length: 3000 }, (_, i) => `ligne ${i} ${'é'.repeat(40)}`).join('\n');
  writeFileSync(join(w, 'gros.txt'), gros);
  const envF = { JACQUARD_DIRS: w, JACQUARD_READ_DIRS: '', JACQUARD_TMP_DIR: tmp, JACQUARD_FIL: 'fil-agy', JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_OUTILS: 'Read,Write,Edit,Glob,Grep,Bash', JACQUARD_PERMISSIONS: 'classique', JACQUARD_SNAP: '', JACQUARD_MODE: '', JACQUARD_CLIENT: '', JACQUARD_SORTIE_MAX_OCTETS: '' };
  const f = clientMcp('mcp-fichiers.mjs', envF, w);
  await f.rpc('initialize', {});
  const outF = (await f.rpc('tools/list', {})).result.tools;
  const fautifsF = [];
  for (const t of outF) {
    const props = t.inputSchema?.properties || {}, req = t.inputSchema?.required || [];
    const base = Object.fromEntries(req.map(n => [n, valeur(props[n])]));
    const x = await f.call(t.name, { ...base, parametre_invente: 'x' });
    if (!(x?.isError && /paramètre inconnu : parametre_invente/.test(x.content[0].text) && /attendus :/.test(x.content[0].text))) fautifsF.push(t.name);
    if (req.length) { const y = await f.call(t.name, {}); if (!(y?.isError && /manquant/.test(y.content[0].text))) fautifsF.push(`${t.name} (manquant)`); }
  }
  check(`jacquard-fichiers : ${outF.length} outils stricts (inconnu et manquant refusés)`, outF.length >= 5 && !fautifsF.length, fautifsF.join(', '));
  r = await f.call('lire_fichier', { chemin: 'gros.txt', debut: 1, fin: 50 });
  check('lire_fichier avec « fin » (inconnu) : erreur qui donne debut et lignes', r?.isError && /inconnu : fin/.test(r.content[0].text) && /debut \(nombre\), lignes \(nombre\)/.test(r.content[0].text), JSON.stringify(r));
  r = await f.call('lire_fichier', { chemin: 'gros.txt' });
  check('Hors agy : page de lire_fichier sous 50 Ko (jamais rangée ailleurs), suite indiquée', !r.isError && Buffer.byteLength(r.content[0].text) < 50 * 1024 && /suite avec lire_fichier\(\{ chemin, debut: \d+ \}\)/.test(r.content[0].text), Buffer.byteLength(r.content[0].text));
  f.fermer();

  const fa = clientMcp('mcp-fichiers.mjs', { ...envF, JACQUARD_CLIENT: 'agy', JACQUARD_SORTIE_MAX_OCTETS: '8000' }, w);
  await fa.rpc('initialize', {});
  const descF = (await fa.rpc('tools/list', {})).result.tools.find(t => t.name === 'lire_fichier').description;
  check('agy : lire_fichier décrit « chemin* (texte), debut (nombre), lignes (nombre) »', /Paramètres : chemin\* \(texte\), debut \(nombre\), lignes \(nombre\)/.test(descF), descF);
  // Lecture page par page de tout le fichier : chaque page < 8 000 octets, aucune ligne perdue.
  let debut = 1, vues = 0, maxOctets = 0, pages = 0;
  while (pages < 200) {
    const p = await fa.call('lire_fichier', { chemin: 'gros.txt', debut });
    const t = p.content[0].text; maxOctets = Math.max(maxOctets, Buffer.byteLength(t)); pages++;
    vues += t.split('\n').filter(l => /^\d+\tligne /.test(l)).length;
    const m = t.match(/debut: (\d+) \}\)$/); if (!m) break; debut = Number(m[1]);
  }
  check(`agy : lire_fichier par pages sous 8 000 octets (${pages} pages, max ${maxOctets} o), toutes les lignes vues`, maxOctets < 8000 && vues === 3000, `${maxOctets} ${vues}`);
  r = await fa.call('chercher', { motif: 'ligne', dossier: '.' });
  const tr = r.content[0].text;
  const chemin = (tr.match(/Texte complet : (\S+?) \(lis-le/) || [])[1];
  check('agy : grosse sortie (chercher) coupée sous 8 000 octets, texte complet rangé dans le dossier du fil (pas dans ~/.gemini)', Buffer.byteLength(tr) < 8000 && chemin && chemin.startsWith(tmp) && !chemin.includes('.gemini') && existsSync(chemin) && /lire_fichier, par pages/.test(tr), `${Buffer.byteLength(tr)} ${chemin}`);
  if (chemin) {
    const p1 = await fa.call('lire_fichier', { chemin, debut: 1, lignes: 80 });
    check('agy : le texte complet rangé se relit avec lire_fichier (lisible, sous le seuil)', !p1.isError && Buffer.byteLength(p1.content[0].text) < 8000 && /gros\.txt/.test(p1.content[0].text), p1.content?.[0]?.text?.slice(0, 200));
  }
  fa.fermer();

  // ---------- agy-cli : la limite et le client sont bien passés aux serveurs MCP ----------
  const src = readFileSync(join(ROOT, 'server', 'providers', 'agy-cli.mjs'), 'utf8');
  const { SORTIE_AGY_OCTETS } = await import('../server/providers/agy-cli.mjs');
  check('agy-cli : JACQUARD_SORTIE_MAX_OCTETS (sous le seuil d’agy ≈ 10 Ko) et JACQUARD_CLIENT=agy dans l’environnement des serveurs MCP', SORTIE_AGY_OCTETS > 2000 && SORTIE_AGY_OCTETS <= 9000 && /JACQUARD_SORTIE_MAX_OCTETS: String\(SORTIE_AGY_OCTETS\), JACQUARD_CLIENT: 'agy'/.test(src));
} finally {
  faux.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
