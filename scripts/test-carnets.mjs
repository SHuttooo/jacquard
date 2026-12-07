// Carnets de sources (01/12/2026, comme NotebookLM) : extraction page par page, index plein texte, passages cités,
// mise à jour incrémentale, pages d'étude (quiz, fiches, carte mentale) depuis des données JSON.
//   A. Découpe et requête (pur).
//   B. Carnet réel : PDF de 3 pages (fabriqué par Chromium), Markdown, sous-titres, page web ; recherche, pages, sources.
//   C. Incrémental : ajout, modification, retrait ; fichier illisible signalé sans tout bloquer.
//   D. Pages d'étude : .quiz.json / .fiches.json / .carte.json → .page.html vérifiée (captures, 0 contrôle rouge) ; erreurs claires.
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { decouper, requete, listerSources, createCarnets } from '../server/carnets.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 400)}` : ''); } };
const titre = t => console.log(`\n== ${t}`);
const base = realpathSync(mkdtempSync(join(tmpdir(), 'jacquard-carnets-')));

titre('A. Découpe et requête');
{
  const p = decouper('a'.repeat(400) + '\n\n' + 'b'.repeat(400) + '\n\n' + 'c'.repeat(400));
  vrai(p.length >= 2 && p.every(x => x.length <= 900), 'passages de 900 caractères au plus, coupés aux paragraphes', p.map(x => x.length));
  vrai(decouper('court').length === 1 && decouper('').length === 0, 'texte court : un passage ; vide : aucun');
  vrai(requete('Quelle est la fonction de transfert du moteur ?') === '"fonction"* OR "transfert"* OR "moteur"*', 'requête : mots utiles en préfixe, accents et mots vides retirés', requete('Quelle est la fonction de transfert du moteur ?'));
  vrai(requete('"; DROP TABLE x; --') === '"drop"* OR "table"*', 'requête sûre (aucune syntaxe FTS5 venue de la question)', requete('"; DROP TABLE x; --'));
  vrai(requete('?!') === null, 'question vide : pas de requête');
}

titre('B. Carnet réel');
const proj = join(base, 'cours'); mkdirSync(join(proj, 'sources', 'web'), { recursive: true }); mkdirSync(join(proj, 'sources', '.cache'), { recursive: true });
let pdfOk = true;
try {
  const { chromium } = await import('playwright-core');
  const nav = await chromium.launch({ args: ['--no-sandbox'] });
  const p = await nav.newPage();
  await p.setContent(`<style>.p{page-break-after:always}</style><div class="p"><h1>Chapitre 1</h1><p>Le moteur à courant continu se modélise par une fonction de transfert du premier ordre.</p></div><div class="p"><h1>Chapitre 2</h1><p>Le correcteur intégral annule l'erreur statique.</p></div><div><h1>Chapitre 3</h1><p>La marge de phase mesure la robustesse de la stabilité.</p></div>`);
  writeFileSync(join(proj, 'sources', 'cours.pdf'), await p.pdf({ format: 'A4' }));
  await nav.close();
} catch (e) { pdfOk = false; console.log('  (Chromium absent : pas de PDF de test)', e.message); }
writeFileSync(join(proj, 'sources', 'notes.md'), '# Notes\n\nLe gain statique K se lit sur la réponse indicielle.\n');
writeFileSync(join(proj, 'sources', 'cours-video.vtt'), 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nLa constante de temps vaut le temps pour atteindre 63 %.\n');
writeFileSync(join(proj, 'sources', 'web', 'article.html'), '<html><head><style>.x{}</style><script>var a=1</script></head><body><p>Un <b>diagramme de Bode</b> trace le gain et la phase.</p></body></html>');
writeFileSync(join(proj, 'sources', '.cache', 'cache.md'), 'caché');
writeFileSync(join(proj, 'sources', 'image.png'), 'x');
const L = listerSources(proj).map(f => f.chemin).sort();
vrai(L.join() === [pdfOk ? 'sources/cours.pdf' : null, 'sources/cours-video.vtt', 'sources/notes.md', 'sources/web/article.html'].filter(Boolean).sort().join(), 'sources listées (sous-dossiers compris, ni caché ni image)', L);
const C = createCarnets({ dataDir: join(base, 'data') });
const e1 = await C.indexer('cours', proj);
vrai(e1.ajoutes === L.length && !e1.erreurs.length, 'tout est indexé', JSON.stringify(e1));
if (pdfOk) {
  const r = C.chercher('cours', 'correcteur intégral erreur statique');
  vrai(r[0]?.source === 'sources/cours.pdf' && r[0]?.page === 2 && /annule l'erreur statique/.test(r[0].extrait), 'passage trouvé avec sa page (PDF page 2)', JSON.stringify(r[0]));
  vrai(C.sources('cours').find(s => s.chemin === 'sources/cours.pdf')?.pages === 3, 'PDF : 3 pages');
}
vrai(C.chercher('cours', 'constante de temps')[0]?.source === 'sources/cours-video.vtt' && !/-->/.test(C.chercher('cours', 'constante de temps')[0].extrait), 'sous-titres lus sans les horodatages');
vrai(C.chercher('cours', 'Bode')[0]?.source === 'sources/web/article.html' && !/var a/.test(C.chercher('cours', 'Bode')[0].extrait), 'page web lue sans script ni style');
vrai(C.chercher('cours', 'reponse indicielle')[0]?.source === 'sources/notes.md', 'recherche insensible aux accents');
vrai(C.chercher('cours', 'gain', { sources: ['notes.md'] }).every(p => p.source === 'sources/notes.md'), 'recherche limitée à une source');
vrai(C.chercher('cours', 'gain').every((p, i) => p.n === i + 1), 'passages numérotés [1], [2]…');

titre('C. Incrémental');
{
  const e2 = await C.indexer('cours', proj);
  vrai(e2.ajoutes === 0 && e2.retires === 0, 'rien de changé : rien de relu');
  writeFileSync(join(proj, 'sources', 'notes.md'), '# Notes\n\nLe dépassement dépend du coefficient d’amortissement.\n'); utimesSync(join(proj, 'sources', 'notes.md'), new Date(), new Date(Date.now() + 5000));
  rmSync(join(proj, 'sources', 'cours-video.vtt'));
  writeFileSync(join(proj, 'sources', 'scan.pdf'), '%PDF-1.4 pas vraiment un pdf');
  const e3 = await C.indexer('cours', proj);
  vrai(e3.retires === 1 && e3.ajoutes === 2, 'modifié relu, retiré enlevé, nouveau ajouté', JSON.stringify(e3));
  vrai(e3.erreurs.some(x => x.source === 'sources/scan.pdf'), 'PDF illisible signalé sans bloquer le reste', JSON.stringify(e3.erreurs));
  vrai(!C.chercher('cours', 'constante de temps').length && C.chercher('cours', 'amortissement')[0]?.source === 'sources/notes.md', 'l’index suit les fichiers');
  C.fermer();
}

titre('D. Pages d’étude');
{
  const { convertirFichier, genreDe, nomSortie } = await import('../server/bureautique.mjs');
  const d = join(base, 'rev'); mkdirSync(d, { recursive: true });
  vrai(genreDe('ch3.quiz.json') === 'etude' && genreDe('ch3.fiches.json') === 'etude' && genreDe('ch3.carte.json') === 'etude' && genreDe('x.json') === null, 'quiz, fiches, carte : genre « étude »');
  vrai(nomSortie('revision/ch3.quiz.json', 'page.html') === 'ch3.quiz.page.html', 'sortie : ch3.quiz.page.html', nomSortie('revision/ch3.quiz.json', 'page.html'));
  let chromium = true; try { await import('playwright-core'); } catch { chromium = false; }
  if (chromium) {
    const cas = {
      'ch3.quiz.json': { titre: 'Quiz <script>alert(1)</script>', questions: [{ q: 'Que fait un intégrateur ?', choix: ['Annule l’erreur statique', 'Rien'], bonne: 0, explication: 'Voir le cours </script><script>alert(2)</script>', source: 'sources/cours.pdf, p. 2' }] },
      'ch3.fiches.json': { titre: 'Fiches', fiches: [{ recto: 'Marge de phase', verso: 'Robustesse de la stabilité', source: 'sources/cours.pdf, p. 3' }] },
      'ch3.carte.json': { titre: 'Asservissement', enfants: [{ titre: 'Modèle', enfants: [{ titre: 'Premier ordre' }] }, { titre: 'Correcteurs' }] },
    };
    for (const [nom, donnees] of Object.entries(cas)) {
      writeFileSync(join(d, nom), JSON.stringify(donnees));
      const r = await convertirFichier(join(d, nom), 'page.html', { racines: [d] });
      const html = r.donnees.toString('utf8');
      const rouges = (r.controles_page || []).filter(c => c.niveau === 'rouge').map(c => c.quoi);
      vrai(r.genre === 'page' && r.captures?.length === 4 && r.planche && !rouges.length, `${nom} → page vérifiée (4 captures, planche, 0 rouge)`, rouges.join(' | '));
      if (nom === 'ch3.quiz.json') vrai(!/<\/script><script>alert\(2\)/.test(html) && /<title>Quiz script>alert\(1\)\/script><\/title>/.test(html), 'données injectées sans pouvoir fermer le script ni le titre', html.match(/<title>.*<\/title>/)?.[0]);
    }
    writeFileSync(join(d, 'faux.quiz.json'), JSON.stringify({ titre: 'x', questions: [{ q: 'a', choix: ['b'], bonne: 3 }] }));
    let msg = ''; try { await convertirFichier(join(d, 'faux.quiz.json'), 'page.html', { racines: [d] }); } catch (e) { msg = e.message; }
    vrai(/question 1 : .*bonne/.test(msg), 'quiz mal formé : message qui dit quoi corriger', msg);
    writeFileSync(join(d, 'vide.fiches.json'), '{"titre":"x"}');
    msg = ''; try { await convertirFichier(join(d, 'vide.fiches.json'), 'page.html', { racines: [d] }); } catch (e) { msg = e.message; }
    vrai(/liste « fiches »/.test(msg), 'fiches sans liste : message clair', msg);
  } else console.log('  (playwright-core absent : pages non rendues)');
}

titre('E. Outil chercher_archive dans les sources (serveur d’essai)');
{
  const { spawn } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const { attendreServeur } = await import('./lib-test-serveur.mjs');
  const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
  const PORT = '7823', U = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-carnets';
  const dir = join(base, 'srv'); mkdirSync(dir, { recursive: true });
  const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, HOME: dir, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATELIER_URL: 'http://127.0.0.1:9' }, stdio: 'ignore' });
  try {
    await attendreServeur(`${U}/api/login/etat`);
    const agent = async (action, body) => { const r = await fetch(`${U}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ ...body, _project: 'jacquard' }) }); const j = await r.json().catch(() => ({})); return { ...j, _code: r.status }; };
    await agent('lire_contexte_projet', {});
    const vide = await agent('chercher', { question: 'moteur', dans: 'sources' });
    vrai(vide._code === 200 && /Carnet vide/.test(vide.note || ''), 'carnet vide : la note dit où déposer les sources', JSON.stringify(vide).slice(0, 200));
    const PJ = join(dir, 'projets', 'jacquard', 'sources'); mkdirSync(PJ, { recursive: true });
    writeFileSync(join(PJ, 'cours.md'), '# Cours\n\nLe moteur pas à pas avance d’un angle fixe à chaque impulsion.\n');
    const r = await agent('chercher', { question: 'moteur pas à pas impulsion', dans: 'sources' });
    vrai(r._code === 200 && r.passages?.[0]?.source === 'sources/cours.md' && r.passages[0].n === 1 && /citer|crochets/.test(r.consigne || ''), 'passages numérotés et consigne de citation', JSON.stringify(r).slice(0, 300));
    const conv = await agent('chercher', { question: 'moteur' });
    vrai(conv._code === 200 && !conv.passages, 'sans « dans » : toujours l’archive des conversations');
  } finally { srv.kill(); }
}

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
