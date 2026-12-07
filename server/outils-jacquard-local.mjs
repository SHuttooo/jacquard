// Outils de Jacquard pour les modèles locaux (LM Studio, Ollama ; lot 2, 29/11). Jusqu'ici un modèle local n'avait que 5
// outils de fichiers (server/outils-locaux.mjs). Il reçoit maintenant aussi les outils MCP de Jacquard, en mode DIFFÉRÉ :
// quelques essentiels décrits + chercher_outil (catalogue des noms, mode d'emploi à la demande) + utiliser_outil. Le
// socle tient en ≈ 1 000 à 1 500 tokens au lieu de 6 000 à 13 000 : indispensable pour Qwen à 32 k.
// Même serveur MCP que Claude et Antigravity (server/mcp.mjs, lancé en processus enfant le temps du tour) : mêmes outils,
// même validation des arguments, mêmes contrôles côté serveur (/api/agent). Le garde de Claude (crochet PreToolUse) ne
// tourne pas ici : on retire donc d'office les outils qui exécutent, déploient ou écrivent hors du projet (RETIRES_LOCAL).
import { spawn } from 'node:child_process';
import { decrire } from './activite.mjs';
import { squelette, premierePhrase } from './mcp-socle.mjs';

export const ESSENTIELS_LOCAL = ['demander_a_utilisateur', 'lire_memoire', 'lire_skill'];
// Prompt court (30/11) : essentiels PAR RÔLE (décrits en une phrase) ; tous les autres restent appelables par utiliser_outil.
// Conversation principale et pilotes : déléguer (lancer_fil) et demander à l’utilisateur ; fils : demander et relire la mémoire.
// chercher_mails (04/12) : « liste mes mails » est une demande courante de la conversation principale ; listé d'emblée
// (même outil que Claude, Gemini et Codex) au lieu de passer par chercher_outil / utiliser_outil.
export const ESSENTIELS_LOCAL_ROLE = { coordination: ['lancer_fil', 'demander_a_utilisateur', 'fiche_projet', 'chercher_mails'], pilote: ['lancer_fil', 'demander_a_utilisateur'], pilote_code: ['lancer_fil', 'demander_a_utilisateur'] };
export const essentielsLocal = role => ESSENTIELS_LOCAL_ROLE[role] || ['demander_a_utilisateur', 'lire_memoire'];
// Outil listé, version courte : première phrase + « [détail : chercher_outil] », schéma sans descriptions des paramètres
// (types, énumérations et champs requis gardés). chercher_outil et utiliser_outil restent en entier (mode d'emploi, catalogue).
export const abregerOutilLocal = t => ['chercher_outil', 'utiliser_outil'].includes(t.name) ? t
  : { ...t, description: `${premierePhrase(t.description, 140)} [détail : chercher_outil]`, inputSchema: schemaCourtLocal(t.inputSchema) };
// Schéma court (1/12 : demander_a_utilisateur prenait 780 car. avec ses 9 paramètres) : au-delà de 4 paramètres, seuls les
// requis restent listés ; les autres restent acceptés (mode d'emploi complet : chercher_outil).
export function schemaCourtLocal(s = { type: 'object', properties: {} }) {
  const q = squelette(s || { type: 'object', properties: {} });
  const props = Object.keys(q.properties || {});
  if (props.length <= 4) return q;
  const garder = (q.required || []).length ? q.required : props.slice(0, 4);
  return { ...q, properties: Object.fromEntries(garder.filter(n => q.properties[n]).map(n => [n, q.properties[n]])) };
}
// Jamais pour un modèle local (pas de crochet du garde) : exécution, PC, déploiement, livraison, gestion des projets,
// retour arrière (instantanés du garde), import, sous-harnais, permission du CLI, script dans le bac à sable.
export const RETIRES_LOCAL = ['demander_permission', 'telecharger_pieces_jointes', 'immich_importer', 'executer_code', 'executer_sur_pc', 'executer_script', 'deployer_next', 'livrer_chantier',
  'gerer_projet', 'revenir_en_arriere', 'importer_conversations', 'creer_sous_harnais', 'preparer_version', 'regler_connecteurs',
  'file_next_ajouter', 'file_next_voir', 'file_next_prendre', 'file_next_liberer',
  'programmer_recurrent', 'lister_recurrents', 'supprimer_recurrent', // tâches récurrentes : réservées aux modèles sous le garde (point B, 03/12)
  'deuxieme_avis', // deuxieme_avis (03/12) : réservé aux coordinateurs d'Évolution, appelle Codex / Gemini
  'lancer_audit', 'etat_chantiers']; // intégration (03/12) : audit et chantiers git = coordinateurs Claude ; catalogue local sous 1800 jetons

/**
 * locaux : { defs, exec, phrase } de outilsLocaux. mcp : chemin de server/mcp.mjs. env : environnement du serveur MCP
 * (JACQUARD_URL, JACQUARD_TOKEN, JACQUARD_PROJECT, JACQUARD_THREAD, JACQUARD_ROLE, JACQUARD_TMP_DIR…). court : outils listés abrégés (prompt court).
 * Rend { defs, exec, phrase, preparer, fermer } : preparer() avant le premier appel au modèle, fermer() à la fin du tour.
 */
export function avecOutilsJacquard(locaux, { mcp, env = {}, essentiels = ESSENTIELS_LOCAL, court = false, retires = RETIRES_LOCAL, node = process.execPath, delaiMs = 15 * 60e3 } = {}) {
  const nomsLocaux = new Set(locaux.defs.map(d => d.name));
  const interdits = new Set(retires);
  let enfant = null, pret = null, defsJacquard = [], seq = 10, buf = '', minuteur = null;
  const attente = new Map();
  const arreter = () => { clearTimeout(minuteur); if (enfant) { try { enfant.kill(); } catch {} } enfant = null; pret = null; for (const [, w] of attente) w.rej(new Error('serveur d’outils de Jacquard arrêté')); attente.clear(); };
  // Filet : un pont oublié (tour interrompu sans fermer) s'arrête seul.
  const relancerMinuteur = () => { clearTimeout(minuteur); minuteur = setTimeout(arreter, delaiMs); minuteur.unref?.(); };
  function demander(method, params, ms = 60e3) {
    return new Promise((res, rej) => {
      const id = ++seq;
      const t = setTimeout(() => { attente.delete(id); rej(new Error(`outil de Jacquard sans réponse (${method})`)); }, ms);
      attente.set(id, { res: v => { clearTimeout(t); res(v); }, rej: e => { clearTimeout(t); rej(e); } });
      enfant.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }) + '\n');
    });
  }
  async function preparer() {
    if (pret) return pret;
    pret = (async () => {
      enfant = spawn(node, [mcp], { env: { ...process.env, ...env, JACQUARD_OUTILS_MODE: 'differe', JACQUARD_OUTILS_COMPLETS: '', JACQUARD_OUTILS_ESSENTIELS: essentiels.join(','), JACQUARD_OUTILS_RETIRES: [...interdits].join(',') }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
      enfant.on('exit', () => { enfant = null; pret = null; for (const [, w] of attente) w.rej(new Error('serveur d’outils de Jacquard arrêté')); attente.clear(); });
      enfant.stdout.setEncoding('utf8');
      enfant.stdout.on('data', d => {
        buf += d; const l = buf.split('\n'); buf = l.pop();
        for (const x of l) { let m; try { m = JSON.parse(x); } catch { continue; } const w = attente.get(m.id); if (!w) continue; attente.delete(m.id); m.error ? w.rej(new Error(m.error.message || 'erreur')) : w.res(m.result); }
      });
      await demander('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'jacquard-local', version: '1' } }, 15e3);
      const r = await demander('tools/list', null, 15e3);
      // Doublons avec les outils de fichiers locaux (afficher_fichier, chercher_archive) : la version locale gagne.
      defsJacquard = (r?.tools || []).filter(t => !nomsLocaux.has(t.name) && !interdits.has(t.name)).map(t => court ? abregerOutilLocal(t) : t).map(t => ({ name: t.name, description: t.description, parameters: t.inputSchema || { type: 'object', properties: {} } }));
      relancerMinuteur();
    })().catch(e => { arreter(); defsJacquard = []; throw e; });
    return pret;
  }
  async function exec(name, a = {}, ctx = {}) {
    if (nomsLocaux.has(name)) return locaux.exec(name, a, ctx);
    const vise = name === 'utiliser_outil' ? String(a?.nom || '').replace(/^mcp__jacquard__/, '') : name;
    if (interdits.has(vise)) throw new Error(`${vise} n'est pas disponible pour un modèle local`);
    await preparer();
    if (!defsJacquard.some(d => d.name === name)) throw new Error(`outil inconnu : ${name}`);
    relancerMinuteur();
    const r = await demander('tools/call', { name, arguments: a || {} }, 40 * 60e3);
    const txt = (r?.content || []).map(c => c.text || '').join('\n');
    if (r?.isError) throw new Error(txt || 'erreur de l’outil');
    return txt;
  }
  return {
    get defs() { return [...locaux.defs, ...defsJacquard]; },
    exec,
    phrase: (name, a) => nomsLocaux.has(name) ? locaux.phrase(name, a) : decrire(`mcp__jacquard__${name}`, a || {}),
    preparer: () => preparer().catch(e => { console.error('outils de Jacquard (modèle local) :', e.message); }),
    fermer: arreter,
  };
}
