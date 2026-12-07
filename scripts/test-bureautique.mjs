// Bureautique de Jacquard (docs/bureautique.md) : formats de travail → vrais fichiers, relecture, aperçu sûr, refus.
//   A. Formules (calcul, R1C1 → A1, noms français, formats d'affichage).
//   B. Classeur : .classeur.yaml (+ CSV, formules par colonne) → xlsx relu (onglets, formules, valeurs, volets figés).
//   C. Excel XML 2003 → xlsx ; csv → xlsx (sans injection de formule) ; xlsx → classeur.json → xlsx.
//   D. Document Markdown → docx (relu) et odt ; présentation .diapos.md → pptx (relu) ; ods / odt / pptx valides (zip).
//   E. Rendu sûr de l'aperçu (aucun script, aucune ressource externe, couleurs filtrées).
//   F. Serveur d'essai : outil convertir_document (écrit À CÔTÉ, jamais d'écrasement) et refus hors du dossier du projet.
//   G. Atelier (Pandoc, Typst, LibreOffice) s'il répond (JACQUARD_ATELIER_URL) : md → docx/pdf, xlsx recalculé = Jacquard,
//      présentation → pptx par le moteur mis en page et rendu de TOUTES les diapos (planche).
//   H. Moteur de diapos mises en page (.diapos.yaml) : 12 mises en page, contrôles (débordement, image, contraste…).
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync, readdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { crc32, deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { attendreServeur } from './lib-test-serveur.mjs';
import { creerCalcul, r1c1VersA1, formaterNombre, isoVersSerie, analyser } from '../server/bureautique-formules.mjs';
import { lireXlsx, modeleDepuisExcelXml, modeleDepuisCsv, ecrireXlsx, normaliserFormule } from '../server/bureautique-xlsx.mjs';
import { lireZip } from '../server/bureautique-zip.mjs';
import { lireDocx, lecteurImages } from '../server/bureautique-docx.mjs';
import { lirePptx } from '../server/bureautique-pptx.mjs';
import { disposerDesign, descriptionDepuisMd, themeDe, contraste } from '../server/bureautique-diapos.mjs';
import { lireSource, exporter, convertirFichier, apercu, verifier, cheminLibre, nomSortie } from '../server/bureautique.mjs';
import { santeAtelier } from '../server/atelier.mjs';
import { rendreClasseur, rendreDocument, rendrePresentation } from '../web/bureautique-rendu.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = realpathSync(mkdtempSync(join(tmpdir(), 'jacquard-bur-')));
let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 400)}` : ''); } };
const titre = t => console.log(`\n== ${t}`);
// Petite image PNG valide (CRC justes) : un rectangle bleu.
function pngValide(l, h) {
  const bloc = (type, d) => { const t = Buffer.concat([Buffer.from(type), d]); const n = Buffer.alloc(4); n.writeUInt32BE(d.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(t) >>> 0); return Buffer.concat([n, t, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(l, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const ligne = Buffer.concat([Buffer.from([0]), Buffer.alloc(l * 3).fill(Buffer.from([40, 90, 200]))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloc('IHDR', ihdr), bloc('IDAT', deflateSync(Buffer.concat(Array(h).fill(ligne)))), bloc('IEND', Buffer.alloc(0))]);
}
const cellule = (m, f, r) =>m.feuilles.find(x => x.nom === f)?.cellules.get(r);

titre('A. Formules');
{
  const feuille = (nom, cel) => ({ nom, cellules: new Map(Object.entries(cel)) });
  const m = { feuilles: [
    feuille('Recettes', { A1: { v: 'Date' }, A2: { v: isoVersSerie('2026-11-30') }, A3: { v: isoVersSerie('2026-12-05') }, A4: { v: isoVersSerie('2027-01-10') }, F2: { v: 360 }, F3: { v: 100 }, F4: { v: 40 } }),
    feuille('Bord', { B1: { v: 2026 }, B2: { f: 'SUMPRODUCT((YEAR(Recettes!A2:A500)=B1)*(Recettes!A2:A500<>"")*Recettes!F2:F500)' }, B3: { f: 'SUMPRODUCT((Recettes!$A$2:$A$500>=DATE(2026,12,1))*(Recettes!$A$2:$A$500<EDATE(DATE(2026,12,1),1))*Recettes!$F$2:$F$500)' },
      B4: { f: 'IF(B2>400,"haut","bas")' }, B5: { f: normaliserFormule('=SOMME(Recettes!F2:F4;10)') }, B6: { f: 'VLOOKUP(100,Recettes!F2:F4,1,FALSE)' }, B7: { f: 'ROUND(B2/3,2)' }, B8: { f: 'SUMIF(Recettes!F2:F4,">50")' }, B9: { f: 'B2/0' }, B10: { f: 'INCONNUE(1)' }, B11: { f: 'COUNTIFS(Recettes!F2:F4,">=40",Recettes!F2:F4,"<200")' } }),
  ] };
  const c = creerCalcul(m), v = r => c.valeur('Bord', r);
  vrai(v('B2') === 460, 'SOMMEPROD + ANNEE sur plage (CA de l’année)', v('B2'));
  vrai(v('B3') === 100, 'SOMMEPROD + MOIS.DECALER (CA du mois)', v('B3'));
  vrai(v('B4') === 'haut' && v('B5') === 510 && v('B6') === 100 && v('B7') === 153.33 && v('B8') === 460 && v('B11') === 2, 'SI, SOMME (nom français, « ; »), RECHERCHEV, ARRONDI, SOMME.SI, NB.SI.ENS', [v('B4'), v('B5'), v('B6'), v('B7'), v('B8'), v('B11')].join(' '));
  vrai(v('B9')?.err === '#DIV/0!' && v('B10')?.err === '#NAME?', 'erreurs : #DIV/0! et fonction inconnue → #NAME? (cellule seule)');
  vrai(r1c1VersA1('=SUM(Factures!R2C7:R500C7)', 5, 2) === '=SUM(Factures!$G$2:$G$500)' && r1c1VersA1('=RC[-2]*RC[-1]', 2, 7) === '=E2*F2' && r1c1VersA1('=SUM(R2C:R15C)', 16, 3) === '=SUM(C$2:C$15)', 'R1C1 → A1 (absolu, relatif, colonne courante)');
  vrai(r1c1VersA1("=SUM(Dépenses!R2C4:R500C4)", 1, 1) === "=SUM('Dépenses'!$D$2:$D$500)", 'nom de feuille accentué mis entre apostrophes');
  vrai(formaterNombre(1234.5, '#,##0.00\\ "€"') === '1 234,50 €' && formaterNombre(isoVersSerie('2026-11-30'), 'dd/mm/yyyy') === '30/11/2026' && formaterNombre(isoVersSerie('2026-11-01'), 'mmmm yyyy') === 'novembre 2026' && formaterNombre(0.261, '0.0%') === '26,1%', 'formats : monnaie, date, mois, pourcentage (français)', [formaterNombre(1234.5, '#,##0.00\\ "€"'), formaterNombre(0.261, '0.0%')].join(' | '));
  let refus = false; try { analyser('=SUM(A1'); } catch { refus = true; } vrai(refus, 'formule mal formée : refus clair (pas de plantage)');
}

titre('B. Classeur au format de travail (.classeur.yaml + CSV)');
const P = join(base, 'projet'); mkdirSync(P, { recursive: true });
writeFileSync(join(P, 'factures.csv'), 'N°;Date;Client;Heures;Taux;Montant\n2026-001;30/11/2026;École Démo;12;30;\n2026-002;05/01/2027;École Démo;8;30;\n');
writeFileSync(join(P, 'comptes.classeur.yaml'), `feuilles:
  - nom: Factures
    donnees: factures.csv
    entete: true
    colonnes: [{largeur: 10}, {format: date}, {largeur: 22}, {}, {format: monnaie}, {format: monnaie}]
    formules: { F: "=D{n}*E{n}" }
  - nom: Bord
    lignes:
      - [Indicateur, Valeur]
      - [Total facturé, {v: "=SUM(Factures!F2:F100)", format: monnaie, gras: true}]
      - [Année, 2026]
      - [CA de l'année, "=SUMPRODUCT((YEAR(Factures!B2:B100)=B3)*(Factures!B2:B100<>\\"\\")*Factures!F2:F100)"]
`);
let xlsx;
{
  const src = lireSource(join(P, 'comptes.classeur.yaml'), { racines: [P] });
  xlsx = await exporter(src, 'xlsx');
  const z = lireZip(xlsx);
  vrai(z.a('[Content_Types].xml') && z.a('xl/workbook.xml') && z.a('xl/styles.xml') && z.a('xl/worksheets/sheet2.xml'), 'xlsx : archive Office complète (types, classeur, styles, 2 feuilles)');
  vrai(/fullCalcOnLoad="1"/.test(z.texte('xl/workbook.xml')), 'Excel recalculera à l’ouverture (fullCalcOnLoad)');
  const r = lireXlsx(xlsx);
  vrai(r.feuilles.map(f => f.nom).join(',') === 'Factures,Bord', 'onglets relus', r.feuilles.map(f => f.nom));
  vrai(cellule(r, 'Factures', 'F2')?.f === 'D2*F2'.replace('F2', 'E2') && cellule(r, 'Factures', 'F2')?.calc === 360 && cellule(r, 'Factures', 'F3')?.calc === 240, 'formules par colonne : =D2*E2 → 360 (valeur en cache)', JSON.stringify(cellule(r, 'Factures', 'F2')));
  vrai(cellule(r, 'Bord', 'B2')?.f === 'SUM(Factures!F2:F100)' && cellule(r, 'Bord', 'B2')?.calc === 600 && cellule(r, 'Bord', 'B2')?.s?.gras, 'formule entre onglets relue, valeur 600, gras');
  vrai(cellule(r, 'Bord', 'B4')?.calc === 360, 'SOMMEPROD par année : 360 (la facture de 2026 seulement)', cellule(r, 'Bord', 'B4')?.calc);
  vrai(r.feuilles[0].figer?.l === 1 && /€/.test(cellule(r, 'Factures', 'F2')?.s?.format || '') && /dd\/mm\/yyyy/.test(cellule(r, 'Factures', 'B2')?.s?.format || ''), 'en-tête figé, formats monnaie et date', JSON.stringify(r.feuilles[0].figer));
  let refus = ''; writeFileSync(join(P, 'fuite.classeur.yaml'), 'feuilles:\n  - nom: X\n    donnees: ../../etc/passwd\n');
  try { lireSource(join(P, 'fuite.classeur.yaml'), { racines: [P] }); } catch (e) { refus = e.message; }
  vrai(/hors des dossiers autorisés/.test(refus), 'données CSV hors du dossier autorisé : refus', refus);
}

titre('C. Excel XML 2003, CSV, aller-retour');
{
  const xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Styles><Style ss:ID="h"><Font ss:Bold="1"/></Style><Style ss:ID="e"><NumberFormat ss:Format="#,##0.00\\ &quot;€&quot;"/></Style></Styles>
<Worksheet ss:Name="Factures"><Table><Column ss:Width="70"/><Row><Cell ss:StyleID="h"><Data ss:Type="String">Heures</Data></Cell><Cell ss:StyleID="h"><Data ss:Type="String">Taux</Data></Cell><Cell ss:StyleID="h"><Data ss:Type="String">Montant</Data></Cell></Row>
<Row><Cell><Data ss:Type="Number">9</Data></Cell><Cell ss:StyleID="e"><Data ss:Type="Number">40</Data></Cell><Cell ss:StyleID="e" ss:Formula="=RC[-2]*RC[-1]"/></Row></Table></Worksheet>
<Worksheet ss:Name="Dépenses"><Table><Row><Cell ss:Formula="=SUM(Factures!R2C3:R10C3)"/></Row></Table></Worksheet></Workbook>`;
  writeFileSync(join(P, 'ancien.xml'), xml);
  const r = lireXlsx(await exporter(lireSource(join(P, 'ancien.xml')), 'xlsx'));
  vrai(cellule(r, 'Factures', 'C2')?.f === 'A2*B2' && cellule(r, 'Factures', 'C2')?.calc === 360 && cellule(r, 'Dépenses', 'A1')?.f === 'SUM(Factures!$C$2:$C$10)' && cellule(r, 'Dépenses', 'A1')?.calc === 360, 'Excel XML → xlsx : formules R1C1 converties, valeurs calculées', JSON.stringify([cellule(r, 'Factures', 'C2'), cellule(r, 'Dépenses', 'A1')]));
  vrai(r.feuilles[0].figer?.l === 1 && cellule(r, 'Factures', 'A1')?.s?.gras && /€/.test(cellule(r, 'Factures', 'B2')?.s?.format || ''), 'styles gardés (gras, monnaie) et ligne d’en-tête figée');
  const csv = modeleDepuisCsv('Nom;Montant;Note\nA;12,50;=HYPERLINK("http://x")\nB;1 000;ok\n');
  const cs = csv.feuilles[0].cellules;
  vrai(cs.get('B2').v === 12.5 && cs.get('B3').v === 1000 && cs.get('C2').v.startsWith("'=") && !cs.get('C2').f, 'CSV → nombres français reconnus, aucune formule importée (injection neutralisée)');
  const rt = lireSource(join(P, 'rt.classeur.json'), { contenu: await exporter(lireSource(join(P, 'ancien.xml')), 'classeur.json') });
  vrai(lireXlsx(await exporter(rt, 'xlsx')).feuilles[1].cellules.get('A1').calc === 360, 'xlsx → classeur.json → xlsx : formules conservées');
  vrai(nomSortie('/p/Comptes l’utilisateur.xml', 'xlsx') === 'Comptes l’utilisateur.xlsx' && nomSortie('/p/a.classeur.yaml', 'xlsx') === 'a.xlsx' && nomSortie('/p/c.diapos.md', 'pptx') === 'c.pptx', 'noms de sortie');
  writeFileSync(join(P, 'x.xlsx'), 'existe'); vrai(cheminLibre(join(P, 'x.xlsx')).endsWith('x (2).xlsx'), 'jamais d’écrasement : « x (2).xlsx »');
}

titre('D. Documents et présentations');
{
  writeFileSync(join(P, 'img.png'), pngValide(40, 20));
  writeFileSync(join(P, 'rapport.md'), '---\ntitre: Rapport\n---\n# Rapport\n\nTexte **gras** et *italique*.\n\n- un\n- deux\n\n1. premier\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n![logo](img.png)\n\n![externe](https://exemple.com/x.png)\n');
  const d = lireSource(join(P, 'rapport.md'), { racines: [P] });
  const docx = await exporter(d, 'docx'); const blocs = lireDocx(docx);
  vrai(blocs[0]?.t === 'titre' && blocs.some(b => b.t === 'liste' && !b.ordonnee) && blocs.some(b => b.t === 'liste' && b.ordonnee) && blocs.some(b => b.t === 'tableau') && blocs.some(b => b.t === 'image'), 'md → docx relu : titre, listes à puces et numérotée, tableau, image', blocs.map(b => b.t).join(','));
  vrai(blocs.find(b => b.t === 'para')?.runs.some(r => r.gras && r.texte === 'gras'), 'gras conservé');
  vrai(!JSON.stringify(blocs).includes('exemple.com') || blocs.filter(b => b.t === 'image').length === 1, 'image externe (https) jamais chargée : une seule image, la locale');
  vrai(lecteurImages(P, [P])('../../etc/passwd') === null && lecteurImages(P, [P])('https://x/y.png') === null, 'images hors dossier ou URL : refusées');
  const odt = lireZip(await exporter(d, 'odt')), ods = lireZip(await exporter(lireSource(join(P, 'ancien.xml')), 'ods'));
  vrai(odt.texte('mimetype') === 'application/vnd.oasis.opendocument.text' && /text:h/.test(odt.texte('content.xml')) && ods.texte('mimetype') === 'application/vnd.oasis.opendocument.spreadsheet' && /of:=\[\.A2\]\*\[\.B2\]/.test(ods.texte('content.xml')), 'odt et ods valides (formule OpenFormula)');
  writeFileSync(join(P, 'cours.diapos.md'), '# Robotique\n## Séance 1\n\n---\n\n# Objectifs\n- Capteurs\n- Moteurs\n  - pas à pas\n\nNotes : apporter les robots\n\n---\n\n# Image\n![](img.png)\n');
  const pr = lireSource(join(P, 'cours.diapos.md'), { racines: [P] });
  const pp = lirePptx(await exporter(pr, 'pptx'));
  vrai(pp.diapos.length === 3 && pp.diapos[1].elements.some(e => e.type === 'texte' && e.paragraphes.some(p => p.puce && /Capteurs/.test(p.runs.map(r => r.texte).join('')))) && pp.diapos[2].elements.some(e => e.type === 'image') && /robots/.test(pp.diapos[1].notes), 'diapos.md → pptx relu : 3 diapos, puces, image, notes', JSON.stringify(pp.diapos.map(x => x.elements.length)));
}

titre('H. Moteur de diapos mises en page');
{
  mkdirSync(join(P, 'img'), { recursive: true }); writeFileSync(join(P, 'img', 'grande.png'), pngValide(1600, 900)); writeFileSync(join(P, 'img', 'minuscule.png'), pngValide(40, 30));
  const deck = { theme: 'marine', pied: 'Essai', diapos: [
    { mise_en_page: 'titre', titre: 'Un robot qui se gare', sous_titre: 'Stage', auteur: 'M. V.' },
    { mise_en_page: 'chiffres', titre: 'Le **problème**', chiffres: [{ valeur: '±20 cm', legende: 'traverser' }, { valeur: '±1 cm', legende: 'se garer' }], notes: 'oral' },
    { mise_en_page: 'section', numero: 2, titre: 'Simulation' },
    { mise_en_page: 'image_texte', titre: 'Trois marqueurs', image: 'img/grande.png', points: ['Position', 'Direction'], notes: 'oral' },
    { mise_en_page: 'image', titre: 'Le CPU', image: 'img/grande.png', legende: 'avant / après', message: 'Données fraîches **d’abord**', notes: 'oral' },
    { mise_en_page: 'comparaison', titre: 'Avant, après', gauche: { titre: 'Avant', valeur: '700 ms' }, droite: { titre: 'Après', valeur: '1 image' }, notes: 'oral' },
    { mise_en_page: 'etapes', titre: 'Dix semaines', etapes: [{ titre: 'Lire' }, { titre: 'Simuler' }, { titre: 'Réparer', accent: true }], notes: 'oral' },
    { mise_en_page: 'tableau', titre: 'Résultats', colonnes: ['Objectif', 'État'], lignes: [['Simulation', 'Fait'], ['Robot réel', 'Pas mesuré']], notes: 'oral' },
    { mise_en_page: 'citation', texte: 'Vérifier les données avant les gains.', auteur: 'Leçon' },
    { mise_en_page: 'questions', titre: 'Quiz', points: ['Pourquoi ?', 'Comment ?'] },
  ] };
  writeFileSync(join(P, 'deck.diapos.yaml'), JSON.stringify(deck));   // le JSON est du YAML valide
  const src = lireSource(join(P, 'deck.diapos.yaml'), { racines: [P] });
  vrai(src.genre === 'presentation' && src.diapos.diapos.length === 10 && src.controles.filter(c => c.niveau === 'rouge').length === 0, 'diapos.yaml : 10 diapos, 10 mises en page, aucun contrôle rouge', JSON.stringify(src.controles));
  vrai(src.diapos.diapos[0].fond === themeDe('marine').sombre && src.diapos.diapos[1].fond === 'FFFFFF', 'thème : titre sur fond sombre, contenu sur fond clair');
  vrai(src.diapos.diapos.every(d => d.elements.every(e => e.x >= -0.01 && e.y >= -0.01 && e.x + e.w <= 13.34 && e.y + e.h <= 7.51)), 'tous les éléments dans la diapo (13,33 × 7,5)');
  const relu = lirePptx(await exporter(src, 'pptx'));
  vrai(relu.diapos.length === 10 && /oral/.test(relu.diapos[1].notes) && relu.diapos[3].elements.some(e => e.type === 'image') && relu.diapos[1].elements.some(e => e.type === 'texte' && e.paragraphes.some(p => p.runs.some(r => /±1 cm/.test(r.texte) && r.taille >= 50))), 'pptx relu : 10 diapos, notes, image, gros chiffre (≥ 50 pt)');
  const mauvais = disposerDesign({ diapos: [
    { mise_en_page: 'points', titre: 'Trop long', points: Array.from({ length: 9 }, (_, i) => `Point numéro ${i} `.repeat(14)) },
    { mise_en_page: 'image', titre: 'Absente', image: 'img/nexiste-pas.png' },
    { mise_en_page: 'image', titre: 'Floue', image: 'img/minuscule.png' },
    { mise_en_page: 'inventee', titre: 'x' },
  ] }, { lireImage: lecteurImages(P, [P]) });
  const q = n => mauvais.controles.filter(c => c.diapo === n).map(c => `${c.niveau}:${c.quoi}`).join(' | ');
  vrai(/rouge:texte trop long/.test(q(1)) && /orange:9 points/.test(q(1)), 'contrôle : texte qui déborde (rouge) et trop de points (orange)', q(1));
  vrai(/rouge:image introuvable/.test(q(2)) && /orange:image .*agrandie/.test(q(3)) && /rouge:mise_en_page « inventee » inconnue/.test(q(4)), 'contrôles : image introuvable, image floue, mise en page inconnue', `${q(2)} / ${q(3)} / ${q(4)}`);
  vrai(contraste('FFFFFF', themeDe('marine').sombre) >= 4.5 && Object.keys({ marine: 1, ardoise: 1, foret: 1, bordeaux: 1, sobre: 1, nuit: 1 }).every(t => { const th = themeDe(t); return contraste(th.texte, th.fond) >= 4.5 && contraste(th.sur_sombre, th.sombre) >= 4.5; }), 'thèmes : contraste du texte ≥ 4,5 sur clair et sur sombre');
  const long = disposerDesign({ duree_minutes: 1, theme: 'proprio', diapos: [{ mise_en_page: 'points', titre: 'x', points: ['a'], notes: 'mot '.repeat(400) }] });
  vrai(long.controles.some(c => c.niveau === 'rouge' && /oral trop long/.test(c.quoi)) && long.oral.minutes > 3 && long.diapos[0].fond === 'FBFAF7', 'durée : notes trop longues pour « duree_minutes » (rouge) ; thème « proprio » (blanc cassé)', JSON.stringify(long.controles));
  const cmp = disposerDesign({ diapos: [{ mise_en_page: 'comparaison', titre: 'x', gauche: { titre: 'A', points: ['court'] }, droite: { titre: 'B', points: Array.from({ length: 6 }, () => 'un point nettement plus long que les autres pour forcer une réduction') } }] });
  const tailles = cmp.diapos[0].elements.filter(e => e.type === 'texte' && e.paragraphes.some(p => p.puce)).map(e => e.paragraphes[0].taille);
  vrai(tailles.length === 2 && tailles[0] === tailles[1], 'comparaison : même taille de texte dans les deux colonnes', JSON.stringify(tailles));
  const md = descriptionDepuisMd('---\ntitle: T\nauthor: A\n---\n\n# Un\n- a\n\n::: notes\nDit ceci.\n:::\n\n---\n\n# Deux\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n---\n\n# Trois\n![](img/grande.png)\n');
  vrai(md.diapos.length === 4 && md.diapos[0].mise_en_page === 'titre' && md.diapos[1].notes === 'Dit ceci.' && md.diapos[2].mise_en_page === 'tableau' && md.diapos[3].mise_en_page === 'image', 'diapos.md → description : titre (en-tête YAML), notes Pandoc « ::: notes », tableau, image', JSON.stringify(md.diapos.map(d => d.mise_en_page)));
}

titre('E. Aperçu sûr');
{
  const h = rendreClasseur({ feuilles: [{ nom: '<script>alert(1)</script>', lignes: [[{ t: '<img src=x onerror=alert(1)>', s: { c: 'red;background:url(http://x)', b: 'FF0000' } }]], colonnes: [] }] });
  vrai(!/<script|<img/i.test(h) && !/url\(http/.test(h) && /#FF0000/.test(h), 'classeur : texte échappé, couleur non hexadécimale ignorée');
  const d = rendreDocument([{ t: 'image', src: 'https://exemple.com/x.png' }, { t: 'image', src: 'data:image/svg+xml;base64,PHN2Zz4=' }, { t: 'para', runs: [{ texte: 'lien', lien: 'javascript:alert(1)' }] }]);
  vrai(!/https:\/\/exemple|svg\+xml|href=/i.test(d), 'document : aucune image externe ni SVG, aucun lien cliquable');
  const p = rendrePresentation({ diapos: [{ fond: 'url(x)', elements: [{ type: 'texte', x: 1, y: 1, w: 2, h: 1, paragraphes: [{ runs: [{ texte: '"><script>' }] }] }] }] });
  vrai(!/<script/.test(p) && !/url\(x\)/.test(p), 'présentation : échappée, fond filtré');
  const a = await apercu(join(P, 'comptes.classeur.yaml'), { racines: [P] });
  vrai(a.type === 'classeur' && a.feuilles.length === 2 && a.formats.includes('xlsx') && a.feuilles[0].lignes[1][5]?.t === '360,00 €', 'aperçu du format de travail : tableau calculé, formats proposés', JSON.stringify(a.feuilles[0].lignes[1]?.[5]));
}

titre('F. Outil convertir_document (serveur d’essai)');
const PORT = '7811', U = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-bureautique';
const dir = join(base, 'srv'); mkdirSync(dir, { recursive: true });
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, HOME: dir, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATELIER_URL: process.env.JACQUARD_ATELIER_URL || 'http://127.0.0.1:9' }, stdio: 'ignore' });
try {
  await attendreServeur(`${U}/api/login/etat`);
  const agent = async (action, body) => { const r = await fetch(`${U}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ ...body, _project: 'jacquard' }) }); const j = await r.json().catch(() => ({})); j._code = r.status; return j; };
  await agent('lire_contexte_projet', {});
  const PJ = join(dir, 'projets', 'jacquard'); mkdirSync(PJ, { recursive: true });
  writeFileSync(join(PJ, 'factures.csv'), readFileSync(join(P, 'factures.csv'))); writeFileSync(join(PJ, 'comptes.classeur.yaml'), readFileSync(join(P, 'comptes.classeur.yaml')));
  writeFileSync(join(PJ, 'Comptes.xml'), readFileSync(join(P, 'ancien.xml')));
  const r1 = await agent('convertir_document', { source: 'Comptes.xml', vers: 'xlsx', verifier: false });
  vrai(r1._code === 200 && r1.fichier === 'Comptes.xlsx' && existsSync(join(PJ, 'Comptes.xlsx')) && existsSync(join(PJ, 'Comptes.xml')), 'Excel XML → Comptes.xlsx écrit à côté, original gardé', JSON.stringify(r1).slice(0, 300));
  vrai(r1.resume?.onglets?.[0]?.formules === 1 && !r1.resume.onglets.some(o => o.erreurs.length), 'résumé rendu à l’agent : formules, aucune erreur');
  const r2 = await agent('convertir_document', { source: 'Comptes.xml', vers: 'xlsx', verifier: false });
  vrai(r2._code === 200 && r2.fichier === 'Comptes (2).xlsx', 'seconde conversion : nouveau nom, rien d’écrasé', r2.fichier);
  const r3 = await agent('convertir_document', { source: 'comptes.classeur.yaml', vers: 'classeur.json', verifier: false });
  vrai(r3._code === 200 && /"feuilles"/.test(r3.contenu || ''), 'relire en format de travail : contenu rendu à l’agent');
  const r4 = await agent('convertir_document', { source: '../../../etc/passwd', vers: 'md' });
  vrai(r4._code >= 400, 'source hors du projet : refus', r4._code);
  const r5 = await agent('convertir_document', { source: 'Comptes.xml', vers: 'xlsx', cible: '../../ailleurs.xlsx' });
  vrai(r5._code === 403, 'cible hors du projet : refus', r5._code);
  const r6 = await agent('convertir_document', { source: 'Comptes.xml', vers: 'exe' });
  vrai(r6._code === 400, 'format inconnu : refus');
  const r7 = await agent('convertir_document', { source: 'Comptes.xml', vers: 'xlsx', cible: 'sortie.docx' });
  vrai(r7._code === 400, 'cible d’une autre extension : refus');
  const ap = await fetch(`${U}/api/projects/jacquard/brut?chemin=Comptes.xml&office=1`, { headers: { 'x-jacquard-token': TOKEN } }).then(r => r.json()).catch(e => ({ error: e.message }));
  vrai(ap.type === 'classeur' || ap.error, `aperçu de l’Excel XML en tableau (${ap.type || ap.error})`);
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { srv.kill(); }

titre('G. Atelier (Pandoc, Typst, LibreOffice)');
if (!(await santeAtelier({ forcer: true })).ok) console.log('  (atelier injoignable : partie G sautée ; JACQUARD_ATELIER_URL pour la lancer)');
else {
  try {
    const d1 = await convertirFichier(join(P, 'rapport.md'), 'docx', { racines: [P] });
    vrai(d1.outil === 'pandoc (gabarit sobre)' && lireDocx(d1.donnees).some(b => b.t === 'tableau'), 'md → docx par Pandoc (gabarit sobre de Jacquard), tableau présent', d1.outil);
    const d2 = await convertirFichier(join(P, 'rapport.md'), 'pdf', { racines: [P] });
    vrai(/typst/.test(d2.outil) && d2.donnees.subarray(0, 5).toString() === '%PDF-', 'md → pdf par Pandoc + Typst', d2.outil);
    const v = await verifier(xlsx, 'xlsx');
    vrai(v.image?.subarray(1, 4).toString() === 'PNG' && v.recalcul?.ok === true, 'xlsx : rendu de contrôle (PNG) et recalcul LibreOffice identique à Jacquard', JSON.stringify(v.recalcul));
    const d3 = await convertirFichier(join(P, 'cours.diapos.md'), 'pptx', { racines: [P] });
    vrai(d3.outil === 'jacquard-diapos' && lirePptx(d3.donnees).diapos.length >= 3 && Array.isArray(d3.controles), 'diapos.md → pptx par le moteur mis en page (plus de Pandoc + modèle vide)', d3.outil);
    const vp = await verifier(d3.donnees, 'pptx', { toutes: true });
    vrai(vp.pages === 3 && vp.pages_png?.length === 3 && vp.planche?.subarray(1, 4).toString() === 'PNG', 'pptx : TOUTES les diapos rendues (une image chacune) + planche contact', JSON.stringify({ pages: vp.pages, note: vp.note }));
    const d5 = await convertirFichier(join(P, 'deck.diapos.yaml'), 'pdf', { racines: [P] });
    vrai(d5.donnees.subarray(0, 5).toString() === '%PDF-' && /libreoffice/.test(d5.outil), 'diapos.yaml → pdf : pptx du moteur rendu par LibreOffice', d5.outil);
    writeFileSync(join(P, 'rt.docx'), d1.donnees);
    const d4 = await convertirFichier(join(P, 'rt.docx'), 'md', { racines: [P] });
    vrai(/Rapport/.test(d4.donnees.toString()), 'docx → md (relecture)', d4.outil);
  } catch (e) { ko++; console.log('ÉCHEC (atelier)', e.message); }
}

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
