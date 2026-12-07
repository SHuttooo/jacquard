// Bureautique de Jacquard (voir docs/bureautique.md). Les agents écrivent un FORMAT INTERNE ouvert, compact et lisible :
//   - classeur : « nom.classeur.json » (ou .classeur.yaml) — onglets, cellules, formules, formats ;
//   - document : Markdown enrichi « nom.md » ;
//   - présentation : « nom.diapos.md » (diapos séparées par « --- »).
// Ce module les CONVERTIT à la demande : xlsx / ods / csv / pdf, docx / odt / pdf, pptx / pdf ; et relit les fichiers
// existants (xlsx, Excel XML 2003, csv, docx, pptx) dans ces formats internes (« relire » pour un agent, aperçu pour
// l’utilisateur). Aucune écriture ici : l'appelant choisit et contrôle le chemin (dossier du projet, garde).
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, basename, extname, join, resolve, relative, isAbsolute } from 'node:path';
import { spawnSync } from 'node:child_process';
import YAML from 'yaml';
import { lireCsv, modeleDepuisDescription, modeleDepuisExcelXml, modeleDepuisCsv, estExcelXml, ecrireXlsx, lireXlsx, completerCalculs, calculerModele, resumeClasseur, afficherCellule, FORMATS_NOMMES } from './bureautique-xlsx.mjs';
import { blocsDepuisMd, lecteurImages, lecteurVideos, ecrireDocx, lireDocx, mdDepuisBlocs } from './bureautique-docx.mjs';
import { diaposDepuisMd, diaposDepuisDescription, disposer, ecrirePptx, lirePptx, mdDepuisDiapos } from './bureautique-pptx.mjs';
import { disposerDesign, descriptionDepuisMd, resumeControles } from './bureautique-diapos.mjs';
import { ecrireOds, ecrireOdt } from './bureautique-odf.mjs';
import { rendreClasseur, rendreDocument, rendrePresentation, CSS } from '../web/bureautique-rendu.js';
import { decouperRef, ref, colLettres, estErr, serieVersDate, estFormatDate } from './bureautique-formules.mjs';
import { MIME_IMAGE } from './bureautique-zip.mjs';
import { rendrePages, planche } from './rendu-pages.mjs';
import { lirePodcast, lireTexte, synthetiser, videoNarree } from './voix.mjs';
import { capturerPage, pdfDepuisPage } from './pages-html.mjs';
import { enTete, optionsDocument, principalTypst, paquetTypst, paquetTypstFichier, paquetLatex, appliquerGabaritWord, avecMetaPandoc } from './gabarits-documents.mjs';
import { erreursFormules } from './bureautique-graphiques.mjs';
import { santeAtelier, convertirAtelier, relireAtelier, apercuAtelier, paquetMarkdown } from './atelier.mjs';

export const MAX_SOURCE = 40 * 1024 * 1024;
export const FORMATS = {
  classeur: ['xlsx', 'ods', 'csv', 'pdf', 'classeur.json'],
  document: ['docx', 'odt', 'pdf', 'md', 'mp3'], // mp3 : lu à voix haute (server/voix.mjs)
  podcast: ['mp3', 'm4a', 'wav'], // « nom.podcast.md » : dialogue à deux voix (résumé audio)
  presentation: ['pptx', 'pdf', 'diapos.md', 'mp4'], // mp4 : résumé vidéo (diapos + notes lues)
  typst: ['pdf'],
  latex: ['pdf', 'docx', 'md'], // .tex compilé par latexmk dans l'atelier (pdf) ou traduit par Pandoc (docx, md)
  page: ['png', 'pdf'], // page interactive (.page.html, .html) : captures de contrôle ou impression (server/pages-html.mjs)
  etude: ['page.html'], // .quiz.json, .fiches.json, .carte.json → page interactive (modeles/pages/)
  pdf: ['md'],
};
export const MIME = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ods: 'application/vnd.oasis.opendocument.spreadsheet', odt: 'application/vnd.oasis.opendocument.text', pdf: 'application/pdf', csv: 'text/csv' };

// Genre d'un fichier d'après son nom (et, pour .xml, son contenu).
export const ANCIENS = { doc: 'docx', rtf: 'docx', odt: 'docx', xls: 'xlsx', ods: 'xlsx', ppt: 'pptx', odp: 'pptx' };
export function genreDe(nom, debut = '') {
  const n = String(nom).toLowerCase();
  if (/\.(quiz|fiches|carte)\.json$/.test(n)) return 'etude';
  const a = ANCIENS[n.split('.').pop()]; if (a) return genreDe(`x.${a}`);
  if (/\.podcast\.md$/.test(n)) return 'podcast';
  if (/\.typ$/.test(n)) return 'typst';
  if (/\.html?$/.test(n)) return 'page';
  if (/\.tex$/.test(n)) return 'latex';
  if (/\.classeur\.(json|ya?ml)$/.test(n) || /\.(xlsx|xlsm|csv|tsv)$/.test(n)) return 'classeur';
  if (/\.xml$/.test(n)) return estExcelXml(debut) ? 'classeur' : null;
  if (/\.diapos\.(md|ya?ml|json)$/.test(n) || /\.pptx$/.test(n)) return 'presentation';
  if (/\.(md|markdown|txt|docx)$/.test(n)) return 'document';
  if (/\.pdf$/.test(n)) return 'pdf';
  return null;
}
// Nom de sortie : « Comptes.xml » → « Comptes.xlsx », « plan.classeur.json » → « plan.xlsx », « cours.diapos.md » → « cours.pptx ».
export const nomSortie = (nom, format) => `${basename(nom).replace(/\.(classeur\.(json|ya?ml)|diapos\.(md|ya?ml|json))$/i, '').replace(/\.[^.]+$/, '')}.${format}`;
// Premier chemin libre (jamais d'écrasement) : « x.xlsx », puis « x (2).xlsx »…
export function cheminLibre(chemin) {
  if (!existsSync(chemin)) return chemin;
  const m = basename(chemin).match(/^(.*?)((?:\.classeur|\.diapos)?\.[^.]+)$/) || [null, basename(chemin), ''];
  for (let i = 2; i < 1000; i++) { const c = join(dirname(chemin), `${m[1]} (${i})${m[2]}`); if (!existsSync(c)) return c; }
  throw new Error('trop de fichiers du même nom');
}

// ---------- Lecture d'une source → { genre, modele | blocs | diapos } ----------
// racines : dossiers où les images citées par un Markdown peuvent être lues (jamais ailleurs, jamais d'URL).
export function lireSource(chemin, { racines = [dirname(chemin)], contenu = null } = {}) {
  const nom = basename(chemin), n = nom.toLowerCase();
  if (contenu == null) { const st = statSync(chemin); if (st.size > MAX_SOURCE) throw new Error('fichier trop gros (40 Mo au plus)'); }
  const buf = contenu != null ? (Buffer.isBuffer(contenu) ? contenu : Buffer.from(String(contenu))) : readFileSync(chemin);
  const texte = () => buf.toString('utf8');
  const images = lecteurImages(dirname(chemin), racines), videos = lecteurVideos(dirname(chemin), racines);
  if (/\.classeur\.(json|ya?ml)$/.test(n)) { let d; try { d = /json$/.test(n) ? JSON.parse(texte()) : YAML.parse(texte()); } catch (e) { throw new Error(`classeur illisible (${/json$/.test(n) ? 'JSON' : 'YAML'}) : ${e.message}`); } const m = modeleDepuisDescription(avecCsv(d, dirname(chemin), racines)); calculerModele(m); return { genre: 'classeur', modele: m, source: 'interne' }; }
  if (/\.(xlsx|xlsm)$/.test(n)) { const m = lireXlsx(buf); const c = completerCalculs(m); return { genre: 'classeur', modele: m, source: 'xlsx', calcule: c.calcule }; }
  if (/\.xml$/.test(n)) { const m = modeleDepuisExcelXml(texte()); calculerModele(m); return { genre: 'classeur', modele: m, source: 'excel-xml', calcule: true }; }
  if (/\.(csv|tsv)$/.test(n)) { const m = modeleDepuisCsv(texte(), nom.replace(/\.[^.]+$/, '').slice(0, 31)); calculerModele(m); return { genre: 'classeur', modele: m, source: 'csv' }; }
  // Présentations : un seul moteur mis en page (bureautique-diapos.mjs), pour .diapos.yaml comme pour .diapos.md.
  if (/\.diapos\.(ya?ml|json)$/.test(n)) { let d; try { d = /json$/.test(n) ? JSON.parse(texte()) : YAML.parse(texte()); } catch (e) { throw new Error(`présentation illisible (${/json$/.test(n) ? 'JSON' : 'YAML'}) : ${e.message}`); } const m = disposerDesign(d, { lireImage: images, lireVideo: videos }); return { genre: 'presentation', diapos: m, controles: m.controles, source: 'interne' }; }
  if (/\.diapos\.md$/.test(n)) { const m = disposerDesign(descriptionDepuisMd(texte()), { lireImage: images, lireVideo: videos }); return { genre: 'presentation', diapos: m, controles: m.controles, source: 'interne' }; }
  if (/\.pptx$/.test(n)) return { genre: 'presentation', diapos: lirePptx(buf), source: 'pptx' };
  if (/\.(md|markdown)$/.test(n)) return { genre: 'document', blocs: blocsDepuisMd(texte(), { lireImage: images }), source: 'interne' };
  if (/\.txt$/.test(n)) return { genre: 'document', blocs: texte().split(/\n\s*\n/).filter(x => x.trim()).map(p => ({ t: 'para', runs: [{ texte: p.trim() }] })), source: 'texte' };
  if (/\.docx$/.test(n)) return { genre: 'document', blocs: lireDocx(buf), source: 'docx' };
  throw new Error(`format non pris en charge pour la conversion : ${extname(nom) || nom}`);
}

// classeur.yaml + CSV : une feuille peut prendre ses lignes dans un CSV (« donnees: factures.csv », chemin relatif au
// classeur, dans les dossiers autorisés) et recevoir des formules par colonne (« formules: { G: '=E{n}*F{n}' } », {n} = ligne).
function avecCsv(d, dossier, racines) {
  if (!Array.isArray(d?.feuilles)) return d;
  return { ...d, feuilles: d.feuilles.map(fe => {
    if (!fe || typeof fe !== 'object') return fe;
    let lignes = Array.isArray(fe.lignes) ? fe.lignes : [];
    if (typeof fe.donnees === 'string') {
      const p = resolve(dossier, fe.donnees);
      if (!racines.some(r => { const x = relative(r, p); return x && !x.startsWith('..') && !isAbsolute(x); })) throw new Error(`données hors des dossiers autorisés : ${fe.donnees}`);
      if (!existsSync(p)) throw new Error(`fichier de données introuvable : ${fe.donnees}`);
      const csv = lireCsv(readFileSync(p, 'utf8')).map((l, i) => l.map(x => { const t = x.trim(); if (i === 0) return x; if (/^-?\d+([.,]\d+)?$/.test(t.replace(/[\s\u00a0\u202f]/g, ''))) return Number(t.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')); const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; return x; }));
      lignes = [...csv, ...lignes];
    }
    if (fe.formules && typeof fe.formules === 'object') {
      const ci = l => [...String(l).toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
      lignes = lignes.map(l => (Array.isArray(l) ? [...l] : l));
      for (let i = fe.entete === false ? 0 : 1; i < lignes.length; i++) for (const [col, f] of Object.entries(fe.formules)) { if (!/^[A-Z]{1,3}$/i.test(col)) continue; const j = ci(col) - 1; while (lignes[i].length < j) lignes[i].push(null); const fx = String(f).replace(/\{n\}/g, String(i + 1)); lignes[i][j] = { v: fx, ...(fe.colonnes?.[j]?.format ? { format: fe.colonnes[j].format } : {}) }; }
    }
    const { donnees, formules, ...reste } = fe;
    return { ...reste, lignes };
  }) };
}

// ---------- Description JSON directe (outil des agents) → source ----------
export function sourceDepuisDescription(type, d, { dossier, racines }) {
  const images = lecteurImages(dossier, racines), videos = lecteurVideos(dossier, racines);
  if (type === 'classeur') return { genre: 'classeur', modele: modeleDepuisDescription(d) };
  if (type === 'document') return { genre: 'document', blocs: blocsDepuisMd(typeof d === 'string' ? d : d?.markdown ?? '', { lireImage: images }) };
  if (type === 'presentation') {
    // Description d'agent : mises en page dessinées (mise_en_page) ou ancienne forme { titre, puces, image } traduite.
    const desc = typeof d === 'string' ? descriptionDepuisMd(d) : (d?.diapos || []).some(x => x?.mise_en_page) ? d : { theme: d?.theme?.nom || 'marine', pied: d?.pied, diapos: (d?.diapos || []).map((x, i) => ({ mise_en_page: x.image ? 'image_texte' : i === 0 && !x.puces?.length && !x.texte ? 'titre' : 'points', titre: x.titre, sous_titre: x.sous_titre, texte: x.texte, points: x.puces, image: x.image, notes: x.notes })) };
    const m = disposerDesign(desc, { lireImage: images, lireVideo: videos });
    return { genre: 'presentation', diapos: m, controles: m.controles };
  }
  throw new Error('type : classeur, document ou presentation');
}

// ---------- Export ----------
export async function exporter(src, format, { titre = '' } = {}) {
  const f = String(format || '').toLowerCase().replace(/^\./, '');
  if (!FORMATS[src.genre]?.includes(f)) throw new Error(`un ${src.genre === 'classeur' ? 'classeur' : src.genre === 'document' ? 'document' : 'présentation'} s’exporte en : ${(FORMATS[src.genre] || []).join(', ')}`);
  if (src.genre === 'classeur') {
    if (f === 'xlsx') return ecrireXlsx(src.modele, { titre });
    if (f === 'ods') return ecrireOds(src.modele);
    if (f === 'csv') return Buffer.from('﻿' + csvDe(src.modele.feuilles[0]), 'utf8');
    if (f === 'classeur.json') return Buffer.from(JSON.stringify(descriptionDe(src.modele), null, 1) + '\n', 'utf8');
    return pdfDepuisHtml(rendreClasseur(apercuClasseur(src.modele), { pourPdf: true }), { paysage: true });
  }
  if (src.genre === 'document') {
    if (f === 'docx') return ecrireDocx(src.blocs, { titre });
    if (f === 'odt') return ecrireOdt(src.blocs);
    if (f === 'md') return Buffer.from(mdDepuisBlocs(src.blocs), 'utf8');
    return pdfDepuisHtml(rendreDocument(avecSources(src.blocs)).replace('class="bt-page"', 'class="bt-page bt-imprime"'));
  }
  if (f === 'pptx') return ecrirePptx(src.diapos, { titre });
  if (f === 'diapos.md') return Buffer.from(mdDepuisDiapos(src.diapos), 'utf8');
  return pdfDepuisHtml(rendrePresentation(avecSourcesDiapos(src.diapos), { notes: false }), { diapos: src.diapos });
}
const csvDe = f => { const refs = [...f.cellules.keys()].map(decouperRef); const L = Math.max(0, ...refs.map(p => p.l)), C = Math.max(0, ...refs.map(p => p.c)); const out = []; for (let l = 1; l <= L; l++) { const r = []; for (let c = 1; c <= C; c++) { const x = f.cellules.get(ref(c, l)); let t = x ? afficherCellule(x) : ''; if (/[;"\n]/.test(t)) t = `"${t.replace(/"/g, '""')}"`; r.push(t); } out.push(r.join(';')); } return out.join('\r\n') + '\r\n'; };
// Modèle → description JSON (xlsx / Excel XML → .classeur.json : un agent peut alors le relire et le modifier).
const FORMATS_INV = Object.fromEntries(Object.entries(FORMATS_NOMMES).reverse().map(([k, v]) => [v, k]));
export function descriptionDe(m) {
  return { feuilles: m.feuilles.map(f => {
    const refs = [...f.cellules.keys()].map(decouperRef); const L = Math.max(0, ...refs.map(p => p.l)), C = Math.max(0, ...refs.map(p => p.c));
    const lignes = [];
    for (let l = 1; l <= L; l++) { const r = []; for (let c = 1; c <= C; c++) { const x = f.cellules.get(ref(c, l)); if (!x) { r.push(null); continue; } let v = x.f ? `=${x.f}` : x.v; if (estErr(v)) v = v.err; if (typeof v === 'number' && x.s?.format && estFormatDate(x.s.format)) { const d = serieVersDate(v); v = d.toISOString().slice(0, v % 1 ? 16 : 10); } const s = x.s || {}; const o = {}; if (s.format) o.format = FORMATS_INV[s.format] || s.format; for (const k of ['gras', 'italique', 'souligne', 'couleur', 'fond', 'retour', 'taille']) if (s[k]) o[k] = s[k]; if (s.aligne) o.aligne = { left: 'gauche', center: 'centre', right: 'droite' }[s.aligne]; if (s.bordures) o.bordure = Object.keys(s.bordures).length === 4 ? 'tout' : s.bordures.haut ? 'haut' : 'bas'; r.push(Object.keys(o).length ? { v, ...o } : v); } while (r.length && r.at(-1) == null) r.pop(); lignes.push(r); }
    const colonnes = Array.from({ length: C }, (_, j) => (f.colonnes?.[j + 1]?.largeur ? { largeur: Math.round(f.colonnes[j + 1].largeur * 10) / 10 } : {}));
    return { nom: f.nom, colonnes, ...(f.figer ? { figer: { lignes: f.figer.l, colonnes: f.figer.c } } : {}), ...(f.fusions?.length ? { fusions: f.fusions } : {}), ...(f.masquee ? { masquee: true } : {}), lignes };
  }) };
}
const dataUri = (d, type) => (MIME_IMAGE[type] ? `data:${MIME_IMAGE[type]};base64,${Buffer.from(d).toString('base64')}` : null);
const avecSources = blocs => { let total = 0; return blocs.map(b => { if (b.t !== 'image') return b; total += b.donnees?.length || 0; const { donnees, ...r } = b; return { ...r, src: total < 25e6 ? dataUri(donnees, b.type) : null }; }); };
const avecSourcesDiapos = m => { let total = 0; return { ...m, diapos: m.diapos.map(d => ({ ...d, elements: d.elements.map(e => { if (e.type !== 'image') return e; total += e.donnees?.length || 0; const { donnees, ...r } = e; return { ...r, src: total < 25e6 ? dataUri(donnees, e.format) : null }; }) })) }; };

// ---------- Aperçu (JSON pour web/bureautique-rendu.js) ----------
const styleCompact = s => { if (!s) return null; const o = {}; if (s.gras) o.g = 1; if (s.italique) o.i = 1; if (s.souligne) o.u = 1; if (s.couleur) o.c = s.couleur; if (s.fond) o.b = s.fond; if (s.aligne) o.a = s.aligne; if (s.retour) o.r = 1; if (s.taille && s.taille !== 11) o.t = s.taille; const b = s.bordures || {}; if (b.haut) o.bh = b.haut; if (b.bas) o.bb = b.bas; if (b.gauche) o.bg = b.gauche; if (b.droite) o.bd = b.droite; return Object.keys(o).length ? o : null; };
export function apercuClasseur(m, { maxLignes = 3000, maxColonnes = 100 } = {}) {
  return { type: 'classeur', feuilles: m.feuilles.map(f => {
    const refs = [...f.cellules.keys()].map(decouperRef); const L = Math.min(Math.max(0, ...refs.map(p => p.l)), maxLignes), C = Math.min(Math.max(0, ...refs.map(p => p.c)), maxColonnes);
    const lignes = [];
    for (let l = 1; l <= L; l++) { const r = []; for (let c = 1; c <= C; c++) { const x = f.cellules.get(ref(c, l)); if (!x) { r.push(null); continue; } const v = x.f ? x.calc : x.v; r.push({ t: afficherCellule(x), ...(x.f ? { f: x.f } : {}), ...(typeof v === 'number' ? { k: 'n' } : {}), ...(estErr(v) ? { e: 1 } : {}), ...(styleCompact(x.s) ? { s: styleCompact(x.s) } : {}) }); } lignes.push(r); }
    return { nom: f.nom, lignes, colonnes: Array.from({ length: C }, (_, j) => (f.colonnes?.[j + 1] ? f.colonnes[j + 1].largeur : null)), figer: f.figer, fusions: f.fusions || [], masquee: !!f.masquee };
  }) };
}
export async function apercu(chemin, { racines } = {}) {
  const n = basename(chemin).toLowerCase();
  if (/\.pdf$/.test(n)) return { type: 'pdf', pages: pagesPdf(chemin) };
  if (/\.typ$/.test(n)) return { type: 'typst', formats: ['pdf'] };
  const debut = /\.xml$/.test(n) ? readFileSync(chemin, { encoding: 'utf8' }).slice(0, 5000) : '';
  const g = genreDe(n, debut); if (!g) throw new Error('format non pris en charge');
  const src = await lireSourceAuto(chemin, { racines });
  const formats = FORMATS[src.genre].filter(f => !(f === 'md' && /\.md$/.test(n)) && !(f === 'classeur.json' && /\.classeur\./.test(n)) && !(f === 'diapos.md' && /\.diapos\.md$/.test(n)));
  if (src.genre === 'classeur') return { ...apercuClasseur(src.modele), source: src.source, formats };
  if (src.genre === 'document') return { type: 'document', blocs: avecSources(src.blocs), source: src.source, formats };
  return { type: 'presentation', ...avecSourcesDiapos(src.diapos), source: src.source, formats };
}
// Résumé texte pour un agent (après export ou pour relire) : onglets, formules, erreurs.
export function resume(src) {
  if (src.genre === 'classeur') return { onglets: resumeClasseur(src.modele) };
  if (src.genre === 'document') return { blocs: src.blocs.length, titres: src.blocs.filter(b => b.t === 'titre').map(b => b.runs.map(r => r.texte).join('')).slice(0, 30), images: src.blocs.filter(b => b.t === 'image').length, tableaux: src.blocs.filter(b => b.t === 'tableau').length };
  return { diapos: src.diapos.diapos.length, titres: src.diapos.diapos.map(d => d.elements.find(e => e.type === 'texte')?.paragraphes?.[0]?.runs?.map(r => r.texte).join('') || '').slice(0, 50) };
}

// ---------- PDF ----------
export function pagesPdf(chemin) {
  const r = spawnSync('pdfinfo', [chemin], { encoding: 'utf8', timeout: 20000 });
  if (r.error) throw new Error('pdfinfo absent (poppler-utils) : aperçu du PDF impossible');
  const n = Number((r.stdout.match(/^Pages:\s+(\d+)/m) || [])[1]);
  if (!n) throw new Error('PDF illisible');
  return n;
}
// Une page de PDF en PNG (poppler : pdftoppm) — affichée comme une simple image, aucun script du PDF n'est exécuté.
export function pagePdf(chemin, n, { dpi = 110 } = {}) {
  const k = Math.max(1, Math.floor(Number(n) || 1));
  const r = spawnSync('pdftoppm', ['-f', String(k), '-l', String(k), '-png', '-r', String(Math.min(Math.max(dpi, 50), 200)), '-singlefile', chemin], { timeout: 30000, maxBuffer: 30 * 1024 * 1024 });
  if (r.error || r.status !== 0 || !r.stdout?.length) throw new Error('page de PDF illisible');
  return r.stdout;
}
// HTML (rendu sûr) → PDF par le Chromium de l'image : JavaScript coupé, toute requête réseau refusée (seules les data: URI).
export async function pdfDepuisHtml(corps, { paysage = false, diapos = null } = {}) {
  let chromium;
  try { ({ chromium } = await import('playwright-core')); } catch { throw new Error('export PDF indisponible : playwright-core absent'); }
  const page = diapos ? `@page{size:${diapos.largeur}in ${diapos.hauteur}in;margin:0}.bt-diapos{gap:0}.bt-diapo-cadre{max-width:none;page-break-after:always}.bt-diapo{border:0;box-shadow:none;width:${diapos.largeur}in;height:${diapos.hauteur}in}.bt-dnum{display:none}` : `@page{size:A4${paysage ? ' landscape' : ''};margin:12mm}`;
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><style>${CSS}${page}body{margin:0;background:#fff}.bt-page.bt-imprime{box-shadow:none;max-width:none;padding:0}.bt-saut{page-break-after:always;border:0;margin:0}.bt-grille{font-size:10px}.bt-grille td{white-space:normal}</style></head><body>${corps}</body></html>`;
  const nav = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  try {
    const ctx = await nav.newContext({ javaScriptEnabled: false, offline: true });
    const p = await ctx.newPage();
    await p.route('**/*', r => (r.request().url().startsWith('data:') ? r.continue() : r.abort()));
    await p.setContent(html, { waitUntil: 'load', timeout: 60000 });
    return await p.pdf({ printBackground: true, preferCSSPageSize: true });
  } finally { await nav.close().catch(() => {}); }
}

export { resumeControles };

// ---------- Convertisseur unique (« convertir vers … ») ----------
// Choisit l'outil selon le couple de formats : atelier (Pandoc / Typst / LibreOffice / MarkItDown) quand il répond, sinon
// les convertisseurs Node de Jacquard. Rend { donnees, outil, genre }.
const ext = n => (String(n).toLowerCase().match(/\.(classeur\.(?:json|ya?ml)|diapos\.(?:md|ya?ml|json)|[^.]+)$/) || [])[1] || '';
async function moderniser(chemin, buf) {
  const e = ext(chemin), vers = ANCIENS[e];
  const r = await convertirAtelier(buf, e, vers);
  return { nom: basename(chemin).replace(/\.[^.]+$/, `.${vers}`), donnees: r.donnees };
}
export async function lireSourceAuto(chemin, { racines } = {}) {
  if (ANCIENS[ext(chemin)]) {
    if (!(await santeAtelier()).ok) throw new Error('ancien format (doc, xls, ppt) ou ODF : l’atelier (LibreOffice) est nécessaire et ne répond pas');
    const m = await moderniser(chemin, readFileSync(chemin));
    return { ...lireSource(join(dirname(chemin), m.nom), { racines, contenu: m.donnees }), moderne: m };
  }
  return lireSource(chemin, { racines });
}
// « Notes : … » des diapos → bloc de notes de Pandoc.
const preparerDiapos = t => String(t).replace(/^\s*(?:notes?|note de l'orateur)\s*:\s*([\s\S]*?)(?=\n-{3,}\s*\n|$)/gim, (m, n) => `::: notes\n${n.trim()}\n:::\n`);
export async function convertirFichier(chemin, format, { racines = [dirname(chemin)], titre = '' } = {}) {
  const f = String(format || '').toLowerCase().replace(/^\./, ''), e = ext(chemin);
  const st = statSync(chemin); if (st.size > MAX_SOURCE) throw new Error('fichier trop gros (40 Mo au plus)');
  const buf = readFileSync(chemin);
  const debut = /xml$/.test(e) ? buf.toString('utf8', 0, 5000) : '';
  const genre = genreDe(basename(chemin), debut);
  if (!genre) throw new Error(`format non pris en charge : ${basename(chemin)}`);
  const versOffice = ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'pdf'];
  if (!FORMATS[genre].includes(f) && !(ANCIENS[e] && versOffice.includes(f))) throw new Error(`${basename(chemin)} se convertit en : ${FORMATS[genre].join(', ')}`);
  const atelier = (await santeAtelier()).ok;
  const viaAtelier = async (donnees, de, vers, o) => { const r = await convertirAtelier(donnees, de, vers, o); return { donnees: r.donnees, outil: r.outil, genre }; };
  const essayer = async (fnAtelier, fnLocal) => {
    if (atelier && fnAtelier) { try { return await fnAtelier(); } catch (err) { if (!fnLocal) throw err; } }
    if (!fnLocal) throw new Error('cette conversion demande l’atelier (Pandoc / Typst / LibreOffice), qui ne répond pas');
    return fnLocal();
  };
  if (genre === 'etude') {
    const type = basename(chemin).toLowerCase().match(/\.(quiz|fiches|carte)\.json$/)[1];
    let d; try { d = JSON.parse(buf.toString('utf8')); } catch (e) { throw new Error(`${basename(chemin)} : JSON illisible (${e.message})`); }
    const champ = { quiz: 'questions', fiches: 'fiches', carte: 'enfants' }[type];
    if (!d || typeof d !== 'object' || !Array.isArray(d[champ]) || !d[champ].length) throw new Error(`${basename(chemin)} : il faut « titre » et une liste « ${champ} » non vide (voir la skill carnet-de-sources)`);
    if (type === 'quiz') d.questions.forEach((q, i) => { if (!q || !q.q || !Array.isArray(q.choix) || q.choix.length < 2 || !Number.isInteger(q.bonne) || q.bonne < 0 || q.bonne >= q.choix.length) throw new Error(`question ${i + 1} : « q », « choix » (2 au moins) et « bonne » (index du bon choix, à partir de 0) obligatoires`); });
    if (type === 'fiches') d.fiches.forEach((x, i) => { if (!x || !x.recto || !x.verso) throw new Error(`fiche ${i + 1} : « recto » et « verso » obligatoires`); });
    const gabarit = readFileSync(join(dirname(dirname(new URL(import.meta.url).pathname)), 'modeles', 'pages', `${type === 'carte' ? 'carte-mentale' : type}.page.html`), 'utf8');
    const json = JSON.stringify(d, null, 1).replace(/<\//g, '<\\/').replace(/<!--/g, '<\\!--');
    const html = gabarit.replace(/(<script type="application\/json" id="donnees">)[\s\S]*?(<\/script>)/, (m, a, b) => `${a}\n${json}\n${b}`).replace(/<title>[^<]*<\/title>/, `<title>${String(d.titre || type).replace(/[<&]/g, '')}</title>`);
    const c = await capturerPage(html);
    return { donnees: Buffer.from(html, 'utf8'), outil: `gabarit ${type} de Jacquard`, genre: 'page', captures: c.captures, controles_page: c.controles, planche: await planche(c.captures.map(x => x.png)) };
  }
  // Voix (server/voix.mjs, atelier Piper) : podcast à deux voix, lecture d'un document, résumé vidéo d'une présentation.
  if (genre === 'podcast') { const a = await synthetiser(lirePodcast(buf.toString('utf8')), { format: f }); return { donnees: a.donnees, outil: 'piper + ffmpeg (deux voix)', genre: 'audio', duree: a.duree, chapitres: a.chapitres }; }
  if (genre === 'document' && f === 'mp3') { const a = await synthetiser(lireTexte(buf.toString('utf8')), { format: 'mp3' }); return { donnees: a.donnees, outil: 'piper + ffmpeg (lecture)', genre: 'audio', duree: a.duree }; }
  if (genre === 'presentation' && f === 'mp4') {
    const pptx = await convertirFichier(chemin, 'pptx', { racines, titre });
    const rendu = await rendrePages(pptx.donnees, 'pptx', { ppp: 110 });
    const src = await lireSourceAuto(chemin, { racines }).catch(() => null);
    // lireSourceAuto rend la présentation entière ({ largeur, theme, diapos: [...] }) : les diapos sont dans .diapos.
    const ds = Array.isArray(src?.diapos) ? src.diapos : (Array.isArray(src?.diapos?.diapos) ? src.diapos.diapos : []);
    const notes = ds.map(d => d?.notes || d?.oral || '');
    const v = await videoNarree(rendu.pages_png, notes, { titre: titre || basename(chemin) });
    return { donnees: v.donnees, outil: 'diapos + piper + ffmpeg', genre: 'video', duree: v.duree };
  }
  if (genre === 'latex') return essayer(() => viaAtelier(paquetLatex(chemin, buf.toString('utf8'), racines), 'zip', f, { principal: basename(chemin) }), null);
  if (genre === 'page') {
    const html = buf.toString('utf8');
    if (f === 'pdf') return { donnees: await pdfDepuisPage(html), outil: 'chromium (impression A4)', genre };
    const c = await capturerPage(html);
    const pl = await planche(c.captures.map(x => x.png));
    return { donnees: pl || c.captures[0]?.png || Buffer.alloc(0), outil: 'chromium (ordinateur et téléphone, clair et sombre)', genre, captures: c.captures, controles_page: c.controles };
  }
  if (genre === 'typst') return essayer(() => viaAtelier(paquetTypstFichier(chemin, buf.toString('utf8'), racines), 'zip', 'pdf', { principal: basename(chemin) }), null);
  if (genre === 'pdf') return essayer(async () => ({ donnees: Buffer.from(await relireAtelier(buf, 'pdf'), 'utf8'), outil: 'markitdown', genre }), null);
  if (ANCIENS[e] && versOffice.includes(f)) return essayer(() => viaAtelier(buf, e, f), null);
  const src = await lireSourceAuto(chemin, { racines });
  const local = async () => ({ donnees: await exporter(src, f, { titre }), outil: 'jacquard', genre });
  if (genre === 'classeur') {
    if (f === 'ods' || f === 'pdf') return essayer(async () => viaAtelier(await exporter(src, 'xlsx', { titre }), 'xlsx', f), local);
    return local();
  }
  if (genre === 'document') {
    if (src.source === 'interne' && ['docx', 'odt', 'pdf'].includes(f)) {
      // Gabarits (server/gabarits-documents.mjs, en-tête YAML « gabarit: sobre | rapport | lettre ») : le PDF est composé par
      // Typst avec le gabarit ; le Word est écrit par Pandoc puis reçoit les styles, en-tête, pied et sommaire du gabarit.
      const md = buf.toString('utf8'), o = optionsDocument(enTete(md));
      const viaGabarit = async () => {
        if (f === 'pdf') {
          const zmd = paquetMarkdown(chemin, md, racines);
          const corps = (await convertirAtelier(zmd, 'zip', 'typ', { principal: basename(chemin) })).donnees.toString('utf8');
          const p = paquetTypst(zmd, basename(chemin), principalTypst(o, corps));
          return { donnees: (await convertirAtelier(p.zip, 'zip', 'pdf', { principal: p.principal })).donnees, outil: `pandoc+typst (gabarit ${o.gabarit})`, genre };
        }
        const brut = (await convertirAtelier(paquetMarkdown(chemin, avecMetaPandoc(md, o), racines), 'zip', 'docx', { principal: basename(chemin) })).donnees;
        const docx = appliquerGabaritWord(brut, o);
        if (f === 'docx') return { donnees: docx, outil: `pandoc (gabarit ${o.gabarit})`, genre };
        return { donnees: (await convertirAtelier(docx, 'docx', 'odt')).donnees, outil: `pandoc+libreoffice (gabarit ${o.gabarit})`, genre };
      };
      return essayer(async () => {
        try { return await viaGabarit(); }
        catch (err) { const r = await viaAtelier(paquetMarkdown(chemin, md, racines), 'zip', f, { principal: basename(chemin) }); return { ...r, note: `gabarit non appliqué (${String(err.message).slice(0, 300)}) : mise en page par défaut` }; }
      }, local);
    }
    if (e === 'docx' && ['odt', 'pdf'].includes(f)) return essayer(() => viaAtelier(buf, 'docx', f), local);
    if (e === 'docx' && f === 'md') return essayer(async () => ({ donnees: Buffer.from(await relireAtelier(buf, 'docx'), 'utf8'), outil: 'pandoc', genre }), local);
    return local();
  }
  // Présentation écrite par un agent (.diapos.yaml / .diapos.md) : pptx par le moteur mis en page de Jacquard (plus de
  // Pandoc + modèle vide) ; pdf = ce pptx rendu par LibreOffice (fidèle à ce que verra PowerPoint), sinon Chromium.
  const controles = src.controles || null;
  if (src.source === 'interne' && f === 'pdf') { const pptx = await exporter(src, 'pptx', { titre }); return { ...(await essayer(() => viaAtelier(pptx, 'pptx', 'pdf'), local)), controles }; }
  if (e === 'pptx' && f === 'pdf') return essayer(() => viaAtelier(buf, 'pptx', 'pdf'), local);
  return { ...(await local()), ...(src.source === 'interne' && f === 'pptx' ? { outil: 'jacquard-diapos' } : {}), controles };
}

// Vérification avant de dire « fait » : rendu de la 1re page en image (LibreOffice / poppler) et, pour un classeur,
// recalcul indépendant par LibreOffice comparé aux valeurs écrites par Jacquard.
export async function verifier(donnees, format, { toutes = false } = {}) {
  const out = { image: null, pages: null, recalcul: null, note: null };
  const f = String(format).toLowerCase();
  if (!['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'pdf'].includes(f)) return { ...out, note: 'format texte : pas de rendu' };
  if (!(await santeAtelier()).ok) return { ...out, note: 'atelier indisponible : rendu de contrôle non fait' };
  // TOUTES les pages rendues par LibreOffice + une planche contact (présentations toujours ; documents et classeurs quand
  // l'appelant le demande), comme on relit un livrable avant de le montrer : la seule 1re page laissait passer le reste.
  let rendu = null;
  if (toutes || f === 'pptx' || f === 'odp') {
    try { rendu = await rendrePages(donnees, f); Object.assign(out, rendu, { image: rendu.pages_png[0] || null }); }
    catch (e) { out.note = `rendu de toutes les pages impossible : ${e.message}`; }
  }
  if (!rendu) { try { const r = await apercuAtelier(donnees, f, 1, 70); out.image = r.donnees; out.pages = r.pages; } catch (e) { out.note = `rendu de contrôle impossible : ${e.message}`; } }
  if (f === 'xlsx') {
    try {
      const lo = lireXlsx((await convertirAtelier(donnees, 'xlsx', 'xlsx')).donnees), moi = lireXlsx(donnees);
      const ecarts = [];
      moi.feuilles.forEach((fe, i) => {
        const autre = lo.feuilles[i];
        for (const [k, x] of fe.cellules) {
          if (!x.f) continue;
          const y = autre?.cellules.get(k); const a = x.calc, b = y?.calc ?? y?.v;
          const egal = typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(a)) : String(a?.err ?? a ?? '') === String(b?.err ?? b ?? '');
          if (!egal && ecarts.length < 20) ecarts.push(`${fe.nom}!${k} : Jacquard ${JSON.stringify(a)} / LibreOffice ${JSON.stringify(b)}`);
        }
      });
      out.recalcul = ecarts.length ? { ok: false, ecarts } : { ok: true };
      // Zéro erreur de formule (#DIV/0!, #REF!, #NAME?…) avant de livrer, comme le skill xlsx d'Anthropic.
      const err = erreursFormules(moi);
      if (err.length) { out.erreurs_formules = err; out.controles = [...(out.controles || []), ...err.slice(0, 10).map(e => ({ page: 0, niveau: 'rouge', quoi: `${e.cellule} : ${e.erreur}${e.formule ? ` (${e.formule})` : ''}` }))]; }
    } catch (e) { out.recalcul = { ok: null, note: e.message }; }
  }
  return out;
}
