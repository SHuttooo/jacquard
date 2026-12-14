// Exigences d'une fiche, cochées par le codeur (08/12, déblocage fait par Claude Code).
// Nuit du 07 au 08/12 : 5 lots sur 6 refusés par la relecture étaient vraiment incomplets (lot 19 : la moitié de la piste
// non traitée ; lot 25 : deux moteurs sur quatre ; lot 21 : fiche écartée sur une hypothèse). Le codeur liste désormais les
// exigences de la fiche AVANT de coder et les coche une à une dans son bilan. Une exigence « NON FAIT » sans raison
// acceptable renvoie le lot au codeur (seconde passe) AVANT la relecture croisée, qui ne paie pas pour un lot incomplet.

export const CONSIGNE_EXIGENCES = `0. EXIGENCES (avant de coder) : relis la fiche complète et écris la liste numérotée de TOUTES ses exigences, tirées du constat ET de la piste (E1, E2…), pas seulement la plus facile. Une exigence que tu juges fausse ou hors noyau reste dans la liste, avec ta raison.`;
export const CONSIGNE_BILAN_EXIGENCES = `Ton bilan commence par la liste cochée, une ligne par exigence : « E1 : FAIT — <commit, test> » ou « E1 : NON FAIT — <raison> » ou « E1 : ÉCARTÉE — <preuve qu'elle est déjà faite ou fausse> ». Ne dis jamais « corrigé » s'il reste une exigence NON FAIT.`;

export const CAS_ADVERSES = ['concurrence et interruption des écritures', 'entrées vides, longues, autres formats et limites de liste', 'liens symboliques et chemins hors zone', 'données des autres projets', 'secrets dans les journaux et cartes', 'erreurs avalées'];
export const GRILLE = 'Cherche : bug, régression, écart avec la fiche (périmètre strict : rien hors du sujet), sécurité affaiblie ou action vers l’extérieur, secret ou donnée personnelle, test absent ou faux. Examine aussi ' + CAS_ADVERSES.join(', ') + '.';
export const CONSIGNE_PREUVES = GRILLE + ' Avant de coder, inscris chaque exigence au plan du fil sous la forme E1, E2… Puis, dans le bilan, pour chaque E déclarée FAIT, cite fichier:ligne ajoutée ou modifiée et le chemin du test du lot. Pour chacun des six cas ci-dessus, écris A1 à A6 : correction ou justification concrète.';

export function verifierMatrice(bilan, diff, tests, remarques = [], ids = []) {
  const erreurs = [];
  const lignes = new Map();
  let fichier, numero;
  for (const ligne of String(diff || '').split('\n')) {
    if (ligne.startsWith('diff --git ')) { fichier = null; numero = null; continue; }
    if (numero == null && ligne.startsWith('+++ b/')) {
      fichier = ligne.slice(6);
      lignes.set(fichier, new Set());
      continue;
    }
    const entete = ligne.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (entete) { numero = Number(entete[1]); continue; }
    if (numero == null || !fichier) continue;
    if (ligne.startsWith('+')) lignes.get(fichier).add(numero++);
    else if (ligne.startsWith(' ')) numero++;
  }
  const exigences = lireExigences(bilan);
  if (!exigences.length) erreurs.push('matrice absente');
  for (const id of ids) if (!exigences.some(e => e.id === id)) erreurs.push(id + ' absente');
  function preuve(texte) {
    const mots = texte.replace(/[`*,;]/g, ' ').split(/\s+/);
    return mots.some(m => tests.includes(m)) && mots.some(m => {
      const ref = m.match(/^(.+):(\d+)(?:-\d+)?$/);
      return ref && !tests.includes(ref[1]) && lignes.get(ref[1])?.has(Number(ref[2]));
    });
  }
  for (const e of exigences) if (e.etat === 'fait' && !preuve(e.texte)) erreurs.push(e.id + ' sans ligne du diff ou test du lot');
  for (const [i, cas] of CAS_ADVERSES.entries()) {
    if (!new RegExp('^A' + (i + 1) + ' *: *\\S.+$', 'm').test(bilan)) erreurs.push(cas);
  }
  for (const [i, remarque] of remarques.entries()) {
    const ligne = bilan.match(new RegExp('^R' + (i + 1) + ' *: *(.+)$', 'm'));
    if (!ligne || !preuve(ligne[1])) erreurs.push('R' + (i + 1) + ' sans preuve : ' + remarque);
  }
  return erreurs;
}

// Un test qui compare directement le texte du programme à une expression ne prouve pas son comportement.
export function assertionSurSource(code) {
  const lecture = /\b(?:readFileSync|readFile)\s*\([^;\n]*?\.(?:m?js|cjs|ts|html)['"`]/;
  if (!lecture.test(code)) return false;
  const variables = [...code.matchAll(/\b(?:const|let)\s+(\w+)\s*=([^;\n]+)/g)]
    .filter(m => lecture.test(m[2])).map(m => m[1]);
  return variables.some(v => new RegExp('(?:\\.test\\(\\s*' + v + '\\b|' + v + '\\.(?:match|search)\\(|(?:match|doesNotMatch)\\(\\s*' + v + '\\b)').test(code))
    || /(?:\.test|assert\.match)\(\s*(?:await\s+)?(?:fs\.)?readFile(?:Sync)?\(/.test(code);
}
/** Exigences cochées d'un bilan : [{ id: 'E1', etat: 'fait' | 'non_fait' | 'ecartee', texte }]. Pur. */
export function lireExigences(texte) {
  const out = new Map();
  for (const m of String(texte || '').replace(/[*`]/g, '').matchAll(/^\s*(?:[-*•]\s*)?(E\d{1,2})\s*[:.)–—-]\s*(NON[ -]FAITE?S?|FAITE?S?|[ÉE]CART[ÉE]E?S?)\b[ \t]*[—–:-]?[ \t]*([^\n]*)/gim)) {
    const etat = /^NON/i.test(m[2]) ? 'non_fait' : /^FAIT/i.test(m[2]) ? 'fait' : 'ecartee';
    out.set(m[1].toUpperCase(), { id: m[1].toUpperCase(), etat, texte: m[3].trim().slice(0, 400) });
  }
  return [...out.values()];
}
/** Raison acceptable de ne pas faire une exigence (noyau, accord de l’utilisateur, hors du NAS). Pur. */
const RE_RAISON_OK = /\bnoyau\b|accord de l’utilisateur|phrase de l’utilisateur|hors (du )?NAS|sur le PC de l’utilisateur|action ext[ée]rieure/i;
/** Exigences NON FAIT sans raison acceptable : elles renvoient le lot au codeur. Pur. */
export function exigencesManquantes(liste = []) {
  return liste.filter(e => e.etat === 'non_fait' && !RE_RAISON_OK.test(e.texte));
}
/**
 * Bilan « non reproduit » (09/12, lots 56-58 sous Codex) : le chantier a écarté la fiche parce que le défaut ne se reproduit
 * pas (au moins une exigence ÉCARTÉE avec « non reproduit » / « pas reproduit » / « déjà corrigé ») et aucune exigence FAIT.
 * Sans outil noter_amelioration (moteur sans les outils de Jacquard), la tâche finissait « bloque » → échec et fiche mise de
 * côté pour l’utilisateur. Rend la raison (texte de l'exigence) ou null. Pur.
 */
export function ecarteNonReproduit(texte) {
  const l = lireExigences(texte);
  if (!l.length || l.some(e => e.etat === 'fait')) return null;
  const e = l.find(x => x.etat === 'ecartee' && /\b(non|pas)[ -]reprodui|d[ée]j[àa] corrig|n'est pas reproduit|ne se reprodui/i.test(x.texte));
  return e ? `${e.id} : ${e.texte}`.slice(0, 400) : null;
}
