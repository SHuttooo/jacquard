// Lignes techniques qui n'ont rien à faire dans le fil (03/12, test réel, fiche 244e5e045325) : le résultat de l'outil
// Agent de Claude Code porte des notes du harnais destinées au modèle (« [Harness note: …] », blocs <system-reminder>),
// affichées telles quelles à l’utilisateur ; et une action sans entrée ni sortie lisible donnait un bloc de code vide (« {} »).
// Partagé : le serveur nettoie au moment du tool_result (server/providers/claude-cli.mjs), l'interface nettoie aussi ce
// qui est déjà en base (messages d'avant le correctif).

const RAPPEL = /<system-reminder>[\s\S]*?<\/system-reminder>/gi;
const NOTE_HARNAIS = /\[Harness note\b[^\]]*\]/gi;

/** Texte d'un résultat d'outil sans les notes du harnais ; lignes vides en trop resserrées. */
export function nettoyerSortieOutil(texte) {
  const s = String(texte ?? '');
  if (!/Harness note|system-reminder/i.test(s)) return s;
  return s.replace(RAPPEL, '').replace(NOTE_HARNAIS, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

const vide = v => v == null || (typeof v === 'string' && !v.trim()) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length) || (Array.isArray(v) && !v.length);

/** Détail d'une étape (entrée puis « → sortie ») ; '' quand il n'y a rien à montrer (pas de bloc de code vide). */
export function detailEtape(t = {}) {
  const entree = vide(t.input) ? '' : JSON.stringify(t.input, null, 1);
  // Blocs de code vides (« ``` ``` ») et puces vides retirés : rien à lire (07/12).
  const sortie = nettoyerSortieOutil(t.result).replace(/```\w*\s*```/g, '').replace(/^\s*[-*•]\s*$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  return [entree, sortie ? `→ ${sortie}` : ''].filter(Boolean).join('\n');
}
