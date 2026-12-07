// #23 (30/11) : conversation principale trop chère (~185 k tokens par tour). Mesuré : à chaque appel, 60 outils (89 k
// caractères, dont ~45 k pour Gmail et Agenda des connecteurs claude.ai, chargés en entier) et, après chaque résumé,
// ~65 k tokens d'historique rejoué (cible 80 k sur une fenêtre de 1 M). Corrections hors noyau vérifiées ici :
//   1. connecteurs claude.ai différés derrière la recherche d'outils de Claude Code (ENABLE_TOOL_SEARCH=true, outil
//      ToolSearch permis), outils de Jacquard toujours chargés (alwaysLoad) ; réglable (recherche_outils: false) ;
//   2. coordinateurs (principale, pilotes) : contexte visé après résumé 40 k au lieu de 80 k (réglable).
// Sans modèle : faux « claude » qui note ses arguments, son environnement et la config MCP reçue.
// Lancer : node --no-warnings scripts/test-contexte-principal.mjs
import { mkdtempSync, rmSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ciblesCompaction, reglagesCompaction } from '../server/fil-contexte.mjs';
import { createClaudeCli, mcpToujoursCharge, optionsRechercheOutils } from '../server/providers/claude-cli.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i.slice(0, 500) : JSON.stringify(i).slice(0, 500)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-ctx-principal-'));

try {
  // ---------- 1. Fonctions pures ----------
  const m = mcpToujoursCharge({ mcpServers: { jacquard: { command: 'node', args: ['mcp.mjs'], env: { A: '1' } }, playwright: { command: 'x' } } });
  check('MCP : serveurs de Jacquard toujours chargés (alwaysLoad), le reste intact', m.mcpServers.jacquard.alwaysLoad === true && m.mcpServers.playwright.alwaysLoad === true && m.mcpServers.jacquard.env.A === '1' && m.mcpServers.jacquard.command === 'node');
  check('Recherche d’outils : active par défaut', optionsRechercheOutils({}) === true);
  check('Recherche d’outils : coupée par recherche_outils: false', optionsRechercheOutils({ recherche_outils: false }) === false);
  process.env.JACQUARD_RECHERCHE_OUTILS = '0';
  check('Recherche d’outils : coupée par JACQUARD_RECHERCHE_OUTILS=0', optionsRechercheOutils({}) === false);
  delete process.env.JACQUARD_RECHERCHE_OUTILS;

  const R = { compaction_tokens_coordinateur: 200000 };
  const fil = ciblesCompaction({ provider: 'claude-cli', model: 'opus', regles: R, fenetre: 1000000 });
  const coord = ciblesCompaction({ provider: 'claude-cli', model: 'opus', regles: R, fenetre: 1000000, coordinateur: true, cibleCoordinateur: reglagesCompaction({}).cible_coordinateur_tokens });
  check('Fil ordinaire : cible après résumé inchangée (80 k sur 1 M)', fil.cibleApresTokens === 80000, fil.cibleApresTokens);
  check('Coordinateur : cible après résumé 40 k (résumé 16 k, mémoire 10 k, récents 14 k)', coord.cibleApresTokens === 40000 && coord.budgetResumeTokens === 16000 && coord.budgetMemoireTokens === 10000 && coord.budgetRecentsTokens === 14000, coord);
  check('Coordinateur : seuil de résumé inchangé (règle du noyau, 200 k)', coord.seuil === 200000, coord.seuil);
  const coord0 = ciblesCompaction({ provider: 'claude-cli', regles: R, fenetre: 1000000, coordinateur: true, cibleCoordinateur: reglagesCompaction({ cible_coordinateur_tokens: 0 }).cible_coordinateur_tokens });
  check('Réglage cible_coordinateur_tokens: 0 → comme les autres fils', coord0.cibleApresTokens === 80000, coord0.cibleApresTokens);
  check('Règle compaction_cible_tokens du noyau toujours prioritaire', ciblesCompaction({ provider: 'claude-cli', regles: { ...R, compaction_cible_tokens: 60000 }, fenetre: 1000000, coordinateur: true, cibleCoordinateur: 40000 }).cibleApresTokens === 60000);

  // ---------- 2. Faux « claude » : arguments, environnement, config MCP réellement passés ----------
  if (process.platform === 'win32') { console.log('(faux claude : sauté sous Windows, lancé sur le NAS)'); }
  else {
    const sortie = join(tmp, 'appel.json');
    const faux = join(tmp, 'claude-faux.cjs');
    writeFileSync(faux, `#!${process.execPath}
const fs = require('fs'); const a = process.argv.slice(2);
if (a.includes('-p')) { const i = a.indexOf('--mcp-config'); fs.writeFileSync(${JSON.stringify(sortie)}, JSON.stringify({ args: a, recherche: process.env.ENABLE_TOOL_SEARCH || null, mcp: i >= 0 ? JSON.parse(fs.readFileSync(a[i + 1], 'utf8')) : null })); }
process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: 'ok', session_id: 's' }) + '\\n');
`);
    chmodSync(faux, 0o755);
    const lancer = async (agent, cfg = {}) => {
      rmSync(sortie, { force: true });
      const p = createClaudeCli({ id: 'claude', commande: faux, ...cfg });
      try { for await (const _ of p.chat({ prompt: 'x', systemPrompt: 's', model: 'opus', cwd: tmp, agent })) { /* vide */ } } catch {}
      try { return JSON.parse(readFileSync(sortie, 'utf8')); } catch { return null; }
    };
    const mcpConfig = { mcpServers: { jacquard: { command: process.execPath, args: [join(ROOT, 'server', 'mcp.mjs')], env: { JACQUARD_ROLE: 'coordination' } } } };
    const conn = ['mcp__claude_ai_Gmail__search_threads', 'mcp__claude_ai_Google_Calendar__list_events'];
    // Conversation principale : aucun outil intégré, connecteurs activés.
    let r = await lancer({ tools: [], connectorTools: conn, mcpConfig });
    const val = (a, o) => { const i = a.indexOf(o); return i >= 0 ? a[i + 1] : null; };
    check('Principale avec connecteurs : ENABLE_TOOL_SEARCH=true', r?.recherche === 'true', r && JSON.stringify(r).slice(0, 300));
    check('Principale : ToolSearch donné (--tools) et permis (--allowed-tools)', r && val(r.args, '--tools') === 'ToolSearch' && val(r.args, '--allowed-tools').split(',').includes('ToolSearch'), r && r.args.join(' ').slice(0, 300));
    // Lot 2 tokens (06/12) : outils de Jacquard eux aussi derrière la recherche native (noyau marqué par le serveur, mode natif).
    check('Principale : outils de Jacquard en mode natif (noyau toujours chargé marqué par le serveur)', r?.mcp?.mcpServers?.jacquard?.env?.JACQUARD_OUTILS_MODE === 'natif' && !r.mcp.mcpServers.jacquard.alwaysLoad);
    check('Principale : connecteurs toujours permis', r && conn.every(c => val(r.args, '--allowed-tools').split(',').includes(c)));
    // Fil sans connecteur (lot 2 tokens, 06/12) : config MCP stricte, recherche d'outils pour les outils de Jacquard.
    r = await lancer({ tools: ['Read', 'Glob'], connectorTools: [], mcpConfig });
    check('Fil sans connecteur : ToolSearch pour les outils de Jacquard (mode natif), config MCP stricte', r && r.recherche === 'true' && val(r.args, '--tools') === 'Read,Glob,ToolSearch' && r.mcp?.mcpServers?.jacquard?.env?.JACQUARD_OUTILS_MODE === 'natif' && r.args.includes('--strict-mcp-config'), r && r.args.join(' ').slice(0, 300));
    // Réglage du fournisseur : retour à l'ancien comportement.
    r = await lancer({ tools: [], connectorTools: conn, mcpConfig }, { recherche_outils: false });
    check('recherche_outils: false → comme avant (tout chargé)', r && !r.recherche && val(r.args, '--tools') === '' && !r.mcp?.mcpServers?.jacquard?.alwaysLoad, r && r.args.join(' ').slice(0, 300));
  }

  // ---------- 3. Le garde ne voit pas ToolSearch (lecture des schémas d'outils, aucun effet) ; il voit toujours les connecteurs ----------
  const runner = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
  const matcher = /matcher: '([^']+)'/.exec(runner)?.[1] || '';
  check('Garde : les appels de connecteurs (mcp__…) restent gardés', new RegExp(`^(${matcher})$`).test('mcp__claude_ai_Gmail__search_threads'));
  check('Garde : ToolSearch hors du matcher (pas de refus « outil inconnu »)', !new RegExp(`^(${matcher})$`).test('ToolSearch'));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
