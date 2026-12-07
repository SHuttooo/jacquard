// Classeurs : vrai .xlsx (Office Open XML) écrit et lu sans dépendance, Excel XML 2003 et CSV lus et convertis.
// Modèle commun : { feuilles: [{ nom, cellules: Map('A1' → { v, f, s }), colonnes: [ , { largeur }], hauteurs: { 1: 22 },
//   figer: { l, c }, fusions: ['A1:C1'], filtre: 'A1:K1', masquee }] } — v : nombre | texte | booléen | null | { err } ;
//   f : formule sans « = » (notation A1, noms anglais) ; s : style { gras, italique, souligne, taille, couleur, fond, format,
//   aligne, retour, bordures: { haut, bas, gauche, droite } }.
// Les formules sont calculées à l'écriture (valeurs en cache, lisibles partout) et Excel recalcule à l'ouverture.
import { lireZip, ecrireZip, xmlEsc, xmlTexte, attr } from './bureautique-zip.mjs';
import { graphiquesDepuisDescription, partiesGraphiques } from './bureautique-graphiques.mjs';
import { creerCalcul, r1c1VersA1, colLettres, colIndex, decouperRef, ref, isoVersSerie, FORMATS_INTEGRES, estFormatDate, formaterNombre, estErr, texteGeneral, dateVersSerie } from './bureautique-formules.mjs';

export const MAX_CELLULES = 400000;
// Formats nommés (pour les agents) → code de format Excel.
export const FORMATS_NOMMES = {
  monnaie: '#,##0.00\\ "€"', euro: '#,##0.00\\ "€"', euros: '#,##0.00\\ "€"', 'monnaie0': '#,##0\\ "€"', dollar: '"$"#,##0.00',
  date: 'dd/mm/yyyy', date_heure: 'dd/mm/yyyy hh:mm', heure: 'hh:mm', mois: 'mmmm yyyy', mois_court: 'mmm yyyy', annee: 'yyyy',
  pourcent: '0%', pourcentage: '0.0%', pourcent1: '0.0%', pourcent2: '0.00%', entier: '0', nombre: '#,##0.##', decimal: '#,##0.00', milliers: '#,##0', texte: '@',
};
const formatDe = f => (f == null ? null : FORMATS_NOMMES[String(f).toLowerCase()] || String(f));
const couleur = c => { const s = String(c || '').replace(/^#/, '').toUpperCase(); return /^[0-9A-F]{6}$/.test(s) ? s : /^[0-9A-F]{8}$/.test(s) ? s.slice(2) : /^[0-9A-F]{3}$/.test(s) ? s.split('').map(x => x + x).join('') : null; };

// Fonctions françaises et « ; » d'une formule écrite à la main → forme du fichier (anglais, « , »). Préfixes _xlfn. des
// fonctions récentes (sans quoi Excel affiche #NOM?).
const FR_EN = { SOMME: 'SUM', MOYENNE: 'AVERAGE', NB: 'COUNT', NBVAL: 'COUNTA', 'NB.VIDE': 'COUNTBLANK', SOMMEPROD: 'SUMPRODUCT', 'SOMME.SI': 'SUMIF', 'SOMME.SI.ENS': 'SUMIFS', 'NB.SI': 'COUNTIF', 'NB.SI.ENS': 'COUNTIFS', 'MOYENNE.SI': 'AVERAGEIF', SI: 'IF', SIERREUR: 'IFERROR', 'SI.CONDITIONS': 'IFS', ET: 'AND', OU: 'OR', NON: 'NOT', ARRONDI: 'ROUND', 'ARRONDI.SUP': 'ROUNDUP', 'ARRONDI.INF': 'ROUNDDOWN', ENT: 'INT', TRONQUE: 'TRUNC', ANNEE: 'YEAR', MOIS: 'MONTH', JOUR: 'DAY', AUJOURDHUI: 'TODAY', MAINTENANT: 'NOW', 'MOIS.DECALER': 'EDATE', 'FIN.MOIS': 'EOMONTH', DATE: 'DATE', CONCATENER: 'CONCATENATE', GAUCHE: 'LEFT', DROITE: 'RIGHT', STXT: 'MID', NBCAR: 'LEN', MAJUSCULE: 'UPPER', MINUSCULE: 'LOWER', SUPPRESPACE: 'TRIM', CNUM: 'VALUE', TEXTE: 'TEXT', RECHERCHEV: 'VLOOKUP', RECHERCHEH: 'HLOOKUP', RECHERCHEX: 'XLOOKUP', EQUIV: 'MATCH', INDEX: 'INDEX', ESTVIDE: 'ISBLANK', ESTNUM: 'ISNUMBER', ESTTEXTE: 'ISTEXT', ESTERREUR: 'ISERROR', PRODUIT: 'PRODUCT', RACINE: 'SQRT', PLAFOND: 'CEILING', PLANCHER: 'FLOOR', CHOISIR: 'CHOOSE', 'MAX.SI.ENS': 'MAXIFS', 'MIN.SI.ENS': 'MINIFS', JOURS: 'DAYS', 'JOINDRE.TEXTE': 'TEXTJOIN', CONCAT: 'CONCAT', ABS: 'ABS', MAX: 'MAX', MIN: 'MIN' };
const XLFN = new Set(['IFS', 'SWITCH', 'XLOOKUP', 'CONCAT', 'TEXTJOIN', 'MAXIFS', 'MINIFS', 'DAYS', 'IFNA']);
const horsChaines = (f, fn) => String(f).split(/("(?:[^"]|"")*")/).map((p, i) => (i % 2 ? p : fn(p))).join('');
export function normaliserFormule(f) {
  let s = String(f ?? '').trim().replace(/^=/, '');
  s = horsChaines(s, p => p.replace(/;/g, ',').replace(/(?<![\w.])([A-Za-zÀ-ÿ][\w.À-ÿ]*)\s*\(/g, (m, nom) => { const u = nom.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); const en = FR_EN[u] || u.replace(/^_XLFN\./, ''); return `${en}(`; }));
  return s;
}
const versFichier = f => horsChaines(f, p => p.replace(/(?<![\w.])([A-Z][A-Z0-9.]*)\(/g, (m, nom) => (XLFN.has(nom) ? `_xlfn.${nom}(` : m)));
const depuisFichier = f => String(f || '').replace(/_xl(fn|udf)\./gi, '');

// ---------- Description JSON (agents) → modèle ----------
// feuille : { nom, entete: true|false, colonnes: [{ largeur, format }], lignes: [[cellule…]], figer: { lignes, colonnes } | 'A2',
//   fusions: ['A1:C1'], filtre: true | 'A1:F1' } ; cellule : nombre, texte, booléen, null, "=FORMULE", ou objet
//   { v | valeur, f | formule, format, gras, italique, souligne, taille, couleur, fond, aligne, retour, bordure: 'haut'|'bas'|'tout' }.
export function modeleDepuisDescription(d) {
  const feuillesIn = Array.isArray(d?.feuilles) ? d.feuilles : Array.isArray(d?.onglets) ? d.onglets : null;
  if (!feuillesIn?.length) throw new Error('classeur : « feuilles » (liste d’onglets) obligatoire');
  if (feuillesIn.length > 100) throw new Error('trop d’onglets (100 au plus)');
  const vus = new Set(); let total = 0;
  const feuilles = feuillesIn.map((fe, k) => {
    let nom = String(fe.nom ?? fe.name ?? `Feuille${k + 1}`).replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || `Feuille${k + 1}`;
    if (vus.has(nom.toLowerCase())) nom = `${nom.slice(0, 27)} (${k + 1})`; vus.add(nom.toLowerCase());
    const cellules = new Map(), colonnes = [];
    const cols = Array.isArray(fe.colonnes) ? fe.colonnes : [];
    cols.forEach((c, i) => { if (c && typeof c === 'object') colonnes[i + 1] = { largeur: Number(c.largeur ?? c.width) || null, format: formatDe(c.format) }; else if (typeof c === 'number') colonnes[i + 1] = { largeur: c }; });
    const lignes = Array.isArray(fe.lignes) ? fe.lignes : Array.isArray(fe.rows) ? fe.rows : [];
    lignes.forEach((ligne, i) => {
      if (!Array.isArray(ligne)) return;
      ligne.forEach((x, j) => {
        if (x == null || x === '') return;
        if (++total > MAX_CELLULES) throw new Error(`trop de cellules (${MAX_CELLULES} au plus)`);
        const c = { v: null, f: null, s: {} };
        const o = x && typeof x === 'object' && !Array.isArray(x) ? x : { v: x };
        const val = o.formule ?? o.f ?? o.v ?? o.valeur ?? o.value ?? null;
        if (typeof val === 'string' && val.startsWith('=') && val.length > 1) c.f = normaliserFormule(val);
        else c.v = val;
        const fmt = formatDe(o.format) || colonnes[j + 1]?.format || null;
        if (typeof c.v === 'string' && (fmt && estFormatDate(fmt) || /^date/i.test(o.format || '')) && isoVersSerie(c.v) != null) c.v = isoVersSerie(c.v);
        else if (typeof c.v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.v) && isoVersSerie(c.v) != null) { c.v = isoVersSerie(c.v); c.s.format = fmt || FORMATS_NOMMES.date; }
        if (fmt) c.s.format = fmt;
        for (const [k2, k3] of [['gras', 'gras'], ['bold', 'gras'], ['italique', 'italique'], ['souligne', 'souligne'], ['retour', 'retour']]) if (o[k2]) c.s[k3] = true;
        if (o.taille) c.s.taille = Math.min(Math.max(Number(o.taille) || 11, 6), 72);
        if (couleur(o.couleur)) c.s.couleur = couleur(o.couleur);
        if (couleur(o.fond)) c.s.fond = couleur(o.fond);
        if (['gauche', 'centre', 'droite', 'left', 'center', 'right'].includes(o.aligne)) c.s.aligne = { gauche: 'left', centre: 'center', droite: 'right' }[o.aligne] || o.aligne;
        if (o.bordure) c.s.bordures = o.bordure === 'tout' ? { haut: 'fin', bas: 'fin', gauche: 'fin', droite: 'fin' } : { [o.bordure === 'haut' ? 'haut' : 'bas']: 'fin' };
        if (fe.entete === true && i === 0) { c.s.gras = true; c.s.bordures = { ...(c.s.bordures || {}), bas: 'moyen' }; c.s.fond = c.s.fond || 'E8EEF7'; }
        // Lignes alternées (« bandes: true ») : lecture plus facile des grands tableaux.
        else if (fe.bandes === true && i % 2 === (fe.entete === true ? 0 : 1) && !c.s.fond) c.s.fond = 'F4F6F9';
        cellules.set(ref(j + 1, i + 1), c);
      });
    });
    let figer = null;
    if (typeof fe.figer === 'string' && decouperRef(fe.figer)) { const p = decouperRef(fe.figer); figer = { l: p.l - 1, c: p.c - 1 }; }
    else if (fe.figer && typeof fe.figer === 'object') figer = { l: Number(fe.figer.lignes) || 0, c: Number(fe.figer.colonnes) || 0 };
    else if (fe.entete) figer = { l: 1, c: 0 };
    const larg = (Array.isArray(lignes[0]) ? lignes[0].length : 0);
    const filtre = fe.filtre === true && larg ? `A1:${colLettres(larg)}1` : typeof fe.filtre === 'string' ? fe.filtre : null;
    const graphiques = graphiquesDepuisDescription(fe.graphiques, nom, Math.max(larg, ...lignes.map(l => (Array.isArray(l) ? l.length : 0))));
    return { nom, cellules, colonnes, hauteurs: {}, figer, graphiques, fusions: (Array.isArray(fe.fusions) ? fe.fusions : []).filter(x => /^[A-Z]{1,3}\d+:[A-Z]{1,3}\d+$/i.test(x)).map(x => x.toUpperCase()), filtre, masquee: !!fe.masquee };
  });
  return { feuilles };
}

// ---------- Excel XML 2003 (SpreadsheetML) → modèle ----------
export const estExcelXml = t => /<\?mso-application[^>]*Excel\.Sheet/i.test(String(t).slice(0, 2000)) || (/urn:schemas-microsoft-com:office:spreadsheet/.test(String(t).slice(0, 5000)) && /<(?:ss:)?Workbook\b/.test(String(t).slice(0, 5000)));
const FORMATS_2003 = { 'General': 'General', 'General Number': 'General', 'General Date': 'dd/mm/yyyy hh:mm', 'Long Date': 'dddd d mmmm yyyy', 'Medium Date': 'd-mmm-yy', 'Short Date': 'dd/mm/yyyy', 'Long Time': 'hh:mm:ss', 'Medium Time': 'hh:mm', 'Short Time': 'hh:mm', 'Currency': '#,##0.00\\ "€"', 'Euro Currency': '#,##0.00\\ "€"', 'Fixed': '0.00', 'Standard': '#,##0.00', 'Percent': '0.00%', 'Scientific': '0.00E+00', '@': '@' };
const tag = n => `(?:ss:|x:)?${n}`;
export function modeleDepuisExcelXml(xml) {
  const s = String(xml);
  if (!estExcelXml(s)) throw new Error('ce fichier XML n’est pas un classeur Excel 2003 (SpreadsheetML)');
  // Styles (avec héritage ss:Parent).
  const bruts = new Map();
  for (const m of s.matchAll(new RegExp(`<${tag('Style')}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag('Style')}>)`, 'g'))) {
    const id = attr(m[1], 'ss:ID') || attr(m[1], 'ID'); if (!id) continue;
    const corps = m[2] || '', st = {}, parent = attr(m[1], 'ss:Parent');
    const font = corps.match(new RegExp(`<${tag('Font')}\\b([^>]*)`)); if (font) { if (attr(font[1], 'ss:Bold') === '1') st.gras = true; if (attr(font[1], 'ss:Italic') === '1') st.italique = true; if (attr(font[1], 'ss:Underline') && attr(font[1], 'ss:Underline') !== 'None') st.souligne = true; const sz = Number(attr(font[1], 'ss:Size')); if (sz) st.taille = sz; const co = couleur(attr(font[1], 'ss:Color')); if (co) st.couleur = co; }
    const inter = corps.match(new RegExp(`<${tag('Interior')}\\b([^>]*)`)); if (inter) { const co = couleur(attr(inter[1], 'ss:Color')); if (co && attr(inter[1], 'ss:Pattern') !== 'None') st.fond = co; }
    const nf = corps.match(new RegExp(`<${tag('NumberFormat')}\\b([^>]*)`)); if (nf) { const f = attr(nf[1], 'ss:Format'); if (f) st.format = FORMATS_2003[f] || f; }
    const al = corps.match(new RegExp(`<${tag('Alignment')}\\b([^>]*)`)); if (al) { const h = attr(al[1], 'ss:Horizontal'); if (/^(Left|Center|Right)$/.test(h || '')) st.aligne = h.toLowerCase(); if (attr(al[1], 'ss:WrapText') === '1') st.retour = true; }
    const bords = {}; for (const b of corps.matchAll(new RegExp(`<${tag('Border')}\\b([^>]*)`, 'g'))) { const pos = attr(b[1], 'ss:Position'), w = Number(attr(b[1], 'ss:Weight') || 1); const k = { Top: 'haut', Bottom: 'bas', Left: 'gauche', Right: 'droite' }[pos]; if (k && attr(b[1], 'ss:LineStyle') !== 'None') bords[k] = w >= 3 ? 'epais' : w === 2 ? 'moyen' : 'fin'; }
    if (Object.keys(bords).length) st.bordures = bords;
    bruts.set(id, { st, parent });
  }
  const styles = new Map();
  const styleDe = (id, prof = 0) => { if (!id || prof > 10) return {}; if (styles.has(id)) return styles.get(id); const b = bruts.get(id); if (!b) return {}; const r = { ...(b.parent ? styleDe(b.parent, prof + 1) : id !== 'Default' ? styleDe('Default', prof + 1) : {}), ...b.st }; styles.set(id, r); return r; };
  const base = styleDe('Default');
  const nettoyer = st => { const r = { ...st }; for (const k of Object.keys(base)) if (JSON.stringify(r[k]) === JSON.stringify(base[k])) delete r[k]; if (r.format === 'General') delete r.format; return r; };
  const feuilles = []; let total = 0;
  for (const w of s.matchAll(new RegExp(`<${tag('Worksheet')}\\b([^>]*)>([\\s\\S]*?)</${tag('Worksheet')}>`, 'g'))) {
    const nom = (attr(w[1], 'ss:Name') || `Feuille${feuilles.length + 1}`).slice(0, 31);
    const corps = w[2], cellules = new Map(), colonnes = [], hauteurs = {}, fusions = [];
    const table = (corps.match(new RegExp(`<${tag('Table')}\\b[^>]*>([\\s\\S]*?)</${tag('Table')}>`)) || [])[1] || '';
    let c = 0;
    for (const col of table.matchAll(new RegExp(`<${tag('Column')}\\b([^>]*?)/?>`, 'g'))) {
      const idx = Number(attr(col[1], 'ss:Index')); c = idx || c + 1;
      const larg = Number(attr(col[1], 'ss:Width')); const span = Number(attr(col[1], 'ss:Span')) || 0;
      for (let k = 0; k <= span; k++) if (larg) colonnes[c + k] = { largeur: Math.round((larg / 5.25) * 10) / 10 };
      c += span;
    }
    let l = 0;
    for (const r of table.matchAll(new RegExp(`<${tag('Row')}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag('Row')}>)`, 'g'))) {
      l = Number(attr(r[1], 'ss:Index')) || l + 1;
      const h = Number(attr(r[1], 'ss:Height')); if (h) hauteurs[l] = h;
      let k = 0;
      for (const ce of (r[2] || '').matchAll(new RegExp(`<${tag('Cell')}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag('Cell')}>)`, 'g'))) {
        k = Number(attr(ce[1], 'ss:Index')) || k + 1;
        if (++total > MAX_CELLULES) throw new Error('classeur trop gros');
        const st = nettoyer(styleDe(attr(ce[1], 'ss:StyleID')));
        const formule = attr(ce[1], 'ss:Formula');
        const data = (ce[2] || '').match(new RegExp(`<${tag('Data')}\\b([^>]*)>([\\s\\S]*?)</${tag('Data')}>`));
        let v = null;
        if (data) {
          const type = attr(data[1], 'ss:Type'), t = xmlTexte(data[2]);
          v = type === 'Number' ? Number(t) : type === 'DateTime' ? isoVersSerie(t) : type === 'Boolean' ? t === '1' : type === 'Error' ? { err: t } : t;
          if (type === 'DateTime' && !st.format) st.format = 'dd/mm/yyyy';
        }
        const ma = Number(attr(ce[1], 'ss:MergeAcross')) || 0, md = Number(attr(ce[1], 'ss:MergeDown')) || 0;
        if (ma || md) fusions.push(`${ref(k, l)}:${ref(k + ma, l + md)}`);
        if (formule || v != null || Object.keys(st).length) cellules.set(ref(k, l), { v: formule ? null : v, f: formule ? normaliserFormule(r1c1VersA1(formule.replace(/^=/, ''), l, k)) : null, s: st });
        k += ma;
      }
    }
    const opts = (corps.match(new RegExp(`<(?:x:)?WorksheetOptions\\b[^>]*>([\\s\\S]*?)</(?:x:)?WorksheetOptions>`)) || [])[1] || '';
    let figer = null;
    if (/<(?:x:)?FreezePanes\s*\/>/.test(opts)) { const sh = Number((opts.match(/<(?:x:)?SplitHorizontal>(\d+)</) || [])[1]) || 0, sv = Number((opts.match(/<(?:x:)?SplitVertical>(\d+)</) || [])[1]) || 0; if (sh || sv) figer = { l: sh, c: sv }; }
    const masquee = /<(?:x:)?Visible>SheetHidden</.test(opts);
    // Ligne d'en-tête (gras sur toute la 1re ligne) sans volets figés : on fige la 1re ligne, comme tout tableau de saisie.
    if (!figer) { const premiere = [...cellules.entries()].filter(([r]) => decouperRef(r).l === 1); if (premiere.length > 2 && premiere.every(([, x]) => x.s?.gras)) figer = { l: 1, c: 0 }; }
    feuilles.push({ nom, cellules, colonnes, hauteurs, figer, fusions, filtre: null, masquee });
  }
  if (!feuilles.length) throw new Error('aucune feuille dans ce classeur Excel XML');
  return { feuilles };
}

// ---------- CSV → modèle ----------
export function lireCsv(t) {
  t = String(t).replace(/^﻿/, '');
  const l1 = t.split(/\r?\n/)[0] || '';
  const nb = c => (l1.match(new RegExp(c === '\t' ? '\\t' : `\\${c}`, 'g')) || []).length;
  const sep = ['\t', ';', ','].sort((a, b) => nb(b) - nb(a))[0];
  const lignes = []; let ligne = [], cur = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; continue; }
    if (c === '"' && cur === '') { q = true; continue; }
    if (c === sep) { ligne.push(cur); cur = ''; continue; }
    if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; ligne.push(cur); lignes.push(ligne); ligne = []; cur = ''; continue; }
    cur += c;
  }
  if (cur !== '' || ligne.length) { ligne.push(cur); lignes.push(ligne); }
  return lignes.filter(l => l.some(x => x !== ''));
}
export function modeleDepuisCsv(t, nom = 'Feuille1') {
  const lignes = lireCsv(t);
  if (lignes.length * Math.max(1, ...lignes.map(l => l.length)) > MAX_CELLULES) throw new Error('CSV trop gros');
  const cellules = new Map();
  lignes.forEach((l, i) => l.forEach((x, j) => {
    let v = x, s = {};
    const n = x.trim().replace(/[\s  ]/g, '');
    if (i > 0 && /^-?\d+([.,]\d+)?$/.test(n)) v = Number(n.replace(',', '.'));
    else if (i > 0 && /^-?\d+([.,]\d+)?\s*€$/.test(x.trim().replace(/[\s  ](?=\d)/g, ''))) { v = Number(n.replace('€', '').replace(',', '.')); s.format = FORMATS_NOMMES.monnaie; }
    else if (i > 0 && /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(x.trim())) { const [d, m, a] = x.trim().split('/').map(Number); v = dateVersSerie(a, m, d); s.format = FORMATS_NOMMES.date; }
    else if (i > 0 && /^\d{4}-\d{2}-\d{2}$/.test(x.trim())) { v = isoVersSerie(x.trim()); s.format = FORMATS_NOMMES.date; }
    else if (typeof v === 'string' && v.startsWith('=')) v = "'" + v; // jamais de formule venue d'un CSV (injection de formule)
    if (i === 0 && lignes.length > 1) s = { gras: true, bordures: { bas: 'moyen' }, fond: 'E8EEF7' };
    if (v !== '') cellules.set(ref(j + 1, i + 1), { v, f: null, s });
  }));
  return { feuilles: [{ nom, cellules, colonnes: [], hauteurs: {}, figer: lignes.length > 1 ? { l: 1, c: 0 } : null, fusions: [], filtre: null, masquee: false }] };
}

// ---------- Calcul ----------
export function calculerModele(modele) {
  const calc = creerCalcul(modele);
  const r = calc.calculer();
  for (const f of modele.feuilles) { const m = r.valeurs.get(f.nom); for (const [k, v] of m || []) f.cellules.get(k).calc = v; }
  return r;
}

// ---------- Écriture .xlsx ----------
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', NSR = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const largeurAuto = (f, c) => { let m = 0; for (const [k, x] of f.cellules) { const p = decouperRef(k); if (p.c !== c) continue; const v = x.f ? x.calc : x.v; const t = typeof v === 'number' ? formaterNombre(v, x.s?.format || 'General') : texteGeneral(v); m = Math.max(m, ...String(t).split('\n').map(z => z.length)); } return Math.min(Math.max(m * 1.1 + 2, 8), 60); };
export function ecrireXlsx(modele, { titre = '', auteur = 'Jacquard' } = {}) {
  calculerModele(modele);
  const G = partiesGraphiques(modele); // graphiques natifs (bureautique-graphiques.mjs)
  const partages = [], idxPartage = new Map();
  const partage = t => { if (!idxPartage.has(t)) { idxPartage.set(t, partages.length); partages.push(t); } return idxPartage.get(t); };
  const polices = ['<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>'], fonds = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'], bords = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  const formats = new Map(), xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'], idxXf = new Map();
  const indice = (l, x) => { let i = l.indexOf(x); if (i < 0) { l.push(x); i = l.length - 1; } return i; };
  const STYLE_B = { fin: 'thin', moyen: 'medium', epais: 'thick' };
  const xfDe = s => {
    if (!s || !Object.keys(s).length) return 0;
    const cle = JSON.stringify(s); if (idxXf.has(cle)) return idxXf.get(cle);
    const police = (s.gras || s.italique || s.souligne || s.taille || s.couleur) ? indice(polices, `<font>${s.gras ? '<b/>' : ''}${s.italique ? '<i/>' : ''}${s.souligne ? '<u/>' : ''}<sz val="${s.taille || 11}"/>${s.couleur ? `<color rgb="FF${s.couleur}"/>` : ''}<name val="Calibri"/><family val="2"/></font>`) : 0;
    const fond = s.fond ? indice(fonds, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fond}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const b = s.bordures || {}; const bx = k => (b[k] ? `<${k === 'haut' ? 'top' : k === 'bas' ? 'bottom' : k === 'gauche' ? 'left' : 'right'} style="${STYLE_B[b[k]] || 'thin'}"><color auto="1"/></${k === 'haut' ? 'top' : k === 'bas' ? 'bottom' : k === 'gauche' ? 'left' : 'right'}>` : `<${k === 'haut' ? 'top' : k === 'bas' ? 'bottom' : k === 'gauche' ? 'left' : 'right'}/>`);
    const bord = Object.keys(b).length ? indice(bords, `<border>${bx('gauche')}${bx('droite')}${bx('haut')}${bx('bas')}<diagonal/></border>`) : 0;
    let nf = 0;
    if (s.format) { const integre = Object.entries(FORMATS_INTEGRES).find(([, v]) => v === s.format); if (integre && Number(integre[0]) < 50) nf = Number(integre[0]); else { if (!formats.has(s.format)) formats.set(s.format, 164 + formats.size); nf = formats.get(s.format); } }
    const al = s.aligne || s.retour ? `<alignment${s.aligne ? ` horizontal="${s.aligne}"` : ''}${s.retour ? ' wrapText="1" vertical="top"' : ''}/>` : '';
    const x = `<xf numFmtId="${nf}" fontId="${police}" fillId="${fond}" borderId="${bord}" xfId="0"${nf ? ' applyNumberFormat="1"' : ''}${police ? ' applyFont="1"' : ''}${fond ? ' applyFill="1"' : ''}${bord ? ' applyBorder="1"' : ''}${al ? ' applyAlignment="1">' + al + '</xf>' : '/>'}`;
    const i = xfs.length; xfs.push(x); idxXf.set(cle, i); return i;
  };
  const fichiers = [];
  const visibles = modele.feuilles.filter(f => !f.masquee);
  modele.feuilles.forEach((f, n) => {
    const refs = [...f.cellules.keys()].map(decouperRef);
    const maxL = Math.max(1, ...refs.map(p => p.l)), maxC = Math.max(1, ...refs.map(p => p.c));
    const parLigne = new Map(); for (const [k, x] of f.cellules) { const p = decouperRef(k); if (!parLigne.has(p.l)) parLigne.set(p.l, []); parLigne.get(p.l).push([p.c, k, x]); }
    const lignesXml = [...parLigne.keys()].sort((a, b) => a - b).map(l => {
      const cs = parLigne.get(l).sort((a, b) => a[0] - b[0]).map(([, k, x]) => {
        const s = xfDe(x.s), sa = s ? ` s="${s}"` : '';
        if (x.f) {
          const v = x.calc; const fx = `<f>${xmlEsc(versFichier(x.f))}</f>`;
          if (v == null) return `<c r="${k}"${sa}>${fx}</c>`;
          if (estErr(v)) return `<c r="${k}"${sa} t="e">${fx}<v>${xmlEsc(v.err)}</v></c>`;
          if (typeof v === 'boolean') return `<c r="${k}"${sa} t="b">${fx}<v>${v ? 1 : 0}</v></c>`;
          if (typeof v === 'string') return `<c r="${k}"${sa} t="str">${fx}<v>${xmlEsc(v)}</v></c>`;
          return `<c r="${k}"${sa}>${fx}<v>${Number.isFinite(v) ? v : 0}</v></c>`;
        }
        const v = x.v;
        if (v == null) return `<c r="${k}"${sa}/>`;
        if (typeof v === 'number') return `<c r="${k}"${sa}><v>${Number.isFinite(v) ? v : 0}</v></c>`;
        if (typeof v === 'boolean') return `<c r="${k}"${sa} t="b"><v>${v ? 1 : 0}</v></c>`;
        if (estErr(v)) return `<c r="${k}"${sa} t="e"><v>${xmlEsc(v.err)}</v></c>`;
        return `<c r="${k}"${sa} t="s"><v>${partage(String(v))}</v></c>`;
      }).join('');
      const h = f.hauteurs?.[l]; return `<row r="${l}"${h ? ` ht="${h}" customHeight="1"` : ''}>${cs}</row>`;
    }).join('');
    const cols = []; for (let c = 1; c <= maxC; c++) { const w = f.colonnes?.[c]?.largeur || largeurAuto(f, c); cols.push(`<col min="${c}" max="${c}" width="${Math.round(w * 100) / 100}" customWidth="1"/>`); }
    const fg = f.figer && (f.figer.l || f.figer.c) ? f.figer : null;
    const pane = fg ? `<pane${fg.c ? ` xSplit="${fg.c}"` : ''}${fg.l ? ` ySplit="${fg.l}"` : ''} topLeftCell="${ref(fg.c + 1, fg.l + 1)}" activePane="${fg.l && fg.c ? 'bottomRight' : fg.l ? 'bottomLeft' : 'topRight'}" state="frozen"/><selection pane="${fg.l && fg.c ? 'bottomRight' : fg.l ? 'bottomLeft' : 'topRight'}" activeCell="${ref(fg.c + 1, fg.l + 1)}" sqref="${ref(fg.c + 1, fg.l + 1)}"/>` : '';
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${NS}" xmlns:r="${NSR}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${ref(maxC, maxL)}"/><sheetViews><sheetView workbookViewId="0"${f === visibles[0] ? ' tabSelected="1"' : ''}>${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols.join('')}</cols><sheetData>${lignesXml}</sheetData>${f.filtre ? `<autoFilter ref="${xmlEsc(f.filtre)}"/>` : ''}${f.fusions?.length ? `<mergeCells count="${f.fusions.length}">${f.fusions.map(x => `<mergeCell ref="${xmlEsc(x)}"/>`).join('')}</mergeCells>` : ''}<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/>${G.dessins.has(n) ? `<drawing r:id="${G.dessins.get(n)}"/>` : ''}</worksheet>`;
    fichiers.push({ nom: `xl/worksheets/sheet${n + 1}.xml`, donnees: xml });
  });
  fichiers.push(...G.fichiers);
  const noms = modele.feuilles.map((f, n) => `<sheet name="${xmlEsc(f.nom)}" sheetId="${n + 1}"${f.masquee ? ' state="hidden"' : ''} r:id="rId${n + 1}"/>`).join('');
  const filtres = modele.feuilles.map((f, n) => (f.filtre ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${n}" hidden="1">'${xmlEsc(f.nom.replace(/'/g, "''"))}'!${f.filtre.split(':').map(x => { const p = decouperRef(x); return `$${colLettres(p.c)}$${p.l}`; }).join(':')}</definedName>` : '')).join('');
  const premiere = Math.max(0, modele.feuilles.indexOf(visibles[0]));
  fichiers.push({ nom: 'xl/workbook.xml', donnees: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="${NS}" xmlns:r="${NSR}"><bookViews><workbookView activeTab="${premiere}" firstSheet="0"/></bookViews><sheets>${noms}</sheets>${filtres ? `<definedNames>${filtres}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>` });
  const n = modele.feuilles.length;
  fichiers.push({ nom: 'xl/_rels/workbook.xml.rels', donnees: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${modele.feuilles.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NSR}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${n + 1}" Type="${NSR}/styles" Target="styles.xml"/><Relationship Id="rId${n + 2}" Type="${NSR}/sharedStrings" Target="sharedStrings.xml"/></Relationships>` });
  fichiers.push({ nom: 'xl/sharedStrings.xml', donnees: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="${NS}" count="${partages.length}" uniqueCount="${partages.length}">${partages.map(t => `<si><t xml:space="preserve">${xmlEsc(t)}</t></si>`).join('')}</sst>` });
  const nfs = [...formats.entries()].map(([c, i]) => `<numFmt numFmtId="${i}" formatCode="${xmlEsc(c)}"/>`).join('');
  fichiers.push({ nom: 'xl/styles.xml', donnees: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="${NS}">${nfs ? `<numFmts count="${formats.size}">${nfs}</numFmts>` : ''}<fonts count="${polices.length}">${polices.join('')}</fonts><fills count="${fonds.length}">${fonds.join('')}</fills><borders count="${bords.length}">${bords.join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>` });
  const date = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  fichiers.push({ nom: 'docProps/core.xml', donnees: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEsc(titre)}</dc:title><dc:creator>${xmlEsc(auteur)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${date}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${date}</dcterms:modified></cp:coreProperties>` });
  fichiers.push({ nom: 'docProps/app.xml', donnees: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Excel</Application></Properties>` });
  fichiers.push({ nom: '_rels/.rels', donnees: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${NSR}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${NSR}/extended-properties" Target="docProps/app.xml"/></Relationships>` });
  fichiers.unshift({ nom: '[Content_Types].xml', donnees: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${modele.feuilles.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}${G.types.join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>` });
  return ecrireZip(fichiers);
}

// ---------- Lecture .xlsx → modèle ----------
// Décale les références relatives d'une formule partagée (dl lignes, dc colonnes).
function decaler(f, dl, dc) {
  return horsChaines(f, p => p.replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(])/g, (m, a, c, b, l, i, s) => { if (/[A-Za-z_]/.test(s[i - 1] || '')) return m; const cc = a ? colIndex(c) : colIndex(c) + dc, ll = b ? Number(l) : Number(l) + dl; return cc < 1 || ll < 1 ? '#REF!' : `${a}${colLettres(cc)}${b}${ll}`; }));
}
export function lireXlsx(buf, { maxLignes = 5000, maxColonnes = 200 } = {}) {
  const z = lireZip(buf);
  const partages = [...z.texte('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => [...m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(t => xmlTexte(t[1])).join('') || xmlTexte(m[1].replace(/<rPh[\s\S]*?<\/rPh>/g, '')));
  // Styles.
  const st = z.texte('xl/styles.xml');
  const numFmts = new Map([...st.matchAll(/<numFmt\b([^>]*)\/?>/g)].map(m => [Number(attr(m[1], 'numFmtId')), attr(m[1], 'formatCode')]));
  const section = n => (st.match(new RegExp(`<${n}\\b[^>]*>([\\s\\S]*?)</${n}>`)) || [])[1] || '';
  const rgb = s => { const m = String(s || '').match(/rgb="([0-9A-Fa-f]{6,8})"/); return m ? couleur(m[1]) : null; };
  const polices = [...section('fonts').matchAll(/<font\b[^>]*?(?:\/>|>([\s\S]*?)<\/font>)/g)].map(m => { const c = m[1] || ''; return { gras: /<b(\s+val="(1|true)")?\s*\/>/.test(c), italique: /<i(\s+val="(1|true)")?\s*\/>/.test(c), souligne: /<u\b(?![^>]*val="none")/.test(c), taille: Number((c.match(/<sz val="([\d.]+)"/) || [])[1]) || 11, couleur: rgb((c.match(/<color\b[^>]*>/) || [])[0]) }; });
  const fonds = [...section('fills').matchAll(/<fill>([\s\S]*?)<\/fill>/g)].map(m => (/patternType="solid"/.test(m[1]) ? rgb((m[1].match(/<fgColor\b[^>]*>/) || [])[0]) : null));
  const bordsL = [...section('borders').matchAll(/<border\b[^>]*?(?:\/>|>([\s\S]*?)<\/border>)/g)].map(m => { const c = m[1] || ''; const o = {}; for (const [x, k] of [['top', 'haut'], ['bottom', 'bas'], ['left', 'gauche'], ['right', 'droite']]) { const s = (c.match(new RegExp(`<${x}\\b[^>]*style="(\\w+)"`)) || [])[1]; if (s) o[k] = /thick|double/.test(s) ? 'epais' : /medium/.test(s) ? 'moyen' : 'fin'; } return o; });
  const xfs = [...section('cellXfs').matchAll(/<xf\b([^>]*?)(?:\/>|>([\s\S]*?)<\/xf>)/g)].map(m => {
    const a = m[1], s = {}; const nf = Number(attr(a, 'numFmtId')) || 0;
    const f = numFmts.get(nf) || FORMATS_INTEGRES[nf]; if (f && f !== 'General') s.format = f;
    const p = polices[Number(attr(a, 'fontId')) || 0]; if (p) { if (p.gras) s.gras = true; if (p.italique) s.italique = true; if (p.souligne) s.souligne = true; if (p.taille && p.taille !== 11) s.taille = p.taille; if (p.couleur && p.couleur !== '000000') s.couleur = p.couleur; }
    const fo = fonds[Number(attr(a, 'fillId')) || 0]; if (fo) s.fond = fo;
    const b = bordsL[Number(attr(a, 'borderId')) || 0]; if (b && Object.keys(b).length) s.bordures = b;
    const al = (m[2] || '').match(/<alignment\b([^>]*)/); if (al) { const h = attr(al[1], 'horizontal'); if (/^(left|center|right)$/.test(h || '')) s.aligne = h; if (attr(al[1], 'wrapText') === '1') s.retour = true; }
    return s;
  });
  const classeur = z.texte('xl/workbook.xml'), liens = z.texte('xl/_rels/workbook.xml.rels');
  const cible = rid => { const m = [...liens.matchAll(/<Relationship\b([^>]*)\/?>/g)].find(x => attr(x[1], 'Id') === rid); const t = m ? attr(m[1], 'Target') : ''; return t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, ''); };
  const feuilles = [];
  for (const m of classeur.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    if (feuilles.length >= 100) break;
    const nom = attr(m[1], 'name') || `Feuille${feuilles.length + 1}`, rid = attr(m[1], 'r:id');
    const xml = z.texte(cible(rid));
    const cellules = new Map(), colonnes = [], hauteurs = {}, partagees = new Map();
    for (const c of xml.matchAll(/<col\b([^>]*)\/?>/g)) { const a = Number(attr(c[1], 'min')), b = Math.min(Number(attr(c[1], 'max')), maxColonnes), w = Number(attr(c[1], 'width')); if (w && attr(c[1], 'hidden') !== '1') for (let k = a; k <= b; k++) colonnes[k] = { largeur: w }; else if (attr(c[1], 'hidden') === '1') for (let k = a; k <= b; k++) colonnes[k] = { largeur: 0, masquee: true }; }
    let ln = 0;
    for (const r of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      ln = Number(attr(r[1], 'r')) || ln + 1; if (ln > maxLignes) break;
      const ht = Number(attr(r[1], 'ht')); if (ht && attr(r[1], 'customHeight') === '1') hauteurs[ln] = ht;
      let col = 0;
      for (const c of (r[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const a = c[1], corps = c[2] || '';
        const p = decouperRef(attr(a, 'r') || '') || { c: col + 1, l: ln }; col = p.c; if (p.c > maxColonnes) continue;
        const t = attr(a, 't'), s = xfs[Number(attr(a, 's')) || 0] || {};
        const vm = corps.match(/<v>([\s\S]*?)<\/v>/); let v = vm ? xmlTexte(vm[1]) : null;
        if (t === 's') v = partages[Number(v)] ?? '';
        else if (t === 'inlineStr') v = [...corps.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(x => xmlTexte(x[1])).join('');
        else if (t === 'b') v = v === '1';
        else if (t === 'e') v = v == null ? null : { err: v };
        else if (t === 'str') v = v ?? '';
        else if (t === 'd') { v = v == null ? null : isoVersSerie(v); }
        else if (v != null) v = Number(v);
        let f = null; const fm = corps.match(/<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/);
        if (fm) {
          const fa = fm[1]; const si = attr(fa, 'si');
          if (fm[2] != null && fm[2] !== '') { f = depuisFichier(xmlTexte(fm[2])); if (attr(fa, 't') === 'shared' && si != null) partagees.set(si, { f, l: p.l, c: p.c }); }
          else if (attr(fa, 't') === 'shared' && partagees.has(si)) { const b = partagees.get(si); f = decaler(b.f, p.l - b.l, p.c - b.c); }
        }
        if (v == null && !f && !Object.keys(s).length) continue;
        cellules.set(ref(p.c, p.l), { v: f ? null : v, f, s, calc: f ? v : undefined });
      }
    }
    const pane = xml.match(/<pane\b([^>]*)\/?>/); const figer = pane && attr(pane[1], 'state') === 'frozen' ? { l: Number(attr(pane[1], 'ySplit')) || 0, c: Number(attr(pane[1], 'xSplit')) || 0 } : null;
    const fusions = [...xml.matchAll(/<mergeCell ref="([A-Z]+\d+:[A-Z]+\d+)"/g)].map(x => x[1]);
    feuilles.push({ nom, cellules, colonnes, hauteurs, figer, fusions, filtre: (xml.match(/<autoFilter ref="([^"]+)"/) || [])[1] || null, masquee: /hidden/.test(attr(m[1], 'state') || '') });
  }
  if (!feuilles.length) throw new Error('aucune feuille dans ce classeur');
  return { feuilles };
}

// Complète les valeurs manquantes (formules sans valeur en cache) par le calcul de Jacquard ; garde celles du fichier.
export function completerCalculs(modele) {
  const manque = modele.feuilles.some(f => [...f.cellules.values()].some(x => x.f && (x.calc === undefined || x.calc === null)));
  if (!manque) return { calcule: false, erreurs: [] };
  const sauve = modele.feuilles.map(f => new Map([...f.cellules].filter(([, x]) => x.f && x.calc != null).map(([k, x]) => [k, x.calc])));
  const r = calculerModele(modele);
  modele.feuilles.forEach((f, i) => { for (const [k, v] of sauve[i]) f.cellules.get(k).calc = v; });
  return { calcule: true, erreurs: r.erreurs };
}

// Résumé pour relecture (agents, tests) : onglets, formules, erreurs, premières lignes affichées.
export function resumeClasseur(modele, { lignes = 6 } = {}) {
  return modele.feuilles.map(f => {
    const formules = [...f.cellules.values()].filter(x => x.f);
    const erreurs = [...f.cellules].filter(([, x]) => x.f && estErr(x.calc)).map(([k, x]) => `${k} : =${x.f} → ${x.calc.err}`);
    const refs = [...f.cellules.keys()].map(decouperRef);
    const maxL = Math.max(0, ...refs.map(p => p.l)), maxC = Math.max(0, ...refs.map(p => p.c));
    const apercu = [];
    for (let l = 1; l <= Math.min(maxL, lignes); l++) { const r = []; for (let c = 1; c <= Math.min(maxC, 12); c++) { const x = f.cellules.get(ref(c, l)); r.push(x ? afficherCellule(x) : ''); } apercu.push(r.join(' | ')); }
    return { onglet: f.nom, lignes: maxL, colonnes: maxC, formules: formules.length, figer: f.figer, erreurs: erreurs.slice(0, 20), apercu };
  });
}
export function afficherCellule(x) {
  const v = x.f ? x.calc : x.v;
  if (v == null) return '';
  if (typeof v === 'number') return formaterNombre(v, x.s?.format || 'General');
  return texteGeneral(v);
}
