// Veille des Pilotes (fiche 4395978fc337) : un Pilote ne s'arrête pas tant que son but n'est pas atteint.
//
// Défauts couverts : un Pilote finissait un tour avec un plan inachevé, zéro sous-fil au travail et aucun rappel, et personne
// ne le réveillait ; ou ses fils attendaient tous un rappel alors que son plan gardait des étapes indépendantes ; ou sa boucle
// ne repartait pas après un résumé (compaction) du contexte.
//
// La règle vit dans le harnais (chien de garde : fin de tour, fin de compaction, et passage régulier), pas dans le modèle :
//   - plan ouvert (ou objectif suivi encore ouvert), aucun fil au travail, aucun rappel → réveil au bout de `delai_min`
//     (5 min) avec « étape suivante » ;
//   - fils (ou Pilote) en attente d'un rappel et une étape du plan qui n'attend rien → réveil tout de suite avec
//     « tâches faisables maintenant » ; si toutes les étapes restantes attendent et qu'un rappel est programmé, rien
//     avant le rappel (même si une ancienne carte est ouverte : le rappel réveillera) ;
//   - attente explicite de l'utilisateur (question, « j'attends ton accord », carte ouverte, étapes qui l'attendent) → UNE
//     relance douce par attente, jamais en boucle ; une nouvelle n'est permise qu'après un progrès ;
//     pause demandée par l'utilisateur (pause, stop, mis de côté) → rien ;
//   - filet : au plus `sans_progres_max` réveils sans progrès (aucune étape cochée, aucun fil lancé, aucun tour d'un
//     sous-fil), puis pause signalée dans le fil (carte « Reprendre » du chien de garde). Le progrès est mesuré par des
//     compteurs qui ne font que monter (décocher une étape ou archiver un fil n'est pas un progrès).
// Un Pilote = le coordinateur d'un sous-projet, ou un directeur sous-orchestrateur (fil lancé avec un rôle qui délègue).
// Une étape peut déclarer ce qu'elle attend : champ `attend` (poste | images | proprio | rien) de plan_du_fil, ou
// « (attend: poste) » dans son texte, ou l'état « attend ».

export const REGLAGES_VEILLE_PILOTE = {
  actif: true,
  delai_min: 1.5,        // fin de tour sans fil ni rappel → réveil au bout de 1 min 30 (09/12 : 5 min laissaient la boucle à l'arrêt)
  immediat_s: 30,        // fils en attente d'un rappel + étape faisable → réveil dans les 30 s (le temps que le tour se clôture)
  sans_progres_max: 3,   // réveils sans progrès avant la pause signalée
  fenetre_j: 7,          // passage régulier : Pilotes avec un plan ou un objectif ouvert, actifs ces 7 derniers jours
};

/** Rôles de fil qui délèguent et tiennent un plan (directeurs sous-orchestrateurs) : veillés comme un Pilote. */
export const ROLES_DIRECTEURS = new Set(['orchestrateur', 'pilote-projet', 'pilote-etudes', 'directeur-jeu']);

const ATTENTES = [
  ['poste', /^(?:poste|pc|[ée]diteur|unreal|ordinateur|machine)/i],
  ['images', /^(?:images?|quota|limite)/i],
  ['proprio', /^(?:proprio|r[ée]ponse|accord|lui|toi)/i],
  ['rien', /^(?:rien|aucune?|non|-|libre)$/i],
];
const RE_TAG = /[([]\s*attend\s*[:：]\s*([^)\]]+)[)\]]/i;

/** Ce qu'attend une étape : 'rien' | 'poste' | 'images' | 'proprio' | 'autre'. Fonction pure. */
export function attenteEtape(item) {
  if (!item) return 'rien';
  if (item.etat === 'attend') return 'proprio';
  const brut = String(item.attend ?? (RE_TAG.exec(String(item.texte || ''))?.[1] ?? '')).trim();
  if (!brut) return 'rien';
  for (const [k, re] of ATTENTES) if (re.test(brut)) return k;
  return 'autre';
}

/** Étapes restantes d'un plan de Pilote : tout ce qui n'est pas « fait » (« non_fait » = pas fait à ce tour, reste à faire). */
export function etapesRestantes(items) {
  return (Array.isArray(items) ? items : []).map((x, i) => ({ ...x, numero: i + 1, attente: attenteEtape(x) })).filter(x => x.etat !== 'fait');
}

/**
 * La réponse dit-elle qu'elle attend l'utilisateur, même sans point d'interrogation ? (« J'attends ton accord », « en attente
 * de ta validation », « dis-moi si… », « à toi de décider »). Fonction pure.
 */
const RE_ATTENTE_TEXTE = new RegExp([
  String.raw`\bj['’]\s*attends\s+(?:ton|ta|tes|votre|vos|la|le|les|une?)\s+(?:accord|r[ée]ponse|retour|feu\s+vert|validation|d[ée]cision|choix|avis|confirmation|go)`,
  String.raw`\ben\s+attente\s+(?:de|d['’])\s*(?:ton|ta|tes|votre|vos|proprio|la\s+r[ée]ponse|l['’]accord)`,
  String.raw`\bj['’]\s*attends\s+(?:que\s+tu|proprio|ton\s+go)`,
  String.raw`\bdis[- ]moi\s+(?:si|quand|ce\s+que|lequel|laquelle|quelle?)`,
  String.raw`\b[àa]\s+toi\s+de\s+(?:d[ée]cider|choisir|valider|trancher|me\s+dire)`,
  String.raw`\bsans\s+ton\s+(?:accord|feu\s+vert)\b`,
].join('|'), 'i');
export function attendUtilisateurTexte(texte) {
  const c = String(texte || '');
  // Seule la fin de la réponse compte : une attente citée plus haut a pu être levée depuis dans la même réponse.
  return RE_ATTENTE_TEXTE.test(c.slice(-600));
}

/** Le fil est-il un Pilote : coordinateur d'un sous-projet, ou directeur sous-orchestrateur (rôle qui délègue) ? */
export function estPilote(db, t) {
  if (!t) return false;
  if (t.kind === 'coordinateur') { try { return !!db.getProject(t.project_id)?.parent_id; } catch { return false; } }
  if (t.kind === 'tache') return false;
  let role = null; try { role = db.raw.prepare(`SELECT role FROM roles_fils WHERE thread_id = ?`).get(t.id)?.role || null; } catch {}
  return !!role && ROLES_DIRECTEURS.has(role);
}

/** Compteurs de progrès (ne font que monter). p = { faits, fils, tours } ; texte « p:f,n,r ». */
export const lireProgres = s => { const m = /^p:(\d+),(\d+),(\d+)$/.exec(String(s || '')); return m ? { faits: +m[1], fils: +m[2], tours: +m[3] } : null; };
export const ecrireProgres = p => `p:${p.faits | 0},${p.fils | 0},${p.tours | 0}`;
/** Y a-t-il eu progrès depuis `avant` ? Un compteur qui baisse (étape décochée, fil archivé) n'en est pas un. */
export function aProgresse(avant, maintenant) {
  if (!avant) return false;
  return maintenant.faits > avant.faits || maintenant.fils > avant.fils || maintenant.tours > avant.tours;
}
/** Maximum terme à terme (le repère ne redescend jamais). */
export const maxProgres = (a, b) => a ? { faits: Math.max(a.faits, b.faits), fils: Math.max(a.fils, b.fils), tours: Math.max(a.tours, b.tours) } : { ...b };

/**
 * Décision pour un Pilote au repos. Fonction pure.
 * e = { items, objectif, enfantsActifs, enfantsEnRappel, rappelPropre, attenteExplicite, attenteCarte, douceFaite }
 *   objectif = { titre, jalon } : objectif suivi encore ouvert (mode Goal), lu quand le plan n'a plus d'étape restante.
 * → { action: 'rien' | 'reveil' | 'faisables' | 'douce', raison, etapes: [...] }
 */
export function decisionPilote(e = {}) {
  let restantes = etapesRestantes(e.items);
  if (!restantes.length && e.objectif?.titre) {
    // But ouvert sans plan inachevé : le jalon suivant de l'objectif tient lieu d'étape suivante.
    restantes = [{ texte: e.objectif.jalon ? `${e.objectif.jalon} (objectif « ${e.objectif.titre} »)` : `objectif « ${e.objectif.titre} »`, numero: 1, attente: 'rien', objectif: true }];
  }
  // Travail hors plan (09/12) : le plan du fil peut être court et coché « fait » alors que la file du projet ne l'est pas
  // (fiches Évolution ouvertes, lots en cours) ; elle tient alors lieu d'étapes restantes, faisables.
  if (!restantes.length && Array.isArray(e.externe) && e.externe.length) restantes = e.externe.map((texte, i) => ({ texte, numero: i + 1, attente: 'rien', externe: true }));
  if (!restantes.length) return { action: 'rien', raison: 'plan fini ou absent', etapes: [] };
  if ((e.enfantsActifs || 0) > 0) return { action: 'rien', raison: 'un sous-fil travaille', etapes: [] };
  const faisables = restantes.filter(x => x.attente === 'rien');
  const attendRappel = !!e.rappelPropre || (e.enfantsEnRappel || 0) > 0;
  // Rien de faisable et un rappel programmé : le rappel réveillera, aucune relance (même pas douce pour une vieille carte).
  if (attendRappel && !faisables.length) return { action: 'rien', raison: 'toutes les étapes restantes attendent (rappel programmé)', etapes: [] };
  const toutAttendUtilisateur = restantes.every(x => x.attente === 'proprio');
  // Carte ou tâche en attente d'accord : attend l'utilisateur seulement si aucune étape n'est faisable sans lui
  // (une vieille carte ouverte ne doit pas figer un plan qui avance).
  const attenteCarte = !!e.attenteCarte && !faisables.length;
  if (e.attenteExplicite || toutAttendUtilisateur || attenteCarte) {
    if (e.douceFaite) return { action: 'rien', raison: 'attend l’utilisateur (relance douce déjà faite)', etapes: [] };
    return { action: 'douce', raison: 'attend l’utilisateur', etapes: faisables };
  }
  if (attendRappel) return { action: 'faisables', raison: 'fils en attente d’un rappel, étapes faisables maintenant', etapes: faisables };
  // Relance douce déjà faite, ni progrès ni message de l'utilisateur depuis : pas de réveil ordinaire en boucle.
  if (e.douceFaite) return { action: 'rien', raison: 'attend l’utilisateur (relance douce déjà faite)', etapes: [] };
  return { action: 'reveil', raison: restantes[0].objectif ? 'objectif ouvert, aucun fil au travail, aucun rappel' : 'plan ouvert, aucun fil au travail, aucun rappel', etapes: faisables.length ? faisables : restantes };
}

const court = (s, n = 140) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const liste = (etapes, n = 4) => etapes.slice(0, n).map(x => `« ${court(x.texte)} » (${x.numero})`).join(' ; ') + (etapes.length > n ? ` ; et ${etapes.length - n} de plus` : '');

/** Texte du tour de réveil. Fonction pure. */
export function consigneReveilPilote(d, total = 0) {
  const fin = 'Lance (ou relance) le fil qui fait ce travail, ou fais-le, puis coche ton plan. Ne finis pas ton tour avec zéro fil au travail et un plan ouvert : s’il ne reste que des étapes qui attendent, programme un rappel et marque-les (attend: poste | images | proprio). Ne refais pas ce qui est déjà fait.';
  if (d.action === 'faisables') return `Tâches faisables maintenant : ${liste(d.etapes)}. (Réveil automatique de Jacquard : tes fils attendent un rappel, et un rappel n’est pas du travail ; ces étapes de ton plan n’attendent rien. ${fin})`;
  if (d.action === 'douce') return `Point d’étape : tu attends la réponse de l’utilisateur.${d.etapes.length ? ` Faisable sans elle : ${liste(d.etapes)}.` : ''} (Relance douce de Jacquard, une seule fois : fais ce qui ne dépend pas de lui, sinon rends compte en une ligne et attends sa réponse, sans reposer la question.)`;
  const x = d.etapes[0];
  if (x?.externe) return `Travail encore ouvert dans le projet : « ${court(x.texte, 200)} ». (Réveil automatique de Jacquard : ton plan est coché, mais la file n’est pas vide, aucun fil ne travaille et aucun rappel n’est programmé. Refais ton plan sur ce qui reste, lance les fils qui font ce travail, puis continue jusqu’à ce que la file soit vide.)`;
  if (x?.objectif) return `Objectif encore ouvert, étape suivante : « ${court(x.texte, 160)} ». (Réveil automatique de Jacquard : ton but n’est pas atteint, ton plan est vide, aucun fil ne travaille et aucun rappel n’est programmé. Écris ton plan vers ce but (plan_du_fil), puis lance le fil qui fait la première étape. ${fin})`;
  return `Étape suivante du plan : « ${court(x?.texte, 160)} » (${x?.numero}/${total}). (Réveil automatique de Jacquard : ton plan n’est pas fini, aucun fil ne travaille et aucun rappel n’est programmé. ${fin})`;
}
