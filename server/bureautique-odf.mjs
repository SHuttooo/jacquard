// Formats ouverts OpenDocument (LibreOffice, Google Docs/Sheets les ouvrent) : .ods depuis le modèle de classeur, .odt
// depuis les blocs de document. Sans dépendance (archive ZIP + XML ODF 1.3). Formules converties en OpenFormula.
import { ecrireZip, xmlEsc, tailleImage } from './bureautique-zip.mjs';
import { calculerModele, afficherCellule } from './bureautique-xlsx.mjs';
import { decouperRef, ref, serieVersDate, estErr, estFormatDate } from './bureautique-formules.mjs';

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/"';
const paquet = (mime, contenu, styles = '', autres = []) => ecrireZip([
  { nom: 'mimetype', donnees: mime, stocke: true },
  { nom: 'META-INF/manifest.xml', donnees: `<?xml version="1.0" encoding="UTF-8"?>\n<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="${mime}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>${autres.map(a => `<manifest:file-entry manifest:full-path="${xmlEsc(a.nom)}" manifest:media-type="${a.mime}"/>`).join('')}</manifest:manifest>` },
  { nom: 'content.xml', donnees: contenu },
  { nom: 'styles.xml', donnees: `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-styles ${NS} office:version="1.3"><office:styles>${styles}</office:styles></office:document-styles>` },
  ...autres.map(a => ({ nom: a.nom, donnees: a.donnees })),
]);

// A1 (« 'Feuille'!$A$1:B2 », « , ») → OpenFormula (« [$'Feuille'.$A$1:.B2] », « ; »).
export function versOpenFormula(f) {
  return 'of:=' + String(f).split(/("(?:[^"]|"")*")/).map((p, i) => (i % 2 ? p : p
    .replace(/(?<![\w.$À-ɏ])(?:('(?:[^']|'')+'|[A-Za-z_À-ɏ][\w.À-ɏ]*)!)?(\$?[A-Z]{1,3}\$?\d+)(?::(\$?[A-Z]{1,3}\$?\d+))?(?![\w(])/g, (m, feuille, a, b) => {
      const fe = feuille ? `$${feuille.startsWith("'") ? feuille : `'${feuille}'`}` : '';
      return `[${fe}.${a}${b ? `:.${b}` : ''}]`;
    }).replace(/,/g, ';'))).join('');
}

// ---------- .ods ----------
function styleNombre(code, nom) {
  const c = String(code || '');
  const dec = ((c.split(';')[0].match(/\.([0#]+)/) || [])[1] || '').length;
  const grp = /#,##/.test(c) ? ' number:grouping="true"' : '';
  if (estFormatDate(c)) {
    const parts = []; let reste = c.replace(/\\(.)/g, '$1').replace(/"([^"]*)"/g, '$1');
    for (const m of reste.matchAll(/(d{1,4}|m{1,5}|y{2,4}|h{1,2}|s{1,2}|[^dmyhs]+)/gi)) {
      const t = m[1].toLowerCase();
      if (t === 'dd') parts.push('<number:day number:style="long"/>'); else if (t === 'd') parts.push('<number:day/>'); else if (t.startsWith('ddd')) parts.push(`<number:day-of-week${t.length > 3 ? ' number:style="long"' : ''}/>`);
      else if (t === 'mmmm') parts.push('<number:month number:textual="true" number:style="long"/>'); else if (t === 'mmm') parts.push('<number:month number:textual="true"/>'); else if (t === 'mm') parts.push(/h/.test(reste) ? '<number:minutes number:style="long"/>' : '<number:month number:style="long"/>'); else if (t === 'm') parts.push('<number:month/>');
      else if (t.startsWith('y')) parts.push(`<number:year${t.length > 2 ? ' number:style="long"' : ''}/>`);
      else if (t.startsWith('h')) parts.push(`<number:hours${t.length > 1 ? ' number:style="long"' : ''}/>`); else if (t.startsWith('s')) parts.push(`<number:seconds${t.length > 1 ? ' number:style="long"' : ''}/>`);
      else parts.push(`<number:text>${xmlEsc(m[1])}</number:text>`);
    }
    return { type: 'date', xml: `<number:date-style style:name="${nom}" number:language="fr" number:country="FR">${parts.join('')}</number:date-style>` };
  }
  if (/%/.test(c)) return { type: 'percentage', xml: `<number:percentage-style style:name="${nom}"><number:number number:decimal-places="${dec}" number:min-decimal-places="${dec}" number:min-integer-digits="1"/><number:text> %</number:text></number:percentage-style>` };
  if (/€/.test(c)) return { type: 'currency', xml: `<number:currency-style style:name="${nom}" number:language="fr" number:country="FR"><number:number number:decimal-places="${dec}" number:min-decimal-places="${dec}" number:min-integer-digits="1"${grp}/><number:text> </number:text><number:currency-symbol number:language="fr" number:country="FR">€</number:currency-symbol></number:currency-style>` };
  return { type: 'float', xml: `<number:number-style style:name="${nom}"><number:number number:decimal-places="${dec}" number:min-decimal-places="${dec}" number:min-integer-digits="1"${grp}/></number:number-style>` };
}
export function ecrireOds(modele) {
  calculerModele(modele);
  const auto = [], nombres = new Map(), cellStyles = new Map(), colStyles = new Map();
  const nsDe = code => { if (!code || code === 'General' || code === '@') return null; if (!nombres.has(code)) { const n = `N${nombres.size + 1}`; nombres.set(code, { nom: n, ...styleNombre(code, n) }); } return nombres.get(code); };
  const csDe = s => {
    if (!s || !Object.keys(s).length) return null; const cle = JSON.stringify(s); if (cellStyles.has(cle)) return cellStyles.get(cle);
    const n = `ce${cellStyles.size + 1}`, ns = nsDe(s.format), B = { fin: '0.75pt solid #7f7f7f', moyen: '1.5pt solid #404040', epais: '2.5pt solid #202020' }; const b = s.bordures || {};
    auto.push(`<style:style style:name="${n}" style:family="table-cell" style:parent-style-name="Default"${ns ? ` style:data-style-name="${ns.nom}"` : ''}><style:table-cell-properties${s.fond ? ` fo:background-color="#${s.fond}"` : ''}${b.haut ? ` fo:border-top="${B[b.haut]}"` : ''}${b.bas ? ` fo:border-bottom="${B[b.bas]}"` : ''}${b.gauche ? ` fo:border-left="${B[b.gauche]}"` : ''}${b.droite ? ` fo:border-right="${B[b.droite]}"` : ''}${s.retour ? ' fo:wrap-option="wrap"' : ''}/>${s.aligne ? `<style:paragraph-properties fo:text-align="${{ left: 'start', center: 'center', right: 'end' }[s.aligne]}"/>` : ''}<style:text-properties${s.gras ? ' fo:font-weight="bold"' : ''}${s.italique ? ' fo:font-style="italic"' : ''}${s.souligne ? ' style:text-underline-style="solid"' : ''}${s.taille ? ` fo:font-size="${s.taille}pt"` : ''}${s.couleur ? ` fo:color="#${s.couleur}"` : ''}/></style:style>`);
    cellStyles.set(cle, { nom: n, ns }); return cellStyles.get(cle);
  };
  const coDe = w => { const cm = Math.round((w || 10) * 0.19 * 100) / 100 + 'cm'; if (!colStyles.has(cm)) { const n = `co${colStyles.size + 1}`; auto.push(`<style:style style:name="${n}" style:family="table-column"><style:table-column-properties style:column-width="${cm}"/></style:style>`); colStyles.set(cm, n); } return colStyles.get(cm); };
  const tables = modele.feuilles.map(f => {
    const refs = [...f.cellules.keys()].map(decouperRef); const maxL = Math.max(1, ...refs.map(p => p.l)), maxC = Math.max(1, ...refs.map(p => p.c));
    let x = `<table:table table:name="${xmlEsc(f.nom)}"${f.masquee ? ' table:display="false"' : ''}>`;
    for (let c = 1; c <= maxC; c++) x += `<table:table-column table:style-name="${coDe(f.colonnes?.[c]?.largeur || Math.min(Math.max(...[...f.cellules].filter(([k]) => decouperRef(k).c === c).map(([, v]) => afficherCellule(v).length), 8) + 2, 60))}"/>`;
    const fusions = new Map(), couvertes = new Set();
    for (const fu of f.fusions || []) { const [a, b] = fu.split(':').map(decouperRef); fusions.set(ref(a.c, a.l), { c: b.c - a.c + 1, l: b.l - a.l + 1 }); for (let l = a.l; l <= b.l; l++) for (let c = a.c; c <= b.c; c++) if (l !== a.l || c !== a.c) couvertes.add(ref(c, l)); }
    if (f.figer?.l) x += '<table:table-header-rows>';
    for (let l = 1; l <= maxL; l++) {
      x += '<table:table-row>';
      for (let c = 1; c <= maxC; c++) {
        const k = ref(c, l), cel = f.cellules.get(k);
        if (couvertes.has(k)) { x += '<table:covered-table-cell/>'; continue; }
        const fu = fusions.get(k); const span = fu ? ` table:number-columns-spanned="${fu.c}" table:number-rows-spanned="${fu.l}"` : '';
        if (!cel) { x += `<table:table-cell${span}/>`; continue; }
        const st = csDe(cel.s); const sa = st ? ` table:style-name="${st.nom}"` : '';
        const v = cel.f ? cel.calc : cel.v; const fx = cel.f ? ` table:formula="${xmlEsc(versOpenFormula(cel.f))}"` : '';
        const aff = xmlEsc(afficherCellule(cel));
        let typ = '';
        if (typeof v === 'number') {
          const t = st?.ns?.type || 'float';
          if (t === 'date') { const d = serieVersDate(v); typ = ` office:value-type="date" office:date-value="${d.toISOString().slice(0, v % 1 ? 19 : 10)}"`; }
          else typ = ` office:value-type="${t}" office:value="${v}"${t === 'currency' ? ' office:currency="EUR"' : ''}`;
        } else if (typeof v === 'boolean') typ = ` office:value-type="boolean" office:boolean-value="${v}"`;
        else if (v != null && !estErr(v)) typ = ' office:value-type="string"';
        x += `<table:table-cell${sa}${fx}${typ}${span}>${v != null ? `<text:p>${aff}</text:p>` : ''}</table:table-cell>`;
      }
      x += '</table:table-row>';
      if (l === f.figer?.l) x += '</table:table-header-rows>';
    }
    if (f.figer?.l > maxL) x += '</table:table-header-rows>';
    return x + '</table:table>';
  }).join('');
  const contenu = `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-content ${NS} office:version="1.3"><office:automatic-styles>${[...nombres.values()].map(n => n.xml).join('')}${auto.join('')}</office:automatic-styles><office:body><office:spreadsheet>${tables}</office:spreadsheet></office:body></office:document-content>`;
  return paquet('application/vnd.oasis.opendocument.spreadsheet', contenu, '<style:style style:name="Default" style:family="table-cell"/>');
}

// ---------- .odt ----------
export function ecrireOdt(blocs) {
  const auto = new Map(), images = [];
  const ts = r => { const k = [r.gras && 'b', r.italique && 'i', r.souligne && 'u', r.barre && 's', r.code && 'c', r.couleur].filter(Boolean).join('-'); if (!k) return null; if (!auto.has(k)) auto.set(k, `<style:style style:name="T${auto.size + 1}" style:family="text"><style:text-properties${r.gras ? ' fo:font-weight="bold"' : ''}${r.italique ? ' fo:font-style="italic"' : ''}${r.souligne ? ' style:text-underline-style="solid"' : ''}${r.barre ? ' style:text-line-through-style="solid"' : ''}${r.code ? ' style:font-name="Consolas" fo:font-family="Consolas"' : ''}${r.couleur ? ` fo:color="#${r.couleur}"` : ''}/></style:style>`); return `T${[...auto.keys()].indexOf(k) + 1}`; };
  const runs = rs => (rs || []).map(r => { let t = xmlEsc(r.texte ?? '').replace(/\n/g, '<text:line-break/>').replace(/\t/g, '<text:tab/>'); const s = ts(r); if (s) t = `<text:span text:style-name="${s}">${t}</text:span>`; if (r.lien) t = `<text:a xlink:type="simple" xlink:href="${xmlEsc(r.lien)}">${t}</text:a>`; return t; }).join('');
  let corps = '';
  for (const b of blocs) {
    switch (b.t) {
      case 'titre': corps += `<text:h text:style-name="Heading_20_${Math.min(b.niveau || 1, 6)}" text:outline-level="${Math.min(b.niveau || 1, 6)}">${runs(b.runs)}</text:h>`; break;
      case 'para': corps += `<text:p text:style-name="${{ centre: 'Centre', droite: 'Droite', justifie: 'Justifie' }[b.aligne] || 'Standard'}">${runs(b.runs)}</text:p>`; break;
      case 'citation': corps += `<text:p text:style-name="Quotations">${runs(b.runs)}</text:p>`; break;
      case 'code': corps += String(b.texte).split('\n').map(l => `<text:p text:style-name="Preformatted_20_Text">${xmlEsc(l)}</text:p>`).join(''); break;
      case 'liste': {
        const racine = { enfants: [] }, pile = [{ n: -1, noeud: racine }];
        for (const x of b.items) { const n = Math.min(x.niveau || 0, 6); while (pile.length > 1 && pile.at(-1).n >= n) pile.pop(); const nd = { runs: x.runs, enfants: [] }; pile.at(-1).noeud.enfants.push(nd); pile.push({ n, noeud: nd }); }
        const ecrire = (l, st) => `<text:list${st ? ` text:style-name="${st}"` : ''}>${l.map(nd => `<text:list-item><text:p text:style-name="Standard">${runs(nd.runs)}</text:p>${nd.enfants.length ? ecrire(nd.enfants) : ''}</text:list-item>`).join('')}</text:list>`;
        corps += ecrire(racine.enfants, b.ordonnee ? 'Numbering_20_123' : 'List_20_1'); break;
      }
      case 'tableau': { const w = Math.max(1, ...b.lignes.map(r => r.length)); corps += `<table:table table:style-name="Tab"><table:table-column table:number-columns-repeated="${w}"/>${b.lignes.map((r, i) => `<table:table-row>${Array.from({ length: w }, (_, j) => `<table:table-cell table:style-name="Cel${i === 0 && b.entete ? 'E' : ''}" office:value-type="string"><text:p>${runs((r[j] || []).map(x => (i === 0 && b.entete ? { ...x, gras: true } : x)))}</text:p></table:table-cell>`).join('')}</table:table-row>`).join('')}</table:table>`; break; }
      case 'image': {
        const t = tailleImage(b.donnees); if (!t) break; const nom = `Pictures/image${images.length + 1}.${t.type}`; images.push({ nom, donnees: b.donnees, mime: `image/${t.type === 'jpg' ? 'jpeg' : t.type}` });
        const lw = Math.min(16, t.l / 96 * 2.54), lh = lw * t.h / t.l;
        corps += `<text:p text:style-name="Centre"><draw:frame text:anchor-type="as-char" svg:width="${lw.toFixed(2)}cm" svg:height="${lh.toFixed(2)}cm"><draw:image xlink:href="${nom}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame></text:p>`; break;
      }
      case 'saut': corps += '<text:p text:style-name="Saut"/>'; break;
      case 'regle': corps += '<text:p text:style-name="Regle"/>'; break;
    }
  }
  const autos = `${[...auto.values()].join('')}<style:style style:name="Centre" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:text-align="center"/></style:style><style:style style:name="Droite" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:text-align="end"/></style:style><style:style style:name="Justifie" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:text-align="justify"/></style:style><style:style style:name="Saut" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:break-before="page"/></style:style><style:style style:name="Regle" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:border-bottom="0.5pt solid #bfbfbf"/></style:style><style:style style:name="Tab" style:family="table"><style:table-properties style:width="17cm" table:align="margins"/></style:style><style:style style:name="Cel" style:family="table-cell"><style:table-cell-properties fo:border="0.5pt solid #bfbfbf" fo:padding="0.1cm"/></style:style><style:style style:name="CelE" style:family="table-cell"><style:table-cell-properties fo:border="0.5pt solid #bfbfbf" fo:padding="0.1cm" fo:background-color="#e8eef7"/></style:style>`;
  const styles = `<style:default-style style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.2cm"/><style:text-properties style:font-name="Calibri" fo:font-family="Calibri, Carlito" fo:font-size="11pt" fo:language="fr" fo:country="FR"/></style:default-style><style:style style:name="Standard" style:family="paragraph" style:class="text"/>${[1, 2, 3, 4, 5, 6].map(n => `<style:style style:name="Heading_20_${n}" style:display-name="Heading ${n}" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Standard" style:default-outline-level="${n}" style:class="text"><style:paragraph-properties fo:margin-top="${n === 1 ? '0.5' : '0.4'}cm" fo:margin-bottom="0.2cm" fo:keep-with-next="always"/><style:text-properties fo:font-size="${[0, 20, 16, 13, 12, 11, 11][n]}pt" fo:font-weight="bold" fo:color="${n === 1 ? '#1f3864' : '#2f5496'}"/></style:style>`).join('')}<style:style style:name="Quotations" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-left="1cm" fo:border-left="1.5pt solid #aaaaaa" fo:padding-left="0.3cm"/><style:text-properties fo:font-style="italic" fo:color="#555555"/></style:style><style:style style:name="Preformatted_20_Text" style:display-name="Preformatted Text" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-bottom="0cm" fo:background-color="#f2f2f2"/><style:text-properties style:font-name="Consolas" fo:font-family="Consolas" fo:font-size="9.5pt"/></style:style><text:list-style style:name="List_20_1" style:display-name="List 1">${[1, 2, 3, 4, 5, 6, 7].map(n => `<text:list-level-style-bullet text:level="${n}" text:bullet-char="${['•', '◦', '▪'][(n - 1) % 3]}"><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" fo:text-indent="-0.4cm" fo:margin-left="${(n * 0.8).toFixed(1)}cm"/></style:list-level-properties></text:list-level-style-bullet>`).join('')}</text:list-style><text:list-style style:name="Numbering_20_123" style:display-name="Numbering 123">${[1, 2, 3, 4, 5, 6, 7].map(n => `<text:list-level-style-number text:level="${n}" style:num-suffix="." style:num-format="1"><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" fo:text-indent="-0.5cm" fo:margin-left="${(n * 0.9).toFixed(1)}cm"/></style:list-level-properties></text:list-level-style-number>`).join('')}</text:list-style>`;
  const contenu = `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-content ${NS} office:version="1.3"><office:automatic-styles>${autos}</office:automatic-styles><office:body><office:text>${corps || '<text:p/>'}</office:text></office:body></office:document-content>`;
  return paquet('application/vnd.oasis.opendocument.text', contenu, styles, images);
}
