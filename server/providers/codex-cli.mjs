// ChatGPT via Codex CLI (codex exec), connecté à l'abonnement ChatGPT. Aucune clé API.
import { erreurMontageProc } from '../fiabilite.mjs';
import { tourAppServer } from './codex-app-server.mjs';
import { commandeSondeCodex, detecterCodex, publicationCodex } from './versions-codex.mjs';
import { argumentsSandboxBanc } from './sandbox-banc-code.mjs';
import { ipcNas, routeConversationNas, verifierSuperviseurNas } from './client-codex-nas.mjs';
import { imagesPourAgy, piecesAnnoncees } from '../images-jointes.mjs'; // images collées → --image (02/12)
import { which, runLines, tryJson, envSansCles, modeleReel, effortReel, tuerArbre } from './proc.mjs';
import { envAvecPlanBac, PREFIXE_PLAN_BAC } from '../env-plan-bac.mjs'; // plan du bac en fichier du tour au-delà de la borne d'environnement (10/12)
import { execFile, spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
// État gardé au niveau du module : les objets fournisseurs sont recréés à chaque demande (la config est relue), un cache
// « this._cache » ne servait donc jamais. Et plus d'appel synchrone : il bloquait tout le serveur (Réglages, autres fils).
const cacheEtat = new Map();
const cacheBac = new Map();
const execAsync = (b, args, timeout, compte) => new Promise(res => {
  const options = { encoding:'utf8', timeout, windowsHide:true, env:envSansCles({ CODEX_HOME:compte }) };
  execFile(...commandeSondeCodex(b, args, options), (err, out, errOut) => res({ err, out: `${out || ''}${errOut || ''}` }));
});
import { readdirSync, statSync, existsSync, readFileSync, mkdtempSync, rmSync, realpathSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve, basename } from 'node:path';
import { planIsolement } from '../bac-isole.mjs';
import { homedir, tmpdir } from 'node:os';
import { lireModeleCodex } from '../modele-trace.mjs';
import { renvoiVersAutreMoteur, ErreurOutilAbsent } from '../capacites-moteurs.mjs';

// Le répertoire est choisi par la configuration du processus serveur, jamais par le projet.
export const homeCodex = () => resolve(process.env.CODEX_HOME || join(homedir(), '.codex'));
// Métadonnée interne : le chemin du profil ne transite ni sur SSE ni dans les snapshots JSON.
export const profilQuotaCodex = Symbol('profil du tour Codex');

/** Modèle par défaut du compte Codex (~/.codex/config.toml, ligne « model = "…" ») : passé explicitement avec -m (trace, 02/12). */
export function modeleConfigCodex(fichier = join(homeCodex(), 'config.toml')) {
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
export function bacCodex({ bin, args = [], cwd, ecriture = [], lecture = [], ecrire = false, tmp, codexHome = process.env.CODEX_HOME || join(homedir(), '.codex'), racine = '/', env = process.env, planFil = null }) {
  const paquet = (() => { try { const r = realpathSync(bin).split('\\').join('/'); return /\/node_modules\//.test(r) ? r.replace(/(\/node_modules\/(@[^/]+\/)?[^/]+)\/.*$/, '$1') : dirname(r); } catch { return null; } })();
  const dossiers = [cwd, ...ecriture].filter(Boolean);
  // Plan du fil (09/12, fix/bac-codex-chantiers) : le MÊME plan que le bac Bash de Claude pour ce fil (planIsolement calculé
  // par le runner : chantier, dossier git du worktree, cible de node_modules, dépôt en lecture sans data/ ni config/). Avant,
  // Codex recalculait un plan réduit au seul dossier du fil : en chantier, ni git (« métadonnées Git refusées »), ni tests
  // (« dépendance yaml » introuvable) ; tous les lots Évolution sur Codex finissaient « bloque ». Même règle pour chaque moteur.
  const plan = planFil ? planDuFil(planFil, { ecrire, tmp }) : planIsolement({ racine, ecriture: ecrire ? dossiers : [], lecture: [...(ecrire ? [] : dossiers), ...lecture, ...(paquet ? [paquet] : [])], tmp });
  // La disparition du PID 1 du bac termine aussi les commandes ayant ouvert leur propre session.
  const a = ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--die-with-parent', '--new-session'];
  // /tmp sans course (09/12, lots en parallèle) : le plan masquait chaque entrée de /tmp une par une ; une entrée effacée
  // entre le calcul et le lancement (dossier temporaire d'un test ou d'un autre Codex qui finit) obligeait bubblewrap à la
  // recréer dans la racine en lecture seule : « Can't mkdir /tmp/… : Read-only file system », tour perdu. Désormais /tmp
  // est un tmpfs vide, posé AVANT les liaisons ; seules les entrées que le plan laisse visibles y sont remontées en lecture
  // (--ro-bind-try : une entrée disparue entre-temps est ignorée). Les masques plus profonds restent appliqués ensuite.
  const daemon = dossierDaemonCodex();
  const masquesTmp = new Set((plan.denyRead || []).filter(p => dirname(p) === '/tmp'));
  // 10/12 : TOUJOURS un tmpfs (avant : seulement s'il y avait des masques dans /tmp). Sans masque, /tmp restait celui de
  // la racine en lecture seule : tout dossier temporaire d'un test (mkdtemp dans /tmp) échouait en EROFS, et les suites
  // ciblées d'un chantier Codex ne pouvaient pas passer. Les entrées visibles de l'hôte restent en lecture seule.
  const tmpVide = true;
  {
    a.push('--tmpfs', '/tmp');
    let entrees = []; try { entrees = readdirSync('/tmp'); } catch {}
    for (const e of entrees) { const p = join('/tmp', e); if (!masquesTmp.has(p) && p !== daemon && !e.startsWith(PREFIXE_PLAN_BAC)) a.push('--ro-bind-try', p, p); }
  }
  for (const p of plan.allowWrite) if (existsSync(p)) a.push('--bind', p, p);
  // Lecture seule dans les dossiers d'écriture (.git/config, .git/hooks : ils s'exécuteraient hors du bac).
  for (const p of plan.denyWrite || []) if (existsSync(p) && plan.allowWrite.some(w => sousChemin(p, w))) a.push('--ro-bind', p, p);
  for (const p of plan.denyRead) { if ((tmpVide && masquesTmp.has(p)) || !existsSync(p) || p === daemon) continue; try { if (statSync(p).isDirectory()) a.push('--tmpfs', p); else a.push('--ro-bind', '/dev/null', p); } catch {} }
  // Dossier de rendez-vous des sockets de Codex (07/12, fix/codex-socket) : Codex exige /tmp/codex-daemon-<uid> à lui,
  // en 0700, sinon son bac interne refuse de démarrer (« app-server socket directory must be a user-owned directory with
  // mode 0700 ») et il ne lance aucun shell. Le masque ordinaire (tmpfs 0755) ne convient pas : un tmpfs vide en 0700, à
  // l'utilisateur du bac, le remplace. Le dossier de l'hôte (sockets des autres Codex) reste caché.
  if (daemon) a.push('--perms', '0700', '--tmpfs', daemon);
  // Plan du fil : son TMPDIR et le paquet de Codex ne sont pas dans le plan de Claude ; remontés APRÈS les masques.
  if (planFil) { if (tmp && existsSync(tmp)) a.push('--bind', tmp, tmp); if (paquet && existsSync(paquet)) a.push('--ro-bind', paquet, paquet); }
  // Git d'un worktree (09/12) : la config commune du dépôt est masquée par le plan (elle peut porter remotes, identifiants,
  // crochets) ; git refuse alors tout (« unknown error occurred while reading the configuration files »). Une copie réduite
  // à [core] et [extensions] est montée à sa place, en lecture seule ; la vraie n'est jamais lue dans le bac.
  if (planFil && tmp) for (const w of plan.allowWrite) {
    let commun = null; try { const c = readFileSync(join(w, 'commondir'), 'utf8').trim(); commun = c.startsWith('/') ? c : join(w, c); } catch { continue; }
    const cfgVraie = join(commun, 'config'); if (!existsSync(cfgVraie)) continue;
    // Hors du TMPDIR du bac (que Codex peut écrire) : dossier voisin, en lecture seule dans le bac.
    const copie = join(`${tmp}.git`, `config-${a.length}`); try { mkdirSync(`${tmp}.git`, { recursive: true }); } catch {}
    try { writeFileSync(copie, configGitReduite(readFileSync(cfgVraie, 'utf8'))); a.push('--ro-bind', copie, cfgVraie); } catch {}
  }
  if (codexHome && existsSync(codexHome)) a.push('--bind', codexHome, codexHome);
  // Environnement vidé : seules des variables sans secret passent (les commandes de Codex héritent de son environnement).
  a.push('--clearenv');
  for (const [k, v] of Object.entries(env || {})) if (ENV_BAC_CODEX.test(k) && v != null) a.push('--setenv', k, String(v));
  if (tmp) a.push('--setenv', 'TMPDIR', tmp);
  a.push('--chdir', cwd, '--', bin, ...args);
  return { bin: 'bwrap', args: a, plan };
}
const sousChemin = (p, base) => { const r = String(p), b = String(base).replace(/\/+$/, ''); return r === b || r.startsWith(b + '/'); };
/** Erreur de montage de bubblewrap (le bac n'a pas démarré). Pur. */
export const erreurMontageBac = e => /bwrap: (Can't|Creating|Failed)|bwrap a quitté avec le code 1/i.test(String(e?.message || e || ''));
/** Config git réduite (09/12) : seulement [core] (sans hooksPath, fsmonitor, sshCommand, pager, editor…) et [extensions]. Pur. */
export function configGitReduite(texte = '') {
  const SURS = /^(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|safecrlf|compression|bigfilethreshold)$/i;
  const out = []; let section = null;
  for (const brut of String(texte).split(/\r?\n/)) {
    const l = brut.trim(); if (!l || /^[#;]/.test(l)) continue;
    const s = l.match(/^\[\s*([A-Za-z0-9.-]+)(\s+"[^"]*")?\s*\]$/);
    if (s) { section = s[2] ? null : s[1].toLowerCase(); if (section === 'core' || section === 'extensions') out.push(`[${section}]`); continue; }
    const kv = l.match(/^([A-Za-z][A-Za-z0-9-]*)\s*(=\s*(.*))?$/); if (!kv) continue;
    if ((section === 'core' && SURS.test(kv[1])) || (section === 'extensions' && /^(objectformat|worktreeconfig)$/i.test(kv[1]))) out.push(`\t${kv[1]} = ${String(kv[3] ?? 'true').replace(/[^\w.-]/g, '')}`);
  }
  return out.join('\n') + '\n';
}
/** Plan du bac de Codex tiré du plan du fil ({ allowWrite, denyRead, denyWrite } de sandboxIsole). Sans écriture
 *  (read-only), aucun dossier n'est monté en écriture sauf le TMPDIR de Codex. Pur. Exporté pour le banc. */
export function planDuFil(fs = {}, { ecrire = false, tmp = null } = {}) {
  return { allowWrite: [...new Set([...(ecrire ? fs.allowWrite || [] : []), ...(tmp ? [tmp] : [])])], denyRead: [...(fs.denyRead || [])], denyWrite: [...(fs.denyWrite || [])] };
}
/** Dossiers d'écriture à donner au bac INTERNE de Codex (workspace-write) en plus de son dossier de travail : ceux du plan
 *  du fil (dossier git du worktree, objets, refs), sans le TMPDIR. Pur. */
export function racinesEcritureCodex(fs = {}, { cwd, tmp = null } = {}) {
  // 10/12 (Pilote b1d74dc1) : seulement des DOSSIERS. Le bac interne de Codex protège <racine>/.git, <racine>/.aws… dans
  // chaque racine d'écriture ; un FICHIER du plan (memoire.md, CONTEXTE.md du projet) le faisait planter (« bwrap: Can't
  // mkdir parents for …/CONTEXTE.md/.git: Not a directory », panique de linux-sandbox, code 101) : plus aucune commande,
  // et plus aucun outil de Jacquard (le relais MCP démarre lui aussi sous ce bac). Les fichiers restent inscriptibles par
  // les outils fichiers de Jacquard.
  const dossier = p => { try { return statSync(p).isDirectory(); } catch { return false; } };
  return [...new Set((fs.allowWrite || []).filter(p => p && p !== cwd && p !== tmp && !sousChemin(p, cwd) && dossier(p)))];
}
/**
 * Relais MCP (09/12) : dans le bac, Codex ne peut pas lancer les serveurs MCP de Jacquard (ils lisent la base et les
 * réglages, absents du bac, et ont besoin du jeton). Le serveur Jacquard les lance HORS du bac, un par connexion, derrière
 * un socket Unix posé dans le TMPDIR du bac ; Codex lance dans le bac un relais de 6 lignes (stdin/stdout ↔ socket). Aucun
 * jeton ni aucune variable n'entre dans le bac. Codex a ainsi les mêmes outils que Claude (noter_amelioration, fichiers…).
 */
export const RELAIS_MCP = "import net from 'node:net';\nconst s = net.connect(process.argv[2]);\nprocess.stdin.pipe(s); s.pipe(process.stdout);\ns.on('error', e => { process.stderr.write('relais MCP : ' + e.message + '\\n'); process.exit(1); });\ns.on('close', () => process.exit(0));\nprocess.stdin.on('end', () => s.end());\n";
export async function relaisMcpCodex(agent, dossier, { lancer = spawn, node = process.execPath } = {}) {
  const { serveurs, env, options } = serveursMcpCodex(agent);
  if (!serveurs.length || !dossier) return null;
  const script = join(dossier, 'relais-mcp.mjs');
  writeFileSync(script, RELAIS_MCP);
  // 10/12 : plan du bac > 128 Kio → E2BIG au lancement de mcp.mjs, Codex sans outils. Fichier 0400 du tour au-delà de 96 Kio.
  const planBac = envAvecPlanBac(envSansCles(env));
  const ecoutes = [], enfants = new Set(), erreurs = [];
  let appelsPlan = 0;
  for (const s of serveurs) {
    const sock = join(dossier, `mcp-${s.nom}.sock`);
    const srv = net.createServer(c => {
      // Échec de lancement remonté (10/12 : il était avalé, Codex démarrait sans outils sans que rien ne le dise).
      const echec = e => { const m = `relais MCP ${s.nom} : lancement impossible (${e?.code || ''} ${String(e?.message || e).slice(0, 160)})`; if (!erreurs.includes(m)) erreurs.push(m); console.error('[codex] ' + m); };
      let p; try { p = lancer(s.command, s.args, { env: planBac.env, stdio: ['pipe', 'pipe', 'ignore'] }); } catch (e) { echec(e); c.destroy(); return; }
      p.on?.('error', echec);
      enfants.add(p);
      c.on('error', () => {}); p.stdin?.on('error', () => {}); p.stdout?.on('error', () => {});
      if (agent.lecturePlanRecette) {
        let reste = '';
        c.on('data', bloc => {
          reste += bloc;
          if (reste.length > 1048576) { c.destroy(); return; }
          let i;
          while ((i = reste.indexOf('\n')) >= 0) {
            const ligne = reste.slice(0, i); reste = reste.slice(i + 1);
            if (!ligne) continue;
            let m; try { m = JSON.parse(ligne); } catch { c.destroy(); return; }
            const nom = m.params?.name === 'utiliser_outil' ? m.params?.arguments?.nom : m.params?.name;
            const a = m.params?.name === 'utiliser_outil' ? m.params?.arguments?.arguments : m.params?.arguments;
            if (m.method === 'tools/call' && (nom !== 'plan_du_fil' || a?.action !== 'voir' || Object.keys(a || {}).some(k => k !== 'action') || ++appelsPlan > 1)) {
              c.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32001, message: 'Recette : seul plan_du_fil voir est autorisé, un appel.' } }) + '\n');
            } else p.stdin.write(ligne + '\n');
          }
        });
      } else c.pipe(p.stdin);
      p.stdout.pipe(c);
      c.on('close', () => { try { p.kill(); } catch {} });
      p.on('exit', () => { enfants.delete(p); try { c.end(); } catch {} });
      p.on('error', () => { enfants.delete(p); try { c.destroy(); } catch {} });
    });
    await new Promise((ok, ko) => { srv.once('error', ko); srv.listen(sock, () => { srv.off('error', ko); ok(); }); });
    ecoutes.push(srv); s.sock = sock;
  }
  return {
    args: serveurs.flatMap(s => options(s.nom, node, [script, s.sock], [])), env: {}, serveurs: serveurs.map(s => s.nom),
    erreurs,
    fermer() { for (const srv of ecoutes) { try { srv.close(); } catch {} } for (const p of enfants) { try { p.kill(); } catch {} } enfants.clear(); planBac.fermer(); },
  };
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

// Vérifie le même lanceur que les tours, sans profil personnel ni appel au modèle.
async function verifierBacCodex(bin) {
  const projet = mkdtempSync(join(tmpdir(), 'jacquard-codex-sante-'));
  const env = { PATH: process.env.PATH };
  try {
    const lance = bacCodex({ bin, cwd: projet, tmp: projet, codexHome: '', env,
      args: ['--version'] });
    return await new Promise(resolve => {
      execFile(lance.bin, lance.args, { cwd: projet, env, timeout: 5000, killSignal: 'SIGKILL' }, (err, _, stderr) => {
        resolve(err ? { ok: false, detail: String(stderr?.trim() || err.message).slice(0, 180) } : { ok: true });
      });
    });
  } finally {
    rmSync(projet, { recursive: true, force: true });
  }
}

function etatBacCodex(bin, nas = false) {
  const cle = nas ? ipcNas : bin;
  const maintenant = Date.now();
  const entree = cacheBac.get(cle);
  if (entree && maintenant - entree.at < 60000) return entree.resultat;
  const resultat = (nas ? verifierSuperviseurNas() : verifierBacCodex(bin)).catch(e => ({ ok: false, detail: String(e.message).slice(0, 180) }));
  cacheBac.set(cle, { at: maintenant, resultat });
  return resultat;
}

/** Message clair quand le binaire de Codex ne se lance pas (introuvable, ENOENT), sinon le message d'origine. */
export function erreurCodexClaire(e, bin = 'codex') {
  const m = String(e?.message || e || '');
  if (/ENOENT|spawn .* not found|code -1 : Error: spawn/i.test(m)) return `Codex CLI introuvable : « ${bin} » ne se lance pas (binaire absent ou chemin faux)`;
  return m;
}

// Une commande explicite garde la priorité, sans sonde supplémentaire au lancement.
export async function findCodex(cmd) {
  if (cmd && cmd !== 'auto') return which(cmd);
  return (await detecterCodex(cmd))?.chemin_cli || null;
}

/**
 * Serveurs MCP de Jacquard pour codex exec (02/12) : « -c mcp_servers.<nom>.… », comme agy (jacquard + jacquard-fichiers sous le
 * garde). Les VALEURS de l'environnement (jeton compris) ne passent jamais sur la ligne de commande : seulement leurs noms
 * (env_vars) ; codex les transmet depuis son propre environnement. Rend { args, env }. Exporté pour les tests.
 */
export function serveursMcpCodex(agent = {}) {
  const j = agent.mcpConfig?.mcpServers?.jacquard;
  if (!j) return { serveurs: [], env: {}, options: () => [] };
  const env = { ...(agent.env || {}), ...(j.env || {}), JACQUARD_OUTILS: (agent.tools || []).join(','), JACQUARD_CLIENT: 'codex', ...(agent.hooksSettings?.sandbox ? { JACQUARD_BAC_BASH: JSON.stringify(agent.hooksSettings.sandbox) } : {}) };
  const noms = Object.keys(env).filter(k => /^[A-Z_][A-Z0-9_]*$/.test(k));
  // Même sélection que mcp-fichiers.mjs. Le coordinateur WebSearch/WebFetch
  // ne publie aucun outil fichier. Garder le contrôle strict des serveurs attendus.
  const fichiersPermis = env.JACQUARD_DIRS && (agent.tools || []).some(nom =>
    ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'Bash'].includes(nom));
  const fichiers = fichiersPermis && j.args?.[0] ? j.args[0].replace(/mcp\.mjs$/,'mcp-fichiers.mjs') : null;
  const t = v => JSON.stringify(String(v));
  // 04/12 (fil « Jacquard » sur Codex : « Gmail est indisponible ») : Codex 0.172 demande une approbation pour CHAQUE appel
  // d'outil MCP ; avec « codex exec » (approbation jamais), tous les appels échouaient (« MCP tool call requires approval, but
  // approval policy is never »). Les outils de Jacquard sont approuvés d'office, comme chez Antigravity : c'est le serveur Jacquard
  // qui décide (garde de jacquard-fichiers, cartes d'accord pour l'envoi, l'agenda, le PC…). tool_timeout_sec : une carte
  // d'accord attend l’utilisateur (MCP_TOOL_TIMEOUT, 40 min) ; startup_timeout_sec : démarrage du serveur borné.
  const delaiOutil = Math.max(60, Math.round(Number(env.MCP_TOOL_TIMEOUT || 2400000) / 1000));
  const serveur = (nom, command, args) => ['-c', `mcp_servers.${nom}.command=${t(command)}`, '-c', `mcp_servers.${nom}.args=[${args.map(t).join(', ')}]`, '-c', `mcp_servers.${nom}.env_vars=[${noms.map(t).join(', ')}]`,
    '-c', `mcp_servers.${nom}.default_tools_approval_mode="approve"`, '-c', `mcp_servers.${nom}.tool_timeout_sec=${delaiOutil}`, '-c', `mcp_servers.${nom}.startup_timeout_sec=30`];
  const options = (nom, command, args, vars = noms) => ['-c', `mcp_servers.${nom}.command=${t(command)}`, '-c', `mcp_servers.${nom}.args=[${args.map(t).join(', ')}]`, '-c', `mcp_servers.${nom}.env_vars=[${vars.map(t).join(', ')}]`,
    '-c', `mcp_servers.${nom}.default_tools_approval_mode="approve"`, '-c', `mcp_servers.${nom}.tool_timeout_sec=${delaiOutil}`, '-c', `mcp_servers.${nom}.startup_timeout_sec=30`];
  return { serveurs: [{ nom: 'jacquard', command: j.command, args: j.args || [] }, ...(fichiers ? [{ nom: 'jacquard-fichiers', command: j.command, args: [fichiers] }] : [])], env, options };
}
export function argsMcpCodex(agent = {}) {
  const { serveurs, env, options } = serveursMcpCodex(agent);
  if (!serveurs.length) return { args: [], env: {} };
  return { args: serveurs.flatMap(s => options(s.nom, s.command, s.args)), env };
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
// Pour une lecture du plan, le repli exec ne conserve que la présence du plan.
// Les éventuels textes personnels du résultat MCP ne sont jamais recopiés.
export function resultatLecturePlanExec(item) {
  if (!item.id || item.server !== 'jacquard' || item.status !== 'completed' || item.error || item.result?.isError) return null;
  let args = item.arguments;
  if (typeof args === 'string') args = tryJson(args);
  if (item.tool === 'utiliser_outil' && args?.nom === 'plan_du_fil') args = args.arguments;
  else if (item.tool !== 'plan_du_fil') return null;
  if (typeof args === 'string') args = tryJson(args);
  if (args?.action !== 'voir' || Object.keys(args).length !== 1) return null;
  const contenu = item.result?.content;
  if (contenu?.length !== 1 || contenu[0].type !== 'text') return null;
  const r = tryJson(contenu[0].text);
  if (r?.ok !== true || !Object.hasOwn(r, 'plan')) return null;
  return { type: 'tool_result', id: item.id, error: false, text: JSON.stringify({ ok: true, plan_present: r.plan !== null }) };
}


// Modèle relevé en réel le 02/12 (compte ChatGPT, sans -m) : dernier recours si rien d'autre n'est connu.
export const MODELE_CODEX_SECOURS = 'gpt-6.2-sol';
export const RE_MODELE_REFUSE = /model is not supported|not supported when using Codex|model.*(not found|does not exist|unknown)/i;
// Le CLI réécrit parfois le fichier pendant la lecture. Ne jamais mélanger deux profils.
const catalogues = new Map();
function catalogueCodex(fichier) {
  try {
    const { models, client_version, fetched_at } = JSON.parse(readFileSync(fichier, 'utf8'));
    const visibles = models.filter(m => typeof m?.slug === 'string' && m.slug.trim() && m.visibility !== 'hide')
      .sort((a,b) => (a.priority ?? 99) - (b.priority ?? 99))
      .map(m => ({ slug: m.slug, nom: m.display_name || m.slug, niveaux: (m.supported_reasoning_levels || []).map(x => x.effort) }));
    if (visibles.length) {
      const catalogue = { visibles, client_version: client_version ?? null, fetched_at: fetched_at ?? null };
      catalogues.set(fichier, catalogue);
      const age = Date.now() - Date.parse(fetched_at);
      return { ...catalogue, catalogue_perime: !(age >= 0 && age < 86400000) };
    }
  } catch {}
  return { visibles: [], client_version: null, fetched_at: null, ...catalogues.get(fichier), catalogue_perime: true };
}
export function modelesCompteCodex(fichier = join(homeCodex(), 'models_cache.json')) {
  return catalogueCodex(fichier).visibles;
}

// Le superviseur ne monte aucun projet. Les opérations du fil passent par ses serveurs MCP.
export function conversationCodexNas(agent, prompt, sessionId) {
  const nouveau = String(prompt || '').split('<nouveau_message>').at(-1);
  return !sessionId && (!agent.code || agent.tacheMcp === true) && !agent.chantierFil && !agent.jsonSchema &&
    !!agent.mcpConfig?.mcpServers?.jacquard && !piecesAnnoncees(nouveau).length;
}

/** Repli (13/12) : fil de code hors chantier, bac natif rouge, route conversationnelle allumée → tour par le superviseur. */
export function secoursConversationNas({ nas, tourNas, agent = {}, prompt, sessionId, route = routeConversationNas }) {
  return !!nas && !tourNas && agent.secoursMcp === true && !agent.verificationNas &&
    conversationCodexNas({ ...agent, tacheMcp: true }, prompt, sessionId) && route();
}

// Chantier Git d'un fil (11/12) : un conteneur du superviseur monte ce seul worktree. Identifiant = dernier segment du
// dossier du chantier, sous /app/data/chantiers ; le superviseur le revérifie contre sa propre configuration.
export function chantierCodexNas(agent, sessionId) {
  const dir = String(agent.env?.JACQUARD_CHANTIER || '');
  const id = /^\/app\/data\/chantiers\/([A-Za-z0-9_-]{1,8})$/.exec(dir)?.[1];
  return !sessionId && !!agent.chantierFil && !agent.jsonSchema && !!id ? id : '';
}

export function createCodexCli(cfg, { tourServeur = tourAppServer, etatConnexion = execAsync, profil = null, routeNas = routeConversationNas, etatBac = etatBacCodex, detecter = detecterCodex, publication = publicationCodex } = {}) {
  // Interrupteur relu à chaque usage (11/12) : allumé ou coupé par l'hôte sans redémarrer le service.
  const nasPossible = codexIsole(cfg) && !cfg.superviseur_tour && !process.env.JACQUARD_TEST_DIR &&
    (!profil || profil.id === 'defaut') && (profil?.home || homeCodex()) === '/home/node/.codex';
  const estNas = () => nasPossible && routeNas();
  return {
    ...cfg,
    get fullTranscriptEachTurn() { return estNas(); },
    // Pour la santé, distinguer un interrupteur coupé d'un socket disparu alors que la route est demandée.
    get conversationNasDemandee() { return nasPossible && routeNas({ present: () => true }); },
    compteCodex: profil?.id || 'defaut',
    profilDisponible: profil?.disponible !== false,
    [profilQuotaCodex]: profil?.home,
    supportsHistory: false,

    async status({ rafraichir = false } = {}) {
      if (!this.profilDisponible) return { ok: false, detail: 'Profil Codex indisponible', models: [] };
      const compte = profil?.home || homeCodex();
      const nas = estNas();
      const k = JSON.stringify([cfg.commande || 'codex', compte, codexIsole(cfg), !!cfg.superviseur_tour, nas, cfg.verification_nas === true, cfg.chantiers_nas === true, cfg.contexte_nas === true]), c = cacheEtat.get(k);
      if (!rafraichir && c && Date.now() - c.at < 60000) return { ...c.val, ...publication(c.val.version_cli) };
      const entree = {};
      cacheEtat.set(k, entree);
      entree.val = await this._status(compte, nas);
      entree.at = Date.now();
      return entree.val;
    },
    async _status(profil = homeCodex(), nas = estNas()) {
      const cli = await detecter(cfg.commande);
      const b = cli?.chemin_cli;
      const { visibles, ...meta } = catalogueCodex(join(profil, 'models_cache.json'));
      const infos = { ...meta, ...cli, models: cfg.modeles?.length ? cfg.modeles : visibles.map(m => m.slug),
        noms: Object.fromEntries(visibles.map(m => [m.slug, m.nom])),
        machine: process.platform === 'win32' ? 'PC' : process.platform === 'linux' && process.env.HOME === '/home/node' ? 'NAS' : null };
      if (!b) return { ...infos, ok: false, detail: 'Codex CLI introuvable' };
      Object.assign(infos, publication(cli.version_cli));
      try {
        // Deux capacités distinctes (11/12) : la conversation par le superviseur et les commandes natives du bac.
        // Une machine qui ne sait faire que l'une le dit ; le tour qui demande l'autre échoue avant tout lancement.
        let capacites = null;
        if (codexIsole(cfg) && !cfg.superviseur_tour) {
          const bac = await etatBac(b, nas);
          if (!bac.ok) return { ...infos, ok: false, detail: 'Bac Codex indisponible : ' + bac.detail };
          const natif = nas ? await etatBac(b, false) : bac;
          capacites = { verificationNas: nas && cfg.verification_nas === true, contexteNas: nas && cfg.verification_nas === true && cfg.contexte_nas === true, conversation: nas ? bac : { ok: false, detail: 'route conversationnelle NAS inactive' }, natif };
        }
        // « codex login status » écrit sur stderr : on lit les deux flux.
        const r = await etatConnexion(b, ['login', 'status'], 15000, profil);
        const s = r.out.trim();
        const ok = /logged in/i.test(s);
        const partiel = ok && capacites && !capacites.natif.ok
          ? ` ; conversation et tâches hors code via MCP. Bac natif indisponible (${capacites.natif.detail}). Chantier NAS ${cfg.chantiers_nas === true ? 'configuré' : 'désactivé'}. Contrôle sans outils ${capacites.verificationNas ? 'configuré' : 'désactivé'}. Contexte NAS ${capacites.contexteNas ? 'configuré' : 'désactivé'}.` : '';
        return { ...infos, ...publication(cli.version_cli), ok, detail: (ok ? s.replace('Logged in using', 'connecté via') : `non connecté : ${s}`) + partiel, ...(capacites ? { capacites } : {}) };
      } catch (e) {
        return { ...infos, ok: false, detail: String(e.message).slice(0, 200) };
      }
    },

    async *chat({ prompt, systemPrompt, model, sessionId, cwd, signal, agent = {} }) {
      if (signal?.aborted) return;
      if (!this.profilDisponible) throw new Error('Profil Codex indisponible.');
      const b = await findCodex(cfg.commande);
      if (!b) throw new Error(`Codex CLI introuvable (commande « ${cfg.commande || 'codex'} » absente du PATH)`);
      // Jamais « -C » sans dossier existant : repli sur un dossier temporaire vide, supprimé à la fin.
      const compte = profil?.home || homeCodex();
      // Bac de Codex (07/12) : sans les serveurs MCP de Jacquard (ils lisent la base, absente du bac) ; un TMPDIR à lui.
      const superviseur = cfg.superviseur_tour;
      if (superviseur && (process.platform !== 'linux' || cfg.isolement === false || !process.env.JACQUARD_TEST_DIR || process.env.JACQUARD_RECETTE_CONTENEUR !== '1'
          || !['mcp-probe', 'app-server-probe', 'app-server-plan'].includes(superviseur.mode)
          || superviseur.racine !== '/recette/ipc' || superviseur.socket !== '/recette/ipc/superviseur.sock')) {
        throw new Error('Superviseur de tour réservé à la recette explicite sans génération.');
      }
      if (superviseur) agent = { ...agent, lecturePlanRecette: true };
      const isole = codexIsole(cfg);
      const nas = estNas();
      // Contrôle de preuve éphémère. La route ne peut jamais retomber sur exec ni monter un chantier.
      const verificationNas = agent.verificationNas === true;
      if (verificationNas && (!nas || cfg.verification_nas !== true || sessionId || agent.mcpConfig || agent.chantierFil || agent.code || agent.jsonSchema || agent.relaisMcp || agent.sandbox !== 'read-only')) {
        throw new Error('Contrôle NAS sans outils indisponible pour ce tour.');
      }
      const chantierNas = nas && cfg.chantiers_nas === true ? chantierCodexNas(agent, sessionId) : '';
      let tourNas = nas && (verificationNas || conversationCodexNas(agent, prompt, sessionId) || !!chantierNas);
      if (agent.sondeConversation && !tourNas) throw new Error('Route conversationnelle Codex indisponible');
      if (isole && !superviseur) {
        let bac = await etatBac(b, tourNas);
        if (signal?.aborted) return;
        // Bac natif impossible pour un fil de code hors chantier : repli annoncé sur la route conversationnelle (outils MCP
        // du fil, soumis à la garde), jamais un échec répété à chaque message.
        if (!bac.ok && secoursConversationNas({ nas, tourNas, agent, prompt, sessionId, route: routeNas })) {
          const route = await etatBac(b, true);
          if (signal?.aborted) return;
          if (route.ok) {
            tourNas = true; bac = route; agent = { ...agent, tacheMcp: true };
            yield { type: 'thinking', text: '(commandes natives indisponibles sur ce serveur : ' + String(bac.detail || 'bac natif').slice(0, 120) + ' ; je travaille avec les outils de fichiers de Jacquard)\n' };
          }
        }
        if (!bac.ok) throw new Error('Bac Codex indisponible : ' + bac.detail);
      }
      const dossier = dossierCodex(cwd);
      const tmpBac = isole ? mkdtempSync(join(tourNas ? ipcNas : superviseur?.racine || tmpdir(), superviseur || tourNas ? 'tour-' : 'jacquard-codex-bac-')) : null;
      // Plan du fil (09/12) : celui du bac Bash de Claude quand le runner l'a calculé en isolement (planBacIsole).
      const planFil = isole && agent.planBacIsole && agent.hooksSettings?.sandbox?.filesystem ? agent.hooksSettings.sandbox.filesystem : null;
      let relais = null;
      if (isole && agent.mcpConfig) { try { relais = await relaisMcpCodex(agent, tmpBac); } catch (e) { relais = null; yield { type: 'thinking', text: '(relais des outils de Jacquard impossible : ' + String(e?.message || e).slice(0, 160) + ')\n' }; } }
      if (isole) agent = { ...agent, planFil, relaisMcp: relais, ecritureFil: agent.hooksSettings?.sandbox?.filesystem?.allowWrite || [] };

      try {
        if (isole && agent.mcpConfig?.mcpServers?.jacquard && !relais) throw new Error('Démarrage du relais MCP Codex impossible.');
        // Secours (09/12) : si bubblewrap refuse de monter le plan du fil avant toute sortie de Codex, une seule reprise avec
        // le bac d'avant (dossier du fil seulement), annoncée ; jamais de tour perdu pour un montage.
        let sortie = false;
        try { for await (const ev of this._chat({ b, prompt, systemPrompt, model, sessionId, cwd: dossier.dir, signal, compte, agent, tmpBac, tourNas, chantierNas })) { if (ev?.type !== 'thinking') sortie = true; yield ev; } }
        catch (e) {
          if (signal?.aborted) return;
          if (tourNas || sortie || !agent.planFil || !erreurMontageBac(e) || erreurMontageProc(e.message)) throw e;
          yield { type: 'thinking', text: '(bac de Codex : plan du fil non montable — ' + String(e?.message || e).slice(0, 160) + ' ; reprise avec le bac du dossier du fil)\n' };
          yield* this._chat({ b, prompt, systemPrompt, model, sessionId, cwd: dossier.dir, signal, compte, agent: { ...agent, planFil: null }, tmpBac });
        }
        if (!signal?.aborted && relais?.erreurs?.length) yield { type: 'thinking', text: '(outils de Jacquard indisponibles dans ce tour : ' + relais.erreurs.join(' ; ') + ')\n' };
      }
      catch (e) { const m = erreurCodexClaire(e, b); if (m !== e?.message) { const e2 = new Error(m); e2.cause = e; throw e2; } throw e; }
      finally { try { relais?.fermer(); } catch {} for (const d of [dossier.temporaire ? dossier.dir : null, tmpBac, tmpBac ? `${tmpBac}.git` : null]) if (d) { try { rmSync(d, { recursive: true, force: true }); } catch {} } }
    },

    async *_chat(options) {
      const { b, prompt, systemPrompt, model, sessionId, cwd, signal, agent = {}, tmpBac, compte = homeCodex() } = options;
      const mcp = agent.relaisMcp || argsMcpCodex(agent);
      // app-server ne propose pas --ignore-user-config. Ne jamais charger des plugins ou
      // outils personnels en changeant de transport. exec garde son mode isolé pour ces comptes.
      if (cfg.superviseur_tour && existsSync(join(compte, 'config.toml'))) throw new Error('Un profil configuré ne peut pas contourner le superviseur de recette.');
      if (!options.tourNas && existsSync(join(compte, 'config.toml'))) {
        yield { type: 'thinking', text: '(Codex : transport exec isolé pour ignorer la configuration personnelle du compte.)\n' };
        yield* this._chatExec({ ...options, compte });
        return;
      }

      const sandbox = options.chantierNas ? 'workspace-write' : options.tourNas ? 'read-only' : agent.sandbox || cfg.bac_a_sable || 'read-only';
      const args = ['app-server', '--listen', 'stdio://', ...argumentsSandboxBanc(), '-c', 'analytics.enabled=false',
        '-c', 'sandbox_workspace_write.network_access=false', ...mcp.args];
      if (tmpBac) args.push('-c', 'sandbox_workspace_write.exclude_slash_tmp=true');
      if (agent.planFil && sandbox === 'workspace-write') {
        const racines = racinesEcritureCodex(agent.planFil, { cwd, tmp: tmpBac });
        if (racines.length) args.push('-c', 'sandbox_workspace_write.writable_roots=' + JSON.stringify(racines));
      }
      const images = options.tourNas ? [] : imagesPourAgy(prompt, agent.imagesBases || []);
      const lance = options.tourNas
        ? { bin: process.execPath, args: [fileURLToPath(new URL('./client-codex-nas.mjs', import.meta.url)), basename(tmpBac), ...(agent.verificationNas ? ['--verification'] : options.chantierNas ? [options.chantierNas] : [])] }
        : cfg.superviseur_tour
        ? { bin: process.execPath, args: [fileURLToPath(new URL('./superviseur-tour-client.mjs', import.meta.url)), cfg.superviseur_tour.socket, tmpBac, cfg.superviseur_tour.mode, agent.mcpConfig?.mcpServers?.jacquard?.env?.JACQUARD_THREAD || ''] }
        : tmpBac ? bacCodex({ bin: b, args, cwd, codexHome: compte, env: { ...process.env, CODEX_HOME: compte }, planFil: agent.planFil, ecriture: agent.ecritureFil || [],
        lecture: [...new Set(images.map(p => dirname(p)))], ecrire: sandbox === 'workspace-write', tmp: tmpBac }) : { bin: b, args };
      const proposes = modelesCompteCodex(join(compte, 'models_cache.json')).map(m => m.slug);
      const demande = modeleReel(model, cfg.modele_defaut) || modeleConfigCodex(join(compte, 'config.toml')) || proposes[0] || MODELE_CODEX_SECOURS;
      const effort = effortReel(agent.effort);
      const noms = agent.relaisMcp?.serveurs || serveursMcpCodex(agent).serveurs.map(s => s.nom);
      const input = [{ type: 'text', text: prompt }, ...images.map(path => ({ type: 'localImage', path }))];
      let outilReussi = false;
      for await (const ev of tourServeur({ ...lance, cwd, env: { ...mcp.env, CODEX_HOME: compte }, signal, sessionId, model: demande,
        effort: ['low', 'medium', 'high', 'xhigh', 'max'].includes(effort) ? effort : null, sandbox,
        instructions: agent.verificationNas ? systemPrompt : options.chantierNas ? [systemPrompt, 'Tu travailles dans le worktree Git de ce chantier, sur sa branche. Commite ton travail ici ; la livraison passe par Jacquard.'].filter(Boolean).join('\n')
          : options.tourNas ? [systemPrompt, 'Le projet et les connecteurs du fil sont accessibles avec les outils MCP de Jacquard. Utilise ces outils pour lire les fichiers du projet ou agir dans le fil.'].filter(Boolean).join('\n') : systemPrompt, input, serveurs: noms, noterPid: agent.noterPid })) {
        // Le conteneur supprime la session à la fin du tour. Jacquard conserve la conversation.
        if (options.tourNas && ev.type === 'session') continue;
        if (ev.type === 'quota') ev.data[profilQuotaCodex] = compte;
        if (ev.type === 'tool_result' && !ev.error) outilReussi = true;
        if (ev.type === 'text' && !outilReussi) {
          const raison = renvoiVersAutreMoteur(ev.text);
          if (raison) throw new ErreurOutilAbsent(raison, 'Codex');
        }
        yield ev;
      }
    },

    async *_chatExec({ b, prompt, systemPrompt, model, sessionId, cwd, signal, agent = {}, tmpBac = null, compte = homeCodex() }) {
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
      args.push(...argumentsSandboxBanc());
      // Dans notre bac (fix/codex-socket, 07/12), /tmp est en lecture seule : en workspace-write, le bac interne de Codex
      // voulait protéger /tmp/.git et échouait (« bwrap: Can't mkdir /tmp/.git: Read-only file system »), sans lancer
      // aucune commande. /tmp sort donc de ses dossiers d'écriture ; son TMPDIR à lui (tmpBac) y reste.
      if (tmpBac) args.push('-c', 'sandbox_workspace_write.exclude_slash_tmp=true');
      // Chantier (09/12) : le bac interne de Codex écrit aussi dans le dossier git du worktree (commit), comme Claude.
      { const r = agent.planFil && (agent.sandbox || cfg.bac_a_sable) === 'workspace-write' ? racinesEcritureCodex(agent.planFil, { cwd, tmp: tmpBac }) : [];
        if (r.length) args.push('-c', `sandbox_workspace_write.writable_roots=[${r.map(x => JSON.stringify(x)).join(', ')}]`); }
      // Trace du modèle (02/12) : JAMAIS sans modèle explicite. Choix du fil, sinon modele_defaut (fournisseurs.yaml), sinon
      // config du compte, sinon le premier modèle proposé au compte (models_cache.json de Codex). Un modèle que le compte ne
      // propose pas (essai réel : « gpt-5.5 … not supported when using Codex with a ChatGPT account ») est remplacé avant
      // l'appel, et un refus de ce genre bascule UNE fois sur le modèle par défaut, avec une ligne pour le dire.
      const { visibles, catalogue_perime } = catalogueCodex(join(compte, 'models_cache.json'));
      const proposes = visibles.map(m => m.slug);
      let demande = modeleReel(model, cfg.modele_defaut) || modeleConfigCodex(join(compte, 'config.toml')) || proposes[0] || MODELE_CODEX_SECOURS;
      const secours = [cfg.modele_defaut, modeleConfigCodex(join(compte, 'config.toml')), ...proposes, MODELE_CODEX_SECOURS].find(m => m && m !== demande) || null;
      if (!catalogue_perime && proposes.length && !proposes.includes(demande) && secours) { yield { type: 'thinking', text: '(modèle « ' + demande + ' » non proposé à ce compte ChatGPT : ' + secours + ' utilisé)\n' }; demande = secours; }
      const mcp = agent.relaisMcp || argsMcpCodex(agent);
      const eff = { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' }[effortReel(agent.effort)] || null;
      let usage = null, threadId = sessionId || null, modeleFlux = null;
      for (let essai = 0; ; essai++) {
        if (signal?.aborted) return;
        // Images collées par l’utilisateur (02/12, capacités des moteurs) : jointes au message par --image (Codex voit les images).
        const imgs = imagesPourAgy(prompt, agent.imagesBases || []).flatMap(f => ['--image', f]);
        const argsT = [...args, '-m', demande, ...(eff ? ['-c', 'model_reasoning_effort="' + eff + '"'] : []), ...mcp.args, ...imgs, '-'];
        let texteVu = false, outilReussi = false, refusApprobation = false;
        try {
          let enfant = null;
          // Bac de Codex : écriture dans les dossiers du fil seulement en workspace-write ; images jointes en lecture.
          const lance = tmpBac ? bacCodex({ bin: b, args: argsT, cwd, codexHome: compte, env: { ...process.env, CODEX_HOME: compte }, planFil: agent.planFil || null, ecriture: (agent.ecritureFil || []).filter(d => d !== tmpBac), lecture: [...new Set(imgs.filter((x, i) => i % 2).map(f => dirname(f)))],
            ecrire: (agent.sandbox || cfg.bac_a_sable || 'read-only') === 'workspace-write', tmp: tmpBac }) : { bin: b, args: argsT };
          for await (const line of runLines(lance.bin, lance.args, { stdin: input, cwd, signal, sansClesApi: true, onChild: c => { enfant = c; }, env: { ...(mcp.args.length ? mcp.env : {}), CODEX_HOME: compte } })) {
            const ev = tryJson(line);
            if (!ev) continue;
            // Modèle annoncé par un événement de la sortie --json (selon la version de Codex) : pris s'il existe.
            const mEv = ev.model || ev.payload?.model || ev.msg?.model || ev.session?.model || ev.turn?.model;
            if (mEv) modeleFlux = String(mEv);
            // Quotas de l'abonnement ChatGPT : les événements JSON de « codex exec » portent les rate_limits (used_percent, reset).
            const rl = ev.rate_limits || ev.usage?.rate_limits || ev.payload?.rate_limits || ev.msg?.rate_limits || ev.info?.rate_limits;
            if (rl && (rl.primary || rl.secondary)) yield { type: 'quota', data: { rate_limits: rl, [profilQuotaCodex]: compte } };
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
                yield { type: 'tool', id: it.id, name: `mcp__${it.server || 'jacquard'}__${it.tool || 'outil'}`, input: it.arguments || {} };
                const preuve = resultatLecturePlanExec(it);
                if (preuve) yield preuve;
                if (it.error?.message) yield { type: 'thinking', text: '(outil ' + (it.tool || '') + ' : ' + String(it.error.message).slice(0, 200) + ')\n' };
              }
              else if (it.type === 'reasoning') yield { type: 'thinking', text: (it.text || '') + '\n' };
              else if (it.type === 'command_execution') {
                texteVu = true;
                outilReussi = true;
                yield { type: 'tool', id: it.id, name: 'shell', input: { command: it.command, ...(it.cwd ? { cwd: it.cwd } : {}) } };
                if (it.id && Number.isInteger(it.exit_code)) {
                  yield { type: 'tool_result', id: it.id, error: it.exit_code !== 0, text: String(it.aggregated_output || '').slice(-2000) };
                }
              }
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
          if (signal?.aborted) return;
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
      const lu = lireModeleCodex({ threadId, codexHome: compte });
      if (lu?.preuve?.fichier && profil && profil.id !== 'defaut') lu.preuve.fichier = basename(lu.preuve.fichier);
      const trace = lu ? { modele_exact: lu.modele, modeles_vus: lu.modeles_vus, preuve_modele: lu.preuve }
        : modeleFlux ? { modele_exact: modeleFlux, modeles_vus: [modeleFlux], preuve_modele: { source: 'sortie --json de codex exec', verifie: true } }
        : { modele_exact: demande || null, preuve_modele: { source: 'demandé (-m), non confirmé par Codex', verifie: false } };
      yield { type: 'done', usage: { ...(usage || {}), modele_demande: demande || null, ...(eff ? { effort_demande: eff } : {}), ...trace } };
    },
  };
}
