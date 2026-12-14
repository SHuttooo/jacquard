// Recherche, modification ciblée et commandes pour les modèles locaux, SOUS LE GARDE (lot 3, 29/11).
// Essais du 29/11 (Qwen3.8-27B, 5 tâches types) : avec ses seuls outils de fichiers, un modèle local ne pouvait ni lancer un
// test, ni exécuter le script qu'il venait d'écrire, ni chercher un mot dans le projet (il ouvrait les fichiers un par un).
// On lui donne les outils du serveur MCP « jacquard-fichiers » (server/mcp-fichiers.mjs) déjà utilisé par Antigravity :
// chaque appel passe par le garde de Jacquard exactement comme un outil natif de Claude (Grep, Edit, Bash), avec
// l'environnement du fil (dossiers permis, bac à sable des commandes sans réseau, journal, carte d'accord du patron).
// Seuls « chercher », « modifier_fichier » et « commande » sont ajoutés : lire / lister / écrire restent ceux de
// server/outils-locaux.mjs (copie avant écriture, mode Demander).
import { spawn } from 'node:child_process';
import { squelette, premierePhrase } from './mcp-socle.mjs';

export const OUTILS_FICHIERS_LOCAL = ['chercher', 'modifier_fichier', 'commande'];
// Prompt court (1/12) : descriptions courtes et schémas sans descriptions de paramètres ; modifier_fichier passait de 400 à
// 930 car. avec la liste de modifications (E9). Les règles restent tenues par le serveur (lecture d'abord, tout ou rien).
const COURTES = {
  modifier_fichier: 'Remplace un passage EXACT d’un fichier déjà lu (lire_fichier). Plusieurs changements : modifications = [{ ancien, nouveau, tout?, chemin? }], tout ou rien.',
};

const PHRASES = {
  chercher: a => `Cherche « ${String(a.motif ?? a.expression ?? a.pattern ?? '').slice(0, 60)} »`,
  modifier_fichier: a => `Modifie ${a.chemin ?? a.fichier ?? ''}`,
  commande: a => `Lance : ${String(a.commande ?? a.command ?? '').slice(0, 80)}`,
};

/**
 * interne : { defs, exec, phrase, preparer?, fermer? } (outils locaux, éventuellement déjà enrichis des outils de Jacquard).
 * mcp : chemin de server/mcp-fichiers.mjs ; env : environnement du garde (celui que le runner donne à Antigravity) ;
 * cwd : dossier de travail du fil. Rend le même format, avec les trois outils en plus quand le serveur répond.
 */
export function avecOutilsFichiers(interne, { mcp, env = {}, cwd, noms = OUTILS_FICHIERS_LOCAL, court = false, node = process.execPath, delaiMs = 15 * 60e3 } = {}) {
  let enfant = null, pret = null, defs = [], seq = 0, buf = '', minuteur = null;
  const attente = new Map();
  const voulus = new Set(noms);
  const arreter = () => { clearTimeout(minuteur); if (enfant) { try { enfant.kill(); } catch {} } enfant = null; pret = null; for (const [, w] of attente) w.rej(new Error('serveur jacquard-fichiers arrêté')); attente.clear(); };
  const relancerMinuteur = () => { clearTimeout(minuteur); minuteur = setTimeout(arreter, delaiMs); minuteur.unref?.(); };
  function demander(method, params, ms = 60e3) {
    return new Promise((res, rej) => {
      const id = ++seq;
      const t = setTimeout(() => { attente.delete(id); rej(new Error(`jacquard-fichiers sans réponse (${method})`)); }, ms);
      attente.set(id, { res: v => { clearTimeout(t); res(v); }, rej: e => { clearTimeout(t); rej(e); } });
      enfant.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }) + '\n');
    });
  }
  async function preparerFichiers() {
    if (pret) return pret;
    pret = (async () => {
      // Écart E9 (1/12) : lire_fichier des modèles locaux est servi par server/outils-locaux.mjs, pas par ce serveur.
      enfant = spawn(node, [mcp], { cwd, env: { ...process.env, ...env, JACQUARD_FICHIERS_LECTURE_EXTERNE: '1' }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
      enfant.on('exit', () => { enfant = null; pret = null; for (const [, w] of attente) w.rej(new Error('serveur jacquard-fichiers arrêté')); attente.clear(); });
      enfant.stdout.setEncoding('utf8');
      enfant.stdout.on('data', d => {
        buf += d; const l = buf.split('\n'); buf = l.pop();
        for (const x of l) { let m; try { m = JSON.parse(x); } catch { continue; } const w = attente.get(m.id); if (!w) continue; attente.delete(m.id); m.error ? w.rej(new Error(m.error.message || 'erreur')) : w.res(m.result); }
      });
      await demander('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'jacquard-local', version: '1' } }, 15e3);
      const r = await demander('tools/list', null, 15e3);
      defs = (r?.tools || []).filter(t => voulus.has(t.name)).map(t => court
        ? { name: t.name, description: COURTES[t.name] || premierePhrase(t.description, 200), parameters: squelette(t.inputSchema || { type: 'object', properties: {} }) }
        : { name: t.name, description: t.description, parameters: t.inputSchema || { type: 'object', properties: {} } });
      relancerMinuteur();
    })().catch(e => { arreter(); defs = []; throw e; });
    return pret;
  }
  const nomsFichiers = () => new Set(defs.map(d => d.name));
  async function exec(name, a = {}, ctx = {}) {
    if (!nomsFichiers().has(name)) return interne.exec(name, a, ctx);
    await preparerFichiers();
    relancerMinuteur();
    // Une commande peut attendre une carte d'accord (patron) : délai long, comme MCP_TOOL_TIMEOUT.
    const r = await demander('tools/call', { name, arguments: a || {} }, 40 * 60e3);
    const txt = (r?.content || []).map(c => c.text || '').join('\n');
    // Commande lancée mais en échec (« code 1 » : test rouge…) : c'est un résultat à lire, pas un refus du garde.
    if (r?.isError && !(name === 'commande' && /^code -?\d+/.test(txt))) throw new Error(txt || 'refusé');
    return txt;
  }
  return {
    get defs() { const d = interne.defs; const pris = new Set(d.map(x => x.name)); return [...d, ...defs.filter(x => !pris.has(x.name))]; },
    exec,
    phrase: (name, a) => nomsFichiers().has(name) ? (PHRASES[name]?.(a || {}) || name) : interne.phrase(name, a),
    preparer: async signal => {
      await interne.preparer?.(signal);
      signal?.throwIfAborted();
      await preparerFichiers().catch(e => { if (!signal?.aborted) console.error('outils jacquard-fichiers (modèle local) :', e.message); });
    },
    fermer: () => { arreter(); interne.fermer?.(); },
  };
}
