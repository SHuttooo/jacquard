// Reprise après erreur d'outil (écart E2 avec Claude Code, 1/12, docs/ecarts : #12 « fiabilité des outils »).
// Claude Code renvoie l'erreur d'un outil au modèle avec assez de contexte pour qu'il change d'approche. Chez Jacquard,
// les erreurs du bac à sable Bash (bubblewrap) arrivent brutes : « Read-only file system », réseau coupé, programme
// absent… et l'agent réessaie la même commande, contourne ou demande une carte (essai TP4 du 26/11, Q38).
// Ici : une note courte, la cause probable et la prochaine étape, ajoutée à l'erreur. Utilisé par le crochet
// PostToolUse de Claude (server/apres-outil.mjs) et par l'outil « commande » de jacquard-fichiers (Gemini, Qwen).
// N'autorise rien : ce n'est qu'un texte pour l'agent ; le garde et le bac décident toujours.

const court = (l, n = 8) => { const a = [...new Set((l || []).filter(Boolean))]; return a.length ? a.slice(0, n).join(', ') + (a.length > n ? ` (+${a.length - n})` : '') : '(aucun)'; };

// Suites qui ne PEUVENT pas passer dans le bac d'un agent, par conception (scripts/tests-cibles.mjs, essai du 30/11) :
// le bac masque les chemins « _prive » et coupe le réseau. Jacquard les lance HORS du bac à la vérification du lot.
export const HORS_BAC = ['scripts/test-securite.mjs', 'scripts/test-actions-exterieures.mjs', 'scripts/test-banc-reel.mjs'];
const nomCourt = t => t.replace(/^scripts\//, '');
const RE_HORS_BAC = new RegExp(`(^|[\\s/])(${HORS_BAC.map(t => nomCourt(t).replace(/[.]/g, '\\.')).join('|')})(\\s|$|[;&|)])`);
// Fiche 2aedb8e6f4c7 (05/12) : l'agent lançait ces suites lui-même dans le bac, les voyait rougir et réessayait.
const NOTE_HORS_BAC = () => `${HORS_BAC.map(nomCourt).join(', ')} ne peuvent pas passer dans ton bac à sable (réseau coupé, chemins « _prive » masqués) : ce rouge ne dit rien de ton code. Jacquard les lance lui-même, hors du bac, à la vérification du lot. Ne les relance pas et ne cherche pas à contourner le bac : lance tes tests avec « node scripts/tests-cibles.mjs » (il les écarte) et dis dans ton bilan qu'ils restent à la vérification du lot.`;

const CAS = [
  { re: /Read-only file system|EROFS/i,
    note: c => `le bac à sable de Bash n'écrit pas dans ce dossier. Bash écrit seulement dans : ${court(c.ecriture)} (et TMPDIR). Ailleurs : outil Write ou Edit (le garde décide, carte si besoin), ou travaille dans un de ces dossiers. Ne relance pas la même commande.` },
  { re: /Could not resolve host|Temporary failure in name resolution|getaddrinfo (ENOTFOUND|EAI_AGAIN)|Network is unreachable|ECONNREFUSED.*:(80|443)\b|Connection refused|blocked by network|x-deny-reason|Failed to connect to [^\s]+ port (80|443)|403 Forbidden[\s\S]{0,80}(proxy|CONNECT)|CONNECT tunnel failed/i,
    note: c => `le réseau du bac à sable est limité${c.domaines?.length ? ` à : ${court(c.domaines, 10)}` : ' (aucun réseau pour cette commande)'}. Une page web : WebFetch ou WebSearch ; un paquet : registre npm ou PyPI seulement. Ne réessaie pas la même adresse.` },
  { re: /(^|\n|: )([\w.+-]+): (command )?not found\b|command not found/i,
    note: () => `programme absent du conteneur. Ne l'installe pas (installation = accord de l’utilisateur) : prends un équivalent présent (python3, node, git, rg, sed, awk…) ou dis dans ta réponse qu'il manque.` },
  { re: /No space left on device|ENOSPC/i,
    note: () => `disque plein. N'écris rien de gros, préviens l’utilisateur dans ta réponse.` },
  { re: /Operation not permitted|Permission denied|EACCES|EPERM/i,
    note: c => `droit refusé par le bac à sable ou le système (pas une panne). Bash écrit seulement dans : ${court(c.ecriture)}. Lecture d'un fichier refusé = règle : n'essaie pas un autre chemin pour le lire.` },
];

/** Note pour l'agent sur une sortie d'erreur ('' si rien de reconnu). ctx : { ecriture: [dossiers], domaines: [...] }. */
export function indiceErreur(texte, ctx = {}) {
  const t = String(texte || '').slice(-20000);
  if (!t.trim()) return '';
  // ctx.commande : la commande lancée, quand l'appelant la connaît (outil « commande », crochet après Bash).
  if (ctx.commande && RE_HORS_BAC.test(String(ctx.commande)) && !/tests-cibles/.test(String(ctx.commande))) return `Note de Jacquard (cause probable) : ${NOTE_HORS_BAC()}`;
  const c = CAS.find(x => x.re.test(t));
  return c ? `Note de Jacquard (cause probable) : ${c.note(ctx)}` : '';
}

/** Contexte lu dans l'environnement de l'agent (posé par server/runner.mjs). */
export function ctxDepuisEnv(env = process.env) {
  const l = v => String(v || '').split(';').map(s => s.trim()).filter(Boolean);
  return { ecriture: l(env.JACQUARD_BAC_ECRITURE), domaines: l(env.JACQUARD_BAC_DOMAINES) };
}

/** Texte d'erreur d'un appel PostToolUse / PostToolUseFailure de Claude Code (stderr et erreur seulement, pas stdout). */
export function texteErreurCrochet(e = {}) {
  const r = e.tool_response;
  const parts = [e.error, typeof r === 'string' ? r : null, r?.stderr, r?.error, r?.interrupted ? 'interrompu' : null];
  // Un succès (code 0, pas de stderr) ne donne rien : grep « Permission denied » dans un fichier de notes n'est pas une erreur.
  return parts.filter(x => typeof x === 'string' && x.trim()).join('\n');
}
