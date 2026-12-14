// Google via Antigravity CLI (agy -p), connecté à l'abonnement Google AI. Aucune clé API.
import { which, runLines, tryJson, modeleReel, effortReel, envSansCles } from './proc.mjs';
import { envAvecPlanBac } from '../env-plan-bac.mjs'; // plan du bac en fichier du tour au-delà de la borne d'environnement (10/12)
import { execFile } from 'node:child_process';
import { verifierAcpAgy } from './agy-acp.mjs';
// État au niveau du module (les fournisseurs sont recréés à chaque demande) et appels asynchrones (plus de blocage du serveur).
const cacheEtat = new Map();
const execAsync = (b, args, timeout) => new Promise((res, rej) => execFile(b, args, { encoding: 'utf8', timeout, windowsHide: true, env: envSansCles() }, (err, out) => err ? rej(err) : res(out)));
import { join, dirname } from 'node:path';
import { existsSync, mkdtempSync, writeFileSync, rmSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { creerBoiteInjection, formaterInjection, annonceJeton } from '../injection-fichier.mjs';
// Protection du compte Google (#82) : rythme, appels parallèles, pause sur erreur d'abus ou de compte (server/agy-protection.mjs).
import { protectionAgy } from '../agy-protection.mjs';
import { imagesPourAgy, noteImagesAgy } from '../images-jointes.mjs'; // #84
import { lireModeleAgy } from '../modele-trace.mjs';
import { consigneOutilsAgy, sansFichiersAgy, NOTE_SANS_FICHIERS } from '../consigne-agy.mjs'; // schémas illisibles, plan_du_fil seul, paramètres exacts (02/12)

// Défaut d'agy relevé le 02/12 (essai NAS sans --model : transcript « gemini-4-neon-high ») : dernier recours seulement,
// quand ni la liste des modèles ni un tour précédent ne donnent de modèle explicite. agy ne part JAMAIS sans --model.
export const AGY_SECOURS = 'gemini-4-neon-high';
let dernierVuAgy = null; // dernier modèle réel lu dans une transcription (repli si « agy models » ne répond pas)

/** Modèle explicite quand rien n'est demandé (« auto », vide) : première famille d'« agy models » (la plus forte), sinon le dernier vu. */
export function modeleExpliciteAgy(familles = {}, { secours = AGY_SECOURS, dernierVu = dernierVuAgy } = {}) {
  const ids = Object.keys(familles || {});
  if (ids.length) return { modele: ids[0], pourquoi: "première famille d'« agy models »" };
  if (dernierVu) return { modele: dernierVu, pourquoi: 'dernier modèle lu dans une transcription agy' };
  return { modele: secours, pourquoi: "défaut d'agy relevé le 02/12" };
}

// Au-delà d'environ 180 Ko, agy tronque lui-même le message (essai NAS du 27/11 : 205 000 caractères → fin coupée).
// Jusqu'à ce seuil, le texte part sur l'entrée standard (stream-json) ; au-delà, dans un fichier lu par Gemini.
export const AGY_MAX_DIRECT = 150000; // octets UTF-8

/**
 * Gros contexte (07/12, point 17 Astrolab) : avant, le message disait seulement « lis contexte.md EN ENTIER » ; sous agy, une
 * page de lire_fichier tient en ≈ 6,6 Ko (seuil de sortie d'agy) : 175 Ko = 27 pages au moins, et Gemini relisait (36 lectures
 * dans un tour). Maintenant le DÉBUT (instructions, projet) et la FIN (derniers échanges, nouveau message) partent dans le
 * message même, jusqu'à maxOctets ; seul le milieu (anciens échanges) reste dans le fichier, à lire seulement pour un détail.
 * Rend { tete, queue, de, a } : lignes omises de..a (numérotées comme le fichier). Pur.
 */
export function teteEtQueue(text, maxOctets) {
  const b = Buffer.from(String(text), 'utf8'), utile = Math.max(2000, maxOctets - 1500);
  if (b.length <= utile) return { tete: String(text), queue: '', de: 0, a: 0 };
  // Coupe à une fin de ligne seulement si elle est proche (2 000 caractères) : une très longue ligne (journal collé) ne doit
  // pas vider le début ou la fin (banc test-agy-stdin, 07/12 : 200 000 caractères sur peu de lignes → message de 588 caractères).
  const t0 = b.subarray(0, Math.floor(utile * 0.4)).toString('utf8').replace(/�+$/, ''), q0 = b.subarray(b.length - Math.floor(utile * 0.6)).toString('utf8').replace(/^�+/, '');
  const it = t0.lastIndexOf('\n'), iq = q0.indexOf('\n');
  const tete = it >= 0 && t0.length - it < 2000 ? t0.slice(0, it) : t0;
  const queue = iq >= 0 && iq < 2000 ? q0.slice(iq + 1) : q0;
  const total = String(text).split('\n').length, nt = tete.split('\n').length, nq = queue.split('\n').length;
  return { tete, queue, de: nt + 1, a: total - nq };
}

/** Arguments, entrée standard et éventuel dossier de contexte pour un appel agy (exporté pour les tests). */
export function preparerAppelAgy(text, { sessionId, modele, jsonSchema, maxDirect = AGY_MAX_DIRECT, outilsJacquard = false, dossierTmp = null, images = [] } = {}) {
  // Toujours en mode Plan et bac à sable : Gemini lit et répond, il ne modifie rien (le garde de Jacquard ne s'applique pas à lui).
  // Le texte ne passe plus en argument : Windows limite une ligne de commande à ~32 000 caractères et Linux un argument à 128 Ko.
  const args = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--sandbox', '--mode', 'plan'];
  if (sessionId) args.push('--conversation', sessionId);
  const m = modeleReel(modele);
  if (m) args.push('--model', m); // jamais « auto » ni vide (défaut d'agy)
  if (jsonSchema) args.push('--json-schema', JSON.stringify(jsonSchema));
  let contenu = text, dossier = null;
  const gros = Buffer.byteLength(text, 'utf8') > maxDirect;
  if (gros) dossier = mkdtempSync(join(dossierTmp || tmpdir(), 'jacquard-agy-'));
  // Outils de Jacquard (27/11) : agy sort du mode Plan, mais ses outils natifs d'écriture, de commande, de lecture et de web
  // sont REFUSÉS par ses propres règles ; il n'agit que par les serveurs MCP jacquard et jacquard-fichiers, qui passent par le garde.
  if (outilsJacquard) {
    const i = args.indexOf('plan'); args[i] = 'auto';
    args.push('--settings', JSON.stringify({ permissions: {
      // Schémas des outils MCP qu'agy relit avant un appel (rien d'autre dans ce dossier).
      // #84 : images collées par l’utilisateur : lisibles par read_file (qui voit les images), CES fichiers seulement.
      allow: ['mcp(jacquard/*)', 'mcp(jacquard-fichiers/*)', `read_file(${join(homedir(), '.gemini', 'antigravity-cli', 'mcp')})`, ...(dossier ? [`read_file(${dossier})`] : []), ...images.map(f => `read_file(${f})`)],
      deny: ['write_file(*)', 'command(*)', 'read_url(*)', 'unsandboxed(*)', 'read_file(*)'],
    } }));
  }
  if (gros) {
    const f = join(dossier, 'contexte.md');
    writeFileSync(f, text, 'utf8');
    args.push('--add-dir', dossier);
    const outil = outilsJacquard ? "l'outil lire_fichier du serveur jacquard-fichiers (pas read_file)" : 'ton outil de lecture de fichier';
    const { tete, queue, de, a } = teteEtQueue(text, maxDirect);
    contenu = `${tete}\n\n[… Milieu du contexte omis ici : lignes ${de} à ${a} du fichier ${f} (anciens échanges du fil ; le début et la fin, ci-dessus et ci-dessous, sont complets). Ne le lis PAS en entier : seulement s'il te manque un détail précis, avec ${outil} (debut: ${de} ou plus loin, en une ou deux pages) ou chercher. Ne relis jamais une page déjà lue.]\n\n${queue}\n\n(Réponds à la dernière demande ci-dessus comme si elle t'était adressée directement, en suivant les instructions ; ne parle pas du fichier de contexte.)`;
  }
  // #84 : dossier des images jointes ouvert à agy (lecture), et consigne de les ouvrir.
  if (images.length) { for (const d of [...new Set(images.map(f => dirname(f)))]) args.push('--add-dir', d); contenu += noteImagesAgy(images); }
  const stdin = JSON.stringify({ event: 'user', message: { role: 'user', content: contenu } }) + '\n';
  return { args, stdin, dossier };
}

// Config MCP d'agy (~/.gemini/config/mcp_config.json, seule source qu'il lit) : serveurs jacquard et jacquard-fichiers,
// sans variable (le contexte du fil vient de l'environnement d'agy). Les autres serveurs déjà présents sont gardés.
export function assurerConfigMcp(jacquard, fichier = join(homedir(), '.gemini', 'config', 'mcp_config.json')) {
  let c = {}; try { c = JSON.parse(readFileSync(fichier, 'utf8') || '{}'); } catch {}
  const voulu = { jacquard: { command: jacquard.command, args: jacquard.args }, 'jacquard-fichiers': { command: jacquard.command, args: [join(dirname(jacquard.args[0]), 'mcp-fichiers.mjs')] } };
  const s = c.mcpServers || {};
  if (Object.entries(voulu).every(([k, v]) => JSON.stringify({ command: s[k]?.command, args: s[k]?.args }) === JSON.stringify(v) && !s[k]?.disabled)) return false;
  mkdirSync(dirname(fichier), { recursive: true });
  writeFileSync(fichier, JSON.stringify({ ...c, mcpServers: { ...s, ...voulu } }, null, 2));
  return true;
}

// Seuil de sortie d'outil d'agy (fiche du 30/11) : au-delà de ≈ 10 Ko, agy range la sortie dans ~/.gemini/…/output.txt,
// illisible pour l'agent (garde). Les serveurs MCP de Jacquard coupent avant (server/mcp-socle.mjs, limitesSortie) ;
// JACQUARD_CLIENT=agy leur fait aussi écrire les paramètres dans la description des outils (agy charge les schémas à la
// demande depuis ~/.gemini/antigravity-cli/mcp/, que ses propres règles lui refusent de lire : read_file(*) interdit).
export const SORTIE_AGY_OCTETS = 8000;

export function findAgy(cmd) {
  const p = which(cmd || 'agy');
  if (p) return p;
  const def = join(process.env.LOCALAPPDATA || '', 'agy', 'bin', 'agy.exe');
  return existsSync(def) ? def : null;
}

export function createAgyCli(cfg) {
  return {
    ...cfg,
    supportsHistory: false,

    async status({ rafraichir = false } = {}) {
      // Pause de protection du compte Google (#82) : indisponible, avec la raison (le sélecteur et l'Auto la voient).
      const pz = protectionAgy().enPause();
      if (pz) return { ok: false, detail: protectionAgy().texteRefusPause(pz), pause_protection: true, models: cfg.modeles || [] };
      const k = cfg.commande || 'agy', c = cacheEtat.get(k);
      if (!rafraichir && c && Date.now() - c.at < (Object.keys(c.val?.noms || {}).length ? 3600e3 : 60e3)) return c.val;
      const generation = { ...c };
      cacheEtat.set(k, generation);
      const val = await this._status();
      if (cacheEtat.get(k) === generation) cacheEtat.set(k, { at: Date.now(), val });
      return val;
    },
    async _status() {
      const b = findAgy(cfg.commande);
      if (!b) return { ok: false, detail: 'CLI « agy » non installé', models: cfg.modeles || [] };
      try {
        const v = (await execAsync(b, ['--version'], 15000)).trim();
        const acp = await verifierAcpAgy(b);
        // Modèles Gemini de l'abonnement (liste tenue à jour par Google) : « agy models » → « id<TAB>nom ».
        let models = cfg.modeles || [], noms = {};
        try {
          const out = await execAsync(b, ['models'], 30000);
          for (const l of out.split(/\r?\n/)) { const [id, nom] = l.split('\t'); if (id && nom && /^gemini/.test(id) && !/orchestrator/i.test(id)) noms[id.trim()] = nom.trim(); } // « Orchestrator » = le chef d'orchestre interne d'Antigravity : doublon de Jacquard, masqué
          if (Object.keys(noms).length) models = Object.keys(noms);
        } catch {}
        // Familles : « gemini-4-neon » avec ses niveaux de réflexion (low, medium, high, xhigh) ; le niveau vient du sélecteur d'effort.
        const familles = {};
        for (const [id, nom] of Object.entries(noms)) {
          const m = id.match(/^(.*?)-(low|medium|high|xhigh)$/);
          const fam = m ? m[1] : id;
          (familles[fam] ||= { nom: nom.replace(/\s*\((Low|Medium|High|XHigh)\)\s*$/i, ''), niveaux: [] }).niveaux.push(m ? m[2] : null);
        }
        return { ok: true, detail: `agy ${v}`, models, noms, familles, transport: 'stream-json', acp };
      } catch (e) {
        return { ok: false, detail: String(e.message).slice(0, 200), models: cfg.modeles || [] };
      }
    },

    // agy en stream-json (message sur l'entrée standard) : résultat { conversation_id, status, response, usage }. Reprise avec --conversation.
    async *chat({ prompt, systemPrompt, model, sessionId, cwd, signal, agent = {} }) {
      const b = findAgy(cfg.commande);
      if (!b) throw new Error('CLI « agy » non installé');
      // Modèle choisi par famille (« gemini-4-neon ») : on prend le niveau correspondant à l'effort demandé (high par défaut).
      let modele = modeleReel(model, cfg.modele_defaut);
      // (Corrigé 26/11 : « this._cache » n'existe plus depuis le cache de module, la famille n'était jamais résolue.)
      const etatAgy = cacheEtat.get(cfg.commande || 'agy')?.val || await this.status().catch(() => null);
      // Trace du modèle (02/12) : agy ne part plus jamais sur son défaut implicite ; « auto » / vide → modèle explicite.
      let choixImplicite = null;
      if (!modele) { choixImplicite = modeleExpliciteAgy(etatAgy?.familles, { secours: cfg.modele_secours || AGY_SECOURS }); modele = choixImplicite.modele; }
      const fam = modele ? etatAgy?.familles?.[modele] : null;
      if (fam) { const voulu = { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'xhigh' }[effortReel(agent.effort)] || 'high'; const n = fam.niveaux.includes(voulu) ? voulu : fam.niveaux.includes('high') ? 'high' : fam.niveaux.filter(Boolean).at(-1); modele = n ? `${modele}-${n}` : modele; }
      // Outils de Jacquard : seulement si le runner les donne (fil avec mcpConfig). Contexte du fil = environnement d'agy,
      // hérité par les serveurs MCP (vérifié sur le NAS le 27/11) ; la config MCP d'agy, globale, reste donc fixe.
      const outilsJacquard = !!agent.mcpConfig?.mcpServers?.jacquard;
      // Début de session : instructions de Jacquard, plus, avec ses outils, la consigne propre à agy (schémas illisibles,
      // plan_du_fil seul, paramètres exacts : server/consigne-agy.mjs, 02/12).
      // Fil sans outils fichiers (conversation principale) : rappel d'une ligne à chaque reprise, car une session reprise garde
      // la consigne de son début (avant le 03/12 : lire_fichier cité à tort → « outil inconnu »).
      const rappel = sessionId && outilsJacquard && sansFichiersAgy(agent.tools) ? `<rappel>${NOTE_SANS_FICHIERS.slice(2)}</rappel>\n\n` : '';
      const text = sessionId ? rappel + prompt : `<instructions>\n${systemPrompt}${outilsJacquard ? `\n\n${consigneOutilsAgy(agent.tools)}` : ''}\n</instructions>\n\n${prompt}`;
      let env, planBac = null;
      if (outilsJacquard) {
        assurerConfigMcp(agent.mcpConfig.mcpServers.jacquard);
        env = { ...agent.env, ...agent.mcpConfig.mcpServers.jacquard.env, JACQUARD_OUTILS: (agent.tools || []).join(','), JACQUARD_SORTIE_MAX_OCTETS: String(SORTIE_AGY_OCTETS), JACQUARD_CLIENT: 'agy', ...(agent.hooksSettings?.sandbox ? { JACQUARD_BAC_BASH: JSON.stringify(agent.hooksSettings.sandbox) } : {}) };
        // 10/12 : plan du bac > 96 Kio → fichier 0400 du tour (sinon E2BIG au lancement, plus d'outils), effacé en fin de tour.
        planBac = envAvecPlanBac(env); env = planBac.env;
      }
      // Message écrit pendant le tour (R15, server/file-messages.mjs et server/injection-fichier.mjs) :
      // 1) Gemini utilise les outils MCP jacquard / jacquard-fichiers : le message est confié à inject-<fil>.json et livré à la
      //    fin de la sortie du prochain outil (point d'arrêt entre deux outils), avec l'étiquette ⟦jeton⟧ de ce tour.
      //    Tant qu'aucun outil ne l'a pris, il reste annulable (Jacquard reprend le fichier) ; une fois pris : « lu ».
      // 2) Pas pris avant la fin de l'étape : agy reprend la même conversation (--conversation) dans le MÊME tour, avec
      //    les seuls messages en attente ; sans résultat ni conversation, ou au-delà de 4 étapes, ils partent dans le tour
      //    suivant (jamais de renvoi du prompt d'origine). Un avis automatique seul ne relance jamais.
      const dossierInj = env?.JACQUARD_TMP_DIR || agent.env?.JACQUARD_TMP_DIR || null;
      const filInj = env?.JACQUARD_FIL || agent.env?.JACQUARD_FIL || null;
      const inj = outilsJacquard && dossierInj && filInj ? agent.injection || null : null;
      const jeton = randomBytes(6).toString('hex');
      const boite = inj ? creerBoiteInjection(dossierInj, filInj, jeton) : null;
      const synchro = (o = {}) => { if (!boite) return { retire: false }; const r = boite.synchro(o); if (r.livres.length) inj.livre(r.livres); return r; };
      // Lot d'outils parallèles (plusieurs outils en cours en même temps) : le message n'est pas livré au milieu du lot ;
      // il repart dans le fichier quand il ne reste que le dernier outil du lot, dont la sortie le portera.
      const actifs = new Set();
      let retenu = false;
      const majLot = () => {
        if (!boite) return;
        if (actifs.size > 1 && !retenu) { retenu = true; const r = boite.suspendre(); if (r.livres.length) inj.livre(r.livres); }
        else if (actifs.size <= 1 && retenu) { retenu = false; boite.relacher(); }
      };
      if (boite) {
        boite.nettoyer();
        inj.brancher({ surNouveau: () => { const l = inj.prendre(); if (l.length) synchro({ ajouter: l }); }, retirer: id => synchro({ retirer: id }).retire });
      }
      const annonce = boite ? `\n\n${annonceJeton(jeton)}` : '';

      // #84 : images jointes au message du tour (pièces jointes du projet), lisibles par agy.
      const imagesTour = agent.imagesBases?.length ? imagesPourAgy(prompt, agent.imagesBases) : [];
      let texteCourant = text + annonce, sessCourante = sessionId, totalIn = 0, totalCache = 0, totalOut = 0, dernierJ = null;
      // Modèle réel de chaque étape (appel agy) du tour, lu dans la transcription de la conversation après l'appel.
      const traces = [];
      // Mesure du contexte (29/11) : l'usage d'agy additionne les entrées de TOUS ses appels internes du tour (lectures,
      // outils, reprises) : c'est un cumul, pas la taille du contexte (essais : « 1,3 M » sur une fenêtre de 1 M). Il sert au
      // coût, jamais au seuil de compaction : le runner estime alors le contexte à partir du fil (entree_cumulee).
      const usageAgy = () => {
        const vus = [...new Set(traces.flatMap(t => t.modeles_vus))], der = traces.at(-1);
        // Cache de prompt (06/12, audit des jetons) : la part relue en cache était fondue dans l'entrée, donc comptée comme
        // jetons neufs ; elle est maintenant rendue à part (cache_tokens, neufs), comme pour Claude.
        return { input_tokens: totalIn, cache_tokens: totalCache, neufs: Math.max(0, totalIn - totalCache), output_tokens: totalOut, entree_cumulee: true, dernier_appel_entree: null,
          modele_demande: modele, modele_exact: der?.modele || null, modeles_vus: vus.length ? vus : null,
          preuve_modele: der ? { ...der.preuve, etapes: traces.flatMap(t => t.preuve.etapes || []) } : { source: 'demandé (--model), transcription agy illisible', verifie: false },
          ...(choixImplicite ? { modele_implicite: choixImplicite.pourquoi } : {}) };
      };
      try {
        for (let etape = 0; ; etape++) {
          const envEtape = env ? { ...env } : undefined;
          const { args, stdin, dossier } = preparerAppelAgy(texteCourant, { sessionId: sessCourante, modele, jsonSchema: agent.jsonSchema, outilsJacquard, dossierTmp: envEtape?.JACQUARD_TMP_DIR, images: etape === 0 ? imagesTour : [] });
          if (outilsJacquard && dossier) { envEtape.JACQUARD_READ_DIRS = [envEtape.JACQUARD_READ_DIRS, dossier].filter(Boolean).join(';'); envEtape.JACQUARD_CONTEXTE_AGY = dossier; } // 03/12 : lire_fichier exposé même sans Read (coordinateur)
          if (outilsJacquard) for (const d of agent.addDirs || []) if (d && d !== '/' && !/^[A-Z]:\?$/i.test(d)) args.push('--add-dir', d);
          // Texte : donné au fil AU FUR ET À MESURE (les phrases d'étape restent entre les outils, et un message livré en
          // cours de route se place au bon endroit) ; la réponse finale d'agy ne sert que si rien n'a été diffusé.
          let raw = '', j = null, deltas = '', sepOutil = false, diffuse = false, convFlux = null;
          const etapesFlux = new Set(), debutAppel = new Date().toISOString();
          actifs.clear(); if (retenu) { retenu = false; boite?.relacher(); }
          // Protection du compte Google (#82) : créneau d'appel (rythme par minute et par heure, appels en même temps) ;
          // refus clair si agy est en pause ou si le rythme horaire est atteint (rien ne part).
          let liberer = null;
          try { liberer = await protectionAgy().acquerir({ reglages: cfg.protection, signal, quoi: 'appel agy', attente_max_s: agent.attenteAgy_s ?? null }); }
          catch (e) { if (dossier) try { rmSync(dossier, { recursive: true, force: true }); } catch {} throw e; }
          try {
            for await (const line of runLines(b, args, { stdin, cwd, signal, sansClesApi: true, ...(envEtape ? { env: envEtape } : {}) })) {
              const l = tryJson(line);
              if (l?.event === 'result') j = l.result;
              else if (l && !l.event && ('response' in l || 'status' in l)) j = l;
              else if (l?.event === 'init' && l.conversation_id) convFlux = l.conversation_id;
              else if (l?.event === 'step_update') {
                const u = l.step_update || {};
                if (u.step_index != null && u.step_type !== 'user_input') etapesFlux.add(u.step_index);
                if (u.conversation_id) convFlux ||= u.conversation_id;
                if (u.step_type === 'agent_response' && u.text_delta) {
                  const morceau = (sepOutil && deltas && !/\s$/.test(deltas) && !/^\s/.test(u.text_delta) ? '\n\n' : '') + u.text_delta;
                  sepOutil = false;
                  deltas += morceau;
                  diffuse = true;
                  yield { type: 'text', text: morceau };
                } else if (u.step_type === 'tool' && u.tool_name) {
                  sepOutil = true;
                  const id = `agy-${u.conversation_id || ''}-${u.step_index}`, ti = u.tool_info || {};
                  const nom = u.tool_name === 'call_mcp_tool' && ti.parameters?.ToolName ? `mcp__${ti.parameters.ServerName}__${ti.parameters.ToolName}` : u.tool_name;
                  if (u.state === 'ACTIVE') {
                    if (!actifs.has(id)) { actifs.add(id); majLot(); yield { type: 'tool', id, name: nom, input: ti.parameters?.Arguments || ti.parameters || {} }; }
                  } else if (u.state === 'DONE' || u.state === 'ERROR') {
                    synchro(); // accusés des serveurs MCP : les messages pris par cet outil passent à « lu »
                    actifs.delete(id); majLot();
                    yield { type: 'tool_result', id, error: u.state === 'ERROR', text: String(ti.error?.message || ti.output || '').slice(0, 2000) };
                  }
                }
              }
              else if (!l) raw += line + '\n';
            }
          } catch (e) {
            // Erreur d'abus, de compte ou 429 : agy en pause et geste pour l’utilisateur (le message d'erreur seul, jamais la réponse).
            protectionAgy().noterErreur(e?.message, { reglages: cfg.protection });
            throw e;
          } finally { liberer?.(); if (dossier) try { rmSync(dossier, { recursive: true, force: true }); } catch {} }
          // Fin d'étape : ce qu'aucun outil n'a pris (repris du fichier) et ce qui attend encore chez Jacquard.
          let suite = [];
          if (boite) { const r = boite.vider(); if (r.livres.length) inj.livre(r.livres); suite = r.restants; }
          if (inj) suite.push(...inj.prendre());
          // Trace du modèle : transcription de la conversation (étapes de CET appel), écrite par agy avant sa sortie ;
          // une seconde lecture si elle arrive un peu après (écriture asynchrone).
          { const conv = j?.conversation_id || convFlux;
            if (conv) {
              let t = lireModeleAgy({ conversationId: conv, etapes: etapesFlux, depuis: debutAppel });
              if (!t && !signal?.aborted) { await new Promise(r => setTimeout(r, 400)); t = lireModeleAgy({ conversationId: conv, etapes: etapesFlux, depuis: debutAppel }); }
              if (t) { traces.push(t); dernierVuAgy = t.modele; }
            } }
          if (j) {
            dernierJ = j;
            if (j.conversation_id) { sessCourante = j.conversation_id; yield { type: 'session', id: j.conversation_id }; }
            if (j.status && j.status !== 'SUCCESS') {
              const msg = `Antigravity : ${j.status}${j.error ? ' — ' + (typeof j.error === 'string' ? j.error : JSON.stringify(j.error)) : ''}`;
              protectionAgy().noterErreur(msg, { reglages: cfg.protection });
              throw new Error(msg);
            }
            totalIn += (j.usage?.input_tokens || 0) + (j.usage?.cache_read_tokens || 0);
            totalCache += j.usage?.cache_read_tokens || 0;
            totalOut += (j.usage?.output_tokens || 0) + (j.usage?.thinking_tokens || 0);
          }
          const repTexte = j ? String(j.response ?? '') : (deltas || raw);
          const relancer = !!j && !!sessCourante && !signal?.aborted && etape < 3 && suite.some(x => !x.systeme);
          // Déjà diffusé au fur et à mesure : la réponse finale n'est pas redonnée (sinon le texte serait en double).
          const norm = x => String(x || '').replace(/\s+/g, ' ').trim();
          if (diffuse && j && norm(j.response) && !norm(deltas).includes(norm(j.response))) console.error(`agy : réponse finale différente du texte diffusé (${norm(j.response).length} / ${norm(deltas).length} car.)`);
          if (!relancer) {
            if (suite.length) inj.rendre(suite.map(x => x.id)); // partent dans le tour suivant
            if (!j) throw new Error('Antigravity interrompu avant la confirmation du résultat.');
            if (!diffuse) yield { type: 'text', text: repTexte };
            yield { type: 'done', structured: j.structured_output ?? null, usage: usageAgy() };
            return;
          }
          if (diffuse) yield { type: 'text', text: '\n\n' };
          else if (repTexte) yield { type: 'text', text: repTexte + '\n\n' };
          inj.livre(suite.map(x => x.id));
          texteCourant = formaterInjection(jeton, suite, 'relance') + annonce;
        }
      } finally {
        planBac?.fermer();
        // Arrêt (Échap), panne : rien n'est laissé dans le fichier ; ce qui n'est pas parti revient chez Jacquard.
        if (boite) { const r = boite.vider(); if (r.livres.length) inj.livre(r.livres); if (r.restants.length) inj.rendre(r.restants.map(x => x.id)); boite.nettoyer(); }
      }
    },
  };
}
