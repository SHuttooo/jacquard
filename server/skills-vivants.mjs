// Skills vivants (demande de l’utilisateur, 30/11) : premier consommateur du classement commun (server/classement.mjs).
//   1. Notation : chaque usage d'un skill (lire_skill, ou l'outil Skill des CLI) est un usage classé ; à la fin du tour,
//      une ligne discrète « 📚 Skill utilisé : … 👍 👎 » (facultative) ; ses critiques dans les messages suivants, ses
//      relances et la rétrospective comptent aussi (classement.mjs).
//   2. Compétition : les skills qui couvrent la même tâche (même « categorie: », ou descriptions proches) forment un
//      groupe ; l'agent reçoit le mieux classé en premier, ~10 % d'exploration, les durablement mauvais sortent de la
//      liste donnée aux agents (jamais supprimés : toujours dans la Bibliothèque et lisibles avec lire_skill).
//   3. Veille : quand aucun skill ne couvre une demande (lire_skill d'un skill inconnu, bibliothèque sans résultat,
//      rétrospective qui parle d'un skill manquant), un besoin est noté ; la veille (toutes les heures, plafonnée) lit des
//      collections PUBLIQUES de skills sur GitHub, en lecture seule : catalogue entier téléchargé et comparé ICI (aucun
//      mot de la demande n'est envoyé), licence vérifiée (MIT, Apache-2.0, CC-BY), réputation (étoiles, dépôt actif),
//      texte seulement (un skill accompagné de scripts est refusé), contrôles de sécurité (controlerSkill) avant et après
//      réécriture en français par un petit modèle, puis ajout aux skills de Jacquard marqué « importé · à l'essai » avec sa
//      source. DEPUIS LE 07/12 (module « Skills et rôles », règle absolue de l’utilisateur) : la méthode réécrite est en plus
//      nettoyée (ni script, ni lien, ni commande, ni bloc de code : server/methodes-sures.mjs, refusée s'il en reste) et
//      enregistrée DÉSACTIVÉE, « à relire » : rien n'est donné aux agents avant la validation de l’utilisateur dans le module.
//      La veille ne passe plus toutes les heures : une fois par semaine, menée par le module (server/skills-module.mjs),
//      sauf réglage veille_skills.immediat: true. Pour les serveurs MCP : des SUGGESTIONS seulement (un MCP exécute du code) — l’utilisateur installe lui-même ;
//      la recherche n'envoie que des mots du lexique générique ci-dessous (jamais un mot de la demande hors lexique).
//   Réseau : requêtes GET du serveur vers api.github.com et raw.githubusercontent.com seulement (liste fermée) ; ce n'est
//   pas un outil d'agent, le garde n'intervient pas ; rien n'est écrit dehors.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { createHash } from 'node:crypto';
import { controlerSkill, mots, jaccard } from './auto-amelioration.mjs';
import { preparerMethode } from './methodes-sures.mjs';

export const REGLAGES_VEILLE = {
  actif: true, imports_par_jour: 3, passes_par_jour: 6, besoins_par_jour: 20, etoiles_min: 100, etoiles_min_source_connue: 20,
  immediat: false, // 07/12 : la veille passe une fois par semaine (module « Skills et rôles ») ; true = à chaque besoin + toutes les heures
  index_jours: 7, skills_par_depot: 60, modeles: ['claude:haiku', 'antigravity:flash'],
  // Collections reconnues (lues en entier, comparées ici). D'autres sont découvertes par le sujet GitHub « claude-skills ».
  sources: ['anthropics/skills', 'obra/superpowers', 'ComposioHQ/awesome-claude-skills'],
};
export const HOTES = new Set(['api.github.com', 'raw.githubusercontent.com']);
export const LICENCES_OK = new Set(['MIT', 'Apache-2.0', 'CC-BY-4.0', 'CC-BY-3.0']);

// Lexique générique français → anglais : sert à comparer une demande aux catalogues (anglais) et, pour les suggestions
// MCP, c'est la SEULE source des mots envoyés dans une recherche.
export const LEXIQUE = {
  revue: ['review'], relecture: ['review'], code: ['code'], test: ['test', 'testing'], tests: ['test', 'testing'], debogage: ['debug', 'debugging'], bug: ['debug', 'bug'],
  mail: ['email'], mails: ['email'], courriel: ['email'], email: ['email'], agenda: ['calendar'], calendrier: ['calendar'], reunion: ['meeting'], compte: ['report'], rapport: ['report'],
  presentation: ['presentation', 'slides', 'pptx'], diapositives: ['slides', 'pptx'], tableur: ['spreadsheet', 'xlsx'], excel: ['xlsx', 'spreadsheet'], pdf: ['pdf'], word: ['docx'], document: ['document', 'docx'],
  image: ['image'], images: ['image'], dessin: ['drawing', 'art'], design: ['design'], interface: ['frontend', 'ui'], web: ['web', 'webapp'], site: ['website', 'web'], navigateur: ['browser'],
  api: ['api'], base: ['database'], donnees: ['data'], sql: ['sql', 'database'], securite: ['security'], traduction: ['translation'], ecriture: ['writing'], redaction: ['writing'], resume: ['summary', 'summarize'],
  recherche: ['research', 'search'], planification: ['planning', 'plan'], plan: ['plan', 'planning'], brainstorming: ['brainstorming'], idees: ['brainstorming', 'ideas'], git: ['git'], commit: ['git', 'commit'],
  deploiement: ['deploy', 'deployment'], docker: ['docker'], cloud: ['cloud'], fichiers: ['files', 'filesystem'], musique: ['music'], video: ['video'], audio: ['audio'], analyse: ['analysis', 'analyze'],
  graphique: ['chart', 'visualization'], visualisation: ['visualization'], marketing: ['marketing'], vente: ['sales'], finance: ['finance'], mcp: ['mcp'], skill: ['skill'], prompt: ['prompt'], automatisation: ['automation'],
  python: ['python'], javascript: ['javascript'], typescript: ['typescript'], refactorisation: ['refactor', 'refactoring'], documentation: ['documentation', 'docs'], architecture: ['architecture'], journal: ['changelog', 'log'],
};
const EN = new Set(Object.values(LEXIQUE).flat());
const sansAccents = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Mots génériques d'un texte : seulement ceux du lexique (français) et leurs équivalents anglais. Pur. */
export function motsGeneriques(texte) {
  const brut = sansAccents(texte).replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean);
  const fr = [...new Set(brut.filter(w => LEXIQUE[w]))].slice(0, 6);
  const en = [...new Set([...fr.flatMap(w => LEXIQUE[w]), ...brut.filter(w => EN.has(w))])].slice(0, 8);
  return { fr, en };
}
/** Licence d'après le texte d'un fichier LICENSE. Pur. */
export function detecterLicence(t) {
  t = String(t || '');
  if (/Permission is hereby granted, free of charge/i.test(t) || /^\s*MIT License/i.test(t)) return 'MIT';
  if (/Apache License[\s,]*Version 2\.0/i.test(t)) return 'Apache-2.0';
  if (/Attribution[- ](NonCommercial|NoDerivatives|ShareAlike)|\bBY-(NC|ND|SA)\b/i.test(t)) return null;
  if (/Creative Commons Attribution 4\.0/i.test(t)) return 'CC-BY-4.0';
  if (/Creative Commons Attribution 3\.0/i.test(t)) return 'CC-BY-3.0';
  return null;
}
export function analyserSkillMd(texte) {
  const t = String(texte || '').replace(/\r\n/g, '\n');
  const fm = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(t);
  const champ = k => fm && (new RegExp(`^${k}:\\s*["']?(.*?)["']?\\s*$`, 'm').exec(fm[1]) || [])[1] || '';
  return { nom: champ('name'), description: champ('description'), corps: fm ? fm[2] : t };
}
/** Vérifications d'import (licence, réputation, texte seul) d'une entrée du catalogue. Pur. → { ok, raisons } */
export function verifierImport(e, R = REGLAGES_VEILLE) {
  const raisons = [];
  if (!LICENCES_OK.has(e.licence)) raisons.push(`licence ${e.licence || 'inconnue'} (acceptées : MIT, Apache-2.0, CC-BY)`);
  if (e.archive) raisons.push('dépôt archivé');
  const min = e.connue ? R.etoiles_min_source_connue : R.etoiles_min;
  if (!(e.etoiles >= min)) raisons.push(`réputation trop faible (${e.etoiles ?? '?'} étoiles, ${min} au moins)`);
  if (e.scripts?.length) raisons.push(`accompagné de scripts (${e.scripts.slice(0, 3).join(', ')}) : seul du texte est importé`);
  return { ok: !raisons.length, raisons };
}
/** Groupes de skills concurrents : même « categorie: », sinon descriptions proches (Jaccard ≥ 0,3). Pur. → Map nom → groupe */
export function groupesSkills(skills, seuil = 0.3) {
  const parent = new Map(skills.map(k => [k.nom, k.nom]));
  const racine = n => { while (parent.get(n) !== n) n = parent.get(n); return n; };
  const unir = (a, b) => { const x = racine(a), y = racine(b); if (x !== y) parent.set(y, x); };
  const sac = new Map(skills.map(k => [k.nom, mots(`${k.nom.replace(/-/g, ' ')} ${(k.mots || []).join(' ')} ${k.description || ''}`)]));
  const libres = skills.filter(k => !k.categorie);
  for (let i = 0; i < libres.length; i++) for (let j = i + 1; j < libres.length; j++)
    if (jaccard(sac.get(libres[i].nom), sac.get(libres[j].nom)) >= seuil) unir(libres[i].nom, libres[j].nom);
  const membres = new Map();
  for (const k of libres) { const r = racine(k.nom); if (!membres.has(r)) membres.set(r, []); membres.get(r).push(k.nom); }
  const out = new Map();
  for (const k of skills) if (k.categorie) out.set(k.nom, `categorie:${sansAccents(k.categorie)}`);
  for (const [, l] of membres) {
    if (l.length === 1) { out.set(l[0], l[0]); continue; }
    // Libellé : le mot commun le plus fréquent.
    const n = new Map(); for (const nom of l) for (const w of sac.get(nom)) n.set(w, (n.get(w) || 0) + 1);
    const mot = [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || l[0];
    for (const nom of l) out.set(nom, `proches:${mot}`);
  }
  return out;
}
const libelleGroupe = g => g.startsWith('categorie:') ? g.slice(10) : g.startsWith('proches:') ? `« ${g.slice(8)} »` : null;

export function createSkillsVivants({ db, classement, competences, runner = null, dataDir, fetch: fetchImpl = globalThis.fetch, traduire = null,
  getProviders = () => ({ byId: {} }), resolveChain = () => [], reglages = () => ({}), maintenant = () => Date.now(), journal = () => {}, planifier = (f, ms) => { const t = setTimeout(f, ms); t.unref?.(); return t; } }) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS skill_besoins (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE NOT NULL, fr TEXT, en TEXT, source TEXT,
    thread_id TEXT, project_id TEXT, at TEXT NOT NULL, statut TEXT NOT NULL DEFAULT 'attente', resultat TEXT, traite_le TEXT)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS skill_imports (id INTEGER PRIMARY KEY AUTOINCREMENT, depot TEXT NOT NULL, chemin TEXT NOT NULL, nom TEXT, statut TEXT NOT NULL,
    raisons TEXT, licence TEXT, etoiles INTEGER, url TEXT, besoin_id INTEGER, at TEXT NOT NULL, UNIQUE (depot, chemin))`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS veille_suggestions (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, nom TEXT NOT NULL, url TEXT UNIQUE NOT NULL,
    description TEXT, licence TEXT, etoiles INTEGER, besoin_id INTEGER, statut TEXT NOT NULL DEFAULT 'proposee', at TEXT NOT NULL)`);
  const R = () => {
    const r = { ...REGLAGES_VEILLE, ...(reglages() || {}) };
    // Instances de test : veille coupée sauf JACQUARD_VEILLE=1 (jamais d'appel réseau réel pendant les tests).
    r.actif = r.actif !== false && (!process.env.JACQUARD_TEST_DIR || process.env.JACQUARD_VEILLE === '1');
    return r;
  };
  const iso = (t = maintenant()) => new Date(t).toISOString();
  const jour = () => iso(maintenant() - 864e5);
  const emit = ev => { try { runner?.emit?.(ev); } catch {} };
  const dossierVeille = join(dataDir, 'skills-veille');

  // ------------------------------------------------------------------ Notation et compétition
  let cacheGroupes = { at: 0, cle: '', map: new Map() };
  function groupes(liste) {
    const cle = liste.map(k => `${k.nom}:${k.categorie || ''}:${(k.description || '').length}`).join('|');
    if (cle !== cacheGroupes.cle || maintenant() - cacheGroupes.at > 600e3) cacheGroupes = { at: maintenant(), cle, map: groupesSkills(liste) };
    return cacheGroupes.map;
  }
  const listeDe = project_id => { try { return competences.lister(project_id || null); } catch { return []; } };
  const groupeDe = (nom, project_id) => groupes(listeDe(project_id)).get(nom) || nom;
  /** Ordre donné aux agents : meilleur d'abord par groupe, exploration ~10 %, sortis retirés. */
  function ordonner(liste) {
    if (!liste?.length) return liste || [];
    const g = groupes(liste), par = new Map(liste.map(k => [k.nom, k]));
    const { ordre } = classement.classer('skill', liste.map(k => ({ id: k.nom, groupe: g.get(k.nom) || k.nom })));
    return ordre.map(c => ({ ...par.get(c.id), ...(c.exploration ? { exploration: true } : {}) }));
  }
  /** Fiches de la Bibliothèque : note, rang dans le groupe, usages, tendance, origine, sortie. */
  function enrichir(liste, { tous = liste, trier = false } = {}) {
    const g = groupes(tous);
    const tousK = tous.map(k => ({ id: k.nom, groupe: g.get(k.nom) || k.nom }));
    const { ordre, sortis } = classement.classer('skill', tousK);
    const info = new Map([...ordre, ...sortis].map(c => [c.id, c]));
    const out = liste.map(k => {
      const c = info.get(k.nom); const s = c?.stats || classement.stats('skill', k.nom);
      const grp = c?.groupe || k.nom;
      return { ...k, note: s.note, score: s.score, usages: s.usages, tendance: s.tendance, sorti: s.sorti, essai: !!s.essai || undefined, force: s.force, signaux: s.signaux,
        rang: c?.rang || 1, sur: c?.sur || 1, groupe: libelleGroupe(grp) };
    });
    return trier ? out.sort((a, b) => (a.sorti - b.sorti) || b.score - a.score) : out;
  }

  // Usages : lire_skill (routes des agents) et outil Skill des CLI (bus). Ligne de retour à la fin du tour.
  const aNoter = new Map(); // fil → Map(nom → usage)
  // Module « Skills et rôles » (07/12) : compétence cherchée juste avant par ce fil (chercher_skill) → l'usage est noté
  // pour cette compétence (tache « c:<compétence> »), ce qui donne la note par compétence.
  let competenceDuFil = () => null;
  const brancherCompetence = f => { competenceDuFil = typeof f === 'function' ? f : () => null; };
  function usage(nom, { thread_id = null, project_id = null, source = 'lire_skill' } = {}) {
    nom = String(nom || '').replace(/^.*:/, '').trim(); if (!nom) return null;
    const th = thread_id ? db.getThread(thread_id) : null;
    if (th?.incognito) return null;
    const pid = project_id || th?.project_id || null;
    if (!listeDe(pid).some(k => k.nom === nom)) return null;
    let comp = null; try { comp = thread_id ? competenceDuFil(thread_id, nom) : null; } catch {}
    const id = classement.usage({ categorie: 'skill', tache: comp ? `c:${comp}` : groupeDe(nom, pid), candidat: nom, thread_id, project_id: pid, source });
    if (id && thread_id) { if (!aNoter.has(thread_id)) aNoter.set(thread_id, new Map()); aNoter.get(thread_id).set(nom, id); }
    return id;
  }
  function finDeTour(thread_id) {
    const m = aNoter.get(thread_id); aNoter.delete(thread_id);
    if (!m?.size) return null;
    const th = db.getThread(thread_id); if (!th || th.incognito) return null;
    const l = [...m].map(([nom, usage]) => ({ nom, usage }));
    const msg = db.addMessage({ thread_id, role: 'evenement', author: 'jacquard', content: `📚 Skill utilisé : ${l.map(x => `« ${x.nom} »`).join(', ')} — utile ?`, meta: { skill_retour: l } });
    emit({ type: 'message', thread_id, project_id: th.project_id, message: msg });
    return msg;
  }
  /** 👍 / 👎 depuis la ligne du fil : vote sur l'usage, et la ligne garde le choix. */
  function voterLigne(message_id, nom, vote) {
    const m = db.raw.prepare(`SELECT id, thread_id, meta FROM messages WHERE id = ?`).get(Number(message_id));
    let meta = {}; try { meta = JSON.parse(m?.meta || '{}') || {}; } catch {}
    const x = (meta.skill_retour || []).find(k => k.nom === nom);
    if (!x) throw new Error('retour introuvable');
    const r = classement.voter(x.usage, vote);
    x.vote = Math.sign(Number(vote) || 0) || undefined;
    db.raw.prepare(`UPDATE messages SET meta = ? WHERE id = ?`).run(JSON.stringify(meta), m.id);
    emit({ type: 'message_maj', thread_id: m.thread_id, project_id: db.getThread(m.thread_id)?.project_id, id: m.id });
    return { ok: true, nom, vote: x.vote || 0, note: r.stats.note };
  }
  function observer(ev) {
    if (ev?.type === 'tool' && ev.tool && ev.thread_id) {
      const n = String(ev.tool.name || '');
      if (n === 'Skill') usage(ev.tool.input?.skill || ev.tool.input?.command || ev.tool.input?.name, { thread_id: ev.thread_id, source: 'Skill' });
      else if (/^(mcp__jacquard__)?lire_skill$/.test(n) && ev.tool.input?.nom) usage(ev.tool.input.nom, { thread_id: ev.thread_id, source: 'lire_skill' });
    } else if (ev?.type === 'busy' && ev.thread_id && !ev.busy) finDeTour(ev.thread_id);
  }
  runner?.bus?.on?.('ev', ev => { try { observer(ev); } catch (e) { journal(`Skills vivants : événement non lu (${e.message})`); } });

  // ------------------------------------------------------------------ Besoins (aucun skill ne couvre la demande)
  /** Note un besoin. Seuls les mots du lexique générique sont gardés (rien de personnel). → id ou null */
  function besoin({ texte, source = 'agent', thread_id = null, project_id = null }) {
    const th = thread_id ? db.getThread(thread_id) : null;
    if (th?.incognito) return null;
    try { if (project_id && db.getProject(project_id)?.sensible) return null; } catch {}
    const g = motsGeneriques(texte);
    if (!g.en.length) return null;
    const cle = [...g.en].sort().join(' ');
    const deja = db.raw.prepare(`SELECT id, at FROM skill_besoins WHERE cle = ?`).get(cle);
    if (deja) return deja.id;
    if (db.raw.prepare(`SELECT COUNT(*) n FROM skill_besoins WHERE at >= ?`).get(jour()).n >= R().besoins_par_jour) return null;
    const id = Number(db.raw.prepare(`INSERT INTO skill_besoins(cle, fr, en, source, thread_id, project_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(cle, g.fr.join(' '), g.en.join(' '), source, thread_id, project_id, iso()).lastInsertRowid);
    // 07/12 : le besoin attend la veille de la semaine (module « Skills et rôles »), sauf réglage immediat.
    if (R().actif && R().immediat) planifier(() => veille().catch(() => {}), 30e3);
    return id;
  }

  // ------------------------------------------------------------------ Lecture des collections publiques (GET seulement)
  async function obtenir(url, { json = true, max = 400e3 } = {}) {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !HOTES.has(u.hostname)) throw new Error(`hôte non permis : ${u.hostname}`);
    const r = await fetchImpl(url, { method: 'GET', headers: { 'user-agent': 'jacquard-veille-skills', accept: json ? 'application/vnd.github+json' : 'text/plain' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`${u.hostname} : HTTP ${r.status}`);
    const t = (await r.text()).slice(0, max);
    return json ? JSON.parse(t) : t;
  }
  const raw = (depot, branche, chemin) => `https://raw.githubusercontent.com/${depot}/${branche}/${chemin.split('/').map(encodeURIComponent).join('/')}`;
  async function lireDepot(depot, connue) {
    const r = await obtenir(`https://api.github.com/repos/${depot}`);
    const branche = r.default_branch || 'main';
    const arbre = await obtenir(`https://api.github.com/repos/${depot}/git/trees/${encodeURIComponent(branche)}?recursive=1`, { max: 3e6 });
    const chemins = (arbre.tree || []).filter(x => x.type === 'blob').map(x => x.path);
    const out = [];
    for (const chemin of chemins.filter(p => /(^|\/)SKILL\.md$/.test(p)).slice(0, R().skills_par_depot)) {
      const dossier = posix.dirname(chemin);
      const fichiers = chemins.filter(p => dossier === '.' ? !p.includes('/') : p.startsWith(dossier + '/')).map(p => dossier === '.' ? p : p.slice(dossier.length + 1));
      const scripts = fichiers.filter(f => !/(^|\/)(SKILL\.md|LICEN[CS]E(\.\w+)?|README\.md)$/i.test(f) && !/\.(md|txt)$/i.test(f));
      const lic = fichiers.find(f => /^LICEN[CS]E(\.\w+)?$/i.test(f));
      let a = { nom: '', description: '' }; try { a = analyserSkillMd(await obtenir(raw(depot, branche, chemin), { json: false, max: 4000 })); } catch {}
      out.push({ depot, chemin, branche, dossier, nom: a.nom || posix.basename(dossier), description: a.description.slice(0, 600), etoiles: r.stargazers_count ?? null, archive: !!r.archived,
        licence_depot: r.license?.spdx_id && r.license.spdx_id !== 'NOASSERTION' ? r.license.spdx_id : null, licence_fichier: lic ? `${dossier === '.' ? '' : dossier + '/'}${lic}` : null, scripts, connue });
    }
    return out;
  }
  async function indexer({ forcer = false } = {}) {
    const f = join(dossierVeille, 'index.json');
    try { const x = JSON.parse(readFileSync(f, 'utf8')); if (!forcer && maintenant() - Date.parse(x.at) < R().index_jours * 864e5 && x.entrees?.length) return x.entrees; } catch {}
    const r = R(), entrees = [], erreurs = [];
    let decouverts = [];
    try { decouverts = ((await obtenir(`https://api.github.com/search/repositories?q=${encodeURIComponent(`topic:claude-skills stars:>=${r.etoiles_min}`)}&sort=stars&per_page=5`)).items || []).map(i => i.full_name); } catch (e) { erreurs.push(e.message); }
    for (const d of [...new Set([...r.sources, ...decouverts])].slice(0, 8)) {
      try { entrees.push(...await lireDepot(d, r.sources.includes(d))); } catch (e) { erreurs.push(`${d} : ${e.message}`); }
    }
    if (entrees.length) { mkdirSync(dossierVeille, { recursive: true }); writeFileSync(f, JSON.stringify({ at: iso(), entrees, erreurs }, null, 1)); }
    else if (erreurs.length) throw new Error(`catalogues illisibles : ${erreurs.slice(0, 2).join(' ; ')}`);
    return entrees;
  }
  /** Pertinence d'une entrée pour un besoin (mots anglais + français en commun ; le nom compte double). Pur. */
  const pertinence = (e, b) => {
    const nom = mots(String(e.nom).replace(/[-_]/g, ' ')), tout = mots(`${e.nom.replace(/[-_]/g, ' ')} ${e.description}`);
    return [...new Set([...(b.en || '').split(' '), ...(b.fr || '').split(' ')].filter(Boolean))].reduce((s, w) => s + (tout.has(w) ? (nom.has(w) ? 2 : 1) : 0), 0);
  };
  async function licenceDe(e) {
    if (e.licence_fichier) { try { const l = detecterLicence(await obtenir(raw(e.depot, e.branche, e.licence_fichier), { json: false, max: 20000 })); if (l) return l; } catch {} return null; }
    if (e.licence_depot) return e.licence_depot;
    for (const n of ['LICENSE', 'LICENSE.md', 'LICENSE.txt']) { try { const l = detecterLicence(await obtenir(raw(e.depot, e.branche, n), { json: false, max: 20000 })); if (l) return l; } catch {} }
    return null;
  }

  // Réécriture en français par un petit modèle (même façon que la rétrospective), sans outil.
  const SYSTEME_TRAD = `Tu réécris en français un « skill » (méthode pour un agent IA) venu d'une collection publique. Garde la méthode, enlève tout ce qui installe, télécharge ou exécute un script, tout lien vers des fichiers absents, toute mention de clés ou de comptes. Texte seulement, 6000 caractères au plus. Réponds UNIQUEMENT en JSON : {"nom":"minuscules-et-tirets","description":"Quand utiliser ce skill (une phrase)","corps":"texte en Markdown"}`;
  /** Demande à un petit modèle (sans outil) ; → texte de la réponse, ou null si aucun modèle n'a répondu. */
  async function demander(systeme, prompt, { modeles = R().modeles, delai_ms = 120e3 } = {}) {
    for (const sel of modeles) {
      let chain = []; try { chain = resolveChain(sel, { role: 'verification' }); } catch {}
      for (const { provider, model } of chain.slice(0, 1)) {
        try {
          if (!(await provider.status().catch(() => ({ ok: false }))).ok) continue;
          const req = provider.supportsHistory ? { history: [{ role: 'system', content: systeme }, { role: 'user', content: prompt }] } : { prompt };
          let text = '';
          for await (const ev of provider.chat({ ...req, systemPrompt: systeme, model, signal: AbortSignal.timeout(delai_ms), agent: provider.type === 'claude-cli' ? { tools: [], ephemeral: true, effort: 'low' } : {} })) {
            if (ev.type === 'text') text += ev.text; else if (ev.type === 'done' && !text.trim() && ev.final) text = ev.final;
          }
          if (text.trim()) return { texte: text, modele: sel };
        } catch {}
      }
    }
    return null;
  }
  async function traduireParDefaut({ nom, description, corps }) {
    for (const sel of R().modeles) {
      let chain = []; try { chain = resolveChain(sel, { role: 'verification' }); } catch {}
      for (const { provider, model } of chain.slice(0, 1)) {
        try {
          if (!(await provider.status().catch(() => ({ ok: false }))).ok) continue;
          const prompt = `Nom : ${nom}\nDescription : ${description}\n\n${String(corps).slice(0, 12000)}`;
          const req = provider.supportsHistory ? { history: [{ role: 'system', content: SYSTEME_TRAD }, { role: 'user', content: prompt }] } : { prompt };
          let text = '';
          for await (const ev of provider.chat({ ...req, systemPrompt: SYSTEME_TRAD, model, signal: AbortSignal.timeout(120e3), agent: provider.type === 'claude-cli' ? { tools: [], ephemeral: true, effort: 'low' } : {} })) {
            if (ev.type === 'text') text += ev.text; else if (ev.type === 'done' && !text.trim() && ev.final) text = ev.final;
          }
          const j = JSON.parse((text.match(/\{[\s\S]*\}/) || ['{}'])[0]);
          if (j.description && j.corps) return j;
        } catch {}
      }
    }
    return null;
  }

  const importsDuJour = () => db.raw.prepare(`SELECT COUNT(*) n FROM skill_imports WHERE statut = 'importe' AND at >= ?`).get(jour()).n;
  const passesDuJour = () => db.raw.prepare(`SELECT COUNT(*) n FROM skill_besoins WHERE traite_le >= ?`).get(jour()).n;
  const noterImport = (e, statut, extra = {}) => db.raw.prepare(`INSERT OR REPLACE INTO skill_imports(depot, chemin, nom, statut, raisons, licence, etoiles, url, besoin_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(e.depot, e.chemin, extra.nom || e.nom, statut, extra.raisons ? JSON.stringify(extra.raisons) : null, extra.licence || null, e.etoiles ?? null, `https://github.com/${e.depot}/blob/${e.branche}/${e.chemin}`, extra.besoin_id ?? null, iso());

  /** Essaie d'importer une entrée du catalogue. → { ok, nom } ou { ok: false, raisons } */
  async function importer(e, { besoin_id = null, thread_id = null } = {}) {
    const R0 = R();
    if (importsDuJour() >= R0.imports_par_jour) return { ok: false, raisons: [`plafond de ${R0.imports_par_jour} imports par jour atteint`], plafond: true };
    const licence = await licenceDe(e);
    const v = verifierImport({ ...e, licence }, R0);
    if (!v.ok) { noterImport(e, 'refuse', { raisons: v.raisons, licence, besoin_id }); return { ok: false, raisons: v.raisons }; }
    let a; try { a = analyserSkillMd(await obtenir(raw(e.depot, e.branche, e.chemin), { json: false, max: 60000 })); } catch (err) { return { ok: false, raisons: [`lecture : ${err.message}`] }; }
    const c0 = controlerSkill({ nom: 'import', description: a.description || e.description, corps: a.corps.slice(0, 7900) });
    const c0r = c0.raisons.filter(x => !/^skill trop long/.test(x));
    if (c0r.length) { noterImport(e, 'refuse', { raisons: c0r, licence, besoin_id }); return { ok: false, raisons: c0r }; }
    const t = await (traduire || traduireParDefaut)({ nom: e.nom, description: a.description || e.description, corps: a.corps, source: e });
    if (!t) return { ok: false, raisons: ['réécriture en français indisponible (réessayé plus tard)'], reessayer: true };
    const existants = new Set(listeDe(null).map(k => k.nom));
    let nom = sansAccents(t.nom || e.nom).replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'skill-importe';
    if (existants.has(nom)) nom = `${nom.slice(0, 31)}-importe`;
    // Règle absolue (07/12) : méthode nettoyée (ni script, ni lien, ni commande, ni bloc de code), refusée s'il en reste.
    const c = preparerMethode({ nom, description: t.description, corps: t.corps });
    if (!c.ok) { noterImport(e, 'refuse', { raisons: c.raisons, licence, besoin_id, nom }); return { ok: false, raisons: c.raisons }; }
    const url = `https://github.com/${e.depot}/blob/${e.branche}/${e.chemin}`;
    // DÉSACTIVÉE avant même d'être écrite (aucun agent ne la voit), « à relire » dans le module ; la source est dans l'en-tête.
    competences.etats?.regler('skill', nom, { actif: false, statut: 'a_relire', par: 'veille', info: { origine: 'veille', source: url, licence, empreinte: empreinte(a.corps), retraits: c.retraits } });
    competences.ecrire('jacquard', nom, { description: c.description, corps: c.corps, entete: { origine: 'importe', source: url, licence } });
    classement.declarer('skill', nom, { prior: 0.5, essai: true, info: { source: url, licence } });
    noterImport(e, 'importe', { licence, besoin_id, nom });
    journal(`Méthode importée, désactivée et à relire : « ${nom} » (${e.depot}, ${licence})`);
    const th = thread_id ? db.getThread(thread_id) : null;
    if (th && !th.incognito) {
      const m = db.addMessage({ thread_id, role: 'evenement', author: 'jacquard', content: `📚 Nouvelle méthode importée, désactivée en attendant ta relecture : « ${nom} » (${e.depot}, licence ${licence}) — module Skills et rôles › À relire.`, meta: { skill_importe: { nom, url } } });
      emit({ type: 'message', thread_id, project_id: th.project_id, message: m });
    }
    emit({ type: 'competence' });
    return { ok: true, nom, url, licence };
  }

  /** Suggestions de serveurs MCP (jamais installés) : recherche par mots du lexique seulement. */
  async function suggererMcp(b) {
    const en = String(b.en || '').split(' ').filter(w => EN.has(w)).slice(0, 3);
    if (!en.length) return [];
    const q = `${en.join(' ')} topic:mcp-server stars:>=${R().etoiles_min}`;
    const items = (await obtenir(`https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&per_page=5`)).items || [];
    const out = [];
    for (const i of items) {
      const lic = i.license?.spdx_id;
      if (!LICENCES_OK.has(lic) || i.archived) continue;
      db.raw.prepare(`INSERT OR IGNORE INTO veille_suggestions(type, nom, url, description, licence, etoiles, besoin_id, at) VALUES ('mcp', ?, ?, ?, ?, ?, ?, ?)`)
        .run(i.full_name, i.html_url, String(i.description || '').slice(0, 300), lic, i.stargazers_count, b.id, iso());
      out.push(i.full_name); if (out.length >= 3) break;
    }
    return out;
  }

  let enCours = null;
  /** Une passe de veille : besoins en attente, dans les plafonds. Ne lève jamais. */
  function veille({ forcer = false } = {}) {
    if (enCours) return enCours;
    enCours = (async () => {
      const r = R(), bilan = { besoins: 0, importes: [], refuses: 0, suggestions: [] };
      try {
        if (!r.actif && !forcer) return { ...bilan, inactif: true };
        const attente = db.raw.prepare(`SELECT * FROM skill_besoins WHERE statut = 'attente' ORDER BY id LIMIT 5`).all();
        if (!attente.length) return bilan;
        let entrees = null;
        for (const b of attente) {
          if (passesDuJour() >= r.passes_par_jour) { bilan.plafond = `plafond de ${r.passes_par_jour} recherches par jour`; break; }
          bilan.besoins++;
          let res = { statut: 'rien' };
          try {
            entrees = entrees || await indexer();
            const deja = new Set(db.raw.prepare(`SELECT depot || '|' || chemin k FROM skill_imports`).all().map(x => x.k));
            const cands = entrees.map(e => [pertinence(e, b), e]).filter(([s, e]) => s >= 2 && !deja.has(`${e.depot}|${e.chemin}`)).sort((a, z) => z[0] - a[0]).slice(0, 5);
            for (const [, e] of cands) {
              const x = await importer(e, { besoin_id: b.id, thread_id: b.thread_id });
              if (x.ok) { res = { statut: 'importe', nom: x.nom, url: x.url }; bilan.importes.push(x.nom); break; }
              if (x.plafond || x.reessayer) { res = { statut: 'attente', raison: x.raisons[0] }; break; }
              bilan.refuses++;
            }
            if (res.statut === 'rien') { const s = await suggererMcp(b).catch(() => []); if (s.length) { res = { statut: 'suggestions', mcp: s }; bilan.suggestions.push(...s); } }
          } catch (e) { res = { statut: 'attente', raison: e.message }; }
          db.raw.prepare(`UPDATE skill_besoins SET statut = ?, resultat = ?, traite_le = ? WHERE id = ?`).run(res.statut, JSON.stringify(res), iso(), b.id);
          if (res.statut === 'attente') break; // réseau ou plafond : la prochaine passe reprendra
        }
      } catch (e) { bilan.erreur = e.message; journal(`Veille skills : ${e.message}`); }
      return bilan;
    })().finally(() => { enCours = null; });
    return enCours;
  }
  const minuterie = setInterval(() => { if (R().actif && R().immediat) veille().catch(() => {}); }, 3600e3); minuterie.unref?.();

  // ------------------------------------------------------------------ Pour le module « Skills et rôles » (07/12)
  const empreinte = t => createHash('sha1').update(String(t || '')).digest('hex').slice(0, 16);
  /** Lien GitHub (page ou fichier brut) → texte du fichier, en lecture seule, hôtes GitHub seulement. */
  async function lireSource(url) {
    let u; try { u = new URL(String(url || '').trim()); } catch { throw new Error('lien illisible'); }
    if (u.protocol !== 'https:') throw new Error('lien https seulement');
    let brut = null;
    if (u.hostname === 'raw.githubusercontent.com') brut = u.href;
    else if (u.hostname === 'github.com') { const m = /^\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/.exec(u.pathname); if (m) brut = `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}/${m[4]}`; }
    if (!brut) throw new Error('lien non permis : seulement un fichier GitHub (github.com/…/blob/… ou raw.githubusercontent.com) ; sinon colle le texte');
    const texte = await obtenir(brut, { json: false, max: 60000 });
    return { url: u.href, brut, texte, empreinte: empreinte(texte) };
  }
  /** Réécriture en français (même modèle que la veille). → { nom, description, corps } ou null */
  const reecrire = x => (traduire || traduireParDefaut)(x);

  function etatVeille() {
    return {
      actif: R().actif, plafonds: { imports_par_jour: R().imports_par_jour, passes_par_jour: R().passes_par_jour }, imports_du_jour: importsDuJour(),
      besoins: db.raw.prepare(`SELECT id, fr, en, source, statut, resultat, at FROM skill_besoins ORDER BY id DESC LIMIT 20`).all(),
      imports: db.raw.prepare(`SELECT id, depot, nom, statut, raisons, licence, etoiles, url, at FROM skill_imports ORDER BY id DESC LIMIT 20`).all(),
      suggestions: db.raw.prepare(`SELECT id, type, nom, url, description, licence, etoiles, statut, at FROM veille_suggestions WHERE statut = 'proposee' ORDER BY id DESC LIMIT 20`).all(),
    };
  }
  const ecarterSuggestion = id => db.raw.prepare(`UPDATE veille_suggestions SET statut = 'ecartee' WHERE id = ?`).run(Number(id)).changes;
  const arreter = () => clearInterval(minuterie);

  return { ordonner, enrichir, usage, finDeTour, voterLigne, besoin, veille, indexer, importer, etatVeille, ecarterSuggestion, observer, groupeDe, arreter, reglages: R,
    lireSource, reecrire, demander, empreinte, brancherCompetence };
}
