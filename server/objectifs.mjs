// Objectifs longs (lot B, audit du 06/12 : « comme Muse et /goal ») : l’utilisateur donne un objectif sur des semaines
// (« courir un semi-marathon au printemps 2027 », « reprendre le sport ») ; Jacquard le garde comme un objet suivi.
//
// Données (base de Jacquard, source de vérité) :
//   objectifs          titre, pourquoi, échéance, état (actif | pause | atteint | abandonne), projet lié, niveau N1/N2/N3 ;
//   objectif_jalons    titre, échéance, critère vérifiable, état (ouvert | atteint | abandonne), preuve ;
//   objectif_journal   avancement daté (ajout seul).
// Copie lisible : Suivi/objectifs/<slug>.md (N3 : Suivi/_prive/objectifs/<slug>.md, seul endroit permis pour le privé),
// réécrite à chaque changement. Suivi plutôt que memoire/ d'un projet : un objectif traverse les projets (un stage touche
// Études, Candidatures, Travail) et Suivi tient déjà ce que fait l’utilisateur (journal, profil, candidatures).
//
// Création : interface (#/objectifs) ou commande « /objectif … » tapée par l’utilisateur dans un fil (aucun outil d'agent
// nouveau : rien à apprendre au garde). Un agent qui veut en proposer un dépose un geste (demander_a_utilisateur) dont le lien
// #/dire/%2Fobjectif… préremplit la commande.
// Plan : un moteur propose des jalons (celui du fil d'origine, sinon le réglage), puis un AUTRE moteur fait le
// contradicteur (failles + plan corrigé), effort bas, sans outil. Le plan est une PROPOSITION : « En attente de toi » ;
// rien n'est appliqué sans le clic de l’utilisateur. Pas de modèle pour un objectif N3 ni pour un projet sensible.
// Boucle « jusqu'à atteint » : un jalon ne passe à « atteint » qu'avec une preuve citée (lien, fichier, fait vérifiable) ;
// l'objectif ne passe à « atteint » que si tous ses jalons sont atteints ou écartés. Sinon il reste ouvert et le bilan le dit.
// Bilan hebdomadaire (dimanche 19:00, réglable) : UNE entrée « En attente de toi » par objectif actif, une notification sans
// contenu ; passages notés dans veilleur_passages (préfixe « objectifs: »), comme le veilleur (server/veilleur.mjs).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parisDe, creneauxDus, lireJson, texteSur } from './veilleur.mjs';

export const ETATS = { actif: 'Actif', pause: 'En pause', atteint: 'Atteint', abandonne: 'Abandonné' };
export const ETATS_JALON = { ouvert: 'Ouvert', atteint: 'Atteint', abandonne: 'Écarté' };
export const NIVEAUX = ['N1', 'N2', 'N3'];
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateOk = d => DATE.test(String(d || '')) && !isNaN(new Date(`${d}T12:00:00Z`));
const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const slugDe = (titre, id) => `${norm(titre).replace(/ /g, '-').slice(0, 50).replace(/-+$/, '') || 'objectif'}-${id}`;
const courtDate = d => d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';

export function reglagesObjectifs(r = {}) {
  const b = r.bilan || {};
  const heure = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.heure || '').padStart(5, '0')) ? String(b.heure).padStart(5, '0') : '19:00';
  return {
    actif: r.actif !== false && process.env.JACQUARD_OBJECTIFS !== '0' && (!process.env.JACQUARD_TEST_DIR || process.env.JACQUARD_OBJECTIFS === '1'),
    bilan_jour: JOURS.includes(String(b.jour || '').toLowerCase()) ? String(b.jour).toLowerCase() : 'dimanche',
    bilan_heure: heure,
    rattrapage_h: Number.isFinite(Number(b.rattrapage_h)) ? Math.max(0, Math.min(24, Number(b.rattrapage_h))) : 4,
    plan_auto: r.plan_auto !== false,
    plan_modeles: Array.isArray(r.plan_modeles) && r.plan_modeles.length ? r.plan_modeles.map(String) : ['claude:sonnet', 'antigravity:flash', 'claude:haiku'],
    contradicteurs: Array.isArray(r.contradicteurs) && r.contradicteurs.length ? r.contradicteurs.map(String) : ['antigravity:flash', 'codex:', 'claude:haiku'],
    jalons_max: 8,
    delai_s: Number(r.delai_s) > 0 ? Math.min(600, Number(r.delai_s)) : 180,
  };
}

/** « /objectif reprendre le sport — pour la santé d'ici 2027-03-01 » → { titre, pourquoi, echeance }. */
export function lireCommande(texte) {
  let s = String(texte || '').replace(/^\/objectif\b\s*/i, '').trim();
  let echeance = null;
  const m = s.match(/\s*(?:,\s*)?\b(?:d['’]ici (?:le |au )?|avant (?:le )?|pour le |échéance\s*:?\s*)(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/i);
  if (m) {
    const v = m[1].includes('/') ? m[1].split('/').reverse().map((x, i) => i ? x.padStart(2, '0') : x).join('-') : m[1];
    if (dateOk(v)) { echeance = v; s = (s.slice(0, m.index) + s.slice(m.index + m[0].length)).trim(); }
  }
  let pourquoi = null;
  const p = s.split(/\s+(?:—|--|parce que|car)\s+/i);
  if (p.length > 1) { s = p[0].trim(); pourquoi = p.slice(1).join(' ').trim() || null; }
  return { titre: s.replace(/[.\s]+$/, ''), pourquoi, echeance };
}

/** Jalons proposés par un modèle → liste propre ({ titre, echeance, critere }) ou null si la forme est fausse. */
export function validerJalons(obj, { echeanceObjectif = null, max = 8, aujourdhui = null } = {}) {
  const l = Array.isArray(obj) ? obj : Array.isArray(obj?.jalons) ? obj.jalons : null;
  if (!l) return null;
  const out = [], vus = new Set();
  for (const x of l.slice(0, 20)) {
    if (!x || typeof x !== 'object') continue;
    const t = texteSur(x.titre, 120), c = texteSur(x.critere, 300);
    if (t.suspect || c.suspect || t.texte.length < 4 || c.texte.length < 6) continue; // un jalon sans critère vérifiable n'en est pas un
    let e = dateOk(x.echeance) ? String(x.echeance) : null;
    if (e && echeanceObjectif && e > echeanceObjectif) e = echeanceObjectif;
    if (e && aujourdhui && e < aujourdhui) e = aujourdhui;
    const k = norm(t.texte); if (vus.has(k)) continue; vus.add(k);
    out.push({ titre: t.texte, echeance: e, critere: c.texte });
    if (out.length >= max) break;
  }
  return out;
}
export function validerFailles(obj) {
  const l = Array.isArray(obj?.failles) ? obj.failles : [];
  return l.map(f => texteSur(typeof f === 'string' ? f : f?.texte, 300)).filter(f => !f.suspect && f.texte.length >= 6).map(f => f.texte).slice(0, 8);
}

export const SYSTEME_PLAN = `Tu aides l’utilisateur (étudiant ingénieur) à atteindre un objectif long. Propose de 3 à {MAX} jalons concrets, dans l'ordre, chacun avec une échéance (AAAA-MM-JJ, avant celle de l'objectif) et un CRITÈRE VÉRIFIABLE (un fait observable : « 5 candidatures envoyées », « 3 séances notées dans la semaine », pas « être motivé »).
Réponds UNIQUEMENT par du JSON : {"jalons":[{"titre":"…","echeance":"AAAA-MM-JJ","critere":"…"}]}`;
export const SYSTEME_CONTRADICTEUR = `Tu es le contradicteur : un autre assistant a proposé un plan de jalons pour l'objectif de l’utilisateur. Cherche ses failles (jalon flou, critère invérifiable, échéance irréaliste, étape manquante, ordre faux, risque oublié), puis donne le plan corrigé.
Réponds UNIQUEMENT par du JSON : {"failles":["…"],"jalons":[{"titre":"…","echeance":"AAAA-MM-JJ","critere":"…"}]}`;

/** Texte du bilan d'un objectif (pur). → { titre, detail, retard, ouverts } */
export function bilanObjectif(o, jalons = [], aujourdhui) {
  const prive = o.niveau === 'N3';
  const actifs = jalons.filter(j => j.etat !== 'abandonne');
  const atteints = actifs.filter(j => j.etat === 'atteint');
  const ouverts = actifs.filter(j => j.etat === 'ouvert').sort((a, b) => String(a.echeance || '9999').localeCompare(String(b.echeance || '9999')));
  const retard = ouverts.filter(j => j.echeance && j.echeance < aujourdhui);
  const prochain = ouverts.find(j => !j.echeance || j.echeance >= aujourdhui);
  const titre = prive ? 'Faire le point sur un objectif privé' : `Faire le point sur l’objectif « ${String(o.titre).slice(0, 120)} »`;
  if (prive) return { titre, detail: `Bilan de la semaine : ${atteints.length}/${actifs.length} jalon(s) atteint(s)${retard.length ? `, ${retard.length} en retard` : ''}. Détail dans la page Objectifs.`, retard: retard.length, ouverts: ouverts.length };
  const l = [`Jalons : ${atteints.length}/${actifs.length} atteint(s)${o.echeance ? ` · échéance de l’objectif : ${courtDate(o.echeance)}` : ''}.`];
  if (!actifs.length) l.push('Aucun jalon : demande un plan (bouton « Proposer un plan ») ou ajoute-les toi-même.');
  if (retard.length) l.push(`En retard (critère pas encore prouvé, ils restent ouverts) : ${retard.slice(0, 4).map(j => `« ${j.titre} » (${courtDate(j.echeance)})`).join(' · ')}.`);
  if (prochain) l.push(`Prochain : « ${prochain.titre} »${prochain.echeance ? ` avant le ${courtDate(prochain.echeance)}` : ''} — critère : ${prochain.critere}.`);
  if (o.echeance && o.echeance < aujourdhui && o.etat === 'actif') l.push('L’échéance de l’objectif est passée : le prolonger, le mettre en pause ou l’abandonner ?');
  l.push('Un jalon ne passe à « atteint » qu’avec sa preuve (lien, fichier, fait vérifiable).');
  return { titre, detail: l.join('\n'), retard: retard.length, ouverts: ouverts.length };
}

/** Copie lisible d'un objectif (Markdown). */
export function markdownObjectif(o, jalons = [], journal = [], nomProjet = id => id) {
  const coche = j => j.etat === 'atteint' ? '[x]' : j.etat === 'abandonne' ? '[-]' : '[ ]';
  const plan = o.plan ? (() => { try { return JSON.parse(o.plan); } catch { return null; } })() : null;
  return [
    `# Objectif : ${o.titre}`, '',
    `- État : ${ETATS[o.etat] || o.etat}${o.echeance ? ` · Échéance : ${o.echeance}` : ''} · Niveau : ${o.niveau}${o.project_id ? ` · Projet : ${nomProjet(o.project_id)}` : ''}`,
    `- Créé le ${String(o.cree_le).slice(0, 10)} · mis à jour le ${String(o.maj_le).slice(0, 10)} · fiche Jacquard : #/objectifs/${o.id}`, '',
    '## Pourquoi', o.pourquoi || '(à préciser)', '',
    '## Jalons', ...(jalons.length ? jalons.map(j => `- ${coche(j)} ${j.titre}${j.echeance ? ` (avant le ${j.echeance})` : ''} — critère : ${j.critere}${j.preuve ? ` — preuve : ${j.preuve}` : ''}`) : ['(aucun)']), '',
    ...(plan && o.plan_statut === 'propose' ? ['## Plan proposé (en attente de l’utilisateur)', ...(plan.failles?.length ? [`Failles relevées par ${plan.contradicteur || 'le contradicteur'} : ${plan.failles.join(' ; ')}`] : []), ...plan.jalons.map(j => `- ${j.titre}${j.echeance ? ` (avant le ${j.echeance})` : ''} — critère : ${j.critere}`), ''] : []),
    '## Journal', ...(journal.length ? journal.map(x => `- ${String(x.at).slice(0, 16).replace('T', ' ')} : ${x.quoi}`) : ['(vide)']), '',
  ].join('\n');
}

/**
 * deps : db ({ raw, getProject?, ancestors?, addRun? }), dossier() / dossierPrive() (copies lisibles ; null = pas de copie),
 * attente ({ deposer, cocher }), notifier(owner, n), appelerModele(opts) (server/petit-modele.mjs, injecté),
 * estN3(texte), reglages(), journal(texte, niveau), maintenant().
 */
export function createObjectifs({ db, dossier = () => null, dossierPrive = () => null, attente = null, notifier = () => {}, appelerModele = async () => null, estN3 = () => false,
  reglages = () => ({}), journal = () => {}, maintenant = () => new Date(), moteurDuFil = () => null, nomProjet = id => db.getProject?.(id)?.name || id } = {}) {
  const R = db.raw;
  R.exec(`CREATE TABLE IF NOT EXISTS objectifs (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE, titre TEXT NOT NULL, pourquoi TEXT, echeance TEXT, etat TEXT NOT NULL DEFAULT 'actif',
    project_id TEXT, thread_id TEXT, niveau TEXT NOT NULL DEFAULT 'N2', cree_le TEXT NOT NULL, maj_le TEXT NOT NULL, plan TEXT, plan_statut TEXT NOT NULL DEFAULT 'aucun', plan_version INTEGER NOT NULL DEFAULT 0, plan_attente INTEGER)`);
  R.exec(`CREATE TABLE IF NOT EXISTS objectif_jalons (id INTEGER PRIMARY KEY AUTOINCREMENT, objectif_id INTEGER NOT NULL, ordre INTEGER NOT NULL DEFAULT 0, titre TEXT NOT NULL, echeance TEXT, critere TEXT NOT NULL,
    etat TEXT NOT NULL DEFAULT 'ouvert', preuve TEXT, atteint_le TEXT, cree_le TEXT NOT NULL)`);
  R.exec(`CREATE TABLE IF NOT EXISTS objectif_journal (id INTEGER PRIMARY KEY AUTOINCREMENT, objectif_id INTEGER NOT NULL, at TEXT NOT NULL, quoi TEXT NOT NULL, par TEXT)`);
  R.exec(`CREATE TABLE IF NOT EXISTS veilleur_passages (cle TEXT PRIMARY KEY, at TEXT NOT NULL, statut TEXT NOT NULL, mode TEXT, nb INTEGER, erreur TEXT, fin TEXT)`);
  const RG = () => reglagesObjectifs(reglages() || {});
  const iso = () => maintenant().toISOString();
  const aujourdhui = () => parisDe(maintenant()).date;
  const plansEnCours = new Set();

  const lire = id => R.prepare(`SELECT * FROM objectifs WHERE id = ?`).get(Number(id)) || null;
  const jalonsDe = id => R.prepare(`SELECT * FROM objectif_jalons WHERE objectif_id = ? ORDER BY ordre, id`).all(Number(id));
  const journalDe = (id, n = 200) => R.prepare(`SELECT at, quoi, par FROM objectif_journal WHERE objectif_id = ? ORDER BY id DESC LIMIT ?`).all(Number(id), n).reverse();
  const sensible = pid => { if (!pid) return false; try { return !!db.getProject?.(pid)?.sensible || !!db.ancestors?.(pid)?.some(a => a.sensible); } catch { return true; } };
  const sansModele = o => o.niveau === 'N3' || sensible(o.project_id);

  function noter(id, quoi, par = 'proprio') {
    R.prepare(`INSERT INTO objectif_journal(objectif_id, at, quoi, par) VALUES (?, ?, ?, ?)`).run(Number(id), iso(), String(quoi).slice(0, 1000), par);
    R.prepare(`UPDATE objectifs SET maj_le = ? WHERE id = ?`).run(iso(), Number(id));
    ecrireCopie(id);
  }
  function ecrireCopie(id) {
    const o = lire(id); if (!o) return null;
    const d = o.niveau === 'N3' ? dossierPrive() : dossier(); if (!d) return null;
    try { mkdirSync(d, { recursive: true }); const f = join(d, `${o.slug}.md`); writeFileSync(f, markdownObjectif(o, jalonsDe(id), journalDe(id), nomProjet), 'utf8'); return f; }
    catch (e) { journal(`Objectifs : copie lisible impossible (${e.message})`, 'alerte'); return null; }
  }

  function verifierChamps(b, partiel = false) {
    const o = {};
    if (!partiel || b.titre !== undefined) { const t = String(b.titre || '').replace(/\s+/g, ' ').trim(); if (t.length < 4 || t.length > 200) throw new Error('titre : une phrase de 4 à 200 caractères'); o.titre = t; }
    if (b.pourquoi !== undefined) o.pourquoi = b.pourquoi ? String(b.pourquoi).slice(0, 2000) : null;
    if (b.echeance !== undefined) { if (b.echeance && !dateOk(b.echeance)) throw new Error('échéance : AAAA-MM-JJ'); o.echeance = b.echeance || null; }
    if (b.niveau !== undefined) { if (!NIVEAUX.includes(b.niveau)) throw new Error('niveau : N1, N2 ou N3'); o.niveau = b.niveau; }
    if (b.project_id !== undefined) o.project_id = b.project_id ? String(b.project_id).slice(0, 80) : null;
    return o;
  }

  /** Nouvel objectif. b : { titre, pourquoi, echeance, niveau, project_id, thread_id, jalons:[…] }. Plan lancé si plan_auto. */
  function creer(b = {}, { par = 'proprio', plan = null } = {}) {
    const c = verifierChamps(b);
    let niveau = c.niveau || 'N2';
    if (niveau !== 'N3' && estN3(`${c.titre} ${c.pourquoi || ''}`)) niveau = 'N3'; // sujet privé : rangé dans _prive, aucun modèle
    const ins = R.prepare(`INSERT INTO objectifs(titre, pourquoi, echeance, etat, project_id, thread_id, niveau, cree_le, maj_le) VALUES (?, ?, ?, 'actif', ?, ?, ?, ?, ?)`)
      .run(c.titre, c.pourquoi ?? null, c.echeance ?? null, c.project_id ?? null, b.thread_id ? String(b.thread_id) : null, niveau, iso(), iso());
    const id = Number(ins.lastInsertRowid);
    R.prepare(`UPDATE objectifs SET slug = ? WHERE id = ?`).run(slugDe(niveau === 'N3' ? 'objectif-prive' : c.titre, id), id);
    for (const j of Array.isArray(b.jalons) ? b.jalons : []) { try { ajouterJalon(id, j, { silencieux: true }); } catch {} }
    noter(id, `Objectif créé${par !== 'proprio' ? ` (${par})` : ''}${niveau === 'N3' ? ' (privé, N3 : aucun modèle)' : ''}`, par);
    const o = lire(id);
    const lancerPlan = plan ?? RG().plan_auto;
    if (lancerPlan && !jalonsDe(id).length && !sansModele(o)) proposerPlan(id).catch(e => journal(`Objectifs : plan de #${id} en échec (${e.message})`, 'alerte'));
    return o;
  }

  function modifier(id, b = {}) {
    const o = lire(id); if (!o) throw new Error('objectif introuvable');
    const c = verifierChamps(b, true);
    if (b.etat !== undefined) {
      if (!ETATS[b.etat]) throw new Error(`état : ${Object.keys(ETATS).join(', ')}`);
      if (b.etat === 'atteint') {
        const js = jalonsDe(id).filter(j => j.etat !== 'abandonne');
        const ouverts = js.filter(j => j.etat === 'ouvert');
        if (!js.length) throw new Error('aucun jalon : ajoute au moins un jalon atteint (avec sa preuve) avant de déclarer l’objectif atteint');
        if (ouverts.length) throw new Error(`il reste ${ouverts.length} jalon(s) ouvert(s) : prouve-les (ou écarte-les) d’abord`);
      }
      c.etat = b.etat;
    }
    if (c.niveau && c.niveau !== 'N3' && estN3(`${c.titre ?? o.titre} ${c.pourquoi ?? o.pourquoi ?? ''}`)) c.niveau = 'N3';
    const cles = Object.keys(c); if (!cles.length) return o;
    R.prepare(`UPDATE objectifs SET ${cles.map(k => `${k} = ?`).join(', ')}, maj_le = ? WHERE id = ?`).run(...cles.map(k => c[k]), iso(), Number(id));
    noter(id, `Modifié : ${cles.map(k => k === 'etat' ? `état → ${ETATS[c.etat]}` : k).join(', ')}`);
    return lire(id);
  }

  function ajouterJalon(id, j = {}, { silencieux = false } = {}) {
    const o = lire(id); if (!o) throw new Error('objectif introuvable');
    const t = String(j.titre || '').replace(/\s+/g, ' ').trim(), c = String(j.critere || '').replace(/\s+/g, ' ').trim();
    if (t.length < 4) throw new Error('jalon : titre de 4 caractères au moins');
    if (c.length < 6) throw new Error('jalon : critère vérifiable obligatoire (« 5 candidatures envoyées », pas « être motivé »)');
    if (j.echeance && !dateOk(j.echeance)) throw new Error('jalon : échéance AAAA-MM-JJ');
    const ordre = (R.prepare(`SELECT COALESCE(MAX(ordre), 0) m FROM objectif_jalons WHERE objectif_id = ?`).get(Number(id)).m || 0) + 1;
    const r = R.prepare(`INSERT INTO objectif_jalons(objectif_id, ordre, titre, echeance, critere, cree_le) VALUES (?, ?, ?, ?, ?, ?)`).run(Number(id), ordre, t.slice(0, 200), j.echeance || null, c.slice(0, 500), iso());
    if (!silencieux) noter(id, `Jalon ajouté : ${t.slice(0, 120)}`);
    return Number(r.lastInsertRowid);
  }

  /** État d'un jalon. « atteint » exige une preuve citée (le critère vérifié) ; sans elle le jalon reste ouvert. */
  function marquerJalon(id, jid, { etat, preuve = '', titre, critere, echeance } = {}, { par = 'proprio' } = {}) {
    const j = R.prepare(`SELECT * FROM objectif_jalons WHERE id = ? AND objectif_id = ?`).get(Number(jid), Number(id));
    if (!j) throw new Error('jalon introuvable');
    const maj = {};
    if (titre !== undefined) { const t = String(titre).trim(); if (t.length < 4) throw new Error('jalon : titre trop court'); maj.titre = t.slice(0, 200); }
    if (critere !== undefined) { const c = String(critere).trim(); if (c.length < 6) throw new Error('jalon : critère vérifiable obligatoire'); maj.critere = c.slice(0, 500); }
    if (echeance !== undefined) { if (echeance && !dateOk(echeance)) throw new Error('jalon : échéance AAAA-MM-JJ'); maj.echeance = echeance || null; }
    if (etat !== undefined) {
      if (!ETATS_JALON[etat]) throw new Error(`état du jalon : ${Object.keys(ETATS_JALON).join(', ')}`);
      const p = String(preuve || '').replace(/\s+/g, ' ').trim();
      if (etat === 'atteint' && p.length < 8) throw new Error(`preuve obligatoire : montre que le critère « ${j.critere} » est rempli (lien, fichier, fait vérifiable) ; sans preuve, le jalon reste ouvert`);
      Object.assign(maj, { etat, preuve: etat === 'atteint' ? p.slice(0, 500) : j.preuve, atteint_le: etat === 'atteint' ? iso() : null });
    }
    const cles = Object.keys(maj); if (!cles.length) return j;
    R.prepare(`UPDATE objectif_jalons SET ${cles.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...cles.map(k => maj[k]), j.id);
    noter(id, maj.etat === 'atteint' ? `Jalon atteint : ${j.titre} — preuve : ${maj.preuve}` : maj.etat ? `Jalon ${ETATS_JALON[maj.etat].toLowerCase()} : ${j.titre}` : `Jalon modifié : ${j.titre}`, par);
    return R.prepare(`SELECT * FROM objectif_jalons WHERE id = ?`).get(j.id);
  }

  // ---------- Plan proposé + contradicteur (jamais appliqué sans l’utilisateur) ----------
  async function proposerPlan(id, { auteur = null } = {}) {
    const o = lire(id); if (!o) throw new Error('objectif introuvable');
    if (sansModele(o)) throw new Error('objectif privé (N3) ou projet sensible : pas de plan par un modèle ; ajoute les jalons toi-même');
    if (plansEnCours.has(o.id)) throw new Error('un plan est déjà en préparation');
    plansEnCours.add(o.id);
    R.prepare(`UPDATE objectifs SET plan_statut = 'en_cours' WHERE id = ?`).run(o.id);
    try {
      const r = RG(), auj = aujourdhui();
      const enonce = [`Objectif : ${o.titre}`, o.pourquoi ? `Pourquoi : ${o.pourquoi}` : null, `Aujourd’hui : ${auj}`, o.echeance ? `Échéance de l’objectif : ${o.echeance}` : 'Pas d’échéance fixée : propose un rythme raisonnable sur quelques semaines.',
        o.project_id ? `Projet lié : ${nomProjet(o.project_id)}` : null].filter(Boolean).join('\n');
      const moteur = auteur || moteurDuFil(o.thread_id);
      const modeles = moteur ? [moteur, ...r.plan_modeles.filter(m => m !== moteur)] : r.plan_modeles;
      const p1 = await appelerModele({ modeles, kind: 'objectif-plan', systeme: SYSTEME_PLAN.replace('{MAX}', String(r.jalons_max)), prompt: enonce, delai_s: r.delai_s, project_id: o.project_id, thread_id: o.thread_id });
      const initiaux = p1 ? validerJalons(lireJson(p1.text), { echeanceObjectif: o.echeance, max: r.jalons_max, aujourdhui: auj }) : null;
      if (!initiaux?.length) throw new Error(p1 ? 'le modèle n’a pas rendu de jalons lisibles' : 'aucun modèle disponible pour le plan');
      // Contradicteur : un AUTRE fournisseur que l'auteur du plan.
      const p2 = await appelerModele({ modeles: r.contradicteurs, exclure: p1.fournisseur, kind: 'objectif-contradicteur', systeme: SYSTEME_CONTRADICTEUR, delai_s: r.delai_s, project_id: o.project_id, thread_id: o.thread_id,
        prompt: `${enonce}\n\nPlan proposé :\n${JSON.stringify({ jalons: initiaux }, null, 1)}` });
      const j2 = p2 ? lireJson(p2.text) : null;
      const corriges = j2 ? validerJalons(j2, { echeanceObjectif: o.echeance, max: r.jalons_max, aujourdhui: auj }) : null;
      const plan = { jalons: corriges?.length ? corriges : initiaux, initiaux, failles: j2 ? validerFailles(j2) : [], auteur: `${p1.fournisseur}:${p1.modele}`,
        contradicteur: p2 ? `${p2.fournisseur}:${p2.modele}` : null, contradiction: p2 ? (corriges?.length ? 'faite' : 'illisible') : 'aucun autre moteur disponible', le: iso() };
      const version = (o.plan_version || 0) + 1;
      R.prepare(`UPDATE objectifs SET plan = ?, plan_statut = 'propose', plan_version = ? WHERE id = ?`).run(JSON.stringify(plan), version, o.id);
      noter(o.id, `Plan proposé (${plan.jalons.length} jalons, par ${plan.auteur}${plan.contradicteur ? `, relu par ${plan.contradicteur} : ${plan.failles.length} faille(s)` : ', sans contradicteur'})`, 'jacquard');
      let qid = null;
      if (attente) {
        const d = attente.deposer({ proprio: 'proprio', from: o.project_id || 'jacquard', th: null, type: 'relecture', interne: true, silencieux: true, cle: `objectif-plan:${o.id}:${version}`,
          titre: `Relire le plan proposé pour l’objectif « ${o.titre.slice(0, 120)} »`, lien: `#/objectifs/${o.id}`,
          detail: `${plan.jalons.length} jalon(s) proposés par ${plan.auteur}${plan.contradicteur ? `, relus par ${plan.contradicteur}` : ''}.${plan.failles.length ? `\nFailles relevées : ${plan.failles.join(' ; ')}` : ''}\nRien n’est appliqué sans toi : ouvre la fiche, corrige si besoin, puis « Appliquer le plan ».` });
        qid = d?.id || null;
        if (qid && !d.deja) try { notifier('proprio', { type: 'attente', titre: 'Jacquard', corps: 'Un plan d’objectif à relire', url: `/#/objectifs/${o.id}`, tag: `objectif-plan-${o.id}` }); } catch {}
        R.prepare(`UPDATE objectifs SET plan_attente = ? WHERE id = ?`).run(qid, o.id);
      }
      return { ...plan, attente: qid };
    } catch (e) {
      R.prepare(`UPDATE objectifs SET plan_statut = 'echec' WHERE id = ?`).run(o.id);
      noter(o.id, `Plan non proposé : ${e.message}`, 'jacquard');
      throw e;
    } finally { plansEnCours.delete(o.id); }
  }

  /** Geste de l’utilisateur : appliquer (éventuellement avec ses corrections) ou refuser le plan proposé. */
  function deciderPlan(id, { action, jalons = null } = {}) {
    const o = lire(id); if (!o) throw new Error('objectif introuvable');
    if (o.plan_statut !== 'propose') throw new Error('aucun plan en attente pour cet objectif');
    const plan = JSON.parse(o.plan || '{}');
    if (action === 'refuser') {
      R.prepare(`UPDATE objectifs SET plan_statut = 'refuse' WHERE id = ?`).run(o.id);
      if (o.plan_attente && attente?.cocher) try { attente.cocher(o.plan_attente, { par: 'main' }); } catch {}
      noter(o.id, 'Plan refusé par l’utilisateur');
      return lire(id);
    }
    if (action !== 'appliquer') throw new Error("action : 'appliquer' ou 'refuser'");
    const l = jalons ? validerJalons({ jalons }, { echeanceObjectif: o.echeance, max: 20 }) : plan.jalons;
    if (!l?.length) throw new Error('aucun jalon valable à appliquer (titre et critère vérifiable pour chacun)');
    const deja = new Set(jalonsDe(id).map(j => norm(j.titre)));
    let n = 0;
    for (const j of l) if (!deja.has(norm(j.titre))) { ajouterJalon(id, j, { silencieux: true }); n++; }
    R.prepare(`UPDATE objectifs SET plan_statut = 'applique' WHERE id = ?`).run(o.id);
    if (o.plan_attente && attente?.cocher) try { attente.cocher(o.plan_attente, { par: 'main' }); } catch {}
    noter(o.id, `Plan appliqué par l’utilisateur : ${n} jalon(s) ajouté(s)${jalons ? ' (corrigés)' : ''}`);
    return lire(id);
  }

  // ---------- Lecture ----------
  const masquer = o => ({ ...o, titre: 'Objectif privé', pourquoi: null, prive: true, plan: null });
  function lister({ voirPrive = false, etat = null } = {}) {
    const l = R.prepare(`SELECT * FROM objectifs ${etat ? 'WHERE etat = ?' : ''} ORDER BY CASE etat WHEN 'actif' THEN 0 WHEN 'pause' THEN 1 ELSE 2 END, COALESCE(echeance, '9999'), id`).all(...(etat ? [etat] : []));
    return l.map(o => {
      const js = jalonsDe(o.id).filter(j => j.etat !== 'abandonne');
      const av = { jalons: js.length, atteints: js.filter(j => j.etat === 'atteint').length };
      return { ...(o.niveau === 'N3' && !voirPrive ? masquer(o) : { ...o, plan: undefined }), avancement: av, pct: av.jalons ? Math.round(100 * av.atteints / av.jalons) : 0 };
    });
  }
  function fiche(id, { voirPrive = false } = {}) {
    const o = lire(id); if (!o) return null;
    if (o.niveau === 'N3' && !voirPrive) return { objectif: masquer(o), jalons: [], journal: [], prive: true };
    let plan = null; try { plan = o.plan ? JSON.parse(o.plan) : null; } catch {}
    return { objectif: { ...o, plan: undefined }, plan: o.plan_statut === 'propose' || o.plan_statut === 'en_cours' ? { statut: o.plan_statut, ...(plan || {}) } : null, jalons: jalonsDe(id), journal: journalDe(id, 100), bilan: bilanObjectif(o, jalonsDe(id), aujourdhui()) };
  }
  /** Jalons ouverts à échéance proche (pour le veilleur) : jamais d'objectif N3 ni de projet sensible. */
  function jalonsProches(jours = 7) {
    const fin = new Date(maintenant().getTime() + jours * 86400e3).toISOString().slice(0, 10);
    return R.prepare(`SELECT j.id, j.objectif_id, j.titre, j.echeance, j.critere, o.titre objectif, o.niveau, o.project_id FROM objectif_jalons j JOIN objectifs o ON o.id = j.objectif_id
      WHERE j.etat = 'ouvert' AND o.etat = 'actif' AND j.echeance IS NOT NULL AND j.echeance <= ? ORDER BY j.echeance LIMIT 20`).all(fin)
      .filter(j => j.niveau !== 'N3' && !sensible(j.project_id)).map(({ niveau, project_id, ...j }) => j);
  }

  // ---------- Bilan hebdomadaire ----------
  function bilans({ cle = null } = {}) {
    const auj = aujourdhui();
    const semaine = cle || auj;
    let n = 0;
    for (const o of R.prepare(`SELECT * FROM objectifs WHERE etat = 'actif' ORDER BY id`).all()) {
      const b = bilanObjectif(o, jalonsDe(o.id), auj);
      const d = attente?.deposer({ proprio: 'proprio', from: o.project_id || 'jacquard', th: null, type: 'geste', interne: true, silencieux: true, cle: `objectif-bilan:${o.id}:${semaine}`, titre: b.titre, detail: b.detail, lien: `#/objectifs/${o.id}` });
      if (d && !d.error && !d.deja) n++;
      noter(o.id, `Bilan de la semaine : ${b.ouverts} jalon(s) ouvert(s)${b.retard ? `, ${b.retard} en retard` : ''}`, 'jacquard');
    }
    if (n) try { notifier('proprio', { type: 'attente', titre: 'Jacquard', corps: n === 1 ? '1 objectif à faire le point' : `${n} objectifs à faire le point`, url: '/#/objectifs', tag: 'objectifs-bilan' }); } catch {}
    return n;
  }
  function tick() {
    const r = RG(); if (!r.actif) return 0;
    const d = maintenant(), now = parisDe(d);
    const jour = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long' }).format(d).toLowerCase();
    if (jour !== r.bilan_jour) return 0;
    const P = 'objectifs:';
    const faits = new Set(R.prepare(`SELECT cle FROM veilleur_passages WHERE cle LIKE ?`).all(`${P}${now.date}@%`).map(x => x.cle.slice(P.length)));
    const { lancer, sauter } = creneauxDus({ heures: [r.bilan_heure], now, faits, rattrapageH: r.rattrapage_h });
    for (const k of sauter) R.prepare(`INSERT OR IGNORE INTO veilleur_passages(cle, at, statut) VALUES (?, ?, 'saute')`).run(P + k, iso());
    if (!lancer || !R.prepare(`INSERT OR IGNORE INTO veilleur_passages(cle, at, statut) VALUES (?, ?, 'en_cours')`).run(P + lancer, iso()).changes) return 0;
    try { const n = bilans({ cle: now.date }); R.prepare(`UPDATE veilleur_passages SET statut = 'ok', nb = ?, fin = ? WHERE cle = ?`).run(n, iso(), P + lancer); journal(`Objectifs : bilan de la semaine, ${n} entrée(s) dans « En attente de toi »`); return n; }
    catch (e) { R.prepare(`UPDATE veilleur_passages SET statut = 'echec', erreur = ?, fin = ? WHERE cle = ?`).run(String(e.message).slice(0, 500), iso(), P + lancer); journal(`Objectifs : bilan en échec (${e.message})`, 'alerte'); return 0; }
  }

  return { creer, modifier, ajouterJalon, marquerJalon, proposerPlan, deciderPlan, lister, fiche, lire, jalonsDe, noter, bilans, tick, jalonsProches, ecrireCopie, reglages: RG };
}

/**
 * Routes (session de l’utilisateur seulement, comme l'annuaire : les agents n'ont pas de session) :
 *   GET   /api/objectifs[?voir_prive=1&etat=]          liste + avancement
 *   POST  /api/objectifs { titre, pourquoi, echeance, niveau, project_id, plan }
 *   GET   /api/objectifs/<id>[?voir_prive=1]           fiche (jalons, plan proposé, journal, bilan)
 *   PATCH /api/objectifs/<id> { titre, pourquoi, echeance, etat, niveau, project_id }
 *   POST  /api/objectifs/<id>/jalons { titre, echeance, critere }
 *   PATCH /api/objectifs/<id>/jalons/<jid> { etat, preuve, titre, critere, echeance }
 *   POST  /api/objectifs/<id>/plan { action: 'proposer' | 'appliquer' | 'refuser', jalons? }
 *   POST  /api/objectifs/<id>/journal { texte }
 */
export function createRoutesObjectifs({ store, json, readBody, audit = () => {} }) {
  return async function routes(req, res, url, U) {
    const p = url.pathname;
    if (p !== '/api/objectifs' && !p.startsWith('/api/objectifs/')) return false;
    if (!U || U.id !== 'proprio') { json(res, 403, { error: 'objectifs : réservé au compte principal' }); return true; }
    const S = store(), voirPrive = url.searchParams.get('voir_prive') === '1';
    let m;
    try {
      if (p === '/api/objectifs' && req.method === 'GET') { json(res, 200, { objectifs: S.lister({ voirPrive, etat: url.searchParams.get('etat') || null }), etats: ETATS, etats_jalon: ETATS_JALON, reglages: S.reglages() }); return true; }
      if (p === '/api/objectifs' && req.method === 'POST') { const b = await readBody(req); const o = S.creer(b, { plan: b.plan !== false ? null : false }); audit(req, { action: 'objectif-cree', id: o.id }); json(res, 200, { ok: true, objectif: o }); return true; }
      if ((m = p.match(/^\/api\/objectifs\/(\d+)$/))) {
        if (req.method === 'GET') { const f = S.fiche(m[1], { voirPrive }); if (!f) { json(res, 404, { error: 'objectif introuvable' }); return true; } json(res, 200, f); return true; }
        if (req.method === 'PATCH') { const b = await readBody(req); const o = S.modifier(m[1], b); audit(req, { action: 'objectif-modifie', id: Number(m[1]), champs: Object.keys(b || {}) }); json(res, 200, { ok: true, objectif: o }); return true; }
      }
      if ((m = p.match(/^\/api\/objectifs\/(\d+)\/jalons$/)) && req.method === 'POST') { const b = await readBody(req); const id = S.ajouterJalon(m[1], b); json(res, 200, { ok: true, id }); return true; }
      if ((m = p.match(/^\/api\/objectifs\/(\d+)\/jalons\/(\d+)$/)) && req.method === 'PATCH') { const b = await readBody(req); const j = S.marquerJalon(m[1], m[2], b); audit(req, { action: 'objectif-jalon', id: Number(m[1]), jalon: Number(m[2]), etat: b.etat }); json(res, 200, { ok: true, jalon: j }); return true; }
      if ((m = p.match(/^\/api\/objectifs\/(\d+)\/plan$/)) && req.method === 'POST') {
        const b = await readBody(req);
        if (b.action === 'proposer') { S.proposerPlan(m[1]).catch(() => {}); json(res, 202, { ok: true, en_cours: true }); return true; }
        const o = S.deciderPlan(m[1], b); audit(req, { action: `objectif-plan-${b.action}`, id: Number(m[1]) }); json(res, 200, { ok: true, objectif: o }); return true;
      }
      if ((m = p.match(/^\/api\/objectifs\/(\d+)\/journal$/)) && req.method === 'POST') { const b = await readBody(req); const t = String(b.texte || '').trim(); if (!t) throw new Error('texte vide'); if (!S.lire(m[1])) throw new Error('objectif introuvable'); S.noter(m[1], t); json(res, 200, { ok: true }); return true; }
      json(res, 404, { error: 'route des objectifs inconnue' });
    } catch (e) { json(res, 400, { error: e.message }); }
    return true;
  };
}
