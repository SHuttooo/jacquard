// Portée d'une commande (server/portee.mjs) : guillemets jamais lus comme des opérateurs, seules les cibles réelles
// comptent (redirection, rm, mv, cp…), jamais les dossiers de cd / ls / git log. Faux positif Q24 du 26/11.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { estimerPortee, analyserCommande } from '../server/portee.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const racine = mkdtempSync(join(tmpdir(), 'jacquard-portee-'));
const projet = join(racine, 'projet'), cours = join(racine, 'Etudes', 'Cours', 'Identification-M2');
const remplir = (d, n) => { mkdirSync(d, { recursive: true }); for (let i = 0; i < n; i++) writeFileSync(join(d, `f${i}.txt`), 'x'.repeat(100)); };
remplir(join(cours, 'TP4_identification_en_ligne'), 15); remplir(join(cours, 'TP2_indentification_DUPONT_MARTIN'), 25); remplir(projet, 3);
const B = c => estimerPortee('Bash', { command: c }, projet);
try {
  // Commande exacte de Q24 (seul le dossier de cours change de place).
  const q24 = `cd ${cours} && ls -la TP4_identification_en_ligne TP2_indentification_DUPONT_MARTIN && cd TP2_indentification_DUPONT_MARTIN && git log --format='%an <%ae> | %ad | %s' --date=iso | head -40 && git status | head`;
  check('Q24 (cd, ls, git log --format avec « <%ae> », git status) : portée nulle', B(q24) === null, JSON.stringify(B(q24)));
  check('Q24 : aucune action détectée', analyserCommande(q24) === null, JSON.stringify(analyserCommande(q24)));
  check('Guillemets doubles : echo "a > b" n’écrase rien', B(`echo "a > ${join(projet, 'f0.txt')}"`) === null);
  check('Opérateurs entre guillemets : grep "rm -rf x; mv a b" ne supprime ni ne déplace rien', analyserCommande(`grep "rm -rf ${cours}; mv a b" notes.md`) === null);
  check('cd dans un dossier puis lecture : rien', B(`cd ${cours} && ls -R && cat TP4_identification_en_ligne/f0.txt | head`) === null);
  check('2>/dev/null et 2>&1 : pas des écrasements', B(`ls ${cours} 2>/dev/null && git status 2>&1 | head`) === null);
  check('>> (ajout) : pas un écrasement', B(`echo x >> ${join(projet, 'f0.txt')}`) === null);
  // Vraies actions : toujours vues, et seulement leurs cibles.
  const r1 = B(`cd ${cours} && echo x > ${join(projet, 'f1.txt')}`);
  check('Vraie redirection : écraser 1 fichier (la cible), pas le dossier du cd', r1?.action === 'écraser' && r1.fichiers === 1 && r1.reversible === false && r1.hors_projet === false, JSON.stringify(r1));
  const r1b = B(`git log --format='%an <%ae>' > "${join(projet, 'f2.txt')}"`);
  check('Redirection vers un chemin entre guillemets, après un format avec « > » entre guillemets : cible seule', r1b?.action === 'écraser' && r1b.fichiers === 1, JSON.stringify(r1b));
  const r2 = B(`cd ${projet} && ls && rm -r ${join(cours, 'TP2_indentification_DUPONT_MARTIN')}`);
  check('rm -r après cd/ls : supprimer 25 fichiers (le dossier visé seulement), hors projet, irréversible', r2?.action === 'supprimer' && r2.fichiers === 25 && r2.hors_projet && !r2.reversible, JSON.stringify(r2));
  const r3 = B(`ls ${cours} && mv ${join(cours, 'TP4_identification_en_ligne')} ${join(racine, 'archive')}`);
  check('mv : déplacer 15 fichiers, réversible', r3?.action === 'déplacer' && r3.fichiers === 15 && r3.reversible, JSON.stringify(r3));
  const r4 = B(`sed -i 's/a/b/' ${join(projet, 'f0.txt')}`);
  check('sed -i : écraser le fichier visé', r4?.action === 'écraser' && r4.fichiers === 1, JSON.stringify(r4));
  const r5 = B(`cp ${join(projet, 'f0.txt')} ${join(projet, 'f9.txt')} && rm ${join(projet, 'f1.txt')}`);
  check('Plusieurs actions : la plus grave l’emporte (supprimer)', r5?.action === 'supprimer', JSON.stringify(r5));
  const r6 = B(`rm -rf ${join(cours, 'TP4*')}`);
  check('Joker : rm TP4* compte les fichiers trouvés', r6?.action === 'supprimer' && r6.fichiers === 15, JSON.stringify(r6));
  const r7 = B(`rm "${join(projet, 'f2.txt')}"`);
  check('Chemin entre guillemets pour rm : toujours compté', r7?.action === 'supprimer' && r7.fichiers === 1, JSON.stringify(r7));
  check('Write sur un fichier existant : écraser, 1 fichier', estimerPortee('Write', { file_path: join(projet, 'f0.txt') }, projet)?.action === 'écraser');
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { try { rmSync(racine, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
