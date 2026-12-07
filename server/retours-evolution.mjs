// Boîte « Retours → Évolution » (demande de l’utilisateur, 30/11) : « dès qu'un truc cloche, c'est remonté à Jacquard Évolution […]
// une liste qui se remplisse de feedback, que chaque fil et chaque projet puisse envoyer à Jacquard Évolution ».
//
// UNE seule boîte : les fiches de Jacquard Évolution (jacquard-next/donnees/evolution/*.json, server/auto-amelioration.mjs),
// qui ont déjà le dédoublonnage, la gravité, le statut (nouveau, en_cours, fait, ecarte + raison) et le plafond par jour.
// Ce module ne crée pas de deuxième liste : il y fait entrer TOUTES les sources et note, sur chaque fiche, d'où elle vient
// (« sources » : type, nombre, dernières occurrences, lien vers le fil ou le message).
//
// Sources :
//   - erreurs et refus du garde (server/feedback-erreurs.mjs, déjà en place) ;
//   - 👍 / 👎 sur les skills (skills vivants) et critiques de l’utilisateur détectées dans ses messages (classement.mjs) ;
//   - rétrospectives de fin de tâche (server/retrospective.mjs, déjà routées vers autoAm.evolution) ;
//   - échecs du banc réel (rapport.json du dernier passage, et des passages demandés par le Pilote Évolution) ;
//   - bouton « Envoyer à Évolution » sur un message ou un fil (commentaire facultatif) ;
//   - outil d'agent signaler_a_evolution (et noter_amelioration), depuis n'importe quel projet.
//
// Données privées : rien d'un projet SENSIBLE ni d'un fil incognito ne sort de son projet. Le retour arrive dans la boîte
// sous un résumé NEUTRE (type de source, gravité, nom d'outil s'il est générique), sans titre libre, sans texte, sans
// lien vers le fil, sans identifiant du projet. Contrôlé deux fois : à l'écriture (crochet sur autoAm.evolution, qui
// couvre aussi les sources existantes) et à la lecture (une fiche d'un projet devenu sensible s'affiche neutre).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CRITIQUE } from './classement.mjs';
import { masquerSecrets } from './auto-amelioration.mjs';

export const SOURCES = {
  erreur: 'Erreur (outil, tour, interface)',
  garde: 'Refus ou carte du garde',
  vote: '👎 sur un skill',
  avis: 'Mauvaise note (étoiles) sur une réponse',
  critique: 'Critique de l’utilisateur',
  retrospective: 'Rétrospective de fin de tâche',
  banc: 'Échec du banc',
  bouton: 'Envoyé depuis un message ou un fil',
  agent: 'Signalé par un agent',
  auditeur: 'Auditeur',
  proprio: 'Ajouté par l’utilisateur',
  serveur: 'Repéré par le serveur',
  veille: 'Veille des harnais (lundi)',
};
export const GRAVITES = ['bloquant', 'genant', 'idee'];
const RANG = { bloquant: 0, genant: 1, idee: 2 };
const STATUT_RANG = { en_cours: 0, nouveau: 1, a_verifier: 1.5, fait: 2, ecarte: 3 };
const empreinte = s => createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
const uneLigne = (t, n = 240) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const outilGenerique = o => (/^[a-z][a-z0-9_]{1,40}$/i.test(String(o || '')) ? String(o) : null);

/** Type de source d'un appel à autoAm.evolution (source explicite, puis préfixe du signal, puis origine). Pur. */
export function typeDeSource({ source = null, signal = null, origine = null } = {}) {
  if (source && SOURCES[source]) return source;
  const s = String(signal || '');
  if (/^feedback:(refus|carte):/.test(s)) return 'garde';
  if (/^feedback:erreur:/.test(s)) return 'erreur';
  for (const k of ['banc', 'vote', 'critique', 'bouton']) if (s.startsWith(`${k}:`)) return k;
  if (/^(outil|fournisseur|faux_fait):/.test(s)) return 'erreur';
  return SOURCES[origine] ? origine : 'serveur';
}
/** Titre neutre d'un retour venu d'un projet sensible ou d'un fil incognito (aucun mot de son contenu). Pur. */
export function titreNeutre(type, outil = null) {
  const o = outilGenerique(outil);
  return `Retour d'un projet sensible : ${SOURCES[type] || 'retour'}${o ? ` (outil ${o})` : ''} — détail resté dans le projet`;
}
/** Tri de la boîte : ouvertes d'abord, puis gravité (bloquant, gênant, idée), puis fréquence, puis la plus récente. Pur. */
export function trierRetours(l) {
  return [...l].sort((a, b) => (STATUT_RANG[a.statut] ?? 1) - (STATUT_RANG[b.statut] ?? 1) || (RANG[a.gravite] ?? 1) - (RANG[b.gravite] ?? 1)
    || (b.occurrences || 0) - (a.occurrences || 0) || String(b.derniere || '').localeCompare(String(a.derniere || '')));
}

// fermeture : server/fermeture-fiches.mjs (fiches déjà corrigées en service fermées avec preuve), au plus une fois par fermetureMs.
export function createRetoursEvolution({ db, autoAm, dossierEvolution = () => null, dossierBanc = () => null, runner = null, journal = () => {}, maintenant = () => Date.now(), fermeture = null, fermetureMs = 3600e3 }) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS retours_evolution_etat (k TEXT PRIMARY KEY, v TEXT)`);
  const etatLire = k => { try { return JSON.parse(db.raw.prepare(`SELECT v FROM retours_evolution_etat WHERE k = ?`).get(k)?.v ?? 'null'); } catch { return null; } };
  const etatEcrire = (k, v) => db.raw.prepare(`INSERT INTO retours_evolution_etat(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run(k, JSON.stringify(v));
  const iso = (t = maintenant()) => new Date(t).toISOString();
  const projet = pid => { try { return pid ? db.getProject(pid) : null; } catch { return null; } };
  const fil = id => { try { return id ? db.getThread(id) : null; } catch { return null; } };
  /** Vrai si ce projet (ou ce fil) ne doit rien laisser sortir : projet sensible, ou l'un de ses parents, ou fil incognito. */
  function prive({ project_id = null, thread_id = null } = {}) {
    const t = fil(thread_id);
    if (t?.incognito) return true;
    let p = projet(project_id || t?.project_id), n = 0;
    while (p && n++ < 8) { if (p.sensible) return true; p = p.parent_id ? projet(p.parent_id) : null; }
    return false;
  }

  // ------------------------------------------------------------------ Écriture (toutes les sources passent ici)
  const fichierDe = id => { const d = dossierEvolution(); return d && /^[0-9a-f]{12}$/.test(String(id || '')) ? join(d, `${id}.json`) : null; };
  function lireFiche(id) { const f = fichierDe(id); try { return f ? JSON.parse(readFileSync(f, 'utf8')) : null; } catch { return null; } }
  /** Note la source sur la fiche : type, nombre, dernière fois, et jusqu'à 8 liens (fil, message) — jamais pour un retour privé. */
  function noterSource(ficheId, { type, project_id, thread_id, message_id, prive: estPrive }) {
    const f = fichierDe(ficheId); const x = lireFiche(ficheId); if (!f || !x) return;
    const s = { ...(x.sources || {}) }, e = s[type] || { n: 0, liens: [] };
    e.n = (e.n || 0) + 1; e.dernier = iso();
    if (!estPrive && (thread_id || message_id || project_id)) {
      const l = { projet: project_id || fil(thread_id)?.project_id || null, fil: thread_id || null, message: message_id ? Number(message_id) : null, le: e.dernier };
      e.liens = [...(e.liens || []).filter(y => !(y.fil === l.fil && y.message === l.message)), l].slice(-8);
    }
    if (estPrive) e.prive = (e.prive || 0) + 1;
    s[type] = e; x.sources = s;
    if (estPrive) { x.prive = true; x.projet = null; x.fils = []; }
    try { writeFileSync(f, JSON.stringify(x, null, 1)); } catch (err) { journal(`Retours → Évolution : source non notée sur ${ficheId} (${err.message})`); }
  }

  // Crochet sur autoAm.evolution : TOUTES les sources (y compris celles qui existaient avant ce module : erreurs, garde,
  // rétrospectives, agents) passent par ici. Projet sensible ou fil incognito → résumé neutre avant écriture.
  const origEvolution = autoAm.evolution;
  function evolution(spec = {}) {
    const type = typeDeSource(spec);
    const estPrive = prive(spec);
    const appel = estPrive
      ? { ...spec, titre: titreNeutre(type, spec.outil), constat: '', proposition: '', outil: outilGenerique(spec.outil), project_id: null, thread_id: null, prevenirFil: false,
          signal: spec.signal ? `prive:${type}:${empreinte(spec.signal)}` : `prive:${type}:${outilGenerique(spec.outil) || '-'}` }
      : spec;
    const r = origEvolution(appel);
    if (r?.ok && r.fiche) noterSource(r.fiche, { type, project_id: estPrive ? null : spec.project_id, thread_id: estPrive ? null : spec.thread_id, message_id: estPrive ? null : spec.message_id, prive: estPrive });
    return r ? { ...r, source: type, ...(estPrive ? { neutre: true } : {}) } : r;
  }
  function brancher() { if (autoAm.evolution !== evolution) autoAm.evolution = evolution; return api; }

  /** Point d'entrée commun des nouvelles sources. → résultat d'autoAm.evolution (+ source). */
  function signaler({ source = 'agent', titre, commentaire = '', constat = '', proposition = '', gravite = 'genant', outil = null, project_id = null, thread_id = null, message_id = null, signal = null, origine = null, prevenirFil = false }) {
    if (!SOURCES[source]) return { ok: false, error: `source inconnue (${Object.keys(SOURCES).join(', ')})` };
    const g = GRAVITES.includes(gravite) ? gravite : 'genant';
    const c = [commentaire && `Commentaire : ${uneLigne(commentaire, 600)}`, constat && uneLigne(constat, 800)].filter(Boolean).join(' — ');
    const r = autoAm.evolution({ titre: uneLigne(titre, 160), constat: c, proposition, gravite: g, outil, origine: origine || (source === 'bouton' ? 'proprio' : source === 'agent' ? 'agent' : 'serveur'),
      project_id, thread_id, message_id, signal, source, prevenirFil });
    // Remontée par un agent (#2, 30/11) : l’utilisateur la voit en UNE ligne dans le fil où c'est arrivé, sans réveil ni demande
    // (même clé que la ligne d'autoAm : jamais deux lignes pour la même fiche dans le même fil).
    if (r?.ok && r.fiche && thread_id && !prevenirFil && (source === 'agent' || source === 'auditeur')) {
      try { autoAm.prevenir?.(thread_id, `Signalé à Évolution : ${uneLigne(titre, 160)}${r.deja ? ` (déjà noté, ${r.occurrences}e fois)` : ''}`, `evolution:${r.fiche}`); } catch {}
    }
    return r;
  }

  // ------------------------------------------------------------------ Bouton « Envoyer à Évolution » (message ou fil)
  function depuisInterface({ message_id = null, thread_id = null, commentaire = '', gravite = 'genant' } = {}) {
    let m = null;
    if (message_id) { m = db.raw.prepare(`SELECT id, thread_id, role, author, content FROM messages WHERE id = ?`).get(Number(message_id)); if (!m) return { ok: false, error: 'message introuvable' }; thread_id = m.thread_id; }
    const t = fil(thread_id); if (!t) return { ok: false, error: 'fil introuvable' };
    const p = projet(t.project_id);
    const com = uneLigne(commentaire, 600);
    const titre = com ? uneLigne(com.split(/[.!?\n]/)[0], 140) : m ? `Réponse à revoir dans « ${uneLigne(t.title, 60)} » (${p?.name || t.project_id})` : `Fil à revoir : « ${uneLigne(t.title, 60)} » (${p?.name || t.project_id})`;
    const extrait = m ? `${m.role === 'user' ? 'Message de l’utilisateur' : 'Réponse'} #${m.id} : ${uneLigne(masquerSecrets(m.content), 400)}` : `Fil « ${uneLigne(t.title, 80)} »`;
    return signaler({ source: 'bouton', titre: titre.length >= 8 ? titre : `Retour de l’utilisateur : ${titre}`, commentaire: com, constat: extrait, gravite, project_id: t.project_id, thread_id: t.id, message_id: m?.id || null,
      signal: `bouton:${m ? `m${m.id}` : `t${t.id}`}`, origine: 'proprio' });
  }

  // ------------------------------------------------------------------ 👎 et critiques (skills vivants, classement)
  function depuisVote({ message_id = null, nom, vote, thread_id = null, project_id = null } = {}) {
    if (!(Number(vote) < 0) || !nom) return null; // seuls les 👎 sont des retours ; les 👍 restent dans le classement
    if (message_id && !thread_id) { const m = db.raw.prepare(`SELECT thread_id FROM messages WHERE id = ?`).get(Number(message_id)); thread_id = m?.thread_id || null; }
    const n = uneLigne(nom, 60);
    return signaler({ source: 'vote', titre: `Skill « ${n} » jugé inutile par l’utilisateur (👎)`, constat: 'Vote 👎 sur la ligne « Skill utilisé ».', gravite: 'idee', outil: null,
      project_id: project_id || fil(thread_id)?.project_id || null, thread_id, message_id, signal: `vote:skill:${n}`, origine: 'proprio' });
  }
  function depuisMessage(ev) {
    const m = ev?.message; if (!m || m.role !== 'user' || m.author !== 'proprio') return null;
    const texte = String(m.content || '');
    if (!CRITIQUE.test(texte)) return null;
    const t = fil(ev.thread_id || m.thread_id); if (!t) return null;
    const p = projet(t.project_id);
    // Une fiche par projet (fréquence = nombre de critiques) : pas une fiche par message.
    return signaler({ source: 'critique', titre: `L’utilisateur corrige ou critique des réponses dans « ${uneLigne(p?.name || t.project_id, 60)} »`, constat: `« ${uneLigne(masquerSecrets(texte), 200)} »`, gravite: 'idee',
      project_id: t.project_id, thread_id: t.id, message_id: m.id, signal: `critique:${t.project_id}`, origine: 'serveur' });
  }

  // ------------------------------------------------------------------ Banc réel (rapport.json)
  /** Échecs d'un rapport du banc → retours (titre du scénario + critère, jamais le détail : il peut citer des données copiées). */
  function depuisRapportBanc(rapport, { branche = null, origine = 'nuit' } = {}) {
    const out = [];
    for (const sc of rapport?.scenarios || []) {
      if (sc.ok !== false) continue;
      const crit = (sc.criteres || []).filter(c => c && c.ok === false).slice(0, 5);
      for (const c of crit.length ? crit : [{ nom: 'scénario en échec' }]) {
        out.push(signaler({ source: 'banc', titre: `Banc : « ${uneLigne(sc.titre || sc.id, 70)} » — ${uneLigne(c.nom, 80)}`, constat: `Passage ${origine} du ${String(rapport.debut || '').slice(0, 16)}${branche ? ` (branche ${branche})` : ''}.`, gravite: 'genant',
          signal: `banc:${uneLigne(sc.id, 30)}:${empreinte(c.nom)}`, origine: 'serveur' }));
      }
    }
    return out;
  }
  /** Lit le dernier rapport du banc de nuit s'il est nouveau (une fois par passage). */
  function lireBanc() {
    const d = dossierBanc(); if (!d) return 0;
    const f = join(d, 'dernier', 'sortie', 'rapport.json');
    let st; try { st = statSync(f); } catch { return 0; }
    const cle = `${st.size}:${st.mtimeMs}`;
    if (etatLire('banc:vu') === cle) return 0;
    let r = null; try { r = JSON.parse(readFileSync(f, 'utf8')); } catch { return 0; }
    // Un passage encore en cours (pas de « fin ») est relu plus tard.
    if (!r?.fin && maintenant() - st.mtimeMs < 6 * 3600e3) return 0;
    etatEcrire('banc:vu', cle);
    return depuisRapportBanc(r).length;
  }

  // ------------------------------------------------------------------ Vue (Jacquard — évolution › Retours)
  function vueFiche(f) {
    const p = f.projet ? projet(f.projet) : null;
    const neutre = !!f.prive || (f.projet && prive({ project_id: f.projet }));
    const sources = Object.entries(f.sources || {}).map(([type, e]) => ({ type, libelle: SOURCES[type] || type, n: e.n || 0, dernier: e.dernier || null,
      liens: neutre ? [] : (e.liens || []).filter(l => !prive({ project_id: l.projet, thread_id: l.fil })).slice(-3) }));
    if (!sources.length) sources.push({ type: typeDeSource({ signal: f.signal, origine: f.origine }), libelle: SOURCES[typeDeSource({ signal: f.signal, origine: f.origine })], n: f.occurrences || 1, dernier: f.derniere, liens: neutre ? [] : (f.fils || []).slice(-3).map(x => ({ projet: f.projet, fil: x })) });
    return {
      id: f.id, titre: neutre ? titreNeutre(sources[0]?.type, f.outil) : f.titre, gravite: f.gravite || 'genant', occurrences: f.occurrences || 1, statut: f.statut || 'nouveau',
      raison: f.raison || null, commit: f.commit || null, premiere: f.premiere, derniere: f.derniere, origine: f.origine, outil: outilGenerique(f.outil),
      constat: neutre ? '' : uneLigne(f.constat, 400), proposition: neutre ? '' : uneLigne(f.proposition, 300), projet: neutre ? null : f.projet || null, projet_nom: neutre ? null : p?.name || null,
      noyau: !!f.feedback?.noyau, chantier: f.chantier || null, pilote: f.pilote || null, neutre, sources,
      preuve_fermeture: f.preuve_fermeture ? { regle: f.preuve_fermeture.regle, commit: f.preuve_fermeture.commit || null, le: f.preuve_fermeture.le || null, test: f.preuve_fermeture.test || null, message: neutre ? '' : uneLigne(f.preuve_fermeture.message, 160) } : null,
    };
  }
  function liste({ statut = null, limite = 200, visible = () => true } = {}) {
    let l = (autoAm.fiches?.() || []).filter(f => !f.projet || f.prive || visible(f.projet)).map(vueFiche);
    const compte = { total: l.length, nouveau: 0, en_cours: 0, a_verifier: 0, fait: 0, ecarte: 0 };
    for (const x of l) compte[x.statut] = (compte[x.statut] || 0) + 1;
    if (statut === 'ouvertes') l = l.filter(x => !['fait', 'ecarte'].includes(x.statut));
    else if (statut) l = l.filter(x => x.statut === statut);
    return { compte, retours: trierRetours(l).slice(0, Math.max(1, Math.min(Number(limite) || 200, 500))) };
  }
  /** Statut changé par l’utilisateur depuis la vue (« ecarte » demande une raison, « fait » un commit). */
  function changerStatut(id, { statut, raison = '', commit = null, commitConnu = () => true } = {}) {
    return autoAm.suivreFiche(id, { statut, raison, commit, par: 'proprio', commitConnu });
  }

  // ------------------------------------------------------------------ Bus et passage régulier
  function observer(ev) {
    if (ev?.type === 'message' && ev.message?.role === 'user') { try { depuisMessage(ev); } catch (e) { journal(`Retours → Évolution : critique non lue (${e.message})`); } }
  }
  runner?.bus?.on?.('ev', observer);
  let minuteur = null;
  /** Fiches déjà corrigées en service : fermées (ou « à vérifier ») avec preuve, au plus une fois par fermetureMs. */
  function fermerCorrigees({ forcer = false } = {}) {
    if (!fermeture) return null;
    const der = etatLire('fermeture:derniere');
    if (!forcer && der && maintenant() - Date.parse(der) < fermetureMs) return null;
    // Audit croisé du 03/12 : pas juste après le démarrage, ni pendant un tour d'agent (fermeture.pret) ; passage asynchrone.
    if (!forcer && typeof fermeture.pret === 'function' && !fermeture.pret()) return null;
    etatEcrire('fermeture:derniere', iso());
    const r = fermeture.passage();
    if (r && typeof r.catch === 'function') r.catch(e => journal(`Retours → Évolution : fermeture des fiches corrigées en échec (${e.message})`));
    return r;
  }
  const regulier = () => { try { lireBanc(); } catch (e) { journal(`Retours → Évolution : banc non lu (${e.message})`); } try { fermerCorrigees(); } catch (e) { journal(`Retours → Évolution : fermeture des fiches corrigées en échec (${e.message})`); } };
  function demarrer(ms = 10 * 60e3) { if (minuteur) return; regulier(); minuteur = setInterval(regulier, ms); minuteur.unref?.(); }
  const arreter = () => { clearInterval(minuteur); minuteur = null; };

  const api = { fermerCorrigees, brancher, evolution, signaler, depuisInterface, depuisVote, depuisMessage, depuisRapportBanc, lireBanc, liste, vueFiche, changerStatut, prive, observer, demarrer, arreter, lireFiche };
  return api;
}
