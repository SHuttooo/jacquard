// Claude via Claude Code en mode automatique (claude -p), connecté à l'abonnement. Aucune clé API.
import { which, runLines, tryJson, modeleReel, effortReel, envAgent, lancer, tuerArbre } from './proc.mjs';
import * as chaud from './chaud.mjs';
import { execFile } from 'node:child_process';
import { writeFileSync, rmSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { creerCompteur } from '../comptage.mjs';
import { nettoyerSortieOutil } from '../../web/lignes-techniques.js'; // notes du harnais hors du fil (fiche 244e5e045325)

// Fichiers temporaires (consigne, config MCP avec le jeton, en 0600) : effacés à la fin du tour, ET à la sortie du
// processus pour ceux d'un tour qui n'a pas fini (1/12 : 68 jacquard-mcp-*.json restés dans /tmp du conteneur depuis 00:53,
// laissés par des processus arrêtés en plein tour : redémarrages, scripts d'essai lancés dans le conteneur, process.exit()).
const tempVivants = new Set();
function ecrireTemp(nom, contenu, ext) {
  const f = join(tmpdir(), `jacquard-${nom}-${randomBytes(8).toString('hex')}.${ext}`);
  writeFileSync(f, contenu, { encoding: 'utf8', mode: 0o600 });
  tempVivants.add(f);
  return f;
}
export function effacerTemp(f) { if (!f) return; tempVivants.delete(f); try { rmSync(f, { force: true }); } catch {} }
process.on('exit', () => { for (const f of tempVivants) try { rmSync(f, { force: true }); } catch {} });
// Ménage au démarrage : ceux d'un processus arrêté net (SIGKILL, plantage), vieux de plus de 6 h (aucun tour n'en dure
// autant ; un fichier récent peut appartenir à un autre processus en cours, il n'est pas touché).
export function menageTemp({ dossier = tmpdir(), ageMs = 6 * 3600e3, maintenant = Date.now() } = {}) {
  let n = 0;
  try {
    for (const nom of readdirSync(dossier)) {
      if (!/^jacquard-(sys|mcp)-[0-9a-f]{16}\.(txt|json)$/.test(nom)) continue;
      const f = join(dossier, nom);
      try { if (maintenant - statSync(f).mtimeMs > ageMs) { rmSync(f, { force: true }); n++; } } catch {}
    }
  } catch {}
  return n;
}
menageTemp();
chaud.brancherEffacement(effacerTemp);
// État en cache 60 s : « claude --version » ne bloque plus le serveur à chaque tour (audit B5).
// Options de la commande installée (lues dans « claude --help ») : une option récente n'est passée que si elle existe.
// Lecture en arrière-plan, jamais attendue par un tour (intégration 29/11 : un « --help » lent ou bloqué retardait le
// démarrage de l'agent jusqu'à 15 s, avant le branchement des messages en cours de tour). Tant qu'elle n'est pas connue,
// l'option n'est pas passée ; un échec est réessayé au plus toutes les 10 min.
let aideCli = null, aideEnCours = false, aideEchec = 0;
function optionConnue(b, opt) {
  if (aideCli == null && !aideEnCours && Date.now() - aideEchec > 600000) {
    aideEnCours = true;
    try {
      const c = execFile(b, ['--help'], { encoding: 'utf8', timeout: 15000, windowsHide: true, env: envAgent() }, (e, out) => {
        aideEnCours = false;
        if (e || !out) aideEchec = Date.now(); else aideCli = String(out);
      });
      c.stdin?.end();
    } catch { aideEnCours = false; aideEchec = Date.now(); }
  }
  return !!aideCli && aideCli.includes(opt);
}
let cacheEtat = { at: 0, val: null };
let generationEtat = 0;
// Serveurs MCP du compte claude.ai vus au démarrage des agents (pour ne garder ensuite que ceux qui sont activés).
const serveursVus = new Set(['claude_ai_Gmail', 'claude_ai_Google_Calendar', 'claude_ai_Google_Drive', 'claude_ai_Slack', 'claude_ai_Claude_Docs', 'claude_ai_Higgsfield']);
// Nom affiché d'un connecteur claude.ai (celui de deniedMcpServers) depuis son préfixe d'outils : claude_ai_Google_Drive → « claude.ai Google Drive ».
export const nomServeurClaudeAi = sv => `claude.ai ${String(sv).replace(/^claude_ai_/, '').replace(/_/g, ' ')}`;

/** #23 : recherche d'outils de Claude Code pour les connecteurs (par défaut oui ; recherche_outils: false ou JACQUARD_RECHERCHE_OUTILS=0 la coupe). */
export const optionsRechercheOutils = (cfg = {}) => cfg.recherche_outils !== false && process.env.JACQUARD_RECHERCHE_OUTILS !== '0';
/** Config MCP où les serveurs de Jacquard (jacquard, playwright) restent toujours chargés : seuls les connecteurs sont différés. */
export function mcpToujoursCharge(mcpConfig = {}) {
  const sv = Object.fromEntries(Object.entries(mcpConfig.mcpServers || {}).map(([k, v]) => [k, { ...v, alwaysLoad: true }]));
  return { ...mcpConfig, mcpServers: sv };
}

// Lot 2 de l'audit tokens (06/12) : outils de Jacquard derrière la recherche d'outils NATIVE de Claude Code. Le serveur
// jacquard passe en mode « natif » (server/mcp-socle.mjs) : il liste tous les outils du rôle et marque un petit noyau
// toujours chargé ; Claude Code diffère le reste (noms seuls au départ, ToolSearch charge un outil pour l'appel suivant).
// Coupé par outils_natifs: false (config du fournisseur), JACQUARD_OUTILS_NATIFS=0, ou un mode d'outils imposé
// (JACQUARD_OUTILS_MODE, JACQUARD_OUTILS_COMPLETS=1) : on retombe alors sur l'ancien comportement.
export const optionsOutilsNatifs = (cfg = {}, env = process.env) => cfg.outils_natifs !== false && env.JACQUARD_OUTILS_NATIFS !== '0'
  && !env.JACQUARD_OUTILS_MODE && env.JACQUARD_OUTILS_COMPLETS !== '1' && optionsRechercheOutils(cfg);
// Réglages de Claude Code qui allègent le contexte de départ (lot 2, 06/12), passés par --settings :
//  - skillListingMaxDescChars : la liste des skills ne garde que le nom et une ligne de description (le corps est lu à
//    la demande par l'outil Skill, comme avant). Défaut 120 caractères ; skills_desc_car (config) ou JACQUARD_SKILLS_DESC_CAR
//    pour changer, 0 pour garder les descriptions entières.
//  - includeGitInstructions: false hors code (agent.code faux : conversation, recherche, document) : le mode d'emploi
//    commit / pull request de Claude Code n'y sert pas. Gardé pour les fils de code, les chantiers et les tâches.
export function reglagesContexte(cfg = {}, agent = {}, env = process.env) {
  const r = {};
  const brut = env.JACQUARD_SKILLS_DESC_CAR ?? cfg.skills_desc_car;
  const car = brut == null || brut === '' ? 120 : Math.floor(Number(brut));
  if (Number.isFinite(car) && car > 0 && [].concat(agent.pluginDir || []).length) r.skillListingMaxDescChars = car;
  if (agent.code === false) r.includeGitInstructions = false;
  return r;
}
/** Config MCP pour la recherche d'outils : jacquard en mode natif (noyau marqué par le serveur), les autres serveurs toujours chargés. */
export function mcpRechercheNative(mcpConfig = {}) {
  const sv = Object.fromEntries(Object.entries(mcpConfig.mcpServers || {}).map(([k, v]) => {
    if (k !== 'jacquard' || v?.env?.JACQUARD_OUTILS_MODE || v?.env?.JACQUARD_OUTILS_COMPLETS === '1') return [k, { ...v, alwaysLoad: true }];
    const { alwaysLoad, ...reste } = v;
    return [k, { ...reste, env: { ...(v.env || {}), JACQUARD_OUTILS_MODE: 'natif' } }];
  }));
  return { ...mcpConfig, mcpServers: sv };
}

export function createClaudeCli(cfg) {
  const bin = () => which(cfg.commande || 'claude');

  const fournisseur = {
    ...cfg,
    supportsHistory: false, // garde sa propre conversation via --resume
    supportsTools: true,

    async status({ rafraichir = false } = {}) {
      if (!rafraichir && cacheEtat.val && Date.now() - cacheEtat.at < 60000) return cacheEtat.val;
      const generation = ++generationEtat;
      const b = bin();
      if (!b) return { ok: false, detail: 'commande « claude » introuvable', models: cfg.modeles || [] };
      const val = await new Promise(res => execFile(b, ['--version'], { encoding: 'utf8', timeout: 15000, windowsHide: true, env: envAgent() }, (err, out) =>
        res(err ? { ok: false, detail: String(err.message).slice(0, 200), models: cfg.modeles || [] } : { ok: true, detail: out.trim(), models: cfg.modeles || [] })));
      if (generation === generationEtat) cacheEtat = { at: Date.now(), val };
      return val;
    },

    /**
     * agent : { tools: [..], mcpConfig: {...}, hooksSettings: {...}, env: {...}, jsonSchema, ephemeral }
     */
    async *chat({ prompt, systemPrompt, model, sessionId, cwd, signal, agent = {} }) {
      const b = bin();
      if (!b) throw new Error('commande « claude » introuvable');
      const { args, env, fichiers } = preparer({ b, systemPrompt, model, sessionId, agent });
      // Claude « chaud » (chaud.mjs) : le processus lancé d'avance à la fin du tour précédent, s'il a exactement ces réglages.
      let aEffacer = fichiers, reprise = null;
      if (chaud.chaudActif(cfg) && !agent.ephemeral) {
        const r = chaud.prendre(chaud.cleLancement({ bin: b, args, cwd, env, fichiers }), tuerArbre);
        if (r.pret) { reprise = r.pret; aEffacer = [...fichiers, ...r.pret.fichiers]; }
        if (r.raison !== 'aucun') console.log(`[chaud] ${r.pret ? `processus prêt repris (attendait depuis ${Math.round(r.pret.attente_ms / 1000)} s)` : `processus prêt écarté : ${r.raison}`}`);
      }
      yield* tour.call(this, { b, args, env, aEffacer, reprise, prompt, cwd, signal, agent });
    },

    /**
     * Lance d'avance le processus du PROCHAIN tour (mêmes réglages, même session) : il attend son message (chaud.mjs).
     * Rend vrai s'il a été lancé. Jamais pour un appel éphémère ni sans session à reprendre.
     */
    prechauffer({ systemPrompt, model, sessionId, cwd, agent = {} }) {
      if (!chaud.chaudActif(cfg) || agent.ephemeral || !sessionId) return false;
      const b = bin();
      if (!b) return false;
      const { args, env, fichiers } = preparer({ b, systemPrompt, model, sessionId, agent });
      let child;
      try { child = lancer(b, args, { cwd, env }); }
      catch { for (const f of fichiers) effacerTemp(f); return false; }
      child.on('error', () => {});
      child.stdin.on('error', () => {});
      chaud.deposer({ cle: chaud.cleLancement({ bin: b, args, cwd, env, fichiers }), child, fichiers, cwd, sessionId, tuerArbre });
      return true;
    },
  };

  // Arguments, fichiers temporaires et environnement d'un lancement de Claude Code (tour, ou processus prêt d'avance).
  function preparer({ b, systemPrompt, model, sessionId, agent = {} }) {
      let sysFile = null;
      const conn = agent.connectorTools || [];
      // #23 (30/11) : outils des connecteurs claude.ai (Gmail, Agenda, Drive…) DIFFÉRÉS derrière la recherche d'outils de
      // Claude Code. Mesuré sur la conversation principale : 60 outils, 89 k caractères à chaque appel, dont ~45 k pour
      // Gmail et Agenda, chargés en entier (la recherche automatique ne se déclenche qu'au-delà de 10 % d'une fenêtre de
      // 1 M). Les outils de Jacquard restent toujours chargés (alwaysLoad) ; un connecteur se charge à la demande (ToolSearch).
      // Retour à l'ancien comportement : recherche_outils: false dans la config du fournisseur, ou JACQUARD_RECHERCHE_OUTILS=0.
      // Lot 2 (06/12) : outils de Jacquard eux aussi différés (noyau toujours chargé), avec ou sans connecteurs.
      const natif = !!agent.mcpConfig?.mcpServers?.jacquard && optionsOutilsNatifs(cfg);
      const differer = (conn.length > 0 || natif) && optionsRechercheOutils(cfg);
      const tools = [...(agent.tools || cfg.outils || []), ...(differer ? ['ToolSearch'] : [])].join(',');
      const allowed = [tools, agent.mcpConfig ? 'mcp__jacquard' : '', ...conn].filter(Boolean).join(',');
      const args = [
        '-p',
        // Entrée en flux : les messages que l’utilisateur écrit pendant le tour sont donnés à l'agent en cours de route (comme Claude Code).
        '--input-format', 'stream-json',
        '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
        '--model', modeleReel(model, cfg.modele_defaut) || 'opus',
        // Config isolée : pas les réglages perso de l’utilisateur. Les MCP perso et les connecteurs claude.ai ne sont chargés
        // que si le projet a des connecteurs activés, et alors seuls les outils listés sont permis (dontAsk refuse le reste).
        ...(conn.length ? [] : ['--strict-mcp-config']),
        '--setting-sources', 'project',
        '--tools', tools,
        '--allowed-tools', allowed,
        '--permission-mode', 'dontAsk',
        // Jacquard patron : ce que le garde « demande » part vers l’utilisateur (outil jacquard demander_permission) ; sinon personne ne répond = refus.
        ...(agent.permissionTool ? ['--permission-prompts', 'host', '--permission-prompt-tool', 'mcp__jacquard__demander_permission'] : ['--permission-prompts', 'none']),
        // Prompt système par fichier : pas de limite de longueur de ligne de commande, et illisible par les autres programmes (audit B4).
        '--append-system-prompt-file', (sysFile = ecrireTemp('sys', systemPrompt, 'txt')),
        // Socle (29/11) : le prompt système de Jacquard est désormais STABLE (niveau, contexte du projet, consigne du tour, heure
        // et consommation sont dans le message). L'instantané le fige pour toute la session : chaque reprise renvoie
        // exactement le même système (tools → système → historique restent en cache), même si l'état git, la date ou
        // l'environnement rendus par Claude Code changent entre deux tours. Il est refait à chaque nouvelle session
        // (compaction, passation, changement de modèle).
        '--system-prompt-snapshot', 'on',
      ];
      // Sections propres à la machine (dossier courant, environnement, état git) placées dans le premier message au lieu du
      // système : deux sessions du même rôle et du même projet partagent alors le même préfixe en cache (fils, tâches).
      if (optionConnue(b, '--exclude-dynamic-system-prompt-sections')) args.push('--exclude-dynamic-system-prompt-sections');
      // Config MCP (avec le jeton) dans un fichier temporaire, pas sur la ligne de commande visible par tous les programmes.
      let mcpFile = null;
      if (agent.mcpConfig) { mcpFile = ecrireTemp('mcp', JSON.stringify(natif ? mcpRechercheNative(agent.mcpConfig) : differer ? mcpToujoursCharge(agent.mcpConfig) : agent.mcpConfig), 'json'); args.push('--mcp-config', mcpFile); }
      // Connecteurs claude.ai non voulus pour ce projet : ses outils étaient retirés (--disallowed-tools, plus bas) mais
      // Claude Code chargeait quand même le serveur et ses CONSIGNES (01/12, session de la routine Suivi : Higgsfield,
      // Slack, Docs et Drive, 7 500 caractères à chaque appel). deniedMcpServers ne charge pas le serveur du tout.
      const reglages = { ...(agent.hooksSettings || {}), ...reglagesContexte(cfg, agent) };
      if (conn.length) {
        const voulus = new Set(conn.map(t => t.split('__')[1]));
        const refuses = [...serveursVus].filter(sv => /^claude_ai_/.test(sv) && !voulus.has(sv)).map(nomServeurClaudeAi);
        if (refuses.length) reglages.deniedMcpServers = [...(reglages.deniedMcpServers || []), ...refuses.map(serverName => ({ serverName }))];
      }
      if (Object.keys(reglages).length) args.push('--settings', JSON.stringify(reglages));
      if (agent.jsonSchema) args.push('--json-schema', JSON.stringify(agent.jsonSchema));
      if (agent.ephemeral) args.push('--no-session-persistence');
      if (effortReel(agent.effort)) args.push('--effort', effortReel(agent.effort));
      if (agent.maxTurns) args.push('--max-turns', String(agent.maxTurns));
      if (agent.budgetUsd) args.push('--max-budget-usd', String(agent.budgetUsd));
      for (const d of [].concat(agent.pluginDir || [])) args.push('--plugin-dir', d);
      for (const d of agent.addDirs || []) args.push('--add-dir', d);
      if (sessionId) args.push('--resume', sessionId);
      // Connecteurs : seuls les serveurs activés pour ce projet restent dans le contexte de l'agent (audit G10, coût en tokens).
      // Les autres serveurs du compte (vus lors des tours précédents) sont retirés avec --disallowed-tools.
      if (conn.length) {
        const voulus = new Set(conn.map(t => t.split('__')[1]));
        const retires = [...serveursVus].filter(sv => !voulus.has(sv) && sv !== 'jacquard' && sv !== 'playwright');
        // 30/11 (fiche 747c406cf091) : outils d'écriture ou de suppression des connecteurs gardés (trash_thread, delete_event…)
        // retirés eux aussi du contexte ; le garde les refuse de toute façon (lecture seule par défaut).
        const interdits = (agent.connectorDenied || []).filter(t => voulus.has(t.split('__')[1]));
        if (retires.length || interdits.length) args.push('--disallowed-tools', [...retires.map(sv => `mcp__${sv}`), ...interdits].join(','));
      }
      // Bornes natives : pas de mémoire automatique ni de workflows propres à Claude Code dans les agents de Jacquard.
      // 01/12 (chantier harnais-reel) : sans les skills livrées avec Claude Code (dataviz, code-review, loop, schedule,
      // claude-api, init…), faites pour un développeur dans son terminal et doublées par celles de Jacquard (plugin/skills).
      // Mesuré sur le NAS : liste des skills de 20 500 à 13 300 caractères, environ 1 800 tokens de moins par session.
      // Les skills du plugin de Jacquard et des projets restent. Retour arrière : JACQUARD_SKILLS_CLAUDE=1.
      const env = {
        ...agent.env,
        CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
        CLAUDE_CODE_DISABLE_WORKFLOWS: '1',
        ...(process.env.JACQUARD_SKILLS_CLAUDE === '1' ? {} : { CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: '1' }),
        // envAgent retire les clés à null, y compris si le serveur les définit dans son environnement.
        ENABLE_TOOL_SEARCH: differer ? 'true' : null,
      };
      return { args, env, fichiers: [sysFile, mcpFile].filter(Boolean), differer };
  }

  // Un tour : écrit le message sur l'entrée du processus (lancé ici, ou prêt d'avance) et rend ses événements.
  async function* tour({ b, args, env, aEffacer, reprise, prompt, cwd, signal, agent }) {

      const ligne = t => JSON.stringify({ type: 'user', message: { role: 'user', content: t } }) + '\n';
      let enfant = null, ferme = false;
      const fermer = () => { if (!ferme) { ferme = true; try { enfant?.stdin.end(); } catch {} } };
      try {
      // Message écrit pendant le tour (R15, server/file-messages.mjs) : il reste chez Jacquard (modifiable, annulable) et
      // n'est écrit sur l'entrée de Claude Code que PENDANT un outil : Claude Code le joint au résultat de cet outil
      // (point d'arrêt entre deux outils). Arrivé pendant que le modèle écrit sans outil : il attend le prochain outil,
      // ou part dans le tour suivant (jamais écrit sur « result »). Avis urgents de Jacquard (arrêt propre) : tout de suite.
      // Jamais au milieu d'un lot d'outils parallèles : on attend que la réponse du modèle soit complète (message_stop :
      // tous les outils du lot sont annoncés) ; Claude Code le joint alors aux résultats du lot entier.
      const inj = agent.injection || null;
      const outilsEnVol = new Set();
      let lotComplet = true; // faux entre message_start et message_stop de l'agent principal
      const texteInjecte = x => x.auteur === 'jacquard' ? `[Message automatique de Jacquard, pas de l’utilisateur] ${x.texte}` : x.texte;
      const ecrireInjections = ({ urgent = false } = {}) => {
        if (!inj || ferme || !enfant) return;
        const l = inj.prendre(urgent ? { urgent: true, systemeSeulement: !lotComplet } : {});
        if (!l.length) return;
        const ok = [], ko = [];
        for (const x of l) { try { enfant.stdin.write(ligne(texteInjecte(x))); ok.push(x.id); } catch { ko.push(x.id); } }
        if (ok.length) inj.livre(ok);
        if (ko.length) inj.rendre(ko);
      };
      // Rien n'est jamais retenu côté fournisseur : l'annulation se fait chez Jacquard, tant que le message n'est pas écrit.
      inj?.brancher({ surNouveau: () => ecrireInjections(outilsEnVol.size && lotComplet ? {} : { urgent: true }), retirer: () => false });
      // Détail par appel d'API (journal appels_api) : principal et sous-agents, sortie finale lue sur message_delta.
      const compteur = creerCompteur();
      // Arrêt sur plafond de dépense : Claude Code sort ensuite avec le code 1 ; ce n'est pas une panne (résultat déjà rendu).
      let arretBudget = false;
      let finTexte = '', sepAttendu = false; // fin du texte déjà rendu ; séparateur dû avant le prochain bloc de texte
      try {
      for await (const line of runLines(b, args, { stdin: ligne(prompt), garderStdin: true, enfantPret: reprise?.child || null, stderrInitial: reprise?.stderr || '', onChild: c => { enfant = c; ecrireInjections({ urgent: true }); }, cwd, signal, env })) {
        const ev = tryJson(line);
        if (!ev) continue;
        const fini = compteur.ingerer(ev);
        // Un appel principal vient de finir : le runner suit en direct la taille du contexte et la dépense du tour.
        if (fini) yield { type: 'appel', appel: { ...fini }, contexte: compteur.contexte(), totaux: compteur.totaux() };
        // Fin du tour : rien n'est écrit (ce qui attend part dans le tour suivant, chez Jacquard).
        if (ev.type === 'result') fermer();
        if (ev.type === 'system' && ev.subtype === 'init' && ev.session_id) {
          for (const t of ev.tools || []) if (String(t).startsWith('mcp__')) serveursVus.add(String(t).split('__')[1]);
          yield { type: 'session', id: ev.session_id };
        } else if (ev.type === 'system' && ev.subtype === 'compact_boundary') {
          yield { type: 'compaction_cli', data: compteur.compactions.at(-1) };
        } else if (ev.type === 'stream_event') {
          if (ev.parent_tool_use_id) continue;
          if (ev.event?.type === 'message_start') lotComplet = false;
          else if (ev.event?.type === 'message_stop') { lotComplet = true; ecrireInjections({ urgent: !outilsEnVol.size }); }
          // Nouveau bloc de texte (après un outil ou un autre bloc) : séparé du précédent par une ligne vide. Sans ça, les
          // phrases d'étape se collaient dans le message final (« …autrement).Je lis le fichier… », essai TP4).
          if (ev.event?.type === 'content_block_start' && ev.event.content_block?.type === 'text') sepAttendu = !!finTexte && !/\s$/.test(finTexte);
          const d = ev.event?.delta;
          if (d?.type === 'text_delta') {
            if (d.text && sepAttendu) { sepAttendu = false; if (!/^\s/.test(d.text)) yield { type: 'text', text: '\n\n' }; }
            if (d.text) finTexte = d.text.slice(-2);
            yield { type: 'text', text: d.text };
          }
          else if (d?.type === 'thinking_delta') yield { type: 'thinking', text: d.thinking };
        } else if (ev.type === 'assistant') {
          for (const c of ev.message?.content || []) {
            if (c.type === 'tool_use') { if (!ev.parent_tool_use_id) outilsEnVol.add(c.id); yield { type: 'tool', id: c.id, name: c.name, input: c.input, ...(ev.parent_tool_use_id ? { parent: ev.parent_tool_use_id } : {}) }; }
          }
          // Point d'arrêt : un outil démarre, ce qui attend est joint aux résultats du lot (une fois le lot complet).
          if (outilsEnVol.size && lotComplet) ecrireInjections();
        } else if (ev.type === 'user') {
          for (const c of ev.message?.content || []) {
            if (c.type === 'tool_result') {
              if (!ev.parent_tool_use_id) outilsEnVol.delete(c.tool_use_id);
              const txt = Array.isArray(c.content) ? c.content.map(x => x.text || '').join('') : String(c.content ?? '');
              yield { type: 'tool_result', id: c.tool_use_id, error: !!c.is_error, text: nettoyerSortieOutil(txt).slice(0, 2000), ...(ev.parent_tool_use_id ? { parent: ev.parent_tool_use_id } : {}) };
            }
          }
        } else if (ev.type === 'rate_limit_event' || ev.subtype === 'rate_limit') {
          yield { type: 'quota', data: ev };
        } else if (ev.type === 'result') {
          if (ev.session_id) yield { type: 'session', id: ev.session_id };
          // Plafond de dépense du tour atteint (--max-budget-usd) : arrêt propre, pas une panne. Le runner passe le fil
          // en « budget atteint » et demande à l’utilisateur s'il faut continuer.
          let arret = null;
          if (ev.subtype === 'error_max_budget_usd') { arret = 'budget'; arretBudget = true; ev.is_error = false; ev.result = (ev.result || '') + `

_(Plafond de dépense atteint : ${agent.budgetUsd} $ en équivalent API. Je m'arrête ici.)_`; }
          // Coordinateur : nombre d'étapes atteint. Pas une panne : on garde ce qui a été écrit et on le signale ; le code de
          // sortie 1 que la CLI renvoie ensuite n'est pas une erreur (01/12 : « a quitté avec le code 1 » affiché à l’utilisateur).
          if (ev.subtype === 'error_max_turns') { arretBudget = true; ev.is_error = false; ev.result = (ev.result || '') + `\n\n_(J'ai atteint ma limite de ${agent.maxTurns} étapes pour ce tour : je délègue la suite si besoin.)_`; }
          if (ev.is_error) {
            const err = new Error(ev.result || (Array.isArray(ev.errors) && ev.errors.length ? ev.errors.join(' ; ') : '') || ev.subtype || 'erreur Claude');
            // Mesure (06/12) : la consommation du tour en échec, quand Claude la donne, part avec l'erreur (runs, même en échec).
            const u = ev.usage || {};
            err.usage = { input_tokens: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), neufs: u.input_tokens || 0,
              cache_tokens: u.cache_read_input_tokens || 0, cache_ecrit: u.cache_creation_input_tokens || 0, output_tokens: u.output_tokens || 0,
              modele_exact: compteur.principaux().at(-1)?.modele || Object.keys(ev.modelUsage || {})[0] || null, session_id: ev.session_id || null };
            throw err;
          }
          yield {
            type: 'done',
            final: ev.result,
            structured: ev.structured_output ?? null,
            arret,
            usage: {
              // Ce tour-ci, appels principaux seulement (le runner préfère le delta de modelUsage, qui compte aussi les sous-agents).
              input_tokens: (ev.usage?.input_tokens || 0) + (ev.usage?.cache_read_input_tokens || 0) + (ev.usage?.cache_creation_input_tokens || 0),
              neufs: ev.usage?.input_tokens || 0,
              cache_tokens: ev.usage?.cache_read_input_tokens || 0,
              cache_ecrit: ev.usage?.cache_creation_input_tokens || 0,
              modele_exact: compteur.principaux().at(-1)?.modele || Object.keys(ev.modelUsage || {})[0] || null,
              // Trace du modèle (02/12) : message.model de chaque message_start = réponse de l'API (pas l'écho de --model).
              modele_demande: args[args.indexOf('--model') + 1] || null,
              modeles_vus: [...new Set(compteur.principaux().map(a => a.modele).filter(Boolean))],
              preuve_modele: compteur.principaux().at(-1)?.modele ? { source: 'flux claude message.model', verifie: true, appels: compteur.principaux().length }
                : Object.keys(ev.modelUsage || {}).length ? { source: 'flux claude result.modelUsage', verifie: true } : { source: 'aucun modèle dans le flux claude', verifie: false },
              appels: compteur.appels.map(({ fini, ...a }) => a),
              compactions_cli: compteur.compactions,
              output_tokens: ev.usage?.output_tokens || 0,
              cost_equiv_usd: ev.total_cost_usd ?? null, // cumul de la session : le runner en garde le delta du tour
              model_usage_session: ev.modelUsage || null, // cumul par modèle (sous-agents compris)
              session_id: ev.session_id || null,
              dernier_appel_entree: compteur.contexte(),
            },
          };
        }
      }
      } catch (e) { if (!arretBudget) throw e; }
      } finally {
        fermer();
        for (const f of aEffacer) effacerTemp(f);
      }
  }
  return fournisseur;
}
