// Porte de promotion de Jacquard (banc A21) : comment une version suivante entre en service.
//
//  1. « Appliquer » est une TÂCHE asynchrone (jamais de spawnSync : l'interface ne gèle plus) ; une seule à la fois,
//     un second clic reçoit « déjà en cours » et n'est jamais rejoué. Son état et son journal sont consultables.
//  2. Chaque lot est coupé en deux :
//     - hors noyau : appliqué seul, après tests et essai de démarrage sur une copie de la base ; après le redémarrage,
//       contrôle de santé (/api/sante, délai et nombre d'essais configurables) et RETOUR ARRIÈRE AUTOMATIQUE s'il échoue ;
//     - noyau (liste « noyau » de config/protege.yaml, celle de la version en service) : application séparée, petite,
//       résumée en français (fichiers, ce qui change, pourquoi, risque), qui exige la phrase écrite de l’utilisateur.
//       Le noyau étant monté en lecture seule dans le conteneur, l'application est signée avec une clé tirée de la
//       phrase, et faite par l'hôte du NAS (deploy/nas/maj.sh), qui revérifie la signature : un agent ne peut pas
//       fabriquer une demande valide sans la phrase.
//  Un lot mixte n'est plus bloqué : la partie hors noyau passe, le noyau attend.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, renameSync, symlinkSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { scryptSync, createHmac, timingSafeEqual } from 'node:crypto';
import YAML from 'yaml';
import { sauvegarderBase, notesDeVersion, motifsNoyau, separerNoyau } from './mises-a-jour.mjs';
export { motifsNoyau, separerNoyau };

// ---------- Règles pures ----------
const RISQUES = [
  [/garde\.mjs$/, 'élevé', 'le garde décide de ce que les agents ont le droit de faire : une erreur peut tout bloquer ou tout laisser passer'],
  [/protege\.yaml$/, 'élevé', 'la liste de protection absolue (fichiers intouchables) et le noyau lui-même'],
  [/regles\.yaml$/, 'moyen', 'les règles du garde (commandes et dossiers permis)'],
  [/(promotion|mises-a-jour|versions)\.mjs$/, 'moyen', 'la façon dont Jacquard se met à jour et revient en arrière'],
  [/maj\.(mjs|sh)$/, 'moyen', 'ce que l\'hôte du NAS exécute pour appliquer le noyau'],
  [/Dockerfile|docker-compose/, 'élevé', 'les droits et les montages du conteneur (reconstruction à faire sur le NAS)'],
];
export function risqueDe(f) { for (const [re, niveau, quoi] of RISQUES) if (re.test(f)) return { niveau, quoi }; return { niveau: 'moyen', quoi: 'fichier déclaré dans le noyau' }; }
export function resumeNoyau({ fichiers, commits = [], stats = {} }) {
  const niv = fichiers.map(f => risqueDe(f).niveau);
  const risque = niv.includes('élevé') ? 'élevé' : niv.includes('moyen') ? 'moyen' : 'faible';
  const L = [`Changement du noyau de Jacquard : ${fichiers.length} fichier(s), risque ${risque}.`, '', 'Fichiers et ce qui change :'];
  for (const f of fichiers) L.push(`- ${f} (${stats[f] || 'modifié'}) : ${risqueDe(f).quoi}.`);
  const pourquoi = commits.filter(c => c.s && !/^Merge /.test(c.s)).slice(0, 8);
  if (pourquoi.length) { L.push('', 'Pourquoi (messages des changements) :'); for (const c of pourquoi) L.push(`- ${c.s}`); }
  L.push('', 'Ce qui se passe si tu valides : ces fichiers seuls sont remplacés, Jacquard redémarre une fois. La version d\'avant est gardée (retour arrière possible).');
  return { texte: L.join('\n'), risque };
}
// Clé tirée de la phrase de l’utilisateur (jamais stockée côté conteneur ; l'hôte en garde une copie hors de sa portée).
export const cleNoyau = phrase => scryptSync(String(phrase), 'jacquard-noyau-v1', 32).toString('hex');
const canon = d => JSON.stringify({ id: d.id, cible: d.cible, blobs: d.blobs });
export const signer = (cle, d) => createHmac('sha256', Buffer.from(cle, 'hex')).update(canon(d)).digest('hex');
export function signatureValide(cle, d) {
  if (!cle || !d?.signature) return false;
  const a = Buffer.from(signer(cle, d), 'hex'), b = Buffer.from(String(d.signature), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

// Fichiers dont le changement demande de reconstruire l'image (maj.sh ne le fait pas) : la demande le dit et l'écran
// affiche la commande, en une ligne, après l'application.
const RECONSTRUIRE = /^deploy\/nas\/(Dockerfile|docker-compose\.yml)$/;
export const COMMANDE_RECONSTRUCTION = 'ssh -p 22 utilisateur@nas.local "cd /volume1/docker/apps/jacquard/code/deploy/nas && docker compose build jacquard && docker compose up -d jacquard"';

// ---------- Moteur ----------
export function createPromotion({ maj, root, dataDir, dbPath, port = 7777, emit = () => {}, journal = () => {}, verifierPhrase = () => false, redemarrer = () => {}, reprendreTacheInterrompue = false }) {
  const { git, tryGit, commitDe, lire, ecrire } = maj;
  const dir = maj.dir;
  const DEM = join(dir, 'demandes'); mkdirSync(DEM, { recursive: true });
  const essaiDir = join(dataDir, 'essai');
  const conf = () => ({ tests_appliquer: ['node --no-warnings scripts/test-securite.mjs'], essai_demarrage: true, sante_delai_s: 10, sante_essais: 6, sante_observation_s: 120, max_demarrages: 3, ...maj.conf() });
  let tache = lire('tache.json', null);
  // Une tâche coupée par un redémarrage ne reste pas « en cours » pour toujours.
  if (reprendreTacheInterrompue && tache?.statut === 'en_cours') { tache.statut = 'interrompue'; tache.journal.push({ at: new Date().toISOString(), t: 'interrompue par un redémarrage de Jacquard' }); ecrire('tache.json', tache); }
  let verrou = false;

  const motifs = () => motifsNoyau(tryGit(['show', 'HEAD:config/protege.yaml']));
  const log = (t, s) => { t.journal.push({ at: new Date().toISOString(), t: s }); ecrire('tache.json', t); emit({ type: 'version', partie: 'tache', tache: resume(t) }); };
  const etape = (t, nom, statut, detail) => { const e = t.etapes.find(x => x.nom === nom) || (t.etapes.push({ nom }), t.etapes.at(-1)); Object.assign(e, { statut, ...(detail ? { detail } : {}) }); log(t, `${nom} : ${statut}${detail ? ' — ' + detail : ''}`); };
  const resume = t => t && ({ id: t.id, statut: t.statut, source: t.source, etapes: t.etapes, resultat: t.resultat, erreur: t.erreur, debut: t.debut, fin: t.fin });

  // Commit = « cible » sans les fichiers du noyau (ceux-ci gardent leur version en service).
  function commitHorsNoyau(de, cible, noyau, message) {
    const idx = join(dir, `index-${process.pid}-${Date.now()}`);
    const env = { ...process.env, GIT_INDEX_FILE: idx };
    const g = args => require_git(args, env);
    try {
      g(['read-tree', cible]);
      for (const f of noyau) {
        const l = tryGit(['ls-tree', de, '--', f]);
        if (l) { const [mode, , blob] = l.split(/\s+/); g(['update-index', '--add', '--cacheinfo', `${mode},${blob},${f}`]); }
        else g(['update-index', '--force-remove', '--', f]);
      }
      const tree = g(['write-tree']);
      return g(['commit-tree', tree, '-p', de, '-m', message]);
    } finally { try { rmSync(idx, { force: true }); } catch {} }
  }
  // Commit = version en service + fichiers du noyau tels que signés (blob par blob).
  function commitNoyau(de, blobs, cible, message) {
    const idx = join(dir, `index-${process.pid}-${Date.now()}`);
    const env = { ...process.env, GIT_INDEX_FILE: idx };
    const g = args => require_git(args, env);
    try {
      g(['read-tree', de]);
      for (const [f, v] of Object.entries(blobs)) { if (v) g(['update-index', '--add', '--cacheinfo', `${v.mode},${v.blob},${f}`]); else g(['update-index', '--force-remove', '--', f]); }
      const tree = g(['write-tree']);
      return g(['commit-tree', tree, '-p', de, ...(commitDe(cible) ? ['-p', cible] : []), '-m', message]);
    } finally { try { rmSync(idx, { force: true }); } catch {} }
  }
  function require_git(args, env) {
    return execFileSync('git', ['-c', 'user.name=Jacquard', '-c', 'user.email=jacquard@localhost', ...args], { cwd: root, env, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  }

  const lancer = (cmd, args, opts = {}) => new Promise(ok => {
    const p = spawn(cmd, args, { windowsHide: true, ...opts });
    let out = ''; const garde = s => { out = (out + s).slice(-20000); };
    p.stdout?.on('data', garde); p.stderr?.on('data', garde);
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} garde('\n(délai dépassé)'); }, (opts.delai_s || 600) * 1000);
    p.on('close', code => { clearTimeout(t); ok({ code, out }); });
    p.on('error', e => { clearTimeout(t); ok({ code: -1, out: e.message }); });
  });
  function preparerEssai(commit) {
    if (!existsSync(join(essaiDir, '.git'))) { tryGit(['worktree', 'prune']); git(['worktree', 'add', '--force', '--detach', essaiDir, commit]); }
    else { git(['checkout', '--force', '--detach', commit], essaiDir); git(['clean', '-fdq', '-e', 'node_modules', '-e', 'essai-donnees'], essaiDir); }
    const nm = join(essaiDir, 'node_modules');
    if (!existsSync(nm) && existsSync(join(root, 'node_modules'))) try { symlinkSync(join(root, 'node_modules'), nm, process.platform === 'win32' ? 'junction' : 'dir'); } catch {}
  }
  // Charges lourdes : une à la fois sur le NAS (scripts/lourd.sh du code EN SERVICE : verrou commun etat/lourd.lock, vu
  // ici comme data/lourd.lock, basse priorité). Absent (PC Windows, ancien code) : lancement direct, comme avant.
  const lourdSh = join(root, 'scripts', 'lourd.sh');
  const viaLourd = () => process.platform !== 'win32' && existsSync(lourdSh);
  async function tests(t) {
    for (const cmd of [].concat(conf().tests_appliquer || []).filter(Boolean)) {
      const delai = conf().delai_tests_s || 900;
      const r = viaLourd()
        ? await lancer('sh', [lourdSh, '--nom', `Appliquer ${t.id} : tests`, '--', 'sh', '-c', cmd], { cwd: essaiDir, env: { ...process.env, JACQUARD_INTEGRATION: '1', LOURD_ATTENTE: String(Math.max(60, delai - 300)) }, delai_s: delai })
        : await lancer(cmd, [], { cwd: essaiDir, shell: true, env: { ...process.env, JACQUARD_INTEGRATION: '1' }, delai_s: delai });
      if (r.code !== 0) throw Object.assign(new Error(`tests rouges (${cmd}) : ${(r.out.match(/^.*(ÉCHEC|ERREUR|Error).*$/gm) || [r.out.trim().split('\n').at(-1)]).slice(0, 4).join(' ; ').slice(0, 500)}`), { etape: 'tests' });
      log(t, `tests verts : ${cmd}`);
    }
  }
  // Essai de démarrage : la nouvelle version démarre sur une COPIE de la base (migrations comprises) et doit répondre
  // à /api/sante. Un code qui plante au démarrage n'atteint jamais la version en service.
  async function essaiDemarrage(t) {
    const d = join(essaiDir, 'essai-donnees'); rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true });
    if (dbPath && existsSync(dbPath)) sauvegarderBase(dbPath, join(d, 'jacquard.db'));
    const portEssai = Number(conf().port_essai || port + 17);
    // Sous le verrou commun (lourd.sh remplace son processus par node : même PID, p.kill() arrête bien l'essai). Les 30 s
    // de l'essai ne comptent qu'une fois le verrou pris (ligne « lourd.sh : lancement »), l'attente est bornée à part.
    const attente = Number(conf().attente_lourd_s || 900);
    const argsNode = ['--disable-warning=ExperimentalWarning', join(essaiDir, 'server', 'index.mjs')];
    const envEssai = { ...process.env, JACQUARD_TEST_DIR: d, JACQUARD_PORT: String(portEssai), JACQUARD_SUPERVISE: '' };
    const sous = viaLourd();
    const p = sous
      ? spawn('sh', [lourdSh, '--nom', `Appliquer ${t.id} : essai de démarrage`, '--', process.execPath, ...argsNode], { cwd: essaiDir, windowsHide: true, env: { ...envEssai, LOURD_ATTENTE: String(attente) }, stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn(process.execPath, argsNode, { cwd: essaiDir, windowsHide: true, env: envEssai, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; p.stdout.on('data', s => { out = (out + s).slice(-6000); }); p.stderr.on('data', s => { out = (out + s).slice(-6000); });
    let mort = null; p.on('exit', c => { mort = c; });
    let lance = !sous;
    try {
      for (let i = 0, n = 0; n < 60; i++) {
        await new Promise(r => setTimeout(r, 500));
        if (mort !== null) throw Object.assign(new Error(`la nouvelle version s'arrête au démarrage (code ${mort}) : ${out.trim().split('\n').slice(-3).join(' ').slice(0, 400)}`), { etape: 'essai de démarrage' });
        if (!lance) { lance = /lourd\.sh : lancement/.test(out); if (!lance) { if (i > 2 * attente + 20) throw Object.assign(new Error(`essai de démarrage jamais lancé : le NAS est resté occupé par une autre charge lourde (${attente} s)`), { etape: 'essai de démarrage' }); continue; } }
        n++;
        const s = await fetch(`http://127.0.0.1:${portEssai}/api/sante`).then(r => r.json()).catch(() => null);
        if (s?.ok) { log(t, `la nouvelle version démarre et répond (port d'essai ${portEssai})`); return; }
      }
      throw Object.assign(new Error('la nouvelle version ne répond pas à /api/sante après 30 s'), { etape: 'essai de démarrage' });
    } finally { try { p.kill(); } catch {} }
  }

  // ---------- Appliquer (tâche asynchrone) ----------
  function appliquer({ source = maj.conf().base, note = '', majeure = false, par = 'proprio', avantDeployer = null, marquerMajeure = null, accord = null } = {}) {
    if (verrou || tache?.statut === 'en_cours') throw Object.assign(new Error('une mise à jour est déjà en cours : attends qu\'elle se termine (son état est dans Réglages › Versions)'), { code: 409, tache: resume(tache) });
    if (maj.occupe()) throw Object.assign(new Error('une intégration est en cours : attends qu\'elle se termine'), { code: 409 });
    verrou = true;
    const t = tache = { id: maj.nouvelId(), statut: 'en_cours', source, note: String(note || '').slice(0, 300), par, debut: new Date().toISOString(), fin: null, etapes: [], journal: [], resultat: null };
    ecrire('tache.json', t);
    (async () => {
      await new Promise(r => setImmediate(r)); // la réponse HTTP part avant tout travail
      etape(t, 'vérification', 'en cours');
      maj.verifierPropre();
      const cible = commitDe(source);
      if (!cible) throw Object.assign(new Error(`version suivante introuvable (${source})`), { etape: 'vérification' });
      const head = git(['rev-parse', 'HEAD']);
      if (maj.isAncestor(cible, head)) throw Object.assign(new Error('rien de nouveau : cette version est déjà en service'), { etape: 'vérification' });
      const wt = tryGit(['worktree', 'list', '--porcelain']).split('\n\n').find(b => b.includes(`branch refs/heads/${source}`))?.match(/^worktree (.+)$/m)?.[1];
      if (wt && tryGit(['status', '--porcelain'], wt)) throw Object.assign(new Error('la version suivante a des modifications non enregistrées (commit) : demande à son agent de les enregistrer'), { etape: 'vérification' });
      if (avantDeployer) await avantDeployer();
      etape(t, 'vérification', 'ok');

      // Arbre à mettre en service = fusion de la version en service et de la suivante (rien de la version en service
      // ne se perd si la suivante n'a pas été recalée sur elle).
      const ff = maj.isAncestor(head, cible);
      let arbre = git(['rev-parse', `${cible}^{tree}`]);
      if (!ff) {
        try { arbre = git(['merge-tree', '--write-tree', head, cible]).split('\n')[0]; }
        catch (x) { const cf = [...String(x.stdout || '').matchAll(/Merge conflict in (.+)/g)].map(m => m[1]).slice(0, 5); throw Object.assign(new Error(`la version suivante ne se fusionne pas proprement avec la version en service${cf.length ? ' (conflit : ' + cf.join(', ') + ')' : ''} : recale-la d'abord`), { etape: 'classement' }); }
      }
      const fichiers = tryGit(['diff', '--name-only', head, arbre]).split('\n').filter(Boolean);
      const { noyau, hors } = separerNoyau(fichiers, motifs());
      etape(t, 'classement', 'ok', `${hors.length} fichier(s) hors noyau, ${noyau.length} dans le noyau${noyau.length ? ' (' + noyau.join(', ') + ')' : ''}`);
      t.resultat = { cible, noyau, hors: hors.length };

      if (hors.length) {
        const H = noyau.length ? commitHorsNoyau(head, arbre, noyau, `Partie hors noyau de ${source} (${cible.slice(0, 8)}) : le noyau attend la phrase de l’utilisateur`)
          : ff ? cible : git(['commit-tree', arbre, '-p', head, '-p', cible, '-m', `Fusion de ${source} (${cible.slice(0, 8)})`]);
        etape(t, 'tests', 'en cours'); preparerEssai(H); await tests(t); etape(t, 'tests', 'ok');
        const c = maj.classer(head, H);
        if (c.decision === 'redemarrage' && conf().essai_demarrage !== false) { etape(t, 'essai de démarrage', 'en cours'); await essaiDemarrage(t); etape(t, 'essai de démarrage', 'ok'); }
        etape(t, 'déploiement', 'en cours');
        const r = maj.deployer({ cible: H, note: t.note, par, relu: maj.diffSecurite(head, H).empreinte, notesDe: cible, notesSauf: noyau });
        t.resultat.deploiement = r.id; t.resultat.decision = r.decision;
        if (majeure && marquerMajeure) { try { t.resultat.tag = marquerMajeure(t.note); } catch (x) { log(t, `version majeure non marquée : ${x.message}`); } }
        if (r.redemarrer) ecrire('en_essai.json', { id: r.id, apres: r.apres, avant: r.avant, demarrages: 0, debut: new Date().toISOString(), delai_s: conf().sante_delai_s, essais: conf().sante_essais, observation_s: conf().sante_observation_s, statut: 'attente' });
        etape(t, 'déploiement', 'ok', r.decision === 'redemarrage' ? 'un redémarrage, puis contrôle de santé' : r.decision === 'chaud' ? 'appliqué sans redémarrer' : 'aucun effet sur le service');
        t.resultat.redemarrer = r.redemarrer;
      }
      if (noyau.length) {
        const d = creerDemandeNoyau({ cible, arbre, fichiers: noyau, par, lie_a: t.resultat.deploiement || null, accord });
        t.resultat.demande_noyau = d.id;
        if (accord) etape(t, 'noyau', 'en attente', `application séparée ${d.id} par l'hôte du NAS dans la minute (accord écrit ${accord} de l’utilisateur)${d.reconstruire ? ', puis reconstruction de l’image' : ''}`);
        else etape(t, 'noyau', 'en attente', `application séparée ${d.id} : ta phrase écrite est demandée${d.reconstruire ? ' ; puis reconstruction de l’image (commande affichée)' : ''}`);
      }
      // « Mettre à jour » (file d'intégration) : le lot est traité, il ne reste plus « prêt à déployer ».
      if (source === 'integration') {
        const f = lire('file.json', null);
        if (f && f.resultat?.commit === cible) { Object.assign(f, { statut: 'deploye', deploiement: t.resultat.deploiement || null, demande_noyau: t.resultat.demande_noyau || null }); ecrire('file.json', f); emit({ type: 'version', partie: 'file', file: f }); }
      }
      t.statut = 'reussi'; t.fin = new Date().toISOString(); log(t, 'terminé');
      if (t.resultat.redemarrer) { log(t, 'redémarrage de Jacquard'); redemarrer(t.resultat.deploiement); }
    })().catch(e => {
      t.statut = 'echoue'; t.erreur = e.message; t.fin = new Date().toISOString();
      const en = t.etapes.find(x => x.statut === 'en cours'); if (en) en.statut = 'échec';
      log(t, `échec : ${e.message}`);
      journal(`Mise à jour refusée (${e.etape || 'appliquer'}) : ${e.message}`);
    }).finally(() => { verrou = false; });
    return resume(t);
  }
  const etatTache = () => resume(tache);
  const attendre = async () => { while (verrou) await new Promise(r => setTimeout(r, 100)); };

  // ---------- Noyau : application séparée ----------
  function creerDemandeNoyau({ cible, arbre = cible, fichiers, par, lie_a = null, accord = null }) {
    const id = 'N' + maj.nouvelId();
    const blobs = {};
    for (const f of fichiers) { const l = tryGit(['ls-tree', arbre, '--', f]); blobs[f] = l ? { mode: l.split(/\s+/)[0], blob: l.split(/\s+/)[2] } : null; }
    const head = git(['rev-parse', 'HEAD']);
    const stats = Object.fromEntries(tryGit(['diff', '--numstat', head, cible, '--', ...fichiers]).split('\n').filter(Boolean).map(l => { const [a, s, f] = l.split('\t'); return [f, `+${a} −${s}`]; }));
    const commits = tryGit(['log', '--no-merges', '--format=%H%x1f%s', `${head}..${cible}`, '--', ...fichiers]).split('\n').filter(Boolean).map(l => { const [h, s] = l.split('\x1f'); return { h, s }; });
    const r0 = resumeNoyau({ fichiers, commits, stats });
    const aReconstruire = fichiers.filter(f => RECONSTRUIRE.test(f));
    const reconstruire = aReconstruire.length ? { fichiers: aReconstruire, commande: conf().commande_reconstruction || COMMANDE_RECONSTRUCTION } : null;
    const texte = r0.texte + (reconstruire && accord ? `\n\n**Image reconstruite par l’hôte du NAS** (${aReconstruire.join(', ')}) juste après l’application.` : reconstruire ? `\n\n**Image à reconstruire** (${aReconstruire.join(', ')}) : maj.sh applique le fichier mais ne reconstruit pas l’image. Après l’application, lance :\n\n\`${reconstruire.commande}\`` : '');
    const risque = r0.risque;
    // Une demande plus ancienne encore en attente est remplacée (jamais deux noyaux en attente à la fois).
    for (const x of demandes().filter(x => ['attend_phrase', 'accord_fil'].includes(x.statut))) { x.statut = 'remplacee'; x.remplacee_par = id; ecrireDemande(x); }
    // accord : déploiement par l'agent sur l'accord écrit de l’utilisateur dans un fil (server/accord-deploiement.mjs) ; l'hôte
    // du NAS revérifie l'accord et le message dans la base avant d'appliquer (scripts/maj.mjs surveiller).
    const d = { id, cree_le: new Date().toISOString(), par, lie_a, cible, fichiers, blobs, reconstruire, resume: texte, risque, diff: tryGit(['diff', head, cible, '--', ...fichiers]).slice(0, 100000), statut: accord ? 'accord_fil' : 'attend_phrase', ...(accord ? { accord } : {}) };
    ecrireDemande(d);
    emit({ type: 'version', partie: 'noyau', demande: id });
    journal(`Changement du noyau en attente (${id}, risque ${risque}) : ${fichiers.join(', ')}`);
    return d;
  }
  const ecrireDemande = d => writeFileSync(join(DEM, `${d.id}.json`), JSON.stringify(d, null, 1));
  const lireDemande = id => { try { return JSON.parse(readFileSync(join(DEM, `${String(id).replace(/[^\w]/g, '')}.json`), 'utf8')); } catch { return null; } };
  function demandes() { return readdirSync(DEM).filter(f => f.endsWith('.json')).map(f => { try { return JSON.parse(readFileSync(join(DEM, f), 'utf8')); } catch { return null; } }).filter(Boolean).sort((a, b) => String(b.id).localeCompare(String(a.id))); }

  // l’utilisateur valide avec sa phrase : la demande est signée ; appliquée ici si le noyau est inscriptible (PC),
  // sinon par l'hôte du NAS (maj.sh), qui revérifie la signature avec sa propre copie de la clé.
  function validerNoyau({ id, phrase, user = 'proprio' }) {
    const d = lireDemande(id);
    if (!d) throw Object.assign(new Error('demande introuvable'), { code: 404 });
    if (d.statut !== 'attend_phrase') throw Object.assign(new Error(`demande ${d.statut}`), { code: 409 });
    if (!verifierPhrase(user, phrase)) throw Object.assign(new Error('phrase incorrecte'), { code: 401 });
    d.signature = signer(cleNoyau(phrase), d); d.signee_le = new Date().toISOString(); d.statut = 'signee';
    ecrireDemande(d);
    // Garde monté en lecture seule = conteneur en service (NAS) : le noyau n'y est JAMAIS appliqué, même quand la demande
    // ne touche que des fichiers inscriptibles (regles.yaml, promotion.mjs…) ; c'est l'hôte (maj.sh noyau) qui l'applique.
    const bloques = maj.bloquesEnLecture([...Object.keys(d.blobs), 'server/garde.mjs']);
    if (bloques.length) {
      journal(`Noyau ${id} validé par la phrase : en attente de l'hôte du NAS (deploy/nas/maj.sh noyau)`);
      emit({ type: 'version', partie: 'noyau', demande: id });
      return { ...d, diff: undefined, par_hote: true, commande: 'sh /volume1/docker/apps/jacquard/code/deploy/nas/maj.sh noyau' };
    }
    return { ...executerNoyau(d, cleNoyau(phrase)), par_hote: false };
  }
  // Exécution (serveur sur le PC, ou scripts/maj.mjs sur l'hôte du NAS). Vérifie la signature avec « cle ».
  // accordVerifie : passé par l'hôte seulement, après verifierAccordHote (demande « accord_fil », sans signature).
  function executerNoyau(d, cle, { accordVerifie = false } = {}) {
    const parAccord = d.statut === 'accord_fil';
    if (parAccord && !accordVerifie) { d.statut = 'refusee'; d.raison = "accord écrit non vérifié par l'hôte"; ecrireDemande(d); throw Object.assign(new Error(d.raison), { code: 403 }); }
    if (!parAccord && !signatureValide(cle, d)) { d.statut = 'refusee'; d.raison = 'signature invalide (phrase changée ? relance maj.sh installer-cle)'; ecrireDemande(d); throw Object.assign(new Error(d.raison), { code: 403 }); }
    maj.verifierPropre();
    const head = git(['rev-parse', 'HEAD']);
    const N = commitNoyau(head, d.blobs, d.cible, `Noyau ${d.id} (validé par ${parAccord ? `l'accord écrit ${d.accord}` : 'la phrase'} de l’utilisateur) : ${Object.keys(d.blobs).join(', ')}`);
    const r = maj.deployer({ cible: N, note: `noyau ${d.id}`, par: parAccord ? `proprio (accord écrit ${d.accord})` : 'proprio (phrase)', relu: maj.diffSecurite(head, N).empreinte, lie_a: d.lie_a || null, noyauPermis: true, notesDe: d.cible, notesSeul: Object.keys(d.blobs) });
    d.statut = 'appliquee'; d.deploiement = r.id; d.appliquee_le = new Date().toISOString(); ecrireDemande(d);
    if (r.redemarrer) ecrire('en_essai.json', { id: r.id, apres: r.apres, avant: r.avant, demarrages: 0, debut: new Date().toISOString(), delai_s: conf().sante_delai_s, essais: conf().sante_essais, observation_s: conf().sante_observation_s, statut: 'attente', noyau: true });
    journal(`Noyau ${d.id} appliqué (déploiement ${r.id})`);
    return { ...d, diff: undefined, deploiement: r };
  }
  function refuserNoyau(id) { const d = lireDemande(id); if (!d || !['attend_phrase', 'signee', 'accord_fil'].includes(d.statut)) throw Object.assign(new Error('demande introuvable ou déjà traitée'), { code: 404 }); d.statut = 'refusee'; d.raison = 'refusée par l’utilisateur'; ecrireDemande(d); return d; }

  // ---------- Santé après redémarrage ----------
  // Appelé quand le serveur écoute. Démarrages répétés (plantage en boucle) ou /api/sante muet → retour arrière auto.
  async function controleSante({ sante = async () => { const r = await fetch(`http://127.0.0.1:${port}/api/sante`); return (await r.json()).ok === true; } } = {}) {
    const e = lire('en_essai.json', null);
    if (!e || e.statut === 'sain') return null;
    const head = tryGit(['rev-parse', 'HEAD']);
    if (head !== e.apres) { e.statut = 'abandon'; e.remarque = `version en service ${head.slice(0, 8)} ≠ ${String(e.apres).slice(0, 8)}`; archiver(e); return e; }
    e.demarrages = (e.demarrages || 0) + 1; ecrire('en_essai.json', e);
    const echec = async raison => {
      e.statut = 'echec'; e.raison = raison; archiver(e);
      journal(`Santé en échec après le déploiement ${e.id} (${raison}) : retour arrière automatique`);
      emit({ type: 'version', partie: 'sante', statut: 'echec', raison });
      let r;
      try { r = maj.revenir({ par: 'contrôle de santé', force: false }); }
      catch (x) { journal(`Retour arrière automatique impossible depuis le conteneur : ${x.message}`); emit({ type: 'version', partie: 'sante', statut: 'echec', raison: `${raison} — retour arrière à faire depuis le NAS (maj.sh revenir)` }); return { ...e, retour: null, erreur_retour: x.message }; }
      if (r.redemarrer) redemarrer(r.id);
      return { ...e, retour: r.id };
    };
    if (e.demarrages > (e.max_demarrages || conf().max_demarrages)) return echec(`${e.demarrages - 1} redémarrages pendant l'observation (plantage en boucle)`);
    let ok = false;
    for (let i = 0; i < (e.essais || 6) && !ok; i++) { if (i) await new Promise(r => setTimeout(r, (e.delai_s || 10) * 1000)); ok = await sante().catch(() => false); }
    if (!ok) return echec(`/api/sante sans réponse correcte après ${e.essais} essais`);
    e.statut = 'observation'; ecrire('en_essai.json', e);
    emit({ type: 'version', partie: 'sante', statut: 'ok', deploiement: e.id });
    // Fin de l'observation : la version est déclarée saine (un plantage avant ce délai relance le compteur ci-dessus).
    const reste = Math.max(0, new Date(e.debut).getTime() + (e.observation_s ?? 120) * 1000 - Date.now());
    setTimeout(() => { const x = lire('en_essai.json', null); if (x && x.id === e.id && x.statut === 'observation') { x.statut = 'sain'; x.sain_le = new Date().toISOString(); archiver(x); journal(`Déploiement ${e.id} sain`); } }, reste).unref?.();
    return e;
  }
  function archiver(e) { const h = lire('sante.json', []); h.unshift(e); ecrire('sante.json', h.slice(0, 50)); try { renameSync(join(dir, 'en_essai.json'), join(dir, `en_essai-${e.id}-${e.statut}.json`)); } catch {} }

  function etat() {
    return { tache: etatTache(), noyau: demandes().slice(0, 10).map(d => ({ ...d, diff: d.statut === 'attend_phrase' ? d.diff : undefined, signature: undefined })), sante: lire('sante.json', []).slice(0, 10), en_essai: lire('en_essai.json', null), motifs_noyau: motifs().map(m => m.source) };
  }
  // l’utilisateur a reconstruit l'image après un noyau qui touchait le Dockerfile / docker-compose.yml : la commande disparaît.
  function marquerReconstruit(id) {
    const d = lireDemande(id);
    if (!d || d.statut !== 'appliquee' || !d.reconstruire) throw Object.assign(new Error('pas de reconstruction attendue pour cette demande'), { code: 404 });
    d.reconstruit_le = new Date().toISOString(); ecrireDemande(d);
    emit({ type: 'version', partie: 'noyau', demande: id });
    return { ...d, diff: undefined };
  }
  return { appliquer, etatTache, attendre, etat, demandes, lireDemande, validerNoyau, executerNoyau, refuserNoyau, marquerReconstruit, controleSante, commitHorsNoyau };
}
