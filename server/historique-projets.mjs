// Historique Git de chaque projet (07/12/2026, demande de l’utilisateur : « chaque projet sauvegardé dans Git »).
//
// Un dépôt Git par projet, rangé À CÔTÉ du dossier du projet (dossier « historique-projets », jamais un .git dans le
// projet : les agents ne le voient pas, rien ne se mélange avec un dépôt de code déjà présent). Après chaque tour
// d'agent dans le projet, un commit automatique (regroupé : un seul commit pour une rafale de messages). Le dépôt est
// poussé sur le Forgejo de l’utilisateur (dépôt privé créé au besoin), sauf pour un projet sensible.
//
// Ce qui n'entre PAS dans Git : gros médias (vidéo, audio, images disque…) et tout fichier au-dessus de taille_max_mo
// (ils restent couverts par les instantanés du NAS), secrets (.env, clés, jetons, coffres), dossiers techniques
// (node_modules, .jacquard-ecartes, _corbeille…) et sous-dossiers qui ont déjà leur propre Git.
//
// Revenir en arrière ne supprime jamais rien : l'état actuel est d'abord enregistré (commit « avant retour »), puis la
// version choisie est remise en place par un NOUVEAU commit. Aucun historique n'est réécrit, aucune poussée forcée.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync, readFileSync, lstatSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { lireCles } from './services-nas.mjs';

const MEDIAS = ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v', 'wmv', 'flv', 'mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'opus',
  'iso', 'img', 'dmg', 'vmdk', 'vdi', 'qcow2', 'blend1', 'psd', 'raw', 'cr2', 'nef', 'arw', 'dng', 'heic', 'tif', 'tiff',
  'safetensors', 'gguf', 'ckpt', 'pt', 'onnx', 'bin', 'npz', 'h5'];
const DOSSIERS_EXCLUS = ['node_modules', '.jacquard-ecartes', '_corbeille', '.claude', '__pycache__', '.venv', 'venv', '.cache', '.next', 'dist', 'build', '.pytest_cache', '.ipynb_checkpoints', '$RECYCLE.BIN', '@eaDir', '#recycle', '.Trash-1000', '_prive', 'prive'];
// Secrets : jamais dans Git, même privé (même liste d'esprit que l'explorateur et le garde).
const SECRETS = ['.env', '.env.*', '*.pem', '*.key', '*.p12', '*.pfx', 'id_rsa*', 'id_ed25519*', 'credentials*', '*credentials.json', '.git-credentials',
  'auth.json', '*token*', '*secret*', '*.kdbx', 'phrase.hash', '*.db', '*.db-wal', '*.db-shm', '*.sqlite', '*.sqlite3', 'oauth*', '.netrc'];
const DIVERS = ['.DS_Store', 'Thumbs.db', 'desktop.ini', '~$*', '*.tmp', '*.swp', '*.lock.tmp'];

// Secrets dans le CONTENU (07-08/12, consigne de l’utilisateur « aucune fuite ») : un fichier qui en contient n'entre jamais
// dans Git (ni sur le NAS ni sur Forgejo), même si son nom est banal. Il reste dans le dossier, protégé par les instantanés.
export const MOTIFS_SECRETS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'clé privée'],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}|\bgithub_pat_[A-Za-z0-9_]{40,}/, 'jeton GitHub'],
  [/\bglpat-[A-Za-z0-9_-]{20,}/, 'jeton GitLab'],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}/, 'clé Anthropic'],
  [/\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/, 'clé OpenAI'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'clé AWS'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, 'clé Google'],
  [/\bya29\.[0-9A-Za-z_-]{20,}|"(?:refresh|access)_token"\s*:\s*"[^"]{12,}"/, 'jeton OAuth'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'jeton Slack'],
  [/\b[MN][A-Za-z\d]{23,}\.[\w-]{6}\.[\w-]{27,}/, 'jeton Discord'],
  [/\b\d{8,10}:AA[A-Za-z0-9_-]{30,}/, 'jeton Telegram'],
  [/(?:^|[\s"'{,;])(?:password|passwd|pwd|mot[_ -]?de[_ -]?passe|mdp|api[_-]?key|apikey|secret|client[_-]?secret|token|jeton|bearer)["']?\s*[:=]\s*["']?(?![$<{(%]|process\.env|env\.|os\.environ|getenv|none|null|undefined|true|false|xxx|\*\*\*|<)([^\s"',;]{8,})/im, 'mot de passe ou clé en clair'],
];
const TAILLE_SCAN = 2 * 1048576;
export const SECRET_CLAIR = 'mot de passe ou clé en clair';
// Alerte FORTE : format de clé connu, ou mot-clé (password, token…) suivi d'une valeur littérale → fichier hors de Git.
// Alerte FAIBLE : mot-clé suivi d'une expression de code (« Jeton = ++JetonX; », « TOKEN = randomBytes(24)… ») →
// le fichier reste versionné (perdre la sauvegarde du code source serait pire), l'alerte est seulement signalée.
const RE_CLAIR = new RegExp(MOTIFS_SECRETS.find(m => m[1] === SECRET_CLAIR)[0].source, 'gim'); // groupe 1 = la valeur
const pareilCode = v => /^[+\-!&*~]/.test(v) || /[()[\]]|->|::|\+\+|--/.test(v) || /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)+;?$/.test(v);
/** Rend { quoi, fort } pour l'alerte la plus grave du texte, sinon null. */
export function analyserSecret(texte) {
  for (const [re, quoi] of MOTIFS_SECRETS) if (quoi !== SECRET_CLAIR && re.test(texte)) return { quoi, fort: true };
  let faible = null;
  for (const m of String(texte).matchAll(RE_CLAIR)) { if (!pareilCode(m[1])) return { quoi: SECRET_CLAIR, fort: true }; faible = { quoi: SECRET_CLAIR, fort: false }; }
  return faible;
}
/** Rend la raison si le texte contient un secret (alerte forte : le fichier sort de Git), sinon null. */
export function secretDans(texte) {
  const r = analyserSecret(texte);
  return r?.fort ? r.quoi : null;
}

const RE_SECRET = /(^|\/)(\.env(\..*)?|.*\.(pem|key|p12|pfx|kdbx|db|db-wal|db-shm|sqlite3?)|id_(rsa|ed25519).*|credentials.*|.*credentials\.json|\.git-credentials|auth\.json|.*token.*|.*secret.*|phrase\.hash|oauth.*|\.netrc)$/i;
const ext = n => (n.match(/\.([^.\\/]+)$/)?.[1] || '').toLowerCase();
const echapGlob = s => s.replace(/([*?[\]\\!#])/g, '\\$1');

export function createHistoriqueProjets({ db, projectDir, dossier, reglages = () => ({}), journal = () => {}, emit = () => {}, env = process.env, fetch: f = globalThis.fetch, delaiMs = 15000, git: gitBin = 'git', cles = () => lireCles() } = {}) {
  const R = () => ({ actif: true, taille_max_mo: 20, max_fichiers: 20000, exclure_projets: [], forgejo: {}, ...(reglages() || {}) });
  const chaines = new Map(); // pid → Promise (une opération Git à la fois par projet)
  const minuteries = new Map(); // pid → { t, fils:Set }
  const etatFichier = () => join(dossier, 'etat.json');
  const lireEtat = () => { try { return JSON.parse(readFileSync(etatFichier(), 'utf8')); } catch { return {}; } };
  const noterEtat = (pid, o) => { const e = lireEtat(); e[pid] = { ...(e[pid] || {}), ...o }; try { mkdirSync(dossier, { recursive: true }); writeFileSync(etatFichier(), JSON.stringify(e, null, 1)); } catch {} };

  const gitDir = pid => join(dossier, `${pid}.git`);
  const projetConnu = pid => /^[\w-]+$/.test(String(pid || '')) && !!db.getProject(pid);

  function git(pid, args, { env: envPlus = {}, entree = null, max = 64 * 1024 * 1024, brut = false } = {}) {
    const wt = projectDir(pid);
    return new Promise((ok, ko) => {
      const p = execFile(gitBin, ['--git-dir', gitDir(pid), '--work-tree', wt, ...args], { cwd: wt, maxBuffer: max, timeout: 120000, windowsHide: true, encoding: brut ? 'buffer' : 'utf8',
        env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_NAME: 'Jacquard', GIT_AUTHOR_EMAIL: 'jacquard@local', GIT_COMMITTER_NAME: 'Jacquard', GIT_COMMITTER_EMAIL: 'jacquard@local', LC_ALL: 'C', ...envPlus } },
      (e, so, se) => e ? ko(Object.assign(new Error(String(se || e.message).trim().split('\n').slice(-3).join(' ')), { code: e.code, stdout: so })) : ok(so));
      if (entree != null) p.stdin.end(entree);
    });
  }
  const enFile = (pid, fn) => { const p = (chaines.get(pid) || Promise.resolve()).catch(() => {}).then(fn); chaines.set(pid, p.catch(() => {})); return p; };

  async function initialiser(pid) {
    const gd = gitDir(pid);
    if (existsSync(join(gd, 'HEAD'))) return false;
    mkdirSync(gd, { recursive: true });
    await new Promise((ok, ko) => execFile(gitBin, ['init', '-q', '--bare', '-b', 'main', gd], { windowsHide: true }, e => e ? ko(e) : ok()));
    for (const [k, v] of [['core.bare', 'false'], ['core.autocrlf', 'false'], ['core.quotepath', 'false'], ['commit.gpgsign', 'false'], ['gc.auto', '0'], ['core.longpaths', 'true']])
      await git(pid, ['config', k, v]);
    return true;
  }

  /** Parcourt le dossier du projet : gros fichiers, médias, sous-dépôts Git → exclus (avec la raison). */
  function reperer(pid) {
    const racine = projectDir(pid), r = R(), lim = r.taille_max_mo * 1048576, exclus = [];
    let vus = 0;
    const tour = d => {
      let l; try { l = readdirSync(d, { withFileTypes: true }); } catch { return; }
      if (d !== racine && l.some(x => x.name === '.git')) { exclus.push({ chemin: relative(racine, d).split(sep).join('/') + '/', raison: 'a déjà son propre Git' }); return; }
      // Sous-projet rangé dans le dossier du parent (projets/<parent>/projets/<enfant>) : il a son propre historique.
      if (d !== racine && l.some(x => x.name === 'CONTEXTE.md') && l.some(x => x.name === 'memoire.md')) { exclus.push({ chemin: relative(racine, d).split(sep).join('/') + '/', raison: 'sous-projet : il a son propre historique' }); return; }
      for (const x of l) {
        if (++vus > r.max_fichiers) return;
        const p = join(d, x.name), rel = relative(racine, p).split(sep).join('/');
        if (x.isSymbolicLink()) continue;
        if (x.isDirectory()) { if (x.name === '.git' || DOSSIERS_EXCLUS.includes(x.name)) continue; tour(p); continue; }
        if (!x.isFile()) continue;
        if (MEDIAS.includes(ext(x.name)) || RE_SECRET.test(rel)) continue; // déjà exclus par motif
        let t = 0; try { t = lstatSync(p).size; } catch {}
        if (t > lim) exclus.push({ chemin: rel, raison: `gros fichier (${Math.round(t / 1048576)} Mo) : instantanés du NAS`, taille: t });
      }
    };
    tour(racine);
    return { exclus, trop: vus > r.max_fichiers };
  }

  function ecrireExclusions(pid, exclus) {
    const lignes = ['# Écrit par Jacquard (server/historique-projets.mjs) à chaque sauvegarde : ne pas modifier à la main.',
      '/.git', ...DOSSIERS_EXCLUS.map(d => `${d}/`), ...MEDIAS.map(e => `*.${e}`), ...SECRETS, ...DIVERS,
      '# Fichiers trop gros ou sous-dépôts trouvés au dernier passage :', ...exclus.map(x => `/${echapGlob(x.chemin)}`),
      '# Fichiers où un secret a été trouvé (gardés hors de Git) :', ...Object.keys(lireEtat()[pid]?.secrets || {}).map(c => `/${echapGlob(c)}`)];
    mkdirSync(join(gitDir(pid), 'info'), { recursive: true });
    writeFileSync(join(gitDir(pid), 'info', 'exclude'), lignes.join('\n') + '\n');
  }

  /** Enregistre l'état du dossier du projet (rien si rien n'a changé). Rend { sha, fichiers } ou { rien: true }. */
  function sauvegarder(pid, { message = 'Sauvegarde', details = '', pousser = true } = {}) {
    return enFile(pid, async () => {
      if (!projetConnu(pid)) throw Object.assign(new Error('projet inconnu'), { code: 404 });
      const r = R(); if (!r.actif) return { rien: true, coupe: true };
      // Projet dont le dossier est déjà un dépôt Git (ex. jacquard-next, chantiers de code) : il a déjà son historique.
      if (existsSync(join(projectDir(pid), '.git'))) return { rien: true, deja_git: true };
      const neuf = await initialiser(pid);
      const { exclus, trop } = reperer(pid);
      ecrireExclusions(pid, exclus);
      noterEtat(pid, { exclus: exclus.slice(0, 200), trop_de_fichiers: trop || undefined });
      await git(pid, ['add', '-A', '--ignore-errors', '.']).catch(async e => { if (!/ignoring|warning/i.test(e.message)) throw e; });
      // Un fichier devenu secret ou trop gros depuis : retiré de l'index (il reste dans le dossier et dans les anciennes versions).
      const suivis = (await git(pid, ['ls-files', '-ci', '--exclude-standard']).catch(() => '')).split('\n').filter(Boolean);
      if (suivis.length) await git(pid, ['rm', '-q', '--cached', '--ignore-unmatch', '--', ...suivis.slice(0, 500)]).catch(() => {});
      // Contenu des fichiers ajoutés ou modifiés : un secret trouvé → fichier retiré de l'index et exclu pour la suite.
      const prets = (await git(pid, ['diff', '--cached', '--name-only', '--diff-filter=AM', '-z']).catch(() => '')).split('\0').filter(Boolean);
      const trouves = {}, alertes = {};
      for (const c of prets) {
        let t; try { const f = join(projectDir(pid), c); if (lstatSync(f).size > TAILLE_SCAN) continue; t = readFileSync(f); } catch { continue; }
        if (t.subarray(0, 8000).includes(0)) continue; // binaire
        const a = analyserSecret(t.toString('utf8'));
        if (a?.fort) trouves[c] = a.quoi; else if (a) alertes[c] = a.quoi;
      }
      // Alertes faibles : fichier gardé dans Git, signalé dans l'onglet Historique (liste remplacée à chaque enregistrement).
      { const av = lireEtat()[pid]?.alertes || {}; const n = {};
        for (const [c, x] of Object.entries(av)) if (!prets.includes(c) && existsSync(join(projectDir(pid), c))) n[c] = x;
        for (const [c, quoi] of Object.entries(alertes)) n[c] = { quoi, depuis: av[c]?.depuis || new Date().toISOString() };
        noterEtat(pid, { alertes: Object.keys(n).length ? n : undefined });
        const neuves = Object.keys(alertes).filter(c => !av[c]);
        if (neuves.length) journal(pid, `Historique : ${neuves.length} fichier(s) à vérifier (motif « ${SECRET_CLAIR} » sur du code, gardés dans Git) : ${neuves.slice(0, 5).join(', ')}`); }
      if (Object.keys(trouves).length) {
        await git(pid, ['rm', '-q', '--cached', '--ignore-unmatch', '--', ...Object.keys(trouves).slice(0, 500)]).catch(() => {});
        const e = lireEtat()[pid]?.secrets || {};
        for (const [c, quoi] of Object.entries(trouves)) e[c] = { quoi, depuis: new Date().toISOString() };
        noterEtat(pid, { secrets: e });
        ecrireExclusions(pid, exclus);
        journal(pid, `Historique : ${Object.keys(trouves).length} fichier(s) gardé(s) hors de Git car ils contiennent un secret (${[...new Set(Object.values(trouves))].join(', ')}) : ${Object.keys(trouves).slice(0, 5).join(', ')}`);
      }
      const st = (await git(pid, ['status', '--porcelain'])).split('\n').filter(Boolean);
      if (!st.length && !neuf) return { rien: true };
      const corps = [neuf ? 'Premier enregistrement du projet par Jacquard.' : '', details].filter(Boolean).join('\n\n');
      await git(pid, ['commit', '-q', '--allow-empty', '-m', String(message).slice(0, 200), ...(corps ? ['-m', corps.slice(0, 4000)] : [])]);
      const sha = (await git(pid, ['rev-parse', 'HEAD'])).trim();
      noterEtat(pid, { dernier: { sha, quand: new Date().toISOString(), fichiers: st.length } });
      emit({ type: 'historique-projet', project_id: pid, sha });
      if (pousser) pousserBientot(pid);
      return { sha, fichiers: st.length };
    });
  }

  // ---------- Forgejo ----------
  const forge = () => { const g = R().forgejo || {}; return { actif: g.actif !== false && !!g.url, url: String(g.url || '').replace(/\/+$/, ''), proprietaire: g.proprietaire || 'proprio', prefixe: g.prefixe ?? 'projet-' }; };
  // Jeton : fichier secret des services du NAS (clé historique_projets.forgejo.cle, « forgejo » par défaut, rangée par ajouter-cle.sh,
  // d'un compte Forgejo DÉDIÉ non admin, jamais celui de l'outil forge des agents ;
  // jamais dans l'environnement que les agents héritent), sinon FORGEJO_TOKEN ou historique_projets.forgejo.jeton.
  const jeton = () => { let k = null; try { const c = cles()?.[R().forgejo?.cle || 'forgejo']; k = typeof c === 'string' ? c : c?.cle || c?.jeton || c?.token || null; } catch {} return k || env.FORGEJO_TOKEN || R().forgejo?.jeton || null; };
  const nomDistant = pid => `${forge().prefixe}${pid}`.toLowerCase().replace(/[^a-z0-9._-]/g, '-').slice(0, 100);
  const pousseesEnAttente = new Map();
  function pousserBientot(pid) { clearTimeout(pousseesEnAttente.get(pid)); const t = setTimeout(() => { pousseesEnAttente.delete(pid); pousser(pid).catch(() => {}); }, 5000); t.unref?.(); pousseesEnAttente.set(pid, t); }

  function pousser(pid) {
    return enFile(pid, async () => {
      const p = db.getProject(pid), g = forge();
      if (!g.actif) return { pousse: false, raison: 'Forgejo non réglé (historique_projets.forgejo.url)' };
      if (p?.sensible) { noterEtat(pid, { poussee: { ok: false, raison: 'projet sensible : reste sur le NAS', quand: new Date().toISOString() } }); return { pousse: false, raison: 'projet sensible' }; }
      if ((R().exclure_forgejo || []).includes(pid)) return { pousse: false, raison: 'exclu de Forgejo' };
      const j = jeton(); if (!j) { noterEtat(pid, { poussee: { ok: false, raison: 'aucun jeton Forgejo (secrets-services/ajouter-cle.sh forgejo)', quand: new Date().toISOString() } }); return { pousse: false, raison: 'aucun jeton' }; }
      if (!existsSync(join(gitDir(pid), 'HEAD'))) return { pousse: false, raison: 'pas encore de sauvegarde' };
      const nom = nomDistant(pid), H = { authorization: `token ${j}`, 'content-type': 'application/json', accept: 'application/json' };
      try {
        const v = await f(`${g.url}/api/v1/repos/${encodeURIComponent(g.proprietaire)}/${encodeURIComponent(nom)}`, { headers: H });
        if (v.status === 404) {
          const c = await f(`${g.url}/api/v1/user/repos`, { method: 'POST', headers: H, body: JSON.stringify({ name: nom, private: true, auto_init: false, default_branch: 'main', description: `Historique du projet « ${p?.name || pid} » (sauvegarde automatique de Jacquard)` }) });
          if (!c.ok && c.status !== 409) throw new Error(`création du dépôt refusée (${c.status})`);
        } else if (!v.ok) throw new Error(`Forgejo répond ${v.status}`);
        // Le jeton passe par l'environnement (jamais dans la ligne de commande ni dans la config du dépôt).
        await git(pid, ['push', '-q', `${g.url}/${g.proprietaire}/${nom}.git`, 'refs/heads/main:refs/heads/main'],
          { env: { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: `Authorization: token ${j}` } });
        noterEtat(pid, { poussee: { ok: true, quand: new Date().toISOString(), depot: `${g.url}/${g.proprietaire}/${nom}` } });
        return { pousse: true };
      } catch (e) {
        const raison = String(e.message || e).replace(j, '***').slice(0, 300);
        noterEtat(pid, { poussee: { ok: false, raison, quand: new Date().toISOString() } });
        journal(pid, `Historique : poussée vers Forgejo impossible (${raison}). Les versions restent enregistrées sur le NAS.`);
        return { pousse: false, raison };
      }
    });
  }

  // ---------- Après chaque tour d'agent : un commit regroupé ----------
  /** Appelé à chaque message d'agent : le commit part delaiMs après le dernier message du projet (une rafale = un commit). */
  function signaler(pid, { fil = null } = {}) {
    if (!projetConnu(pid) || !R().actif || (R().exclure_projets || []).includes(pid)) return false;
    const m = minuteries.get(pid) || { fils: new Set() };
    clearTimeout(m.t); if (fil) m.fils.add(fil);
    m.t = setTimeout(() => {
      minuteries.delete(pid);
      const fils = [...m.fils].map(id => db.getThread?.(id)).filter(Boolean);
      const visibles = fils.filter(t => !t.incognito);
      const titre = visibles.length === 1 ? `Après le tour : ${visibles[0].title || 'fil'}` : visibles.length ? `Après les tours de ${visibles.length} fils` : 'Après un tour d’agent';
      const details = [...visibles.map(t => `Fil : ${t.title || t.id}${t.model ? ` · modèle ${t.provider ? `${t.provider}:` : ''}${t.model}` : ''}`), '', ...visibles.map(t => `Fil-Id: ${t.id}`)].join('\n');
      sauvegarder(pid, { message: titre, details }).catch(e => journal(pid, `Historique : sauvegarde impossible (${e.message})`));
    }, delaiMs);
    m.t.unref?.();
    minuteries.set(pid, m);
    return true;
  }

  // ---------- Lecture et retour en arrière (interface, clic de l’utilisateur) ----------
  const okSha = s => /^[0-9a-f]{7,40}$/i.test(String(s || ''));
  const okChemin = c => { const s = String(c || ''); return !!s && !s.startsWith('/') && !s.split(/[\\/]/).includes('..') && !s.includes('\0'); };
  const sansRepo = pid => !existsSync(join(gitDir(pid), 'HEAD'));

  async function liste(pid, { limite = 50, avant = null } = {}) {
    if (!projetConnu(pid)) throw Object.assign(new Error('projet inconnu'), { code: 404 });
    const e = lireEtat()[pid] || {}, g = forge();
    const base = { actif: R().actif, exclus: [...(e.exclus || []), ...Object.entries(e.secrets || {}).map(([chemin, x]) => ({ chemin, raison: `contient un secret (${x.quoi}) : gardé hors de Git` }))], alertes: Object.entries(e.alertes || {}).map(([chemin, x]) => ({ chemin, raison: `à vérifier : motif « ${x.quoi} » sur du code, gardé dans Git` })), poussee: e.poussee || null, forgejo: g.actif && !db.getProject(pid)?.sensible ? `${g.url}/${g.proprietaire}/${nomDistant(pid)}` : null, sensible: !!db.getProject(pid)?.sensible };
    if (sansRepo(pid)) return { ...base, versions: [] };
    const n = Math.max(1, Math.min(200, Number(limite) || 50));
    const so = await git(pid, ['log', `-n${n}`, '--format=%x1e%H%x1f%aI%x1f%s%x1f%b', '--shortstat', ...(okSha(avant) ? [`${avant}~1`] : [])]).catch(() => '');
    const versions = so.split('\x1e').filter(s => s.trim()).map(bloc => {
      const [h, quand, titre, reste = ''] = bloc.split('\x1f');
      const stat = reste.match(/(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/);
      const corps = (stat ? reste.slice(0, stat.index) : reste).split('\n').filter(l => !/^Fil-Id: /.test(l)).join('\n').trim(); // identifiants techniques : dans Git, pas à l'écran
      return { sha: h.trim(), quand, titre, details: corps, fichiers: stat ? +stat[1] : 0, ajouts: stat ? +(stat[2] || 0) : 0, retraits: stat ? +(stat[3] || 0) : 0 };
    });
    return { ...base, versions };
  }

  async function version(pid, sha) {
    if (!projetConnu(pid) || !okSha(sha) || sansRepo(pid)) throw Object.assign(new Error('version inconnue'), { code: 404 });
    const so = await git(pid, ['show', '--no-renames', '--name-status', '--format=', sha]);
    const fichiers = so.split('\n').filter(Boolean).map(l => { const [s, ...c] = l.split('\t'); return { etat: { A: 'ajouté', M: 'modifié', D: 'supprimé' }[s[0]] || s, chemin: c.join('\t') }; });
    return { sha, fichiers };
  }

  async function diff(pid, sha, chemin) {
    if (!projetConnu(pid) || !okSha(sha) || !okChemin(chemin) || sansRepo(pid)) throw Object.assign(new Error('demande invalide'), { code: 400 });
    const so = await git(pid, ['show', '--no-renames', '--format=', '--no-color', sha, '--', chemin], { max: 4 * 1048576 });
    return { sha, chemin, diff: so.length > 400000 ? so.slice(0, 400000) + '\n… (coupé)' : so };
  }

  async function contenu(pid, sha, chemin) {
    if (!projetConnu(pid) || !okSha(sha) || !okChemin(chemin) || sansRepo(pid)) throw Object.assign(new Error('demande invalide'), { code: 400 });
    return git(pid, ['show', `${sha}:${chemin}`], { brut: true, max: 64 * 1048576 });
  }

  /** Remet le projet entier (ou un seul fichier) dans l'état d'une version. Rien n'est perdu : l'état actuel est enregistré avant. */
  function restaurer(pid, sha, { chemin = null, par = 'proprio' } = {}) {
    if (!projetConnu(pid) || !okSha(sha)) return Promise.reject(Object.assign(new Error('version inconnue'), { code: 404 }));
    if (chemin != null && !okChemin(chemin)) return Promise.reject(Object.assign(new Error('chemin invalide'), { code: 400 }));
    return sauvegarder(pid, { message: 'Avant retour en arrière', details: `État enregistré avant de revenir à ${String(sha).slice(0, 8)}${chemin ? ` (fichier ${chemin})` : ''}.`, pousser: false })
      .then(() => enFile(pid, async () => {
        const court = (await git(pid, ['rev-parse', '--verify', `${sha}^{commit}`])).trim();
        const quand = (await git(pid, ['log', '-1', '--format=%aI', court])).trim();
        if (chemin) {
          const existe = await git(pid, ['cat-file', '-e', `${court}:${chemin}`]).then(() => true, () => false);
          if (!existe) throw Object.assign(new Error(`${chemin} n'existait pas dans cette version : rien n'a été changé`), { code: 409 });
          await git(pid, ['checkout', court, '--', chemin]);
        } else {
          // Fichiers suivis seulement : les fichiers exclus (gros médias, secrets) ne sont jamais touchés.
          await git(pid, ['read-tree', '-u', '--reset', court]);
        }
        const st = (await git(pid, ['status', '--porcelain', '--untracked-files=no'])).split('\n').filter(Boolean);
        if (!st.length) return { rien: true, sha: court };
        const d = new Date(quand).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' });
        await git(pid, ['commit', '-q', '-m', chemin ? `Retour de ${chemin} à la version du ${d}` : `Retour du projet à la version du ${d}`, '-m', `Version ${court.slice(0, 12)} remise en place par ${par}. La version précédente reste dans l'historique.`]);
        const neuf = (await git(pid, ['rev-parse', 'HEAD'])).trim();
        noterEtat(pid, { dernier: { sha: neuf, quand: new Date().toISOString(), fichiers: st.length } });
        journal(pid, `Historique : ${chemin ? `${chemin} remis` : 'projet remis'} à la version du ${d} (${court.slice(0, 8)}) ; l'état d'avant reste dans l'historique.`);
        emit({ type: 'historique-projet', project_id: pid, sha: neuf });
        pousserBientot(pid);
        return { sha: neuf, fichiers: st.length };
      }));
  }

  return { sauvegarder, signaler, pousser, liste, version, diff, contenu, restaurer, gitDir, nomDistant, _attendre: pid => chaines.get(pid) || Promise.resolve() };
}
