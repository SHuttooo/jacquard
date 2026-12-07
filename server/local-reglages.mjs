// Réglages des modèles locaux à petite fenêtre (lot 3, 29/11 : essais de Qwen3.8-27B dans LM Studio, 32 k de contexte).
// Fonctions pures, testées par scripts/test-local-qwen.mjs ; la boucle d'outils est dans providers/openai-local.mjs.
//
// Ce que les essais du 29/11 ont montré (rapport du lot 3) :
// - LM Studio rend la fenêtre réellement chargée (/api/v0/models : loaded_context_length) : c'est elle qui compte, pas la
//   table de secours (128 k) ni les plafonds de regles.yaml (140 k) ; avec 32 k, l'élagage (40 k protégés, 20 k de gain
//   minimal) ne se déclenchait jamais et la compaction arrivait après le débordement.
// - La lecture du prompt est LENTE sur une carte graphique de 24 Go (60 à 200 tokens/s selon la longueur) alors que l'écriture va vite
//   (≈ 45 tokens/s avec MTP) : chaque token de consignes coûte, d'où un socle court et des sorties d'outils bornées.
// - Réflexion : LM Studio applique « xhigh » par défaut à Qwen3.8 ; « low » suffit pour les tâches d'outils et va bien
//   plus vite ; « off » (none) dégrade les réponses. On ne relance jamais par « continue » une réflexion coupée.

export const CAR_PAR_TOKEN = 3.5;

/** Niveaux de réflexion de LM Studio (capabilities.reasoning.allowed_options), du plus fort au plus faible. */
const ECHELLE = ['xhigh', 'high', 'on', 'medium', 'low', 'off'];
/** Niveau juste en dessous (pour relancer une réflexion coupée), ou null s'il n'y a plus rien à baisser. */
export function reflexionPlusBasse(effort) {
  if (effort == null || effort === '') return 'medium'; // défaut du serveur (xhigh pour Qwen3.8) → medium
  const e = String(effort).toLowerCase();
  if (e === 'off' || e === 'none') return null;
  if (e === 'low') return 'off';
  if (e === 'medium') return 'low';
  return ECHELLE.includes(e) ? 'medium' : 'low';
}

/**
 * Bornes de la boucle d'outils d'un modèle local, d'après la fenêtre RÉELLE (tokens) ; null = inconnue (anciens réglages).
 * - protegerTokens / gainMinTokens : élagage des vieilles sorties d'outils (25 % de la fenêtre protégés, gain ≥ 5 %) ;
 * - maxSortieCar : une sortie d'outil ne dépasse pas ≈ 12 % de la fenêtre (20 000 caractères au plus, comme avant) ;
 * - limiteTokens : au-delà (85 % de la fenêtre), plus d'outil : le modèle conclut par un bilan (passation dans le tour).
 */
export function reglagesFenetre(fenetre) {
  const F = Number(fenetre) > 0 ? Number(fenetre) : null;
  if (!F) return { fenetre: null, protegerTokens: 40000, gainMinTokens: 20000, maxSortieCar: 20000, limiteTokens: null };
  return {
    fenetre: F,
    protegerTokens: Math.round(F * 0.25),
    gainMinTokens: Math.max(500, Math.round(F * 0.05)),
    maxSortieCar: Math.min(20000, Math.max(2000, Math.round(F * 0.12 * CAR_PAR_TOKEN))),
    limiteTokens: Math.round(F * 0.85),
  };
}

/** Estimation grossière des tokens d'une liste de messages (texte + appels d'outils). */
export function estimerTokens(msgs) {
  let n = 0;
  for (const m of msgs || []) {
    // #84 : image jointe (image_url en base64) comptée ≈ 1 000 tokens, pas la longueur de son base64.
    if (Array.isArray(m.content)) { for (const p of m.content) n += p?.type === 'image_url' ? 1000 * CAR_PAR_TOKEN : String(p?.text ?? JSON.stringify(p || '')).length; }
    else n += String(typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '')).length;
    for (const tc of m.tool_calls || []) n += String(tc.function?.arguments || '').length + 30;
  }
  return Math.ceil(n / CAR_PAR_TOKEN);
}

/** Sortie d'outil trop longue pour la fenêtre : début et fin gardés, milieu remplacé par un renvoi. */
export function bornerSortie(texte, maxCar) {
  const t = String(texte ?? '');
  if (!maxCar || t.length <= maxCar) return t;
  const tete = Math.round(maxCar * 0.7), queue = maxCar - tete;
  return `${t.slice(0, tete)}\n[… ${t.length - maxCar} caractères coupés pour tenir dans la fenêtre du modèle local ; relis une partie précise si besoin …]\n${t.slice(-queue)}`;
}

// ---------- « Tool shim » : appel d'outil écrit en TEXTE quand le format natif échoue (idée de Goose) ----------
// Qwen écrit parfois l'appel dans le texte au lieu de tool_calls (gabarit de chat mal appliqué, réflexion coupée) :
//   <tool_call>{"name": "lire_fichier", "arguments": {"chemin": "a.md"}}</tool_call>          (format Hermes / Qwen3)
//   <tool_call><function=lire_fichier><parameter=chemin>a.md</parameter></function></tool_call>  (format Qwen3-Coder)
// On ne reconnaît que des outils CONNUS ; le texte autour est rendu tel quel.
const RE_HERMES = /<tool_call>\s*(\{[\s\S]*?\})\s*<\/tool_call>/g;
const RE_XML = /(?:<tool_call>\s*)?<function=([\w.-]+)>([\s\S]*?)<\/function>(?:\s*<\/tool_call>)?/g;
const RE_PARAM = /<parameter=([\w.-]+)>\s*([\s\S]*?)\s*<\/parameter>/g;

export function appelsDepuisTexte(texte, nomsConnus = null) {
  const t = String(texte || '');
  if (!/<tool_call>|<function=/.test(t)) return { appels: [], reste: t };
  const connu = n => !nomsConnus || nomsConnus.has(n);
  const appels = []; let reste = t, k = 0;
  const id = () => `shim_${Date.now().toString(36)}_${k++}`;
  reste = reste.replace(RE_HERMES, (tout, json) => {
    let o; try { o = JSON.parse(json); } catch { return tout; }
    const name = o?.name || o?.function?.name;
    if (!name || !connu(name)) return tout;
    let args = o.arguments ?? o.parameters ?? o.function?.arguments ?? {};
    if (typeof args !== 'string') args = JSON.stringify(args);
    appels.push({ id: id(), type: 'function', function: { name, arguments: args } });
    return '';
  });
  reste = reste.replace(RE_XML, (tout, name, corps) => {
    if (!connu(name)) return tout;
    const args = {};
    for (const [, k2, v] of corps.matchAll(RE_PARAM)) { let val = v; try { val = JSON.parse(v); } catch {} args[k2] = val; }
    appels.push({ id: id(), type: 'function', function: { name, arguments: JSON.stringify(args) } });
    return '';
  });
  return { appels, reste: reste.trim() };
}

/** Arguments d'un appel natif : objet, ou { erreur } si le JSON est invalide (le modèle reçoit l'erreur et réessaie). */
export function lireArguments(brut) {
  if (brut == null || brut === '') return { args: {} };
  if (typeof brut === 'object') return { args: brut };
  try { const a = JSON.parse(brut); return a && typeof a === 'object' && !Array.isArray(a) ? { args: a } : { erreur: 'les arguments doivent être un objet JSON' }; }
  catch (e) { return { erreur: `arguments JSON invalides (${e.message.slice(0, 80)})` }; }
}

// ---------- Appel en flux (lot 3) ----------
// Essai du 29/11 : un appel NON streamé qui dépasse 5 min (lecture d'un long prompt à 70 tokens/s + réflexion) finit en
// « fetch failed » (délai d'en-têtes de fetch de Node, 300 s) : le tour était perdu. En flux, les en-têtes arrivent tout
// de suite. On recompose la même réponse qu'un appel non streamé : { choices: [{ message, finish_reason }], usage }.
export async function completionEnFlux(url, corps, { signal, surReflexion = null } = {}) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, signal,
    body: JSON.stringify({ ...corps, stream: true, stream_options: { include_usage: true } }) });
  if (!r.ok || !r.body) throw new Error(`HTTP ${r.status} : ${await r.text().catch(() => '')}`);
  // Serveur qui ignore « stream » (réponse JSON entière) : rendue telle quelle.
  if (!/event-stream/i.test(r.headers.get('content-type') || '')) {
    const txt = await r.text();
    if (!txt.trimStart().startsWith('data:')) { try { return JSON.parse(txt); } catch { throw new Error(`réponse illisible du serveur local : ${txt.slice(0, 200)}`); } }
    return lireFlux([txt], surReflexion);
  }
  return lireFlux(r.body, surReflexion);
}

async function lireFlux(source, surReflexion) {
  const dec = new TextDecoder();
  let buf = '', content = '', reasoning = '', finish = null, usage = null, model = null; // model : celui que le serveur dit avoir utilisé (trace, 02/12)
  const appels = [];
  for await (const chunk of source) {
    buf += typeof chunk === "string" ? chunk : dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const ligne = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!ligne.startsWith('data:')) continue;
      const data = ligne.slice(5).trim();
      if (data === '[DONE]') continue;
      let j; try { j = JSON.parse(data); } catch { continue; }
      if (j.usage) usage = j.usage;
      if (j.model) model = String(j.model);
      const c = j.choices?.[0]; if (!c) continue;
      if (c.finish_reason) finish = c.finish_reason;
      const d = c.delta || {};
      if (d.content) content += d.content;
      const th = d.reasoning_content ?? d.reasoning;
      if (th) { reasoning += th; surReflexion?.(th); }
      for (const tc of d.tool_calls || []) {
        const k = tc.index ?? appels.length;
        const a = appels[k] ||= { id: '', type: 'function', function: { name: '', arguments: '' } };
        if (tc.id) a.id = tc.id;
        if (tc.function?.name) a.function.name += tc.function.name;
        if (tc.function?.arguments) a.function.arguments += tc.function.arguments;
      }
    }
  }
  const tool_calls = appels.filter(Boolean).map((a, k) => ({ ...a, id: a.id || `appel_${k}` }));
  return { choices: [{ message: { role: 'assistant', content, ...(reasoning ? { reasoning_content: reasoning } : {}), ...(tool_calls.length ? { tool_calls } : {}) }, finish_reason: finish }], usage, ...(model ? { model } : {}) };
}
