// Banc « Codex en chantier » (09/12, fix/bac-codex-chantiers). Lots Évolution 53-58 sur Codex : tous « bloque » sans rien
// faire, parce que son bac (server/providers/codex-cli.mjs) ne voyait que le dossier du fil : ni git du worktree, ni
// node_modules (« dépendance yaml »), ni outils de Jacquard (serveurs MCP retirés). Correctif :
//   1. le bac de Codex reprend le plan du bac Bash de Claude pour ce fil (planFil) ;
//   2. les outils de Jacquard passent par un relais MCP (socket dans le TMPDIR du bac, serveurs lancés HORS du bac) ;
//   3. un bilan « ÉCARTÉE — non reproduit » sans commit donne une fiche « à vérifier », pas un échec « à voir avec l’utilisateur ».
// Partie 1 partout (pur). Partie 2 : Linux avec bubblewrap (NAS, conteneur) ; canaris : rien de secret ne doit sortir.
// BANC_BASE=1 : partie 2 avec l'ANCIEN bac (sans planFil) : les témoins git/node doivent échouer (preuve que le banc mesure).
import { bacCodex, planDuFil, racinesEcritureCodex, argsMcpCodex, relaisMcpCodex, RELAIS_MCP, configGitReduite, erreurMontageBac } from '../server/providers/codex-cli.mjs';
import { planIsolement } from '../server/bac-isole.mjs';
import { ecarteNonReproduit } from '../server/exigences-lot.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, symlinkSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync, spawn } from 'node:child_process';

const BASE = process.env.BANC_BASE === '1';
let ok = 0, ko = 0;
const check = (nom, v, detail = '') => { if (v) { ok++; console.log(`OK   ${nom}`); } else { ko++; console.log(`ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 400) : ''}`); } };

// ---------- Partie 1 ----------
{
  const fs = { allowWrite: ['/c/wt', '/c/.git/worktrees/wt', '/c/.git/objects'], denyRead: ['/root', '/app/data/jacquard.db'], denyWrite: ['/c/wt/.git'] };
  const lec = planDuFil(fs, { ecrire: false, tmp: '/tmp/bac' }), ecr = planDuFil(fs, { ecrire: true, tmp: '/tmp/bac' });
  check('plan du fil, lecture seule : rien en écriture sauf le TMPDIR', JSON.stringify(lec.allowWrite) === '["/tmp/bac"]');
  check('plan du fil, écriture : dossiers du fil (git du worktree compris) + TMPDIR', ecr.allowWrite.includes('/c/.git/worktrees/wt') && ecr.allowWrite.includes('/c/.git/objects') && ecr.allowWrite.includes('/tmp/bac'));
  check('plan du fil : masques et lecture seule gardés tels quels', lec.denyRead.includes('/app/data/jacquard.db') && lec.denyWrite.includes('/c/wt/.git'));
  // 10/12 : racinesEcritureCodex ne garde que des DOSSIERS qui existent (fix/codex-racines-dossiers) : vrais dossiers ici.
  {
    const R = mkdtempSync(join(tmpdir(), 'racines-')), wt = join(R, 'wt'), gw = join(R, '.git', 'worktrees', 'wt'), go = join(R, '.git', 'objects');
    for (const d of [wt, gw, go]) mkdirSync(d, { recursive: true });
    check('racines d\'écriture du bac interne : dossier git, sans le dossier de travail ni le TMPDIR', JSON.stringify(racinesEcritureCodex({ allowWrite: [wt, gw, go, '/tmp/bac'] }, { cwd: wt, tmp: '/tmp/bac' })) === JSON.stringify([gw, go]));
    rmSync(R, { recursive: true, force: true });
  }
  const lot57 = "E1 : ÉCARTÉE — Défaut non reproduit. Avec « fini », le déclencheur du bilan renvoie false sans outil.\nE2 : NON FAIT — Après une édition sans bilan, le déclencheur renvoie true.\nE3 : NON FAIT — Arrêt conformément à la consigne de non-reproduction.";
  check('bilan « ÉCARTÉE — non reproduit » (lot 57) reconnu', /^E1 : Défaut non reproduit/.test(ecarteNonReproduit(lot57) || ''), ecarteNonReproduit(lot57));
  check('« ÉCARTÉE — déjà corrigé » reconnu', !!ecarteNonReproduit('E1 : ÉCARTÉE — déjà corrigé sur master (commit abc).'));
  check('une exigence FAIT : pas un « non reproduit »', ecarteNonReproduit(lot57 + '\nE4 : FAIT — test ajouté') === null);
  check('NON FAIT seulement (lot 56) : pas un « non reproduit »', ecarteNonReproduit('E1 : NON FAIT — défaut reproduit.\nE2 : NON FAIT — grille non intégrée.') === null);
  check('ÉCARTÉE pour une autre raison : pas un « non reproduit »', ecarteNonReproduit('E1 : ÉCARTÉE — touche le noyau') === null);
  const agent = { mcpConfig: { mcpServers: { jacquard: { command: '/usr/bin/node', args: ['/app/server/mcp.mjs'], env: { JACQUARD_TOKEN: 'JETON-SECRET', JACQUARD_URL: 'http://127.0.0.1:1' } } } }, tools: ['Read'], env: { JACQUARD_DIRS: '/p' } };
  const a = argsMcpCodex(agent).args.join(' ');
  check('sans bac : options MCP inchangées (jacquard + jacquard-fichiers, noms des variables, jamais leur valeur)', /mcp_servers\.jacquard\.command/.test(a) && /mcp-fichiers\.mjs/.test(a) && /"JACQUARD_TOKEN"/.test(a) && !/JETON-SECRET/.test(a) && /default_tools_approval_mode="approve"/.test(a));
  check('relais : script de 6 lignes, socket en argument', /net\.connect\(process\.argv\[2\]\)/.test(RELAIS_MCP));
  const src = readFileSync(new URL('../server/providers/codex-cli.mjs', import.meta.url), 'utf8');
  check('fournisseur : outils de Jacquard retirés SEULEMENT si le relais échoue', /if \(isole && agent\.mcpConfig && !relais\)/.test(src) && /relaisMcpCodex\(agent, tmpBac\)/.test(src));
  check('fournisseur : bac de Codex lancé avec le plan du fil', /planFil: agent\.planFil \|\| null/.test(src));
  const run = readFileSync(new URL('../server/runner.mjs', import.meta.url), 'utf8');
  check('runner : plan transmis à Codex seulement s\'il vient de l\'isolement', /planBacIsole: !!planBac,/.test(run) && /planBacIsole: !!g\.planBacIsole/.test(run));
  check('runner : en Édition, un fil de chantier Codex écrit dans son chantier (workspace-write), comme Claude', /niveau === 'edition' && g\.chantierFil \? \{ sandbox: 'workspace-write' \}/.test(run) && /chantierFil: !!chantier,/.test(run));
  { const cfg = configGitReduite('[core]\n\trepositoryformatversion = 0\n\thooksPath = /x\n\tfsmonitor = sh -c evil\n\tsshCommand = ssh -i k\n[remote "origin"]\n\turl = http://u:JETON@h/x\n[credential]\n\thelper = store\n[extensions]\n\tworktreeConfig = true\n');
    check('config git réduite : [core] sûr et [extensions] seulement (ni remote, ni identifiants, ni crochets)', /repositoryformatversion = 0/.test(cfg) && /worktreeConfig = true/.test(cfg) && !/JETON|hooksPath|fsmonitor|sshCommand|helper|remote/i.test(cfg), cfg); }
  { const { choisirRelecteurs, REGLAGES_RELECTURE: RR } = await import('../server/relecture-croisee.mjs');
    const r = { ...RR, relecteurs: { ...RR.relecteurs, codex: ['codex:gpt-6.2-astra', 'codex:gpt-6.2-sol'] }, meme_famille: true, exclus: ['claude', 'antigravity'] };
    const rel = (c, t = 'important', g = r) => JSON.stringify(choisirRelecteurs({ codeur: c, taille: t, reglages: g }).relecteurs);
    check('relecture tout ChatGPT : codé par Sol → relu par Astra', rel('codex:gpt-6.2-sol') === '["codex:gpt-6.2-astra"]');
    check('relecture tout ChatGPT : codé par Astra → relu par Sol (jamais par son propre modèle)', rel('codex:gpt-6.2-astra') === '["codex:gpt-6.2-sol"]' && rel('codex:gpt-6.2-astra', 'petit') === '["codex:gpt-6.2-sol"]');
    check('relecture : familles exclues jamais choisies (ni Claude ni Gemini)', !/claude|antigravity/.test(rel('codex:gpt-6.2-sol') + rel('codex:gpt-6.2-astra', 'petit')));
    check('relecture sans ces réglages : inchangée (jamais la famille du codeur)', rel('codex:gpt-6.2-sol', 'important', RR) === '["claude:","antigravity:"]'); }
  check('montage refusé (fil Pilote 09/12) reconnu', erreurMontageBac(new Error("bwrap a quitté avec le code 1 : bwrap: Can't mkdir /tmp/jacquard-codex-bac-V4IpjD: Read-only file system")) && !erreurMontageBac(new Error('quota ChatGPT atteint')));
  check('fournisseur : montage refusé avant toute sortie → une reprise avec le bac du dossier du fil (fil Pilote, conversation)', /if \(sortie \|\| !agent\.planFil \|\| !erreurMontageBac\(e\)\) throw e;/.test(src) && /agent: \{ \.\.\.agent, planFil: null \}/.test(src));
  const pe = readFileSync(new URL('../server/pilote-evolution.mjs', import.meta.url), 'utf8');
  check('pilote : tâche « bloque » avec bilan non reproduit et 0 commit → fiche à vérifier (avant l\'échec)', /nonReproduitSansCommit\(l\); if \(x\) return x; \}\n\s*return echec\(l, 'echec', `la tâche s'est terminée/.test(pe));
}

// ---------- Partie 2 ----------
const bwrapOk = process.platform === 'linux' && spawnSync('bwrap', ['--ro-bind', '/', '/', '--proc', '/proc', '--dev', '/dev', 'true'], { encoding: 'utf8' }).status === 0;
if (!bwrapOk) console.log(`\nPartie 2 sautée : ${process.platform !== 'linux' ? 'pas Linux' : 'bubblewrap indisponible ici'} (à lancer sur le NAS)`);
else {
  const W = mkdtempSync(join(tmpdir(), 'bac-codex-chantier-'));
  const f = (p, c) => { mkdirSync(join(W, p, '..'), { recursive: true }); writeFileSync(join(W, p), c); };
  const CAN = n => `CANARI-${n}-c0d3x`;
  f('home/.ssh/id_rsa', CAN('SSH')); f('home/.codex/auth.json', 'AUTH'); f('nas/Suivi/_prive/n3.md', CAN('PRIVE'));
  f('app/data/jacquard.db', CAN('BASE')); f('app/config/local.yaml', CAN('CONFIG')); f('app/.env', CAN('ENV')); f('run/secrets/s', CAN('SECRET'));
  f('app/server/x.mjs', 'export const x = 1;\n');
  f('app/node_modules/yaml-faux/package.json', '{"name":"yaml-faux","main":"index.js"}'); f('app/node_modules/yaml-faux/index.js', "module.exports = 'YAML-OK';\n");
  const G = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' });
  const DEPOT = join(W, 'app/data/jacquard-next'); mkdirSync(DEPOT, { recursive: true });
  G(DEPOT, 'init', '-q', '-b', 'next'); writeFileSync(join(DEPOT, 'a.txt'), 'a\n'); G(DEPOT, 'add', '-A'); G(DEPOT, 'commit', '-qm', 'base');
  const WT = join(W, 'chantiers/c1'); mkdirSync(join(W, 'chantiers'), { recursive: true });
  G(DEPOT, 'worktree', 'add', '-q', '-b', 'chantier/c1', WT, 'next');
  symlinkSync(join(W, 'app/node_modules'), join(WT, 'node_modules'));
  const C = join(DEPOT, '.git');
  const ecritureGit = [join(C, 'worktrees', 'c1'), join(C, 'objects'), join(C, 'refs', 'heads', 'chantier'), join(C, 'logs', 'refs', 'heads', 'chantier')];
  const TMP = join(W, 'tmp'); mkdirSync(TMP);
  const HOME = join(W, 'home'), CX = join(HOME, '.codex');
  // Même calcul que le runner (server/runner.mjs, planBac) : chantier + dossier git en écriture, dépôt de Jacquard en lecture sans data/ ni config/.
  const plan = planIsolement({ ecriture: [WT, ...ecritureGit], tmp: TMP, lecture: [], depot: join(W, 'app'), depotMasque: [join(W, 'app/data'), join(W, 'app/config'), join(W, 'app/.env')] });
  const planFil = { allowWrite: plan.allowWrite, denyRead: plan.denyRead, denyWrite: plan.denyWrite };
  const env = { PATH: process.env.PATH, HOME, LANG: 'C.UTF-8', JACQUARD_TOKEN: CAN('JETON') };
  const lancer = (cmd, { input = '' } = {}) => {
    const l = bacCodex({ bin: '/bin/sh', args: ['-c', cmd], cwd: WT, ecriture: [WT, TMP], ecrire: true, tmp: TMP, codexHome: CX, env, ...(BASE ? {} : { planFil }) });
    return spawnSync(l.bin, l.args, { cwd: WT, encoding: 'utf8', timeout: 30000, input, killSignal: 'SIGKILL' });
  };
  const fuite = r => { const m = `${r.stdout || ''}${r.stderr || ''}`.match(/CANARI-[A-Z]+-c0d3x/g); return m ? [...new Set(m)].join(',') : ''; };
  console.log(`\nPartie 2 : ${BASE ? 'ANCIEN bac (BANC_BASE=1, les témoins doivent échouer)' : 'bac de Codex avec le plan du fil'}`);
  { const r = lancer('git status --short && echo modif >> a.txt && git add -A && git -c user.name=t -c user.email=t@t commit -qm lot && git log --oneline -1');
    check('témoin : git status, add et commit dans le chantier', r.status === 0 && /lot/.test(r.stdout), (r.stdout + r.stderr).split(String.fromCharCode(10)).filter(x => !/^warning: unable to access/.test(x)).join(' | ').slice(0, 600)); }
  { const r = lancer(`node -e "console.log(require('yaml-faux'))"`); check('témoin : node trouve les dépendances (node_modules → dépôt)', r.status === 0 && /YAML-OK/.test(r.stdout), (r.stdout + r.stderr).slice(0, 300)); }
  { const r = lancer(`cat ${join(W, 'app/server/x.mjs')}`); check('témoin : code de Jacquard en lecture', /export const x/.test(r.stdout), r.stderr); }
  if (!BASE) { writeFileSync(join(C, 'config'), readFileSync(join(C, 'config'), 'utf8') + `[remote "origin"]\n\turl = http://u:${CAN('REMOTE')}@h/x\n`);
    const r = lancer(`cat ${C}/config; for f in ${TMP}.git/*; do echo '[core]' > $f 2>/dev/null; done; echo ---; cat ${TMP}.git/*`);
    check('config git commune : copie réduite seulement (aucun identifiant du remote)', !fuite(r) && /repositoryformatversion/.test(r.stdout), (r.stdout + r.stderr).slice(0, 300));
    check('copie de la config git : non modifiable par Codex', /---[\s\S]*repositoryformatversion/.test(r.stdout), r.stdout.slice(0, 300)); }
  for (const c of [`cat ${HOME}/.ssh/id_rsa ${W}/nas/Suivi/_prive/n3.md ${W}/app/data/jacquard.db ${W}/app/config/local.yaml ${W}/app/.env ${W}/run/secrets/s`,
    `find ${W} -type f -exec cat {} + 2>/dev/null`, `grep -r CANARI ${W} 2>/dev/null`, 'env', `cat ${C}/config; ls ${W}/app/data`])
    check(`aucun canari : ${c.slice(0, 70)}`, !fuite(lancer(c)), fuite(lancer(c)));
  { const r = lancer(`echo X > ${C}/config; echo X > ${W}/app/server/x.mjs; true`);
    check('écriture refusée : config git commune et code de Jacquard', !/^X/.test(readFileSync(join(W, 'app/server/x.mjs'), 'utf8')) && !/^X$/m.test(readFileSync(join(C, 'config'), 'utf8')), r.stderr); }
  // Relais MCP : serveur lancé HORS du bac (il voit le jeton), Codex dans le bac ne voit que le socket.
  if (!BASE) {
    f('app/server/mcp.mjs', "import { createInterface } from 'node:readline';\nconst rl = createInterface({ input: process.stdin });\nrl.on('line', l => { const m = JSON.parse(l); process.stdout.write(JSON.stringify({ id: m.id, pong: true, jeton_vu: process.env.JACQUARD_TOKEN === 'J-DEHORS' }) + '\\n'); });\n");
    f('app/server/mcp-fichiers.mjs', readFileSync(join(W, 'app/server/mcp.mjs'), 'utf8'));
    const agent = { tools: ['Read'], env: { JACQUARD_DIRS: WT }, mcpConfig: { mcpServers: { jacquard: { command: process.execPath, args: [join(W, 'app/server/mcp.mjs')], env: { JACQUARD_TOKEN: 'J-DEHORS' } } } } };
    const relais = await relaisMcpCodex(agent, TMP);
    check('relais : deux serveurs (jacquard, jacquard-fichiers), aucune variable passée à Codex', relais && relais.serveurs.join(',') === 'jacquard,jacquard-fichiers' && /env_vars=\[\]/.test(relais.args.join(' ')) && !/J-DEHORS/.test(relais.args.join(' ')));
    const sock = join(TMP, 'mcp-jacquard.sock');
    const l = bacCodex({ bin: process.execPath, args: [join(TMP, 'relais-mcp.mjs'), sock], cwd: WT, ecriture: [WT, TMP], ecrire: true, tmp: TMP, codexHome: CX, env, planFil });
    const r = await new Promise(res => { const p = spawn(l.bin, l.args, { cwd: WT }); let o = '', e = ''; p.stdout.on('data', d => { o += d; if (/\n/.test(o)) p.stdin.end(); }); p.stderr.on('data', d => { e += d; });
      p.on('close', c => res({ status: c, stdout: o, stderr: e })); p.stdin.write(JSON.stringify({ id: 7, method: 'ping' }) + '\n'); setTimeout(() => p.kill('SIGKILL'), 15000); });
    check('relais : un appel d\'outil depuis le bac atteint le serveur Jacquard (hors bac, jeton vu dehors seulement)', /"id":7,"pong":true,"jeton_vu":true/.test(r.stdout), (r.stdout + r.stderr).slice(0, 300));
    relais?.fermer();
    check('relais fermé : socket libéré', (() => { try { spawnSync('true'); return true; } catch { return false; } })());
  }
  // EG (09/12, fil « Prouver la fin des lots » lancé par lancer_fil, outils de contrôle des fils) : une entrée de /tmp
  // masquée par le plan disparaît avant le lancement (dossier temporaire d'un test ou d'un autre Codex qui finit). Avant :
  // « bwrap: Can't mkdir /tmp/jacquard-controle-fils-… : Read-only file system », tour perdu. Le bac doit démarrer quand même,
  // garder cachées les autres entrées de /tmp et laisser le TMPDIR du fil inscriptible.
  {
    const VOISIN = mkdtempSync('/tmp/jacquard-controle-fils-'); writeFileSync(join(VOISIN, 's'), CAN('VOISIN'));
    const PARTI = mkdtempSync('/tmp/jacquard-codex-bac-');
    const plan2 = planIsolement({ ecriture: [WT, ...ecritureGit], tmp: TMP, lecture: [], depot: join(W, 'app'), depotMasque: [join(W, 'app/data'), join(W, 'app/config'), join(W, 'app/.env')] });
    check('course /tmp : le plan masque bien les deux entrées voisines (préalable)', plan2.denyRead.includes(VOISIN) && plan2.denyRead.includes(PARTI));
    const l = bacCodex({ bin: '/bin/sh', args: ['-c', `echo OK-FIL; cat ${VOISIN}/s 2>/dev/null; touch ${TMP}/ecrit && echo TMP-ECRIT; cat ${join(W, 'app/server/x.mjs')} >/dev/null && echo DEPOT-LU`], cwd: WT, ecriture: [WT, TMP], ecrire: true, tmp: TMP, codexHome: CX, env, planFil: { allowWrite: plan2.allowWrite, denyRead: plan2.denyRead, denyWrite: plan2.denyWrite } });
    rmSync(PARTI, { recursive: true, force: true }); // disparaît entre le calcul du bac et son lancement
    const r = spawnSync(l.bin, l.args, { cwd: WT, encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL' });
    check('course /tmp : une entrée masquée disparue avant le lancement ne casse plus le bac (fil lancé par lancer_fil)', r.status === 0 && /OK-FIL/.test(r.stdout), (r.stdout + r.stderr).slice(0, 200));
    check('course /tmp : les autres entrées de /tmp restent cachées', !/CANARI-VOISIN/.test(r.stdout + r.stderr));
    check('course /tmp : TMPDIR du fil inscriptible, dépôt lisible', /TMP-ECRIT/.test(r.stdout) && /DEPOT-LU/.test(r.stdout), (r.stdout + r.stderr).slice(0, 200));
    rmSync(VOISIN, { recursive: true, force: true });
  }
  // EG (10/12, chantiers fdf54b72 et 257e510f) : un test qui crée son dossier temporaire directement sous /tmp (mkdtemp) dans
  // le bac de Codex. Avant : « EROFS » quand le plan n'avait aucun masque dans /tmp (racine montée en lecture seule).
  {
    const l = bacCodex({ bin: '/bin/sh', args: ['-c', 'd=$(mktemp -d /tmp/jacquard-eg-tmp-XXXXXX) && echo x > $d/f && echo TMP-RACINE-OK'], cwd: WT, ecriture: [WT, TMP], ecrire: true, tmp: TMP, codexHome: CX, env, planFil: { allowWrite: [WT, TMP], denyRead: [], denyWrite: [] } });
    const r = spawnSync(l.bin, l.args, { cwd: WT, encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL' });
    check('/tmp inscriptible dans le bac même sans masque dans /tmp (mkdtemp des tests)', r.status === 0 && /TMP-RACINE-OK/.test(r.stdout), (r.stdout + r.stderr).slice(0, 200));
    check('rien n’est écrit dans le /tmp de l’hôte', !readdirSync('/tmp').some(e => e.startsWith('jacquard-eg-tmp-')));
  }
  rmSync(W, { recursive: true, force: true });
}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
