// Graphiques Excel natifs (01/12/2026) : un classeur.yaml peut demander des graphiques, écrits en vrais graphiques
// Excel (DrawingML), liés aux cellules : ils se mettent à jour quand les données changent, dans Excel comme dans
// LibreOffice. Valeurs déjà calculées mises en cache (l'aperçu et le rendu de contrôle les montrent tout de suite).
//   graphiques:
//     - type: colonnes          # colonnes (défaut), barres (horizontales), lignes, aires, secteurs, nuage
//       titre: Ventes par mois
//       categories: A2:A13      # étiquettes (ou X pour un nuage) ; « Autre feuille!A2:A13 » accepté
//       series:                 # une ou plusieurs ; « nom » = texte ou cellule (B1)
//         - { nom: B1, valeurs: B2:B13 }
//         - { nom: Objectif, valeurs: C2:C13, couleur: "E07A2F" }
//       position: E2            # coin haut gauche (défaut : à droite des données)
//       largeur: 8              # en colonnes (défaut 8)
//       hauteur: 16             # en lignes (défaut 16)
//       empile: false           # colonnes / barres / aires empilées
import { decouperRef, ref, colLettres, estErr } from './bureautique-formules.mjs';
import { xmlEsc } from './bureautique-zip.mjs';

export const TYPES_GRAPHIQUES = ['colonnes', 'barres', 'lignes', 'aires', 'secteurs', 'nuage'];
export const PALETTE = ['1F4E79', 'E07A2F', '2E8B57', '8E44AD', 'C0392B', '7F8C8D', 'D4A017', '17A2B8'];
const MAX_GRAPHIQUES = 20, MAX_POINTS = 2000;
const NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart', NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';

// « B2:B13 » ou « Feuille!B2:B13 » / « 'Ma feuille'!B2:B13 » → { feuille, c1, l1, c2, l2 } ; null si illisible.
export function plage(texte, feuilleCourante) {
  const m = String(texte ?? '').trim().match(/^(?:(?:'((?:[^']|'')+)'|([^!]+))!)?\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/i);
  if (!m) return null;
  const a = decouperRef(`${m[3].toUpperCase()}${m[4]}`), b = m[5] ? decouperRef(`${m[5].toUpperCase()}${m[6]}`) : a;
  if (!a || !b) return null;
  return { feuille: (m[1] ? m[1].replace(/''/g, "'") : m[2]) || feuilleCourante, c1: Math.min(a.c, b.c), l1: Math.min(a.l, b.l), c2: Math.max(a.c, b.c), l2: Math.max(a.l, b.l) };
}
const absolue = p => `'${p.feuille.replace(/'/g, "''")}'!$${colLettres(p.c1)}$${p.l1}${p.c1 === p.c2 && p.l1 === p.l2 ? '' : `:$${colLettres(p.c2)}$${p.l2}`}`;
const cellulesDe = p => { const out = []; for (let l = p.l1; l <= p.l2; l++) for (let c = p.c1; c <= p.c2; c++) out.push(ref(c, l)); return out.slice(0, MAX_POINTS); };

/** Description YAML → graphiques validés (erreurs explicites, pour que l'agent corrige). */
export function graphiquesDepuisDescription(liste, nomFeuille, nbColonnes = 1) {
  if (liste == null) return [];
  if (!Array.isArray(liste)) throw new Error(`feuille « ${nomFeuille} » : « graphiques » doit être une liste`);
  if (liste.length > MAX_GRAPHIQUES) throw new Error(`feuille « ${nomFeuille} » : ${MAX_GRAPHIQUES} graphiques au plus`);
  return liste.map((g, i) => {
    const ici = `graphique ${i + 1} de « ${nomFeuille} »`;
    if (!g || typeof g !== 'object') throw new Error(`${ici} : description attendue`);
    const type = String(g.type || 'colonnes').toLowerCase().replace(/^(barre|histogramme|column|bar)s?$/, m => (/^(barre|bar)/.test(m) ? 'barres' : 'colonnes')).replace(/^(ligne|courbe|line)s?$/, 'lignes').replace(/^(camembert|pie|secteur)s?$/, 'secteurs').replace(/^(aire|area)s?$/, 'aires').replace(/^(scatter|nuages?|points?)$/, 'nuage');
    if (!TYPES_GRAPHIQUES.includes(type)) throw new Error(`${ici} : type parmi ${TYPES_GRAPHIQUES.join(', ')}`);
    const categories = g.categories != null ? plage(g.categories, nomFeuille) : null;
    if (g.categories != null && !categories) throw new Error(`${ici} : « categories » illisible (ex. A2:A13)`);
    const series = (Array.isArray(g.series) ? g.series : g.valeurs ? [{ valeurs: g.valeurs, nom: g.nom }] : []).map((s, k) => {
      const valeurs = plage(s?.valeurs, nomFeuille);
      if (!valeurs) throw new Error(`${ici}, série ${k + 1} : « valeurs » illisible (ex. B2:B13)`);
      const nomRef = typeof s.nom === 'string' && /^(?:[^!]+!)?\$?[A-Z]{1,3}\$?\d+$/i.test(s.nom.trim()) ? plage(s.nom, nomFeuille) : null;
      const couleur = /^#?[0-9a-f]{6}$/i.test(String(s.couleur || '')) ? String(s.couleur).replace('#', '').toUpperCase() : PALETTE[k % PALETTE.length];
      return { valeurs, nomRef, nom: nomRef ? null : (s.nom != null ? String(s.nom).slice(0, 120) : `Série ${k + 1}`), couleur };
    });
    if (!series.length) throw new Error(`${ici} : au moins une série (series: [{ valeurs: B2:B13 }])`);
    if (series.length > 12) throw new Error(`${ici} : 12 séries au plus`);
    const pos = g.position ? decouperRef(String(g.position).toUpperCase()) : null;
    if (g.position && !pos) throw new Error(`${ici} : « position » est une cellule (ex. E2)`);
    const decalage = i * 18;
    return {
      type, titre: g.titre != null ? String(g.titre).slice(0, 200) : null, categories, series,
      position: pos || { c: nbColonnes + 2, l: 2 + decalage },
      largeur: Math.min(Math.max(Number(g.largeur) || 8, 3), 30), hauteur: Math.min(Math.max(Number(g.hauteur) || 16, 6), 60),
      empile: !!g.empile, legende: g.legende !== false,
      axe_x: g.axe_x != null ? String(g.axe_x).slice(0, 120) : null, axe_y: g.axe_y != null ? String(g.axe_y).slice(0, 120) : null,
    };
  });
}

// Valeur affichée d'une cellule du modèle (formule calculée ou valeur).
const valeur = (modele, feuille, k) => { const f = modele.feuilles.find(x => x.nom === feuille); const x = f?.cellules.get(k); if (!x) return null; const v = x.f ? x.calc : x.v; return estErr(v) ? null : v; };
const cacheNombres = (modele, p) => { const ks = cellulesDe(p); return `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${ks.length}"/>${ks.map((k, i) => { const v = valeur(modele, p.feuille, k); return typeof v === 'number' && Number.isFinite(v) ? `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>` : ''; }).join('')}</c:numCache>`; };
const cacheTextes = (modele, p) => { const ks = cellulesDe(p); return `<c:strCache><c:ptCount val="${ks.length}"/>${ks.map((k, i) => { const v = valeur(modele, p.feuille, k); return v == null ? '' : `<c:pt idx="${i}"><c:v>${xmlEsc(String(v))}</c:v></c:pt>`; }).join('')}</c:strCache>`; };
const texteRiche = (t, sz = 1200, b = true) => `<c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${sz}" b="${b ? 1 : 0}"/></a:pPr><a:r><a:rPr lang="fr-FR" sz="${sz}" b="${b ? 1 : 0}"><a:solidFill><a:srgbClr val="1D2129"/></a:solidFill></a:rPr><a:t>${xmlEsc(t)}</a:t></a:r></a:p></c:rich></c:tx>`;
const plein = c => `<a:solidFill><a:srgbClr val="${c}"/></a:solidFill>`;
const ticks = '<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>';
const ticksBas = '<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/>'; // étiquettes en bas même avec des valeurs négatives
const policeAxe = '<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"><a:solidFill><a:srgbClr val="5B6472"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="fr-FR"/></a:p></c:txPr>';

/** XML d'un graphique (c:chartSpace). */
export function xmlGraphique(modele, g) {
  const nuage = g.type === 'nuage', secteurs = g.type === 'secteurs';
  const ser = g.series.map((s, k) => {
    const tx = s.nomRef ? `<c:tx><c:strRef><c:f>${xmlEsc(absolue(s.nomRef))}</c:f>${cacheTextes(modele, s.nomRef)}</c:strRef></c:tx>` : `<c:tx><c:v>${xmlEsc(s.nom)}</c:v></c:tx>`;
    const cat = g.categories ? (nuage
      ? `<c:xVal><c:numRef><c:f>${xmlEsc(absolue(g.categories))}</c:f>${cacheNombres(modele, g.categories)}</c:numRef></c:xVal>`
      : `<c:cat><c:strRef><c:f>${xmlEsc(absolue(g.categories))}</c:f>${cacheTextes(modele, g.categories)}</c:strRef></c:cat>`) : '';
    const val = `<c:${nuage ? 'yVal' : 'val'}><c:numRef><c:f>${xmlEsc(absolue(s.valeurs))}</c:f>${cacheNombres(modele, s.valeurs)}</c:numRef></c:${nuage ? 'yVal' : 'val'}>`;
    const tete = `<c:idx val="${k}"/><c:order val="${k}"/>${tx}`;
    if (secteurs) {
      const n = cellulesDe(s.valeurs).length;
      const pts = Array.from({ length: n }, (_, i) => `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/><c:spPr>${plein(PALETTE[i % PALETTE.length])}<a:ln w="12700">${plein('FFFFFF')}</a:ln></c:spPr></c:dPt>`).join('');
      return `<c:ser>${tete}${pts}<c:dLbls><c:numFmt formatCode="0%" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1000" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="fr-FR"/></a:p></c:txPr><c:dLblPos val="ctr"/><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/><c:showLeaderLines val="1"/></c:dLbls>${cat}${val}</c:ser>`;
    }
    if (g.type === 'lignes' || nuage) return `<c:ser>${tete}<c:spPr><a:ln w="28575" cap="rnd">${plein(s.couleur)}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="${nuage ? 'circle' : 'none'}"/>${nuage ? `<c:size val="6"/><c:spPr>${plein(s.couleur)}</c:spPr>` : ''}</c:marker>${cat}${val}<c:smooth val="0"/></c:ser>`;
    if (g.type === 'aires') return `<c:ser>${tete}<c:spPr><a:solidFill><a:srgbClr val="${s.couleur}"><a:alpha val="70000"/></a:srgbClr></a:solidFill></c:spPr>${cat}${val}</c:ser>`;
    return `<c:ser>${tete}<c:spPr>${plein(s.couleur)}</c:spPr><c:invertIfNegative val="0"/>${cat}${val}</c:ser>`;
  }).join('');
  const ax = '<c:axId val="50010"/><c:axId val="50020"/>';
  const grouping = g.empile ? 'stacked' : (g.type === 'lignes' || g.type === 'aires' ? 'standard' : 'clustered');
  let trace;
  if (secteurs) trace = `<c:pieChart><c:varyColors val="1"/>${ser}<c:firstSliceAng val="0"/></c:pieChart>`;
  else if (nuage) trace = `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${ser.replace(/<a:ln w="28575" cap="rnd">[\s\S]*?<\/a:ln>/g, '<a:ln w="19050"><a:noFill/></a:ln>')}${ax}</c:scatterChart>`;
  else if (g.type === 'lignes') trace = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/>${ax}</c:lineChart>`;
  else if (g.type === 'aires') trace = `<c:areaChart><c:grouping val="${grouping}"/><c:varyColors val="0"/>${ser}${ax}</c:areaChart>`;
  else trace = `<c:barChart><c:barDir val="${g.type === 'barres' ? 'bar' : 'col'}"/><c:grouping val="${grouping}"/><c:varyColors val="0"/>${ser}<c:gapWidth val="70"/>${g.empile ? '<c:overlap val="100"/>' : ''}${ax}</c:barChart>`;
  const titreAxe = t => (t ? `<c:title>${texteRiche(t, 900, false)}<c:overlay val="0"/></c:title>` : '');
  const grille = `<c:majorGridlines><c:spPr><a:ln w="6350">${plein('E1E4E8')}</a:ln></c:spPr></c:majorGridlines>`;
  const sansTrait = '<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>';
  const traitAxe = `<c:spPr><a:ln w="9525">${plein('BFC5CE')}</a:ln></c:spPr>`;
  const horizontal = g.type === 'barres';
  const axes = secteurs ? '' : nuage
    ? `<c:valAx><c:axId val="50010"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>${titreAxe(g.axe_x)}<c:numFmt formatCode="General" sourceLinked="1"/>${ticks}${traitAxe}${policeAxe}<c:crossAx val="50020"/><c:crosses val="autoZero"/><c:crossBetween val="midCat"/></c:valAx><c:valAx><c:axId val="50020"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>${grille}${titreAxe(g.axe_y)}<c:numFmt formatCode="General" sourceLinked="1"/>${ticks}${sansTrait}${policeAxe}<c:crossAx val="50010"/><c:crosses val="autoZero"/><c:crossBetween val="midCat"/></c:valAx>`
    : `<c:catAx><c:axId val="50010"/><c:scaling><c:orientation val="${horizontal ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${horizontal ? 'l' : 'b'}"/>${titreAxe(g.axe_x)}<c:numFmt formatCode="General" sourceLinked="1"/>${ticksBas}${traitAxe}${policeAxe}<c:crossAx val="50020"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx><c:valAx><c:axId val="50020"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${horizontal ? 't' : 'l'}"/>${grille}${titreAxe(g.axe_y)}<c:numFmt formatCode="General" sourceLinked="1"/>${ticks}${sansTrait}${policeAxe}<c:crossAx val="50010"/><c:crosses val="${horizontal ? 'max' : 'autoZero'}"/><c:crossBetween val="between"/></c:valAx>`;
  const legende = g.legende && (secteurs || g.series.length > 1) ? `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${policeAxe}</c:legend>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="${NS_C}" xmlns:a="${NS_A}" xmlns:r="${NS_R}"><c:lang val="fr-FR"/><c:roundedCorners val="0"/><c:chart>${g.titre ? `<c:title>${texteRiche(g.titre)}<c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>` : '<c:autoTitleDeleted val="1"/>'}<c:plotArea><c:layout/>${trace}${axes}<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:plotArea>${legende}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr>${plein('FFFFFF')}<a:ln w="9525">${plein('E1E4E8')}</a:ln></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr><a:latin typeface="Calibri"/></a:defRPr></a:pPr><a:endParaRPr lang="fr-FR"/></a:p></c:txPr></c:chartSpace>`;
}

/**
 * Parties du paquet xlsx pour les graphiques de toutes les feuilles.
 * Rend { fichiers: [{ nom, donnees }], dessins: Map(indexFeuille → rId à mettre dans <drawing r:id>), types: [Override…] }.
 */
export function partiesGraphiques(modele) {
  const fichiers = [], dessins = new Map(), types = [];
  let numGraphique = 0, numDessin = 0;
  modele.feuilles.forEach((f, n) => {
    const gs = f.graphiques || [];
    if (!gs.length) return;
    numDessin++;
    const ancres = [], relsDessin = [];
    gs.forEach((g, i) => {
      numGraphique++;
      fichiers.push({ nom: `xl/charts/chart${numGraphique}.xml`, donnees: xmlGraphique(modele, g) });
      types.push(`<Override PartName="/xl/charts/chart${numGraphique}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`);
      relsDessin.push(`<Relationship Id="rId${i + 1}" Type="${NS_R}/chart" Target="../charts/chart${numGraphique}.xml"/>`);
      const c0 = g.position.c - 1, l0 = g.position.l - 1;
      ancres.push(`<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${c0}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${l0}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${c0 + g.largeur}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${l0 + g.hauteur}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="${xmlEsc(g.titre || `Graphique ${i + 1}`)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${NS_C}"><c:chart xmlns:c="${NS_C}" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`);
    });
    fichiers.push({ nom: `xl/drawings/drawing${numDessin}.xml`, donnees: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="${NS_XDR}" xmlns:a="${NS_A}" xmlns:r="${NS_R}">${ancres.join('')}</xdr:wsDr>` });
    fichiers.push({ nom: `xl/drawings/_rels/drawing${numDessin}.xml.rels`, donnees: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relsDessin.join('')}</Relationships>` });
    fichiers.push({ nom: `xl/worksheets/_rels/sheet${n + 1}.xml.rels`, donnees: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdDessin1" Type="${NS_R}/drawing" Target="../drawings/drawing${numDessin}.xml"/></Relationships>` });
    types.push(`<Override PartName="/xl/drawings/drawing${numDessin}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
    dessins.set(n, 'rIdDessin1');
  });
  return { fichiers, dessins, types };
}

/** Erreurs de formules d'un classeur calculé : [{ cellule: 'Feuille!B4', erreur: '#DIV/0!', formule }]. */
export function erreursFormules(modele, max = 50) {
  const out = [];
  for (const f of modele.feuilles) for (const [k, x] of f.cellules) {
    const v = x.f ? x.calc : x.v;
    if (estErr(v)) { out.push({ cellule: `${f.nom}!${k}`, erreur: v.err, ...(x.f ? { formule: `=${x.f}` } : {}) }); if (out.length >= max) return out; }
  }
  return out;
}
