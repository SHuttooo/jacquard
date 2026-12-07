// Modifs d'un fil de code (idée reprise de T3 Code, 30/11) : une branche git par fil, « Voir les modifs », « Valider »
// (commit local), « Ouvrir la PR » (GitHub ou Forgejo) — cette dernière seulement par la carte d'accord.
//
//   - Fil de jacquard-next : son chantier (server/chantiers.mjs), branche chantier/<fil>, base next. Rien de nouveau ici.
//   - Fil d'un autre projet dont le dossier est un dépôt git : la branche fil/<fil> est créée au premier « Valider »
//     (git switch -c, les modifications en cours suivent) ; la branche d'origine est notée comme base de la PR.
//   - Jamais dans le code en service (/app) ni dans la copie next partagée : là, on passe par un chantier.
//
// Diff : lu par le serveur (hors du bac à sable), fichier par fichier, ajouts et retraits comptés, gros fichiers repliés,
// fichiers sensibles (.env, jetons, clés) listés sans contenu et jamais commités.
//
// PR : action vers l'extérieur. Le serveur fige l'action (dépôt, distant, branche, COMMIT exact, base, titre, texte) dans
// une carte « En attente de toi » (server/accords.mjs) ; seul le clic de l’utilisateur sur cette carte la lance (le texte d'un
// modèle ne vaut jamais accord ; la phrase « ok Qn » est refusée pour ce type). À l'exécution, tout est revérifié : la
// branche pointe toujours sur le commit figé, le distant n'a pas changé. Le jeton (Forgejo, GitHub) est lu par le serveur
// au moment d'agir : jamais dans la carte, jamais dans un message, jamais dans la ligne de commande (en-tête passé par
// l'environnement de git).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, relative, isAbsolute, sep } from 'node:path';
import { idCourt } from './chantiers.mjs';

export const SENSIBLE = /(^|[\\/])(\.env[^\\/]*|[^\\/]*credentials[^\\/]*|[^\\/]*secret[^\\/]*|[^\\/]*token[^\\/]*|id_(rsa|ed25519|ecdsa)[^\\/]*|[^\\/]*\.(pem|key|p12|pfx|kdbx))$|(^|[\\/])\.ssh[\\/]/i;
// Fichiers de Jacquard dans le dossier d'un projet (fiche, journal, mémoire, données) : jamais montrés ni commités quand le
// dépôt ne les suit pas déjà.
export const FICHIERS_JACQUARD = /^(CONTEXTE\.md|journal\.md|memoire\.md|harnais\.yaml|donnees\/.*|\.claude\/.*)$/;
export const brancheFil = threadId => `fil/${idCourt(threadId)}`;
const GROS = 300;          // ajouts + retraits au-delà : fichier replié par défaut
const MAX_LIGNES = 1500;   // lignes de diff montrées par fichier (au-delà : tronqué, le compteur reste exact)
const MAX_NOUVEAU = 256 * 1024;

/** Lit un diff unifié (git diff) : [{ rel, ancien, cree, supprime, renomme, binaire, ajouts, retraits, blocs }]. */
export function lireDiff(texte) {
  const fichiers = [];
  let f = null, bloc = null, a = 0, b = 0;
  for (const l of String(texte || '').split('\n')) {
    if (l.startsWith('diff --git ')) {
      const m = /^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/.exec(l);
      f = { rel: m ? m[2] : l.slice(11), ancien: m ? m[1] : null, cree: false, supprime: false, renomme: false, binaire: false, ajouts: 0, retraits: 0, blocs: [], lignes: 0, tronque: false };
      fichiers.push(f); bloc = null; continue;
    }
    if (!f) continue;
    if (!bloc) {
      if (l.startsWith('new file mode')) { f.cree = true; continue; }
      if (l.startsWith('deleted file mode')) { f.supprime = true; continue; }
      if (l.startsWith('rename from ')) { f.renomme = true; f.ancien = l.slice(12); continue; }
      if (l.startsWith('rename to ')) { f.rel = l.slice(10); continue; }
      if (/^Binary files .* differ$/.test(l) || l.startsWith('GIT binary patch')) { f.binaire = true; continue; }
      if (l.startsWith('--- ') || l.startsWith('+++ ') || l.startsWith('index ') || l.startsWith('similarity ') || l.startsWith('old mode') || l.startsWith('new mode')) continue;
    }
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(l);
    if (h) { a = Number(h[1]); b = Number(h[2]); bloc = { entete: h[3].trim(), lignes: [] }; f.blocs.push(bloc); continue; }
    if (!bloc || l === '\\ No newline at end of file') continue;
    const t = l[0], txt = l.slice(1);
    if (t !== '+' && t !== '-' && t !== ' ') continue;
    if (t === '+') f.ajouts++; else if (t === '-') f.retraits++;
    if (f.lignes >= MAX_LIGNES) { f.tronque = true; if (t === '+') b++; else if (t === '-') a++; else { a++; b++; } continue; }
    f.lignes++;
    bloc.lignes.push(t === '+' ? { t, b: b++, l: txt } : t === '-' ? { t, a: a++, l: txt } : { t, a: a++, b: b++, l: txt });
  }
  for (const x of fichiers) { x.replie = x.ajouts + x.retraits > GROS; delete x.lignes; }
  return fichiers;
}

/** Message de commit proposé par l'agent : ligne « Commit proposé : … » de sa dernière réponse, sinon tiré de son bilan. */
export function messagePropose(messages = [], { titreFil = '', fichiers = [] } = {}) {
  const rep = [...messages].reverse().filter(m => m.role === 'assistant' && m.author !== 'verificateur');
  for (const m of rep.slice(0, 6)) {
    const x = /^[\s>*_-]*(?:commit propos[ée]|message de commit(?: propos[ée])?)\s*\**\s*[:：]\s*\**\s*[`«"]?\s*(.+?)\s*[`»"]?\s*\**\s*$/imu.exec(String(m.content || ''));
    if (x && x[1].trim().length >= 4) return { message: x[1].trim().slice(0, 200), source: 'agent' };
  }
  const d = rep[0] ? String(rep[0].content || '').split('\n').map(s => s.replace(/^[#>*\-\s`]+|[*`]+$/g, '').trim()).find(s => s.length >= 8 && !/^(bilan|résumé|statut)\s*:?$/i.test(s)) : null;
  if (d) return { message: d.replace(/[.:]$/, '').slice(0, 72), source: 'bilan' };
  const n = fichiers.length;
  return { message: `${titreFil ? `${titreFil} : ` : ''}${n} fichier${n > 1 ? 's' : ''} modifié${n > 1 ? 's' : ''}`.slice(0, 72), source: 'jacquard' };
}

/** Adresse d'un distant sans identifiants (pour l'affichage et la carte). */
export const sansIdentifiants = u => String(u || '').replace(/^(\w+:\/\/)[^@/]*@/, '$1');
/** Forge d'un distant : github ou forgejo, dépôt « propriétaire/nom », API. forges : réglages (pr.forges). */
export function forgeDe(url, forges = []) {
  const u = sansIdentifiants(url);
  const reg = (forges || []).find(f => f?.url_contient && u.includes(String(f.url_contient)));
  const chemin = (/^[\w.+-]+:\/\/[^/]+\/(.+)$/.exec(u)?.[1] || /^[^@/]+@[^:]+:(.+)$/.exec(u)?.[1] || '').replace(/\.git$/, '').replace(/^\/+|\/+$/g, '');
  const depot = reg?.depot || (chemin.split('/').length >= 2 ? chemin.split('/').slice(-2).join('/') : null);
  if (reg) return { type: reg.type === 'github' ? 'github' : 'forgejo', api: String(reg.api || '').replace(/\/+$/, ''), depot, hote: reg.nom || hoteDe(u) || 'forge', regle: reg };
  if (/github\.com[:/]/i.test(u)) return { type: 'github', api: 'https://api.github.com', depot, hote: 'github.com' };
  const o = /^(https?:\/\/[^/]+)\//.exec(u)?.[1];
  return { type: 'forgejo', api: o ? `${o}/api/v1` : null, depot, hote: hoteDe(u) || 'forge' };
}
const hoteDe = u => /^[\w.+-]+:\/\/([^/]+)/.exec(u)?.[1] || /^[^@/]+@([^:]+):/.exec(u)?.[1] || null;

export function createModifsFil({ db, root, chantiers = null, projectDir, reglages = () => ({}), env: envBase = process.env }) {
  const ID = { GIT_AUTHOR_NAME: 'L’utilisateur (via Jacquard)', GIT_AUTHOR_EMAIL: 'jacquard@localhost', GIT_COMMITTER_NAME: 'Jacquard', GIT_COMMITTER_EMAIL: 'jacquard@localhost' };
  const env = { ...envBase, ...ID, GIT_TERMINAL_PROMPT: '0' };
  const git = (args, cwd, extra = {}) => execFileSync('git', args, { cwd, env: { ...env, ...extra }, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, maxBuffer: 64 * 1024 * 1024 }).replace(/\s+$/, '');
  const tryGit = (args, cwd) => { try { return git(args, cwd); } catch { return null; } };
  db.raw.exec(`CREATE TABLE IF NOT EXISTS fils_git (thread_id TEXT PRIMARY KEY, dossier TEXT, branche TEXT, base TEXT, cree_le TEXT)`);
  const norm = p => resolve(String(p || '')).replace(/[\\/]+$/, '');
  const dedans = (p, d) => { const r = relative(norm(d), norm(p)); return r === '' || (!!r && !r.startsWith('..') && !isAbsolute(r)); };

  /** Dépôt git du fil : { type, dir, branche, base, toplevel } ; { refus } s'il ne faut pas y toucher ; null sans dépôt. */
  function depot(thread) {
    if (!thread) return null;
    const ch = chantiers?.actif?.() && thread.project_id === 'jacquard-next' && chantiers.dirDe ? chantiers.dirDe(thread.id) : null;
    if (ch && existsSync(join(ch, '.git'))) return { type: 'chantier', dir: ch, toplevel: ch, branche: tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], ch) || `chantier/${idCourt(thread.id)}`, base: 'next' };
    let d = null; try { d = projectDir(thread.project_id); } catch {}
    if (!d || !existsSync(d)) return null;
    const top = tryGit(['rev-parse', '--show-toplevel'], d);
    if (!top) return null;
    if (norm(top) === norm(root) || dedans(top, join(root, 'data', 'jacquard-next')) || dedans(top, join(root, 'data', 'chantiers')))
      return { refus: 'code de Jacquard : on passe par un chantier (fil du projet « Jacquard — évolution »), pas par ce dossier' };
    const br = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], top) || 'HEAD';
    const note = db.raw.prepare(`SELECT * FROM fils_git WHERE thread_id = ?`).get(thread.id);
    return { type: 'projet', dir: top, toplevel: top, branche: br, base: note?.base || null, brancheFil: brancheFil(thread.id), surBrancheFil: br === brancheFil(thread.id) };
  }

  const baseDiff = dp => {
    if (dp.type === 'chantier') return tryGit(['merge-base', 'next', 'HEAD'], dp.dir) || 'HEAD';
    if (dp.surBrancheFil && dp.base) return tryGit(['merge-base', dp.base, 'HEAD'], dp.dir) || 'HEAD';
    return tryGit(['rev-parse', '--verify', '--quiet', 'HEAD'], dp.dir) ? 'HEAD' : null;
  };

  /** Fichier non suivi, montré comme un ajout complet (texte seulement, borné). */
  function nonSuivi(dir, rel) {
    const f = { rel, ancien: null, cree: true, supprime: false, renomme: false, binaire: false, ajouts: 0, retraits: 0, blocs: [], tronque: false, non_suivi: true };
    try {
      const p = join(dir, rel), st = statSync(p);
      if (!st.isFile()) return null;
      if (st.size > MAX_NOUVEAU) { f.binaire = true; f.note = 'fichier nouveau trop gros pour être montré'; return f; }
      const buf = readFileSync(p);
      if (buf.includes(0)) { f.binaire = true; return f; }
      const l = buf.toString('utf8').split('\n'); if (l.at(-1) === '') l.pop();
      f.ajouts = l.length;
      f.blocs = [{ entete: '', lignes: l.slice(0, MAX_LIGNES).map((x, i) => ({ t: '+', b: i + 1, l: x })) }];
      f.tronque = l.length > MAX_LIGNES;
    } catch { return null; }
    f.replie = f.ajouts > GROS;
    return f;
  }

  /** Modifs du fil : fichiers, compteurs, commits à livrer, message proposé. resume: true = compteurs seulement. */
  function modifs(threadId, { resume = false } = {}) {
    const t = db.getThread(threadId); if (!t) return { code: 404, error: 'fil introuvable' };
    const dp = depot(t);
    if (!dp) return { code: 200, depot: null };
    if (dp.refus) return { code: 200, depot: null, refus: dp.refus };
    const base = baseDiff(dp);
    const texte = base ? (tryGit(['diff', '--no-color', '-M', '--no-ext-diff', base], dp.dir) || '') : '';
    let fichiers = lireDiff(texte);
    const nouveaux = (tryGit(['ls-files', '--others', '--exclude-standard'], dp.dir) || '').split('\n').filter(r => r && !FICHIERS_JACQUARD.test(r)).slice(0, 300);
    for (const rel of nouveaux) { const f = resume ? { rel, cree: true, ajouts: 0, retraits: 0, non_suivi: true } : nonSuivi(dp.dir, rel); if (f) fichiers.push(f); }
    for (const f of fichiers) if (SENSIBLE.test(f.rel)) { Object.assign(f, { sensible: true, blocs: [], note: 'fichier sensible : contenu masqué, jamais commité par « Valider »' }); }
    const ajouts = fichiers.reduce((n, f) => n + (f.ajouts || 0), 0), retraits = fichiers.reduce((n, f) => n + (f.retraits || 0), 0);
    const nonCommite = statutUtile(dp.dir).length;
    const commits = base && base !== 'HEAD' ? (tryGit(['log', '--format=%h%x09%s', `${base}..HEAD`], dp.dir) || '').split('\n').filter(Boolean).map(l => { const [h, ...s] = l.split('\t'); return { hash: h, sujet: s.join('\t') }; }) : [];
    const distants = (tryGit(['remote'], dp.dir) || '').split('\n').filter(Boolean);
    const info = { type: dp.type, branche: dp.branche, base: dp.type === 'chantier' ? 'next' : (dp.base || null), branche_fil: dp.type === 'projet' ? dp.brancheFil : dp.branche, sur_branche_fil: dp.type === 'chantier' || !!dp.surBrancheFil, distants };
    const out = { code: 200, depot: info, ajouts, retraits, nb_fichiers: fichiers.length, non_commite: nonCommite, commits };
    if (resume) return out;
    const msgs = db.listMessages(threadId);
    return { ...out, fichiers, message_propose: messagePropose(msgs, { titreFil: t.title || '', fichiers }),
      note: dp.type === 'projet' ? 'Dépôt du projet : le diff montre tout ce qui n’est pas commité dans ce dossier (pas seulement ce fil).' : null };
  }

  /** « Valider » : commit local (clic de l’utilisateur). Fichiers sensibles : refus. Projet : branche fil/<fil> créée au besoin. */
  function valider(threadId, { message, appareil = null } = {}) {
    const t = db.getThread(threadId); if (!t) return { code: 404, error: 'fil introuvable' };
    const dp = depot(t);
    if (!dp) return { code: 400, error: 'ce fil n’a pas de dépôt git' };
    if (dp.refus) return { code: 400, error: dp.refus };
    const msg = String(message || '').replace(/\r/g, '').trim();
    if (msg.length < 4) return { code: 400, error: 'message de commit : au moins une ligne lisible' };
    if (existsSync(join(dp.dir, '.git', 'MERGE_HEAD')) || tryGit(['rev-parse', '-q', '--verify', 'MERGE_HEAD'], dp.dir)) return { code: 409, error: 'une fusion est ouverte dans ce dépôt : termine-la d’abord' };
    const etat = statutUtile(dp.dir);
    if (!etat.length) return { code: 200, ok: true, rien: true, message: 'rien à commiter : tout est déjà validé' };
    const chemins = etat.map(x => x.chemin);
    const sens = chemins.filter(p => SENSIBLE.test(p));
    if (sens.length) return { code: 400, error: `fichier(s) sensible(s) dans les modifications (${sens.slice(0, 5).join(', ')}) : rien n’est commité. Ajoute-les au .gitignore ou retire-les.`, sensibles: sens };
    if (dp.type === 'projet' && !dp.surBrancheFil) {
      if (tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${dp.brancheFil}`], dp.dir)) return { code: 409, error: `la branche ${dp.brancheFil} existe déjà mais n’est pas sortie (branche actuelle : ${dp.branche}) : rien n’est fait` };
      try { git(['switch', '-c', dp.brancheFil], dp.dir); } catch (e) { return { code: 500, error: `création de la branche ${dp.brancheFil} impossible : ${String(e.stderr || e.message).split('\n')[0]}` }; }
      db.raw.prepare(`INSERT INTO fils_git(thread_id, dossier, branche, base, cree_le) VALUES (?, ?, ?, ?, ?) ON CONFLICT(thread_id) DO UPDATE SET dossier = excluded.dossier, branche = excluded.branche, base = excluded.base`).run(t.id, dp.dir, dp.brancheFil, dp.branche === 'HEAD' ? null : dp.branche, new Date().toISOString());
    }
    try {
      // Seulement les chemins listés (jamais les fichiers de Jacquard non suivis).
      execFileSync('git', ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], { cwd: dp.dir, env, input: etat.flatMap(x => x.ancien ? [x.ancien, x.chemin] : [x.chemin]).join('\0'), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], timeout: 60000 });
      git(['commit', '-q', '-m', msg, '-m', `Validé-par: l’utilisateur (interface Jacquard${appareil ? `, ${String(appareil).slice(0, 80)}` : ''})`], dp.dir);
    } catch (e) { return { code: 500, error: `commit impossible : ${String(e.stderr || e.message).split('\n').filter(Boolean).slice(-1)[0] || 'erreur git'}` }; }
    const h = tryGit(['rev-parse', '--short', 'HEAD'], dp.dir), br = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], dp.dir);
    return { code: 200, ok: true, commit: h, branche: br, fichiers: chemins.length };
  }

  /** Lignes utiles de git status (sans les fichiers de Jacquard non suivis) : [{ code, chemin, ancien }]. */
  function statutUtile(dir) {
    const parts = (tryGit(['status', '--porcelain=v1', '-z', '--untracked-files=all'], dir) || '').split('\0');
    const out = [];
    for (let i = 0; i < parts.length; i++) {
      const l = parts[i]; if (!l) continue;
      const code = l.slice(0, 2), chemin = l.slice(3);
      const ancien = /^[RC]/.test(code) ? parts[++i] : null;
      if (code === '??' && FICHIERS_JACQUARD.test(chemin)) continue;
      out.push({ code, chemin, ancien });
    }
    return out;
  }
  const forges = () => reglages()?.forges || [];
  /** Prépare l'action figée « ouvrir la PR » (rien ne part ici). */
  function preparerPR(threadId, { titre, corps = '', distant = null } = {}) {
    const t = db.getThread(threadId); if (!t) return { code: 404, error: 'fil introuvable' };
    const dp = depot(t);
    if (!dp || dp.refus) return { code: 400, error: dp?.refus || 'ce fil n’a pas de dépôt git' };
    if (dp.type === 'projet' && !dp.surBrancheFil) return { code: 400, error: 'valide d’abord les modifications (la branche du fil est créée au premier « Valider »)' };
    const sales = statutUtile(dp.dir).filter(x => x.code !== '??');
    if (sales.length) return { code: 400, error: `${sales.length} fichier(s) modifié(s) non validé(s) : « Valider » d’abord, la PR part d’un commit` };
    const base = dp.type === 'chantier' ? 'next' : dp.base;
    if (!base) return { code: 400, error: 'branche de base inconnue pour ce fil' };
    const a = Number(tryGit(['rev-list', '--count', `${base}..HEAD`], dp.dir) || 0);
    if (!a) return { code: 400, error: `aucun commit à proposer : la branche ${dp.branche} n’a rien de plus que ${base}` };
    const ds = (tryGit(['remote'], dp.dir) || '').split('\n').filter(Boolean);
    const nom = distant && ds.includes(distant) ? distant : ds.includes('forgejo') ? 'forgejo' : ds.includes('origin') ? 'origin' : ds[0];
    if (!nom) return { code: 400, error: 'ce dépôt n’a pas de distant (git remote) : pas de PR possible' };
    const url = tryGit(['remote', 'get-url', nom], dp.dir) || '';
    const fg = forgeDe(url, forges());
    if (!fg.depot) return { code: 400, error: `dépôt distant non reconnu (${sansIdentifiants(url)}) : précise-le dans les réglages pr.forges` };
    if (!fg.api) return { code: 400, error: `adresse de l’API de la forge inconnue pour ${sansIdentifiants(url)} : précise-la dans les réglages pr.forges` };
    const titreN = String(titre || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (titreN.length < 4) return { code: 400, error: 'titre de la PR : une phrase lisible' };
    const commit = git(['rev-parse', 'HEAD'], dp.dir);
    const st = (tryGit(['diff', '--shortstat', `${base}...HEAD`], dp.dir) || '').trim();
    const input = { dossier: dp.dir, distant: nom, url: sansIdentifiants(url), forge: fg.type, api: fg.api, depot: fg.depot, hote: fg.hote, branche: dp.branche, base, commit, commits: a, stat: st, titre: titreN, corps: String(corps || '').slice(0, 20000) };
    const forgeNom = fg.type === 'github' ? 'GitHub' : 'Forgejo';
    return { code: 200, input, phrase: `Vers l’extérieur — Ouvrir une PR sur ${forgeNom} (${fg.depot}) : « ${titreN} » — ${dp.branche} → ${base}, commit ${commit.slice(0, 8)}`,
      raison: `EXTÉRIEUR — publication : pousse la branche ${dp.branche} (commit ${commit.slice(0, 8)}) vers ${fg.hote} et ouvre une demande de fusion ; contenu figé (commit, titre et texte de cette carte)` };
  }

  /** Jeton de la forge, lu au moment d'agir (jamais dans la carte ni dans un message). */
  function jetonDe(input) {
    const r = forges().find(f => f?.url_contient && String(input.url).includes(String(f.url_contient)));
    if (r?.jeton) return String(r.jeton);
    if (r?.jeton_env && envBase[r.jeton_env]) return String(envBase[r.jeton_env]);
    if (input.forge === 'github') {
      if (envBase.GITHUB_TOKEN || envBase.GH_TOKEN) return String(envBase.GITHUB_TOKEN || envBase.GH_TOKEN);
      const g = spawnSync('gh', ['auth', 'token'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
      if (g.status === 0 && g.stdout.trim()) return g.stdout.trim();
      return null;
    }
    return envBase.FORGEJO_TOKEN ? String(envBase.FORGEJO_TOKEN) : (reglages()?.forgejo_jeton || null);
  }

  /** Exécuteur de la carte (après le clic de l’utilisateur) : revérifie, pousse, ouvre la PR. Rend { ok, info, sortie? }. */
  async function executerPR(input, { fetch: f = globalThis.fetch } = {}) {
    const i = input || {};
    if (!i.dossier || !existsSync(i.dossier)) return { ok: false, info: 'dépôt introuvable : rien n’est parti' };
    const tete = tryGit(['rev-parse', `refs/heads/${i.branche}`], i.dossier);
    if (tete !== i.commit) return { ok: false, info: `la branche ${i.branche} a changé depuis ta validation (maintenant ${String(tete || 'absente').slice(0, 8)}, carte ${String(i.commit).slice(0, 8)}) : rien n’est parti. Prépare une nouvelle PR.` };
    const url = tryGit(['remote', 'get-url', i.distant], i.dossier) || '';
    if (sansIdentifiants(url) !== i.url) return { ok: false, info: 'le distant du dépôt a changé depuis la carte : rien n’est parti' };
    const jeton = jetonDe(i);
    if (!jeton) return { ok: false, info: `aucun jeton pour ${i.hote} côté serveur (réglages pr.forges, FORGEJO_TOKEN ou GITHUB_TOKEN) : rien n’est parti` };
    const masquer = s => String(s || '').split(jeton).join('***');
    // Poussée : en-tête d'autorisation passé par l'environnement de git (jamais dans la ligne de commande).
    const http = /^https?:\/\//.test(url);
    const entete = !http ? null : i.forge === 'github' ? `Authorization: Basic ${Buffer.from(`x-access-token:${jeton}`).toString('base64')}` : `Authorization: token ${jeton}`;
    const p = spawnSync('git', ['push', i.distant, `${i.commit}:refs/heads/${i.branche}`], { cwd: i.dossier, encoding: 'utf8', timeout: 120000, windowsHide: true,
      env: { ...env, ...(entete ? { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: entete } : {}) } });
    if (p.status !== 0) return { ok: false, info: `poussée refusée : ${masquer(String(p.stderr || p.stdout).split('\n').filter(Boolean).slice(-1)[0] || 'erreur git')}` };
    const [proprio] = String(i.depot).split('/');
    const corps = { title: i.titre, body: i.corps || '', head: i.forge === 'github' ? i.branche : i.branche, base: i.base };
    let r, j = {};
    try {
      r = await f(`${i.api}/repos/${i.depot}/pulls`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', authorization: i.forge === 'github' ? `Bearer ${jeton}` : `token ${jeton}`, 'user-agent': 'jacquard' }, body: JSON.stringify(corps), signal: AbortSignal.timeout(30000) });
      j = await r.json().catch(() => ({}));
    } catch (e) { return { ok: false, info: `branche poussée, mais la forge ne répond pas (${masquer(e.message)}) : PR non ouverte` }; }
    if (!r.ok) return { ok: false, info: `branche poussée, mais PR refusée par ${i.hote} (${r.status}${j?.message ? ` : ${masquer(String(j.message).slice(0, 200))}` : ''})` };
    const lien = j.html_url || j.url || '';
    return { ok: true, info: `PR ouverte${j.number ? ` n° ${j.number}` : ''} sur ${i.hote} : ${lien}`, url: lien, numero: j.number || null, proprio };
  }

  return { depot, modifs, valider, preparerPR, executerPR, jetonDe };
}
