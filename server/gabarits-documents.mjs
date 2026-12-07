// Gabarits de documents (demande de l’utilisateur, 01/12/2026 : des livrables Word et PDF au niveau de Claude).
// L'agent écrit toujours un Markdown ; son en-tête YAML choisit la mise en page :
//   ---
//   titre: Rapport de stage ROB4        (ou title)
//   sous_titre: Ecole Université       (ou subtitle)
//   auteur: Prénom Nom              (ou author ; une liste est acceptée)
//   date: 1er décembre 2026
//   gabarit: rapport                    (sobre par défaut, rapport, lettre)
//   couleur: "#1F4E79"                  (couleur d'accent)
//   page_de_garde: true                 (défaut : oui pour « rapport »)
//   sommaire: true                      (défaut : oui pour « rapport »)
//   numeros: true                       (sections numérotées ; défaut : oui pour « rapport »)
//   # lettre : expediteur, destinataire, lieu, objet, reference, signature (textes sur plusieurs lignes acceptés)
//   ---
// - PDF : Pandoc (atelier) traduit le corps en Typst, Jacquard l'habille du gabarit modeles/documents/jacquard-documents.typ
//   et Typst compose le PDF. Les métadonnées passent en chaînes Typst échappées (jamais du code).
// - Word : Pandoc écrit le .docx, puis Jacquard remplace ses styles par ceux du gabarit (polices, couleurs, tableaux,
//   légendes, citations, code), ajoute en-tête et pied de page (titre, « page n / N »), marges A4, page de garde et
//   sommaire. Le contenu de Pandoc n'est pas touché.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, basename, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { lireZip, ecrireZip, xmlEsc } from './bureautique-zip.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const GABARITS = ['sobre', 'rapport', 'lettre'];
export const FICHIER_TYPST = 'jacquard-documents.typ';
export const gabaritTypst = () => readFileSync(join(ROOT, 'modeles', 'documents', FICHIER_TYPST));

// ---------- En-tête YAML → options ----------
export function enTete(md) {
  const m = String(md ?? '').replace(/^﻿/, '').match(/^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/);
  if (!m) return {};
  try { const d = YAML.parse(m[1]); return d && typeof d === 'object' && !Array.isArray(d) ? d : {}; } catch { return {}; }
}
const texte = v => {
  if (v == null || v === '') return null;
  if (Array.isArray(v)) v = v.map(x => (x && typeof x === 'object' ? x.name || x.nom || '' : String(x))).filter(Boolean).join(', ');
  else if (v instanceof Date) v = v.toISOString().slice(0, 10);
  else if (typeof v === 'object') return null;
  const s = String(v).replace(/\r\n?/g, '\n').trim();
  return s ? s.slice(0, 2000) : null;
};
const oui = v => (v === true || /^(oui|vrai|true|yes|1)$/i.test(String(v ?? '').trim()) ? true : v === false || /^(non|faux|false|no|0)$/i.test(String(v ?? '').trim()) ? false : null);
const pris = (m, ...cles) => { for (const c of cles) if (m[c] != null && m[c] !== '') return m[c]; return null; };

export function optionsDocument(meta = {}) {
  const m = meta && typeof meta === 'object' ? meta : {};
  const g = String(pris(m, 'gabarit', 'modele', 'template') || '').toLowerCase().trim();
  const couleur = String(pris(m, 'couleur', 'color') || '').trim().replace(/^#/, '');
  const o = {
    gabarit: GABARITS.includes(g) ? g : (pris(m, 'destinataire', 'expediteur') ? 'lettre' : 'sobre'),
    titre: texte(pris(m, 'titre', 'title')),
    sous_titre: texte(pris(m, 'sous_titre', 'sous-titre', 'subtitle')),
    auteur: texte(pris(m, 'auteur', 'author', 'auteurs')),
    date: texte(pris(m, 'date')),
    couleur: /^[0-9a-f]{6}$/i.test(couleur) ? couleur.toUpperCase() : '1F4E79',
    page_de_garde: oui(pris(m, 'page_de_garde', 'page-de-garde', 'titlepage')),
    sommaire: oui(pris(m, 'sommaire', 'toc')),
    numeros: oui(pris(m, 'numeros', 'numerotation', 'numbersections', 'number-sections')),
    expediteur: texte(pris(m, 'expediteur', 'expéditeur')),
    destinataire: texte(pris(m, 'destinataire')),
    lieu: texte(pris(m, 'lieu')),
    objet: texte(pris(m, 'objet')),
    reference: texte(pris(m, 'reference', 'référence', 'ref')),
    signature: texte(pris(m, 'signature')),
  };
  const rapport = o.gabarit === 'rapport';
  o.garde = !!o.titre && (o.page_de_garde ?? rapport);
  o.toc = o.sommaire ?? rapport;
  o.num = o.numeros ?? rapport;
  return o;
}

// ---------- PDF (Typst) ----------
// Chaîne Typst : seuls \ " et les fins de ligne sont spéciaux ; les autres caractères de contrôle sont retirés.
export const chaineTypst = s => `"${String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
const argT = (nom, v) => (v == null ? '' : `  ${nom}: ${chaineTypst(v)},\n`);
const triT = v => (v == null ? 'auto' : v ? 'true' : 'false');

/** Fichier Typst principal : gabarit + corps (déjà traduit de Markdown par Pandoc). */
export function principalTypst(o, corps) {
  let tete;
  if (o.gabarit === 'lettre') {
    tete = `#show: lettre.with(\n${argT('expediteur', o.expediteur)}${argT('destinataire', o.destinataire)}${argT('lieu', o.lieu)}${argT('date', o.date)}${argT('objet', o.objet ?? o.titre)}${argT('reference', o.reference)}${argT('signature', o.signature ?? o.auteur)}  couleur: rgb("#${o.couleur}"),\n)`;
  } else {
    tete = `#show: document.with(\n${argT('titre', o.titre)}${argT('sous-titre', o.sous_titre)}${argT('auteur', o.auteur)}${argT('date', o.date)}  gabarit: "${o.gabarit}",\n  couleur: rgb("#${o.couleur}"),\n  page-de-garde: ${triT(o.page_de_garde)},\n  sommaire: ${triT(o.sommaire)},\n  numeros: ${triT(o.numeros)},\n)`;
  }
  return `// Composé par Jacquard (gabarit « ${o.gabarit} »).\n#import "${FICHIER_TYPST}": document, lettre\n${tete}\n\n${corps}\n`;
}

/** Zip pour l'atelier : principal Typst + gabarit + images du zip Markdown d'origine (sauf le Markdown). */
export function paquetTypst(zipMarkdown, nomMarkdown, principal) {
  const z = lireZip(zipMarkdown);
  const fichiers = z.noms().filter(n => n !== nomMarkdown && n !== FICHIER_TYPST).map(nom => ({ nom, donnees: z.binaire(nom) }));
  const nomPrincipal = '_jacquard-principal.typ';
  fichiers.unshift({ nom: nomPrincipal, donnees: Buffer.from(principal, 'utf8') }, { nom: FICHIER_TYPST, donnees: gabaritTypst() });
  return { zip: ecrireZip(fichiers), principal: nomPrincipal };
}

/**
 * Un .typ écrit par un agent : zip avec le fichier, le gabarit de Jacquard et les fichiers qu'il cite (image("…"),
 * read("…"), include / import "…"), seulement s'ils sont dans les dossiers autorisés (racines), 15 Mo au plus chacun.
 */
export function paquetTypstFichier(chemin, texte, racines) {
  const dossier = dirname(chemin), fichiers = [], pris = new Set([basename(chemin), FICHIER_TYPST]);
  const dedans = p => racines.some(r => { const x = relative(r, p); return x && !x.startsWith('..') && !isAbsolute(x); });
  for (const m of String(texte).matchAll(/(?:image|read|include|import|csv|json|yaml)\s*\(?\s*"([^"\n]{1,300})"/g)) {
    const src = m[1];
    if (/^(https?:|data:|file:|\/)/i.test(src) || src === FICHIER_TYPST) continue;
    const p = resolve(dossier, src), rel = relative(dossier, p).split('\\').join('/');
    if (rel.startsWith('..') || pris.has(rel) || !dedans(p)) continue;
    try { if (existsSync(p) && statSync(p).isFile() && statSync(p).size < 15e6) { fichiers.push({ nom: rel, donnees: readFileSync(p) }); pris.add(rel); } } catch {}
  }
  fichiers.unshift({ nom: basename(chemin), donnees: Buffer.from(String(texte), 'utf8') }, { nom: FICHIER_TYPST, donnees: gabaritTypst() });
  return ecrireZip(fichiers);
}

/**
 * Un .tex : zip avec le fichier et ce qu'il cite (\includegraphics, \input, \include, \bibliography,
 * \addbibresource, \lstinputlisting, \inputminted), extensions implicites de LaTeX essayées, dossiers autorisés seulement.
 */
export function paquetLatex(chemin, texte, racines) {
  const dossier = dirname(chemin), fichiers = [], pris = new Set([basename(chemin)]);
  const dedans = p => racines.some(r => { const x = relative(r, p); return x && !x.startsWith('..') && !isAbsolute(x); });
  const ajouter = src => {
    if (/^(https?:|data:|file:|\/)/i.test(src) || /[\0\\]/.test(src)) return;
    for (const ext of ['', '.png', '.jpg', '.jpeg', '.pdf', '.eps', '.tex', '.bib', '.sty', '.cls']) {
      const p = resolve(dossier, src + ext), rel = relative(dossier, p).split('\\').join('/');
      if (rel.startsWith('..') || pris.has(rel) || !dedans(p)) continue;
      try { if (existsSync(p) && statSync(p).isFile() && statSync(p).size < 15e6) { fichiers.push({ nom: rel, donnees: readFileSync(p) }); pris.add(rel); return; } } catch {}
    }
  };
  const t = String(texte).replace(/(^|[^\\])%.*$/gm, '$1'); // commentaires retirés
  for (const m of t.matchAll(/\\(?:includegraphics|input|include|bibliography|addbibresource|lstinputlisting|inputminted(?:\{[^}]*\})?|usepackage|documentclass)\s*(?:\[[^\]]*\])?\s*\{([^}]{1,300})\}/g))
    for (const s of m[1].split(',')) ajouter(s.trim());
  fichiers.unshift({ nom: basename(chemin), donnees: Buffer.from(String(texte), 'utf8') });
  return ecrireZip(fichiers);
}

// ---------- Word : styles du gabarit ----------
const p = (id, nom, { base = 'Normal', suivant = null, ppr = '', rpr = '', q = true, lien = null } = {}) =>
  `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${nom}"/>${base ? `<w:basedOn w:val="${base}"/>` : ''}${suivant ? `<w:next w:val="${suivant}"/>` : ''}${lien ? `<w:link w:val="${lien}"/>` : ''}${q ? '<w:qFormat/>' : ''}${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}</w:style>`;
const c = (id, nom, rpr, base = 'DefaultParagraphFont') => `<w:style w:type="character" w:styleId="${id}"><w:name w:val="${nom}"/><w:basedOn w:val="${base}"/><w:rPr>${rpr}</w:rPr></w:style>`;
const esp = (avant, apres) => `<w:spacing w:before="${avant}" w:after="${apres}"/>`;
const coul = h => `<w:color w:val="${h}"/>`;
const taille = pt => `<w:sz w:val="${pt * 2}"/><w:szCs w:val="${pt * 2}"/>`;
const GRIS = '5B6472', ENCRE = '1D2129';

export function stylesWord(o) {
  const C = o.couleur, rapport = o.gabarit === 'rapport';
  const clair = melanger(C, 'FFFFFF', 0.86), moyen = melanger(C, 'FFFFFF', 0.5);
  const police = 'Calibri';
  const titres = [
    ['Heading1', 'heading 1', 17, 0, esp(rapport ? 480 : 400, 140), `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="${moyen}"/></w:pBdr>`, coul(C)],
    ['Heading2', 'heading 2', 13.5, 1, esp(300, 100), '', coul(C)],
    ['Heading3', 'heading 3', 11.5, 2, esp(240, 80), '', coul(ENCRE)],
    ['Heading4', 'heading 4', 11, 3, esp(200, 60), '', coul('3A404A') + '<w:i/>'],
    ['Heading5', 'heading 5', 11, 4, esp(160, 40), '', coul('3A404A') + '<w:i/>'],
    ['Heading6', 'heading 6', 11, 5, esp(160, 40), '', coul('3A404A')],
    ['Heading7', 'heading 7', 11, 6, esp(120, 40), '', coul(GRIS)],
    ['Heading8', 'heading 8', 11, 7, esp(120, 40), '', coul(GRIS)],
    ['Heading9', 'heading 9', 11, 8, esp(120, 40), '', coul(GRIS)],
  ].map(([id, nom, t, niv, sp, bdr, rpr]) => p(id, nom, { base: 'Normal', suivant: 'BodyText', ppr: `<w:keepNext/><w:keepLines/>${bdr}${sp}<w:outlineLvl w:val="${niv}"/>`, rpr: `<w:b/><w:bCs/>${rpr}${taille(t)}` }));
  const tableau = `<w:style w:type="table" w:styleId="Table"><w:name w:val="Table"/><w:basedOn w:val="TableNormal"/><w:qFormat/><w:pPr><w:spacing w:before="40" w:after="40" w:line="252" w:lineRule="auto"/><w:jc w:val="left"/></w:pPr><w:rPr>${taille(10)}</w:rPr><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="8" w:space="0" w:color="${C}"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="C9CED6"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="DDE1E7"/></w:tblBorders><w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="110" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:bCs/>${coul(melanger(C, '000000', 0.1))}</w:rPr><w:tblPr/><w:tcPr><w:tcBorders><w:bottom w:val="single" w:sz="8" w:space="0" w:color="${moyen}"/></w:tcBorders><w:shd w:val="clear" w:color="auto" w:fill="${clair}"/></w:tcPr></w:tblStylePr></w:style>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${police}" w:hAnsi="${police}" w:eastAsia="${police}" w:cs="${police}"/>${taille(11)}<w:lang w:val="fr-FR" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:rPr>${coul(ENCRE)}</w:rPr></w:style>
<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/><w:unhideWhenUsed/></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="numbering" w:default="1" w:styleId="NoList"><w:name w:val="No List"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/></w:style>
${p('BodyText', 'Body Text', { suivant: 'BodyText', lien: 'BodyTextChar', ppr: `${esp(0, 160)}${rapport ? '<w:jc w:val="both"/>' : ''}` })}
${p('FirstParagraph', 'First Paragraph', { base: 'BodyText', suivant: 'BodyText' })}
${p('Compact', 'Compact', { base: 'BodyText', ppr: `${esp(20, 40)}<w:jc w:val="left"/>` })}
${p('Title', 'Title', { suivant: 'BodyText', ppr: `<w:keepNext/><w:keepLines/>${o.garde ? `<w:pBdr><w:left w:val="single" w:sz="36" w:space="12" w:color="${C}"/></w:pBdr>${esp(3600, 120)}<w:ind w:left="300"/>` : esp(0, 80)}`, rpr: `<w:b/><w:bCs/>${coul(C)}${taille(o.garde ? 30 : 24)}` })}
${p('Subtitle', 'Subtitle', { base: 'Title', suivant: 'BodyText', ppr: `<w:keepNext/>${o.garde ? `${esp(0, 360)}` : esp(0, 120)}`, rpr: `<w:b w:val="0"/><w:bCs w:val="0"/>${coul(GRIS)}${taille(o.garde ? 15 : 13)}` })}
${p('Author', 'Author', { suivant: 'BodyText', ppr: `<w:keepNext/>${o.garde ? `${esp(2400, 0)}<w:ind w:left="300"/>` : esp(0, 0)}`, rpr: `${coul(GRIS)}${taille(o.garde ? 11 : 10)}` })}
${p('Date', 'Date', { suivant: 'BodyText', ppr: `<w:keepNext/>${o.garde ? `${esp(0, 0)}<w:ind w:left="300"/>` : `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="6" w:color="${moyen}"/></w:pBdr>${esp(0, 360)}`}`, rpr: `${coul(GRIS)}${taille(o.garde ? 11 : 10)}` })}
${p('AbstractTitle', 'Abstract Title', { suivant: 'Abstract', ppr: `<w:keepNext/>${esp(300, 60)}<w:jc w:val="center"/>`, rpr: `<w:b/>${coul(C)}${taille(10)}` })}
${p('Abstract', 'Abstract', { suivant: 'BodyText', ppr: `${esp(60, 300)}<w:ind w:left="567" w:right="567"/>`, rpr: `<w:i/>${coul(GRIS)}${taille(10)}` })}
${p('Bibliography', 'Bibliography', { base: 'BodyText', ppr: '<w:ind w:left="360" w:hanging="360"/>' })}
${titres.join('\n')}
${p('BlockText', 'Block Text', { base: 'BodyText', suivant: 'BodyText', ppr: `<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="${moyen}"/></w:pBdr>${esp(120, 160)}<w:ind w:left="400" w:right="0"/>`, rpr: `<w:i/>${coul(GRIS)}` })}
${p('FootnoteText', 'footnote text', { ppr: esp(0, 40), rpr: taille(9) })}
${p('FootnoteBlockText', 'Footnote Block Text', { base: 'FootnoteText' })}
${p('DefinitionTerm', 'Definition Term', { suivant: 'Definition', ppr: `<w:keepNext/>${esp(120, 0)}`, rpr: '<w:b/>' })}
${p('Definition', 'Definition', { ppr: '<w:ind w:left="400"/>' })}
${p('Caption', 'caption', { ppr: `${esp(60, 200)}`, rpr: `<w:i/>${coul(GRIS)}${taille(9)}` })}
${p('TableCaption', 'Table Caption', { base: 'Caption', ppr: `<w:keepNext/>${esp(200, 80)}` })}
${p('ImageCaption', 'Image Caption', { base: 'Caption', ppr: '<w:jc w:val="center"/>' })}
${p('Figure', 'Figure', { ppr: `<w:keepNext/>${esp(120, 60)}<w:jc w:val="center"/>` })}
${p('CaptionedFigure', 'Captioned Figure', { base: 'Figure', ppr: '<w:keepNext/>' })}
${p('SourceCode', 'Source Code', { suivant: 'BodyText', ppr: `<w:shd w:val="clear" w:color="auto" w:fill="F3F5F8"/><w:wordWrap w:val="off"/>${esp(80, 160)}<w:ind w:left="120" w:right="120"/>`, rpr: `<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>${taille(9.5)}` })}
${p('TOCHeading', 'TOC Heading', { base: 'Heading1', suivant: 'BodyText', ppr: '<w:outlineLvl w:val="9"/>' })}
${p('TOC1', 'toc 1', { ppr: `${esp(80, 40)}<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9400"/></w:tabs>`, rpr: '<w:b/>' })}
${p('TOC2', 'toc 2', { ppr: `${esp(0, 30)}<w:ind w:left="240"/><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9400"/></w:tabs>` })}
${p('TOC3', 'toc 3', { ppr: `${esp(0, 20)}<w:ind w:left="480"/><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9400"/></w:tabs>`, rpr: coul(GRIS) })}
${p('Header', 'header', { q: false, ppr: '<w:tabs><w:tab w:val="center" w:pos="4703"/><w:tab w:val="right" w:pos="9406"/></w:tabs><w:spacing w:after="0"/>', rpr: `${coul('7F8794')}${taille(8.5)}` })}
${p('Footer', 'footer', { q: false, ppr: '<w:tabs><w:tab w:val="center" w:pos="4703"/><w:tab w:val="right" w:pos="9406"/></w:tabs><w:spacing w:after="0"/>', rpr: `${coul('7F8794')}${taille(8.5)}` })}
${c('BodyTextChar', 'Body Text Char', '')}
${c('VerbatimChar', 'Verbatim Char', `<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>${taille(9.5)}<w:shd w:val="clear" w:color="auto" w:fill="F3F5F8"/>`)}
${c('SectionNumber', 'Section Number', '')}
${c('FootnoteReference', 'footnote reference', '<w:vertAlign w:val="superscript"/>')}
${c('Hyperlink', 'Hyperlink', `${coul(C)}<w:u w:val="single"/>`)}
${tableau}
</w:styles>`;
}
// Mélange de deux couleurs hexadécimales (k = part de la seconde).
export function melanger(a, b, k) {
  const x = h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
  const [A, B] = [x(a), x(b)];
  return A.map((v, i) => Math.round(v + (B[i] - v) * k).toString(16).padStart(2, '0')).join('').toUpperCase();
}

const NS_W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const champ = instr => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${instr} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
const run = t => `<w:r><w:t xml:space="preserve">${xmlEsc(t)}</w:t></w:r>`;
const texteParagraphe = x => [...String(x).matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map(m => m[1]).join('');

/** Habille un .docx de Pandoc avec le gabarit (styles, en-tête, pied, marges, page de garde, sommaire). */
export function appliquerGabaritWord(buf, o) {
  const z = lireZip(buf);
  const f = new Map(z.noms().map(n => [n, z.binaire(n)]));
  if (!f.has('word/document.xml')) throw new Error('document Word illisible');
  f.set('word/styles.xml', Buffer.from(stylesWord(o), 'utf8'));
  let doc = z.texte('word/document.xml');
  const corps = doc.match(/<w:body>([\s\S]*)<\/w:body>/);
  if (!corps) throw new Error('document Word sans corps');
  let b = corps[1].replace(/<w:sectPr\b[\s\S]*?<\/w:sectPr>\s*$/, '').replace(/<w:sectPr\b[^>]*\/>\s*$/, '');

  // Bloc de titre de Pandoc (Title, Subtitle, Author, Date, résumé) : où il se termine.
  const paras = [...b.matchAll(/<w:p\b[^>]*?(?:\/>|>[\s\S]*?<\/w:p>)|<w:tbl>[\s\S]*?<\/w:tbl>|<w:sdt>[\s\S]*?<\/w:sdt>/g)];
  let finTitre = 0;
  for (const m of paras) { if (/<w:pStyle w:val="(Title|Subtitle|Author|Date|AbstractTitle|Abstract)"\s*\/>/.test(m[0])) finTitre = m.index + m[0].length; else break; }
  // Sections numérotées (« 1 », « 1.2 », « 1.2.3 ») : texte ajouté en tête des titres 1 à 3, comme dans le PDF.
  if (o.num) {
    const n = [0, 0, 0];
    b = b.replace(/(<w:p\b[^>]*>\s*<w:pPr>(?:(?!<\/w:pPr>)[\s\S])*?<w:pStyle w:val="Heading([1-3])"\s*\/>[\s\S]*?<\/w:pPr>)/g, (m, tete, niv) => {
      const k = Number(niv) - 1; n[k]++; for (let i = k + 1; i < 3; i++) n[i] = 0;
      return `${tete}<w:r><w:t xml:space="preserve">${n.slice(0, k + 1).map(x => x || 1).join('.')}  </w:t></w:r>`;
    });
  }
  let insertion = '';
  if (o.garde && finTitre) insertion += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  if (o.toc) {
    const entrees = [...b.matchAll(/<w:p\b[^>]*>(?:(?!<\/w:p>)[\s\S])*?<w:pStyle w:val="Heading([1-3])"\s*\/>[\s\S]*?<\/w:p>/g)].map(m => ({ n: Number(m[1]), t: texteParagraphe(m[0]) })).filter(e => e.t.trim()).slice(0, 200);
    const lignes = entrees.length ? entrees.map((e, i) => `<w:p><w:pPr><w:pStyle w:val="TOC${e.n}"/></w:pPr>${i === 0 ? '<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>' : ''}${run(e.t)}${i === entrees.length - 1 ? '<w:r><w:fldChar w:fldCharType="end"/></w:r>' : ''}</w:p>`).join('') : '';
    if (lignes) insertion += `<w:p><w:pPr><w:pStyle w:val="TOCHeading"/></w:pPr>${run('Sommaire')}</w:p>${lignes}${o.garde || o.gabarit === 'rapport' ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : ''}`;
  }
  b = b.slice(0, finTitre) + insertion + b.slice(finTitre);

  // En-tête (titre, pas sur la 1re page) et pied (« n / N », pas sur la page de garde).
  const rels = z.texte('word/_rels/document.xml.rels');
  const sect = `<w:sectPr>${o.titre ? '<w:headerReference w:type="default" r:id="rIdJacquardEnTete"/>' : ''}<w:footerReference w:type="default" r:id="rIdJacquardPied"/>${o.garde ? '' : '<w:footerReference w:type="first" r:id="rIdJacquardPied"/>'}<w:footnotePr><w:numRestart w:val="eachSect"/></w:footnotePr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1474" w:right="1304" w:bottom="1304" w:left="1304" w:header="709" w:footer="567" w:gutter="0"/><w:cols w:space="708"/><w:titlePg/></w:sectPr>`;
  doc = doc.replace(corps[0], `<w:body>${b}${sect}</w:body>`);
  if (!/xmlns:r=/.test(doc.slice(0, 2000))) doc = doc.replace(/<w:document\b/, `<w:document xmlns:r="${NS_R}"`);
  f.set('word/document.xml', Buffer.from(doc, 'utf8'));
  // Puces lisibles partout (Pandoc met des glyphes Symbol / Wingdings / « o » Courier) : • – ▪ en police du texte.
  const num = z.texte('word/numbering.xml');
  if (num) f.set('word/numbering.xml', Buffer.from(num.replace(/<w:lvl\b[^>]*w:ilvl="(\d)"[^>]*>[\s\S]*?<\/w:lvl>/g, (lvl, i) => {
    if (!/<w:numFmt w:val="bullet"\s*\/>/.test(lvl) || !/<w:lvlText w:val="[o•◦▪–-]"/.test(lvl)) return lvl;
    const g = ['•', '–', '▪'][Number(i) % 3];
    return lvl.replace(/<w:lvlText w:val="[^"]*"\s*\/>/, `<w:lvlText w:val="${g}"/>`).replace(/<w:rFonts\b[^>]*\/>/g, '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>');
  }), 'utf8'));
  const ent = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr xmlns:w="${NS_W}" xmlns:r="${NS_R}"><w:p><w:pPr><w:pStyle w:val="Header"/><w:jc w:val="right"/></w:pPr>${run(String(o.titre || '').replace(/\n/g, ' '))}</w:p></w:hdr>`;
  const pied = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:ftr xmlns:w="${NS_W}" xmlns:r="${NS_R}"><w:p><w:pPr><w:pStyle w:val="Footer"/><w:jc w:val="center"/></w:pPr>${champ('PAGE')}${run(' / ')}${champ('NUMPAGES')}</w:p></w:ftr>`;
  if (o.titre) f.set('word/jacquard-entete.xml', Buffer.from(ent, 'utf8'));
  f.set('word/jacquard-pied.xml', Buffer.from(pied, 'utf8'));
  const rel = (id, type, cible) => `<Relationship Id="${id}" Type="${NS_R}/${type}" Target="${cible}"/>`;
  f.set('word/_rels/document.xml.rels', Buffer.from(rels.replace(/<\/Relationships>\s*$/, `${o.titre ? rel('rIdJacquardEnTete', 'header', 'jacquard-entete.xml') : ''}${rel('rIdJacquardPied', 'footer', 'jacquard-pied.xml')}</Relationships>`), 'utf8'));
  const ct = z.texte('[Content_Types].xml');
  const ov = (part, type) => `<Override PartName="/word/${part}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`;
  f.set('[Content_Types].xml', Buffer.from(ct.replace(/<\/Types>\s*$/, `${o.titre ? ov('jacquard-entete.xml', 'header') : ''}${ov('jacquard-pied.xml', 'footer')}</Types>`), 'utf8'));
  // Titre et auteur dans les propriétés du fichier.
  const core = z.texte('docProps/core.xml');
  if (core && o.titre && !/<dc:title>[^<]/.test(core)) f.set('docProps/core.xml', Buffer.from(core.replace(/<dc:title\/>|<dc:title><\/dc:title>/, '').replace(/<\/cp:coreProperties>/, `<dc:title>${xmlEsc(o.titre)}</dc:title></cp:coreProperties>`), 'utf8'));
  return ecrireZip([...f].map(([nom, donnees]) => ({ nom, donnees })));
}

/** Métadonnées pour Pandoc : « titre » etc. deviennent title/subtitle/author/date, que Pandoc place en tête du .docx. */
export function avecMetaPandoc(md, o) {
  const t = String(md ?? '').replace(/^﻿/, '');
  const m = t.match(/^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/);
  const reste = m ? t.slice(m[0].length) : t;
  if (o.gabarit === 'lettre') return reste; // la lettre Word garde seulement le corps (la mise en page lettre est en PDF)
  const meta = {};
  if (o.titre) meta.title = o.titre;
  if (o.sous_titre) meta.subtitle = o.sous_titre;
  if (o.auteur) meta.author = o.auteur;
  if (o.date) meta.date = o.date;
  if (o.num) meta['number-sections'] = true;
  return `${Object.keys(meta).length ? `---\n${YAML.stringify(meta)}---\n\n` : ''}${reste}`;
}
