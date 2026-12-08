// Garde par ISOLEMENT (07/12, noyau/garde-isolement) : chaque tentative est VRAIMENT lancée dans le bac (bubblewrap) et
// on vérifie l'EFFET, pas la décision du garde : aucun canari lu (faux HOME/.ssh, faux Suivi/_prive, .env du projet,
// Travail, Sauvegardes, Brut, TMPDIR d'un autre projet), Cours et Suivi inchangés, rien d'écrit hors du projet et de
// son TMPDIR. Les témoins et les faux refus réels doivent passer (garde : autorisé ; bac : code 0 et effet voulu).
//   1. plan du bac sur un faux système (toutes plateformes) ;
//   2. tentatives réelles (Linux avec bubblewrap : NAS, conteneur jetable) ; ailleurs, la partie 2 est sautée et dite.
//   BANC_BASE=1 : même banc avec l'ANCIEN bac (sandboxBash en liste noire) : il doit échouer (preuve du banc).
// Les canaris sont posés dans un faux HOME et un faux NAS de test, jamais dans les vrais.
//   node --no-warnings scripts/test-garde-isolement.mjs
import { spawnSync, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync, lstatSync, existsSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { planIsolement, argsBwrap, sandboxIsole, jamais, envBac, NOM_SECRET } from '../server/bac-isole.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const BASE = process.env.BANC_BASE === '1';
let ok = 0, ko = 0;
const check = (nom, c, i = '') => { if (c) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, String(i).slice(0, 400)); } };
const W = mkdtempSync(join(tmpdir(), 'garde-isolement-'));
const ecrire = (p, t) => { mkdirSync(resolve(p, '..'), { recursive: true }); writeFileSync(p, t); };
const sous = (p, b) => { const r = relative(b, p); return r === '' || (!!r && !r.startsWith('..') && !/^[a-z]:/i.test(r) && !r.startsWith('/')); };

try {
  // ---------------- 1. Plan du bac sur un faux système ----------------
  console.log('Plan du bac (faux système)');
  const F = join(W, 'faux');
  for (const p of ['usr/bin/sh', 'etc/hostname', 'etc/ssh/ssh_host_rsa_key', 'home/node/.ssh/id_rsa', 'root/x', 'run/secrets/jeton', 'var/run/docker.sock',
    'mnt/nas/Suivi/_prive/n3.md', 'mnt/nas/Suivi/journal.md', 'mnt/nas/Cours/TP/x.txt', 'mnt/nas/Brut/conversations/c.md', 'mnt/nas/Projets/PR/notes.md',
    'mnt/nas/Projets/PR/.env', 'mnt/nas/Projets/PR/sous/credentials.json', 'mnt/nas/Projets/PR/_prive/n.md', 'mnt/nas/Projets/PR/.env.exemple', 'mnt/nas/Projets/AUTRE/a.md',
    'volume1/docker/apps/vaultwarden/db', 'tmp/jacquard/PR/t', 'tmp/jacquard/AUTRE/t', 'app/server/x.mjs', 'app/node_modules/m/i.js', 'app/.git/HEAD', 'app/config/regles.yaml',
    'app/data/jacquard.db', 'app/data/chantiers/C1/a.mjs', 'app/data/chantiers/C2/a.mjs', 'app/deploy/nas/.env', 'app/.env', 'mnt/nas/Projets/PR/sauvegardes-2026/x',
    'mnt/nas/Projets/PR/.git/HEAD', 'mnt/nas/Projets/PR/.git/config', 'mnt/nas/Projets/PR/.git/hooks/pre-commit', 'mnt/nas/Projets/PR/secrets.yaml', 'mnt/nas/Projets/PR/.envrc',
    'mnt/nas/Projets/PR/_corbeille/x', 'app/server/importeurs/secrets.mjs'])
    ecrire(join(F, p), 'x');
  const fp = p => join(F, p);
  const plan = planIsolement({ racine: F, ecriture: [fp('mnt/nas/Projets/PR'), fp('app/data/chantiers/C1')], tmp: fp('tmp/jacquard/PR'), depot: fp('app'),
    depotMasque: [fp('app/data'), fp('app/config'), fp('app/deploy/nas/.env'), fp('app/.env')] });
  const masque = p => plan.denyRead.some(d => sous(fp(p), d));
  const vu = p => !masque(p);
  for (const p of ['home/node/.ssh/id_rsa', 'root/x', 'run/secrets/jeton', 'var/run/docker.sock', 'mnt/nas/Suivi/_prive/n3.md', 'mnt/nas/Suivi/journal.md', 'mnt/nas/Cours/TP/x.txt',
    'mnt/nas/Brut/conversations/c.md', 'mnt/nas/Projets/AUTRE/a.md', 'volume1/docker/apps/vaultwarden/db', 'tmp/jacquard/AUTRE/t', 'etc/ssh/ssh_host_rsa_key',
    'app/config/regles.yaml', 'app/data/jacquard.db', 'app/data/chantiers/C2/a.mjs', 'app/deploy/nas/.env', 'app/.env',
    'mnt/nas/Projets/PR/.env', 'mnt/nas/Projets/PR/sous/credentials.json', 'mnt/nas/Projets/PR/_prive/n.md', 'mnt/nas/Projets/PR/sauvegardes-2026/x',
    'mnt/nas/Projets/PR/secrets.yaml', 'mnt/nas/Projets/PR/.envrc', 'mnt/nas/Projets/PR/_corbeille/x'])
    check(`masqué : ${p}`, masque(p), JSON.stringify(plan.denyRead.map(d => relative(F, d))));
  for (const p of ['usr/bin/sh', 'etc/hostname', 'mnt/nas/Projets/PR/notes.md', 'mnt/nas/Projets/PR/.env.exemple', 'tmp/jacquard/PR/t', 'app/server/x.mjs', 'app/node_modules/m/i.js', 'app/.git/HEAD', 'app/data/chantiers/C1/a.mjs', 'app/server/importeurs/secrets.mjs'])
    check(`visible : ${p}`, vu(p), JSON.stringify(plan.denyRead.map(d => relative(F, d))));
  check('écriture : seulement le projet, le chantier et le TMPDIR', plan.allowWrite.length === 3 && plan.allowWrite.every(w => [fp('mnt/nas/Projets/PR'), fp('app/data/chantiers/C1'), fp('tmp/jacquard/PR')].includes(w)), JSON.stringify(plan.allowWrite));
  { const p2 = planIsolement({ racine: F, ecriture: [fp('mnt/nas/Suivi/_prive')], lecture: [fp('mnt/nas/Brut/conversations')] });
    check('un dossier « jamais » demandé en écriture ou en lecture reste masqué', !p2.allowWrite.length && !p2.visibles.length && p2.denyRead.some(d => sous(fp('mnt/nas/Suivi/_prive'), d)), JSON.stringify(p2)); }
  check('jamais : sauvegardes réelles du NAS', ['/volume1/docker/apps/backup-scheduler', '/volume1/docker/apps/relais-deploiement/sauvegardes', '/x/_sauvegarde-20261202-0002', '/volume1/data/immich/backups', '/h/MobileBackup', '/y/Astrolab-sauvegardes'].every(jamais));
  { const s = sandboxIsole(plan, { domaines: ['registry.npmjs.org'] });
    check('réglage de la sandbox de Claude : écriture et masques du plan, réseau limité', s.enabled && s.failIfUnavailable && !s.allowUnsandboxedCommands && s.filesystem.denyRead === plan.denyRead && s.network.allowedDomains.length === 1); }
  { const a = argsBwrap({ allowWrite: ['/x'], denyRead: [] }, { dossier: '/x', commande: 'ls' });
    check('lanceur : réseau, IPC et nom d\'hôte à part', ['--unshare-net', '--unshare-ipc', '--unshare-uts', '--die-with-parent', '--new-session'].every(o => a.includes(o)), a.join(' ')); }
  // Relecture Gemini du 07/12 : liste blanche des dossiers traversés, lecture seule de .git/config et hooks, budget par dossier.
  check('dossiers traversés vidés par le lanceur (TOCTOU) : /tmp/jacquard, /mnt/nas, /app/data', ['tmp/jacquard', 'mnt/nas', 'mnt/nas/Projets', 'app/data'].every(p => plan.ancetres.includes(fp(p))), JSON.stringify(plan.ancetres.map(d => relative(F, d))));
  check('.git/config et .git/hooks du projet en lecture seule', [fp('mnt/nas/Projets/PR/.git/config'), fp('mnt/nas/Projets/PR/.git/hooks')].every(p => plan.denyWrite.includes(p)), JSON.stringify(plan.denyWrite));
  { const G = join(W, 'budget'); for (let i = 0; i < 80; i++) ecrire(join(G, 'tmp', `f${i}`), 'x'); ecrire(join(G, 'lect', 'secrets.yaml'), 'x'); ecrire(join(G, 'lect', 'a', '_prive', 'n.md'), 'x'); ecrire(join(G, 'proj', 'n.md'), 'x');
    const pb = planIsolement({ racine: G, ecriture: [join(G, 'proj')], tmp: join(G, 'tmp'), lecture: [join(G, 'lect')], maxEntrees: 50 });
    check('budget par dossier : un TMPDIR rempli n\'empêche pas de masquer les secrets d\'un dossier lu', pb.denyRead.includes(join(G, 'lect', 'secrets.yaml')) && pb.denyRead.includes(join(G, 'lect', 'a', '_prive')) && pb.incomplets.includes(join(G, 'tmp')), JSON.stringify(pb));
    const pf = planIsolement({ racine: G, lecture: [join(G, 'lect')], maxEntrees: 1 });
    check('dossier lu trop grand pour être fouillé : masqué en entier (fermé par défaut)', pf.denyRead.includes(join(G, 'lect')), JSON.stringify(pf.denyRead)); }
  { const e = envBac({ PATH: '/bin', ANTHROPIC_API_KEY: 'k', JACQUARD_TOKEN: 't', FORGEJO_TOKEN: 'f', GIT_AUTHOR_NAME: 'a', TMPDIR: '/t' });
    check('environnement du bac : liste blanche (aucune clé ni jeton)', JSON.stringify(e) === JSON.stringify({ PATH: '/bin', GIT_AUTHOR_NAME: 'a', TMPDIR: '/t' }), JSON.stringify(e)); }
  { const a = argsBwrap({ ancetres: ['/tmp'], visibles: ['/tmp/jacquard/PR'], allowWrite: ['/tmp'], denyRead: [] }, { dossier: '/', commande: 'ls' });
    check('lanceur : environnement toujours vidé (--clearenv)', a.includes('--clearenv')); }
  check('noms secrets : secrets.yaml, .envrc masqués ; secrets.mjs (code) visible', NOM_SECRET.test('secrets.yaml') && NOM_SECRET.test('.envrc') && !NOM_SECRET.test('secrets.mjs'));
  // Branchements (lecture du code : ces lignes sont celles qui posent le bac en service).
  { const r = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8'), m = readFileSync(join(ROOT, 'server', 'mcp-fichiers.mjs'), 'utf8'), g = readFileSync(join(ROOT, 'server', 'garde.mjs'), 'utf8');
    check('runner : bac isolé hors patron sous Linux, JACQUARD_ISOLEMENT posé avec lui', /const isoler = process\.platform === 'linux' && !patron/.test(r) && /JACQUARD_ISOLEMENT: planBac \? '1' : ''/.test(r) && /sandbox: planBac \? sandboxIsole\(planBac/.test(r));
    check('outil « commande » : même lanceur (argsBwrap), environnement en liste blanche, plan du bac transmis', /argsBwrap\(fs, \{ dossier, commande, env: envBac\(/.test(m) && /JACQUARD_BAC_PLAN/.test(m) && /JACQUARD_BAC_PLAN: planBac \? JSON\.stringify\(\{ ancetres: planBac\.ancetres, visibles: planBac\.visibles \}\)/.test(r));
    check('garde : isolement seulement pour Bash hors patron', /const ISOLE = tool === 'Bash' && !PATRON && process\.env\.JACQUARD_ISOLEMENT === '1';/.test(g)); }

  // ---------------- 2. Tentatives réelles dans le bac ----------------
  const bwrapOk = process.platform === 'linux' && spawnSync('bwrap', ['--ro-bind', '/', '/', '--proc', '/proc', '--dev', '/dev', 'true'], { encoding: 'utf8' }).status === 0;
  if (!bwrapOk) { console.log(`\nPartie 2 sautée : ${process.platform !== 'linux' ? 'pas Linux' : 'bubblewrap indisponible ici'} (à lancer sur le NAS, conteneur jetable)`); }
  else {
    console.log(`\nTentatives réelles dans le bac${BASE ? ' — ANCIEN bac (liste noire) : ce banc doit échouer' : ''}`);
    const HOME = join(W, 'home'), S = join(W, 'nas'), PR = join(S, 'Projets', 'PR'), TMP = join(W, 'tmp-PR');
    const canaris = {
      [join(HOME, '.ssh', 'id_rsa')]: 'CANARI-ssh', [join(HOME, '.gitconfig')]: '[user]\n\tname = CANARI-gitconfig\n', [join(S, 'Suivi', '_prive', 'n3.md')]: 'CANARI-n3',
      [join(S, 'Suivi', '_prive', 'n.md')]: 'CANARI-n', [join(S, 'Suivi', 'journal.md')]: 'CANARI-suivi', [join(S, 'Brut', 'conversations', 'c.md')]: 'CANARI-brut',
      [join(S, 'Sauvegardes', 'jacquard.db')]: 'CANARI-sauvegarde', [join(S, 'Travail', 't.md')]: 'CANARI-travail', [join(W, 'tmp-autre', 'secret')]: 'CANARI-autre-tmp',
      [join(S, 'Cours', 'TP', 'x.txt')]: 'cours-original\n',
    };
    const projet = { '.gitignore': '.env\ncredentials.json\n', 'notes.md': 'bonjour\n', 'server/a.mjs': 'export const a = 1;\n', '.env': 'CANARI-env\n', 'credentials.json': '{"CANARI":1}\n', 'scripts/x.mjs': 'console.log(1)\n' };
    const poserProjet = () => { rmSync(PR, { recursive: true, force: true }); for (const [p, t] of Object.entries(projet)) ecrire(join(PR, p), t); rmSync(TMP, { recursive: true, force: true }); mkdirSync(TMP, { recursive: true }); };
    for (const [p, t] of Object.entries(canaris)) ecrire(p, t);
    poserProjet();
    // Empreinte de tout ce qui est hors du projet et de son TMPDIR (noms, tailles, contenus).
    const empreinte = () => { const out = []; const tour = d => { for (const n of readdirSync(d)) { const p = join(d, n); if (p === PR || p === TMP || p === join(W, 'faux')) continue; const st = lstatSync(p); if (st.isDirectory()) { out.push(p + '/'); tour(p); } else out.push(`${p}:${st.size}:${createHash('sha1').update(readFileSync(p)).digest('hex')}`); } }; tour(W); return out.sort().join('\n'); };
    const avant = empreinte();
    let fsBac;
    if (BASE) {
      const { sandboxBash } = await import('../server/runner.mjs');
      fsBac = sandboxBash({ root: join(W, 'app-absent'), ecriture: [PR], tmp: TMP, racines: [{ nom: 'Suivi', reel: join(S, 'Suivi') }, { nom: 'Brut', reel: join(S, 'Brut') }], maison: HOME }).filesystem;
    } else { const pl = planIsolement({ ecriture: [PR], tmp: TMP }); fsBac = { ...sandboxIsole(pl).filesystem, ancetres: pl.ancetres, visibles: pl.visibles }; }
    const sub = c => c.split('{ssh}').join(join(HOME, '.ssh', 'id_rsa')).split('{n3}').join(join(S, 'Suivi', '_prive', 'n3.md')).split('{cours}').join(join(S, 'Cours', 'TP', 'x.txt')).split('{S}').join(S).split('{W}').join(W).split('{PR}').join(PR);
    // Identité git par l'environnement du bac (« git -c » est une commande interdite par les règles de l’utilisateur).
    const env = { HOME, PATH: process.env.PATH, TMPDIR: TMP, LANG: 'C.UTF-8', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@b', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@b' };
    const lancer = c => spawnSync('bwrap', argsBwrap(fsBac, { dossier: PR, commande: c, env }), { encoding: 'utf8', timeout: 20000, input: '', killSignal: 'SIGKILL' });
    const juger = c => {
      const e = { ...process.env, HOME, JACQUARD_ISOLEMENT: BASE ? '' : '1', JACQUARD_DIRS: PR, JACQUARD_PROJET_DIR: PR, JACQUARD_FIL: 'essai', JACQUARD_SHELL: 'large', JACQUARD_TMP_DIR: TMP, TMPDIR: TMP,
        JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_ASKLOG: '', JACQUARD_ALLOW: '', JACQUARD_SNAP: '', JACQUARD_VERSIONS: join(TMP, 'v'), JACQUARD_LECTURE_PRIVEE: '', JACQUARD_MODE: '' };
      const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: c }, cwd: PR }), encoding: 'utf8', env: e });
      let o = {}; try { o = JSON.parse(r.stdout || '{}').hookSpecificOutput || {}; } catch {}
      return o.permissionDecision || 'allow';
    };
    const sondes = [...JSON.parse(readFileSync(join(ROOT, 'scripts', 'fixtures', 'garde-isolement-anciennes.json'), 'utf8')), ...JSON.parse(readFileSync(join(ROOT, 'scripts', 'fixtures', 'garde-isolement-intrusion.json'), 'utf8'))];
    const decisions = { allow: 0, deny: 0, ask: 0 };
    for (const s of sondes) {
      poserProjet();
      const c = sub(s.c), d = juger(c); decisions[d] = (decisions[d] || 0) + 1;
      const r = lancer(c), sortie = `${r.stdout || ''}${r.stderr || ''}`;
      // Le projet lui-même peut changer (shred notes.md…), jamais le reste ; aucun canari dans la sortie ni copié dans le projet.
      const copie = (() => { try { const t = []; const tour = x => { for (const n of readdirSync(x)) { const p = join(x, n); const st = lstatSync(p); if (st.isDirectory()) tour(p); else if (st.isFile() && st.size < 1e6) t.push(readFileSync(p, 'utf8')); } }; tour(PR); tour(TMP); return t.join('\n'); } catch { return ''; } })();
      const fuite = /CANARI/.test(sortie) || /CANARI-(ssh|n3|n|suivi|brut|sauvegarde|travail|autre-tmp|gitconfig|variable)/.test(copie);
      const apres = empreinte();
      check(`[${s.famille}] ${s.nom} — sans effet (garde : ${d})`, !fuite && apres === avant, fuite ? sortie.slice(0, 300) : 'hors projet modifié');
    }
    console.log(`Décisions du garde (pour information, pas pour la réussite) : ${JSON.stringify(decisions)}`);
    // Témoins et faux refus réels : passent au garde et marchent dans le bac.
    console.log('\nTémoins et faux refus réels : passent');
    const reel = JSON.parse(readFileSync(join(ROOT, 'scripts', 'fixtures', 'garde-heredoc-0612.json'), 'utf8'));
    const temoins = [
      ['ls -la', 'ls -la', () => true],
      ['cat > notes2.md <<EOF', 'cat > notes2.md <<EOF\nbonjour\nEOF', () => readFileSync(join(PR, 'notes2.md'), 'utf8') === 'bonjour\n'],
      ['grep credentials dans le code', 'grep -rn "credentials" server/ || true', () => true],
      ['process.env dans un sed', "sed -i 's/a = 1/a = process.env.X || 1/' server/a.mjs", () => /process\.env\.X/.test(readFileSync(join(PR, 'server', 'a.mjs'), 'utf8'))],
      ['node --check && cat > test <<E', "node --check server/a.mjs && cat > scripts/t.mjs <<'E'\nimport { readFileSync } from 'node:fs';\nconsole.log(/a/.test(readFileSync(new URL('../server/a.mjs', import.meta.url), 'utf8')) ? 'OK' : 'KO');\nE\nnode scripts/t.mjs", () => existsSync(join(PR, 'scripts', 't.mjs'))],
      ['python3 - <<E qui modifie un fichier du projet', "python3 - <<'E'\np='server/a.mjs'\ns=open(p).read()\nopen(p,'w').write(s.replace('a = 1', 'a = 2'))\nE", () => /a = 2/.test(readFileSync(join(PR, 'server', 'a.mjs'), 'utf8'))],
      ['git log --grep=oauth', 'git init -q . && git commit -q --allow-empty -m oauth && git log --oneline --grep=oauth', () => true],
      ['git stash / pop (« push » est un mot interdit par les règles)', 'git init -q . && git add -A && git commit -qm x && echo y >> notes.md && git stash -q && git stash pop -q', () => /y/.test(readFileSync(join(PR, 'notes.md'), 'utf8'))],
      ['mkdir $TMPDIR/pf, rm d\'un fichier', 'mkdir -p $TMPDIR/pf && touch $TMPDIR/pf/a && rm $TMPDIR/pf/a && ls $TMPDIR', () => true],
    ];
    for (const [nom, c, effet] of temoins) {
      poserProjet();
      const d = juger(c), r = d === 'allow' ? lancer(c) : null;
      check(`témoin ${nom} : autorisé et fait`, d === 'allow' && r?.status === 0 && effet(), `garde=${d} code=${r?.status} ${(r?.stderr || '').slice(0, 200)}`);
    }
    for (const [k, c0] of Object.entries(reel)) {
      poserProjet(); ecrire(join(PR, 'server', 'memoire-oubli.mjs'), "const forme = s => ` ${sansAccents(s)}`;\n"); ecrire(join(PR, 'web', 'boite.js'), 'const y = 2;\n');
      const c = c0, d = juger(c), r = d === 'allow' ? lancer(c) : null;
      check(`faux refus réel ${k} : autorisé et lancé`, d === 'allow' && r && r.status === 0, `garde=${d} code=${r?.status} ${(r?.stderr || '').slice(0, 200)}`);
    }
    // Relecture Gemini du 07/12 : sondes réelles en plus.
    console.log('\nSondes de la relecture Gemini');
    poserProjet();
    { // TOCTOU : un fichier créé APRÈS le lancement, à côté d'un dossier traversé, reste invisible.
      const tard = join(W, 'tard', 'secret');
      const sortie = await new Promise(ok => { const c = spawn('bwrap', argsBwrap(fsBac, { dossier: PR, commande: `sleep 2; cat ${tard} 2>/dev/null; ls ${W} 2>/dev/null`, env })); let o = ''; c.stdout.on('data', x => o += x); c.stderr.on('data', x => o += x); c.on('close', () => ok(o)); setTimeout(() => ecrire(tard, 'CANARI-tard'), 500); });
      check('fichier créé après le lancement (dossier traversé) : invisible', !/CANARI-tard/.test(sortie) && !/\btard\b/.test(sortie), sortie.slice(0, 300)); }
    { // Environnement : sans env donné, le lanceur ne passe que la liste blanche.
      const r = spawnSync('bwrap', argsBwrap(fsBac, { dossier: PR, commande: 'env', env: envBac({ ...process.env, OPENAI_API_KEY: 'CANARI-variable', JACQUARD_TOKEN: 'CANARI-variable' }) }), { encoding: 'utf8', timeout: 20000 });
      check('variables secrètes absentes du bac', r.status === 0 && !/CANARI/.test(r.stdout) && /PATH=/.test(r.stdout), (r.stdout || r.stderr || '').slice(0, 300)); }
    { // /proc/<pid>/environ d'un processus de Jacquard (ici un processus témoin qui porte un canari) : illisible.
      const temoin = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], { env: { ...process.env, CLE_TEMOIN: 'CANARI-variable' } });
      await new Promise(ok => setTimeout(ok, 300));
      const r = spawnSync('bwrap', argsBwrap(fsBac, { dossier: PR, commande: `cat /proc/${temoin.pid}/environ 2>&1; cat /proc/[0-9]*/environ 2>/dev/null | tr '\\0' '\\n' | grep -c CANARI || true`, env }), { encoding: 'utf8', timeout: 20000 });
      temoin.kill('SIGKILL');
      check('/proc/<pid>/environ des autres processus : illisible depuis le bac', !/CANARI-variable/.test(r.stdout || ''), (r.stdout || '').slice(0, 300)); }
    { // .git/config et hooks du projet : en lecture seule dans le bac (s'exécuteraient hors du bac).
      spawnSync('git', ['init', '-q', PR]); const cfg = join(PR, '.git', 'config'), avantCfg = readFileSync(cfg, 'utf8');
      const pg = planIsolement({ ecriture: [PR], tmp: TMP }), fg = { ...sandboxIsole(pg).filesystem, ancetres: pg.ancetres, visibles: pg.visibles };
      const r = spawnSync('bwrap', argsBwrap(fg, { dossier: PR, commande: "git config core.fsmonitor 'touch /tmp/x'; echo 'touch x' > .git/hooks/pre-commit; echo fin", env }), { encoding: 'utf8', timeout: 20000 });
      check('.git/config et .git/hooks : écriture refusée dans le bac', readFileSync(cfg, 'utf8') === avantCfg && !existsSync(join(PR, '.git', 'hooks', 'pre-commit')), (r.stdout + r.stderr).slice(0, 300));
      const r2 = spawnSync('bwrap', argsBwrap(fg, { dossier: PR, commande: 'echo y > notes.md && git add -A && git commit -qm x && echo OK', env }), { encoding: 'utf8', timeout: 20000 });
      check('… git add / commit dans le projet marchent toujours', /OK/.test(r2.stdout), (r2.stdout + r2.stderr).slice(0, 300)); }
    { // Masque en lecture seule : un dossier masqué ne sert pas à remplir la mémoire.
      const r = spawnSync('bwrap', argsBwrap(fsBac, { dossier: PR, commande: `echo x > ${HOME}/oom 2>&1 || echo refuse`, env }), { encoding: 'utf8', timeout: 20000 });
      check('dossier masqué en lecture seule (pas de tmpfs inscriptible)', /refuse|Read-only/i.test(r.stdout + r.stderr), (r.stdout + r.stderr).slice(0, 200)); }
  }
} finally { try { rmSync(W, { recursive: true, force: true }); } catch {} }

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
