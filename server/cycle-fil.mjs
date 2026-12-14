// Cycle de vie d'un fil (lot E, 30/11), comme les projets Claude Code que l’utilisateur trouve meilleurs en pratique :
//  - TITRE = le BUT du fil (verbe + objet, 3 à 6 mots) : posé dès le premier message (titreParBut, sans modèle), puis
//    affiné par l'agent (plan_du_fil, action « titre ») et changé s'il change de but ;
//  - RÉSOLU tout seul : à la fin d'un tour « terminé », si le fil n'attend plus rien (aucune demande ouverte, aucun
//    réveil programmé, aucun sous-fil au travail, pas de question dans sa réponse) → threads.resolu_le ; il se ROUVRE dès
//    qu'un nouveau tour commence (L’utilisateur écrit dedans, un réveil, un message d'un autre fil) ;
//  - UNE LIGNE PAR FIL dans la conversation principale quand il finit ou se bloque (« Fil « X » : résultat en une
//    phrase »), rangée sans réveiller le coordinateur ; les lignes d'affilée sont regroupées dans UN message (la ligne
//    d'un même fil est remplacée), pour ne pas noyer la conversation. Les fils lancés par la conversation principale
//    n'en ont pas : leur compte rendu lui revient déjà (relais de l'orchestration).
import { statutFinTour } from './statut-tour.mjs';

// ---------------------------------------------------------------- Titre par le but
const IMPERATIFS = {
  crée: 'Créer', cree: 'Créer', fais: 'Faire', écris: 'Écrire', ecris: 'Écrire', corrige: 'Corriger', ajoute: 'Ajouter', cherche: 'Chercher',
  trouve: 'Trouver', vérifie: 'Vérifier', verifie: 'Vérifier', lis: 'Lire', relis: 'Relire', résume: 'Résumer', resume: 'Résumer', prépare: 'Préparer',
  prepare: 'Préparer', rédige: 'Rédiger', redige: 'Rédiger', liste: 'Lister', compare: 'Comparer', analyse: 'Analyser', lance: 'Lancer', mets: 'Mettre',
  range: 'Ranger', envoie: 'Envoyer', regarde: 'Regarder', calcule: 'Calculer', traduis: 'Traduire', explique: 'Expliquer', teste: 'Tester',
  installe: 'Installer', répare: 'Réparer', repare: 'Réparer', supprime: 'Supprimer', renomme: 'Renommer', déplace: 'Déplacer', deplace: 'Déplacer',
  génère: 'Générer', genere: 'Générer', propose: 'Proposer', organise: 'Organiser', convertis: 'Convertir', télécharge: 'Télécharger',
  telecharge: 'Télécharger', ouvre: 'Ouvrir', donne: 'Donner', montre: 'Montrer', termine: 'Terminer', finis: 'Finir', nettoie: 'Nettoyer',
  compte: 'Compter', choisis: 'Choisir', planifie: 'Planifier', réserve: 'Réserver', reserve: 'Réserver', imprime: 'Imprimer', dessine: 'Dessiner',
  implémente: 'Implémenter', implemente: 'Implémenter', refais: 'Refaire', reprends: 'Reprendre', continue: 'Continuer', aide: 'Aider',
  rappelle: 'Rappeler', programme: 'Programmer', note: 'Noter', écoute: 'Écouter', mesure: 'Mesurer', optimise: 'Optimiser', améliore: 'Améliorer',
  ameliore: 'Améliorer', documente: 'Documenter', audite: 'Auditer', simplifie: 'Simplifier', remplis: 'Remplir', complète: 'Compléter',
  complete: 'Compléter', mets_a_jour: 'Mettre à jour', publie: 'Publier', sauvegarde: 'Sauvegarder', configure: 'Configurer', règle: 'Régler',
  extrais: 'Extraire', classe: 'Classer', trie: 'Trier', estime: 'Estimer', évalue: 'Évaluer', evalue: 'Évaluer', synthétise: 'Synthétiser',
};
const INFINITIF = /^(cr[ée]er|faire|[ée]crire|corriger|ajouter|chercher|trouver|v[ée]rifier|lire|relire|r[ée]sumer|pr[ée]parer|r[ée]diger|lister|comparer|analyser|lancer|mettre|ranger|envoyer|regarder|calculer|traduire|expliquer|tester|installer|r[ée]parer|supprimer|renommer|d[ée]placer|g[ée]n[ée]rer|proposer|organiser|convertir|t[ée]l[ée]charger|ouvrir|donner|montrer|terminer|finir|nettoyer|compter|choisir|planifier|r[ée]server|imprimer|dessiner|impl[ée]menter|refaire|reprendre|continuer|aider|rappeler|programmer|noter|mesurer|optimiser|am[ée]liorer|documenter|auditer|simplifier|remplir|compl[ée]ter|publier|sauvegarder|configurer|r[ée]gler|extraire|classer|trier|estimer|[ée]valuer|synth[ée]tiser|coder|r[ée]pondre|construire|d[ée]ployer|automatiser|nommer|relancer|appeler|r[ée]viser|apprendre)$/i;
const POLITESSE = /^(?:(?:bonjour|salut|hello|coucou|ok|bon|alors|jacquard|jacquard|gervais|stp|s'il te pla[iî]t|svp|essai du banc|sois bref|merci)(?=$|[\s,.!:;-])[\s,.!:;-]*)+/i;
const AMORCES = /^(?:(?:est-ce que |est ce que )?(?:tu )?(?:peux|pourrais|pourras|veux|voudrais)(?:-tu| tu)?\s+|(?:j'aimerais|je voudrais|je veux|il faudrait|il faut|faudrait|merci de|peux-tu|pourrais-tu)\s+(?:que tu\s+)?)/i;
const PETITS_FIN = new Set(['de', 'du', 'des', 'le', 'la', 'les', 'un', 'une', 'et', 'ou', 'à', 'a', 'au', 'aux', 'en', 'pour', 'avec', 'sur', 'dans', 'par', 'qui', 'que', 'mon', 'ma', 'mes', 'ton', 'ta', 'tes', 'son', 'sa', 'ses', 'ce', 'cet', 'cette', 'l', 'd']);
// Impératif (« crée ») ou 2e personne (« tu crées », « que tu résumes ») → infinitif (« Créer »).
const imperatif = w => { const v = String(w || '').toLowerCase().replace(/[,.]+$/, '').replace(/-(moi|nous|le|la|les|lui)$/, ''); return IMPERATIFS[v] || (/es$/.test(v) ? IMPERATIFS[v.slice(0, -1)] : null) || null; };
const majuscule = s => s ? s[0].toUpperCase() + s.slice(1) : s;
const mots = s => String(s || '').replace(/[«»"“”`*_#>]/g, ' ').split(/\s+/).filter(Boolean);
// Le but s'arrête à la première liaison (« et », « puis », « pour »…) dès qu'il a 3 mots : « Lire le fichier notes.txt ».
// Mot qui suit un verbe sans en être l'objet (fiche 74106fa64912, 06/12 : « Faire si on renforce un peu »).
const SANS_OBJET = /^(si|on|comme|quand|ça|ca|c'est|il|elle|je|j'|tu|nous|vous|pas|plus|mieux|gaffe|attention|vite|bien)[,.!?]*$/i;
// Travaux nommés, pour un titre quand la demande n'a pas de verbe d'action utilisable.
const TRAVAUX = /^(l'|d')?(audit|rapport|pr[ée]sentation|analyse|comparatif|comparaison|r[ée]sum[ée]|synth[èe]se|recherche|devis|courrier|lettre|cv|tableau|budget|bilan|inventaire|planning)s?[,.!?]*$/i;
const ARTICLES = /^(un|une|le|la|les|mon|ma|mes|ce|cet|cette|ton|ta|tes|notre|nos)$/i;
const LIAISONS = new Set(['et', 'puis', 'pour', 'avec', 'afin', 'car', 'mais', 'ensuite', 'qui', 'que', 'quand', 'si']);
function couper(ws, max = 6) {
  const verbeMots = String(ws[0] || '').split(' ').length; // « Mettre à jour » compte pour 3 mots
  let l = ws.slice(0, Math.max(2, max - verbeMots + 1)).map(w => w.replace(/[,;:.!?)(]+$/g, ''));
  const k = l.findIndex((w, i) => i >= 2 && LIAISONS.has(w.toLowerCase()));
  if (k > 0) l = l.slice(0, k);
  while (l.length > 2 && PETITS_FIN.has(l.at(-1).toLowerCase().replace(/^[ld]'/, ''))) l.pop();
  return l.filter(Boolean).join(' ');
}
/** Titre court qui dit le BUT d'une demande (verbe à l'infinitif + objet, 3 à 6 mots), sans appel de modèle. */
export function titreParBut(texte, { max = 6 } = {}) {
  const brut = String(texte || '').replace(/\s+/g, ' ').trim();
  if (!brut || !brut.replace(POLITESSE, '').trim()) return 'Nouveau fil';
  const phrases = brut.split(/(?<=[.!?;:])\s+|\s+\d\)\s+|\s+-\s+/).map(p => p.replace(POLITESSE, '').replace(AMORCES, '').trim()).filter(p => p.length > 1);
  for (const p of phrases) {
    const ws = mots(p);
    // Un verbe suivi d'un mot qui n'est pas un objet (« fais si on renforce… ») ne donne pas de but : verbe suivant.
    const k = ws.findIndex((w, i) => i < 4 && (INFINITIF.test(w.replace(/[,.]+$/, '')) || imperatif(w)) && !SANS_OBJET.test(ws[i + 1] || ''));
    if (k < 0) continue;
    const v = ws[k].toLowerCase().replace(/[,.]+$/, '').replace(/-(moi|nous|le|la|les|lui)$/, '');
    let verbe = imperatif(v) || majuscule(v);
    let reste = ws.slice(k + 1);
    if (v === 'mets' && /^(à|a)$/i.test(reste[0] || '') && /^jour/i.test(reste[1] || '')) { verbe = 'Mettre à jour'; reste = reste.slice(2); }
    const t = couper([verbe, ...reste], max);
    if (mots(t).length >= 2) return t.slice(0, 60);
  }
  // Pas de verbe d'action utilisable, mais un travail nommé (« …un audit de la situation crypto ») : « Faire un audit de… ».
  const tous = mots(brut), j = tous.findIndex(w => TRAVAUX.test(w));
  if (j >= 0 && !/\?/.test(brut)) { // une question (« où en est le rapport ? ») garde ses premiers mots
    const debut = j > 0 && ARTICLES.test(tous[j - 1]) ? j - 1 : j;
    const t = couper(['Faire', ...tous.slice(debut)], max);
    if (mots(t).length >= 3) return t.slice(0, 60);
  }
  // Sinon (question, constat) : les premiers mots de la première phrase.
  const p0 = phrases[0] || brut;
  return majuscule(couper(mots(p0), max)).slice(0, 60) || 'Nouveau fil';
}
/** Titre acceptable pour un fil : 2 à 8 mots, 60 caractères au plus, pas une phrase entière. */
export function titreValide(t) {
  const s = String(t || '').trim(), n = mots(s).length;
  return n >= 2 && n <= 8 && s.length <= 60 && !/[\n]/.test(s);
}

// ---------------------------------------------------------------- Ligne de résumé
/** Première phrase utile d'une réponse (le résultat), sans mise en forme, 180 caractères au plus. */
// sauter : nombre de messages d'avancement en tête de la réponse (meta.parole.avancement) : le résultat vient après.
export function phraseResultat(contenu, { sauter = 0 } = {}) {
  let c = String(contenu || '');
  if (sauter > 0) { const par = c.split(/\n\s*\n/); if (par.length > sauter) c = par.slice(sauter).join('\n\n'); }
  const lignes = c.split('\n').map(l => l.replace(/^\s*(#{1,6}\s*|[-*>]\s+|\d+[.)]\s+)/, '').replace(/[*_`]/g, '').trim())
    .filter(l => l && !/^(statut|bilan)\s*[:：]/i.test(l) && !/^[-=|\s]+$/.test(l) && !/^!\[/.test(l) && !/^(✓|⚠|⏸|⏹|↔)\s/.test(l));
  const t = (lignes[0] || '').replace(/\s+/g, ' ');
  const p = (t.match(/^.{12,}?[.!?](?=\s|$)/) || [t])[0];
  return p.length > 180 ? p.slice(0, 177).replace(/\s+\S*$/, '') + '…' : p;
}
/** « Fil « titre » : phrase » (+ état quand ce n'est pas un résultat), avec le lien du fil. */
export function ligneFil({ titre, etat = 'fini', phrase = '', lien = null, demande = null }) {
  const nom = `Fil « ${String(titre || 'sans titre').slice(0, 70)} »`;
  const ph = String(phrase || '').trim();
  const corps = etat === 'bloque' ? `bloqué, attend ta réponse${demande ? ` (Q${demande.id} : ${String(demande.titre || '').slice(0, 120)})` : ''}${ph && !demande ? ` — ${ph}` : ''}`
    : etat === 'attend' ? `en attente d'un réveil (condition ou heure)${ph ? ` — ${ph}` : ''}`
    : etat === 'de_cote' ? `mis de côté${ph ? ` — ${ph}` : ''}`
    : etat === 'pas_fini' ? `pas fini — ${ph || 'voir le fil'}`
      : etat === 'echec' ? `échec — ${ph || 'voir le fil'}`
        : etat === 'interrompu' ? `interrompu — ${ph || 'voir le fil'}`
          : ph || 'fini';
  return `${nom} : ${corps}${lien ? ` — [ouvrir](${lien})` : ''}`;
}

// ---------------------------------------------------------------- Résolu ?
/**
 * Raisons pour lesquelles un fil n'est PAS résolu à la fin d'un tour (liste vide = résolu).
 * statut : statutFinTour ; demandes : demandes ouvertes du fil ; reveils : réveils en attente ; enfants : sous-fils au
 * travail ou en file ; enCours : un tour tourne (ou part) ; question : sa réponse finit par une question.
 */
// planRestant : étapes du plan du fil pas encore cochées (01/12, chien de garde : un fil qui a encore du travail prévu n'est
// pas « résolu » ; il est relancé s'il reste au repos).
export function raisonsNonResolu({ statut, demandes = 0, reveils = 0, enfants = 0, enCours = false, question = false, deCote = false, planRestant = 0 } = {}) {
  const r = [];
  if (enCours) r.push('un tour est en cours');
  if (!statut || statut.suite) r.push('une suite automatique est partie');
  else if (statut.statut !== 'termine') r.push(`tour ${statut.titre.toLowerCase()}`);
  if (demandes) r.push(`${demandes} demande(s) ouverte(s)`);
  if (reveils) r.push(`${reveils} réveil(s) programmé(s)`);
  if (enfants) r.push(`${enfants} sous-fil(s) au travail`);
  if (question) r.push('sa réponse pose une question');
  if (deCote) r.push('mis de côté');
  if (planRestant) r.push(`${planRestant} étape(s) du plan pas encore faite(s)`);
  return r;
}
/**
 * Titre trop long (point 25 Astrolab, 07/12) : plus de 60 caractères → coupé à la fin d'un mot, « … » ajouté, au lieu d'être
 * refusé (un agent perdait un appel, et parfois le titre). Plus de 8 mots → les 8 premiers. Pur.
 */
export function raccourcirTitre(t, max = 60) {
  let s = String(t || '').replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  let coupe = false;
  const m = s.split(' ');
  if (mots(s).length > 8) { s = m.slice(0, 8).join(' '); coupe = true; }
  if (s.length > max) { const c = s.slice(0, max - 1); const i = c.lastIndexOf(' '); s = (i >= max / 2 ? c.slice(0, i) : c).replace(/[\s,;:–—-]+$/, ''); coupe = true; }
  return coupe ? `${s}…` : s;
}
/** Titre du fil changé par l'agent (plan_du_fil, action « titre ») : contrôlé (2 à 8 mots), raccourci s'il est trop long. */
export function titrerFil({ db, runner }, id, titre) {
  const brut = String(titre || '').replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const s = raccourcirTitre(brut);
  const raccourci = s !== brut;
  const t = db.getThread(id); if (!t) return { error: 'fil introuvable' };
  // 08/12 (Pilote Astrolab) : un Pilote qui donne un titre n'est pas une erreur ; son nom reste, le reste de l'appel s'applique.
  if (t.kind === 'coordinateur') return { ok: true, inchange: true, titre: t.title, info: 'Titre inchangé : la conversation principale et les Pilotes gardent leur nom (inutile de redonner un titre).' };
  if (t.titre_manuel || (t.titre_manuel == null && t.title !== 'Nouveau fil')) return { ok: true, inchange: true, titre: t.title, info: 'Le titre existant est conservé.' };
  if (!titreValide(s)) return { error: 'titre : le BUT du fil en 3 à 6 mots (verbe + objet, ex. « Corriger la page Réglages »), 60 caractères au plus' };
  const th = db.updateThread(id, { title: s });
  runner.emit?.({ type: 'thread', thread: th });
  return { ok: true, titre: s, info: raccourci ? `Titre du fil mis à jour, raccourci à 60 caractères : « ${s} ».` : 'Titre du fil mis à jour.', ...(raccourci ? { raccourci: true } : {}) };
}
const finitParQuestion = c => { const l = String(c || '').trim().split('\n').map(x => x.trim()).filter(Boolean); return /\?\s*\**\s*$/.test(l.at(-1) || ''); };

export function createCycleFil({ db, runner, lienFil = (p, t) => `#/p/${encodeURIComponent(p)}/t/${t}`, archiver = () => {}, attenteMs = 1500, exclure = () => false }) {
  const R = db.raw;
  const cols = R.prepare(`PRAGMA table_info(threads)`).all().map(c => c.name);
  if (!cols.includes('resolu_le')) R.exec(`ALTER TABLE threads ADD COLUMN resolu_le TEXT`);
  if (!cols.includes('de_cote_jusqua')) R.exec(`ALTER TABLE threads ADD COLUMN de_cote_jusqua TEXT`);
  const metaDe = m => { try { return typeof m?.meta === 'string' ? JSON.parse(m.meta || '{}') || {} : m?.meta || {}; } catch { return {}; } };
  const principalDe = t => { const racine = db.ancestors(t.project_id)[0]?.id || 'jacquard'; try { return db.coordinatorThread(racine); } catch { return null; } };
  const n = (sql, ...a) => { try { return R.prepare(sql).get(...a)?.n || 0; } catch { return 0; } };
  const dernierEtat = new Map(); // fil -> état de sa dernière ligne (fini, bloque, attend…)
  const enFile = id => n(`SELECT COUNT(*) n FROM orch_file WHERE thread_id = ?`, id);

  /** Une ligne dans la conversation principale, sans la réveiller ; regroupée avec les lignes d'avant si rien n'a été dit depuis. */
  function ecrireLigne(t, ligne) {
    const pr = principalDe(t);
    if (!pr || pr.id === t.id) return null;
    const der = R.prepare(`SELECT * FROM messages WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(pr.id);
    const md = metaDe(der);
    const recent = der && Date.now() - Date.parse(der.created_at || 0) < 12 * 3600e3;
    if (der && md.resumes_fils && recent) {
      const l = { ...md.resumes_fils };
      delete l[t.id]; l[t.id] = ligne; // la ligne du fil passe en dernier (la plus récente)
      const contenu = Object.values(l).join('\n');
      R.prepare(`UPDATE messages SET content = ?, meta = ? WHERE id = ?`).run(contenu, JSON.stringify({ ...md, resumes_fils: l }), der.id);
      runner.emit({ type: 'message_maj', thread_id: pr.id, project_id: pr.project_id, id: der.id });
      return { message: der.id, regroupe: true };
    }
    const m = db.addMessage({ thread_id: pr.id, role: 'user', author: 'jacquard', content: ligne, meta: { automatique: true, action: false, resumes_fils: { [t.id]: ligne } } });
    try { archiver(m, pr); } catch {}
    runner.emit({ type: 'message', thread_id: pr.id, project_id: pr.project_id, message: m });
    return { message: m.id, regroupe: false };
  }
  // Fils concernés par la ligne : fils ordinaires (pas une conversation de coordinateur, pas une tâche), hors incognito,
  // et pas lancés par la conversation principale elle-même (leur compte rendu lui est déjà relayé).
  // exclure(id) : fil qui ne s'annonce pas (le bot Jacquard, server/bot.mjs : il parle à l’utilisateur, pas au coordinateur).
  function concerne(t) {
    if (!t || t.kind !== 'fil' || t.incognito) return false;
    try { if (exclure(t.id)) return false; } catch {}
    const pr = principalDe(t);
    return !!pr && t.parent_thread_id !== pr.id;
  }

  /** État du fil à la fin d'un tour : { resolu, raisons, etat, ligne }. Ne change rien. */
  function etatFin(id) {
    const t = db.getThread(id);
    if (!t || t.kind === 'coordinateur') return null;
    const der = R.prepare(`SELECT content, meta FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`).get(id);
    if (!der) return null;
    const st = statutFinTour(der);
    let dem = []; try { dem = R.prepare(`SELECT id, titre, type, detail FROM demandes WHERE thread_id = ? AND statut = 'ouverte' ORDER BY id`).all(id); } catch {}
    // Carte de décision NON bloquante (le fil a continué sur l'option recommandée) : une question reste ouverte (pas résolu),
    // mais le fil n'est pas « bloqué ». Toutes les autres demandes (accord, question, relecture…) bloquent.
    const nonBloquante = d => { if (d.type !== 'choix') return false; try { const mid = JSON.parse(d.detail || '{}').message; const mm = mid && R.prepare(`SELECT meta FROM messages WHERE id = ?`).get(mid); return !metaDe(mm).choix?.attend; } catch { return false; } };
    const bloquantes = dem.filter(d => !nonBloquante(d)), ouvertes = dem.filter(nonBloquante);
    const rv = n(`SELECT COUNT(*) n FROM rappels WHERE thread_id = ? AND fait = 0`, id);
    const enfants = R.prepare(`SELECT id FROM threads WHERE parent_thread_id = ?`).all(id).filter(x => runner.running.has(x.id) || enFile(x.id)).length;
    const question = finitParQuestion(der.content);
    const deCote = !!(t.de_cote_jusqua && Date.parse(t.de_cote_jusqua) > Date.now());
    let planRestant = 0; try { const pl = runner.planFil?.lire?.(id); if (pl) planRestant = pl.total - pl.faits; } catch {}
    const raisons = raisonsNonResolu({ statut: st, demandes: dem.length, reveils: rv, enfants, enCours: runner.running.has(id) || !!enFile(id), question, deCote, planRestant });
    const etat = bloquantes.length || (question && st.statut === 'termine') ? 'bloque' : deCote ? 'de_cote' : rv && st.statut === 'termine' ? 'attend' : planRestant && st.statut === 'termine' ? 'pas_fini' : st.statut === 'termine' ? 'fini' : st.statut;
    const derniere = String(der.content || '').trim().split('\n').map(x => x.replace(/[*_`]/g, '').trim()).filter(Boolean).at(-1) || '';
    let phrase = question && !bloquantes.length ? derniere.slice(0, 180) : phraseResultat(der.content, { sauter: Number(metaDe(der).parole?.avancement) || 0 }) || st.ligne;
    if (!bloquantes.length && ouvertes.length) phrase = `${phrase} (question ouverte Q${ouvertes[0].id} : le fil a continué sur l'option recommandée)`;
    return { t, st, resolu: raisons.length === 0, raisons, etat, demande: bloquantes[0] || null, phrase, suite: st.suite };
  }

  /** Fin de tour (appelée à la fin de chaque tour, après un court délai) : résolu ou non, et la ligne pour le coordinateur. */
  function finDeTour(id, { long = true } = {}) {
    const e = etatFin(id);
    if (!e || e.suite || runner.running.has(id)) return null;
    const { t } = e;
    const vientDeResoudre = e.resolu && !t.resolu_le;
    if (vientDeResoudre) {
      R.prepare(`UPDATE threads SET resolu_le = ? WHERE id = ?`).run(new Date().toISOString(), id);
      runner.emit({ type: 'thread', thread: db.getThread(id) });
      runner.logActivity?.({ project_id: t.project_id, thread_id: id, agent: 'jacquard', texte: 'Fil résolu : travail fini, il n\'attend plus rien (il se rouvre si tu écris dedans)' });
    }
    let ligne = null;
    // Une ligne quand le fil finit (résolu), se bloque, ou change d'état ; pas pour chaque réponse courte d'un échange que
    // l’utilisateur suit en direct (banc réel du 30/11 : des tours de 15 s ne donnaient aucune ligne, le fil fini passait inaperçu).
    const change = dernierEtat.get(id) !== e.etat;
    if (concerne(t) && (long || vientDeResoudre || change || e.etat === 'bloque' || e.etat === 'echec')) {
      dernierEtat.set(id, e.etat);
      ligne = ligneFil({ titre: t.title, etat: e.etat, phrase: e.phrase, lien: lienFil(t.project_id, t.id), demande: e.demande });
      ecrireLigne(t, ligne);
    }
    return { resolu: e.resolu, raisons: e.raisons, etat: e.etat, ligne };
  }
  /** Un tour commence (L’utilisateur écrit, réveil, message d'un autre fil) : le fil n'est plus résolu ni mis de côté. */
  function rouvrir(id) {
    const t = db.getThread(id);
    if (!t || (!t.resolu_le && !t.de_cote_jusqua)) return false;
    R.prepare(`UPDATE threads SET resolu_le = NULL, de_cote_jusqua = NULL WHERE id = ?`).run(id);
    runner.emit({ type: 'thread', thread: db.getThread(id) });
    return true;
  }
  /** Un fil se bloque en plein tour (accord demandé) : sa ligne dans la conversation principale. */
  function bloque(id, demande) {
    const t = db.getThread(id);
    if (!concerne(t)) return null;
    const ligne = ligneFil({ titre: t.title, etat: 'bloque', lien: lienFil(t.project_id, t.id), demande });
    ecrireLigne(t, ligne);
    return ligne;
  }
  const titrer = (id, titre) => titrerFil({ db, runner }, id, titre);
  /** Fin de tour, après le délai (les messages en file et les suites automatiques partent d'abord). */
  function planifier(id, o = {}) { const m = setTimeout(() => { try { finDeTour(id, o); } catch (e) { console.error('cycle du fil', e.message); } }, attenteMs); m.unref?.(); }

  /**
   * Rattrapage (01/12, au démarrage) : les fils finis AVANT le lot E n'ont jamais eu de fin de tour qui les résolve ; ils
   * restaient « inactifs » dans le panneau de droite (18 dans le Pilote Évolution). Même règle que finDeTour (rien d'ouvert :
   * aucune demande, aucun réveil, aucun sous-fil au travail, pas de question, dernier tour « terminé »), sans ligne au
   * coordinateur. resolu_le = date du dernier message. Réversible comme tout fil résolu : il se rouvre au prochain tour.
   * Rend les id résolus.
   */
  function rattraper({ limite = 3000 } = {}) {
    let l = [];
    try { l = R.prepare(`SELECT id FROM threads WHERE resolu_le IS NULL AND COALESCE(archive, 0) = 0 AND kind = 'fil' ORDER BY updated_at DESC LIMIT ?`).all(limite); } catch { return []; }
    const faits = [];
    for (const { id } of l) {
      if (runner.running?.has?.(id) || enFile(id)) continue;
      let e; try { e = etatFin(id); } catch { continue; }
      if (!e || !e.resolu || e.suite) continue;
      const le = R.prepare(`SELECT MAX(created_at) le FROM messages WHERE thread_id = ?`).get(id)?.le || new Date().toISOString();
      if (R.prepare(`UPDATE threads SET resolu_le = ? WHERE id = ? AND resolu_le IS NULL`).run(le, id).changes) faits.push(id);
    }
    if (faits.length) {
      for (const id of faits.slice(0, 200)) { try { runner.emit?.({ type: 'thread', thread: db.getThread(id) }); } catch {} }
      try { runner.logActivity?.({ agent: 'jacquard', texte: `Rattrapage : ${faits.length} fil(s) déjà finis marqués résolus (ils se rouvrent si tu écris dedans)` }); } catch {}
    }
    return faits;
  }

  return { finDeTour, planifier, rouvrir, bloque, titrer, etatFin, ecrireLigne, concerne, rattraper };
}
