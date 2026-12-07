// Validation des arguments d'un outil MCP AVANT de l'exécuter (audit du 29/11) : jusqu'ici aucun `required` n'était
// vérifié, si bien que `lister_fichiers` sans motif répondait « (aucun fichier) », `chercher` sans motif rendait tout,
// et `chercher_archive` appelé avec `query` au lieu de `question` rendait une liste vide sans rien dire. L'agent croyait
// alors à un vrai résultat. Désormais : erreur claire, que l'agent peut corriger tout de suite.
// Modèles : qwen-code (tools.ts, validateToolParams avant execute) et opencode (tool/runtime.ts, schéma vérifié).
// Volontairement petit : requis non vides, types de base (avec les conversions évidentes « 3 » → 3, « true » → true),
// valeurs d'une liste (enum), propriétés inconnues refusées. Pas de dépendance (les serveurs MCP démarrent vite).

const NOMS_TYPES = { string: 'texte', number: 'nombre', integer: 'entier', boolean: 'oui/non', array: 'liste', object: 'objet' };
const vide = v => v === undefined || v === null || (typeof v === 'string' && !v.trim());

function typeDe(v) {
  if (Array.isArray(v)) return 'array';
  if (v === null) return 'null';
  return typeof v;
}

const OUI_NON = { oui: true, non: false, yes: true, no: false, vrai: true, faux: false, '1': true, '0': false, true: true, false: false };
// Conversion douce d'une valeur vers le type attendu ; rend { ok, valeur }.
function convertir(v, type) {
  if (!type) return { ok: true, valeur: v };
  const types = Array.isArray(type) ? type : [type];
  for (const t of types) {
    if (t === 'string' && typeof v === 'string') return { ok: true, valeur: v };
    if (t === 'string' && (typeof v === 'number' || typeof v === 'boolean')) return { ok: true, valeur: String(v) };
    if ((t === 'number' || t === 'integer') && typeof v === 'number' && Number.isFinite(v)) return t === 'integer' && !Number.isInteger(v) ? { ok: false } : { ok: true, valeur: v };
    if ((t === 'number' || t === 'integer') && typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) { const n = Number(v); if (t === 'integer' && !Number.isInteger(n)) continue; return { ok: true, valeur: n }; }
    if (t === 'boolean' && typeof v === 'boolean') return { ok: true, valeur: v };
    if (t === 'boolean' && (v === 'true' || v === 'false')) return { ok: true, valeur: v === 'true' };
    // 06/12 (fiche 8e1886964c3b) : « oui » / « non » (le message d'erreur lui-même dit « oui/non »), yes/no, vrai/faux, 1/0.
    if (t === 'boolean' && typeof v === 'string' && OUI_NON[v.trim().toLowerCase()] !== undefined) return { ok: true, valeur: OUI_NON[v.trim().toLowerCase()] };
    if (t === 'boolean' && (v === 1 || v === 0)) return { ok: true, valeur: v === 1 };
    if (t === 'array' && Array.isArray(v)) return { ok: true, valeur: v };
    if (t === 'array' && typeof v === 'string' && v.trim().startsWith('[')) { try { const a = JSON.parse(v); if (Array.isArray(a)) return { ok: true, valeur: a }; } catch {} }
    if (t === 'object' && v && typeof v === 'object' && !Array.isArray(v)) return { ok: true, valeur: v };
    if (t === 'object' && typeof v === 'string' && v.trim().startsWith('{')) { try { const o = JSON.parse(v); if (o && typeof o === 'object' && !Array.isArray(o)) return { ok: true, valeur: o }; } catch {} }
  }
  return { ok: false };
}

/** Liste lisible des paramètres attendus : « motif* (texte), dossier (texte) » (* = obligatoire). */
export function decrireAttendus(schema = {}) {
  const props = schema.properties || {}, req = new Set(schema.required || []);
  const noms = Object.keys(props);
  if (!noms.length) return 'aucun paramètre';
  return noms.map(n => `${n}${req.has(n) ? '*' : ''}${props[n]?.type ? ` (${[].concat(props[n].type).map(t => NOMS_TYPES[t] || t).join(' ou ')})` : ''}`).join(', ') + (req.size ? ' — * = obligatoire' : '');
}

// Noms de paramètres souvent devinés par les modèles (02/12, audit du fil « imprimante », Gemini) : remplacés par le bon
// nom avant la validation, sans rien accepter de nouveau. null = paramètre sans effet, accepté et ignoré (ecrire_fichier
// remplace toujours le fichier : « ecraser » ne change rien). Un vrai paramètre inconnu reste refusé.
// (chercher_outil a ses alias dans son propre schéma : server/mcp-socle.mjs.)
export const ALIAS_PARAMETRES = {
  ecrire_fichier: { ecraser: null, overwrite: null, content: 'contenu', path: 'chemin', file_path: 'chemin' },
  // 03/12 (fiche 1211a36aea81) : « requete » au lieu de « question ».
  chercher_archive: { requete: 'question', query: 'question', recherche: 'question' },
  // 05/12 (fiche 101d286e9854) : « limite » et « lignes » (devinés d'après voir_attente / lire_fichier) → « par_page ».
  lire_fil: { limite: 'par_page', limit: 'par_page', lignes: 'par_page' },
  // 06/12 (fiche 7fac9e9654de) : « mot » (et voisins) au lieu de « requete ».
  chercher_conversations: { mot: 'requete', mots: 'requete', query: 'requete', recherche: 'requete', question: 'requete', q: 'requete', texte: 'requete' },
  signaler_bug_harnais: { description: 'erreur', message: 'erreur', probleme: 'erreur', tool: 'outil', nom: 'outil' },
  // 06/12 (fiche 143c6e96223b, 525 échecs les 01-02/12) : noter_amelioration appelé avec « description » (et voisins) au
  // lieu de « constat » : les remontées des agents vers Évolution étaient perdues.
  noter_amelioration: { description: 'constat', detail: 'constat', details: 'constat', observation: 'constat', probleme: 'constat', message: 'constat',
    title: 'titre', suggestion: 'proposition', solution: 'proposition', correctif: 'proposition', severite: 'gravite', severity: 'gravite',
    priorite: 'gravite', tool: 'outil', id: 'fiche', status: 'statut', reason: 'raison' },
};
// Champs de texte où un alias ne remplace pas la valeur déjà donnée mais s'y ajoute (rien de ce qu'a écrit l'agent ne se perd).
const ALIAS_AJOUTES = { noter_amelioration: new Set(['constat', 'proposition']) };
// Valeurs d'une liste (enum) souvent devinées (06/12, fiche 2a41a9996538, 520 échecs : gravite « moyenne », « haute »…) :
// ramenées à la valeur admise, sans accent ni casse. Une valeur sans correspondance reste refusée (message de l'enum).
export const ALIAS_VALEURS = {
  // 06/12 (fiche 9920ab970e02) : « classeur » (le fichier source était un .classeur.yaml) et formats nommés par le
  // logiciel ou avec leur point. classeur.json (format interne) reste à demander par son nom exact.
  convertir_document: {
    vers: {
      xlsx: ['xlsx', '.xlsx', 'classeur', 'tableur', 'excel', 'tableau'], ods: ['.ods'], csv: ['.csv'], pdf: ['.pdf'],
      docx: ['.docx', 'word'], odt: ['.odt'], md: ['.md', 'markdown'], pptx: ['.pptx', 'powerpoint', 'presentation'], odp: ['.odp'],
      png: ['.png', 'image', 'capture', 'captures'], mp3: ['.mp3', 'audio'], mp4: ['.mp4', 'video'], wav: ['.wav'], m4a: ['.m4a'],
    },
  },
  noter_amelioration: {
    gravite: {
      bloquant: ['bloquant', 'bloquante', 'bloque', 'critique', 'critical', 'blocker', 'blocking', 'urgent', 'urgente', 'grave', 'severe', 'p0'],
      genant: ['genant', 'genante', 'gene', 'important', 'importante', 'haute', 'haut', 'eleve', 'elevee', 'high', 'majeur', 'majeure', 'major',
        'moyenne', 'moyen', 'medium', 'moderee', 'modere', 'normal', 'normale', 'p1', 'p2'],
      idee: ['idee', 'idea', 'basse', 'bas', 'faible', 'low', 'mineur', 'mineure', 'minor', 'suggestion', 'amelioration', 'confort', 'cosmetique', 'p3'],
    },
  },
};
const sansAccent = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
/** Arguments avec les alias connus de cet outil remis sous leur vrai nom (le vrai nom gagne s'il est déjà donné). */
export function appliquerAlias(outil, args) {
  const nom = String(outil || '').replace(/^mcp__[^_]+__/, '');
  const table = ALIAS_PARAMETRES[nom], valeurs = ALIAS_VALEURS[nom];
  if ((!table && !valeurs) || !args || typeof args !== 'object' || Array.isArray(args)) return args;
  const out = { ...args };
  for (const [alias, vrai] of Object.entries(table || {})) {
    if (!(alias in out)) continue;
    const v = out[alias]; delete out[alias];
    if (!vrai) continue;
    if (out[vrai] === undefined || out[vrai] === null || out[vrai] === '') out[vrai] = v;
    else if (ALIAS_AJOUTES[nom]?.has(vrai) && typeof out[vrai] === 'string' && typeof v === 'string' && v.trim() && !out[vrai].includes(v.trim())) out[vrai] = `${out[vrai]} — ${v.trim()}`;
  }
  for (const [champ, carte] of Object.entries(valeurs || {})) {
    if (typeof out[champ] !== 'string') continue;
    const k = sansAccent(out[champ]);
    for (const [vraie, mots] of Object.entries(carte)) if (mots.includes(k)) { out[champ] = vraie; break; }
  }
  return out;
}

/**
 * Vérifie args contre le schéma d'entrée (sous-ensemble de JSON Schema) d'un outil.
 * Rend { ok: true, args } (valeurs converties) ou { ok: false, erreur } avec un message lisible par l'agent.
 * options.inconnues = 'erreur' (défaut) | 'ignorer'.
 */
export function validerArguments(schema, args, { outil = '', inconnues = 'erreur' } = {}) {
  const s = schema || {}, props = s.properties || {};
  if (args === undefined || args === null) args = {};
  args = appliquerAlias(outil, args);
  if (typeof args !== 'object' || Array.isArray(args)) return { ok: false, erreur: `${outil ? `${outil} : ` : ''}arguments invalides (un objet est attendu) ; attendus : ${decrireAttendus(s)}` };
  const recu = Object.keys(args);
  const recuTxt = recu.length ? recu.join(', ') : 'aucun paramètre';
  const pref = outil ? `${outil} : ` : '';
  const problemes = [];
  const manquants = (s.required || []).filter(n => vide(args[n]));
  if (manquants.length) problemes.push(`paramètre${manquants.length > 1 ? 's' : ''} manquant${manquants.length > 1 ? 's' : ''} : ${manquants.join(', ')}`);
  const inconnus = inconnues === 'erreur' && s.additionalProperties !== true ? recu.filter(n => !(n in props)) : [];
  if (inconnus.length) {
    // Indice : un paramètre inconnu qui ressemble à un manquant (query → question) est sans doute une faute de nom.
    problemes.push(`paramètre${inconnus.length > 1 ? 's' : ''} inconnu${inconnus.length > 1 ? 's' : ''} : ${inconnus.join(', ')}${manquants.length ? ` (voulais-tu dire ${manquants.join(' ou ')} ?)` : ''}`);
  }
  const sortie = { ...args };
  for (const [n, def] of Object.entries(props)) {
    const v = args[n];
    if (v === undefined || v === null) { if (v === null) delete sortie[n]; continue; }
    const c = convertir(v, def?.type);
    if (!c.ok) { problemes.push(`« ${n} » doit être ${[].concat(def.type).map(t => `un(e) ${NOMS_TYPES[t] || t}`).join(' ou ')} (reçu : ${typeDe(v)})`); continue; }
    if (Array.isArray(def?.enum) && !def.enum.includes(c.valeur)) { problemes.push(`« ${n} » doit valoir ${def.enum.map(x => JSON.stringify(x)).join(', ')} (reçu : ${JSON.stringify(c.valeur).slice(0, 60)})`); continue; }
    sortie[n] = c.valeur;
  }
  if (problemes.length) return { ok: false, erreur: `${pref}${problemes.join(' ; ')} ; attendus : ${decrireAttendus(s)} ; reçu : ${recuTxt}` };
  for (const n of inconnus) delete sortie[n];
  return { ok: true, args: sortie };
}
