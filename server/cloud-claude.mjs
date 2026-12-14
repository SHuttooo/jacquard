// Délégation au cloud Claude (26/11/2026) : Jacquard confie une tâche à une session Claude Code cloud (claude.ai/code),
// comprise dans l'abonnement Ultra. Jamais d'API payante : on lance l'outil officiel « claude --cloud » déjà connecté
// au compte de l’utilisateur.
//
// Règle de l’utilisateur : le cloud quand c'est gratuit et pratique, sinon le NAS, le PC en dernier recours. Tout revient
// sur le NAS. Ce module :
//   - decider()        dit OÙ une tâche doit tourner (cloud / nas / pc) et pourquoi ;
//   - verifierEnvoi()  bloque tout envoi qui contient un secret ou du privé (N3) ;
//   - lancer()         prépare une copie propre du dépôt (un seul commit, sans historique, fichiers exclus retirés,
//                      règles « deny » d'envoi ajoutées), l'envoie en bundle, et enregistre TOUT sur le NAS ;
//   - suivre()         envoie un message à la session et enregistre la réponse ;
//   - appliquer()      met le patch rendu par le cloud sur une branche cloud/<id> du dépôt (sans toucher master).
// C'est le SERVEUR qui écrit les traces, jamais l'agent ; chaque évènement part aussi au journal externe (jacquard-journal)
// quand il existe. Le cloud ne voit ni le NAS, ni Tailscale, ni Forgejo : c'est toujours le NAS qui envoie et qui
// rapatrie.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, appendFileSync, rmSync, statSync, mkdtempSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import YAML from 'yaml';
import { citeN3, detecteurN3, confPrive } from './prive.mjs';
import { defaireLiens } from './retrait-chantier.mjs';

// ---------- Configuration ----------
export function lireConfCloud(root, fichier = join(root, 'config', 'cloud.yaml')) {
  const y = existsSync(fichier) ? (YAML.parse(readFileSync(fichier, 'utf8')) || {}) : {};
  return {
    actif: y.actif !== false,
    projets_autorises: (y.projets_autorises || []).map(String),
    max_sessions: Number(y.max_sessions ?? 3),
    quota_semaine_max_pct: Number(y.quota_semaine_max_pct ?? 80),
    besoins_nas: y.besoins_nas || ['fichiers_nas', 'reseau_local', 'forgejo_push', 'modele_local', 'donnees_perso', 'donnees_sensibles'],
    besoins_pc: y.besoins_pc || ['gpu', 'cuda', 'rocm', 'blender', 'windows', 'ros2'],
    delai_s: Number(y.delai_s ?? 1800),
    // Création d'une session : « declencheur » = tâche cloud de l’utilisateur déclenchée par son URL /fire et son jeton
    // (voie officielle ; « claude -p --cloud » refuse de CRÉER une session, 2.1.332) ; « cli » = claude -p --cloud.
    creation: y.creation || 'declencheur',
    declencheur: { url: process.env.JACQUARD_CLOUD_FIRE_URL || y.declencheur?.url || '', jeton_fichier: process.env.JACQUARD_CLOUD_JETON_FICHIER || y.declencheur?.jeton_fichier || '', beta: y.declencheur?.beta || 'experimental-cc-routine-2026-04-01' },
    max_fichiers_ko: Number(y.max_fichiers_ko ?? 60),
    refus_outils: y.refus_outils || [],
    exclure: y.exclure || [],
  };
}

// ---------- Secrets ----------
// Motifs de secrets courants. Un seul trouvé = envoi refusé (on ne « masque » pas : le texte ne part pas du tout).
export const MOTIFS_SECRETS = [
  ['clé Anthropic', /sk-ant-[A-Za-z0-9_-]{20,}/],
  ['clé OpenAI', /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/],
  ['jeton GitHub', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{40,}/],
  ['clé AWS', /\bAKIA[0-9A-Z]{16}\b/],
  ['clé Google', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['jeton Slack', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ['clé Tailscale', /\btskey-[A-Za-z0-9-]{10,}/],
  ['clé privée', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ['jeton OAuth Claude', /\bsk-ant-oat[0-9]{2}-[A-Za-z0-9_-]{20,}/],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  // Valeur littérale entre guillemets seulement (« token = process.env.X » n'est pas un secret).
  ['mot de passe en clair', /\b(?:password|passwd|mot_de_passe|motdepasse|api_?key|secret|token)\s*[:=]\s*['"][^'"\s]{12,}['"]/i],
];
export function trouverSecrets(texte) {
  const s = String(texte || '');
  return MOTIFS_SECRETS.filter(([, re]) => re.test(s)).map(([nom]) => nom);
}

// Chemins qui ne doivent jamais partir (privé, brut, administratif, comptes).
const CHEMINS_INTERDITS = /(^|[\\/])(_prive|Brut|Administratif|comptes|\.ssh|\.gnupg)([\\/]|$)/i;

// ---------- Vérification d'un envoi ----------
// texte : consigne ; fichiers : [{ chemin, contenu }] (copie envoyée) ; root : pour lire config/prive.yaml.
// Rend { ok, raisons: [], secrets: [{ ou, nature }], n3: [] }.
export function verifierEnvoi({ texte = '', fichiers = [], root = null, prive = null } = {}) {
  const raisons = [], secrets = [], n3 = [];
  const det = detecteurN3(prive || (root ? confPrive(root) : {}));
  for (const nature of trouverSecrets(texte)) secrets.push({ ou: 'consigne', nature });
  if (citeN3(texte)) n3.push('consigne : cite un fait N3 ou un chemin _prive');
  if (det.test(texte)) n3.push('consigne : touche un sujet privé (config/prive.yaml)');
  if (CHEMINS_INTERDITS.test(texte)) n3.push('consigne : cite un dossier interdit au cloud (_prive, Brut, Administratif, comptes)');
  for (const f of fichiers) {
    if (CHEMINS_INTERDITS.test(f.chemin)) { n3.push(`${f.chemin} : dossier interdit au cloud`); continue; }
    for (const nature of trouverSecrets(f.contenu)) secrets.push({ ou: f.chemin, nature });
    if (citeN3(f.contenu)) n3.push(`${f.chemin} : contient une ligne N3`);
  }
  if (secrets.length) raisons.push(`secret détecté (${[...new Set(secrets.map(x => x.nature))].join(', ')}) : rien n'est envoyé`);
  if (n3.length) raisons.push('privé (N3) : jamais envoyé au cloud');
  return { ok: !raisons.length, raisons, secrets, n3 };
}

// ---------- Routage cloud / NAS / PC ----------
// tache : { projet, sensible, incognito, besoins: [], texte }
// etat  : { quotaSemainePct (0..100 ou null), sessionsEnCours, cloudDisponible }
// Rend { lieu: 'cloud'|'nas'|'pc', raisons: [] }. Le PC n'est proposé que si un besoin ne se trouve que là.
export function decider(tache = {}, etat = {}, conf = {}, { root = null, prive = null } = {}) {
  const besoins = (tache.besoins || []).map(String);
  const surPc = besoins.filter(b => (conf.besoins_pc || []).includes(b));
  if (surPc.length) return { lieu: 'pc', raisons: [`besoin propre au PC : ${surPc.join(', ')} (carte d'accord)`] };
  const raisons = [];
  if (!conf.actif) raisons.push('cloud désactivé (config/cloud.yaml)');
  if (etat.cloudDisponible === false) raisons.push('cloud pas encore branché (URL du déclencheur ou jeton absent)');
  if (!(conf.projets_autorises || []).includes(String(tache.projet))) raisons.push(`projet « ${tache.projet} » non autorisé dans le cloud`);
  if (tache.sensible) raisons.push('projet sensible');
  if (tache.incognito) raisons.push('fil incognito');
  const surNas = besoins.filter(b => (conf.besoins_nas || []).includes(b));
  if (surNas.length) raisons.push(`besoin du NAS : ${surNas.join(', ')}`);
  if (etat.quotaSemainePct != null && etat.quotaSemainePct >= conf.quota_semaine_max_pct) raisons.push(`quota de la semaine à ${Math.round(etat.quotaSemainePct)} % (seuil ${conf.quota_semaine_max_pct} %)`);
  if ((etat.sessionsEnCours || 0) >= conf.max_sessions) raisons.push(`${etat.sessionsEnCours} sessions cloud déjà en cours (max ${conf.max_sessions})`);
  if (tache.texte != null) { const v = verifierEnvoi({ texte: tache.texte, root, prive }); raisons.push(...v.raisons); }
  return raisons.length ? { lieu: 'nas', raisons } : { lieu: 'cloud', raisons: ['projet autorisé, rien de privé ni de secret, rien qui exige le NAS, quota disponible'] };
}

// ---------- Glob minimal (exclusions) ----------
function globVersRe(g) {
  let s = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') { s += '.*'; i++; if (g[i + 1] === '/') i++; }
    else if (c === '*') s += '[^/]*';
    else if (c === '?') s += '[^/]';
    else s += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${s}$`);
}
export const exclu = (chemin, motifs) => motifs.some(m => { const re = globVersRe(m); return re.test(chemin) || (!m.includes('/') && re.test(chemin.split('/').pop())); });

// ---------- Exécution d'une commande (git, claude) ----------
function lancerCmd(bin, args, { cwd, env, delai_s = 120, entree = null } = {}) {
  return new Promise(ok => {
    const t0 = Date.now();
    let c;
    try { c = spawn(bin, args, { cwd, env, stdio: [entree == null ? 'ignore' : 'pipe', 'pipe', 'pipe'], windowsHide: true }); }
    catch (e) { return ok({ code: -1, sortie: '', erreurs: e.message, duree_ms: 0 }); }
    let sortie = '', erreurs = '';
    c.stdout.on('data', d => { sortie += d; if (sortie.length > 4e6) sortie = sortie.slice(-4e6); });
    c.stderr.on('data', d => { erreurs += d; if (erreurs.length > 2e5) erreurs = erreurs.slice(-2e5); });
    if (entree != null) { c.stdin.on('error', () => {}); c.stdin.end(entree); }
    const m = setTimeout(() => { try { c.kill('SIGKILL'); } catch {} erreurs += `\n[arrêt : plus de ${delai_s} s]`; }, delai_s * 1000);
    c.on('error', e => { clearTimeout(m); ok({ code: -1, sortie, erreurs: erreurs + e.message, duree_ms: Date.now() - t0 }); });
    c.on('close', code => { clearTimeout(m); ok({ code, sortie, erreurs, duree_ms: Date.now() - t0 }); });
  });
}

// Lecture de la sortie JSON de « claude -p … --output-format json » : l'objet result (ou le dernier objet JSON lu).
export function lireSortieClaude(sortie) {
  const s = String(sortie || '').trim();
  const objets = [];
  try { const j = JSON.parse(s); (Array.isArray(j) ? j : [j]).forEach(o => objets.push(o)); }
  catch { for (const l of s.split('\n')) { try { objets.push(JSON.parse(l)); } catch {} } }
  const res = [...objets].reverse().find(o => o && o.type === 'result') || objets.at(-1) || null;
  const session = objets.map(o => o?.session_id || o?.cloud_session_id || o?.remote_session_id).filter(Boolean).at(-1) || null;
  const url = (s.match(/https:\/\/claude\.ai\/code\/[^\s"']+/) || [])[0] || null;
  return { brut: res, session_id: session || (url ? url.split('/').pop().split('?')[0] : null), url, texte: res?.result ?? null, erreur: res?.is_error ? (res.result || res.subtype || 'erreur') : null };
}

// Patch rendu par la session : bloc ```diff jacquard-patch … ``` (le dernier gagne).
export function extrairePatch(texte) {
  const blocs = [...String(texte || '').matchAll(/```(?:diff|patch)?[ \t]*jacquard-patch[^\n]*\n([\s\S]*?)\n```/g)];
  return blocs.length ? blocs.at(-1)[1] + '\n' : null;
}

export const CONSIGNE_RETOUR = base => `

---
Règles de cette session (fixées par Jacquard, l'assistant de l’utilisateur) :
- Tu travailles sur une copie du dépôt (commit de base ${base || 'aucun'}). Tu ne peux rien pousser : ne tente pas de git push.
- N'envoie aucun message, mail ni publication au nom de l’utilisateur. N'utilise aucun connecteur d'envoi.
- Ne cherche pas de secrets et n'en écris aucun.
- Quand tu as fini, réponds avec : 1) un résumé court en français de ce que tu as fait et de ce qui reste ;
  2) si tu as modifié des fichiers, le patch COMPLET, produit par \`git add -A && git diff --cached ${base || 'HEAD'}\`, dans un bloc
  qui commence par \`\`\`diff jacquard-patch et se termine par \`\`\`.`;

// ---------- Journal ----------
// Copie locale chaînée en sha256 (secours) + journal externe (jacquard-journal) quand le module existe : c'est sa chaîne
// qui fait foi. Le chargement est paresseux pour que ce module marche aussi sans le service.
let journalExterneMod;
async function envoyerJournalExterne(ev) {
  if (journalExterneMod === undefined) { try { journalExterneMod = await import('./journal-externe.mjs'); } catch { journalExterneMod = null; } }
  try { journalExterneMod?.journalExterne?.(ev); } catch {}
}

function hacher(s) { return createHash('sha256').update(s).digest('hex'); }

// ---------- Module ----------
// root : code de Jacquard ; dossier : où ranger (déjà traduit en chemin réel) ; bin : commande claude ; env : environnement
// des commandes ; executer : injection pour les tests (bin, args, o) → { code, sortie, erreurs }.
export function createCloudClaude({ root, dossier, bin = 'claude', env = process.env, executer = lancerCmd, conf = null, journalExterne = envoyerJournalExterne, http = (u, o) => fetch(u, o) } = {}) {
  const C = () => conf || lireConfCloud(root);
  mkdirSync(dossier, { recursive: true });
  const dossierDe = id => join(dossier, id);
  const lireEtat = id => { try { return JSON.parse(readFileSync(join(dossierDe(id), 'etat.json'), 'utf8')); } catch { return null; } };
  const ecrireEtat = (id, e) => writeFileSync(join(dossierDe(id), 'etat.json'), JSON.stringify(e, null, 2));

  function noter(id, type, donnees = {}) {
    const f = join(dossierDe(id), 'journal.jsonl');
    let prec = '';
    try { const lignes = readFileSync(f, 'utf8').trim().split('\n'); prec = JSON.parse(lignes.at(-1)).hash || ''; } catch {}
    const ev = { at: new Date().toISOString(), id, type, ...donnees };
    ev.hash = hacher(prec + JSON.stringify(ev));
    appendFileSync(f, JSON.stringify(ev) + '\n');
    journalExterne({ source: 'cloud-claude', type, fil: donnees.fil || null, projet: donnees.projet || null, outil: 'confier_au_cloud', entree: donnees.titre || donnees.message?.slice?.(0, 500) || null, resultat: donnees.statut || null, donnees: { id, ...Object.fromEntries(Object.entries(donnees).filter(([k]) => !['message', 'texte'].includes(k))) } });
  }

  function lister() {
    if (!existsSync(dossier)) return [];
    return readdirSync(dossier).map(lireEtat).filter(Boolean).sort((a, b) => String(b.debut).localeCompare(String(a.debut)));
  }
  const enCours = () => lister().filter(e => ['preparation', 'envoi', 'en_cours'].includes(e.statut)).length;

  // Copie propre du dépôt : fichiers suivis par git au commit HEAD, sans les exclus, dans un dépôt neuf à UN commit
  // (aucun historique ne part). Rend { dir, base, fichiers: [chemins], verif }.
  async function preparerCopie(depot, id) {
    const cf = C();
    const r = await executer('git', ['-C', depot, 'rev-parse', 'HEAD'], { env, delai_s: 30 });
    if (r.code !== 0) throw new Error(`dépôt git illisible : ${String(r.erreurs).trim().slice(0, 200)}`);
    const commitSource = r.sortie.trim();
    const ls = await executer('git', ['-C', depot, 'ls-files', '-z'], { env, delai_s: 60 });
    const tous = ls.sortie.split('\0').filter(Boolean);
    const garder = tous.filter(f => !exclu(f, cf.exclure));
    const dir = mkdtempSync(join(tmpdir(), `jacquard-cloud-${id}-`));
    const fichiers = [];
    for (const f of garder) {
      const src = join(depot, f);
      let st; try { st = statSync(src); } catch { continue; }
      if (!st.isFile() || st.size > 5e6) continue;
      const buf = readFileSync(src);
      const dst = join(dir, f);
      mkdirSync(join(dst, '..'), { recursive: true });
      writeFileSync(dst, buf);
      fichiers.push({ chemin: f, contenu: buf.includes(0) ? '' : buf.toString('utf8') });
    }
    const verif = verifierEnvoi({ fichiers, root });
    // Règles « deny » : la session cloud (un seul dépôt) lit .claude/settings.json du dépôt.
    mkdirSync(join(dir, '.claude'), { recursive: true });
    let reglages = {}; try { reglages = JSON.parse(readFileSync(join(dir, '.claude', 'settings.json'), 'utf8')); } catch {}
    reglages.permissions = { ...(reglages.permissions || {}), deny: [...new Set([...(reglages.permissions?.deny || []), ...cf.refus_outils])] };
    writeFileSync(join(dir, '.claude', 'settings.json'), JSON.stringify(reglages, null, 2));
    const g = (...a) => executer('git', ['-C', dir, ...a], { env: { ...env, GIT_AUTHOR_NAME: 'Jacquard', GIT_AUTHOR_EMAIL: 'jacquard@nas', GIT_COMMITTER_NAME: 'Jacquard', GIT_COMMITTER_EMAIL: 'jacquard@nas' }, delai_s: 120 });
    await g('init', '-q', '-b', 'main');
    await g('add', '-A');
    await g('commit', '-q', '-m', `Copie envoyée au cloud par Jacquard (source ${commitSource.slice(0, 12)})`);
    const base = (await g('rev-parse', 'HEAD')).sortie.trim();
    return { dir, base, commitSource, fichiers: fichiers.map(f => f.chemin), exclus: tous.filter(f => !garder.includes(f)), verif };
  }

  // Mode déclencheur : la session n'a pas de dépôt ; les fichiers choisis (au commit HEAD, jamais le dossier de travail)
  // sont joints au message. Rend { base, commitSource, fichiers: [{chemin, contenu}], exclus, verif }.
  async function joindreFichiers(depot, chemins) {
    const cf = C();
    const r = await executer('git', ['-C', depot, 'rev-parse', 'HEAD'], { env, delai_s: 30 });
    if (r.code !== 0) throw new Error(`dépôt git illisible : ${String(r.erreurs).trim().slice(0, 200)}`);
    const commitSource = r.sortie.trim();
    const fichiers = [], exclus = [];
    let total = 0;
    for (const c of [...new Set(chemins.map(x => String(x).replace(/^\.?\/+/, '')))]) {
      if (!c || c.includes('..') || exclu(c, cf.exclure)) { exclus.push(c); continue; }
      const g = await executer('git', ['-C', depot, 'show', `${commitSource}:${c}`], { env, delai_s: 30 });
      if (g.code !== 0) throw new Error(`fichier absent du dépôt (commit ${commitSource.slice(0, 12)}) : ${c}`);
      total += Buffer.byteLength(g.sortie);
      if (total > cf.max_fichiers_ko * 1024) throw new Error(`fichiers joints trop gros (> ${cf.max_fichiers_ko} Ko) : choisis moins de fichiers`);
      fichiers.push({ chemin: c, contenu: g.sortie });
    }
    return { base: commitSource, commitSource, fichiers, exclus, verif: verifierEnvoi({ fichiers, root }) };
  }
  const blocFichiers = fs => fs.length ? `\n\n## Fichiers joints (dépôt au commit de base)\n\nRecrée-les dans un dépôt git local neuf (git init, commit) avant de les modifier, pour que ton patch ait les bons chemins.\n\n${fs.map(f => `### ${f.chemin}\n\n\`\`\`\`\n${f.contenu}\n\`\`\`\``).join('\n\n')}` : '';

  // Déclenche la tâche cloud de l’utilisateur (URL /fire + jeton propre à cette tâche, lu dans un fichier du NAS, jamais
  // envoyé ailleurs qu'à api.anthropic.com). Rend { session_id, url }.
  async function declencher(texte) {
    const d = C().declencheur;
    if (!d.url || !/^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[\w]+\/fire$/.test(d.url)) throw new Error('déclencheur cloud non réglé (config/cloud.yaml : declencheur.url = URL /fire de la tâche cloud)');
    let jeton = '';
    try { jeton = readFileSync(d.jeton_fichier, 'utf8').trim(); } catch { throw new Error('jeton du déclencheur cloud introuvable (declencheur.jeton_fichier)'); }
    const r = await http(d.url, { method: 'POST', headers: { authorization: `Bearer ${jeton}`, 'anthropic-beta': d.beta, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ text: texte }), signal: AbortSignal.timeout(60000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`déclencheur cloud : HTTP ${r.status}${j?.error?.message ? ' : ' + j.error.message : ''}`);
    return { session_id: j.claude_code_session_id || null, url: j.claude_code_session_url || null };
  }

  // lancer : { projet, fil, titre, consigne, depot (chemin d'un dépôt git, ou null = sans dépôt), fichiers (mode
  // déclencheur : chemins du dépôt à joindre), proprio }
  // Rend l'état de la tâche ; ne lève pas d'erreur pour un refus (statut 'refuse' + raisons).
  async function lancer({ projet, fil = null, titre, consigne, depot = null, fichiers: choisis = [], attendre = true } = {}) {
    const cf = C();
    const parDeclencheur = cf.creation === 'declencheur';
    const id = `${new Date().toISOString().slice(0, 10)}-${randomBytes(4).toString('hex')}`;
    mkdirSync(dossierDe(id), { recursive: true });
    const etat = { id, projet, fil, titre: String(titre || 'tâche Jacquard').slice(0, 120), statut: 'preparation', debut: new Date().toISOString(), depot: depot ? resolve(depot) : null, mode: parDeclencheur ? (depot && choisis.length ? 'fichiers-joints' : 'sans-depot') : (depot ? 'bundle' : 'sans-depot'), session_id: null, url: null, echanges: 0 };
    ecrireEtat(id, etat);
    noter(id, 'demande', { projet, fil, titre: etat.titre, mode: etat.mode });
    if (enCours() > cf.max_sessions) { etat.statut = 'refuse'; etat.raisons = [`plus de ${cf.max_sessions} sessions cloud en cours`]; ecrireEtat(id, etat); noter(id, 'refus', { projet, fil, statut: 'refuse', raisons: etat.raisons }); return etat; }
    const vc = verifierEnvoi({ texte: consigne, root });
    let copie = null;
    try { if (depot && parDeclencheur && choisis.length) copie = await joindreFichiers(depot, choisis); else if (depot && !parDeclencheur) copie = await preparerCopie(depot, id); }
    catch (e) { etat.statut = 'erreur'; etat.erreur = e.message; ecrireEtat(id, etat); noter(id, 'erreur', { projet, fil, statut: 'erreur', erreur: e.message }); return etat; }
    const raisons = [...vc.raisons, ...(copie?.verif.raisons || [])];
    const secrets = [...vc.secrets, ...(copie?.verif.secrets || [])], n3 = [...vc.n3, ...(copie?.verif.n3 || [])];
    // Ce qui partirait (ou ce qui a été bloqué) est écrit AVANT tout envoi : l’utilisateur voit exactement quoi.
    const message = `${consigne}${parDeclencheur ? blocFichiers(copie?.fichiers || []) : ''}${CONSIGNE_RETOUR(copie?.base)}`;
    writeFileSync(join(dossierDe(id), 'envoye.md'), [
      `# Envoi au cloud Claude : ${etat.titre}`, '',
      `- Projet : ${projet}${fil ? ` · fil ${fil}` : ''}`,
      `- Mode : ${etat.mode}${copie ? ` · copie à un seul commit ${copie.base.slice(0, 12)} (source ${copie.commitSource.slice(0, 12)}), sans historique` : ''}`,
      copie ? `- Fichiers envoyés (${copie.fichiers.length}) : voir fichiers-envoyes.txt ; exclus (${copie.exclus.length}) : ${copie.exclus.slice(0, 30).join(', ') || 'aucun'}` : '- Aucun fichier envoyé',
      `- Secrets : ${secrets.length ? 'TROUVÉS, envoi bloqué : ' + secrets.map(s => `${s.ou} (${s.nature})`).join(', ') : 'aucun détecté'}`,
      `- Privé N3 : ${n3.length ? 'TROUVÉ, envoi bloqué : ' + n3.join(' ; ') : 'rien détecté'}`,
      '', '## Message envoyé', '', '```text', message, '```', ''].join('\n'));
    if (copie) writeFileSync(join(dossierDe(id), 'fichiers-envoyes.txt'), copie.fichiers.map(f => f.chemin || f).join('\n') + '\n');
    if (raisons.length) {
      etat.statut = 'refuse'; etat.raisons = raisons; ecrireEtat(id, etat);
      noter(id, 'refus', { projet, fil, statut: 'refuse', raisons, secrets: secrets.map(s => ({ ou: s.ou, nature: s.nature })), n3 });
      if (copie?.dir) rmSync(copie.dir, { recursive: true, force: true });
      return etat;
    }
    etat.statut = 'envoi'; etat.base = copie?.base || null; etat.commit_source = copie?.commitSource || null; ecrireEtat(id, etat);
    noter(id, 'envoi', { projet, fil, titre: etat.titre, base: etat.base, commit_source: etat.commit_source, nb_fichiers: copie?.fichiers.length || 0, sha_message: hacher(message) });
    if (parDeclencheur) {
      const travailD = (async () => {
        let s;
        try { s = await declencher(message); }
        catch (e) { etat.statut = 'erreur'; etat.erreur = e.message; ecrireEtat(id, etat); noter(id, 'erreur', { projet, fil, statut: 'erreur', erreur: e.message }); return etat; }
        Object.assign(etat, { session_id: s.session_id, url: s.url, statut: 'en_cours', echanges: 1 });
        ecrireEtat(id, etat);
        noter(id, 'session', { projet, fil, statut: 'en_cours', session_id: s.session_id, url: s.url });
        // Relève : un message à la session (« -p --cloud <id> » est permis) ; la réponse arrive quand elle a fini.
        try { return await suivre(id, 'Quand tu as fini la tâche, donne ta réponse finale : le résumé, et le patch complet dans le bloc ```diff jacquard-patch comme demandé.'); }
        catch (e) { etat.erreur = e.message; ecrireEtat(id, etat); return etat; }
      })();
      if (attendre) return travailD;
      travailD.catch(() => {});
      return etat;
    }
    const cwd = copie?.dir || mkdtempSync(join(tmpdir(), `jacquard-cloud-${id}-vide-`));
    const travail = (async () => {
      const r = await executer(bin, ['-p', '--cloud', etat.titre, '--output-format', 'json'], { cwd, env: { ...env, CCR_FORCE_BUNDLE: '1' }, delai_s: cf.delai_s, entree: message });
      try { rmSync(cwd, { recursive: true, force: true }); } catch {}
      return recevoir(id, r, 1);
    })();
    if (attendre) return travail;
    travail.catch(() => {});
    return etat;
  }

  // Enregistre une réponse de la session (création ou suivi) : fichier brut, texte, patch éventuel, état.
  function recevoir(id, r, n) {
    const etat = lireEtat(id);
    const num = String(n).padStart(3, '0');
    writeFileSync(join(dossierDe(id), `reponse-${num}.json`), r.sortie || '');
    if (r.erreurs) writeFileSync(join(dossierDe(id), `reponse-${num}.stderr.txt`), r.erreurs);
    const lu = lireSortieClaude(r.sortie);
    etat.session_id = etat.session_id || lu.session_id || (String(r.erreurs).match(/session[_ ]id[:= ]+([\w-]+)/i) || [])[1] || null;
    etat.url = etat.url || lu.url || (String(r.erreurs).match(/https:\/\/claude\.ai\/code\/[^\s"']+/) || [])[0] || null;
    etat.echanges = n;
    if (r.code !== 0 || lu.erreur) {
      etat.statut = etat.session_id ? 'en_cours' : 'erreur';
      etat.erreur = lu.erreur || String(r.erreurs || '').trim().slice(-500) || `code ${r.code}`;
    } else if (lu.texte != null) {
      writeFileSync(join(dossierDe(id), `reponse-${num}.md`), lu.texte);
      const patch = extrairePatch(lu.texte);
      if (patch) { writeFileSync(join(dossierDe(id), 'resultat.patch'), patch); etat.patch = 'resultat.patch'; }
      etat.statut = 'fini'; etat.resume = lu.texte.replace(/```[\s\S]*?```/g, '').trim().slice(0, 1500);
      delete etat.erreur;
    } else etat.statut = 'en_cours';
    etat.maj = new Date().toISOString();
    ecrireEtat(id, etat);
    noter(id, 'reponse', { projet: etat.projet, fil: etat.fil, statut: etat.statut, session_id: etat.session_id, patch: !!etat.patch, duree_ms: r.duree_ms, code: r.code });
    return etat;
  }

  // Suivi : un message de plus à la session (même vérification que l'envoi).
  async function suivre(id, message = 'Où en es-tu ? Si tu as fini, redonne le résumé et le patch complet comme demandé.') {
    const etat = lireEtat(id);
    if (!etat) throw new Error('tâche cloud inconnue');
    if (!etat.session_id) throw new Error('pas encore d’identifiant de session cloud');
    const v = verifierEnvoi({ texte: message, root });
    if (!v.ok) { noter(id, 'refus', { projet: etat.projet, fil: etat.fil, statut: 'refuse', raisons: v.raisons }); return { ...etat, refus: v.raisons }; }
    const n = (etat.echanges || 1) + 1;
    writeFileSync(join(dossierDe(id), `suivi-${String(n).padStart(3, '0')}.md`), message);
    noter(id, 'suivi', { projet: etat.projet, fil: etat.fil, sha_message: hacher(message) });
    const r = await executer(bin, ['-p', '--cloud', etat.session_id, '--output-format', 'json'], { cwd: tmpdir(), env, delai_s: C().delai_s, entree: message });
    return recevoir(id, r, n);
  }

  // Applique le patch rendu sur une branche cloud/<id> du dépôt source, depuis le commit envoyé, dans un worktree
  // temporaire : master et le dossier de travail ne bougent pas. Rend { branche, commit } ; la fusion reste un choix.
  async function appliquer(id) {
    const etat = lireEtat(id);
    if (!etat?.patch) throw new Error('aucun patch rendu par cette session');
    if (!etat.depot || !etat.commit_source) throw new Error('tâche sans dépôt');
    const branche = `cloud/${id}`;
    const wt = mkdtempSync(join(tmpdir(), `jacquard-cloud-wt-${id}-`));
    rmSync(wt, { recursive: true, force: true });
    const g = (dir, ...a) => executer('git', ['-C', dir, ...a], { env: { ...env, GIT_AUTHOR_NAME: 'Jacquard (cloud)', GIT_AUTHOR_EMAIL: 'jacquard@nas', GIT_COMMITTER_NAME: 'Jacquard', GIT_COMMITTER_EMAIL: 'jacquard@nas' }, delai_s: 120 });
    const a = await g(etat.depot, 'worktree', 'add', '-q', '-b', branche, wt, etat.commit_source);
    if (a.code !== 0) throw new Error(`worktree : ${a.erreurs.trim().slice(0, 300)}`);
    try {
      const p = await g(wt, 'apply', '--index', '--whitespace=nowarn', join(dossierDe(id), 'resultat.patch'));
      if (p.code !== 0) throw new Error(`le patch ne s'applique pas : ${p.erreurs.trim().slice(0, 300)}`);
      // Le patch ne doit jamais retirer les règles deny ni toucher au noyau de Jacquard.
      const touches = (await g(wt, 'diff', '--cached', '--name-only')).sortie.split('\n').filter(Boolean);
      const noyau = touches.filter(f => /^(server\/garde\.mjs|server\/versions\.mjs|config\/protege\.yaml|config\/regles\.yaml|plugin\/)/.test(f));
      if (noyau.length) throw new Error(`le patch touche le noyau (${noyau.join(', ')}) : refusé, à voir avec l’utilisateur`);
      const c = await g(wt, 'commit', '-q', '-m', `Cloud Claude : ${etat.titre}\n\nTâche ${id}, session ${etat.session_id || '?'}.\nTraces : ${dossierDe(id)}`);
      if (c.code !== 0) throw new Error(`commit : ${c.erreurs.trim().slice(0, 300)}`);
      const commit = (await g(wt, 'rev-parse', 'HEAD')).sortie.trim();
      Object.assign(etat, { branche, commit_resultat: commit, statut: 'applique', maj: new Date().toISOString() });
      ecrireEtat(id, etat);
      noter(id, 'applique', { projet: etat.projet, fil: etat.fil, statut: 'applique', branche, commit, fichiers: touches.slice(0, 100) });
      return { branche, commit, fichiers: touches };
    } catch (e) {
      // Worktree retiré AVANT la branche (git refuse d'effacer une branche encore extraite).
      if (!defaireLiens(wt).length) await g(etat.depot, 'worktree', 'remove', '--force', wt); // server/retrait-chantier.mjs
      await g(etat.depot, 'branch', '-D', branche);
      noter(id, 'erreur', { projet: etat.projet, fil: etat.fil, statut: 'erreur', erreur: e.message });
      throw e;
    } finally {
      if (existsSync(wt) && !defaireLiens(wt).length) await g(etat.depot, 'worktree', 'remove', '--force', wt);
    }
  }

  // La commande claude est-elle là et connectée ?
  async function disponible() {
    const r = await executer(bin, ['auth', 'status'], { env, delai_s: 20 });
    if (r.code !== 0) return false;
    try { return JSON.parse(r.sortie).loggedIn === true; } catch { return /logged ?in|connect/i.test(r.sortie); }
  }

  return { lancer, suivre, appliquer, recevoir, lister, etat: lireEtat, enCours, disponible, dossier, conf: C };
}
