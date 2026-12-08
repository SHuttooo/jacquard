// ChatGPT via Codex CLI (codex exec), connecté à l'abonnement ChatGPT. Aucune clé API.
import { imagesPourAgy } from '../images-jointes.mjs'; // images collées → --image (02/12)
import { which, runLines, tryJson, envSansCles, modeleReel, effortReel, tuerArbre } from './proc.mjs';
import { execFile } from 'node:child_process';
// État gardé au niveau du module : les objets fournisseurs sont recréés à chaque demande (la config est relue), un cache
// « this._cache » ne servait donc jamais. Et plus d'appel synchrone : il bloquait tout le serveur (Réglages, autres fils).
const cacheEtat = new Map();
const execAsync = (b, args, timeout) => new Promise(res => execFile(b, args, { encoding: 'utf8', timeout, windowsHide: true, env: envSansCles() }, (err, out, errOut) => res({ err, out: `${out || ''}${errOut || ''}` })));
import { readdirSync, statSync, existsSync, readFileSync, mkdtempSync, rmSync, realpathSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { planIsolement } from '../bac-isole.mjs';
import { homedir, tmpdir } from 'node:os';
import { lireModeleCodex } from '../modele-trace.mjs';
import { renvoiVersAutreMoteur, ErreurOutilAbsent } from '../capacites-moteurs.mjs';

/** Modèle par défaut du compte Codex (~/.codex/config.toml, ligne « model = "…" ») : passé explicitement avec -m (trace, 02/12). */
export function modeleConfigCodex(fichier = join(homedir(), '.codex', 'config.toml')) {
  try { const m = readFileSync(fichier, 'utf8').match(/^\s*model\s*=\s*"([^"]+)"/m); return m ? m[1] : null; } catch { return null; }
}

/**
 * Dossier de travail sûr pour codex exec (03/12, souci 12) : « -C undefined » (appel sans cwd : contrôle de preuve,
 * mémoire, rétrospective…) faisait quitter Codex avec « No such file or directory ». Rend { dir, temporaire } : le
 * dossier demandé s'il existe, sinon un dossier temporaire VIDE (à nettoyer par l'appelant). Exporté pour les tests.
 */
export function dossierCodex(cwd) {
  try { if (cwd && statSync(cwd).isDirectory()) return { dir: cwd, temporaire: false }; } catch {}
  return { dir: mkdtempSync(join(tmpdir(), 'jacquard-codex-')), temporaire: true };
}
/**
 * Bac de Codex (07/12, fix/codex-isolement). Le bac natif de Codex (lecture seule comme workspace-write) laisse TOUT
 * lire : essai sur le NAS, ~/.ssh, ~/.claude/.credentials.json, Suivi/_prive, /app/data/jacquard.db, /run/secrets… Sous
 * Linux, Codex tourne donc lui-même dans un bac bubblewrap (server/bac-isole.mjs) qui ne voit que :
 *   - le système en lecture (sans /etc/ssh ni clés TLS) et le paquet de Codex ;
 *   - les dossiers du fil : écriture seulement si Codex a le droit d'écrire (workspace-write), sinon lecture ;
 *   - un TMPDIR à lui ;
 *   - son propre dossier ~/.codex (compte, sessions pour la reprise), monté APRÈS les masques : le reste de HOME est vide.
 * Le réseau reste ouvert pour joindre OpenAI ; les commandes de Codex restent sans réseau (son bac, network_access=false).
 * Ses serveurs MCP (outils de Jacquard) ne sont PAS lancés dans ce bac : ils lisent la base et les réglages de Jacquard, qui
 * n'y sont pas. Rend { bin: 'bwrap', args, plan } ; exporté pour le banc canari (scripts/test-codex-isolement.mjs).
 */
export function bacCodex({ bin, args = [], cwd, ecriture = [], lecture = [], ecrire = false, tmp, codexHome = process.env.CODEX_HOME || join(homedir(), '.codex'), racine = '/', env = process.env }) {
  const paquet = (() => { try { const r = realpathSync(bin).split('\\').join('/'); return /\/node_modules\//.test(r) ? r.replace(/(\/node_modules\/(@[^/]+\/)?[^/]+)\/.*$/, '$1') : dirname(r); } catch { return null; } })();
  const dossiers = [cwd, ...ecriture].filter(Boolean);
  const plan = planIsolement({ racine, ecriture: ecrire ? dossiers : [], lecture: [...(ecrire ? [] : dossiers), ...lecture, ...(paquet ? [paquet] : [])], tmp });
  const a = ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--unshare-ipc', '--unshare-uts', '--die-with-parent', '--new-session'];
  for (const p of plan.allowWrite) if (existsSync(p)) a.push('--bind', p, p);
  const daemon = dossierDaemonCodex();
  for (const p of plan.denyRead) { if (!existsSync(p) || p === daemon) continue; try { if (statSync(p).isDirectory()) a.push('--tmpfs', p); else a.push('--ro-bind', '/dev/null', p); } catch {} }
  // Dossier de rendez-vous des sockets de Codex (07/12, fix/codex-socket) : Codex exige /tmp/codex-daemon-<uid> à lui,
  // en 0700, sinon son bac interne refuse de démarrer (« app-server socket directory must be a user-owned directory with
  // mode 0700 ») et il ne lance aucun shell. Le masque ordinaire (tmpfs 0755) ne convient pas : un tmpfs vide en 0700, à
  // l'utilisateur du bac, le remplace. Le dossier de l'hôte (sockets des autres Codex) reste caché.
  if (daemon) a.push('--perms', '0700', '--tmpfs', daemon);
  if (codexHome && existsSync(codexHome)) a.push('--bind', codexHome, codexHome);
  // Environnement vidé : seules des variables sans secret passent (les commandes de Codex héritent de son environnement).
  a.push('--clearenv');
  for (const [k, v] of Object.entries(env || {})) if (ENV_BAC_CODEX.test(k) && v != null) a.push('--setenv', k, String(v));
  if (tmp) a.push('--setenv', 'TMPDIR', tmp);
  a.push('--chdir', cwd, '--', bin, ...args);
  return { bin: 'bwrap', args: a, plan };
}
/**
 * /tmp/codex-daemon-<uid> (codex-rs/uds/src/daemon_directory.rs : chemin fixe, sans HOME, TMPDIR ni CODEX_HOME). Créé
 * en 0700 sur l'hôte s'il manque (ce que fait Codex hors du bac), pour que bwrap puisse y monter le tmpfs : /tmp est en
 * lecture seule dans le bac. Rend null si impossible (le bac se lance alors comme avant).
 */
export function dossierDaemonCodex(uid = typeof process.geteuid === 'function' ? process.geteuid() : null) {
  if (uid == null) return null;
  try {
    const d = join(realpathSync('/tmp'), `codex-daemon-${uid}`);
    if (!existsSync(d)) mkdirSync(d, { mode: 0o700 });
    return statSync(d).isDirectory() ? d : null;
  } catch { return null; }
}
/** Variables gardées dans le bac de Codex (aucun jeton, aucune clé). */
export const ENV_BAC_CODEX = /^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LANGUAGE|LC_[A-Z]+|TZ|TERM|CODEX_HOME|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS|https?_proxy|HTTPS?_PROXY|no_proxy|NO_PROXY)$/;
/** Isolement de Codex actif ? Linux seulement (bubblewrap) ; fournisseurs.yaml › codex › isolement: false pour revenir. */
export const codexIsole = (cfg = {}, plateforme = process.platform) => plateforme === 'linux' && cfg.isolement !== false;
/** Message clair quand le binaire de Codex ne se lance pas (introuvable, ENOENT), sinon le message d'origine. */
export function erreurCodexClaire(e, bin = 'codex') {
  const m = String(e?.message || e || '');
  if (/ENOENT|spawn .* not found|code -1 : Error: spawn/i.test(m)) return `Codex CLI introuvable : « ${bin} » ne se lance pas (binaire absent ou chemin faux)`;
  return m;
}

// « auto » : cherche le codex.exe livré avec l'appli Codex (le plus récent).
export function findCodex(cmd) {
  if (cmd && cmd !== 'auto') return which(cmd);
  const onPath = which('codex');
  if (onPath) return onPath;
  const root = join(process.env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin');
  if (!existsSync(root)) return null;
  const cands = readdirSync(root)
    .map(d => join(root, d, 'codex.exe'))
    .filter(p => existsSync(p))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return cands[0] || null;
}

/**
 * Serveurs MCP de Jacquard pour codex exec (02/12) : « -c mcp_servers.<nom>.… », comme agy (jacquard + jacquard-fichiers sous le
 * garde). Les VALEURS de l'environnement (jeton compris) ne passent jamais sur la ligne de commande : seulement leurs noms
 * (env_vars) ; codex les transmet depuis son propre environnement. Rend { args, env }. Exporté pour les tests.
 */
export function argsMcpCodex(agent = {}) {
  const j = agent.mcpConfig?.mcpServers?.jacquard;
  if (!j) return { args: [], env: {} };
  const env = { ...(agent.env || {}), ...(j.env || {}), JACQUARD_OUTILS: (agent.tools || []).join(','), JACQUARD_CLIENT: 'codex', ...(agent.hooksSettings?.sandbox ? { JACQUARD_BAC_BASH: JSON.stringify(agent.hooksSettings.sandbox) } : {}) };
  const noms = Object.keys(env).filter(k => /^[A-Z_][A-Z0-9_]*$/.test(k));
  const fichiers = j.args?.[0] ? j.args[0].replace(/mcp\.mjs$/,'mcp-fichiers.mjs') : null;
  const t = v => JSON.stringify(String(v));
  // 04/12 (fil « Jacquard » sur Codex : « Gmail est indisponible ») : Codex 0.172 demande une approbation pour CHAQUE appel
  // d'outil MCP ; avec « codex exec » (approbation jamais), tous les appels échouaient (« MCP tool call requires approval, but
  // approval policy is never »). Les outils de Jacquard sont approuvés d'office, comme chez Antigravity : c'est le serveur Jacquard
  // qui décide (garde de jacquard-fichiers, cartes d'accord pour l'envoi, l'agenda, le PC…). tool_timeout_sec : une carte
  // d'accord attend l’utilisateur (MCP_TOOL_TIMEOUT, 40 min) ; startup_timeout_sec : démarrage du serveur borné.
  const delaiOutil = Math.max(60, Math.round(Number(env.MCP_TOOL_TIMEOUT || 2400000) / 1000));
  const serveur = (nom, command, args) => ['-c', `mcp_servers.${nom}.command=${t(command)}`, '-c', `mcp_servers.${nom}.args=[${args.map(t).join(', ')}]`, '-c', `mcp_servers.${nom}.env_vars=[${noms.map(t).join(', ')}]`,
    '-c', `mcp_servers.${nom}.default_tools_approval_mode="approve"`, '-c', `mcp_servers.${nom}.tool_timeout_sec=${delaiOutil}`, '-c', `mcp_servers.${nom}.startup_timeout_sec=30`];
  return { args: [...serveur('jacquard', j.command, j.args || []), ...(fichiers ? serveur('jacquard-fichiers', j.command, [fichiers]) : [])], env };
}

/**
 * Consigne ajoutée au prompt système de Codex quand il a les outils de Jacquard (04/12). Codex 0.172 range les outils MCP dans
 * son « mode code » (objet tools de l'outil exec, liste ALL_TOOLS) sans les montrer : sans ce rappel, il répondait « Gmail est
 * indisponible dans ce fil avec Codex, passe ce fil sur Claude » sans avoir rien essayé. Exportée pour les tests.
 */
export const CONSIGNE_OUTILS_CODEX = "TES OUTILS DE JACQUARD : tu as les mêmes outils que Claude dans Jacquard, par les serveurs MCP « jacquard » et « jacquard-fichiers » : mails (chercher_mails, lire_mail, brouillon_mail ; comptes perso et pro : comptes_google), agenda (lire_agenda, proposer_evenement), Drive, tâches, fils, mémoire, projets, PC, navigateur… En mode code, ils sont sur l'objet tools (ex. await tools.mcp__jacquard__chercher_mails({ requete: 'newer_than:7d' })) ; liste complète : ALL_TOOLS filtré sur « mcp__jacquard ». Cherche toujours l'outil et appelle-le avant de dire qu'une chose est impossible. Ne demande JAMAIS à l’utilisateur de changer de modèle ni de passer ce fil sur un autre moteur : si un outil manque vraiment après l'avoir cherché, réponds seulement « OUTIL_ABSENT: <ce qui manque> » et Jacquard passera lui-même la tâche à un moteur capable.";

// Refus d'un appel d'outil MCP par Codex lui-même (approbation), relevé le 04/12 : « MCP tool call requires approval, but
// approval policy is never ». Ne devrait plus arriver (approbation d'office) ; s'il revient, la tâche passe à un autre moteur.
export const RE_REFUS_APPROBATION = /requires approval|approval policy is never|rejected by (the )?user|auto[- ]?review/i;

// Modèle relevé en réel le 02/12 (compte ChatGPT, sans -m) : dernier recours si rien d'autre n'est connu.
export const MODELE_CODEX_SECOURS = 'gpt-6.2-sol';
export const RE_MODELE_REFUSE = /model is not supported|not supported when using Codex|model.*(not found|does not exist|unknown)/i;
/** Modèles proposés au compte (~/.codex/models_cache.json, tenu par Codex) : visibles, rangés par priorité. */
export function modelesCompteCodex(fichier = join(homedir(), '.codex', 'models_cache.json')) {
  try { return (JSON.parse(readFileSync(fichier, 'utf8')).models || []).filter(m => m?.slug && m.visibility !== 'hide').sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99)).map(m => ({ slug: m.slug, nom: m.display_name || m.slug, niveaux: (m.supported_reasoning_levels || []).map(x => x.effort) })); } catch { return []; }
}

export function createCodexCli(cfg) {
  return {
    ...cfg,
    supportsHistory: false,

    async status() {
      const k = cfg.commande || 'codex', c = cacheEtat.get(k);
      if (c && Date.now() - c.at < 60000) return c.val;
      const val = await this._status();
      cacheEtat.set(k, { at: Date.now(), val });
      return val;
    },
    async _status() {
      const b = findCodex(cfg.commande);
      if (!b) return { ok: false, detail: 'Codex CLI introuvable', models: cfg.modeles || [] };
      try {
        // « codex login status » écrit sur stderr : on lit les deux flux.
        const r = await execAsync(b, ['login', 'status'], 15000);
        const s = r.out.trim();
        const ok = /logged in/i.test(s);
        // Modèles du compte (liste tenue par Codex, comme « agy models ») : le sélecteur propose ce que le compte accepte.
        const compte = modelesCompteCodex();
        const models = cfg.modeles?.length ? cfg.modeles : compte.map(m => m.slug);
        return { ok, detail: ok ? s.replace('Logged in using', 'connecté via') : `non connecté : ${s}`, models, noms: Object.fromEntries(compte.map(m => [m.slug, m.nom])) };
      } catch (e) {
        return { ok: false, detail: String(e.message).slice(0, 200), models: cfg.modeles || [] };
      }
    },

    async *chat({ prompt, systemPrompt, model, sessionId, cwd, signal, agent = {} }) {
      const b = findCodex(cfg.commande);
      if (!b) throw new Error(`Codex CLI introuvable (commande « ${cfg.commande || 'codex'} » absente du PATH)`);
      // Jamais « -C » sans dossier existant : repli sur un dossier temporaire vide, supprimé à la fin.
      const dossier = dossierCodex(cwd);
      // Bac de Codex (07/12) : sans les serveurs MCP de Jacquard (ils lisent la base, absente du bac) ; un TMPDIR à lui.
      const isole = codexIsole(cfg);
      const tmpBac = isole ? mkdtempSync(join(tmpdir(), 'jacquard-codex-bac-')) : null;
      if (isole && agent.mcpConfig) { agent = { ...agent, mcpConfig: null, ecritureFil: agent.hooksSettings?.sandbox?.filesystem?.allowWrite || [] }; yield { type: 'thinking', text: '(Codex isolé dans son bac : sans les outils de Jacquard, seulement les dossiers du fil)\n' }; }
      try { yield* this._chat({ b, prompt, systemPrompt, model, sessionId, cwd: dossier.dir, signal, agent, tmpBac }); }
      catch (e) { const m = erreurCodexClaire(e, b); if (m !== e?.message) { const e2 = new Error(m); e2.cause = e; throw e2; } throw e; }
      finally { for (const d of [dossier.temporaire ? dossier.dir : null, tmpBac]) if (d) { try { rmSync(d, { recursive: true, force: true }); } catch {} } }
    },

    async *_chat({ b, prompt, systemPrompt, model, sessionId, cwd, signal, agent = {}, tmpBac = null }) {
      let args;
      let input = prompt;
      if (sessionId) {
        // Reprise : on repasse le bac à sable et l'interdiction réseau, et on ignore la config perso (plugins navigateur, ordinateur).
        args = ['exec', 'resume', sessionId, '--json', '--skip-git-repo-check', '--ignore-user-config', '-c', `sandbox_mode="${agent.sandbox || cfg.bac_a_sable || 'read-only'}"`, '-c', 'sandbox_workspace_write.network_access=false'];
      } else {
        args = ['exec', '--json', '--skip-git-repo-check', '--ignore-user-config', '-s', agent.sandbox || cfg.bac_a_sable || 'read-only', '-c', 'sandbox_workspace_write.network_access=false', '-C', cwd];
        // Codex n'a pas d'option de prompt système : on le place en tête du premier message.
        input = `<instructions>\n${systemPrompt}${argsMcpCodex(agent).args.length ? '\n\n' + CONSIGNE_OUTILS_CODEX : ''}\n</instructions>\n\n${prompt}`;
      }
      // Dans notre bac (fix/codex-socket, 07/12), /tmp est en lecture seule : en workspace-write, le bac interne de Codex
      // voulait protéger /tmp/.git et échouait (« bwrap: Can't mkdir /tmp/.git: Read-only file system »), sans lancer
      // aucune commande. /tmp sort donc de ses dossiers d'écriture ; son TMPDIR à lui (tmpBac) y reste.
      if (tmpBac) args.push('-c', 'sandbox_workspace_write.exclude_slash_tmp=true');
      // Trace du modèle (02/12) : JAMAIS sans modèle explicite. Choix du fil, sinon modele_defaut (fournisseurs.yaml), sinon
      // config du compte, sinon le premier modèle proposé au compte (models_cache.json de Codex). Un modèle que le compte ne
      // propose pas (essai réel : « gpt-5.5 … not supported when using Codex with a ChatGPT account ») est remplacé avant
      // l'appel, et un refus de ce genre bascule UNE fois sur le modèle par défaut, avec une ligne pour le dire.
      const proposes = modelesCompteCodex().map(m => m.slug);
      let demande = modeleReel(model, cfg.modele_defaut) || modeleConfigCodex() || proposes[0] || MODELE_CODEX_SECOURS;
      const secours = [cfg.modele_defaut, modeleConfigCodex(), ...proposes, MODELE_CODEX_SECOURS].find(m => m && m !== demande) || null;
      if (proposes.length && !proposes.includes(demande) && secours) { yield { type: 'thinking', text: '(modèle « ' + demande + ' » non proposé à ce compte ChatGPT : ' + secours + ' utilisé)\n' }; demande = secours; }
      const mcp = argsMcpCodex(agent);
      const eff = { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' }[effortReel(agent.effort)] || null;
      let usage = null, threadId = sessionId || null, modeleFlux = null;
      for (let essai = 0; ; essai++) {
        // Images collées par l’utilisateur (02/12, capacités des moteurs) : jointes au message par --image (Codex voit les images).
        const imgs = imagesPourAgy(prompt, agent.imagesBases || []).flatMap(f => ['--image', f]);
        const argsT = [...args, '-m', demande, ...(eff ? ['-c', 'model_reasoning_effort="' + eff + '"'] : []), ...mcp.args, ...imgs, '-'];
        let texteVu = false, outilReussi = false, refusApprobation = false;
        try {
          let enfant = null;
          // Bac de Codex : écriture dans les dossiers du fil seulement en workspace-write ; images jointes en lecture.
          const lance = tmpBac ? bacCodex({ bin: b, args: argsT, cwd, ecriture: (agent.ecritureFil || []).filter(d => d !== tmpBac), lecture: [...new Set(imgs.filter((x, i) => i % 2).map(f => dirname(f)))],
            ecrire: (agent.sandbox || cfg.bac_a_sable || 'read-only') === 'workspace-write', tmp: tmpBac }) : { bin: b, args: argsT };
          for await (const line of runLines(lance.bin, lance.args, { stdin: input, cwd, signal, sansClesApi: true, onChild: c => { enfant = c; }, ...(mcp.args.length ? { env: mcp.env } : {}) })) {
            const ev = tryJson(line);
            if (!ev) continue;
            // Modèle annoncé par un événement de la sortie --json (selon la version de Codex) : pris s'il existe.
            const mEv = ev.model || ev.payload?.model || ev.msg?.model || ev.session?.model || ev.turn?.model;
            if (mEv) modeleFlux = String(mEv);
            // Quotas de l'abonnement ChatGPT : les événements JSON de « codex exec » portent les rate_limits (used_percent, reset).
            const rl = ev.rate_limits || ev.usage?.rate_limits || ev.payload?.rate_limits || ev.msg?.rate_limits || ev.info?.rate_limits;
            if (rl && (rl.primary || rl.secondary)) yield { type: 'quota', data: { rate_limits: rl } };
            if (ev.type === 'thread.started') { threadId = ev.thread_id || threadId; yield { type: 'session', id: ev.thread_id }; }
            else if (ev.type === 'item.completed') {
              const it = ev.item || {};
              if (it.type === 'agent_message') {
                // Renvoi vers un autre moteur (« passe ce fil sur Claude », « OUTIL_ABSENT: … ») sans aucun outil réussi : la
                // tâche part chez un moteur capable (runner : maillon suivant ou chaîne automatique, ligne « ↪ … » visible),
                // au lieu de renvoyer l’utilisateur. 04/12 13h13 (HW1) : le renvoi arrive APRÈS une phrase d'avancement (« Je reprends
                // tes anciens rendus… ») et des outils refusés : on regarde chaque message tant qu'aucun outil n'a réussi, et un
                // refus d'approbation de Codex lui-même (« requires approval ») suffit à passer la main, quelle que soit la phrase.
                const r = !outilReussi ? (renvoiVersAutreMoteur(it.text) || (refusApprobation ? 'outils de Jacquard refusés par Codex (approbation)' : null)) : null;
                if (r) { try { if (enfant) tuerArbre(enfant); } catch {} throw new ErreurOutilAbsent(r, 'Codex'); }
                texteVu = true; yield { type: 'text', text: (it.text || '') + '\n' };
              }
              else if (it.type === 'mcp_tool_call') {
                // Outil MCP de Jacquard : vrai nom (mcp__jacquard__chercher_mails), comme chez Claude, pour l'activité et les preuves.
                if (it.status === 'completed' && !it.error) outilReussi = true;
                if (RE_REFUS_APPROBATION.test(String(it.error?.message || ''))) refusApprobation = true;
                texteVu = true;
                yield { type: 'tool', name: `mcp__${it.server || 'jacquard'}__${it.tool || 'outil'}`, input: it.arguments || {} };
                if (it.error?.message) yield { type: 'thinking', text: '(outil ' + (it.tool || '') + ' : ' + String(it.error.message).slice(0, 200) + ')\n' };
              }
              else if (it.type === 'reasoning') yield { type: 'thinking', text: (it.text || '') + '\n' };
              else if (it.type === 'command_execution') { texteVu = true; outilReussi = true; yield { type: 'tool', name: 'shell', input: { command: it.command } }; }
              else if (it.type === 'error') yield { type: 'thinking', text: '(Codex : ' + String(it.message || '').slice(0, 200) + ')\n' };
              else if (it.type) yield { type: 'tool', name: it.type, input: {} };
            } else if (ev.type === 'turn.completed') {
              // Entrée = neufs + relus du cache (cached_input_tokens) : comptés à part, comme pour Claude.
              const cache = ev.usage?.cached_input_tokens || 0;
              usage = { input_tokens: ev.usage?.input_tokens || 0, cache_tokens: cache, neufs: Math.max(0, (ev.usage?.input_tokens || 0) - cache), output_tokens: (ev.usage?.output_tokens || 0) + (ev.usage?.reasoning_output_tokens || 0),
                // usage de « turn.completed » = total cumulé (codex exec lit usage.total) : jamais une taille de contexte (29/11).
                entree_cumulee: true, dernier_appel_entree: null };
            }
            else if (ev.type === 'turn.failed' || ev.type === 'error') throw new Error(ev.error?.message || ev.message || 'erreur Codex');
          }
          break;
        } catch (e) {
          if (essai === 0 && !texteVu && secours && !signal?.aborted && RE_MODELE_REFUSE.test(String(e.message))) {
            yield { type: 'thinking', text: '(Codex refuse « ' + demande + ' » pour ce compte : bascule sur ' + secours + ')\n' };
            demande = secours; threadId = sessionId || null; continue;
          }
          throw e;
        }
      }
      // Trace du modèle : journal de la session Codex (rollout, turn_context.model), sinon l'événement --json, sinon la demande.
      const lu = lireModeleCodex({ threadId });
      const trace = lu ? { modele_exact: lu.modele, modeles_vus: lu.modeles_vus, preuve_modele: lu.preuve }
        : modeleFlux ? { modele_exact: modeleFlux, modeles_vus: [modeleFlux], preuve_modele: { source: 'sortie --json de codex exec', verifie: true } }
        : { modele_exact: demande || null, preuve_modele: { source: 'demandé (-m), non confirmé par Codex', verifie: false } };
      yield { type: 'done', usage: { ...(usage || {}), modele_demande: demande || null, ...(eff ? { effort_demande: eff } : {}), ...trace } };
    },
  };
}
