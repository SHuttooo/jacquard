// Codex a les mêmes outils que Claude dans Jacquard, mails et agenda compris (04/12/2026).
// Fil « Jacquard » passé sur Codex (gpt-6.2-sol) : « Gmail est indisponible dans ce fil avec Codex. Passe ce fil sur Claude ».
// Cause relevée dans le journal de Codex : Codex 0.172 demande une approbation pour chaque appel d'outil MCP et « codex exec »
// n'approuve jamais (« MCP tool call requires approval, but approval policy is never ») ; ses outils MCP sont aussi rangés
// dans son « mode code » sans être montrés. Ce test vérifie :
//  1. la configuration MCP passée à Codex (outils de Jacquard approuvés d'office, délai d'une carte d'accord) ;
//  2. le serveur MCP jacquard donne bien les outils mail et agenda aux rôles que Codex tient ;
//  3. la consigne envoyée à Codex (outils sur tools.mcp__jacquard__…, jamais « passe sur Claude ») ;
//  4. la bascule de secours : un renvoi vers un autre moteur devient une erreur « outil absent », que le runner passe à un
//     moteur capable avec une ligne « ↪ » visible ; un vrai appel d'outil garde son nom (mcp__jacquard__chercher_mails) ;
//  5. le routage par capacité « mails_agenda ».
import { readFileSync, writeFileSync, mkdtempSync, rmSync, chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { argsMcpCodex, CONSIGNE_OUTILS_CODEX, createCodexCli } from '../server/providers/codex-cli.mjs';
import { besoinsDuTour, moteurPeut, ordonnerParCapacites, renvoiVersAutreMoteur, ErreurOutilAbsent, nomCapacite, trierSecours, estDevoir, nommeAutreMoteur } from '../server/capacites-moteurs.mjs';
import { essentielsLocal } from '../server/outils-jacquard-local.mjs';

let ok = 0, ko = 0;
const check = (nom, c, info = '') => { if (c) { ok++; console.log('OK   ', nom); } else { ko++; console.log('ÉCHEC', nom, String(info).slice(0, 400)); } };
const lire = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const T = mkdtempSync(join(tmpdir(), 'test-codex-outils-'));

// ---------- 1. Configuration MCP de Codex ----------
const agent = { mcpConfig: { mcpServers: { jacquard: { command: '/usr/bin/node', args: ['/app/server/mcp.mjs'], env: { JACQUARD_URL: 'http://127.0.0.1:7777', JACQUARD_TOKEN: 'jeton-secret', MCP_TOOL_TIMEOUT: '2400000' } } } }, tools: ['Read'], env: { JACQUARD_DIRS: T } };
{
  const m = argsMcpCodex(agent), ligne = m.args.join(' ');
  check('Codex : outils de jacquard approuvés d’office (sinon « requires approval, but approval policy is never »)', /mcp_servers\.jacquard\.default_tools_approval_mode="approve"/.test(ligne), ligne);
  check('Codex : outils de jacquard-fichiers approuvés d’office aussi', /mcp_servers\.jacquard-fichiers\.default_tools_approval_mode="approve"/.test(ligne), ligne);
  check('Codex : une carte d’accord peut attendre l’utilisateur 40 min (tool_timeout_sec=2400)', /mcp_servers\.jacquard\.tool_timeout_sec=2400\b/.test(ligne), ligne);
  check('Codex : jeton toujours hors de la ligne de commande', !ligne.includes('jeton-secret') && m.env.JACQUARD_TOKEN === 'jeton-secret');
  check('Codex sans outils de Jacquard : aucun argument', argsMcpCodex({}).args.length === 0);
}

// ---------- 2. Outils mail et agenda servis par le MCP jacquard, rôle par rôle ----------
async function listeOutils(role) {
  const p = spawn(process.execPath, ['--no-warnings', new URL('../server/mcp.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')], {
    env: { ...process.env, JACQUARD_URL: 'http://127.0.0.1:9', JACQUARD_TOKEN: 'x', JACQUARD_PROJECT: 'jacquard', JACQUARD_THREAD: '', JACQUARD_ROLE: role, JACQUARD_CLIENT: 'codex', JACQUARD_OUTILS_MODE: 'complet' },
    stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
  });
  let buf = '';
  const r = await new Promise((res, rej) => {
    const t = setTimeout(() => { p.kill(); rej(new Error('mcp.mjs muet')); }, 20000);
    p.stdout.on('data', d => { buf += d; for (const l of buf.split('\n')) { try { const m = JSON.parse(l); if (m.id === 2) { clearTimeout(t); res(m.result.tools.map(x => x.name)); } } catch {} } });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  });
  p.kill();
  return r;
}
for (const role of ['coordination', 'fil', 'pilote', 'code', 'patron']) {
  try {
    const noms = await listeOutils(role);
    const attendus = role === 'coordination' ? ['chercher_mails', 'lire_mail', 'lire_agenda', 'comptes_google'] : ['chercher_mails', 'lire_mail', 'brouillon_mail', 'lire_agenda', 'comptes_google'];
    const manque = attendus.filter(n => !noms.includes(n));
    check(`MCP jacquard, rôle ${role} : outils mail et agenda présents`, !manque.length, `manque : ${manque.join(', ')}`);
  } catch (e) { check(`MCP jacquard, rôle ${role} : liste des outils`, false, e.message); }
}
check('Modèle local, conversation principale : chercher_mails listé d’emblée', essentielsLocal('coordination').includes('chercher_mails'));

// ---------- 3. Consigne de Codex ----------
check('Consigne Codex : outils sur tools.mcp__jacquard__…, mails et agenda nommés', /tools\.mcp__jacquard__chercher_mails/.test(CONSIGNE_OUTILS_CODEX) && /lire_agenda/.test(CONSIGNE_OUTILS_CODEX) && /ALL_TOOLS/.test(CONSIGNE_OUTILS_CODEX));
check('Consigne Codex : jamais « change de moteur », OUTIL_ABSENT à la place', /JAMAIS/.test(CONSIGNE_OUTILS_CODEX) && /OUTIL_ABSENT:/.test(CONSIGNE_OUTILS_CODEX));

// ---------- 4. Bascule de secours ----------
{
  const phrase = 'Je ne peux pas te donner une liste à jour : Gmail est indisponible dans ce fil avec Codex. Passe ce fil sur Claude pour que je relise tes boîtes pro et perso.';
  check('Renvoi réel du 04/12 reconnu (outil absent : Gmail)', renvoiVersAutreMoteur(phrase) === 'outil absent : Gmail', renvoiVersAutreMoteur(phrase));
  const hw1 = 'Le HW1 n’a pas démarré. Le contrôle automatique d’autorisation a refusé le lancement du fil, et cette session ne permet pas de le valider. Reprends la demande avec Claude dans Jacquard pour lancer le travail à partir du PDF joint et de tes anciens rendus M2.';
  check('Renvoi réel du 04/12 13h13 (HW1, « Reprends la demande avec Claude ») reconnu', !!renvoiVersAutreMoteur(hw1), hw1);
  check('« Je lance le fil avec Claude Opus » (travail de l’agent) : pas un renvoi', renvoiVersAutreMoteur('Je lance le fil avec Claude Opus pour le HW1.') === null);
  check('OUTIL_ABSENT reconnu', renvoiVersAutreMoteur('OUTIL_ABSENT: recherche web') === 'outil absent : recherche web');
  check('Vraie réponse : pas de renvoi', renvoiVersAutreMoteur('Voici tes mails perso : Fortuneo (alerte de connexion), URSSAF…') === null && renvoiVersAutreMoteur('Claude a fini ce travail hier, voici le résumé.') === null);
  const e = new ErreurOutilAbsent('outil absent : Gmail', 'Codex');
  check('ErreurOutilAbsent : marquée pour le runner, raison courte', e.outil_absent === true && e.raison === 'outil absent : Gmail');
  const R = lire('server/runner.mjs');
  check('Runner : la phrase d’avancement déjà écrite n’empêche pas la bascule', /\(!out\.trim\(\) \|\| e\?\.outil_absent\) && rang < chain\.length - 1/.test(R) && /\(!out\.trim\(\) \|\| e\?\.outil_absent\) && \(!tools\.length \|\| e\?\.outil_absent\)/.test(R));
  check('Runner : un outil absent passe au moteur suivant avec la ligne « ↪ »', /e\?\.outil_absent && !bascule\) bascule = \{ de: provider/.test(R) && /\(!tools\.length \|\| e\?\.outil_absent\)/.test(R), '');
}

// Faux Codex (Linux, NAS) : renvoi → erreur, sans texte rendu ; outil MCP → vrai nom, réponse rendue.
if (process.platform !== 'win32') {
  const H = join(T, 'home'); mkdirSync(join(H, '.codex'), { recursive: true });
  const faux = (nom, lignes) => {
    const f = join(T, nom + '.cjs'), j = join(T, nom + '.json');
    writeFileSync(f, `#!/usr/bin/env node
const fs = require('fs'); let entree = ''; process.stdin.on('data', d => entree += d); process.stdin.on('end', () => {
  fs.writeFileSync(${JSON.stringify(j)}, JSON.stringify({ args: process.argv.slice(2), entree }));
  for (const l of ${JSON.stringify(lignes)}) console.log(JSON.stringify(l));
});
`); chmodSync(f, 0o755);
    return { f, j };
  };
  const HOME = process.env.HOME; process.env.HOME = H;
  const tour = async f => { const p = createCodexCli({ id: 'codex', commande: f, modele_defaut: 'gpt-6.2-sol' }); const evs = []; let err = null;
    try { for await (const ev of p.chat({ prompt: 'ok liste moi maintenant les mails', systemPrompt: 'Tu es Jacquard.', model: '', cwd: T, agent })) evs.push(ev); } catch (x) { err = x; }
    return { evs, err }; };
  const a = faux('renvoi', [{ type: 'thread.started', thread_id: 't1' }, { type: 'item.completed', item: { type: 'agent_message', text: 'Gmail est indisponible dans ce fil avec Codex. Passe ce fil sur Claude.' } }, { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }]);
  const r1 = await tour(a.f);
  const vu = JSON.parse(readFileSync(a.j, 'utf8'));
  check('Faux Codex : consigne des outils de Jacquard dans les instructions', vu.entree.includes('tools.mcp__jacquard__chercher_mails') && vu.entree.includes('Tu es Jacquard.'));
  check('Faux Codex : approbation d’office passée en argument', vu.args.join(' ').includes('mcp_servers.jacquard.default_tools_approval_mode="approve"'), vu.args.join(' '));
  check('Faux Codex : renvoi « passe sur Claude » → ErreurOutilAbsent, aucun texte rendu', r1.err?.outil_absent === true && /Gmail/.test(r1.err.raison) && !r1.evs.some(e => e.type === 'text'), r1.err?.message);
  const b = faux('outil', [{ type: 'thread.started', thread_id: 't2' },
    { type: 'item.completed', item: { type: 'mcp_tool_call', server: 'jacquard', tool: 'chercher_mails', arguments: { requete: 'newer_than:7d' }, status: 'completed', error: null } },
    { type: 'item.completed', item: { type: 'agent_message', text: 'Voici tes mails : Fortuneo, URSSAF.' } }, { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }]);
  const r2 = await tour(b.f);
  check('Faux Codex : appel MCP rendu sous son vrai nom (mcp__jacquard__chercher_mails)', r2.evs.some(e => e.type === 'tool' && e.name === 'mcp__jacquard__chercher_mails' && e.input?.requete === 'newer_than:7d'), JSON.stringify(r2.evs.filter(e => e.type === 'tool')));
  check('Faux Codex : réponse après l’outil rendue, sans bascule', !r2.err && r2.evs.some(e => e.type === 'text' && /Fortuneo/.test(e.text)), r2.err?.message);
  // Cas réel du 04/12 13h13 (HW1) : phrase d'avancement, lancer_fil refusé par Codex (approbation), puis « reprends avec Claude ».
  const c = faux('hw1', [{ type: 'thread.started', thread_id: 't3' },
    { type: 'item.completed', item: { type: 'agent_message', text: 'Je reprends tes anciens rendus M2 comme référence pour le style du HW1.' } },
    { type: 'item.completed', item: { type: 'mcp_tool_call', server: 'jacquard', tool: 'lancer_fil', arguments: { titre: 'HW1' }, status: 'failed', error: { message: 'MCP tool call requires approval, but approval policy is never' } } },
    { type: 'item.completed', item: { type: 'agent_message', text: 'Le HW1 n’a pas démarré : le lancement du fil a été refusé.' } }, { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }]);
  const r3 = await tour(c.f);
  check('Faux Codex HW1 : outil refusé par Codex puis échec → ErreurOutilAbsent (bascule), même après une phrase d’avancement', r3.err?.outil_absent === true && r3.evs.some(e => e.type === 'tool' && e.name === 'mcp__jacquard__lancer_fil'), r3.err?.message);
  process.env.HOME = HOME;
} else console.log('(faux Codex sauté sous Windows : lancé sur le NAS)');

// ---------- 5. Routage par capacité ----------
{
  const P = (id, type, extra = {}) => ({ id, type, ...extra });
  const claude = { provider: P('claude', 'claude-cli'), model: 'opus' };
  const codex = { provider: P('codex', 'codex-cli'), model: 'gpt-6.2-sol' };
  const codexNu = { provider: P('codex', 'codex-cli', { outils_jacquard: false }), model: 'gpt-6.2-sol' };
  check('« liste moi maintenant les mails » → besoin mails et agenda', besoinsDuTour('ok liste moi maintenant les mails').has('mails_agenda'));
  check('« mon agenda de demain » → besoin mails et agenda', besoinsDuTour('Qu’est-ce que j’ai dans mon agenda demain ?').has('mails_agenda'));
  check('« maillage » n’est pas un mail', !besoinsDuTour('Corrige le maillage du robot').has('mails_agenda'));
  check('Codex (outils de Jacquard) sait lire les mails : pas de bascule', moteurPeut(codex.provider, 'mails_agenda') && !ordonnerParCapacites([codex], new Set(['mails_agenda'])).change);
  const oc = ordonnerParCapacites([codexNu], new Set(['mails_agenda']), { secours: [claude] });
  check('Codex sans outils de Jacquard : la demande de mails part chez Claude', oc.change && oc.chain[0].provider.id === 'claude' && oc.manque.includes('mails_agenda'), JSON.stringify(oc.manque));
  check('Ligne d’activité lisible', nomCapacite('mails_agenda') === 'mails et agenda');
}

// ---------- 6. Secours : Gemini d'abord, Claude en dernier ; TP et devoirs → Gemini (L’utilisateur, 04/12) ----------
{
  const P = (id, type) => ({ provider: { id, type }, model: '' });
  const ordre = trierSecours([P('claude', 'claude-cli'), P('codex', 'codex-cli'), P('antigravity', 'agy-cli'), P('claude2', 'claude-cli')]).map(e => e.provider.id);
  check('Ordre de secours : Gemini, Codex, puis Claude (ordre gardé entre Claude)', JSON.stringify(ordre) === '["antigravity","codex","claude","claude2"]', ordre);
  const R = lire('server/runner.mjs');
  check('Runner : outil absent → suite de la chaîne refaite (Gemini d’abord) avant le secours', /if \(e\?\.outil_absent && !arretForce && !ac\.signal\.aborted\) \{ try \{ chaineApresOutilAbsent\(/.test(R) && /function secoursHorsClaude\(/.test(R) && /trierSecours\(reste\)/.test(R));
  check('Runner : routage d’avance (mails, web…) avec Gemini avant Claude', /secours = trierSecours\(\[\.\.\.secoursHorsClaude\(\{ besoins: \[\.\.\.besoins\] \}\), \.\.\.secours\]\)/.test(R));
  check('« Faire le HW1 de robotique », « TP5 - Driver Virtuel » : devoirs', estDevoir('Faire le HW1 de robotique') && estDevoir('TP5 - Driver Virtuel') && !estDevoir('Trier les photos de famille'));
  check('Brief qui nomme Claude : pas forcé sur Gemini', nommeAutreMoteur('Fais le TP4 avec Claude Opus') && !nommeAutreMoteur('Résoudre le HW1 dans le style de l’utilisateur'));
  const RA = lire('server/routes-agents.mjs');
  check('lancer_fil : TP ou devoir → antigravity:auto, avec une ligne d’activité', /estDevoir\(txt\) && !\/\^antigravity:\/\.test\(String\(sel\)\) && !nommeAutreMoteur\(txt\)/.test(RA) && /sel = 'antigravity:auto'/.test(RA) && /TP ou devoir : confié à Gemini/.test(RA));
}

rmSync(T, { recursive: true, force: true });
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
