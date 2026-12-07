// Livrables au niveau de Claude (01/12/2026) : gabarits Word/PDF, graphiques Excel natifs, contrôles.
//   A. En-tête YAML → options (gabarits sobre, rapport, lettre ; défauts ; couleur filtrée).
//   B. Typst : chaînes échappées (aucune injection de code par un titre), fichier principal, paquet d'un .typ.
//   C. Word : styles du gabarit, en-tête et pied, page de garde, sections numérotées, sommaire, puces.
//   D. Excel : graphiques natifs (parties, types, erreurs lisibles), lignes alternées, erreurs de formules.
//   E. Atelier (s'il répond, JACQUARD_ATELIER_URL) : md → pdf / docx avec gabarit, .typ qui importe le gabarit.
import { mkdtempSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { optionsDocument, enTete, chaineTypst, principalTypst, paquetTypstFichier, appliquerGabaritWord, stylesWord, avecMetaPandoc, melanger } from '../server/gabarits-documents.mjs';
import { graphiquesDepuisDescription, erreursFormules, plage } from '../server/bureautique-graphiques.mjs';
import { modeleDepuisDescription, ecrireXlsx, lireXlsx, calculerModele } from '../server/bureautique-xlsx.mjs';
import { lireZip, ecrireZip } from '../server/bureautique-zip.mjs';
import { lireDocx } from '../server/bureautique-docx.mjs';
import { santeAtelier } from '../server/atelier.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 400)}` : ''); } };
const titre = t => console.log(`\n== ${t}`);
const base = realpathSync(mkdtempSync(join(tmpdir(), 'jacquard-livrables-')));

titre('A. En-tête YAML → options');
{
  const o = optionsDocument(enTete('---\ntitre: Rapport\ngabarit: rapport\n---\n# x'));
  vrai(o.gabarit === 'rapport' && o.garde && o.toc && o.num, 'rapport : page de garde, sommaire, numéros par défaut');
  const s = optionsDocument(enTete('---\ntitle: Note\nauthor: [A, B]\n---\n'));
  vrai(s.gabarit === 'sobre' && !s.garde && !s.toc && !s.num && s.auteur === 'A, B', 'sobre par défaut, clés anglaises de Pandoc acceptées');
  vrai(optionsDocument({ destinataire: 'X' }).gabarit === 'lettre', 'un destinataire suffit pour une lettre');
  vrai(optionsDocument({ couleur: 'red;}' }).couleur === '1F4E79' && optionsDocument({ couleur: '#2e8b57' }).couleur === '2E8B57', 'couleur : hexadécimal seulement');
  vrai(optionsDocument({ gabarit: 'rapport', sommaire: 'non', page_de_garde: false }).toc === false && !optionsDocument({ gabarit: 'rapport', page_de_garde: false, titre: 'T' }).garde, 'oui/non et booléens respectés');
  vrai(!optionsDocument({ gabarit: 'rapport' }).garde, 'pas de page de garde sans titre');
  vrai(JSON.stringify(enTete('pas d’en-tête')) === '{}' && JSON.stringify(enTete('---\n: : :\n---\n')) === '{}', 'en-tête absent ou illisible → aucun réglage');
}

titre('B. Typst');
{
  const piege = 'Titre") #panic("x\\';
  const c = chaineTypst(piege);
  vrai(c === '"Titre\\") #panic(\\"x\\\\"', 'guillemets et barres obliques échappés', c);
  vrai(chaineTypst('a\nb\u0001') === '"a\\nb"', 'fin de ligne échappée, caractère de contrôle retiré');
  const p = principalTypst(optionsDocument({ titre: piege, gabarit: 'rapport' }), '= Intro');
  vrai(p.includes('#import "jacquard-documents.typ": document, lettre') && p.includes('#show: document.with(') && p.includes('gabarit: "rapport"') && p.includes(`titre: ${c}`) && p.trimEnd().endsWith('= Intro'), 'principal : import, gabarit, titre en chaîne, corps à la fin');
  const l = principalTypst(optionsDocument({ gabarit: 'lettre', destinataire: 'Mme X\nRue Y', objet: 'Stage' }), 'Madame,');
  vrai(l.includes('#show: lettre.with(') && l.includes('destinataire: "Mme X\\nRue Y"') && l.includes('objet: "Stage"'), 'lettre : blocs passés en chaînes');
  mkdirSync(join(base, 'proj', 'img'), { recursive: true });
  writeFileSync(join(base, 'proj', 'img', 'a.png'), 'png'); writeFileSync(join(base, 'secret.txt'), 'non');
  const z = lireZip(paquetTypstFichier(join(base, 'proj', 'cv.typ'), '#image("img/a.png")\n#read("../secret.txt")\n#image("/etc/passwd")\n#image("https://x/y.png")', [join(base, 'proj')]));
  vrai(z.a('cv.typ') && z.a('jacquard-documents.typ') && z.a('img/a.png') && z.noms().length === 3, 'paquet .typ : fichier, gabarit et image du projet seulement (rien hors du dossier, ni absolu, ni URL)', z.noms());
}

titre('C. Word');
{
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const par = (style, texte) => `<w:p><w:pPr><w:pStyle w:val="${style}" /></w:pPr><w:r><w:t xml:space="preserve">${texte}</w:t></w:r></w:p>`;
  const doc = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${par('Title', 'Rapport')}${par('Author', 'L’utilisateur')}${par('Heading1', 'Introduction')}${par('BodyText', 'Texte')}${par('Heading2', 'Contexte')}${par('Heading1', 'Méthode')}<w:sectPr><w:footnotePr><w:numRestart w:val="eachSect" /></w:footnotePr></w:sectPr></w:body></w:document>`;
  const num = `<?xml version="1.0"?><w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet" /><w:lvlText w:val="" /><w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol" /></w:rPr></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet" /><w:lvlText w:val="o" /></w:lvl></w:abstractNum></w:numbering>`;
  const pandoc = ecrireZip([
    { nom: '[Content_Types].xml', donnees: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
    { nom: 'word/document.xml', donnees: doc },
    { nom: 'word/_rels/document.xml.rels', donnees: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>' },
    { nom: 'word/styles.xml', donnees: '<w:styles/>' }, { nom: 'word/numbering.xml', donnees: num },
  ]);
  const o = optionsDocument({ titre: 'Rapport', gabarit: 'rapport', couleur: '2E8B57' });
  const z = lireZip(appliquerGabaritWord(pandoc, o));
  const d = z.texte('word/document.xml'), st = z.texte('word/styles.xml');
  vrai(/w:styleId="Heading1"[\s\S]*?2E8B57/.test(st) && /w:styleId="Table"/.test(st) && /w:styleId="TOC1"/.test(st), 'styles du gabarit (titres à la couleur, tableau, sommaire)');
  vrai(z.a('word/jacquard-pied.xml') && z.a('word/jacquard-entete.xml') && /NUMPAGES/.test(z.texte('word/jacquard-pied.xml')), 'en-tête (titre) et pied « n / N »');
  vrai(/rIdJacquardPied/.test(z.texte('word/_rels/document.xml.rels')) && /jacquard-pied\.xml/.test(z.texte('[Content_Types].xml')), 'relations et types de contenu déclarés');
  vrai((d.match(/<w:sectPr>/g) || []).length === 1 && /<w:pgSz w:w="11906"/.test(d) && /<w:titlePg\/>/.test(d), 'une seule section, A4, 1re page à part');
  const iAuteur = d.indexOf('L’utilisateur'), iSaut = d.indexOf('<w:br w:type="page"/>'), iSommaire = d.indexOf('>Sommaire<'), iIntro = d.indexOf('>Introduction<');
  vrai(iAuteur < iSaut && iSaut < iSommaire && iSommaire < iIntro, 'page de garde, puis sommaire, puis le texte');
  vrai(/>1 {2}<\/w:t>[\s\S]*Introduction/.test(d) && />1\.1 {2}<\/w:t>/.test(d) && />2 {2}<\/w:t>/.test(d), 'sections numérotées 1, 1.1, 2');
  vrai(/<w:pStyle w:val="TOC2"\/><\/w:pPr>(?:(?!<\/w:p>).)*Contexte/.test(d) && /w:dirty="true"/.test(d), 'sommaire : entrées des titres, champ mis à jour à l’ouverture de Word');
  const n = z.texte('word/numbering.xml');
  vrai(n.includes('<w:lvlText w:val="•"/>') && n.includes('<w:lvlText w:val="–"/>') && !/Symbol/.test(n), 'puces lisibles (• –), plus de police Symbol');
  vrai(lireDocx(appliquerGabaritWord(pandoc, o)).some(b => b.t === 'titre'), 'le résultat se relit (aperçu de Jacquard)');
  const sobre = lireZip(appliquerGabaritWord(pandoc, optionsDocument({ titre: 'Note' }))).texte('word/document.xml');
  vrai(!sobre.includes('<w:br w:type="page"/>') && !sobre.includes('>Sommaire<') && /w:type="first" r:id="rIdJacquardPied"/.test(sobre), 'sobre : ni page de garde ni sommaire, numéro de page dès la 1re page');
  vrai(avecMetaPandoc('---\ntitre: T\nnumeros: true\n---\nCorps', optionsDocument({ titre: 'T', numeros: true })).startsWith('---\ntitle: T\nnumber-sections: true\n---'), 'métadonnées françaises passées à Pandoc');
  vrai(melanger('000000', 'FFFFFF', 0.5) === '808080' && stylesWord(o).includes('<w:lang w:val="fr-FR"'), 'couleurs dérivées, langue française');
}

titre('D. Excel');
{
  const m = modeleDepuisDescription({ feuilles: [
    { nom: 'Ventes', entete: true, bandes: true, lignes: [['Mois', 'Ventes', 'Taux'], ['Jan', 10, '=B2/0'], ['Fév', 20, '=B3/2'], ['Mar', 30, '=B4/2']],
      graphiques: [{ type: 'histogramme', titre: 'Ventes', categories: 'A2:A4', series: [{ nom: 'B1', valeurs: 'B2:B4' }] }, { type: 'camembert', series: [{ valeurs: "'Ventes'!B2:B4" }], position: 'H20' }] },
  ] });
  const f = m.feuilles[0];
  vrai(f.graphiques.length === 2 && f.graphiques[0].type === 'colonnes' && f.graphiques[1].type === 'secteurs', 'types en français ou anglais compris (histogramme → colonnes, camembert → secteurs)');
  vrai(f.cellules.get('A3').s.fond === 'F4F6F9' && !f.cellules.get('A2').s.fond && f.cellules.get('A1').s.fond === 'E8EEF7', 'lignes alternées sous l’en-tête');
  const x = ecrireXlsx(m), z = lireZip(x);
  vrai(z.a('xl/charts/chart1.xml') && z.a('xl/charts/chart2.xml') && z.a('xl/drawings/drawing1.xml') && z.a('xl/worksheets/_rels/sheet1.xml.rels'), 'parties du graphique écrites');
  vrai(/<drawing r:id="rIdDessin1"\/><\/worksheet>/.test(z.texte('xl/worksheets/sheet1.xml')) && /drawingml\.chart\+xml/.test(z.texte('[Content_Types].xml')), 'feuille reliée au dessin, types déclarés');
  const c1 = z.texte('xl/charts/chart1.xml');
  vrai(c1.includes('<c:barChart>') && c1.includes("<c:f>'Ventes'!$B$2:$B$4</c:f>") && /<c:pt idx="2"><c:v>30<\/c:v>/.test(c1) && c1.includes('<c:v>Jan</c:v>'), 'graphique lié aux cellules, valeurs en cache');
  vrai(z.texte('xl/charts/chart2.xml').includes('<c:pieChart>') && /<c:showPercent val="1"\/>/.test(z.texte('xl/charts/chart2.xml')), 'secteurs avec pourcentages');
  vrai(/<sheetPr><pageSetUpPr fitToPage="1"\/><\/sheetPr>/.test(z.texte('xl/worksheets/sheet1.xml')), 'impression ajustée à la largeur de la page');
  vrai(lireXlsx(x).feuilles[0].cellules.size === f.cellules.size, 'le classeur se relit');
  calculerModele(m);
  const e = erreursFormules(m);
  vrai(e.length === 1 && e[0].cellule === 'Ventes!C2' && e[0].erreur === '#DIV/0!' && e[0].formule === '=B2/0', 'erreur de formule repérée avec sa cellule', JSON.stringify(e));
  let msg = ''; try { graphiquesDepuisDescription([{ type: 'radar', series: [{ valeurs: 'B2:B3' }] }], 'F'); } catch (er) { msg = er.message; }
  vrai(/type parmi/.test(msg), 'type inconnu : message clair', msg);
  msg = ''; try { graphiquesDepuisDescription([{ series: [{ valeurs: 'n’importe quoi' }] }], 'F'); } catch (er) { msg = er.message; }
  vrai(/valeurs.*illisible/.test(msg), 'plage illisible : message clair', msg);
  vrai(plage("'L''été'!$A$1:B3", 'X')?.feuille === "L'été" && plage('B3:A1', 'X').c1 === 1, 'plages : feuille entre apostrophes, ordre remis');
}

titre('E. Atelier (rendu réel)');
if (!(await santeAtelier()).ok) console.log('  (atelier injoignable : partie sautée)');
else {
  const { convertirFichier } = await import('../server/bureautique.mjs');
  const dir = join(base, 'atelier'); mkdirSync(dir, { recursive: true });
  const md = '---\ntitre: Rapport d’essai\nauteur: Jacquard\ngabarit: rapport\n---\n\n# Introduction\n\nTexte.\n\n| a | b |\n|---|--:|\n| x | 1 |\n\n: Légende\n\n# Suite\n\nFin.\n';
  writeFileSync(join(dir, 'r.md'), md);
  const pdf = await convertirFichier(join(dir, 'r.md'), 'pdf', { racines: [dir] });
  vrai(/gabarit rapport/.test(pdf.outil) && pdf.donnees.subarray(0, 4).toString() === '%PDF' && !pdf.note, 'md → pdf par Typst avec le gabarit', pdf.outil + (pdf.note || ''));
  const docx = await convertirFichier(join(dir, 'r.md'), 'docx', { racines: [dir] });
  vrai(/gabarit rapport/.test(docx.outil) && lireZip(docx.donnees).a('word/jacquard-pied.xml'), 'md → docx avec le gabarit', docx.outil + (docx.note || ''));
  writeFileSync(join(dir, 'fiche.typ'), '#import "jacquard-documents.typ": document\n#show: document.with(titre: "Fiche")\n= Partie\nTexte.\n');
  const t = await convertirFichier(join(dir, 'fiche.typ'), 'pdf', { racines: [dir] });
  vrai(t.donnees.subarray(0, 4).toString() === '%PDF', '.typ qui importe le gabarit de Jacquard → pdf');
  const { verifier } = await import('../server/bureautique.mjs');
  const v = await verifier(docx.donnees, 'docx', { toutes: true });
  vrai(v.pages >= 2 && v.pages_png?.length === v.pages && v.planche, 'docx : toutes les pages rendues et planche', `${v.pages} ${v.note || ''}`);
}

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
