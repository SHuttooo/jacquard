import { createInterface } from 'node:readline';
import { lancer, tuerArbre } from './proc.mjs';

function outil(item) {
  switch (item.type) {
    case 'commandExecution': return { name: 'shell', input: { command: item.command } };
    case 'mcpToolCall': return { name: `mcp__${item.server}__${item.tool}`, input: item.arguments };
    case 'dynamicToolCall': return { name: item.tool, input: item.arguments };
    case 'fileChange': return { name: 'fileChange', input: { changes: item.changes } };
    case 'webSearch': return { name: 'webSearch', input: { query: item.query } };
    default: return null;
  }
}

function resultat(item) {
  if (item.type === 'commandExecution') return { text: item.aggregatedOutput || '', error: item.status !== 'completed' || item.exitCode !== 0 };
  if (item.type === 'mcpToolCall') {
    const contenu = item.result?.content || [];
    const texte = contenu.map(p => p.type === 'text' ? p.text : `[${p.type}]`).join('\n');
    return { text: item.error?.message || texte || JSON.stringify(item.result?.structuredContent ?? ''), error: Boolean(item.error || item.result?.isError || item.status !== 'completed') };
  }
  return { text: item.status || '', error: item.success === false || item.status === 'failed' };
}

/** Un enfant par tour, une session Codex persistante par fil. Les notifications peuvent précéder les réponses. */
export async function* tourAppServer({ bin, args, cwd, env, signal, sessionId, model, effort, sandbox, instructions, input, serveurs = [], noterPid }) {
  signal?.throwIfAborted();
  const child = lancer(bin, args, { cwd, env, sansClesApi: true });
  const lignes = createInterface({ input: child.stdout });
  const iter = lignes[Symbol.asyncIterator]();
  let diagnostic = '', panne, termine = false, arret = false, numero = 0, finDuTour;
  const sortie = new Promise(resolve => {
    child.once('error', e => { panne = e; termine = true; lignes.close(); resolve(); });
    child.once('exit', () => {
      termine = true;
      // Un descendant peut garder stdout ouvert. Laisser Node vider les trames déjà reçues.
      const limite = setTimeout(() => lignes.close(), 1000);
      limite.unref();
      child.stdout.once('end', () => clearTimeout(limite));
      resolve();
    });
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', texte => { diagnostic = (diagnostic + texte).slice(-2000); });
  function stopper() {
    if (!termine && !arret) { arret = true; tuerArbre(child, signal); }
    lignes.close();
  }
  child.stdin.on('error', e => { panne = e; stopper(); });
  signal?.addEventListener('abort', stopper, { once: true });
  const envoyer = message => child.stdin.write(JSON.stringify(message) + '\n');
  async function lire() {
    for (;;) {
      signal?.throwIfAborted();
      const ligne = await iter.next();
      if (ligne.done) throw panne || signal?.reason || new Error('Codex app-server interrompu avant confirmation. ' + diagnostic);
      const message = JSON.parse(ligne.value);
      if (message.id !== undefined && message.method) {
        // Aucune demande serveur ne vaut accord utilisateur, y compris sur un fil repris.
        envoyer({ id: message.id, error: { code: -32601, message: 'Demande interactive non prise en charge par ce transport' } });
        continue;
      }
      return message;
    }
  }
  const enAttente = [];
  async function requete(method, params) {
    const id = ++numero;
    const delai = setTimeout(() => { panne = new Error('Codex app-server : délai dépassé pour ' + method); stopper(); }, 60000);
    try {
      envoyer({ id, method, params });
      for (;;) {
        const message = await lire();
        if (message.id === id) {
          if (message.error) throw new Error(method + ' : ' + message.error.message);
          return message.result;
        }
        if (message.method) enAttente.push(message);
      }
    } finally { clearTimeout(delai); }
  }
  try {
    if (child.pid) noterPid?.(child.pid);
    await requete('initialize', { clientInfo: { name: 'jacquard', version: '1' }, capabilities: {} });
    envoyer({ method: 'initialized', params: {} });
    const compte = await requete('account/read', { refreshToken: false });
    if (compte?.account?.type !== 'chatgpt') throw new Error('Une connexion Codex par abonnement ChatGPT est requise.');
    const options = { cwd, model, modelProvider: 'openai', sandbox, approvalPolicy: 'never', ...(instructions ? { developerInstructions: instructions } : {}) };
    const fil = sessionId ? await requete('thread/resume', { ...options, threadId: sessionId }) : await requete('thread/start', options);
    const threadId = fil?.thread?.id;
    if (!threadId || (sessionId && sessionId !== threadId)) throw new Error('Identifiant de session Codex inattendu');
    yield { type: 'session', id: threadId };
    for (const nom of serveurs) {
      const liste = await requete('mcpServerStatus/list', { threadId, serverName: nom });
      const service = liste?.data?.find(s => s.name === nom);
      if (service?.toolsError || !Object.keys(service?.tools || {}).length) throw new Error('Aucun outil annoncé par le serveur MCP ' + nom);
    }
    const tour = await requete('turn/start', { threadId, input, ...(effort ? { effort } : {}) });
    const turnId = tour?.turn?.id;
    if (!turnId) throw new Error('Identifiant de tour Codex absent');
    const annonces = new Set();
    let consommation = {}, modele = fil.model;
    for (;;) {
      const { method, params: p } = enAttente.length ? enAttente.shift() : await lire();
      if (method === 'account/rateLimits/updated' && p?.rateLimits) {
        yield { type: 'quota', data: { rateLimits: p.rateLimits } };
        continue;
      }
      if (p?.threadId !== threadId || (p.turnId && p.turnId !== turnId)) continue;
      if (method === 'thread/tokenUsage/updated') {
        const total = p.tokenUsage.total;
        consommation = { input_tokens: total.inputTokens, cache_tokens: total.cachedInputTokens,
          neufs: total.inputTokens - total.cachedInputTokens, output_tokens: total.outputTokens,
          entree_cumulee: true, dernier_appel_entree: p.tokenUsage.last?.inputTokens ?? null };
      } else if (method === 'model/rerouted') {
        modele = p.toModel || modele;
      } else if (method === 'item/started' || method === 'item/completed') {
        const item = p.item;
        const appel = outil(item);
        if (appel && !annonces.has(item.id)) {
          annonces.add(item.id);
          yield { type: 'tool', id: item.id, ...appel };
        }
        if (method !== 'item/completed') continue;
        if (appel) yield { type: 'tool_result', id: item.id, ...resultat(item) };
        else if (item.type === 'agentMessage') yield { type: 'text', text: item.text + '\n' };
        else if (item.type === 'reasoning' && item.summary?.length) yield { type: 'thinking', text: item.summary.join('\n') };
      } else if (method === 'turn/completed' && p.turn?.id === turnId) {
        if (p.turn.status !== 'completed') throw new Error(p.turn.error?.message || 'Tour Codex ' + p.turn.status);
        finDuTour = { type: 'done', usage: { ...consommation, modele_demande: model, modele_exact: modele || model,
          ...(effort ? { effort_demande: effort } : {}), preuve_modele: { source: modele ? 'codex app-server' : 'demandé', verifie: Boolean(modele) } } };
        break;
      }
    }
  } finally {
    signal?.removeEventListener('abort', stopper);
    stopper();
    await sortie;
  }
  signal?.throwIfAborted();
  yield finDuTour;
}
