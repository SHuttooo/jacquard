import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export function stockagePauses(fichier, maintenant = Date.now) {
  function lire() {
    let pauses;
    try { pauses = JSON.parse(readFileSync(fichier, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
    return Object.fromEntries(Object.entries(pauses).filter(([, p]) => p.jusqua === null || Date.parse(p.jusqua) > maintenant()));
  }
  function regler(id, { actif, jusqua = null }) {
    if (typeof actif !== 'boolean') throw new TypeError('Choisis si le fournisseur est actif.');
    if (!actif && jusqua !== null && (typeof jusqua !== 'string' || !(Date.parse(jusqua) > maintenant()))) {
      throw new TypeError('La fin de la pause doit être une date future.');
    }
    const pauses = lire();
    if (actif) delete pauses[id];
    else pauses[id] = { jusqua: jusqua === null ? null : new Date(jusqua).toISOString() };
    mkdirSync(dirname(fichier), { recursive: true });
    writeFileSync(fichier + '.tmp', JSON.stringify(pauses, null, 2));
    renameSync(fichier + '.tmp', fichier);
    return pauses[id] || null;
  }
  return { lire, regler };
}

const ORDRE = ['codex-cli', 'agy-cli', 'claude-cli', 'mistral-vibe', 'openai-local'];
const CODEX = { fort: 'gpt-6.2-astra', courant: 'gpt-6.2-sol', leger: 'gpt-6-luna' };

export function equivalentsPause({ id, model }, { byId, configures }, { local = false } = {}) {
  const niveau = /opus|astra|pro|large/i.test(model) ? 'fort' : /haiku|luna|flash|lite|small/i.test(model) ? 'leger' : 'courant';
  return ORDRE.flatMap(type => Object.values(byId).filter(p => p.type === type && p.id !== id
    && (!!p.local === (local || !!configures?.[id]?.local)))
    .map(p => ({
      id: p.id,
      model: type === 'codex-cli' ? CODEX[niveau] : type === 'claude-cli' ? { fort: 'opus', courant: 'sonnet', leger: 'haiku' }[niveau] : '',
    })));
}

// Une chaîne déjà préparée peut rester en mémoire pendant une sonde ou un premier essai.
// Le contrôle s'applique au lancement de chaque appel et laisse les flux déjà ouverts se terminer.
export function protegerAppel(provider, lirePauses) {
  const chat = provider.chat;
  if (typeof chat !== 'function') return provider;
  provider.chat = async function* (args) {
    if (lirePauses()[provider.id]) throw new Error(`${provider.nom} est temporairement désactivé.`);
    yield* chat.call(provider, args);
  };
  return provider;
}
