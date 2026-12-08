// Lot 4 : diff ligne à ligne (server/tours.mjs) et découpage d'un plan en étapes (web/tours.js). Sans serveur.
import { diffLignes, blocsDiff, remettre, lireInstantanes } from '../server/tours.mjs';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, appendFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let ok = 0, ko = 0;
const check = (nom, c, d = '') => { if (c) ok++; else ko++; console.log(`${c ? 'OK   ' : 'ÉCHEC'} ${nom}${!c && d ? ' — ' + d : ''}`); };
const appliquer = ops => ops.filter(o => o.t !== '-').map(o => o.l).join('\n');
const avant = ops => ops.filter(o => o.t !== '+').map(o => o.l).join('\n');

let ops = diffLignes('un\ndeux\ntrois\n', 'un\nDEUX\ntrois\nquatre\n');
check('Diff simple : −deux +DEUX +quatre', ops.filter(o => o.t === '-').map(o => o.l).join() === 'deux' && ops.filter(o => o.t === '+').map(o => o.l).join() === 'DEUX,quatre', JSON.stringify(ops));
check('Numéros de ligne avant / après', ops.find(o => o.l === 'DEUX').b === 2 && ops.find(o => o.l === 'deux').a === 2 && ops.find(o => o.l === 'quatre').b === 4);
check('Fichier créé : tout en ajout', diffLignes('', 'a\nb\n').every(o => o.t === '+'));
check('Fichier vidé : tout en retrait', diffLignes('a\nb', '').every(o => o.t === '-'));
check('Identiques : aucun changement', diffLignes('x\ny', 'x\ny').every(o => o.t === ' '));
// Aléatoire : le diff redonne exactement l'avant et l'après, et il est minimal par rapport à un LCS de référence.
const lcs = (a, b) => { const d = Array.from({ length: a.length + 1 }, () => new Int32Array(b.length + 1)); for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = a[i - 1] === b[j - 1] ? d[i - 1][j - 1] + 1 : Math.max(d[i - 1][j], d[i][j - 1]); return d[a.length][b.length]; };
let bons = 0, minimaux = 0;
for (let k = 0; k < 300; k++) {
  const g = () => Array.from({ length: Math.floor(Math.random() * 30) }, () => 'l' + Math.floor(Math.random() * 6));
  const a = g(), b = g();
  const o = diffLignes(a.join('\n'), b.join('\n'));
  if (avant(o) === a.join('\n') && appliquer(o) === b.join('\n')) bons++;
  if (o.filter(x => x.t === ' ').length === lcs(a, b)) minimaux++;
}
check('300 diffs aléatoires : avant et après reconstitués', bons === 300, `${bons}/300`);
check('300 diffs aléatoires : diff minimal (= plus longue sous-suite commune)', minimaux === 300, `${minimaux}/300`);
// Gros fichier, une ligne changée : rapide et un seul bloc.
const gros = Array.from({ length: 20000 }, (_, i) => `ligne ${i}`);
const gros2 = [...gros]; gros2[12345] = 'changée';
const t0 = Date.now(); ops = diffLignes(gros.join('\n'), gros2.join('\n'));
const bl = blocsDiff(ops);
check('20 000 lignes, une changée : un bloc de 8 lignes (3 + −1 +1 + 3), en moins de 200 ms', bl.length === 1 && bl[0].lignes.length === 8 && Date.now() - t0 < 200, `${bl.length} blocs, ${Date.now() - t0} ms`);
check('Bloc : numéros de début corrects', bl[0].a === 12343 && bl[0].b === 12343, JSON.stringify({ a: bl[0].a, b: bl[0].b }));
// Deux changements éloignés : deux blocs ; proches : un seul.
const c3 = [...gros.slice(0, 100)]; c3[10] = 'x'; c3[90] = 'y';
check('Changements éloignés : deux blocs', blocsDiff(diffLignes(gros.slice(0, 100).join('\n'), c3.join('\n'))).length === 2);
const c4 = [...gros.slice(0, 100)]; c4[10] = 'x'; c4[14] = 'y';
check('Changements proches : un seul bloc', blocsDiff(diffLignes(gros.slice(0, 100).join('\n'), c4.join('\n'))).length === 1);
// Trop différents : null (l'interface dit « presque entièrement réécrit »).
const r1 = Array.from({ length: 4000 }, (_, i) => 'a' + i), r2 = Array.from({ length: 4000 }, (_, i) => 'b' + i);
check('Fichiers entièrement différents (8 000 changements) : null', diffLignes(r1.join('\n'), r2.join('\n')) === null);

// Restauration de fichiers : copie remise, fichier créé mis de côté (jamais effacé).
const d = mkdtempSync(join(tmpdir(), 'tours-'));
const f1 = join(d, 'a.txt'), f2 = join(d, 'b.txt'), c1 = join(d, 'x.bak');
writeFileSync(f1, 'nouveau'); writeFileSync(c1, 'ancien'); writeFileSync(f2, 'créé');
appendFileSync(join(d, 'index.jsonl'), JSON.stringify({ id: 't1', chemin: f1, existait: true, copie: c1 }) + '\n' + JSON.stringify({ id: 't2', chemin: f2, existait: false, copie: null }) + '\nligne abîmée\n');
const l = lireInstantanes(d);
check('Index des copies lu (ligne abîmée ignorée)', l.length === 2 && l[1].rang === 1);
const faits = remettre(l);
check('Fichier modifié : remis comme avant', readFileSync(f1, 'utf8') === 'ancien');
check('Fichier créé : mis de côté (renommé), pas effacé', !existsSync(f2) && readdirSync(d).some(n => n.startsWith('b.txt.annule-')) && faits.length === 2);

// Découpage d'un plan (web/tours.js, module de navigateur sans dépendance au DOM au chargement).
// web/tours.js importe « /nettoyer-reponse.js » (chemin du navigateur, 01/12) : chargé ici avec cet import pointé sur le vrai
// fichier, comme test-panneau-flux le fait pour panneau-droit.js.
const { etapesPlan } = await (async () => {
  const src = readFileSync(new URL('../web/tours.js', import.meta.url), 'utf8')
    .replace("from '/nettoyer-reponse.js';", `from '${new URL('../web/nettoyer-reponse.js', import.meta.url).href}';`)
    .replace("from '/replis-techniques.js';", `from '${new URL('../web/replis-techniques.js', import.meta.url).href}';`); // fiche 16
  const f = join(mkdtempSync(join(tmpdir(), 'tours-web-')), 'tours.mjs'); writeFileSync(f, src);
  return import((await import('node:url')).pathToFileURL(f).href);
})();
const p = etapesPlan('Voici :\n\n1. Lire le fichier\n   détail indenté\n2. Modifier\n- puce dans l’étape 2\n3) Vérifier\n\nRisques : aucun.');
check('Plan : intro, 3 étapes, suite', p && p.intro === 'Voici :' && p.etapes.length === 3 && p.suite === 'Risques : aucun.', JSON.stringify(p));
check('Plan : lignes de détail rattachées à leur étape', /détail indenté/.test(p.etapes[0].texte) && /puce/.test(p.etapes[1].texte));
check('Une seule étape : pas un plan', etapesPlan('1. seule') === null);

console.log(`\n[tours] ${ok} / ${ok + ko} réussis`);
process.exit(ko ? 1 : 0);
