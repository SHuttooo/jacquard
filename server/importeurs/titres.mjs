// Titres des conversations : vrais titres d'abord (donnés par l'application), sinon titre généré par un modèle LOCAL
// (LM Studio ou Ollama, API compatible OpenAI, jamais d'API payante), sinon heuristique sur les premiers messages.
// Le titre corrigé va dans l'index (champ titre) ; le titre d'origine reste dans titre_source ; les noms de fichiers
// ne changent jamais.
import { masquer } from './secrets.mjs';

// Plus le rang est haut, plus le titre est sûr. Un titre n'en remplace un autre que s'il est d'un rang au moins égal.
export const RANG_TITRE = {
  defaut: 0,         // « Session », « Conversation Antigravity »…
  'premier-message': 1, // début du premier message, coupé
  heuristique: 2,    // premier message nettoyé (salutations, chemins, URL retirés)
  relais: 3,         // première ligne de la consigne d'une session lancée depuis un fil de projet
  'modele-local': 4, // généré par LM Studio / Ollama
  'ai-title': 5,     // titre généré par Claude Code lui-même (ligne ai-title)
  application: 6,    // titre de l'application : Codex (session_index), Antigravity (résumés), fil Jacquard
  bureau: 7,         // application de bureau Claude (local_*.json)
  session: 8,        // titre donné à la main dans Claude Code (/rename, ligne custom-title)
  manuel: 9,         // corrigé par l’utilisateur
};
export const rangTitre = o => RANG_TITRE[o] ?? 1;

// Titres qui ne disent rien (venant d'une application ou d'un ancien import).
export const TITRE_GENERIQUE = /^(session|sans titre|conversation antigravity|local session( \(from a project\))?|new (chat|conversation|session)|nouvelle conversation|untitled|sous-agent agent-[\w-]+|invites tapées.*|claude-test-pont|claude-audit-\w+)$/i;

const SALUTATIONS = /^(?:(?:salut|yo|hello|hey|coucou|bonjour|bonsoir|hi|ok(?:ay)?|alors|bon|donc|re|stp|svp|merci)\b[\s,.!:;-]*)+/i;

// Nettoie un texte pour en faire un titre court : sans salutation, sans chemin ni URL, première phrase, 70 caractères
// au plus coupés à un mot, première lettre en majuscule. Renvoie null si rien d'utile.
export function titreHeuristique(texte, max = 70) {
  let t = masquer(String(texte || '')).texte;
  t = t.replace(/&(#39|#x27|quot|lt|gt|amp|nbsp);/g, m => ({ '&#39;': "'", '&#x27;': "'", '&quot;': '"', '&lt;': '<', '&gt;': '>', '&amp;': '&', '&nbsp;': ' ' })[m]);
  // Blocs injectés (état du fil, rappels, contexte) : retirés en entier, pas seulement leurs balises.
  t = t.replace(/<(etat_actuel|system-reminder|environment_context|user_instructions|context|contexte|instructions|INSTRUCTIONS|permissions[\w-]*)\b[^>]*>[\s\S]*?<\/\1>/g, ' ');
  t = t.replace(/```[\s\S]*?```/g, ' ').replace(/<[^>]{1,200}>/g, ' ')
    .replace(/\[SECRET:[^\]]+\]/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/@?"?(?:[a-z]:)?[\\/](?:[^\s"\\/]+[\\/])+[^\s"]*"?/gi, ' ')
    .replace(/\s+/g, ' ').trim();
  t = t.replace(/^(\[[\w:./-]{1,40}\]\s*)+/, '').replace(/^\(((?:Jacquard|Jacquard) a redémarré[^)]*)\)\s*/i, '').trim();
  t = t.replace(SALUTATIONS, '').trim();
  t = t.replace(/^(?:je (?:voudrais|veux|souhaite|aimerais)|j'aimerais|peux[- ]tu|peut[- ]tu|tu peux|est-ce que tu peux|can you|please|i want to|i'd like to)\s+(?!que\b|qu')/i, '').trim();
  const phrase = (t.match(/^.{12,}?[.!?](?=\s|$)/) || [t])[0].replace(/[.!?]+$/, '').trim();
  let s = phrase.length >= 8 ? phrase : t;
  if (s.length > max) { s = s.slice(0, max); s = s.slice(0, Math.max(s.lastIndexOf(' '), 30)).replace(/[\s,;:–—-]+$/, ''); }
  s = s.replace(/^[\s,;:–—-]+/, '');
  if (s.length < 4 || /^\/\w+$/.test(s)) return null;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Choisit le meilleur titre parmi des candidats { titre, origine }.
export function meilleurTitre(...candidats) {
  let best = null;
  for (const c of candidats.flat()) {
    if (!c?.titre) continue;
    const t = String(c.titre).replace(/\s+/g, ' ').trim();
    if (!t || TITRE_GENERIQUE.test(t)) continue;
    if (!best || rangTitre(c.origine) > rangTitre(best.origine)) best = { titre: t, origine: c.origine };
  }
  return best;
}

// ---------- Génération par un modèle local ----------
// fournisseurs : [{ id: 'lmstudio', url: 'http://localhost:1234/v1', modele: '…' }, { id: 'ollama', url: 'http://localhost:11434/v1', modele: '…' }]
// Chacun est essayé dans l'ordre ; le premier qui répond est gardé pour la suite du passage.
export const FOURNISSEURS_TITRES = [
  { id: 'lmstudio', url: 'http://localhost:1234/v1', modele: null },
  { id: 'ollama', url: 'http://localhost:11434/v1', modele: 'qwen3.6:27b' },
];
const CONSIGNE = "Tu donnes un titre court (3 à 8 mots, en français, sans guillemets ni point final) qui dit de quoi parle la conversation, d'après les messages ci-dessous. Réponds seulement par le titre.";

async function modeleDisponible(f, timeoutMs) {
  const r = await fetch(`${f.url}/models`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  const ids = (j.data || j.models || []).map(m => m.id || m.name).filter(Boolean);
  if (f.modele && ids.length && !ids.includes(f.modele)) throw new Error(`modèle ${f.modele} absent`);
  const choisi = f.modele || ids.find(i => !/embed/i.test(i));
  if (!choisi) throw new Error('aucun modèle de texte chargé');
  return choisi;
}

// Le modèle est-il DÉJÀ en mémoire ? (sinon, l'appeler le chargerait : RAM et GPU pris, mauvais pendant un jeu)
// Ollama : /api/ps ; LM Studio : /api/v0/models (state « loaded »). Renvoie le nom du modèle chargé, sinon lève.
async function modeleCharge(f, timeoutMs) {
  const base = f.url.replace(/\/v1\/?$/, '');
  if (f.id === 'ollama') {
    const j = await (await fetch(`${base}/api/ps`, { signal: AbortSignal.timeout(timeoutMs) })).json();
    const noms = (j.models || []).map(m => m.name || m.model);
    const choisi = f.modele ? noms.find(n => n === f.modele) : noms.find(n => !/embed/i.test(n));
    if (!choisi) throw new Error('aucun modèle chargé, pas de chargement depuis la tâche');
    return choisi;
  }
  if (f.id === 'lmstudio') {
    const j = await (await fetch(`${base}/api/v0/models`, { signal: AbortSignal.timeout(timeoutMs) })).json();
    const charges = (j.data || []).filter(m => m.state === 'loaded' && m.type !== 'embeddings').map(m => m.id);
    const choisi = f.modele ? charges.find(n => n === f.modele) : charges[0];
    if (!choisi) throw new Error('aucun modèle chargé, pas de chargement depuis la tâche');
    return choisi;
  }
  throw new Error('fournisseur inconnu, ignoré en mode « déjà chargé »');
}

// Renvoie un générateur async (extrait) => titre | null, ou null si aucun fournisseur ne répond.
// siCharge : n'utiliser qu'un modèle déjà chargé en mémoire (jamais de chargement provoqué par l'appel).
export async function generateurTitres(fournisseurs = FOURNISSEURS_TITRES, { timeoutMs = 120e3, journal = () => {}, siCharge = false } = {}) {
  for (const f of fournisseurs) {
    let modele;
    try { modele = siCharge ? await modeleCharge(f, 3000) : await modeleDisponible(f, 3000); } catch (e) { journal(`titres : ${f.id} indisponible (${e.message})`); continue; }
    journal(`titres : ${f.id} (${modele})`);
    const gen = async extrait => {
      const r = await fetch(`${f.url}/chat/completions`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({ model: modele, temperature: 0.2, max_tokens: 40, reasoning_effort: 'none', messages: [{ role: 'system', content: CONSIGNE }, { role: 'user', content: extrait }] }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      let t = String(j.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').split('\n').map(s => s.trim()).filter(Boolean)[0] || '';
      t = t.replace(/^(titre\s*:\s*)/i, '').replace(/^["«“'*\s]+|["»”'*.\s]+$/g, '').trim();
      return t.length >= 4 && t.length <= 90 ? t : null;
    };
    gen.fournisseur = `${f.id}:${modele}`;
    return gen;
  }
  return null;
}

// Extrait court (masqué) d'une conversation pour le modèle : dossier, puis les premiers messages utiles.
export function extraitPourTitre(entete, messages, { max = 1500 } = {}) {
  const L = [];
  if (entete.projet) L.push(`Dossier : ${entete.projet}`);
  const utiles = messages.filter(m => (m.role === 'user' || m.role === 'assistant') && m.texte && m.role !== 'tool');
  const deUtilisateur = utiles.filter(m => m.auteur === 'proprio');
  const choisis = (deUtilisateur.length ? deUtilisateur : utiles.filter(m => m.role === 'user')).slice(0, 5);
  if (!choisis.length && utiles.length) choisis.push(utiles[0]);
  L.push('Messages :');
  for (const m of choisis) L.push(`- ${masquer(String(m.texte)).texte.replace(/\s+/g, ' ').slice(0, 400)}`);
  const premiereReponse = utiles.find(m => m.role === 'assistant');
  if (premiereReponse) L.push(`Première réponse : ${masquer(String(premiereReponse.texte)).texte.replace(/\s+/g, ' ').slice(0, 300)}`);
  return L.join('\n').slice(0, max);
}
