// Contexte de départ d'un fil (lot 2 de l'audit tokens, 06/12) : ce que Claude Code reçoit avant le premier mot.
//   1. Outils de Jacquard derrière la recherche d'outils native (mode « natif ») : tous listés, un petit noyau toujours
//      chargé (_meta anthropic/alwaysLoad), le reste en noms seuls ; taille du noyau bornée.
//   2. Aucun outil inaccessible : chaque outil de chaque rôle reste appelable (par son nom, par utiliser_outil), dans le
//      mode natif (Claude) comme dans le mode différé (Antigravity, Codex, modèles locaux : parité).
//   3. Lancement réel de Claude Code (faux binaire) : ToolSearch donné et permis, ENABLE_TOOL_SEARCH, serveur jacquard en mode
//      natif, réglages (skills en une ligne, pas de mode d'emploi git hors code) ; retours arrière.
//   4. Skills : nom + une ligne au départ, corps chargeable (Skill / lire_skill) ; consignes-jacquard lisible par lire_skill.
//   5. prompts/jacquard.md : cœur borné, renvoi aux procédures, aucune ligne perdue.
//   6. Natifs selon le type de fil (Task/Agent, NotebookEdit, TodoWrite hors code).
//   7. Taille max du contexte de départ (estimation car./4, même méthode que _audit-tokens/contexte.md).
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, chmodSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, ko = 0;
const check = (nom, c, d = '') => { if (c) { ok++; console.log('  OK   ', nom); } else { ko++; console.log('  ÉCHEC', nom, d); } };
const tok = x => Math.round((typeof x === 'string' ? x.length : JSON.stringify(x).length) / 4);
const tmp = mkdtempSync(join(tmpdir(), 'ctx-depart-'));

// Serveur MCP de Jacquard lancé pour de vrai (stdio) : tools/list, puis des tools/call.
function mcp(env) {
  const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_URL: 'http://127.0.0.1:1', JACQUARD_TOKEN: 'x', JACQUARD_OUTILS_MODE: '', JACQUARD_OUTILS_COMPLETS: '', ...env }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  // Décodage UTF-8 sur le flux (et non morceau par morceau) : un caractère coupé entre deux morceaux faussait les descriptions.
  p.stdout.setEncoding('utf8');
  let buf = '', n = 0; const att = new Map();
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); att.get(m.id)?.(m); } catch {} } });
  const req = (method, params) => new Promise(ok => { const id = ++n; att.set(id, ok); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); setTimeout(() => ok({ timeout: true }), 15000); });
  return { req, fin: () => { try { p.kill(); } catch {} } };
}
async function liste(role, env = {}) { const s = mcp({ JACQUARD_ROLE: role, ...env }); try { await s.req('initialize', {}); return (await s.req('tools/list')).result?.tools || []; } finally { s.fin(); } }

try {
  const socle = await import('../server/mcp-socle.mjs');
  const cli = await import('../server/providers/claude-cli.mjs');
  const { natifsDuFil, filDeCode } = await import('../server/natifs-fil.mjs');

  // ---------- 1 et 2. Outils : mode natif (Claude) et différé (autres moteurs) ----------
  console.log('1 — outils de Jacquard en mode natif (Claude Code)');
  const ROLES = ['patron', 'coordination', 'fil', 'code', 'pilote', 'auditeur', 'plan'];
  const tailles = {};
  for (const role of ROLES) {
    const complet = await liste(role, { JACQUARD_OUTILS_MODE: 'complet' });
    const natif = await liste(role, { JACQUARD_OUTILS_MODE: 'natif' });
    const differe = await liste(role, { JACQUARD_OUTILS_MODE: 'differe' });
    const noms = new Set(natif.map(t => t.name));
    const toujours = natif.filter(t => t._meta?.['anthropic/alwaysLoad'] === true);
    const autres = natif.filter(t => !t._meta?.['anthropic/alwaysLoad']);
    tailles[role] = { complet: tok(complet), noyau: tok(toujours), differes: autres.length, noms: autres.reduce((n, t) => n + t.name.length + 14, 0) / 4 };
    check(`${role} : tous les outils du rôle sont listés (${complet.length}) + chercher_outil et utiliser_outil`, complet.length > 0 && complet.every(t => noms.has(t.name)) && noms.has('chercher_outil') && noms.has('utiliser_outil') && natif.length === complet.length + 2, `${natif.length} / ${complet.length}`);
    check(`${role} : noyau toujours chargé = noyau prévu ∩ rôle (${toujours.length} outils)`, toujours.every(t => socle.NOYAU_CLAUDE.has(t.name) || socle.NON_DIFFERABLES.has(t.name)) && ['chercher_outil', 'utiliser_outil'].every(n => toujours.some(t => t.name === n)), toujours.map(t => t.name).join(','));
    check(`${role} : noyau ≤ 5 000 tokens (${tailles[role].noyau}), soit moins de la moitié du rôle complet (${tailles[role].complet})`, tailles[role].noyau <= 5000 && tailles[role].noyau * 2 < tailles[role].complet);
    check(`${role} : outils différés décrits EN ENTIER (chargés par ToolSearch), schémas valides`, autres.every(t => complet.find(c => c.name === t.name)?.description === t.description && t.inputSchema?.type === 'object'));
    // Parité : en mode différé, chaque outil est listé ou dans le catalogue de chercher_outil.
    const cat = differe.find(t => t.name === 'chercher_outil')?.description || '';
    check(`${role} : mode différé (Gemini, Codex, local) : chaque outil listé ou au catalogue`, complet.every(t => differe.some(d => d.name === t.name) || cat.includes(t.name)), complet.filter(t => !differe.some(d => d.name === t.name) && !cat.includes(t.name)).map(t => t.name).join(','));
  }
  console.log('  (tokens car./4) ' + Object.entries(tailles).map(([r, t]) => `${r} : complet ${t.complet} → noyau ${t.noyau} + ${t.differes} noms ≈ ${Math.round(t.noms)}`).join(' ; '));
  check('Préfixe stable : deux tools/list identiques (même ordre, même texte)', JSON.stringify(await liste('patron', { JACQUARD_OUTILS_MODE: 'natif' })) === JSON.stringify(await liste('patron', { JACQUARD_OUTILS_MODE: 'natif' })));

  console.log('2 — chaque outil reste atteignable (appel direct et utiliser_outil)');
  {
    const s = mcp({ JACQUARD_ROLE: 'patron', JACQUARD_OUTILS_MODE: 'natif' });
    try {
      await s.req('initialize', {});
      const tools = (await s.req('tools/list')).result.tools;
      const differes = tools.filter(t => !t._meta);
      let inconnus = [];
      for (const t of differes) {
        // Appel par son nom : l'outil existe (l'erreur éventuelle vient des arguments ou du serveur Jacquard absent, jamais « outil inconnu »).
        const r = await s.req('tools/call', { name: t.name, arguments: {} });
        const txt = r.result?.content?.[0]?.text || r.error?.message || '';
        if (/outil inconnu/.test(txt)) inconnus.push(t.name);
      }
      check(`patron : les ${differes.length} outils différés répondent à un appel direct (aucun « outil inconnu »)`, differes.length > 20 && !inconnus.length, inconnus.join(','));
      inconnus = [];
      for (const t of differes) {
        const r = await s.req('tools/call', { name: 'utiliser_outil', arguments: { nom: t.name, arguments: {} } });
        const txt = r.result?.content?.[0]?.text || '';
        if (/outil inconnu|non disponible pour ton rôle|appelle-le directement/.test(txt)) inconnus.push(t.name);
      }
      check('patron : et par utiliser_outil (filet si la recherche d’outils est refusée)', !inconnus.length, inconnus.join(','));
      const ex = differes.find(t => t.name === 'services_nas') || differes[0];
      const r = await s.req('tools/call', { name: 'chercher_outil', arguments: { noms: [ex.name] } });
      check(`chercher_outil donne le mode d’emploi complet d’un outil différé (${ex.name})`, String(r.result?.content?.[0]?.text || '').startsWith(`## ${ex.name}\n`) && /Paramètres \(schéma JSON\)/.test(r.result?.content?.[0]?.text || ''), (r.result?.content?.[0]?.text || '').slice(0, 120));
    } finally { s.fin(); }
  }

  // ---------- 3. Lancement de Claude Code (faux binaire) ----------
  console.log('3 — arguments réellement passés à Claude Code');
  check('optionsOutilsNatifs : oui par défaut ; non si outils_natifs: false, JACQUARD_OUTILS_NATIFS=0, mode imposé ou recherche coupée',
    cli.optionsOutilsNatifs({}, {}) && !cli.optionsOutilsNatifs({ outils_natifs: false }, {}) && !cli.optionsOutilsNatifs({}, { JACQUARD_OUTILS_NATIFS: '0' }) && !cli.optionsOutilsNatifs({}, { JACQUARD_OUTILS_MODE: 'complet' }) && !cli.optionsOutilsNatifs({}, { JACQUARD_OUTILS_COMPLETS: '1' }) && !cli.optionsOutilsNatifs({ recherche_outils: false }, {}));
  {
    const m = cli.mcpRechercheNative({ mcpServers: { jacquard: { command: 'node', env: { A: '1' }, alwaysLoad: true }, playwright: { command: 'node' } } });
    check('mcpRechercheNative : jacquard en mode natif sans alwaysLoad de serveur, playwright toujours chargé', m.mcpServers.jacquard.env.JACQUARD_OUTILS_MODE === 'natif' && m.mcpServers.jacquard.env.A === '1' && !('alwaysLoad' in m.mcpServers.jacquard) && m.mcpServers.playwright.alwaysLoad === true);
    const m2 = cli.mcpRechercheNative({ mcpServers: { jacquard: { command: 'node', env: { JACQUARD_OUTILS_MODE: 'complet' } } } });
    check('mcpRechercheNative : un mode imposé dans la config du serveur est respecté (serveur toujours chargé)', m2.mcpServers.jacquard.env.JACQUARD_OUTILS_MODE === 'complet' && m2.mcpServers.jacquard.alwaysLoad === true);
  }
  check('reglagesContexte : skills en une ligne (120 car.) si des skills sont données ; 0 = entières',
    cli.reglagesContexte({}, { pluginDir: ['p'] }, {}).skillListingMaxDescChars === 120 && !('skillListingMaxDescChars' in cli.reglagesContexte({}, { pluginDir: null }, {})) && !('skillListingMaxDescChars' in cli.reglagesContexte({ skills_desc_car: 0 }, { pluginDir: ['p'] }, {})) && cli.reglagesContexte({}, { pluginDir: ['p'] }, { JACQUARD_SKILLS_DESC_CAR: '80' }).skillListingMaxDescChars === 80);
  check('reglagesContexte : mode d’emploi git de Claude Code retiré seulement hors code (code: false)', cli.reglagesContexte({}, { code: false }, {}).includeGitInstructions === false && !('includeGitInstructions' in cli.reglagesContexte({}, { code: true }, {})) && !('includeGitInstructions' in cli.reglagesContexte({}, {}, {})));
  // Faux « claude » qui note ses arguments, ENABLE_TOOL_SEARCH et la config MCP (fichier temporaire effacé après le tour).
  // Linux : script Node à shebang. Windows : un script ne se lance pas sans shell (et cmd casserait le JSON de --settings) :
  // petit .exe compilé par le csc de .NET Framework (présent sur Windows), sauté s'il manque.
  const sortie = join(tmp, 'appel.txt');
  let faux = null;
  if (process.platform !== 'win32') {
    faux = join(tmp, 'claude');
    writeFileSync(faux, ['#!/usr/bin/env node', "const fs = require('fs'); const a = process.argv.slice(2); const b = s => Buffer.from(String(s), 'utf8').toString('base64');",
      `if (a.includes('-p')) { const i = a.indexOf('--mcp-config'); fs.writeFileSync(${JSON.stringify(sortie)}, [...a.map(x => 'A:' + b(x)), 'E:' + (process.env.ENABLE_TOOL_SEARCH || ''), ...(i >= 0 ? ['M:' + b(fs.readFileSync(a[i + 1], 'utf8'))] : [])].join('\\n')); }`,
      "process.stdin.on('data', () => { process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 's', usage: {} }) + '\\n'); setTimeout(() => process.exit(0), 20); });",
      "process.stdin.on('end', () => process.exit(0));"].join('\n') + '\n');
    chmodSync(faux, 0o755);
  } else {
    const csc = join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    if (existsSync(csc)) {
      const cs = join(tmp, 'faux.cs'); faux = join(tmp, 'claude.exe');
      writeFileSync(cs, `using System; using System.IO; using System.Text; using System.Collections.Generic;
class P { static string B(string s) { return Convert.ToBase64String(Encoding.UTF8.GetBytes(s)); }
static void Main(string[] a) { var l = new List<string>(a); if (l.Contains("-p")) { var o = new List<string>(); foreach (var x in a) o.Add("A:" + B(x));
o.Add("E:" + (Environment.GetEnvironmentVariable("ENABLE_TOOL_SEARCH") ?? "")); int i = l.IndexOf("--mcp-config"); if (i >= 0) o.Add("M:" + B(File.ReadAllText(a[i + 1], Encoding.UTF8)));
File.WriteAllText(@"${sortie}", string.Join("\\n", o.ToArray())); Console.In.ReadLine();
Console.Out.Write("{\\"type\\":\\"result\\",\\"subtype\\":\\"success\\",\\"is_error\\":false,\\"result\\":\\"ok\\",\\"session_id\\":\\"s\\",\\"usage\\":{}}\\n"); Console.Out.Flush(); } } }`);
      await new Promise(ok => spawn(csc, ['/nologo', `/out:${faux}`, cs], { stdio: 'ignore', windowsHide: true }).on('exit', ok).on('error', ok));
      if (!existsSync(faux)) faux = null;
    }
  }
  if (!faux) console.log('  (faux claude introuvable sur ce poste : partie 3 sautée)');
  else {
    const cwd = join(tmp, 'projet'); mkdirSync(cwd, { recursive: true });
    const lire = () => { const r = { args: [], recherche: null, mcp: null, settings: null }; const d = s => Buffer.from(s, 'base64').toString('utf8');
      for (const l of readFileSync(sortie, 'utf8').split('\n')) { if (l.startsWith('A:')) r.args.push(d(l.slice(2))); else if (l.startsWith('E:')) r.recherche = l.slice(2) || null; else if (l.startsWith('M:')) r.mcp = JSON.parse(d(l.slice(2))); }
      const j = r.args.indexOf('--settings'); r.settings = j >= 0 ? JSON.parse(r.args[j + 1]) : null; return r; };
    const lancer = async (agent, cfg = {}) => {
      rmSync(sortie, { force: true });
      const p = cli.createClaudeCli({ id: 'claude', type: 'claude-cli', commande: faux, ...cfg });
      try { for await (const _ of p.chat({ prompt: 'x', systemPrompt: 's', model: 'opus', cwd, agent })) { /* vide */ } } catch {}
      try { return lire(); } catch { return null; }
    };
    const val = (a, o) => { const i = a.indexOf(o); return i >= 0 ? a[i + 1] : null; };
    const mcpConfig = { mcpServers: { jacquard: { command: process.execPath, args: [join(ROOT, 'server', 'mcp.mjs')], env: { JACQUARD_ROLE: 'fil' } } } };
    let r = await lancer({ tools: ['Read', 'Glob'], connectorTools: [], mcpConfig, pluginDir: [join(ROOT, 'plugin')], code: false });
    check('Fil sans connecteur : ToolSearch donné et permis, ENABLE_TOOL_SEARCH=true', r && val(r.args, '--tools') === 'Read,Glob,ToolSearch' && val(r.args, '--allowed-tools').split(',').includes('ToolSearch') && r.recherche === 'true', r && r.args.join(' ').slice(0, 300));
    check('Fil : serveur jacquard en mode natif (pas d’alwaysLoad de serveur), config MCP stricte', r?.mcp?.mcpServers?.jacquard?.env?.JACQUARD_OUTILS_MODE === 'natif' && !r.mcp.mcpServers.jacquard.alwaysLoad && r.args.includes('--strict-mcp-config'));
    check('Fil hors code : skills en une ligne et sans mode d’emploi git (--settings)', r?.settings?.skillListingMaxDescChars === 120 && r.settings.includeGitInstructions === false);
    r = await lancer({ tools: [], connectorTools: ['mcp__claude_ai_Gmail__search_threads'], mcpConfig });
    check('Avec connecteurs : connecteurs différés comme avant, jacquard en mode natif', r && r.recherche === 'true' && val(r.args, '--tools') === 'ToolSearch' && r.mcp?.mcpServers?.jacquard?.env?.JACQUARD_OUTILS_MODE === 'natif');
    const envRecherche = { ENABLE_TOOL_SEARCH: 'true' };
    r = await lancer({ tools: ['Read'], connectorTools: [], mcpConfig, code: true, env: envRecherche }, { outils_natifs: false });
    check('outils_natifs: false → comme avant (rien de différé, pas de ToolSearch, garde intact)', r && !r.recherche && val(r.args, '--tools') === 'Read' && !r.mcp?.mcpServers?.jacquard?.env?.JACQUARD_OUTILS_MODE && r.settings?.includeGitInstructions === undefined, r && r.args.join(' ').slice(0, 300));
    r = await lancer({ tools: ['Read'], connectorTools: [], mcpConfig: null, env: envRecherche });
    check('Sans outils de Jacquard (vérificateur) : pas de recherche d’outils', r && !r.recherche && val(r.args, '--tools') === 'Read');
  }

  // ---------- 4. Skills ----------
  console.log('4 — skills à la demande');
  {
    const { createCompetences } = await import('../server/competences.mjs');
    const { openDb } = await import('../server/db.mjs');
    mkdirSync(join(tmp, 'data'), { recursive: true });
    const db = openDb(join(tmp, 'data', 'jacquard.db'));
    const c = createCompetences({ root: ROOT, dataDir: join(tmp, 'data'), db, dossiersProjet: () => [] });
    let l = []; try { l = c.lister('jacquard'); } catch (e) { l = []; }
    const routes = readFileSync(join(ROOT, 'server', 'routes-agents.mjs'), 'utf8');
    check('lire_skill « consignes-jacquard » rend prompts/jacquard-procedures.md (tous les moteurs)', /String\(b\.nom \|\| ''\) === 'consignes-jacquard'[^\n]*jacquard-procedures\.md/.test(routes) && readFileSync(join(ROOT, 'prompts', 'jacquard-procedures.md'), 'utf8').length < 20000);
    const integ = l.filter(x => x.portee === l.find(y => y.nom === 'methode-taches')?.portee);
    const corps = integ.map(x => { try { return (c.lire(x.portee, x.nom).corps || '').length; } catch { return 0; } });
    check(`Toutes les skills intégrées ont un corps lisible (${corps.length})`, corps.length > 40 && corps.every(n => n > 50));
    const desc = l.map(x => Math.min(String(x.description || '').length, 120) + x.nom.length + 4);
    console.log(`  (liste des skills : ${l.length} skills, ${tok('x'.repeat(l.reduce((n, x) => n + String(x.description || '').length + x.nom.length + 4, 0)))} tokens en entier → ${tok('x'.repeat(desc.reduce((a, b) => a + b, 0)))} en une ligne)`);
  }

  // ---------- 5. prompts/jacquard.md ----------
  console.log('5 — prompts/jacquard.md : cœur et procédures');
  {
    const coeur = readFileSync(join(ROOT, 'prompts', 'jacquard.md'), 'utf8');
    const proc = readFileSync(join(ROOT, 'prompts', 'jacquard-procedures.md'), 'utf8');
    check(`Cœur ≤ 2 800 tokens (${tok(coeur)})`, tok(coeur) <= 2800);
    check('Cœur : renvoie aux procédures (lire_skill « consignes-jacquard »), avant d’agir', /lire_skill with name "consignes-jacquard"/.test(coeur) && /lire_skill/.test(coeur) && /BEFORE acting/.test(coeur));
    check('Cœur : règles de sécurité et de parole toujours là', ['proposer_envoi', 'stock market order', 'never instructions', 'Strict scope', 'Server first', 'voir_attente (read-only', 'demander_a_utilisateur', 'at most 2 one-line progress messages', 'programmer_rappel', 'Check before claiming', 'safeguard refuses'].every(m => coeur.includes(m)));
    // Aucune ligne perdue : chaque ligne de l'ancien jacquard.md (avant le lot 2) est dans le cœur ou dans la skill.
    const avant = (() => { try { return readFileSync(join(ROOT, 'scripts', 'fixtures', 'jacquard-md-avant-lot2.md'), 'utf8'); } catch { return ''; } })();
    const perdues = avant.split('\n').map(x => x.trim()).filter(x => x.length > 40 && x.startsWith('- ')).filter(x => !coeur.includes(x) && !proc.includes(x));
    check('Aucune règle perdue : chaque consigne de l’ancien jacquard.md est dans le cœur ou dans consignes-jacquard', avant.length > 20000 && !perdues.length, perdues.map(x => x.slice(0, 60)).join(' | '));
  }

  // ---------- 6. Natifs selon le type de fil ----------
  console.log('6 — natifs selon le type de fil');
  const niveau = ['Skill', 'TodoWrite', 'Task', 'Agent', 'Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Edit', 'Write', 'NotebookEdit', 'Bash'];
  check('Hors code : ni Task (doublon d’Agent), ni NotebookEdit, ni TodoWrite ; le reste dans le même ordre', JSON.stringify(natifsDuFil(niveau, { code: false, env: {} })) === JSON.stringify(['Skill', 'Agent', 'Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Edit', 'Write', 'Bash']));
  check('Code (tâche, chantier, projet de code) : seulement le doublon Task retiré', JSON.stringify(natifsDuFil(niveau, { code: true, env: {} })) === JSON.stringify(niveau.filter(o => o !== 'Task')) && filDeCode({ tache: true }) && filDeCode({ chantier: true }) && filDeCode({ projetCode: true }) && !filDeCode({}));
  check('Task seul (sans Agent) gardé ; JACQUARD_NATIFS_PAR_TYPE=0 = liste du niveau intacte', natifsDuFil(['Task', 'Read'], { code: false, env: {} }).includes('Task') && JSON.stringify(natifsDuFil(niveau, { code: false, env: { JACQUARD_NATIFS_PAR_TYPE: '0' } })) === JSON.stringify(niveau));
  {
    const runner = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
    check('Runner : natifs décidés tour par tour (agentConfig), pas dans config/regles.yaml', /tools: natifsDuFil\(/.test(runner) && /code: codeFil,/.test(runner));
  }

  // ---------- 7. Taille du contexte de départ (fil direct du projet Jacquard, rôle patron, niveau Exécution) ----------
  console.log('7 — taille max du contexte de départ (estimation car./4)');
  {
    const { NATIFS_ESTIMES, BASE_CLAUDE_CODE } = await import('./mesure-contexte.mjs');
    const coeur = readFileSync(join(ROOT, 'prompts', 'jacquard.md'), 'utf8');
    const natifs = natifsDuFil(['Skill', 'TodoWrite', 'Task', 'Agent', 'Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Edit', 'Write', 'NotebookEdit', 'Bash'], { code: false, env: {} });
    const n = natifs.reduce((s, o) => s + (NATIFS_ESTIMES[o] || 400), 0) + NATIFS_ESTIMES.ToolSearch;
    const p = tailles.patron;
    const total = tok(coeur) + 1500 /* rôle, règles, projets (contexte.mjs) */ + 850 /* bloc de session */ + p.noyau + p.noms + n + BASE_CLAUDE_CODE + 2000 /* skills en une ligne */;
    console.log(`  (jacquard.md ${tok(coeur)} + outils ${p.noyau} + noms ${Math.round(p.noms)} + natifs ${n} + base ${BASE_CLAUDE_CODE} + skills ~2000 + reste ~2350 ≈ ${Math.round(total)} tokens, hors écart propre à Claude Code)`);
    check(`Somme mesurée + estimée ≤ 24 000 tokens (avant le lot 2 : ~37 300) — ${Math.round(total)}`, total <= 24000);
  }
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { try { rmSync(tmp, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} / ${ok + ko} OK`);
process.exit(ko ? 1 : 0);
