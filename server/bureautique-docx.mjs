// Documents. Format interne : Markdown enrichi (titres, paragraphes, **gras**, *italique*, `code`, listes, tableaux,
// images, citations, « <!-- saut de page --> »), lu en « blocs » ; les blocs s'écrivent en .docx (bibliothèque docx, MIT)
// ou en .odt (bureautique-odf.mjs), se rendent en HTML (aperçu, PDF), et un .docx se relit en blocs (aperçu, docx → md).
// Blocs : { t: 'titre', niveau, runs } | { t: 'para', runs, aligne } | { t: 'liste', ordonnee, items: [{ runs, niveau }] }
//   | { t: 'tableau', lignes: [[runs]], entete } | { t: 'image', donnees: Buffer, type, alt, l, h } | { t: 'code', texte }
//   | { t: 'citation', runs } | { t: 'saut' } | { t: 'regle' } ; runs : [{ texte, gras, italique, souligne, barre, code, lien, couleur, taille }].
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { lireZip, xmlTexte, attr, tailleImage } from './bureautique-zip.mjs';

export const MAX_BLOCS = 20000;

// ---------- Markdown → blocs ----------
export function runsDepuisMd(s) {
  const out = []; const t = String(s ?? '');
  const re = /(\*\*\*([^*]+)\*\*\*|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|(?<![\w])_([^_\s][^_]*)_(?![\w])|~~([^~]+)~~|`([^`]+)`|!\[([^\]]*)\]\(([^)\s]+)[^)]*\)|\[([^\]]+)\]\(([^)\s]+)[^)]*\))/g;
  let i = 0, m;
  while ((m = re.exec(t))) {
    if (m.index > i) out.push({ texte: t.slice(i, m.index) });
    if (m[2] != null) out.push({ texte: m[2], gras: true, italique: true });
    else if (m[3] != null || m[4] != null) out.push(...runsDepuisMd(m[3] ?? m[4]).map(r => ({ ...r, gras: true })));
    else if (m[5] != null || m[6] != null) out.push(...runsDepuisMd(m[5] ?? m[6]).map(r => ({ ...r, italique: true })));
    else if (m[7] != null) out.push({ texte: m[7], barre: true });
    else if (m[8] != null) out.push({ texte: m[8], code: true });
    else if (m[10] != null) out.push({ texte: m[9] || '', image: m[10] });
    else if (m[11] != null) out.push({ texte: m[11], lien: /^(https?:|mailto:)/i.test(m[12]) ? m[12] : null });
    i = m.index + m[0].length;
  }
  if (i < t.length) out.push({ texte: t.slice(i) });
  return out.filter(r => r.texte !== '' || r.image).map(r => ({ ...r, texte: r.texte.replace(/\\([\\`*_{}[\]()#+\-.!|])/g, '$1') }));
}
// lireImage(chemin relatif) → { donnees, type } | null : fourni par l'appelant (contrôle du dossier autorisé).
export function blocsDepuisMd(md, { lireImage = () => null } = {}) {
  const lignes = String(md ?? '').replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '').split('\n');
  const blocs = []; let i = 0;
  const image = (src, alt) => { const im = lireImage(src); return im ? { t: 'image', ...im, alt } : { t: 'para', runs: [{ texte: `[image : ${alt || src}]`, italique: true }] }; };
  const cellules = l => l.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => runsDepuisMd(c.trim()));
  while (i < lignes.length) {
    if (blocs.length > MAX_BLOCS) throw new Error('document trop long');
    const l = lignes[i];
    if (/^\s*$/.test(l)) { i++; continue; }
    if (/^\s*<!--\s*(saut de page|pagebreak|page)\s*-->\s*$/i.test(l) || /^\\(newpage|pagebreak)\s*$/.test(l)) { blocs.push({ t: 'saut' }); i++; continue; }
    let m;
    if ((m = l.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/))) { blocs.push({ t: 'titre', niveau: m[1].length, runs: runsDepuisMd(m[2]) }); i++; continue; }
    if (/^(\s*[-*_]\s*){3,}$/.test(l)) { blocs.push({ t: 'regle' }); i++; continue; }
    if ((m = l.match(/^\s*(```|~~~)/))) { const fin = m[1]; const code = []; i++; while (i < lignes.length && !lignes[i].trim().startsWith(fin)) code.push(lignes[i++]); i++; blocs.push({ t: 'code', texte: code.join('\n') }); continue; }
    if ((m = l.match(/^\s*!\[([^\]]*)\]\(([^)\s]+)[^)]*\)\s*$/))) { blocs.push(image(m[2], m[1])); i++; continue; }
    if (/^\s*\|/.test(l) && i + 1 < lignes.length && /^\s*\|?\s*:?-{2,}/.test(lignes[i + 1])) {
      const t = [cellules(l)]; i += 2;
      while (i < lignes.length && /^\s*\|/.test(lignes[i])) t.push(cellules(lignes[i++]));
      blocs.push({ t: 'tableau', lignes: t, entete: true }); continue;
    }
    if (/^\s*>/.test(l)) { const c = []; while (i < lignes.length && /^\s*>/.test(lignes[i])) c.push(lignes[i++].replace(/^\s*>\s?/, '')); blocs.push({ t: 'citation', runs: runsDepuisMd(c.join(' ')) }); continue; }
    if ((m = l.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/))) {
      const ordonnee = /\d/.test(m[2]); const items = [];
      while (i < lignes.length && (m = lignes[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/))) {
        const coche = m[3].match(/^\[( |x|X)\]\s+(.*)$/);
        items.push({ niveau: Math.min(Math.floor(m[1].replace(/\t/g, '    ').length / 2), 4), runs: coche ? [{ texte: coche[1] === ' ' ? '☐ ' : '☑ ' }, ...runsDepuisMd(coche[2])] : runsDepuisMd(m[3]) });
        i++;
        while (i < lignes.length && /^\s{2,}\S/.test(lignes[i]) && !/^\s*([-*+]|\d+[.)])\s+/.test(lignes[i])) { items.at(-1).runs.push({ texte: ' ' }, ...runsDepuisMd(lignes[i].trim())); i++; }
      }
      blocs.push({ t: 'liste', ordonnee, items }); continue;
    }
    const p = [];
    while (i < lignes.length && !/^\s*$/.test(lignes[i]) && !/^(#{1,6}\s|\s*([-*+]|\d+[.)])\s+|\s*>|\s*```|\s*\|)/.test(lignes[i])) p.push(lignes[i++]);
    if (!p.length) { p.push(lignes[i++]); }
    const runs = []; p.forEach((x, k) => { const dur = /\s{2,}$|\\$/.test(x); runs.push(...runsDepuisMd(x.replace(/\s{2,}$|\\$/, ''))); if (k < p.length - 1) runs.push(dur ? { texte: '\n' } : { texte: ' ' }); });
    // Image seule au milieu d'un paragraphe : bloc image à part.
    const imgs = runs.filter(r => r.image);
    if (imgs.length && runs.every(r => r.image || !r.texte.trim())) { for (const r of imgs) blocs.push(image(r.image, r.texte)); continue; }
    blocs.push({ t: 'para', runs: runs.map(r => (r.image ? { texte: `[image : ${r.texte || r.image}]`, italique: true } : r)) });
  }
  return blocs;
}
// Lecteur d'images pour le Markdown : seulement des fichiers image sous `racine` (le dossier autorisé), 15 Mo au plus.
// Vidéos des présentations (01/12) : mêmes règles que les images (dossiers autorisés, jamais d'URL), 150 Mo au plus.
export const MAX_VIDEO = 150 * 1024 * 1024;
export function lecteurVideos(dossierMd, racines) {
  return src => {
    if (/^(https?:|data:|file:)/i.test(src)) return { erreur: 'adresse web : copie la vidéo dans le projet' };
    const p = resolve(dossierMd, decodeURIComponent(src));
    if (!racines.some(r => { const x = relative(r, p); return x && !x.startsWith('..') && !isAbsolute(x); })) return { erreur: 'hors des dossiers autorisés' };
    if (!existsSync(p)) return { erreur: 'introuvable' };
    const taille = statSync(p).size;
    if (taille > MAX_VIDEO) return { erreur: `trop lourde (${Math.round(taille / 1048576)} Mo, 150 au plus : raccourcis-la avec video_monter)` };
    const ext = (p.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
    return { donnees: readFileSync(p), ext, taille };
  };
}

export function lecteurImages(dossierMd, racines) {
  return src => {
    if (/^(https?:|data:|file:)/i.test(src)) return null; // aucune ressource externe
    const p = resolve(dossierMd, decodeURIComponent(src));
    if (!racines.some(r => { const x = relative(r, p); return x && !x.startsWith('..') && !isAbsolute(x); })) return null;
    if (!existsSync(p) || statSync(p).size > 15e6) return null;
    const donnees = readFileSync(p); const t = tailleImage(donnees);
    return t ? { donnees, type: t.type, l: t.l, h: t.h } : null;
  };
}

// ---------- Blocs → Markdown (docx → md) ----------
const runsMd = runs => (runs || []).map(r => { let t = String(r.texte ?? '').replace(/([*_`[\]])/g, '\\$1'); if (!t.trim()) return t; if (r.code) t = '`' + r.texte + '`'; if (r.gras) t = `**${t}**`; if (r.italique) t = `*${t}*`; if (r.barre) t = `~~${t}~~`; if (r.lien) t = `[${t}](${r.lien})`; return t; }).join('');
export function mdDepuisBlocs(blocs, { nomImage = (b, i) => null } = {}) {
  let n = 0;
  return blocs.map(b => {
    switch (b.t) {
      case 'titre': return `${'#'.repeat(b.niveau || 1)} ${runsMd(b.runs)}`;
      case 'para': return runsMd(b.runs);
      case 'liste': return b.items.map((x, k) => `${'  '.repeat(x.niveau || 0)}${b.ordonnee ? `${k + 1}.` : '-'} ${runsMd(x.runs)}`).join('\n');
      case 'tableau': { const l = b.lignes; if (!l.length) return ''; const w = Math.max(...l.map(r => r.length)); const ligne = r => `| ${Array.from({ length: w }, (_, j) => runsMd(r[j] || []).replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`; return [ligne(l[0]), `|${' --- |'.repeat(w)}`, ...l.slice(1).map(ligne)].join('\n'); }
      case 'image': { const nom = nomImage(b, n++); return nom ? `![${b.alt || ''}](${nom})` : `*[image${b.alt ? ` : ${b.alt}` : ''}]*`; }
      case 'code': return '```\n' + b.texte + '\n```';
      case 'citation': return '> ' + runsMd(b.runs);
      case 'saut': return '<!-- saut de page -->';
      case 'regle': return '---';
    }
    return '';
  }).filter(x => x !== '').join('\n\n') + '\n';
}

// ---------- Blocs → .docx (bibliothèque « docx ») ----------
export async function ecrireDocx(blocs, { titre = '', auteur = 'Jacquard' } = {}) {
  const D = await import('docx');
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, ImageRun, AlignmentType, PageBreak, LevelFormat, BorderStyle, ShadingType, ExternalHyperlink } = D;
  const H = [null, HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
  const run = r => {
    const o = { text: String(r.texte ?? ''), bold: !!r.gras, italics: !!r.italique, strike: !!r.barre, ...(r.souligne ? { underline: {} } : {}), ...(r.code ? { font: 'Consolas', shading: { type: ShadingType.CLEAR, fill: 'F2F2F2', color: 'auto' } } : {}), ...(r.couleur ? { color: r.couleur } : {}), ...(r.taille ? { size: Math.round(r.taille * 2) } : {}) };
    if (o.text.includes('\n')) { const parts = o.text.split('\n'); return parts.map((p, i) => new TextRun({ ...o, text: p, break: i ? 1 : 0 })); }
    if (r.lien) return [new ExternalHyperlink({ link: r.lien, children: [new TextRun({ ...o, style: 'Hyperlink' })] })];
    return [new TextRun(o)];
  };
  const runs = rs => (rs || []).flatMap(run);
  let instance = 0;
  const enfants = [];
  const larg = 6.3 * 96; // largeur utile (≈ 16 cm) en pixels
  for (const b of blocs) {
    switch (b.t) {
      case 'titre': enfants.push(new Paragraph({ heading: H[Math.min(Math.max(b.niveau || 1, 1), 6)], children: runs(b.runs) })); break;
      case 'para': enfants.push(new Paragraph({ children: runs(b.runs), ...(b.aligne ? { alignment: { centre: AlignmentType.CENTER, droite: AlignmentType.RIGHT, justifie: AlignmentType.JUSTIFIED }[b.aligne] } : {}) })); break;
      case 'citation': enfants.push(new Paragraph({ children: runs(b.runs.map(r => ({ ...r, italique: true }))), indent: { left: 567 }, border: { left: { style: BorderStyle.SINGLE, size: 12, color: 'AAAAAA', space: 8 } } })); break;
      case 'code': enfants.push(...String(b.texte).split('\n').map(l => new Paragraph({ spacing: { after: 0 }, shading: { type: ShadingType.CLEAR, fill: 'F2F2F2', color: 'auto' }, children: [new TextRun({ text: l || ' ', font: 'Consolas', size: 19 })] }))); break;
      case 'liste': { instance++; for (const x of b.items) enfants.push(new Paragraph({ children: runs(x.runs), numbering: { reference: b.ordonnee ? 'nums' : 'puces', level: Math.min(x.niveau || 0, 4), ...(b.ordonnee ? { instance } : {}) } })); break; }
      case 'tableau': {
        const w = Math.max(1, ...b.lignes.map(r => r.length));
        const bord = { style: BorderStyle.SINGLE, size: 4, color: 'BFBFBF' };
        enfants.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: b.lignes.map((r, i) => new TableRow({ tableHeader: i === 0 && b.entete, children: Array.from({ length: w }, (_, j) => new TableCell({ borders: { top: bord, bottom: bord, left: bord, right: bord }, ...(i === 0 && b.entete ? { shading: { type: ShadingType.CLEAR, fill: 'E8EEF7', color: 'auto' } } : {}), children: [new Paragraph({ children: runs((r[j] || []).map(x => (i === 0 && b.entete ? { ...x, gras: true } : x))) })] })) })) }));
        enfants.push(new Paragraph({ children: [] }));
        break;
      }
      case 'image': {
        const t = b.l && b.h ? b : tailleImage(b.donnees) || { l: 400, h: 300 };
        const lw = b.largeur_cm ? b.largeur_cm / 2.54 * 96 : Math.min(t.l, larg); const k = lw / t.l;
        const type = { jpeg: 'jpg' }[b.type] || b.type;
        if (!['png', 'jpg', 'gif', 'bmp'].includes(type)) { enfants.push(new Paragraph({ children: [new TextRun({ text: `[image ${b.alt || ''}]`, italics: true })] })); break; }
        enfants.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ type, data: b.donnees, transformation: { width: Math.round(lw), height: Math.round(t.h * k) }, altText: { title: b.alt || 'image', description: b.alt || '', name: b.alt || 'image' } })] }));
        break;
      }
      case 'saut': enfants.push(new Paragraph({ children: [new PageBreak()] })); break;
      case 'regle': enfants.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'BFBFBF', space: 1 } }, children: [] })); break;
    }
  }
  const niveaux = (format, texte) => [0, 1, 2, 3, 4].map(level => ({ level, format, text: texte(level), alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } } }));
  const doc = new Document({
    creator: auteur, title: titre, language: 'fr-FR',
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    numbering: { config: [
      { reference: 'puces', levels: niveaux(LevelFormat.BULLET, l => ['•', '◦', '▪', '•', '◦'][l]) },
      { reference: 'nums', levels: niveaux(LevelFormat.DECIMAL, l => `%${l + 1}.`) },
    ] },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } }, children: enfants.length ? enfants : [new Paragraph({ children: [] })] }],
  });
  return Packer.toBuffer(doc);
}

// ---------- .docx → blocs ----------
export function lireDocx(buf) {
  const z = lireZip(buf);
  const doc = z.texte('word/document.xml'); if (!doc) throw new Error('document Word illisible');
  const rels = new Map([...z.texte('word/_rels/document.xml.rels').matchAll(/<Relationship\b([^>]*)\/?>/g)].map(m => [attr(m[1], 'Id'), { cible: attr(m[1], 'Target'), externe: attr(m[1], 'TargetMode') === 'External' }]));
  // Listes : numId → niveau → ordonnée ?
  const num = z.texte('word/numbering.xml');
  const abstraits = new Map([...num.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g)].map(m => [m[1], new Map([...m[2].matchAll(/<w:lvl\b[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g)].map(l => [Number(l[1]), !/<w:numFmt w:val="(bullet|none)"/.test(l[2])]))]));
  const nums = new Map([...num.matchAll(/<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g)].map(m => [m[1], abstraits.get((m[2].match(/w:abstractNumId w:val="(\d+)"/) || [])[1])]));
  // Styles de titre (Heading1, Titre1, Title…), y compris ceux nommés autrement.
  const sty = z.texte('word/styles.xml'); const titres = new Map();
  for (const m of sty.matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) { const nom = (m[2].match(/<w:name w:val="([^"]+)"/) || [])[1] || ''; const o = m[2].match(/<w:outlineLvl w:val="(\d)"/); const h = nom.match(/^(heading|titre)\s*(\d)$/i); if (/^title$/i.test(nom)) titres.set(m[1], 1); else if (h) titres.set(m[1], Number(h[2])); else if (o) titres.set(m[1], Number(o[1]) + 1); }
  const image = rid => { const r = rels.get(rid); if (!r || r.externe) return null; const n = 'word/' + r.cible.replace(/^\/?word\//, '').replace(/^\.\//, ''); const d = z.binaire(n); if (!d) return null; const t = tailleImage(d); return t ? { t: 'image', donnees: d, type: t.type, l: t.l, h: t.h } : null; };
  const runsDe = xml => {
    const out = [];
    for (const m of xml.matchAll(/<w:hyperlink\b([^>]*)>([\s\S]*?)<\/w:hyperlink>|<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)) {
      if (m[2] != null) { const r = rels.get(attr(m[1], 'r:id')); const lien = r?.externe && /^(https?:|mailto:)/i.test(r.cible) ? r.cible : null; out.push(...runsDe(m[2]).map(x => ({ ...x, lien }))); continue; }
      const c = m[3], pr = (c.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/) || [])[1] || '';
      const st = { gras: /<w:b(\s+w:val="(1|true|on)")?\s*\/>/.test(pr), italique: /<w:i(\s+w:val="(1|true|on)")?\s*\/>/.test(pr), souligne: /<w:u\b(?![^>]*w:val="none")/.test(pr), barre: /<w:strike(\s+w:val="(1|true)")?\s*\/>/.test(pr) };
      const co = (pr.match(/<w:color w:val="([0-9A-Fa-f]{6})"/) || [])[1]; if (co && co !== '000000') st.couleur = co.toUpperCase();
      const sz = Number((pr.match(/<w:sz w:val="(\d+)"/) || [])[1]); if (sz) st.taille = sz / 2;
      if (/<w:rFonts[^>]*(Consolas|Courier)/i.test(pr)) st.code = true;
      for (const p of c.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>|<w:drawing>([\s\S]*?)<\/w:drawing>/g)) {
        if (p[1] != null) out.push({ texte: xmlTexte(p[1]), ...st });
        else if (p[2]) out.push({ texte: p[2] === 'tab' ? '\t' : '\n', ...st });
        else if (p[3]) { const rid = (p[3].match(/r:embed="([^"]+)"/) || [])[1]; const im = rid && image(rid); if (im) out.push({ texte: '', imageBloc: { ...im, alt: (p[3].match(/descr="([^"]*)"/) || [])[1] || '' } }); }
      }
    }
    // Fusion des morceaux voisins de même style.
    const f = []; for (const r of out) { const p = f.at(-1); if (p && !r.imageBloc && !p.imageBloc && ['gras', 'italique', 'souligne', 'barre', 'code', 'lien', 'couleur', 'taille'].every(k => p[k] === r[k])) p.texte += r.texte; else f.push({ ...r }); }
    return f;
  };
  const blocs = [];
  const corps = (doc.match(/<w:body>([\s\S]*)<\/w:body>/) || [])[1] || doc;
  const paragraphe = (p, dans) => {
    const pr = (p.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/) || [])[1] || '';
    const style = (pr.match(/<w:pStyle w:val="([^"]+)"/) || [])[1];
    const rs = runsDe(p);
    const imgs = rs.filter(r => r.imageBloc).map(r => ({ ...r.imageBloc, alt: r.imageBloc.alt }));
    const texte = rs.filter(r => !r.imageBloc);
    if (/<w:br w:type="page"\/>/.test(p) || /<w:pageBreakBefore\/>/.test(pr)) dans.push({ t: 'saut' });
    const np = pr.match(/<w:numPr>[\s\S]*?<w:ilvl w:val="(\d+)"[\s\S]*?<w:numId w:val="(\d+)"|<w:numPr>[\s\S]*?<w:numId w:val="(\d+)"/);
    if (texte.some(r => r.texte.trim())) {
      if (style && titres.has(style)) dans.push({ t: 'titre', niveau: titres.get(style), runs: texte });
      else if (np && (np[2] || np[3]) !== '0') { const id = np[2] || np[3], niv = Number(np[1] || 0); const ord = !!nums.get(id)?.get(niv); const prec = dans.at(-1); if (prec?.t === 'liste' && prec.id === id) prec.items.push({ niveau: niv, runs: texte }); else dans.push({ t: 'liste', id, ordonnee: ord, items: [{ niveau: niv, runs: texte }] }); }
      else { const al = (pr.match(/<w:jc w:val="(\w+)"/) || [])[1]; dans.push({ t: 'para', runs: texte, ...(al === 'center' ? { aligne: 'centre' } : al === 'right' || al === 'end' ? { aligne: 'droite' } : al === 'both' ? { aligne: 'justifie' } : {}) }); }
    }
    dans.push(...imgs);
  };
  for (const m of corps.matchAll(/<w:tbl>([\s\S]*?)<\/w:tbl>|<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g)) {
    if (blocs.length > MAX_BLOCS) break;
    if (m[1] != null) {
      // Tableau (les tableaux imbriqués sont aplatis en texte).
      const lignes = [...m[1].matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)].map(r => [...r[1].matchAll(/<w:tc>([\s\S]*?)<\/w:tc>/g)].map(c => { const rs = []; for (const p of c[1].matchAll(/<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g)) { if (rs.length) rs.push({ texte: '\n' }); rs.push(...runsDe(p[1] || '').filter(x => !x.imageBloc)); } return rs; }));
      blocs.push({ t: 'tableau', lignes, entete: /<w:tblHeader\/>/.test(m[1]) || true });
    } else paragraphe(m[2] || '', blocs);
  }
  blocs.forEach(b => { if (b.t === 'liste') delete b.id; });
  return blocs;
}
