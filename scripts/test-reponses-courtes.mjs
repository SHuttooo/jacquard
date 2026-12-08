// Réponses courtes « comme Claude » (07/12, demande forte de l’utilisateur, point 15 Astrolab) et comptes rendus sans perte
// silencieuse (point 12) : 3 à 5 lignes, le résultat puis ce qu'il doit faire, le détail seulement replié ou sur demande.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composerConsigne, plafonnerRetour, FORMAT_COMPTE_RENDU, RETOUR_MAX_TOKENS } from '../server/delegation.mjs';
import { consigneAvecRole, blocRoleSysteme } from '../server/roles.mjs';
import { miseEnPage } from '../web/md-mise-en-page.js';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); } };

console.log('15. Forme des réponses (consigne commune Pilote et fils)');
const jm = readFileSync(join(ROOT, 'prompts', 'jacquard.md'), 'utf8');
vrai(/3 à 5 lignes au plus/.test(jm) && /D'abord le résultat, puis ce que l’utilisateur doit faire/.test(jm) && /<details><summary>Détails<\/summary>/.test(jm), 'prompts/jacquard.md (lu par tous les fils, Pilote compris) : 3 à 5 lignes, résultat puis action, détail replié');
vrai(/3 à 5 lignes/.test(FORMAT_COMPTE_RENDU) && /<details>/.test(FORMAT_COMPTE_RENDU) && /jamais en tête/.test(FORMAT_COMPTE_RENDU), 'forme commune des comptes rendus');
const c = composerConsigne({ but: 'Écrire l’architecture', contexte: 'aucun', fini_quand: 'fichier écrit' });
vrai(c.includes(FORMAT_COMPTE_RENDU) && /2000 tokens au plus/.test(c), 'brief d’un sous-fil (lancer_fil) : la forme commune y est', c.slice(-300));
const d = { nom: 'Planificateur', consigne: 'x', fin: 'plan écrit', compte_rendu: '- approche en 3 lignes', skills: [] };
vrai(consigneAvecRole(d, 'fais x').includes(`Forme (commune à tous les rôles) : ${FORMAT_COMPTE_RENDU}`), 'consigne de rôle d’un fil lancé : la forme commune suit le compte rendu du rôle');
// Pilote et principal : la forme vient de prompts/jacquard.md (en tête de leur prompt) ; leur bloc de rôle reste court (< 1 500 car., test-roles).
vrai(!blocRoleSysteme(d).includes(FORMAT_COMPTE_RENDU), 'bloc de rôle d’un Pilote ou d’un principal : pas de doublon (la forme est dans jacquard.md)');

console.log('Détail replié affiché par l’interface');
{
  const blocs = []; const ranger = h => { blocs.push(h); return `\u0000${blocs.length - 1}\u0000`; };
  const esc = x => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const s = miseEnPage(esc('Résultat : fait.\n\n<details><summary>Détails</summary>\n\nLong détail.\n\n</details>'), { pid: 'p', dossier: '' }, ranger);
  const rendu = s.replace(/\u0000(\d+)\u0000/g, (_, i) => blocs[i]);
  vrai(/<details>/.test(rendu) && /<summary>/.test(rendu) && /<\/summary>/.test(rendu) && /<\/details>/.test(rendu) && /Long détail/.test(rendu), 'balises details / summary rendues (repli natif)', rendu);
  blocs.length = 0;
  const s2 = miseEnPage(esc('<details open onclick="alert(1)"><summary onmouseover="x()">D</summary>y</details>'), { pid: 'p', dossier: '' }, ranger);
  const r2 = s2.replace(/\u0000(\d+)\u0000/g, (_, i) => blocs[i]);
  vrai(/<details>/.test(r2) && !/onclick|onmouseover|alert/.test(r2.replace(/&quot;|&lt;|&gt;/g, '')), 'aucun attribut gardé (ni open, ni gestionnaire)', r2);
}

console.log('12. Compte rendu relayé au Pilote : sans perte silencieuse');
{
  const max = RETOUR_MAX_TOKENS * 3.5;
  // Réponse au bon format, avec un long détail replié : les lignes visibles passent entières.
  const visible = 'Résultat : l’architecture est écrite dans `architecture/ARCHITECTURE.md`.\nÀ toi : relis la section 10 et réponds aux 4 questions.';
  const avecRepli = `${visible}\n\n<details><summary>Détails</summary>\n\n${'Paragraphe détaillé. '.repeat(900)}\n\n</details>`;
  const p1 = plafonnerRetour(avecRepli);
  vrai(p1.startsWith(visible) && !/Paragraphe détaillé/.test(p1) && /Détail replié non transmis/.test(p1) && /lire_fil/.test(p1), 'détail replié retiré en premier : les 2 lignes visibles restent entières, le retrait est dit', p1.slice(0, 300));
  // Pavé sans repli : début (résultat) et FIN gardés ; livrable cité au milieu listé ; la coupe est dite.
  const pave = 'Résultat : fait.\n' + 'Analyse. '.repeat(900) + '\nLe tableau est dans `donnees/comparatif.xlsx`.\n' + 'Suite. '.repeat(900) + '\nBilan : reste à tester X ; à toi : valider la Q12.';
  const p2 = plafonnerRetour(pave);
  vrai(p2.length <= max + 400, `taille bornée (${p2.length} ≤ ~${Math.round(max)} car.)`);
  vrai(p2.startsWith('Résultat : fait.') && p2.endsWith('Bilan : reste à tester X ; à toi : valider la Q12.'), 'début et fin complets (le bilan final n’est jamais coupé)');
  vrai(/Livrables cités dans la partie coupée : `donnees\/comparatif\.xlsx`/.test(p2), 'livrable cité dans la partie coupée : listé, pas perdu', p2.match(/\[…[\s\S]*?\]/)?.[0]);
  vrai(/milieu du compte rendu coupé \(\d+ caractères sur \d+\)/.test(p2) && /lire_fil/.test(p2), 'la coupe est dite, chiffrée, avec lire_fil');
  vrai(plafonnerRetour('court') === 'court', 'compte rendu court : inchangé');
}
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
