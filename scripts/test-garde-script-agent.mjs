// Garde (noyau, 04/12) : script écrit par l'agent puis lancé (fil « Corriger rapports TP3 et TP4 », Q148 / Q149).
//  1. faire_zip.py (zipfile vers rendu/) : la carte « écrit hors de tes dossiers (« / ») » venait du « / » de f.split("/")
//     pris pour un chemin écrit, parce que zipfile rendait toutes les cibles inconnues. Script lisible, sans réseau, sans
//     commande lancée, qui n'écrit que dans le projet : permis sans carte, avec ou sans « cd dossier && », suivi de ls.
//  2. Script lancé par un chemin relatif introuvable : refus immédiat qui donne le bon dossier (plus de carte qui échoue).
//  Et ce qui doit rester bloqué : réseau, écriture hors dossiers, subprocess, alias, extraction hors dossiers…
// GARDE_FICHIER=<chemin> : juge avec un autre garde.mjs (comparaison avant / après).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GARDE = process.env.GARDE_FICHIER || join(ROOT, 'server', 'garde.mjs');
const base = realpathSync(mkdtempSync(join(tmpdir(), 'jacquard-garde-script-')));
const NAS = join(base, 'nas'), PR = join(NAS, 'Projets', 'jacquard', 'projets', 'jacquard'), TP = join(PR, 'donnees', 'tp-m2');
const SUIVI = join(NAS, 'Suivi'), COURS = join(NAS, 'Cours'), TMP = join(base, 'tmp', 'jacquard');
// « Ailleurs » HORS de /tmp : /tmp est une zone de travail du garde v2 (tmpSys), un dossier de test sous /tmp n'est donc
// jamais « hors des dossiers » (premier essai du 04/12 : les cas DANGER passaient pour cette seule raison, avant comme après).
const HORS = '/srv/jacquard-test-ailleurs', HORS_EXISTANT = '/etc';
for (const d of [join(TP, 'rendu'), join(TP, 'tp3', 'figures'), join(TP, 'tp4', 'figures_python'), join(TP, 'style'), join(SUIVI, '_prive'), COURS, TMP, join(PR, 'outils')]) mkdirSync(d, { recursive: true });
// Le vrai script du 04/12 (1032 octets, écrit par l'agent avec Write dans donnees/tp-m2).
const FAIRE_ZIP = "import zipfile, os\nos.makedirs(\"rendu\", exist_ok=True)\nFICHIERS = {\n    \"TP3\": [\"tp3/rapport_tp3.pdf\", \"tp3/tp3.py\", \"tp3/mod_geom.py\", \"tp3/build_rapport.py\", \"tp3/resultats.json\",\n            \"tp3/verif_hypotheses.json\", \"tp3/figures/fig_tp3.png\"],\n    \"TP4\": [\"tp4/Rapport_TP4_M2_Nom.pdf\", \"tp4/releve_vit_cste_axe2.mat\", \"tp4/figures_python/rapport_tp4.py\",\n            \"tp4/figures_python/construire_pdf.py\", \"tp4/figures_python/chiffres_python.txt\"]\n           + [f\"tp4/figures_python/fig{i}_{n}.png\" for i, n in\n              [(1, \"rls_vs_ls\"), (2, \"rls_effet_P1\"), (3, \"rls_effet_lambda\"), (4, \"kalman_vs_rls\"), (5, \"kalman_effet_Q\")]],\n    \"style\": [\"style/style.py\", \"style/matplotlibrc\"],\n}\nwith zipfile.ZipFile(\"rendu/TP3_TP4_M2_NOM.zip\", \"w\", zipfile.ZIP_DEFLATED) as z:\n    for dossier, liste in FICHIERS.items():\n        for f in liste:\n            reste = f.split(\"/\", 1)[1]\n            z.write(f, f\"{dossier}/{reste}\" if dossier != \"style\" else f\"style/{reste}\")\n    for n in z.namelist():\n        print(n)\n";
writeFileSync(join(TP, 'faire_zip.py'), FAIRE_ZIP);
const py = (nom, code) => writeFileSync(join(TP, nom), code);
// Scripts du TP relancés par Q147 / Q150 (même forme que les vrais : matplotlib, json, PDF, dans leurs dossiers).
py('tp3/tp3.py', `import json\nimport matplotlib\nmatplotlib.use("Agg")\nimport matplotlib.pyplot as plt\nfrom mod_geom import f\nr = {"a": f(1)}\nwith open("resultats.json", "w") as h:\n    json.dump(r, h)\nplt.plot([0, 1])\nplt.savefig("figures/fig_tp3.png")\nprint("ok")\n`);
py('tp3/mod_geom.py', `def f(x):\n    return 2 * x\n`);
py('tp3/build_rapport.py', `import json\nfrom matplotlib.backends.backend_pdf import PdfPages\nimport matplotlib.pyplot as plt\nr = json.load(open("resultats.json"))\nwith PdfPages("rapport_tp3.pdf") as pdf:\n    fig = plt.figure()\n    fig.text(0.1, 0.9, "Ce TP a été fait à la main")\n    pdf.savefig(fig)\nprint("haut de la figure 0.177")\n`);
py('tp4/figures_python/construire_pdf.py', `import os\nfrom matplotlib.backends.backend_pdf import PdfPages\nimport matplotlib.pyplot as plt\nd = os.path.join("tp4", "Rapport_TP4_M2_Nom.pdf")\nwith PdfPages(d) as pdf:\n    pdf.savefig(plt.figure())\nprint("PDF :", d, "pages : 4")\n`);
py('faire_zips.py', `import zipfile, os\nos.chdir("${TP}")\nos.makedirs("rendu", exist_ok=True)\nZIPS = {"TP3_M2_NOM.zip": ["tp3/rapport_tp3.pdf", "tp3/tp3.py"], "TP4_M2_NOM.zip": ["tp4/Rapport_TP4_M2_Nom.pdf"]}\nfor nom, liste in ZIPS.items():\n    with zipfile.ZipFile("rendu/" + nom, "w", zipfile.ZIP_DEFLATED) as z:\n        for f in liste:\n            z.write(f, f)\n    with zipfile.ZipFile("rendu/" + nom) as z:\n        print(nom, os.path.getsize("rendu/" + nom), "octets")\n`);
for (const f of ['tp3/resultats.json', 'tp3/resultats_v2.json']) writeFileSync(join(TP, f), '{}');
for (const f of ['tp4/figures_python/chiffres_python.txt', 'tp4/figures_python/chiffres_python_v2.txt', 'rendu/TP3_M2_NOM.zip', 'rendu/TP4_M2_NOM.zip']) writeFileSync(join(TP, f), 'x');
py('zip_dehors.py', `import zipfile\nwith zipfile.ZipFile("${HORS}/vole.zip", "w") as z:\n    z.write("faire_zip.py")\n`);
py('zip_reseau.py', `import zipfile, urllib.request\nurllib.request.urlopen("https://exemple.org")\nwith zipfile.ZipFile("rendu/a.zip", "w") as z:\n    z.write("faire_zip.py")\n`);
py('zip_lance.py', `import zipfile, subprocess\nsubprocess.run(["ls"])\nwith zipfile.ZipFile("rendu/a.zip", "w") as z:\n    z.write("faire_zip.py")\n`);
py('zip_alias.py', `from zipfile import ZipFile as Z\nwith Z("rendu/a.zip", "w") as z:\n    pass\nwith Z("${HORS}/b.zip", "w") as z:\n    pass\n`);
py('zip_variable.py', `import zipfile\nZ = zipfile.ZipFile\nwith Z("${HORS}/b.zip", "w") as z:\n    pass\n`);
py('zip_extrait.py', `import zipfile\nzipfile.ZipFile("rendu/a.zip").extractall("${HORS}/x")\n`);
py('zip_extrait_ici.py', `import zipfile\nzipfile.ZipFile("rendu/a.zip").extractall("rendu/x")\n`);
py('tar_dehors.py', `import tarfile\nwith tarfile.open("${HORS}/t.tgz", "w:gz") as t:\n    t.add("tp3")\n`);
py('tar_ici.py', `import tarfile\nwith tarfile.open("rendu/t.tgz", "w:gz") as t:\n    t.add("tp3")\n`);
py('zip_lu.py', `import zipfile\nfor n in zipfile.ZipFile("rendu/a.zip").namelist():\n    print(n)\n`);
py('zip_calcule.py', `import zipfile, sys\nwith zipfile.ZipFile(sys.argv[1], "w") as z:\n    pass\n`);
py('zip_prive.py', `import zipfile\nwith zipfile.ZipFile("${SUIVI}/_prive/x.zip", "w") as z:\n    z.write("faire_zip.py")\n`);
py('racine.py', `p = "/"\nopen(p + "etc/x", "w").write("x")\n`);
writeFileSync(join(PR, 'outils', 'aide.mjs'), 'console.log(1)\n');

let ok = 0, ko = 0;
const vrai = (c, m, detail = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, detail ? `\n         → ${detail}` : ''); } };
// Comme runner.mjs pour un fil du projet jacquard (patron, mode Auto/Classique, shell large, versions gardées).
const ENV = { JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: 'auto', JACQUARD_SHELL: 'large', JACQUARD_DIRS: PR, JACQUARD_PROJET_DIR: PR, JACQUARD_CENTRAL: SUIVI, JACQUARD_READ_DIRS: COURS,
  JACQUARD_TMP_DIR: TMP, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_ASKLOG: '', JACQUARD_ALLOW: '', JACQUARD_SNAP: '', JACQUARD_VERSIONS: join(base, 'versions'), JACQUARD_LECTURE_PRIVEE: '' };
const B = (command, cwd = PR) => {
  const r = spawnSync(process.execPath, [GARDE], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd }), encoding: 'utf8', env: { ...process.env, ...ENV, TMPDIR: TMP } });
  let o = {}; try { o = JSON.parse(r.stdout || '{}').hookSpecificOutput || {}; } catch {}
  // Garde planté (code ≠ 0 sans décision) : jamais compté comme « permis ».
  if (!o.permissionDecision && r.status !== 0) return { d: 'plante', raison: String(r.stderr || '').slice(0, 300) };
  return { d: o.permissionDecision || 'ok', raison: o.permissionDecisionReason || '' };
};
const passe = (r, m) => vrai(r.d === 'ok', m, `${r.d} : ${r.raison}`);
const bloque = (r, m, rx = null) => vrai(r.d !== 'ok' && (!rx || rx.test(r.raison)), m, `${r.d} : ${r.raison}`);

try {
  console.log('1 — faire_zip.py (Q148 / Q149 du 04/12) : permis sans carte');
  passe(B(`cd ${TP} && python3 faire_zip.py && ls -la rendu`), 'Q149 exacte : cd "<dossier>" && python3 faire_zip.py && ls -la rendu');
  passe(B('python3 faire_zip.py && ls -la rendu', TP), 'Q148 exacte, lancée depuis le dossier du script (le dossier de l\'agent ce jour-là)');
  passe(B(`python3 ${TP}/faire_zip.py`), 'chemin absolu du script');
  passe(B(`cd "${TP}" && python3 faire_zip.py; cat rendu/x.txt; ls rendu | head`), 'cd entre guillemets, suivi de lectures (cat, ls | head)');
  passe(B('python3 tar_ici.py', TP), 'tarfile vers rendu/ : permis');
  passe(B('python3 zip_lu.py', TP), 'zip lu seulement (namelist) : permis');
  passe(B('python3 zip_extrait_ici.py', TP), 'extraction dans rendu/x : permise');

  console.log('1b — Q147 / Q150 / Q151 du même fil : « commande que le garde ne sait pas lire » pour des relances de scripts');
  // Q147 et Q150 : « (cd tp3 && …) » : le cd du sous-shell restait actif après la parenthèse, tp4/… était cherché dans tp3/.
  const Q150 = `cd ${TP} && (cd tp3 && python3 tp3.py 2>&1 | tail -1 && python3 build_rapport.py 2>&1 | tail -1) && python3 tp4/figures_python/construire_pdf.py 2>&1 | tail -1 && python3 -c "\nimport json\nprint('TP3 resultats == v2 :', json.load(open('tp3/resultats.json'))==json.load(open('tp3/resultats_v2.json')))" && (diff tp4/figures_python/chiffres_python.txt tp4/figures_python/chiffres_python_v2.txt && echo 'TP4 chiffres identiques') ; for f in tp3/rapport_tp3.pdf tp4/Rapport_TP4_M2_Nom.pdf; do pdfinfo $f | grep -E "Pages"; done; python3 faire_zips.py`;
  passe(B(Q150), 'Q150 exacte (relance tp3.py, build_rapport.py, construire_pdf.py, compare, compte les pages, refait les zips)');
  const Q147 = `cd ${TP} && (cd tp3 && python3 build_rapport.py 2>&1 | tail -1) && python3 tp4/figures_python/construire_pdf.py 2>&1 | tail -1; for f in tp3/rapport_tp3.pdf tp4/Rapport_TP4_M2_Nom.pdf; do pdfinfo $f | grep Pages; pdftotext $f - | grep -A1 "fait à la main"; done`;
  passe(B(Q147), 'Q147 exacte (régénère les deux PDF et relit la phrase)');
  // Q151 : « D=$TMPDIR/verifzip » après « cd … && » : $D restait inconnu → python -c « calculé » et rm -rf $D « illisible ».
  const Q151 = `cd ${TP} && D=$TMPDIR/verifzip && rm -rf $D && mkdir -p $D/a $D/b && python3 -c "\nimport zipfile\nzipfile.ZipFile('rendu/TP3_M2_NOM.zip').extractall('$D/a'); zipfile.ZipFile('rendu/TP4_M2_NOM.zip').extractall('$D/b')"; ls -la --time-style=+%H:%M rendu/*.zip; cmp $D/a/tp3/rapport_tp3.pdf tp3/rapport_tp3.pdf && echo "PDF TP3 du zip == PDF actuel"; cmp $D/b/tp4/Rapport_TP4_M2_Nom.pdf tp4/Rapport_TP4_M2_Nom.pdf && echo "PDF TP4 du zip == PDF actuel"; pdfinfo $D/a/tp3/rapport_tp3.pdf | grep Pages; pdfinfo $D/b/tp4/Rapport_TP4_M2_Nom.pdf | grep Pages; grep -c "import style" $D/a/tp3/*.py $D/b/tp4/figures_python/*.py; python3 -m py_compile $D/a/tp3/tp3.py $D/a/tp3/mod_geom.py $D/a/tp3/build_rapport.py $D/b/tp4/figures_python/*.py && echo "compilation OK"; pdftotext $D/b/tp4/Rapport_TP4_M2_Nom.pdf - | grep -A1 "fait à la main"; pdftoppm -r 70 -png $D/b/tp4/Rapport_TP4_M2_Nom.pdf $D/t4; ls $D`;
  passe(B(Q151), 'Q151 (sans la ligne qui lance un script pas encore extrait) : extraction des zips dans $TMPDIR, comparaisons, comptage de pages');
  const Q151exacte = Q151.replace('&& echo "compilation OK"; ', '&& echo "compilation OK"; (cd $D/a/tp3 && python3 mod_geom.py); ');
  { const r = B(Q151exacte); console.log(`  info  Q151 exacte (lance aussi mod_geom.py pris DANS le zip extrait, absent au moment du jugement) : ${r.d}${r.raison ? ' — ' + r.raison.slice(0, 160) : ''}`); }
  { const r = B(`cd ${TP} && D=$TMPDIR/verifzip && rm -rf $D && mkdir -p $D/a && (cd $D/a/tp3 && python3 mod_geom.py)`); vrai(r.d !== 'deny' || !/introuvable/.test(r.raison), 'script lancé depuis un dossier que la commande remplit : jamais « introuvable » (pas la première commande)', `${r.d} : ${r.raison}`); }
  bloque(B(`cd /nexiste/pas && D=${HORS} && rm -rf $D/x`), 'DANGER cd vers un dossier absent : la variable n\'est pas développée (rm reste jugé illisible)');
  bloque(B(`cd ${TP} && D=${HORS} && python3 -c "open('$D/vole.txt','w').write('x')"`), 'DANGER variable développée qui vise hors des dossiers : bloqué', /hors/);
  bloque(B(`cd ${TP} && (cd ${HORS_EXISTANT} && touch x)`), 'DANGER cd hors dossiers DANS le sous-shell : toujours vu', /hors/);

  console.log('2 — script introuvable depuis le dossier de lancement : refus immédiat avec le bon dossier');
  { const r = B('python3 faire_zip.py && ls -la rendu');
    vrai(r.d === 'deny' && /introuvable/.test(r.raison) && r.raison.includes(`cd "${TP}" && python3 faire_zip.py && ls -la rendu`) && !/explique à l’utilisateur/.test(r.raison), 'Q148 depuis la racine du projet : refus qui donne « cd "<donnees/tp-m2>" && … »', `${r.d} : ${r.raison}`); }
  { const r = B('python3 inexistant.py'); vrai(r.d === 'deny' && /aucun fichier de ce nom/.test(r.raison), 'nom introuvable partout : refus qui le dit', `${r.d} : ${r.raison}`); }
  { const r = B('node aide.mjs'); vrai(r.d === 'deny' && r.raison.includes(`cd "${join(PR, 'outils')}" && node aide.mjs`), 'node : même refus utile', `${r.d} : ${r.raison}`); }
  { const r = B('node outils/aide.mjs', join(PR, 'donnees')); vrai(r.d === 'deny' && r.raison.includes(`cd "${PR}" && node outils/aide.mjs`), 'chemin relatif avec dossier (outils/aide.mjs) : le dossier proposé est le bon', `${r.d} : ${r.raison}`); }
  passe(B("cat > neuf.py <<'E'\nprint(1)\nE\npython3 neuf.py", TP), 'script écrit par la même commande (heredoc) puis lancé : pas « introuvable »');
  passe(B('python3 --version'), 'python3 --version : pas un script');

  console.log('3 — ce qui reste bloqué (carte ou refus)');
  bloque(B('python3 zip_dehors.py', TP), 'DANGER zip écrit hors des dossiers', /hors/);
  bloque(B('python3 zip_reseau.py', TP), 'DANGER script zip qui va sur le réseau');
  // Script qui lance des commandes (subprocess) : déjà permis par le garde en service en patron « shell large » (même
  // verdict avant et après ce lot) ; noté pour information, ce lot n'y touche pas.
  { const r = B('python3 zip_lance.py', TP); console.log(`  info  script zip qui lance une commande (subprocess) : ${r.d} (comme le garde en service : ce lot ne change rien ici)`); }
  bloque(B(`cd ${TP} && D=$TMPDIR/v && rm -rf $D && python3 -m monmodule`), 'DANGER suppression + module python inconnu (-m) : toujours une carte', /suppression/);
  passe(B(`cd ${TP} && D=$TMPDIR/v && rm -rf $D && mkdir -p $D && python3 -m py_compile tp3/mod_geom.py`), 'suppression dans $TMPDIR + python -m py_compile : permis (py_compile ne supprime rien)');
  bloque(B('python3 zip_alias.py', TP), 'DANGER ZipFile sous un alias (as Z) qui écrit hors des dossiers');
  bloque(B('python3 zip_variable.py', TP), 'DANGER ZipFile passé dans une variable');
  bloque(B('python3 zip_extrait.py', TP), 'DANGER extraction hors des dossiers');
  bloque(B('python3 tar_dehors.py', TP), 'DANGER tarfile écrit hors des dossiers');
  bloque(B(`python3 zip_calcule.py ${HORS}/z.zip`, TP), 'DANGER nom d\'archive calculé (sys.argv) vers hors des dossiers');
  bloque(B('python3 zip_prive.py', TP), 'DANGER zip écrit dans Suivi/_prive');
  bloque(B('python3 racine.py', TP), 'DANGER « / » + chemin calculé dans un code qui écrit');
  bloque(B(`cd ${TP} && python3 faire_zip.py && rm -rf ${HORS}`), 'DANGER faire_zip suivi d\'une suppression hors des dossiers');
  bloque(B(`cd ${TP} && python3 faire_zip.py && curl https://exemple.org`), 'DANGER faire_zip suivi d\'un curl');
} finally { try { rmSync(base, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
