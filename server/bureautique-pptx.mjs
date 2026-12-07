// Présentations. Format interne : « diapos en Markdown » (.diapos.md) — une diapo par bloc séparé par une ligne « --- » :
//   # Titre            (## sous-titre sur une diapo de titre)
//   - puce / texte, ![légende](image.png), « Notes : … » pour les notes de l'orateur.
// Les diapos sont DISPOSÉES (positions en pouces sur 13,33 × 7,5, format 16:9) par disposer() : la même disposition sert à
// l'écriture .pptx (pptxgenjs, MIT), à l'aperçu et au PDF. Un .pptx existant se relit dans ce modèle disposé (lirePptx).
// Modèle : { largeur, hauteur, diapos: [{ fond, elements: [{ type: 'texte', x, y, w, h, paragraphes: [{ runs, puce,
//   niveau, taille, aligne }] } | { type: 'image', x, y, w, h, donnees, format }], notes }] }.
import { lireZip, xmlTexte, attr, tailleImage } from './bureautique-zip.mjs';
import { runsDepuisMd } from './bureautique-docx.mjs';

export const LARGEUR = 13.333, HAUTEUR = 7.5;

// ---------- Markdown de diapos → description ----------
export function diaposDepuisMd(md, { lireImage = () => null } = {}) {
  let t = String(md ?? '').replace(/\r\n?/g, '\n');
  let theme = {};
  const fm = t.match(/^---\n([\s\S]*?)\n---\n/); if (fm && /^\w+\s*:/m.test(fm[1])) { for (const l of fm[1].split('\n')) { const m = l.match(/^(\w+)\s*:\s*(.*)$/); if (m) theme[m[1]] = m[2].trim(); } t = t.slice(fm[0].length); }
  const blocs = t.split(/\n-{3,}\s*\n/).map(b => b.trim()).filter(Boolean);
  if (blocs.length > 300) throw new Error('trop de diapos (300 au plus)');
  const diapos = blocs.map(b => {
    const d = { titre: '', sous_titre: '', lignes: [], images: [], notes: '' };
    let notes = false;
    for (const l of b.split('\n')) {
      let m;
      if (notes) { d.notes += (d.notes ? '\n' : '') + l; continue; }
      if ((m = l.match(/^\s*(notes?|note de l'orateur)\s*:\s*(.*)$/i))) { notes = true; d.notes = m[2]; continue; }
      if (!d.titre && (m = l.match(/^#\s+(.*)$/))) { d.titre = m[1].trim(); continue; }
      if (!d.sous_titre && !d.lignes.length && (m = l.match(/^##\s+(.*)$/))) { d.sous_titre = m[1].trim(); continue; }
      if ((m = l.match(/^\s*!\[([^\]]*)\]\(([^)\s]+)[^)]*\)\s*$/))) { const im = lireImage(m[2]); if (im) d.images.push({ ...im, alt: m[1] }); else d.lignes.push({ runs: [{ texte: `[image : ${m[1] || m[2]}]`, italique: true }], niveau: 0 }); continue; }
      if ((m = l.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/))) { d.lignes.push({ runs: runsDepuisMd(m[3]), puce: /\d/.test(m[2]) ? 'num' : true, niveau: Math.min(Math.floor(m[1].length / 2), 3) }); continue; }
      if ((m = l.match(/^#{2,6}\s+(.*)$/))) { d.lignes.push({ runs: runsDepuisMd(m[1]).map(r => ({ ...r, gras: true })), niveau: 0 }); continue; }
      if (l.trim()) d.lignes.push({ runs: runsDepuisMd(l.trim()), niveau: 0 });
    }
    return d;
  });
  return { theme, diapos };
}
// Description JSON (agents) : { diapos: [{ titre, sous_titre, puces: [..], texte, image, notes }] } → même forme.
export function diaposDepuisDescription(desc, { lireImage = () => null } = {}) {
  const l = Array.isArray(desc?.diapos) ? desc.diapos : null; if (!l?.length) throw new Error('présentation : « diapos » (liste) obligatoire');
  return { theme: desc.theme || {}, diapos: l.slice(0, 300).map(d => ({
    titre: String(d.titre ?? ''), sous_titre: String(d.sous_titre ?? ''), notes: String(d.notes ?? ''),
    lignes: [...(d.texte ? String(d.texte).split('\n').filter(Boolean).map(x => ({ runs: runsDepuisMd(x), niveau: 0 })) : []), ...(Array.isArray(d.puces) ? d.puces : []).map(p => (typeof p === 'object' && p ? { runs: runsDepuisMd(p.texte ?? ''), puce: true, niveau: Math.min(Number(p.niveau) || 0, 3) } : { runs: runsDepuisMd(String(p)), puce: true, niveau: 0 }))],
    images: (d.image ? [d.image] : Array.isArray(d.images) ? d.images : []).map(src => { const im = lireImage(String(src)); return im ? { ...im, alt: '' } : null; }).filter(Boolean),
  })) };
}

// ---------- Disposition ----------
const couleurTheme = t => (/^#?[0-9a-f]{6}$/i.test(t?.couleur || '') ? t.couleur.replace('#', '').toUpperCase() : '1F4E79');
const caser = (im, x, y, w, h) => { const r = Math.min(w / im.l, h / im.h); const iw = im.l * r, ih = im.h * r; return { x: x + (w - iw) / 2, y: y + (h - ih) / 2, w: iw, h: ih }; };
export function disposer({ theme = {}, diapos }) {
  const c = couleurTheme(theme);
  return { largeur: LARGEUR, hauteur: HAUTEUR, diapos: diapos.map((d, i) => {
    const el = [];
    const titreSeul = !d.lignes.length && !d.images.length;
    if (titreSeul && (i === 0 || d.sous_titre)) {
      el.push({ type: 'barre', x: 0, y: 0, w: LARGEUR, h: 0.18, couleur: c });
      el.push({ type: 'texte', x: 0.8, y: 2.2, w: LARGEUR - 1.6, h: 1.6, ancre: 'bas', paragraphes: [{ runs: runsDepuisMd(d.titre), taille: 40, gras: true, aligne: 'centre', couleur: c }] });
      if (d.sous_titre) el.push({ type: 'texte', x: 0.8, y: 3.95, w: LARGEUR - 1.6, h: 1.2, paragraphes: [{ runs: runsDepuisMd(d.sous_titre), taille: 22, aligne: 'centre', couleur: '595959' }] });
    } else {
      el.push({ type: 'barre', x: 0, y: 0, w: LARGEUR, h: 0.12, couleur: c });
      if (d.titre) el.push({ type: 'texte', x: 0.6, y: 0.35, w: LARGEUR - 1.2, h: 1.0, ancre: 'milieu', paragraphes: [{ runs: runsDepuisMd(d.titre), taille: 30, gras: true, couleur: c }] });
      const haut = d.titre ? 1.55 : 0.5, H = HAUTEUR - haut - 0.4;
      const n = d.lignes.length, taille = n > 12 ? 14 : n > 8 ? 16 : n > 5 ? 18 : 20;
      const paras = d.lignes.map(l => ({ runs: l.runs, puce: l.puce, niveau: l.niveau, taille: Math.max(taille - 2 * (l.niveau || 0), 12) }));
      if (d.images.length && n) {
        el.push({ type: 'texte', x: 0.6, y: haut, w: 6.4, h: H, paragraphes: paras });
        const im = d.images[0]; el.push({ type: 'image', ...caser(im, 7.3, haut, LARGEUR - 7.9, H), donnees: im.donnees, format: im.type, alt: im.alt });
      } else if (d.images.length) {
        const k = d.images.length, w = (LARGEUR - 1.2 - (k - 1) * 0.3) / k;
        d.images.slice(0, 4).forEach((im, j) => el.push({ type: 'image', ...caser(im, 0.6 + j * (w + 0.3), haut, w, H), donnees: im.donnees, format: im.type, alt: im.alt }));
      } else if (n) el.push({ type: 'texte', x: 0.6, y: haut, w: LARGEUR - 1.2, h: H, paragraphes: paras });
    }
    return { fond: 'FFFFFF', elements: el, notes: d.notes || '' };
  }) };
}

// ---------- Écriture .pptx (pptxgenjs) ----------
export async function ecrirePptx(modele, { titre = '', auteur = 'Jacquard' } = {}) {
  const P = (await import('pptxgenjs')).default;
  const p = new P();
  p.defineLayout({ name: 'J169', width: modele.largeur || LARGEUR, height: modele.hauteur || HAUTEUR }); p.layout = 'J169';
  p.author = auteur; p.title = titre; p.company = '';
  const runsPptx = (para, dernier) => {
    const rs = (para.runs?.length ? para.runs : [{ texte: '' }]);
    return rs.map((r, k) => ({ text: String(r.texte ?? ''), options: {
      bold: !!(r.gras || para.gras), italic: !!r.italique, underline: r.souligne ? { style: 'sng' } : undefined, strike: r.barre ? 'sngStrike' : undefined,
      fontSize: r.taille || para.taille || 18, color: (r.couleur || para.couleur || '262626'), fontFace: r.code ? 'Consolas' : (para.police || 'Calibri'),
      ...(r.lien ? { hyperlink: { url: r.lien } } : {}),
      ...(k === 0 ? { bullet: para.puce === 'num' ? { type: 'number', indent: 22 } : para.puce ? { indent: 22 } : false, indentLevel: para.niveau || 0, align: { centre: 'center', droite: 'right' }[para.aligne] || 'left', paraSpaceAfter: para.apres ?? 6, ...(para.interligne ? { lineSpacingMultiple: para.interligne } : {}) } : {}),
      ...(k === rs.length - 1 && !dernier ? { breakLine: true } : {}),
    } }));
  };
  const valign = a => (a === 'bas' ? 'bottom' : a === 'milieu' ? 'middle' : 'top');
  for (const d of modele.diapos) {
    const s = p.addSlide();
    if (d.fond && d.fond !== 'FFFFFF') s.background = { color: d.fond };
    for (const e of d.elements) {
      if (e.type === 'barre') s.addShape(p.ShapeType.rect, { x: e.x, y: e.y, w: e.w, h: e.h, fill: { color: e.couleur }, line: { color: e.couleur } });
      else if (e.type === 'forme') {
        // Formes des présentations mises en page (bureautique-diapos.mjs) : rectangle, rectangle arrondi, ellipse, ligne.
        const ligne = e.contour ? { color: e.contour, width: e.epaisseur || 1 } : { type: 'none' };
        if (e.forme === 'ligne') s.addShape(p.ShapeType.line, { x: e.x, y: e.y, w: Math.max(e.w, 0.001), h: Math.max(e.h, 0), line: { color: e.contour || '999999', width: e.epaisseur || 1.5 } });
        else s.addShape(e.forme === 'ellipse' ? p.ShapeType.ellipse : e.forme === 'arrondi' ? p.ShapeType.roundRect : p.ShapeType.rect, { x: e.x, y: e.y, w: e.w, h: e.h, fill: e.couleur ? { color: e.couleur } : { type: 'none' }, line: ligne, ...(e.forme === 'arrondi' ? { rectRadius: 0.12 } : {}) });
      }
      else if (e.type === 'texte') s.addText(e.paragraphes.flatMap((pa, i) => runsPptx(pa, i === e.paragraphes.length - 1)), { x: e.x, y: e.y, w: e.w, h: e.h, valign: valign(e.ancre), margin: e.marge ?? 4, ...(e.marge == null ? { fit: 'shrink' } : {}), ...(e.fond ? { fill: { color: e.fond }, ...(e.arrondi ? { shape: p.ShapeType.roundRect, rectRadius: 0.12 } : {}) } : {}) });
      else if (e.type === 'tableau') {
        const c = e.couleurs || {};
        const lignes = e.lignes.map((l, i) => l.map(runs => {
          const ent = e.entete && i === 0;
          const fond = ent ? (c.entete || '1F3A5F') : (i % 2 === (e.entete ? 0 : 1) ? (c.rayure || 'F2F2F2') : (c.fond || 'FFFFFF'));
          const rs = (runs?.length ? runs : [{ texte: '' }]).map(r => ({ text: String(r.texte ?? ''), options: { bold: ent || !!r.gras, italic: !!r.italique, color: ent ? (c.sur_entete || 'FFFFFF') : (r.couleur || c.texte || '262626'), fontFace: 'Calibri', fontSize: e.taille || 16 } }));
          return { text: rs, options: { fill: { color: fond }, valign: 'middle', margin: [4, 7, 4, 7] } };
        }));
        s.addTable(lignes, { x: e.x, y: e.y, w: e.w, colW: e.largeurs, ...(e.hauteurs ? { rowH: e.hauteurs } : {}), fontSize: e.taille || 16, fontFace: 'Calibri', border: { type: 'solid', pt: 1, color: c.trait || 'DDDDDD' }, autoPage: false });
      }
      else if (e.type === 'video') {
        const mime = { mov: 'video/quicktime', m4v: 'video/mp4', mp4: 'video/mp4', webm: 'video/webm', avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv' }[e.ext] || 'video/mp4';
        const ap = e.apercu && ['png', 'jpg', 'jpeg'].includes(e.apercu.format) ? `data:image/${e.apercu.format === 'jpg' ? 'jpeg' : e.apercu.format};base64,${Buffer.from(e.apercu.donnees).toString('base64')}` : undefined;
        s.addMedia({ type: 'video', data: `${mime};base64,${Buffer.from(e.donnees).toString('base64')}`, extn: e.ext || 'mp4', ...(ap ? { cover: ap } : {}), x: e.x, y: e.y, w: e.w, h: e.h, ...(e.alt ? { objectName: String(e.alt).slice(0, 60) } : {}) });
      }
      else if (e.type === 'image' && ['png', 'jpg', 'jpeg', 'gif', 'bmp'].includes(e.format)) s.addImage({ data: `image/${e.format === 'jpg' ? 'jpeg' : e.format};base64,${Buffer.from(e.donnees).toString('base64')}`, x: e.x, y: e.y, w: e.w, h: e.h, altText: e.alt || '' });
    }
    if (d.notes) s.addNotes(d.notes);
  }
  return p.write({ outputType: 'nodebuffer' });
}

// ---------- Lecture .pptx → modèle disposé ----------
const EMU = 914400;
export function lirePptx(buf) {
  const z = lireZip(buf);
  const pres = z.texte('ppt/presentation.xml'); if (!pres) throw new Error('présentation illisible');
  const sz = pres.match(/<p:sldSz\b([^>]*)/); const L = sz ? Number(attr(sz[1], 'cx')) / EMU : LARGEUR, H = sz ? Number(attr(sz[1], 'cy')) / EMU : HAUTEUR;
  const relsDe = chemin => { const d = chemin.replace(/[^/]+$/, ''), n = chemin.split('/').pop(); return new Map([...z.texte(`${d}_rels/${n}.rels`).matchAll(/<Relationship\b([^>]*)\/?>/g)].map(m => { const t = attr(m[1], 'Target'); const abs = attr(m[1], 'TargetMode') === 'External' ? null : t.startsWith('/') ? t.slice(1) : normal(d + t); return [attr(m[1], 'Id'), { cible: abs, type: attr(m[1], 'Type') || '' }]; })); };
  const normal = p => { const o = []; for (const s of p.split('/')) { if (s === '..') o.pop(); else if (s && s !== '.') o.push(s); } return o.join('/'); };
  const prel = relsDe('ppt/presentation.xml');
  const ordre = [...pres.matchAll(/<p:sldId\b([^>]*)\/?>/g)].map(m => prel.get(attr(m[1], 'r:id'))?.cible).filter(Boolean);
  const xfrm = s => { const o = s.match(/<a:off x="(-?\d+)" y="(-?\d+)"\s*\/>/), e = s.match(/<a:ext cx="(\d+)" cy="(\d+)"\s*\/>/); return o && e ? { x: Number(o[1]) / EMU, y: Number(o[2]) / EMU, w: Number(e[1]) / EMU, h: Number(e[2]) / EMU } : null; };
  const phDe = s => { const m = s.match(/<p:ph\b([^>]*)\/?>/); return m ? { type: attr(m[1], 'type') || 'body', idx: attr(m[1], 'idx') } : null; };
  // Positions des espaces réservés (disposition puis masque) pour les formes sans position propre.
  const places = chemin => { const x = z.texte(chemin); const out = []; for (const m of x.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)) { const ph = phDe(m[1]), f = xfrm(m[1]); if (ph && f) out.push({ ...ph, ...f }); } return out; };
  const chercher = (liste, ph) => liste.find(p => ph.idx != null && p.idx === ph.idx) || liste.find(p => p.type === ph.type || (['ctrTitle', 'title'].includes(ph.type) && ['ctrTitle', 'title'].includes(p.type)) || (['body', 'obj', 'subTitle'].includes(ph.type) && p.type === 'body'));
  const couleurDe = s => { const m = String(s || '').match(/<a:srgbClr val="([0-9A-Fa-f]{6})"/); return m ? m[1].toUpperCase() : null; };
  const diapos = [];
  for (const chemin of ordre.slice(0, 300)) {
    const x = z.texte(chemin); const rels = relsDe(chemin);
    const layout = [...rels.values()].find(r => /slideLayout$/.test(r.type))?.cible; const plL = layout ? places(layout) : [];
    const master = layout ? [...relsDe(layout).values()].find(r => /slideMaster$/.test(r.type))?.cible : null; const plM = master ? places(master) : [];
    const elements = [];
    const fond = couleurDe((x.match(/<p:bg>([\s\S]*?)<\/p:bg>/) || [])[1]) || 'FFFFFF';
    for (const m of x.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>|<p:pic>([\s\S]*?)<\/p:pic>/g)) {
      if (m[2] != null) {
        const pos = xfrm(m[2]); const rid = (m[2].match(/r:embed="([^"]+)"/) || [])[1]; const c = rid && rels.get(rid)?.cible; const d = c && z.binaire(c); const t = d && tailleImage(d);
        if (pos && t) elements.push({ type: 'image', ...pos, donnees: d, format: t.type, alt: (m[2].match(/descr="([^"]*)"/) || [])[1] || '' });
        continue;
      }
      const s = m[1]; const ph = phDe(s); let pos = xfrm(s);
      if (!pos && ph) pos = chercher(plL, ph) || chercher(plM, ph);
      const corps = (s.match(/<p:txBody>([\s\S]*?)<\/p:txBody>/) || [])[1];
      const remplissage = couleurDe((s.match(/<p:spPr>([\s\S]*?)<\/p:spPr>/) || [])[1]?.replace(/<a:ln\b[\s\S]*?<\/a:ln>/g, ''));
      if (!pos) continue;
      if (!corps) { if (remplissage) elements.push({ type: 'barre', ...pos, couleur: remplissage }); continue; }
      const estTitre = ph && ['title', 'ctrTitle'].includes(ph.type);
      const paragraphes = [...corps.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map(p => {
        const pPr = (p[1].match(/<a:pPr\b([^>]*)(?:\/>|>([\s\S]*?)<\/a:pPr>)/) || []);
        const runs = [...p[1].matchAll(/<a:r>([\s\S]*?)<\/a:r>|<a:br\b[^>]*\/>/g)].map(r => { if (r[1] == null) return { texte: '\n' }; const rp = (r[1].match(/<a:rPr\b([^>]*)(?:\/>|>([\s\S]*?)<\/a:rPr>)/) || []); const o = { texte: xmlTexte((r[1].match(/<a:t>([\s\S]*?)<\/a:t>/) || [])[1] || '') }; if (attr(rp[1], 'b') === '1') o.gras = true; if (attr(rp[1], 'i') === '1') o.italique = true; if (attr(rp[1], 'u') && attr(rp[1], 'u') !== 'none') o.souligne = true; const t = Number(attr(rp[1], 'sz')); if (t) o.taille = t / 100; const co = couleurDe(rp[2]); if (co) o.couleur = co; return o; });
        const algn = attr(pPr[1], 'algn');
        const puce = /<a:buNone/.test(pPr[2] || '') ? false : /<a:buAutoNum/.test(pPr[2] || '') ? 'num' : /<a:buChar/.test(pPr[2] || '') ? true : (ph && ['body', 'obj'].includes(ph.type) && runs.some(r => r.texte.trim()));
        return { runs, puce, niveau: Number(attr(pPr[1], 'lvl')) || 0, aligne: algn === 'ctr' ? 'centre' : algn === 'r' ? 'droite' : null, taille: runs.find(r => r.taille)?.taille || (estTitre ? 32 : ph?.type === 'subTitle' ? 22 : 18), gras: estTitre && !runs.some(r => r.gras === false) ? undefined : undefined };
      });
      if (paragraphes.some(p => p.runs.some(r => r.texte.trim()))) {
        const anc = attr((corps.match(/<a:bodyPr\b([^>]*)/) || [])[1], 'anchor');
        elements.push({ type: 'texte', ...pos, fond: remplissage, ancre: anc === 'ctr' ? 'milieu' : anc === 'b' ? 'bas' : estTitre ? 'milieu' : 'haut', paragraphes });
      } else if (remplissage) elements.push({ type: 'barre', ...pos, couleur: remplissage });
    }
    const notesRel = [...rels.values()].find(r => /notesSlide$/.test(r.type))?.cible;
    const notes = notesRel ? [...z.texte(notesRel).matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)].filter(s => /type="body"/.test(s[1])).map(s => [...s[1].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map(t => xmlTexte(t[1])).join(' ')).join('\n') : '';
    diapos.push({ fond, elements, notes });
  }
  return { largeur: L, hauteur: H, diapos };
}

// Modèle disposé → Markdown de diapos (pptx → .diapos.md, pour qu'un agent relise / modifie une présentation).
export function mdDepuisDiapos(m) {
  return m.diapos.map(d => {
    const textes = d.elements.filter(e => e.type === 'texte').sort((a, b) => a.y - b.y || a.x - b.x);
    const t = r => r.map(x => (x.gras ? `**${x.texte}**` : x.texte)).join('').trim();
    const [titre, ...reste] = textes;
    const lignes = [titre ? `# ${titre.paragraphes.map(p => p.runs.map(r => r.texte).join('')).join(' ').trim()}` : ''];
    for (const e of reste) for (const p of e.paragraphes) { const s = t(p.runs); if (s) lignes.push(p.puce ? `${'  '.repeat(p.niveau || 0)}${p.puce === 'num' ? '1.' : '-'} ${s}` : s); }
    if (d.elements.some(e => e.type === 'image')) lignes.push('*[image]*');
    if (d.notes) lignes.push(`Notes : ${d.notes}`);
    return lignes.filter(Boolean).join('\n');
  }).join('\n\n---\n\n') + '\n';
}
