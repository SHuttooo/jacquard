// Capture continue : relit seulement les fichiers qui ont changé depuis le dernier passage (curseur taille + date par
// fichier) et ajoute les messages nouveaux aux fils existants (jamais de doublon, jamais de réécriture). Aucune copie
// de l'export : la source est lue en place. Utilisé par scripts/synchro-conversations.mjs (PC Windows ou Ubuntu, toutes
// les heures par le planificateur) et par la routine horaire de Jacquard (sources du NAS).
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, appendFileSync, statSync, readdirSync } from 'node:fs';
import { join, dirname, basename, relative } from 'node:path';
import { homedir, hostname } from 'node:os';
import { ouvrirEntree } from './commun.mjs';
import { importer, chargerIndex, CHAMPS_ENRICHIS, enrichir } from './moteur.mjs';
import { titresBureau } from './bureau.mjs';
import { verrouIndex } from './verrou.mjs';
import { rangTitre, extraitPourTitre, titreHeuristique, TITRE_GENERIQUE } from './titres.mjs';
import { projetDe } from './projets.mjs';

// Ce qui est lu dans chaque dossier source, et l'« unité » (une conversation) à laquelle appartient un fichier.
const PROFILS = {
  'claude-code': {
    garder: f => /\.jsonl$/i.test(f) || /(^|\/)custom-title\.json$/i.test(f),
    unite: f => f.replace(/\/custom-title\.json$/i, '.jsonl'),
  },
  codex: {
    garder: f => /^sessions\/.*rollout-[^/]*\.jsonl$/i.test(f) || f === 'session_index.jsonl',
    unite: f => (f === 'session_index.jsonl' ? '*' : f), // titres changés : toutes les sessions (petites)
    toujours: ['session_index.jsonl'],
  },
  antigravity: {
    garder: f => /^brain\/[^/]+\/(\.system_generated\/logs\/transcript(_full)?\.jsonl|[^/]+\.(md|png|jpe?g|webp|gif))$/i.test(f) || /^annotations\/[^/]+\.pbtxt$/i.test(f) || f === 'conversation_summaries.db',
    unite: f => (f === 'conversation_summaries.db' ? '*' : f.match(/^(?:brain|annotations)\/([^/.]+)/)?.[1] || f),
    toujours: f => /^annotations\/|^conversation_summaries\.db$/.test(f),
  },
  jacquard: {
    garder: f => /^\d{4}\/\d{2}\/[^/]+\.jsonl$/.test(f),
    unite: f => basename(f), // un fil = un fichier par mois
  },
};

// Sources de la machine courante. machine : 'pc' (Windows, nom historique), 'pc-ubuntu', 'nas'…
export function sourcesLocales({ machine, brut = null, claudeProjets = null } = {}) {
  const h = homedir();
  const l = [];
  const cc = claudeProjets || join(h, '.claude', 'projects');
  if (existsSync(cc)) l.push({ source: 'claude-code', chemin: cc });
  const hist = join(h, '.claude', 'history.jsonl');
  if (existsSync(hist) && !claudeProjets) l.push({ source: 'claude-code', chemin: hist, fichierSeul: true });
  const codex = join(process.env.CODEX_HOME || join(h, '.codex'));
  if (existsSync(join(codex, 'sessions'))) l.push({ source: 'codex', chemin: codex });
  const agy = join(h, '.gemini', 'antigravity');
  if (existsSync(join(agy, 'brain'))) l.push({ source: 'antigravity', chemin: agy });
  if (brut && machine === 'nas' && existsSync(join(brut, 'conversations', 'jacquard'))) l.push({ source: 'jacquard', chemin: join(brut, 'conversations', 'jacquard'), machine: null });
  return l;
}

const lireEtat = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return { version: 1, fichiers: {} }; } };
const ecrireEtat = (f, e) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f + '.tmp', JSON.stringify(e)); renameSync(f + '.tmp', f); };

function sousEntree(entree, fichiers) {
  return { ...entree, fichiers, fermer() {} };
}

// Un passage de synchro. Renvoie { sources: [{ source, dossier, fichiers_changes, statut, conversations, messages, erreur }] }.
export function synchroniser({ brut, machine, sources, etatFichier, maintenant = new Date(), essai = false, titres = null, journal = () => {} }) {
  const etat = lireEtat(etatFichier);
  const resultats = [];
  const jour = maintenant.toISOString().slice(0, 10);
  const bureau = titres ?? (sources.some(s => s.source === 'claude-code') ? titresBureau() : new Map());
  for (const s of sources) {
    const t0 = Date.now();
    const r = { source: s.source, chemin: s.chemin, machine: s.machine === undefined ? machine : s.machine, fichiers_vus: 0, fichiers_changes: 0, statut: 'sans-nouveaute', conversations: {}, messages_nouveaux: 0, derniere_activite: null };
    try {
      const entree = ouvrirEntree(s.chemin);
      const P = s.fichierSeul ? { garder: () => true, unite: f => f } : PROFILS[s.source];
      const fichiers = entree.fichiers.filter(P.garder);
      r.fichiers_vus = fichiers.length;
      const changes = new Set();
      let derniere = 0;
      for (const f of fichiers) {
        const abs = entree.cheminReel(f);
        let st; try { st = statSync(abs); } catch { continue; }
        if (st.mtimeMs > derniere) derniere = st.mtimeMs;
        const v = etat.fichiers[abs];
        if (!v || v[0] !== st.size || v[1] !== Math.round(st.mtimeMs)) changes.add(f);
      }
      r.derniere_activite = derniere ? new Date(derniere).toISOString() : null;
      r.fichiers_changes = changes.size;
      if (changes.size) {
        const unites = new Set([...changes].map(P.unite));
        const toutes = unites.has('*');
        const toujours = typeof P.toujours === 'function' ? fichiers.filter(P.toujours) : (P.toujours || []);
        const choisis = fichiers.filter(f => toutes || unites.has(P.unite(f)) || toujours.includes(f));
        journal(`${s.source} : ${changes.size} fichier(s) changé(s), ${choisis.length} relu(s)`);
        const res = importer(s.chemin, {
          source: s.source, brut, essai, machine: r.machine, maintenant, copieExport: false,
          refExport: `synchro/${r.machine || 'nas'}/${jour}`, entree: sousEntree(entree, choisis), titres: s.source === 'claude-code' ? bureau : null,
        });
        r.statut = res.statut;
        r.conversations = res.conversations;
        r.messages_nouveaux = res.messages.nouveaux;
        if (res.erreur) r.erreur = res.erreur;
        if (res.statut !== 'erreur' && res.statut !== 'non-reconnu' && !essai) {
          for (const f of choisis) { try { const st = statSync(entree.cheminReel(f)); etat.fichiers[entree.cheminReel(f)] = [st.size, Math.round(st.mtimeMs)]; } catch {} }
        }
      }
      entree.fermer();
    } catch (e) { r.statut = 'erreur'; r.erreur = e.message; }
    r.duree_ms = Date.now() - t0;
    resultats.push(r);
    if (!essai) ecrireEtat(etatFichier, etat);
  }
  if (!essai) noterCaptures(brut, machine, resultats, maintenant);
  return { machine, date: maintenant.toISOString(), sources: resultats };
}

// Journal des captures (ajout seul) : la santé y lit la dernière capture par source et les erreurs.
export function noterCaptures(brut, machine, resultats, maintenant = new Date()) {
  const f = join(brut, 'logs', 'archives', 'captures.jsonl');
  mkdirSync(dirname(f), { recursive: true });
  appendFileSync(f, resultats.map(r => JSON.stringify({
    at: maintenant.toISOString(), hote: hostname(), machine, source: r.source, statut: r.statut, fichiers_changes: r.fichiers_changes,
    conversations: r.conversations, messages_nouveaux: r.messages_nouveaux, derniere_activite: r.derniere_activite, duree_ms: r.duree_ms, ...(r.erreur ? { erreur: String(r.erreur).slice(0, 300) } : {}),
  })).join('\n') + '\n', 'utf8');
}

// ---------- Titres par un modèle local (PC) ----------
// Pour les conversations dont le titre vient seulement d'une heuristique (ou moins), demande un titre au modèle local et
// ajoute une ligne d'index (titre, titre_origine: modele-local ; titre_source gardé). Plafond par passage.
// Conversations qui attendent un titre du modèle local (titre seulement heuristique ou moins), celles de l’utilisateur
// d'abord, les plus récentes d'abord.
export function candidatsTitres(brut, { dossiers = null } = {}) {
  const idx = chargerIndex(join(brut, 'conversations'));
  return [...idx.conversations.values()]
    // Pas les sessions écrites par des programmes (Jacquard, bancs d'essai, sous-agents) : l'heuristique leur suffit.
    .filter(x => !x.doublon_de && rangTitre(x.titre_origine || 'premier-message') < rangTitre('modele-local') && !['sous-agent', 'jacquard', 'banc'].includes(x.lance_depuis) && x.projet !== 'jacquard-bancs' && !String(x.id).startsWith('historique:'))
    .filter(x => !dossiers || dossiers.includes(x.dossier))
    .sort((a, b) => ((b.nb_messages_proprio || 0) > 0) - ((a.nb_messages_proprio || 0) > 0) || String(b.fin || '').localeCompare(String(a.fin || '')));
}

// Tâche horaire sans modèle (2026-11-26, pour ne pas charger RAM/GPU pendant un jeu) : les titres à générer sont
// seulement notés « à faire » dans _index/titres-a-faire.json ; le passage manuel (deploy/windows/titres-a-faire.ps1,
// ou synchro-conversations.mjs --titres-seuls) les génère plus tard.
export function noterTitresAFaire(brut, { essai = false, dossiers = null } = {}) {
  const c = candidatsTitres(brut, { dossiers });
  const r = { a_faire: c.length, mis_a_jour: new Date().toISOString(), ids: c.slice(0, 500).map(x => x.id) };
  if (!essai) {
    const f = join(brut, 'conversations', '_index', 'titres-a-faire.json');
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f + '.tmp', JSON.stringify(r, null, 1), 'utf8');
    renameSync(f + '.tmp', f);
  }
  return r;
}

export async function titrerParModele(brut, generer, { plafond = 40, essai = false, journal = () => {}, dossiers = null } = {}) {
  const CONV = join(brut, 'conversations');
  const candidats = candidatsTitres(brut, { dossiers }).slice(0, plafond);
  const lignes = [];
  let faits = 0, echecs = 0;
  for (const x of candidats) {
    const f = join(CONV, x.chemin);
    if (!existsSync(f)) continue;
    const msgs = readFileSync(f, 'utf8').split('\n').filter(Boolean).slice(1, 400).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    let titre = null;
    try { titre = await generer(extraitPourTitre(x, msgs)); } catch (e) { journal(`titre : ${x.id} — ${e.message}`); }
    if (!titre) { echecs++; continue; }
    faits++;
    lignes.push({ ...x, titre, titre_origine: 'modele-local', titre_source: x.titre_source || x.titre, titre_modele: generer.fournisseur || null, mis_a_jour: new Date().toISOString() });
  }
  if (!essai && lignes.length) {
    const v = verrouIndex(join(CONV, '_index'));
    try { appendFileSync(join(CONV, '_index', 'conversations.jsonl'), lignes.map(l => JSON.stringify(l)).join('\n') + '\n', 'utf8'); } finally { v.liberer(); }
  }
  return { candidats: candidats.length, titres: faits, echecs, exemples: lignes.slice(0, 8).map(l => [l.titre_source, l.titre]) };
}

// ---------- Enrichissement depuis les fils déjà archivés ----------
// Pour les conversations dont la source n'est plus lisible (ancienne sauvegarde, sessions effacées) ou jamais relue :
// titre heuristique, projet, conversation parente et origine calculés depuis le fil normalisé lui-même.
export function enrichirDepuisFils(brut, { essai = false } = {}) {
  const CONV = join(brut, 'conversations');
  const idx = chargerIndex(CONV);
  const lignes = [];
  for (const x of idx.conversations.values()) {
    if (rangTitre(x.titre_origine || 'premier-message') > rangTitre('heuristique') && x.titre_origine) continue;
    const f = join(CONV, x.chemin);
    if (!existsSync(f)) continue;
    const L = readFileSync(f, 'utf8').split('\n').filter(Boolean);
    let tete = {}; try { tete = JSON.parse(L[0]); } catch {}
    const meta = tete.meta || {};
    const msgs = L.slice(1, 300).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const users = msgs.filter(m => m.role === 'user');
    const c = {
      titre_source: x.titre_source || x.titre,
      meta,
      parent_id: meta.session_parente || null,
      projet: x.projet || projetDe(meta.dossier),
      lance_depuis: x.lance_depuis || (meta.sous_agent ? 'sous-agent' : users.length && users.every(m => m.auteur !== 'proprio') ? 'jacquard' : null),
    };
    if (meta.type || String(x.id).startsWith('historique:')) { c.titre = x.titre; c.titre_origine = 'application'; }
    else {
      const t = titreHeuristique(users.find(m => m.auteur === 'proprio')?.texte || users[0]?.texte);
      if (t) { c.titre = meta.sous_agent ? `Sous-agent : ${t}` : t; c.titre_origine = 'heuristique'; }
      else { c.titre = x.titre; c.titre_origine = x.titre_origine || (TITRE_GENERIQUE.test(String(x.titre).replace(/^.* — /, '')) ? 'defaut' : 'premier-message'); }
    }
    const enr = enrichir(x.titre_origine ? x : { ...x, titre_origine: 'defaut' }, c, x.dossier);
    if (!enr.titre_source && x.titre !== enr.titre) enr.titre_source = x.titre;
    if (CHAMPS_ENRICHIS.every(k => (x[k] ?? null) === (enr[k] ?? null))) continue;
    const e2 = { ...x, ...enr, mis_a_jour: new Date().toISOString() };
    lignes.push(e2);
  }
  if (!essai && lignes.length) {
    const v = verrouIndex(join(CONV, '_index'));
    try { appendFileSync(join(CONV, '_index', 'conversations.jsonl'), lignes.map(l => JSON.stringify(l)).join('\n') + '\n', 'utf8'); } finally { v.liberer(); }
  }
  return { enrichies: lignes.length };
}

// ---------- Copies brutes (migration, routine archiver) ----------
// Index des copies brutes de sessions Claude Code rangées hors fils/ et exports/ (claude-code/<machine>/<dossier>/…) :
// _index/copies-brutes.jsonl, une ligne par fichier, doublon_de = la conversation normalisée. Rien n'est supprimé.
export function indexerCopiesBrutes(brut, { essai = false } = {}) {
  const CONV = join(brut, 'conversations');
  const idx = chargerIndex(CONV);
  const f = join(CONV, '_index', 'copies-brutes.jsonl');
  const deja = new Map();
  if (existsSync(f)) for (const l of readFileSync(f, 'utf8').split('\n').filter(Boolean)) { try { const x = JSON.parse(l); deja.set(x.chemin, x); } catch {} }
  const nouvelles = [];
  const base = join(CONV, 'claude-code');
  if (!existsSync(base)) return { total: 0, nouvelles: 0 };
  let total = 0;
  for (const m of readdirSync(base)) {
    const d = join(base, m);
    let liste; try { liste = readdirSync(d, { withFileTypes: true }); } catch { continue; }
    const parcourir = (p) => {
      for (const e of readdirSync(p, { withFileTypes: true })) {
        const a = join(p, e.name);
        if (e.isDirectory()) { parcourir(a); continue; }
        if (!/\.jsonl$/i.test(e.name)) continue;
        total++;
        const rel = relative(CONV, a).replace(/\\/g, '/');
        const st = statSync(a);
        const avant = deja.get(rel);
        if (avant && avant.taille === st.size) continue;
        const sous = rel.match(/\/([^/]+)\/subagents\/(agent-[^/.]+)\.jsonl$/);
        const id = sous ? `${sous[1]}:${sous[2]}` : basename(e.name, '.jsonl');
        const cle = `claude-code/${m}|${id}`;
        const norm = idx.conversations.has(cle) ? cle : [...(idx.parId.get(id) || [])][0] || null;
        nouvelles.push({ chemin: rel, machine: m, id, taille: st.size, modifie: new Date(st.mtimeMs).toISOString(), doublon_de: norm, type: 'copie-brute' });
      }
    };
    for (const e of liste) if (e.isDirectory() && !['fils', 'exports'].includes(e.name)) parcourir(join(d, e.name));
  }
  if (!essai && nouvelles.length) appendFileSync(f, nouvelles.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  return { total, nouvelles: nouvelles.length, sans_conversation: nouvelles.filter(x => !x.doublon_de).length };
}

export { CHAMPS_ENRICHIS };
