// Pages interactives (01/12/2026) : genre « page », captures ordinateur / téléphone en clair / sombre, contrôles.
//   A. Reconnaissance du format (.page.html, .html) et formats de sortie.
//   B. Captures et contrôles (Chromium sans réseau) : page saine, erreur JS, débordement, ressource extérieure, page vide.
//   C. Conversion complète : html → png (planche + captures) et html → pdf.
import { mkdtempSync, writeFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { genreDe, FORMATS, convertirFichier } from '../server/bureautique.mjs';
import { capturerPage, pdfDepuisPage } from '../server/pages-html.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 400)}` : ''); } };
const titre = t => console.log(`\n== ${t}`);
const base = realpathSync(mkdtempSync(join(tmpdir(), 'jacquard-pages-')));
const page = (corps, style = '') => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Essai</title><style>:root{--fond:#f6f7f9;--texte:#1d2129}@media (prefers-color-scheme:dark){:root{--fond:#12151b;--texte:#e8ebf0}}body{background:var(--fond);color:var(--texte);margin:0;padding:16px;font:16px system-ui}${style}</style></head><body>${corps}</body></html>`;
const rouges = c => c.controles.filter(x => x.niveau === 'rouge').map(x => x.quoi);

titre('A. Format');
vrai(genreDe('tableau.page.html') === 'page' && genreDe('x.HTM') === 'page', '.page.html et .html sont des pages');
vrai(FORMATS.page.includes('png') && FORMATS.page.includes('pdf'), 'une page se convertit en png (contrôle) ou pdf');

let chromiumOk = true;
try { await import('playwright-core'); } catch { chromiumOk = false; }
if (!chromiumOk) console.log('\n  (playwright-core absent : parties B et C sautées)');
else {
  titre('B. Captures et contrôles');
  const saine = await capturerPage(page('<h1>Simulateur</h1><input type="range" id="r"><svg width="200" height="80"><rect width="120" height="40" fill="#1f4e79"/></svg><script>document.getElementById("r").value=30</script>'));
  vrai(saine.captures.length === 4 && saine.captures.every(c => c.png?.length > 500), '4 captures : ordinateur et téléphone, clair et sombre');
  vrai(saine.captures.some(c => c.largeur === 390 && c.theme === 'dark'), 'téléphone en thème sombre compris');
  vrai(rouges(saine).length === 0, 'page saine : aucun contrôle rouge', rouges(saine));
  const err = await capturerPage(page('<p>x</p><script>inconnue()</script>'));
  vrai(rouges(err).some(q => /erreur JavaScript.*inconnue/.test(q)), 'erreur JavaScript repérée', rouges(err));
  const large = await capturerPage(page('<div style="width:900px;height:20px;background:red">large</div>'));
  vrai(rouges(large).some(q => /téléphone.*déborde en largeur/.test(q)) && !rouges(large).some(q => /ordinateur.*déborde/.test(q)), 'débordement sur téléphone seulement', rouges(large));
  const ext = await capturerPage(page('<p>x</p><script src="https://cdn.example.com/lib.js"></script><img src="https://exemple.fr/a.png">'));
  vrai(rouges(ext).some(q => /ressource externe.*cdn\.example\.com/.test(q)), 'ressource extérieure bloquée et signalée', rouges(ext));
  const vide = await capturerPage(page('<div style="opacity:0">caché</div>', 'div{display:none}'));
  vrai(rouges(vide).some(q => /rien n'est visible au repos/.test(q)), 'page vide au repos signalée', rouges(vide));
  const transp = await capturerPage('<!doctype html><html><body><p>Texte</p></body></html>');
  vrai(transp.controles.some(x => x.niveau === 'orange' && /transparent/.test(x.quoi)), 'fond transparent signalé (orange)');
  const pdf = await pdfDepuisPage(page('<h1>Impression</h1>'));
  vrai(pdf.subarray(0, 4).toString() === '%PDF', 'impression en PDF');

  titre('C. Conversion complète');
  writeFileSync(join(base, 'quiz.page.html'), page('<h1>Quiz</h1><button>Réponse A</button>'));
  const r = await convertirFichier(join(base, 'quiz.page.html'), 'png', { racines: [base] });
  vrai(r.genre === 'page' && r.donnees.subarray(1, 4).toString() === 'PNG' && r.captures.length === 4, 'html → png : planche et 4 captures');
  vrai(Array.isArray(r.controles_page) && rouges({ controles: r.controles_page }).length === 0, 'contrôles rendus avec la conversion');
  const p2 = await convertirFichier(join(base, 'quiz.page.html'), 'pdf', { racines: [base] });
  vrai(p2.donnees.subarray(0, 4).toString() === '%PDF', 'html → pdf');
  let msg = ''; try { await convertirFichier(join(base, 'quiz.page.html'), 'docx', { racines: [base] }); } catch (e) { msg = e.message; }
  vrai(/se convertit en : png, pdf/.test(msg), 'format refusé avec un message clair', msg);
}

titre('D. Galerie « Livrables »');
{
  const { scanner, createLivrables } = await import('../server/livrables.mjs');
  const { mkdirSync } = await import('node:fs');
  const g = join(base, 'galerie'); const P = n => join(g, n);
  for (const d of ['a/docs', 'a/.apercus', 'a/node_modules/x', 'a/web', 'b', 's']) mkdirSync(P(d), { recursive: true });
  for (const [f, t] of [['a/tableau.page.html', 'x'], ['a/web/index.html', 'x'], ['a/docs/rapport.docx', 'x'], ['a/.apercus/r.pdf', 'x'], ['a/node_modules/x/l.pdf', 'x'], ['a/notes.md', 'x'], ['b/budget.xlsx', 'x'], ['b/cours.pptx', 'x'], ['s/secret.pdf', 'x']]) writeFileSync(P(f), t);
  const a = scanner(P('a')).map(f => f.rel).sort();
  vrai(JSON.stringify(a) === JSON.stringify(['docs/rapport.docx', 'tableau.page.html']), 'seuls les livrables : .page.html (pas un index.html de code), documents ; rien de caché ni node_modules', a);
  const db = { listProjects: () => [{ id: 'a', name: 'Robotique' }, { id: 'b', name: 'Budget' }, { id: 's', name: 'Santé', sensible: 1 }, { id: 'z', name: 'Autre compte' }] };
  const L = createLivrables({ db, projectDir: id => P(id) });
  const tout = L.lister(pid => pid !== 'z');
  vrai(tout.total === 4 && !tout.fichiers.some(f => f.projet === 's' || f.projet === 'z'), 'projets sensibles et d’autres comptes jamais listés', tout.fichiers.map(f => f.rel));
  vrai(tout.compte.page === 1 && tout.compte.classeur === 1 && tout.compte.presentation === 1 && tout.compte.document === 1, 'compte par type');
  vrai(L.lister(pid => pid !== 'z', { type: 'page' }).fichiers[0]?.nom === 'tableau.page.html', 'filtre par type');
  vrai(L.lister(pid => pid !== 'z', { q: 'budget' }).total === 2 && L.lister(pid => pid !== 'z', { q: 'cours budget' }).total === 1 && L.lister(pid => pid !== 'z', { q: 'robotique rapport' }).total === 1, 'recherche dans le nom et le projet (tous les mots)');
}

titre('E. Page dans un message');
{
  const { miseEnPage } = await import('../web/md-mise-en-page.js');
  const blocs = []; const ranger = h => { blocs.push(h); return `§${blocs.length - 1}§`; };
  const ctx = { pid: 'cours', dossier: '' };
  miseEnPage('Voici : ![Quiz de révision](livrables/quiz.page.html)', ctx, ranger);
  const h = blocs[0] || '';
  vrai(/<iframe class="md-page-f" src="\/api\/projects\/cours\/brut\?chemin=livrables%2Fquiz\.page\.html&amp;rendu=1"/.test(h) && /sandbox="allow-scripts"/.test(h) && !/allow-same-origin/.test(h), 'la page s’affiche dans le message, cadre isolé sans même origine', h);
  vrai(/data-page="livrables\/quiz\.page\.html"/.test(h) && /data-preview="livrables\/quiz\.page\.html"/.test(h) && /Quiz de révision/.test(h), 'légende, « Ouvrir à côté », repère pour la recharger sur place');
  blocs.length = 0; miseEnPage('![x](../../etc/page.html) ![y](https://site.fr/p.html) ![z](.cache/p.html)', ctx, ranger);
  vrai(blocs.every(b => !/iframe/.test(b)), 'chemins refusés : remontée hors du projet, adresse web, dossier caché', blocs.join(' | '));
  blocs.length = 0; miseEnPage('![graphique](resultats/courbe.png)', ctx, ranger);
  vrai(/<img class="md-img"/.test(blocs[0] || ''), 'une image reste une image');
}

titre('F. LaTeX');
{
  const { formules, miseEnPage } = await import('../web/md-mise-en-page.js');
  const blocs = []; const ranger = h => { blocs.push(h); return `§${blocs.length - 1}§`; };
  const s = formules('Énergie : $E = mc^2$. Bloc :\n$$\\int_0^1 x\\,dx$$\nPrix : 5 $ et 10 $, ou $5. Et \\(a+b\\) puis \\[c^2\\]', ranger);
  vrai(blocs.length === 4 && blocs.includes('<span class="md-math" data-tex="E = mc^2">E = mc^2</span>') && blocs.some(b => /md-math-b" data-tex="\\int_0\^1 x\\,dx"/.test(b)) && blocs.includes('<span class="md-math" data-tex="a+b">a+b</span>') && blocs.some(b => /md-math-b" data-tex="c\^2"/.test(b)), 'formules en ligne et en bloc repérées ($…$, $$…$$, \\(…\\), \\[…\\])', blocs.join(' | '));
  vrai(/5 \$ et 10 \$, ou \$5\./.test(s), 'les prix en dollars restent du texte', s);
  blocs.length = 0; miseEnPage('![anim](anim/robot.mp4)', { pid: 'p', dossier: '' }, ranger);
  vrai(/<video class="md-video" src="\/api\/projects\/p\/brut\?chemin=anim%2Frobot\.mp4" controls loop muted/.test(blocs[0] || ''), 'une animation mp4 se lit dans le message', blocs[0]);
}
{
  const { paquetLatex } = await import('../server/gabarits-documents.mjs');
  const { lireZip } = await import('../server/bureautique-zip.mjs');
  const { mkdirSync } = await import('node:fs');
  const d = join(base, 'tex'); mkdirSync(join(d, 'img'), { recursive: true });
  writeFileSync(join(d, 'img', 'fig.png'), 'x'); writeFileSync(join(d, 'refs.bib'), 'x'); writeFileSync(join(d, 'secret.tex'), 'x'); writeFileSync(join(base, 'dehors.tex'), 'x');
  const tex = '\\documentclass{article}\n\\usepackage{amsmath}\n% \\input{secret}\n\\begin{document}\n\\includegraphics[width=3cm]{img/fig}\n\\bibliography{refs}\n\\input{../dehors}\n\\end{document}\n';
  const z = lireZip(paquetLatex(join(d, 'r.tex'), tex, [d]));
  vrai(JSON.stringify(z.noms().sort()) === JSON.stringify(['img/fig.png', 'r.tex', 'refs.bib']), 'paquet .tex : image et bibliographie trouvées sans extension ; rien en commentaire ni hors du dossier', z.noms());
  vrai(genreDe('memoire.tex') === 'latex' && FORMATS.latex.join() === 'pdf,docx,md', '.tex : pdf, docx, md');
}

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
