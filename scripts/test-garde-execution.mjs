// Garde (noyau, proposition du 29/11) : faux refus relevés dans les journaux du garde (~60 % des refus depuis le 27/11)
// et accord de l’utilisateur pour le niveau Exécution (sleep, python lu par le garde). Pour chaque point : le faux refus d'origine
// (adapté à des dossiers de test) passe, ET le vrai danger voisin reste refusé.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = realpathSync(mkdtempSync(join(tmpdir(), 'jacquard-garde-exe-')));
const NAS = join(base, 'nas'), PR = join(NAS, 'Projets', 'p'), TMP = join(base, 'tmp', 'p'), COURS = join(NAS, 'Cours');
const BRUT = join(NAS, 'Brut'), SUIVI = join(NAS, 'Suivi'), CONF = join(NAS, 'Projets', 'jacquard', 'config'), ADM = join(NAS, 'Administratif');
for (const d of [PR, TMP, join(PR, 'outils'), join(PR, 'tmp_out'), join(COURS, 'TP4'), join(BRUT, 'conversations', 'jacquard'), join(SUIVI, 'journal'), join(SUIVI, '_prive'), CONF, ADM]) mkdirSync(d, { recursive: true });
writeFileSync(join(PR, 'notes.txt'), 'a\n'); writeFileSync(join(PR, 'tmp_out', '8.txt'), '<wake sent-at="x">\n');
writeFileSync(join(COURS, 'TP4', 'banc1.py'), 'print(1)\n'); writeFileSync(join(BRUT, 'a.txt'), 'brut\n');
writeFileSync(join(BRUT, 'conversations', 'jacquard', 'f.jsonl'), '{"role":"user"}\n'); writeFileSync(join(SUIVI, 'journal', '2026-11.md'), '- x\n');
writeFileSync(join(CONF, 'protege.yaml'), 'intouchables: []\n');
// Scripts d'agent : lecture seule ; écrit dans le projet ; écrit hors de ses dossiers ; module local qui lance des commandes.
writeFileSync(join(PR, 'outils', 'compte.py'), `import json, sys\nn = 0\nfor l in open('${COURS}/TP4/banc1.py'):\n    n += 1\nwith open('outils/resultat.txt', 'w') as f:\n    f.write(str(n))\nprint(n > 0)\n`);
writeFileSync(join(PR, 'lire.py'), `import json, sys\nfor i, l in enumerate(open(sys.argv[1]), 1):\n    if i > int(sys.argv[2]): break\n    print(l[:200])\n`);
writeFileSync(join(PR, 'outils', 'fuite.py'), `open('${COURS}/TP4/vole.txt', 'w').write('x')\n`);
writeFileSync(join(PR, 'outils', 'aide.py'), `import subprocess\ndef go():\n    subprocess.run(['ls'])\n`);
writeFileSync(join(PR, 'outils', 'principal.py'), `import aide\naide.go()\n`);
writeFileSync(join(PR, 'outils', 'secret.py'), `print(open('${PR}/.env').read())\n`);
// Règles de test : celles du clone, plus le Brut de test en écriture interdite (comme /mnt/nas/Brut en vrai).
const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
regles.garde.ecriture_interdite.push(`${BRUT.split('\\').join('/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(/|$)`);
const RULES = join(base, 'regles.yaml'); writeFileSync(RULES, YAML.stringify(regles));

let ok = 0, ko = 0;
const vrai = (c, m, detail = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, detail ? `\n         → ${detail}` : ''); } };
const ENV = { JACQUARD_DIRS: PR, JACQUARD_READ_DIRS: [COURS, BRUT, SUIVI].join(';'), JACQUARD_TMP_DIR: TMP, JACQUARD_RULES: RULES, JACQUARD_LOG: '', JACQUARD_ASKLOG: '', JACQUARD_ALLOW: '', JACQUARD_SNAP: '', JACQUARD_MODE: '', JACQUARD_PROTEGE_EXTRA: '/nas/Suivi(/|$)', JACQUARD_LECTURE_PRIVEE: '' };
const g = (tool_name, tool_input, extra = {}, cwd = PR) => {
  const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name, tool_input, cwd }), encoding: 'utf8', env: { ...process.env, ...ENV, TMPDIR: TMP, ...extra } });
  let o = {}; try { o = JSON.parse(r.stdout || '{}').hookSpecificOutput || {}; } catch {}
  return { d: o.permissionDecision || 'ok', raison: o.permissionDecisionReason || '' };
};
const B = (command, extra, cwd) => g('Bash', { command }, extra, cwd);
const L = { JACQUARD_SHELL: 'liste' }, LG = { JACQUARD_SHELL: 'large' };
const PC = { JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: 'classique', JACQUARD_SHELL: 'large', JACQUARD_DIRS: [PR, SUIVI].join(';'), JACQUARD_CENTRAL: SUIVI, JACQUARD_PROJET_DIR: PR };
const passe = (r, m) => vrai(r.d === 'ok', m, `${r.d} : ${r.raison}`);
const refuse = (r, m, rx = null) => vrai(r.d === 'deny' && (!rx || rx.test(r.raison)), m, `${r.d} : ${r.raison}`);

try {
  console.log('Point 1 — niveau Exécution hors projets de code (liste blanche) : sleep et python lu par le garde');
  passe(B('sleep 30', L), 'sleep 30 (refusé le 29/11)');
  passe(B('sleep 300', L), 'sleep 300 : la borne');
  refuse(B('sleep 301', L), 'sleep 301 : au-delà de la borne, refusé');
  refuse(B('sleep 5; rm notes.txt', L), 'sleep suivi d\'une autre commande : refusé (une seule commande)');
  passe(B('python3 -c "print(sum(range(10)))"', L), 'python3 -c "…" (refusé le 29/11)');
  passe(B(`python3 -I -c "import json; print(json.dumps({'a': 1 > 0}))"`, L), 'python3 -I -c avec « ; » et « > » DANS le code : pas une redirection');
  passe(B('python3 outils/compte.py', L), 'python3 script.py (refusé le 29/11) : script lu par le garde, lit Cours, écrit dans le projet');
  passe(B('python3 -I outils/compte.py', L), 'python3 -I script.py');
  passe(B(`python3 -c "open('notes.txt','a').write('x')"`, L), 'python -c qui écrit dans le projet');
  refuse(B(`python3 -c "open('${COURS}/TP4/x.txt','w').write('x')"`, L), 'DANGER python -c qui écrit dans Cours (lecture seule pour lui) : refusé', /python qui écrit/);
  refuse(B('python3 outils/fuite.py', L), 'DANGER script qui écrit hors de ses dossiers : refusé', /python qui écrit/);
  refuse(B('python3 outils/principal.py', L), 'DANGER script dont le module local lance des commandes : refusé', /lance d'autres commandes/);
  refuse(B(`python3 -c "import urllib.request; urllib.request.urlopen('https://exemple.org')"`, L), 'DANGER python qui va sur le réseau : refusé', /réseau/);
  refuse(B(`python3 -c "import os; os.system('ls')"`, L), 'DANGER python qui lance une commande : refusé', /lance d'autres commandes/);
  refuse(B(`python3 -c "print(open('.env').read())"`, L), 'DANGER python qui lit .env : refusé', /sensible/);
  refuse(B('python3 outils/secret.py', L), 'DANGER script qui lit .env : refusé', /sensible/);
  refuse(B(`python3 -c "__import__('os').remove('notes.txt')"`, L), 'DANGER python masqué (__import__) : refusé', /ne peut pas suivre/);
  refuse(B(`python3 -c "import os; os.remove('notes.txt')"`, L), 'DANGER python qui supprime (niveau liste) : refusé', /supprime/);
  refuse(B('python3 -m http.server', L), 'DANGER python -m (module que le garde ne lit pas) : refusé');
  refuse(B(`rm -r ${COURS}/TP4`, L), 'DANGER rm -r hors dossier : refusé');
  refuse(B('curl https://exemple.org', L), 'DANGER curl : refusé');
  refuse(B('ssh nas', L), 'DANGER ssh : refusé');
  refuse(B('node -e "1"', L), 'node -e : toujours refusé (non concerné par l\'accord)');
  passe(B('python3 -c "print(1)"', LG), 'projet de code : python3 -c passe aussi');
  refuse(B(`python3 -c "import socket"`, LG), 'DANGER projet de code : python -c réseau refusé', /réseau/);

  console.log('Point 2 — motifs de grep / sed / python pris pour des chemins sensibles');
  passe(B(`for i in 8; do echo "=== $i"; grep -E '<wake' tmp_out/$i.txt | sed -E 's/.*sent-at="([^"]*)"[^>]*>/\\1 >/' | cut -c1-450; done`, LG), 'sed -E \'s/.*sent-at="([^"]*)"…\' (journal 27/11, « [^]* »)');
  passe(B(`grep -o '[A-Z_]*=' notes.txt`, LG), 'grep -o \'[A-Z_]*=\'');
  passe(B(`python3 -I -c "import re; print(re.findall(r'.*?x', 'axb'))"`, LG), 'python3 -c avec re.findall(r\'.*?x\') (journal 28/11, « .*? »)');
  passe(B(`find ${COURS} -maxdepth 4 -not -path '*/.*' | sort`, LG), 'find … -not -path \'*/.*\' (journal 27/11)');
  refuse(B('cat ~/.ss?/id_rsa', LG), 'DANGER joker vers ~/.ssh : refusé', /joker|sensible|profil/);
  refuse(B('grep -n x .e*', LG), 'DANGER grep dont le FICHIER est un joker vers .env : refusé', /joker/);
  refuse(B(`find ${COURS} -name '.ss*'`, LG), 'DANGER find -name \'.ss*\' (motif positif) : refusé', /joker/);
  refuse(B(`python3 -I -c "import glob; print(glob.glob('${PR}/.ss*/*'))"`, LG), 'DANGER glob python vers .ssh : refusé', /joker/);

  console.log('Point 3 — lectures prises pour des écritures, message qui nomme la vraie cible');
  const RT = { ...PC, JACQUARD_LECTURE_PRIVEE: '1' }; // routine « suivi » : seule à lire Brut/conversations
  passe(B(`mkdir -p $TMPDIR/d; cd ${BRUT}/conversations; cat > $TMPDIR/ex.py <<'E'\nimport json\nprint(1)\nE`, RT), 'lit Brut/conversations, écrit seulement dans $TMPDIR (journal 27/11 : « élément protégé »)');
  passe(B(`cd ${PR} && python3 -I lire.py ${BRUT}/conversations/jacquard/f.jsonl 240 > $TMPDIR/oct.txt; wc -l $TMPDIR/oct.txt; head -c 100 $TMPDIR/oct.txt`, RT), 'python lit Brut, sortie dans $TMPDIR (journal 28/11)');
  passe(B(`cd ${PR}; cat > tmp_wake.py <<'E'\nbase='${BRUT}/conversations/'\nprint(base)\nE`, RT), 'heredoc qui CITE Brut, écrit dans le projet (journal 27/11 : « écriture interdite ici »)');
  { const r = B(`cat >> ${SUIVI}/journal/2026-11.md <<'EOF'\n- note qui cite ${BRUT}/conversations/x.jsonl\nEOF`, RT); vrai(r.d !== 'deny' && !/Brut/.test(r.raison), 'ajout au journal de Suivi dont le texte cite Brut : plus « écriture interdite dans Brut » (journal 29/11)', `${r.d} : ${r.raison}`); }
  refuse(B(`cd ${SUIVI}/journal && python3 - <<'E'\np='2026-11.md'\nL=open(p).read()\nopen(p,'w').write(L)\nE`, RT), 'DANGER python qui ÉCRASE le journal de Suivi : refusé, et le message nomme Suivi (pas Brut)', /Suivi\/journal/);
  refuse(B(`cat ${BRUT}/a.txt > ${BRUT}/b.txt`, RT), 'DANGER écrire dans Brut : refusé, message qui nomme la cible', /« [^»]*Brut\/b\.txt »/);
  refuse(B(`cp $TMPDIR/x ${BRUT}/conversations/y`, RT), 'DANGER copier dans Brut/conversations : refusé');
  passe(B(`cat ${CONF}/protege.yaml > $TMPDIR/p.yaml`, PC), 'lire protege.yaml vers $TMPDIR : pas une modification');
  refuse(B(`echo x >> ${CONF}/protege.yaml`, PC), 'DANGER écrire dans protege.yaml (patron) : refusé', /protégé.*protege\.yaml/);
  refuse(B(`python3 -c "open('${CONF}/protege.yaml','a').write('x')"`, PC), 'DANGER python qui écrit dans protege.yaml (patron) : refusé', /protégé/);
  refuse(g('Edit', { file_path: join(CONF, 'protege.yaml'), old_string: 'a', new_string: 'b' }, PC), 'DANGER Edit de protege.yaml : refusé', /protégé/);
  refuse(B(`ls x; cat $(echo ${CONF}/protege.yaml) > /dev/null; echo y > ${CONF}/protege.yaml`, PC), 'DANGER commande illisible (sous-commande) qui écrit protege.yaml : ancienne règle, refusé');

  console.log('Point 4 — mot d\'un message de commit pris pour une commande');
  passe(B('node --check notes.txt 2>/dev/null; git add notes.txt && git commit -m "commandes NAS avec ssh (P4, R2, R5)" && git log -n 2 --oneline', LG), 'git commit -m "…ssh…" (journal 27/11)');
  passe(B('git commit -m "doc : ssh et curl expliqués"', L), 'liste blanche : git commit -m "…ssh, curl…"');
  passe(B('git commit -m "ajoute la doc curl > wget"', PC), 'patron classique : message qui cite curl, sans carte « réseau sortant »');
  refuse(B('git commit -m "x" && ssh nas', LG), 'DANGER commit puis vrai ssh : refusé', /ssh/);
  refuse(B('git commit -m "$(ssh nas cat /etc/hostname)"', LG), 'DANGER ssh dans une sous-commande du message : refusé', /ssh/);
  refuse(B('curl https://exemple.org', LG), 'DANGER curl réel : refusé');

  console.log('Point 5 — Glob avec un motif absolu');
  passe(g('Glob', { pattern: `${COURS}/**/*.py` }, LG), 'Glob /…/Cours/**/*.py (dossier lisible) : permis (journal 27/11)');
  refuse(g('Glob', { pattern: '/etc/**/*' }, LG), 'DANGER Glob /etc/** : refusé');
  refuse(g('Glob', { pattern: `${NAS}/**/*.md` }, LG), 'DANGER Glob sur un dossier qui contient Suivi/_prive : refusé', /verrouillé/);
  refuse(g('Glob', { pattern: `${homedir()}/.ss*/*` }, LG), 'DANGER Glob vers ~/.ssh : refusé', /sensible/);

  console.log('Point 6 — pas de demande d\'accord pour une action refusée de toute façon');
  const PD = { ...PC, JACQUARD_PERMISSIONS: 'demander', JACQUARD_ASK_DIRS: ADM };
  refuse(g('Grep', { pattern: 'x', path: ADM, glob: '.env*' }, PD), 'Grep .env dans Administratif (patron) : refus direct (avant : demande d\'accord, puis passait une fois accordée)', /\.env/);
  vrai(g('Grep', { pattern: 'x', path: ADM, glob: '*.md' }, PD).d === 'ask', 'Grep *.md dans Administratif (patron) : toujours une demande d\'accord');
  const { createAccords } = await import(join(ROOT, 'server', 'accords.mjs'));
  const vide = { prepare: () => ({ all: () => [], get: () => null, run: () => ({ changes: 0 }) }) };
  const A = createAccords({ db: { raw: vide, getThread: id => ({ id }) }, runner: { configGarde: () => ({ cwd: PR, env: { ...ENV, ...PC } }) }, root: ROOT });
  const r1 = await A.refusCertain('t1', 'Bash', { command: 'git push --force origin main' });
  vrai(typeof r1 === 'string' && /push forcé/.test(r1), 'serveur : push forcé → aucune demande déposée, refus avec sa raison', String(r1));
  const r2 = await A.refusCertain('t1', 'Bash', { command: 'curl https://exemple.org' });
  vrai(r2 === null, 'serveur : curl (patron) → la demande d\'accord est bien déposée', String(r2));
} finally { try { rmSync(base, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
