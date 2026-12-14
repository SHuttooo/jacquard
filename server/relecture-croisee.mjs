// Relecture croisée, deuxième avis et codage concurrent (règle durable de l’utilisateur, 03/12/2026) : Jacquard Évolution se sert
// des AUTRES IA (Codex, Gemini, Qwen local) pour s'améliorer — audit croisé, deuxième avis, relecture. Le but n'est pas de
// voter mais de prendre le meilleur de chaque IA.
//
//   - Relecture croisée de chaque lot du Pilote (server/pilote-evolution.mjs) : relecteurs d'un moteur DIFFÉRENT de celui
//     qui a codé (Claude → Codex + Gemini ; Codex → Claude + Gemini ; Gemini → Claude + Codex), lancés EN MÊME TEMPS
//     (Promise.all). Chaque relecteur ne reçoit que la fiche, le diff (plafonné, découpé en morceaux) et une consigne courte,
//     jamais le dépôt (dossier de travail vide, lecture seule, aucun outil d'écriture).
//   - Économie de jetons : petit lot (diff < ~100 lignes, hors garde / sécurité / accords / noyau / déploiement) → UN seul
//     relecteur (Codex, effort bas) ; part de quota d'Évolution dépassée → mode réduit (un relecteur), tracé.
//   - Fusion : les remarques utiles des moteurs sont FUSIONNÉES (dédoublonnées, toutes gardées) ; une remarque faite par un
//     seul moteur reste « à vérifier dans le code » avant d'être imposée.
//   - Contributions : quelle IA a apporté quoi (remarques retenues, parties de code gardées, modèle exact) → classement
//     vivant des modèles (server/classement.mjs, catégorie « modele », tâche « evolution:… »).
// Les appels passent par les fournisseurs du SERVEUR (claude-cli, codex-cli, agy-cli, openai-local : abonnements, jamais
// d'API payante), pas par un outil d'agent : le garde (server/garde.mjs) n'y intervient pas.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { REGLE_FIN_DE_TOUR } from './regle-fin-de-tour.mjs';

// ---------------------------------------------------------------- Réglages (jacquard.yaml › evolution.*)
export const CODEX_RELECTEUR = 'codex:gpt-6.2-sol';
export const REGLAGES_RELECTURE = {
  actif: true,
  // fournisseur du codeur (famille) → relecteurs (« fournisseur:modèle »), dans l'ordre de préférence.
  relecteurs: {
    claude: [CODEX_RELECTEUR, 'antigravity:'],
    codex: ['claude:', 'antigravity:'],
    antigravity: ['claude:', CODEX_RELECTEUR],
    local: [CODEX_RELECTEUR, 'antigravity:'],
    composition: [CODEX_RELECTEUR, 'antigravity:'],
  },
  ordre: [CODEX_RELECTEUR, 'antigravity:', 'claude:'], // codeur inconnu : les deux premiers d'une autre famille
  secondes_passes: 1,          // remarques renvoyées au codeur une fois au plus, puis échec (« à voir avec l’utilisateur »)
  petit_lot_lignes: 100,       // en dessous (et hors zone sensible) : un seul relecteur
  petit_relecteur: 'codex',    // famille préférée pour le relecteur unique
  effort_petit: 'low', effort: 'medium',
  max_lignes_diff: 1500,       // par morceau de diff envoyé
  morceaux_max: 4,             // au-delà : diff tronqué (noté dans le lot)
  delai_s: 900,
  reessai_min: 30,             // les deux moteurs indisponibles : nouvel essai au plus toutes les 30 min…
  attente_indisponible_h: 6,   // … puis échec (« à voir avec l’utilisateur »)
  relances_illisible: 2,       // réponse sans verdict lisible : au plus 2 nouveaux essais, puis échec clair (pas 6 h de relances)
};
export const REGLAGES_DEUXIEME_AVIS = {
  actif: true, moteurs: ['codex', 'gemini'], effort: 'medium', delai_s: 600, max_caracteres: 30000,
  // Réservé aux gros chantiers : sinon refusé avec la raison.
  seuil_lignes: 300, seuil_fichiers: 5,
};
export const REGLAGES_CONCURRENT = { actif: false, moteurs: ['claude', 'codex'], gravites: ['bloquant'], composition: true };
const fusionObj = (d, x) => ({ ...d, ...(x && typeof x === 'object' ? x : {}) });
export const reglagesRelecture = (x = {}) => { const r = fusionObj(REGLAGES_RELECTURE, x); r.relecteurs = fusionObj(REGLAGES_RELECTURE.relecteurs, x?.relecteurs); return r; };
export const reglagesDeuxiemeAvis = (x = {}) => fusionObj(REGLAGES_DEUXIEME_AVIS, x);
export const reglagesConcurrent = (x = {}) => fusionObj(REGLAGES_CONCURRENT, x);

// ---------------------------------------------------------------- Moteurs
const ALIAS = { claude: 'claude:', opus: 'claude:opus', sonnet: 'claude:sonnet', codex: CODEX_RELECTEUR, chatgpt: CODEX_RELECTEUR, openai: CODEX_RELECTEUR, gpt: CODEX_RELECTEUR,
  gemini: 'antigravity:', antigravity: 'antigravity:', agy: 'antigravity:', google: 'antigravity:', qwen: 'lmstudio:', local: 'lmstudio:', lmstudio: 'lmstudio:' };
const FAMILLE_TYPE = { 'claude-cli': 'claude', 'codex-cli': 'codex', 'agy-cli': 'antigravity', 'openai-local': 'local' };
const FAMILLE_ID = { claude: 'claude', codex: 'codex', antigravity: 'antigravity', agy: 'antigravity', gemini: 'antigravity', lmstudio: 'local', ollama: 'local', local: 'local', qwen: 'local', composition: 'composition' };
/** « codex », « gemini », « codex:gpt-6.2-sol »… → « fournisseur:modèle ». Pur. */
export const selectionDe = nom => { const s = String(nom || '').trim(); if (!s) return null; if (s.includes(':')) return s; return ALIAS[s.toLowerCase()] || `${s}:`; };
/** Famille d'un fournisseur (id ou « id:modèle »), avec les types des fournisseurs configurés. Pur. */
export function familleDe(sel, types = {}) {
  const id = String(sel || '').split(':')[0].toLowerCase();
  if (!id) return null;
  return FAMILLE_TYPE[types[id]] || FAMILLE_ID[id] || id;
}
export const NOM_FAMILLE = { claude: 'Claude', codex: 'Codex', antigravity: 'Gemini', local: 'Qwen local', composition: 'composition' };

// ---------------------------------------------------------------- Taille du lot, choix des relecteurs
export const RE_SENSIBLE = /(^|\/)[\w-]*(garde[\w-]*|securite[\w-]*|s[ée]curit[ée][\w-]*|accords?[\w-]*|accord-deploiement|protege|regles[\w-]*|droits|promotion|mises-a-jour|versions|maj|deploi[\w-]*|mise-en-service[\w-]*)\.(mjs|js|sh|ya?ml)$|^deploy\/|^hote\/|Dockerfile|docker-compose|config\/protege\.yaml|config\/regles/i;
/** Lot petit ou important. lignes = ajouts + retraits ; noyau = fichiers du noyau touchés. Pur. */
export function classerLot({ fichiers = [], lignes = 0, noyau = [], reglages = REGLAGES_RELECTURE } = {}) {
  const raisons = [];
  const sens = fichiers.filter(f => RE_SENSIBLE.test(f));
  if (noyau.length) raisons.push(`noyau touché (${noyau.slice(0, 3).join(', ')})`);
  if (sens.length) raisons.push(`zone sensible (${sens.slice(0, 3).join(', ')})`);
  if (lignes >= reglages.petit_lot_lignes) raisons.push(`${lignes} lignes de diff (seuil ${reglages.petit_lot_lignes})`);
  return { taille: raisons.length ? 'important' : 'petit', lignes, raisons: raisons.length ? raisons : [`${lignes} lignes, hors zone sensible`] };
}
/**
 * Relecteurs d'un lot, tous d'une autre famille que le codeur. Petit lot → un seul (Codex de préférence, effort bas) ;
 * quota d'Évolution dépassé → mode réduit (un seul), tracé ; sinon deux, de familles différentes. Pur.
 * → { relecteurs, secours, mode, effort, raisons }
 */
export function choisirRelecteurs({ codeur, taille = 'important', quotaDepasse = false, reglages = REGLAGES_RELECTURE, types = {}, fournisseursActifs = null, admissible = () => true } = {}) {
  const fam = familleDe(codeur, types) || 'inconnu';
  const base = (reglages.relecteurs?.[fam] || reglages.ordre || []).map(selectionDe).filter(Boolean);
  const vus = new Set(); const liste = [];
  // 09/12 (L’utilisateur : « tout sur ChatGPT », Gemini sans quota) : exclus = familles jamais relectrices (réglage temporaire) ;
  // meme_famille = un relecteur de la famille du codeur est permis s'il a un AUTRE modèle (ex. codé par Sol, relu par Astra).
  // Sans ces réglages : inchangé (jamais la famille du codeur).
  const exclus = new Set((reglages.exclus || []).map(x => String(x).toLowerCase()));
  const modele = x => String(x || '').split(':').slice(1).join(':').trim();
  const memeOk = s => !!reglages.meme_famille && !!modele(s) && modele(s) !== modele(selectionDe(codeur) || '');
  for (const s of [...base, ...(reglages.ordre || []).map(selectionDe)]) { if (!s || (fournisseursActifs && !fournisseursActifs.includes(s.split(':')[0]))) continue; const f = familleDe(s, types); if (exclus.has(f) || !admissible(s)) continue; if (f === fam && !memeOk(s)) continue; const cle = f === fam ? s : f; if (vus.has(cle)) continue; vus.add(cle); liste.push(s); }
  const raisons = [];
  if (fournisseursActifs?.length === 1 && familleDe(fournisseursActifs[0], types) === fam && fam === 'codex' && modele(codeur)
      && !exclus.has(fam)) {
    const autre = modele(codeur) === 'gpt-6.2-astra' ? 'gpt-6.2-sol' : 'gpt-6.2-astra';
    const selection = `${fournisseursActifs[0]}:${autre}`;
    if (admissible(selection)) return { relecteurs: [selection], secours: [], mode: 'meme_famille', effort: reglages.effort, raisons: ['relecture par le même fournisseur avec un autre modèle, sur décision de l’utilisateur'], codeur: fam };
  }
  if (taille === 'petit') {
    const pref = liste.find(s => familleDe(s, types) === reglages.petit_relecteur) || liste[0];
    raisons.push(`petit lot : un seul relecteur (${pref}), effort ${reglages.effort_petit}`);
    return { relecteurs: pref ? [pref] : [], secours: liste.filter(s => s !== pref), mode: 'petit', effort: reglages.effort_petit, raisons, codeur: fam };
  }
  if (quotaDepasse) {
    raisons.push(`part de quota d'Évolution dépassée : mode réduit, un seul relecteur (${liste[0]})`);
    return { relecteurs: liste.slice(0, 1), secours: liste.slice(1), mode: 'reduit', effort: reglages.effort, raisons, codeur: fam };
  }
  raisons.push(`lot important : ${liste.slice(0, 2).join(' + ')} en parallèle`);
  return { relecteurs: liste.slice(0, 2), secours: [], mode: 'complet', effort: reglages.effort, raisons, codeur: fam };
}

// ---------------------------------------------------------------- Diff : plafond et morceaux
/** Découpe le diff en morceaux de max lignes (aux frontières de fichier si possible). Pur. */
export function decouperDiff(diff, { max = REGLAGES_RELECTURE.max_lignes_diff, morceaux_max = REGLAGES_RELECTURE.morceaux_max } = {}) {
  const lignes = String(diff || '').split('\n');
  if (lignes.length && lignes.at(-1) === '') lignes.pop();
  const blocs = []; let cur = [];
  for (const l of lignes) { if (/^diff --git /.test(l) && cur.length) { blocs.push(cur); cur = []; } cur.push(l); }
  if (cur.length) blocs.push(cur);
  const morceaux = []; let m = [];
  const pousser = () => { if (m.length) morceaux.push(m.join('\n')); m = []; };
  for (const b of blocs) {
    if (m.length && m.length + b.length > max) pousser();
    for (let i = 0; i < b.length; i += max) { const part = b.slice(i, i + max); if (m.length + part.length > max) pousser(); m.push(...part); if (m.length >= max) pousser(); }
  }
  pousser();
  return { morceaux: morceaux.slice(0, morceaux_max), tronque: morceaux.length > morceaux_max, total_morceaux: morceaux.length, lignes: lignes.length };
}
/** Lignes ajoutées + retirées d'un diff unifié. Pur. */
export const lignesDiff = diff => String(diff || '').split('\n').filter(l => /^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l)).length;
/** Lignes changées par fichier d'un diff unifié. Pur. */
export function lignesParFichier(diff) {
  const r = {}; let cur = null;
  for (const l of String(diff || '').split('\n')) {
    const m = l.match(/^diff --git a\/(\S+) b\/(\S+)/); if (m) { cur = m[2]; r[cur] = r[cur] || 0; continue; }
    if (cur && /^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l)) r[cur]++;
  }
  return r;
}

// ---------------------------------------------------------------- Consignes et lecture des réponses
import { GRILLE } from './exigences-lot.mjs';
export const SYSTEME_RELECTEUR = `Tu relis un lot de code de Jacquard (assistant personnel, Node 24 ESM, français partout) AVANT sa livraison. Tu n'as que la fiche et le diff : tu ne modifies rien, tu n'exécutes rien, tu n'ouvres aucun fichier. ${GRILLE}
Classe CHAQUE remarque :
- [BLOQUANTE] : bug, régression, test faux ou qui ne prouve rien, sécurité affaiblie, secret, ou la fiche n'est PAS corrigée par ce lot.
- [EXTENSION] : périmètre plus large que la fiche, cas voisin non demandé, amélioration, test en plus, style. Une extension ne bloque pas le lot : elle devient une fiche à part.
Réponds court, en français :
REMARQUES :
- [BLOQUANTE] ou [EXTENSION], puis [fichier] et la remarque concrète et vérifiable (une par ligne ; « - aucune » s'il n'y a rien)
VERDICT : OK   (ou)   VERDICT : À REVOIR — <raison en une phrase>
« À REVOIR » seulement s'il reste au moins une remarque BLOQUANTE ; des extensions seules → VERDICT : OK.`;
export function promptRelecture({ fiche = {}, morceau = '', i = 0, n = 1, tronque = false }) {
  return [`# Fiche ${fiche.id || ''} : ${String(fiche.titre || '').slice(0, 300)}`,
    fiche.constat ? `Constat : ${String(fiche.constat).slice(0, 800)}` : '', fiche.proposition ? `Piste : ${String(fiche.proposition).slice(0, 500)}` : '',
    fiche.exigences ? `# Exigences cochées par le codeur (vérifie-les sur le diff ; une exigence dite FAIT mais absente du diff est BLOQUANTE)\n${String(fiche.exigences).slice(0, 1500)}` : '',
    ...(fiche.suiviRemarques || []).map(({ texte, preuve }, i) => `Vérifie R${i + 1} sur le diff : ${texte}\nPreuve fournie : ${preuve}`),
    `# Diff${n > 1 ? ` (morceau ${i + 1}/${n}${tronque ? ', la suite est tronquée' : ''})` : tronque ? ' (tronqué)' : ''}`, '```diff', morceau, '```',
    'Relis selon tes consignes. Termine par la ligne VERDICT.'].filter(Boolean).join('\n');
}
/** Mise en forme Markdown retirée (« **VERDICT** : OK », « __OK__ ») avant de lire un verdict ou un avis. Pur. */
const sansGras = t => String(t || '').replace(/[*_`]+/g, '');
/** Verdict d'une relecture : dernière ligne « VERDICT : OK » ou « VERDICT : À REVOIR … » (gras, majuscules ou non). Pur. */
export function lireVerdictRelecteur(texte) {
  const l = [...sansGras(texte).matchAll(/VERDICT\s*:\s*\**\s*(OK|[ÀA] REVOIR|REFUS[ÉE]?)\b([^\n]*)/gi)];
  if (!l.length) return { ok: false, verdict: null, raison: 'réponse sans ligne « VERDICT : … »' };
  const x = l.at(-1);
  return /^OK$/i.test(x[1]) ? { ok: true, verdict: 'ok' } : { ok: false, verdict: 'a_revoir', raison: String(x[2] || '').replace(/^\s*[—–:-]\s*/, '').trim().slice(0, 300) || 'à revoir' };
}
/** Remarques (puces) d'une réponse, sans la ligne VERDICT ni « aucune ». Pur. */
export function lireRemarques(texte) {
  return String(texte || '').split('\n').map(l => l.match(/^\s*(?:[-*•]|\d+[.)])\s+(.+)$/)?.[1]?.trim()).filter(Boolean)
    .filter(r => !/^VERDICT\b/i.test(r) && !/^(aucune?|rien|néant|ras)\.?$/i.test(r)).map(r => r.slice(0, 500));
}

// ---------------------------------------------------------------- Remarques bloquantes / extensions (08/12)
// Nuit du 07 au 08/12 : 6 lots codés sur 6 refusés par la relecture croisée après 2 passes, presque tous sur des remarques
// d'extension de périmètre. Désormais seules les remarques BLOQUANTES refusent un lot ; les extensions deviennent des fiches.
const RE_TAG_BLOQUANTE = /^\s*[[(]\s*(bloquante?s?|bloquant|blocking|blocker)\s*[\])]\s*[:—–-]?\s*/i;
const RE_TAG_EXTENSION = /^\s*[[(]\s*(extensions?|am[ée]lioration|suggestion|mineure?|nit)\s*[\])]\s*[:—–-]?\s*/i;
// Remarque non étiquetée (vieux relecteur, consigne ignorée) : bloquante par défaut ; extension seulement si elle parle
// clairement d'élargir le périmètre ou d'améliorer, sans aucun mot de défaut réel.
const RE_DEFAUT = /\b(bug|r[ée]gression|casse|cass[ée]e?s?|plante|crash|faux|fausse|erron[ée]e?|incorrect|invers[ée]|jamais (appel|ex[ée]cut)|ne (corrige|r[ée]pare|r[ée]sout) (pas|rien)|toujours (rouge|en [ée]chec)|non corrig[ée]e?|reste (sans correctif|cass)|s[ée]curit[ée]|secret|mot de passe|jeton|token|fuite|injection|perte de donn[ée]es|[ée]crase|supprim\w* (tout|des donn)|boucle infinie|exception non|undefined|null pointer|import manquant|syntax)/i;
const RE_ELARGIR = /\b(peut aussi|pourrait|pourraient|devrait aussi|aussi (couvrir|g[ée]rer|tester|les?)|hors (du )?(cas|p[ée]rim[èe]tre|sujet)|plus large|[ée]largi|au-del[àa]|cas voisin|autres? (moteurs?|cas|outils?)|couverture|incompl[èe]te?|[àa] (valider|confirmer|renforcer)|renforcer|ajouter (un|des) tests?|test (en plus|suppl[ée]mentaire)|am[ée]lior|style|lisibilit[ée]|nommage|refactor|simplifi|optionnel|id[ée]alement|serait mieux|reclasser|filtre (peut|trop))/i;
/** Classe une remarque : { classe: 'bloquante' | 'extension', texte (sans étiquette), etiquetee }. Pur. */
export function classerRemarque(r) {
  const t = String(r?.texte ?? r ?? '').trim();
  if (RE_TAG_BLOQUANTE.test(t)) return { classe: 'bloquante', texte: t.replace(RE_TAG_BLOQUANTE, '').trim(), etiquetee: true };
  if (RE_TAG_EXTENSION.test(t)) return { classe: 'extension', texte: t.replace(RE_TAG_EXTENSION, '').trim(), etiquetee: true };
  return { classe: RE_ELARGIR.test(t) && !RE_DEFAUT.test(t) ? 'extension' : 'bloquante', texte: t, etiquetee: false };
}
/**
 * Statut d'un relecteur d'après ses remarques classées (08/12) : une remarque bloquante, ou un « à revoir » sans aucune
 * remarque (raison seule, on ne sait pas quoi corriger : prudence) → a_revoir ; sinon ok (extensions seules). Pur.
 */
export function statutDesRemarques({ verdict = 'ok', classees = [], raison = '' } = {}) {
  const bloquantes = classees.filter(x => x.classe === 'bloquante');
  if (bloquantes.length) return { statut: 'a_revoir', raison: raison || bloquantes[0].texte.slice(0, 300), bloquantes: bloquantes.length };
  if (verdict === 'a_revoir' && !classees.length) {
    const c = classerRemarque(raison || '');
    return c.classe === 'extension' ? { statut: 'ok', extensions_seules: true, bloquantes: 0 } : { statut: 'a_revoir', raison: raison || 'à revoir', bloquantes: 0 };
  }
  return { statut: 'ok', ...(verdict === 'a_revoir' ? { extensions_seules: true } : {}), bloquantes: 0 };
}
export const SYSTEME_ARBITRE = `Tu es le 3e relecteur d'un lot de code de Jacquard (Node 24 ESM, français). Deux relecteurs d'autres IA ne sont pas d'accord : l'un accepte le lot, l'autre le bloque. Tu tranches UNIQUEMENT sur les remarques bloquantes listées, avec la fiche et le diff. Tu ne modifies rien, tu n'exécutes rien. Une remarque est CONFIRMÉE si c'est un vrai défaut de ce lot (bug, régression, test faux, sécurité, fiche non corrigée) ; ÉCARTÉE si elle est fausse, hors du sujet de la fiche, ou une simple extension. Réponds en français, une ligne par remarque :
1 : CONFIRMÉE — <raison courte>   (ou)   1 : ÉCARTÉE — <raison courte>`;
export function promptArbitrage({ fiche = {}, bloquantes = [], diff = '' }) {
  return [`# Fiche ${fiche.id || ''} : ${String(fiche.titre || '').slice(0, 300)}`, fiche.constat ? `Constat : ${String(fiche.constat).slice(0, 800)}` : '',
    '# Remarques bloquantes à trancher', ...bloquantes.map((b, i) => `${i + 1}. ${String(b.texte).slice(0, 500)}`), '# Diff', '```diff', diff, '```',
    'Une ligne par remarque : « N : CONFIRMÉE — … » ou « N : ÉCARTÉE — … ».'].filter(Boolean).join('\n');
}
/** Lit la réponse de l'arbitre : { lisible, confirmees: [index], ecartees: [index], raisons }. Remarque non tranchée = confirmée (prudence). Pur. */
export function lireArbitrage(texte, n) {
  const confirmees = new Set(), ecartees = new Set(), raisons = {};
  for (const m of sansGras(texte).matchAll(/^\s*(\d+)\s*[:.)–—-]\s*(CONFIRM[ÉE]E?S?|[ÉE]CART[ÉE]E?S?)\b\s*[—–:-]?\s*([^\n]*)/gim)) {
    const i = Number(m[1]) - 1; if (i < 0 || i >= n) continue;
    (/^CONFIRM/i.test(m[2]) ? confirmees : ecartees).add(i); raisons[i] = m[3].trim().slice(0, 200);
  }
  const lisible = confirmees.size + ecartees.size > 0;
  for (let i = 0; i < n; i++) if (!ecartees.has(i)) confirmees.add(i);
  for (const i of confirmees) ecartees.delete(i);
  return { lisible, confirmees: [...confirmees].sort((a, b) => a - b), ecartees: [...ecartees].sort((a, b) => a - b), raisons };
}
/** Extensions d'une relecture (fusion), dédoublonnées, en une fiche à part : { titre, constat, signal } ou null. Pur. */
export function ficheExtensions({ fusion = [], lot = null, fiche = {} } = {}) {
  const ext = fusion.filter(x => x.classe === 'extension');
  if (!ext.length) return null;
  const titreFiche = String(fiche.titre || fiche.id || '').replace(/\s+/g, ' ').slice(0, 90);
  return { titre: `Extensions proposées par la relecture${fiche.id ? ` de la fiche ${fiche.id}` : ''} : ${titreFiche}`.slice(0, 160),
    constat: `Relecture croisée${lot ? ` du lot ${lot}` : ''} : remarques classées « extension » (non bloquantes, lot livré) — ${ext.map(x => `[${x.moteurs.join('+')}] ${x.texte}`).join(' ; ')}`.slice(0, 1500),
    proposition: 'Trier ces extensions : garder celles qui valent un lot (une par fiche si besoin), écarter le reste.',
    gravite: 'idee', signal: `relecture-extensions:${fiche.id || lot || 'lot'}`, extensions: ext.length };
}

// ---------------------------------------------------------------- Fusion des remarques (dédoublonnées, toutes gardées)
const VIDES = new Set('le la les un une des de du d l et ou a à au aux en dans pour par sur avec sans ce cet cette ces qui que quoi est sont il elle on ne pas plus se sa son ses leur leurs y the of to is in it be'.split(' '));
const motsDe = t => new Set(String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9_./-]+/g, ' ').split(' ').filter(w => w.length > 2 && !VIDES.has(w)));
const jacc = (a, b) => { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); };
const fichierDe = t => (String(t).match(/\[([^\]\s]+\.[a-z]{1,5})\]|((?:server|web|scripts|config|docs|prompts|test)\/[\w./-]+\.[a-z]{1,5})/i) || []).slice(1).find(Boolean) || null;
/**
 * parMoteur : [{ moteur, modele_exact?, remarques: [texte] }]. Rend la liste fusionnée : chaque remarque utile une fois
 * (proches = même fichier et mots voisins, ou mots très voisins), avec les moteurs qui l'ont faite ; « commune » si plusieurs
 * moteurs, sinon « a_verifier » (à vérifier dans le code avant d'être imposée). Ordre : communes d'abord, puis l'ordre d'arrivée. Pur.
 */
export function fusionnerRemarques(parMoteur = [], { seuil = 0.5, seuil_fichier = 0.3 } = {}) {
  const items = [];
  for (const p of parMoteur) for (const brut of p.remarques || []) {
    const { texte, classe } = typeof brut === 'object' && brut ? { texte: String(brut.texte || ''), classe: brut.classe || null } : { texte: String(brut), classe: null };
    const mots = motsDe(texte), fichier = fichierDe(texte);
    const x = items.find(it => { const j = jacc(it.mots, mots); return j >= seuil || (fichier && it.fichier === fichier && j >= seuil_fichier); });
    if (x) { if (!x.moteurs.includes(p.moteur)) x.moteurs.push(p.moteur); if (texte.length > x.texte.length) x.variantes.push(x.texte), x.texte = texte; else if (texte !== x.texte) x.variantes.push(texte); for (const w of mots) x.mots.add(w); if (classe === 'bloquante' || (classe && !x.classe)) x.classe = classe; }
    else items.push({ texte, fichier, moteurs: [p.moteur], variantes: [], mots, ...(classe ? { classe } : {}) });
  }
  return items.map(({ mots, ...x }) => ({ ...x, variantes: x.variantes.slice(0, 3), commune: x.moteurs.length > 1, a_verifier: x.moteurs.length < 2 }))
    .sort((a, b) => Number(b.commune) - Number(a.commune));
}
/** Remarques retenues par moteur (une remarque commune compte pour chacun de ses moteurs). Pur. */
export function retenuesParMoteur(fusion = []) {
  const r = {}; for (const x of fusion) for (const m of x.moteurs) (r[m] = r[m] || []).push(x.texte); return r;
}

// ---------------------------------------------------------------- Décision
/**
 * resultats : [{ moteur, statut: 'ok' | 'a_revoir' | 'indisponible', raison }]. attendus : nombre de relecteurs voulus.
 *   un « à revoir » → a_revoir ; tous les attendus OK → vert ; au moins un OK et les autres indisponibles → vert (tracé) ;
 *   aucun OK (tous indisponibles) → indisponible (pas vert). Pur.
 */
export function decisionRelecture(resultats = [], { attendus = resultats.length } = {}) {
  const oks = resultats.filter(r => r.statut === 'ok'), kos = resultats.filter(r => r.statut === 'a_revoir'), ind = resultats.filter(r => r.statut === 'indisponible');
  const indisponibles = ind.map(r => ({ moteur: r.moteur, raison: r.raison || 'indisponible' }));
  if (kos.length) return { etat: 'a_revoir', oks: oks.length, indisponibles, raison: kos.map(r => `${r.moteur} : ${r.raison || 'à revoir'}`).join(' ; ') };
  if (!oks.length) return { etat: 'indisponible', oks: 0, indisponibles, raison: indisponibles.length ? indisponibles.map(x => `${x.moteur} : ${x.raison}`).join(' ; ') : 'aucun relecteur' };
  if (oks.length >= attendus && !indisponibles.length) return { etat: 'vert', oks: oks.length, indisponibles };
  return { etat: 'vert', oks: oks.length, indisponibles, trace: `vert avec ${oks.length} relecture(s) OK ; indisponible(s) : ${indisponibles.map(x => `${x.moteur} (${x.raison})`).join(', ')}` };
}

// ---------------------------------------------------------------- Relecture d'un lot (relecteurs en parallèle)
/**
 * Lance les relecteurs EN MÊME TEMPS (Promise.all) sur chaque morceau du diff (les morceaux d'un même relecteur l'un après
 * l'autre). appeler({ selection, systeme, prompt, effort }) → { ok, texte, modele_exact, preuve_modele, indisponible, raison, debut, fin }.
 * Mode à un relecteur (petit / réduit) : s'il est indisponible, le suivant de « secours » est essayé.
 */
export async function relireLot({ relecteurs = [], secours = [], effort = 'medium', diff = '', fiche = {}, appeler, reglages = REGLAGES_RELECTURE, codeur = null }) {
  const d = decouperDiff(diff, { max: reglages.max_lignes_diff, morceaux_max: reglages.morceaux_max });
  const un = async sel => {
    const r = { moteur: sel, debut: new Date().toISOString(), remarques: [], morceaux: d.morceaux.length };
    // Diff vide (ou illisible) : rien n'a été relu, ce n'est JAMAIS un « ok » (audit du 03/12).
    if (!d.morceaux.length) return { ...r, statut: 'indisponible', raison: 'diff vide ou illisible : rien à relire', diff_vide: true, fin: r.debut };
    // Un « à revoir » déjà rendu sur un morceau reste une objection, même si un morceau suivant échoue (panne, verdict illisible).
    const garderObjection = (raison) => ({ ...r, statut: 'a_revoir', raison: `${r.raison} ; morceau suivant non relu (${raison})`, fin: new Date().toISOString() });
    for (let i = 0; i < d.morceaux.length; i++) {
      let x; try { x = await appeler({ selection: sel, systeme: SYSTEME_RELECTEUR, prompt: promptRelecture({ fiche, morceau: d.morceaux[i], i, n: d.morceaux.length, tronque: d.tronque }), effort, delai_s: reglages.delai_s }); }
      catch (e) { x = { ok: false, indisponible: true, raison: String(e.message || e).slice(0, 200) }; }
      if (x.modele_exact) { r.modele_exact = x.modele_exact; r.preuve_modele = x.preuve_modele; }
      if (!x.ok) return r.statut === 'a_revoir' ? garderObjection(x.raison || 'indisponible') : { ...r, statut: 'indisponible', raison: x.raison || 'indisponible', fin: new Date().toISOString() };
      const v = lireVerdictRelecteur(x.texte);
      // Remarque non étiquetée sous un VERDICT : OK = simple remarque (extension) ; sous « à revoir » : classée par son texte.
      const classees = lireRemarques(x.texte).map(t => { const c = classerRemarque(t); return !c.etiquetee && v.verdict === 'ok' ? { ...c, classe: 'extension' } : c; });
      r.remarques.push(...classees.map(c => c.texte)); r.classees = [...(r.classees || []), ...classees];
      if (!v.verdict) return r.statut === 'a_revoir' ? garderObjection(v.raison) : { ...r, statut: 'indisponible', raison: v.raison, illisible: true, fin: new Date().toISOString() };
      // 08/12 : seules les remarques BLOQUANTES refusent ; « à revoir » sur des extensions seules → ok (extensions en fiche).
      const s = statutDesRemarques({ verdict: v.verdict, classees, raison: v.raison });
      if (s.extensions_seules) r.extensions_seules = true;
      if (s.statut === 'a_revoir') { r.statut = 'a_revoir'; r.raison = r.raison ? `${r.raison} ; ${s.raison}` : s.raison; }
    }
    return { ...r, statut: r.statut || 'ok', fin: new Date().toISOString() };
  };
  let resultats = await Promise.all(relecteurs.map(un));
  if (relecteurs.length === 1) for (const s of secours) { if (resultats.some(r => r.statut !== 'indisponible')) break; resultats = [...resultats, await un(s)]; }
  const fusion = fusionnerRemarques(resultats.filter(r => r.statut !== 'indisponible').map(r => ({ moteur: r.moteur, remarques: r.classees || r.remarques })));
  let decision = decisionRelecture(resultats, { attendus: relecteurs.length }), arbitrage = null;
  // Désaccord (08/12) : un relecteur accepte, un autre bloque → une 3e passe tranche sur les SEULES remarques bloquantes,
  // au lieu de jeter le lot. Arbitre : un moteur qui n'a pas relu (et pas le codeur), sinon celui qui a accepté.
  const oks = resultats.filter(r => r.statut === 'ok'), kos = resultats.filter(r => r.statut === 'a_revoir');
  if (oks.length && kos.length && reglages.arbitrage !== false) {
    const bloquantes = fusion.filter(x => x.classe === 'bloquante' && x.moteurs.some(m => kos.some(k => k.moteur === m)));
    const deja = new Set([...resultats.map(r => familleDe(r.moteur)), codeur ? familleDe(codeur) : null].filter(Boolean));
    const candidats = [...(reglages.arbitres || reglages.ordre || []).filter(s => !deja.has(familleDe(s))), ...oks.map(r => r.moteur)];
    if (bloquantes.length) for (const sel of candidats) {
      let x; try { x = await appeler({ selection: sel, systeme: SYSTEME_ARBITRE, prompt: promptArbitrage({ fiche, bloquantes, diff: d.morceaux.join('\n').slice(0, 60000) }), effort, delai_s: reglages.delai_s }); }
      catch (e) { x = { ok: false, raison: String(e.message || e).slice(0, 200) }; }
      if (!x?.ok) continue;
      const a = lireArbitrage(x.texte, bloquantes.length);
      if (!a.lisible) continue;
      arbitrage = { moteur: sel, modele_exact: x.modele_exact || null, confirmees: a.confirmees.map(i => bloquantes[i].texte), ecartees: a.ecartees.map(i => bloquantes[i].texte), raisons: a.raisons };
      for (const i of a.ecartees) bloquantes[i].classe = 'extension', bloquantes[i].ecartee_par = sel;
      decision = a.confirmees.length
        ? { ...decision, etat: 'a_revoir', arbitre: sel, raison: `3e passe (${sel}) : ${a.confirmees.length} remarque(s) bloquante(s) confirmée(s) — ${bloquantes[a.confirmees[0]].texte.slice(0, 200)}` }
        : { etat: 'vert', oks: oks.length, indisponibles: decision.indisponibles, arbitre: sel, trace: `désaccord tranché par la 3e passe (${sel}) : ${a.ecartees.length} remarque(s) bloquante(s) écartée(s)` };
      break;
    }
  }
  return { resultats, fusion, decision, arbitrage, diff: { lignes: d.lignes, morceaux: d.morceaux.length, tronque: d.tronque, total_morceaux: d.total_morceaux } };
}
/** Consigne de la seconde passe du codeur : remarques fusionnées, les isolées à vérifier dans le code d'abord. Pur. */
export function consigneSecondePasse({ fusion = [], decision = {}, passe = 2, lot = null, fiche = null }) {
  const L = [`Seconde passe (relecture croisée${lot ? ` du lot ${lot}` : ''}${fiche ? `, fiche ${fiche}` : ''}) : les relecteurs d'autres IA demandent des corrections${decision.raison ? ` (${String(decision.raison).slice(0, 400)})` : ''}.`,
    'Remarques fusionnées (dédoublonnées, toutes gardées) :'];
  const aCorriger = fusion.filter(x => x.classe !== 'extension'), ext = fusion.filter(x => x.classe === 'extension');
  for (const [i, x] of aCorriger.entries()) L.push(`- R${i + 1} : ${x.commune ? `[faite par ${x.moteurs.join(' et ')}]` : `[isolée, ${x.moteurs[0]} : VÉRIFIE-LA dans le code avant de corriger ; si elle est fausse, dis pourquoi dans ton bilan]`} ${x.texte}`);
  if (!aCorriger.length) L.push('- (aucune remarque détaillée : relis la raison du verdict)');
  if (ext.length) L.push(`Extensions (NE PAS les faire dans ce lot : elles sont mises en fiche à part) : ${ext.map(x => x.texte.slice(0, 160)).join(' ; ')}`);
  L.push('Dans le bilan, écris R1, R2… suivis de deux-points, de la ligne du diff et du chemin du test pour chaque remarque. Traite les remarques UNE PAR UNE : pour chacune, un test qui la montre (rouge avant ta correction), puis la correction, puis le test vert. Puis recoche la liste des exigences de la fiche (E1 : FAIT / NON FAIT / ÉCARTÉE).');
  L.push(`Corrige ce qui est fondé dans ton chantier, relance « node scripts/tests-cibles.mjs », commite. NE LIVRE PAS. C'est la seule seconde passe (passe ${passe}) : ensuite, échec et fiche mise de côté pour l’utilisateur. Termine par un bilan : remarque par remarque, corrigée / écartée (pourquoi).`);
  L.push(REGLE_FIN_DE_TOUR);
  return L.join('\n');
}

// ---------------------------------------------------------------- Codage concurrent : meilleur chantier, composition
/** candidats : [{ lot, tests_ok, lignes, relecture_ok }]. Ordre : tests verts, puis plus petit diff, puis relecture OK. Pur. */
export function choisirMeilleurChantier(candidats = []) {
  const tri = [...candidats].sort((a, b) => Number(!!b.tests_ok) - Number(!!a.tests_ok) || (a.lignes ?? 1e9) - (b.lignes ?? 1e9) || Number(!!b.relecture_ok) - Number(!!a.relecture_ok) || a.lot - b.lot);
  const garde = tri.find(c => c.tests_ok && c.relecture_ok) || null;
  return { garde: garde?.lot ?? null, ordre: tri.map(c => c.lot), abandonnes: tri.filter(c => c.lot !== garde?.lot).map(c => c.lot) };
}
/**
 * Plan de composition fichier par fichier : pour chaque fichier touché par au moins un candidat, la version du candidat
 * qui a le moins de remarques de relecture sur ce fichier, puis le plus petit diff du fichier, puis l'ordre.
 * candidats : [{ lot, moteur, fichiers: { chemin: lignes }, remarques: [{ texte, fichier }] }].
 * → { parties: [{ fichier, lot, moteur, raison }], unique: lot | null } (unique = tout vient d'un seul candidat). Pur.
 */
export function planComposition(candidats = []) {
  const tous = [...new Set(candidats.flatMap(c => Object.keys(c.fichiers || {})))].sort();
  const parties = tous.map(f => {
    const ch = candidats.filter(c => f in (c.fichiers || {})).map(c => ({ c, rem: (c.remarques || []).filter(r => r.fichier === f || String(r.texte || '').includes(f)).length, l: c.fichiers[f] }));
    ch.sort((a, b) => a.rem - b.rem || a.l - b.l || a.c.lot - b.c.lot);
    const x = ch[0];
    return { fichier: f, lot: x.c.lot, moteur: x.c.moteur, raison: ch.length === 1 ? 'seul à le toucher' : `${x.rem} remarque(s), ${x.l} ligne(s) (contre ${ch.slice(1).map(y => `${y.rem} rem., ${y.l} l.`).join(' ; ')})` };
  });
  const lots = [...new Set(parties.map(p => p.lot))];
  const unique = lots.length === 1 && candidats.find(c => c.lot === lots[0]) && Object.keys(candidats.find(c => c.lot === lots[0]).fichiers).length === tous.length ? lots[0] : null;
  return { parties, unique };
}

// ---------------------------------------------------------------- Classement : contributions
/**
 * Enregistre la contribution de chaque moteur dans le classement vivant (catégorie « modele », tâche « evolution:<tache> »,
 * candidat = modèle exact « fournisseur:modèle »). Signal positif selon les remarques retenues et les parties de code gardées.
 * contributions : [{ moteur, modele_exact, remarques: n, parties: n, statut }]. Rend les usages créés.
 */
export function enregistrerContributions(classement, { tache, contributions = [], thread_id = null, project_id = null, source = 'relecture-croisee' } = {}) {
  if (!classement?.usage) return [];
  const out = [];
  for (const c of contributions) {
    if (c.statut === 'indisponible') continue;
    const candidat = String(c.modele_exact || c.moteur || '').slice(0, 120); if (!candidat) continue;
    const id = classement.usage({ categorie: 'modele', tache: `evolution:${tache}`, candidat, thread_id, project_id, source });
    const pos = Math.min(1.5, 0.25 * (c.remarques || 0) + 0.5 * (c.parties || 0));
    if (id && pos > 0) classement.signal(id, { pos, raison: `${tache} : ${c.remarques ? `${c.remarques} remarque(s) retenue(s)` : ''}${c.remarques && c.parties ? ', ' : ''}${c.parties ? `${c.parties} partie(s) de code gardée(s)` : ''}` });
    out.push({ id, candidat, pos });
  }
  return out;
}

// ---------------------------------------------------------------- Appel d'un moteur interne (lecture seule)
/**
 * Appel d'un fournisseur du serveur, en lecture seule : Claude sans aucun outil (éphémère), Codex en bac « read-only »,
 * Gemini (agy) en mode Plan bac à sable, sans les outils de Jacquard ; dossier de travail VIDE (jamais le dépôt).
 * Modèle exact : celui que le moteur rend dans l'usage du « done » (preuve « moteur ») ; à défaut celui demandé (« demande »).
 * Chaque appel est noté dans runs (kind donné, projet et fil du lot : compté dans la part de quota d'Évolution).
 */
export function createAppelMoteur({ db = null, getProviders, disponible = p => p.status().catch(() => ({ ok: false })) }) {
  return async function appeler({ selection, systeme, prompt, effort = 'medium', delai_s = 900, signal = null, run = {} }) {
    const sel = selectionDe(selection); const [id, model = ''] = String(sel || '').split(':');
    const debut = new Date().toISOString();
    const p = getProviders?.()?.byId?.[id];
    if (!p || p.actif === false) return { ok: false, avantAppel: true, indisponible: true, raison: `fournisseur « ${id} » absent`, debut, fin: debut };
    const st = await disponible(p).catch(() => ({ ok: false }));
    if (!st?.ok) return { ok: false, avantAppel: true, indisponible: true, raison: `${p.nom || id} indisponible${st?.detail ? ` : ${String(st.detail).slice(0, 120)}` : ''}`, debut, fin: new Date().toISOString() };
    const vide = mkdtempSync(join(tmpdir(), 'jacquard-relecteur-'));
    const t0 = Date.now(); let texte = '', usage = null;
    try {
      const sig = AbortSignal.any ? AbortSignal.any([AbortSignal.timeout(delai_s * 1000), ...(signal ? [signal] : [])]) : AbortSignal.timeout(delai_s * 1000);
      const agent = p.type === 'claude-cli' ? { tools: [], ephemeral: true, effort } : p.type === 'codex-cli' ? { sandbox: 'read-only', effort } : { effort };
      const req = p.supportsHistory ? { history: [{ role: 'system', content: systeme }, { role: 'user', content: prompt }] } : { prompt };
      for await (const ev of p.chat({ ...req, systemPrompt: systeme, model, cwd: vide, signal: sig, agent })) {
        if (ev.type === 'text') texte += ev.text; else if (ev.type === 'done') { usage = ev.usage || null; if (!texte.trim() && ev.final) texte = ev.final; }
      }
      const exact = usage?.modele_exact ? `${id}:${usage.modele_exact}` : model ? `${id}:${model}` : `${id}:(modèle par défaut)`;
      try { db?.addRun?.({ ...run, provider: id, model, niveau: 'lecture', duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString(), input_tokens: usage?.input_tokens, output_tokens: usage?.output_tokens, cache_tokens: usage?.cache_tokens, cache_ecrit: usage?.cache_ecrit, neufs: usage?.neufs, cost_equiv_usd: usage?.cost_equiv_usd, modele_exact: usage?.modele_exact || model || null }); } catch {}
      return { ok: true, texte, modele_exact: exact, preuve_modele: usage?.modele_exact ? 'moteur' : model ? 'demande' : 'inconnue', usage, debut, fin: new Date().toISOString() };
    } catch (e) {
      try { db?.addRun?.({ ...run, provider: id, model, ok: false, erreur: String(e.message).slice(0, 300), duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString() }); } catch {}
      return { ok: false, indisponible: true, raison: `${p.nom || id} : ${String(e.message).slice(0, 160)}`, debut, fin: new Date().toISOString() };
    } finally { try { rmSync(vide, { recursive: true, force: true }); } catch {} }
  };
}

// ---------------------------------------------------------------- Deuxième avis (outil deuxieme_avis)
export const SYSTEME_AVIS = `Un agent de Jacquard Évolution te demande un deuxième avis sur un plan ou une analyse AVANT un gros chantier. Tu ne modifies rien et n'exécutes rien. Réponds en français, court et concret :
POINTS :
- un point par ligne : risque, oubli, meilleure option, ordre des étapes (« - aucun » si le plan te paraît bon)
AVIS : FAVORABLE   (ou)   AVIS : RÉSERVÉ — <raison en une phrase>`;
const RE_ZONE = /\b(garde|s[ée]curit[ée]|noyau|accords?|d[ée]ploi\w*|mise en service|protege|regles\.yaml|migration|base de donn[ée]es)\b/i;
/** Gros chantier ? (seuils de lignes ou de fichiers estimés, ou zone sensible nommée). → { ok } ou { ok: false, raison }. Pur. */
export function estGrosChantier({ sujet = '', texte = '', ampleur = {} } = {}, reglages = REGLAGES_DEUXIEME_AVIS) {
  const l = Number(ampleur?.lignes_estimees) || 0, f = Number(ampleur?.fichiers) || 0;
  if (l >= reglages.seuil_lignes) return { ok: true, raison: `${l} lignes estimées` };
  if (f >= reglages.seuil_fichiers) return { ok: true, raison: `${f} fichiers` };
  const z = `${sujet}\n${texte}`.match(RE_ZONE); if (z) return { ok: true, raison: `zone sensible (${z[0]})` };
  return { ok: false, raison: `deuxième avis réservé aux gros chantiers (≥ ${reglages.seuil_lignes} lignes estimées, ≥ ${reglages.seuil_fichiers} fichiers, ou garde / sécurité / noyau / accords / déploiement) : ici ${l} ligne(s), ${f} fichier(s). Indique ampleur.lignes_estimees et ampleur.fichiers si le chantier est gros.` };
}
// Moteurs qu'un agent peut demander (03/12, audit) : noms connus seulement, un par famille, jamais celui du demandeur.
export const MOTEURS_AVIS = { codex: CODEX_RELECTEUR, gemini: 'antigravity:', claude: 'claude:', qwen: 'lmstudio:', local: 'lmstudio:' };
/** Filtre les moteurs demandés : noms de MOTEURS_AVIS seulement, un par famille, hors famille du demandeur. Pur. → { sels, ecartes } */
export function filtrerMoteursAvis(noms = [], { demandeur = 'claude' } = {}) {
  const famDem = familleDe(selectionDe(demandeur) || 'claude:') || 'claude';
  const sels = [], ecartes = [], vues = new Set();
  for (const n of (Array.isArray(noms) ? noms : [])) {
    const k = String(n ?? '').trim().toLowerCase();
    const sel = Object.hasOwn(MOTEURS_AVIS, k) ? MOTEURS_AVIS[k] : null;
    if (!sel) { ecartes.push(`${String(n).slice(0, 40)} (inconnu)`); continue; }
    const f = familleDe(sel);
    if (f === famDem) { ecartes.push(`${k} (moteur du demandeur)`); continue; }
    if (vues.has(f)) continue;
    vues.add(f); sels.push(sel);
  }
  return { sels, ecartes };
}
const lireAvis = t => { const m = [...sansGras(t).matchAll(/AVIS\s*:\s*\**\s*(FAVORABLE|R[ÉE]SERV[ÉE]E?)([^\n]*)/gi)].at(-1); return m ? { avis: /^FAV/i.test(m[1]) ? 'favorable' : 'reserve', raison: String(m[2] || '').replace(/^\s*[—–:-]\s*/, '').trim().slice(0, 300) } : { avis: null }; };
/**
 * Deuxième avis : moteurs en parallèle (Codex et Gemini par défaut), en lecture seule ; synthèse = points fusionnés
 * (dédoublonnés, tous gardés ; isolés « à vérifier »). Quota d'Évolution dépassé → un seul moteur (mode réduit, tracé).
 */
export function createDeuxiemeAvis({ appeler, reglages = () => ({}), quota = () => ({ depasse: false }), classement = null, journal = () => {} }) {
  return async function demander({ sujet = '', texte = '', moteurs = null, ampleur = {}, thread_id = null, project_id = null, demandeur = 'claude' } = {}) {
    const r = reglagesDeuxiemeAvis(reglages());
    if (!r.actif) return { ok: false, refus: 'deuxième avis coupé (jacquard.yaml › evolution.deuxieme_avis.actif)' };
    if (!String(texte).trim()) return { ok: false, refus: 'texte vide : donne le plan ou l’analyse à relire' };
    const g = estGrosChantier({ sujet, texte, ampleur }, r);
    if (!g.ok) return { ok: false, refus: g.raison };
    const filtre = filtrerMoteursAvis(Array.isArray(moteurs) && moteurs.length ? moteurs : r.moteurs, { demandeur });
    let sels = filtre.sels.slice(0, 3);
    if (!sels.length) return { ok: false, refus: `moteurs : codex, gemini, claude ou qwen, autres que le tien${filtre.ecartes.length ? ` (écartés : ${filtre.ecartes.join(', ')})` : ''}` };
    const raisons = [`gros chantier : ${g.raison}`, ...(filtre.ecartes.length ? [`moteurs écartés : ${filtre.ecartes.join(', ')}`] : [])];
    let mode = 'complet';
    // Quota mesuré au moment de l'appel (pas un état figé du dernier passage) ; mesure en échec = dépassée (mode réduit).
    let q = {}; try { q = quota() || {}; } catch { q = { depasse: true }; }
    if (q.depasse && sels.length > 1) { mode = 'reduit'; raisons.push(`part de quota d'Évolution dépassée : un seul moteur (${sels[0]})`); sels = sels.slice(0, 1); journal(`Deuxième avis en mode réduit (quota) : ${sels[0]}`); }
    const prompt = `# Sujet : ${String(sujet).slice(0, 300)}\n\n${String(texte).slice(0, r.max_caracteres)}${String(texte).length > r.max_caracteres ? '\n… (tronqué)' : ''}\n\nDonne ton avis selon tes consignes.`;
    const res = await Promise.all(sels.map(async s => {
      let x; try { x = await appeler({ selection: s, systeme: SYSTEME_AVIS, prompt, effort: r.effort, delai_s: r.delai_s, run: { thread_id, project_id, kind: 'deuxieme_avis' } }); } catch (e) { x = { ok: false, raison: e.message }; }
      if (!x.ok) return { moteur: s, statut: 'indisponible', raison: x.raison, debut: x.debut, fin: x.fin };
      const a = lireAvis(x.texte);
      return { moteur: s, statut: 'ok', avis: a.avis, raison: a.raison, points: lireRemarques(x.texte), texte: String(x.texte).trim().slice(0, 8000), modele_exact: x.modele_exact, preuve_modele: x.preuve_modele, debut: x.debut, fin: x.fin };
    }));
    const fusion = fusionnerRemarques(res.filter(x => x.statut === 'ok').map(x => ({ moteur: x.moteur, remarques: x.points })));
    const ret = retenuesParMoteur(fusion);
    try { enregistrerContributions(classement, { tache: 'deuxieme_avis', thread_id, project_id, source: 'deuxieme-avis', contributions: res.map(x => ({ moteur: x.moteur, modele_exact: x.modele_exact, statut: x.statut, remarques: (ret[x.moteur] || []).length })) }); } catch {}
    return { ok: res.some(x => x.statut === 'ok'), mode, raisons, avis: res.map(({ points, ...x }) => x),
      synthese: fusion.map(x => ({ point: x.texte, moteurs: x.moteurs, commun: x.commune, a_verifier: x.a_verifier })),
      note: 'Synthèse = points de tous les moteurs, dédoublonnés ; un point « a_verifier » (un seul moteur) se vérifie dans le code avant d’être suivi.' };
  };
}
